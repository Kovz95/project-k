// Universal Hit-Rate Screener — signal catalog.
//
// A declarative registry of every screenable signal across four families
// (technical / event / valuation / pair). Each entry exposes a pure
// `detect(bundle, params, direction)` that returns bar indices into
// `bundle.dates`; the sweep engine feeds those indices into the shared
// backtest kernel (`buildBacktestResult` in EvaluatorPanel), so hit-rate
// semantics are identical across families. For pairs, `bundle.closes` is the
// ratio A÷B and the same detectors apply.
//
// All detectors are cross-into-zone style (previous bar outside the
// condition, current bar inside — the same pattern the optimizer pages use),
// which naturally deduplicates consecutive firings.

import {
  computeSMA,
  computeEMA,
  computeRSI,
  computeMACD,
  computeROC,
  computeBollingerBands,
  computeSlowStochastic,
  computeSupertrend,
  computeDonchian,
  computeWilliamsR,
  type DataPoint,
  type OhlcBar,
} from "@/lib/indicators";
import { computeFracDiff, computeRobustZScore, computeMinMaxNorm, computeRegResidual, computeRollingPercentile, computePctBandPosition, computeWinsorizedZScore, computeIqrPosition, computeRankRoc, computePersistence, computePctileDispersion, computeTDSequential, computeDeMarker, computeTDREI } from "@/lib/quantIndicators";
import { printIndices, GUIDANCE_SLOT } from "@/lib/guidanceMetrics";
import { detectFundSignal, fundSignalMetrics, type FundSignalId } from "@/lib/fundamentalSignals";
import { computeResponseAnalogOnBars } from "@/lib/responseAnalog";
import { walkForwardBreaks, type BreakKind } from "@/lib/keyTechnicals";
import { macdCrosses, normalizeMacdSrConfig, type MacdSrConfig } from "@/lib/macdSrLevels";
import { frameOfDates, trendTemplateHistory, type TrendBar } from "@/lib/trendTemplate";
import { harsiCellSeries, harsiPullbackSeries, pullbackEvents, PULLBACK_RULES, PULLBACK_LABEL, type HarsiCellSeries, type HarsiPullbackSeries, type PullbackVariant } from "@/lib/harsiDeciles";
import { buildReturnTable, forecastSeries, calendarOnly, SR_DEFAULTS } from "@shared/seasonalRank";
import { REGIME_METRIC_NAMES } from "@shared/macroRegimes";
import { barsFor, type BarMode } from "@shared/barMode";
import { getRerateMetric } from "@/lib/valuationRerate";

// Walk-forward break events are direction-agnostic and expensive — compute once
// per bundle + kind, then each direction filters.
const breaksMemo = new WeakMap<SeriesBundle, Map<string, { idx: number; direction: "up" | "down" }[]>>();
function bundleBreaks(b: SeriesBundle, kind: BreakKind): { idx: number; direction: "up" | "down" }[] {
  let m = breaksMemo.get(b);
  if (!m) { m = new Map(); breaksMemo.set(b, m); }
  let ev = m.get(kind);
  if (!ev) {
    ev = walkForwardBreaks({ dates: b.dates, closes: b.closes, highs: b.highs, lows: b.lows, opens: b.opens }, kind);
    m.set(kind, ev);
  }
  return ev;
}
const breakSignal = (kind: BreakKind) => (b: SeriesBundle, _p: Record<string, number | string>, dir: SignalDirection) =>
  bundleBreaks(b, kind).filter((e) => e.direction === (dir === "long" ? "up" : "down")).map((e) => e.idx);

// MACD S/R (lib/macdSrLevels, ChartPrime port): engine knobs from a preset's
// params (fast/slow/signal + MA types), memoized per bundle + config.
export function macdSrConfigOfParams(p: Record<string, number | string>): Partial<MacdSrConfig> {
  const n = (v: unknown, d: number) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : d; };
  return {
    fast: n(p.fast, 12), slow: n(p.slow, 26), signal: n(p.signal, 9),
    oscMa: p.oscMa === "SMA" ? "SMA" : "EMA", sigMa: p.sigMa === "SMA" ? "SMA" : "EMA",
    breakRule: p.breakRule === "close" ? "close" : "wick",
  };
}
const macdSrMemo = new WeakMap<SeriesBundle, Map<string, { idx: number; direction: "up" | "down" }[]>>();
const macdSrBreakSignal = (b: SeriesBundle, p: Record<string, number | string>, dir: SignalDirection) => {
  const cfg = normalizeMacdSrConfig(macdSrConfigOfParams(p));
  const key = JSON.stringify(cfg);
  let m = macdSrMemo.get(b);
  if (!m) { m = new Map(); macdSrMemo.set(b, m); }
  let ev = m.get(key);
  if (!ev) {
    ev = walkForwardBreaks({ dates: b.dates, closes: b.closes, highs: b.highs, lows: b.lows, opens: b.opens }, "macdsr", { macdSrConfig: cfg });
    m.set(key, ev);
  }
  return ev.filter((e) => e.direction === (dir === "long" ? "up" : "down")).map((e) => e.idx);
};
const macdSrCrossSignal = (b: SeriesBundle, p: Record<string, number | string>, dir: SignalDirection) => {
  const cfg = normalizeMacdSrConfig(macdSrConfigOfParams(p));
  return macdCrosses(b.closes, cfg).crosses.filter((x) => x.dir === (dir === "long" ? "up" : "down")).map((x) => x.idx);
};
// Either-direction cross: every bar where MACD crosses its signal line, up or
// down (the script's line-colour flip). `dir` only picks the trade the sweep
// measures after the cross; the signal set is identical for long and short.
const macdSrAnyCrossSignal = (b: SeriesBundle, p: Record<string, number | string>, _dir: SignalDirection) => {
  const cfg = normalizeMacdSrConfig(macdSrConfigOfParams(p));
  return macdCrosses(b.closes, cfg).crosses.map((x) => x.idx);
};
// HARSI weekly × daily decile cell (lib/harsiDeciles.harsiCellSeries): the
// per-name series is direction- and preset-agnostic — compute once per bundle.
// Daily bundles only: the study's weekly leg is built from daily bars, so a
// weekly / monthly resampled bundle (bar-mode sweep) yields no signals.
const harsiCellMemo = new WeakMap<SeriesBundle, HarsiCellSeries | null>();
function bundleHarsiCells(b: SeriesBundle): HarsiCellSeries | null {
  if (harsiCellMemo.has(b)) return harsiCellMemo.get(b)!;
  let out: HarsiCellSeries | null = null;
  const n = b.dates.length;
  if (bundleHasOhlc(b) && n > 60) {
    // Mean calendar spacing of the last 60 bars: daily ≈ 1.4 days.
    const span = (Date.parse(b.dates[n - 1] + "T00:00:00Z") - Date.parse(b.dates[n - 61] + "T00:00:00Z")) / 86400000 / 60;
    if (Number.isFinite(span) && span < 3) {
      out = harsiCellSeries({ ticker: b.subject, dates: b.dates, closes: b.closes, highs: b.highs!, lows: b.lows! }, { weeklyMode: "completed" });
    }
  }
  harsiCellMemo.set(b, out);
  return out;
}
function harsiCellSignal(b: SeriesBundle, p: Record<string, number | string>, dir: SignalDirection): number[] {
  if ((p.side === "short" ? "short" : "long") !== dir) return [];
  const cells = bundleHarsiCells(b);
  if (!cells) return [];
  const src = p.mode === "fixed" ? cells.fixed : cells.own;
  const int = (v: unknown, d: number) => { const x = Number(v); return Number.isFinite(x) ? Math.max(0, Math.min(9, Math.round(x))) : d; };
  const wLo = int(p.wLo, 0), wHi = int(p.wHi, 9), dLo = int(p.dLo, 0), dHi = int(p.dHi, 9);
  const anyDaily = dLo === 0 && dHi === 9;
  // 1 = inside the cell set, 0 = outside, null = no decile yet (a gap:
  // detectCrossings resets, so the end of the burn-in never fires spuriously).
  const zone: (number | null)[] = src.w.map((w, i) => {
    if (w == null) return null;
    const inW = w >= wLo && w <= wHi;
    if (anyDaily) return inW ? 1 : 0;
    const d = src.d[i];
    if (d == null) return null;
    return inW && d >= dLo && d <= dHi ? 1 : 0;
  });
  return detectCrossings(zone, (v) => v === 1);
}

// HARSI pullback (docs/harsi-mtf-study-results.md §5): a candle flip that
// times a dip inside a hot name. Per-name series memoized per bundle + RSI
// length (presets at 14 = the Charts HARSI candles, and 7 = MTF Deciles).
// Daily bundles only, like the decile cell.
const harsiPullbackMemo = new WeakMap<SeriesBundle, Map<number, HarsiPullbackSeries | null>>();
function bundleHarsiPullback(b: SeriesBundle, rsiLength: number): HarsiPullbackSeries | null {
  let m = harsiPullbackMemo.get(b);
  if (!m) { m = new Map(); harsiPullbackMemo.set(b, m); }
  if (m.has(rsiLength)) return m.get(rsiLength)!;
  let out: HarsiPullbackSeries | null = null;
  const n = b.dates.length;
  if (bundleHasOhlc(b) && n > 60) {
    const span = (Date.parse(b.dates[n - 1] + "T00:00:00Z") - Date.parse(b.dates[n - 61] + "T00:00:00Z")) / 86400000 / 60;
    if (Number.isFinite(span) && span < 3) {
      out = harsiPullbackSeries({ ticker: b.subject, dates: b.dates, closes: b.closes, highs: b.highs!, lows: b.lows! }, rsiLength);
    }
  }
  m.set(rsiLength, out);
  return out;
}
const pullbackRange = (v: PullbackVariant) => { const r = PULLBACK_RULES[v]; return { dLo: r.dLo, dHi: r.dHi, wLo: r.wLo, wHi: r.wHi }; };
function harsiPullbackSignal(b: SeriesBundle, p: Record<string, number | string>, dir: SignalDirection): number[] {
  if (dir !== "long") return [];
  const len = Math.max(2, Math.min(100, Math.round(Number(p.rsiLength) || 14)));
  const s = bundleHarsiPullback(b, len);
  if (!s) return [];
  const variant: PullbackVariant = p.variant === "wred" ? "wred" : "dflip";
  const base = PULLBACK_RULES[variant];
  const int = (v: unknown, d: number) => { const x = Number(v); return Number.isFinite(x) ? Math.max(0, Math.min(9, Math.round(x))) : d; };
  return pullbackEvents(s, s.own, { variant, dLo: int(p.dLo, base.dLo), dHi: int(p.dHi, base.dHi), wLo: int(p.wLo, base.wLo), wHi: int(p.wHi, base.wHi) });
}

const MACDSR_PRESETS: ParamPreset[] = [
  { id: "ema12269", label: "12/26/9 EMA", params: { fast: 12, slow: 26, signal: 9, oscMa: "EMA", sigMa: "EMA" } },
  { id: "sma12269", label: "12/26/9 SMA", params: { fast: 12, slow: 26, signal: 9, oscMa: "SMA", sigMa: "SMA" } },
  { id: "fast5135", label: "5/13/5 EMA", params: { fast: 5, slow: 13, signal: 5, oscMa: "EMA", sigMa: "EMA" } },
];

