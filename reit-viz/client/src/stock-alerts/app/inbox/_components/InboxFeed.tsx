// Ported from stockalert/apps/ui/web/app/inbox/_components/InboxFeed.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import { useRouter } from "@/stock-alerts/lib/nav";
import { toast } from "sonner";
import { Button } from "@/stock-alerts/components/ui/button";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { AlertCard, copyNotification, type CardChannel } from "@/stock-alerts/components/inbox/alert-card";
import { useInboxFeed, useMarkInboxRead, useStarInboxNotification } from "@/stock-alerts/lib/hooks/useInbox";
import { shortcutAllowed } from "@/stock-alerts/lib/inbox-keys";
import { useInboxInView } from "@/stock-alerts/viz/inbox-window";
import type { InboxNotificationData } from "@/stock-alerts/actions/inbox-actions";

function scrollToCard(id: number) {
  const el = document.querySelector<HTMLElement>(`[data-inbox-card="${id}"]`);
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest" });
}

/**
 * One view's feed. Mount it with a key per view (channel, All alerts or
 * Starred): the "new since you last looked" line is the read position seen
 * when the view opened, and opening an unfiltered view marks it read up to
 * the newest alert shown, as do alerts that arrive while it's on screen (in
 * view: the page is visible, see lib/inbox-window.ts). The
 * Starred view isn't read-tracked. Handles the alert shortcuts (lib/inbox-keys.ts).
 */
