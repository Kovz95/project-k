// Range optimizer — indicator feature series, the indicator model and the
// band / result types, moved verbatim out of pages/RangeOptimizer.tsx so the
// page and its nightly alert (server/alerts/adapters.ts) build the same features.
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { weeklyBarsFromDaily, monthlyBarsFromDaily, projectCompletedWeeks } from "@/lib/completedWeeks";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { MA_TYPES, type MaType } from "@/lib/maEngine";
import { computeMaByType, harsiCompute, stochSeries, wilderRSI } from "@/lib/engine/charts";
import { weeklyDownsample } from "@/lib/weeklyDownsample";
import { inputMetricOf, isMetricInput, loadSignalSeries } from "@/lib/signalSeries";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { getBasketOhlc, type BasketDef } from "@/lib/basketOhlc";
import {
  RANGE_HORIZONS, DEFAULT_HARSI_OPTS, createIndicator, defaultIndicators, genId, getFmtType, getIndicatorLabel, getMaLabel, harsiIndicatorLabel,
  type HarsiOpts, type Indicator, type IndicatorKind,
} from "@/lib/rangeDefaults";

// The indicators' types, names and opening list live with the page's other settings (lib/rangeDefaults), which the
// connector reads too.
export { DEFAULT_HARSI_OPTS, createIndicator, defaultIndicators, genId, getFmtType, getIndicatorLabel, getMaLabel, harsiIndicatorLabel };
export type { HarsiOpts, Indicator, IndicatorKind };

// HARSI feature series. The reconstructed page used to call window.__harsiCompute /
// __harsiLabel, which nothing ever assigned — every harsi_* indicator kind silently
// produced an empty series. Call the library directly.
export const computeHarsi = (closes: number[], highs: number[], lows: number[], opts: any): any => {
  try { return harsiCompute(closes, highs, lows, opts ?? {}); } catch { return {}; }
};

// ─── MA compute: the shared 12-type engine (same series Charts plots) ─────────
export const computeAllMAs = (closes: number[], period: number, maType: string, opts: any): (number | null)[] => {
  const t = (MA_TYPES as string[]).includes(maType) ? (maType as MaType) : "SMA";
  return computeMaByType(closes, period, t, opts);
};


// ─── weeklyDownsample cast ────────────────────────────────────────────────────
export const weeklyDownsampleObj = weeklyDownsample as any;

// ─── isBasketTicker local helper ──────────────────────────────────────────────
export function isBasketTicker(ticker: string): boolean {
  return ticker?.startsWith?.("BASKET:") ?? false;
}

// ─── Local inline math functions ─────────────────────────────────────────────
/** Wilder RSI (lib/rsi — same values as the chart's RSI pane). */
export function computeRSI(closes: number[], period = 14): (number | null)[] {
  return wilderRSI(closes, period);
}

export function computeROC(closes: number[], period: number): (number | null)[] {
  const result: (number | null)[] = new Array(closes.length).fill(null);
  for (let i = period; i < closes.length; i++) {
    const prev = closes[i - period];
    if (prev > 0) result[i] = closes[i] / prev - 1;
  }
  return result;
}

/** Stochastic %K (raw) and its %D: Charts' (the engine's stoch_k / stoch_d, lib/engine/charts). None where the range
 *  hasn't moved (E1), where this read 50; %K starts with %D, TA-Lib's warm-up. */
export function computeStoch(
  highs: number[],
  lows: number[],
  closes: number[],
  period = 14,
  dSmooth = 3
): { k: (number | null)[]; d: (number | null)[]; kMinusD: (number | null)[] } {
  const { k, d } = stochSeries(highs, lows, closes, period, dSmooth, 1);
  const kMinusD = k.map((v, i) =>
    v !== null && d[i] !== null ? v - d[i]! : null
  );
  return { k, d, kMinusD };
}

export function computeMaSlope(maValues: (number | null)[], lookback: number): (number | null)[] {
  const result: (number | null)[] = new Array(maValues.length).fill(null);
  for (let i = lookback; i < maValues.length; i++) {
    const prev = maValues[i - lookback];
    const cur = maValues[i];
    if (prev !== null && cur !== null && prev !== 0) result[i] = cur / prev - 1;
  }
  return result;
}