export type SignalFamily = "technical" | "event" | "valuation" | "fundamental" | "pair";
export type SignalDirection = "long" | "short";

export interface SeriesBundle {
  /** "AVB" for singles, "AVB/EQR" for pairs. */
  subject: string;
  dates: string[];
  /** Close series; for pairs this is the ratio A÷B. */
  closes: number[];
  opens?: number[];
  highs?: number[];
  lows?: number[];
  /** May be all-zero (fetchOhlcSeries fallback) — volume signals must gate. */
  volumes?: number[];
  benchCloses?: number[];
  /** Valuation metric series forward-aligned to `dates` (workbook tickers). */
  valuation?: Record<string, (number | null)[]>;
  pair?: { aCloses: number[]; bCloses: number[] };
  /** Bars of this bundle (absent = daily). Set by the sweep's weekly / monthly resampler so a
   *  detector's trading-day constants (a 252-day high, a 63-day average) become bars. */
  barMode?: BarMode;
}

/** A detector's trading-day constant in this bundle's bars (≥ min on weekly / monthly). */
const inBarsB = (b: SeriesBundle, days: number, min = 6): number =>
  b.barMode === "weekly" || b.barMode === "monthly" ? Math.max(min, barsFor(days, b.barMode)) : days;

/** Preset params that are LOOKBACK WINDOWS IN TRADING DAYS (labels like "252d"), per signal.
 *  Weekly / monthly sweeps convert them to bars (paramsForBars); indicator lengths (RSI 14,
 *  MACD, Stochastic, MA-cross, Donchian, Bollinger) are bar-native, as on Charts, and stay.
 *  Every "val.*" signal's `window` is a day window too. */
const DAY_PARAMS: Record<string, string[]> = {
  "tech.zscore_revert": ["window"], "tech.fracdiff_zscore": ["window"], "tech.robustz_revert": ["window"],
  "tech.minmax_extreme": ["window"], "tech.regresid_extreme": ["window"], "tech.pctile_extreme": ["window"],
  "tech.pctspread_extreme": ["window"], "tech.winsorz_revert": ["window"], "tech.iqr_fence": ["window"],
  "tech.rankroc_extreme": ["window", "lookback"], "tech.persistence_band": ["window"], "tech.pctldisp_extreme": ["window"],
  "tech.dist_200ma": ["period"], "tech.momentum_thresh": ["lookback"], "tech.roc_pctile": ["period", "window"],
  "tech.ind_response": ["history"], "event.52wk_break": ["window"],
  "pair.ratio_z": ["window"], "pair.ols_spread_z": ["window"],
};

/** A preset's params on this sweep's bars: day windows → bars (63 → 13 weekly / 6 monthly,
 *  floors 8 / 6). Daily = the params untouched. */
export function paramsForBars(signalId: string, params: Record<string, number | string>, barMode: BarMode | undefined): Record<string, number | string> {
  if (!barMode || barMode === "daily") return params;
  const keys = DAY_PARAMS[signalId] ?? (signalId.startsWith("val.") ? ["window"] : []);
  if (!keys.length) return params;
  const out = { ...params };
  for (const k of keys) {
    const v = Number(out[k]);
    if (Number.isFinite(v) && v > 0) out[k] = Math.max(barMode === "weekly" ? 8 : 6, barsFor(v, barMode));
  }
  return out;
}

export interface ParamPreset {
  id: string;
  label: string;
  params: Record<string, number | string>;
}

export interface CatalogSignal {
  id: string;
  family: SignalFamily;
  label: string;
  mode: "single" | "pair";
  directions: SignalDirection[];
  requires: {
    ohlc?: boolean;
    volume?: boolean;
    valuation?: string[];
    /** The signal runs when ANY of `valuation` is present (concept presets: a
     *  company mapping only some of the concepts still gets those presets);
     *  default = every listed series must be present. */
    valuationAny?: boolean;
  };
  /** Costly signals are excluded from the sweep unless explicitly enabled. */
  costly?: boolean;
  /** Opt-in: left out of the default set (defaultEnabledSignalIds) without being
   *  marked slow — e.g. "Valuation z (any metric)", whose default metric would
   *  only duplicate the fixed P/FFO FY2 signal. */
  defaultOff?: boolean;
  /** Firing-frequency floor for this signal (per year), when it fires rarely by nature
   *  (e.g. on macro regime changes). Only ever lowers the sweep's floor. */
  freqFloorPerYear?: number;
  detect: (
    b: SeriesBundle,
    params: Record<string, number | string>,
    dir: SignalDirection,
  ) => number[];
  paramPresets: ParamPreset[];
  /** Drill-through route for "refine in optimizer". */
  optimizerRoute?: string;
  /** Reads the calendar (seasonality): needs real dates, so it stays off the
   *  Pair Rank ratio judges (lib/pairRankCatalog), whose bundles carry synthetic dates. */
  needsRealDates?: boolean;
}

// ---------------------------------------------------------------------------
// Bundle helpers (memoized per bundle — detectors run ~100+ times per subject)
// ---------------------------------------------------------------------------

const pointsMemo = new WeakMap<SeriesBundle, DataPoint[]>();
const barsMemo = new WeakMap<SeriesBundle, OhlcBar[] | null>();
const indexMemo = new WeakMap<SeriesBundle, Map<string, number>>();

function toPoints(b: SeriesBundle): DataPoint[] {
  let pts = pointsMemo.get(b);
  if (!pts) {
    pts = b.dates.map((time, i) => ({ time, value: b.closes[i] }));
    pointsMemo.set(b, pts);
  }
  return pts;
}

export function bundleHasOhlc(b: SeriesBundle): boolean {
  return !!(b.highs && b.lows && b.opens && b.highs.length === b.closes.length);
}

export function bundleHasVolume(b: SeriesBundle): boolean {
  return !!b.volumes && b.volumes.some((v) => v > 0);
}

function toBars(b: SeriesBundle): OhlcBar[] | null {
  if (barsMemo.has(b)) return barsMemo.get(b)!;
  let bars: OhlcBar[] | null = null;
  if (bundleHasOhlc(b)) {
    bars = b.dates.map((time, i) => ({
      time,
      open: b.opens![i],
      high: b.highs![i],
      low: b.lows![i],
      close: b.closes[i],
    }));
  }
  barsMemo.set(b, bars);
  return bars;
}

/** Seasonal-edge score per bar (shared/seasonalRank), memoised per bundle + span. */
const seasonalMemo = new WeakMap<SeriesBundle, Map<number, (number | null)[]>>();
function seasonalScores(b: SeriesBundle, days: number): (number | null)[] {
  let m = seasonalMemo.get(b);
  if (!m) { m = new Map(); seasonalMemo.set(b, m); }
  let s = m.get(days);
  if (!s) {
    const bars = b.dates.map((date, i) => ({ date: date.slice(0, 10), close: b.closes[i] })).filter((x) => x.close > 0);
    const dates = b.dates.map((d) => d.slice(0, 10));
    const vals = bars.length > 300 ? forecastSeries(calendarOnly(buildReturnTable(bars, days)), dates, { ...SR_DEFAULTS, horizonDays: days }) : null;
    s = dates.map((_, i) => (vals && Number.isFinite(vals[i]) ? vals[i] : null));
    m.set(days, s);
  }
  return s;
}

/** Flat o=h=l=c bars from the bundle's closes — for the close-only quant
 *  transforms (frac-diff / robust-z / min-max / regression residual). */
function closeBars(b: SeriesBundle): OhlcBar[] {
  return b.dates.map((time, i) => ({ time, open: b.closes[i], high: b.closes[i], low: b.closes[i], close: b.closes[i] }));
}

function dateIndex(b: SeriesBundle): Map<string, number> {
  let m = indexMemo.get(b);
  if (!m) {
    m = new Map(b.dates.map((d, i) => [d, i]));
    indexMemo.set(b, m);
  }
  return m;
}

/** Spread a warm-up-trimmed DataPoint[] back onto the full bar axis. */
function alignToBars(b: SeriesBundle, series: DataPoint[]): (number | null)[] {
  const idx = dateIndex(b);
  const out: (number | null)[] = new Array(b.dates.length).fill(null);
  for (const p of series) {
    const i = idx.get(p.time);
    if (i !== undefined) out[i] = p.value;
  }
  return out;
}

/**
 * Cross-into-zone detector: fire at bar i when `inZone` flips false→true.
 * A null value resets state (no firing across gaps).
 */
function detectCrossings(
  values: (number | null)[],
  inZone: (v: number) => boolean,
): number[] {
  const out: number[] = [];
  let prev: boolean | null = null;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || !Number.isFinite(v)) {
      prev = null;
      continue;
    }
    const cur = inZone(v);
    if (prev === false && cur) out.push(i);
    prev = cur;
  }
  return out;
}

/** Fire when a[i] crosses above b[i] (long) — pass swapped for crosses-below. */
function detectSeriesCross(
  a: (number | null)[],
  bSeries: (number | null)[],
): number[] {
  const out: number[] = [];
  let prevAbove: boolean | null = null;
  for (let i = 0; i < a.length; i++) {
    const av = a[i];
    const bv = bSeries[i];
    if (av === null || bv === null) {
      prevAbove = null;
      continue;
    }
    const above = av > bv;
    if (prevAbove === false && above) out.push(i);
    prevAbove = above;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Local math helpers (module-private in their source pages — small copies)
// ---------------------------------------------------------------------------

/** Rolling z-score of closes vs their own rolling mean/std. */
function rollingZScore(values: number[], window: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    sumSq += values[i] * values[i];
    if (i >= window) {
      const old = values[i - window];
      sum -= old;
      sumSq -= old * old;
    }
    if (i >= window - 1) {
      const mean = sum / window;
      const variance = Math.max(0, sumSq / window - mean * mean);
      const std = Math.sqrt(variance);
      out[i] = std > 0 ? (values[i] - mean) / std : null;
    }
  }
  return out;
}

/** Trailing-return momentum: close[i]/close[i-lookback] − 1. */
function momentumReturn(closes: number[], lookback: number): (number | null)[] {
  const out: (number | null)[] = new Array(closes.length).fill(null);
  for (let i = lookback; i < closes.length; i++) {
    const base = closes[i - lookback];
    if (base > 0) out[i] = closes[i] / base - 1;
  }
  return out;
}

/** Percentile rank (0–100) of values[i] within the trailing `window` values. */
function rollingPercentileRank(
  values: (number | null)[],
  window: number,
): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  for (let i = window; i < values.length; i++) {
    const cur = values[i];
    if (cur === null) continue;
    let below = 0;
    let n = 0;
    for (let j = i - window; j < i; j++) {
      const v = values[j];
      if (v === null) continue;
      n++;
      if (v < cur) below++;
    }
    if (n >= Math.floor(window / 2)) out[i] = (100 * below) / n;
  }
  return out;
}

/** Rolling SMA on a raw number[] aligned to the same indices. */
function rollingMean(values: number[], window: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= window) sum -= values[i - window];
    if (i >= window - 1) out[i] = sum / window;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Technical family (12 signals)
// ---------------------------------------------------------------------------

