// The connector's second batch of tools (docs/mcp-connector.md §4): ranks and signals, fundamentals and events, the
// Book and the saved lists, and what manages alerts and nightly scans. Like tools.ts, each one asks this server's own
// API (a route, or one of the alert section's actions) and answers a small table: nothing here reads a data file,
// scores a list or computes an indicator. buildTools (tools.ts) hands over its helpers as a Kit and registers these:
// the read ones for every connection, the ones that change something only with WRITE_SCOPE.
import { z } from "zod";
import { verdictHorizon } from "@shared/signalStats";
import { appendLog, diffBook, normalizeLog, seedLog, type BookLogEntry, type HistBook, type HistPosition } from "@/lib/bookHistory";
import type { Api, ApiAnswer, Ctx, OwnHistory, ToolDef, ToolDeps } from "./tools";

/** What tools.ts lends: its `tool` (which registers one) and the helpers its own tools use. */
export interface Kit {
  tool: (name: string, config: ToolDef["config"], fn: ToolDef["fn"], writes?: boolean) => void;
  d: ToolDeps;
  api: Api;
  sa: <T>(api: Api, module: string, fn: string, args: unknown[], ctx?: Ctx) => Promise<T>;
  need: (a: ApiAnswer, what: string) => any;
  round: (v: number | null | undefined, sig?: number) => number | null;
  upper: (t: string) => string;
  okTicker: (t: string) => boolean;
  seg: (t: string) => string;
  tickersOf: (list: string[], max: number, ctx?: Ctx) => string[];
  alertSymbols: (api: Api, tickers: string[], ctx?: Ctx) => Promise<{ symbol: Map<string, string>; unmatched: string[] }>;
  workbook: (api: Api) => Promise<{ ticker: string; name?: string; metrics?: string[] }[]>;
  basket: (api: Api, name: string) => Promise<{ name: string; tickers: string[] }>;
  trailing: (api: Api, metric: string, days: number) => Promise<Record<string, { current: number | null; values: number[]; dates: string[] }>>;
  ownHistory: (values: number[], current: number) => OwnHistory | null;
  chartUrl: (d: ToolDeps, ticker: string) => { chart?: string };
  READ_ONLY: Record<string, unknown>;
  TF: z.ZodEnum<["hourly", "daily", "weekly", "monthly"]>;
  SCAN_TF: Record<"hourly" | "daily" | "weekly" | "monthly", string>;
}

// ─── What the site calls things (each held to its source by scripts/mcp.test.ts) ─────────────────────────────────

/** The Long/Short Book's saved blob (client/src/lib/bookStore.ts BOOK_KEY), in the site's prefs. */
export const BOOK_PREF = "reit-viz:book";
/** The saved time zone (shared/timeZonePref.ts TIME_ZONE_KEY): the Book dates a position in it. */
const ZONE_PREF = "stock-alerts:time-zone:v1";
/** A nightly scan alert as the Scanner's "Create alerts…" dialog saves one (ScanToAlertDialog.tsx, scan-alert-reopen.tsx). */
export const NIGHTLY_SCAN = { screenId: "alert-scanner", route: "/stock-alerts/scanner", presetKey: "stock-alerts-scanner" } as const;
/** The Scanner's "no filter" (defaultStockDatabaseFilters): a nightly scan saved here reads a list, not filters. */
export const NO_SCAN_FILTERS = {
  countries: [], exchanges: [], assetType: "All", economies: [], sectors: [], subsectors: [], industryGroups: [], industries: [],
  subindustries: [], issuers: [], assetClasses: [], focuses: [], niches: [],
};
/** Breadth's averages (breadth-actions.ts BREADTH_MA_TYPES). */
export const BREADTH_MAS = [
  "sma", "ema", "wma", "rma", "hma", "dema", "tema", "trima", "kama", "frama", "lsma", "slsma", "t3", "vwma", "alma", "zlema", "vidya", "mcginley",
] as const;
/** Direction Ranks' charts, in the order its lists hold them (client/src/lib/directionRank.ts DIR_TFS). */
export const DIRECTION_CHARTS = ["hourly", "daily", "weekly"] as const;

const NOT_A_FORECAST = "The site says none of this has been shown to predict returns: it describes the charts as they stand.";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const listed = (xs: { name: string }[]) => xs.map((x) => x.name).slice(0, 30).join(", ") || "none";
/** An alert's timeframe as a scan names it: alerts store either spelling ("daily", "1d"). */
const scanTf = (tf: string): string => ({ hourly: "1h", "60m": "1h", daily: "1d", d: "1d", weekly: "1wk", "1w": "1wk", w: "1wk", monthly: "1mo", "1m": "1mo", m: "1mo" } as Record<string, string>)[String(tf ?? "").trim().toLowerCase()] ?? String(tf ?? "").trim().toLowerCase();

/** A day in a time zone, YYYY-MM-DD. */
const dayIn = (zone: string, at = new Date()): string => {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at); }
  catch { return at.toISOString().slice(0, 10); }
};
/** The earnings calendar's day: New York's, as the site's own calendar route dates it. A UTC "today" is already
 *  tomorrow from 7 or 8 PM New York, which left out that evening's after-the-close reports. */
export const marketDay = (at = new Date()): string => dayIn("America/New_York", at);

// ─── The Book, as the site's own store keeps it ──────────────────────────────────────────────────────────────────

interface BookBlob extends HistBook { log?: BookLogEntry[]; [setting: string]: unknown }
const positions = (v: unknown): HistPosition[] => (Array.isArray(v) ? v.filter((p) => p && typeof p.t === "string" && p.t.trim()) : []);

export interface BookChange { side: "long" | "short"; add: string[]; remove: string[]; size?: number | null; note?: string }
/** The Book after adding and removing names, with its change log kept as lib/bookStore's setBook keeps it (a book
 *  with no log yet is first recorded as it stands). A name sits on one side only: one on the other side isn't moved.
 *  Every field this doesn't touch (the page's window, scope…) is kept as stored. */
export function changeBook(stored: unknown, c: BookChange, today: string, now: number): { book: BookBlob; added: string[]; updated: string[]; removed: string[]; not_changed: string[] } {
  const prev: BookBlob = stored && typeof stored === "object" ? { ...(stored as BookBlob) } : { v: 1, longs: [], shorts: [] };
  prev.longs = positions(prev.longs);
  prev.shorts = positions(prev.shorts);
  const next: BookBlob = { ...prev, longs: prev.longs.map((p) => ({ ...p })), shorts: prev.shorts.map((p) => ({ ...p })) };
  const mine = c.side === "long" ? "longs" : "shorts", other = c.side === "long" ? "shorts" : "longs";
  const added: string[] = [], updated: string[] = [], removed: string[] = [], not_changed: string[] = [];
  for (const t of c.remove) {
    const before = next.longs.length + next.shorts.length;
    next.longs = next.longs.filter((p) => p.t.toUpperCase() !== t);
    next.shorts = next.shorts.filter((p) => p.t.toUpperCase() !== t);
    if (next.longs.length + next.shorts.length < before) removed.push(t);
    else not_changed.push(`${t}: not in the Book`);
  }
  for (const t of c.add) {
    if (next[other].some((p) => p.t.toUpperCase() === t)) { not_changed.push(`${t}: on the ${c.side === "long" ? "short" : "long"} side (remove it first to move it)`); continue; }
    const have = next[mine].find((p) => p.t.toUpperCase() === t);
    if (!have) { next[mine].push({ t, w: c.size ?? null, note: c.note ?? "", at: today }); added.push(t); continue; }
    const w = c.size === undefined ? have.w : c.size, note = c.note === undefined ? have.note : c.note;
    if (w === have.w && note === have.note) { not_changed.push(`${t}: already ${c.side}`); continue; }
    have.w = w; have.note = note;
    updated.push(t);
  }
  const log = normalizeLog(prev.log);
  next.log = appendLog(log.length ? log : seedLog(prev, today, now - 1), diffBook(prev, next, today, now));
  return { book: next, added, updated, removed, not_changed };
}

// ─── The tools that read ─────────────────────────────────────────────────────────────────────────────────────────

