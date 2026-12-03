"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { CheckCheckIcon, SearchIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useInboxChannels, useMarkInboxRead } from "@/lib/hooks/useInbox";
import { ChannelDot } from "@/components/inbox/channel-color";
import { InboxLiveStatus } from "@/components/inbox/inbox-live-status";
import { InboxNotifySettings } from "@/components/inbox/inbox-notify-settings";
import type { CardChannel } from "@/components/inbox/alert-card";
import { InboxChannelList } from "./InboxChannelList";
import { InboxFeed } from "./InboxFeed";

const TIMEFRAME_CHIPS = [
  { value: "hourly", label: "1h" },
  { value: "daily", label: "1d" },
  { value: "weekly", label: "1wk" },
  { value: "monthly", label: "1mo" },
];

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
  const ticker = useDebounced(tickerInput.trim(), 300);

  const channels = React.useMemo(() => channelsQ.data?.channels ?? [], [channelsQ.data]);
  const cardChannels = React.useMemo(
    () => new Map<string, CardChannel>(channels.map((c) => [c.id, { id: c.id, name: c.name, color: c.color }])),
    [channels]
  );
  const requested = searchParams.get("channel") ?? "";
  const current = channels.find((c) => c.id === requested);
  // Until the channel list arrives a ?channel= view can't be checked, and
  // showing (and marking read) All alerts meanwhile would be wrong.
  const waitingForChannels = requested !== "" && !channelsQ.data;
  const unknownChannel = requested !== "" && !!channelsQ.data && !current;
  const channelId = current?.id ?? "";

  function select(id: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (id) params.set("channel", id);
    else params.delete("channel");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  const unread = current ? current.unreadCount : (channelsQ.data?.allUnreadCount ?? 0);

  function markAllRead() {
    markRead(
      { scope: channelId || "all", upToId: 0 },
      { onSuccess: (res) => (res.ok ? undefined : toast.error(res.error)) }
    );
  }

  const emptyHint = current ? (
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
    <div className="px-4 py-6 lg:px-6">
      <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <aside className="lg:sticky lg:top-4 lg:self-start">
          <InboxChannelList
            data={channelsQ.data}
            isLoading={channelsQ.isPending}
            selected={channelId}
            onSelect={select}
          />
        </aside>

        <section className="min-w-0 space-y-4">
          <header className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                <h1 className="flex items-center gap-2 text-2xl font-semibold">
                  {current && <ChannelDot color={current.color} className="size-3" />}
                  <span className="truncate">{current ? current.name : "All alerts"}</span>
                </h1>
                <p className="text-sm text-muted-foreground">
                  {current?.description ||
                    (current ? "" : "Every triggered alert, whichever channels it went to.")}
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
                <InboxNotifySettings />
                <Button size="sm" variant="outline" onClick={markAllRead} disabled={unread === 0 || marking}>
                  <CheckCheckIcon />
                  Mark all read
                </Button>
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
                {TIMEFRAME_CHIPS.map((t) => (
                  <ToggleGroupItem key={t.value} value={t.value} aria-label={t.value} className="px-2.5 text-xs">
                    {t.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <div className="relative w-full max-w-56">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={tickerInput}
                  onChange={(e) => setTickerInput(e.target.value)}
                  placeholder="Ticker"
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
              key={channelId || "all"}
              channelId={channelId}
              timeframes={timeframes}
              ticker={ticker}
              channels={cardChannels}
              emptyHint={emptyHint}
            />
          )}
        </section>
      </div>
    </div>
  );
}