const technicalSignals: CatalogSignal[] = [
  {
    // Minervini Trend Template (docs/minervini-trend-template-plan.md P4) on the
    // 7 price criteria C1–C7 (C8 RS is a cross-name rank, not per bar). Long =
    // the bar the count reaches 7 (enters the template); short = the bar it drops
    // out from 7. Frame from bar spacing, so weekly bar mode uses 10/30/40 weeks.
    id: "tech.trend_template",
    family: "technical",
    label: "Trend Template (Minervini)",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/trend-template",
    paramPresets: [
      { id: "book", label: "Book (30% / 25% / 1 mo)", params: { aboveLow: 30, withinHigh: 25, slopeMonths: 1 } },
      { id: "strict", label: "Strict (200 up 4 mo)", params: { aboveLow: 30, withinHigh: 25, slopeMonths: 4 } },
      { id: "loose", label: "Loose (25% / 30%)", params: { aboveLow: 25, withinHigh: 30, slopeMonths: 1 } },
    ],
    detect: (b, p, dir) => {
      const frame = frameOfDates(b.dates);
      if (!frame) return [];
      const hasHL = bundleHasOhlc(b);
      const bars: TrendBar[] = b.dates.map((t, i) => (hasHL ? { time: t, close: b.closes[i], high: b.highs![i], low: b.lows![i] } : { time: t, close: b.closes[i] }));
      const count = trendTemplateHistory(bars, frame, { aboveLowPct: Number(p.aboveLow), withinHighPct: Number(p.withinHigh), rsMin: 70, slopeMonths: Number(p.slopeMonths) });
      return detectCrossings(count, dir === "long" ? (v) => v === 7 : (v) => v < 7);
    },
  },
  {
    id: "tech.zscore_revert",
    family: "technical",
    label: "Price z-score extreme",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/z-optimizer",
    paramPresets: [
      { id: "w63z2", label: "63d, ±2σ", params: { window: 63, z: 2 } },
      { id: "w126z2", label: "126d, ±2σ", params: { window: 126, z: 2 } },
      { id: "w252z15", label: "252d, ±1.5σ", params: { window: 252, z: 1.5 } },
    ],
    detect: (b, p, dir) => {
      const z = rollingZScore(b.closes, Number(p.window));
      const lim = Number(p.z);
      return detectCrossings(z, dir === "long" ? (v) => v <= -lim : (v) => v >= lim);
    },
  },
  {
    // Fractionally-difference ln(price) (stationary, keeps long memory) then
    // take the rolling z-score of that series and fire on ±z extremes. Sweeps
    // the frac-diff order d alongside the z window/threshold — the "frac-diff →
    // z-score" pipeline, searched across the universe.
    id: "tech.fracdiff_zscore",
    family: "technical",
    label: "Frac-diff z-score extreme",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/z-optimizer",
    paramPresets: [
      { id: "d40w126z2", label: "d0.4, 126d, ±2σ", params: { d: 0.4, window: 126, z: 2 } },
      { id: "d30w126z2", label: "d0.3, 126d, ±2σ", params: { d: 0.3, window: 126, z: 2 } },
      { id: "d50w126z2", label: "d0.5, 126d, ±2σ", params: { d: 0.5, window: 126, z: 2 } },
      { id: "d40w252z15", label: "d0.4, 252d, ±1.5σ", params: { d: 0.4, window: 252, z: 1.5 } },
    ],
    detect: (b, p, dir) => {
      const bars: OhlcBar[] = b.dates.map((time, i) => ({
        time, open: b.closes[i], high: b.closes[i], low: b.closes[i], close: b.closes[i],
      }));
      const fd = computeFracDiff(bars, Number(p.d));
      if (fd.length === 0) return [];
      const z = rollingZScore(fd.map((pt) => pt.value), Number(p.window));
      const idx = dateIndex(b);
      const aligned: (number | null)[] = new Array(b.dates.length).fill(null);
      for (let i = 0; i < fd.length; i++) {
        const j = idx.get(fd[i].time as string);
        const zv = z[i];
        if (j !== undefined && zv !== null && Number.isFinite(zv)) aligned[j] = zv;
      }
      const lim = Number(p.z);
      return detectCrossings(aligned, dir === "long" ? (v) => v <= -lim : (v) => v >= lim);
    },
  },
  {
    // Robust (median/MAD) z-score extreme — outlier-resistant cousin of
    // tech.zscore_revert; a single gap won't inflate the scale and mute later
    // extremes. Fires on ±z crossings.
    id: "tech.robustz_revert",
    family: "technical",
    label: "Robust z-score extreme (MAD)",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/z-optimizer",
    paramPresets: [
      { id: "rz63z2", label: "63d, ±2σ", params: { window: 63, z: 2 } },
      { id: "rz126z2", label: "126d, ±2σ", params: { window: 126, z: 2 } },
      { id: "rz252z2", label: "252d, ±2σ", params: { window: 252, z: 2 } },
    ],
    detect: (b, p, dir) => {
      const rz = alignToBars(b, computeRobustZScore(closeBars(b), Number(p.window)));
      const lim = Number(p.z);
      return detectCrossings(rz, dir === "long" ? (v) => v <= -lim : (v) => v >= lim);
    },
  },
  {
    // Min-max (0–100) band extreme — linear position within the rolling range
    // (Stochastic %K on any source). Long when it crosses below the low band
    // (near the range floor), short above the high band.
    id: "tech.minmax_extreme",
    family: "technical",
    label: "Min-max range extreme",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    paramPresets: [
      { id: "mm63", label: "63d, 20/80", params: { window: 63, lo: 20, hi: 80 } },
      { id: "mm126", label: "126d, 20/80", params: { window: 126, lo: 20, hi: 80 } },
      { id: "mm252", label: "252d, 10/90", params: { window: 252, lo: 10, hi: 90 } },
    ],
    detect: (b, p, dir) => {
      const mm = alignToBars(b, computeMinMaxNorm(closeBars(b), Number(p.window)));
      return detectCrossings(mm, dir === "long" ? (v) => v <= Number(p.lo) : (v) => v >= Number(p.hi));
    },
  },
  {
    // Regression residual (detrend) extreme — % deviation from the local
    // log-linear trend. Long when price is >pct BELOW trend, short when >pct
    // above. The mean-reversion companion to the RS-slope trend signals.
    id: "tech.regresid_extreme",
    family: "technical",
    label: "Detrend residual extreme",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/z-optimizer",
    paramPresets: [
      { id: "rr63p8", label: "63d, ±8%", params: { window: 63, pct: 8 } },
      { id: "rr126p10", label: "126d, ±10%", params: { window: 126, pct: 10 } },
      { id: "rr252p12", label: "252d, ±12%", params: { window: 252, pct: 12 } },
    ],
    detect: (b, p, dir) => {
      const rr = alignToBars(b, computeRegResidual(closeBars(b), Number(p.window)));
      const pct = Number(p.pct);
      return detectCrossings(rr, dir === "long" ? (v) => v <= -pct : (v) => v >= pct);
    },
  },
  {
    // Percentile-rank band extreme — RANK position of price within its window
    // (outlier-resistant vs min-max's linear position). Long when it crosses
    // below the low percentile, short above the high.
    id: "tech.pctile_extreme",
    family: "technical",
    label: "Percentile-rank extreme",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/z-optimizer",
    paramPresets: [
      { id: "pr63", label: "63d, 20/80", params: { window: 63, lo: 20, hi: 80 } },
      { id: "pr126", label: "126d, 20/80", params: { window: 126, lo: 20, hi: 80 } },
      { id: "pr252", label: "252d, 10/90", params: { window: 252, lo: 10, hi: 90 } },
    ],
    detect: (b, p, dir) => {
      const pr = alignToBars(b, computeRollingPercentile(closeBars(b), Number(p.window)));
      return detectCrossings(pr, dir === "long" ? (v) => v <= Number(p.lo) : (v) => v >= Number(p.hi));
    },
  },
  {
    // Percentile-band position (winsorized min-max): where the value sits within
    // its rolling P20–P80 band. Long when it crosses below the low band, short
    // above the high — outlier-robust vs true-range min-max.
    id: "tech.pctspread_extreme",
    family: "technical",
    label: "Percentile-band position extreme",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/z-optimizer",
    paramPresets: [
      { id: "ps63", label: "63d, 20/80", params: { window: 63, lo: 20, hi: 80 } },
      { id: "ps126", label: "126d, 20/80", params: { window: 126, lo: 20, hi: 80 } },
      { id: "ps252", label: "252d, 10/90", params: { window: 252, lo: 10, hi: 90 } },
    ],
    detect: (b, p, dir) => {
      const pos = alignToBars(b, computePctBandPosition(closeBars(b), Number(p.window)));
      return detectCrossings(pos, dir === "long" ? (v) => v <= Number(p.lo) : (v) => v >= Number(p.hi));
    },
  },
  {
    // Winsorized z extreme — clip the tails, robust mean/σ, raw value vs it.
    id: "tech.winsorz_revert",
    family: "technical",
    label: "Winsorized z-score extreme",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/z-optimizer",
    paramPresets: [
      { id: "wz63z2", label: "63d, ±2σ", params: { window: 63, z: 2 } },
      { id: "wz126z2", label: "126d, ±2σ", params: { window: 126, z: 2 } },
      { id: "wz252z2", label: "252d, ±2σ", params: { window: 252, z: 2 } },
    ],
    detect: (b, p, dir) => {
      const wz = alignToBars(b, computeWinsorizedZScore(closeBars(b), Number(p.window)));
      const lim = Number(p.z);
      return detectCrossings(wz, dir === "long" ? (v) => v <= -lim : (v) => v >= lim);
    },
  },
  {
    // Tukey-fence breach — value beyond Q3+mult·IQR (short) or Q1−mult·IQR
    // (long). IQR position puts those fences at (1+mult)·100 / −mult·100.
    id: "tech.iqr_fence",
    family: "technical",
    label: "IQR / Tukey-fence outlier",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/z-optimizer",
    paramPresets: [
      { id: "iq126m15", label: "126d, 1.5·IQR", params: { window: 126, mult: 1.5 } },
      { id: "iq252m15", label: "252d, 1.5·IQR", params: { window: 252, mult: 1.5 } },
      { id: "iq126m3", label: "126d, 3·IQR (far)", params: { window: 126, mult: 3 } },
    ],
    detect: (b, p, dir) => {
      const pos = alignToBars(b, computeIqrPosition(closeBars(b), Number(p.window)));
      const m = Number(p.mult);
      const upper = (1 + m) * 100, lower = -m * 100;
      return detectCrossings(pos, dir === "long" ? (v) => v <= lower : (v) => v >= upper);
    },
  },
  {
    // Rank rate-of-change extreme — the percentile rank moved > thr points over
    // `lookback` bars (rank momentum). Long on a fast drop, short on a fast rise.
    id: "tech.rankroc_extreme",
    family: "technical",
    label: "Rank rate-of-change extreme",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/z-optimizer",
    paramPresets: [
      { id: "rr63l10", label: "63d, Δ10, ±40", params: { window: 63, lookback: 10, thr: 40 } },
      { id: "rr126l20", label: "126d, Δ20, ±40", params: { window: 126, lookback: 20, thr: 40 } },
      { id: "rr63l5", label: "63d, Δ5, ±50", params: { window: 63, lookback: 5, thr: 50 } },
    ],
    detect: (b, p, dir) => {
      const rr = alignToBars(b, computeRankRoc(closeBars(b), Number(p.window), Number(p.lookback)));
      const thr = Number(p.thr);
      return detectCrossings(rr, dir === "long" ? (v) => v <= -thr : (v) => v >= thr);
    },
  },
  {
    // Band persistence — value has been stuck past the ±pct percentile band for
    // `run` consecutive bars. Long after a low-band run, short after a high one.
    id: "tech.persistence_band",
    family: "technical",
    label: "Band-persistence run",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    paramPresets: [
      { id: "pb63r5", label: "63d, 20%, 5 bars", params: { window: 63, pct: 20, run: 5 } },
      { id: "pb126r5", label: "126d, 20%, 5 bars", params: { window: 126, pct: 20, run: 5 } },
      { id: "pb63r3", label: "63d, 10%, 3 bars", params: { window: 63, pct: 10, run: 3 } },
    ],
    detect: (b, p, dir) => {
      const pers = alignToBars(b, computePersistence(closeBars(b), Number(p.window), Number(p.pct)));
      const run = Number(p.run);
      return detectCrossings(pers, dir === "long" ? (v) => v <= -run : (v) => v >= run);
    },
  },
  {
    // Inter-percentile dispersion (P90−P10 as % of median) z-scored vs its own
    // history — a robust volatility-regime read. long = COMPRESSION (z low,
    // ranges narrow → coiling), short = EXPANSION (z high, ranges wide).
    id: "tech.pctldisp_extreme",
    family: "technical",
    label: "Percentile-dispersion regime",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/z-optimizer",
    paramPresets: [
      { id: "pd63z15", label: "63d, ±1.5σ", params: { window: 63, z: 1.5 } },
      { id: "pd126z2", label: "126d, ±2σ", params: { window: 126, z: 2 } },
      { id: "pd252z2", label: "252d, ±2σ", params: { window: 252, z: 2 } },
    ],
    detect: (b, p, dir) => {
      const disp = computePctileDispersion(closeBars(b), Number(p.window));
      if (disp.length === 0) return [];
      const z = rollingZScore(disp.map((d) => d.value), Number(p.window));
      const idx = dateIndex(b);
      const aligned: (number | null)[] = new Array(b.dates.length).fill(null);
      for (let i = 0; i < disp.length; i++) {
        const j = idx.get(disp[i].time as string);
        const zv = z[i];
        if (j !== undefined && zv !== null && Number.isFinite(zv)) aligned[j] = zv;
      }
      const lim = Number(p.z);
      return detectCrossings(aligned, dir === "long" ? (v) => v <= -lim : (v) => v >= lim);
    },
  },
  {
    // DeMark TD Sequential Setup completion (9). A BUY setup (9 down-closes) is
    // bullish exhaustion → long; a SELL setup → short.
    id: "tech.td_setup9",
    family: "technical",
    label: "TD Sequential Setup 9",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    paramPresets: [{ id: "s9", label: "Setup 9", params: {} }],
    detect: (b, dir_p, dir) => {
      const bars = toBars(b) ?? closeBars(b);
      const seq = computeTDSequential(bars);
      const want = dir === "long" ? "buy" : "sell";
      const idx = dateIndex(b);
      const out: number[] = [];
      for (const m of seq) if (m.phase === "setup" && m.count === 9 && m.side === want) { const j = idx.get(m.time as string); if (j !== undefined) out.push(j); }
      return out;
    },
  },
  {
    // TD Sequential Countdown completion (13) — the stronger exhaustion signal.
    id: "tech.td_countdown13",
    family: "technical",
    label: "TD Sequential Countdown 13",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    paramPresets: [
      { id: "cd", label: "Countdown 13", params: { combo: 0 } },
      { id: "cdc", label: "Combo 13 (stricter)", params: { combo: 1 } },
    ],
    detect: (b, p, dir) => {
      const bars = toBars(b) ?? closeBars(b);
      const seq = computeTDSequential(bars, 0, 0, Number(p.combo) || 0);
      const want = dir === "long" ? "buy" : "sell";
      const idx = dateIndex(b);
      const out: number[] = [];
      for (const m of seq) if (m.phase === "countdown" && m.count === 13 && m.side === want) { const j = idx.get(m.time as string); if (j !== undefined) out.push(j); }
      return out;
    },
  },
  {
    // TD DeMarker overbought/oversold — long on oversold, short on overbought.
    id: "tech.demarker_extreme",
    family: "technical",
    label: "TD DeMarker extreme",
    mode: "single",
    directions: ["long", "short"],
    // DeMarker is a high/low range oscillator — on close-only bars
    // (high = low = close) it degenerates, so require real OHLC.
    requires: { ohlc: true },
    paramPresets: [
      { id: "dem13", label: "DeM 13, 0.3/0.7", params: { period: 13, low: 0.3, high: 0.7 } },
      { id: "dem13x", label: "DeM 13, 0.2/0.8", params: { period: 13, low: 0.2, high: 0.8 } },
      { id: "dem21", label: "DeM 21, 0.3/0.7", params: { period: 21, low: 0.3, high: 0.7 } },
    ],
    detect: (b, p, dir) => {
      const bars = toBars(b) ?? closeBars(b);
      const dem = alignToBars(b, computeDeMarker(bars, Number(p.period)));
      return detectCrossings(dem, dir === "long" ? (v) => v <= Number(p.low) : (v) => v >= Number(p.high));
    },
  },
  {
    // TD REI momentum extreme — long when REI is deeply negative (down-expansion
    // exhausted), short when deeply positive.
    id: "tech.rei_extreme",
    family: "technical",
    label: "TD REI extreme",
    mode: "single",
    directions: ["long", "short"],
    requires: { ohlc: true },
    paramPresets: [
      { id: "rei5_40", label: "REI 5, ±40", params: { period: 5, thr: 40 } },
      { id: "rei5_45", label: "REI 5, ±45", params: { period: 5, thr: 45 } },
      { id: "rei8_40", label: "REI 8, ±40", params: { period: 8, thr: 40 } },
    ],
    detect: (b, p, dir) => {
      const bars = toBars(b) ?? closeBars(b);
      const rei = alignToBars(b, computeTDREI(bars, Number(p.period)));
      const thr = Number(p.thr);
      return detectCrossings(rei, dir === "long" ? (v) => v <= -thr : (v) => v >= thr);
    },
  },
  {
    id: "tech.rsi_extreme",
    family: "technical",
    label: "RSI extreme",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/rsi-regime",
    paramPresets: [
      { id: "r14_30", label: "RSI(14) 30/70", params: { period: 14, low: 30, high: 70 } },
      { id: "r14_25", label: "RSI(14) 25/75", params: { period: 14, low: 25, high: 75 } },
      { id: "r7_20", label: "RSI(7) 20/80", params: { period: 7, low: 20, high: 80 } },
    ],
    detect: (b, p, dir) => {
      const rsi = alignToBars(b, computeRSI(toPoints(b), Number(p.period)));
      return dir === "long"
        ? detectCrossings(rsi, (v) => v <= Number(p.low))
        : detectCrossings(rsi, (v) => v >= Number(p.high));
    },
  },
  {
    id: "tech.ma_cross",
    family: "technical",
    label: "MA crossover",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/ma-crossover",
    paramPresets: [
      { id: "s20_50", label: "SMA 20/50", params: { type: "sma", fast: 20, slow: 50 } },
      { id: "s50_200", label: "SMA 50/200", params: { type: "sma", fast: 50, slow: 200 } },
      { id: "e10_30", label: "EMA 10/30", params: { type: "ema", fast: 10, slow: 30 } },
    ],
    detect: (b, p, dir) => {
      const pts = toPoints(b);
      const fn = p.type === "ema" ? computeEMA : computeSMA;
      const fast = alignToBars(b, fn(pts, Number(p.fast)));
      const slow = alignToBars(b, fn(pts, Number(p.slow)));
      return dir === "long" ? detectSeriesCross(fast, slow) : detectSeriesCross(slow, fast);
    },
  },
  {
    id: "tech.dist_200ma",
    family: "technical",
    label: "% from 200d MA extreme",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    paramPresets: [
      { id: "d10", label: "±10%", params: { dist: 10, period: 200 } },
      { id: "d15", label: "±15%", params: { dist: 15, period: 200 } },
    ],
    detect: (b, p, dir) => {
      const ma = rollingMean(b.closes, Number(p.period) || 200);
      const dist: (number | null)[] = b.closes.map((c, i) => {
        const m = ma[i];
        return m && m > 0 ? (100 * (c - m)) / m : null;
      });
      const d = Number(p.dist);
      return detectCrossings(dist, dir === "long" ? (v) => v <= -d : (v) => v >= d);
    },
  },
  {
    id: "tech.momentum_thresh",
    family: "technical",
    label: "Momentum zero-cross",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/momentum",
    paramPresets: [
      { id: "lb63", label: "3M lookback", params: { lookback: 63 } },
      { id: "lb126", label: "6M lookback", params: { lookback: 126 } },
    ],
    detect: (b, p, dir) => {
      const mom = momentumReturn(b.closes, Number(p.lookback));
      return detectCrossings(mom, dir === "long" ? (v) => v >= 0 : (v) => v < 0);
    },
  },
  {
    id: "tech.roc_pctile",
    family: "technical",
    label: "ROC percentile extreme",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/roc-optimizer",
    paramPresets: [
      { id: "roc21", label: "ROC(21), 252d pctile ≤10/≥90", params: { period: 21, window: 252, lo: 10, hi: 90 } },
      { id: "roc63", label: "ROC(63), 252d pctile ≤10/≥90", params: { period: 63, window: 252, lo: 10, hi: 90 } },
    ],
    detect: (b, p, dir) => {
      const roc = alignToBars(b, computeROC(toPoints(b), Number(p.period)));
      const pct = rollingPercentileRank(roc, Number(p.window));
      const lo = Number(p.lo ?? 10), hi = Number(p.hi ?? 90);
      return detectCrossings(pct, dir === "long" ? (v) => v <= lo : (v) => v >= hi);
    },
  },
  {
    id: "tech.slow_stoch",
    family: "technical",
    label: "Slow Stochastic reversal",
    mode: "single",
    directions: ["long", "short"],
    requires: { ohlc: true },
    optimizerRoute: "/slow-stoch-optimizer",
    paramPresets: [
      { id: "k14", label: "(14,3,3) 20/80", params: { k: 14, d: 3, slowing: 3, os: 20, ob: 80 } },
      { id: "k21", label: "(21,5,5) 20/80", params: { k: 21, d: 5, slowing: 5, os: 20, ob: 80 } },
    ],
    detect: (b, p, dir) => {
      const bars = toBars(b);
      if (!bars) return [];
      const { k } = computeSlowStochastic(bars, Number(p.k), Number(p.d), Number(p.slowing));
      const kAligned = alignToBars(b, k);
      const os = Number(p.os ?? 20), ob = Number(p.ob ?? 80);
      // Long = %K crosses up through the OS line (exits oversold); short =
      // crosses down through the OB line. detectCrossings fires on the
      // false→true transition of the zone test, which is exactly the cross.
      return dir === "long"
        ? detectCrossings(kAligned, (v) => v >= os)
        : detectCrossings(kAligned, (v) => v <= ob);
    },
  },
  {
    // Price is responding LESS to the current indicator leg than it did on this
    // stock's own comparable past legs (lib/responseAnalog). Long = indicator
    // is in a DOWN-leg and price refuses to fall with it (bullish divergence);
    // short = indicator in an UP-leg and price isn't rallying.
    id: "tech.ind_response",
    family: "technical",
    label: "Indicator Response (price lagging)",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    // Presets pin an explicit `reversal` (indicator units: ~0.8 σ of RSI−50,
    // ~1.3× that for HARSI's ±80 scale) so the backtest is strictly causal —
    // the auto threshold (reversal 0) is a whole-series std-dev, which would let
    // future bars decide which past legs count.
    paramPresets: [
      { id: "rsi14_h500_p20", label: "RSI14 · 2y · pctile<20", params: { source: 0, period: 14, history: 500, reversal: 10, pct: 20, minMove: 10, minAnalogs: 5 } },
      { id: "rsi14_h1250_p20", label: "RSI14 · 5y · pctile<20", params: { source: 0, period: 14, history: 1250, reversal: 10, pct: 20, minMove: 10, minAnalogs: 5 } },
      { id: "rsi14_h1250_p10", label: "RSI14 · 5y · pctile<10", params: { source: 0, period: 14, history: 1250, reversal: 10, pct: 10, minMove: 10, minAnalogs: 5 } },
      { id: "harsi14_h1250_p20", label: "HARSI14 · 5y · pctile<20", params: { source: 1, period: 14, history: 1250, reversal: 16, pct: 20, minMove: 16, minAnalogs: 5 } },
    ],
    detect: (b, p, dir) => {
      const bars = toBars(b) ?? closeBars(b);
      const out = computeResponseAnalogOnBars(bars, Number(p.source ?? 0), Number(p.period ?? 14), {
        history: Number(p.history ?? 500), reversal: Number(p.reversal ?? 0), minAnalogs: Number(p.minAnalogs ?? 3),
      });
      const wantDir = dir === "long" ? -1 : 1;
      const pct = Number(p.pct ?? 20), minMove = Number(p.minMove ?? 0);
      // Zone = under-responding on a leg of the wanted direction that is big
      // enough to mean something; the cross into the zone is the firing. A bar
      // without a percentile (too few analogs yet, warm-up) is OUT of the zone
      // — not a gap — so the first qualifying bar of a leg still fires.
      const zone: number[] = out.pctile.map((v, i) => {
        if (v == null) return 0;
        const ok = out.legDir[i] === wantDir && (out.legMove[i] ?? 0) >= minMove && v < pct;
        return ok ? 1 : 0;
      });
      return detectCrossings(zone, (v) => v === 1);
    },
  },
  {
    id: "tech.bollinger_touch",
    family: "technical",
    label: "Bollinger band touch",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/oscillators",
    paramPresets: [
      { id: "b20_2", label: "(20, 2σ)", params: { period: 20, mult: 2 } },
      { id: "b20_25", label: "(20, 2.5σ)", params: { period: 20, mult: 2.5 } },
    ],
    detect: (b, p, dir) => {
      const { upper, lower } = computeBollingerBands(toPoints(b), Number(p.period), Number(p.mult));
      const closes: (number | null)[] = b.closes.slice();
      return dir === "long"
        ? detectSeriesCross(alignToBars(b, lower), closes)
        : detectSeriesCross(closes, alignToBars(b, upper));
    },
  },
  {
    id: "tech.macd_cross",
    family: "technical",
    label: "MACD signal cross",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/oscillators",
    paramPresets: [{ id: "m12_26_9", label: "(12,26,9)", params: { fast: 12, slow: 26, signal: 9 } }],
    detect: (b, p, dir) => {
      const { macdLine, signalLine } = computeMACD(toPoints(b), Number(p.fast), Number(p.slow), Number(p.signal));
      const m = alignToBars(b, macdLine);
      const s = alignToBars(b, signalLine);
      return dir === "long" ? detectSeriesCross(m, s) : detectSeriesCross(s, m);
    },
  },
  {
    id: "tech.supertrend_flip",
    family: "technical",
    label: "Supertrend flip",
    mode: "single",
    directions: ["long", "short"],
    requires: { ohlc: true },
    paramPresets: [
      { id: "st10_3", label: "(10, 3)", params: { period: 10, mult: 3 } },
      { id: "st14_2", label: "(14, 2)", params: { period: 14, mult: 2 } },
    ],
    detect: (b, p, dir) => {
      const bars = toBars(b);
      if (!bars) return [];
      const st = computeSupertrend(bars, Number(p.period), Number(p.mult));
      const trend = alignToBars(
        b,
        st.map((d) => ({ time: d.time, value: d.trend })),
      );
      const want = dir === "long" ? 1 : -1;
      return detectCrossings(trend, (v) => v === want);
    },
  },
  {
    id: "tech.donchian_break",
    family: "technical",
    label: "Donchian channel break",
    mode: "single",
    directions: ["long", "short"],
    requires: { ohlc: true },
    optimizerRoute: "/range-optimizer",
    paramPresets: [
      { id: "dc20", label: "20d", params: { period: 20 } },
      { id: "dc55", label: "55d", params: { period: 55 } },
    ],
    detect: (b, p, dir) => {
      const bars = toBars(b);
      if (!bars) return [];
      const { upper, lower } = computeDonchian(bars, Number(p.period));
      // Break = close beyond the channel of the window ending at the PRIOR bar.
      const up = alignToBars(b, upper);
      const lo = alignToBars(b, lower);
      const shift = (arr: (number | null)[]) => [null, ...arr.slice(0, -1)];
      const closes: (number | null)[] = b.closes.slice();
      return dir === "long"
        ? detectSeriesCross(closes, shift(up))
        : detectSeriesCross(shift(lo), closes);
    },
  },
  {
    id: "tech.williams_r",
    family: "technical",
    label: "Williams %R reversal",
    mode: "single",
    directions: ["long", "short"],
    requires: { ohlc: true },
    optimizerRoute: "/oscillators",
    paramPresets: [{ id: "wr14", label: "(14) −80/−20", params: { period: 14, low: -80, high: -20 } }],
    detect: (b, p, dir) => {
      const bars = toBars(b);
      if (!bars) return [];
      const wr = alignToBars(b, computeWilliamsR(bars, Number(p.period)));
      // Long = crosses up through low (exits oversold); short = crosses down
      // through high (exits overbought).
      return dir === "long"
        ? detectCrossings(wr, (v) => v >= Number(p.low))
        : detectCrossings(wr, (v) => v <= Number(p.high));
    },
  },
  {
    // HARSI weekly × daily decile cell (lib/harsiDeciles — the same per-name
    // series the HARSI Optimizer › Deciles study grids). Zone signal: fires on
    // the bar the name ENTERS the target cell set (previous bar outside, this
    // bar inside), never again while it stays there. Weekly = last COMPLETED
    // week (no lookahead); own-history deciles are expanding-window (252-bar
    // burn-in), fixed = 10-point RSI bands. Deciles are 0-based in params
    // (labels say D1–D10). Each preset trades ONE side (`side`): the other
    // direction returns no signals, so it never forms a row.
    id: "tech.harsi_mtf_cell",
    family: "technical",
    label: "HARSI weekly × daily decile",
    mode: "single",
    directions: ["long", "short"],
    // HARSI builds Heikin-Ashi candles from high / low (also keeps it off the
    // close-only pair-ratio judges, which have no dates or bars).
    requires: { ohlc: true },
    optimizerRoute: "/harsi-optimizer",
    paramPresets: [
      { id: "w1_any", label: "Weekly washed out (W D1, any daily)", params: { mode: "own", side: "long", wLo: 0, wHi: 0, dLo: 0, dHi: 9 } },
      { id: "w1_d13", label: "Weekly washed out, daily washed out (W D1 × D D1–D3)", params: { mode: "own", side: "long", wLo: 0, wHi: 0, dLo: 0, dHi: 2 } },
      { id: "w10_any", label: "Weekly stretched (W D10, any daily)", params: { mode: "own", side: "short", wLo: 9, wHi: 9, dLo: 0, dHi: 9 } },
      // A SHORT bet on the stretched weekly. The 2026-11-19 study found hot-weekly
      // + cooled-daily names did better than peers, not worse — the long version
      // is "HARSI pullback" below. Id and side kept so saved alerts don't change.
      { id: "w10_d13", label: "Weekly stretched, daily dip — short (W D10 × D D1–D3)", params: { mode: "own", side: "short", wLo: 9, wHi: 9, dLo: 0, dHi: 2 } },
      // Fixed bands: decile k = RSI in [10k, 10k+10) → RSI < 20 = 0–1, RSI < 30 = 0–2.
      { id: "fx_w20_d30", label: "Fixed: weekly RSI < 20 × daily RSI < 30", params: { mode: "fixed", side: "long", wLo: 0, wHi: 1, dLo: 0, dHi: 2 } },
    ],
    detect: harsiCellSignal,
  },
  {
    // HARSI pullback (docs/harsi-mtf-study-results.md §5–6): a weekly candle
    // turning RED while the weekly is in its top fifth (the robust one: +42 bp
    // / 1M vs peers at RSI 14, +70 at RSI 7, positive since 2021), and a daily
    // candle turning GREEN out of a cooled daily inside a hot weekly (weaker:
    // +34 bp, t 1.6 at RSI 14; no edge at RSI 7, so no RSI 7 preset). Numbers
    // are under THIS app's timing — a week counts from the next trading day.
    // Candle colour = the Charts HARSI candles (HA candles of the RSI line,
    // lib/harsi harsiCandleColors). Event signal: fires on the flip bar (the
    // weekly one on the first day the flipped week is complete). Long only.
    id: "tech.harsi_pullback",
    family: "technical",
    label: "HARSI pullback (flip in a hot name)",
    mode: "single",
    directions: ["long"],
    requires: { ohlc: true },
    optimizerRoute: "/harsi-optimizer",
    paramPresets: [
      { id: "wred14", label: `${PULLBACK_LABEL.wred} (RSI 14)`, params: { variant: "wred", rsiLength: 14, ...pullbackRange("wred") } },
      { id: "wred7", label: `${PULLBACK_LABEL.wred} (RSI 7)`, params: { variant: "wred", rsiLength: 7, ...pullbackRange("wred") } },
      { id: "dflip14", label: `${PULLBACK_LABEL.dflip} (RSI 14)`, params: { variant: "dflip", rsiLength: 14, ...pullbackRange("dflip") } },
    ],
    detect: harsiPullbackSignal,
  },
  {
    // Seasonal edge (docs/seasonal-rank-plan.md S4): the point-in-time seasonal
    // forecast of shared/seasonalRank — shrunk t of the same MM-DD span over
    // PRIOR years only, calendar only (minus each year's average span, so drift
    // doesn't count) — crossing into ≥ +thr (long) / ≤ −thr (short). The
    // name's own return (the vs-peers score needs a peer set; it lives on
    // Event Lab › Seasonal Rank and as the "… vs peers" metrics).
    id: "tech.seasonal_edge",
    family: "technical",
    label: "Seasonal edge extreme",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    needsRealDates: true,
    optimizerRoute: "/event-lab",
    paramPresets: [
      { id: "se1m_2", label: "1M span, |score| ≥ 2", params: { days: 30, thr: 2 } },
      { id: "se3m_2", label: "3M span, |score| ≥ 2", params: { days: 91, thr: 2 } },
      { id: "se1m_15", label: "1M span, |score| ≥ 1.5", params: { days: 30, thr: 1.5 } },
    ],
    detect: (b, p, dir) => {
      const scores = seasonalScores(b, Number(p.days));
      const thr = Number(p.thr);
      return detectCrossings(scores, dir === "long" ? (v) => v >= thr : (v) => v <= -thr);
    },
  },
];