export function siteReadTools(k: Kit): void {
  const { tool, d, api, sa, need, round, upper, seg, tickersOf, workbook, basket, trailing, ownHistory, chartUrl, READ_ONLY } = k;
  const today = () => d.today?.() ?? marketDay();

  // ── Ranks and signals ──

  tool("daily_ranks", {
    title: "Daily Ranks",
    description: [
      "The site's Daily Ranks: saved groups ranked 1…N every trading night by comparing every pair of names. Without `list`: the saved lists, how each is judged and its newest day.",
      "With `list` (a name or id): its newest ranking. Each row has the place (1 = beats the others by the most), the average margin over its pairs (-100…+100), its own reading against cash (-100 down…+100 up), pairs won, lost and too close to call, and its place the session before and a week ago.",
      NOT_A_FORECAST,
    ].join(" "),
    inputSchema: { list: z.string().max(120).optional(), top: z.number().int().min(1).max(1000).default(50) },
    annotations: { ...READ_ONLY, title: "Daily Ranks" },
  }, (async ({ list, top }: { list?: string; top: number }) => {
    const all = need(await api.get("/api/daily-ranks"), "Daily Ranks");
    const setups: Record<string, any>[] = all.setups ?? [];
    const head = (s: Record<string, any>) => ({
      id: s.id, name: s.name, group: s.spec?.groupLabel || undefined, judging: s.spec?.judging?.label, within: s.spec?.within ?? undefined,
      on: !!s.enabled, newest: s.date ?? null, days_held: s.lists ?? 0, days_live: s.live ?? 0,
      last_run: s.last ? { at: s.last.at, ok: !!s.last.ok, status: s.last.status } : null,
    });
    if (!list) return { lists: setups.map(head), running: all.state?.running ?? null, next_run: all.state?.nextScheduledAt ?? null };
    const hit = setups.find((s) => String(s.id) === list.trim() || same(String(s.name), list));
    if (!hit) throw new Error(`no Daily Ranks list "${list}" (there are: ${listed(setups as { name: string }[])})`);
    const latest = need(await api.get(`/api/daily-ranks/setups/${hit.id}/latest`), String(hit.name));
    const run = latest.run as { date: string; kind: string; computedAt: string; cash: number | null; pairs: number; names: Record<string, any>[] } | null;
    if (!run) return { ...head(hit), note: "no ranking yet: its first run hasn't finished" };
    const rows = [...run.names].sort((a, b) => a.r - b.r);
    return {
      ...head(hit), as_of: run.date, made: run.kind, computed_at: run.computedAt, names: rows.length, pairs: run.pairs, cash_place: run.cash,
      shown: Math.min(top, rows.length),
      rows: rows.slice(0, top).map((x) => ({
        ticker: x.t, ...(latest.labels?.[x.t] ? { name: latest.labels[x.t] } : {}), place: x.r, margin: x.s, own: x.a ?? null,
        won: x.w, lost: x.l, close_calls: x.c, best_place: x.lo, worst_place: x.hi, vol: round(x.v, 4),
        ...(x.g ? { group: x.g, group_place: x.gr, group_size: x.gn } : {}),
        place_session_before: latest.prev?.places?.[x.t] ?? null, place_week_ago: latest.week?.places?.[x.t] ?? null, ...chartUrl(d, x.t),
      })),
      ...(latest.dropped?.length ? { dropped: (latest.dropped as { t: string; why: string }[]).slice(0, 50) } : {}),
      note: NOT_A_FORECAST,
    };
  }));

  /** A group as Direction Ranks keys it; a basket, portfolio or Daily Ranks list may be given by its name. */
  const directionKey = async (group: string, ctx: Ctx): Promise<string> => {
    const g = group.trim();
    if (g === "alerts" || g === "workbook" || /^book:(all|long|short)$/.test(g) || /^daily:\d+$/.test(g)) return g;
    const m = /^(basket|portfolio|daily):(.+)$/i.exec(g);
    if (!m) throw new Error("group is one of: alerts, workbook, book:all, book:long, book:short, basket:<name>, portfolio:<name>, daily:<list name>");
    const kind = m[1].toLowerCase(), want = m[2].trim();
    if (kind === "basket") {
      const list: { id: string; name: string }[] = need(await api.get("/api/baskets"), "the baskets")?.baskets ?? [];
      // An automatic basket (a sector, a tag value) has no saved entry: its key goes as given.
      return `basket:${list.find((b) => b.id === want || same(b.name, want))?.id ?? want}`;
    }
    if (kind === "portfolio") {
      const list = await sa<{ id: string; name: string }[]>(api, "direction-actions", "getDirectionPortfolios", [], ctx);
      const p = list.find((x) => x.id === want || same(x.name, want));
      if (!p) throw new Error(`no portfolio named "${want}" (there are: ${listed(list)})`);
      return `portfolio:${p.id}`;
    }
    const setups: { id: number; name: string }[] = need(await api.get("/api/daily-ranks"), "Daily Ranks")?.setups ?? [];
    const s = setups.find((x) => same(x.name, want));
    if (!s) throw new Error(`no Daily Ranks list "${want}" (there are: ${listed(setups)})`);
    return `daily:${s.id}`;
  };

  tool("direction_ranks", {
    title: "Direction Ranks",
    description: [
      "Which way each stock of a group points now on the hourly, daily and weekly chart, as the site's Direction Ranks lists them: a score from -100 (down) to +100 (up) per chart, their average (only when all three could be read), and the share of the group each beats.",
      "`group`: alerts (every name with an alert, the default), workbook, book:all, book:long, book:short, basket:<name>, portfolio:<name> or daily:<Daily Ranks list>. `pairs: true` answers the strongest pairs instead, each written rising/falling.",
      "The lists are the site's own hourly job's: a group nobody has opened on the site has none yet.", NOT_A_FORECAST,
    ].join(" "),
    inputSchema: { group: z.string().min(1).max(200).default("alerts"), pairs: z.boolean().default(false), top: z.number().int().min(1).max(1000).default(50) },
    annotations: { ...READ_ONLY, title: "Direction Ranks" },
  }, (async ({ group, pairs, top }: { group: string; pairs: boolean; top: number }, ctx: Ctx) => {
    const key = await directionKey(group, ctx);
    type Score = number | null;
    const v = await sa<{
      label: string; running: boolean; queued: boolean; behind: boolean; nextAt: string | null; last: { at: string; ok: boolean; status: string } | null;
      data: { lists: { names: string[]; s: Score[][]; w: Score[][]; p: Score[][]; prevDay: string | null; bars: Record<string, string | null> }; labels: Record<string, string>; dropped: unknown[]; madeAt: string } | null;
    }>(api, "direction-actions", "getDirectionRanks", [key], ctx);
    const state = { group: key, label: v.label, last_run: v.last ? { at: v.last.at, ok: v.last.ok, status: v.last.status } : null, running: v.running, queued: v.queued, next_run: v.nextAt };
    if (!v.data) return { ...state, note: "no lists for this group yet: open it once on the site's Direction Ranks page, which runs it and keeps it up to date from then on" };
    const L = v.data.lists;
    const trio = (xs: Score[][], i: number): Score[] => DIRECTION_CHARTS.map((_, c) => xs?.[c]?.[i] ?? null);
    // The page's own average: only when all three charts could be read, to one decimal.
    const average = (t: Score[]): Score => (t.some((x) => x == null) ? null : Math.round(((t[0]! + t[1]! + t[2]!) / 3) * 10) / 10);
    const charts = (t: Score[]) => Object.fromEntries(DIRECTION_CHARTS.map((c, i) => [c, t[i]]));
    const byAverage = <T extends { average: Score }>(rows: T[]) => rows.sort((a, b) => (b.average ?? -Infinity) - (a.average ?? -Infinity));
    let rows: Record<string, unknown>[];
    if (!pairs) {
      rows = byAverage(L.names.map((t, i) => ({ ticker: t, ...(v.data!.labels?.[t] ? { name: v.data!.labels[t] } : {}), ...charts(trio(L.s, i)), average: average(trio(L.s, i)), beats_pct: charts(trio(L.w, i)), ...chartUrl(d, t) })));
    } else {
      const out: { pair: string; rising: string; falling: string; average: Score }[] = [];
      let q = 0;
      for (let i = 0; i < L.names.length; i++) for (let j = i + 1; j < L.names.length; j++, q++) {
        const raw = trio(L.p, q), avg = average(raw);
        if (avg == null) continue;
        // Each pair is read "i over j": the falling side goes second.
        const flip = avg < 0, a = L.names[flip ? j : i], b = L.names[flip ? i : j];
        out.push({ pair: `${a}/${b}`, rising: a, falling: b, ...charts(raw.map((x) => (x == null ? null : flip ? 0 - x : x))), average: flip ? 0 - avg : avg });
      }
      rows = byAverage(out);
    }
    return {
      ...state, made_at: v.data.madeAt, behind: v.behind, newest_bars: L.bars, names: L.names.length, ...(v.data.dropped?.length ? { dropped: v.data.dropped.length } : {}),
      of: pairs ? "pairs" : "stocks", found: rows.length, shown: Math.min(top, rows.length), rows: rows.slice(0, top), note: NOT_A_FORECAST,
    };
  }));

  tool("signal_performance", {
    title: "Signal Performance",
    description: [
      "How each alert signal has done since it fired, as the site's Signal Performance page scores it: a signal is a timeframe, a test and one side (1D RSI(14) under 30). Each row has how often it fired, on how many names, its verdict (working, backwards, none, early, watch) and the record the verdict rests on.",
      "Returns and edges are fractions (0.01 = 1%); an edge is the return beyond the stock's country and sector group and its usual lead over it. `record`: live (real alerts) or replay (today's signals over past prices). `signal` (an id or label from the table) answers one signal's record by horizon and year with its newest fires.",
      "The verdict rule is the site's own and fixed: don't re-judge it from a filtered window.",
    ].join(" "),
    inputSchema: {
      signal: z.string().max(300).optional(),
      timeframe: z.enum(["all", "hourly", "daily", "weekly", "monthly"]).default("all"),
      record: z.enum(["live", "replay"]).default("live"),
      window_days: z.number().int().min(1).max(10000).optional().describe("Calendar days back. Left out: everything."),
      names: z.string().max(80).default("all").describe("all, stocks, pairs, or a property type (a sub-industry)."),
      top: z.number().int().min(1).max(500).default(100),
    },
    annotations: { ...READ_ONLY, title: "Signal Performance" },
  }, (async (a: { signal?: string; timeframe: string; record: "live" | "replay"; window_days?: number; names: string; top: number }, ctx: Ctx) => {
    const query = { source: a.record, windowDays: a.window_days ?? null, names: a.names, timeframe: a.timeframe };
    const stat = (h: Record<string, any> | null | undefined) => (h ? { days: h.days, fires: h.nEdge, edge: round(h.edge, 4), ret: round(h.ret, 4), beat: round(h.beat, 3), t: round(h.t, 3), weeks: h.weeks } : null);
    const table = await sa<{ rows: Record<string, any>[]; headline: { text: string; detail: string }; firstDay: unknown; pricesTo: string; replayReady: boolean; total: Record<string, any> }>(api, "signal-actions", "getSignalTable", [query], ctx);
    const row = (r: Record<string, any>) => ({
      id: r.id, label: r.label, timeframe: r.timeframe, read: r.read, verdict: r.verdict, verdict_from: r.from, judged: stat(r.judged),
      fired: r.fired, on_names: r.firedNames, last_fired: r.lastDay, ...(r.retired ? { retired: true } : {}),
    });
    const frame = { record: a.record, timeframe: a.timeframe, window_days: a.window_days ?? null, names: a.names, prices_to: table.pricesTo, first_day: table.firstDay, replay_ready: table.replayReady };
    if (!a.signal) {
      return {
        ...frame, headline: table.headline, signals: table.rows.length, shown: Math.min(a.top, table.rows.length), rows: table.rows.slice(0, a.top).map((r) => ({ ...row(r), by_horizon: (r.stats ?? []).map(stat) })),
        total: { fired: table.total?.fired, on_names: table.total?.firedNames, by_horizon: (table.total?.stats ?? []).map(stat) },
      };
    }
    const hit = table.rows.find((r) => r.id === a.signal || same(String(r.label), a.signal!));
    if (!hit) throw new Error(`no signal "${a.signal}" in this view: take an id from the table (signal_performance without \`signal\`)`);
    const horizon = verdictHorizon(String(hit.timeframe));
    const detail = await sa<Record<string, any>>(api, "signal-actions", "getSignalDetail", [hit.id, query, horizon], ctx);
    return {
      ...frame, signal: row(hit), horizon_days: horizon, live: (detail.live ?? []).map(stat), replay: (detail.replay ?? []).map(stat),
      by_year: (detail.byYear ?? []).slice(0, 30), by_type: (detail.byType ?? []).slice(0, 30),
      fires: detail.totalTriggers ?? (detail.triggers ?? []).length,
      newest_fires: ((detail.triggers ?? []) as Record<string, any>[]).slice(0, 25).map((t) => ({ name: t.symbol, on: t.day, read: t.reading, ret_5d: round(t.ret5, 4), ret_20d: round(t.ret20, 4) })),
    };
  }));

  tool("breadth", {
    title: "Breadth",
    description: [
      "The share of each group's names trading above a moving average (or two), as the site's Breadth page counts it from the alert price database: for each group the names, how many have data, the percent above, its change over a week and a month, and where today's reading stands in the group's own history (percentile, and over the last year).",
      "`group_by`: an RBICS level, country, exchange, portfolio, or all (one row). The names counted: `tickers`, a saved `basket`, `universe: workbook`, or every listed stock, narrowed by `countries` and `sectors`. `detail_group` (a group's name, or __all__) adds its members and their distance from the average.",
    ].join(" "),
    inputSchema: {
      group_by: z.enum(["all", "rbics_economy", "rbics_sector", "rbics_subsector", "rbics_industry_group", "rbics_industry", "rbics_subindustry", "country", "exchange", "portfolio"]).default("rbics_sector"),
      ma_type: z.enum(BREADTH_MAS).default("sma"),
      periods: z.array(z.number().int().min(2).max(500)).min(1).max(2).default([200]),
      combine: z.enum(["all", "any"]).default("all").describe("With two periods: above both, or above either."),
      tickers: z.array(z.string()).max(5000).optional(),
      basket: z.string().max(120).optional(),
      universe: z.enum(["workbook"]).optional(),
      countries: z.array(z.string().max(60)).max(60).optional(),
      sectors: z.array(z.string().max(80)).max(60).optional(),
      detail_group: z.string().max(120).optional(),
    },
    annotations: { ...READ_ONLY, title: "Breadth" },
  }, (async (a: { group_by: string; ma_type: string; periods: number[]; combine: "all" | "any"; tickers?: string[]; basket?: string; universe?: "workbook"; countries?: string[]; sectors?: string[]; detail_group?: string }, ctx: Ctx) => {
    const names = a.tickers?.length ? a.tickers.map(upper).filter(k.okTicker) : a.basket ? (await basket(api, a.basket)).tickers : a.universe === "workbook" ? (await workbook(api)).map((n) => upper(n.ticker)) : undefined;
    const r = await sa<Record<string, any>>(api, "breadth-actions", "getBreadth", [{
      groupBy: a.group_by, maType: a.ma_type, periods: a.periods, combine: a.combine,
      filter: { ...(a.countries?.length ? { countries: a.countries } : {}), ...(a.sectors?.length ? { sectors: a.sectors } : {}) },
      ...(names ? { universe: [...new Set(names)] } : {}), ...(a.detail_group ? { detailGroup: a.detail_group } : {}),
    }], ctx);
    const row = (x: Record<string, any> | null) => (x ? {
      group: x.group, names: x.names, with_data: x.withData, pct_above: round(x.pctAbove, 4), ...(a.periods.length > 1 ? { pct_above_each: (x.pctAboveEach ?? []).map((p: number | null) => round(p, 4)) } : {}),
      change_1w: round(x.change1w, 4), change_1m: round(x.change1m, 4), percentile: round(x.percentile, 4), percentile_1y: round(x.percentile1y, 4),
    } : null);
    const members: Record<string, any>[] = r.detail?.members ?? [];
    return {
      as_of: r.asOf || null, history_from: r.historyFrom || null, above: a.periods.map((n) => `${a.ma_type}(${n})`).join(a.combine === "all" ? " and " : " or "),
      rows: (r.rows ?? []).map(row), total: row(r.total),
      ...(r.detail ? { detail: {
        group: r.detail.group, percentile: round(r.detail.percentile, 4), percentile_1y: round(r.detail.percentile1y, 4), members: members.length, shown: Math.min(members.length, ctx.big ? 5000 : 300),
        rows: members.slice(0, ctx.big ? 5000 : 300).map((m) => ({ ticker: m.vizTicker || m.symbol, name: m.name, close: round(m.close), state: m.state, distance_pct: (m.distancePct ?? []).map((p: number | null) => round(p, 4)), as_of: m.lastDate, ...(m.note ? { note: m.note } : {}) })),
      } } : {}),
      ...(names ? { asked: r.requested, not_in_alert_database: { count: (r.unmatched ?? []).length, first: ((r.unmatched ?? []) as { ticker: string }[]).slice(0, 25).map((u) => u.ticker) } } : {}),
    };
  }));

  // ── Fundamentals and events ──

  tool("earnings_calendar", {
    title: "Upcoming earnings",
    description: "Upcoming earnings dates for the site's names, from its earnings calendar: the day, before the open (bmo) or after the close (amc), the EPS estimate, and whether the company confirmed the date or it is the data vendor's projection. `tickers` narrows it to your names; otherwise every name reporting in the window (`days` from today, or `from`/`to`). Past prints are earnings_history's.",
    inputSchema: {
      tickers: z.array(z.string()).max(2000).optional(),
      days: z.number().int().min(1).max(120).default(30),
      from: z.string().regex(DAY).optional(),
      to: z.string().regex(DAY).optional(),
    },
    annotations: { ...READ_ONLY, title: "Upcoming earnings" },
  }, (async ({ tickers, days, from, to }: { tickers?: string[]; days: number; from?: string; to?: string }, ctx: Ctx) => {
    const start = from ?? today();
    const end = to ?? new Date(Date.parse(`${start}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
    if (end < start) throw new Error("`to` is before `from`");
    const all: { symbol: string; date: string; time: string; epsEstimated: number | null; confirmed: boolean | null; tickers?: string[] }[] = need(await api.get("/api/earnings-calendar"), "the earnings calendar");
    const asked = tickers?.length ? new Set(tickers.map(upper)) : null;
    const mine = (r: (typeof all)[number]) => [...(r.tickers ?? []), r.symbol].map(upper).filter((t) => !asked || asked.has(t));
    const rows = (Array.isArray(all) ? all : []).filter((r) => r.date >= start && r.date <= end && mine(r).length).sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
    const found = new Set(rows.flatMap(mine));
    return {
      // The calendar holds every listed name (thousands of rows): one call carries the first 500 by date.
      from: start, to: end, reports: rows.length, shown: Math.min(rows.length, ctx.big ? 20000 : 500),
      rows: rows.slice(0, ctx.big ? 20000 : 500).map((r) => ({ ticker: mine(r)[0], symbol: r.symbol, date: r.date, time: r.time || null, eps_estimate: round(r.epsEstimated), confirmed: r.confirmed })),
      ...(rows.length > 500 && !ctx.big ? { note: "more reports than one call carries: give `tickers`, a shorter window, or run it with start_job" } : {}),
      ...(asked && found.size < asked.size ? { no_date_in_window: [...asked].filter((t) => !found.has(t)) } : {}),
    };
  }));

  tool("earnings_history", {
    title: "Past earnings",
    description: "Each name's past earnings prints, oldest first: the day, before the open (bmo) or after the close (amc), EPS and revenue as reported and as estimated before the print. The newest `last` prints of up to 10 names a call (start_job takes 100). `next` is the next scheduled report, with its estimates, when the site has one.",
    inputSchema: { tickers: z.array(z.string()).min(1).max(100), last: z.number().int().min(1).max(60).default(8) },
    annotations: { ...READ_ONLY, title: "Past earnings" },
  }, (async ({ tickers, last }: { tickers: string[]; last: number }, ctx: Ctx) => {
    const out: Record<string, unknown> = {};
    for (const t of tickersOf(tickers, 10, ctx)) {
      const a = await api.get(`/api/earnings-history/${seg(t)}`);
      const all: Record<string, any>[] = a.ok && Array.isArray(a.body?.rows) ? a.body.rows : [];
      // The site's history carries the reports still to come (a date and estimates): those aren't past prints.
      const day = today(), rows = all.filter((r) => String(r.date) <= day), next = all.filter((r) => String(r.date) > day).sort((x, y) => (x.date < y.date ? -1 : 1))[0];
      const coming = next ? { next: { date: next.date, time: next.time || null, eps_estimate: round(next.epsEstimated), revenue_estimate: round(next.revenueEstimated, 9) } } : {};
      if (!a.ok) out[t] = { error: a.body?.error ?? `the site answered ${a.status}` };
      else if (!rows.length) out[t] = { prints: 0, note: a.body?.noKey ? "the site has no data-vendor key here" : "no prints on file for this name", ...coming };
      else out[t] = {
        prints: rows.length, ...(a.body.stale ? { stale: true } : {}),
        rows: rows.slice(-last).map((r) => ({ date: r.date, time: r.time || null, eps: round(r.epsActual), eps_estimate: round(r.epsEstimated), revenue: round(r.revenueActual, 9), revenue_estimate: round(r.revenueEstimated, 9) })),
        ...coming,
      };
    }
    return { names: out };
  }));

  tool("dividends", {
    title: "Dividends",
    description: "Each name's ex-dividend dates and amounts per share, oldest first, with the data vendor's label for how often it pays (Quarterly, Monthly, Special…). The newest `last` of up to 10 names a call (start_job takes 100). A dividend yield and its history are workbook metrics: valuation_snapshot and metric_history.",
    inputSchema: { tickers: z.array(z.string()).min(1).max(100), last: z.number().int().min(1).max(120).default(12) },
    annotations: { ...READ_ONLY, title: "Dividends" },
  }, (async ({ tickers, last }: { tickers: string[]; last: number }, ctx: Ctx) => {
    const out: Record<string, unknown> = {};
    for (const t of tickersOf(tickers, 10, ctx)) {
      const a = await api.get(`/api/dividend-history/${seg(t)}`);
      const rows: Record<string, any>[] = a.ok && Array.isArray(a.body?.rows) ? [...a.body.rows].sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0)) : [];
      if (!a.ok) out[t] = { error: a.body?.error ?? `the site answered ${a.status}` };
      else if (!rows.length) out[t] = { dividends: 0, note: a.body?.noKey ? "the site has no data-vendor key here" : "no dividends on file for this name" };
      else out[t] = { dividends: rows.length, ...(a.body.stale ? { stale: true } : {}), rows: rows.slice(-last).map((r) => ({ ex_date: r.date, dividend: round(r.dividend), frequency: r.frequency || null })) };
    }
    return { names: out };
  }));

  tool("fundamentals", {
    title: "Fundamentals",
    description: [
      "A name's reported fundamentals from the fundamentals workbook the site holds: its own rows (each company's sheet is its own, so row names differ by name), by fiscal quarter (Q) or fiscal year (FY), with each period's end and report date.",
      "Without `filter` or `rows`: the row names by category with their units, to pick from. With `filter` (part of a row or category name) or `rows` (exact names): their values over the newest `periods`.",
    ].join(" "),
    inputSchema: {
      ticker: z.string().min(1).max(40),
      filter: z.string().max(80).optional(),
      rows: z.array(z.string().min(1).max(160)).max(40).optional(),
      cadence: z.enum(["Q", "FY"]).default("Q"),
      periods: z.number().int().min(1).max(60).default(8),
    },
    annotations: { ...READ_ONLY, title: "Fundamentals" },
  }, (async ({ ticker, filter, rows, cadence, periods }: { ticker: string; filter?: string; rows?: string[]; cadence: "Q" | "FY"; periods: number }) => {
    const t = tickersOf([ticker], 1)[0];
    const table = need(await api.get(`/api/fundamentals/${seg(t)}`), t) as {
      fiscalYearEndMonth: number; order?: string[]; periods: Record<string, { label: string; end: string; reported: string | null }[]>;
      values: Record<string, Record<string, (number | null)[]>>; metricMeta: Record<string, { unit: string; unitLabel: string; category: string; subcategory: string }>;
    };
    const all = (table.order?.length ? table.order : Object.keys(table.values ?? {})).filter((r) => table.values?.[r]);
    const meta = (r: string) => table.metricMeta?.[r];
    const q = (filter ?? "").trim().toLowerCase();
    const pick = rows?.length ? all.filter((r) => rows.some((w) => same(w, r)))
      : q ? all.filter((r) => [r, meta(r)?.category, meta(r)?.subcategory].some((f) => (f ?? "").toLowerCase().includes(q)))
      : all.length <= 25 ? all : null;
    if (!pick) {
      const by: Record<string, { row: string; unit: string }[]> = {};
      for (const r of all) (by[meta(r)?.category || "Other"] ??= []).push({ row: r, unit: meta(r)?.unitLabel || meta(r)?.unit || "" });
      return { ticker: t, fiscal_year_ends_month: table.fiscalYearEndMonth, rows: all.length, by_category: by, note: "give `filter` or `rows` for the values" };
    }
    if (!pick.length) throw new Error(`${t} has no fundamentals row matching ${rows?.length ? rows.join(", ") : `"${filter}"`}: ask without a filter for its row names`);
    const ps = table.periods?.[cadence] ?? [], from = Math.max(0, ps.length - periods);
    return {
      ticker: t, cadence, fiscal_year_ends_month: table.fiscalYearEndMonth,
      periods: ps.slice(from).map((p) => ({ label: p.label, end: p.end, reported: p.reported })),
      rows: Object.fromEntries(pick.map((r) => [r, { unit: meta(r)?.unitLabel || meta(r)?.unit || "", category: meta(r)?.category || undefined, values: (table.values[r]?.[cadence] ?? []).slice(from).map((x) => round(x, 9)) }])),
      ...(rows?.length && pick.length < rows.length ? { not_found: rows.filter((w) => !pick.some((r) => same(w, r))) } : {}),
    };
  }));

  tool("short_interest", {
    title: "Short interest",
    description: "Short interest for workbook names, from the short-interest series the workbook carries (its own, and FINRA's twice-monthly reports where the site has them): each series' value now, the day it is from, the value about a month of trading days earlier, and where today's stands in the name's own history over the look-back (`own_pct`: the share of days at or below it). In the site's units (percent of shares; days to cover in days).",
    inputSchema: { tickers: z.array(z.string()).min(1).max(1000), lookback_years: z.number().min(0.5).max(15).default(2) },
    annotations: { ...READ_ONLY, title: "Short interest" },
  }, (async ({ tickers, lookback_years }: { tickers: string[]; lookback_years: number }, ctx: Ctx) => {
    const asked = tickersOf(tickers, 100, ctx);
    const names = await workbook(api);
    const meta = new Map(names.map((n) => [upper(n.ticker), n]));
    const known = asked.filter((t) => meta.has(t));
    if (!known.length) return { not_in_workbook: asked, note: "none of these is a workbook name: the site holds short interest for workbook names only" };
    const metrics = [...new Set(known.flatMap((t) => meta.get(t)!.metrics ?? []))].filter((m) => /short interest|days to cover/i.test(m)).slice(0, 6);
    if (!metrics.length) throw new Error("these names carry no short-interest series (list_metrics shows what they carry)");
    const rows: Record<string, Record<string, unknown>> = Object.fromEntries(known.map((t) => [t, {}]));
    for (const metric of metrics) {
      const data = await trailing(api, metric, Math.round(lookback_years * 252));
      for (const t of known) {
        const s = data[t];
        if (!s || s.current === null || !s.values.length) { rows[t][metric] = null; continue; }
        const h = ownHistory(s.values, s.current);
        rows[t][metric] = { value: round(s.current), as_of: s.dates[s.dates.length - 1], month_earlier: round(s.values[s.values.length - 22]), own_pct: h ? round(h.pct, 3) : null, days: h?.n ?? s.values.length };
      }
    }
    const finra = await api.get("/api/finra-si");
    return {
      lookback_years, series: metrics,
      ...(finra.ok && finra.body?.latestSettlement ? { finra: { latest_settlement: finra.body.latestSettlement, fetched_at: finra.body.fetchedAt ?? null } } : {}),
      names: Object.fromEntries(known.map((t) => [t, { name: meta.get(t)!.name, ...chartUrl(d, t), ...rows[t] }])),
      ...(known.length < asked.length ? { not_in_workbook: asked.filter((t) => !meta.has(t)) } : {}),
    };
  }));

  // ── The Book and the saved lists ──

  tool("book", {
    title: "The Long/Short Book",
    description: "The person's Long/Short Book as the site holds it: each long and each short with its size in percent of capital (when one is set), its note and the day it was added. Read every long against every short with pair_readings; rank it with daily_ranks or direction_ranks (group book:all).",
    inputSchema: {},
    annotations: { ...READ_ONLY, title: "The Long/Short Book" },
  }, (async () => {
    const v = need(await api.get(`/api/prefs/${encodeURIComponent(BOOK_PREF)}`), "the Book")?.value as BookBlob | null;
    const side = (ps: unknown) => positions(ps).map((p) => ({ ticker: upper(p.t), size_pct: typeof p.w === "number" ? p.w : null, ...(p.note ? { note: p.note } : {}), added: p.at || null, ...chartUrl(d, upper(p.t)) }));
    const longs = side(v?.longs), shorts = side(v?.shorts);
    return { longs: longs.length, shorts: shorts.length, long: longs, short: shorts, ...(longs.length + shorts.length ? {} : { note: "the Book is empty" }) };
  }));

  tool("saved_lists", {
    title: "Baskets and portfolios",
    description: "The person's saved lists: the site's baskets (viz tickers, with any pairs kept in leg order and whether the list's Discord delivery is on) and the alert app's portfolios (alert symbols, their pairs, and whether their alerts are on). `name` answers the lists of that name only. A basket's name works as `basket` in screen, breadth and valuation_snapshot.",
    inputSchema: { kind: z.enum(["all", "baskets", "portfolios"]).default("all"), name: z.string().max(120).optional() },
    annotations: { ...READ_ONLY, title: "Baskets and portfolios" },
  }, (async ({ kind, name }: { kind: "all" | "baskets" | "portfolios"; name?: string }, ctx: Ctx) => {
    const named = <T extends { name: string }>(xs: T[]) => (name ? xs.filter((x) => same(x.name, name)) : xs);
    const out: Record<string, unknown> = {};
    if (kind !== "portfolios") {
      const lists: { id: string; name: string; tickers: string[]; pairs: { a: string; b: string }[]; alerts: { enabled: boolean }; kind: string }[] = need(await api.get("/api/lists?symbols=0"), "the baskets")?.lists ?? [];
      out.baskets = named(lists).map((l) => ({ id: l.id, name: l.name, ...(l.kind !== "list" ? { kind: l.kind } : {}), names: l.tickers.length, tickers: l.tickers, ...(l.pairs?.length ? { pairs: l.pairs.map((p) => `${p.a}/${p.b}`) } : {}), discord: !!l.alerts?.enabled }));
    }
    if (kind !== "baskets") {
      try {
        const ps = await sa<{ portfolioId: string; name: string; tickers: string[]; pairs?: { ticker1: string; ticker2: string }[]; enabled: boolean; webhookSet: boolean }[]>(api, "portfolio-actions", "listPortfolios", [], ctx);
        out.portfolios = named(ps).map((p) => ({ id: p.portfolioId, name: p.name, names: p.tickers.length, tickers: p.tickers, ...(p.pairs?.length ? { pairs: p.pairs.map((x) => `${x.ticker1}/${x.ticker2}`) } : {}), alerts_on: !!p.enabled, discord_webhook_set: !!p.webhookSet }));
      } catch (e) {
        if (kind === "portfolios") throw e;
        out.portfolios_error = (e as Error).message;
      }
    }
    return out;
  }));

  tool("list_nightly_scans", {
    title: "Nightly screens",
    description: "The site's Nightly Screens: each saved screen that runs after the close and posts the names that newly pass to the Inbox (never to Discord), with whether it is on, which page's screen it is, its last run and how many hits that found. Its hits are GET /api/alerts/hits (api_get).",
    inputSchema: {},
    annotations: { ...READ_ONLY, title: "Nightly screens" },
  }, (async () => {
    const r = need(await api.get("/api/alerts"), "the nightly screens");
    return {
      screens: ((r.alerts ?? []) as Record<string, any>[]).map((a) => ({
        id: a.id, name: a.name, screen: a.screenId, on: !!a.enabled, posts: a.mode === "every" ? "every hit of every run" : "newly passing names", cooldown_days: a.cooldownDays,
        last_run: a.lastRunAt ?? null, last_status: a.lastStatus ?? null, last_hits: a.lastHitCount ?? null, unread_hits: a.unread ?? 0, data_mode: a.dataMode,
      })),
      running: !!r.run?.running, next_run: r.run?.nextScheduledAt ?? null,
    };
  }));
}

// ─── The tools that change something: only for a connection that was allowed to (WRITE_SCOPE) ────────────────────

export function siteWriteTools(k: Kit): void {
  const { tool, d, api, sa, need, upper, okTicker, alertSymbols, workbook, TF, SCAN_TF } = k;
  const CHANGES = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
  const DELETES = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } as const;
  type Alert = Record<string, any> & { alertId: string; name: string; ticker: string; ticker1: string; ticker2: string; isRatio: boolean; timeframe: string };
  const on = (a: Alert) => (a.isRatio ? `${a.ticker1}/${a.ticker2}` : a.ticker);
  /** A flat alert's tests (`{ condition_1: { conditions: [...] } }`, as the site's dialogs save them), or null. */
  const flat = (a: Alert): string[] | null => {
    const c = a.conditions as Record<string, { conditions?: unknown }> | null | undefined;
    const keys = Object.keys(c ?? {}), list = c?.condition_1?.conditions;
    return keys.length === 1 && Array.isArray(list) && list.every((x) => typeof x === "string") ? (list as string[]) : null;
  };
  const filled = (v: unknown) => !!v && typeof v === "object" && Object.keys(v as object).length > 0;
  /** The engine reads these tests on at least one of the names, or says why not: a test it can't read never saves. */
  const readable = async (names: string[], conditions: string[], logic: string, timeframe: string): Promise<void> => {
    const r = await sa<{ checked: number; unchecked: { ticker: string; reason: string }[] }>(api, "alert-scan-actions", "scanTickers", [{ tickers: names.slice(0, 5), timeframe, conditions, logic, lookbackBars: 0 }]);
    if (!r.checked) throw new Error(`the alert engine couldn't read these tests (tried on ${names.slice(0, 5).join(", ")}): ${r.unchecked[0]?.reason ?? "no answer"}`);
  };

  tool("edit_alert", {
    title: "Edit an alert",
    description: [
      "Change one saved alert (its id from list_alerts): its name, its timeframe, whether it fires only when its tests start passing, and, for an alert with one flat list of tests, the tests and their AND/OR. What isn't given stays as it is; the stock or pair can't be changed (delete it and create another).",
      "New tests are engine comparisons, as screen takes them, and are read by the engine first: one it can't read is refused. An alert built from timeframe groups keeps its tests (edit those on the site).",
      "The site has no pause for a single alert: an alert is on until it is deleted. Say what will change before calling this.",
    ].join(" "),
    inputSchema: {
      alert_id: z.string().min(1).max(80),
      name: z.string().min(1).max(200).optional(),
      timeframe: TF.optional(),
      only_when_it_changes: z.boolean().optional(),
      conditions: z.array(z.string().min(1).max(300)).min(1).max(30).optional(),
      logic: z.enum(["AND", "OR"]).optional(),
    },
    annotations: { ...CHANGES, title: "Edit an alert" },
  }, (async (a: { alert_id: string; name?: string; timeframe?: "hourly" | "daily" | "weekly" | "monthly"; only_when_it_changes?: boolean; conditions?: string[]; logic?: "AND" | "OR" }) => {
    const old = await sa<Alert | null>(api, "alert-actions", "getAlert", [a.alert_id.trim()]);
    if (!old) throw new Error(`no alert ${a.alert_id}: take the id from list_alerts`);
    const tests = flat(old), grouped = filled(old.mixedTimeframeParams) || filled(old.multiTimeframeParams);
    const changed: string[] = [];
    // UpdateAlert replaces the whole alert, so everything it holds goes back as loaded (the site's edit page does the same).
    const next: Record<string, unknown> = {
      alertId: old.alertId, name: old.name, stockName: old.stockName, ticker: old.ticker, ticker1: old.ticker1, ticker2: old.ticker2, combinationLogic: old.combinationLogic,
      timeframe: old.timeframe, exchange: old.exchange, country: old.country, ratio: old.ratio, isRatio: old.isRatio,
      conditions: old.conditions, multiTimeframeParams: old.multiTimeframeParams, mixedTimeframeParams: old.mixedTimeframeParams, rawPayload: old.rawPayload,
    };
    if (a.name !== undefined && a.name.trim() !== old.name) { next.name = a.name.trim(); changed.push("name"); }
    if (a.only_when_it_changes !== undefined && a.only_when_it_changes !== !!old.triggerOnChange) { next.triggerOnChange = a.only_when_it_changes; changed.push("only_when_it_changes"); }
    const timeframe = a.timeframe ? SCAN_TF[a.timeframe] : scanTf(old.timeframe);
    if (a.timeframe && timeframe !== scanTf(old.timeframe)) {
      if (grouped) throw new Error("this alert is built from timeframe groups: its timeframe and tests are edited on the site");
      next.timeframe = timeframe; changed.push("timeframe");
    }
    const logic = a.logic ?? (String(old.combinationLogic).toUpperCase() === "OR" ? "OR" : "AND");
    const newTests = a.conditions?.map((c) => c.trim());
    const testsChange = !!newTests && JSON.stringify(newTests) !== JSON.stringify(tests), logicChange = !!a.logic && a.logic !== String(old.combinationLogic).toUpperCase();
    if (testsChange || logicChange) {
      if (grouped || !tests) throw new Error("this alert's tests aren't one flat list (it is built from timeframe groups, or an older kind): edit them on the site");
      next.conditions = { condition_1: { conditions: newTests ?? tests, combination_logic: logic } };
      next.combinationLogic = logic;
      if (testsChange) changed.push("conditions");
      if (logicChange) changed.push("logic");
    }
    if (!changed.length) throw new Error("nothing to change: what was given is what the alert already holds");
    // New tests, or the same ones on other bars: the engine reads them on the alert's own stock (a pair's first leg) first.
    if ((testsChange || changed.includes("timeframe")) && (newTests ?? tests)) await readable([old.isRatio ? old.ticker1 : old.ticker], newTests ?? tests!, logic, timeframe);
    const saved = await sa<Alert | null>(api, "alert-actions", "updateAlert", [next]);
    if (!saved) throw new Error("the alert service didn't answer with the saved alert");
    return { changed, alert: { id: saved.alertId, name: saved.name, on: on(saved), timeframe: saved.timeframe, logic: saved.combinationLogic || undefined, conditions: flat(saved) ?? saved.conditions, only_when_it_changes: !!saved.triggerOnChange } };
  }), true);

  tool("delete_alerts", {
    title: "Delete alerts",
    description: "Delete saved alerts for good, by id (from list_alerts), up to 50 a call. The site has no undo and no trash: a deleted alert stops being checked and has to be created again. Its past fires stay in the Inbox and in Signal Performance. Call this only when the person asked for these alerts to be deleted, and name them to the person first. Answers the alerts it deleted.",
    inputSchema: { alert_ids: z.array(z.string().min(1).max(80)).min(1).max(50) },
    annotations: { ...DELETES, title: "Delete alerts" },
  }, (async ({ alert_ids }: { alert_ids: string[] }) => {
    const ids = [...new Set(alert_ids.map((x) => x.trim()).filter(Boolean))];
    const found: Alert[] = [], unknown: string[] = [];
    for (const id of ids) {
      const a = await sa<Alert | null>(api, "alert-actions", "getAlert", [id]);
      if (a) found.push(a);
      else unknown.push(id);
    }
    if (!found.length) throw new Error(`none of these is an alert's id: ${unknown.join(", ")} (list_alerts has the ids)`);
    const deleted = await sa<number>(api, "alert-actions", "bulkDeleteAlerts", [found.map((a) => a.alertId)]);
    return { deleted, alerts: found.map((a) => ({ id: a.alertId, name: a.name, on: on(a), timeframe: a.timeframe })), ...(unknown.length ? { not_found: unknown } : {}) };
  }), true);

  tool("save_nightly_scan", {
    title: "Save a nightly scan",
    description: [
      "Save a scan that the site runs every night after the close, as the Scanner's own \"Create alerts…\" does: one saved scan over a list, which posts the names (or pairs) that newly pass to the Inbox, never to Discord. Use it for a list too long for one alert each.",
      "Tests are engine comparisons, as screen takes them, and are read by the engine first. The list is `tickers`, a saved `basket` (as its names are today) or `pairs`; names the alert price database doesn't hold are left out and named.",
      "Its first run only notes who passes already. It shows on Nightly Screens, where it can be switched off (set_nightly_scan) or deleted.",
    ].join(" "),
    inputSchema: {
      name: z.string().min(1).max(120),
      conditions: z.array(z.string().min(1).max(300)).min(1).max(30),
      logic: z.enum(["AND", "OR"]).default("AND"),
      timeframe: TF.default("daily"),
      lookback_bars: z.number().int().min(0).max(100).default(0).describe("Also passes when the tests held on any of this many bars before the newest."),
      tickers: z.array(z.string()).max(2000).optional(),
      basket: z.string().max(120).optional(),
      pairs: z.array(z.tuple([z.string(), z.string()])).max(2000).optional(),
      every_run: z.boolean().default(false).describe("Post every passing name every night, not only the newly passing ones."),
    },
    annotations: { ...CHANGES, title: "Save a nightly scan" },
  }, (async (a: { name: string; conditions: string[]; logic: "AND" | "OR"; timeframe: "hourly" | "daily" | "weekly" | "monthly"; lookback_bars: number; tickers?: string[]; basket?: string; pairs?: [string, string][]; every_run: boolean }) => {
    const name = a.name.trim(), conditions = a.conditions.map((c) => c.trim()), timeframe = SCAN_TF[a.timeframe];
    if ([a.tickers?.length, a.basket, a.pairs?.length].filter(Boolean).length !== 1) throw new Error("give one of tickers, basket or pairs");
    const existing: Record<string, any>[] = need(await api.get("/api/alerts"), "the nightly screens")?.alerts ?? [];
    const twin = existing.find((x) => x.screenId === NIGHTLY_SCAN.screenId && same(String(x.name), name));
    if (twin) return { saved: false, already_there: { id: twin.id, name: twin.name, on: !!twin.enabled }, note: "a nightly scan of this name exists: pick another name, or delete that one first" };
    const singles = a.pairs?.length ? [] : [...new Set((a.tickers?.length ? a.tickers.map(upper) : (await k.basket(api, a.basket!)).tickers).filter(okTicker))];
    const legs = (a.pairs ?? []).map(([x, y]) => [upper(x), upper(y)] as [string, string]).filter(([x, y]) => okTicker(x) && okTicker(y) && x !== y);
    if (!singles.length && !legs.length) throw new Error("no usable name or pair in the list");
    const { symbol } = await alertSymbols(api, [...new Set([...singles, ...legs.flat()])]);
    const missing = [...new Set([...singles, ...legs.flat()])].filter((t) => !symbol.has(t));
    const tickers = [...new Set(singles.filter((t) => symbol.has(t)).map((t) => symbol.get(t)!))];
    const seen = new Set<string>();
    const pairs = legs.filter(([x, y]) => symbol.has(x) && symbol.has(y)).map(([x, y]) => ({ ticker1: symbol.get(x)!, ticker2: symbol.get(y)! })).filter((p) => !seen.has(`${p.ticker1}/${p.ticker2}`) && !!seen.add(`${p.ticker1}/${p.ticker2}`));
    if (!tickers.length && !pairs.length) throw new Error(`none of these is in the alert price database: ${missing.slice(0, 20).join(", ")}`);
    // Asked by the site's own tickers, which the scan turns into alert symbols itself.
    await readable(legs.length ? [...new Set(legs.filter(([x, y]) => symbol.has(x) && symbol.has(y)).map(([x]) => x))] : singles.filter((t) => symbol.has(t)), conditions, a.logic, timeframe);
    // What the Scanner's dialog saves (viz/scan-alerts.ts scanAlertSpec, scan-alert-reopen.tsx ScanAlertConfig): the
    // scan the nightly run repeats, and the Scanner's settings so the Inbox card reopens it there.
    const question = { timeframe, mixed: false, conditions, combinationLogic: a.logic, groups: [{ timeframe, conditions, logic: a.logic }], groupLogic: "AND", lookbackDays: a.lookback_bars };
    const groupNames = [...new Set(pairs.flatMap((p) => [p.ticker1, p.ticker2]))];
    const editor = {
      conditions, combinationLogic: a.logic, timeframe, enableMixedTimeframe: false, timeframeGroups: [], interGroupLogic: "AND", filters: NO_SCAN_FILTERS, portfolioId: "All",
      lookbackDays: a.lookback_bars, pairMode: pairs.length > 0, pairSource: "group", ratioGroupTickers: groupNames.join(", "), universeSource: "symbols", symbolList: tickers.join(", "),
    };
    const made = need(await api.post("/api/alerts", {
      name, ...NIGHTLY_SCAN, config: { label: name, editor }, mode: a.every_run ? "every" : "new",
      spec: { v: 1, label: name, question, universe: pairs.length ? { kind: "pairs", pairs } : { kind: "symbols", tickers } },
    }), "saving the nightly scan")?.alert as { id: number; name: string } | undefined;
    if (!made) throw new Error("the site didn't answer with the saved scan");
    return {
      saved: true, id: made.id, name: made.name, scans: pairs.length ? { pairs: pairs.length } : { names: tickers.length },
      ...(missing.length ? { not_in_alert_database: missing } : {}),
      runs: "every night after the close; the first run only notes who passes already",
      ...(pairs.length ? { on_the_scanner: "its card reopens the Scanner with these legs as one ratio group (every pair among them); the nightly run keeps to the pairs given" } : {}),
    };
  }), true);

  tool("set_nightly_scan", {
    title: "Switch a nightly screen off or on",
    description: "Pause or resume one of the site's Nightly Screens (its id from list_nightly_scans), or rename it: a screen that is off isn't run and posts nothing until it is switched on again, and keeps its history. This is the site's pause: single alerts have none.",
    inputSchema: { id: z.number().int().min(1), on: z.boolean().optional(), name: z.string().min(1).max(120).optional() },
    annotations: { ...CHANGES, title: "Switch a nightly screen off or on" },
  }, (async ({ id, on: enabled, name }: { id: number; on?: boolean; name?: string }) => {
    if (enabled === undefined && name === undefined) throw new Error("give `on` (true or false) or a new `name`");
    const r = await api.post(`/api/alerts/${id}/update`, { ...(enabled === undefined ? {} : { enabled }), ...(name === undefined ? {} : { name: name.trim() }) });
    if (r.status === 404) throw new Error(`no nightly screen ${id}: list_nightly_scans has the ids`);
    const a = need(r, "the nightly screen").alert as Record<string, any>;
    return { id: a.id, name: a.name, screen: a.screenId, on: !!a.enabled };
  }), true);

  tool("delete_nightly_scan", {
    title: "Delete a nightly screen",
    description: "Delete one of the site's Nightly Screens for good (its id from list_nightly_scans), with its run history and the hits it found. There is no undo: to stop it for a while, switch it off with set_nightly_scan instead. Call this only when the person asked for it to be deleted.",
    inputSchema: { id: z.number().int().min(1) },
    annotations: { ...DELETES, title: "Delete a nightly screen" },
  }, (async ({ id }: { id: number }) => {
    const list: Record<string, any>[] = need(await api.get("/api/alerts"), "the nightly screens")?.alerts ?? [];
    const hit = list.find((x) => x.id === id);
    if (!hit) throw new Error(`no nightly screen ${id}: list_nightly_scans has the ids`);
    need(await api.post(`/api/alerts/${id}/delete`, {}), "deleting the nightly screen");
    return { deleted: { id: hit.id, name: hit.name, screen: hit.screenId } };
  }), true);

  /** Tickers the site can chart: a workbook name, or one its symbol search knows by exactly that symbol. */
  const chartable = async (tickers: string[]): Promise<{ ok: string[]; unknown: string[] }> => {
    const have = new Set((await workbook(api)).map((n) => upper(n.ticker)));
    const ok: string[] = [], unknown: string[] = [];
    for (const t of tickers) {
      if (have.has(t)) { ok.push(t); continue; }
      const hits: { symbol: string }[] = (await api.get(`/api/yahoo-search?q=${encodeURIComponent(t)}`)).body?.results ?? [];
      (hits.some((h) => upper(String(h.symbol)) === t) ? ok : unknown).push(t);
    }
    return { ok, unknown };
  };

  tool("edit_list", {
    title: "Add or remove names",
    description: [
      "Add names to, or remove names from, the Long/Short Book, a saved basket or an alert portfolio. `where`: book, basket or portfolio; `name` is the basket's or portfolio's (saved_lists has them). Up to 50 names each way a call.",
      "The Book: `side` (long or short) for the names added, with an optional `size_pct` and `note`; adding a name already on that side updates its size or note; a name on the other side isn't moved. Its change log records the edit as the page's own would.",
      "A name the site can't find isn't added and is named in the answer. Removing a name from a list deletes no alert. Say what will change before calling this.",
    ].join(" "),
    inputSchema: {
      where: z.enum(["book", "basket", "portfolio"]),
      name: z.string().max(120).optional(),
      add: z.array(z.string()).max(50).default([]),
      remove: z.array(z.string()).max(50).default([]),
      side: z.enum(["long", "short"]).optional(),
      size_pct: z.number().min(0).max(1000).nullable().optional(),
      note: z.string().max(500).optional(),
    },
    annotations: { ...CHANGES, title: "Add or remove names" },
  }, (async (a: { where: "book" | "basket" | "portfolio"; name?: string; add: string[]; remove: string[]; side?: "long" | "short"; size_pct?: number | null; note?: string }) => {
    const add = [...new Set(a.add.map(upper).filter(okTicker))], remove = [...new Set(a.remove.map(upper).filter(okTicker))];
    if (!add.length && !remove.length) throw new Error("nothing to do: give names to add or to remove");
    const both = add.filter((t) => remove.includes(t));
    if (both.length) throw new Error(`${both.join(", ")}: asked to be both added and removed`);

    if (a.where === "book") {
      if (add.length && !a.side) throw new Error("say which `side` (long or short) the names are added to");
      const { ok, unknown } = await chartable(add);
      const path = `/api/prefs/${encodeURIComponent(BOOK_PREF)}`;
      const stored = need(await api.get(path), "the Book")?.value;
      const zone = (await api.get(`/api/prefs/${encodeURIComponent(ZONE_PREF)}`)).body?.value;
      const day = d.today?.() ?? dayIn(typeof zone === "string" && zone !== "auto" ? zone : "America/New_York");
      const c = changeBook(stored, { side: a.side ?? "long", add: ok, remove, ...(a.size_pct === undefined ? {} : { size: a.size_pct }), ...(a.note === undefined ? {} : { note: a.note }) }, day, Date.now());
      if (c.added.length + c.updated.length + c.removed.length) need(await api.post(path, { value: c.book }), "saving the Book");
      return {
        where: "book", ...(a.side ? { side: a.side } : {}), added: c.added, updated: c.updated, removed: c.removed,
        ...(c.not_changed.length || unknown.length ? { not_changed: [...c.not_changed, ...unknown.map((t) => `${t}: the site doesn't know this ticker (search_symbols finds its spelling)`)] } : {}),
        now: { longs: c.book.longs.length, shorts: c.book.shorts.length },
      };
    }

    if (!a.name?.trim()) throw new Error(`which ${a.where}? give its \`name\` (saved_lists has them)`);
    if (a.where === "basket") {
      const list: Record<string, any>[] = need(await api.get("/api/baskets"), "the baskets")?.baskets ?? [];
      const b = list.find((x) => same(String(x.name), a.name!));
      if (!b) throw new Error(`no basket named "${a.name}" (there are: ${listed(list as { name: string }[])}). This tool adds to a basket that exists: make a new one on the site's Baskets page`);
      const { ok, unknown } = await chartable(add);
      const have: string[] = (Array.isArray(b.tickers) ? b.tickers : []).map((t: string) => upper(String(t)));
      const added = ok.filter((t) => !have.includes(t)), removed = remove.filter((t) => have.includes(t));
      const not_changed = [...ok.filter((t) => have.includes(t)).map((t) => `${t}: already in it`), ...remove.filter((t) => !have.includes(t)).map((t) => `${t}: not in it`), ...unknown.map((t) => `${t}: the site doesn't know this ticker (search_symbols finds its spelling)`)];
      const tickers = [...have.filter((t) => !removed.includes(t)), ...added];
      // The whole stored basket goes back with its tickers changed, as the Baskets page saves one; a removed name's custom weight goes with it.
      if (added.length || removed.length) {
        const customWeights = b.customWeights && typeof b.customWeights === "object" ? Object.fromEntries(Object.entries(b.customWeights).filter(([t]) => !removed.includes(upper(t)))) : b.customWeights;
        need(await api.post("/api/baskets", { ...b, tickers, ...(b.customWeights === undefined ? {} : { customWeights }), updatedAt: Date.now() }), "saving the basket");
      }
      return { where: "basket", name: b.name, added, removed, ...(not_changed.length ? { not_changed } : {}), now: { names: tickers.length } };
    }

    const ps = await sa<{ portfolioId: string; name: string; tickers: string[] }[]>(api, "portfolio-actions", "listPortfolios", []);
    const p = ps.find((x) => same(x.name, a.name!));
    if (!p) throw new Error(`no portfolio named "${a.name}" (there are: ${listed(ps)})`);
    const { symbol } = await alertSymbols(api, [...add, ...remove]);
    const have = new Set(p.tickers.map(upper));
    const sym = (t: string) => symbol.get(t) ?? t;
    const adding = [...new Set(add.filter((t) => symbol.has(t) && !have.has(upper(sym(t)))).map(sym))], removing = [...new Set(remove.map(sym).filter((s) => have.has(upper(s))))];
    const not_changed = [
      ...add.filter((t) => !symbol.has(t)).map((t) => `${t}: not in the alert price database`), ...add.filter((t) => symbol.has(t) && have.has(upper(sym(t)))).map((t) => `${t}: already in it`),
      ...remove.filter((t) => !have.has(upper(sym(t)))).map((t) => `${t}: not in it`),
    ];
    let names = p.tickers.length;
    if (adding.length) names = (await sa<{ tickers: string[] } | undefined>(api, "portfolio-actions", "addStocksToPortfolio", [p.portfolioId, adding]))?.tickers.length ?? names + adding.length;
    if (removing.length) names = (await sa<{ tickers: string[] } | undefined>(api, "portfolio-actions", "removeStocksFromPortfolio", [p.portfolioId, removing]))?.tickers.length ?? names - removing.length;
    return { where: "portfolio", name: p.name, added: adding, removed: removing, ...(not_changed.length ? { not_changed } : {}), now: { names } };
  }), true);
}
