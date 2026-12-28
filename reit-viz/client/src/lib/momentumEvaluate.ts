// Momentum's Evaluate (pages/MomentumOptimizer.tsx, its Evaluate tab): one reading's record on one series, signal by
// signal. The body moved here from the page's runEvaluate as it stood, with the loader that sat beside it; only its
// exits changed: where the page left the result empty and returned, this answers null. (The page's check that the
// input hadn't switched while it ran sat before the record was built; it now reads the answer and drops it, which
// shows the same.) The page, and the connector's research_evaluate through the screens' worker
// (server/alerts/research.ts), call it.
import { getDates } from "@/lib/dataService";
import { isPriceOnlyName } from "@/lib/priceOnlyAxis";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { filterByDateRange, pairInRange } from "@/lib/optimizerInputSeries";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { weeklyDownsample, expandWeeklyToDaily } from "@/lib/weeklyDownsample";
import { fetchWorkbookSeriesForTicker } from "@/lib/fetchWorkbookSeriesForTicker";
import { computeMomentumReturn, computeRevisionMomentum, computePercentileRank } from "@/lib/momentumSweep";
import { signalOntoAxis, type SeriesData } from "@/lib/momentumEngine";
import { loadRevisionValues } from "@/lib/revisionSeries";
import { isMetricInput, loadSignalSeries } from "@/lib/signalSeries";
import { buildBacktestResult as evaluateSignals, type BacktestResult } from "@/lib/backtestResult";

/** The page's state an Evaluate reads. */
export interface MomEvaluateInput {
  runMode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; filteredByUniverse: { ticker: string }[];
  basketTickers: string[]; basketMode: string; baskets: any;
  inputSelection: any; dateRange: any; frequency: any; freqKey: any; rollAdj: boolean;
  signalMode: string; momentumLookback: number; evalThreshold: number; evalRevLookback: number; evalRevMetric: string; evalSide: "long" | "short";
  targetReturn: number; minHold: number;
}
/** What the page then shows: the record, and the series it was read on (the Hit Conditions panel reads it). */
export interface MomEvaluateOutput {
  result: BacktestResult;
  priceContext: { prices: number[]; highs: number[]; lows: number[]; volumes: null; dates: string[]; globalIndices: number[]; benchmarkPrices: null; mode: "pair" | "single"; pairLegA?: string; pairLegB?: string };
}

