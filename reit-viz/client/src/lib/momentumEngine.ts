// Momentum optimizer — Evaluate-tab "Screen" per-ticker series + signal
// detection, moved verbatim out of pages/MomentumOptimizer.tsx so the page
// and its nightly alert (server/alerts/adapters.ts) run the same code.
import { filterByDateRange } from "@/lib/optimizerInputSeries";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { loadRevisionValues } from "@/lib/revisionSeries";
import { getRollAdjust } from "@/lib/attribution";
import { isPriceOnlyName } from "@/lib/priceOnlyAxis";
import { weeklyDownsample, expandWeeklyToDaily } from "@/lib/weeklyDownsample";
import { fetchWorkbookSeriesForTicker } from "@/lib/fetchWorkbookSeriesForTicker";
import { computeMomentumReturn, computeRevisionMomentum, computePercentileRank } from "@/lib/momentumSweep";
import { isMetricInput, loadSignalSeries, type SignalSeries } from "@/lib/signalSeries";

export type FiringMode = "all" | "today" | "recent";
export function firingPass(barsSince: number | null, mode: FiringMode, n: number): boolean {
  if (mode === "all") return true;
  if (barsSince == null) return false;
  return mode === "today" ? barsSince === 0 : barsSince <= Math.max(0, n);
}

export interface ScreenCfg {
  signalMode: "momentum" | "revision" | "percentile";
  lookback: number;
  threshold: number;
  side: "long" | "short";
  revMetric: string;
  revLookback: number;
  /** Crossing direction; default follows the side (long = cross up, short = cross down). Reversal categories invert it. */
  cross?: "up" | "down";
  /** Revision mode: chain-link the fiscal-year roll out of the estimate (default: the app-wide Roll adjust setting, on). */
  rollAdjust?: boolean;
}

export interface SeriesData {
  closes: number[];
  priceDates: string[];
  globalIndices: number[];
  revValues: number[];
  hasRevisions: boolean;
  /** Metric input (docs/metric-expansion-plan.md M5): `closes` is then the SIGNAL (the metric
   *  carried onto price dates) and this the aligned traded price every outcome reads.
   *  Absent = price run (outcomes on `closes`, unchanged). */
  priceCloses?: number[];
}

/** A split series laid onto the page's global date axis (the price path's mapping):
 *  `closes` = signal, `priceCloses` = price; a price-only name keeps its own dates (`i`
 *  stands in for the axis index). */
export function signalOntoAxis(ss: SignalSeries, globalDates: string[], priceOnly: boolean): { globalIndices: number[]; closes: number[]; priceCloses: number[]; ownDates: string[] | null } {
  const dateMap = new Map<string, number>();
  for (let i = 0; i < globalDates.length; i++) dateMap.set(globalDates[i], i);
  const globalIndices: number[] = [];
  const closes: number[] = [];
  const priceCloses: number[] = [];
  const own: string[] = [];
  for (let i = 0; i < ss.dates.length; i++) {
    const idx = priceOnly ? i : dateMap.get(ss.dates[i]);
    if (idx != null && idx >= 0) { globalIndices.push(idx); closes.push(ss.signal[i]); priceCloses.push(ss.price[i]); own.push(ss.dates[i]); }
  }
  return { globalIndices, closes, priceCloses, ownDates: priceOnly ? own : null };
}

/** The page state the screen reads (the Evaluate inputs pass in as the config). */
export interface MomScreenSettings { dateRange: any; inputSelection: any; frequency: string; freqKey: string }

/** fetchSeriesData with an explicit config (no dependence on the Evaluate inputs' state). */
export async function loadMomScreenSeries(ticker: string, globalDates: string[], cfg: ScreenCfg, st: MomScreenSettings): Promise<SeriesData | null> {
  const { dateRange, inputSelection } = st;
  let globalIndices: number[] = [];
  let closes: number[] = [];
  // A price-only name keeps every bar on its own dates; `i` stands in for the axis index.
  const priceOnly = await isPriceOnlyName(ticker);
  let ownDates: string[] | null = null;
  let priceCloses: number[] | undefined;
  if (isMetricInput(inputSelection)) {
    // Signal on the metric, outcomes on price (the old workbook path traded the metric).
    const ss = await loadSignalSeries(ticker, inputSelection, { dateRange, minBars: 252 });
    if (!ss) return null;
    const ax = signalOntoAxis(ss, globalDates, priceOnly);
    ({ globalIndices, closes, ownDates } = ax);
    priceCloses = ax.priceCloses;
    if (globalIndices.length < 252) return null;
  } else if (inputSelection.kind === "workbook") {
    const wb = await fetchWorkbookSeriesForTicker(ticker, inputSelection);
    if (!wb || wb.closes.length < 252) return null;
    const dateMap = new Map<string, number>();
    for (let i = 0; i < globalDates.length; i++) dateMap.set(globalDates[i], i);
    for (let i = 0; i < wb.closes.length; i++) {
      const idx = priceOnly ? i : dateMap.get(wb.priceDates[i] ?? "");
      if (idx != null && idx >= 0) { globalIndices.push(idx); closes.push(wb.closes[i]); }
    }
    if (priceOnly) ownDates = wb.priceDates.slice(0, closes.length) as string[];
    if (globalIndices.length < 252) return null;
  } else {
    const raw = withPriceVariant(await (fetchTickerOHLCV as any)(ticker), priceVariantOf(inputSelection));
    if (!raw || (raw as any).adjCloses.length < 252) return null;
    const filtered = (filterByDateRange as any)(raw, dateRange);
    const dates = filtered.dates.slice(0, filtered.adjCloses.length);
    const dateMap = new Map<string, number>();
    for (let i = 0; i < globalDates.length; i++) dateMap.set(globalDates[i], i);
    for (let i = 0; i < filtered.adjCloses.length; i++) {
      const idx = priceOnly ? i : dateMap.get(dates[i]);
      if (idx != null && idx >= 0) { globalIndices.push(idx); closes.push(filtered.adjCloses[i]); }
    }
    if (priceOnly) ownDates = dates;
    if (globalIndices.length < 252) return null;
  }
  let revValues = new Array(closes.length).fill(NaN);
  let hasRevisions = false;
  if (cfg.signalMode === "revision" && !priceOnly) {
    try {
      // Fiscal-year roll chain-linked out unless Roll adjust is off (lib/revisionSeries).
      ({ revValues, hasRevisions } = await loadRevisionValues(ticker, cfg.revMetric, globalIndices, globalDates, cfg.rollAdjust ?? getRollAdjust()));
    } catch {}
  }
  const priceDates = ownDates ?? globalIndices.map(idx => globalDates[idx] || "");
  return priceCloses ? { closes, priceDates, globalIndices, revValues, hasRevisions, priceCloses } : { closes, priceDates, globalIndices, revValues, hasRevisions };
}

