// Combo optimizer — Evaluate-tab "Screen" per-ticker load + trigger/filter
// detection, moved verbatim out of pages/ComboOptimizer.tsx so the page and
// its nightly alert (server/alerts/adapters.ts) run the same code.
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { defaultInputSelection, type InputSelection } from "@/lib/optimizerInputSeries";
import { clipArraysByDateRange as clipArraysByDateRangeFn } from "@/lib/clipArraysByDateRange";
import { weeklyDownsample as weeklyDownsampleFn, weeklyDownsamplePrices as weeklyDownsamplePricesFn, expandWeeklyToDaily as expandWeeklyToDailyRaw } from "@/lib/weeklyDownsample";
import { fetchWorkbookSeriesForTicker as fetchWorkbookSeriesForTickerFn } from "@/lib/fetchWorkbookSeriesForTicker";
import { buildTriggers, buildFilters, computeIndicators, detectTriggerSignals, evalFilterCondition, type IndicatorCache, type TriggerDef, type FilterDef, type ComboEntry, type ComboSweepPayload, type ComboSweepResult } from "@/lib/comboSweep";
import { getBasketOhlc as getBasketOhlcFn } from "@/lib/basketOhlc";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { isMetricInput, loadSignalSeries } from "@/lib/signalSeries";
import { getScoreWeights } from "@/lib/forwardReturns";

const weeklyDownsample = weeklyDownsampleFn as any;
const expandWeeklyToDailyFn = expandWeeklyToDailyRaw as any;
const fetchWorkbookSeriesForTickerX = fetchWorkbookSeriesForTickerFn as any;
const clipArraysByDateRange = clipArraysByDateRangeFn as any;
const getBasketOhlc = getBasketOhlcFn as any;
let triggers: TriggerDef[] | null = null, filters: FilterDef[] | null = null;
const TRIGGERS = () => (triggers ??= buildTriggers());
const FILTERS = () => (filters ??= buildFilters());

export type FiringMode = "all" | "today" | "recent";
export function firingPass(barsSince: number | null, mode: FiringMode, n: number): boolean {
  if (mode === "all") return true;
  if (barsSince == null) return false;
  return mode === "today" ? barsSince === 0 : barsSince <= Math.max(0, n);
}

export interface ScreenCfg { triggerKey: string; filterKeys: string[]; direction: "long" | "short" }

/** The Evaluate indicator cache (W/D + M/D compute on weekly/monthly bars, expanded onto daily). */
export function buildEvalIndicatorCache(workPrices: number[], dates: string[], frequency: string): IndicatorCache {
  if (!frequency.endsWith("_on_daily")) return computeIndicators(workPrices);
  const wodMode = frequency === "monthly_on_daily" ? "monthly" : undefined;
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
  return { rsi14: expandToDaily(weeklyCache.rsi14), rocByPeriod: expandedRoc, smaByPeriod: expandedSma, slopeByPeriod: expandedSlope };
}

/** Load ticker OHLCV data */
export async function loadTickerData(
  ticker: string,
  globalDates: string[],
  inputSelection: InputSelection | null
): Promise<{ closes: number[]; highs: number[]; lows: number[]; volumes: number[]; priceDates: string[] } | null> {
  const sel = inputSelection ?? defaultInputSelection;
  if ((sel as any).kind !== "close") {
    const result = await fetchWorkbookSeriesForTickerX(ticker, sel);
    if (!result) return null;
    return {
      closes: result.closes,
      highs: result.highs,
      lows: result.lows,
      volumes: result.volumes,
      priceDates: result.priceDates,
    };
  }
  try {
    const raw = withPriceVariant(await (fetchTickerOHLCV as any)(ticker), priceVariantOf(sel)) as any;
    if (raw.adjCloses.length > 0) {
      const n = raw.adjCloses.length;
      const rawHighs = raw.highs ?? raw.adjCloses;
      const rawLows  = raw.lows  ?? raw.adjCloses;
      const adjHighs = new Array(n);
      const adjLows  = new Array(n);
      for (let i = 0; i < n; i++) {
        const close    = raw.closes ? raw.closes[i] : NaN;
        const adjClose = raw.adjCloses[i];
        const ratio    = Number.isFinite(close) && close > 0 && Number.isFinite(adjClose) ? adjClose / close : 1;
        adjHighs[i] = rawHighs[i] * ratio;
        adjLows[i]  = rawLows[i]  * ratio;
      }
      return {
        closes: raw.adjCloses as number[],
        highs: adjHighs as number[],
        lows: adjLows as number[],
        volumes: (raw.volumes ?? []) as number[],
        priceDates: (raw.dates ?? []) as string[],
      };
    }
    return null;
  } catch {
    return null;
  }
}

