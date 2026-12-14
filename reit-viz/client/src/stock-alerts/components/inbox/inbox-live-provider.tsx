// Ported from stockalert/apps/ui/web/components/inbox/inbox-live-provider.tsx (the Next UI, deleted in P8 Step 5).
import { sectionPathname } from "@/stock-alerts/lib/nav";
// Live in-app alerts (docs/IN_APP_ALERT_CHANNELS_PLAN.md §8). Mounted once in
// lib/providers.tsx: holds one EventSource on /api/inbox/stream per tab, adds
// each new alert to the cached feeds, refreshes the unread counts, and pings
// (toast, desktop notification, sound) as set in the Inbox's Notifications
// menu. While the stream is down, the inbox queries are refetched every 30 s.

import * as React from "react";
import { useRouter } from "@/stock-alerts/lib/nav";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { type InfiniteData, type QueryClient, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { InboxChannelsData, InboxFeedPage, InboxNotificationData } from "@/stock-alerts/actions/inbox-actions";
import {
  INBOX_CHANNELS_KEY,
  INBOX_FALLBACK_POLL_MS,
  INBOX_FEED_KEY,
  useInboxChannels,
} from "@/stock-alerts/lib/hooks/useInbox";
import {
  inboxDesktopAtom,
  inboxLiveStatusAtom,
  inboxSoundAtom,
  inboxToastsAtom,
} from "@/stock-alerts/lib/store/inbox-live";
import { batchPing, pingTimeframe, pingWorthy, withTimeframeEmoji } from "@/stock-alerts/lib/inbox-ping";
import { TimeframeDot } from "@/stock-alerts/components/inbox/timeframe-color";
import { playInboxChime, unlockInboxSound } from "@/stock-alerts/lib/inbox-sound";
import { inboxBadgeCount } from "@/stock-alerts/components/inbox/inbox-nav-badge";
import { inboxInView, inboxPingsElsewhere, isInboxPopout } from "@/stock-alerts/viz/inbox-window";

const STREAM_URL = "/api/sa/inbox/stream";
/** A scheduler run stores its alerts together: wait this long and ping once. */
const PING_BATCH_MS = 1_200;
const COUNTS_DEBOUNCE_MS = 400;
/** Errors in a row before the status says "Reconnecting" and polling starts. */
const ERRORS_BEFORE_FALLBACK = 2;
/** No event for this long (heartbeats come every 20 s): the stream is dead. */
const STALE_STREAM_MS = 45_000;

/** Does the feed query with this key (inboxFeedKey) show n? Mirrors
 *  ListNotifications' filters. */
function feedShows(key: readonly unknown[], n: InboxNotificationData): boolean {
  const [, , channelId = "", timeframes = "", ticker = "", view = ""] = key as string[];
  if (view === "starred") {
    if (!n.starred) return false; // a new alert isn't starred yet
  } else if (!channelId && n.system) {
    return false; // All alerts leaves out worker status events
  }
  if (channelId && !n.channelIds.includes(channelId)) return false;
  if (timeframes && !timeframes.split(",").includes(n.timeframe)) return false;
  if (ticker) {
    const t = ticker.toLowerCase();
    const names = [n.ticker, n.pair, ...(n.screen?.subjects ?? [])];
    if (!names.some((s) => s.toLowerCase().includes(t))) return false;
  }
  return true;
}

/** Puts n at the top of every cached feed that would show it. */
function addToFeeds(queryClient: QueryClient, n: InboxNotificationData) {
  queryClient.setQueriesData<InfiniteData<InboxFeedPage, number>>(
    { queryKey: INBOX_FEED_KEY, predicate: (q) => feedShows(q.queryKey, n) },
    (old) => {
      if (!old || old.pages.length === 0) return old;
      const [first, ...rest] = old.pages;
      // Not newer than the top card: it's there already, or a refetch will
      // place it.
      if (n.id <= (first.notifications[0]?.id ?? 0)) return old;
      return { ...old, pages: [{ ...first, notifications: [n, ...first.notifications] }, ...rest] };
    }
  );
}

/** The inbox view on screen ("" = All alerts, "starred", or a channel id),
 *  or null if none is. */
function viewOnScreen(): string | null {
  if (sectionPathname() !== "/inbox" || !inboxInView()) return null;
  const params = new URLSearchParams(window.location.search);
  return params.get("channel") ?? (params.get("view") === "starred" ? "starred" : "");
}

/** Is n already in front of the user, in the view on screen? */
function onScreen(n: InboxNotificationData, view: string | null): boolean {
  if (view === null || view === "starred") return false;
  if (view === "") return !n.system;
  return n.channelIds.includes(view);
}

export function InboxLiveProvider() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const store = useStore();
  const setStatus = useSetAtom(inboxLiveStatusAtom);
  const status = useAtomValue(inboxLiveStatusAtom);
  const sound = useAtomValue(inboxSoundAtom);
  const { data: channels } = useInboxChannels();

  const routerRef = React.useRef(router);
  React.useEffect(() => {
    routerRef.current = router;
  }, [router]);

  React.useEffect(() => {
    let es: EventSource | null = null;
    let lastId = 0; // the stream's position, from event ids
    let errors = 0;
    let resumed = false; // this connection resumed from lastId
    let caughtUp = false; // this connection has sent its first heartbeat
    let stopped = false;
    let lastHeardAt = Date.now(); // the last event of any kind
    let pending: InboxNotificationData[] = [];
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let countsTimer: ReturnType<typeof setTimeout> | undefined;
    let pingTimer: ReturnType<typeof setTimeout> | undefined;

    const refreshCounts = () => {
      clearTimeout(countsTimer);
      countsTimer = setTimeout(
        () => queryClient.invalidateQueries({ queryKey: INBOX_CHANNELS_KEY }),
        COUNTS_DEBOUNCE_MS
      );
    };
    const refetchAll = () => {
      queryClient.invalidateQueries({ queryKey: INBOX_CHANNELS_KEY });
      queryClient.invalidateQueries({ queryKey: INBOX_FEED_KEY });
    };

    const ping = () => {
      pingTimer = undefined;
      const batch = pending;
      pending = [];
      // An Inbox pop-out in another window shows them (lib/inbox-window.ts).
      if (inboxPingsElsewhere()) return;
      const chans = queryClient.getQueryData<InboxChannelsData>(INBOX_CHANNELS_KEY);
      const view = viewOnScreen();
      // The rules phone pushes follow too (lib/inbox-ping.ts).
      const loud = batch.filter((n) => pingWorthy(n, chans) && !onScreen(n, view));
      if (loud.length === 0) return;
      const one = loud.length === 1 ? loud[0] : null;
      const { title, body, href } = batchPing(loud);
      // Alerts of one timeframe: a dot in its colour on the toast, its emoji on
      // the desktop notification (docs/inbox-timeframe-colors-plan.md).
      const tf = pingTimeframe(loud);

      // A pop-out's feed shows each alert as it lands: no toast there.
      if (store.get(inboxToastsAtom) && !isInboxPopout) {
        // A failed or skipped job looks like one.
        const level = one?.system?.level;
        const show = level === "error" ? toast.error : level === "warning" ? toast.warning : toast;
        show(title, {
          description: body || undefined,
          icon: level !== "error" && level !== "warning" && tf ? <TimeframeDot timeframe={tf} className="size-2.5" /> : undefined,
          action: { label: "View", onClick: () => routerRef.current.push(href) },
        });
      }
      if (
        store.get(inboxDesktopAtom) &&
        document.visibilityState === "hidden" &&
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      ) {
        try {
          const desktop = new Notification(withTimeframeEmoji({ title, body, href }, loud).title, { body });
          desktop.onclick = () => {
            window.focus();
            routerRef.current.push(href);
            desktop.close();
          };
        } catch {
          // e.g. a browser that only allows notifications from a service worker
        }
      }
      if (store.get(inboxSoundAtom)) playInboxChime();
    };

    const connect = () => {
      resumed = lastId > 0;
      caughtUp = false;
      es = new EventSource(resumed ? `${STREAM_URL}?after=${lastId}` : STREAM_URL);

      es.addEventListener("notification", (e) => {
        let n: InboxNotificationData;
        try {
          n = JSON.parse((e as MessageEvent<string>).data);
        } catch {
          return;
        }
        lastHeardAt = Date.now();
        lastId = Math.max(lastId, n.id);
        addToFeeds(queryClient, n);
        refreshCounts();
        pending.push(n);
        pingTimer ??= setTimeout(ping, PING_BATCH_MS);
      });

      es.addEventListener("heartbeat", (e) => {
        let hb: { latestId: number; resync: boolean };
        try {
          hb = JSON.parse((e as MessageEvent<string>).data);
        } catch {
          return;
        }
        lastHeardAt = Date.now();
        lastId = Math.max(lastId, hb.latestId);
        errors = 0;
        setStatus("live");
        if (!caughtUp) {
          caughtUp = true;
          // A fresh connection starts at "now": refetch to cover anything
          // stored since the page loaded. A resumed one was backfilled, unless
          // it was too far behind.
          if (!resumed || hb.resync) refetchAll();
          else refreshCounts();
        }
      });

      es.onerror = () => {
        if (stopped) return;
        errors += 1;
        caughtUp = false;
        if (errors >= ERRORS_BEFORE_FALLBACK) setStatus("reconnecting");
        // A dropped stream reconnects by itself (sending Last-Event-ID). If
        // the browser gave up instead (an HTTP error), reconnect ourselves.
        if (es && es.readyState === EventSource.CLOSED) {
          es.close();
          retryTimer = setTimeout(connect, Math.min(30_000, 1_000 * 2 ** Math.min(errors, 5)));
        }
      };
    };

    // A page the browser keeps for Back (the back/forward cache) would hold
    // its stream open, and over HTTP/1.1 each one takes one of the six
    // connections a browser allows per host: after six full page loads the
    // next one hung. Close it on the way out; resume if the page comes back.
    const onPageHide = () => {
      es?.close();
      es = null;
      clearTimeout(retryTimer);
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted && !stopped && !es) connect();
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);

    // Back in front after a while away. iOS suspends a backgrounded app (the
    // phone app, docs/phone-app-plan.md) and its stream can be dead without an
    // error: the server sends a heartbeat every 20 s, so silence past
    // STALE_STREAM_MS means reconnect (resuming from lastId, which backfills).
    const onVisible = () => {
      if (document.visibilityState !== "visible" || stopped) return;
      if (Date.now() - lastHeardAt < STALE_STREAM_MS) return;
      es?.close();
      clearTimeout(retryTimer);
      lastHeardAt = Date.now();
      connect();
    };
    document.addEventListener("visibilitychange", onVisible);

    connect();
    return () => {
      stopped = true;
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisible);
      es?.close();
      clearTimeout(retryTimer);
      clearTimeout(countsTimer);
      clearTimeout(pingTimer);
    };
  }, [queryClient, setStatus, store]);

  // Fallback while the stream is down.
  React.useEffect(() => {
    if (status !== "reconnecting") return;
    const t = setInterval(() => {
      queryClient.invalidateQueries({ queryKey: INBOX_CHANNELS_KEY });
      queryClient.invalidateQueries({ queryKey: INBOX_FEED_KEY });
    }, INBOX_FALLBACK_POLL_MS);
    return () => clearInterval(t);
  }, [status, queryClient]);

  // Browsers only allow sound after a click or key press on the page.
  React.useEffect(() => {
    if (!sound) return;
    const unlock = () => unlockInboxSound();
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [sound]);

  // "(3) Kovich Stock Alerts": the sidebar badge's count on the tab. Next
  // rewrites the title on navigation, so re-apply it whenever <head> changes.
  const unread = inboxBadgeCount(channels);
  React.useEffect(() => {
    const strip = (t: string) => t.replace(/^\(\d+\+?\) /, "");
    const apply = () => {
      const base = strip(document.title);
      const want = unread > 0 ? `(${unread > 99 ? "99+" : unread}) ${base}` : base;
      if (document.title !== want) document.title = want;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      document.title = strip(document.title);
    };
  }, [unread]);

  return null;
}
