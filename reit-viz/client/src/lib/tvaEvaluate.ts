// TVA's Evaluate (pages/TVAOptimizer.tsx, its Evaluate tab): one configuration's record on one series, signal by
// signal. The body moved here from the page's handleEvaluate as it stood; only its exits changed: where the page
// left the result empty and returned, this answers null, and where it wrote a note first, the note. The page, and
// the connector's research_evaluate through the screens' worker (server/alerts/research.ts), call it.
import { getDates } from "@/lib/dataService";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { filterByDateRange, pairInRange } from "@/lib/optimizerInputSeries";
import { weeklyDownsample } from "@/lib/weeklyDownsample";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { MIN_HISTORY_DAILY, MIN_HISTORY_WEEKLY, detectTvaSignals } from "@/lib/tvaSweep";
import { fetchYahooVolumesByDate } from "@/lib/tvaEngine";
import { buildBacktestResult as buildEvalResult, type BacktestResult } from "@/lib/backtestResult";

/** The page's state an Evaluate reads. */
export interface TvaEvaluateInput {
  runMode: string; pairTickerA: string; pairTickerB: string; selectedTicker: string; filteredAllTickers: { ticker: string }[];
  basketTickers: string[]; basketMode: string; baskets: any;
  inputSelection: any; dateRange: any; resampleMode: any;
  length: number; smo: number; mult: number; threshold: number; signalType: any; evalSide: "long" | "short";
  targetReturn: number; minHold: number;
}
/** What the page then shows: the record, and the series it was read on (the Hit Conditions panel reads it). */
export interface TvaEvaluateOutput {
  result: BacktestResult;
  priceContext: { prices: number[]; highs: number[]; lows: number[]; volumes: number[] | null; dates: string[]; globalIndices: number[]; benchmarkPrices: null; mode: "pair" | "single"; pairLegA?: string; pairLegB?: string };
}

