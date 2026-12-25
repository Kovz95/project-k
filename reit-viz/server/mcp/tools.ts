// The MCP connector's tools (docs/mcp-connector.md §4). Each one asks this server's own API (the routes the pages
// use) and answers a small table: nothing here reads the data files or computes an indicator itself. Every tool only
// reads. A new tool that changes something needs a scope of its own and a word on the consent page (oauth.ts).
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { classifyPriceSeries } from "@shared/valuationRules";
import { monthNumber, periodBars, weekNumber, type PeriodFreq } from "@shared/periodBars";
import { finishRuleFor, formingCount } from "@shared/formingPeriod";
import catalog from "@shared/indicatorCatalog.json";

// ─── What the tools are given ────────────────────────────────────────────────

export interface ApiAnswer { status: number; ok: boolean; body: any }
/** This server's own API, called as the signed-in site would call it. */
export interface Api {
  get(path: string): Promise<ApiAnswer>;
  post(path: string, body: unknown): Promise<ApiAnswer>;
}
export interface Bars {
  dates: string[];
  open: number[];
  high: number[];
  low: number[];
  close: number[];
  /** Absent for a name held on the workbook's prices, which carries no volume. */
  volume?: number[];
}
export interface ToolDeps {
  api: Api;
  /** One alert-engine expression on bars: a value a bar, NaN where it has no reading. Absent = the engine is off. */
  series?: (expression: string, bars: Bars) => Promise<ArrayLike<number>>;
  today?: () => string;
}

/** The most text one answer carries (Claude takes about 150,000 characters; this leaves room). */
export const MAX_CHARS = 100_000;
export const TRADING_DAYS = 252;
/** "Chart says" parts, in the order its rows write them (client/src/lib/absDirection DIR_PARTS; a test holds it). */
export const CHART_SAYS_PARTS = ["long", "medium", "weekly", "momentum", "structure"] as const;

// ─── Small helpers ───────────────────────────────────────────────────────────

const text = (o: unknown) => ({ content: [{ type: "text" as const, text: typeof o === "string" ? o : JSON.stringify(o) }] });
const fail = (message: string) => ({ ...text(message), isError: true });
const round = (v: number | null | undefined, sig = 6): number | null =>
  typeof v === "number" && Number.isFinite(v) ? Number(v.toPrecision(sig)) : null;
