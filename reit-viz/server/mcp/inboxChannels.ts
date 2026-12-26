// The In-App Channels page through the connector's alert_inbox (plan step C, item 3): the channels in the page's order,
// each one's rules named as the page's tabs name them, the routing table, and the Test tab's "Where would an alert
// go?". Every word for a rule, a level or a row is the page's own (channelText.ts). Nothing here writes, and no answer
// carries a webhook: the Inbox's channels have none.
import { screenKindLabel } from "@shared/alerts";
import { groupChannels } from "@/stock-alerts/components/inbox/channel-groups";
import {
  SPECIAL_ROUTE_KEYS, SYSTEM_LEVELS, channelsWithRules, conditionRuleLabel, orphanedRules, screenRuleName, systemLevelLabel, timeframesLabel,
  unusedRouteKeys,
} from "@/stock-alerts/app/inbox/channels/_components/channelText";
import type { ChannelRuleData, InboxChannelsData, PreviewRoutingData, RouteMatrixData } from "../stockAlerts/actions/inbox-actions";

/** One of the alert section's actions, as tools.ts's `sa` calls it. */
export type Call = <T>(module: string, fn: string, args: unknown[]) => Promise<T>;
/** The nightly screens (`GET /api/alerts`), or null when they couldn't be read. */
export type Screens = () => Promise<{ id: number | string; name: string; screenId: string }[] | null>;

const DELETED_PORTFOLIO = "points at a portfolio that no longer exists, so it never matches";

/** Every channel with its rules, and the routing table, as the page's tabs list them. */
export async function inboxChannels(call: Call, screens: Screens) {
  const [list, rules, matrix] = await Promise.all([
    call<InboxChannelsData>("inbox-actions", "listInboxChannels", []),
    call<ChannelRuleData[]>("inbox-actions", "listChannelRules", [""]),
    call<RouteMatrixData>("inbox-actions", "getRouteMatrix", []),
  ]);
  const portfolioRules = rules.filter((r) => r.kind === "portfolio");
  const portfolios = portfolioRules.length ? await call<{ portfolioId: string; name: string }[]>("portfolio-actions", "listPortfolios", []) : [];
  const portfolioName = new Map(portfolios.map((p) => [p.portfolioId, p.name]));
  const orphaned = new Set(orphanedRules(portfolioRules, portfolios.map((p) => p.portfolioId)));
  const screenList = rules.some((r) => r.kind === "screen") ? await screens() : [];

  const ruleText = (r: ChannelRuleData): Record<string, unknown> => {
    // A nightly screen's result has no timeframe (the rules lists show none for it).
    const tf = r.kind === "screen" ? {} : { timeframes: timeframesLabel(r.timeframes) };
    switch (r.kind) {
      case "condition": case "all": return { kind: r.kind, rule: conditionRuleLabel(r), ...tf };
      case "portfolio": return orphaned.has(r) ? { kind: r.kind, rule: r.value, ...tf, never_matches: DELETED_PORTFOLIO } : { kind: r.kind, rule: portfolioName.get(r.value), ...tf };
      case "system": return { kind: r.kind, rule: systemLevelLabel(r.value), shows: SYSTEM_LEVELS.find((l) => l.value === r.value)?.detail, ...tf };
      case "screen": return { kind: r.kind, rule: screenRuleName(r.value, screenList ?? [], screenList !== null, screenKindLabel) };
      default: return { kind: r.kind, rule: r.value, ...tf };
    }
  };
  const byChannel = new Map(channelsWithRules(list.channels, rules).map(({ ch, list: l }) => [ch.id, l]));
  const nameOf = new Map(list.channels.map((c) => [c.id, c.name]));
  const cell = new Map(matrix.routes.map((r) => [`${r.routeKey}\u0000${r.timeframe}`, r.channelId]));
  const unused = unusedRouteKeys(matrix.routeKeys);
  return {
    view: "channels",
    unread: { all_alerts: list.allUnreadCount, starred: list.starredCount },
    groups: groupChannels(list.channels).map((g) => ({
      category: g.label,
      channels: g.channels.map((ch) => ({
        id: ch.id, name: ch.name, ...(ch.description ? { description: ch.description } : {}), enabled: ch.enabled, ...(ch.muted ? { muted: true } : {}),
        unread: ch.unreadCount, rules: (byChannel.get(ch.id) ?? []).map(ruleText), routes: ch.routeCount,
      })),
    })),
    routing: {
      how: "Each alert goes to exactly one channel here, chosen the way Discord chooses its webhook: Pairs for a ratio alert, ETFs for an ETF, otherwise the ticker's RBICS economy. When that row has no channel for the alert's timeframe, General catches it. The rules add channels on top of this one.",
      timeframes: matrix.timeframes,
      rows: matrix.routeKeys.map((key) => {
        const channels: Record<string, string> = {};
        for (const tf of matrix.timeframes) {
          const id = cell.get(`${key}\u0000${tf}`);
          if (id) channels[tf] = nameOf.get(id) ?? "unknown channel";
        }
        return { route: key, ...(SPECIAL_ROUTE_KEYS[key] ? { means: SPECIAL_ROUTE_KEYS[key] } : {}), ...(unused.has(key) ? { unused: "no ticker has this economy any more" } : {}), channels };
      }),
    },
  };
}

/** The Test tab: which channels an alert like this would reach, and why. Nothing is stored. */
export async function inboxWhere(call: Call, q: { ticker: string; pair: string; timeframe: string; conditions: string[] }) {
  const asked = { ticker: q.ticker.trim(), pair: q.pair.trim(), timeframe: q.timeframe, conditions: q.conditions.map((c) => c.trim()).filter(Boolean) };
  if (!asked.ticker && !asked.pair) throw new Error("give a ticker or a pair, as the page's Test tab asks");
  const r = await call<{ ok: boolean; data?: PreviewRoutingData; error?: string }>("inbox-actions", "previewInboxRouting", [asked]);
  if (!r.ok || !r.data) throw new Error(`the alert engine: ${r.error ?? "no answer"}`);
  const d = r.data;
  return {
    view: "where", asked, economy: d.economy || "unknown", ...(d.isEtf ? { etf: true } : {}), route: d.routeKey || "none",
    channels: d.matches.map((m) => ({ channel: m.channelName, why: m.reasons })),
    ...(d.matches.length ? {} : { note: "No channel would receive it. It would still appear under All alerts." }),
  };
}
