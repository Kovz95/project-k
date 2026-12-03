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

/** How often the inbox and the sidebar badge look for new alerts until live
 *  delivery (P5) replaces polling. Paused while the tab is hidden. */
export const INBOX_POLL_MS = 20_000;

export function useInboxChannels({ poll = false }: { poll?: boolean } = {}) {
  return useQuery({
    queryKey: INBOX_CHANNELS_KEY,
    queryFn: listInboxChannels,
    refetchInterval: poll ? INBOX_POLL_MS : false,
  });
}

export type InboxFeedFilter = {
  channelId: string; // "" = All alerts
  timeframes: string[];
  ticker: string;
};

/**
 * A feed, newest first, with "Load older" pages. Polling refetches the loaded
 * pages from the newest, so new alerts appear at the top without gaps.
 */
export function useInboxFeed(filter: InboxFeedFilter) {
  return useInfiniteQuery({
    queryKey: [...INBOX_FEED_KEY, filter.channelId, filter.timeframes.join(","), filter.ticker],
    queryFn: ({ pageParam }) =>
      listInboxNotifications({ ...filter, beforeId: pageParam, limit: 50 }),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.nextBeforeId > 0 ? last.nextBeforeId : undefined),
    refetchInterval: INBOX_POLL_MS,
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
