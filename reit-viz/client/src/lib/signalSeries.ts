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
import { carryForwardOntoDates, isPriceMetric } from "@shared/metricChange";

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
}

/**
 * Pure split: carry `metricPts` onto `priceDates` (no lookahead) and keep the bars where
 * both the carried metric and the price are finite (price > 0). `maxLag` (bars) drops a
 * metric that stopped printing instead of passing a stale value off as current.
 */
export function splitOntoPrice(
  metricPts: ReadonlyArray<{ time: string; value: number }>,
  priceDates: readonly string[],
  price: readonly number[],
  opts?: { volumes?: readonly number[]; maxLag?: number; metric?: string },
): SignalSeries {
  const pts = metricPts.filter((p) => p && typeof p.time === "string" && Number.isFinite(p.value)).map((p) => ({ time: p.time.slice(0, 10), value: p.value }));
  const carried = carryForwardOntoDates(pts, priceDates, opts?.maxLag ?? Infinity);
  const out: SignalSeries = { dates: [], signal: [], price: [], volumes: [], metric: opts?.metric ?? "" };
  const n = Math.min(priceDates.length, price.length);
  for (let i = 0; i < n; i++) {
    const s = carried[i];
    const p = price[i];
    if (s == null || !Number.isFinite(s) || !Number.isFinite(p) || p <= 0) continue;
    out.dates.push(priceDates[i]);
    out.signal.push(s);
    out.price.push(p);
    out.volumes.push(opts?.volumes?.[i] ?? 0);
  }
  return out;
}

/**
 * Load one name's split series for a METRIC selection: price = the adjusted close (date
 * range applied), signal = the metric carried onto those dates. Null for a price
 * selection (callers keep their price path) or when the name has no such metric / too
 * little overlap. `minBars` (default 50) mirrors the engines' own floors.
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
  const [raw, pts] = await Promise.all([
    fetchTickerOHLCV(ticker).catch(() => null),
    getMetricSeries(ticker, metric).catch(() => [] as { time: string; value: number }[]),
  ]);
  if (!raw || !raw.adjCloses?.length || !pts.length) return null;
  const f = filterByDateRange(raw, opts?.dateRange ?? null);
  const s = splitOntoPrice(pts, f.dates, f.adjCloses, { volumes: f.volumes, metric });
  return s.dates.length >= (opts?.minBars ?? 50) ? s : null;
}