const upper = (t: string) => t.trim().toUpperCase();
const okTicker = (t: string) => t.length > 0 && t.length <= 40 && !/[\\/?#%]|\.\./.test(t);
const seg = (t: string) => encodeURIComponent(t);

function tickersOf(list: string[], max: number): string[] {
  const out = [...new Set(list.map(upper).filter(okTicker))];
  if (!out.length) throw new Error("no usable ticker in the list");
  if (out.length > max) throw new Error(`at most ${max} tickers a call (got ${out.length}): split the list`);
  return out;
}

function need(a: ApiAnswer, what: string): any {
  if (a.ok) return a.body;
  throw new Error(`${what}: ${a.body?.error ?? a.body?.message ?? `the site answered ${a.status}`}`);
}

/** Which way is cheap for a valuation series, by the site's own rule list (shared/valuationRules). */
export function cheaperWhen(metric: string): "lower" | "higher" | null {
  const kind = classifyPriceSeries(metric);
  if (kind === "yield") return "higher";
  if (kind === "price-earnings" || kind === "price-other") return "lower";
  if (kind === "held-ev") return /^EV\s*\//i.test(metric.trim()) ? "lower" : /\/\s*EV\b/i.test(metric) ? "higher" : null;
  return null;
}

export interface OwnHistory { n: number; pct: number; median: number; low: number; high: number; z: number | null }
/** Where `current` stands among `values` (its own history, current included): the share at or below it (ties count
 *  half), and the usual summary. Whole-history statistics, no window. */
export function ownHistory(values: number[], current: number): OwnHistory | null {
  const v = values.filter((x) => Number.isFinite(x));
  if (v.length < 2) return null;
  const sorted = [...v].sort((a, b) => a - b);
  const n = sorted.length;
  const below = sorted.filter((x) => x < current).length;
  const equal = sorted.filter((x) => x === current).length;
  const mean = sorted.reduce((s, x) => s + x, 0) / n;
  const sd = Math.sqrt(sorted.reduce((s, x) => s + (x - mean) * (x - mean), 0) / (n - 1));
  const mid = n >> 1;
  return {
    n,
    pct: (100 * (below + equal / 2)) / n,
    median: n % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2,
    low: sorted[0],
    high: sorted[n - 1],
    z: sd > 0 ? (current - mean) / sd : null,
  };
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

interface TickerMeta { ticker: string; name?: string; sector?: string; subsector?: string; industry?: string; subindustry?: string; metrics?: string[] }
const workbook = async (api: Api): Promise<TickerMeta[]> => {
  const body = need(await api.get("/api/tickers"), "the workbook's names");
  return Array.isArray(body) ? body : [];
};

type Trailing = Record<string, { current: number | null; values: number[]; dates: string[] }>;
/** A metric's last `days` values for every workbook name, in the units the site shows (yields and growth in %),
 *  names whose series stopped left out: the site's own valuation-overview read. */
const trailing = async (api: Api, metric: string, days: number): Promise<Trailing> =>
  (need(await api.post("/api/batch-trailing", { metric, trailingDays: days }), `"${metric}"`)?.data ?? {}) as Trailing;

/** A name's daily bars as Charts draws them; a workbook name held on the workbook's prices answers with those. */
export async function dailyBars(api: Api, ticker: string): Promise<Bars & { source: string; currency?: string }> {
  const a = await api.get(`/api/chart-bars/${seg(ticker)}`);
  if (a.ok) {
    const d = a.body;
    return { dates: d.dates, open: d.opens, high: d.highs, low: d.lows, close: d.closes, volume: d.volumes, source: "price store", currency: d.currency };
  }
  if (a.status === 404 && a.body?.detail === "workbook") {
    const rows: { time: string; open: number; high: number; low: number; close: number }[] = need(await api.get(`/api/ticker/${seg(ticker)}/ohlc`), ticker);
    return {
      dates: rows.map((r) => r.time), open: rows.map((r) => r.open), high: rows.map((r) => r.high),
      low: rows.map((r) => r.low), close: rows.map((r) => r.close), source: "workbook",
    };
  }
  throw new Error(a.body?.error ?? `${ticker}: the site answered ${a.status}`);
}

/** Daily bars as weekly or monthly ones by the site's one period rule; the period still forming comes apart. */
export function toPeriod(b: Bars, freq: PeriodFreq, ticker: string, today?: string): { bars: Bars; forming: boolean } {
  const p = periodBars({ dates: b.dates, opens: b.open, highs: b.high, lows: b.low, closes: b.close, volumes: b.volume }, freq);
  const forming = formingCount(b.dates[b.dates.length - 1], freq, finishRuleFor(ticker, today)) === 1;
  const bars: Bars = {
    dates: p.map((x) => x.last), open: p.map((x) => x.open), high: p.map((x) => x.high), low: p.map((x) => x.low), close: p.map((x) => x.close),
    ...(b.volume ? { volume: p.map((x) => x.volume ?? NaN) } : {}),
  };
  return { bars, forming };
}

const sliceBars = (b: Bars, from: number, to: number): Bars => ({
  dates: b.dates.slice(from, to), open: b.open.slice(from, to), high: b.high.slice(from, to), low: b.low.slice(from, to),
  close: b.close.slice(from, to), ...(b.volume ? { volume: b.volume.slice(from, to) } : {}),
});

/** Valuation series to read when none is named: the first the names carry of each kind, forward ones first. */
export function defaultMetrics(metas: TickerMeta[]): string[] {
  const have = [...new Set(metas.flatMap((m) => m.metrics ?? []))];
  const wants = [/^P\s*\/\s*FFO\b/i, /^P\s*\/\s*AFFO\b/i, /^P\s*\/\s*E\b/i, /^EV\s*\/\s*EBITDA\b/i, /^Dividend Yield\b/i];
  const forward = (m: string) => (/FY2|NTM/i.test(m) ? 0 : /FY1/i.test(m) ? 1 : 2);
  return wants.flatMap((re) => have.filter((m) => re.test(m)).sort((a, b) => forward(a) - forward(b)).slice(0, 1));
}

const TF = z.enum(["daily", "weekly", "monthly"]);
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;

export const INSTRUCTIONS = [
  "Project K: an equity research site. Its workbook names carry valuation metrics (multiples, yields, estimates) with daily history; any listed stock has prices and indicators.",
  "To judge whether names are cheap: valuation_snapshot (each name against its own history and its sub-industry), then chart_says and indicator_readings for what the charts say.",
  "Metric names differ by data source: take them from list_metrics, never from memory. Yields and growth rates come in percent.",
  "Tickers are the site's own spellings: search_symbols finds them. Every tool only reads.",
].join(" ");

// ─── The tools ───────────────────────────────────────────────────────────────

export function registerTools(server: McpServer, d: ToolDeps): void {
  const { api } = d;
  const run = <A>(fn: (a: A) => Promise<unknown>) => async (a: A) => {
    try {
      const out = await fn(a);
      const s = JSON.stringify(out) ?? "null";
      return s.length > MAX_CHARS ? fail(`the answer is ${s.length} characters, over the ${MAX_CHARS} one call carries: ask for fewer names, metrics or bars`) : text(s);
    } catch (e) {
      return fail((e as Error)?.message ?? String(e));
    }
  };

  server.registerTool("search_symbols", {
    title: "Find a ticker",
    description: "Find the site's spelling of a stock, index, rate or crypto series by symbol, ISIN or company name. `valuation: true` marks a workbook name (it has valuation metrics); the rest have prices only.",
    inputSchema: { query: z.string().min(1).max(80), limit: z.number().int().min(1).max(30).default(10) },
    annotations: { ...READ_ONLY, title: "Find a ticker" },
  }, run(async ({ query, limit }: { query: string; limit: number }) => {
    const [hits, names] = await Promise.all([api.get(`/api/yahoo-search?q=${encodeURIComponent(query)}`), workbook(api)]);
    const has = new Set(names.map((n) => upper(n.ticker)));
    const q = query.trim().toLowerCase();
    const mine = names
      .filter((n) => n.ticker.toLowerCase() === q || (n.name ?? "").toLowerCase().includes(q))
      .map((n) => ({ symbol: n.ticker, name: n.name ?? "", exchange: "", source: "workbook" }));
    const all = [...mine, ...((need(hits, "the search").results ?? []) as { symbol: string; name: string; exchange: string; source: string }[])];
    const seen = new Set<string>();
    const results = all.filter((h) => !seen.has(upper(h.symbol)) && !!seen.add(upper(h.symbol))).slice(0, limit)
      .map((h) => ({ symbol: h.symbol, name: h.name, exchange: h.exchange || undefined, valuation: has.has(upper(h.symbol)) }));
    return { query, results };
  }));

  server.registerTool("list_names", {
    title: "Workbook names",
    description: "The workbook's names (the ones with valuation metrics) and their classification. `filter` matches any of ticker, company, sector, industry or sub-industry.",
    inputSchema: { filter: z.string().max(80).optional(), limit: z.number().int().min(1).max(500).default(200) },
    annotations: { ...READ_ONLY, title: "Workbook names" },
  }, run(async ({ filter, limit }: { filter?: string; limit: number }) => {
    const q = (filter ?? "").trim().toLowerCase();
    const rows = (await workbook(api))
      .filter((n) => !q || [n.ticker, n.name, n.sector, n.subsector, n.industry, n.subindustry].some((f) => (f ?? "").toLowerCase().includes(q)))
      .map((n) => ({ ticker: n.ticker, name: n.name, sector: n.sector, industry: n.industry, subindustry: n.subindustry }));
    return { count: rows.length, shown: Math.min(rows.length, limit), names: rows.slice(0, limit) };
  }));

  server.registerTool("list_metrics", {
    title: "Metric names",
    description: "The exact metric names the workbook stores, for one ticker or across all names (with how many names carry each). `cheaper_when` says which way is cheap for a valuation metric: lower (a multiple) or higher (a yield).",
    inputSchema: { ticker: z.string().max(40).optional(), filter: z.string().max(60).optional() },
    annotations: { ...READ_ONLY, title: "Metric names" },
  }, run(async ({ ticker, filter }: { ticker?: string; filter?: string }) => {
    const names = await workbook(api);
    const of = ticker ? names.filter((n) => upper(n.ticker) === upper(ticker)) : names;
    if (ticker && !of.length) throw new Error(`${upper(ticker)} isn't a workbook name: it has prices only (see search_symbols)`);
    const count = new Map<string, number>();
    for (const n of of) for (const m of n.metrics ?? []) count.set(m, (count.get(m) ?? 0) + 1);
    const q = (filter ?? "").trim().toLowerCase();
    const metrics = [...count.entries()].filter(([m]) => !q || m.toLowerCase().includes(q))
      .map(([metric, n]) => ({ metric, ...(ticker ? {} : { names: n }), ...(cheaperWhen(metric) ? { cheaper_when: cheaperWhen(metric) } : {}) }));
    return { ...(ticker ? { ticker: upper(ticker) } : { of_names: of.length }), metrics };
  }));

  server.registerTool("valuation_snapshot", {
    title: "Valuation now against history and peers",
    description: [
      "Where each name's valuation stands today: the metric's value, the date it is from, its place in the name's own history over the look-back (`own_pct`: the share of days at or below today's), `cheap_pct` (100 = the cheapest it has been in the look-back, 0 = the dearest; turned round for yields), and its rank among the workbook names of its sub-industry (1 = cheapest).",
      "Leave `metrics` out for a forward P/FFO, P/AFFO, P/E, EV/EBITDA and dividend yield where the names carry them; otherwise give exact names from list_metrics (at most 6).",
      "Values are in the site's units (yields in %). A multiple at or below zero has no cheap_pct. EV multiples stay at the workbook's last upload, so check `as_of`.",
    ].join(" "),
    inputSchema: {
      tickers: z.array(z.string()).min(1).max(100),
      metrics: z.array(z.string().min(1).max(80)).max(6).optional(),
      lookback_years: z.number().min(1).max(15).default(5),
    },
    annotations: { ...READ_ONLY, title: "Valuation now against history and peers" },
  }, run(async ({ tickers, metrics, lookback_years }: { tickers: string[]; metrics?: string[]; lookback_years: number }) => {
    const asked = tickersOf(tickers, 100);
    const names = await workbook(api);
    const meta = new Map(names.map((n) => [upper(n.ticker), n]));
    const known = asked.filter((t) => meta.has(t));
    const use = metrics?.length ? metrics : defaultMetrics(known.map((t) => meta.get(t)!));
    if (!known.length) return { not_in_workbook: asked, note: "none of these is a workbook name, so none has valuation metrics: prices and indicators only" };
    if (!use.length) throw new Error("these names carry none of the usual valuation metrics: name the metrics (list_metrics has them)");
    const days = Math.round(lookback_years * TRADING_DAYS);
    const rows: Record<string, Record<string, unknown>> = Object.fromEntries(known.map((t) => [t, {}]));
    for (const metric of use) {
      const data = await trailing(api, metric, days);
      const way = cheaperWhen(metric);
      const usable = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v) && (way !== "lower" || v > 0);
      for (const t of known) {
        const s = data[t];
        if (!s || s.current === null || !s.values.length) { rows[t][metric] = null; continue; }
        const h = ownHistory(s.values, s.current);
        const group = meta.get(t)!.subindustry || meta.get(t)!.industry || "";
        const peers = names.filter((n) => (n.subindustry || n.industry || "") === group).map((n) => data[upper(n.ticker)]?.current).filter(usable);
        const cheaper = usable(s.current) && way ? peers.filter((v) => (way === "lower" ? v < s.current! : v > s.current!)).length : null;
        rows[t][metric] = {
          value: round(s.current),
          as_of: s.dates[s.dates.length - 1],
          own_pct: h ? round(h.pct, 3) : null,
          cheap_pct: h && way && usable(s.current) ? round(way === "lower" ? 100 - h.pct : h.pct, 3) : null,
          own_median: h ? round(h.median) : null,
          own_low: h ? round(h.low) : null,
          own_high: h ? round(h.high) : null,
          z: h ? round(h.z, 3) : null,
          days: h?.n ?? s.values.length,
          peers: group && peers.length > 1 ? { group, n: peers.length, median: round(median(peers)), cheap_rank: cheaper === null ? null : cheaper + 1 } : null,
        };
      }
    }
    return {
      lookback_years,
      metrics: use.map((metric) => ({ metric, cheaper_when: cheaperWhen(metric) })),
      names: Object.fromEntries(known.map((t) => [t, { name: meta.get(t)!.name, subindustry: meta.get(t)!.subindustry, ...rows[t] }])),
      ...(known.length < asked.length ? { not_in_workbook: asked.filter((t) => !meta.has(t)) } : {}),
    };
  }));

  server.registerTool("metric_history", {
    title: "A metric's history",
    description: "A workbook metric's history for up to 10 names, in the site's units, one value a month (or week, or day): the last one of each period. For charting a valuation or estimate through time.",
    inputSchema: {
      tickers: z.array(z.string()).min(1).max(10),
      metric: z.string().min(1).max(80),
      lookback_years: z.number().min(0.25).max(17).default(5),
      every: z.enum(["day", "week", "month"]).default("month"),
    },
    annotations: { ...READ_ONLY, title: "A metric's history" },
  }, run(async ({ tickers, metric, lookback_years, every }: { tickers: string[]; metric: string; lookback_years: number; every: "day" | "week" | "month" }) => {
    const asked = tickersOf(tickers, 10);
    const data = await trailing(api, metric, Math.round(lookback_years * TRADING_DAYS));
    const key = every === "month" ? monthNumber : every === "week" ? weekNumber : null;
    const out: Record<string, unknown> = {};
    const missing: string[] = [];
    for (const t of asked) {
      const s = data[t];
      if (!s) { missing.push(t); continue; }
      // The last value of each period: a later day of the same period replaces the one before it.
      const dates: string[] = [], values: (number | null)[] = [];
      s.dates.forEach((day, i) => {
        if (key && dates.length && key(dates[dates.length - 1]) === key(day)) { dates.pop(); values.pop(); }
        dates.push(day); values.push(round(s.values[i]));
      });
      out[t] = { dates, values };
    }
    return { metric, cheaper_when: cheaperWhen(metric), every, series: out, ...(missing.length ? { no_current_series: missing } : {}) };
  }));

  server.registerTool("price_bars", {
    title: "Price bars",
    description: "A name's newest daily, weekly or monthly bars as the site's Charts draw them: rows of [date, open, high, low, close, volume]. Weekly and monthly bars follow the site's period rule; `last_bar_forming` says the newest one isn't finished.",
    inputSchema: { ticker: z.string().min(1).max(40), timeframe: TF.default("daily"), bars: z.number().int().min(1).max(1500).default(250) },
    annotations: { ...READ_ONLY, title: "Price bars" },
  }, run(async ({ ticker, timeframe, bars }: { ticker: string; timeframe: z.infer<typeof TF>; bars: number }) => {
    const t = tickersOf([ticker], 1)[0];
    const daily = await dailyBars(api, t);
    const p = timeframe === "daily" ? { bars: daily as Bars, forming: false } : toPeriod(daily, timeframe, t, d.today?.());
    const n = p.bars.dates.length, from = Math.max(0, n - bars);
    const b = sliceBars(p.bars, from, n);
    return {
      ticker: t, timeframe, source: daily.source, currency: daily.currency, bars_held: n,
      ...(timeframe === "daily" ? {} : { last_bar_forming: p.forming }),
      columns: ["date", "open", "high", "low", "close", "volume"],
      rows: b.dates.map((day, i) => [day, round(b.open[i]), round(b.high[i]), round(b.low[i]), round(b.close[i]), round(b.volume?.[i], 9)]),
    };
  }));

  server.registerTool("chart_says", {
    title: "Chart says",
    description: `The site's own up/down reading of each name's chart ("Chart says"): a score from -5 to +5, the five parts behind it (${CHART_SAYS_PARTS.join(", ")}: each up, flat or down), how many bars the reading has held, and the day read. Up to 40 names. The site says no direction has been shown to predict returns: treat it as a description of the chart.`,
    inputSchema: { tickers: z.array(z.string()).min(1).max(40) },
    annotations: { ...READ_ONLY, title: "Chart says" },
  }, run(async ({ tickers }: { tickers: string[] }) => {
    const asked = tickersOf(tickers, 40);
    const file = need(await api.get("/api/abs-direction"), "Chart says");
    const rows: Record<string, [number, string, number, string, number]> = { ...(file.rows ?? {}) };
    const off = asked.filter((t) => !rows[t]);
    if (off.length) Object.assign(rows, need(await api.get(`/api/abs-direction/symbols?s=${off.map(seg).join(",")}`), "Chart says").rows ?? {});
    const word = (c: string) => (c === "+" ? "up" : c === "-" ? "down" : "flat");
    return {
      computed_at: file.computedAt ?? null,
      readings: Object.fromEntries(asked.filter((t) => rows[t]).map((t) => {
        const [score, parts, held, day] = rows[t];
        return [t, { score, parts: Object.fromEntries(CHART_SAYS_PARTS.map((p, i) => [p, word(parts[i] ?? "0")])), bars_held: held, as_of: day }];
      })),
      ...(asked.some((t) => !rows[t]) ? { no_reading: asked.filter((t) => !rows[t]) } : {}),
    };
  }));

  server.registerTool("list_indicators", {
    title: "Indicator functions",
    description: "The alert engine's indicator functions, for indicator_readings: each entry's name, group and the function names to call. `filter` matches a name, group or function.",
    inputSchema: { filter: z.string().max(60).optional() },
    annotations: { ...READ_ONLY, title: "Indicator functions" },
  }, run(async ({ filter }: { filter?: string }) => {
    const q = (filter ?? "").trim().toLowerCase();
    const entries = (catalog.entries as unknown as { id: string; label?: string; group?: string; engine?: string[]; draw?: { params?: Record<string, unknown[]> } }[])
      .filter((e) => e.engine?.length)
      .filter((e) => !q || [e.id, e.label, e.group, ...(e.engine ?? [])].some((f) => (f ?? "").toLowerCase().includes(q)))
      .map((e) => ({
        name: e.label ?? e.id, group: e.group, functions: e.engine,
        ...(e.draw?.params ? { settings: Object.fromEntries(Object.entries(e.draw.params).map(([k, v]) => [k, v[1]])) } : {}),
      }));
    return { count: entries.length, note: "an expression is a call such as rsi(14), sma(50), bbands(20, 2, type='upper') or zscore(rsi(14), lookback=20)", indicators: entries };
  }));

  server.registerTool("indicator_readings", {
    title: "Indicator readings",
    description: [
      "Alert-engine indicators on each name's own bars: the newest `last` readings of each expression, with their days. The numbers are the ones the site's charts and alerts show.",
      "Expressions are engine calls: rsi(14), sma(200), bbands(20, 2, type='upper'), zscore(rsi(14), lookback=20). list_indicators has the functions.",
      "Weekly and monthly readings are on finished periods only, as an alert reads them. Up to 40 names and 8 expressions a call.",
    ].join(" "),
    inputSchema: {
      tickers: z.array(z.string()).min(1).max(40),
      expressions: z.array(z.string().min(1).max(200)).min(1).max(8),
      timeframe: TF.default("daily"),
      last: z.number().int().min(1).max(60).default(1),
    },
    annotations: { ...READ_ONLY, title: "Indicator readings" },
  }, run(async ({ tickers, expressions, timeframe, last }: { tickers: string[]; expressions: string[]; timeframe: z.infer<typeof TF>; last: number }) => {
    if (!d.series) throw new Error("the indicator engine isn't running on the server");
    const asked = tickersOf(tickers, 40);
    const out: Record<string, unknown> = {};
    for (const t of asked) {
      let bars: Bars;
      try {
        const daily = await dailyBars(api, t);
        if (timeframe === "daily") bars = daily;
        else {
          const p = toPeriod(daily, timeframe, t, d.today?.());
          bars = p.forming ? sliceBars(p.bars, 0, p.bars.dates.length - 1) : p.bars;
        }
      } catch (e) {
        out[t] = { error: (e as Error).message };
        continue;
      }
      const n = bars.dates.length, from = Math.max(0, n - last);
      const readings: Record<string, unknown> = {};
      for (const expression of expressions) {
        try {
          const line = await d.series(expression, bars);
          readings[expression] = last === 1 ? round(line[n - 1]) : Array.from({ length: n - from }, (_, i) => round(line[from + i]));
        } catch (e) {
          readings[expression] = { error: (e as Error).message };
        }
      }
      out[t] = { as_of: bars.dates[n - 1] ?? null, close: round(bars.close[n - 1]), ...(last > 1 ? { dates: bars.dates.slice(from) } : {}), readings };
    }
    return { timeframe, names: out };
  }));

  server.registerTool("api_get", {
    title: "Read any page's data",
    description: [
      "Read one of the site's own GET endpoints under /api/ (what its pages load), for anything the other tools don't cover: /api/daily-ranks, /api/earnings-calendar, /api/events/<TICKER>, /api/fundamentals/<TICKER>, /api/performance, /api/data/status, /api/valuation-asof …",
      "`select` takes a dotted path into the answer (rows.AAPL, data.0.name) so a large answer can be read in parts; `keys: true` lists the answer's keys instead of its values.",
    ].join(" "),
    inputSchema: {
      path: z.string().min(5).max(400).describe("Starts with /api/. May carry a query string."),
      select: z.string().max(200).optional(),
      keys: z.boolean().default(false),
    },
    annotations: { ...READ_ONLY, title: "Read any page's data" },
  }, run(async ({ path, select, keys }: { path: string; select?: string; keys: boolean }) => {
    const refused = apiGetRefusal(path);
    if (refused) throw new Error(refused);
    const u = apiGetUrl(path)!;
    let body = need(await api.get(u.pathname + u.search), u.pathname);
    for (const part of (select ?? "").split(".").filter(Boolean)) {
      if (body === null || typeof body !== "object" || !(part in body)) throw new Error(`select: nothing at "${part}"`);
      body = body[part];
    }
    if (keys) {
      if (Array.isArray(body)) return { array: body.length, first: body.length && typeof body[0] === "object" && body[0] ? Object.keys(body[0]) : body[0] ?? null };
      return body && typeof body === "object" ? { keys: Object.keys(body).slice(0, 2000) } : { value: body };
    }
    return body;
  }));
}

/** The path as the site will read it (dot segments resolved), or null when it isn't one of its own under /api/. */
function apiGetUrl(p: string): URL | null {
  if (!p.startsWith("/api/") || /[\\\s]/.test(p)) return null;
  try {
    const u = new URL(p, "http://viz.invalid");
    return u.host === "viz.invalid" && u.pathname.startsWith("/api/") && !u.pathname.includes("//") && !u.hash ? u : null;
  } catch {
    return null;
  }
}

/** Why api_get won't read a path, or null. Only GETs under /api/, and no stream, file download or sign-in state. */
export function apiGetRefusal(p: string): string | null {
  const u = apiGetUrl(p);
  if (!u) return "only this site's own paths under /api/";
  if (/\/stream$|\.xlsx$/i.test(u.pathname)) return "a stream or a file download: not readable here";
  if (/^\/api\/(sa|auth|mcp)(\/|$)/.test(u.pathname)) return "not readable here: the alert section's actions and the sign-in aren't GET data";
  return null;
}