/** Same frequency + signal-detection path as runEvaluate, for ONE ticker + explicit config. */
export async function evalMomScreenTicker(t: string, globalDates: string[], cfg: ScreenCfg, st: MomScreenSettings): Promise<{ prices: number[]; dates: string[]; signalIndices: number[] } | null> {
  const { frequency, freqKey } = st;
  const data = await loadMomScreenSeries(t, globalDates, cfg, st);
  if (!data) return null;
  let { closes, priceDates, revValues } = data;
  let priceCloses = data.priceCloses;
  const { hasRevisions } = data;
  const evalActualFreq = frequency as string;
  let wodAgg: any = null;
  if (freqKey === "weekly" || freqKey === "monthly") {
    const ds = (weeklyDownsample as any)({ dates: priceDates, closes, adjCloses: closes }, freqKey);
    if ((ds.closes as number[]).length < (freqKey === "monthly" ? 24 : 52)) return null;
    const map = ds.dailyIndexMap as number[];
    revValues = map.map((di) => revValues[di]);
    if (priceCloses) { const pc = priceCloses; priceCloses = map.map((di) => pc[di]); }
    closes = ds.closes as number[];
    priceDates = ds.dates as string[];
  } else if (evalActualFreq.endsWith("_on_daily") && (weeklyDownsample as any).aggregate) {
    wodAgg = (weeklyDownsample as any).aggregate(closes, priceDates, evalActualFreq === "monthly_on_daily" ? "monthly" : undefined);
  }
  const onDailyDiv = evalActualFreq === "monthly_on_daily" ? 21 : 5;
  // Lookbacks are trading days; on weekly / monthly bars they become bars (as the grid does).
  const coarseDiv = freqKey === "weekly" ? 5 : freqKey === "monthly" ? 21 : 1;
  const toBars = (days: number) => (coarseDiv === 1 ? days : Math.max(1, Math.round(days / coarseDiv)));
  const momFor = (lookback: number): (number | null)[] => {
    if (wodAgg) {
      const weeklyMom = computeMomentumReturn(wodAgg.prices, Math.max(1, Math.round(lookback / onDailyDiv)));
      return ((expandWeeklyToDaily as any)(
        weeklyMom.map((v: number | null) => (v === null ? NaN : v)),
        wodAgg.weekIndex,
        closes.length
      ) as number[]).map((v) => (Number.isNaN(v) ? null : v));
    }
    return computeMomentumReturn(closes, toBars(lookback));
  };
  const crossUp = (cfg.cross ?? (cfg.side === "long" ? "up" : "down")) === "up";
  const signalIndices: number[] = [];
  const pushCrossings = (series: (number | null)[], start: number, thresholdOf: (i: number) => number | null) => {
    let prevAbove: boolean | null = null;
    for (let i = start; i < series.length; i++) {
      const val = thresholdOf(i);
      if (val === null) { prevAbove = null; continue; }
      const above = val >= cfg.threshold;
      if (prevAbove !== null) {
        if (crossUp && !prevAbove && above) signalIndices.push(i);
        if (!crossUp && prevAbove && !above) signalIndices.push(i);
      }
      prevAbove = above;
    }
  };
  if (cfg.signalMode === "momentum") {
    const mom = momFor(cfg.lookback);
    pushCrossings(mom, toBars(cfg.lookback), (i) => mom[i]);
  } else if (cfg.signalMode === "revision") {
    if (!hasRevisions) return null;
    const rev = computeRevisionMomentum(revValues, toBars(cfg.revLookback));
    pushCrossings(rev, toBars(cfg.revLookback), (i) => rev[i]);
  } else {
    const mom = momFor(cfg.lookback);
    // One year in the series' own bars (W/D + M/D are projected onto daily bars).
    const window = freqKey === "monthly" ? 12 : freqKey === "weekly" ? 52 : 252;
    pushCrossings(mom, toBars(cfg.lookback) + window, (i) => computePercentileRank(mom, i, window));
  }
  signalIndices.sort((a, b) => a - b);
  // `prices` feeds the screen's outcome stats: price on a metric run.
  return { prices: priceCloses ?? closes, dates: priceDates, signalIndices };
}