export function InboxFeed({
  channelId,
  starred = false,
  timeframes,
  ticker,
  channels,
  emptyHint,
  onOpened,
}: {
  channelId: string; // "" = All alerts (or Starred)
  starred?: boolean;
  timeframes: string[];
  ticker: string;
  channels: Map<string, CardChannel>;
  /** Shown under "Nothing here yet" for an unfiltered empty view. */
  emptyHint?: React.ReactNode;
  /** Told the view's read position from when it opened, once known (the
   *  timeframe filter counts alerts after it). */
  onOpened?: (readId: number) => void;
}) {
  const router = useRouter();
  const scope = channelId || "all";
  const filtered = timeframes.length > 0 || ticker !== "";
  const feed = useInboxFeed({ channelId, timeframes, ticker, starred });
  const items = React.useMemo(() => feed.data?.pages.flatMap((p) => p.notifications) ?? [], [feed.data]);
  const lastRead = feed.data?.pages[0]?.lastReadId ?? 0;

  // The read position when the view opened, from the first page fetched
  // after mount (not a cached one from an earlier visit). It stays put while
  // the view is open, so alerts that arrive meanwhile also land above it.
  const [dividerAfter, setDividerAfter] = React.useState<number | null>(null);
  if (dividerAfter === null && feed.isFetchedAfterMount && feed.data) {
    setDividerAfter(lastRead);
  }
  React.useEffect(() => {
    if (dividerAfter !== null) onOpened?.(dividerAfter);
  }, [dividerAfter, onOpened]);

  const { mutate: markRead } = useMarkInboxRead();
  const visible = useInboxInView();
  const marked = React.useRef(0);
  const newestId = items[0]?.id ?? 0;
  React.useEffect(() => {
    // A filtered view is a search, not a read of the channel.
    if (starred || filtered || !visible || !feed.isFetchedAfterMount) return;
    if (newestId <= Math.max(marked.current, lastRead)) return;
    marked.current = newestId;
    markRead({ scope, upToId: newestId });
  }, [starred, filtered, visible, feed.isFetchedAfterMount, newestId, lastRead, scope, markRead]);

  const { mutate: star } = useStarInboxNotification();
  const toggleStar = React.useCallback(
    (n: InboxNotificationData) =>
      star(
        { id: n.id, starred: !n.starred },
        { onSuccess: (res) => (res.ok ? undefined : toast.error(res.error)) }
      ),
    [star]
  );

  // Keyboard selection (j/k). Kept as an id, so it survives new alerts
  // arriving above it.
  const [selectedId, setSelectedId] = React.useState<number | null>(null);
  const selected = items.find((n) => n.id === selectedId) ?? null;
  const keyState = React.useRef({ items, selected, feed, toggleStar, router });
  React.useEffect(() => {
    keyState.current = { items, selected, feed, toggleStar, router };
  });

  React.useEffect(() => {
    const select = (n: InboxNotificationData | undefined) => {
      if (!n) return;
      setSelectedId(n.id);
      requestAnimationFrame(() => scrollToCard(n.id));
    };
    const onKey = (e: KeyboardEvent) => {
      if (!shortcutAllowed(e)) return;
      const { items, selected, feed, toggleStar, router } = keyState.current;
      const at = selected ? items.indexOf(selected) : -1;
      switch (e.key) {
        case "j":
          e.preventDefault();
          if (at + 1 < items.length) select(items[at + 1]);
          else if (feed.hasNextPage && !feed.isFetchingNextPage) {
            void feed.fetchNextPage().then((r) => {
              const all = r.data?.pages.flatMap((p) => p.notifications) ?? [];
              select(all[at + 1]);
            });
          }
          break;
        case "k":
          e.preventDefault();
          select(items[Math.max(at - 1, 0)]);
          break;
        case "Escape":
          if (selected) setSelectedId(null);
          break;
        case "s":
          if (selected) {
            e.preventDefault();
            toggleStar(selected);
          }
          break;
        case "c":
          if (selected) {
            e.preventDefault();
            void copyNotification(selected);
          }
          break;
        case "e":
          if (selected?.alertId) {
            e.preventDefault();
            router.push(`/alerts/${selected.alertId}/edit`);
          }
          break;
        case "h":
          if (selected?.ticker && !selected.system && selected.source !== "test") {
            e.preventDefault();
            router.push(`/alerts/history?ticker=${encodeURIComponent(selected.ticker)}`);
          }
          break;
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  if (feed.isPending) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  if (feed.isError) {
    return (
      <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-4">
        <p className="text-sm text-destructive">{feed.error.message}</p>
      </div>
    );
  }
  if (items.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
        {filtered ? (
          "No alerts match these filters."
        ) : starred ? (
          <div className="space-y-1">
            <p className="font-medium text-foreground">No starred alerts</p>
            <p>Star an alert (the star on its card, or s) to keep it here. Starred alerts are kept past retention.</p>
          </div>
        ) : (
          <div className="space-y-1">
            <p className="font-medium text-foreground">Nothing here yet</p>
            {emptyHint}
          </div>
        )}
      </div>
    );
  }

  const divider = dividerAfter ?? 0;
  return (
    <div className="space-y-3">
      {items.map((n, i) => (
        <React.Fragment key={n.id}>
          {!starred && divider > 0 && i > 0 && items[i - 1].id > divider && n.id <= divider && (
            <div className="flex items-center gap-3 py-1" role="separator">
              <span className="h-px flex-1 bg-primary/40" />
              <span className="text-xs font-medium text-primary">New since you last looked</span>
              <span className="h-px flex-1 bg-primary/40" />
            </div>
          )}
          <AlertCard
            notification={n}
            channels={channels}
            accentChannelId={channelId}
            showChannels={channelId === ""}
            onToggleStar={() => toggleStar(n)}
            selected={n.id === selectedId}
          />
        </React.Fragment>
      ))}
      <div className="flex justify-center pt-2">
        {feed.hasNextPage ? (
          <Button variant="outline" onClick={() => feed.fetchNextPage()} disabled={feed.isFetchingNextPage}>
            {feed.isFetchingNextPage ? "Loading…" : "Load older"}
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">
            {starred
              ? "That's everything. Starred alerts stay until you unstar them."
              : "That's everything. Alerts are kept for 90 days unless the server is set otherwise; starred ones stay."}
          </p>
        )}
      </div>
    </div>
  );
}