export function computePriceVsMa(closes: number[], maValues: (number | null)[]): (number | null)[] {
  const result: (number | null)[] = new Array(closes.length).fill(null);
  for (let i = 0; i < closes.length; i++) {
    const ma = maValues[i];
    if (ma !== null && ma !== 0) result[i] = closes[i] / ma - 1;
  }
  return result;
}

export function computeMaSpread(fastMa: (number | null)[], slowMa: (number | null)[]): (number | null)[] {
  const result: (number | null)[] = new Array(fastMa.length).fill(null);
  for (let i = 0; i < fastMa.length; i++) {
    const f = fastMa[i], s = slowMa[i];
    if (f !== null && s !== null && s !== 0) result[i] = f / s - 1;
  }
  return result;
}

// ─── Types ────────────────────────────────────────────────────────────────────
export type RunMode = "single" | "pool" | "pair" | "pairCombo" | "basket";

export interface BandPart {
  display: string;
}

export interface Band {
  parts: BandPart[];
  hits: number;
  winRate: number;
  meanReturn: number;
  medianReturn: number;
  stdReturn: number;
  lift: number;
  tStat: number;
  lastDate?: string;
  currentlyIn?: boolean;
  oosHits?: number;
  oosMean?: number;
  oosLift?: number;
  oosWinRate?: number;
}

export interface RangeResult {
  longs: Band[];
  shorts: Band[];
  baselineMean: number;
  baselineStd: number;
  baselineN: number;
  totalBuckets: number;
  walkForward?: boolean;
  oosBaselineMean?: number;
  oosBaselineN?: number;
  longsByTicker?: [number, string[]][];
  shortsByTicker?: [number, string[]][];
}

export interface PoolExtras {
  longsByTicker: Map<number, string[]>;
  shortsByTicker: Map<number, string[]>;
}

export interface ProgressState {
  current: number;
  total: number;
  stage: string;
  fetched: number;
  fetchTotal: number;
}

// ─── Constants ────────────────────────────────────────────────────────────────
// The horizons live with the page's other settings (lib/rangeDefaults), which the connector reads too.
export const HORIZON_OPTIONS = RANGE_HORIZONS;

