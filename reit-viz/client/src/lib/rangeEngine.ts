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
import { RANGE_HORIZONS } from "@/lib/rangeDefaults";

// HARSI feature series. The reconstructed page used to call window.__harsiCompute /
// __harsiLabel, which nothing ever assigned — every harsi_* indicator kind silently
// produced an empty series. Call the library directly.
export const computeHarsi = (closes: number[], highs: number[], lows: number[], opts: any): any => {
  try { return harsiCompute(closes, highs, lows, opts ?? {}); } catch { return {}; }
};
export const harsiIndicatorLabel = (field: string, opts: any): string => {
  const o = opts ?? {};
  const bits = [o.rsiLength != null ? `rsi ${o.rsiLength}` : null, o.stochLength != null ? `stoch ${o.stochLength}` : null].filter(Boolean);
  return `HARSI ${field}${bits.length ? ` (${bits.join(", ")})` : ""}`;
};

// ─── MA compute: the shared 12-type engine (same series Charts plots) ─────────
export const computeAllMAs = (closes: number[], period: number, maType: string, opts: any): (number | null)[] => {
  const t = (MA_TYPES as string[]).includes(maType) ? (maType as MaType) : "SMA";
  return computeMaByType(closes, period, t, opts);
};

export const getMaLabel = (maType: string, period: number, _opts?: any): string => `${maType}(${period})`;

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
export type IndicatorKind =
  | "rsi"
  | "roc"
  | "stoch_k"
  | "stoch_d"
  | "stoch_kd"
  | "ma_slope"
  | "price_vs_ma"
  | "ma_spread"
  | "harsi_rsi"
  | "harsi_ha_close"
  | "harsi_stoch_k"
  | "harsi_stoch_d"
  | "harsi_stoch_kd";

export interface HarsiOpts {
  candleLength?: number;
  candleSmoothing?: number;
  rsiLength?: number;
  rsiSmoothed?: boolean;
  stochLength?: number;
  smoothK?: number;
  smoothD?: number;
  stochFit?: number;
}

export interface Indicator {
  id: string;
  kind: IndicatorKind;
  fmt: string;
  label: string;
  period?: number;
  dPeriod?: number;
  maType?: string;
  maOpts?: Record<string, any>;
  fastMaType?: string;
  fastPeriod?: number;
  fastMaOpts?: Record<string, any>;
  slowMaType?: string;
  slowPeriod?: number;
  slowMaOpts?: Record<string, any>;
  slopeLookback?: number;
  harsi?: HarsiOpts;
  /** "weekly" / "monthly" = compute on weekly / calendar-month bars built from the run's bars and
   *  give each bar the value of the last COMPLETED week / month (no lookahead). Default: the
   *  run's own bars. Used to pair e.g. weekly HARSI RSI with daily HARSI RSI. */
  timeframe?: "weekly" | "monthly";
}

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
export function getFmtType(kind: IndicatorKind): string {
  switch (kind) {
    case "rsi":
    case "stoch_k":
    case "stoch_d":
    case "harsi_rsi":
    case "harsi_ha_close":
    case "harsi_stoch_k":
    case "harsi_stoch_d":
      return "num0";
    case "stoch_kd":
    case "harsi_stoch_kd":
      return "num2";
    case "roc":
    case "ma_slope":
    case "price_vs_ma":
    case "ma_spread":
      return "pct";
    default:
      return "num2";
  }
}

export function getIndicatorLabel(ind: Indicator): string {
  const base = baseIndicatorLabel(ind);
  return ind.timeframe === "weekly" ? `${base} [W]` : ind.timeframe === "monthly" ? `${base} [M]` : base;
}

