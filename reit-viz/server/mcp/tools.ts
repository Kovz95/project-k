// The MCP connector's tools (docs/mcp-connector.md §4). Each one asks this server's own API (the routes the pages
// use) and answers a small table: nothing here reads the data files or computes an indicator itself. The tools that
// change something (`writes`) are registered only for a connection allowed to (WRITE_SCOPE), and the consent page
// (oauth.ts) says what they are. The second batch (ranks, fundamentals, the Book, managing alerts) is siteTools.ts.
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { classifyPriceSeries } from "@shared/valuationRules";
import { applyClassOverrides, type OverrideMap } from "@/lib/classOverrideApply";
import { formingTitle, withLiveBar } from "@/lib/chartFrequency";
import { liveBarFrom, type QuoteLike } from "@/lib/liveBarFrom";
import { monthNumber, periodBars, weekNumber, type PeriodFreq } from "@shared/periodBars";
import { finishRuleFor, formingCount } from "@shared/formingPeriod";
import { fromWire, toWire } from "@shared/stockAlertsWire";
import catalog from "@shared/indicatorCatalog.json";
import { JOB_PAGE_CHARS, type JobStore } from "./jobs";
import { WRITE_SCOPE } from "./oauth";
import { pairScan, readsValuation, siteReadTools, siteWriteTools, uncheckedNames, type Kit } from "./siteTools";
import { researchScreenSaveTool } from "./researchScreen";
import { pageScreenSaveTool, pageScreenTool } from "./pageScreens";
import { screenerPresetTool } from "./screenerPresets";
import { pageTemplateTool, universalScreenTool } from "./pageTemplates";
import { pullbackSetupTool } from "./pullbackSetups";
import { matrixListTool } from "./matrixLists";
import { pairTemplateTool } from "./corrTemplates";
import { workspaceTools } from "./workspaces";
import { wallTools } from "./wallTools";
import { pageTools } from "./pageTools";
import { inboxChannels, inboxWhere } from "./inboxChannels";
import { TIMEFRAME_OPTIONS } from "@/stock-alerts/app/inbox/channels/_components/channelText";
import { ALL_CONDITIONS } from "@/stock-alerts/app/alerts/add/_components/conditionCatalog";
import { valuationExpression } from "@/stock-alerts/app/alerts/add/_components/types";
import {
  VALUATION_YEARS,
  nameValuationOffer,
  pickValuationKey,
  valuationAddParams,
  valuationNeedsValue,
  workbookValuationOffer,
  type OfferAsk,
  type ValuationKeysOf,
  type ValuationOffer,
  type WorkbookValuationsOf,
} from "@/stock-alerts/viz/valuation/valuation-forms";
import { researchTools } from "./researchTools";
import { groupRows } from "./perfGroup";

// ─── What the tools are given ────────────────────────────────────────────────

export interface ApiAnswer { status: number; ok: boolean; body: any }
/** This server's own API, called as the signed-in site would call it. */
export interface Api {
  get(path: string, timeoutMs?: number): Promise<ApiAnswer>;
  post(path: string, body: unknown, timeoutMs?: number): Promise<ApiAnswer>;
  /** For a page whose own delete is a DELETE (Daily Ranks). */
  delete(path: string, timeoutMs?: number): Promise<ApiAnswer>;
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
  /** `lack`: what the bars don't have, as the Alert indicator tells the engine ("candles" for a line's closes standing
   *  in); by default "volume" when the bars have none, else "nothing". */
  series?: (expression: string, bars: Bars, lack?: "nothing" | "candles" | "volume") => Promise<ArrayLike<number>>;
  today?: () => string;
  /** The site's address as this request reached it, for links that open a chart. */
  origin?: string;
  /** What the connection was allowed (oauth.ts): the tools that change something need WRITE_SCOPE. */
  scopes?: readonly string[];
  /** Long runs started with start_job. Absent = no job tools. */
  jobs?: JobStore;
  /** The wait between two looks at a run in progress (run_screen). Tests don't wait. */
  pause?: (ms: number) => Promise<void>;
}

/** How a tool is run: `big` for a job (start_job), which takes ten times the names and has no 240-second limit. */
export interface Ctx { big: boolean }
export interface ToolDef {
  name: string;
  config: { title: string; description: string; inputSchema: z.ZodRawShape; annotations: Record<string, unknown> };
  fn: (args: any, ctx: Ctx) => Promise<unknown>;
  /** Changes something on the site: never run as a job, and registered only with WRITE_SCOPE. */
  writes?: boolean;
}
export { WRITE_SCOPE };
/** A job's calls to the site may take this long (a scan of a whole universe takes minutes). */
const JOB_CALL_MS = 15 * 60_000;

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

/** The list's usable tickers, at most `max` a call: ten times that in a job. */
function tickersOf(list: string[], max: number, ctx?: Ctx): string[] {
  const out = [...new Set(list.map(upper).filter(okTicker))];
  if (!out.length) throw new Error("no usable ticker in the list");
  const cap = ctx?.big ? max * 10 : max;
  if (out.length > cap) throw new Error(ctx?.big ? `at most ${cap} tickers a job (got ${out.length})` : `at most ${max} tickers a call (got ${out.length}): use start_job for up to ${max * 10}`);
  return out;
}

/** One of the alert section's server actions (POST /api/sa/:module/:fn), as its pages call it. */
export async function sa<T>(api: Api, module: string, fn: string, args: unknown[], ctx?: Ctx): Promise<T> {
  const a = await api.post(`/api/sa/${module}/${fn}`, { args: toWire(args) }, ctx?.big ? JOB_CALL_MS : undefined);
  // A long action answers 200 before it knows how it ends, so a failure can come as { error } too.
  if (!a.ok || (a.body && typeof a.body === "object" && typeof a.body.error === "string" && !("result" in a.body))) {
    throw new Error(`the alert engine: ${a.body?.error ?? `the site answered ${a.status}`}`);
  }
  return fromWire(a.body?.result) as T;
}

/** The site's tickers as the alert database spells them (universe-actions.matchUniverse). */
async function alertSymbols(api: Api, tickers: string[], ctx?: Ctx): Promise<{ symbol: Map<string, string>; unmatched: string[] }> {
  const r = await sa<{ matched: { ticker: string; symbol: string }[]; unmatched: { ticker: string }[] }>(api, "universe-actions", "matchUniverse", [tickers], ctx);
  return { symbol: new Map(r.matched.map((m) => [upper(m.ticker), m.symbol])), unmatched: r.unmatched.map((u) => upper(u.ticker)) };
}

const chartUrl = (d: ToolDeps, ticker: string) => (d.origin ? { chart: `${d.origin}/?ticker=${encodeURIComponent(ticker)}#/` } : {});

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

/** What to know before reading a series the site doesn't keep up (shared/valuationRules' "volume" kind: the workbook's
 *  own volumes and volatility, empty on the days after an upload), or null. A FactSet workbook's dollar-volume rows are
 *  zero on all but its refresh days (docs/implied-cap-rate-removal-plan.md, decision 3). */
