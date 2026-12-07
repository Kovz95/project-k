// Ported from stockalert/apps/ui/web/lib/hooks/useInbox.ts (the Next UI, deleted in P8 Step 5).
import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  copyInboxRoutes,
  createInboxChannel,
  deleteInboxChannel,
  getInboxTimeframeCounts,
  getRouteMatrix,
  importInboxFromDiscord,
  listChannelRules,
  listInboxChannels,
  listInboxNotifications,
  markInboxRead,
  previewInboxRouting,
  reorderInboxChannels,
  sendInboxTestNotification,
  setChannelRules,
  setInboxRoute,
  starInboxNotification,
  updateInboxChannel,
  type InboxFeedPage,
  type InboxResult,
  type InboxRuleKind,
} from "@/stock-alerts/actions/inbox-actions";

/** Every inbox query lives under this key; mutations invalidate all of it,
 *  because a change in one place (rules) moves counts shown in another (the
 *  channel list). */
export const INBOX_KEY = ["inbox"] as const;
export const INBOX_CHANNELS_KEY = [...INBOX_KEY, "channels"] as const;
export const INBOX_ROUTES_KEY = [...INBOX_KEY, "routes"] as const;
export const INBOX_RULES_KEY = [...INBOX_KEY, "rules"] as const;
export const INBOX_FEED_KEY = [...INBOX_KEY, "feed"] as const;

/** New alerts arrive over the live stream (components/inbox/inbox-live-provider.tsx),
 *  which updates these queries. While the stream is down the provider
 *  refetches them this often instead. */
export const INBOX_FALLBACK_POLL_MS = 30_000;

export function useInboxChannels() {
  return useQuery({ queryKey: INBOX_CHANNELS_KEY, queryFn: listInboxChannels });
}

/**
 * One view's alerts newer than afterId, by timeframe: the numbers on the
 * Inbox's timeframe filter (channelId "" = All alerts; null afterId = not
 * known yet). Kept under the channel list's key, so whatever refreshes the
 * unread counts (a live alert, marking read, any inbox change) refreshes these.
 */
export function useInboxTimeframeCounts(channelId: string, afterId: number | null) {
  return useQuery({
    queryKey: [...INBOX_CHANNELS_KEY, "timeframes", channelId, afterId],
    queryFn: () => getInboxTimeframeCounts(channelId, afterId ?? 0),
    enabled: afterId !== null,
  });
}

export type InboxFeedFilter = {
  channelId: string; // "" = All alerts (or Starred, with starred set)
  timeframes: string[];
  ticker: string;
  /** The Starred view: starred notifications from every channel. */
  starred?: boolean;
};

/** A feed query's key: [..INBOX_FEED_KEY, channelId, timeframes joined by ",",
 *  ticker, "starred" | ""]. The live provider reads these positions. */
export function inboxFeedKey(filter: InboxFeedFilter) {
  return [
    ...INBOX_FEED_KEY,
    filter.channelId,
    filter.timeframes.join(","),
    filter.ticker,
    filter.starred ? "starred" : "",
  ] as const;
}

/** Is this feed query the Starred view? */
export function isStarredFeedKey(key: readonly unknown[]): boolean {
  return key[5] === "starred";
}

/**
 * A feed, newest first, with "Load older" pages. The live provider adds new
 * alerts to the first page; a refetch reloads the loaded pages from the newest.
 */
export function useInboxFeed(filter: InboxFeedFilter) {
  return useInfiniteQuery({
    queryKey: inboxFeedKey(filter),
    queryFn: ({ pageParam }) =>
      listInboxNotifications({ ...filter, beforeId: pageParam, limit: 50 }),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.nextBeforeId > 0 ? last.nextBeforeId : undefined),
  });
}

