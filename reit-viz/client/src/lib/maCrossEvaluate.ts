// MA Cross's Evaluate (pages/MACrossoverOptimizer.tsx, its Evaluate tab): one configuration's record on one series,
// signal by signal. The body moved here from the page's runEvaluate as it stood; only its exits changed: where the
// page left the result empty and returned, this answers null. (The page's check that the input series hadn't
// switched while it ran sat before the record was built; it now reads the answer and drops it, which shows the
// same.) The page, and the connector's research_evaluate through the screens' worker (server/alerts/research.ts),
// call it.
import { getDates, getGroupMedianByIndex } from "@/lib/dataService";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { FAMILY_SIGNALS, SLOPE_SIGNAL_META, detectSlopeCurvatureSignals, applyIndicator, indicatorBurn, legSlowMaType, computeMA, legBurnIn, tripleStateAt, type IndicatorSpec, type ComboLeg } from "@/lib/maSweep";
import { dateRangeBounds, isoWeekKey, weeklyHighLow, weeklyClose, fetchTickerPriceData } from "@/lib/maCrossEngine";
import { buildBacktestResult, type BacktestResult } from "@/lib/backtestResult";

/** The page's state an Evaluate reads. */
export interface MaCrossEvaluateInput {
  mode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; tickers: any[];
  basketTickers: string[]; basketMode: string; baskets: any;
  inputSelection: any; dateRange: any; frequency: any; returnBasis: any; peerLevel: any;
  signalType: any; maType: any; evalSlowMaType: any; evalFastPeriod: number; evalSlowPeriod: number; evalMidPeriod: number; evalWithPrice: boolean;
  legA: ComboLeg; legB: ComboLeg; signalFamily: any; slopeLookback: number; indicatorSource: any; indicatorSourcePeriod: number;
  framaFC: number; framaSC: number; t3Vf: number; almaOffset: number; almaSigma: number;
  evalSide: "long" | "short"; targetReturn: number; minHold: number;
}
/** What the page then shows: the record, and the series it was read on (the Hit Conditions panel reads it). */
export interface MaCrossEvaluateOutput {
  result: BacktestResult;
  priceContext: { prices: number[]; highs: number[]; lows: number[]; volumes: number[] | null; dates: string[]; globalIndices: number[]; benchmarkPrices: number[] | null; mode: "pair" | "single"; pairLegA?: string; pairLegB?: string };
}