export function seriesNote(metric: string): string | null {
  if (classifyPriceSeries(metric) !== "volume") return null;
  return /volume/i.test(metric)
    ? "a workbook volume series: not kept up between uploads, and zero or empty on most days of a FactSet workbook. `liquidity` reads dollar volume from the bars"
    : "a workbook series the site doesn't keep up between uploads";
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

type TickerMeta = { ticker: string; name?: string; sector?: string; subsector?: string; industry?: string; subindustry?: string; metrics?: string[] };
/** The workbook's names, classified as the site classifies them: the file's rows (/api/tickers answers them raw) under
 *  the saved overrides, by the rule the pages apply them with (lib/classOverrideApply). The overrides route answers
 *  `{ overrides: { TICKER: { subindustry, … } } }`; without them every peer group would be the workbook's own, so a
 *  route that doesn't answer is an error, never the raw classification. */
const workbook = async (api: Api): Promise<TickerMeta[]> => {
  const [names, over] = await Promise.all([api.get("/api/tickers"), api.get("/api/classification-overrides")]);
  const body = need(names, "the workbook's names");
  const map = need(over, "the classification overrides")?.overrides;
  if (!map || typeof map !== "object" || Array.isArray(map)) throw new Error("the classification overrides: the site answered no `overrides` map");
  return applyClassOverrides<TickerMeta>(Array.isArray(body) ? body : [], map as OverrideMap);
};

/** A saved basket's tickers, by its name. */
async function basket(api: Api, name: string): Promise<{ name: string; tickers: string[] }> {
  const list: { name: string; tickers: string[] }[] = need(await api.get("/api/baskets"), "the baskets")?.baskets ?? [];
  const b = list.find((x) => x.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (!b) throw new Error(`no basket named "${name}" (there are: ${list.map((x) => x.name).slice(0, 30).join(", ") || "none"})`);
  return { name: b.name, tickers: b.tickers.map(upper) };
}
const basketTickers = async (api: Api, name: string): Promise<string[]> => (await basket(api, name)).tickers;

type Trailing = Record<string, { current: number | null; values: number[]; dates: string[] }>;
/** A metric's last `days` values for every workbook name, in the units the site shows (yields and growth in %),
 *  names whose series stopped left out: the site's own valuation-overview read. */
const trailing = async (api: Api, metric: string, days: number): Promise<Trailing> =>
  (need(await api.post("/api/batch-trailing", { metric, trailingDays: days }), `"${metric}"`)?.data ?? {}) as Trailing;

/** A name's stored hourly candles (GET /api/bars/hourly), each at its open time; the hour still forming isn't among them. */
type HourRow = { t: number; o: number; h: number; l: number; c: number; v: number | null };
export async function hourlyBars(api: Api, ticker: string, opts: { forming?: boolean } = {}): Promise<Bars & { source: string; forming?: HourRow | null }> {
  const a = need(await api.get(`/api/bars/hourly/${seg(ticker)}${opts.forming ? "?forming=1" : ""}`), ticker);
  const rows: { t: number; o: number; h: number; l: number; c: number; v: number | null }[] = a.bars ?? [];
  if (!rows.length) throw new Error(`${ticker}: ${a.noHistory ? "no hourly prices: FMP has none" : a.fetchError || "no hourly prices yet"}`);
  return {
    dates: rows.map((r) => new Date(r.t).toISOString().slice(0, 16) + "Z"), open: rows.map((r) => r.o), high: rows.map((r) => r.h),
    low: rows.map((r) => r.l), close: rows.map((r) => r.c), volume: rows.map((r) => r.v ?? NaN), source: "price store (hourly)",
    ...(opts.forming ? { forming: (a.forming as HourRow | null) ?? null } : {}),
  };
}

/** The bar Charts draws apart from a name's finished ones, as ChartPane draws it (never an indicator's): the store's
 *  hour in progress on 1H; else today's session so far from the live quote (`liveBarFrom`), folded into the week or
 *  month still forming by Charts' own `withLiveBar`. With the quote it read. */
async function formingBar(api: Api, ticker: string, timeframe: Tf, bars: Bars, lastForming: boolean, hour?: HourRow | null) {
  const row = (label: string, date: string, b: { open: number; high: number; low: number; close: number; volume?: number | null }) => ({
    label, date, open: round(b.open), high: round(b.high), low: round(b.low), close: round(b.close), ...(b.volume != null ? { volume: round(b.volume, 9) } : {}),
  });
  if (timeframe === "hourly") {
    return hour ? { forming: row(formingTitle("hourly"), new Date(hour.t).toISOString().slice(0, 16) + "Z", { open: hour.o, high: hour.h, low: hour.l, close: hour.c, volume: hour.v }) } : {};
  }
  const a = await api.post("/api/quotes/live", { symbols: [ticker] });
  const q: LiveQuoteLike | undefined = a.ok ? a.body?.quotes?.[0] : undefined;
  const quote = !q ? { error: a.body?.error ?? `the site answered ${a.status}` } : q.error ? { error: q.error } : {
    last: round(q.last), previous_close: round(q.previousClose), market: q.marketState,
    at: q.regularMarketTime ? new Date(q.regularMarketTime * 1000).toISOString() : null, ...(q.day ? { session: q.day } : {}),
  };
  const n = bars.dates.length, at = (i: number) => ({ time: bars.dates[i], open: bars.open[i], high: bars.high[i], low: bars.low[i], close: bars.close[i], ...(bars.volume ? { volume: bars.volume[i] } : {}) });
  const nFinal = lastForming ? n - 1 : n;
  const final = nFinal > 0 ? [at(nFinal - 1)] : [];
  const period = timeframe as "daily" | "weekly" | "monthly";
  const f = withLiveBar(final, lastForming && n ? { bar: at(n - 1), period } : null, q && !q.error ? liveBarFrom(q) : null, period);
  return { quote, ...(f ? { forming: row(formingTitle(f.period), String(f.bar.time), f.bar) } : {}) };
}
type LiveQuoteLike = QuoteLike & { previousClose: number | null; regularMarketTime: number | null; error?: string };

/** A name's finished bars on a timeframe, and whether a newer one is still forming. */
async function barsOn(d: ToolDeps, ticker: string, timeframe: Tf): Promise<{ bars: Bars; forming: boolean; source: string; currency?: string }> {
  if (timeframe === "hourly") {
    const h = await hourlyBars(d.api, ticker);
    return { bars: h, forming: false, source: h.source };
  }
  const daily = await dailyBars(d.api, ticker);
  if (timeframe === "daily") return { bars: daily, forming: false, source: daily.source, currency: daily.currency };
  const p = toPeriod(daily, timeframe, ticker, d.today?.());
  return { bars: p.forming ? sliceBars(p.bars, 0, p.bars.dates.length - 1) : p.bars, forming: p.forming, source: daily.source, currency: daily.currency };
}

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

const TF = z.enum(["hourly", "daily", "weekly", "monthly"]);
type Tf = z.infer<typeof TF>;
/** The alert engine's names for the timeframes: a scan's, and the price service's enum. */
const SCAN_TF: Record<Tf, string> = { hourly: "1h", daily: "1d", weekly: "1wk", monthly: "1mo" };
/** list_indicators' `valuation`: Add Alert's Valuation category's choices. */
type ValuationAsk = { ticker?: string; ticker2?: string; timeframe: Tf; key?: string; value?: number; years?: number };
const TF_ENUM: Record<Tf, number> = { hourly: 1, daily: 2, weekly: 3, monthly: 4 };
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
const lastOf = <T,>(xs: ArrayLike<T> | undefined): T | undefined => (xs && xs.length ? xs[xs.length - 1] : undefined);
const lastFinite = (xs: ArrayLike<number | null> | undefined): number | null => {
  for (let i = (xs?.length ?? 0) - 1; i >= 0; i--) if (typeof xs![i] === "number" && Number.isFinite(xs![i])) return xs![i] as number;
  return null;
};

/** A side of a test that is a bar's own column, newest bar: `close`, `volume[-1]`. */
const PRICE_COLUMN = /^(open|high|low|close|volume)(\[-1\])?$/;
/** An engine expression that is a test (a comparison), not a bare reading. */
export const isTest = (expression: string): boolean => /[<>]|==|!=/.test(expression);
/** Each operand of a test with its newest reading, by the name it is written with: the engine's own reading for an
 *  indicator (its trace names only those), and the newest bar's for a price column. A number has no entry. Before
 *  this the first indicator's reading was answered as the test's "value": `close > sma(50)` said sma(50) for close. */
export function operandReadings(
  test: string,
  trace: { readings?: { operand: string; values: (number | null)[] }[] } | undefined,
  bar: Partial<Record<"open" | "high" | "low" | "close" | "volume", number>> | undefined,
): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const side of test.split(/\band\b|\bor\b|<=|>=|==|!=|<|>/i)) {
    const w = side.trim().replace(/^\(+/, "").replace(/\)+$/, "").trim();
    const col = PRICE_COLUMN.exec(w.toLowerCase());
    if (col && bar) out[w] = round(bar[col[1] as "close"]);
  }
  for (const r of trace?.readings ?? []) out[r.operand] = round(lastFinite(r.values));
  return out;
}

