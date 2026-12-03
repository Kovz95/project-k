"use server";

// InboxService (in-app alert channels, docs/IN_APP_ALERT_CHANNELS_PLAN.md).
// The service reports problems as gRPC status errors; mutations here catch
// them and return the message as data, because Next.js hides the message of
// an error thrown from a Server Action in production builds.

import { ClientError } from "nice-grpc-common";
import { inboxClient } from "@/lib/grpc/channel";
import {
  RuleKind,
  type ChannelRule,
  type InboxChannel,
  type InboxNotification,
  type ImportedChannel,
} from "../../../../gen/ts/inbox/v1/inbox";

export type InboxRuleKind = "condition" | "ticker" | "pair" | "portfolio" | "all";

export type InboxChannelData = {
  id: string;
  name: string;
  description: string;
  category: string;
  color: string;
  position: number;
  enabled: boolean;
  muted: boolean;
  createdAt: string | null;
  updatedAt: string | null;
  unreadCount: number;
  ruleCount: number;
  routeCount: number;
};

export type InboxChannelsData = {
  channels: InboxChannelData[];
  allUnreadCount: number;
};

export type RouteCellData = { routeKey: string; timeframe: string; channelId: string };

export type RouteMatrixData = {
  routeKeys: string[];
  timeframes: string[];
  routes: RouteCellData[];
};

export type ChannelRuleData = {
  channelId: string;
  kind: InboxRuleKind;
  value: string;
  timeframes: string[]; // empty = every timeframe
};

export type RoutingMatchData = { channelId: string; channelName: string; reasons: string[] };

export type PreviewRoutingData = {
  economy: string;
  isEtf: boolean;
  routeKey: string;
  matches: RoutingMatchData[];
};

export type ImportedChannelData = {
  name: string;
  category: string;
  source: string;
  routes: RouteCellData[];
  rules: ChannelRuleData[];
  enabled: boolean;
  skipped: boolean;
  skipReason: string;
  channelId: string;
};

export type ImportResultData = {
  channels: ImportedChannelData[];
  created: number;
  skipped: number;
  routesSet: number;
};

export type InboxReadingData = {
  op: string;
  left: number | null; // null when not finite
  right: number | null;
  leftLiteral: boolean;
  rightLiteral: boolean;
};

export type InboxConditionData = {
  text: string;
  timeframe: string; // a mixed-timeframe group's own timeframe, else ""
  met: boolean;
  valuesText: string; // e.g. "**75.10** vs **73.19** (+2.6%)", as in the Discord embed
  readings: InboxReadingData[];
};

export type InboxNotificationData = {
  id: number;
  createdAt: string | null;
  source: string; // scheduler | manual_eval | test
  alertId: string;
  alertName: string;
  ticker: string;
  pair: string; // "T1/T2" for a ratio alert
  stockName: string;
  timeframe: string;
  exchange: string;
  economy: string;
  isin: string;
  conditions: InboxConditionData[];
  channelIds: string[];
};

export type InboxFeedPage = {
  notifications: InboxNotificationData[];
  nextBeforeId: number; // 0 = no older page
  lastReadId: number; // the view's read position; larger ids are unread
};

/** A mutation's outcome: the data, or the server's error message. */
export type InboxResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

const KIND_TO_PROTO: Record<InboxRuleKind, RuleKind> = {
  condition: RuleKind.RULE_KIND_CONDITION,
  ticker: RuleKind.RULE_KIND_TICKER,
  pair: RuleKind.RULE_KIND_PAIR,
  portfolio: RuleKind.RULE_KIND_PORTFOLIO,
  all: RuleKind.RULE_KIND_ALL,
};

function kindFromProto(k: RuleKind): InboxRuleKind {
  switch (k) {
    case RuleKind.RULE_KIND_CONDITION:
      return "condition";
    case RuleKind.RULE_KIND_TICKER:
      return "ticker";
    case RuleKind.RULE_KIND_PAIR:
      return "pair";
    case RuleKind.RULE_KIND_PORTFOLIO:
      return "portfolio";
    default:
      return "all";
  }
}

