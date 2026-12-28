// Z-Score optimizer — Evaluate-tab "Screen" per-ticker metric z-score
// crossings, moved verbatim out of pages/ZScoreOptimizer.tsx (with the page's
// own date presets) so the page and its nightly alert
// (server/alerts/adapters.ts) run the same code.
import { getTickerSlim, metricMultiplier } from "@/lib/dataService";
import { isPriceOnlyName } from "@/lib/priceOnlyAxis";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { sliceDateRange } from "@/lib/datePresets";
import { pairInRange, resampleWeekly } from "@/lib/optimizerInputSeries";
import { weeklyDownsamplePrices, expandWeeklyToDaily } from "@/lib/weeklyDownsample";
import { standardizedSignal, type TransformKind, type WindowResult, type ZscoreSweepPayload } from "@/lib/zscoreSweep";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import type { ReturnBand } from "@/lib/forwardReturns";
import { getBasketOhlc } from "@/lib/basketOhlc";

/** Sign multiplier: yield-type metrics are inverted so that "cheap" maps to a low z-score. */
export const YIELD_METRICS = new Set([
  "FFO Yield LTM", "FFO Yield FY1", "FFO Yield FY2", "AFFO Yield LTM", "AFFO Yield FY1", "AFFO Yield FY2",
  "Dividend Yield", "Short Interest%",
]);
export function metricSign(metric: string): number {
  return YIELD_METRICS.has(metric) ? -1 : 1;
}

/** Date-range presets (index-chunk shape: { value, label, years }). */
export const DATE_PRESETS = [
  { value: "all", label: "All", years: "all" as const },
  { value: "20y", label: "20Y", years: 20 },
  { value: "10y", label: "10Y", years: 10 },
  { value: "5y", label: "5Y", years: 5 },
  { value: "3y", label: "3Y", years: 3 },
  { value: "1y", label: "1Y", years: 1 },
  { value: "ytd", label: "YTD", years: "ytd" as const },
];
export const DEFAULT_PRESET = "10y";

export function fmtDate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
export function createDateRangeFromPreset(value: string, now: Date = new Date()): { start: string; end: string } {
  const end = fmtDate(now);
  const preset = DATE_PRESETS.find((p) => p.value === value);
  if (!preset) return { start: "1900-01-01", end };
  if (preset.years === "all") return { start: "1900-01-01", end };
  if (preset.years === "ytd") return { start: `${now.getUTCFullYear()}-01-01`, end };
  const s = new Date(now);
  s.setUTCFullYear(s.getUTCFullYear() - (preset.years as number));
  return { start: fmtDate(s), end };
}
export function createDefaultDateRange(): { start: string; end: string } {
  return createDateRangeFromPreset(DEFAULT_PRESET);
}

export type FiringMode = "all" | "today" | "recent";
export function firingPass(barsSince: number | null, mode: FiringMode, n: number): boolean {
  if (mode === "all") return true;
  if (barsSince == null) return false;
  return mode === "today" ? barsSince === 0 : barsSince <= Math.max(0, n);
}

export interface ScreenCfg {
  window: number;
  threshold: number;
  signalType: "breakout" | "reversion" | "both";
  side: "long" | "short";
  transform: TransformKind;
  fracDiffD: number;
}

/** The page state the screen reads (the Evaluate inputs pass in as the config). */
export interface ZScreenSettings { selectedMetric: string; dateRange: any; freqKey: string; frequency: string }

// Yahoo's columns, by the metric names a price-only name answers to.
const PRICE_ONLY_FIELDS: Record<string, "adjCloses" | "opens" | "highs" | "lows" | "volumes"> = {
  close: "adjCloses", open: "opens", high: "highs", low: "lows", volume: "volumes", "Volume (shares)": "volumes",
};

/** A name outside the workbook, on its own dates. The global axis would lose every
 *  session it doesn't share (foreign holidays, bars past the workbook's end). Null
 *  for a workbook name or another metric: those take the global-axis path. */
