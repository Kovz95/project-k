// Slow Stochastic's Evaluate (pages/SlowStochOptimizer.tsx, its Evaluate tab): one configuration's record on one
// series, signal by signal. The body moved here from the page's handleEvaluate as it stood; only its exits changed:
// where the page left the result empty and returned, this answers null. The page, and the connector's
// research_evaluate through the screens' worker (server/alerts/research.ts), call it.
import { getDates } from "@/lib/dataService";
import { priceVariantOf } from "@/lib/priceVariant";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { computeSlowStoch, kdCrossSignals, kThresholdSignals, kdCrossInZoneSignals } from "@/lib/slowStochSweep";
import { fetchTickerSeries, fetchPairSeries, fetchMetricSeries, loadSlowStochHourly, type SeriesData } from "@/lib/slowStochEngine";
import { closeOnlyBars } from "@/lib/signalSeries";
import { buildBacktestResult as evaluateSignals, type BacktestResult } from "@/lib/backtestResult";

/** The page's state an Evaluate reads. */
export interface SlowStochEvaluateInput {
  mode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; filteredTickers: { ticker: string }[];
  basketTickers: string[]; basketMode: string; baskets: any;
  inputSelection: any; dateRange: any; freqKey: any; hourlyRun: boolean; runMetric: any; stochCloseOnly: boolean;
  evalSignalKind: string; evalKLength: number; evalSmoothK: number; evalSmoothD: number; evalOBThr: number; evalOSThr: number; evalSide: "long" | "short";
  targetReturn: number; minHold: number;
}
/** What the page then shows: the record, and the series it was read on (the Hit Conditions panel reads it). */
export interface SlowStochEvaluateOutput {
  result: BacktestResult;
  priceContext: { prices: number[]; highs: number[]; lows: number[]; volumes: any; dates: string[]; globalIndices: number[]; benchmarkPrices: null; mode: "pair" | "single"; pairLegA?: string; pairLegB?: string };
}

export async function slowStochEvaluateRun(a: SlowStochEvaluateInput): Promise<SlowStochEvaluateOutput | null> {
  const { mode, pairTickerA, pairTickerB, selectedTicker, filteredTickers, basketTickers, basketMode, baskets, inputSelection, dateRange, freqKey, hourlyRun, runMetric, stochCloseOnly,
    evalSignalKind, evalKLength, evalSmoothK, evalSmoothD, evalOBThr, evalOSThr, evalSide, targetReturn, minHold } = a;
  const globalDates = await getDates();
  if (mode === "pair" && (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB)) return null;
  const evalTickerStr = mode === "pair" ? "__PAIR__" : mode === "single" ? selectedTicker : mode === "basket" ? (basketTickers[0] ?? "") : filteredTickers[0]?.ticker ?? "";
  if (!evalTickerStr && mode !== "basket") return null;

  let series: SeriesData | null = null;
  if (hourlyRun) {
    const sym = mode === "basket" ? (basketMode === "combined" ? "" : basketTickers[0] ?? "") : mode === "pair" ? "" : evalTickerStr;
    series = sym ? await loadSlowStochHourly(sym, dateRange, globalDates) : null;
  } else if (runMetric) {
    // Close-only stochastic on the metric, outcomes on price (series.priceCloses).
    const sym = mode === "basket" ? basketTickers[0] : evalTickerStr;
    series = sym ? await fetchMetricSeries(sym, runMetric, freqKey, globalDates, dateRange) : null;
  } else if (mode === "pair") {
    series = await fetchPairSeries(pairTickerA, pairTickerB, globalDates, dateRange);
  } else if (mode === "basket") {
    if (basketTickers.length === 0) return null;
    if (basketMode === "combined") {
      const bkt = buildBasketOhlc(basketTickers, baskets);
      const ohlc = await getBasketOhlc(bkt, dateRange);
      if (!ohlc || ohlc.closes.length < 252) return null;
      const dmap = new Map<string, number>();
      for (let i = 0; i < globalDates.length; i++) dmap.set(globalDates[i], i);
      series = {
        closes: ohlc.closes, highs: ohlc.highs, lows: ohlc.lows, volumes: ohlc.volumes,
        priceDates: ohlc.priceDates,
        globalIndices: ohlc.priceDates.map((d: string) => dmap.get(d) ?? -1),
      };
    } else {
      series = await fetchTickerSeries(basketTickers[0], freqKey, globalDates, dateRange, priceVariantOf(inputSelection));
    }
  } else {
    series = await fetchTickerSeries(evalTickerStr, freqKey, globalDates, dateRange, priceVariantOf(inputSelection));
  }
  if (!series) return null;
  if (stochCloseOnly && !series.priceCloses) series = closeOnlyBars(series); // Stochastic (close-only) on price

  const { closes, highs, lows, volumes, priceDates, globalIndices } = series;
  const { slowK, slowD } = computeSlowStoch(closes, highs, lows, evalKLength, evalSmoothK, evalSmoothD);
  const warmup = evalKLength + evalSmoothK + evalSmoothD + 20;
  const direction = evalSide === "long" ? "buy" : "sell";
  const signalIndices: number[] = [];
  if (evalSignalKind === "kd_cross") {
    const sigs = kdCrossSignals(slowK, slowD, warmup);
    for (const s of sigs) if (s.direction === direction) signalIndices.push(s.index);
  } else if (evalSignalKind === "k_threshold") {
    const sigs = kThresholdSignals(slowK, evalOBThr, evalOSThr, warmup);
    for (const s of sigs) if (s.direction === direction) signalIndices.push(s.index);
  } else if (evalSignalKind === "kd_cross_in_zone") {
    const sigs = kdCrossInZoneSignals(slowK, slowD, evalOBThr, evalOSThr, warmup);
    for (const s of sigs) if (s.direction === direction) signalIndices.push(s.index);
  }
  signalIndices.sort((a, b) => a - b);
  // Outcomes on PRICE: on a metric run the metric only decides when a signal fires.
  const px = series.priceCloses;
  const evalResult = evaluateSignals(px ?? closes, priceDates, signalIndices, evalSide, targetReturn, minHold, undefined, "3M",
    freqKey === "weekly" || freqKey === "monthly" ? freqKey : hourlyRun ? "hourly" : null); // horizons stay calendar time on weekly / monthly / hourly bars
  return { result: evalResult, priceContext: {
    prices: px ?? closes, highs: px ?? highs, lows: px ?? lows, volumes, dates: priceDates, globalIndices, benchmarkPrices: null,
    mode: mode === "pair" ? "pair" : "single",
    pairLegA: mode === "pair" ? pairTickerA : undefined,
    pairLegB: mode === "pair" ? pairTickerB : undefined,
  } };
}