function toChannel(c: InboxChannel): InboxChannelData {
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    category: c.category,
    color: c.color,
    position: c.position,
    enabled: c.enabled,
    muted: c.muted,
    createdAt: c.createdAt ? c.createdAt.toISOString() : null,
    updatedAt: c.updatedAt ? c.updatedAt.toISOString() : null,
    unreadCount: c.unreadCount,
    ruleCount: c.ruleCount,
    routeCount: c.routeCount,
  };
}

function toRule(r: ChannelRule): ChannelRuleData {
  return {
    channelId: r.channelId,
    kind: kindFromProto(r.kind),
    value: r.value,
    timeframes: r.timeframes ?? [],
  };
}

function toImported(c: ImportedChannel): ImportedChannelData {
  return {
    name: c.name,
    category: c.category,
    source: c.source,
    routes: (c.routes ?? []).map((r) => ({ ...r })),
    rules: (c.rules ?? []).map(toRule),
    enabled: c.enabled,
    skipped: c.skipped,
    skipReason: c.skipReason,
    channelId: c.channelId,
  };
}

function errorMessage(e: unknown): string {
  if (e instanceof ClientError) return e.details;
  if (e instanceof Error) return e.message;
  return String(e);
}

async function attempt<T>(fn: () => Promise<T>): Promise<InboxResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

function toNotification(n: InboxNotification): InboxNotificationData {
  return {
    id: Number(n.id),
    createdAt: n.createdAt ? n.createdAt.toISOString() : null,
    source: n.source,
    alertId: n.alertId,
    alertName: n.alertName,
    ticker: n.ticker,
    pair: n.pair,
    stockName: n.stockName,
    timeframe: n.timeframe,
    exchange: n.exchange,
    economy: n.economy,
    isin: n.isin,
    conditions: (n.conditions ?? []).map((c) => ({
      text: c.text,
      timeframe: c.timeframe,
      met: c.met,
      valuesText: c.valuesText,
      readings: (c.readings ?? []).map((r) => ({
        op: r.op,
        left: r.left ?? null,
        right: r.right ?? null,
        leftLiteral: r.leftLiteral,
        rightLiteral: r.rightLiteral,
      })),
    })),
    channelIds: n.channelIds ?? [],
  };
}

// ---------------------------------------------------------------------------
// Queries (they throw; TanStack Query shows the error)
// ---------------------------------------------------------------------------

/** One page of a feed: "All alerts" (channelId empty) or one channel's,
 *  newest first. beforeId 0 starts at the newest. */
export async function listInboxNotifications(input: {
  channelId: string;
  beforeId: number;
  limit?: number;
  timeframes: string[];
  ticker: string;
}): Promise<InboxFeedPage> {
  const res = await inboxClient.listNotifications({
    channelId: input.channelId,
    beforeId: input.beforeId,
    limit: input.limit ?? 0,
    timeframes: input.timeframes,
    ticker: input.ticker,
  });
  return {
    notifications: (res.notifications ?? []).map(toNotification),
    nextBeforeId: Number(res.nextBeforeId),
    lastReadId: Number(res.lastReadId),
  };
}

export async function listInboxChannels(): Promise<InboxChannelsData> {
  const res = await inboxClient.listInboxChannels({});
  return {
    channels: (res.channels ?? []).map(toChannel),
    allUnreadCount: res.allUnreadCount,
  };
}

export async function getRouteMatrix(): Promise<RouteMatrixData> {
  const res = await inboxClient.getRouteMatrix({});
  return {
    routeKeys: res.routeKeys ?? [],
    timeframes: res.timeframes ?? [],
    routes: (res.routes ?? []).map((r) => ({ ...r })),
  };
}

/** Every channel's rules (channelId empty) or one channel's. */
export async function listChannelRules(channelId = ""): Promise<ChannelRuleData[]> {
  const res = await inboxClient.listChannelRules({ channelId });
  return (res.rules ?? []).map(toRule);
}

/** Moves a view's read position ("all" or a channel id) forward to upToId
 *  (0 = everything so far). The server never moves it back. */
