"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  copyInboxRoutes,
  createInboxChannel,
  deleteInboxChannel,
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
  updateInboxChannel,
  type InboxResult,
  type InboxRuleKind,
} from "@/actions/inbox-actions";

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

export type InboxFeedFilter = {
  channelId: string; // "" = All alerts
  timeframes: string[];
  ticker: string;
};

/** A feed query's key: [..INBOX_FEED_KEY, channelId, timeframes joined by ",", ticker]. */
export function inboxFeedKey(filter: InboxFeedFilter) {
  return [...INBOX_FEED_KEY, filter.channelId, filter.timeframes.join(","), filter.ticker] as const;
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