// ---------------------------------------------------------------------------
// Event family (8 signals)
// ---------------------------------------------------------------------------

const eventSignals: CatalogSignal[] = [
  {
    // Regime edge (docs/macro-regimes-plan.md R5): the point-in-time "Regime edge
    // <driver>" metric — the name's annualised return in the macro regime state
    // known that day minus its own average so far (shared/macroRegimes
    // regimeEdgeSeries, past returns only) — crossing into ≥ +thr %/yr (long) /
    // ≤ −thr (short). It jumps when the regime changes state, so a fire usually
    // means "we just entered a state this name has historically done well /
    // badly in". The series loads like a valuation metric (requires.valuation),
    // so it needs a workbook name and real dates.
    id: "event.regime_edge",
    family: "event",
    label: "Macro regime edge",
    mode: "single",
    directions: ["long", "short"],
    requires: { valuation: [...REGIME_METRIC_NAMES], valuationAny: true },
    needsRealDates: true,
    // Fires mostly when the regime changes state — a few times a year at most.
    freqFloorPerYear: 0.5,
    optimizerRoute: "/performance",
    paramPresets: [
      { id: "10y_10", label: "10Y up/down, |edge| ≥ 10%/yr", params: { metric: "Regime edge 10Y", thr: 10 } },
      { id: "10y_20", label: "10Y up/down, |edge| ≥ 20%/yr", params: { metric: "Regime edge 10Y", thr: 20 } },
      { id: "cpi_10", label: "CPI accelerating, |edge| ≥ 10%/yr", params: { metric: "Regime edge CPI", thr: 10 } },
      { id: "fed_10", label: "Fed hiking/cutting, |edge| ≥ 10%/yr", params: { metric: "Regime edge Fed", thr: 10 } },
      { id: "curve_10", label: "Curve steepen/flatten, |edge| ≥ 10%/yr", params: { metric: "Regime edge Curve", thr: 10 } },
      { id: "credit_10", label: "Credit spreads, |edge| ≥ 10%/yr", params: { metric: "Regime edge Credit", thr: 10 } },
    ],
    detect: (b, p, dir) => {
      const s = b.valuation?.[String(p.metric)];
      if (!s) return [];
      const thr = Number(p.thr);
      return detectCrossings(s, dir === "long" ? (v) => v >= thr : (v) => v <= -thr);
    },
  },
  {
    id: "event.gap_reversion",
    family: "event",
    label: "Price gap (fill trade)",
    mode: "single",
    directions: ["long", "short"],
    requires: { ohlc: true },
    paramPresets: [
      { id: "g2", label: "≥2% gap", params: { minGapPct: 2 } },
      { id: "g4", label: "≥4% gap", params: { minGapPct: 4 } },
    ],
    // Full gaps on adjusted OHLC, same definition as GapFillScreener:
    // gap DOWN at t (high[t] < low[t-1]) → long the fill (rally back);
    // gap UP at t (low[t] > high[t-1])   → short the fill (fade back).
    detect: (b, p, dir) => {
      const g = Number(p.minGapPct);
      const out: number[] = [];
      for (let t = 1; t < b.dates.length; t++) {
        if (dir === "long") {
          const prevLow = b.lows![t - 1];
          const gapPct = prevLow > 0 ? (100 * (prevLow - b.highs![t])) / prevLow : 0;
          if (b.highs![t] < prevLow && gapPct >= g) out.push(t);
        } else {
          const prevHigh = b.highs![t - 1];
          const gapPct = prevHigh > 0 ? (100 * (b.lows![t] - prevHigh)) / prevHigh : 0;
          if (b.lows![t] > prevHigh && gapPct >= g) out.push(t);
        }
      }
      return out;
    },
  },
  {
    id: "event.52wk_break",
    family: "event",
    label: "New high/low break",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    paramPresets: [
      { id: "n252", label: "252d", params: { window: 252 } },
      { id: "n126", label: "126d", params: { window: 126 } },
    ],
    // Long = new N-day closing high (continuation); short = new N-day low.
    detect: (b, p, dir) => {
      const w = Number(p.window);
      const out: number[] = [];
      let prevExtreme: boolean | null = null;
      for (let i = w; i < b.closes.length; i++) {
        let ext = dir === "long" ? -Infinity : Infinity;
        for (let j = i - w; j < i; j++) {
          const c = b.closes[j];
          if (dir === "long" ? c > ext : c < ext) ext = c;
        }
        const isBreak = dir === "long" ? b.closes[i] > ext : b.closes[i] < ext;
        if (prevExtreme === false && isBreak) out.push(i);
        prevExtreme = isBreak;
      }
      return out;
    },
  },
  {
    id: "event.capitulation",
    family: "event",
    label: "Capitulation day",
    mode: "single",
    directions: ["long"],
    requires: {},
    paramPresets: [
      { id: "k25", label: "< −2.5σ day", params: { k: 2.5 } },
      { id: "k3", label: "< −3σ day", params: { k: 3 } },
    ],
    // 1-day return below −k × trailing-252d daily return σ → long reversion.
    detect: (b, p) => {
      const k = Number(p.k);
      const rets: (number | null)[] = [null];
      for (let i = 1; i < b.closes.length; i++) {
        rets.push(b.closes[i - 1] > 0 ? b.closes[i] / b.closes[i - 1] - 1 : null);
      }
      const out: number[] = [];
      const W = inBarsB(b, 252, 12); // a year of bars
      let sum = 0;
      let sumSq = 0;
      let n = 0;
      for (let i = 1; i < rets.length; i++) {
        const r = rets[i];
        if (i > W) {
          const old = rets[i - W];
          if (old !== null) {
            sum -= old;
            sumSq -= old * old;
            n--;
          }
        }
        if (r === null) continue;
        if (n > 60) {
          const mean = sum / n;
          const std = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
          if (std > 0 && r < -k * std) out.push(i);
        }
        sum += r;
        sumSq += r * r;
        n++;
      }
      return out;
    },
  },
  {
    id: "event.down_streak",
    family: "event",
    label: "Down-streak reversion",
    mode: "single",
    directions: ["long"],
    requires: {},
    paramPresets: [
      { id: "s5", label: "5 down closes", params: { streak: 5 } },
      { id: "s7", label: "7 down closes", params: { streak: 7 } },
    ],
    // Fire on the Nth consecutive down close (cross-into: exactly N, not N+1…
    // handled by only firing when the streak length equals N).
    detect: (b, p) => {
      const need = Number(p.streak);
      const out: number[] = [];
      let streak = 0;
      for (let i = 1; i < b.closes.length; i++) {
        streak = b.closes[i] < b.closes[i - 1] ? streak + 1 : 0;
        if (streak === need) out.push(i);
      }
      return out;
    },
  },
  {
    id: "event.volume_spike",
    family: "event",
    label: "Volume spike",
    mode: "single",
    directions: ["long", "short"],
    requires: { volume: true },
    paramPresets: [{ id: "m3", label: "3× 63d avg", params: { mult: 3 } }],
    // Volume > mult × trailing-63d avg with a down close (long capitulation)
    // or an up close (short exhaustion).
    detect: (b, p, dir) => {
      if (!b.volumes) return [];
      const VW = inBarsB(b, 63, 6); // three months of bars
      const avg = rollingMean(b.volumes, VW);
      const out: number[] = [];
      for (let i = VW; i < b.closes.length; i++) {
        const a = avg[i - 1];
        if (a === null || a <= 0) continue;
        if (b.volumes[i] <= Number(p.mult) * a) continue;
        const down = b.closes[i] < b.closes[i - 1];
        if ((dir === "long" && down) || (dir === "short" && !down)) out.push(i);
      }
      return out;
    },
  },
  {
    id: "event.drawdown_extreme",
    family: "event",
    label: "Drawdown extreme",
    mode: "single",
    directions: ["long"],
    requires: {},
    paramPresets: [
      { id: "d25", label: "−25% off 252d high", params: { dd: 25 } },
      { id: "d35", label: "−35% off 252d high", params: { dd: 35 } },
    ],
    // % off the trailing 252d closing high crosses below −dd%.
    detect: (b, p) => {
      const W = inBarsB(b, 252, 12); // a year of bars
      const dd = Number(p.dd);
      const vals: (number | null)[] = new Array(b.closes.length).fill(null);
      for (let i = W; i < b.closes.length; i++) {
        let hi = -Infinity;
        for (let j = i - W; j <= i; j++) if (b.closes[j] > hi) hi = b.closes[j];
        if (hi > 0) vals[i] = (100 * (b.closes[i] - hi)) / hi;
      }
      return detectCrossings(vals, (v) => v <= -dd);
    },
  },
  {
    id: "event.channel_break",
    family: "event",
    label: "Regression channel break",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    costly: true,
    paramPresets: [{ id: "c100", label: "100d ±2σ", params: { window: 100, k: 2 } }],
    // Rolling linear-regression channel breakout. (detectChannels in
    // computeAutoTrendlines only describes CURRENT end-of-series structures,
    // so historical events use this backtestable equivalent instead.)
    detect: (b, p, dir) => {
      const w = Number(p.window);
      const k = Number(p.k);
      const n = b.closes.length;
      const vals: (number | null)[] = new Array(n).fill(null);
      for (let i = w - 1; i < n; i++) {
        // OLS fit over the window ending at i.
        let sx = 0, sy = 0, sxy = 0, sxx = 0;
        for (let j = 0; j < w; j++) {
          const y = b.closes[i - w + 1 + j];
          sx += j; sy += y; sxy += j * y; sxx += j * j;
        }
        const denom = w * sxx - sx * sx;
        if (denom === 0) continue;
        const slope = (w * sxy - sx * sy) / denom;
        const intercept = (sy - slope * sx) / w;
        let sse = 0;
        for (let j = 0; j < w; j++) {
          const resid = b.closes[i - w + 1 + j] - (intercept + slope * j);
          sse += resid * resid;
        }
        const sigma = Math.sqrt(sse / w);
        if (sigma <= 0) continue;
        const fitted = intercept + slope * (w - 1);
        vals[i] = (b.closes[i] - fitted) / sigma;
      }
      return detectCrossings(vals, dir === "long" ? (v) => v >= k : (v) => v <= -k);
    },
  },
  // ── Trendline / S/R / pattern breaks (lib/keyTechnicals — same lines as
  // Charts' "Main lines only" and the Levels Breakouts screener). Walk-forward:
  // lines are re-detected every 20 bars on the trailing 2y only, so history has
  // no lookahead and the events are backtestable.
  {
    id: "tech.trendline_break",
    family: "technical",
    label: "Trendline break (Trendlines v2)",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    costly: true,
    optimizerRoute: "/levels",
    paramPresets: [{ id: "key3", label: "top 3 lines", params: {} }],
    detect: breakSignal("trendline"),
  },
  {
    id: "tech.sr_break",
    family: "technical",
    label: "Support/resistance break (key levels)",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/levels",
    paramPresets: [{ id: "key2x2", label: "2 S + 2 R", params: {} }],
    detect: breakSignal("level"),
  },
  {
    id: "tech.pattern_breakout",
    family: "technical",
    label: "Chart pattern breakout (18 patterns)",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    costly: true,
    optimizerRoute: "/levels",
    paramPresets: [{ id: "sens60", label: "sensitivity 60", params: {} }],
    detect: breakSignal("pattern"),
  },
  // ── MACD S/R levels (lib/macdSrLevels — ChartPrime "MACD Support and
  // Resistance" port, same levels as the Charts "MACD S/R levels" overlay and
  // the Levels screener's "MACD S/R" scan). Levels are created from past bars
  // and removed by the bar that trades through them, so the stream is
  // walk-forward by construction.
  {
    id: "tech.macdsr_break",
    family: "technical",
    label: "MACD S/R level break",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/levels",
    paramPresets: MACDSR_PRESETS,
    detect: macdSrBreakSignal,
  },
  {
    id: "tech.macdsr_cross",
    family: "technical",
    label: "MACD cross (S/R level created)",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/levels",
    paramPresets: MACDSR_PRESETS,
    detect: macdSrCrossSignal,
  },
  {
    id: "tech.macdsr_cross_any",
    family: "technical",
    label: "MACD cross, either direction (S/R level created)",
    mode: "single",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/levels",
    paramPresets: MACDSR_PRESETS,
    detect: macdSrAnyCrossSignal,
  },
];

