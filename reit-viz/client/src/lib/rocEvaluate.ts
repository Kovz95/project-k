// ROC's Evaluate (pages/ROCOptimizer.tsx, its Evaluate tab): one configuration's record on one series, signal by
// signal. The body moved here from the page's runEvaluate as it stood; only its exits changed: where the page left
// the result empty and returned, this answers null. (The page's check that the input series hadn't switched while it
// ran sat before the record was built; it now reads the answer and drops it, which shows the same.) The page, and
// the connector's research_evaluate through the screens' worker (server/alerts/research.ts), call it.
import { getDates } from "@/lib/dataService";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { ROC_SIGNAL_HANDLERS, detectSignals, SIGNAL_META } from "@/lib/rocSignalDetect";
import { mapWeeklyToDaily, rocWarmup } from "@/lib/rocSweep";
import { downsampleWeeklyLocal, fetchTickerPriceData, pairInRange } from "@/lib/rocEngine";
import { loadHourlyOhlc } from "@/lib/hourlyBars";
import { downsampleWeekly } from "@/lib/weeklyDownsample";
import { buildBacktestResult, type BacktestResult } from "@/lib/backtestResult";

/** The page's state an Evaluate reads. */
export interface RocEvaluateInput {
  mode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; filteredByUniverse: { ticker: string }[];
  basketTickers: string[]; basketMode: string; userBaskets: any;
  inputSelection: any; dateRange: any; frequency: any; timeframeMode: any; hourlyRun: boolean;
  signalType: any; period: number; slowPeriod: number; threshold: number; slopeLookback: number; evalSide: "long" | "short";
  targetReturn: number; minHold: number;
}
/** What the page then shows: the record, and the series it was read on (the Hit Conditions panel reads it). */
export interface RocEvaluateOutput {
  result: BacktestResult;
  priceContext: { prices: number[]; highs: number[]; lows: number[]; volumes: number[] | null; dates: string[]; globalIndices: number[]; benchmarkPrices: null; mode: "pair" | "single"; pairLegA?: string; pairLegB?: string };
}