/** Sets one notification's star in every cached feed. */
function setStarredInFeeds(queryClient: QueryClient, id: number, starred: boolean) {
  queryClient.setQueriesData<InfiniteData<InboxFeedPage, number>>({ queryKey: INBOX_FEED_KEY }, (old) => {
    if (!old) return old;
    let changed = false;
    const pages = old.pages.map((p) => {
      if (!p.notifications.some((n) => n.id === id && n.starred !== starred)) return p;
      changed = true;
      return { ...p, notifications: p.notifications.map((n) => (n.id === id ? { ...n, starred } : n)) };
    });
    return changed ? { ...old, pages } : old;
  });
}

/**
 * Stars or unstars a notification, showing it at once in every cached feed.
 * The Starred view is refetched the next time it opens rather than now, so a
 * card unstarred there stays put and can be starred again.
 */
export function useStarInboxNotification() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, starred }: { id: number; starred: boolean }) => starInboxNotification(id, starred),
    onMutate: ({ id, starred }) => setStarredInFeeds(queryClient, id, starred),
    onSuccess: (res, { id, starred }) => {
      if (!res.ok) setStarredInFeeds(queryClient, id, !starred);
    },
    onError: (_err, { id, starred }) => setStarredInFeeds(queryClient, id, !starred),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: INBOX_CHANNELS_KEY }); // the Starred count
      queryClient.invalidateQueries({
        queryKey: INBOX_FEED_KEY,
        predicate: (q) => isStarredFeedKey(q.queryKey),
        refetchType: "none",
      });
    },
  });
}

/** Marks a view read; refreshes the unread counts but not the feed. */
export function useMarkInboxRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ scope, upToId }: { scope: string; upToId: number }) => markInboxRead(scope, upToId),
    onSuccess: (res) => {
      if (res.ok) queryClient.invalidateQueries({ queryKey: INBOX_CHANNELS_KEY });
    },
  });
}

export function useInboxRouteMatrix() {
  return useQuery({ queryKey: INBOX_ROUTES_KEY, queryFn: getRouteMatrix });
}

/** Every channel's rules; the tabs pick out the kinds they edit. */
export function useInboxRules() {
  return useQuery({ queryKey: INBOX_RULES_KEY, queryFn: () => listChannelRules("") });
}

/** A mutation that refreshes every inbox query once it succeeds. */
function useInboxMutation<TArgs, TData>(fn: (args: TArgs) => Promise<InboxResult<TData>>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (res) => {
      if (res.ok) queryClient.invalidateQueries({ queryKey: INBOX_KEY });
    },
  });
}

export function useCreateInboxChannel() {
  return useInboxMutation(createInboxChannel);
}

export function useUpdateInboxChannel() {
  return useInboxMutation(
    ({ id, patch }: { id: string; patch: Parameters<typeof updateInboxChannel>[1] }) =>
      updateInboxChannel(id, patch)
  );
}

export function useDeleteInboxChannel() {
  return useInboxMutation(deleteInboxChannel);
}

export function useReorderInboxChannels() {
  return useInboxMutation(reorderInboxChannels);
}

export function useSetInboxRoute() {
  return useInboxMutation(
    ({ routeKey, timeframe, channelId }: { routeKey: string; timeframe: string; channelId: string }) =>
      setInboxRoute(routeKey, timeframe, channelId)
  );
}

export function useCopyInboxRoutes() {
  return useInboxMutation(({ from, to }: { from: string; to: string }) => copyInboxRoutes(from, to));
}

export function useSetChannelRules() {
  return useInboxMutation(
    ({
      channelId,
      rules,
      replaceKinds,
    }: {
      channelId: string;
      rules: { kind: InboxRuleKind; value: string; timeframes: string[] }[];
      replaceKinds: InboxRuleKind[];
    }) => setChannelRules(channelId, rules, replaceKinds)
  );
}

export function useImportInboxFromDiscord() {
  return useInboxMutation(importInboxFromDiscord);
}

/** Read-only tools: nothing to invalidate. */
export function usePreviewInboxRouting() {
  return useMutation({ mutationFn: previewInboxRouting });
}

export function useSendInboxTestNotification() {
  return useInboxMutation(sendInboxTestNotification);
}