// ---------------------------------------------------------------------------
// Valuation family (workbook tickers only — gated on metric availability).
// Metric keys match the EvaluatorPanel fundamental fetch path
// ("P/FFO FY2", "FFO Yield FY2", "Dividend Yield", "EV/EBITDA FY2").
// ---------------------------------------------------------------------------

/** Rolling z-score over a nullable series (nulls skipped, window = bars). */
function rollingZScoreN(values: (number | null)[], window: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  for (let i = window - 1; i < values.length; i++) {
    const cur = values[i];
    if (cur === null) continue;
    let sum = 0;
    let sumSq = 0;
    let n = 0;
    for (let j = i - window + 1; j <= i; j++) {
      const v = values[j];
      if (v === null) continue;
      sum += v;
      sumSq += v * v;
      n++;
    }
    if (n < Math.floor(window / 2)) continue;
    const mean = sum / n;
    const std = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
    if (std > 0) out[i] = (cur - mean) / std;
  }
  return out;
}

function valuationZSignal(opts: {
  id: string;
  label: string;
  metric: string;
  /** true = LOW metric value is cheap (multiples); false = HIGH is cheap (yields). */
  lowIsCheap: boolean;
  presets: { id: string; label: string; z: number }[];
  longOnly?: boolean;
}): CatalogSignal {
  return {
    id: opts.id,
    family: "valuation",
    label: opts.label,
    mode: "single",
    directions: opts.longOnly ? ["long"] : ["long", "short"],
    requires: { valuation: [opts.metric] },
    paramPresets: opts.presets.map((p) => ({ id: p.id, label: p.label, params: { z: p.z, window: 252 } })),
    detect: (b, p, dir) => {
      const series = b.valuation?.[opts.metric];
      if (!series) return [];
      const z = rollingZScoreN(series, Number(p.window) || 252);
      const lim = Number(p.z);
      // "Cheap" fires long, "rich" fires short.
      const cheapTest = opts.lowIsCheap ? (v: number) => v <= -lim : (v: number) => v >= lim;
      const richTest = opts.lowIsCheap ? (v: number) => v >= lim : (v: number) => v <= -lim;
      return detectCrossings(z, dir === "long" ? cheapTest : richTest);
    },
  };
}