export async function markInboxRead(scope: string, upToId: number): Promise<InboxResult> {
  return attempt(async () => {
    await inboxClient.markRead({ scope, upToId });
    return undefined;
  });
}

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------

export async function createInboxChannel(input: {
  name: string;
  description?: string;
  category?: string;
  color?: string;
  enabled?: boolean;
}): Promise<InboxResult<InboxChannelData>> {
  return attempt(async () => {
    const res = await inboxClient.createInboxChannel({
      name: input.name,
      description: input.description ?? "",
      category: input.category ?? "",
      color: input.color ?? "",
      enabled: input.enabled,
    });
    return toChannel(res.channel!);
  });
}

/** Fields left undefined are unchanged. */
export async function updateInboxChannel(
  id: string,
  patch: {
    name?: string;
    description?: string;
    category?: string;
    color?: string;
    enabled?: boolean;
    muted?: boolean;
  }
): Promise<InboxResult<InboxChannelData>> {
  return attempt(async () => {
    const res = await inboxClient.updateInboxChannel({ id, ...patch });
    return toChannel(res.channel!);
  });
}

export async function deleteInboxChannel(id: string): Promise<InboxResult> {
  return attempt(async () => {
    await inboxClient.deleteInboxChannel({ id });
    return undefined;
  });
}

export async function reorderInboxChannels(
  placements: { id: string; category: string; position: number }[]
): Promise<InboxResult> {
  return attempt(async () => {
    await inboxClient.reorderInboxChannels({ placements });
    return undefined;
  });
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

/** Points a cell at a channel; an empty channelId clears it. */
export async function setInboxRoute(
  routeKey: string,
  timeframe: string,
  channelId: string
): Promise<InboxResult> {
  return attempt(async () => {
    await inboxClient.setRoute({ routeKey, timeframe, channelId });
    return undefined;
  });
}

export async function copyInboxRoutes(
  fromTimeframe: string,
  toTimeframe: string
): Promise<InboxResult<number>> {
  return attempt(async () => {
    const res = await inboxClient.copyRoutes({ fromTimeframe, toTimeframe });
    return res.copied;
  });
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

/**
 * Replaces a channel's rules of the given kinds (all kinds when replaceKinds
 * is empty) and returns the channel's rules afterwards.
 */
export async function setChannelRules(
  channelId: string,
  rules: { kind: InboxRuleKind; value: string; timeframes: string[] }[],
  replaceKinds: InboxRuleKind[]
): Promise<InboxResult<ChannelRuleData[]>> {
  return attempt(async () => {
    const res = await inboxClient.setChannelRules({
      channelId,
      rules: rules.map((r) => ({
        channelId,
        kind: KIND_TO_PROTO[r.kind],
        value: r.value,
        timeframes: r.timeframes,
      })),
      replaceKinds: replaceKinds.map((k) => KIND_TO_PROTO[k]),
    });
    return (res.rules ?? []).map(toRule);
  });
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

export async function previewInboxRouting(input: {
  ticker: string;
  timeframe: string;
  conditions: string[];
  pair: string;
}): Promise<InboxResult<PreviewRoutingData>> {
  return attempt(async () => {
    const res = await inboxClient.previewRouting(input);
    return {
      economy: res.economy,
      isEtf: res.isEtf,
      routeKey: res.routeKey,
      matches: (res.matches ?? []).map((m) => ({
        channelId: m.channelId,
        channelName: m.channelName,
        reasons: m.reasons ?? [],
      })),
    };
  });
}

export async function sendInboxTestNotification(channelId: string): Promise<InboxResult<number>> {
  return attempt(async () => {
    const res = await inboxClient.sendTestNotification({ channelId });
    return Number(res.notificationId);
  });
}

export async function importInboxFromDiscord(input: {
  dryRun: boolean;
  splitByTimeframe: boolean;
}): Promise<InboxResult<ImportResultData>> {
  return attempt(async () => {
    const res = await inboxClient.importFromDiscord(input);
    return {
      channels: (res.channels ?? []).map(toImported),
      created: res.created,
      skipped: res.skipped,
      routesSet: res.routesSet,
    };
  });
}