export const INDICATOR_KINDS: { kind: IndicatorKind; group: string; label: string }[] = [
  { kind: "rsi", group: "Oscillators", label: "RSI" },
  { kind: "roc", group: "Oscillators", label: "Rate of Change" },
  { kind: "stoch_k", group: "Oscillators", label: "Stochastic %K" },
  { kind: "stoch_d", group: "Oscillators", label: "Stochastic %D" },
  { kind: "stoch_kd", group: "Oscillators", label: "Stochastic %K − %D" },
  { kind: "ma_slope", group: "Moving Averages", label: "MA Slope" },
  { kind: "price_vs_ma", group: "Moving Averages", label: "Price vs MA" },
  { kind: "ma_spread", group: "Moving Averages", label: "MA Spread (fast/slow)" },
  { kind: "harsi_rsi", group: "HARSI (Heikin-Ashi RSI)", label: "HARSI RSI line" },
  { kind: "harsi_ha_close", group: "HARSI (Heikin-Ashi RSI)", label: "HARSI HA-Candle Close" },
  { kind: "harsi_stoch_k", group: "HARSI (Heikin-Ashi RSI)", label: "HARSI Stoch %K" },
  { kind: "harsi_stoch_d", group: "HARSI (Heikin-Ashi RSI)", label: "HARSI Stoch %D" },
  { kind: "harsi_stoch_kd", group: "HARSI (Heikin-Ashi RSI)", label: "HARSI Stoch %K − %D" },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

export interface MaCache {
  ma: Map<string, (number | null)[]>;
  harsi: Map<string, any>;
}

export function makeCache(): MaCache {
  return { ma: new Map(), harsi: new Map() };
}

/** A weekly- / monthly-timeframe feature on the run's bars: weekly or calendar-month bars
 *  (lib/completedWeeks), the indicator on those, then each bar gets the PREVIOUS (completed)
 *  period's value (no lookahead). Bars already that coarse are used as-is. */
function weeklyTimeframeSeries(
  ind: Indicator, closes: number[], highs: number[], lows: number[], dates: string[],
): (number | null)[] {
  const wk = ind.timeframe === "monthly" ? monthlyBarsFromDaily(dates, closes, highs, lows) : weeklyBarsFromDaily(dates, closes, highs, lows);
  const inner = computeIndicatorSeries({ ...ind, timeframe: undefined }, wk.closes, wk.highs, wk.lows, makeCache());
  return projectCompletedWeeks(inner, wk);
}

export function computeIndicatorSeries(
  ind: Indicator,
  closes: number[],
  highs: number[],
  lows: number[],
  cache: MaCache,
  /** Bar dates — needed for timeframe: "weekly" / "monthly" (ignored otherwise). */
  dates?: string[],
): (number | null)[] {
  if ((ind.timeframe === "weekly" || ind.timeframe === "monthly") && dates && dates.length === closes.length)
    return weeklyTimeframeSeries(ind, closes, highs, lows, dates);
  const getMa = (maType: string, period: number, opts?: any): (number | null)[] => {
    const key = `${maType}:${period}:${JSON.stringify(opts ?? {})}`;
    let cached = cache.ma.get(key);
    if (!cached) {
      cached = computeAllMAs(closes, period, maType, { ...opts, highs, lows });
      cache.ma.set(key, cached);
    }
    return cached;
  };
  const getHarsi = (opts?: any): any => {
    const key = JSON.stringify(opts ?? {});
    let cached = cache.harsi.get(key);
    if (!cached) {
      cached = computeHarsi(closes, highs, lows, opts ?? {});
      cache.harsi.set(key, cached);
    }
    return cached;
  };

  switch (ind.kind) {
    case "rsi":
      return computeRSI(closes, ind.period ?? 14);
    case "roc":
      return computeROC(closes, ind.period ?? 10);
    case "stoch_k":
    case "stoch_d":
    case "stoch_kd": {
      const stoch = computeStoch(highs, lows, closes, ind.period ?? 14, ind.dPeriod ?? 3);
      return ind.kind === "stoch_k" ? stoch.k : ind.kind === "stoch_d" ? stoch.d : stoch.kMinusD;
    }
    case "ma_slope": {
      const ma = getMa(ind.maType ?? "EMA", ind.period ?? 50, ind.maOpts);
      return computeMaSlope(ma, ind.slopeLookback ?? 5);
    }
    case "price_vs_ma": {
      const ma = getMa(ind.maType ?? "SMA", ind.period ?? 50, ind.maOpts);
      return computePriceVsMa(closes, ma);
    }
    case "ma_spread": {
      const fastMa = getMa(ind.fastMaType ?? "EMA", ind.fastPeriod ?? 20, ind.fastMaOpts);
      const slowMa = getMa(ind.slowMaType ?? "EMA", ind.slowPeriod ?? 50, ind.slowMaOpts);
      return computeMaSpread(fastMa, slowMa);
    }
    case "harsi_rsi":
      return getHarsi(ind.harsi).rsi ?? [];
    case "harsi_ha_close":
      return getHarsi(ind.harsi).haClose ?? [];
    case "harsi_stoch_k":
      return getHarsi(ind.harsi).stochK ?? [];
    case "harsi_stoch_d":
      return getHarsi(ind.harsi).stochD ?? [];
    case "harsi_stoch_kd":
      return getHarsi(ind.harsi).stochKD ?? [];
    default:
      return new Array(closes.length).fill(null);
  }
}

export function flattenFeatureMatrix(
  series: (number | null)[][],
  len: number
): Float64Array {
  const flat = new Float64Array(series.length * len);
  for (let i = 0; i < series.length; i++) {
    const offset = i * len;
    const s = series[i];
    for (let j = 0; j < len; j++) {
      const v = s[j];
      flat[offset + j] = v === null ? Number.NaN : v;
    }
  }
  return flat;
}

/** One name's pool dataset as runPool / runBasket (stock-by-stock) build it:
 *  adjusted OHLC → frequency downsample → indicator feature matrix. null =
 *  no data / too little history (the page skips it). */
export async function rangePoolItem(
  ticker: string,
  st: { inputSelection: any; freqMode: string; activeIndicators: Indicator[] },
): Promise<{ ticker: string; closes: number[]; dates: string[]; featureSeriesFlat: Float64Array; featureSeriesLen: number } | null> {
  const { inputSelection, freqMode, activeIndicators } = st;
  const WARMUP = rangeWarmup(freqMode);
  // Metric input (docs/metric-expansion-plan.md §1.7 / M5): features on the metric, forward
  // returns on PRICE. (The old code dropped a metric selection and silently ran on price.)
  if (isMetricInput(inputSelection)) {
    const ss = await loadSignalSeries(ticker, inputSelection, { minBars: 1 });
    if (!ss) return null;
    const d = rangeSplitDataset(ss, freqMode, activeIndicators);
    return d ? { ticker, ...d } : null;
  }
  const raw = withPriceVariant(await (fetchTickerOHLCV as any)(ticker), priceVariantOf(inputSelection));
  if (!raw) return null;
  const n = raw.adjCloses.length;
  const adjHighs = new Array(n);
  const adjLows = new Array(n);
  for (let i = 0; i < n; i++) {
    const c = raw.closes[i];
    const ac = raw.adjCloses[i];
    const ratio = Number.isFinite(c) && c > 0 && Number.isFinite(ac) ? ac / c : 1;
    adjHighs[i] = raw.highs[i] * ratio;
    adjLows[i] = raw.lows[i] * ratio;
  }
  const ds = weeklyDownsampleObj(
    {
      dates: raw.dates,
      opens: raw.opens,
      highs: adjHighs,
      lows: adjLows,
      closes: raw.adjCloses,
      adjCloses: raw.adjCloses,
      volumes: raw.volumes,
    },
    freqMode
  );
  if (ds.adjCloses.length < WARMUP) return null;
  const cache = makeCache();
  const seriesList = activeIndicators.map((ind) =>
    computeIndicatorSeries(ind, ds.adjCloses, ds.highs, ds.lows, cache, ds.dates)
  );
  const flat = flattenFeatureMatrix(seriesList, ds.adjCloses.length);
  return { ticker, closes: ds.adjCloses, dates: ds.dates, featureSeriesFlat: flat, featureSeriesLen: ds.adjCloses.length };
}

/** A metric run's dataset (pure): the signal series (metric carried onto price dates, see
 *  lib/signalSeries) and the traded price, downsampled on ONE index map (last bar of each
 *  period; a step-held metric is fine), indicator features from the METRIC (highs = lows =
 *  the metric), `closes` = PRICE — the kernel (lib/rangeSearch) reads `closes` only for the
 *  forward returns. Every feature here is a ratio / oscillator of the metric, so the ×100
 *  scale getMetricSeries applies to decimal-percent metrics does not change any value.
 *  null = too little history. */
export function rangeSplitDataset(
  ss: { dates: string[]; signal: number[]; price: number[]; volumes?: number[] },
  freqMode: string,
  activeIndicators: Indicator[],
): { closes: number[]; dates: string[]; featureSeriesFlat: Float64Array; featureSeriesLen: number } | null {
  const ds = weeklyDownsampleObj(
    { dates: ss.dates, opens: ss.signal, highs: ss.signal, lows: ss.signal, closes: ss.signal, adjCloses: ss.signal, volumes: ss.volumes ?? new Array(ss.dates.length).fill(0) },
    freqMode
  );
  if (ds.adjCloses.length < rangeWarmup(freqMode)) return null;
  const map = ds.dailyIndexMap as number[];
  const price = map.map((di) => ss.price[di]);
  const cache = makeCache();
  const seriesList = activeIndicators.map((ind) => computeIndicatorSeries(ind, ds.adjCloses, ds.highs, ds.lows, cache, ds.dates));
  const flat = flattenFeatureMatrix(seriesList, ds.adjCloses.length);
  return { closes: price, dates: ds.dates, featureSeriesFlat: flat, featureSeriesLen: ds.adjCloses.length };
}

/** Warm-up bars per frequency (pool / basket stock-by-stock runs). */
export function rangeWarmup(freqMode: string): number {
  return freqMode === "weekly" ? 52 : freqMode === "monthly" ? 24 : 252;
}

/** The page state a single-name run reads (pages/RangeOptimizer.tsx runSingle). */
export interface RangeSingleSettings {
  inputSelection: any; freqMode: string; activeIndicators: Indicator[];
  horizonDays: number; bins: number; comboSize: number; minHits: number; minLiftPct: number; walkForwardEnabled: boolean; trainPct: number;
}

/** One name's search as the page's Single mode builds it: the name's bars, its indicator features and the payload
 *  lib/rangeSearch takes. Moved out of pages/RangeOptimizer.tsx runSingle as it stood: only its exits changed (the
 *  page's progress line is `ctx.onCompute`, and what it handed its worker is returned). It throws the page's own
 *  messages for a name with no prices or too little history. */
export async function rangeSingleRun(
  selectedTicker: string,
  st: RangeSingleSettings,
  ctx: { onCompute?: () => void } = {},
): Promise<{ dates: string[]; payload: any; transfers: ArrayBuffer[] }> {
  const { inputSelection, freqMode, activeIndicators, horizonDays, bins, comboSize, minHits, minLiftPct, walkForwardEnabled, trainPct } = st;
  if (inputMetricOf(inputSelection)) {
    // Features on the metric, forward returns on price (docs/metric-expansion-plan.md M5).
    const item = await rangePoolItem(selectedTicker, { inputSelection, freqMode, activeIndicators });
    if (!item) throw new Error(`No ${inputMetricOf(inputSelection)} history for ${selectedTicker} (need ≥${rangeWarmup(freqMode)} ${freqMode} bars).`);
    ctx.onCompute?.();
    return { dates: item.dates, payload: {
      mode: "single", features: activeIndicators, horizonDays, bins, comboSize, minHits, minLift: minLiftPct / 100,
      warmupBars: rangeWarmup(freqMode),
      walkForward: walkForwardEnabled ? { enabled: true, trainPct: trainPct / 100 } : undefined,
      single: { closes: item.closes, dates: item.dates, featureSeriesFlat: item.featureSeriesFlat, featureSeriesLen: item.featureSeriesLen },
    }, transfers: [item.featureSeriesFlat.buffer] };
  }
  const raw = withPriceVariant(await (fetchTickerOHLCV as any)(selectedTicker), priceVariantOf(inputSelection));
  if (!raw) throw new Error(`No price data for ${selectedTicker}.`);

  const n = raw.adjCloses.length;
  const adjHighs = new Array(n);
  const adjLows = new Array(n);
  for (let i = 0; i < n; i++) {
    const c = raw.closes[i];
    const ac = raw.adjCloses[i];
    const ratio = Number.isFinite(c) && c > 0 && Number.isFinite(ac) ? ac / c : 1;
    adjHighs[i] = raw.highs[i] * ratio;
    adjLows[i] = raw.lows[i] * ratio;
  }

  const ds = weeklyDownsampleObj(
    {
      dates: raw.dates,
      opens: raw.opens,
      highs: adjHighs,
      lows: adjLows,
      closes: raw.adjCloses,
      adjCloses: raw.adjCloses,
      volumes: raw.volumes,
    },
    freqMode
  );

  const warmup = freqMode === "weekly" ? 52 : freqMode === "monthly" ? 24 : 252;
  if (ds.adjCloses.length < warmup) {
    throw new Error(`Insufficient history for ${selectedTicker} (need ≥${warmup} ${freqMode} bars).`);
  }

  ctx.onCompute?.();

  const cache = makeCache();
  const seriesList = activeIndicators.map((ind) =>
    computeIndicatorSeries(ind, ds.adjCloses, ds.highs, ds.lows, cache, ds.dates)
  );
  const flat = flattenFeatureMatrix(seriesList, ds.adjCloses.length);

  const payload = {
    mode: "single",
    features: activeIndicators,
    horizonDays,
    bins,
    comboSize,
    minHits,
    minLift: minLiftPct / 100,
    warmupBars: warmup,
    walkForward: walkForwardEnabled ? { enabled: true, trainPct: trainPct / 100 } : undefined,
    single: {
      closes: ds.adjCloses,
      dates: ds.dates,
      featureSeriesFlat: flat,
      featureSeriesLen: ds.adjCloses.length,
    },
  };
  return { dates: ds.dates, payload, transfers: [flat.buffer] };
}

// ─── The page's other runs: Pair, Pair Combo, Pool and Basket (moved out of pages/RangeOptimizer.tsx as they stood) ──

/** The search's settings a run reads beside its data (pages/RangeOptimizer.tsx runPair, runPairCombo, runPool,
 *  runBasket). */
export interface RangeSearchSettings {
  activeIndicators: Indicator[]; horizonDays: number; bins: number; comboSize: number; minHits: number; minLiftPct: number; walkForwardEnabled: boolean; trainPct: number;
}
/** One dataset of a pool search: a name (or a pair, by its label), its closes, dates and indicator features. */
export interface RangePoolItem { ticker: string; closes: number[]; dates: string[]; featureSeriesFlat: Float64Array; featureSeriesLen: number }

/** The pool search's payload, as runPool, runBasket (stock by stock) and runPairCombo each wrote it: no walk-forward
 *  split (the page's pool runs have none). */
export function rangePoolPayload(items: RangePoolItem[], st: RangeSearchSettings, warmupBars: number) {
  return {
    mode: "pool" as const,
    features: st.activeIndicators,
    horizonDays: st.horizonDays,
    bins: st.bins,
    comboSize: st.comboSize,
    minHits: st.minHits,
    minLift: st.minLiftPct / 100,
    warmupBars,
    pool: items,
  };
}

/** Five at a time, as the page's runs load: `load(k)` for each index, `onFetched` after each with the count so far.
 *  What each load gives is kept in the order asked (the page kept the order they arrived in, so a pool's sums moved in
 *  their last digits with the network, and the nightly screen already keeps the order asked); null or a throw skips. */
async function fiveAtATime<T>(n: number, load: (k: number) => Promise<T | null>, onFetched?: (fetched: number) => void): Promise<T[]> {
  const CONCURRENCY = 5;
  const slots: (T | null)[] = new Array(n).fill(null);
  let fetched = 0;
  const queue = Array.from({ length: n }, (_, k) => k);
  const workers = Array.from({ length: CONCURRENCY }, async () => {
    while (queue.length > 0) {
      const k = queue.shift();
      if (k === undefined) break;
      try {
        slots[k] = await load(k);
      } catch { /* skip */ } finally {
        fetched++;
        onFetched?.(fetched);
      }
    }
  });
  await Promise.all(workers);
  return slots.filter((x): x is T => x != null);
}

/** A list's pool datasets as runPool and runBasket (stock by stock) load them (rangePoolItem each): a name with no
 *  data or too little history skipped. */
export function rangePoolItems(
  tickers: string[],
  st: { inputSelection: any; freqMode: string; activeIndicators: Indicator[] },
  ctx: { onFetched?: (fetched: number) => void } = {},
): Promise<RangePoolItem[]> {
  return fiveAtATime(tickers.length, (k) => rangePoolItem(tickers[k], st), ctx.onFetched);
}

/** One pair's dataset as runPair and runPairCombo build it: the ratio of the two names' prices on the date axis
 *  (lib/yahooPairsRatio, daily), its highs and lows the ratio itself, and the indicator features on it. null = no
 *  ratio, or under 252 days of it. `onCompute` is runPair's progress line, between the two. */
export async function rangePairDataset(
  a: string, b: string, label: string, activeIndicators: Indicator[], dates: string[], onCompute?: () => void,
): Promise<RangePoolItem | null> {
  const ratio = await (getYahooPairsRatio as any)(a, b, dates);
  if (!ratio || ratio.indices.length < 252) return null;

  const prices = ratio.prices.slice();
  const highs = prices.slice();
  const lows = prices.slice();
  const ratDates = ratio.indices.map((i: number) => dates[i] || "");

  onCompute?.();

  const cache = makeCache();
  const seriesList = activeIndicators.map((ind) =>
    computeIndicatorSeries(ind, prices, highs, lows, cache, ratDates)
  );
  const flat = flattenFeatureMatrix(seriesList, prices.length);
  return { ticker: label, closes: prices, dates: ratDates, featureSeriesFlat: flat, featureSeriesLen: prices.length };
}

/** The page's Pair mode: one pair's search on its ratio, with the walk-forward split when it is on. It throws the
 *  page's own message for a pair with under 252 days. */
export async function rangePairRun(
  a: string, b: string, st: RangeSearchSettings, dates: string[], ctx: { onCompute?: () => void } = {},
): Promise<{ dates: string[]; payload: any; transfers: ArrayBuffer[] }> {
  const d = await rangePairDataset(a, b, "", st.activeIndicators, dates, ctx.onCompute);
  if (!d) {
    throw new Error(`Insufficient pair-ratio history for ${a}/${b} (need ≥252 daily bars).`);
  }
  const payload = {
    mode: "single",
    features: st.activeIndicators,
    horizonDays: st.horizonDays,
    bins: st.bins,
    comboSize: st.comboSize,
    minHits: st.minHits,
    minLift: st.minLiftPct / 100,
    warmupBars: 252,
    walkForward: st.walkForwardEnabled ? { enabled: true, trainPct: st.trainPct / 100 } : undefined,
    single: {
      closes: d.closes,
      dates: d.dates,
      featureSeriesFlat: d.featureSeriesFlat,
      featureSeriesLen: d.featureSeriesLen,
    },
  };
  return { dates: d.dates, payload, transfers: [d.featureSeriesFlat.buffer] };
}

/** The page's Pair Combo mode: each pair's dataset (by its label), a pair with under 252 days skipped. */
export function rangePairComboItems(
  pairs: { a: string; b: string; label: string }[], activeIndicators: Indicator[], dates: string[],
  ctx: { onFetched?: (fetched: number) => void } = {},
): Promise<RangePoolItem[]> {
  return fiveAtATime(pairs.length, (k) => rangePairDataset(pairs[k].a, pairs[k].b, pairs[k].label, activeIndicators, dates), ctx.onFetched);
}

/** The page's Basket mode, combined: one search on the basket's index (lib/basketOhlc, daily bars), with the
 *  walk-forward split when it is on. The basket is built as the other optimizers build theirs
 *  (`buildBasketOhlc(basketTickers, baskets)`): the page had handed getBasketOhlc the ticker list where it takes a
 *  basket, so the server read no names and the combined mode never had bars. It throws the page's own message under
 *  252 bars; `onFetched` is the page's progress line once the index is in. */
export async function rangeBasketRun(
  basket: BasketDef, st: RangeSearchSettings, ctx: { onFetched?: () => void } = {},
): Promise<{ dates: string[]; payload: any; transfers: ArrayBuffer[] }> {
  const combined = await getBasketOhlc(basket);
  if (!combined || combined.closes.length < 252) {
    throw new Error("Insufficient history for basket combined series (need ≥252 bars).");
  }
  ctx.onFetched?.();

  const WARMUP = 252;
  const cache = makeCache();
  const seriesList = st.activeIndicators.map((ind) =>
    computeIndicatorSeries(ind, combined.closes, combined.highs, combined.lows, cache, (combined as any).dates)
  );
  const flat = flattenFeatureMatrix(seriesList, combined.closes.length);

  const payload = {
    mode: "single",
    features: st.activeIndicators,
    horizonDays: st.horizonDays,
    bins: st.bins,
    comboSize: st.comboSize,
    minHits: st.minHits,
    minLift: st.minLiftPct / 100,
    warmupBars: WARMUP,
    walkForward: st.walkForwardEnabled ? { enabled: true, trainPct: st.trainPct / 100 } : undefined,
    single: {
      closes: combined.closes,
      dates: combined.priceDates,
      featureSeriesFlat: flat,
      featureSeriesLen: combined.closes.length,
    },
  };
  return { dates: combined.priceDates, payload, transfers: [flat.buffer] };
}
