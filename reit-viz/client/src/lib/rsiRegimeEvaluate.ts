// RSI Regime's Evaluate (pages/RSIRegimeOptimizer.tsx, its Evaluate tab): one configuration's record on one series,
// signal by signal. The body moved here from the page's handleEvaluate as it stood; only its exits changed: where the
// page left the result empty and returned, this answers null. The page, and the connector's research_evaluate
// through the screens' worker (server/alerts/research.ts), call it.
import { getDates } from "@/lib/dataService";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { filterByDateRange } from "@/lib/optimizerInputSeries";
import { buildBasketOhlc as buildBasketOhlcFn } from "@/lib/basketOhlc";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { weeklyDownsample as resampleWeekly, weeklyDownsamplePrices } from "@/lib/weeklyDownsample";
import { isMetricInput, loadSignalSeries } from "@/lib/signalSeries";
import { computeRSI, classifyRSIZone, rsiWarmup } from "@/lib/rsiRegimeSweep";
import { getBasketOhlc, fetchWorkbookSeriesForTicker } from "@/lib/rsiRegimeEngine";
import { buildBacktestResult as evaluateSignals, type BacktestResult } from "@/lib/backtestResult";
const buildBasketOhlc = buildBasketOhlcFn as any;

/** The page's state an Evaluate reads. */
export interface RsiEvaluateInput {
  runMode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; filteredByUniverse: { ticker: string }[];
  basketTickers: string[]; basketMode: string; baskets: any;
  inputSelection: any; dateRange: any; frequency: string;
  evalSignalMode: string; evalRsiPeriod: number; evalOsLevel: number; evalObLevel: number; evalSide: "long" | "short";
  targetReturn: number; minHold: number;
}
/** What the page then shows: the record, and the series it was read on (the Hit Conditions panel reads it). */
export interface RsiEvaluateOutput {
  result: BacktestResult;
  priceContext: { prices: number[]; highs: number[]; lows: number[]; volumes: null; dates: string[]; globalIndices: number[]; benchmarkPrices: null; mode: "pair" | "single"; pairLegA?: string; pairLegB?: string };
}

