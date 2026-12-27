// Combo's Evaluate (pages/ComboOptimizer.tsx, its Evaluate tab): one trigger with its filters on one series, signal
// by signal. The body moved here from the page's handleEvaluate as it stood; only its exits changed: where the page
// left the result empty and returned, this answers null. The page, and the connector's research_evaluate through
// the screens' worker (server/alerts/research.ts), call it.
import { getDates } from "@/lib/dataService";
import { clipArraysByDateRange as clipArraysByDateRangeFn } from "@/lib/clipArraysByDateRange";
import { weeklyDownsample as weeklyDownsampleFn, weeklyDownsamplePrices as weeklyDownsamplePricesFn } from "@/lib/weeklyDownsample";
import { buildBasketOhlc as buildBasketOhlcFn, getBasketOhlc as getBasketOhlcFn } from "@/lib/basketOhlc";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { computeIndicators, detectTriggerSignals, evalFilterCondition, type TriggerDef, type FilterDef, type IndicatorCache } from "@/lib/comboSweep";
import { loadComboInput } from "@/lib/comboEngine";
import { buildBacktestResult as evaluateSignals, type BacktestResult } from "@/lib/backtestResult";
// The page's own names for these (pages/ComboOptimizer.tsx).
const expandWeeklyToDailyRaw = (weeklyDownsampleFn as any).expandWeeklyToDaily ?? ((arr: any, idx: any, n: any) => arr);
const buildBasketOhlc = buildBasketOhlcFn as any;
const getBasketOhlc = getBasketOhlcFn as any;
const weeklyDownsample = weeklyDownsampleFn as any;
const expandWeeklyToDailyFn = expandWeeklyToDailyRaw as any;
const clipArraysByDateRange = clipArraysByDateRangeFn as any;

/** The page's state an Evaluate reads. */
export interface ComboEvaluateInput {
  allTriggers: TriggerDef[]; allFilters: FilterDef[]; evalTriggerKey: string; evalFilterKeys: string[]; evalDirection: "long" | "short";
  runMode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; filteredAllTickers: { ticker: string }[];
  basketTickers: string[]; basketMode: string; baskets: any;
  inputSelection: any; dateRange: any; frequency: any;
  targetReturn: number; minHold: number; horizon: any;
}
/** What the page then shows: the record, and the series it was read on (the Hit Conditions panel reads it). */
export interface ComboEvaluateOutput {
  result: BacktestResult;
  priceContext: { prices: number[]; highs: number[]; lows: number[]; volumes: number[] | null; dates: string[]; globalIndices: number[]; benchmarkPrices: null; mode: "pair" | "single"; pairLegA?: string; pairLegB?: string };
}

