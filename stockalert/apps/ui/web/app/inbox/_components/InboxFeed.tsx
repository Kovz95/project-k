"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertCard, type CardChannel } from "@/components/inbox/alert-card";
import { useInboxFeed, useMarkInboxRead } from "@/lib/hooks/useInbox";

function useDocumentVisible() {
  return React.useSyncExternalStore(
    (onChange) => {
      document.addEventListener("visibilitychange", onChange);
      return () => document.removeEventListener("visibilitychange", onChange);
    },
    () => document.visibilityState === "visible",
    () => true
  );
}

/**
 * One view's feed. Mount it with a key per view (channel or All alerts): the
 * "new since you last looked" line is the read position seen when the view
 * opened, and opening an unfiltered view marks it read up to the newest
 * alert shown, as do alerts that arrive while it's on screen.
 */
export function InboxFeed({
  channelId,
  timeframes,
  ticker,
  channels,
  emptyHint,
}: {
  channelId: string; // "" = All alerts
  timeframes: string[];
  ticker: string;
  channels: Map<string, CardChannel>;
  /** Shown under "Nothing here yet" for an unfiltered empty view. */
  emptyHint?: React.ReactNode;
}) {
  const scope = channelId || "all";
  const filtered = timeframes.length > 0 || ticker !== "";
  const feed = useInboxFeed({ channelId, timeframes, ticker });
  const items = React.useMemo(() => feed.data?.pages.flatMap((p) => p.notifications) ?? [], [feed.data]);
  const lastRead = feed.data?.pages[0]?.lastReadId ?? 0;

  // The read position when the view opened, from the first page fetched
  // after mount (not a cached one from an earlier visit). It stays put while
  // the view is open, so alerts that arrive meanwhile also land above it.
  const [dividerAfter, setDividerAfter] = React.useState<number | null>(null);
  if (dividerAfter === null && feed.isFetchedAfterMount && feed.data) {
    setDividerAfter(lastRead);
  }

  const { mutate: markRead } = useMarkInboxRead();
  const visible = useDocumentVisible();
  const marked = React.useRef(0);
  const newestId = items[0]?.id ?? 0;
  React.useEffect(() => {
    // A filtered view is a search, not a read of the channel.
    if (filtered || !visible || !feed.isFetchedAfterMount) return;
    if (newestId <= Math.max(marked.current, lastRead)) return;
    marked.current = newestId;
    markRead({ scope, upToId: newestId });
  }, [filtered, visible, feed.isFetchedAfterMount, newestId, lastRead, scope, markRead]);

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
          {divider > 0 && i > 0 && items[i - 1].id > divider && n.id <= divider && (
            <div className="flex items-center gap-3 py-1" role="separator">
              <span className="h-px flex-1 bg-primary/40" />
              <span className="text-xs font-medium text-primary">New since you last looked</span>
              <span className="h-px flex-1 bg-primary/40" />
            </div>
          )}
          <AlertCard notification={n} channels={channels} accentChannelId={channelId} showChannels={channelId === ""} />
        </React.Fragment>
      ))}
      <div className="flex justify-center pt-2">
        {feed.hasNextPage ? (
          <Button variant="outline" onClick={() => feed.fetchNextPage()} disabled={feed.isFetchingNextPage}>
            {feed.isFetchingNextPage ? "Loading…" : "Load older"}
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">That&apos;s everything. Alerts are kept for 90 days unless the server is set otherwise.</p>
        )}
      </div>
    </div>
  );
}