export async function momEvaluateRun(a: MomEvaluateInput): Promise<MomEvaluateOutput | null> {
  const { runMode, pairTickerA, pairTickerB, selectedTicker, filteredByUniverse, basketTickers, basketMode, baskets, inputSelection, dateRange, frequency, freqKey, rollAdj, signalMode, momentumLookback, evalThreshold, evalRevLookback, evalRevMetric, evalSide, targetReturn, minHold } = a;
  // The page's loader for one series (it sat beside the handler, which alone called it).
  const fetchSeriesData = async (
    ticker: string,
    globalDates: string[]
  ): Promise<SeriesData | null> => {
    if (ticker === "__PAIR__") {
      const ratio = await getYahooPairsRatio(pairTickerA, pairTickerB, globalDates);
      if (!ratio) return null;
      // The ratio inside the date range, as a name's bars are cut (it was read on every day both legs have).
      const inRange = pairInRange(ratio.indices, ratio.prices, globalDates, dateRange);
      if (inRange.closes.length < 252) return null;
      return {
        closes: inRange.closes,
        priceDates: inRange.priceDates,
        globalIndices: inRange.globalIndexMap,
        revValues: new Array(inRange.closes.length).fill(NaN),
        hasRevisions: false,
      };
    }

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
    if (signalMode === "revision" && !priceOnly) {
      try {
        // Evaluate's own Rev Metric (it read the sweep's picker, so a different choice
        // here was ignored); fiscal-year roll chain-linked out unless Roll adjust is off.
        ({ revValues, hasRevisions } = await loadRevisionValues(ticker, evalRevMetric, globalIndices, globalDates, rollAdj));
      } catch {}
    }

    const priceDates = ownDates ?? globalIndices.map(idx => globalDates[idx] || "");
    return priceCloses ? { closes, priceDates, globalIndices, revValues, hasRevisions, priceCloses } : { closes, priceDates, globalIndices, revValues, hasRevisions };
  };

  const globalDates = await getDates();
  if (runMode === "pair" && (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB)) {
    return null;
  }
  let closes: number[], priceDates: string[], globalIndices: number[],
    revValues: number[], hasRevisions: boolean;
  // Metric input (M5): `closes` is the signal, `priceCloses` the outcome series.
  let priceCloses: number[] | undefined;

  if (runMode === "basket" && basketMode === "combined") {
    if (basketTickers.length === 0) { return null; }
    const basket = (buildBasketOhlc as any)(basketTickers, baskets);
    const basketData = await (getBasketOhlc as any)(basket, dateRange);
    if (!basketData || basketData.closes.length < 252) { return null; }
    const dateMap = new Map<string, number>();
    for (let i = 0; i < globalDates.length; i++) dateMap.set(globalDates[i], i);
    globalIndices = [];
    closes = [];
    for (let i = 0; i < basketData.priceDates.length; i++) {
      const idx = dateMap.get(basketData.priceDates[i]) ?? -1;
      if (idx >= 0) { globalIndices.push(idx); closes.push(basketData.closes[i]); }
    }
    if (closes.length < 252) { return null; }
    priceDates = globalIndices.map(idx => globalDates[idx] || "");
    revValues = new Array(closes.length).fill(NaN);
    hasRevisions = false;
  } else {
    const ticker =
      runMode === "pair" ? "__PAIR__" :
      runMode === "basket" ? (basketTickers[0] ?? "") :
      runMode === "single" ? selectedTicker :
      filteredByUniverse[0]?.ticker ?? "";
    if (!ticker) { return null; }
    const data = await fetchSeriesData(ticker, globalDates);
    if (!data) { return null; }
    ({ closes, priceDates, globalIndices, revValues, hasRevisions, priceCloses } = data);
  }

  // Apply the frequency toggle (grid parity — Evaluate previously ignored
  // it and always ran daily). W/M resample the series; W/D computes weekly
  // momentum projected back onto daily bars (same as the grid path).
  const evalFreqKey = runMode === "pair" ? "daily" : freqKey;
  const evalActualFreq = (runMode === "pair" ? "daily" : frequency) as string;
  let wodAgg: any = null;
  if (evalFreqKey === "weekly" || evalFreqKey === "monthly") {
    const ds = (weeklyDownsample as any)({ dates: priceDates, closes, adjCloses: closes }, evalFreqKey);
    if ((ds.closes as number[]).length < (evalFreqKey === "monthly" ? 24 : 52)) { return null; }
    const map = ds.dailyIndexMap as number[];
    revValues = map.map((di) => revValues[di]);
    globalIndices = map.map((di) => globalIndices[di]);
    if (priceCloses) { const pc = priceCloses; priceCloses = map.map((di) => pc[di]); }
    closes = ds.closes as number[];
    priceDates = ds.dates as string[];
  } else if (evalActualFreq.endsWith("_on_daily") && (weeklyDownsample as any).aggregate) {
    wodAgg = (weeklyDownsample as any).aggregate(closes, priceDates, evalActualFreq === "monthly_on_daily" ? "monthly" : undefined);
  }
  const evalOnDailyDiv = evalActualFreq === "monthly_on_daily" ? 21 : 5;
  // Lookbacks are entered in trading days; on weekly / monthly bars they become bars
  // (63d = 13 weeks / 3 months), exactly as the grid divides them (momentumSweep).
  const coarseDiv = evalFreqKey === "weekly" ? 5 : evalFreqKey === "monthly" ? 21 : 1;
  const toBars = (days: number) => (coarseDiv === 1 ? days : Math.max(1, Math.round(days / coarseDiv)));
  const momFor = (lookback: number): (number | null)[] => {
    if (wodAgg) {
      const weeklyMom = computeMomentumReturn(wodAgg.prices, Math.max(1, Math.round(lookback / evalOnDailyDiv)));
      return ((expandWeeklyToDaily as any)(
        weeklyMom.map((v: number | null) => (v === null ? NaN : v)),
        wodAgg.weekIndex,
        closes.length
      ) as number[]).map((v) => (Number.isNaN(v) ? null : v));
    }
    return computeMomentumReturn(closes, toBars(lookback));
  };

  const side = evalSide === "long" ? "buy" : "sell";
  const signalIndices: number[] = [];

  if (signalMode === "momentum") {
    const mom = momFor(momentumLookback);
    let prevAbove: boolean | null = null;
    for (let i = toBars(momentumLookback); i < closes.length; i++) {
      const val = mom[i];
      if (val === null) { prevAbove = null; continue; }
      const above = val >= evalThreshold;
      if (prevAbove !== null) {
        if (side === "buy" && !prevAbove && above) signalIndices.push(i);
        if (side === "sell" && prevAbove && !above) signalIndices.push(i);
      }
      prevAbove = above;
    }
  } else if (signalMode === "revision") {
    if (!hasRevisions) { return null; }
    const rev = computeRevisionMomentum(revValues, toBars(evalRevLookback));
    let prevAbove: boolean | null = null;
    for (let i = toBars(evalRevLookback); i < rev.length; i++) {
      const val = rev[i];
      if (val === null) { prevAbove = null; continue; }
      const above = val >= evalThreshold;
      if (prevAbove !== null) {
        if (side === "buy" && !prevAbove && above) signalIndices.push(i);
        if (side === "sell" && prevAbove && !above) signalIndices.push(i);
      }
      prevAbove = above;
    }
  } else {
    const mom = momFor(momentumLookback);
    // One year in the series' own bars (W/D + M/D are projected onto daily bars).
    const window = evalFreqKey === "monthly" ? 12 : evalFreqKey === "weekly" ? 52 : 252;
    const warmup = toBars(momentumLookback) + window;
    let prevAbove: boolean | null = null;
    for (let i = warmup; i < closes.length; i++) {
      const pctile = computePercentileRank(mom, i, window);
      if (pctile === null) { prevAbove = null; continue; }
      const above = pctile >= evalThreshold;
      if (prevAbove !== null) {
        if (side === "buy" && !prevAbove && above) signalIndices.push(i);
        if (side === "sell" && prevAbove && !above) signalIndices.push(i);
      }
      prevAbove = above;
    }
  }

  signalIndices.sort((a, b) => a - b);
  // Outcomes (and the Hit Conditions price features) on PRICE; the signal ran on `closes`.
  const outClose = priceCloses ?? closes;
  // Horizons stay calendar time on weekly / monthly bars (1M = 4 weeks / 1 month).
  const evalRes = (evaluateSignals as any)(outClose, priceDates, signalIndices, evalSide, targetReturn, minHold, null, "3M",
    evalFreqKey === "weekly" || evalFreqKey === "monthly" ? evalFreqKey : null);
  return { result: evalRes, priceContext: {
    prices: outClose,
    highs: outClose.slice(),
    lows: outClose.slice(),
    volumes: null,
    dates: priceDates,
    globalIndices,
    benchmarkPrices: null,
    mode: runMode === "pair" ? "pair" : "single",
    pairLegA: runMode === "pair" ? pairTickerA : undefined,
    pairLegB: runMode === "pair" ? pairTickerB : undefined,
  } };
}