export async function tvaEvaluateRun(a: TvaEvaluateInput): Promise<TvaEvaluateOutput | { note: string } | null> {
  const { runMode, pairTickerA, pairTickerB, selectedTicker, filteredAllTickers, basketTickers, basketMode, baskets, inputSelection, dateRange, resampleMode,
    length, smo, mult, threshold, signalType, evalSide, targetReturn, minHold } = a;
  if (runMode === "pair" && (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB)) {
    return null;
  }
  if (runMode === "single" && !selectedTicker) { return null; }

  const globalDates = await (getDates as any)();
  let prices: number[], volumes: number[], highs: number[], lows: number[], dates: string[], globalIndices: number[];
  let rawVolumes: number[] | null = null;

  if (runMode === "pair") {
    const ratio = await getYahooPairsRatio(pairTickerA, pairTickerB, globalDates);
    if (!ratio || ratio.indices.length < MIN_HISTORY_DAILY) { return null; }
    const rawA = withPriceVariant(await (fetchTickerOHLCV as any)(pairTickerA), priceVariantOf(inputSelection));
    if (!rawA) { return null; }
    const filteredA = (filterByDateRange as any)(rawA, dateRange);
    const volMap = new Map<string, number>();
    for (let i = 0; i < filteredA.dates.length; i++) {
      const v = filteredA.volumes[i];
      if (Number.isFinite(v) && v > 0) volMap.set(filteredA.dates[i], v);
    }
    // The ratio inside the date range, as a name's bars are (and as leg A's volume above is).
    const inRange = pairInRange(ratio.indices, ratio.prices, globalDates, dateRange);
    if (inRange.closes.length < MIN_HISTORY_DAILY) { return null; }
    dates = inRange.priceDates;
    let volArr = dates.map((d: string) => volMap.get(d) ?? 0);
    const sumOf = (arr: number[]) => arr.reduce((a: number, v: number) => a + v, 0);
    if (sumOf(volArr) <= 0) {
      // As a name's bars do below: the first leg's volume falls back to the alert price store's, by date.
      const ym = await fetchYahooVolumesByDate(pairTickerA);
      volArr = dates.map((d: string) => ym.get(String(d).slice(0, 10)) ?? 0);
    }
    // Neither source has any: say so, as a name's Evaluate does, in place of a record with no signal in it.
    if (sumOf(volArr) <= 0) { return { note: `No daily volume for ${pairTickerA} — TVA needs the first leg's volume (neither the workbook nor the alert price store has any).` }; }
    prices = inRange.closes; volumes = volArr;
    highs = prices.slice(); lows = prices.slice(); globalIndices = inRange.globalIndexMap;
  } else if (runMode === "basket") {
    if (basketTickers.length === 0) { return null; }
    if (basketMode === "combined") {
      const def = (buildBasketOhlc as any)(basketTickers, baskets);
      const data = await (getBasketOhlc as any)(def, dateRange);
      if (!data || data.closes.length < MIN_HISTORY_DAILY) { return null; }
      prices = data.closes; volumes = data.volumes; rawVolumes = data.volumes;
      highs = data.highs; lows = data.lows; dates = data.priceDates;
      const idxMap = new Map<string, number>();
      for (let i = 0; i < globalDates.length; i++) idxMap.set(globalDates[i], i);
      globalIndices = dates.map((d: string) => idxMap.get(d) ?? -1);
    } else {
      const raw = withPriceVariant(await (fetchTickerOHLCV as any)(basketTickers[0]), priceVariantOf(inputSelection));
      if (!raw) { return null; }
      const filtered = (filterByDateRange as any)(raw, dateRange);
      if (filtered.adjCloses.length < MIN_HISTORY_DAILY) { return null; }
      prices = filtered.adjCloses; volumes = filtered.volumes; rawVolumes = filtered.volumes;
      highs = filtered.highs.map((h: number, i: number) => {
        const c = filtered.closes[i], adj = filtered.adjCloses[i];
        return c && c > 0 && Number.isFinite(c) && Number.isFinite(adj) ? h * (adj / c) : h;
      });
      lows = filtered.lows.map((lo: number, i: number) => {
        const c = filtered.closes[i], adj = filtered.adjCloses[i];
        return c && c > 0 && Number.isFinite(c) && Number.isFinite(adj) ? lo * (adj / c) : lo;
      });
      dates = filtered.dates.slice(0, filtered.adjCloses.length);
      const idxMap = new Map<string, number>();
      for (let i = 0; i < globalDates.length; i++) idxMap.set(globalDates[i], i);
      globalIndices = dates.map((d: string) => idxMap.get(d) ?? -1);
    }
  } else {
    const ticker = runMode === "single" ? selectedTicker : (filteredAllTickers[0]?.ticker ?? "");
    if (!ticker) { return { note: "Pick a ticker first." }; }
    const raw = withPriceVariant(await (fetchTickerOHLCV as any)(ticker), priceVariantOf(inputSelection));
    if (!raw) { return { note: `No price history for ${ticker}.` }; }
    const filtered = (filterByDateRange as any)(raw, dateRange);
    if (filtered.adjCloses.length < MIN_HISTORY_DAILY) { return { note: `${ticker}: fewer than ${MIN_HISTORY_DAILY} daily bars in the selected range.` }; }
    // Workbook OHLCV volume = "Volume (shares)" (Bloomberg); names without it fall back to Yahoo
    // volumes by date (the scan path already does), and say so instead of
    // returning silently when neither source has any.
    const sumVol = (arr: number[]) => arr.reduce((a: number, v: number) => a + (Number.isFinite(v) ? v : 0), 0);
    let vols: number[] = filtered.volumes;
    if (sumVol(vols) <= 0) {
      const ym = await fetchYahooVolumesByDate(ticker);
      vols = (filtered.dates as string[]).map((d) => ym.get(String(d).slice(0, 10)) ?? 0);
    }
    if (sumVol(vols) <= 0) { return { note: `No daily volume for ${ticker} — TVA needs volume (neither the workbook nor the alert price store has any).` }; }
    prices = filtered.adjCloses; volumes = vols; rawVolumes = vols;
    highs = filtered.highs.map((h: number, i: number) => {
      const c = filtered.closes[i], adj = filtered.adjCloses[i];
      return c && c > 0 && Number.isFinite(c) && Number.isFinite(adj) ? h * (adj / c) : h;
    });
    lows = filtered.lows.map((lo: number, i: number) => {
      const c = filtered.closes[i], adj = filtered.adjCloses[i];
      return c && c > 0 && Number.isFinite(c) && Number.isFinite(adj) ? lo * (adj / c) : lo;
    });
    dates = filtered.dates.slice(0, filtered.adjCloses.length);
    const idxMap = new Map<string, number>();
    for (let i = 0; i < globalDates.length; i++) idxMap.set(globalDates[i], i);
    globalIndices = dates.map((d: string) => idxMap.get(d) ?? -1);
  }

  // Weekly / monthly: detect on coarse bars (summed volume), then score each signal at its
  // week- / month-end DAILY close, the same way the grid does (tvaEngine.loadTvaWork).
  // Pairs stay daily (the engine forces it).
  let sigPrices = prices, sigVolumes = volumes;
  let toDaily: number[] | null = null;
  if ((resampleMode === "weekly" || resampleMode === "monthly") && runMode !== "pair") {
    const ds = (weeklyDownsample as any)({ dates, closes: prices, adjCloses: prices, highs, lows, volumes }, resampleMode);
    if (ds.adjCloses.length < (resampleMode === "monthly" ? 24 : MIN_HISTORY_WEEKLY)) {
      return { note: `Fewer than ${resampleMode === "monthly" ? 24 : MIN_HISTORY_WEEKLY} ${resampleMode} bars in the selected range.` };
    }
    sigPrices = ds.adjCloses; sigVolumes = ds.volumes; toDaily = ds.dailyIndexMap;
  }
  const signals = detectTvaSignals(sigPrices, sigVolumes, { length, smo, mult, threshold, signalType });
  const side = evalSide === "long" ? "long" : "short";
  const coarseIdx = evalSide === "long" ? signals.longIdx.slice() : signals.shortIdx.slice();
  const signalIdx = toDaily ? coarseIdx.map((i: number) => toDaily![i] ?? -1).filter((i: number) => i >= 0) : coarseIdx;
  signalIdx.sort((a: number, b: number) => a - b);

  const evalRes = (buildEvalResult as any)(prices, dates, signalIdx, side, targetReturn, minHold, null, "3M");
  return { result: evalRes, priceContext: {
    prices,
    highs,
    lows,
    volumes: runMode === "pair" ? volumes : rawVolumes,
    dates,
    globalIndices,
    benchmarkPrices: null,
    mode: runMode === "pair" ? "pair" : "single",
    pairLegA: runMode === "pair" ? pairTickerA : undefined,
    pairLegB: runMode === "pair" ? pairTickerB : undefined,
  } };
}
