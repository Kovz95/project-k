// In-App Channels' own words for what its tabs list (Conditions, System, Routing, Screens and the rules lists), moved
// as they stood out of the components so the connector's `alert_inbox` (server/mcp/siteTools.ts) names a rule, a
// level and a routing row as the page does. Pure: types only from the actions.
import type { ChannelRuleData, InboxChannelData, InboxRuleKind, InboxSystemLevel } from "@/stock-alerts/actions/inbox-actions";
import { groupChannels } from "@/stock-alerts/components/inbox/channel-groups";

/** The timeframes a ticker channel can route. Order matches the worker/handlers. */
export const TIMEFRAME_OPTIONS = ["hourly", "daily", "weekly", "monthly"] as const;

/** The server's empty-means-all convention, from a set of checkboxes. */
export function normalizeTimeframes(selected: string[]): string[] {
  return selected.length === 4 ? [] : selected;
}

/** The kinds each rules tab edits (rules-shared's useRuleEditor): a save replaces the channel's rules of these
 *  kinds, so a tab's kinds always go together. Never an empty list: the server reads that as every kind. */
export const RULE_TAB_KINDS = {
  conditions: ["condition", "all"],
  tickers: ["ticker", "pair"],
  portfolios: ["portfolio"],
  system: ["system"],
  screens: ["screen"],
} as const satisfies Record<string, readonly InboxRuleKind[]>;

export type NewRule = { kind: InboxRuleKind; value: string; timeframes: string[] };

export const sameRule = (a: NewRule, b: NewRule) =>
  a.kind === b.kind && a.value === b.value && a.timeframes.join(",") === b.timeframes.join(",");

/** One channel's rules of some kinds, as a save sends them. */
export function channelRulesOf(rules: readonly ChannelRuleData[], kinds: readonly InboxRuleKind[], channelId: string): NewRule[] {
  const kindSet = new Set(kinds);
  return rules
    .filter((r) => kindSet.has(r.kind))
    .filter((r) => r.channelId === channelId)
    .map(({ kind, value, timeframes }) => ({ kind, value, timeframes }));
}

/** What a save sends to add rules to a channel: its rules of the tab's kinds, then the new ones (the server drops
 *  one it already has). */
export const rulesWithAdded = (current: NewRule[], added: NewRule[]): NewRule[] => [...current, ...added];

/** What a save sends to remove one rule: the channel's rules of the tab's kinds but that one. */
export const rulesWithout = (current: NewRule[], rule: NewRule): NewRule[] => {
  const target: NewRule = { kind: rule.kind, value: rule.value, timeframes: rule.timeframes };
  return current.filter((r) => !sameRule(r, target));
};

/** A category's channels in their new order, as the Channels tab's drag saves them. */
export const channelPlacements = (ids: readonly string[], category: string) => ids.map((id, position) => ({ id, category, position }));

/** The Conditions tab's keyword rules: a kind of condition, not one condition. */
export const CONDITION_KEYWORD_LABELS: Record<string, string> = {
  price_level: "Any price-level condition",
  multi_timeframe: "Any multi-timeframe condition",
};

/** A condition rule as the Conditions tab names it: the catch-all, a keyword, or the condition itself. */
export const conditionRuleLabel = (rule: ChannelRuleData): string =>
  rule.kind === "all" ? "Every alert" : CONDITION_KEYWORD_LABELS[rule.value] ?? rule.value;

/** The System tab's levels, lowest first: a system rule shows its level and above. */
export const SYSTEM_LEVELS: { value: InboxSystemLevel; label: string; detail: string }[] = [
  { value: "info", label: "Everything", detail: "started, complete, skipped, failed, worker online/stopped" },
  { value: "warning", label: "Skipped and failed", detail: "jobs that were skipped (e.g. prices not published yet) or failed" },
  { value: "error", label: "Failed only", detail: "jobs that failed" },
];

export const systemLevelLabel = (v: string): string => SYSTEM_LEVELS.find((l) => l.value === v)?.label ?? v;

/** The Routing tab's rows that aren't RBICS economies, and what lands there. */
export const SPECIAL_ROUTE_KEYS: Record<string, string> = {
  ETFs: "ETF tickers",
  Pairs: "ratio alerts",
  General: "fallback when an alert's own row has no channel",
};

/** A rule's timeframes as the lists say them: none is every one. */
export function timeframesLabel(timeframes: string[]): string {
  return timeframes.length === 0 ? "all timeframes" : timeframes.join(", ");
}

/** A screen rule as the Screens tab names it: every screen, one by its name and kind, or one deleted since. */
export function screenRuleName(value: string, screens: readonly { id: number | string; name: string; screenId: string }[], loaded: boolean, kindLabel: (screenId: string) => string): string {
  if (!value) return "Every nightly screen";
  const s = screens.find((a) => String(a.id) === value);
  return s ? `${s.name} (${kindLabel(s.screenId)})` : loaded ? "A screen that has been deleted" : `Screen ${value}`;
}

/** The rules lists' order: the channels as grouped (category, then position), only those with a rule here. */
export function channelsWithRules(channels: InboxChannelData[], rules: readonly ChannelRuleData[]): { ch: InboxChannelData; list: ChannelRuleData[] }[] {
  const ordered = groupChannels(channels).flatMap((g) => g.channels);
  return ordered
    .map((ch) => ({ ch, list: rules.filter((r) => r.channelId === ch.id) }))
    .filter(({ list }) => list.length > 0);
}

/** The Routing tab's rows the server lists after its special ones: keys only a leftover route still uses ("unused"). */
export function unusedRouteKeys(routeKeys: readonly string[]): Set<string> {
  const lastSpecial = Math.max(...Object.keys(SPECIAL_ROUTE_KEYS).map((k) => routeKeys.indexOf(k)));
  return new Set(lastSpecial >= 0 ? routeKeys.slice(lastSpecial + 1) : []);
}

/** The Portfolios tab's rules that point at a portfolio no longer there: they never match. */
export function orphanedRules(rules: readonly ChannelRuleData[], portfolioIds: readonly string[]): ChannelRuleData[] {
  const known = new Set(portfolioIds);
  return rules.filter((r) => !known.has(r.value));
}