export const INSTRUCTIONS = [
  "Project K: an equity research site. Its workbook names carry valuation metrics (multiples, yields, estimates) with daily history; any listed stock has prices and indicators.",
  "To judge whether names are cheap: valuation_snapshot (each name against its own history and its sub-industry), relative_value (whether its premium to its peers is unusual for it) and metric_cross_section (metrics side by side across names), then chart_says and indicator_readings for what the charts say.",
  "Metric names differ by data source: take them from list_metrics, never from memory. Yields and growth rates come in percent.",
  "For a book: pair_readings reads every long against every short, and pairs_screen ranks every pair of a group by how stretched it is and whether it has held together; screen asks the alert engine a condition over a list, a basket or a whole universe; condition_history says what a set of tests did before on one name or ratio.",
  "A list too long for one call, or a run over a few minutes, goes through start_job, then job_status and job_result.",
  "Ranks and signals: daily_ranks, direction_ranks, signal_performance and breadth. Pages outside Research that compute in the browser (Pair Rank and its validation, Correlation's tabs, Analogs): run_page runs one by the page's own code, page_runs lists them with their settings; page_screen tries such a page's nightly screen (its \"Alert me\") on settings given, and save_page_screen saves it. Events and fundamentals: earnings_calendar, earnings_history, fundamentals, dividends, short_interest. Context for a position: liquidity (dollar volume, for sizing), yield_sensitivity (how it moves with rates), seasonality, event_returns (how it has moved around its earnings, ex-dividend dates or macro prints), macro_regimes (how it has done while rates, the curve, inflation or credit were in each state), rs_ratings and macro_series; metric_pair and formula_series read a ratio or a spread of stored series; cohort_backtest says how a group did after a day, and quintile_backtest what sorting names on a metric would have earned. The Research pages' own backtests: research_optimize runs a page's Optimize on names given (which moving-average cross, RSI level, Stochastic, EWO or rate-of-change setting was best on each name's own past, and what followed its signals), research_screen says which names are firing one configuration of a page now (save_research_screen saves that screen to run every night), research_evaluate gives one configuration's whole record on a name, signal by signal, and research_pages lists the pages and each one's settings. The person's own lists: book (the long/short Book) and saved_lists (the saved lists, each a basket on the research pages and a portfolio in the alert app).",
  "What the site has kept: alert_history (which alerts fired), nightly_hits (what the Nightly Screens found on a night; run_screen runs one now and reads everything that passes, saving nothing), setups_log (the month-end setups as logged), vs_models (your rankings against the models), harsi_setup (your HARSI pullback read on a stock or a pair), basket_index (a saved list as one index) and tags (your own tags and classification changes). Before trusting a number that looks stale: data_health (how fresh and whole the data is) and alert_monitoring (whether the alert checker ran); listings says what the alert database lists. To leave a chart for the person to open, save_chart builds one (a name, a bar size, indicators as engine calls, Heikin-Ashi and the other switches) and saves it to Charts' My Charts menu; list_charts reads the saved ones.",
  "Tickers are the site's own spellings: search_symbols finds them. Most tools only read. The ones that change something (create_alerts, edit_alert, delete_alerts, save_nightly_scan, save_research_screen, save_page_screen, set_nightly_scan, delete_nightly_scan, edit_list, save_list, delete_list, merge_lists, save_daily_ranks_list, pause_alerts, mark_inbox, mark_nightly_read, edit_inbox_channel, route_inbox, set_signal_read, run_now, and the pages' own saves: set_tag, set_tag_column, set_classification, add_chart_note, edit_chart_note, save_chart, rename_chart, delete_chart, save_chart_view, edit_workspace, save_wall, edit_wall, exclude_names, book_snapshot, restore_book, set_my_ranking, set_rank_calls, save_pair_composite, save_pair_judge, save_scan_setup, save_scanner_preset, save_ranking_template, save_screener_preset, save_page_template, save_pullback_setup, save_matrix_list, save_pair_template, save_universal_screen, delete_saved, log_setup, set_setups_log) are there only when the connection was allowed to make changes: say what will change before calling one, and never delete without the person asking for it.",
].join(" ");

// ─── The tools ───────────────────────────────────────────────────────────────

export function registerTools(server: McpServer, d: ToolDeps): void {
  const run = (def: ToolDef) => async (a: unknown) => {
    try {
      const s = JSON.stringify(await def.fn(a, { big: false })) ?? "null";
      return s.length > MAX_CHARS
        ? fail(`the answer is ${s.length} characters, over the ${MAX_CHARS} one call carries: ask for fewer names, metrics or bars${d.jobs && !def.writes ? ", or run it with start_job and read it in pages" : ""}`)
        : text(s);
    } catch (e) {
      return fail((e as Error)?.message ?? String(e));
    }
  };
  for (const def of buildTools(d)) server.registerTool(def.name, def.config, run(def));
}

