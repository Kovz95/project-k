// Oscillators' Evaluate (pages/Oscillators.tsx, its Evaluate tab): one Stochastic or EWO configuration's record on
// one series, signal by signal. The body moved here from the page's runEvaluate as it stood; only its exits changed:
// where the page left the result empty and returned, this answers null, and where it wrote a note first, the note.
// The page's per-name loader moved with it. The page, and the connector's research_evaluate through the screens'
// worker (server/alerts/research.ts), call both.
import { getDates } from "@/lib/dataService";
import { stochOscillator, detectSignals, computeForwardProfileOsc, summarizeSignalsOsc } from "@/lib/oscillatorMath";
import { fetchOscTickerData } from "@/lib/oscillatorsEngine";
import { loadHourlyOhlc } from "@/lib/hourlyBars";
import { weeklyDownsample, weeklyDownsamplePrices, expandWeeklyToDaily } from "@/lib/weeklyDownsample";
import { buildBacktestResult, type BacktestResult } from "@/lib/backtestResult";

// The page's own short names for these (pages/Oscillators.tsx).
const at = stochOscillator as any;
const Ft = detectSignals as any;
const Kt = computeForwardProfileOsc as any;
const wo = summarizeSignalsOsc as any;
const hr = buildBacktestResult as any;
const xo = getDates;
const mo = weeklyDownsample as any;
const qe = (closes: number[], dates: string[], mode?: string) => (weeklyDownsamplePrices as any)(closes, dates, mode);
const Vt = (arr: any[], weekIndex: number[], n: number) => (expandWeeklyToDaily as any)(arr, weekIndex, n);

/** One name's bars as the page loads them: daily (a pair, a basket or a metric too), or its hourly bars on an hourly run. */
export async function oscFetchTickerData(ticker: string, allDates: string[], a: { hourlyRun: boolean; pairTickerA: string; pairTickerB: string; dateRange: any; runMetric: any }) {
  const { hourlyRun, pairTickerA, pairTickerB, dateRange, runMetric } = a;
  if (!hourlyRun) return fetchOscTickerData(ticker, allDates, { pairTickerA, pairTickerB, dateRange, metric: runMetric });
  // Hourly path: the name's adjusted 60-minute bars, labelled "YYYY-MM-DD HH:MM" (single names, price).
  if (ticker.startsWith("__PAIR__") || ticker.startsWith("BASKET:") || runMetric) return null;
  const h = await loadHourlyOhlc(ticker, dateRange);
  if (!h || h.closes.length < 700) return null;
  const gmap = new Map(allDates.map((d, i) => [d, i] as const));
  return { closes: h.closes, highs: h.highs, lows: h.lows, volumes: h.volumes, priceDates: h.labels, globalIndices: h.sessionDates.map((d) => gmap.get(d) ?? -1) };
}

/** The page's state an Evaluate reads. */
export interface OscEvaluateInput {
  mode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; filteredAllTickers: { ticker: string }[];
  dateRange: any; frequency: any; ht: string; hourlyRun: boolean; runMetric: any; closeOnlyRun: boolean;
  subMode: string; stochSignalMode: any; stochK: number; stochSmoothK: number; stochSmoothD: number; stochOS: number; stochOB: number;
  ewoFast: number; ewoSlow: number; ewoThreshPct: number; evalSide: string; targetReturn: number; minHold: number;
}
/** What the page then shows: the record, and the series it was read on (the Hit Conditions panel reads it). */
export interface OscEvaluateOutput {
  result: BacktestResult;
  priceContext: { prices: number[]; highs: number[]; lows: number[]; volumes: any; dates: string[]; globalIndices: number[]; benchmarkPrices: null; mode: "pair" | "single"; pairLegA?: string; pairLegB?: string };
}

