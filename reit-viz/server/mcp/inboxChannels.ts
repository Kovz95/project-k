// The In-App Channels page through the connector's alert_inbox (plan step C, item 3): the channels in the page's order,
// each one's rules named as the page's tabs name them, the routing table, and the Test tab's "Where would an alert
// go?". Every word for a rule, a level or a row is the page's own (channelText.ts). No answer carries a webhook: the
// Inbox's channels have none. The page's own saves (plan step A4) are `inboxChannelEdit` (the Channels tab) and
// `inboxRouteEdit` (the Routing tab and the rules tabs), which send what the page sends.
import { screenKindLabel } from "@shared/alerts";
import { UNCATEGORIZED, groupChannels } from "@/stock-alerts/components/inbox/channel-groups";
import {
  RULE_TAB_KINDS, SPECIAL_ROUTE_KEYS, SYSTEM_LEVELS, TIMEFRAME_OPTIONS, channelPlacements, channelRulesOf, channelsWithRules, conditionRuleLabel,
  normalizeTimeframes, orphanedRules, rulesWithAdded, rulesWithout, screenRuleName, systemLevelLabel, timeframesLabel, unusedRouteKeys,
  type NewRule,
} from "@/stock-alerts/app/inbox/channels/_components/channelText";
import type {
  ChannelRuleData, InboxChannelData, InboxChannelsData, InboxRuleKind, PreviewRoutingData, RouteMatrixData,
} from "../stockAlerts/actions/inbox-actions";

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

// ---------------------------------------------------------------------------------------------------------------------
// The page's saves (plan step A4)
// ---------------------------------------------------------------------------------------------------------------------

type Answer<T = undefined> = { ok: boolean; data?: T; error?: string };
const done = <T,>(r: Answer<T>, what: string): T => {
  if (!r.ok) throw new Error(`${what}: ${r.error ?? "the alert app refused"}`);
  return r.data as T;
};
const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A channel by its id or its name, as alert_inbox's channels view lists it. */
function channelOf(channels: InboxChannelData[], which: string): InboxChannelData {
  const w = which.trim();
  const byId = channels.find((c) => c.id === w);
  if (byId) return byId;
  const named = channels.filter((c) => sameText(c.name, w));
  if (named.length === 1) return named[0];
  if (named.length > 1) throw new Error(`${named.length} channels are called "${w}": give the one's id (${named.map((c) => c.id).join(", ")})`);
  throw new Error(`no channel "${w}": the channels are ${channels.map((c) => `${c.name} (${c.id})`).join(", ") || "none yet (do: create makes one)"}`);
}

export type ChannelEdit = {
  do: "create" | "change" | "delete" | "move"; channel?: string;
  name?: string; category?: string; color?: string; description?: string; on?: boolean; muted?: boolean; position?: number;
};

/** The Channels tab: New channel, the Edit dialog with the row's On and Mute switches, Delete, and dragging a channel
 *  within its category. */