/** Every tool this connection may call, as definitions: registerTools gives them to a server, a job runs one. */
export function buildTools(d: ToolDeps): ToolDef[] {
  const { api } = d;
  const defs: ToolDef[] = [];
  const tool = (name: string, config: ToolDef["config"], fn: ToolDef["fn"], writes = false) => void defs.push({ name, config, fn, writes });

  tool("search_symbols", {
    title: "Find a ticker",
    description: "Find the site's spelling of a stock, index, rate or crypto series by symbol, ISIN or company name. `valuation: true` marks a workbook name (it has valuation metrics); the rest have prices only.",
    inputSchema: { query: z.string().min(1).max(80), limit: z.number().int().min(1).max(30).default(10) },
    annotations: { ...READ_ONLY, title: "Find a ticker" },
  }, (async ({ query, limit }: { query: string; limit: number }) => {
    const [hits, names] = await Promise.all([api.get(`/api/yahoo-search?q=${encodeURIComponent(query)}`), workbook(api)]);
    const has = new Set(names.map((n) => upper(n.ticker)));
    const q = query.trim().toLowerCase();
    const mine = names
      .filter((n) => n.ticker.toLowerCase() === q || (n.name ?? "").toLowerCase().includes(q))
      .map((n) => ({ symbol: n.ticker, name: n.name ?? "", exchange: "", source: "workbook" }));
    const all = [...mine, ...((need(hits, "the search").results ?? []) as { symbol: string; name: string; exchange: string; source: string }[])];
    const seen = new Set<string>();
    const results = all.filter((h) => !seen.has(upper(h.symbol)) && !!seen.add(upper(h.symbol))).slice(0, limit)
      .map((h) => ({ symbol: h.symbol, name: h.name, exchange: h.exchange || undefined, valuation: has.has(upper(h.symbol)), ...chartUrl(d, h.symbol) }));
    return { query, results };
  }));

  tool("list_names", {
    title: "Workbook names",
    description: "The workbook's names (the ones with valuation metrics) and their classification. `filter` matches any of ticker, company, sector, industry or sub-industry.",
    inputSchema: { filter: z.string().max(80).optional(), limit: z.number().int().min(1).max(500).default(200) },
    annotations: { ...READ_ONLY, title: "Workbook names" },
  }, (async ({ filter, limit }: { filter?: string; limit: number }) => {
    const q = (filter ?? "").trim().toLowerCase();
    const rows = (await workbook(api))
      .filter((n) => !q || [n.ticker, n.name, n.sector, n.subsector, n.industry, n.subindustry].some((f) => (f ?? "").toLowerCase().includes(q)))
      .map((n) => ({ ticker: n.ticker, name: n.name, sector: n.sector, industry: n.industry, subindustry: n.subindustry }));
    return { count: rows.length, shown: Math.min(rows.length, limit), names: rows.slice(0, limit) };
  }));

  tool("list_metrics", {
    title: "Metric names",
    description: "The exact metric names the workbook stores, for one ticker or across all names (with how many names carry each). `cheaper_when` says which way is cheap for a valuation metric: lower (a multiple) or higher (a yield). `note` marks a series the site doesn't keep up between uploads (the workbook's volumes), and where to read it instead.",
    inputSchema: { ticker: z.string().max(40).optional(), filter: z.string().max(60).optional() },
    annotations: { ...READ_ONLY, title: "Metric names" },
  }, (async ({ ticker, filter }: { ticker?: string; filter?: string }) => {
    const names = await workbook(api);
    const of = ticker ? names.filter((n) => upper(n.ticker) === upper(ticker)) : names;
    if (ticker && !of.length) throw new Error(`${upper(ticker)} isn't a workbook name: it has prices only (see search_symbols)`);
    const count = new Map<string, number>();
    for (const n of of) for (const m of n.metrics ?? []) count.set(m, (count.get(m) ?? 0) + 1);
    const q = (filter ?? "").trim().toLowerCase();
    const metrics = [...count.entries()].filter(([m]) => !q || m.toLowerCase().includes(q))
      .map(([metric, n]) => ({ metric, ...(ticker ? {} : { names: n }), ...(cheaperWhen(metric) ? { cheaper_when: cheaperWhen(metric) } : {}), ...(seriesNote(metric) ? { note: seriesNote(metric) } : {}) }));
    return { ...(ticker ? { ticker: upper(ticker) } : { of_names: of.length }), metrics };
  }));

  tool("valuation_snapshot", {
    title: "Valuation now against history and peers",
    description: [
      "Where each name's valuation stands today: the metric's value, the date it is from, its place in the name's own history over the look-back (`own_pct`: the share of days at or below today's), `cheap_pct` (100 = the cheapest it has been in the look-back, 0 = the dearest; turned round for yields), and its rank among the workbook names of its sub-industry (1 = cheapest).",
      "Leave `metrics` out for a forward P/FFO, P/AFFO, P/E, EV/EBITDA and dividend yield where the names carry them; otherwise give exact names from list_metrics (at most 6).",
      "To rank against your own group and not the sub-industry, give `peers` (a list of tickers) or `basket` (a saved basket's name): every name is then ranked within that one group.",
      "Values are in the site's units (yields in %). A multiple at or below zero has no cheap_pct. EV multiples stay at the workbook's last upload, so check `as_of`.",
    ].join(" "),
    inputSchema: {
      tickers: z.array(z.string()).min(1).max(1000),
      metrics: z.array(z.string().min(1).max(80)).max(6).optional(),
      lookback_years: z.number().min(1).max(15).default(5),
      peers: z.array(z.string()).max(500).optional(),
      basket: z.string().max(120).optional(),
    },
    annotations: { ...READ_ONLY, title: "Valuation now against history and peers" },
  }, (async ({ tickers, metrics, lookback_years, peers: peerList, basket: basketName }: { tickers: string[]; metrics?: string[]; lookback_years: number; peers?: string[]; basket?: string }, ctx: Ctx) => {
    const asked = tickersOf(tickers, 100, ctx);
    const names = await workbook(api);
    // One group for every name asked about: the list given, or a saved basket's, with the names themselves.
    const saved = basketName ? await basket(api, basketName) : null;
    const own = peerList?.length || saved ? new Set([...(peerList ?? []).map(upper), ...(saved?.tickers ?? []), ...asked]) : null;
    const ownLabel = saved && !peerList?.length ? saved.name : "the names given";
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
        const group = own ? ownLabel : meta.get(t)!.subindustry || meta.get(t)!.industry || "";
        const peers = names.filter((n) => (own ? own.has(upper(n.ticker)) : (n.subindustry || n.industry || "") === group)).map((n) => data[upper(n.ticker)]?.current).filter(usable);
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
      names: Object.fromEntries(known.map((t) => [t, { name: meta.get(t)!.name, subindustry: meta.get(t)!.subindustry, ...chartUrl(d, t), ...rows[t] }])),
      ...(known.length < asked.length ? { not_in_workbook: asked.filter((t) => !meta.has(t)) } : {}),
    };
  }));

  tool("metric_history", {
    title: "A metric's history",
    description: "A workbook metric's history for up to 10 names, in the site's units, one value a month (or week, or day): the last one of each period. For charting a valuation or estimate through time.",
    inputSchema: {
      tickers: z.array(z.string()).min(1).max(10),
      metric: z.string().min(1).max(80),
      lookback_years: z.number().min(0.25).max(17).default(5),
      every: z.enum(["day", "week", "month"]).default("month"),
    },
    annotations: { ...READ_ONLY, title: "A metric's history" },
  }, (async ({ tickers, metric, lookback_years, every }: { tickers: string[]; metric: string; lookback_years: number; every: "day" | "week" | "month" }) => {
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

  tool("price_bars", {
    title: "Price bars",
    description: "A name's newest hourly, daily, weekly or monthly bars as the site's Charts draw them: rows of [date, open, high, low, close, volume]. Weekly and monthly bars follow the site's period rule; `last_bar_forming` says the newest one isn't finished. Hourly bars are finished candles at their open time (UTC). `forming` is the bar Charts draws apart while a market trades (Hour, Day, Week or Month forming: the store's hour in progress, or today's session from the live `quote`, folded into the week or month); no indicator reads it.",
    inputSchema: { ticker: z.string().min(1).max(40), timeframe: TF.default("daily"), bars: z.number().int().min(1).max(1500).default(250) },
    annotations: { ...READ_ONLY, title: "Price bars" },
  }, (async ({ ticker, timeframe, bars }: { ticker: string; timeframe: Tf; bars: number }) => {
    const t = tickersOf([ticker], 1)[0];
    const daily = timeframe === "hourly" ? await hourlyBars(api, t, { forming: true }) : await dailyBars(api, t);
    const p = timeframe === "daily" || timeframe === "hourly" ? { bars: daily as Bars, forming: false } : toPeriod(daily, timeframe, t, d.today?.());
    const n = p.bars.dates.length, from = Math.max(0, n - bars);
    const b = sliceBars(p.bars, from, n);
    return {
      ticker: t, timeframe, source: daily.source, currency: (daily as { currency?: string }).currency, bars_held: n, ...chartUrl(d, t),
      ...(timeframe === "weekly" || timeframe === "monthly" ? { last_bar_forming: p.forming } : {}),
      columns: ["date", "open", "high", "low", "close", "volume"],
      rows: b.dates.map((day, i) => [day, round(b.open[i]), round(b.high[i]), round(b.low[i]), round(b.close[i]), round(b.volume?.[i], 9)]),
      ...(await formingBar(api, t, timeframe, p.bars, p.forming, (daily as { forming?: HourRow | null }).forming)),
    };
  }));

  tool("chart_says", {
    title: "Chart says",
    description: `The site's own up/down reading of each name's chart ("Chart says"): a score from -5 to +5, the five parts behind it (${CHART_SAYS_PARTS.join(", ")}: each up, flat or down), how many bars the reading has held, and the day read. Up to 40 names. The site says no direction has been shown to predict returns: treat it as a description of the chart.`,
    inputSchema: { tickers: z.array(z.string()).min(1).max(400) },
    annotations: { ...READ_ONLY, title: "Chart says" },
  }, (async ({ tickers }: { tickers: string[] }, ctx: Ctx) => {
    const asked = tickersOf(tickers, 40, ctx);
    const file = need(await api.get("/api/abs-direction"), "Chart says");
    const rows: Record<string, [number, string, number, string, number]> = { ...(file.rows ?? {}) };
    const off = asked.filter((t) => !rows[t]);
    // The route reads 40 names a call.
    for (let i = 0; i < off.length; i += 40) {
      Object.assign(rows, need(await api.get(`/api/abs-direction/symbols?s=${off.slice(i, i + 40).map(seg).join(",")}`), "Chart says").rows ?? {});
    }
    const word = (c: string) => (c === "+" ? "up" : c === "-" ? "down" : "flat");
    return {
      computed_at: file.computedAt ?? null,
      readings: Object.fromEntries(asked.filter((t) => rows[t]).map((t) => {
        const [score, parts, held, day] = rows[t];
        return [t, { score, parts: Object.fromEntries(CHART_SAYS_PARTS.map((p, i) => [p, word(parts[i] ?? "0")])), bars_held: held, as_of: day, ...chartUrl(d, t) }];
      })),
      ...(asked.some((t) => !rows[t]) ? { no_reading: asked.filter((t) => !rows[t]) } : {}),
    };
  }));

  tool("list_indicators", {
    title: "Indicator functions",
    description:
      "The alert engine's indicator functions, for indicator_readings: each entry's name, group and the function names to call. `filter` matches a name, group or function. " +
      "With `valuation`, Add Alert's Valuation category instead: the workbook series a name holds (`ticker`; a ratio's, both legs', with `ticker2`; with neither, every series any workbook name holds, as the Scanner offers), " +
      "the series picked (`key`, else P/FFO (FY1), else the first) and each of the category's forms as the test the page writes, for create_alerts' `conditions`.",
    inputSchema: {
      filter: z.string().max(60).optional(),
      valuation: z.object({
        ticker: z.string().max(40).optional(),
        ticker2: z.string().max(40).optional().describe("a ratio's second leg"),
        timeframe: TF.default("daily"),
        key: z.string().max(60).optional().describe("one of the series offered, e.g. p_ffo_fy1"),
        value: z.number().finite().optional().describe("what the forms that compare with a value compare with"),
        years: z.number().int().optional().describe(`own history, in years, for the z-score and percentile forms: ${VALUATION_YEARS.join(", ")} (default 3)`),
      }).optional(),
    },
    annotations: { ...READ_ONLY, title: "Indicator functions" },
  }, (async ({ filter, valuation }: { filter?: string; valuation?: ValuationAsk }, ctx: Ctx) => {
    if (valuation) {
      if (filter) throw new Error("`filter` is for the list of functions, not `valuation`");
      return { valuation: await valuationOffer(valuation, ctx) };
    }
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

  /** Add Alert's Valuation category (the Scanner's with no ticker), through the pages' own offer and forms
   *  (viz/valuation/valuation-forms.ts, app/alerts/add/_components/types.ts' valuationExpression). */
  async function valuationOffer(v: ValuationAsk, ctx: Ctx) {
    const tf = SCAN_TF[v.timeframe];
    const t1 = v.ticker?.trim() ? upper(v.ticker.trim()) : "";
    const t2 = v.ticker2?.trim() ? upper(v.ticker2.trim()) : "";
    if (t2 && !t1) throw new Error("`ticker2` is a ratio's second leg: give `ticker` too");
    if (v.years != null && !(VALUATION_YEARS as readonly number[]).includes(v.years)) throw new Error(`\`years\` is ${VALUATION_YEARS.join(", ")}, as the page offers`);
    const ask = async <T,>(read: () => Promise<T>): Promise<OfferAsk<T>> => {
      try {
        return { isLoading: false, error: null, data: await read() };
      } catch (e) {
        return { isLoading: false, error: e, data: undefined };
      }
    };
    let offer: ValuationOffer;
    let head: Record<string, unknown>;
    if (!t1) {
      const q = await ask(() => sa<WorkbookValuationsOf>(api, "valuation-actions", "getWorkbookValuations", [], ctx));
      offer = workbookValuationOffer({ pairs: false, timeframe: tf }, q);
      head = { on: "the workbook's names", ...(q.data ? { names: q.data.names } : {}) };
    } else {
      const { symbol } = await alertSymbols(api, t2 ? [t1, t2] : [t1], ctx);
      const s1 = symbol.get(t1) ?? t1;
      const s2 = t2 ? symbol.get(t2) ?? t2 : "";
      const keysOf = (sym: string) => ask(() => sa<ValuationKeysOf>(api, "valuation-actions", "getValuationKeys", [sym], ctx));
      const q = await keysOf(s1);
      const q2: OfferAsk<ValuationKeysOf> = t2 ? await keysOf(s2) : { isLoading: false, error: null, data: undefined };
      offer = nameValuationOffer(s1, s2, { ratio: !!t2, many: false, timeframe: tf }, q, q2);
      head = { on: t2 ? `${t1}/${t2}` : t1 };
    }
    head = { ...head, timeframe: v.timeframe };
    const series = offer.keys.map((k) => ({ key: k.key, name: k.label, kind: k.kind, ...(k.names != null ? { names: k.names } : {}) }));
    const note = offer.note ? { note: offer.note } : {};
    if (!series.length) return { ...head, series, ...note };
    if (v.key && !offer.keys.some((k) => k.key === v.key)) throw new Error(`\`key\` ${v.key} isn't a series offered for ${head.on}: ask without \`key\` to see them`);
    const picked = pickValuationKey(offer.keys, v.key)!;
    const forms = ALL_CONDITIONS.filter((c) => c.category === "valuation").map((c) => {
      if (valuationNeedsValue(c.type) && v.value == null) return { form: c.label, needs: "value" };
      const r = valuationAddParams(c.type, { valKey: picked.key, valValue: v.value, ...(v.years != null ? { valYears: v.years } : {}) }, offer);
      return "why" in r ? { form: c.label, why: r.why } : { form: c.label, test: valuationExpression(c.type, r.params) };
    });
    return {
      ...head, series, ...note, picked: { key: picked.key, name: picked.label }, forms,
      reading: "each `test` goes into create_alerts' (or a scan's) `conditions` as it stands; the z-score and percentile forms read the series' own history over `years` of the timeframe's bars",
    };
  }

  tool("indicator_readings", {
    title: "Indicator readings",
    description: [
      "Alert-engine indicators on each name's own bars: the newest `last` readings of each expression, with their days. The numbers are the ones the site's charts and alerts show.",
      "Expressions are engine calls: rsi(14), sma(200), bbands(20, 2, type='upper'), zscore(rsi(14), lookback=20). list_indicators has the functions.",
      "Weekly and monthly readings are on finished periods only, as an alert reads them; hourly ones on finished candles. Up to 40 names and 8 expressions a call.",
    ].join(" "),
    inputSchema: {
      tickers: z.array(z.string()).min(1).max(400),
      expressions: z.array(z.string().min(1).max(200)).min(1).max(8),
      timeframe: TF.default("daily"),
      last: z.number().int().min(1).max(60).default(1),
    },
    annotations: { ...READ_ONLY, title: "Indicator readings" },
  }, (async ({ tickers, expressions, timeframe, last }: { tickers: string[]; expressions: string[]; timeframe: Tf; last: number }, ctx: Ctx) => {
    if (!d.series) throw new Error("the indicator engine isn't running on the server");
    const asked = tickersOf(tickers, 40, ctx);
    const out: Record<string, unknown> = {};
    for (const t of asked) {
      let bars: Bars;
      try {
        bars = (await barsOn(d, t, timeframe)).bars;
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

  tool("api_get", {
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
  }, (async ({ path, select, keys }: { path: string; select?: string; keys: boolean }) => {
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

  // ── Pairs, screens, revisions, performance, the alert section ──

  tool("pair_readings", {
    title: "Long against short",
    description: [
      "Each long ÷ short ratio as the alert engine builds it: the ratio's newest close and day, its move over about a month, a quarter and a year of bars, the newest reading of each engine expression on the ratio (rsi(14), zscore(close, lookback=60), close > sma(50) …), and the pair's relative valuation: one metric's value for the long ÷ the short's, and where that stands in its own history.",
      "Give `longs` and `shorts` (every long is read against every short) or `pairs`. Up to 60 pairs a call; start_job takes 600. An expression that is a comparison answers `passes` and `operands`: each side's own reading by name (close and sma(50) for close > sma(50)).",
    ].join(" "),
    inputSchema: {
      longs: z.array(z.string()).max(100).optional(),
      shorts: z.array(z.string()).max(100).optional(),
      pairs: z.array(z.tuple([z.string(), z.string()])).max(600).optional(),
      expressions: z.array(z.string().min(1).max(200)).max(6).default(["rsi(14)"]),
      timeframe: TF.default("daily"),
      valuation_metric: z.string().max(80).optional().describe("An exact name from list_metrics. Left out: the first usual valuation metric both names carry."),
      lookback_years: z.number().min(1).max(15).default(5),
    },
    annotations: { ...READ_ONLY, title: "Long against short" },
  }, (async (a: { longs?: string[]; shorts?: string[]; pairs?: [string, string][]; expressions: string[]; timeframe: Tf; valuation_metric?: string; lookback_years: number }, ctx: Ctx) => {
    const all: [string, string][] = [
      ...(a.pairs ?? []).map(([x, y]) => [upper(x), upper(y)] as [string, string]),
      ...(a.longs ?? []).flatMap((l) => (a.shorts ?? []).map((s) => [upper(l), upper(s)] as [string, string])),
    ].filter(([x, y]) => okTicker(x) && okTicker(y) && x !== y);
    const seen = new Set<string>();
    const pairs = all.filter(([x, y]) => !seen.has(`${x}/${y}`) && !!seen.add(`${x}/${y}`));
    const cap = ctx.big ? 600 : 60;
    if (!pairs.length) throw new Error("no pair: give longs and shorts, or pairs");
    if (pairs.length > cap) throw new Error(`${pairs.length} pairs: at most ${cap} a ${ctx.big ? "job" : "call (start_job takes 600)"}`);
    const { symbol } = await alertSymbols(api, [...new Set(pairs.flat())], ctx);
    // A bare expression is asked as a comparison, which is what the engine's scan reads; its reading is the left side's.
    const conditions = a.expressions.map((e) => (isTest(e) ? e : `${e} > 0`));
    const names = await workbook(api);
    const meta = new Map(names.map((n) => [upper(n.ticker), n]));
    const days = Math.round(a.lookback_years * TRADING_DAYS);
    const series = new Map<string, Trailing>();
    const out: Record<string, unknown> = {};
    for (const [l, s] of pairs) {
      const key = `${l}/${s}`;
      const row: Record<string, unknown> = {};
      if (!symbol.has(l) || !symbol.has(s)) row.error = `not in the alert price database: ${[l, s].filter((t) => !symbol.has(t)).join(", ")}`;
      else {
        try {
          const r = await sa<{ error?: string; bars?: { time: string | null; open?: number; high?: number; low?: number; close: number; volume?: number }[]; conditions?: { passes: boolean[]; readings: { operand: string; values: (number | null)[] }[] }[] }>(
            api, "scanner-actions", "getIndicatorSeries",
            [{ ticker: symbol.get(l), ticker2: symbol.get(s), timeframe: TF_ENUM[a.timeframe], conditions, maxBars: 300 }], ctx);
          if (r.error || !r.bars?.length) row.error = r.error ?? "no bars";
          else {
            const bars = r.bars, n = bars.length, close = bars[n - 1].close;
            const move = (back: number) => (n > back && bars[n - 1 - back].close > 0 ? round((close / bars[n - 1 - back].close - 1) * 100, 4) : null);
            Object.assign(row, {
              ratio: round(close), as_of: bars[n - 1].time?.slice(0, a.timeframe === "hourly" ? 16 : 10) ?? null,
              move_pct: a.timeframe === "daily" ? { "21_bars": move(21), "63_bars": move(63), "252_bars": move(252) } : { "4_bars": move(4), "13_bars": move(13), "52_bars": move(52) },
              readings: Object.fromEntries(a.expressions.map((e, i) => {
                const c = r.conditions?.[i];
                if (isTest(e)) return [e, { passes: lastOf(c?.passes) ?? null, operands: operandReadings(e, c, bars[n - 1]) }];
                // A bare price column has no indicator behind it: its reading is the ratio's own bar.
                const col = PRICE_COLUMN.exec(e.trim().toLowerCase());
                return [e, col ? round(bars[n - 1][col[1] as "close"]) : round(lastFinite(c?.readings?.[0]?.values))];
              })),
            });
          }
        } catch (e) {
          row.error = (e as Error).message;
        }
      }
      // The same metric for both names, day by day: its ratio today among its own history.
      const metric = a.valuation_metric ?? (meta.has(l) && meta.has(s) ? defaultMetrics([meta.get(l)!]).find((m) => meta.get(s)!.metrics?.includes(m)) : undefined);
      if (metric) {
        if (!series.has(metric)) series.set(metric, await trailing(api, metric, days));
        const dl = series.get(metric)![l], ds = series.get(metric)![s];
        if (dl?.current && ds?.current && dl.current > 0 && ds.current > 0) {
          const short = new Map(ds.dates.map((day, i) => [day, ds.values[i]]));
          const hist = dl.dates.flatMap((day, i) => (dl.values[i] > 0 && (short.get(day) ?? 0) > 0 ? [dl.values[i] / short.get(day)!] : []));
          const h = ownHistory(hist, dl.current / ds.current);
          row.valuation = { metric, long: round(dl.current), short: round(ds.current), ratio: round(dl.current / ds.current), own_pct: h ? round(h.pct, 3) : null, own_median: h ? round(h.median) : null, days: h?.n ?? 0 };
        } else row.valuation = { metric, note: "one side has no current value above zero" };
      }
      out[key] = row;
    }
    return { timeframe: a.timeframe, pairs: out };
  }));

  tool("screen", {
    title: "Screen a list or a universe",
    description: [
      "Ask the alert engine which names pass a set of tests on their newest bar (or any of the last `lookback_bars`): rsi(14) < 30, close < sma(200), volume > 2 * volume_sma(20). Tests are engine comparisons (list_indicators has the functions); `logic` joins them with AND or OR.",
      "The names: `tickers`, a saved `basket`, or a `universe` (workbook = the names with valuation metrics, global = every listed name the site lists) narrowed by `filter` (matches company, sector, industry, sub-industry, country or exchange).",
      "Up to 1,000 names a call; a bigger universe goes through start_job. A name the engine couldn't read is counted in `unchecked`, never as a pass.",
    ].join(" "),
    inputSchema: {
      conditions: z.array(z.string().min(1).max(300)).min(1).max(30),
      logic: z.enum(["AND", "OR"]).default("AND"),
      timeframe: TF.default("daily"),
      lookback_bars: z.number().int().min(0).max(250).default(0),
      tickers: z.array(z.string()).max(20000).optional(),
      basket: z.string().max(120).optional(),
      universe: z.enum(["workbook", "global"]).optional(),
      filter: z.string().max(80).optional(),
    },
    annotations: { ...READ_ONLY, title: "Screen a list or a universe" },
  }, (async (a: { conditions: string[]; logic: "AND" | "OR"; timeframe: Tf; lookback_bars: number; tickers?: string[]; basket?: string; universe?: "workbook" | "global"; filter?: string }, ctx: Ctx) => {
    const q = (a.filter ?? "").trim().toLowerCase();
    const hit = (fields: (string | undefined)[]) => !q || fields.some((f) => (f ?? "").toLowerCase().includes(q));
    let list: string[];
    if (a.tickers?.length) list = a.tickers.map(upper).filter(okTicker);
    else if (a.basket) list = await basketTickers(api, a.basket);
    else if (a.universe === "global") {
      const body = need(await api.get("/api/global-universe/live", ctx.big ? JOB_CALL_MS : undefined), "the global universe");
      const rows: Record<string, string | boolean | undefined>[] = body.records ?? body.rows ?? [];
      list = rows.filter((r) => r.listed !== false && hit(["name", "sector", "subsector", "industryGroup", "industry", "subindustry", "nation", "exchange"].map((k) => r[k] as string | undefined)))
        .map((r) => upper(String(r.ticker ?? ""))).filter(okTicker);
    } else list = (await workbook(api)).filter((n) => hit([n.name, n.sector, n.subsector, n.industry, n.subindustry])).map((n) => upper(n.ticker));
    list = [...new Set(list)];
    const cap = ctx.big ? 20000 : 1000;
    if (!list.length) throw new Error("no names to screen: the list, basket or filter matched nothing");
    if (list.length > cap) throw new Error(`${list.length} names: at most ${cap} a ${ctx.big ? "job" : "call (narrow the filter, or use start_job)"}`);
    type Answer = { matches: { ticker: string; date: string; values: string }[]; checked: number; unchecked: { ticker: string; reason: string }[]; latestBar: string };
    const matches: Answer["matches"] = [], unchecked: Answer["unchecked"] = [];
    let checked = 0, latest = "";
    // The engine's scan takes 1,000 names a call.
    for (let i = 0; i < list.length; i += 1000) {
      const r = await sa<Answer>(api, "alert-scan-actions", "scanTickers",
        [{ tickers: list.slice(i, i + 1000), timeframe: SCAN_TF[a.timeframe], conditions: a.conditions, logic: a.logic, lookbackBars: a.lookback_bars }], ctx);
      matches.push(...r.matches); unchecked.push(...r.unchecked); checked += r.checked;
      if (r.latestBar > latest) latest = r.latestBar;
    }
    return {
      timeframe: a.timeframe, names: list.length, checked, passed: matches.length, latest_bar: latest || null,
      matches: matches.map((m) => ({ ticker: m.ticker, on: m.date, read: m.values, ...chartUrl(d, m.ticker) })),
      unchecked: { count: unchecked.length, first: unchecked.slice(0, ctx.big ? 500 : 25) },
    };
  }));

  tool("estimate_revisions", {
    title: "Estimate revisions",
    description: "How a consensus estimate has moved for each workbook name: the estimate now, the day it is from, and its change over 30, 60 and 90 days in percent, with the fiscal-year roll taken out as the site's revision pages do. `metric` is an estimate series from list_metrics (FFO FY2, EPS FY1 …).",
    inputSchema: { tickers: z.array(z.string()).min(1).max(1000), metric: z.string().min(1).max(80) },
    annotations: { ...READ_ONLY, title: "Estimate revisions" },
  }, (async ({ tickers, metric }: { tickers: string[]; metric: string }, ctx: Ctx) => {
    const asked = tickersOf(tickers, 100, ctx);
    const data: Record<string, { currentEstimate: number | null; asOfDate: string | null; rev30d: number | null; rev60d: number | null; rev90d: number | null; rollsRemoved?: string[] }> =
      need(await api.post("/api/batch-revision-momentum", { metric }), `"${metric}"`)?.data ?? {};
    return {
      metric,
      names: Object.fromEntries(asked.filter((t) => data[t]).map((t) => [t, {
        estimate: round(data[t].currentEstimate), as_of: data[t].asOfDate,
        rev_30d_pct: round(data[t].rev30d, 4), rev_60d_pct: round(data[t].rev60d, 4), rev_90d_pct: round(data[t].rev90d, 4),
        ...(data[t].rollsRemoved?.length ? { fiscal_year_rolls_removed: data[t].rollsRemoved } : {}),
      }])),
      ...(asked.some((t) => !data[t]) ? { no_estimate: asked.filter((t) => !data[t]) } : {}),
    };
  }));

  tool("performance", {
    title: "Price performance",
    description: "Each name's price return over the site's standard periods, as its Performance page shows them, and over a custom range when `start` and `end` (YYYY-MM-DD) are given. Returns are in the page's own units. A name outside the workbook is read as the page's group table reads it, on its own trading days from the price store (`own_calendar`).",
    inputSchema: {
      tickers: z.array(z.string()).min(1).max(2000),
      start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    },
    annotations: { ...READ_ONLY, title: "Price performance" },
  }, (async ({ tickers, start, end }: { tickers: string[]; start?: string; end?: string }, ctx: Ctx) => {
    const asked = new Set(tickersOf(tickers, 200, ctx));
    const rows: Record<string, unknown>[] = need(await api.post("/api/batch-performance", { customStart: start, customEnd: end }), "performance")?.data ?? [];
    const mine = rows.filter((r) => asked.has(upper(String(r.ticker ?? ""))));
    const found = new Set(mine.map((r) => upper(String(r.ticker))));
    // Names outside the workbook: the page's group table (POST /api/performance/group, view periods, its range).
    const outside = [...asked].filter((t) => !found.has(t));
    const group = outside.length ? await groupRows(api, "periods", outside, { start, end }) : { rows: [], missing: [] };
    const shape = (r: Record<string, unknown>, own: boolean) => Object.fromEntries(Object.entries(r).flatMap(([k, v]) =>
      (own && k === "yearsOfData" ? [] : typeof v === "number" ? [[k, round(v)]] : v === null ? [[k, null]] : [])));
    const theirs = group.rows.filter((r) => outside.includes(upper(String(r.ticker ?? ""))));
    const read = new Set(theirs.map((r) => upper(String(r.ticker))));
    const notRead = outside.filter((t) => !read.has(t));
    return {
      names: Object.fromEntries([...mine.map((r) => [upper(String(r.ticker)), shape(r, false)]), ...theirs.map((r) => [upper(String(r.ticker)), shape(r, true)])]),
      ...(read.size ? { own_calendar: [...read], own_calendar_reads: "outside the workbook: each on its own trading days from the price store, price return as the workbook's closes are" } : {}),
      ...(notRead.length ? { not_read: notRead, not_read_why: "no closes in the price store, or the site didn't answer for them" } : {}),
    };
  }));

  tool("alert_inbox", {
    title: "Alert inbox",
    description: "The newest alerts that fired, as the site's Inbox lists them: the alert, the stock or pair, the timeframe, each condition with what it read, and when, with how many are unread on each timeframe. Filter by `ticker` or `timeframes`; `before_id` pages back. Reading here doesn't mark anything read. `view: \"channels\"` is the In-App Channels page: every channel with its rules and unread count, and the routing table (which channel each economy's alerts go to on each timeframe). `view: \"where\"` is its Test tab: give `where` (a ticker or a pair, a timeframe, conditions) for the channels such an alert would reach and why; nothing is stored.",
    inputSchema: {
      view: z.enum(["alerts", "channels", "where"]).default("alerts"),
      where: z.object({
        ticker: z.string().max(40).default(""), pair: z.string().max(81).default(""), timeframe: z.enum(TIMEFRAME_OPTIONS).default("daily"),
        conditions: z.array(z.string().max(500)).max(30).default([]),
      }).optional(),
      ticker: z.string().max(40).optional(),
      timeframes: z.array(z.string().max(10)).max(6).optional(),
      starred: z.boolean().default(false),
      limit: z.number().int().min(1).max(100).default(30),
      before_id: z.number().int().min(0).default(0),
    },
    annotations: { ...READ_ONLY, title: "Alert inbox" },
  }, (async (a: { view: "alerts" | "channels" | "where"; where?: { ticker: string; pair: string; timeframe: string; conditions: string[] }; ticker?: string; timeframes?: string[]; starred: boolean; limit: number; before_id: number }, ctx: Ctx) => {
    const call = <T,>(module: string, fn: string, args: unknown[]) => sa<T>(api, module, fn, args, ctx);
    if (a.view === "channels") return inboxChannels(call, async () => { const r = await api.get("/api/alerts"); return r.ok ? r.body?.alerts ?? [] : null; });
    if (a.view === "where") {
      if (!a.where) throw new Error("view \"where\" needs `where`: a ticker or a pair, and a timeframe");
      return inboxWhere(call, a.where);
    }
    if (a.where) throw new Error("`where` is for view \"where\"");
    const page = await sa<{ notifications: Record<string, any>[]; nextBeforeId: number; lastReadId: number }>(api, "inbox-actions", "listInboxNotifications",
      [{ channelId: "", beforeId: a.before_id, limit: a.limit, timeframes: a.timeframes ?? [], ticker: a.ticker ? upper(a.ticker) : "", starred: a.starred }], ctx);
    return {
      alerts: page.notifications.map((n) => ({
        id: n.id, at: n.createdAt, kind: n.source, alert: n.alertName || undefined, name: n.pair || n.ticker || undefined, company: n.stockName || undefined,
        timeframe: n.timeframe || undefined, unread: n.id > page.lastReadId,
        conditions: (n.conditions ?? []).map((c: { text: string; met: boolean; valuesText: string }) => ({ test: c.text, met: c.met, read: c.valuesText })),
        ...(n.screen ? { screen: n.screen } : {}), ...(n.system ? { system: n.system } : {}),
      })),
      ...(page.nextBeforeId ? { older: { before_id: page.nextBeforeId } } : {}),
      // The Inbox's timeframe filter: what is unread on each timeframe, from the read position (none on Starred).
      ...(!a.starred && a.before_id === 0 ? { unread_by_timeframe: await call<{ counts: Record<string, number> }>("inbox-actions", "getInboxTimeframeCounts", ["", page.lastReadId]).then((c) => c.counts, (e: Error) => ({ error: e.message })) } : {}),
    };
  }));

  tool("list_alerts", {
    title: "Saved alerts",
    description: "The alerts saved on the site, 50 a page: name, stock or pair, timeframe, conditions, when each last fired, `paused: true` on one that is kept but not checked, and `once_a_day: false` on an hourly alert that may fire again the same day (an alert fires at most once a day otherwise). `search` matches an alert's name or ticker; `state` keeps the paused ones or the running ones.",
    inputSchema: { search: z.string().max(80).optional(), timeframes: z.array(z.string().max(10)).max(6).optional(), state: z.enum(["paused", "running"]).optional(), page: z.number().int().min(1).max(1000).default(1) },
    annotations: { ...READ_ONLY, title: "Saved alerts" },
  }, (async (a: { search?: string; timeframes?: string[]; state?: "paused" | "running"; page: number }, ctx: Ctx) => {
    const r = await sa<{ alerts: Record<string, any>[]; totalCount: number; hasNextPage: boolean }>(api, "alert-actions", "searchAlerts",
      [{ ...(a.search ? { search: a.search } : {}), ...(a.timeframes?.length ? { timeframes: a.timeframes } : {}), ...(a.state ? { pausedFilter: a.state } : {}) }, a.page, 50], ctx);
    return {
      total: r.totalCount, page: a.page, more: r.hasNextPage,
      alerts: r.alerts.map((x) => ({
        id: x.alertId, name: x.name, on: x.isRatio ? `${x.ticker1}/${x.ticker2}` : x.ticker, timeframe: x.timeframe, exchange: x.exchange || undefined,
        logic: x.combinationLogic || undefined, conditions: x.conditions ?? undefined, last_fired: x.lastTriggered,
        ...(x.paused ? { paused: true } : {}), ...(x.repeatWithinDay ? { once_a_day: false } : {}),
      })),
    };
  }));

  // ── Ranks and signals, fundamentals and events, the Book and the saved lists (siteTools.ts) ──

  const kit: Kit = { tool, d, api, barsOn: (ticker, timeframe) => barsOn(d, ticker, timeframe), sa, need, round, upper, okTicker, seg, tickersOf, alertSymbols, workbook, basket, trailing, ownHistory, cheaperWhen, seriesNote, chartUrl, READ_ONLY, JOB_CALL_MS, TF, SCAN_TF };
  siteReadTools(kit);
  researchTools(kit);
  // The pages outside Research that compute in the browser, run on their own code in the screens' worker (pageTools.ts).
  pageTools(kit);
  // Their nightly screens, tried and saved as each page's "Alert me" saves them (pageScreens.ts).
  pageScreenTool(kit);

  // ── Long runs ──

  if (d.jobs) {
    const jobs = d.jobs;
    const runnable = () => defs.filter((t) => !t.writes && !/^(start_job|job_status|job_result)$/.test(t.name));
    tool("start_job", {
      title: "Start a long run",
      description: "Run one of the read tools in the background, for a list too long for one call (ten times the usual number of names; screen takes a whole universe) or a run over a few minutes. Answers a job_id at once: ask job_status until it is done, then read job_result page by page. Two jobs run at a time, a finished one is kept two hours, and a restart of the site forgets them.",
      inputSchema: { tool: z.string().min(1).max(60), arguments: z.record(z.unknown()).default({}) },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, title: "Start a long run" },
    }, (async ({ tool: name, arguments: args }: { tool: string; arguments: Record<string, unknown> }) => {
      const def = runnable().find((t) => t.name === name);
      if (!def) throw new Error(`no such tool to run as a job: ${name} (there are: ${runnable().map((t) => t.name).join(", ")})`);
      const parsed = z.object(def.config.inputSchema).safeParse(args);
      if (!parsed.success) throw new Error(`${name}'s arguments: ${parsed.error.issues.map((i) => `${i.path.join(".") || "(arguments)"}: ${i.message}`).join("; ")}`);
      return jobs.describe(jobs.start(name, async () => JSON.stringify(await def.fn(parsed.data, { big: true })) ?? "null"));
    }));
    const found = (id: string) => {
      const j = jobs.get(id);
      if (!j) throw new Error(`no job ${id}: it finished over two hours ago, or the site restarted since`);
      return j;
    };
    tool("job_status", {
      title: "A job's status",
      description: "Whether a job started with start_job is running, done or failed, how long it has taken, and how many pages its answer has.",
      inputSchema: { job_id: z.string().min(1).max(40) },
      annotations: { ...READ_ONLY, title: "A job's status" },
    }, (async ({ job_id }: { job_id: string }) => jobs.describe(found(job_id))));
    tool("job_result", {
      title: "A job's answer",
      description: "One page of a finished job's answer. The answer is one JSON text cut into pages of about 90,000 characters: `text` holds this page's piece, so join the pages in order before reading it as JSON.",
      inputSchema: { job_id: z.string().min(1).max(40), page: z.number().int().min(1).max(10000).default(1) },
      annotations: { ...READ_ONLY, title: "A job's answer" },
    }, (async ({ job_id, page }: { job_id: string; page: number }) => {
      const j = found(job_id);
      if (j.status !== "done") throw new Error(j.status === "failed" ? `the job failed: ${j.error}` : "the job is still running: ask job_status");
      const pages = Math.max(1, Math.ceil(j.text!.length / JOB_PAGE_CHARS));
      if (page > pages) throw new Error(`the answer has ${pages} page${pages === 1 ? "" : "s"}`);
      return { job_id, page, pages, text: j.text!.slice((page - 1) * JOB_PAGE_CHARS, page * JOB_PAGE_CHARS) };
    }));
  }

  // ── What changes something: only for a connection that was allowed to (WRITE_SCOPE) ──

  if (d.scopes?.includes(WRITE_SCOPE)) {
    tool("create_alerts", {
      title: "Create alerts",
      description: [
        "Create one alert per stock, or per long/short pair, on the site: each is checked at every close of its exchange and, when its tests pass, posts to the Inbox and to Discord as the site's own alerts do.",
        "Tests are engine comparisons, the strings a screen takes: `conditions` on one `timeframe`, or `groups` (one list of tests per timeframe, joined by `group_logic`) for an alert that reads several charts, checked at the quickest one's close. An alert the site already has (same name or pair, timeframe and tests) is skipped. Up to 50 a call, 20 when hourly.",
        "A test on a workbook valuation (`valuation(key='…')`) makes alerts only for the names and pairs the engine could check it on, as the Scanner's own dialog does, and names the rest with why. On a pair it is the first leg's valuation ÷ the second's (a relative multiple, so 0.9 is 10% cheaper), read only where both legs carry the series.",
        "Screen the same tests first to see what would fire now, and tell the person what will be created before calling this.",
      ].join(" "),
      inputSchema: {
        tickers: z.array(z.string()).max(50).optional(),
        pairs: z.array(z.tuple([z.string(), z.string()])).max(50).optional(),
        conditions: z.array(z.string().min(1).max(300)).max(30).optional(),
        logic: z.enum(["AND", "OR"]).default("AND"),
        timeframe: TF.default("daily"),
        groups: z.array(z.object({ timeframe: TF, conditions: z.array(z.string().min(1).max(300)).min(1).max(30), logic: z.enum(["AND", "OR"]).default("AND") })).max(4).optional(),
        group_logic: z.enum(["AND", "OR"]).default("AND"),
        name_prefix: z.string().min(1).max(80),
        only_when_it_changes: z.boolean().default(false).describe("Fire when the tests start passing, not on every bar they pass."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true, title: "Create alerts" },
    }, (async (a: {
      tickers?: string[]; pairs?: [string, string][]; conditions?: string[]; logic: "AND" | "OR"; timeframe: Tf;
      groups?: { timeframe: Tf; conditions: string[]; logic: "AND" | "OR" }[]; group_logic: "AND" | "OR"; name_prefix: string; only_when_it_changes: boolean;
    }) => {
      const singles = [...new Set((a.tickers ?? []).map(upper).filter(okTicker))];
      const pairs = (a.pairs ?? []).map(([x, y]) => [upper(x), upper(y)] as [string, string]).filter(([x, y]) => okTicker(x) && okTicker(y) && x !== y);
      const flat = (a.conditions ?? []).map((c) => c.trim()).filter(Boolean), groups = a.groups ?? [];
      if (!!flat.length === !!groups.length) throw new Error("give `conditions` (one timeframe) or `groups` (a list of tests per timeframe), not both");
      // A grouped alert's own timeframe is its quickest group's, so it is checked as soon as any of its bars closes
      // (viz/scan-alerts.ts alertTimeframe: the scheduler picks an alert's job by this field).
      const own: Tf = groups.length ? ALERT_TF_ORDER.find((t) => groups.some((g) => g.timeframe === t))! : a.timeframe;
      const tests = groups.length ? groups.flatMap((g) => g.conditions) : flat;
      const cap = own === "hourly" ? 20 : 50;
      if (!singles.length && !pairs.length) throw new Error("nothing to create: give tickers or pairs");
      if (singles.length + pairs.length > cap) throw new Error(`at most ${cap} ${own} alerts a call (asked for ${singles.length + pairs.length})`);
      const { symbol } = await alertSymbols(api, [...new Set([...singles, ...pairs.flat()])]);
      const listed = await sa<{ data?: { symbol: string; name: string; exchange: string; country: string }[]; error?: string }>(api, "stock-database-actions", "getFullStockMetadata", []);
      if (!listed.data) throw new Error(`the alert database's listings: ${listed.error ?? "no answer"}`);
      const info = new Map(listed.data.map((r) => [r.symbol, r]));
      // The conditions as the Scanner's dialog writes them (viz/scan-alerts.ts scanAlertConditions).
      const base = {
        action: "", timeframe: SCAN_TF[own], triggerOnChange: a.only_when_it_changes,
        ...alertConditions(groups.length ? { groups: groups.map((g) => ({ timeframe: SCAN_TF[g.timeframe], conditions: g.conditions.map((c) => c.trim()), logic: g.logic })), groupLogic: a.group_logic } : { conditions: flat, logic: a.logic }),
      };
      const prefix = a.name_prefix.trim();
      const skipped: string[] = [];
      const inputs: Record<string, unknown>[] = [];
      // A valuation the engine can't read on a name or pair is no data on every check: those get no alert
      // (viz/scan-alerts.ts withoutUnchecked). On a pair it reads only where both legs carry the series.
      const valuation = readsValuation(tests);
      const why = new Map<string, string>(), pairWhy = new Map<string, string>();
      const heldPairs = pairs.filter(([x, y]) => symbol.has(x) && symbol.has(y)).map(([x, y]) => ({ ticker1: symbol.get(x)!, ticker2: symbol.get(y)! }));
      // Asked group by group: each list of tests on its own bars.
      const asks = groups.length ? groups.filter((g) => readsValuation(g.conditions)).map((g) => ({ tests: g.conditions, logic: g.logic, tf: SCAN_TF[g.timeframe] })) : [{ tests: flat, logic: a.logic, tf: SCAN_TF[a.timeframe] }];
      if (valuation) for (const q of asks) {
        for (const u of await uncheckedNames(sa, api, singles.filter((t) => symbol.has(t)), q.tests, q.logic, q.tf)) why.set(upper(u.ticker), u.reason);
        if (heldPairs.length) for (const u of (await pairScan(sa, api, heldPairs, q.tests, q.logic, q.tf)).unchecked) pairWhy.set(`${u.ticker}/${u.ticker2}`, u.reason);
      }
      for (const t of singles) {
        const s = symbol.get(t), row = s ? info.get(s) : undefined;
        if (!s || !row) { skipped.push(`${t}: not in the alert price database`); continue; }
        if (why.has(t)) { skipped.push(`${t}: ${why.get(t)}`); continue; }
        inputs.push({ ...base, name: `${prefix} · ${s}`.slice(0, 200), stockName: row.name || s, ticker: s, ticker1: "", ticker2: "", exchange: row.exchange, country: row.country, ratio: "No", isRatio: false });
      }
      for (const [x, y] of pairs) {
        const s1 = symbol.get(x), s2 = symbol.get(y);
        if (!s1 || !s2) { skipped.push(`${x}/${y}: not in the alert price database`); continue; }
        if (pairWhy.has(`${s1}/${s2}`)) { skipped.push(`${x}/${y}: ${pairWhy.get(`${s1}/${s2}`)}`); continue; }
        inputs.push({ ...base, name: `${prefix} · ${s1}/${s2}`.slice(0, 200), stockName: `${s1}/${s2}`, ticker: s1, ticker1: s1, ticker2: s2, exchange: "", country: "", ratio: "Yes", isRatio: true });
      }
      if (!inputs.length) return { created: 0, not_created: skipped };
      const r = await sa<{ created: number; skippedDuplicates: number; failed: number; errors: string[] }>(api, "scan-alert-actions", "createScanAlerts", [inputs]);
      return { created: r.created, already_there: r.skippedDuplicates, failed: r.failed, ...(r.errors.length || skipped.length ? { not_created: [...skipped, ...r.errors] } : {}) };
    }), true);
    siteWriteTools(kit);
    researchScreenSaveTool(kit);
    pageScreenSaveTool(kit);
    screenerPresetTool(kit);
    pageTemplateTool(kit);
    universalScreenTool(kit);
    pullbackSetupTool(kit);
    matrixListTool(kit);
    pairTemplateTool(kit);
    workspaceTools(kit);
    wallTools(kit);
  }

  return defs;
}

/** Quickest first: a grouped alert is checked on its quickest group's bars. */
export const ALERT_TF_ORDER: Tf[] = ["hourly", "daily", "weekly", "monthly"];
/** An alert's conditions as the site stores them: one flat list, or timeframe groups (viz/scan-alerts.ts scanAlertConditions). */
export function alertConditions(q: { conditions: string[]; logic: string } | { groups: { timeframe: string; conditions: string[]; logic: string }[]; groupLogic: string }): Record<string, unknown> {
  if ("groups" in q) {
    return {
      combinationLogic: q.groupLogic,
      mixedTimeframeParams: { timeframe_groups: q.groups.map((g) => ({ timeframe: g.timeframe, combination_logic: g.logic, conditions: [...g.conditions] })), inter_group_logic: q.groupLogic },
    };
  }
  return { combinationLogic: q.logic, conditions: { condition_1: { conditions: [...q.conditions], combination_logic: q.logic } } };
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
