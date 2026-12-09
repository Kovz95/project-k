// Signal vs outcome split for the strategy engines (docs/metric-expansion-plan.md §1.7, M5).
//
// An optimizer run "on a metric" computes its SIGNAL on the metric (P/FFO, FFO FY2, short
// interest, 2s10s …) while entries, hit rates, forward returns and P&L stay on PRICE — the
// Z-Score Optimizer's metricVals / priceVals split (lib/zscoreEngine.ts), shared here.
//
// The metric is carried forward onto the PRICE dates as of its own date
// (shared/metricChange carryForwardOntoDates — no future value leaks backwards); bars
// before the metric's first print are dropped, so `dates`, `signal` and `price` are
// index-aligned and every engine can keep indexing one axis.
//
// The input selection's `{ kind: "workbook", metric }` shape (lib/inputSeriesSelector) is
// the metric choice; every other shape (Close / HL/2 / OHLC/4 / Heikin / Log) is price and
// the engines keep their old code paths untouched (absent metric = price, bit-identical).
//
// Pure helpers first (no imports beyond shared/), then the loader (main thread / alert
// server only — it reaches dataService; workers receive the arrays).
import { maxStaleLag } from "@shared/derivedMetrics";
import { carryForwardOntoDates, isPriceMetric } from "@shared/metricChange";
import { onDataCleared } from "@/lib/dataCaches";

export interface SignalInputLike { kind?: string; series?: string; metric?: string }

/** The selection's metric, or null when it is price (any price variant, or a price-named metric). */
export function inputMetricOf(sel: SignalInputLike | null | undefined): string | null {
  if (!sel || sel.kind !== "workbook") return null;
  const m = typeof sel.metric === "string" ? sel.metric.trim() : "";
  return m && !isPriceMetric(m) ? m : null;
}

export const isMetricInput = (sel: SignalInputLike | null | undefined): boolean => inputMetricOf(sel) !== null;

/** Result-table caption: "Signal on P/FFO FY2 · returns on price"; null for price runs. */
export function signalNote(sel: SignalInputLike | null | undefined): string | null {
  const m = inputMetricOf(sel);
  return m ? `Signal on ${m} · returns on price` : null;
}

/** Charts hand-off series for a metric run (the signal series); undefined = price (unchanged). */
export function metricHandoffSeries(sel: SignalInputLike | null | undefined): { kind: "metric"; metric: string } | undefined {
  const m = inputMetricOf(sel);
  return m ? { kind: "metric", metric: m } : undefined;
}

/** Persisted / preset form of an input selection: the metric only when it isn't price
 *  (a price selection is stored exactly as before). */
export function persistableInput<T extends SignalInputLike>(sel: T): T | { kind: "workbook"; metric: string } {
  const m = inputMetricOf(sel);
  return m ? { kind: "workbook", metric: m } : sel;
}

export interface SignalSeries {
  /** Price dates (YYYY-MM-DD) from the metric's first usable print on. */
  dates: string[];
  /** The metric carried forward onto `dates` (as of its own date). */
  signal: number[];
  /** Traded price (adjusted close) on `dates` — every outcome / P&L reads this. */
  price: number[];
  /** Price volumes on `dates` (volume-weighted MA types). */
  volumes: number[];
  metric: string;
  /** The metric stopped printing before the last priced bar: `signal` has no current value. */
  stopped?: boolean;
}

/**
 * Pure split: carry `metricPts` onto `priceDates` (no lookahead) and keep the bars where
 * both the carried metric and the price are finite (price > 0). A metric that stopped
 * printing ends `maxLag` bars later (default: the metric's shared freshness window)
 * instead of passing a stale value off as current.
 */