/** Combo input on a METRIC (docs/metric-expansion-partial-plan.md P9): every Combo leg (RSI, ROC,
 *  price-vs-MA, MA cross, MA slope) reads closes only, so all of them run on the metric; the
 *  traded price comes back as `price` for every outcome. A price selection returns
 *  loadTickerData unchanged (no `price`). The old workbook path traded the metric as price. */
export async function loadComboInput(
  ticker: string,
  globalDates: string[],
  inputSelection: InputSelection | null,
): Promise<{ closes: number[]; highs: number[]; lows: number[]; volumes: number[]; priceDates: string[]; price?: number[] } | null> {
  if (isMetricInput(inputSelection as any)) {
    const ss = await loadSignalSeries(ticker, inputSelection as any, { minBars: 1 });
    if (!ss) return null;
    return { closes: ss.signal, highs: ss.signal.slice(), lows: ss.signal.slice(), volumes: ss.volumes, priceDates: ss.dates, price: ss.price };
  }
  return loadTickerData(ticker, globalDates, inputSelection);
}

/** The page state the screen reads (the Evaluate inputs pass in as the config). */
export interface ComboScreenSettings { inputSelection: any; dateRange: any; frequency: string }

/** Same load/clip/resample/indicator/trigger/filter path as handleEvaluate, for ONE ticker + explicit config. */
export async function evalComboScreenTicker(t: string, globalDates: string[], cfg: ScreenCfg, st: ComboScreenSettings): Promise<{ prices: number[]; dates: string[]; signalIndices: number[] } | null> {
  const { inputSelection, dateRange, frequency } = st;
  const allTriggers = TRIGGERS(), allFilters = FILTERS();
  const trigger = allTriggers.find(x => x.label === cfg.triggerKey);
  if (!trigger) return null;
  const ohlcv = await loadComboInput(t, globalDates, inputSelection as any);
  if (!ohlcv || ohlcv.closes.length < 252) return null;
  const clipped = clipArraysByDateRange(ohlcv.priceDates, dateRange, ohlcv.closes, ohlcv.highs, ohlcv.lows, ohlcv.volumes, ...(ohlcv.price ? [ohlcv.price] : []));
  if (clipped.arrays[0].length < 252) return null;
  let prices: number[] = clipped.arrays[0];
  const highs: number[] = clipped.arrays[1];
  const lows: number[] = clipped.arrays[2];
  // Metric runs: the traded price on the same bars; the caller's outcomes read the returned `prices`.
  let traded: number[] | null = ohlcv.price ? clipped.arrays[4] : null;
  let dates: string[] = clipped.dates;
  if (frequency === "weekly" || frequency === "monthly") {
    const daily = dates;
    const resampled = weeklyDownsample({ dates, closes: prices, adjCloses: prices, highs, lows }, frequency);
    prices = resampled.adjCloses;
    dates = resampled.dates;
    if (traded) traded = weeklyDownsample({ dates: daily, closes: traded, adjCloses: traded, highs: traded, lows: traded }, frequency).adjCloses;
  }
  const indCache = buildEvalIndicatorCache(prices, dates, frequency as string);
  const signalIndices = detectTriggerSignals(trigger, prices, indCache);
  const activeFilters = allFilters.filter(f => cfg.filterKeys.includes(f.label));
  const filtered = signalIndices.filter(si => activeFilters.every(filt => evalFilterCondition(filt, si, prices, indCache) === true));
  return { prices: traded ?? prices, dates, signalIndices: filtered };
}

/** How the page orders combinations for a "Rank by" (it was the page's own line): Combo filters by its own Min
 *  signals control, so no extra Rank by sample rule here. */
export const comboScoreWeights = (rankBy: string) => ({ ...getScoreWeights(rankBy), minSignals: 0 });

/** The page state the Optimize run reads (pages/ComboOptimizer.tsx handleRun's `runSettings`). */
export interface ComboOptimizeSettings {
  runMode: string; pairTickerA: string; pairTickerB: string; dateRange: any; inputSelection: any; frequency: string; resampleMode: string;
  direction: string; allTriggers: TriggerDef[]; allFilters: FilterDef[];
  minSignals: number; maxFilters: number; minLift: number; topN: number; horizon: string; targetReturn: number; minHold: number; scoreWeights: any;
}

