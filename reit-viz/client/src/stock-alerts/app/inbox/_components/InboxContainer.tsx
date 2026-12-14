// Ported from stockalert/apps/ui/web/app/inbox/_components/InboxContainer.tsx (the Next UI, deleted in P8 Step 5).
import * as React from "react";
import Link from "@/stock-alerts/lib/nav";
import { usePathname, useRouter, useSearchParams } from "@/stock-alerts/lib/nav";
import { toast } from "sonner";
import { BellOffIcon, CheckCheckIcon, SearchIcon, StarIcon } from "lucide-react";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/stock-alerts/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/stock-alerts/components/ui/toggle-group";
import { useInboxChannels, useInboxTimeframeCounts, useMarkInboxRead } from "@/stock-alerts/lib/hooks/useInbox";
import { ChannelDot } from "@/stock-alerts/components/inbox/channel-color";
import { TimeframeDot } from "@/stock-alerts/components/inbox/timeframe-color";
import { InboxLiveStatus } from "@/stock-alerts/components/inbox/inbox-live-status";
import { InboxNotifySettings } from "@/stock-alerts/components/inbox/inbox-notify-settings";
import { groupChannels } from "@/stock-alerts/components/inbox/channel-groups";
import type { CardChannel } from "@/stock-alerts/components/inbox/alert-card";
import { shortcutAllowed } from "@/stock-alerts/lib/inbox-keys";
import { InboxWindowControls, isInboxPopout } from "@/stock-alerts/viz/inbox-window";
import { isPhoneApp } from "@/lib/phoneApp";
import { cn } from "@/lib/utils";
import type { InboxChannelsData } from "@/stock-alerts/actions/inbox-actions";
import { InboxChannelList, STARRED_VIEW } from "@/stock-alerts/app/inbox/_components/InboxChannelList";
import { InboxFeed } from "@/stock-alerts/app/inbox/_components/InboxFeed";
import { InboxShortcutsDialog } from "@/stock-alerts/app/inbox/_components/InboxShortcutsDialog";

const TIMEFRAME_CHIPS = [
  { value: "hourly", label: "1h" },
  { value: "daily", label: "1d" },
  { value: "weekly", label: "1wk" },
  { value: "monthly", label: "1mo" },
];

/** Select values can't be "": All alerts goes by this one. */
const ALL_VIEW = "all";

/** Narrower than this, the channel column becomes a dropdown. */
const NARROW_PX = 720;

/**
 * Is the inbox narrow (a phone, or viz's pop-out window)? Measured on the
 * element, so it follows the inbox's own width, not the window's. Starts wide
 * (as the server renders it) except in a pop-out, which is narrow from the start.
 */
function useNarrow(el: HTMLElement | null): boolean {
  const [narrow, setNarrow] = React.useState(isInboxPopout);
  React.useEffect(() => {
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < NARROW_PX));
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return narrow;
}

/**
 * The visible height of the element's nearest scrolling ancestor (the
 * section's <main>, or the pop-out window), kept current. The channel column
 * is capped at it and scrolls on its own: it is sticky, so a column taller
 * than the screen would keep its last groups (Uncategorized sorts last) below
 * the fold however far the feed is scrolled.
 */
function useScrollerHeight(el: HTMLElement | null): number | null {
  const [height, setHeight] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!el) return;
    let scroller = el.parentElement;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const update = () => setHeight(scroller ? scroller.clientHeight : window.innerHeight);
    update();
    if (!scroller || typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [el]);
  return height;
}

/** The sticky column's top offset (top-4) plus a margin below it, in px. */
const COLUMN_INSET_PX = 32;

/**
 * A dropdown row's unread number, on every row: a pill when there are some (as
 * the wide inbox's channel list shows them; grey for a muted channel), a quiet
 * 0 when there are none. The phone app asked for a number beside each channel.
 */