export async function maCrossEvaluateRun(a: MaCrossEvaluateInput): Promise<MaCrossEvaluateOutput | null> {
  const { mode, pairTickerA, pairTickerB, selectedTicker, tickers, basketTickers, basketMode, baskets, inputSelection, dateRange, frequency, returnBasis, peerLevel, signalType, maType, evalSlowMaType, evalFastPeriod, evalSlowPeriod, evalMidPeriod, evalWithPrice, legA, legB, signalFamily, slopeLookback, indicatorSource, indicatorSourcePeriod, framaFC, framaSC, t3Vf, almaOffset, almaSigma, evalSide, targetReturn, minHold } = a;
  const dates = await getDates();
  let closes: number[], highs: number[], lows: number[];
  let volumes: number[] | null = null;
  let priceDates: string[];
  let baseTicker = "";
  let globalIndices: number[];
  // Metric input (M5): traded price aligned with `closes` (the metric = the signal).
  let px: number[] | null = null;
  if (mode === "pair") {
    if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) {
      return null;
    }
    const ratio = await getYahooPairsRatio(pairTickerA, pairTickerB, dates);
    if (!ratio || ratio.indices.length < 252) {
      return null;
    }
    const ratioDates = ratio.indices.map((z) => dates[z] ?? "");
    const slice = dateRangeBounds(ratioDates, dateRange);
    const keptIdx = slice ? ratio.indices.slice(slice.start, slice.end + 1) : [];
    const keptPrices = slice ? ratio.prices.slice(slice.start, slice.end + 1) : [];
    if (keptIdx.length < 252) {
      return null;
    }
    closes = keptPrices;
    priceDates = keptIdx.map((z) => dates[z] ?? "");
    highs = closes.slice();
    lows = closes.slice();
    baseTicker = pairTickerA;
    globalIndices = keptIdx.slice();
  } else if (mode === "basket") {
    if (basketTickers.length === 0) {
      return null;
    }
    if (basketMode === "combined") {
      const def = buildBasketOhlc(basketTickers, baskets);
      const data = await getBasketOhlc(def, dateRange);
      if (!data || data.closes.length < 252) {
        return null;
      }
      closes = data.closes;
      priceDates = data.priceDates;
      highs = data.highs;
      lows = data.lows;
      volumes = data.volumes;
      baseTicker = basketTickers[0];
      const idxMap = new Map<string, number>();
      for (let a = 0; a < dates.length; a++) idxMap.set(dates[a], a);
      globalIndices = data.priceDates.map((d) => idxMap.get(d) ?? -1);
    } else {
      const first = basketTickers[0];
      const data = await fetchTickerPriceData(first, dates, dateRange, inputSelection);
      if (!data || data.closes.length < 252) {
        return null;
      }
      closes = data.closes;
      priceDates = data.priceDates;
      highs = data.highs;
      lows = data.lows;
      volumes = data.volumes;
      px = data.priceCloses ?? null;
      baseTicker = first;
      const idxMap = new Map<string, number>();
      for (let a = 0; a < dates.length; a++) idxMap.set(dates[a], a);
      globalIndices = data.priceDates.map((d) => idxMap.get(d) ?? -1);
    }
  } else {
    const sym = mode === "single" ? selectedTicker : tickers[0]?.ticker ?? "";
    if (!sym) {
      return null;
    }
    const data = await fetchTickerPriceData(sym, dates, dateRange, inputSelection);
    if (!data || data.closes.length < 252) {
      return null;
    }
    closes = data.closes;
    priceDates = data.priceDates;
    highs = data.highs;
    lows = data.lows;
    volumes = data.volumes;
    px = data.priceCloses ?? null;
    baseTicker = sym;
    const idxMap = new Map<string, number>();
    for (let a = 0; a < dates.length; a++) idxMap.set(dates[a], a);
    globalIndices = data.priceDates.map((d) => idxMap.get(d) ?? -1);
  }

  let workClose: number[],
    workHigh: number[],
    workLow: number[],
    workVol: number[] | null = null,
    workDates: string[],
    workGlobal: number[];
  let wodWeekly: any = null;
  let wodHighLow: any = null;
  let workPx: number[] | null = px;
  if (frequency === "weekly" || frequency === "monthly") {
    const wc = weeklyClose(closes, priceDates, frequency);
    if (px) { const p0 = px; workPx = wc.weekIndex.map((r) => p0[r]); }
    const whl = weeklyHighLow(highs, lows, priceDates, frequency);
    if (wc.prices.length < (frequency === "monthly" ? 24 : 60)) {
      return null;
    }
    workClose = wc.prices;
    workHigh = whl.highs;
    workLow = whl.lows;
    workDates = wc.weekIndex.map((r) => priceDates[r] ?? "");
    workGlobal = wc.weekIndex.map((r) => globalIndices[r] ?? -1);
    if (volumes) {
      const wv = new Array(wc.weekIndex.length);
      let prevIdx = -1;
      for (let a = 0; a < wc.weekIndex.length; a++) {
        const wi = wc.weekIndex[a];
        let acc = 0;
        for (let c = prevIdx + 1; c <= wi; c++) acc += volumes[c] || 0;
        wv[a] = acc;
        prevIdx = wi;
      }
      workVol = wv;
    }
  } else if (frequency.endsWith("_on_daily")) {
    const wodMode = frequency === "monthly_on_daily" ? "monthly" : undefined;
    wodWeekly = weeklyClose(closes, priceDates, wodMode);
    wodHighLow = weeklyHighLow(highs, lows, priceDates, wodMode);
    if (wodWeekly.prices.length < (wodMode ? 24 : 60)) {
      return null;
    }
    workClose = closes;
    workHigh = highs;
    workLow = lows;
    workVol = volumes;
    workDates = priceDates;
    workGlobal = globalIndices;
  } else {
    workClose = closes;
    workHigh = highs;
    workLow = lows;
    workVol = volumes;
    workDates = priceDates;
    workGlobal = globalIndices;
  }

  const maForWork = (type: string, period: number): (number | null)[] => {
    if (frequency.endsWith("_on_daily") && wodWeekly) {
      const weeklyMa = computeMA(wodWeekly.prices, period, type, {
        highs: wodHighLow?.highs,
        lows: wodHighLow?.lows,
        framaFC,
        framaSC,
        t3VolumeFactor: t3Vf,
        almaOffset,
        almaSigma,
      });
      const projected: (number | null)[] = new Array(workClose.length).fill(null);
      const wi = wodWeekly.weekIndex;
      let k = -1;
      for (let a = 0; a < workClose.length; a++) {
        while (k + 1 < wi.length && wi[k + 1] <= a) k++;
        if (k >= 0 && weeklyMa[k] !== null) projected[a] = weeklyMa[k];
      }
      return projected;
    }
    return computeMA(workClose, period, type, {
      highs: workHigh,
      lows: workLow,
      framaFC,
      framaSC,
      t3VolumeFactor: t3Vf,
      almaOffset,
      almaSigma,
    });
  };
  const legState = (leg: ComboLeg): (boolean | null)[] => {
    const out: (boolean | null)[] = new Array(workClose.length).fill(null);
    const fastMA = maForWork(leg.maType, leg.fastPeriod);
    if (leg.kind === "price_cross")
      for (let i = 0; i < workClose.length; i++) {
        if (fastMA[i] === null) continue;
        const above = workClose[i] > (fastMA[i] as number);
        out[i] = leg.polarity === "above" ? above : !above;
      }
    else {
      const slowMA = maForWork(legSlowMaType(leg), leg.slowPeriod);
      for (let i = 0; i < workClose.length; i++) {
        if (fastMA[i] === null || slowMA[i] === null) continue;
        const above = (fastMA[i] as number) > (slowMA[i] as number);
        out[i] = leg.polarity === "above" ? above : !above;
      }
    }
    return out;
  };

  const signalIndices: number[] = [];
  const wantLong = evalSide === "long";
  if (signalType === "crossover") {
    const fastMA = maForWork(maType, evalFastPeriod);
    const slowMA = maForWork(evalSlowMaType, evalSlowPeriod);
    const start = evalSlowPeriod + 5;
    let prevAbove: boolean | null = null;
    for (let i = start; i < workClose.length; i++) {
      if (fastMA[i] === null || slowMA[i] === null) continue;
      const above = (fastMA[i] as number) > (slowMA[i] as number);
      if (prevAbove !== null && above !== prevAbove && ((wantLong && above) || (!wantLong && !above))) signalIndices.push(i);
      prevAbove = above;
    }
  } else if (signalType === "price_cross") {
    const maArr = maForWork(maType, evalFastPeriod);
    const start = evalFastPeriod + 5;
    let prevAbove: boolean | null = null;
    for (let i = start; i < workClose.length; i++) {
      if (maArr[i] === null) continue;
      const above = workClose[i] > (maArr[i] as number);
      if (prevAbove !== null && above !== prevAbove && ((wantLong && above) || (!wantLong && !above))) signalIndices.push(i);
      prevAbove = above;
    }
  } else if (signalType === "triple_price" || signalType === "ma_stack") {
    // Same state machine as the Optimize sweep (lib/maSweep tripleStateAt):
    // an entry is the state TURNING bullish (long) / bearish (short).
    const A = maForWork(maType, evalFastPeriod);
    const B = maForWork(maType, evalMidPeriod);
    const C = maForWork(maType, evalSlowPeriod);
    const start = Math.max(evalFastPeriod, evalMidPeriod, evalSlowPeriod) + 5;
    let prev: number | null = null;
    for (let i = start; i < workClose.length; i++) {
      const st = tripleStateAt(signalType, evalWithPrice, workClose[i], A[i], B[i], C[i]);
      if (st === null) continue;
      if (prev !== null && st !== prev && ((wantLong && st === 1) || (!wantLong && st === -1))) signalIndices.push(i);
      prev = st;
    }
  } else if (signalType === "combo") {
    const aState = legState(legA);
    const bState = legState(legB);
    const start = Math.max(legBurnIn(legA), legBurnIn(legB)) + 5;
    let prevOn: boolean | null = null;
    for (let i = start; i < workClose.length; i++) {
      const a = aState[i];
      const b = bState[i];
      if (a === null || b === null) continue;
      const on = a && b;
      if (prevOn !== null && on !== prevOn && ((wantLong && on) || (!wantLong && !on))) signalIndices.push(i);
      prevOn = on;
    }
  } else if (signalType === "slope_curvature") {
    const maArr = maForWork(maType, evalFastPeriod);
    const start = evalFastPeriod + 5;
    const famSignals = FAMILY_SIGNALS[signalFamily];
    const detected = detectSlopeCurvatureSignals(workClose, maArr, slopeLookback, famSignals, start);
    const dir = wantLong ? "buy" : "sell";
    const seen = new Set<number>();
    for (const sig of famSignals)
      if (SLOPE_SIGNAL_META[sig].direction === dir)
        for (const idx of detected[sig]) if (!seen.has(idx)) (seen.add(idx), signalIndices.push(idx));
  } else {
    const spec: IndicatorSpec = { kind: indicatorSource, period: indicatorSourcePeriod };
    const indSeries = applyIndicator(workClose, spec);
    const wodInd = frequency.endsWith("_on_daily") && wodWeekly ? applyIndicator(wodWeekly.prices, spec) : null;
    const indMA = (() => {
      if (frequency.endsWith("_on_daily") && wodWeekly && wodInd) {
        const weeklyMa = computeMA(wodInd, evalFastPeriod, maType, {
          framaFC,
          framaSC,
          t3VolumeFactor: t3Vf,
          almaOffset,
          almaSigma,
        });
        const projected: (number | null)[] = new Array(workClose.length).fill(null);
        const wi = wodWeekly.weekIndex;
        let k = -1;
        for (let a = 0; a < workClose.length; a++) {
          while (k + 1 < wi.length && wi[k + 1] <= a) k++;
          if (k >= 0 && weeklyMa[k] !== null) projected[a] = weeklyMa[k];
        }
        return projected;
      }
      return computeMA(indSeries, evalFastPeriod, maType, {
        framaFC,
        framaSC,
        t3VolumeFactor: t3Vf,
        almaOffset,
        almaSigma,
      });
    })();
    const start = evalFastPeriod + indicatorBurn(spec) + 5;
    const famSignals = FAMILY_SIGNALS[signalFamily];
    const detected = detectSlopeCurvatureSignals(indSeries, indMA, slopeLookback, famSignals, start, "change");
    const dir = wantLong ? "buy" : "sell";
    const seen = new Set<number>();
    for (const sig of famSignals)
      if (SLOPE_SIGNAL_META[sig].direction === dir)
        for (const idx of detected[sig]) if (!seen.has(idx)) (seen.add(idx), signalIndices.push(idx));
  }
  signalIndices.sort((a, b) => a - b);

  let benchmark: number[] | null = null;
  if (returnBasis === "relative" && baseTicker && mode !== "pair") {
    const meta = tickers.find((t) => t.ticker === baseTicker);
    const peerVal = meta ? meta[peerLevel] : "";
    if (peerVal && peerVal.trim() !== "")
      try {
        const peerSeries = await getGroupMedianByIndex(peerLevel, peerVal, baseTicker, "median");
        const aligned = globalIndices.map((z) => {
          if (z < 0) return NaN;
          const v = peerSeries[z];
          return Number.isFinite(v) ? v : NaN;
        });
        let carry = NaN;
        for (let z = 0; z < aligned.length; z++) if (Number.isFinite(aligned[z])) carry = aligned[z];
          else aligned[z] = carry;
        if (frequency === "weekly") {
          const wk: number[] = [];
          let cur = "";
          let last = NaN;
          let started = false;
          for (let a = 0; a < aligned.length; a++) {
            const key = isoWeekKey(priceDates[a]);
            if (key !== cur) {
              if (started) wk.push(last);
              cur = key;
              started = true;
            }
            if (Number.isFinite(aligned[a])) last = aligned[a];
          }
          if (started) wk.push(last);
          benchmark = wk;
        } else benchmark = aligned;
      } catch {
        benchmark = null;
      }
  }

  const result = buildBacktestResult(
    // Signal on the metric, outcomes on price (M5); price runs: workClose as before.
    workPx ?? workClose,
    workDates,
    signalIndices,
    evalSide,
    targetReturn,
    minHold,
    benchmark ?? undefined,
    "3M",
    frequency === "weekly" || frequency === "monthly" ? frequency : null // horizons stay calendar time on weekly / monthly bars
  );
  return { result: result, priceContext: {
    prices: workPx ?? workClose,
    highs: workHigh,
    lows: workLow,
    volumes: workVol,
    dates: workDates,
    globalIndices: workGlobal,
    benchmarkPrices: benchmark,
    mode: mode === "pair" ? "pair" : "single",
    pairLegA: mode === "pair" ? pairTickerA : undefined,
    pairLegB: mode === "pair" ? pairTickerB : undefined,
  } };
}
