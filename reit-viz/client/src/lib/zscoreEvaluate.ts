// Z-Score's Evaluate (pages/ZScoreOptimizer.tsx, its Evaluate tab): one configuration's record on one series,
// signal by signal. The body moved here from the page's handleEvaluate as it stood; only its exits changed: where
// the page left the result empty and returned, this answers null. The page, and the connector's research_evaluate
// through the screens' worker (server/alerts/research.ts), call it.
import { getDates, getTickerSlim, metricMultiplier } from "@/lib/dataService";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { sliceDateRange } from "@/lib/datePresets";
import { pairInRange, resampleWeekly } from "@/lib/optimizerInputSeries";
import { weeklyDownsamplePrices, expandWeeklyToDaily } from "@/lib/weeklyDownsample";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { standardizedSignal } from "@/lib/zscoreSweep";
import { priceOnlyZSeries, metricSign } from "@/lib/zscoreEngine";
import { buildBacktestResult as evaluateSignals, type BacktestResult } from "@/lib/backtestResult";

/** The page's state an Evaluate reads. */
export interface ZEvaluateInput {
  mode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; tickers: { ticker: string }[];
  basketTickers: string[]; basketMode: string; baskets: any;
  selectedMetric: string; dateRange: any; frequency: any; freqKey: any;
  transform: any; evalFracDiffD: number; evalSignalType: "breakout" | "reversion" | "both"; evalWindow: number; evalThreshold: number; evalSide: "long" | "short";
  targetReturn: number; evalHold: number;
}
/** What the page then shows: the record, and the series it was read on (the Hit Conditions panel reads it). */
export interface ZEvaluateOutput {
  result: BacktestResult;
  priceContext: { prices: number[]; highs: number[]; lows: number[]; volumes: null; dates: string[]; globalIndices: number[]; benchmarkPrices: null; mode: "pair" | "single"; pairLegA?: string; pairLegB?: string };
}

