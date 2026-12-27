// HARSI's Evaluate (pages/HarsiOptimizer.tsx, its Evaluate tab): one configuration's record on one series, signal by
// signal. The body moved here from the page's handleEvaluate as it stood; only its exits changed: where the page
// left the result empty and returned, this answers null. The page, and the connector's research_evaluate through
// the screens' worker (server/alerts/research.ts), call it.
import { getDates } from "@/lib/dataService";
import { priceVariantOf } from "@/lib/priceVariant";
import { buildBasketOhlc as buildBasketOhlcFn, getBasketOhlc as getBasketOhlcFn } from "@/lib/basketOhlc";
import { detectRsiThresholdSignals, detectStochKDCross, detectHaFlip, detectComposite, loadHarsiTickerData, loadHarsiPairData, loadHarsiMetricData, loadHarsiHourlyData } from "@/lib/harsiEngine";
import { buildBacktestResult as evaluateSignals, type BacktestResult } from "@/lib/backtestResult";
const buildBasketOhlc = buildBasketOhlcFn as any;
const getBasketOhlc = getBasketOhlcFn as any;

/** The page's state an Evaluate reads. */
export interface HarsiEvaluateInput {
  runMode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; filteredByUniverse: { ticker: string }[];
  basketTickers: string[]; basketMode: string; baskets: any;
  inputSelection: any; dateRange: any; resampleMode: any; hourlyRun: boolean; runMetric: any;
  candleSmoothing: number; rsiSmoothed: any; stochFit: any;
  evalSignalKind: string; evalCandleLen: number; evalRsiLen: number; evalStochLen: number; evalSmoothK: number; evalSmoothD: number;
  evalObThreshold: number; evalOsThreshold: number; evalConfirmation: number; evalCompositeLookback: number; evalSide: string;
  targetReturn: number; minHold: number;
}
/** What the page then shows: the record, and the series it was read on (the Hit Conditions panel reads it). */
export interface HarsiEvaluateOutput {
  result: BacktestResult;
  priceContext: { prices: number[]; highs: number[]; lows: number[]; volumes: any; dates: string[]; globalIndices: number[]; benchmarkPrices: null; mode: "pair" | "single"; pairLegA?: string; pairLegB?: string };
}