// "Valuation z (any metric)" (docs/metric-expansion-plan.md §3.13, M6): the same
// 252-bar z-score extreme as the fixed signals above, on a metric picked in the
// Signals popover (SweepSettings.valAnyMetric; absent = P/FFO FY2). Orientation
// follows getRerateMetric(metric).lowIsCheap — multiples are cheap when LOW,
// yields / cap rates when HIGH — so long = cheap, short = rich either way. A
// z-score is scale-free, so the ×100 display scaling of yields doesn't matter.
// Rows stay self-describing: a non-default metric rides in the preset id
// ("z2@EV/EBITDA FY2"), so Refresh, alerts and the Charts hand-off re-detect on
// the metric the row was built on whatever the setting says now; a bare id
// ("z2") = the default metric.
export const VAL_ANY_ID = "val.any_z";
export const VAL_ANY_DEFAULT_METRIC = "P/FFO FY2";
const VAL_ANY_SEP = "@";
const VAL_ANY_PRESETS = [
  { id: "z15", label: "252d ±1.5σ", z: 1.5 },
  { id: "z2", label: "252d ±2σ", z: 2 },
];

/** The metric a "Valuation z (any metric)" preset id runs on ("z2@X" → X, "z2" → default). */
export function valAnyMetricOfPreset(presetId: string): string {
  const at = presetId.indexOf(VAL_ANY_SEP);
  return at >= 0 ? presetId.slice(at + 1) || VAL_ANY_DEFAULT_METRIC : VAL_ANY_DEFAULT_METRIC;
}