export async function priceOnlyZSeries(
  t: string,
  metric: string,
  dateRange: any,
): Promise<{ indices: number[]; metricVals: number[]; priceVals: number[]; dates: string[] } | null> {
  const field = PRICE_ONLY_FIELDS[metric];
  if (!field || !(await isPriceOnlyName(t))) return null;
  const ohlc = sliceDateRange(await fetchTickerOHLCV(t), dateRange);
  if (!ohlc || ohlc.adjCloses.length < 252) return null;
  const scale = metricMultiplier(metric) * metricSign(metric);
  const col = ohlc[field] as number[];
  const dates = ohlc.dates.slice(0, ohlc.adjCloses.length);
  return {
    indices: dates.map((_, i) => i),
    metricVals: dates.map((_, i) => col[i] * scale),
    priceVals: ohlc.adjCloses.slice(),
    dates,
  };
}

/** Same series/aligning/frequency/crossing path as handleEvaluate, for ONE ticker + explicit config. */
export async function evalZScreenTicker(t: string, globalDates: string[], cfg: ScreenCfg, st: ZScreenSettings): Promise<{ prices: number[]; dates: string[]; signalIndices: number[] } | null> {
  const { selectedMetric, dateRange, freqKey, frequency } = st;
  let indices: number[] = [];
  let metricVals: number[] = [];
  let priceVals: number[] = [];
  let dates: string[];
  const own = await priceOnlyZSeries(t, selectedMetric, dateRange).catch(() => null);
  if (own) {
    ({ indices, metricVals, priceVals, dates } = own);
  } else {
    const raw = await getTickerSlim(t, [selectedMetric]);
    const mult = metricMultiplier(selectedMetric);
    const sign = metricSign(selectedMetric);
    const metricPairs = raw[selectedMetric];
    if (!metricPairs || metricPairs.length === 0) return null;
    const metricMap = new Map<number, number>();
    for (const [idx, val] of metricPairs as [number, number][]) metricMap.set(idx, val * mult * sign);
    let ohlcRaw;
    try { ohlcRaw = await fetchTickerOHLCV(t); } catch { return null; }
    const ohlc = sliceDateRange(ohlcRaw, dateRange);
    if (!ohlc || ohlc.adjCloses.length < 252) return null;
    const ohlcDates = ohlc.dates.slice(0, ohlc.adjCloses.length);
    const dmap = new Map<string, number>();
    for (let i = 0; i < globalDates.length; i++) dmap.set(globalDates[i], i);
    for (let i = 0; i < ohlc.adjCloses.length; i++) {
      const gi = dmap.get(ohlcDates[i]);
      if (gi != null && gi >= 0 && metricMap.has(gi)) {
        indices.push(gi); metricVals.push(metricMap.get(gi)!); priceVals.push(ohlc.adjCloses[i]);
      }
    }
    if (indices.length < 50) return null;
    dates = indices.map((i) => globalDates[i] || "");
  }
  if (freqKey === "weekly" || freqKey === "monthly") {
    const ds = resampleWeekly({ dates, closes: priceVals, adjCloses: priceVals }, freqKey);
    if ((ds.closes as number[]).length < (freqKey === "monthly" ? 24 : 52)) return null;
    const map = ds.dailyIndexMap as unknown as number[];
    metricVals = map.map((di) => metricVals[di]);
    indices = map.map((di) => indices[di]);
    priceVals = ds.closes as number[];
    dates = ds.dates as string[];
  } else if (frequency.endsWith("_on_daily") || frequency === "monthly_on_daily") {
    const wk = weeklyDownsamplePrices(metricVals, dates, frequency === "monthly_on_daily" ? "monthly" : undefined);
    metricVals = expandWeeklyToDaily(wk.prices, wk.weekIndex, metricVals.length).map((w) => (Number.isNaN(w) ? metricVals[0] : w));
  }
  const zScores = standardizedSignal(metricVals, cfg.window, cfg.transform, cfg.fracDiffD);
  const doBreakout = cfg.signalType === "breakout" || cfg.signalType === "both";
  const doReversion = cfg.signalType === "reversion" || cfg.signalType === "both";
  const lo = -Math.abs(cfg.threshold);
  const hi = Math.abs(cfg.threshold);
  const buyIdx: number[] = [];
  const sellIdx: number[] = [];
  let prevZ: number | null = null;
  for (let i = 0; i < zScores.length; i++) {
    const z = zScores[i];
    if (z === null) { prevZ = null; continue; }
    if (prevZ !== null) {
      if (doBreakout && prevZ >= lo && z < lo) buyIdx.push(i);
      if (doBreakout && prevZ <= hi && z > hi) sellIdx.push(i);
      if (doReversion && prevZ < lo && z >= lo) buyIdx.push(i);
      if (doReversion && prevZ > hi && z <= hi) sellIdx.push(i);
    }
    prevZ = z;
  }
  const signalIndices = (cfg.side === "long" ? buyIdx : sellIdx).sort((a, b) => a - b);
  return { prices: priceVals, dates, signalIndices };
}