function PickerCount({ count, muted }: { count: number; muted?: boolean }) {
  if (count <= 0) {
    return (
      <span className="ml-auto pl-2 text-xs tabular-nums text-muted-foreground" data-testid="inbox-picker-count">
        0
      </span>
    );
  }
  return (
    <span
      className={cn(
        "ml-auto min-w-5 shrink-0 rounded-full px-1.5 text-center text-xs font-medium tabular-nums",
        muted ? "bg-muted-foreground/15 text-muted-foreground" : "bg-primary text-primary-foreground"
      )}
      data-testid="inbox-picker-count"
    >
      {count > 999 ? "999+" : count}
    </span>
  );
}

/** The row's text fills the item, so its count sits at the right edge. The
 *  item's last child is Radix's ItemText (the first is the check mark). */
const PICKER_ROW = "[&>span:last-child]:min-w-0 [&>span:last-child]:flex-1";

/** The channel list as a dropdown, for a narrow inbox, where the list would
 *  push the alerts down. The closed dropdown shows the picked row, count and all.
 *  Channels with unread alerts come first, under "Unread" (in their usual order;
 *  a muted one stays in its group), and go back to their group once read. */
function InboxChannelPicker({
  data,
  selected,
  onSelect,
}: {
  data: InboxChannelsData | undefined;
  selected: string;
  onSelect: (view: string) => void;
}) {
  const channels = data?.channels ?? [];
  const unread = groupChannels(channels.filter((c) => !c.muted && c.unreadCount > 0)).flatMap((g) => g.channels);
  const rest = channels.filter((c) => !unread.includes(c));
  const row = (c: InboxChannelsData["channels"][number]) => (
    <SelectItem key={c.id} value={c.id} className={PICKER_ROW}>
      <span className="flex min-w-0 items-center gap-2">
        <ChannelDot color={c.color} />
        <span className="truncate">{c.name}</span>
        {c.muted && <BellOffIcon className="size-3.5 shrink-0 text-muted-foreground" aria-label="muted" />}
        <PickerCount count={c.unreadCount} muted={c.muted} />
      </span>
    </SelectItem>
  );
  return (
    <Select value={selected || ALL_VIEW} onValueChange={(v) => onSelect(v === ALL_VIEW ? "" : v)}>
      <SelectTrigger size="sm" className="w-full" aria-label="Channel">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_VIEW} className={PICKER_ROW}>
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate">All alerts</span>
            <PickerCount count={data?.allUnreadCount ?? 0} />
          </span>
        </SelectItem>
        <SelectItem value={STARRED_VIEW}>Starred</SelectItem>
        {unread.length > 0 && (
          <SelectGroup data-testid="inbox-picker-unread">
            <SelectLabel>Unread</SelectLabel>
            {unread.map(row)}
          </SelectGroup>
        )}
        {groupChannels(rest).map((g) => (
          <SelectGroup key={g.category || "-"}>
            <SelectLabel>{g.label}</SelectLabel>
            {g.channels.map(row)}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

const noopSubscribe = () => () => {};

/** False on the server and while hydrating, true after. */
function useHydrated() {
  return React.useSyncExternalStore(noopSubscribe, () => true, () => false);
}

export function InboxContainer() {
  // This tree sits in a Suspense boundary, which hydrates after the sidebar;
  // by then the sidebar badge may have filled the channel query, and the
  // client's first render would differ from the server's. Render the same
  // placeholder as the server until hydration is done.
  const hydrated = useHydrated();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const channelsQ = useInboxChannels();
  const { mutate: markRead, isPending: marking } = useMarkInboxRead();

  const [timeframes, setTimeframes] = React.useState<string[]>([]);
  const [tickerInput, setTickerInput] = React.useState("");
  const [helpOpen, setHelpOpen] = React.useState(false);
  const [rootEl, setRootEl] = React.useState<HTMLDivElement | null>(null);
  const narrow = useNarrow(rootEl);
  const scrollerHeight = useScrollerHeight(rootEl);
  const searchRef = React.useRef<HTMLInputElement>(null);
  const ticker = useDebounced(tickerInput.trim(), 300);

  const channels = React.useMemo(() => channelsQ.data?.channels ?? [], [channelsQ.data]);
  const cardChannels = React.useMemo(
    () => new Map<string, CardChannel>(channels.map((c) => [c.id, { id: c.id, name: c.name, color: c.color }])),
    [channels]
  );
  const requested = searchParams.get("channel") ?? "";
  const starred = requested === "" && searchParams.get("view") === STARRED_VIEW;
  const current = channels.find((c) => c.id === requested);
  // Until the channel list arrives a ?channel= view can't be checked, and
  // showing (and marking read) All alerts meanwhile would be wrong.
  const waitingForChannels = requested !== "" && !channelsQ.data;
  const unknownChannel = requested !== "" && !!channelsQ.data && !current;
  const channelId = current?.id ?? "";
  const view = starred ? STARRED_VIEW : channelId; // as InboxChannelList names it
  const feedKey = starred ? STARRED_VIEW : channelId || "all"; // InboxFeed remounts per view

  // The timeframe filter's numbers: alerts newer than the view's read position
  // when it opened. Opening a view marks it read, so counting from the live
  // position would show nothing; this way the numbers are what was unread on
  // opening (the alerts above the "new" line), plus any that arrive meanwhile.
  const [opened, setOpened] = React.useState<{ view: string; readId: number } | null>(null);
  const onOpened = React.useCallback((readId: number) => setOpened({ view: feedKey, readId }), [feedKey]);
  const countsFrom = !starred && opened?.view === feedKey ? opened.readId : null;
  const timeframeCounts = useInboxTimeframeCounts(channelId, countsFrom);
  const tfCount = (tf: string) => (countsFrom === null ? 0 : (timeframeCounts.data?.counts[tf] ?? 0));

  /** Opens a view: "" (All alerts), STARRED_VIEW, or a channel id. */
  function select(next: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("channel");
    params.delete("view");
    if (next === STARRED_VIEW) params.set("view", STARRED_VIEW);
    else if (next) params.set("channel", next);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  const unread = starred ? 0 : current ? current.unreadCount : (channelsQ.data?.allUnreadCount ?? 0);

  function markAllRead() {
    const newest = timeframeCounts.data?.newestId;
    markRead(
      { scope: channelId || "all", upToId: 0 },
      {
        onSuccess: (res) => {
          if (!res.ok) {
            toast.error(res.error);
            return;
          }
          // The timeframe numbers count from the opening position: move it
          // past what was just marked read.
          if (newest !== undefined) {
            setOpened((o) => (o && o.view === feedKey ? { ...o, readId: Math.max(o.readId, newest) } : o));
          }
        },
      }
    );
  }

  // Page shortcuts (lib/inbox-keys.ts); InboxFeed handles the alert ones.
  const views = React.useMemo(
    () => ["", STARRED_VIEW, ...groupChannels(channels).flatMap((g) => g.channels.map((c) => c.id))],
    [channels]
  );
  const pageKeys = React.useRef({ views, view, unread, marking, select, markAllRead });
  React.useEffect(() => {
    pageKeys.current = { views, view, unread, marking, select, markAllRead };
  });
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!shortcutAllowed(e)) return;
      const { views, view, unread, marking, select, markAllRead } = pageKeys.current;
      switch (e.key) {
        case "[":
        case "]": {
          e.preventDefault();
          const at = Math.max(views.indexOf(view), 0);
          const step = e.key === "]" ? 1 : -1;
          select(views[(at + step + views.length) % views.length]);
          break;
        }
        case "/":
          e.preventDefault();
          searchRef.current?.focus();
          break;
        case "r":
          if (unread > 0 && !marking) {
            e.preventDefault();
            markAllRead();
          }
          break;
        case "?":
          e.preventDefault();
          setHelpOpen(true);
          break;
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const emptyHint = starred ? undefined : current ? (
    current.routeCount + current.ruleCount === 0 ? (
      <p>
        This channel has no routes or rules, so nothing is sent to it.{" "}
        <Link href="/inbox/channels" className="underline underline-offset-2">
          Set them up
        </Link>
        .
      </p>
    ) : (
      <p>Alerts routed to this channel will appear here.</p>
    )
  ) : (
    <p>Triggered alerts appear here as the scheduler runs: daily runs fire 40 minutes after each exchange closes.</p>
  );

  if (!hydrated) {
    return (
      <div className="px-4 py-6 lg:px-6">
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  return (
    <div ref={setRootEl} className="px-4 py-6 lg:px-6">
      <div className={cn("grid gap-6", !narrow && "grid-cols-[15rem_minmax(0,1fr)]")}>
        {narrow ? (
          <InboxChannelPicker data={channelsQ.data} selected={view} onSelect={select} />
        ) : (
          <aside
            className="sticky top-4 self-start overflow-y-auto overscroll-contain"
            style={scrollerHeight ? { maxHeight: Math.max(240, scrollerHeight - COLUMN_INSET_PX) } : undefined}
          >
            <InboxChannelList
              data={channelsQ.data}
              isLoading={channelsQ.isPending}
              selected={view}
              onSelect={select}
            />
          </aside>
        )}

        <section className="min-w-0 space-y-4">
          <header className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                <h1 className="flex items-center gap-2 text-2xl font-semibold">
                  {current && <ChannelDot color={current.color} className="size-3" />}
                  {starred && <StarIcon className="size-5 fill-current text-amber-500" aria-hidden />}
                  <span className="truncate">{current ? current.name : starred ? "Starred" : "All alerts"}</span>
                </h1>
                <p className="text-sm text-muted-foreground">
                  {current?.description ||
                    (current
                      ? ""
                      : starred
                        ? "Alerts you starred, from every channel. They're kept until you unstar them."
                        : "Every triggered alert, whichever channels it went to.")}
                  {unread > 0 && (
                    <span className="ml-1 font-medium text-foreground">
                      {current?.description || !current ? "· " : ""}
                      {unread} unread
                    </span>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <InboxLiveStatus />
                <InboxWindowControls />
                {/* Keyboard shortcuts: not on the phone app (docs/phone-app-plan.md). */}
                {!isPhoneApp && <InboxShortcutsDialog open={helpOpen} onOpenChange={setHelpOpen} />}
                <InboxNotifySettings />
                {!starred && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={markAllRead}
                    disabled={unread === 0 || marking}
                    title="Mark all read (r)"
                  >
                    <CheckCheckIcon />
                    Mark all read
                  </Button>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <ToggleGroup
                type="multiple"
                variant="outline"
                size="sm"
                value={timeframes}
                onValueChange={setTimeframes}
                aria-label="Timeframes"
              >
                {TIMEFRAME_CHIPS.map((t) => {
                  const n = tfCount(t.value);
                  return (
                    <ToggleGroupItem
                      key={t.value}
                      value={t.value}
                      aria-label={n > 0 ? `${t.value}, ${n} unread` : t.value}
                      title={n > 0 ? `${n} unread ${t.value} alert${n === 1 ? "" : "s"}` : undefined}
                      className="gap-1.5 px-2.5 text-xs"
                      data-testid={`inbox-tf-${t.value}`}
                    >
                      <TimeframeDot timeframe={t.value} />
                      {t.label}
                      {n > 0 && (
                        <span
                          className="min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-medium text-primary-foreground tabular-nums"
                          data-testid={`inbox-tf-count-${t.value}`}
                        >
                          {n > 99 ? "99+" : n}
                        </span>
                      )}
                    </ToggleGroupItem>
                  );
                })}
              </ToggleGroup>
              <div className="relative w-full max-w-56">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  ref={searchRef}
                  value={tickerInput}
                  onChange={(e) => setTickerInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") e.currentTarget.blur(); // back to the shortcuts
                  }}
                  placeholder="Ticker"
                  title="Filter by ticker (/)"
                  className="h-8 pl-8"
                  aria-label="Filter by ticker"
                />
              </div>
              {(timeframes.length > 0 || tickerInput) && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setTimeframes([]);
                    setTickerInput("");
                  }}
                >
                  Clear filters
                </Button>
              )}
            </div>
          </header>

          {unknownChannel && (
            <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
              That channel no longer exists. Showing All alerts.
            </div>
          )}

          {waitingForChannels ? (
            <Skeleton className="h-64 w-full" />
          ) : (
            <InboxFeed
              key={feedKey}
              channelId={channelId}
              starred={starred}
              timeframes={timeframes}
              ticker={ticker}
              channels={cardChannels}
              emptyHint={emptyHint}
              onOpened={onOpened}
            />
          )}
        </section>
      </div>
    </div>
  );
}