export async function oscEvaluateRun(a: OscEvaluateInput): Promise<OscEvaluateOutput | { note: string } | null> {
  const { mode, pairTickerA, pairTickerB, selectedTicker, filteredAllTickers, dateRange, frequency, ht, hourlyRun, runMetric, closeOnlyRun,
    subMode, stochSignalMode, stochK, stochSmoothK, stochSmoothD, stochOS, stochOB, ewoFast, ewoSlow, ewoThreshPct, evalSide, targetReturn, minHold } = a;
  const allDates = await xo();
  const ticker =
    mode === "pair" ? "__PAIR__" : mode === "single" ? selectedTicker : filteredAllTickers[0]?.ticker ?? "";
  if (mode === "pair" && (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB)) {
    return { note: "Pick two different tickers for the pair first." };
  }
  if (!ticker) { return { note: "Pick a ticker first." }; }
  const priceData = await oscFetchTickerData(ticker, allDates, { hourlyRun, pairTickerA, pairTickerB, dateRange, runMetric });
  if (!priceData) {
    // Previously a SILENT no-op — a bad symbol (or <252 bars of history)
    // made the button appear dead.
    return { note: runMetric
      ? `No usable ${runMetric} history for ${ticker} (need ≥252 daily bars where both the metric and the price exist in the selected range).`
      : `No usable price data for ${ticker} (need ≥252 daily bars in the selected range).` };
  }

  let { closes, highs, lows, volumes, priceDates, globalIndices } = priceData;
  // Metric runs: the oscillator reads the metric (`closes` / `highs` / `lows`); `tradeCloses`
  // is the traded price on the same bars, which every outcome reads. Null = price run.
  let tradeCloses: number[] | null = priceData.priceCloses ?? null;
  // Apply the frequency toggle (grid parity — Evaluate previously ignored
  // it and always computed stoch/EWO on daily bars).
  const evalHt = mode === "pair" ? "daily" : ht;
  if (evalHt === "weekly" || evalHt === "monthly") {
    const ds = mo({ dates: priceDates, closes, adjCloses: closes, highs, lows }, evalHt) as any;
    if ((ds.closes as number[]).length < (evalHt === "monthly" ? 24 : 52)) { return null; }
    const map = ds.dailyIndexMap as number[];
    globalIndices = globalIndices.length ? map.map((di: number) => globalIndices[di]) : globalIndices;
    volumes = ds.volumes as number[];
    if (tradeCloses) {
      const tc = tradeCloses;
      tradeCloses = mo({ dates: priceDates, closes: tc, adjCloses: tc, highs: tc, lows: tc }, evalHt).closes as number[];
    }
    closes = ds.closes as number[];
    highs = ds.highs as number[];
    lows = ds.lows as number[];
    priceDates = ds.dates as string[];
  }
  // Stochastic (close-only) — always on a metric, where EWO also reads the metric's closes.
  if ((subMode === "stoch" && closeOnlyRun) || runMetric) { highs = closes; lows = closes; }
  const datesArr = priceDates.length === closes.length ? priceDates : new Array(closes.length).fill("");
  const side = evalSide === "long" ? "buy" : "sell";
  const signalIndices: number[] = [];

  // Real W/D + M/D evaluation (grid parity): compute the oscillator on
  // weekly/monthly bars, expand the values back onto the daily axis, and
  // detect + evaluate signals on daily bars.
  const evalOnDaily = mode !== "pair" && (frequency as string).endsWith("_on_daily");
  const evalWodMode = frequency === "monthly_on_daily" ? "monthly" : undefined;
  const evalWodMult = evalWodMode ? 21 : 5;
  const expandNullable = (arr: (number | null)[], weekIndex: number[]): (number | null)[] =>
    (Vt(arr.map((v: number | null) => (v === null ? NaN : v)), weekIndex, closes.length) as number[])
      .map((v) => (Number.isFinite(v) ? v : null));

  if (subMode === "stoch") {
    let kArr: (number | null)[], dArr: (number | null)[], warmup: number;
    if (evalOnDaily) {
      const wkC = qe(closes, priceDates, evalWodMode);
      const wkH = qe(highs, priceDates, evalWodMode);
      const wkL = qe(lows, priceDates, evalWodMode);
      if (wkC.prices.length < (evalWodMode ? 24 : 52)) { return null; }
      const { k, d } = Kt(wkH.prices, wkL.prices, wkC.prices, stochK, stochSmoothK, stochSmoothD);
      kArr = expandNullable(k, wkC.weekIndex);
      dArr = expandNullable(d, wkC.weekIndex);
      warmup = Math.max((stochK + stochSmoothK + stochSmoothD) * evalWodMult, 21) + 126;
    } else {
      const { k, d } = Kt(highs, lows, closes, stochK, stochSmoothK, stochSmoothD);
      kArr = k; dArr = d;
      warmup = stochK + stochSmoothK + stochSmoothD + 5;
    }
    const signals = wo(kArr, dArr, stochOS, stochOB, stochSignalMode, warmup);
    for (const sig of signals) if (sig.direction === side) signalIndices.push(sig.index);
  } else {
    let ewoVals: (number | null)[], warmup: number;
    if (evalOnDaily) {
      const wkC = qe(closes, priceDates, evalWodMode);
      const wkH = qe(highs, priceDates, evalWodMode);
      const wkL = qe(lows, priceDates, evalWodMode);
      if (wkC.prices.length < (evalWodMode ? 24 : 52)) { return null; }
      ewoVals = expandNullable(at(wkH.prices, wkL.prices, ewoFast, ewoSlow), wkC.weekIndex);
      warmup = Math.max(Math.max(ewoFast, ewoSlow) * evalWodMult, 21) + 126;
    } else {
      ewoVals = at(highs, lows, ewoFast, ewoSlow);
      warmup = Math.max(ewoFast, ewoSlow) + 5;
    }
    const lastPrice = closes[closes.length - 1] ?? 0;
    // |level|: a metric can be ≤ 0 (spreads); a price is > 0 (unchanged).
    const thrAbs = (ewoThreshPct / 100) * Math.abs(lastPrice);
    const signals = Ft(ewoVals, thrAbs, warmup);
    for (const sig of signals) if (sig.direction === side) signalIndices.push(sig.index);
  }

  signalIndices.sort((a, b) => a - b);
  // Outcomes on PRICE: the metric only decides when a signal fires.
  const outPrices = tradeCloses ?? closes;
  const result = hr(outPrices, datesArr, signalIndices, evalSide, targetReturn, minHold, null, "3M",
    evalHt === "weekly" || evalHt === "monthly" ? evalHt : hourlyRun ? "hourly" : null); // horizons stay calendar time on weekly / monthly / hourly bars
  return { result, priceContext: {
    prices: outPrices,
    highs: tradeCloses ?? highs,
    lows: tradeCloses ?? lows,
    volumes,
    dates: datesArr,
    globalIndices,
    benchmarkPrices: null,
    mode: mode === "pair" ? "pair" : "single",
    pairLegA: mode === "pair" ? pairTickerA : undefined,
    pairLegB: mode === "pair" ? pairTickerB : undefined,
  } };
}