// ── Optimize: one name's row ────────────────────────────────────────────────
// The page's Optimize run for one name (pages/ZScoreOptimizer.tsx runOptimizer's runItem), moved out as it stood
// (2026-12-25) so the page and the connector's research run (server/alerts/research.ts) run the same code. Only
// its exits changed: a name the page skipped is null, its row is returned, and the sweep is handed in (the page's
// worker pool, or the sweep itself on a server thread).

/** The page's state an Optimize run reads. */
export interface ZOptimizeSettings {
  mode: string; pairTickerA: string; pairTickerB: string; selectedMetric: string; dateRange: any; freqKey: string; frequency: string;
  buyThreshold: number; sellThreshold: number; targetReturn: number; band: ReturnBand | null;
  signalType: "breakout" | "reversion" | "both"; transform: TransformKind;
}

/** One name's optimizer row (every window's result, and the best), or null where the page skips it. */
export async function runZscoreItem(
  item: { ticker: string; name: string; pairA?: string; pairB?: string },
  st: ZOptimizeSettings,
  ctx: { globalDates: string[]; basketObj: any; sweep: (payload: ZscoreSweepPayload) => Promise<WindowResult[] | null | undefined> },
): Promise<any | null> {
  const { mode, pairTickerA, pairTickerB, selectedMetric, dateRange, freqKey, frequency, buyThreshold, sellThreshold, targetReturn, band, signalType, transform } = st;
  const { globalDates, basketObj } = ctx;
  try {
    let allIndices: number[];
    let metricVals: number[];
    let priceVals: number[];
    let alignedDates: string[];
    const own = mode === "pair" || mode === "pairCombo" || basketObj ? null : await priceOnlyZSeries(item.ticker, selectedMetric, dateRange).catch(() => null);

    if (mode === "pair" || mode === "pairCombo") {
      const legA = mode === "pairCombo" ? item.pairA! : pairTickerA;
      const legB = mode === "pairCombo" ? item.pairB! : pairTickerB;
      const ratio = await getYahooPairsRatio(legA, legB, globalDates);
      if (!ratio || ratio.indices.length < 50) return null;
      // The ratio inside the date range, as a name's bars are cut (it was read on every day both legs have).
      const inRange = pairInRange(ratio.indices, ratio.prices, globalDates, dateRange);
      allIndices = inRange.globalIndexMap;
      priceVals = inRange.closes;
      metricVals = inRange.closes.slice();
      alignedDates = inRange.priceDates;
    } else if (basketObj) {
      const ohlc = await getBasketOhlc(basketObj, dateRange);
      if (!ohlc || ohlc.closes.length < 252) return null;
      const dmap = new Map<string, number>();
      for (let i = 0; i < globalDates.length; i++) dmap.set(globalDates[i], i);
      allIndices = [];
      priceVals = [];
      for (let i = 0; i < ohlc.priceDates.length; i++) {
        const gi = dmap.get(ohlc.priceDates[i]) ?? -1;
        if (gi >= 0) { allIndices.push(gi); priceVals.push(ohlc.closes[i]); }
      }
      metricVals = priceVals.slice();
      alignedDates = allIndices.map((i) => globalDates[i] || "");
      if (allIndices.length < 50) return null;
    } else if (own) {
      allIndices = own.indices;
      metricVals = own.metricVals;
      priceVals = own.priceVals;
      alignedDates = own.dates;
    } else {
      const raw = await getTickerSlim(item.ticker, [selectedMetric]);
      const mult = metricMultiplier(selectedMetric);
      const sign = metricSign(selectedMetric);
      const metricPairs = raw[selectedMetric];
      if (!metricPairs || metricPairs.length === 0) return null;
      const metricMap = new Map<number, number>();
      for (const [idx, val] of metricPairs as [number, number][]) metricMap.set(idx, val * mult * sign);
      const ohlcRaw = await fetchTickerOHLCV(item.ticker);
      const ohlc = sliceDateRange(ohlcRaw, dateRange);
      if (!ohlc || ohlc.adjCloses.length < 252) return null;
      const ohlcDates = ohlc.dates.slice(0, ohlc.adjCloses.length);
      const dmap = new Map<string, number>();
      for (let i = 0; i < globalDates.length; i++) dmap.set(globalDates[i], i);
      allIndices = [];
      metricVals = [];
      priceVals = [];
      for (let i = 0; i < ohlc.adjCloses.length; i++) {
        const gi = dmap.get(ohlcDates[i]);
        if (gi != null && gi >= 0 && metricMap.has(gi)) {
          allIndices.push(gi);
          metricVals.push(metricMap.get(gi)!);
          priceVals.push(ohlc.adjCloses[i]);
        }
      }
      if (allIndices.length < 50) return null;
      alignedDates = allIndices.map((i) => globalDates[i] || "");
    }

    const effFreq = mode === "pair" || mode === "pairCombo" ? "daily" : freqKey;
    const resampled = resampleWeekly({ dates: alignedDates, closes: priceVals, adjCloses: priceVals }, effFreq);

    let metricSeries: number[];
    let priceSeries: number[];
    const effFrequency = mode === "pair" || mode === "pairCombo" ? "daily" : frequency;
    if (effFreq === "weekly" || effFreq === "monthly") {
      metricSeries = resampled.dailyIndexMap.map((c: number) => metricVals[c]);
      priceSeries = resampled.adjCloses;
    } else if (effFrequency.endsWith("_on_daily") || effFrequency === "monthly_on_daily") {
      const wk = weeklyDownsamplePrices(metricVals, alignedDates, effFrequency === "monthly_on_daily" ? "monthly" : undefined);
      metricSeries = expandWeeklyToDaily(wk.prices, wk.weekIndex, metricVals.length).map((w) => (Number.isNaN(w) ? metricVals[0] : w));
      priceSeries = priceVals;
    } else {
      metricSeries = metricVals;
      priceSeries = priceVals;
    }

    const minBars = effFreq === "weekly" ? 52 : effFreq === "monthly" ? 24 : 252;
    if (metricSeries.length < minBars) return null;
    const weeklyCloses = effFreq === "weekly" || effFreq === "monthly" ? priceVals : undefined;
    const weeklyResult = effFreq === "weekly" || effFreq === "monthly" ? resampled : undefined;

    const payload: ZscoreSweepPayload = { metricSeries, priceSeries, buyThreshold, sellThreshold, targetReturn, band, signalType, weeklyCloses, weeklyResult, transform };
    const windowResults = (await ctx.sweep(payload)) ?? [];
    if (windowResults.length === 0) return null;

    const best = windowResults.reduce((a, b) => (a.compositeScore > b.compositeScore ? a : b));
    // Drop per-bar profiles for non-best windows to keep persisted state small.
    for (const wr of windowResults) {
      if (wr.window !== best.window) {
        wr.buyProfiles = undefined;
        wr.sellProfiles = undefined;
        wr.buyRevProfiles = undefined;
        wr.sellRevProfiles = undefined;
      }
    }

    const ctxDates = alignedDates;
    const priceContext = {
      prices: priceVals,
      highs: priceVals.slice(),
      lows: priceVals.slice(),
      volumes: null,
      dates: ctxDates,
      globalIndices: allIndices.slice(),
      benchmarkPrices: null,
      mode: mode === "pair" || mode === "pairCombo" ? "pair" : "single",
      pairLegA: mode === "pairCombo" ? item.pairA : mode === "pair" ? pairTickerA : undefined,
      pairLegB: mode === "pairCombo" ? item.pairB : mode === "pair" ? pairTickerB : undefined,
    };

    return {
      ticker: item.ticker,
      name: item.name,
      results: windowResults,
      bestWindow: best.window,
      bestD: best.d,
      bestScore: best.compositeScore,
      priceContext,
    };
  } catch {
    return null;
  }
}