function buildValAnyMetricSignal(metric: string): CatalogSignal {
  const base = valuationZSignal({
    id: VAL_ANY_ID,
    label: "Valuation z (any metric)",
    metric,
    lowIsCheap: getRerateMetric(metric).lowIsCheap,
    presets: VAL_ANY_PRESETS,
  });
  const isDefault = metric === VAL_ANY_DEFAULT_METRIC;
  return {
    ...base,
    defaultOff: true,
    paramPresets: base.paramPresets.map((p) => ({
      id: isDefault ? p.id : `${p.id}${VAL_ANY_SEP}${metric}`,
      label: `${metric}, ${p.label}`,
      params: { ...p.params, metric },
    })),
  };
}

const valAnyMemo = new Map<string, CatalogSignal>();
/** "Valuation z (any metric)" bound to one metric (memoized; blank = default). */
export function valAnyMetricSignal(metric?: string | null): CatalogSignal {
  const m = metric && metric.trim() ? metric : VAL_ANY_DEFAULT_METRIC;
  let s = valAnyMemo.get(m);
  if (!s) { s = buildValAnyMetricSignal(m); valAnyMemo.set(m, s); }
  return s;
}

const valuationSignals: CatalogSignal[] = [
  valuationZSignal({
    id: "val.pffo_z",
    label: "P/FFO z-score extreme",
    metric: "P/FFO FY2",
    lowIsCheap: true,
    presets: [
      { id: "z15", label: "252d ±1.5σ", z: 1.5 },
      { id: "z2", label: "252d ±2σ", z: 2 },
    ],
  }),
  valuationZSignal({
    id: "val.ev_ebitda_z",
    label: "EV/EBITDA z-score extreme",
    metric: "EV/EBITDA FY2",
    lowIsCheap: true,
    presets: [
      { id: "z15", label: "252d ±1.5σ", z: 1.5 },
      { id: "z2", label: "252d ±2σ", z: 2 },
    ],
  }),
  valuationZSignal({
    id: "val.ffo_yield_z",
    // lowIsCheap:false + longOnly → fires LONG when the yield is HIGH (cheap).
    label: "FFO yield cheap vs history",
    metric: "FFO Yield FY2",
    lowIsCheap: false,
    longOnly: true,
    presets: [{ id: "z15", label: "252d +1.5σ", z: 1.5 }],
  }),
  {
    id: "val.div_yield_pctile",
    family: "valuation",
    label: "Dividend yield percentile",
    mode: "single",
    directions: ["long", "short"],
    requires: { valuation: ["Dividend Yield"] },
    paramPresets: [{ id: "p90", label: "252d 90th/10th", params: { hi: 90, lo: 10 } }],
    // High yield percentile = cheap → long; low percentile = rich → short.
    detect: (b, p, dir) => {
      const series = b.valuation?.["Dividend Yield"];
      if (!series) return [];
      const pct = rollingPercentileRank(series, inBarsB(b, 252, 12));
      return dir === "long"
        ? detectCrossings(pct, (v) => v >= Number(p.hi))
        : detectCrossings(pct, (v) => v <= Number(p.lo));
    },
  },
  valAnyMetricSignal(VAL_ANY_DEFAULT_METRIC),
];

// ---------------------------------------------------------------------------
// Guidance family (family id "fundamental", kept so saved screens load) — the
// workbook's guidance-at-issuance gap. The sweep's bundle builder resolves the
// GUIDANCE_SLOT per ticker (lib/guidanceMetrics) and stores the series under
// the SLOT key, which is what detect() looks up here. Print-based detectors
// fire on the bars where the forward-filled series changes value.
// ---------------------------------------------------------------------------

/** A concept preset: id = the concept (so saved screens read as "revenue"), extra params merged. */
const fundPreset = (concept: string, label: string, params: Record<string, number | string> = {}): ParamPreset =>
  ({ id: concept, label, params: { concept, ...params } });

/** A reported-print signal: `requires.valuation` is the union of the virtual
 *  metrics its presets read (the bundle builder loads them per company; an
 *  unmapped concept simply yields no series), detection = the shared kernel. */
function fundSignal(id: FundSignalId, label: string, paramPresets: ParamPreset[]): CatalogSignal {
  const metrics = [...new Set(paramPresets.flatMap((p) => fundSignalMetrics(id, p.params)))];
  return {
    id,
    family: "fundamental",
    label,
    mode: "single",
    directions: ["long", "short"],
    requires: { valuation: metrics, valuationAny: true },
    paramPresets,
    detect: (b, p, dir) => detectFundSignal(id, p, dir, (key) => b.valuation?.[key]),
  };
}