export async function zEvaluateRun(a: ZEvaluateInput): Promise<ZEvaluateOutput | null> {
  const { mode, pairTickerA, pairTickerB, selectedTicker, tickers, basketTickers, basketMode, baskets, selectedMetric, dateRange, frequency, freqKey, transform, evalFracDiffD, evalSignalType, evalWindow, evalThreshold, evalSide, targetReturn, evalHold } = a;
  const globalDates = await getDates();
  const evalTickerStr = mode === "pair" ? "__PAIR__" : mode === "single" ? selectedTicker : tickers[0]?.ticker ?? "";
  if (mode === "pair" && (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB)) { return null; }
  if (!evalTickerStr && mode !== "pair" && mode !== "basket") { return null; }

  let indices: number[];
  let metricVals: number[];
  let priceVals: number[];
  let dates: string[];

  if (mode === "pair") {
    const ratio = await getYahooPairsRatio(pairTickerA, pairTickerB, globalDates);
    if (!ratio) { return null; }
    // The ratio inside the date range, as a name's bars are cut (it was read on every day both legs have).
    const inRange = pairInRange(ratio.indices, ratio.prices, globalDates, dateRange);
    if (inRange.closes.length < 50) { return null; }
    indices = inRange.globalIndexMap;
    priceVals = inRange.closes;
    metricVals = inRange.closes.slice();
    dates = inRange.priceDates;
  } else if (mode === "basket") {
    if (basketTickers.length === 0) { return null; }
    if (basketMode === "combined") {
      const bkt = buildBasketOhlc(basketTickers, baskets);
      const ohlc = await getBasketOhlc(bkt, dateRange);
      if (!ohlc || ohlc.closes.length < 252) { return null; }
      const dmap = new Map<string, number>();
      for (let i = 0; i < globalDates.length; i++) dmap.set(globalDates[i], i);
      indices = [];
      priceVals = [];
      for (let i = 0; i < ohlc.priceDates.length; i++) {
        const gi = dmap.get(ohlc.priceDates[i]) ?? -1;
        if (gi >= 0) { indices.push(gi); priceVals.push(ohlc.closes[i]); }
      }
      metricVals = priceVals.slice();
      dates = indices.map((i) => globalDates[i] || "");
      if (indices.length < 50) { return null; }
    } else {
      const t = basketTickers[0];
      if (!t) { return null; }
      const own = await priceOnlyZSeries(t, selectedMetric, dateRange).catch(() => null);
      if (own) {
        ({ indices, metricVals, priceVals, dates } = own);
      } else {
      const raw = await getTickerSlim(t, [selectedMetric]);
      const mult = metricMultiplier(selectedMetric);
      const sign = metricSign(selectedMetric);
      const metricPairs = raw[selectedMetric];
      if (!metricPairs || metricPairs.length === 0) { return null; }
      const metricMap = new Map<number, number>();
      for (const [idx, val] of metricPairs as [number, number][]) metricMap.set(idx, val * mult * sign);
      let ohlcRaw;
      try { ohlcRaw = await fetchTickerOHLCV(t); } catch { return null; }
      const ohlc = sliceDateRange(ohlcRaw, dateRange);
      if (!ohlc || ohlc.adjCloses.length < 252) { return null; }
      const ohlcDates = ohlc.dates.slice(0, ohlc.adjCloses.length);
      const dmap = new Map<string, number>();
      for (let i = 0; i < globalDates.length; i++) dmap.set(globalDates[i], i);
      indices = [];
      metricVals = [];
      priceVals = [];
      for (let i = 0; i < ohlc.adjCloses.length; i++) {
        const gi = dmap.get(ohlcDates[i]);
        if (gi != null && gi >= 0 && metricMap.has(gi)) {
          indices.push(gi); metricVals.push(metricMap.get(gi)!); priceVals.push(ohlc.adjCloses[i]);
        }
      }
      if (indices.length < 50) { return null; }
      dates = indices.map((i) => globalDates[i] || "");
      }
    }
  } else {
    const t = mode === "single" ? selectedTicker : tickers[0]?.ticker ?? "";
    if (!t) { return null; }
    const own = await priceOnlyZSeries(t, selectedMetric, dateRange).catch(() => null);
    if (own) {
      ({ indices, metricVals, priceVals, dates } = own);
    } else {
    const raw = await getTickerSlim(t, [selectedMetric]);
    const mult = metricMultiplier(selectedMetric);
    const sign = metricSign(selectedMetric);
    const metricPairs = raw[selectedMetric];
    if (!metricPairs || metricPairs.length === 0) { return null; }
    const metricMap = new Map<number, number>();
    for (const [idx, val] of metricPairs as [number, number][]) metricMap.set(idx, val * mult * sign);
    let ohlcRaw;
    try { ohlcRaw = await fetchTickerOHLCV(t); } catch { return null; }
    const ohlc = sliceDateRange(ohlcRaw, dateRange);
    if (!ohlc || ohlc.adjCloses.length < 252) { return null; }
    const ohlcDates = ohlc.dates.slice(0, ohlc.adjCloses.length);
    const dmap = new Map<string, number>();
    for (let i = 0; i < globalDates.length; i++) dmap.set(globalDates[i], i);
    indices = [];
    metricVals = [];
    priceVals = [];
    for (let i = 0; i < ohlc.adjCloses.length; i++) {
      const gi = dmap.get(ohlcDates[i]);
      if (gi != null && gi >= 0 && metricMap.has(gi)) {
        indices.push(gi); metricVals.push(metricMap.get(gi)!); priceVals.push(ohlc.adjCloses[i]);
      }
    }
    if (indices.length < 50) { return null; }
    dates = indices.map((i) => globalDates[i] || "");
    }
  }

  // Apply the frequency toggle (grid parity — Evaluate previously ignored
  // it and always ran on daily bars regardless of the D/W/M/W-D setting).
  const effEvalFreq = mode === "pair" ? "daily" : freqKey;
  if (effEvalFreq === "weekly" || effEvalFreq === "monthly") {
    const ds = resampleWeekly({ dates, closes: priceVals, adjCloses: priceVals }, effEvalFreq);
    if ((ds.closes as number[]).length < (effEvalFreq === "monthly" ? 24 : 52)) { return null; }
    const map = ds.dailyIndexMap as unknown as number[];
    metricVals = map.map((di) => metricVals[di]);
    indices = map.map((di) => indices[di]);
    priceVals = ds.closes as number[];
    dates = ds.dates as string[];
  } else if (mode !== "pair" && (frequency.endsWith("_on_daily") || frequency === "monthly_on_daily")) {
    const wk = weeklyDownsamplePrices(metricVals, dates, frequency === "monthly_on_daily" ? "monthly" : undefined);
    metricVals = expandWeeklyToDaily(wk.prices, wk.weekIndex, metricVals.length).map((w) => (Number.isNaN(w) ? metricVals[0] : w));
  }
  const zScores = standardizedSignal(metricVals, evalWindow, transform, evalFracDiffD);
  const doBreakout = evalSignalType === "breakout" || evalSignalType === "both";
  const doReversion = evalSignalType === "reversion" || evalSignalType === "both";
  const direction = evalSide === "long" ? "buy" : "sell";
  const buyIdx: number[] = [];
  const sellIdx: number[] = [];
  const lo = -Math.abs(evalThreshold);
  const hi = Math.abs(evalThreshold);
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
  const signalIndices = (direction === "buy" ? buyIdx : sellIdx).sort((a, b) => a - b);
  const result = evaluateSignals(priceVals, dates, signalIndices, evalSide, targetReturn, evalHold, undefined, "3M",
    effEvalFreq === "weekly" || effEvalFreq === "monthly" ? effEvalFreq : null); // horizons stay calendar time on weekly / monthly bars
  return { result: result, priceContext: {
    prices: priceVals,
    highs: priceVals.slice(),
    lows: priceVals.slice(),
    volumes: null,
    dates,
    globalIndices: indices.slice(),
    benchmarkPrices: null,
    mode: mode === "pair" ? "pair" : "single",
    pairLegA: mode === "pair" ? pairTickerA : undefined,
    pairLegB: mode === "pair" ? pairTickerB : undefined,
  } };
}