export async function harsiEvaluateRun(a: HarsiEvaluateInput): Promise<HarsiEvaluateOutput | null> {
  const { runMode, pairTickerA, pairTickerB, selectedTicker, filteredByUniverse, basketTickers, basketMode, baskets, inputSelection, dateRange, resampleMode, hourlyRun, runMetric, candleSmoothing, rsiSmoothed, stochFit, evalSignalKind, evalCandleLen, evalRsiLen, evalStochLen, evalSmoothK, evalSmoothD, evalObThreshold, evalOsThreshold, evalConfirmation, evalCompositeLookback, evalSide, targetReturn, minHold } = a;
  // The page's two loaders (its own wrappers on lib/harsiEngine).
  function loadTickerData(ticker: string, freqMode: string, dates: string[], dr: any) {
    return loadHarsiTickerData(ticker, freqMode, dates, dr, priceVariantOf(inputSelection));
  }
  function loadPairData(tickerA: string, tickerB: string, dates: string[], dr: any) {
    return loadHarsiPairData(tickerA, tickerB, dates, dr);
  }
  const dates = await getDates();
  let data: any;
  if (hourlyRun) {
    const sym = runMode === "basket" ? (basketMode === "combined" ? "" : basketTickers[0] ?? "") : runMode === "single" ? selectedTicker : runMode === "pair" ? "" : filteredByUniverse[0]?.ticker ?? "";
    data = sym ? await loadHarsiHourlyData(sym, dates, dateRange) : null;
  } else if (runMetric) {
    // HA-RSI on the metric, outcomes on price (data.priceCloses).
    const sym = runMode === "basket" ? basketTickers[0] : runMode === "single" ? selectedTicker : filteredByUniverse[0]?.ticker ?? "";
    data = sym ? await loadHarsiMetricData(sym, runMetric, resampleMode, dates, dateRange) : null;
  } else if (runMode === "pair") {
    if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) {
      return null;
    }
    data = await loadPairData(pairTickerA, pairTickerB, dates, dateRange);
  } else if (runMode === "basket") {
    if (basketTickers.length === 0) {
      return null;
    }
    if (basketMode === "combined") {
      const basket = buildBasketOhlc(basketTickers, baskets);
      const bar = await getBasketOhlc(basket, dateRange);
      if (!bar || bar.closes.length < 252) {
        return null;
      }
      const dateMap = new Map<string, number>();
      for (let i = 0; i < dates.length; i++) dateMap.set(dates[i], i);
      data = {
        closes: bar.closes,
        highs: bar.highs,
        lows: bar.lows,
        volumes: bar.volumes,
        priceDates: bar.priceDates,
        globalIndices: bar.priceDates.map((d: string) => dateMap.get(d) ?? -1),
      };
    } else {
      const t0 = basketTickers[0];
      data = await loadTickerData(t0, resampleMode, dates, dateRange);
    }
  } else {
    const sym =
      runMode === "single" ? selectedTicker : filteredByUniverse[0]?.ticker ?? "";
    if (!sym) return null;
    data = await loadTickerData(sym, resampleMode, dates, dateRange);
  }
  if (!data) {
    return null;
  }

  // Compute HARSI indicators through the engine's door.
  const { harsiCompute } = await import("@/lib/engine/charts");
  const indicators = harsiCompute(data.closes, data.highs, data.lows, {
    candleLength: evalCandleLen,
    candleSmoothing,
    rsiLength: evalRsiLen,
    rsiSmoothed,
    stochLength: evalStochLen,
    smoothK: evalSmoothK,
    smoothD: evalSmoothD,
    stochFit,
  });

  const warmup = Math.max(evalCandleLen, evalRsiLen, evalStochLen) + 30;
  const evalDir = evalSide === "long" ? "buy" : "sell";
  let signals: { index: number; direction: string }[] = [];

  if (evalSignalKind === "rsi_threshold") {
    signals = detectRsiThresholdSignals(
      indicators.rsi,
      evalObThreshold,
      evalOsThreshold,
      warmup
    );
  } else if (evalSignalKind === "stoch_kd_cross") {
    signals = detectStochKDCross(
      indicators.stochK,
      indicators.stochD,
      evalObThreshold,
      evalOsThreshold,
      warmup
    );
  } else if (evalSignalKind === "ha_flip") {
    signals = detectHaFlip(indicators.haClose, indicators.haOpen, evalConfirmation, warmup);
  } else if (evalSignalKind === "composite") {
    signals = detectComposite(
      indicators.rsi,
      indicators.stochK,
      indicators.stochD,
      evalObThreshold,
      evalOsThreshold,
      evalCompositeLookback,
      warmup
    );
  }

  const filteredIndices = signals
    .filter((s) => s.direction === evalDir)
    .map((s) => s.index)
    .sort((a, b) => a - b);

  // Outcomes on PRICE: on a metric run the metric only decides when a signal fires.
  const px: number[] | undefined = data.priceCloses;
  const evalRes = (evaluateSignals as any)(
    px ?? data.closes,
    data.priceDates,
    filteredIndices,
    evalSide,
    targetReturn,
    minHold,
    null,
    "3M",
    resampleMode === "weekly" || resampleMode === "monthly" ? resampleMode : hourlyRun ? "hourly" : null // horizons stay calendar time on weekly / monthly / hourly bars
  );
  return { result: evalRes, priceContext: {
    prices: px ?? data.closes,
    highs: px ?? data.highs,
    lows: px ?? data.lows,
    volumes: data.volumes,
    dates: data.priceDates,
    globalIndices: data.globalIndices,
    benchmarkPrices: null,
    mode: runMode === "pair" ? "pair" : "single",
    pairLegA: runMode === "pair" ? pairTickerA : undefined,
    pairLegB: runMode === "pair" ? pairTickerB : undefined,
  } };
}