/** A run's price context (the hit-conditions panel reads it). */
export interface ComboPriceContext {
  prices: number[]; highs: number[]; lows: number[]; volumes: number[] | null; dates: string[]; globalIndices: number[];
  benchmarkPrices: null; mode: "pair" | "single"; pairLegA?: string; pairLegB?: string;
}

/** One name's optimizer row, or null where the page skips it (under a year of bars, no prices, no combination with
 *  enough signals). Moved out of pages/ComboOptimizer.tsx handleRun's runItem as it stood: only its exits changed
 *  (the page's `return;` is `return null`, its `slots[idx] = …` is `return …`, and the sweep is handed in). */
export async function runComboItem(
  tickerEntry: { ticker: string; name?: string; pairA?: any; pairB?: any },
  st: ComboOptimizeSettings,
  ctx: { globalDates: string[]; combinedBasket: any; sweep: (payload: ComboSweepPayload) => Promise<ComboSweepResult | null | undefined> },
): Promise<{ ticker: string; name?: string; topCombos: ComboEntry[]; bestHitRate: number; triggerCount: number; priceContext: ComboPriceContext } | null> {
  const { runMode, pairTickerA, pairTickerB, dateRange, inputSelection, frequency, resampleMode, direction, allTriggers, allFilters,
    minSignals, maxFilters, minLift, topN, horizon, targetReturn, minHold, scoreWeights } = st;
  const { globalDates, combinedBasket } = ctx;
    // Resolve prices, highs, lows, dates, globalIndices
    let prices: number[], highs: number[], lows: number[], dates: string[];
    let rawPrices: number[] | null = null;
    let volumes: number[] | null = null;
    /** Metric runs (P9): the traded price on the daily / resampled bars. */
    let outcomeRaw: number[] | null = null;
    let outcomePrices: number[] | null = null;
    let globalIndices: number[];
    let resampledResult: any = null;

    const pairA = runMode === "pairCombo" ? tickerEntry.pairA : pairTickerA;
    const pairB = runMode === "pairCombo" ? tickerEntry.pairB : pairTickerB;

    if (runMode === "pair" || runMode === "pairCombo") {
      const pairData = await getYahooPairsRatio(pairA, pairB, globalDates);
      if (!pairData || pairData.indices.length < 252) return null;
      const pairDates = pairData.indices.map((i: number) => globalDates[i] || "");
      const pairIndices = pairData.indices.slice();
      const clipped = clipArraysByDateRange(pairDates, dateRange, pairData.prices, pairIndices);
      const clippedPrices = clipped.arrays[0];
      const clippedIndices = clipped.arrays[1];
      if (clippedPrices.length < 252) return null;
      prices = clippedPrices;
      highs = prices.slice();
      lows  = prices.slice();
      dates = clipped.dates;
      globalIndices = clippedIndices;
    } else if (combinedBasket && runMode === "basket") {
      const basketData = await getBasketOhlc(combinedBasket, dateRange);
      if (!basketData || basketData.closes.length < 252) return null;
      rawPrices = basketData.closes;
      volumes   = basketData.volumes;
      const dateIndexMap = new Map<string, number>();
      for (let i = 0; i < globalDates.length; i++) dateIndexMap.set(globalDates[i], i);

      if ((frequency as string).endsWith("_on_daily")) {
        prices = rawPrices ?? [];
        highs  = basketData.highs;
        lows   = basketData.lows;
        dates  = basketData.priceDates;
        globalIndices = dates.map((d: string) => dateIndexMap.get(d) ?? -1);
        if (prices.length < 252) return null;
      } else {
        const resampled = weeklyDownsample({ dates: basketData.priceDates, closes: rawPrices, adjCloses: rawPrices, highs: basketData.highs, lows: basketData.lows }, resampleMode);
        resampledResult = resampled;
        if ((resampleMode === "weekly" || resampleMode === "monthly") && volumes) {
          const weeklyVols = new Array(resampled.dailyIndexMap.length);
          let prevIdx = -1;
          for (let k = 0; k < resampled.dailyIndexMap.length; k++) {
            const di = resampled.dailyIndexMap[k];
            let sum = 0;
            for (let j = prevIdx + 1; j <= di; j++) sum += volumes[j] || 0;
            weeklyVols[k] = sum;
            prevIdx = di;
          }
          volumes = weeklyVols;
        }
        prices = resampled.adjCloses;
        highs  = resampled.highs;
        lows   = resampled.lows;
        dates  = resampled.dates;
        globalIndices = dates.map((d: string) => dateIndexMap.get(d) ?? -1);
        const minLen = resampleMode === "weekly" ? 52 : resampleMode === "monthly" ? 24 : 252;
        if (prices.length < minLen) return null;
      }
    } else {
      const ohlcv = await loadComboInput(tickerEntry.ticker, globalDates, inputSelection as any);
      if (!ohlcv || ohlcv.closes.length < 252) return null;
      const clipped = clipArraysByDateRange(ohlcv.priceDates, dateRange, ohlcv.closes, ohlcv.highs, ohlcv.lows, ohlcv.volumes, ...(ohlcv.price ? [ohlcv.price] : []));
      rawPrices = clipped.arrays[0];
      const clippedHighs = clipped.arrays[1];
      const clippedLows  = clipped.arrays[2];
      volumes   = clipped.arrays[3];
      const clippedDates = clipped.dates;
      // Metric run (P9): legs read the metric; outcomes and the hit-conditions context read price.
      if (ohlcv.price) outcomeRaw = clipped.arrays[4];
      if ((rawPrices ?? []).length < 252) return null;

      const dateIndexMap = new Map<string, number>();
      for (let i = 0; i < globalDates.length; i++) dateIndexMap.set(globalDates[i], i);

      if ((frequency as string).endsWith("_on_daily")) {
        prices = rawPrices ?? [];
        highs  = clippedHighs;
        lows   = clippedLows;
        dates  = clippedDates;
        globalIndices = dates.map((d: string) => dateIndexMap.get(d) ?? -1);
        if (prices.length < 252) return null;
      } else {
        const resampled = weeklyDownsample({ dates: clippedDates, closes: rawPrices, adjCloses: rawPrices, highs: clippedHighs, lows: clippedLows }, resampleMode);
        resampledResult = resampled;
        if ((resampleMode === "weekly" || resampleMode === "monthly") && volumes) {
          const weeklyVols = new Array(resampled.dailyIndexMap.length);
          let prevIdx = -1;
          for (let k = 0; k < resampled.dailyIndexMap.length; k++) {
            const di = resampled.dailyIndexMap[k];
            let sum = 0;
            for (let j = prevIdx + 1; j <= di; j++) sum += volumes[j] || 0;
            weeklyVols[k] = sum;
            prevIdx = di;
          }
          volumes = weeklyVols;
        }
        prices = resampled.adjCloses;
        highs  = resampled.highs;
        lows   = resampled.lows;
        if (outcomeRaw) outcomePrices = weeklyDownsample({ dates: clippedDates, closes: outcomeRaw, adjCloses: outcomeRaw, highs: outcomeRaw, lows: outcomeRaw }, resampleMode).adjCloses;
        dates  = resampled.dates;
        const dateMap2 = new Map<string, number>();
        for (let i = 0; i < globalDates.length; i++) dateMap2.set(globalDates[i], i);
        globalIndices = dates.map((d: string) => dateMap2.get(d) ?? -1);
        const minLen = resampleMode === "weekly" ? 52 : resampleMode === "monthly" ? 24 : 252;
        if (prices.length < minLen) return null;
      }
    }

    const payload: ComboSweepPayload = {
      frequency: frequency as string, resampleMode, rawPrices, prices, dates,
      resampledResult, direction, allTriggers, allFilters,
      minSignals, maxFilters, minLift, topN, horizon, targetReturn, minHold, scoreWeights,
      ...(outcomeRaw ? { outcomeRaw, outcomePrices: outcomePrices ?? outcomeRaw } : {}),
    };
    const sweep = await ctx.sweep(payload);
    if (!sweep) return null;
    const { topCombos, bestHitRate, totalTriggerCount } = sweep;

    // A metric run's context is the traded price (close-only), on the same bars.
    const ctxPrices = outcomeRaw ? (outcomePrices ?? outcomeRaw) : null;
    const priceContext: ComboPriceContext = {
      prices: ctxPrices ?? prices,
      highs: ctxPrices ? ctxPrices.slice() : highs,
      lows: ctxPrices ? ctxPrices.slice() : lows,
      volumes,
      dates,
      globalIndices,
      benchmarkPrices: null,
      mode: runMode === "pair" || runMode === "pairCombo" ? "pair" : "single",
      pairLegA: runMode === "pair" || runMode === "pairCombo" ? pairA : undefined,
      pairLegB: runMode === "pair" || runMode === "pairCombo" ? pairB : undefined,
    };

    return {
      ticker: tickerEntry.ticker,
      name: tickerEntry.name,
      topCombos,
      bestHitRate,
      triggerCount: totalTriggerCount,
      priceContext,
    };
}