export async function rocEvaluateRun(a: RocEvaluateInput): Promise<RocEvaluateOutput | null> {
  const { mode, pairTickerA, pairTickerB, selectedTicker, filteredByUniverse, basketTickers, basketMode, userBaskets, inputSelection, dateRange, frequency, timeframeMode, hourlyRun,
    signalType, period, slowPeriod, threshold, slopeLookback, evalSide, targetReturn, minHold } = a;
  const dates = await getDates();
  let closes: number[], highs: number[], lows: number[];
  let volumes: number[] | null = null;
  let priceDates: string[];
  let globalIndexMap: number[];
  let px: number[] | null = null; // metric input (M5): traded price aligned with closes

  if (hourlyRun) {
    const tickerSymbol = mode === "single" ? selectedTicker : mode === "basket" ? (basketMode === "combined" ? "" : basketTickers[0] ?? "") : mode === "pair" ? "" : filteredByUniverse[0]?.ticker ?? "";
    const h = tickerSymbol ? await loadHourlyOhlc(tickerSymbol, dateRange) : null;
    if (!h || h.closes.length < 700) {
      return null;
    }
    closes = h.closes; highs = h.highs; lows = h.lows; volumes = h.volumes; priceDates = h.labels;
    const dateIdxMap = new Map(dates.map((d, j) => [d, j] as const));
    globalIndexMap = h.sessionDates.map((d) => dateIdxMap.get(d) ?? -1);
  } else if (mode === "pair") {
    if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) {
      return null;
    }
    const ratio = await getYahooPairsRatio(pairTickerA, pairTickerB, dates);
    if (!ratio || ratio.indices.length < 252) {
      return null;
    }
    // Inside the date range, as a name's bars are (lib/rocEngine pairInRange).
    const inRange = pairInRange(ratio.indices, ratio.prices, dates, dateRange);
    if (inRange.closes.length < 252) {
      return null;
    }
    closes = inRange.closes;
    highs = closes.slice();
    lows = closes.slice();
    priceDates = inRange.priceDates;
    globalIndexMap = inRange.globalIndexMap;
  } else if (mode === "basket") {
    if (basketTickers.length === 0) {
      return null;
    }
    if (basketMode === "combined") {
      const bkt = buildBasketOhlc(basketTickers, userBaskets);
      const data = await getBasketOhlc(bkt, dateRange);
      if (!data || data.closes.length < 252) {
        return null;
      }
      closes = data.closes;
      highs = data.highs;
      lows = data.lows;
      volumes = data.volumes;
      priceDates = data.priceDates;
      const dateIdxMap = new Map<string, number>();
      for (let j = 0; j < dates.length; j++) dateIdxMap.set(dates[j], j);
      globalIndexMap = priceDates.map((d) => dateIdxMap.get(d) ?? -1);
    } else {
      const firstTicker = basketTickers[0];
      const data = await fetchTickerPriceData(firstTicker, dates, dateRange, inputSelection);
      if (!data || data.closes.length < 252) {
        return null;
      }
      closes = data.closes;
      highs = data.highs.length === closes.length ? data.highs : closes.slice();
      lows = data.lows.length === closes.length ? data.lows : closes.slice();
      volumes = data.volumes;
      priceDates = data.priceDates;
      px = data.priceCloses ?? null;
      const dateIdxMap = new Map<string, number>();
      for (let j = 0; j < dates.length; j++) dateIdxMap.set(dates[j], j);
      globalIndexMap = priceDates.map((d) => dateIdxMap.get(d) ?? -1);
    }
  } else {
    const tickerSymbol = mode === "single" ? selectedTicker : filteredByUniverse[0]?.ticker ?? "";
    if (!tickerSymbol) {
      return null;
    }
    const data = await fetchTickerPriceData(tickerSymbol, dates, dateRange, inputSelection);
    if (!data || data.closes.length < 252) {
      return null;
    }
    closes = data.closes;
    highs = data.highs.length === closes.length ? data.highs : closes.slice();
    lows = data.lows.length === closes.length ? data.lows : closes.slice();
    volumes = data.volumes;
    priceDates = data.priceDates;
    px = data.priceCloses ?? null;
    const dateIdxMap = new Map<string, number>();
    for (let j = 0; j < dates.length; j++) dateIdxMap.set(dates[j], j);
    globalIndexMap = priceDates.map((d) => dateIdxMap.get(d) ?? -1);
  }

  const effectiveFreq = mode === "pair" ? "daily" : timeframeMode;
  const downsampled = downsampleWeekly(
    {
      dates: priceDates,
      highs,
      lows,
      closes,
      adjCloses: closes,
      volumes: volumes ?? undefined,
    },
    effectiveFreq
  );

  let workingCloses: number[], workingDates: string[];
  let workPx: number[] | null = px;
  // W/D + M/D: the ROC runs on weekly / monthly closes and is expanded onto daily bars,
  // as the grid does (Evaluate used to run plain daily ROC for both).
  let evalWeekly: { prices: number[]; weekIndex: number[] } | null = null;
  if (effectiveFreq === "daily" && (frequency as string).endsWith("_on_daily")) {
    evalWeekly = downsampleWeeklyLocal(closes, priceDates, frequency === "monthly_on_daily" ? "monthly" : undefined);
  }
  if (effectiveFreq === "weekly" || effectiveFreq === "monthly") {
    workingCloses = downsampled.closes;
    workingDates = downsampled.dates;
    if (px) { const p0 = px; workPx = (downsampled.dailyIndexMap as number[]).map((j) => p0[j]); }
    globalIndexMap = downsampled.dailyIndexMap.map((j: number) => globalIndexMap[j] ?? -1);
  } else {
    workingCloses = closes;
    workingDates = priceDates;
  }

  const handler = ROC_SIGNAL_HANDLERS[signalType];
  const opts: any = { period };
  if (signalType === "threshold_cross" || signalType === "threshold_reversion")
    opts.threshold = threshold;
  if (signalType === "fast_slow_cross") opts.slowPeriod = slowPeriod;
  if (signalType === "slope_curvature") opts.slopeLookback = slopeLookback;
  if (evalWeekly) {
    opts.precomputedROC = mapWeeklyToDaily(period, evalWeekly.prices, evalWeekly.weekIndex, workingCloses.length);
    if (signalType === "fast_slow_cross") opts.precomputedSlowROC = mapWeeklyToDaily(slowPeriod, evalWeekly.prices, evalWeekly.weekIndex, workingCloses.length);
  }

  const startIdx = rocWarmup(
    signalType === "fast_slow_cross"
      ? Math.max(period, slowPeriod)
      : signalType === "slope_curvature"
      ? period + slopeLookback
      : period,
    frequency as string, effectiveFreq);

  const detected = detectSignals(workingCloses, handler, opts, startIdx);
  const direction = evalSide === "long" ? "buy" : "sell";
  const signalIndices: number[] = [];
  for (const cat of handler) {
    if (SIGNAL_META[cat]?.direction === direction) {
      for (const idx of detected[cat]) signalIndices.push(idx);
    }
  }
  signalIndices.sort((a, b) => a - b);

  // Signal on the metric, outcomes on price (M5); price runs: workingCloses as before.
  // Horizons stay calendar time on weekly / monthly bars (1M = 4 weeks / 1 month).
  const evalResultData = buildBacktestResult(workPx ?? workingCloses, workingDates, signalIndices, evalSide, targetReturn, minHold, undefined, "3M",
    effectiveFreq === "weekly" || effectiveFreq === "monthly" ? effectiveFreq : hourlyRun ? "hourly" : undefined);
  return { result: evalResultData, priceContext: {
    prices: workPx ?? workingCloses,
    highs: (effectiveFreq === "weekly" || effectiveFreq === "monthly") ? downsampled.highs : highs,
    lows: (effectiveFreq === "weekly" || effectiveFreq === "monthly") ? downsampled.lows : lows,
    volumes: (effectiveFreq === "weekly" || effectiveFreq === "monthly") ? (downsampled.volumes ?? null) : volumes,
    dates: workingDates,
    globalIndices: globalIndexMap,
    benchmarkPrices: null,
    mode: mode === "pair" || mode === "pairCombo" ? "pair" : "single",
    pairLegA: mode === "pair" || mode === "pairCombo" ? pairTickerA : undefined,
    pairLegB: mode === "pair" || mode === "pairCombo" ? pairTickerB : undefined,
  } };
}