export async function inboxChannelEdit(call: Call, a: ChannelEdit) {
  const extra = (allowed: (keyof ChannelEdit)[]) => {
    const given = (["channel", "name", "category", "color", "description", "on", "muted", "position"] as const).filter((k) => a[k] !== undefined && !allowed.includes(k));
    if (given.length) throw new Error(`do: ${a.do} takes no ${given.join(", ")}`);
  };
  if (a.do === "create") {
    // The page's New channel: a name, a category, a colour and a description; it starts on, unmuted, last in its category.
    extra(["name", "category", "color", "description"]);
    if (!a.name?.trim()) throw new Error("a new channel needs a name");
    const ch = done(await call<Answer<InboxChannelData>>("inbox-actions", "createInboxChannel", [{ name: a.name, category: a.category ?? "", color: a.color ?? "", description: a.description ?? "" }]), "making the channel");
    return { created: { id: ch.id, name: ch.name, category: ch.category || UNCATEGORIZED }, note: "A channel receives nothing until a route or a rule points at it (route_inbox)." };
  }
  if (!a.channel?.trim()) throw new Error("give `channel`: its id or name from alert_inbox's channels view");
  const list = await call<InboxChannelsData>("inbox-actions", "listInboxChannels", []);
  const ch = channelOf(list.channels, a.channel);
  if (a.do === "delete") {
    extra(["channel"]);
    done(await call<Answer>("inbox-actions", "deleteInboxChannel", [ch.id]), `deleting ${ch.name}`);
    return { deleted: ch.name, with_it: { rules: ch.ruleCount, routes: ch.routeCount }, note: "Its routes and rules went with it, and its alerts left it (they stay in All alerts). This can't be undone." };
  }
  if (a.do === "move") {
    extra(["channel", "position"]);
    if (a.position === undefined) throw new Error("give `position`: 1 puts it first in its category");
    const group = groupChannels(list.channels).find((g) => g.channels.some((c) => c.id === ch.id))!;
    const ids = group.channels.map((c) => c.id);
    const from = ids.indexOf(ch.id), to = Math.min(a.position, ids.length) - 1;
    const nameOf = new Map(list.channels.map((c) => [c.id, c.name]));
    if (from === to) return { changed: false, category: group.label, order: ids.map((id) => nameOf.get(id)) };
    const next = [...ids];
    next.splice(to, 0, next.splice(from, 1)[0]);
    done(await call<Answer>("inbox-actions", "reorderInboxChannels", [channelPlacements(next, group.category)]), `moving ${ch.name}`);
    return { moved: ch.name, category: group.label, order: next.map((id) => nameOf.get(id)) };
  }
  // The Edit dialog sends only the fields that differ from the channel's; the row's switches send theirs.
  extra(["channel", "name", "category", "color", "description", "on", "muted"]);
  const patch: Record<string, string | boolean> = {};
  if (a.name !== undefined) {
    if (!a.name.trim()) throw new Error("a channel's name can't be empty");
    if (a.name.trim() !== ch.name) patch.name = a.name;
  }
  if (a.category !== undefined && a.category.trim() !== ch.category) patch.category = a.category;
  if (a.color !== undefined && a.color !== ch.color) patch.color = a.color;
  if (a.description !== undefined && a.description.trim() !== ch.description) patch.description = a.description;
  if (a.on !== undefined && a.on !== ch.enabled) patch.enabled = a.on;
  if (a.muted !== undefined && a.muted !== ch.muted) patch.muted = a.muted;
  if (!Object.keys(patch).length) return { changed: false, channel: ch.name };
  const after = done(await call<Answer<InboxChannelData>>("inbox-actions", "updateInboxChannel", [ch.id, patch]), `changing ${ch.name}`);
  return {
    changed: Object.keys(patch).map((k) => (k === "enabled" ? "on" : k)),
    channel: { id: after.id, name: after.name, category: after.category || UNCATEGORIZED, color: after.color || "none", on: after.enabled, muted: after.muted },
  };
}

export type RuleAsked = { kind: InboxRuleKind; value?: string; timeframes?: string[] };
export type RouteEdit = {
  do: "route" | "copy_column" | "add_rules" | "remove_rules";
  row?: string; timeframe?: string; channel?: string; from?: string; to?: string; rules?: RuleAsked[];
};
/** The alert app's spelling of each of the site's tickers it lists (universe-actions.matchUniverse). */
export type Spell = (tickers: string[]) => Promise<Map<string, string>>;
export type Portfolios = () => Promise<{ portfolioId: string; name: string }[]>;

/** The kinds a rules tab saves together (`RULE_TAB_KINDS`), for a kind. */
const tabOf = (kind: InboxRuleKind) =>
  (Object.values(RULE_TAB_KINDS) as readonly (readonly InboxRuleKind[])[]).find((ks) => ks.includes(kind))!;
/** The rules tabs keep a timeframe list on these kinds; the rest save none. */
const TIMED: ReadonlySet<InboxRuleKind> = new Set<InboxRuleKind>(["condition", "ticker", "pair", "system"]);