function baseIndicatorLabel(ind: Indicator): string {
  switch (ind.kind) {
    case "rsi":
      return `RSI(${ind.period ?? 14})`;
    case "roc":
      return `ROC(${ind.period ?? 10})`;
    case "stoch_k":
      return `Stoch %K(${ind.period ?? 14},${ind.dPeriod ?? 3})`;
    case "stoch_d":
      return `Stoch %D(${ind.period ?? 14},${ind.dPeriod ?? 3})`;
    case "stoch_kd":
      return `Stoch %K−%D(${ind.period ?? 14},${ind.dPeriod ?? 3})`;
    case "ma_slope":
      return `${getMaLabel(ind.maType ?? "EMA", ind.period ?? 50, ind.maOpts)} slope(${ind.slopeLookback ?? 5})`;
    case "price_vs_ma":
      return `Px vs ${getMaLabel(ind.maType ?? "SMA", ind.period ?? 50, ind.maOpts)}`;
    case "ma_spread": {
      const fast = getMaLabel(ind.fastMaType ?? "EMA", ind.fastPeriod ?? 20, ind.fastMaOpts);
      const slow = getMaLabel(ind.slowMaType ?? "EMA", ind.slowPeriod ?? 50, ind.slowMaOpts);
      return `${fast} / ${slow} spread`;
    }
    case "harsi_rsi":
      return harsiIndicatorLabel("rsi", ind.harsi);
    case "harsi_ha_close":
      return harsiIndicatorLabel("ha_close", ind.harsi);
    case "harsi_stoch_k":
      return harsiIndicatorLabel("stoch_k", ind.harsi);
    case "harsi_stoch_d":
      return harsiIndicatorLabel("stoch_d", ind.harsi);
    case "harsi_stoch_kd":
      return harsiIndicatorLabel("stoch_kd", ind.harsi);
    default:
      return ind.kind;
  }
}

export let _idCounter = 0;
export function genId(): string {
  _idCounter += 1;
  return `c${Date.now().toString(36)}-${_idCounter.toString(36)}`;
}

export const DEFAULT_HARSI_OPTS: HarsiOpts = {
  candleLength: 14,
  candleSmoothing: 1,
  rsiLength: 7,
  rsiSmoothed: true,
  stochLength: 14,
  smoothK: 3,
  smoothD: 3,
  stochFit: 80,
};

export function createIndicator(kind: IndicatorKind, overrides: Partial<Indicator> = {}): Indicator {
  const base: Indicator = {
    id: genId(),
    kind,
    fmt: getFmtType(kind),
    label: "",
    period: undefined,
    ...overrides,
  };
  switch (kind) {
    case "rsi":
      base.period = base.period ?? 14;
      break;
    case "roc":
      base.period = base.period ?? 10;
      break;
    case "stoch_k":
    case "stoch_d":
    case "stoch_kd":
      base.period = base.period ?? 14;
      base.dPeriod = base.dPeriod ?? 3;
      break;
    case "ma_slope":
      base.maType = base.maType ?? "EMA";
      base.period = base.period ?? 50;
      base.slopeLookback = base.slopeLookback ?? 5;
      break;
    case "price_vs_ma":
      base.maType = base.maType ?? "SMA";
      base.period = base.period ?? 50;
      break;
    case "ma_spread":
      base.fastMaType = base.fastMaType ?? "EMA";
      base.fastPeriod = base.fastPeriod ?? 20;
      base.slowMaType = base.slowMaType ?? "EMA";
      base.slowPeriod = base.slowPeriod ?? 50;
      break;
    case "harsi_rsi":
    case "harsi_ha_close":
    case "harsi_stoch_k":
    case "harsi_stoch_d":
    case "harsi_stoch_kd":
      base.harsi = { ...DEFAULT_HARSI_OPTS, ...base.harsi };
      break;
  }
  base.label = getIndicatorLabel(base);
  return base;
}

export function defaultIndicators(): Indicator[] {
  return [
    createIndicator("rsi", { period: 14 }),
    createIndicator("roc", { period: 20 }),
    createIndicator("stoch_k", { period: 14, dPeriod: 3 }),
    createIndicator("ma_slope", { maType: "EMA", period: 50, slopeLookback: 5 }),
    createIndicator("price_vs_ma", { maType: "SMA", period: 200 }),
    createIndicator("ma_spread", {
      fastMaType: "SMA",
      fastPeriod: 50,
      slowMaType: "SMA",
      slowPeriod: 200,
    }),
  ];
}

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