const fundamentalSignals: CatalogSignal[] = [
  {
    id: "fund.guidance_gap",
    family: "fundamental",
    label: "Guidance issued above/below consensus",
    mode: "single",
    directions: ["long", "short"],
    requires: { valuation: [GUIDANCE_SLOT] },
    paramPresets: [
      { id: "g0", label: "above / below consensus", params: { g: 0 } },
      { id: "g05", label: "gap ≥ ±0.5%", params: { g: 0.5 } },
    ],
    // Fires on guidance ISSUANCE/REVISION days: long = the company guided
    // above the Street, short = below.
    detect: (b, p, dir) => {
      const s = b.valuation?.[GUIDANCE_SLOT];
      if (!s) return [];
      const g = Number(p.g);
      return printIndices(s).filter((i) =>
        dir === "long" ? s[i]! > g : s[i]! < -g,
      );
    },
  },
  // ── Reported-print signals (lib/fundamentalSignals; plan Phase C / P4) ──
  // Concept-driven: each preset names a concept id that the bundle builder
  // resolves per company through the catalog's concept map ("Reported · …"
  // virtual metrics), so one signal covers every uploaded workbook. The
  // detectors fire on PRINT bars (the sweep stores a print-ordinal companion
  // next to each series, so equal consecutive prints still count).
  fundSignal("fund.yoy_sign_flip", "Reported YoY turns positive / negative", [
    fundPreset("revenue", "Revenue YoY"), fundPreset("noi", "NOI YoY"), fundPreset("ffo_ps", "FFO/share YoY"),
    fundPreset("affo_ps", "AFFO/share YoY"), fundPreset("eps", "EPS YoY"),
  ]),
  fundSignal("fund.yoy_accel", "Reported YoY accelerates / decelerates", [
    fundPreset("revenue", "Revenue YoY ±2 pts", { k: 2 }), fundPreset("noi", "NOI YoY ±2 pts", { k: 2 }),
    fundPreset("ffo_ps", "FFO/share YoY ±2 pts", { k: 2 }), fundPreset("affo_ps", "AFFO/share YoY ±2 pts", { k: 2 }),
    fundPreset("eps", "EPS YoY ±5 pts", { k: 5 }),
  ]),
  fundSignal("fund.margin_inflection", "Reported margin inflects (YoY Δbps crosses 0)", [
    fundPreset("noi_margin", "NOI margin after 2 prints", { n: 2 }), fundPreset("ebitda_margin", "EBITDA margin after 2 prints", { n: 2 }),
  ]),
  fundSignal("fund.kpi_extreme", "Reported KPI at a new 8-print high / low", [
    fundPreset("occupancy", "Occupancy 8-print extreme", { n: 8 }), fundPreset("leasing_spread_cash", "Cash leasing spread 8-print extreme", { n: 8 }),
    fundPreset("retention", "Retention 8-print extreme", { n: 8 }), fundPreset("ss_noi_growth", "Same-store NOI growth 8-print extreme", { n: 8 }),
    fundPreset("backlog", "Backlog 8-print extreme", { n: 8 }),
  ]),
  fundSignal("fund.dividend_change", "Reported dividend raised / cut", [
    { id: "any", label: "any change", params: { k: 0 } }, { id: "k2", label: "≥ ±2%", params: { k: 2 } },
  ]),
  fundSignal("fund.leverage_cross", "Reported net debt / EBITDA crosses a level", [
    { id: "x55", label: "5.5×", params: { x: 5.5 } }, { id: "x6", label: "6.0×", params: { x: 6 } }, { id: "x7", label: "7.0×", params: { x: 7 } },
  ]),
  fundSignal("fund.vs_guidance_mid", "FY actual vs initial guidance midpoint", [
    { id: "ffo1", label: "FFO/share ±1%", params: { family: "FFO/share", k: 1 } },
    { id: "ffo3", label: "FFO/share ±3%", params: { family: "FFO/share", k: 3 } },
    { id: "affo1", label: "AFFO/share ±1%", params: { family: "AFFO/share", k: 1 } },
    { id: "eps1", label: "EPS ±1%", params: { family: "EPS", k: 1 } },
  ]),
  fundSignal("fund.print_today", "Reported print (any headline row)", [{ id: "any", label: "any print", params: {} }]),
];

/** Union of valuation metric keys needed by a set of enabled signal ids.
 *  `valAnyMetrics` = the metric(s) "Valuation z (any metric)" runs on (absent =
 *  its default); a refresh over saved rows passes every metric its rows carry. */
export function requiredValuationMetrics(enabledIds: Set<string>, valAnyMetrics?: string | readonly string[] | null): string[] {
  const metrics = new Set<string>();
  const anyList = valAnyMetrics == null ? [undefined] : typeof valAnyMetrics === "string" ? [valAnyMetrics] : valAnyMetrics.length ? valAnyMetrics : [undefined];
  for (const s0 of UNIVERSAL_SIGNAL_CATALOG) {
    const variants = s0.id === VAL_ANY_ID ? anyList.map((m) => valAnyMetricSignal(m)) : [s0];
    for (const s of variants) {
      if (!enabledIds.has(s.id) || !s.requires.valuation) continue;
      for (const m of s.requires.valuation) metrics.add(m);
    }
  }
  return [...metrics];
}

// ---------------------------------------------------------------------------
// Pair family (mode "pair": bundle.closes is the ratio A÷B; direction "long"
// = long the ratio, i.e. long A / short B)
// ---------------------------------------------------------------------------

const pairSignals: CatalogSignal[] = [
  {
    id: "pair.ratio_z",
    family: "pair",
    label: "Ratio z-score extreme",
    mode: "pair",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/pair-optimizer",
    paramPresets: [
      { id: "w126", label: "126d ±2σ", params: { window: 126, z: 2 } },
      { id: "w252", label: "252d ±2σ", params: { window: 252, z: 2 } },
    ],
    detect: (b, p, dir) => {
      const z = rollingZScore(b.closes, Number(p.window));
      const lim = Number(p.z);
      return detectCrossings(z, dir === "long" ? (v) => v <= -lim : (v) => v >= lim);
    },
  },
  {
    id: "pair.ratio_rsi",
    family: "pair",
    label: "Ratio RSI extreme",
    mode: "pair",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/pair-optimizer",
    paramPresets: [{ id: "r14", label: "RSI(14) 30/70", params: { period: 14, low: 30, high: 70 } }],
    detect: (b, p, dir) => {
      const rsi = alignToBars(b, computeRSI(toPoints(b), Number(p.period)));
      return dir === "long"
        ? detectCrossings(rsi, (v) => v <= Number(p.low))
        : detectCrossings(rsi, (v) => v >= Number(p.high));
    },
  },
  {
    id: "pair.ratio_dist200",
    family: "pair",
    label: "Ratio % from 200d MA",
    mode: "pair",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/pair-optimizer",
    paramPresets: [
      { id: "d10", label: "±10%", params: { dist: 10 } },
      { id: "d15", label: "±15%", params: { dist: 15 } },
    ],
    detect: (b, p, dir) => {
      const ma = rollingMean(b.closes, inBarsB(b, 200, 10));
      const dist: (number | null)[] = b.closes.map((c, i) => {
        const m = ma[i];
        return m && m > 0 ? (100 * (c - m)) / m : null;
      });
      const d = Number(p.dist);
      return detectCrossings(dist, dir === "long" ? (v) => v <= -d : (v) => v >= d);
    },
  },
  {
    id: "pair.ols_spread_z",
    family: "pair",
    label: "OLS spread z-score",
    mode: "pair",
    directions: ["long", "short"],
    requires: {},
    optimizerRoute: "/pair-optimizer",
    paramPresets: [{ id: "w252", label: "252d ±2σ", params: { window: 252, z: 2 } }],
    // Rolling OLS of log(A) on log(B); z of the current residual vs the
    // window's residual distribution. Needs real legs — the bundle builder
    // attaches them best-effort; without legs this signal is skipped.
    detect: (b, p, dir) => {
      const legs = b.pair;
      if (!legs || legs.aCloses.length !== b.closes.length || legs.aCloses.length === 0) return [];
      const w = Number(p.window);
      const lim = Number(p.z);
      const n = b.closes.length;
      const la = legs.aCloses.map((v) => (v > 0 ? Math.log(v) : NaN));
      const lb = legs.bCloses.map((v) => (v > 0 ? Math.log(v) : NaN));
      const vals: (number | null)[] = new Array(n).fill(null);
      for (let i = w - 1; i < n; i++) {
        let sx = 0, sy = 0, sxy = 0, sxx = 0, m = 0;
        for (let j = i - w + 1; j <= i; j++) {
          const x = lb[j];
          const y = la[j];
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          sx += x; sy += y; sxy += x * y; sxx += x * x; m++;
        }
        if (m < Math.floor(w / 2)) continue;
        const denom = m * sxx - sx * sx;
        if (denom === 0) continue;
        const beta = (m * sxy - sx * sy) / denom;
        const alpha = (sy - beta * sx) / m;
        // Residual distribution over the window.
        let rs = 0, rss = 0, rn = 0;
        for (let j = i - w + 1; j <= i; j++) {
          const x = lb[j];
          const y = la[j];
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          const resid = y - (alpha + beta * x);
          rs += resid; rss += resid * resid; rn++;
        }
        const mean = rs / rn;
        const std = Math.sqrt(Math.max(0, rss / rn - mean * mean));
        if (std <= 0) continue;
        const cur = la[i] - (alpha + beta * lb[i]);
        vals[i] = (cur - mean) / std;
      }
      return detectCrossings(vals, dir === "long" ? (v) => v <= -lim : (v) => v >= lim);
    },
  },
];

// ---------------------------------------------------------------------------
// Catalog assembly
// ---------------------------------------------------------------------------

export const UNIVERSAL_SIGNAL_CATALOG: CatalogSignal[] = [
  ...technicalSignals,
  ...eventSignals,
  ...valuationSignals,
  ...fundamentalSignals,
  ...pairSignals,
];

/** A catalog signal by id. Pass the row's `presetId` to get "Valuation z (any
 *  metric)" bound to the metric that preset carries (its presets then match). */
export function getCatalogSignal(id: string, presetId?: string): CatalogSignal | undefined {
  if (id === VAL_ANY_ID && presetId != null) return valAnyMetricSignal(valAnyMetricOfPreset(presetId));
  return UNIVERSAL_SIGNAL_CATALOG.find((s) => s.id === id);
}

/**
 * Signals runnable against a given bundle: family + explicit enablement +
 * data-requirement gating (OHLC / volume / valuation series availability).
 * `valAnyMetric` binds "Valuation z (any metric)" (absent = its default).
 */
export function signalsForBundle(
  b: SeriesBundle,
  enabledFamilies: Set<SignalFamily>,
  enabledIds: Set<string>,
  valAnyMetric?: string | null,
): CatalogSignal[] {
  const isPair = !!b.pair;
  const catalog = valAnyMetric && valAnyMetric !== VAL_ANY_DEFAULT_METRIC
    ? UNIVERSAL_SIGNAL_CATALOG.map((s) => (s.id === VAL_ANY_ID ? valAnyMetricSignal(valAnyMetric) : s))
    : UNIVERSAL_SIGNAL_CATALOG;
  return catalog.filter((s) => {
    if (!enabledFamilies.has(s.family)) return false;
    if (!enabledIds.has(s.id)) return false;
    if (s.mode === "pair" !== isPair) return false;
    if (s.requires.ohlc && !bundleHasOhlc(b)) return false;
    if (s.requires.volume && !bundleHasVolume(b)) return false;
    if (s.requires.valuation) {
      const v = b.valuation;
      if (!v) return false;
      const has = (m: string) => !!v[m]?.some((x) => x !== null);
      if (!(s.requires.valuationAny ? s.requires.valuation.some(has) : s.requires.valuation.every(has))) return false;
    }
    return true;
  });
}

/** Default-enabled signal ids (everything not marked costly or opt-in). */
export function defaultEnabledSignalIds(): string[] {
  return UNIVERSAL_SIGNAL_CATALOG.filter((s) => !s.costly && !s.defaultOff).map((s) => s.id);
}