export function splitOntoPrice(
  metricPts: ReadonlyArray<{ time: string; value: number }>,
  priceDates: readonly string[],
  price: readonly number[],
  opts?: { volumes?: readonly number[]; maxLag?: number; metric?: string },
): SignalSeries {
  const pts = metricPts.filter((p) => p && typeof p.time === "string" && Number.isFinite(p.value)).map((p) => ({ time: p.time.slice(0, 10), value: p.value }));
  const carried = carryForwardOntoDates(pts, priceDates, opts?.maxLag ?? (opts?.metric ? maxStaleLag(opts.metric) : Infinity));
  const out: SignalSeries = { dates: [], signal: [], price: [], volumes: [], metric: opts?.metric ?? "" };
  const n = Math.min(priceDates.length, price.length);
  for (let i = 0; i < n; i++) {
    const s = carried[i];
    const p = price[i];
    if (!Number.isFinite(p) || p <= 0) continue;
    out.stopped = s == null || !Number.isFinite(s);
    if (s == null || !Number.isFinite(s)) continue;
    out.dates.push(priceDates[i]);
    out.signal.push(s);
    out.price.push(p);
    out.volumes.push(opts?.volumes?.[i] ?? 0);
  }
  return out;
}

/**
 * Close-only bars (docs/metric-expansion-partial-plan.md P4/P5): highs and lows replaced by
 * the closes, so a stochastic's %K is the close's position within its own N-bar CLOSE range
 * (and an H/L midpoint is the close). A metric has no intrabar high / low, so every metric
 * run is close-only; on price it's an opt-in variant of the classic H/L stochastic.
 */
export function closeOnlyBars<T extends { closes: number[]; highs: number[]; lows: number[] }>(s: T): T {
  return { ...s, highs: s.closes, lows: s.closes };
}

// Universe runs load the metric for every name in ONE /api/batch-series request
// (getMetricSeriesForTickers) instead of one record request per name. Holds one metric at
// a time and expires, so a later single-name run never reads a stale batch.
const PRIMED_TTL_MS = 10 * 60_000;
let primed: { metric: string; at: number; series: Map<string, { time: string; value: number }[]> } | null = null;
onDataCleared(() => { primed = null; });
/** Batch-load `metric` for `tickers` before a universe run; loadSignalSeries reads it. */
export async function primeSignalMetric(tickers: string[], metric: string | null | undefined): Promise<void> {
  primed = null;
  if (!metric || isPriceMetric(metric) || tickers.length < 2) return;
  try {
    const { getMetricSeriesForTickers } = await import("@/lib/dataService");
    const all = await getMetricSeriesForTickers(tickers, [metric]);
    const series = new Map<string, { time: string; value: number }[]>();
    for (const t of tickers) {
      const s = Object.values(all[t] ?? {})[0];
      if (s) series.set(t, s);
    }
    primed = { metric, at: Date.now(), series };
  } catch {
    primed = null; // per-name fallback
  }
}
function primedSeries(ticker: string, metric: string): { time: string; value: number }[] | null {
  if (!primed || primed.metric !== metric || Date.now() - primed.at > PRIMED_TTL_MS) return null;
  return primed.series.get(ticker) ?? null;
}

/**
 * Load one name's split series for a METRIC selection: price = the adjusted close (date
 * range applied), signal = the metric carried onto those dates. Null for a price
 * selection (callers keep their price path) or when the name has no such metric, one that
 * stopped printing, or too little overlap. `minBars` (default 50) mirrors the engines' own floors.
 */
export async function loadSignalSeries(
  ticker: string,
  sel: SignalInputLike | null | undefined,
  opts?: { dateRange?: any; minBars?: number },
): Promise<SignalSeries | null> {
  const metric = inputMetricOf(sel);
  if (!metric) return null;
  const [{ fetchTickerOHLCV }, { filterByDateRange }, { getMetricSeries }] = await Promise.all([
    import("@/lib/fetchTickerOHLCV"), import("@/lib/optimizerInputSeries"), import("@/lib/dataService"),
  ]);
  const batch = primedSeries(ticker, metric);
  const [raw, pts] = await Promise.all([
    fetchTickerOHLCV(ticker).catch(() => null),
    batch ? Promise.resolve(batch) : getMetricSeries(ticker, metric).catch(() => [] as { time: string; value: number }[]),
  ]);
  if (!raw || !raw.adjCloses?.length || !pts.length) return null;
  const f = filterByDateRange(raw, opts?.dateRange ?? null);
  const s = splitOntoPrice(pts, f.dates, f.adjCloses, { volumes: f.volumes, metric });
  // Stopped before the range's last bar: no current signal, so no run (a range ending while it
  // still printed works).
  if (s.stopped) return null;
  return s.dates.length >= (opts?.minBars ?? 50) ? s : null;
}