/** The Routing tab (a row's channel for one timeframe; Copy column) and the rules tabs (Conditions, Tickers & Pairs,
 *  Portfolios, System, and Nightly Screens' Screens tab): each save sends the channel's whole list of the tab's
 *  kinds with the rule added or taken out, as the page does. */
export async function inboxRouteEdit(call: Call, screens: Screens, portfolios: Portfolios, spell: Spell, a: RouteEdit) {
  const extra = (allowed: (keyof RouteEdit)[]) => {
    const given = (["row", "timeframe", "channel", "from", "to", "rules"] as const).filter((k) => a[k] !== undefined && !allowed.includes(k));
    if (given.length) throw new Error(`do: ${a.do} takes no ${given.join(", ")}`);
  };
  if (a.do === "route" || a.do === "copy_column") {
    const [list, matrix] = await Promise.all([
      call<InboxChannelsData>("inbox-actions", "listInboxChannels", []),
      call<RouteMatrixData>("inbox-actions", "getRouteMatrix", []),
    ]);
    const nameOf = (id: string | undefined) => (id ? list.channels.find((c) => c.id === id)?.name ?? "unknown channel" : "none");
    const tfOf = (t: string | undefined, what: string) => {
      const tf = matrix.timeframes.find((x) => x === t?.trim().toLowerCase());
      if (!tf) throw new Error(`${what} must be one of the routing table's timeframes: ${matrix.timeframes.join(", ")}`);
      return tf;
    };
    if (a.do === "copy_column") {
      extra(["from", "to"]);
      const from = tfOf(a.from, "`from`"), to = tfOf(a.to, "`to`");
      if (from === to) throw new Error("`from` and `to` are the same timeframe");
      const copied = done(await call<Answer<number>>("inbox-actions", "copyInboxRoutes", [from, to]), `copying ${from} to ${to}`);
      return { copied, from, to, note: `Every cell of the ${to} column was replaced by the ${from} column's.` };
    }
    extra(["row", "timeframe", "channel"]);
    const row = matrix.routeKeys.find((k) => sameText(k, a.row ?? ""));
    if (!row) throw new Error(`\`row\` must be one of the routing table's rows: ${matrix.routeKeys.join(", ")}`);
    const timeframe = tfOf(a.timeframe, "`timeframe`");
    const to = a.channel?.trim() ? channelOf(list.channels, a.channel) : null;
    const was = matrix.routes.find((r) => r.routeKey === row && r.timeframe === timeframe)?.channelId ?? "";
    if ((to?.id ?? "") === was) return { changed: false, row, timeframe, channel: nameOf(was) };
    done(await call<Answer>("inbox-actions", "setInboxRoute", [row, timeframe, to?.id ?? ""]), `routing ${row} ${timeframe}`);
    return { row, timeframe, channel: to ? to.name : "none", was: nameOf(was) };
  }

  extra(["channel", "rules"]);
  if (!a.channel?.trim()) throw new Error("give `channel`: its id or name from alert_inbox's channels view");
  if (!a.rules?.length) throw new Error("give `rules`: each a kind and its value");
  const [list, stored] = await Promise.all([
    call<InboxChannelsData>("inbox-actions", "listInboxChannels", []),
    call<ChannelRuleData[]>("inbox-actions", "listChannelRules", [""]),
  ]);
  const ch = channelOf(list.channels, a.channel);

  // Each rule as the page's tabs make it.
  const legs = a.rules.flatMap((r) => (r.kind === "ticker" ? [r.value ?? ""] : r.kind === "pair" ? (r.value ?? "").split("/") : []))
    .map((t) => t.trim().toUpperCase()).filter(Boolean);
  const spelled = legs.length ? await spell([...new Set(legs)]) : new Map<string, string>();
  const respelled: Record<string, string> = {};
  const alertSymbol = (t: string, spell: boolean) => {
    const u = t.trim().toUpperCase(), s = spell ? spelled.get(u) : undefined;
    if (s && s !== u) respelled[u] = s;
    return s ?? u;
  };
  // A removal may name a rule on a list or a screen deleted since: the page lists those, with Remove.
  const storedValue = (kind: InboxRuleKind, value: string) =>
    a.do === "remove_rules" && stored.some((r) => r.channelId === ch.id && r.kind === kind && r.value === value);
  let lists: { portfolioId: string; name: string }[] | null = null;
  let screenList: { id: number | string; name: string; screenId: string }[] | null | undefined;
  const asRule = async (r: RuleAsked, spell = true): Promise<NewRule> => {
    const value = (r.value ?? "").trim();
    if (r.timeframes?.length && !TIMED.has(r.kind)) throw new Error(`a ${r.kind} rule has no timeframes on the page`);
    const picked = new Set(r.timeframes ?? []);
    const timeframes = TIMED.has(r.kind) ? normalizeTimeframes(TIMEFRAME_OPTIONS.filter((t) => picked.has(t))) : [];
    switch (r.kind) {
      case "all":
        if (value) throw new Error("an all rule (every alert) has no value");
        return { kind: "all", value: "", timeframes };
      case "condition":
        if (!value) throw new Error("a condition rule needs a condition, or price_level / multi_timeframe for any of that kind");
        return { kind: "condition", value, timeframes };
      case "ticker":
        if (!value) throw new Error("a ticker rule needs a ticker");
        return { kind: "ticker", value: alertSymbol(value, spell), timeframes };
      case "pair": {
        const [x, y, ...more] = value.split("/").map((t) => t.trim());
        if (!x || !y || more.length) throw new Error(`a pair rule's value looks like T1/T2, not "${value}"`);
        return { kind: "pair", value: `${alertSymbol(x, spell)}/${alertSymbol(y, spell)}`, timeframes };
      }
      case "system": {
        const level = SYSTEM_LEVELS.find((l) => l.value === value.toLowerCase());
        if (!level) throw new Error(`a system rule's value is a level: ${SYSTEM_LEVELS.map((l) => l.value).join(", ")}`);
        return { kind: "system", value: level.value, timeframes };
      }
      case "portfolio": {
        if (!value) throw new Error("a portfolio rule needs a list: its id or name (saved_lists)");
        if (storedValue("portfolio", value)) return { kind: "portfolio", value, timeframes: [] };
        lists ??= await portfolios();
        const byId = lists.find((p) => p.portfolioId === value);
        const named = byId ? [byId] : lists.filter((p) => sameText(p.name, value));
        if (named.length > 1) throw new Error(`${named.length} lists are called "${value}": give the one's id (${named.map((p) => p.portfolioId).join(", ")})`);
        if (!named.length) throw new Error(`no list "${value}" in the alert app's copy of the lists (saved_lists names them)`);
        return { kind: "portfolio", value: named[0].portfolioId, timeframes: [] };
      }
      case "screen": {
        if (!value) return { kind: "screen", value: "", timeframes: [] };
        if (storedValue("screen", value)) return { kind: "screen", value, timeframes: [] };
        if (screenList === undefined) screenList = await screens();
        if (screenList === null) throw new Error("the nightly screens couldn't be read");
        const byId = screenList.find((x) => String(x.id) === value);
        const named = byId ? [byId] : screenList.filter((x) => sameText(x.name, value));
        if (named.length > 1) throw new Error(`${named.length} nightly screens are called "${value}": give the one's id (${named.map((x) => x.id).join(", ")})`);
        if (!named.length) throw new Error(`no nightly screen "${value}": the screens are ${screenList.map((x) => `${x.name} (${x.id})`).join(", ") || "none"}`);
        return { kind: "screen", value: String(named[0].id), timeframes: [] };
      }
    }
  };
  // A removal also matches the ticker as given: a rule saved on the page holds whatever was typed there.
  const asked: { want: NewRule; asGiven: NewRule; given: RuleAsked }[] = [];
  for (const r of a.rules) asked.push({ want: await asRule(r), asGiven: await asRule(r, false), given: r });

  // A stored rule a removal names: its kind and value (a ticker in any case, a pair either way round), and its
  // timeframes when given.
  const pairKey = (v: string) => v.toUpperCase().split("/").sort().join("/");
  const names = (want: NewRule, given: RuleAsked, have: NewRule) =>
    want.kind === have.kind &&
    (want.kind === "pair" ? pairKey(want.value) === pairKey(have.value) : want.kind === "ticker" ? want.value.toUpperCase() === have.value.toUpperCase() : want.value === have.value) &&
    (!given.timeframes?.length || !TIMED.has(want.kind) || want.timeframes.join(",") === have.timeframes.join(","));

  const tabs: { kinds: readonly InboxRuleKind[]; rules: (typeof asked)[number][] }[] = [];
  for (const r of asked) {
    const kinds = tabOf(r.want.kind);
    let t = tabs.find((x) => x.kinds === kinds);
    if (!t) tabs.push((t = { kinds, rules: [] }));
    t.rules.push(r);
  }
  const out: Record<string, unknown>[] = [];
  // Tabs never share a kind, so each save's list comes from the rules as they were read; `now` takes each tab's own
  // kinds from its save's answer.
  let now: ChannelRuleData[] = stored;
  for (const t of tabs) {
    const current = channelRulesOf(stored, t.kinds, ch.id);
    let next: NewRule[];
    if (a.do === "add_rules") {
      next = rulesWithAdded(current, t.rules.map((r) => r.want));
      // The save sends the channel's rules as they stand: one on a list deleted since is refused by the alert app.
      if (t.kinds.includes("portfolio")) {
        lists ??= await portfolios();
        const gone = current.filter((r) => r.kind === "portfolio" && !lists!.some((p) => p.portfolioId === r.value));
        if (gone.length) throw new Error(`${ch.name} has a rule on a list that no longer exists (${gone.map((r) => r.value).join(", ")}), which the page's save sends too and the alert app refuses: remove it first (remove_rules, kind portfolio, that value)`);
      }
    } else {
      next = current;
      for (const r of t.rules) {
        const hits = next.filter((have) => names(r.want, r.given, have) || names(r.asGiven, r.given, have));
        if (!hits.length) {
          const mine = current.filter((have) => have.kind === r.want.kind);
          throw new Error(`${ch.name} has no ${r.want.kind} rule "${r.want.value || "(every)"}"${r.given.timeframes?.length ? ` on ${timeframesLabel(r.want.timeframes)}` : ""}: its ${r.want.kind} rules are ${mine.map((m) => `${m.value || "(every)"} (${timeframesLabel(m.timeframes)})`).join(", ") || "none"}`);
        }
        for (const h of hits) next = rulesWithout(next, h);
      }
    }
    const after = done(await call<Answer<ChannelRuleData[]>>("inbox-actions", "setChannelRules", [ch.id, next, [...t.kinds]]), `saving ${ch.name}'s rules`);
    const kindSet = new Set<InboxRuleKind>(t.kinds);
    now = [...now.filter((r) => r.channelId !== ch.id || !kindSet.has(r.kind)), ...after.filter((r) => kindSet.has(r.kind)).map((r) => ({ ...r, channelId: ch.id }))];
    const before = current.length, then = channelRulesOf(after, t.kinds, ch.id).length;
    out.push({
      kinds: t.kinds,
      ...(a.do === "add_rules" ? { added: then - before, ...(then - before < t.rules.length ? { already_there: t.rules.length - (then - before) } : {}) } : { removed: before - then }),
    });
  }
  const rules = channelRulesOf(now, Object.values(RULE_TAB_KINDS).flat(), ch.id);
  return {
    channel: ch.name, saved: out,
    ...(Object.keys(respelled).length ? { spelled_as_the_alert_app_does: respelled } : {}),
    rules_now: rules.map((r) => ({ kind: r.kind, value: r.kind === "condition" || r.kind === "all" ? conditionRuleLabel({ ...r, channelId: ch.id }) : r.kind === "system" ? systemLevelLabel(r.value) : r.value || (r.kind === "screen" ? "every screen" : ""), ...(TIMED.has(r.kind) ? { timeframes: timeframesLabel(r.timeframes) } : {}) })),
  };
}
