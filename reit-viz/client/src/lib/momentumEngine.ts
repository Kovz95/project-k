// Momentum optimizer — Evaluate-tab "Screen" per-ticker series + signal
// detection, moved verbatim out of pages/MomentumOptimizer.tsx so the page
// and its nightly alert (server/alerts/adapters.ts) run the same code.
import { filterByDateRange } from "@/lib/optimizerInputSeries";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { getTickerRaw } from "@/lib/dataService";
import { isPriceOnlyName } from "@/lib/priceOnlyAxis";
import { weeklyDownsample, expandWeeklyToDaily } from "@/lib/weeklyDownsample";
import { fetchWorkbookSeriesForTicker } from "@/lib/fetchWorkbookSeriesForTicker";
import { computeMomentumReturn, computeRevisionMomentum, computePercentileRank } from "@/lib/momentumSweep";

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
}

export interface SeriesData {
  closes: number[];
  priceDates: string[];
  globalIndices: number[];
  revValues: number[];
  hasRevisions: boolean;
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
  if (inputSelection.kind === "workbook") {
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
      const revData = await (getTickerRaw as any)(ticker);
      const metricData = revData?.[cfg.revMetric];
      if (metricData?.length) {
        const revMap = new Map<number, number>();
        for (const [idx, val] of metricData) revMap.set(idx, val);
        revValues = globalIndices.map(idx => revMap.get(idx) ?? NaN);
        hasRevisions = revValues.some(v => !isNaN(v));
      }
    } catch {}
  }
  const priceDates = ownDates ?? globalIndices.map(idx => globalDates[idx] || "");
  return { closes, priceDates, globalIndices, revValues, hasRevisions };
}

/** Same frequency + signal-detection path as runEvaluate, for ONE ticker + explicit config. */
export async function evalMomScreenTicker(t: string, globalDates: string[], cfg: ScreenCfg, st: MomScreenSettings): Promise<{ prices: number[]; dates: string[]; signalIndices: number[] } | null> {
  const { frequency, freqKey } = st;
  const data = await loadMomScreenSeries(t, globalDates, cfg, st);
  if (!data) return null;
  let { closes, priceDates, revValues } = data;
  const { hasRevisions } = data;
  const evalActualFreq = frequency as string;
  let wodAgg: any = null;
  if (freqKey === "weekly" || freqKey === "monthly") {
    const ds = (weeklyDownsample as any)({ dates: priceDates, closes, adjCloses: closes }, freqKey);
    if ((ds.closes as number[]).length < (freqKey === "monthly" ? 24 : 52)) return null;
    const map = ds.dailyIndexMap as number[];
    revValues = map.map((di) => revValues[di]);
    closes = ds.closes as number[];
    priceDates = ds.dates as string[];
  } else if (evalActualFreq.endsWith("_on_daily") && (weeklyDownsample as any).aggregate) {
    wodAgg = (weeklyDownsample as any).aggregate(closes, priceDates, evalActualFreq === "monthly_on_daily" ? "monthly" : undefined);
  }
  const onDailyDiv = evalActualFreq === "monthly_on_daily" ? 21 : 5;
  const momFor = (lookback: number): (number | null)[] => {
    if (wodAgg) {
      const weeklyMom = computeMomentumReturn(wodAgg.prices, Math.max(1, Math.round(lookback / onDailyDiv)));
      return ((expandWeeklyToDaily as any)(
        weeklyMom.map((v: number | null) => (v === null ? NaN : v)),
        wodAgg.weekIndex,
        closes.length
      ) as number[]).map((v) => (Number.isNaN(v) ? null : v));
    }
    return computeMomentumReturn(closes, lookback);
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
    pushCrossings(mom, cfg.lookback, (i) => mom[i]);
  } else if (cfg.signalMode === "revision") {
    if (!hasRevisions) return null;
    const rev = computeRevisionMomentum(revValues, cfg.revLookback);
    pushCrossings(rev, cfg.revLookback, (i) => rev[i]);
  } else {
    const mom = momFor(cfg.lookback);
    const window = freqKey === "monthly" || evalActualFreq === "monthly_on_daily" ? 12
      : freqKey === "weekly" || evalActualFreq === "weekly_on_daily" ? 52 : 252;
    pushCrossings(mom, cfg.lookback + window, (i) => computePercentileRank(mom, i, window));
  }
  signalIndices.sort((a, b) => a - b);
  return { prices: closes, dates: priceDates, signalIndices };
}