export async function rsiEvaluateRun(a: RsiEvaluateInput): Promise<RsiEvaluateOutput | null> {
  const { runMode, pairTickerA, pairTickerB, selectedTicker, filteredByUniverse, basketTickers, basketMode, baskets, inputSelection, dateRange, frequency,
    evalSignalMode, evalRsiPeriod, evalOsLevel, evalObLevel, evalSide, targetReturn, minHold } = a;
  const dates = await getDates();
  let prices: number[], globalIndices: number[];
  // Metric runs (docs/metric-expansion-plan.md M5): `prices` hold the metric the RSI is
  // computed on, `outcome` the traded price on the same bars. Null = price run.
  let outcome = null as number[] | null;
  const loadSplit = async (sym: string, dateMap: Map<string, number>): Promise<boolean> => {
    const ss = await loadSignalSeries(sym, inputSelection, { dateRange, minBars: 252 });
    if (!ss) return false;
    const out: number[] = [];
    for (let c = 0; c < ss.dates.length; c++) {
      const idx = dateMap.get(ss.dates[c]);
      if (idx != null && idx >= 0) {
        globalIndices.push(idx);
        prices.push(ss.signal[c]);
        out.push(ss.price[c]);
      }
    }
    outcome = out;
    return true;
  };

  if (runMode === "pair") {
    if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) return null;
    const ratio = await getYahooPairsRatio(pairTickerA, pairTickerB, dates);
    if (!ratio || ratio.indices.length < 252) return null;
    const filteredIdx: number[] = [];
    const filteredPrices: number[] = [];
    for (let c = 0; c < ratio.indices.length; c++) {
      const d = dates[ratio.indices[c]] || "";
      if (d >= dateRange.start && d <= dateRange.end) {
        filteredIdx.push(ratio.indices[c]);
        filteredPrices.push(ratio.prices[c]);
      }
    }
    if (filteredIdx.length < 252) return null;
    globalIndices = filteredIdx;
    prices = filteredPrices;
  } else if (runMode === "basket") {
    if (basketTickers.length === 0) {
      return null;
    }
    if (basketMode === "combined") {
      const basket = buildBasketOhlc(basketTickers, baskets);
      const bar = await getBasketOhlc(basket, dateRange);
      if (!bar || (bar as any).closes.length < 252) {
        return null;
      }
      const dateMap = new Map<string, number>();
      for (let c = 0; c < dates.length; c++) dateMap.set(dates[c], c);
      globalIndices = [];
      prices = [];
      for (let c = 0; c < (bar as any).priceDates.length; c++) {
        const idx = dateMap.get((bar as any).priceDates[c]) ?? -1;
        if (idx >= 0) {
          globalIndices.push(idx);
          prices.push((bar as any).closes[c]);
        }
      }
      if (globalIndices.length < 252) {
        return null;
      }
    } else {
      const t0 = basketTickers[0];
      if (!t0) {
        return null;
      }
      const dateMap = new Map<string, number>();
      for (let l = 0; l < dates.length; l++) dateMap.set(dates[l], l);
      globalIndices = [];
      prices = [];
      if (isMetricInput(inputSelection)) {
        if (!(await loadSplit(t0, dateMap))) {
          return null;
        }
      } else if (inputSelection.kind === "workbook") {
        const series = await fetchWorkbookSeriesForTicker(t0, inputSelection, { dateRange });
        if (!series || (series as any).closes.length < 252) {
          return null;
        }
        for (let c = 0; c < (series as any).closes.length; c++) {
          const idx = dateMap.get((series as any).priceDates[c] ?? "");
          if (idx != null && idx >= 0) {
            globalIndices.push(idx);
            prices.push((series as any).closes[c]);
          }
        }
      } else {
        const raw = withPriceVariant(await (fetchTickerOHLCV as any)(t0), priceVariantOf(inputSelection));
        if (!raw || (raw as any).adjCloses.length < 252) {
          return null;
        }
        const filtered = (filterByDateRange as any)(raw, dateRange);
        if (!filtered || filtered.adjCloses.length < 252) {
          return null;
        }
        const filteredDates = filtered.dates.slice(0, filtered.adjCloses.length);
        for (let p = 0; p < filtered.adjCloses.length; p++) {
          const idx = dateMap.get(filteredDates[p]);
          if (idx != null && idx >= 0) {
            globalIndices.push(idx);
            prices.push(filtered.adjCloses[p]);
          }
        }
      }
      if (globalIndices.length < 252) {
        return null;
      }
    }
  } else {
    const tickerSym =
      runMode === "single" ? selectedTicker : filteredByUniverse[0]?.ticker ?? "";
    if (!tickerSym) return null;
    const dateMap = new Map<string, number>();
    for (let l = 0; l < dates.length; l++) dateMap.set(dates[l], l);
    globalIndices = [];
    prices = [];
    if (isMetricInput(inputSelection)) {
      if (!(await loadSplit(tickerSym, dateMap))) return null;
    } else if (inputSelection.kind === "workbook") {
      const series = await fetchWorkbookSeriesForTicker(tickerSym, inputSelection, {
        dateRange,
      });
      if (!series || (series as any).closes.length < 252) return null;
      for (let c = 0; c < (series as any).closes.length; c++) {
        const idx = dateMap.get((series as any).priceDates[c] ?? "");
        if (idx != null && idx >= 0) {
          globalIndices.push(idx);
          prices.push((series as any).closes[c]);
        }
      }
    } else {
      const raw = withPriceVariant(await (fetchTickerOHLCV as any)(tickerSym), priceVariantOf(inputSelection));
      if (!raw || (raw as any).adjCloses.length < 252) return null;
      const filtered = (filterByDateRange as any)(raw, dateRange);
      if (!filtered || filtered.adjCloses.length < 252) return null;
      const filteredDates = filtered.dates.slice(0, filtered.adjCloses.length);
      for (let p = 0; p < filtered.adjCloses.length; p++) {
        const idx = dateMap.get(filteredDates[p]);
        if (idx != null && idx >= 0) {
          globalIndices.push(idx);
          prices.push(filtered.adjCloses[p]);
        }
      }
    }
    if (globalIndices.length < 252) return null;
  }

  // Apply the frequency toggle (grid parity — Evaluate previously ignored
  // it and always ran daily). Weekly/monthly resample the series; W/D
  // computes weekly RSI projected back onto daily bars.
  const evalFreq = runMode === "pair" ? "daily" : (frequency as string);
  const dailyDates = globalIndices.map((idx) => dates[idx] || "");
  if (evalFreq === "weekly" || evalFreq === "monthly") {
    const ds = (resampleWeekly as any)(
      { dates: dailyDates, closes: prices, adjCloses: prices },
      evalFreq
    ) as any;
    if ((ds.closes as number[]).length < (evalFreq === "monthly" ? 24 : 52)) {
      return null;
    }
    const remapped = (ds.dailyIndexMap as number[]).map((di) => globalIndices[di]);
    prices = ds.closes as number[];
    globalIndices = remapped;
    // Same index map for the traded price (step-held metric, last bar of each period).
    const oc: number[] | null = outcome;
    if (oc) outcome = (ds.dailyIndexMap as number[]).map((di) => oc[di]);
  }
  const tickerDates = globalIndices.map((idx) => dates[idx] || "");
  let rsiValues: (number | null)[];
  if (evalFreq.endsWith("_on_daily")) {
    const wk = weeklyDownsamplePrices(prices, dailyDates, evalFreq === "monthly_on_daily" ? "monthly" : undefined);
    const wRsi = computeRSI(wk.prices, evalRsiPeriod);
    rsiValues = ((resampleWeekly as any).expandWeeklyToDaily(
      wRsi.map((v: number | null) => (v === null ? NaN : v)),
      wk.weekIndex,
      prices.length
    ) as number[]).map((v) => (Number.isNaN(v) ? null : v));
  } else {
    rsiValues = computeRSI(prices, evalRsiPeriod);
  }
  const signalIndices: number[] = [];
  const isTransition =
    evalSignalMode === "enter_oversold" ||
    evalSignalMode === "exit_oversold" ||
    evalSignalMode === "enter_overbought" ||
    evalSignalMode === "exit_overbought";
  const evalCoarse = evalFreq === "weekly" || evalFreq === "monthly" ? evalFreq : null;
  const startIdx = rsiWarmup(evalRsiPeriod, evalFreq, evalCoarse ?? "daily");

  if (isTransition) {
    for (let d = startIdx + 1; d < prices.length; d++) {
      if (rsiValues[d] === null || rsiValues[d - 1] === null) continue;
      const cur = rsiValues[d]!;
      const prev = rsiValues[d - 1]!;
      const fired: string[] = [];
      if (cur <= evalOsLevel && prev > evalOsLevel) fired.push("enter_oversold");
      if (cur > evalOsLevel && prev <= evalOsLevel) fired.push("exit_oversold");
      if (cur >= evalObLevel && prev < evalObLevel) fired.push("enter_overbought");
      if (cur < evalObLevel && prev >= evalObLevel) fired.push("exit_overbought");
      if (fired.includes(evalSignalMode)) signalIndices.push(d);
    }
  } else {
    let prevZone: string | null = null;
    for (let d = startIdx; d < prices.length; d++) {
      if (rsiValues[d] === null) continue;
      const zone = classifyRSIZone(rsiValues[d]!, evalOsLevel, evalObLevel);
      if (prevZone === null) {
        prevZone = zone;
        continue;
      }
      if (zone !== prevZone && zone === evalSignalMode) signalIndices.push(d);
      prevZone = zone;
    }
  }

  signalIndices.sort((a, b) => a - b);
  // Outcomes on PRICE: the metric only decides when a signal fires.
  const tradePrices: number[] = outcome ?? prices;
  const evalRes = evaluateSignals(
    tradePrices,
    tickerDates,
    signalIndices,
    evalSide,
    targetReturn,
    minHold,
    undefined,
    "3M",
    evalCoarse // horizons stay calendar time on weekly / monthly bars
  );
  return {
    result: evalRes,
    priceContext: {
      prices: tradePrices,
      highs: tradePrices.slice(),
      lows: tradePrices.slice(),
      volumes: null,
      dates: tickerDates,
      globalIndices: globalIndices.slice(),
      benchmarkPrices: null,
      mode: runMode === "pair" ? "pair" : "single",
      pairLegA: runMode === "pair" ? pairTickerA : undefined,
      pairLegB: runMode === "pair" ? pairTickerB : undefined,
    },
  };
}
