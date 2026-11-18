// Combo optimizer — Evaluate-tab "Screen" per-ticker load + trigger/filter
// detection, moved verbatim out of pages/ComboOptimizer.tsx so the page and
// its nightly alert (server/alerts/adapters.ts) run the same code.
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { defaultInputSelection, type InputSelection } from "@/lib/optimizerInputSeries";
import { clipArraysByDateRange as clipArraysByDateRangeFn } from "@/lib/clipArraysByDateRange";
import { weeklyDownsample as weeklyDownsampleFn, weeklyDownsamplePrices as weeklyDownsamplePricesFn, expandWeeklyToDaily as expandWeeklyToDailyRaw } from "@/lib/weeklyDownsample";
import { fetchWorkbookSeriesForTicker as fetchWorkbookSeriesForTickerFn } from "@/lib/fetchWorkbookSeriesForTicker";
import { buildTriggers, buildFilters, computeIndicators, detectTriggerSignals, evalFilterCondition, type IndicatorCache, type TriggerDef, type FilterDef } from "@/lib/comboSweep";
import { isMetricInput, loadSignalSeries } from "@/lib/signalSeries";

const weeklyDownsample = weeklyDownsampleFn as any;
const expandWeeklyToDailyFn = expandWeeklyToDailyRaw as any;
const fetchWorkbookSeriesForTickerX = fetchWorkbookSeriesForTickerFn as any;
const clipArraysByDateRange = clipArraysByDateRangeFn as any;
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