export async function comboEvaluateRun(a: ComboEvaluateInput): Promise<ComboEvaluateOutput | null> {
  const { allTriggers, allFilters, evalTriggerKey, evalFilterKeys, evalDirection, runMode, pairTickerA, pairTickerB, selectedTicker, filteredAllTickers, basketTickers, basketMode, baskets, inputSelection, dateRange, frequency, targetReturn, minHold, horizon } = a;
  const trigger = allTriggers.find(t => t.label === evalTriggerKey);
  if (!trigger) { return null; }

  const globalDates = await getDates();
  let prices: number[], highs: number[], lows: number[], dates: string[];
  let volumes: number[] | null = null;
  /** Metric runs (P9): the traded price on the daily bars (signals read `prices`, the metric). */
  let evalTraded: number[] | null = null;
  let globalIndices: number[];

  if (runMode === "pair") {
    if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) { return null; }
    const pairData = await getYahooPairsRatio(pairTickerA, pairTickerB, globalDates);
    if (!pairData || pairData.indices.length < 252) { return null; }
    const pairDates = pairData.indices.map((i: number) => globalDates[i] ?? "");
    const pairIndices = pairData.indices.slice();
    const clipped = clipArraysByDateRange(pairDates, dateRange, pairData.prices, pairIndices);
    const clippedPrices = clipped.arrays[0];
    const clippedIndices = clipped.arrays[1];
    if (clippedPrices.length < 252) { return null; }
    prices = clippedPrices;
    highs  = prices.slice();
    lows   = prices.slice();
    dates  = clipped.dates;
    globalIndices = clippedIndices;
  } else if (runMode === "basket") {
    if (basketTickers.length === 0) { return null; }
    if (basketMode === "combined") {
      const basket = buildBasketOhlc(basketTickers, baskets);
      const basketData = await getBasketOhlc(basket, dateRange);
      if (!basketData || basketData.closes.length < 252) { return null; }
      prices = basketData.closes;
      highs  = basketData.highs;
      lows   = basketData.lows;
      volumes = basketData.volumes;
      const dateIndexMap = new Map<string, number>();
      for (let i = 0; i < globalDates.length; i++) dateIndexMap.set(globalDates[i], i);
      globalIndices = basketData.priceDates.map((d: string) => dateIndexMap.get(d) ?? -1);
      dates = basketData.priceDates;
    } else {
      const firstTicker = basketTickers[0];
      const ohlcv = await loadComboInput(firstTicker, globalDates, inputSelection as any);
      if (!ohlcv || ohlcv.closes.length < 252) { return null; }
      const clipped = clipArraysByDateRange(ohlcv.priceDates, dateRange, ohlcv.closes, ohlcv.highs, ohlcv.lows, ohlcv.volumes, ...(ohlcv.price ? [ohlcv.price] : []));
      if (clipped.arrays[0].length < 252) { return null; }
      prices = clipped.arrays[0]; highs = clipped.arrays[1]; lows = clipped.arrays[2]; volumes = clipped.arrays[3];
      if (ohlcv.price) evalTraded = clipped.arrays[4];
      dates  = clipped.dates;
      const dateIndexMap = new Map<string, number>();
      for (let i = 0; i < globalDates.length; i++) dateIndexMap.set(globalDates[i], i);
      globalIndices = dates.map((d: string) => dateIndexMap.get(d) ?? -1);
    }
  } else {
    const ticker = runMode === "single" ? selectedTicker : filteredAllTickers[0]?.ticker ?? "";
    if (!ticker) { return null; }
    const ohlcv = await loadComboInput(ticker, globalDates, inputSelection as any);
    if (!ohlcv || ohlcv.closes.length < 252) { return null; }
    const clipped = clipArraysByDateRange(ohlcv.priceDates, dateRange, ohlcv.closes, ohlcv.highs, ohlcv.lows, ohlcv.volumes, ...(ohlcv.price ? [ohlcv.price] : []));
    if (clipped.arrays[0].length < 252) { return null; }
    prices = clipped.arrays[0]; highs = clipped.arrays[1]; lows = clipped.arrays[2]; volumes = clipped.arrays[3];
    if (ohlcv.price) evalTraded = clipped.arrays[4];
    dates  = clipped.dates;
    const dateIndexMap = new Map<string, number>();
    for (let i = 0; i < globalDates.length; i++) dateIndexMap.set(globalDates[i], i);
    globalIndices = dates.map((d: string) => dateIndexMap.get(d) ?? -1);
  }

  // Resample if weekly
  let workPrices = prices, workHighs = highs, workLows = lows, workVolumes = volumes;
  let workGlobalIndices = globalIndices;
  let workTraded = evalTraded;
  if (frequency === "weekly" || frequency === "monthly") {
    if (evalTraded) workTraded = weeklyDownsample({ dates, closes: evalTraded, adjCloses: evalTraded, highs: evalTraded, lows: evalTraded }, frequency).adjCloses;
    const resampled = weeklyDownsample({ dates, closes: prices, adjCloses: prices, highs, lows }, frequency);
    workPrices = resampled.adjCloses;
    workHighs  = resampled.highs;
    workLows   = resampled.lows;
    workGlobalIndices = resampled.dailyIndexMap.map((di: number) => globalIndices[di] ?? -1);
    dates = resampled.dates;
    if (volumes) {
      const weeklyVols = new Array(resampled.dailyIndexMap.length);
      let prevIdx = -1;
      for (let k = 0; k < resampled.dailyIndexMap.length; k++) {
        const di = resampled.dailyIndexMap[k];
        let sum = 0;
        for (let j = prevIdx + 1; j <= di; j++) sum += volumes[j] || 0;
        weeklyVols[k] = sum;
        prevIdx = di;
      }
      workVolumes = weeklyVols;
    }
  }

  // Real W/D + M/D evaluation (grid parity): indicators computed on
  // weekly/monthly bars, expanded back onto daily bars for daily signals.
  let indCache: IndicatorCache;
  if ((frequency as string).endsWith("_on_daily")) {
    const wodMode = (frequency as string) === "monthly_on_daily" ? "monthly" : undefined;
    const weeklyResult = weeklyDownsamplePricesFn(workPrices, dates, wodMode) as any;
    const n = workPrices.length;
    const weeklyCache = computeIndicators(weeklyResult.prices);
    const expandToDaily = (arr: (number | null)[]): (number | null)[] =>
      (expandWeeklyToDailyFn(arr.map((v: number | null) => (v === null ? NaN : v)), weeklyResult.weekIndex, n) as number[])
        .map((v: number) => (Number.isFinite(v) ? v : null));
    const expandRaw = (arr: number[]): number[] => expandWeeklyToDailyFn(arr, weeklyResult.weekIndex, n);
    const expandedRoc = new Map<number, number[]>();
    Array.from(weeklyCache.rocByPeriod.entries()).forEach(([p, arr]) => expandedRoc.set(p, expandRaw(arr)));
    const expandedSma = new Map<number, (number | null)[]>();
    Array.from(weeklyCache.smaByPeriod.entries()).forEach(([p, arr]) => expandedSma.set(p, expandToDaily(arr)));
    const expandedSlope = new Map<number, (number | null)[]>();
    Array.from(weeklyCache.slopeByPeriod.entries()).forEach(([p, arr]) => expandedSlope.set(p, expandToDaily(arr)));
    indCache = { rsi14: expandToDaily(weeklyCache.rsi14), rocByPeriod: expandedRoc, smaByPeriod: expandedSma, slopeByPeriod: expandedSlope };
  } else {
    indCache = computeIndicators(workPrices);
  }
  const signalIndices = detectTriggerSignals(trigger, workPrices, indCache);
  const activeFilters = allFilters.filter(f => evalFilterKeys.includes(f.label));
  const filteredIndices: number[] = [];
  for (const si of signalIndices) {
    let pass = true;
    for (const filt of activeFilters) {
      if (evalFilterCondition(filt, si, workPrices, indCache) !== true) { pass = false; break; }
    }
    if (pass) filteredIndices.push(si);
  }

  // Metric runs: signals above came from the metric; the trades and the context are on price.
  const evalResult = evaluateSignals(workTraded ?? workPrices, dates, filteredIndices, evalDirection === "long" ? "long" : "short", targetReturn, minHold, undefined, horizon,
    frequency === "weekly" || frequency === "monthly" ? frequency : null); // horizons stay calendar time on weekly / monthly bars
  return { result: evalResult, priceContext: {
    prices: workTraded ?? workPrices, highs: workTraded ? workTraded.slice() : workHighs, lows: workTraded ? workTraded.slice() : workLows, volumes: workVolumes,
    dates, globalIndices: workGlobalIndices, benchmarkPrices: null,
    mode: runMode === "pair" ? "pair" : "single",
    pairLegA: runMode === "pair" ? pairTickerA : undefined,
    pairLegB: runMode === "pair" ? pairTickerB : undefined,
  } };
}
