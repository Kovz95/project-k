// Charts' indicators: the alert engine's (docs/one-indicator-library-plan.md §3.2, steps 3 and 8).
//
// The functions Charts draws with, under the names and shapes its TypeScript gave them, each computed by the alert
// engine's own expression (./index). ChartPane and the indicator registry import them from here, so a pane, a wall,
// the scan view and Pair Math draw the alerts' numbers. Since step 8 (2026-12-21) there is no TypeScript behind them:
// the modules they replaced (lib/indicators, quantIndicators, maEngine, harsi, …) keep only types, settings and labels.
//
// The research pages compute through it too (step 4): the arrays at the end keep the names and shapes of the copies they
// replaced (lib/rsi, maEngine's series, gap analysis' ATR), and the research-only indicators (part 2: TVA, HARSI's price
// candles and live weekly RSI, the candle colours of a line, MA Slope's whole reading, the Trend Template's grade) come
// from the engine's record functions (stockalert/indicator/research.go), several lines a call, each read when first used.
//
// A thread turns the engine on once it has started and answered (./thread engineOnInThread): Charts' main thread at boot
// (./chartsBoot), each research worker before its first job (./worker), viz's server jobs at their start
// (server/engine.ts engineOnNode). Until then a function gives no line (an empty one, or null for a record): Charts
// draws again when the engine comes on (./chartsRev), and Pair Rank's readings refuse (kernelLines), as Daily and
// Direction Ranks' workers make no list without the engine.
//
// A bar the engine has no reading for (an indicator's warm-up, or a window whose price hasn't moved: E1) is left out of
// the line, as the TypeScript left out its own warm-up. Settings the engine refuses give no line (logged once).
import { engineBatchCloses, engineDays, engineRecords, engineSeries, engineStarted, type EngineBars } from "./index";
import type * as ts from "../indicators";
import type * as quant from "../quantIndicators";
import * as candle from "../candleIndicators";
import * as macdSr from "../macdSrLevels";
import type { InflectionEvent, MaSlopeParams, MaSlopeSeries } from "../maSlope";
import type { MaOptions, MaType } from "../maEngine";
import type * as harsiTs from "../harsi";
import * as harsiAlertTs from "../harsiAlert";
import type * as resp from "../responseAnalog";
import * as trend from "../trendTemplate";
import type * as tvaTs from "../tva";
import type * as adaptive from "../adaptiveModels";
import type * as fibTs from "../fibAnalysis";
import type * as basesTs from "../bases";
import type * as fractalTs from "../fractalTrendlines";
import { normalizeTvConfig, type TvBars, type TvLine, type TvTrendlineConfig, type TvTrendlines } from "../tvTrendlines";
import { MAJOR_DEFAULTS, type MajorBars, type MajorCfg, type MajorLevel, type MajorRead, type MajorSide, type MajorSource } from "../majorLevels";
import * as setupsTs from "../similarSetupsAlgorithms";
import type { AutocorrSource, DataPoint, OhlcBar } from "../indicators";

export type { DataPoint, OhlcBar };

let on = false;

/** This thread's engine answered (./thread engineOnInThread), so the functions here compute; off again only in tests. */
export function chartsEngine(v: boolean): void {
  on = v;
}

/** Whether the functions here compute in this thread: the engine has started and answered. */
export function chartsOnEngine(): boolean {
  return on && engineStarted();
}

// ── Plumbing ─────────────────────────────────────────────────────────────────

const refused = new Set<string>();
function refuse(expr: string, e: unknown): null {
  // A series too short for its period has no reading: nothing to say about it.
  if (!refused.has(expr) && !/data may be too short/.test((e as Error)?.message ?? "")) {
    refused.add(expr);
    console.warn(`Charts: the engine refused ${(e as Error).message}`);
  }
  return null;
}
function run(expr: string, input: EngineBars | Float64Array): Float64Array | null {
  // Until the engine is on in this thread there is no line: Charts draws again when it starts (./chartsRev), and the
  // research workers and server jobs start it before their first job.
  if (!chartsOnEngine()) return null;
  try {
    return engineSeries(expr, input);
  } catch (e) {
    return refuse(expr, e);
  }
}
/** A record function's rows (engineRecords), or null when the engine refused it. */
function records(expr: string, bars: EngineBars | Float64Array, extra?: ArrayLike<number>, perBar?: number): { width: number; rows: Float64Array } | null {
  if (!chartsOnEngine()) return null;
  try {
    return engineRecords(expr, bars, extra, perBar);
  } catch (e) {
    return refuse(expr, e);
  }
}

/** A number as the condition language writes it. */
const num = (x: number): string => String(Number.isFinite(x) ? x : 0);
/** A whole number of bars (the panel's settings are whole; a stray fraction is rounded). */
const int = (x: number): string => String(Math.max(1, Math.round(Number.isFinite(x) ? x : 1)));

type Time = DataPoint["time"];
interface Closes { times: Time[]; values: Float64Array }
interface Bars { times: Time[]; bars: EngineBars }

/** A line's finite points as closes. */
function closesOf(data: readonly { time: unknown; value: number }[]): Closes {
  const times: Time[] = [];
  const values: number[] = [];
  for (const d of data) {
    if (Number.isFinite(d.value)) {
      times.push(d.time as Time);
      values.push(d.value);
    }
  }
  return { times, values: Float64Array.from(values) };
}

/** Bars with a finite close, a missing high, low or open standing in as the close (as quantIndicators' ohlcOf). Volume
 *  is the bars' own, 0 where they have none, unless `volume` is given. */
function barsOf(src: readonly OhlcBar[], volume?: readonly number[]): Bars {
  const keep: number[] = [];
  src.forEach((b, i) => {
    if (Number.isFinite(b.close)) keep.push(i);
  });
  const n = keep.length;
  const o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n), v = new Float64Array(n);
  const times: Time[] = new Array(n);
  keep.forEach((i, k) => {
    const b = src[i];
    c[k] = b.close;
    h[k] = Number.isFinite(b.high) ? b.high : b.close;
    l[k] = Number.isFinite(b.low) ? b.low : b.close;
    o[k] = Number.isFinite(b.open) ? b.open : b.close;
    v[k] = volume ? volume[i] : Number.isFinite(b.volume) ? (b.volume as number) : 0;
    times[k] = b.time;
  });
  return { times, bars: { open: o, high: h, low: l, close: c, volume: v } };
}

/** The engine's line as points: every bar with a reading. */
function line(times: readonly Time[], v: Float64Array | null): DataPoint[] {
  const out: DataPoint[] = [];
  if (!v) return out;
  for (let i = 0; i < v.length; i++) if (Number.isFinite(v[i])) out.push({ time: times[i], value: v[i] });
  return out;
}

const onCloses = (data: readonly DataPoint[], expr: string): DataPoint[] => {
  const c = closesOf(data);
  return c.values.length ? line(c.times, run(expr, c.values)) : [];
};
const onBars = (bars: readonly OhlcBar[], expr: string): DataPoint[] => {
  const b = barsOf(bars);
  return b.times.length ? line(b.times, run(expr, b.bars)) : [];
};
/** Several expressions on the same bars. */
function linesOnBars<K extends string>(bars: readonly OhlcBar[], exprs: Record<K, string>): Record<K, DataPoint[]> {
  const b = barsOf(bars);
  const out = {} as Record<K, DataPoint[]>;
  for (const k of Object.keys(exprs) as K[]) out[k] = b.times.length ? line(b.times, run(exprs[k], b.bars)) : [];
  return out;
}
function linesOnCloses<K extends string>(data: readonly DataPoint[], exprs: Record<K, string>): Record<K, DataPoint[]> {
  const c = closesOf(data);
  const out = {} as Record<K, DataPoint[]>;
  for (const k of Object.keys(exprs) as K[]) out[k] = c.values.length ? line(c.times, run(exprs[k], c.values)) : [];
  return out;
}

// ── Moving averages ──────────────────────────────────────────────────────────

export function computeSMA(data: DataPoint[], period: number): DataPoint[] {
  return onCloses(data, `sma(${int(period)})`);
}

export function computeEMA(data: DataPoint[], period: number): DataPoint[] {
  return onCloses(data, `ema(${int(period)})`);
}

export function computeHMA(data: DataPoint[], period: number): DataPoint[] {
  return onCloses(data, `hma(${int(period)})`);
}

/** The engine's call for one of Charts' 12 moving-average types. FRAMA reads the bars' highs and lows, and T3 runs on
 *  (H+L+2C)/4 on a stock's candles (candleMaOptions), else on the closes. */
export function maExpression(type: MaType, period: number, opts?: MaOptions): string {
  const p = int(period);
  switch (type) {
    case "SMA": return `sma(${p})`;
    case "EMA": return `ema(${p})`;
    case "WMA": return `wma(${p})`;
    case "HMA": return `hma(${p})`;
    case "DEMA": return `dema(${p})`;
    case "TEMA": return `tema(${p})`;
    case "KAMA": return `kama(length=${p})`;
    case "T3": return `t3(length=${p}, vfactor=${num(opts?.t3VolumeFactor ?? 0.7)}, input='${opts?.t3Source === "hlc2_close" && opts.highs && opts.lows ? "HLCC4" : "Close"}')`;
    case "ALMA": return `alma(${p}, offset=${num(opts?.almaOffset ?? 0.85)}, sigma=${num(opts?.almaSigma ?? 6)})`;
    case "LSMA": return `lsma(length=${p}, offset=${Math.round(opts?.lsmaOffset ?? 0)})`;
    case "SLSMA": return `slsma(length=${p}, offset=${Math.round(opts?.lsmaOffset ?? 0)})`;
    case "FRAMA":
    default: return `frama(length=${p}, FC=${num(opts?.framaFC ?? 1)}, SC=${num(opts?.framaSC ?? 198)})`;
  }
}

/** One of the 12 types on `values`, aligned with them (null where there is no reading), as maEngine's. */
export function computeMaByType(values: number[], period: number, type: MaType, opts?: MaOptions): (number | null)[] {
  const n = values.length;
  // A series with missing values (an indicator's warm-up, a window E1 left without a reading) is averaged over the
  // values it has, as Charts averages an indicator's line, with no reading where it has none.
  if (gapped(values)) {
    const at: number[] = [];
    for (let i = 0; i < n; i++) if (Number.isFinite(values[i])) at.push(i);
    const out = none(n);
    if (!at.length) return out;
    const pick = (a?: number[]) => a && at.map((i) => a[i]);
    const line = computeMaByType(at.map((i) => values[i]), period, type, opts && { ...opts, highs: pick(opts.highs), lows: pick(opts.lows) });
    at.forEach((i, j) => (out[i] = line[j]));
    return out;
  }
  if (!n) return [];
  const expr = maExpression(type, period, opts);
  // Fewer values than the period: no window is full, so no reading. The engine would refuse it, at four times the cost
  // of a line (a weekly sweep on a short history asks hundreds of these). engine-research holds it to the engine.
  if (n < Number(int(period))) return none(n);
  const hl = opts?.highs && opts?.lows && opts.highs.length === n && opts.lows.length === n;
  const close = new Float64Array(values);
  // Only FRAMA and T3 on (H+L+2C)/4 read the highs and lows; the rest are sent the closes alone, which a sweep calling
  // this thousands of times notices (a fifth of the copying).
  const input: EngineBars | Float64Array =
    hl && /^frama\(|HLCC4/.test(expr)
      ? { open: close, high: Float64Array.from(opts!.highs!), low: Float64Array.from(opts!.lows!), close, volume: new Float64Array(n) }
      : close;
  return nullable(n, run(expr, input));
}

/** A value the engine can read: NaN for a missing one, which (as in Charts' TypeScript) leaves no reading after it. */
const nanOf = (v: number): number => (Number.isFinite(v) ? v : NaN);
/** Where a series starts: its first value. One that starts with missing values (an indicator's warm-up, a metric before
 *  its first print) is read from there, as Charts' TypeScript reads it; a gap later leaves no reading after it. */
/** n values from `at` as a Float64Array: a plain loop, ten times quicker than Float64Array.from with a mapping. */
function f64(n: number, at: (i: number) => number): Float64Array {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = at(i);
  return out;
}
const firstValue = (v: ArrayLike<number>): number => {
  let i = 0;
  while (i < v.length && !Number.isFinite(v[i])) i++;
  return i;
};
/** A line read from bar `f` on, as an array from bar 0. */
const padded = (f: number, line: (number | null)[]): (number | null)[] => (f > 0 ? [...none(f), ...line] : line);
const none = (n: number): (number | null)[] => new Array<number | null>(n).fill(null);

// ── Oscillators ──────────────────────────────────────────────────────────────

export function computeRSI(data: DataPoint[], period = 14): DataPoint[] {
  return onCloses(data, `rsi(${int(period)})`);
}

export function computeMACD(data: DataPoint[], fast = 12, slow = 26, signal = 9): { macdLine: DataPoint[]; signalLine: DataPoint[]; histogram: DataPoint[] } {
  const a = `(${int(fast)}, ${int(slow)}, ${int(signal)})`;
  const r = linesOnCloses(data, { macdLine: `macd_line${a}`, signalLine: `macd_signal${a}`, histogram: `macd_histogram${a}` });
  return r;
}

export function computeROC(data: DataPoint[], period = 12): DataPoint[] {
  return onCloses(data, `roc(${int(period)})`);
}

/** The Stochastic of a line (its closes as the highs and lows), no slowing. */
export function computeStochastic(data: DataPoint[], kPeriod = 14, dPeriod = 3): { k: DataPoint[]; d: DataPoint[] } {
  const a = `(${int(kPeriod)}, 1, ${int(dPeriod)})`;
  return linesOnCloses(data, { k: `stoch_k${a}`, d: `stoch_d${a}` });
}

export function computeSlowStochastic(bars: OhlcBar[], kPeriod = 14, dPeriod = 3, slowing = 3): { k: DataPoint[]; d: DataPoint[] } {
  const a = `(${int(kPeriod)}, ${int(slowing)}, ${int(dPeriod)})`;
  return linesOnBars(bars, { k: `stoch_k${a}`, d: `stoch_d${a}` });
}

export function computeADX(bars: OhlcBar[], period = 14): { adx: DataPoint[]; plusDI: DataPoint[]; minusDI: DataPoint[] } {
  const p = int(period);
  return linesOnBars(bars, { adx: `adx(${p})`, plusDI: `plus_di(${p})`, minusDI: `minus_di(${p})` });
}

export function computeCCI(bars: OhlcBar[], period = 20): DataPoint[] {
  return onBars(bars, `cci(${int(period)})`);
}

export function computeWilliamsR(bars: OhlcBar[], period = 14): DataPoint[] {
  return onBars(bars, `willr(${int(period)})`);
}

/** % from a moving average of the chosen type; `absolute` drops the sign. */
export function computeMADistance(bars: OhlcBar[], period = 200, maType: MaType = "SMA", absolute = 0): DataPoint[] {
  return onBars(bars, `ma_distance_pct(timeperiod=${int(period)}, ma_type='${maType}', sign='${absolute ? "abs" : "signed"}')`);
}

const AUTOCORR_SOURCE: Record<AutocorrSource, string> = { returns: "returns", rsi: "rsi", rsiChange: "rsi_change" };

export function computeRollingAutocorr(bars: OhlcBar[], source: AutocorrSource = "returns", lag = 1, window = 63, rsiPeriod = 14): DataPoint[] {
  return onBars(bars, `autocorr(lag=${int(lag)}, timeperiod=${int(window)}, source='${AUTOCORR_SOURCE[source] ?? "returns"}', rsi_period=${int(rsiPeriod)})`);
}

export function computeDeMarker(bars: OhlcBar[], period = 13): DataPoint[] {
  return onBars(bars, `td_demarker(${int(period)})`);
}

export function computeTDREI(bars: OhlcBar[], period = 5, filter = 0): DataPoint[] {
  return onBars(bars, `td_rei(${int(period)}, filter='${filter ? "demark" : "off"}')`);
}

export function computeVortex(bars: OhlcBar[], window = 14): { plus: DataPoint[]; minus: DataPoint[] } {
  const p = int(window);
  return linesOnBars(bars, { plus: `vortex_plus(${p})`, minus: `vortex_minus(${p})` });
}

export function computeChoppiness(bars: OhlcBar[], window = 14): DataPoint[] {
  return onBars(bars, `choppiness(${int(window)})`);
}

export function computeVHF(bars: OhlcBar[], window = 28): DataPoint[] {
  return onBars(bars, `vhf(${int(window)})`);
}

// ── Bands and volatility ─────────────────────────────────────────────────────

export function computeBollingerBands(data: DataPoint[], period = 20, mult = 2): { basis: DataPoint[]; upper: DataPoint[]; lower: DataPoint[] } {
  const a = `${int(period)}, ${num(mult)}`;
  return linesOnCloses(data, { basis: `bbands(${a}, type='middle')`, upper: `bbands(${a}, type='upper')`, lower: `bbands(${a}, type='lower')` });
}

/** Mean ± 1σ and ± 2σ (population σ, as Bollinger's) over `period`: the "Mean bands" Charts draws. */
export function computeRollingMeanBands(data: DataPoint[], period: number): { mean: DataPoint[]; bands: { mult: number; data: DataPoint[] }[] } {
  const p = int(period);
  const r = linesOnCloses(data, {
    mean: `bbands(${p}, 1, type='middle')`,
    up1: `bbands(${p}, 1, type='upper')`, dn1: `bbands(${p}, 1, type='lower')`,
    up2: `bbands(${p}, 2, type='upper')`, dn2: `bbands(${p}, 2, type='lower')`,
  });
  return { mean: r.mean, bands: [{ mult: 1, data: r.up1 }, { mult: -1, data: r.dn1 }, { mult: 2, data: r.up2 }, { mult: -2, data: r.dn2 }] };
}

/** ATR of a line: its closes as the bars, so the true range is the change in close. */
export function computeATR(data: DataPoint[], period = 14): DataPoint[] {
  return onCloses(data, `atr(${int(period)})`);
}

export function computeATRFromOHLC(bars: OhlcBar[], period = 14): DataPoint[] {
  return onBars(bars, `atr(${int(period)})`);
}

export function computeKeltner(bars: OhlcBar[], period = 20, mult = 2, atrPeriod = 10): { basis: DataPoint[]; upper: DataPoint[]; lower: DataPoint[] } {
  const a = `(${int(period)}, ${num(mult)}, ${int(atrPeriod)})`;
  return linesOnBars(bars, { basis: `keltner_middle${a}`, upper: `keltner_upper${a}`, lower: `keltner_lower${a}` });
}

export function computeDonchian(bars: OhlcBar[], period = 20): { upper: DataPoint[]; lower: DataPoint[]; mid: DataPoint[] } {
  const p = int(period);
  return linesOnBars(bars, { upper: `donchian_upper(${p})`, lower: `donchian_lower(${p})`, mid: `donchian_basis(${p})` });
}

export function computeBollingerPctB(bars: OhlcBar[], period = 20, mult = 2): DataPoint[] {
  return onBars(bars, `bb_percent_b(${int(period)}, ${num(mult)})`);
}

export function computeBollingerBandwidth(bars: OhlcBar[], period = 20, mult = 2): DataPoint[] {
  return onBars(bars, `bb_width(${int(period)}, ${num(mult)})`);
}

export function computeRealizedVol(bars: OhlcBar[], window = 21, periodsPerYear = 252): DataPoint[] {
  return onBars(bars, `hist_vol(timeperiod=${int(window)}, annual=${int(periodsPerYear)})`);
}

export function computeRollingDrawdown(bars: OhlcBar[], window = 252): DataPoint[] {
  return onBars(bars, `drawdown(${int(window)})`);
}

// ── Statistics ───────────────────────────────────────────────────────────────

export function computeRollingZScore(bars: OhlcBar[], window = 63): DataPoint[] {
  return onBars(bars, `zscore(Close, lookback=${int(window)})`);
}

export function computeRollingPercentile(bars: OhlcBar[], window = 252): DataPoint[] {
  return onBars(bars, `percent_rank(timeperiod=${int(window)})`);
}

/** The z-score of an indicator's line (an indicator drawn on another's pane). */
export function rollingZScoreOfSeries(s: DataPoint[], window: number): DataPoint[] {
  return onCloses(s, `zscore(Close, lookback=${int(window)})`);
}

/** The percent rank of an indicator's line. */
export function rollingPercentileOfSeries(s: DataPoint[], window: number): DataPoint[] {
  return onCloses(s, `percent_rank(timeperiod=${int(window)})`);
}

export function computeRobustZScore(bars: OhlcBar[], window = 63): DataPoint[] {
  return onBars(bars, `robust_zscore(Close, lookback=${int(window)})`);
}

export function computeWinsorizedZScore(bars: OhlcBar[], window = 63, clipPct = 5): DataPoint[] {
  return onBars(bars, `winsor_zscore(Close, lookback=${int(window)}, limit=${num(clipPct / 100)})`);
}

export function computeMinMaxNorm(bars: OhlcBar[], window = 63): DataPoint[] {
  return onBars(bars, `minmax_norm(${int(window)})`);
}

export function computeIqrPosition(bars: OhlcBar[], window = 63): DataPoint[] {
  return onBars(bars, `iqr_position(${int(window)})`);
}

export function computeRegResidual(bars: OhlcBar[], window = 63): DataPoint[] {
  return onBars(bars, `reg_residual(${int(window)})`);
}

export function computeFracDiff(bars: OhlcBar[], d = 0.4): DataPoint[] {
  return onBars(bars, `frac_diff(${num(d)})`);
}

export function computeRollingSkew(bars: OhlcBar[], window = 63): DataPoint[] {
  return onBars(bars, `skew(timeperiod=${int(window)})`);
}

export function computeRollingKurtosis(bars: OhlcBar[], window = 63): DataPoint[] {
  return onBars(bars, `kurtosis(timeperiod=${int(window)})`);
}

export function computeRollingEntropy(bars: OhlcBar[], window = 63, bins = 8): DataPoint[] {
  return onBars(bars, `entropy(timeperiod=${int(window)}, bins=${int(bins)})`);
}

export function computePersistence(bars: OhlcBar[], window = 63, pct = 20): DataPoint[] {
  return onBars(bars, `band_persistence(${int(window)}, ${num(pct)})`);
}

export function computePctileDispersion(bars: OhlcBar[], window = 63, hiPct = 90, loPct = 10): DataPoint[] {
  return onBars(bars, `pctl_dispersion(${int(window)}, ${num(hiPct)}, ${num(loPct)})`);
}

/** Where the close sits between its window's `loPct` and `hiPct` percentiles, 0–100 (clamped; none where they meet):
 *  lib/quantIndicators computePctBandPosition, on the engine's `percentile` lines (linear). */
export function computePctBandPosition(bars: OhlcBar[], window = 63, hiPct = 80, loPct = 20): DataPoint[] {
  const c = closesOf(bars.map((b) => ({ time: b.time, value: b.close })));
  if (c.values.length < window || window < 5) return [];
  const pct = (p: number) => run(`percentile(timeperiod=${int(window)}, percentile=${num(p)}, method='linear')`, c.values);
  const lo = pct(loPct), hi = pct(hiPct);
  const out: DataPoint[] = [];
  if (!lo || !hi) return out;
  for (let i = 0; i < c.values.length; i++) {
    if (hi[i] > lo[i]) out.push({ time: c.times[i] as string, value: Math.max(0, Math.min(1, (c.values[i] - lo[i]) / (hi[i] - lo[i]))) * 100 });
  }
  return out;
}

export function computeRankRoc(bars: OhlcBar[], window = 63, lookback = 10): DataPoint[] {
  return onBars(bars, `rank_roc(${int(window)}, ${int(lookback)})`);
}

export function computeHalfLife(bars: OhlcBar[], window = 126): DataPoint[] {
  return onBars(bars, `half_life(${int(window)})`);
}

export function computeHurst(bars: OhlcBar[], window = 252): DataPoint[] {
  return onBars(bars, `hurst(${int(window)})`);
}

export function computeEfficiencyRatio(bars: OhlcBar[], period = 20): DataPoint[] {
  return onBars(bars, `efficiency_ratio(${int(period)})`);
}

export function computeRegSlope(bars: OhlcBar[], window = 63): { slope: DataPoint[]; r2: DataPoint[] } {
  const p = int(window);
  return linesOnBars(bars, { slope: `reg_slope(${p})`, r2: `reg_r2(${p})` });
}

// ── TD ───────────────────────────────────────────────────────────────────────

/** TDST's levels; `trueHL` = 1 takes the setup bars' true highs and lows. */
export function computeTDST(bars: OhlcBar[], trueHL = 1): { resistance: DataPoint[]; support: DataPoint[] } {
  const a = `(hl='${trueHL ? "true_range" : "bar"}')`;
  return linesOnBars(bars, { resistance: `tdst_resistance${a}`, support: `tdst_support${a}` });
}

// ── Trend overlays, Aroon, Ichimoku, TTM Squeeze (step 3 part 2) ─────────────

export function computeAroon(bars: OhlcBar[], period = 14): { up: DataPoint[]; down: DataPoint[] } {
  if (bars.length < period + 1) return { up: [], down: [] };
  const p = int(period);
  return linesOnBars(bars, { up: `aroon_up(${p})`, down: `aroon_down(${p})` });
}

/** A line and the side each of its points is on (+1 below the price, −1 above), from two expressions on the bars. */
function sidedLine(bars: readonly OhlcBar[], valueExpr: string, trendExpr: string): { time: string; value: number; trend: 1 | -1 }[] {
  const b = barsOf(bars);
  const out: { time: string; value: number; trend: 1 | -1 }[] = [];
  if (!b.times.length) return out;
  const v = run(valueExpr, b.bars);
  const dir = run(trendExpr, b.bars);
  if (!v || !dir) return out;
  for (let i = 0; i < v.length; i++) {
    if (Number.isFinite(v[i]) && (dir[i] === 1 || dir[i] === -1)) out.push({ time: b.times[i] as string, value: v[i], trend: dir[i] as 1 | -1 });
  }
  return out;
}

export function computeSupertrend(bars: OhlcBar[], period = 10, mult = 3): ts.SupertrendPoint[] {
  const a = `(period=${int(period)}, multiplier=${num(mult)})`;
  return sidedLine(bars, `supertrend_line${a}`, `supertrend${a}`);
}

export function computePSAR(bars: OhlcBar[], step = 0.02, maxStep = 0.2): ts.PSARPoint[] {
  if (bars.length < 2) return [];
  const a = `(${num(step)}, ${num(maxStep)})`;
  return sidedLine(bars, `sar${a}`, `sar_trend${a}`);
}

/** Ichimoku's five lines on their own bars (no displacement: the render layer shifts the spans and the lagging line). */
export interface Ichimoku {
  conversion: DataPoint[];
  base: DataPoint[];
  leadA: DataPoint[];
  leadB: DataPoint[];
  lagging: DataPoint[];
  displacement: number;
}
export function computeIchimoku(bars: OhlcBar[], conv = 9, base = 26, spanB = 52, displacement = 26): Ichimoku {
  const [c, k, s] = [int(conv), int(base), int(spanB)];
  const r = linesOnBars(bars, {
    conversion: `ichimoku_conversion(periods=${c})`,
    base: `ichimoku_base(periods=${k})`,
    leadA: `ichimoku_span_a(conversion_periods=${c}, base_periods=${k})`,
    leadB: `ichimoku_span_b(periods=${s})`,
    lagging: "ichimoku_lagging",
  });
  return { ...r, displacement };
}

export function computeTTMSqueeze(bars: OhlcBar[], length = 20, bbMult = 2, kcMult = 1.5): quant.TtmSqueeze {
  const out: quant.TtmSqueeze = { mom: [], sqzOn: [] };
  const b = barsOf(bars);
  if (b.times.length < 2 * length || length < 3) return out;
  const L = int(length);
  const mom = run(`squeeze_momentum(kc_length=${L})`, b.bars);
  const on = run(`squeeze_on(bb_length=${L}, bb_mult=${num(bbMult)}, kc_length=${L}, kc_mult=${num(kcMult)})`, b.bars);
  if (!mom || !on) return out;
  for (let i = 0; i < mom.length; i++) {
    if (!Number.isFinite(mom[i])) continue;
    out.mom.push({ time: b.times[i] as string, value: mom[i] });
    out.sqzOn.push(on[i] === 1);
  }
  return out;
}

/** A line smoothed by the engine's moving average of a smoothing choice, over the line's own points (as Charts' code
 *  smoothed it): its SMA, EMA (seeded with the first values' SMA, as Charts' was), WMA, HMA (√n rounded down, as
 *  Charts' HMA and the engine's are; quantIndicators' copy rounded to nearest, so its lengths 7, 8, 13–15… differed)
 *  or RMA (the engine's, seeded with the first value; Charts' with the first values' SMA, a start that fades). */
const SMOOTH_FN: Record<quant.SmoothType, string | null> = { None: null, SMA: "sma", EMA: "ema", RMA: "rma", WMA: "wma", HMA: "hma" };
function smoothLine(c: Closes, type: quant.SmoothType | undefined, len: number): Closes {
  const fn = SMOOTH_FN[type ?? "None"];
  if (!fn || len < 2 || !c.values.length) return c;
  return closesOf(line(c.times, run(`${fn}(${int(len)})`, c.values)));
}

/** Percent rank and percentile bands of the close over a trailing window: the bands are the engine's `percentile`, the
 *  rank its `percent_rank`, and the window's low and high `percentile` at 0 and 100, on the source (the close or its
 *  smoothed line); each is then smoothed, and rescaled to 0–100 by its bar's window. */
export function computePercentRankBands(
  bars: OhlcBar[], window: number, pHi: number, pMid: number, pLo: number, method: "linear" | "nearest",
  smooth?: { srcType?: quant.SmoothType; srcLen?: number; outType?: quant.SmoothType; outLen?: number },
): quant.PercentRankBands {
  const out: quant.PercentRankBands = { pr: [], srcN: [], hiN: [], midN: [], loN: [], hiRaw: [], midRaw: [], loRaw: [] };
  const src = smoothLine(closesOf(bars.map((b) => ({ time: b.time, value: b.close }))), smooth?.srcType, smooth?.srcLen ?? 5);
  if (src.values.length < window || window < 5) return out;
  const W = int(window);
  const pct = (p: number, m: string) => run(`percentile(timeperiod=${W}, percentile=${num(p)}, method='${m}')`, src.values);
  const lo = pct(0, "linear");
  const hi = pct(100, "linear");
  if (!lo || !hi) return out;
  // Each bar's window low and high, by time, for the rescale.
  const at = new Map<string, number>();
  src.times.forEach((t, i) => at.set(String(t), i));
  const norm = (d: DataPoint): DataPoint => {
    const i = at.get(String(d.time));
    const rng = i === undefined ? NaN : hi[i] - lo[i];
    return { time: d.time, value: i !== undefined && rng > 0 ? ((d.value - lo[i]) / rng) * 100 : 50 };
  };
  const smoothed = (v: Float64Array | null): DataPoint[] => {
    const c = smoothLine(closesOf(line(src.times, v)), smooth?.outType, smooth?.outLen ?? 3);
    return line(c.times, c.values);
  };
  out.pr = smoothed(run(`percent_rank(timeperiod=${W})`, src.values));
  out.hiRaw = smoothed(pct(pHi, method));
  out.midRaw = smoothed(pct(pMid, method));
  out.loRaw = smoothed(pct(pLo, method));
  out.srcN = line(src.times, src.values).filter((d) => Number.isFinite(lo[at.get(String(d.time))!])).map(norm);
  out.hiN = out.hiRaw.map(norm);
  out.midN = out.midRaw.map(norm);
  out.loN = out.loRaw.map(norm);
  return out;
}

/** The autocorrelation of a pane's own line with itself `lag` bars back, over `window` values. */
export function rollingAutocorrOfSeries(series: DataPoint[], lag = 1, window = 63): DataPoint[] {
  if (window - lag < 5 || series.length < window) return [];
  return onCloses(series, `autocorr(lag=${int(lag)}, timeperiod=${int(window)}, source='level')`);
}

// ── TD Sequential and Combo, MACD S/R, MA slope (step 3 part 2, batch B) ────

/** TD Sequential's markers (TD Combo's with `combo`) from the engine's signed counts: a setup marker on every bar
 *  td_setup counts, its 9 perfected where td_perfection says, and a countdown marker on each bar the countdown moved. A
 *  completed setup restarts the countdown (and ends the other side's), and a 13 ends it. */
export function computeTDSequential(bars: OhlcBar[], signalsOnly = 0, aggressive = 0, combo = 0, deferral = 0): quant.TDMarker[] {
  const b = barsOf(bars);
  const n = b.times.length;
  if (n < 6) return [];
  const setup = run("td_setup", b.bars);
  const perfect = run("td_perfection", b.bars);
  const count = run(combo ? "td_combo" : `td_countdown(flavor='${aggressive ? "aggressive" : "standard"}', deferral='${deferral ? "bar8" : "off"}')`, b.bars);
  if (!setup || !perfect || !count) return [];
  const out: quant.TDMarker[] = [];
  const emit = (m: quant.TDMarker) => {
    if (!signalsOnly || (m.phase === "setup" && m.count === 9) || (m.phase === "countdown" && m.count === 13)) out.push(m);
  };
  for (let i = 0; i < n; i++) {
    const s = setup[i], c = count[i];
    if (s) emit({ time: b.times[i], phase: "setup", side: s > 0 ? "buy" : "sell", count: Math.abs(s), perfected: Math.abs(s) === 9 && perfect[i] !== 0 });
    const was = i === 0 || Math.abs(s) === 9 || Math.abs(count[i - 1]) === 13 ? 0 : count[i - 1];
    if (c && c !== was) emit({ time: b.times[i], phase: "countdown", side: c > 0 ? "buy" : "sell", count: Math.abs(c) });
  }
  return out;
}

/** MACD S/R's call in the engine's words, every setting written out. */
function macdSrCall(fn: string, c: macdSr.MacdSrConfig): string {
  return `${fn}(${int(c.fast)}, ${int(c.slow)}, ${int(c.signal)}, ${int(c.swing)}, max_levels=${int(c.maxLevels)}, ` +
    `ma_type='${c.oscMa}', signal_ma_type='${c.sigMa}', break_rule='${c.breakRule}')`;
}

/** The engine's bars for MACD S/R's highs, lows and closes, and which of them each engine bar is (a bar with no close
 *  isn't sent). */
function srBars(bars: macdSr.MacdSrBars): { bars: EngineBars; at: number[] } {
  const at: number[] = [];
  bars.closes.forEach((c, i) => {
    if (Number.isFinite(c)) at.push(i);
  });
  const c = f64(at.length, (k) => bars.closes[at[k]]);
  const h = f64(at.length, (k) => (Number.isFinite(bars.highs[at[k]]) ? bars.highs[at[k]] : bars.closes[at[k]]));
  const l = f64(at.length, (k) => (Number.isFinite(bars.lows[at[k]]) ? bars.lows[at[k]] : bars.closes[at[k]]));
  return { bars: { open: c, high: h, low: l, close: c, volume: new Float64Array(at.length) }, at };
}

/** The MACD and signal lines on closes, NaN where there is none, and their crosses (Pine's crossover: above now, at or
 *  below the bar before). */
function macdSrLines(closes: readonly number[], c: macdSr.MacdSrConfig): { macd: number[]; signal: number[]; crosses: macdSr.MacdSrCross[] } {
  const n = closes.length;
  const macd = new Array<number>(n).fill(NaN), signal = new Array<number>(n).fill(NaN);
  const at: number[] = [];
  closes.forEach((v, i) => {
    if (Number.isFinite(v)) at.push(i);
  });
  if (at.length) {
    const cl = f64(at.length, (k) => closes[at[k]]);
    const m = run(macdSrCall("macd_sr_line", c), cl), s = run(macdSrCall("macd_sr_signal", c), cl);
    at.forEach((i, k) => {
      if (m) macd[i] = m[k];
      if (s) signal[i] = s[k];
    });
  }
  const crosses: macdSr.MacdSrCross[] = [];
  for (let i = 1; i < n; i++) {
    const m = macd[i], s = signal[i], pm = macd[i - 1], ps = signal[i - 1];
    if (!Number.isFinite(m) || !Number.isFinite(s) || !Number.isFinite(pm) || !Number.isFinite(ps)) continue;
    if (m > s && pm <= ps) crosses.push({ idx: i, dir: "up" });
    else if (m < s && pm >= ps) crosses.push({ idx: i, dir: "down" });
  }
  return { macd, signal, crosses };
}

/** MACD S/R's oscillator: the MACD and signal lines and their crosses, as macdSrLevels' macdCrosses. */
export function macdCrosses(closes: number[], cfg: macdSr.MacdSrConfig): { macd: number[]; signal: number[]; crosses: macdSr.MacdSrCross[] } {
  return macdSrLines(closes, macdSr.normalizeMacdSrConfig(cfg));
}

/** The engine's level book (macd_sr_levels) on the bars, as macdSrLevels' levels: `period`, when given, numbers each
 *  bar's higher-timeframe period. */
function macdSrBook(bars: macdSr.MacdSrBars, c: macdSr.MacdSrConfig, tf: macdSr.MacdSrTf, period?: number[]): Pick<macdSr.MacdSrOut, "live" | "history" | "breaks"> {
  const none = { live: [], history: [], breaks: [] };
  const b = srBars(bars);
  if (!b.at.length) return none;
  const got = records(macdSrCall("macd_sr_levels", c), b.bars, period ? b.at.map((i) => period[i]) : undefined);
  if (!got) return none;
  const { rows, width } = got;
  const history: macdSr.MacdSrLevel[] = [];
  for (let k = 0; k + width <= rows.length; k += width) {
    const [price, side, anchor, created, end, why] = rows.subarray(k, k + width);
    history.push({
      side: side > 0 ? "support" : "resistance", price, anchorIdx: b.at[anchor], createdIdx: b.at[created],
      endIdx: end < 0 ? null : b.at[end], endReason: why === 1 ? "break" : why === 2 ? "evict" : null, tf,
    });
  }
  const live = history.filter((l) => l.endIdx == null);
  // A bar's breaks as Charts listed them: the newest level first.
  const breaks: macdSr.MacdSrBreak[] = history
    .filter((l) => l.endReason === "break")
    .map((l) => ({ idx: l.endIdx as number, direction: l.side === "support" ? ("down" as const) : ("up" as const), level: l }))
    .sort((x, y) => x.idx - y.idx || y.level.createdIdx - x.level.createdIdx);
  return { live, history, breaks };
}

/** MACD S/R on the chart's own bars, as macdSrLevels' computeMacdSr. */
export function computeMacdSr(bars: macdSr.MacdSrBars, cfg?: Partial<macdSr.MacdSrConfig> | null, tf: macdSr.MacdSrTf = "chart"): macdSr.MacdSrOut {
  const c = macdSr.normalizeMacdSrConfig(cfg);
  return { tf, ...macdSrLines(bars.closes, c), ...macdSrBook(bars, c, tf) };
}

/** A higher timeframe's MACD S/R set on the chart's bars, as macdSrLevels' computeMacdSrHtf: the MACD is the higher
 *  bars' (macdSrLevels' resampleToTf makes them), the levels the engine's book on the chart's bars. */
export function computeMacdSrHtf(times: (string | number)[], bars: macdSr.MacdSrBars, tf: Exclude<macdSr.MacdSrTf, "chart">, cfg?: Partial<macdSr.MacdSrConfig> | null): macdSr.MacdSrOut {
  const c = macdSr.normalizeMacdSrConfig(cfg);
  const h = macdSr.resampleToTf(times, bars, tf);
  const { macd, signal, crosses } = macdSrLines(h.closes, c);
  const period = new Array<number>(bars.closes.length).fill(0);
  h.ranges.forEach((r, j) => {
    for (let i = r.first; i <= r.last; i++) period[i] = j;
  });
  return {
    tf, macd, signal, crosses: crosses.map((x) => ({ idx: h.ranges[x.idx].last, dir: x.dir })),
    ...macdSrBook(bars, c, tf, period), htfBars: h.ranges,
  };
}

/** Every requested higher timeframe's set, as macdSrLevels' computeMacdSrMtf (timeframes not coarser than the chart's
 *  are skipped). */
export function computeMacdSrMtf(
  times: (string | number)[],
  bars: macdSr.MacdSrBars,
  cfg: Partial<macdSr.MacdSrConfig> | null | undefined,
  tfs: Exclude<macdSr.MacdSrTf, "chart">[],
  chartFreq: macdSr.BarFrequency = macdSr.inferBarFrequency(times),
): macdSr.MacdSrOut[] {
  const out: macdSr.MacdSrOut[] = [];
  const seen = new Set<string>();
  for (const tf of tfs) {
    if (seen.has(tf) || !macdSr.tfIsHigher(tf, chartFreq)) continue;
    seen.add(tf);
    out.push(computeMacdSrHtf(times, bars, tf, cfg));
  }
  return out;
}

/** Charts' MA Slope: the moving average's change over `lookback` bars, per bar, in basis points of the average
 *  (ma_slope_curve_slope). */
export function computeMaSlope(bars: OhlcBar[], maType: MaType, period: number, lookback: number): DataPoint[] {
  // Without curvature's events: the slope doesn't read them.
  return onBars(bars, `ma_slope_curve_slope(period=${int(period)}, ma_type='${maType}', slope_lookback=${int(lookback)}, detect_curvature=False)`);
}

// ── Both HARSIs, Indicator Response, the Trend Template (step 3 part 2, batch C) ──

/** Every bar as the engine's columns, in the caller's order (a bar without a high, low or open has its close there): a
 *  line it gives back is the caller's bar for bar. */
function everyBar(n: number, close: (i: number) => number, high?: (i: number) => number | undefined, low?: (i: number) => number | undefined): EngineBars {
  const o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    c[i] = o[i] = close(i);
    const hi = high?.(i), lo = low?.(i);
    h[i] = hi !== undefined && Number.isFinite(hi) ? hi : c[i];
    l[i] = lo !== undefined && Number.isFinite(lo) ? lo : c[i];
  }
  return { open: o, high: h, low: l, close: c, volume: new Float64Array(n) };
}

/** The engine's values as Charts' (number | null)[]: null where it has no reading (and everywhere when it refused). */
function nullable(n: number, v: Float64Array | null, from = 0): (number | null)[] {
  const out = new Array<number | null>(n).fill(null);
  if (v) for (let i = from; i < n; i++) if (Number.isFinite(v[i])) out[i] = v[i];
  return out;
}

/** A whole number of bars, 0 allowed (the alert HARSI's smoothing). */
const count = (x: number): string => String(Math.max(0, Math.round(Number.isFinite(x) ? x : 0)));

/** Charts' HARSI (lib/harsi harsiCompute, same arguments): its RSI line (and signal, the same), %K and %D, the
 *  registry's harsi_charts_rsi, _k and _d, and the price Heikin-Ashi candles the research pages read (haOpen, haHigh,
 *  haLow, haClose, and values = haClose − haOpen; step 4 part 2). All of them come from one engine call, harsi_charts,
 *  made when the first is read: apart, the four calls built the candles four times and cost the HARSI optimizer three
 *  times the TypeScript's single pass. */
export function harsiCompute(closes: number[], highs: number[], lows: number[], opts: Record<string, any> = {}): harsiTs.HarsiOutput {
  const { candleLength = 14, candleSmoothing = 1, rsiLength = 7, rsiSmoothed = true, stochLength = 14, smoothK = 3, smoothD = 3, stochFit = 80 } = opts;
  const n = closes.length;
  // As harsiCompute: nothing at all on fewer bars than its longest length and two.
  if (n < Math.max(candleLength, rsiLength, stochLength) + 2) return { values: [], signal: [], haClose: [], haOpen: [], haHigh: [], haLow: [], rsi: [], stochK: [], stochD: [] };
  const expr = `harsi_charts(timeperiod=${int(rsiLength)}, candle_smoothing=${int(candleSmoothing)}, scale=${num(stochFit)}, ` +
    `rsi_type='${rsiSmoothed ? "wilder" : "simple"}', stoch_length=${int(stochLength)}, smooth_k=${int(smoothK)}, smooth_d=${int(smoothD)})`;
  let all: (number | null)[][] | null = null;
  let body: (number | null)[] | null = null;
  const lines = (): (number | null)[][] => (all ??= barColumns(n, records(expr, everyBar(n, (i) => closes[i], (i) => (highs ?? closes)[i], (i) => (lows ?? closes)[i]))));
  const col = (k: number) => () => lines()[k] ?? none(n);
  const lazy = (get: () => (number | null)[]): PropertyDescriptor => ({ enumerable: true, configurable: true, get });
  return Object.defineProperties({} as harsiTs.HarsiOutput, {
    rsi: lazy(col(0)),
    signal: lazy(col(0)),
    stochK: lazy(col(1)),
    stochD: lazy(col(2)),
    haOpen: lazy(col(3)),
    haHigh: lazy(col(4)),
    haLow: lazy(col(5)),
    haClose: lazy(col(6)),
    values: lazy(() => (body ??= col(6)().map((c, i) => {
      const o = col(3)()[i];
      return c === null || o === null ? null : c - o;
    }))),
  });
}

/** "HARSI (alert version)" (lib/harsiAlert harsiAlert): the engine's own HARSI, harsi_open, _high, _low and _close
 *  for the candles, harsi_rsi, harsi_ma and harsi_flip, each drawn from the bar it is real on (harsiAlertStarts). */
export function harsiAlert(bars: readonly { high: number; low: number; close: number }[], o: harsiAlertTs.HarsiAlertOptions): harsiAlertTs.HarsiAlert {
  const n = bars.length;
  const starts = harsiAlertTs.harsiAlertStarts(n, o);
  const none = () => new Array<number | null>(n).fill(null);
  if (!starts) return { open: none(), high: none(), low: none(), close: none(), rsi: none(), ma: none(), flip: none(), start: n };
  const b = everyBar(n, (i) => bars[i].close, (i) => bars[i].high, (i) => bars[i].low);
  const hl = `timeperiod=${int(o.period)}, smoothing=${count(o.smoothing)}`;
  const at = (fn: string, from: number) => nullable(n, run(`${fn}(${hl})`, b), from);
  return {
    open: at("harsi_open", starts.start),
    high: at("harsi_high", starts.start),
    low: at("harsi_low", starts.start),
    close: at("harsi_close", starts.start),
    rsi: at("harsi_rsi", starts.rsiStart),
    ma: nullable(n, run(`harsi_ma(period=${int(o.maPeriod)}, ma_type='${o.maType}', harsi_period=${int(o.period)}, smoothing=${count(o.smoothing)})`, b), starts.maFrom),
    flip: at("harsi_flip", starts.start),
    start: starts.start,
  };
}

/** Indicator Response's input in the engine's words (lib/responseAnalog resolveResponseInput's choices). */
function responseInput(source: number, period: number): string {
  const per = int(Math.max(2, Math.floor(period || 14)));
  switch (source) {
    case 1: return `harsi_charts_rsi(timeperiod=${per})`;
    case 2: return `harsi_charts_k(stoch_length=${per})`;
    case 3: return `slow_stoch_k(${per})`;
    case 4: return `willr(${per})`;
    case 5: return `cci(${per})`;
    case 6: return "Close";
    default: return `harsi_rsi(timeperiod=${per})`;
  }
}
const responseArgs = (p: resp.ResponseAnalogParams): string =>
  `${int(p.history)}, ${num(p.reversal)}, tol=${num(p.tol ?? 0.2)}, min_analogs=${int(p.minAnalogs ?? 3)}, reversal_mult=${num(p.reversalMult ?? 1)}`;
/** Indicator Response's lines (ResponseAnalogOut's series). */
export type ResponseLine = Exclude<keyof resp.ResponseAnalogOut, "reversal">;
const RESPONSE_FN: Record<ResponseLine, string> = {
  pctile: "ind_response_pctile", ratio: "ind_response_ratio", pricePct: "ind_leg_price_pct", legMove: "ind_leg_move",
  legBars: "ind_leg_bars", legDir: "ind_leg_dir", analogs: "ind_leg_analogs",
};
const responseBars = (bars: readonly OhlcBar[]): EngineBars => everyBar(bars.length, (i) => bars[i].close, (i) => bars[i].high, (i) => bars[i].low);

/** Indicator Response's input (lib/responseAnalog resolveResponseInput): the indicator the legs are read on, as the
 *  engine computes it (no reading in its warm-up or where E1 leaves it none). */
export function resolveResponseInput(bars: OhlcBar[], source: number, period: number): (number | null)[] {
  return nullable(bars.length, run(responseInput(source, period), responseBars(bars)));
}

/** One of Indicator Response's lines (lib/responseAnalog computeResponseAnalogOnBars(…)[key]): ind_response_pctile and
 *  its family, on the input the engine computes. */
export function responseAnalogLine(bars: OhlcBar[], source: number, period: number, p: resp.ResponseAnalogParams, key: ResponseLine): (number | null)[] {
  return nullable(bars.length, run(`${RESPONSE_FN[key]}(${responseInput(source, period)}, ${responseArgs(p)})`, responseBars(bars)));
}

/** Indicator Response's lines (lib/responseAnalog computeResponseAnalogOnBars, without the reversal it used): each one
 *  the engine's own call, computed when it is first read, so a screen reading three pays for three. */
export function computeResponseAnalogOnBars(bars: OhlcBar[], source: number, period: number, p: resp.ResponseAnalogParams): Omit<resp.ResponseAnalogOut, "reversal"> {
  const memo = new Map<ResponseLine, (number | null)[]>();
  const get = (key: ResponseLine) => {
    let v = memo.get(key);
    if (!v) memo.set(key, (v = responseAnalogLine(bars, source, period, p, key)));
    return v;
  };
  const out = {} as Omit<resp.ResponseAnalogOut, "reversal">;
  for (const key of Object.keys(RESPONSE_FN) as ResponseLine[]) Object.defineProperty(out, key, { get: () => get(key), enumerable: true });
  return out;
}

/** The comparison Indicator Response's past legs draws at bar `at` (lib/responseAnalog responseAnalogDetailAt on
 *  resolveResponseInput): the engine's records ind_response_legs. Null when there is no leg there. */
export function responseAnalogDetailOnBars(
  bars: OhlcBar[], source: number, period: number, p: resp.ResponseAnalogParams, at = -1,
): Pick<resp.ResponseAnalogDetail, "bar" | "dir" | "legStart" | "move" | "pricePct" | "pctile" | "analogs"> | null {
  const got = records(`ind_response_legs(${responseInput(source, period)}, ${responseArgs(p)}, at=${Math.round(at)})`, responseBars(bars));
  if (!got || got.width < 6 || got.rows.length < got.width) return null;
  const { rows, width } = got;
  const v = (x: number) => (Number.isFinite(x) ? x : null);
  const analogs: resp.AnalogLegDetail[] = [];
  for (let r = width; r + width <= rows.length; r += width) {
    analogs.push({ start: rows[r], end: rows[r + 1], sample: rows[r + 2], indMove: rows[r + 3], respPct: rows[r + 4], fullPct: rows[r + 5] });
  }
  return { legStart: rows[0], bar: rows[1], dir: rows[2], pctile: v(rows[3]), move: v(rows[4]), pricePct: v(rows[5]), analogs };
}

/** The Trend Template's count of its 7 price criteria per bar (lib/trendTemplate trendTemplateHistory): trend_template,
 *  told its frame. */
export function trendTemplateHistory(bars: trend.TrendBar[], frame: trend.TrendFrame, params: trend.TrendTemplateParams = trend.TREND_TEMPLATE_DEFAULTS): (number | null)[] {
  const n = bars.length;
  if (!n) return [];
  // Without a high and low on every bar it reads the closes, as Charts' does: the engine is sent the gaps.
  const c = f64(n, (i) => bars[i].close);
  const b: EngineBars = {
    open: c, close: c, volume: new Float64Array(n),
    high: f64(n, (i) => bars[i].high ?? NaN), low: f64(n, (i) => bars[i].low ?? NaN),
  };
  return nullable(n, run(`trend_template(frame='${frame}', above_low=${num(params.aboveLowPct)}, within_high=${num(params.withinHighPct)}, slope_months=${num(params.slopeMonths)})`, b));
}

// ── A line with no volume: the pairs MiniChart, the band indicators ─────────

/** A line as bars (o = h = l = c), each with a volume of 1, or `volume`'s on its day (0 where it has none). */
function lineBars(data: readonly DataPoint[], volume?: readonly DataPoint[]): Bars {
  const vol = volume?.length ? new Map(volume.map((d) => [d.time, d.value])) : null;
  const bars = data.map((d) => ({ time: d.time, open: d.value, high: d.value, low: d.value, close: d.value }));
  return barsOf(bars, data.map((d) => (vol ? vol.get(d.time) ?? 0 : 1)));
}

/** OBV of a line: each bar's volume, or 1 a bar without volume, added on an up close and taken on a down one. It is
 *  Charts' OBV (obvLine), which starts at the first bar's volume as TA-Lib's does; the TypeScript here started at 0. */
export function computeOBV(data: DataPoint[], volume?: DataPoint[]): DataPoint[] {
  if (data.length < 2) return [];
  const b = lineBars(data, volume);
  return line(b.times, run("obv", b.bars));
}

/** The pairs MiniChart's VWAP: anchored at the first bar, so with no volume the line's running average. */
export function computeVWAP(data: DataPoint[], volume?: DataPoint[]): DataPoint[] {
  const b = lineBars(data, volume);
  return b.times.length ? line(b.times, run("anchored_vwap", b.bars)) : [];
}

// ── Volume (lib/candleIndicators) ────────────────────────────────────────────

export const atrLine = (bars: OhlcBar[], period: number): DataPoint[] => computeATRFromOHLC(bars, period);

export const stochLines = (bars: OhlcBar[], kPeriod: number, dPeriod: number): { k: DataPoint[]; d: DataPoint[] } =>
  computeSlowStochastic(bars, kPeriod, dPeriod, 1);

/** Volume through the last bar, else each bar counts as one share (lib/candleIndicators). */
const volumeOrOnes = (bars: readonly OhlcBar[]): number[] => candle.volumesOf(bars) ?? bars.map(() => 1);

export function obvLine(bars: readonly OhlcBar[]): { line: DataPoint[]; volume: boolean } {
  const b = barsOf(bars, volumeOrOnes(bars));
  return { line: b.times.length ? line(b.times, run("obv", b.bars)) : [], volume: candle.hasVolume(bars) };
}

export function vwapLine(bars: readonly OhlcBar[], period = candle.VWAP_PERIOD): { line: DataPoint[]; volume: boolean } {
  const b = barsOf(bars, volumeOrOnes(bars));
  return { line: b.times.length ? line(b.times, run(`vwap(${int(period)})`, b.bars)) : [], volume: candle.hasVolume(bars) };
}

// ── The research pages' arrays (step 4) ──────────────────────────────────────
//
// The research pages read a line as an array aligned with their bars: null before its first reading and wherever the
// engine has none (E1: a window whose price hasn't moved). These keep the names and shapes of the copies they replaced,
// so a page changes only its import. A missing value leaves the moving averages, ATR and Stochastic no reading after
// it, as Charts' TypeScript does, but for the moving averages (computeMaByType), which average the values a series has, as
// Charts averages an indicator's line; RSI reads a change into or out of it as no change, as lib/rsi does. A series
// that starts with missing values (an indicator's warm-up, a metric before its first print) is read from its first
// value. Both ways, the engine's and the TypeScript's.

/** Highs, lows and closes as the engine's columns, bar for bar (a missing high or low stands in as the close). */
const hlcBars = (h: readonly number[], l: readonly number[], c: readonly number[]): EngineBars =>
  everyBar(c.length, (i) => nanOf(c[i]), (i) => h[i], (i) => l[i]);

/** Wilder's RSI of `values` (lib/rsi's wilderRSI): the first reading after `period` changes, Charts' and the alerts'. */
export function wilderRSI(values: number[], period = 14): (number | null)[] {
  const n = values.length;
  const f = firstValue(values);
  if (f > 0) return f >= n ? none(n) : padded(f, wilderRSI(values.slice(f), period));
  if (!(period >= 1) || n < period + 1) return none(n);
  return nullable(n, run(`rsi(${int(period)})`, rsiChanges(values, period)));
}

/** The series the engine's RSI reads for lib/rsi's: the values, or where some are missing the running sum of the changes
 *  lib/rsi reads (a change into or out of a missing value is none; one among the first `period` leaves no reading at
 *  all). An RSI reads only changes, so it is lib/rsi's on both. */
function rsiChanges(values: number[], period: number): Float64Array {
  const n = values.length;
  if (values.every(Number.isFinite)) return Float64Array.from(values);
  const out = new Float64Array(n);
  for (let i = 0; i <= period; i++) if (!Number.isFinite(values[i])) return out.fill(NaN);
  out[0] = values[0];
  for (let i = 1; i < n; i++) {
    const d = values[i] - values[i - 1];
    out[i] = out[i - 1] + (Number.isFinite(d) ? d : 0);
  }
  return out;
}

/** Whether a series has a missing value: then it goes through computeMaByType either way, which averages the values it has. */
function gapped(v: readonly number[]): boolean {
  for (let i = 0; i < v.length; i++) if (!Number.isFinite(v[i])) return true;
  return false;
}
/** One moving-average type on `values`, aligned (maEngine's series, by the same names below). */
function maOf(type: MaType, values: number[], period: number, opts?: MaOptions): (number | null)[] {
  return period >= 1 ? computeMaByType(values, period, type, opts) : none(values.length);
}
export function smaSeries(values: number[], period: number): (number | null)[] {
  return maOf("SMA", values, period);
}
export function emaSeries(values: number[], period: number): (number | null)[] {
  return maOf("EMA", values, period);
}
export function wmaSeries(values: number[], period: number): (number | null)[] {
  return maOf("WMA", values, period);
}
export function hmaSeries(values: number[], period: number): (number | null)[] {
  return maOf("HMA", values, period);
}
export function demaSeries(values: number[], period: number): (number | null)[] {
  return maOf("DEMA", values, period);
}
export function temaSeries(values: number[], period: number): (number | null)[] {
  return maOf("TEMA", values, period);
}
export function kamaSeries(values: number[], period: number): (number | null)[] {
  return maOf("KAMA", values, period);
}
/** FRAMA reads the highs and lows only (its price is their midpoint). */
export function framaSeries(highs: number[], lows: number[], period: number, fc = 1, sc = 198): (number | null)[] {
  const mid = highs.map((h, i) => (h + lows[i]) / 2);
  return maOf("FRAMA", mid, period, { highs, lows, framaFC: fc, framaSC: sc });
}
/** T3 on `source` when given (the (H+L+2C)/4 blend), else on `values`. */
export function t3Series(values: number[], period: number, volumeFactor = 0.7, source?: number[]): (number | null)[] {
  return maOf("T3", source ?? values, period, { t3VolumeFactor: volumeFactor });
}
export function almaSeries(values: number[], period: number, offset = 0.85, sigma = 6): (number | null)[] {
  return maOf("ALMA", values, period, { almaOffset: offset, almaSigma: sigma });
}
export function lsmaSeries(values: number[], period: number, offset = 0): (number | null)[] {
  return maOf("LSMA", values, period, { lsmaOffset: offset });
}
export function slsmaSeries(values: number[], period: number, offset = 0): (number | null)[] {
  return maOf("SLSMA", values, period, { lsmaOffset: offset });
}

/** Index-timed bars for Charts' TypeScript, which reads OHLC objects. */
/** Elliott Wave Oscillator on the bars' midpoint, in price units (lib/oscillatorMath's: SMA(HL2, fast) − SMA(HL2, slow)):
 *  the engine's ewo(…, source='HL2', use_percent=false). */
export function ewoSeries(highs: number[], lows: number[], fast: number, slow: number): (number | null)[] {
  const n = highs.length;
  const mid = f64(n, (i) => (highs[i] + lows[i]) / 2);
  const f = firstValue(mid);
  if (f > 0) return f >= n ? none(n) : padded(f, ewoSeries(highs.slice(f), lows.slice(f), fast, slow));
  if (!(fast >= 1 && slow >= 1)) return none(n);
  // HL2 sent as the closes: the same two averages, a fifth of the copying.
  return nullable(n, run(`ewo(sma1_length=${int(fast)}, sma2_length=${int(slow)}, source='Close', use_percent=false)`, mid));
}

/** The highest of each `period` values ending at it, missing values left out (the engine's highest): none before the
 *  first full window, or where a window holds no value. With `partial`, the first windows are the values so far. */
export function highestSeries(values: ArrayLike<number | null>, period: number, opts?: { partial?: boolean }): (number | null)[] {
  return extremeSeries("highest", values, period, opts?.partial);
}
/** The lowest of each `period` values ending at it: as highestSeries. */
export function lowestSeries(values: ArrayLike<number | null>, period: number, opts?: { partial?: boolean }): (number | null)[] {
  return extremeSeries("lowest", values, period, opts?.partial);
}
function extremeSeries(fn: "highest" | "lowest", values: ArrayLike<number | null>, period: number, partial = false): (number | null)[] {
  const n = values.length, p = Math.round(period);
  if (!(p >= 1) || !n) return none(n);
  // A partial window is the window over p − 1 missing values and the values so far: the engine leaves missing ones out.
  // An infinite value is a missing one.
  const pad = partial ? p - 1 : 0;
  const at = (i: number) => { const x = values[i]; return x != null && Number.isFinite(x) ? x : Number.NaN; };
  const v = f64(pad + n, (i) => (i < pad ? Number.NaN : at(i - pad)));
  const line = run(`${fn}(length=${p})`, v);
  return nullable(n, line && pad ? line.subarray(pad) : line);
}

/** A statistic of a plain series (a metric, a spread) through one of the door's bar functions: the values as the
 *  closes, its line back as an array aligned with them, null where it has none. */
export function onSeries(values: readonly number[], f: (bars: OhlcBar[]) => DataPoint[]): (number | null)[] {
  return byIndex(values.length, f(indexBars(values as number[], values as number[], values as number[]).slice(firstValue(values))));
}

const indexBars = (h: readonly number[], l: readonly number[], c: readonly number[]): OhlcBar[] =>
  c.map((close, i) => ({ time: String(i), open: close, high: h[i], low: l[i], close }));
/** Plain arrays as bars timed by their index (closes for the open), for a door function that reads bars; `byBar` reads
 *  its line back. */
export const barsByIndex = (highs: readonly number[], lows: readonly number[], closes: readonly number[]): OhlcBar[] => indexBars(highs, lows, closes);
/** A plain series as points timed by its index, for a door function that reads points. */
export const pointsByIndex = (values: readonly number[]): DataPoint[] => values.map((value, i) => ({ time: String(i), value }));
/** A line of bars or points timed by their index (above) as an array of `n`, none where it has no point. */
export const byBar = (n: number, line: readonly DataPoint[]): (number | null)[] => byIndex(n, line);
const byIndex = (n: number, pts: readonly DataPoint[]): (number | null)[] => {
  const out = none(n);
  for (const p of pts) out[Number(p.time)] = p.value;
  return out;
};

/** Wilder's ATR on highs, lows and closes (gap analysis' atrSeries, which was Charts' ATR): the first reading at bar `period`. */
export function atrSeries(h: number[], l: number[], c: number[], period = 14): (number | null)[] {
  const n = c.length;
  const f = firstValue(c);
  if (f > 0) return f >= n ? none(n) : padded(f, atrSeries(h.slice(f), l.slice(f), c.slice(f), period));
  if (!(period >= 1) || n <= period) return none(n);
  return nullable(n, run(`atr(${int(period)})`, hlcBars(h, l, c)));
}

/** Stochastic %K and %D on highs, lows and closes, aligned: Charts' Slow Stochastic, whose `slowing` 1 is the raw %K.
 *  As TA-Lib's, %K has its first reading on the bar %D starts. */
export function stochSeries(h: number[], l: number[], c: number[], kPeriod = 14, dPeriod = 3, slowing = 1): { k: (number | null)[]; d: (number | null)[] } {
  const n = c.length;
  const f = firstValue(c);
  if (f > 0) {
    if (f >= n) return { k: none(n), d: none(n) };
    const r = stochSeries(h.slice(f), l.slice(f), c.slice(f), kPeriod, dPeriod, slowing);
    return { k: padded(f, r.k), d: padded(f, r.d) };
  }
  const a = `(${int(kPeriod)}, ${int(slowing)}, ${int(dPeriod)})`;
  const bars = hlcBars(h, l, c);
  return { k: nullable(n, n ? run(`stoch_k${a}`, bars) : null), d: nullable(n, n ? run(`stoch_d${a}`, bars) : null) };
}

// ── The research pages' own indicators (step 4 part 2) ──────────────────────
//
// What only the research pages computed, each now one engine record function (stockalert/indicator/research.go): one
// row a bar, several lines of one computation. The shapes are the TypeScript's they replaced, which stays the
// fallback, as Charts' does.

/** A record function's rows as `width` columns of n: null where the engine has no reading (`keep` keeps an infinity),
 *  and every column empty when it refused. */
function barColumns(n: number, r: { width: number; rows: Float64Array } | null, keep = false): (number | null)[][] {
  if (!r || r.width === 0) return [none(n)];
  const cols = Array.from({ length: r.width }, () => none(n));
  if (r.rows.length < r.width * n) return cols;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < r.width; k++) {
      const v = r.rows[i * r.width + k];
      if (keep ? !Number.isNaN(v) : Number.isFinite(v)) cols[k][i] = v;
    }
  }
  return cols;
}

/** The colour of Heikin-Ashi candles drawn on a line itself (lib/harsi harsiCandleColors): 1 green, 0 red, null before
 *  the line has two values; a tie keeps the colour. line_ha_colors. */
export function harsiCandleColors(line: (number | null)[]): (0 | 1 | null)[] {
  const n = line.length;
  if (!n) return [];
  const v = f64(n, (i) => {
    const x = line[i];
    return x !== null && Number.isFinite(x) ? x : NaN;
  });
  return barColumns(n, records("line_ha_colors", v))[0] as (0 | 1 | null)[];
}

/** HARSI's RSI (raw, 0–100) on a longer frame's bar still in progress, on each shorter bar (lib/harsi harsiLiveRsi, the
 *  HARSI deciles' live week): `periodOfBar` numbers each bar's period, as weeklyBarsFromDaily's weekOfBar.
 *  harsi_charts_rsi_live, with no reading where the price is frozen (E1), as harsi_charts_rsi on the periods' bars. */
export function harsiLiveRsi(closes: number[], highs: number[], lows: number[], periodOfBar: ArrayLike<number>, period: number): (number | null)[] {
  const n = closes.length;
  if (!n) return [];
  const bars: EngineBars = { open: f64(n, (i) => closes[i]), high: f64(n, (i) => highs[i]), low: f64(n, (i) => lows[i]), close: f64(n, (i) => closes[i]), volume: new Float64Array(n) };
  return barColumns(n, records(`harsi_charts_rsi_live(timeperiod=${int(period)})`, bars, Float64Array.from(periodOfBar)))[0];
}

/** The TVA optimizer's oscillator (lib/tva tvaCompute, same arguments and shape): tva. */
export function tvaCompute(input: tvaTs.TvaInput): tvaTs.TvaOutput;
export function tvaCompute(closes: number[], volumes: number[], p1?: number, p2?: number, p3?: number): tvaTs.TvaOutput;
export function tvaCompute(closesOrInput: number[] | tvaTs.TvaInput, volumes?: number[], p1?: number, p2?: number, p3?: number): tvaTs.TvaOutput {
  const closes = Array.isArray(closesOrInput) ? closesOrInput : closesOrInput.closes;
  const vols: number[] = (Array.isArray(closesOrInput) ? volumes : closesOrInput.volumes) ?? [];
  const length: number = Array.isArray(closesOrInput) ? p1 ?? 15 : closesOrInput.period ?? 15;
  const smo: number = Array.isArray(closesOrInput) ? p2 ?? 3 : closesOrInput.smo ?? 3;
  const mult: number = Array.isArray(closesOrInput) ? p3 ?? 5 : closesOrInput.mult ?? 5;
  const n = closes.length;
  // As tvaCompute: nothing at all on fewer bars than the length and two, or without a volume a bar.
  if (n < length + 2 || vols.length !== n) return { values: [], signal: [], os_raw: [], os: [], bullPressure: [], bearPressure: [], a: [], b: [] };
  const c = f64(n, (i) => closes[i]);
  const bars: EngineBars = { open: c, high: c, low: c, close: c, volume: f64(n, (i) => vols[i]) };
  // A smoothing of 1 or less is no smoothing (the engine reads it so); 0 is sent as 1.
  const r = records(`tva(length=${int(length)}, smo=${int(smo)}, mult=${num(mult)})`, bars);
  if (!r || r.width !== 6) return { values: [], signal: [], os_raw: [], os: [], bullPressure: [], bearPressure: [], a: [], b: [] };
  // Each line is made from the rows when first read: the optimizer's regime signal reads one of the six.
  const cols: ((number | null)[] | undefined)[] = [];
  const col = (k: number) => () => (cols[k] ??= rowColumn(n, r, k));
  const lazy = (get: () => (number | null)[]): PropertyDescriptor => ({ enumerable: true, configurable: true, get });
  return Object.defineProperties({} as tvaTs.TvaOutput, {
    values: lazy(col(1)), signal: lazy(col(1)), os_raw: lazy(col(0)), os: lazy(col(1)),
    a: lazy(col(2)), b: lazy(col(3)), bullPressure: lazy(col(4)), bearPressure: lazy(col(5)),
  });
}

/** The features Similar Setups computes (featureMeta's), which the engine's setup_features knows. */
const SETUP_FEATURES = new Set(setupsTs.featureKeys);
/** An array's values as the engine reads them: NaN where one is missing (null, undefined), or past the array's end, as
 *  the TypeScript's arithmetic reads them. A plain loop: this runs for every ticker a screen reads. */
function valuesOf(n: number, a: ArrayLike<number>): Float64Array {
  const out = new Float64Array(n);
  const m = Math.min(n, a.length);
  for (let i = 0; i < m; i++) {
    const v = a[i];
    out[i] = v == null ? NaN : v;
  }
  for (let i = m; i < n; i++) out[i] = NaN;
  return out;
}

/** Similar Setups' and the Setups Screener's features (lib/similarSetupsAlgorithms computeFeatures, same arguments and
 *  shape): every feature asked for in one setup_features call, a column each. As there, a page without highs and lows
 *  reads its closes for them, without volume zeros, and without opens its own (HARSI's (H+L+C)/3, the gap's close);
 *  the benchmark's closes are the record's extra. */
export function computeFeatures(input: setupsTs.FeatureComputeInput | string[], featureIds?: any): Record<string, number[]> {
  let ids: string[];
  let ctx: setupsTs.FeatureComputeInput;
  if (Array.isArray(input)) {
    ids = input;
    ctx = featureIds as setupsTs.FeatureComputeInput;
  } else {
    ctx = input;
    ids = Array.isArray(featureIds) ? featureIds : setupsTs.featureKeys;
  }
  if (!ctx || !ctx.closes || ctx.closes.length === 0) return {};
  const keys = Array.from(new Set(ids.filter((id) => SETUP_FEATURES.has(id))));
  if (!keys.length) return {};
  const n = ctx.closes.length;
  const close = valuesOf(n, ctx.closes);
  const bars: EngineBars = {
    open: ctx.opens ? valuesOf(n, ctx.opens) : close,
    high: ctx.highs ? valuesOf(n, ctx.highs) : close,
    low: ctx.lows ? valuesOf(n, ctx.lows) : close,
    close,
    volume: ctx.volumes ? valuesOf(n, ctx.volumes) : new Float64Array(n),
  };
  const r = records(`setup_features(keys='${keys.join(",")}', has_open=${ctx.opens ? "True" : "False"})`, bars,
    ctx.benchCloses ? valuesOf(n, ctx.benchCloses) : undefined, keys.length);
  const out: Record<string, number[]> = {};
  const ok = !!r && r.width === keys.length;
  for (let j = 0; j < keys.length; j++) {
    const col: number[] = new Array(n);
    if (ok) {
      const rows = r!.rows, w = r!.width;
      for (let i = 0, at = j; i < n; i++, at += w) col[i] = rows[at];
    } else col.fill(NaN); // as computeFeatures leaves a feature that throws
    out[keys[j]] = col;
  }
  return out;
}

/** Column k of a record's rows, one per bar: null where there is no reading. */
function rowColumn(n: number, r: { width: number; rows: Float64Array }, k: number): (number | null)[] {
  const out = new Array<number | null>(n);
  for (let i = 0, j = k; i < n; i++, j += r.width) {
    const v = r.rows[j];
    out[i] = Number.isFinite(v) ? v : null;
  }
  return out;
}

/** The MA Slope engine's whole reading (lib/maSlope computeMaSlopeSeries, same arguments and shape): the average, its
 *  normalised slope, the slope's change, and its turns, in one call, ma_slope_series. */
export function computeMaSlopeSeries(closes: number[], params: MaSlopeParams, opts?: { highs?: number[]; lows?: number[] }): MaSlopeSeries {
  const n = closes.length;
  const bars = everyBar(n, (i) => closes[i], opts?.highs ? (i) => opts.highs![i] : undefined, opts?.lows ? (i) => opts.lows![i] : undefined);
  const expr = `ma_slope_series(period=${int(params.period)}, ma_type='${params.maType}', slope_lookback=${int(params.slopeLookback)}, ` +
    `measure='${params.measure}', normalization='${params.normalization}', threshold_mode='${params.thresholdMode}', ` +
    `threshold_k=${num(params.thresholdK)}, t_crit=${num(params.tCrit)}, confirm_bars=${int(params.confirmBars)}, ` +
    `min_bars_between=${count(params.minBarsBetween)}, detect_curvature=${params.detectCurvature ? "True" : "False"}, ` +
    `trend_filter='${params.trendFilter ?? "off"}')`;
  const r = n ? records(expr, bars) : null;
  const [ma, slope, curvature, flags] = r ? barColumns(n, r) : [none(n), none(n), none(n), none(n)];
  const events: InflectionEvent[] = [];
  const at = (idx: number, direction: "up" | "down", kind: "slope" | "curvature") =>
    events.push({ idx, direction, kind, slope: slope[idx] ?? 0, maValue: ma[idx] ?? 0 });
  // In the TypeScript's order: by bar, a curvature turn before a slope turn.
  for (let i = 0; i < n; i++) {
    const f = flags?.[i] ?? 0;
    if (!f) continue;
    if (f & 4) at(i, "up", "curvature");
    if (f & 8) at(i, "down", "curvature");
    if (f & 1) at(i, "up", "slope");
    if (f & 2) at(i, "down", "slope");
  }
  return { ma, slope, curvature, events, warmupIdx: slope.findIndex((v) => v !== null) };
}

/** Grade the last bar of `bars` against the Trend Template (lib/trendTemplate gradeTrendTemplate, same arguments): its
 *  averages and 52-week range are the engine's, trend_template_parts, the numbers trend_template counts. */
export function gradeTrendTemplate(bars: trend.TrendBar[], frame: trend.TrendFrame, params: trend.TrendTemplateParams = trend.TREND_TEMPLATE_DEFAULTS, rs: number | null = null): trend.TrendGrade {
  const n = bars.length;
  const closes = bars.map((b) => b.close);
  const usesHighLow = bars.every((b) => Number.isFinite(b.high) && Number.isFinite(b.low));
  // Without a high and low on every bar it reads the closes, as Charts' does: the engine is sent the gaps.
  const c = f64(n, (i) => closes[i]);
  const b: EngineBars = { open: c, close: c, volume: new Float64Array(n), high: f64(n, (i) => bars[i].high ?? NaN), low: f64(n, (i) => bars[i].low ?? NaN) };
  // No bars: the grade says so without reading the lines.
  const [fast, mid, slow, low52, high52] = barColumns(n, n ? records(`trend_template_parts(frame='${frame}')`, b) : null, true);
  return trend.gradeTrendTemplateOn({
    closes,
    highs: usesHighLow ? bars.map((x) => x.high as number) : closes,
    lows: usesHighLow ? bars.map((x) => x.low as number) : closes,
    fast, mid: mid ?? none(n), slow: slow ?? none(n), low52: low52 ?? none(n), high52: high52 ?? none(n),
    usesHighLow,
  }, bars, frame, params, rs);
}

// ── Pair Rank's kernel (step 4 part 3) ───────────────────────────────────────

/** A reading Pair Rank's judges take from the engine, on a pair's log ratio: its RSI, its MACD histogram, an SMA, its
 *  efficiency ratio, or its Aroon (how many bars since the window's high or low). */
export type KernelRead =
  | { kind: "rsi"; len: number }
  | { kind: "macdHist"; fast: number; slow: number; signal: number }
  | { kind: "sma"; len: number }
  | { kind: "er"; len: number }
  | { kind: "aroonUp"; len: number }
  | { kind: "aroonDown"; len: number };

/** The engine's words for a kernel reading. */
export function kernelExpr(r: KernelRead): string {
  switch (r.kind) {
    case "rsi": return `rsi(timeperiod=${int(r.len)})`;
    case "sma": return `sma(timeperiod=${int(r.len)})`;
    case "er": return `efficiency_ratio(timeperiod=${int(r.len)})`;
    case "aroonUp": return `aroon_up(timeperiod=${int(r.len)})`;
    case "aroonDown": return `aroon_down(timeperiod=${int(r.len)})`;
    case "macdHist": return `macd_histogram(fast_period=${int(r.fast)}, slow_period=${int(r.slow)}, signal_period=${int(r.signal)})`;
  }
}

/** A kernel reading's line on each of many series (Pair Rank's pairs), NaN where there is none: the engine's, in as few
 *  calls as fit (engineBatchCloses through its memory). A series the engine can't read (too short for the period) is all
 *  NaN. A thread without the engine can't score: Pair Rank's workers and Daily and Direction Ranks' jobs start it first. */
export function kernelLines(r: KernelRead, xs: Float64Array[]): Float64Array[] {
  if (!xs.length) return [];
  if (!chartsOnEngine()) throw new Error("Pair Rank's readings need the indicator engine, which isn't on in this thread");
  const expr = kernelExpr(r);
  try {
    return engineBatchCloses(expr, xs, () => {});
  } catch (e) {
    refuse(expr, e);
    return xs.map((x) => new Float64Array(x.length).fill(Number.NaN));
  }
}

// ── Charts' own tools (one-indicator-library step 8 part 2) ────────────────────────────────────────────────────────
// Tools Charts drew from TypeScript of their own until step 8 part 2; the engine has given the same numbers since the
// gaps plan (indicator-gaps-plan.md steps 4-6), and now draws them.

/** A line's closes above 0, the points Kalman Trend and Change Points read, with their times. */
function positives(closes: readonly { time: string; value: number }[]): { times: string[]; values: Float64Array } {
  const times: string[] = [];
  const values: number[] = [];
  for (const p of closes) {
    if (Number.isFinite(p.value) && p.value > 0) {
      times.push(p.time);
      values.push(p.value);
    }
  }
  return { times, values: Float64Array.from(values) };
}

/** Kalman Trend (adaptiveModels computeKalmanTrend): a local linear trend on the log close, its line and bands in price
 *  and its slope in % a bar, from the 10th close above 0. kalman_trend_lines: kalman_trend, kalman_trend_upper,
 *  kalman_trend_lower and kalman_trend_slope from one pass of the filter. */
export function computeKalmanTrend(closes: adaptive.TimePoint[], windowBars: number, bandMult: number): adaptive.KalmanTrendResult {
  const out: adaptive.KalmanTrendResult = { trend: [], upper: [], lower: [], slopePct: [] };
  const { times, values } = positives(closes);
  if (!values.length) return out;
  const cols = barColumns(values.length, records(`kalman_trend_lines(window=${num(windowBars)}, band=${num(bandMult)})`, values));
  (["trend", "upper", "lower", "slopePct"] as const).forEach((key, k) => {
    const v = cols[k] ?? [];
    for (let i = 0; i < v.length; i++) if (v[i] != null) out[key].push({ time: times[i], value: v[i] as number });
  });
  return out;
}

/** Change Points (adaptiveModels computeCusumChangePoints): a two-sided Page CUSUM on the log returns, its alarms in
 *  the order mean up, mean down, volatility up, volatility down. cusum_mean, cusum_vol (1 up, -1 down). */
export function computeCusumChangePoints(closes: adaptive.TimePoint[], k: number, h: number, baselineHl: number): adaptive.ChangePoint[] {
  const { times, values } = positives(closes);
  if (values.length < 2) return [];
  const args = `(k=${num(k)}, h=${num(h)}, baseline=${num(baselineHl)})`;
  const mean = run("cusum_mean" + args, values);
  const vol = run("cusum_vol" + args, values);
  const cps: adaptive.ChangePoint[] = [];
  for (let i = 0; i < values.length; i++) {
    const m = mean?.[i], s = vol?.[i];
    const kind: adaptive.ChangePointKind | null =
      m === 1 ? "meanUp" : m === -1 ? "meanDown" : s === 1 ? "volUp" : s === -1 ? "volDown" : null;
    if (kind) cps.push({ time: times[i], kind });
  }
  return cps;
}

/** Charts' Heikin-Ashi (indicators computeHeikinAshi): candles from the close alone, each one's open the close before,
 *  the close first smoothed by an SMA, EMA or WMA when asked. ha_candles. */
export function computeHeikinAshi(data: DataPoint[], smoothing?: ts.HASmoothConfig): ts.HeikinAshiCandle[] {
  const { times, values } = closesOf(data);
  if (values.length < 2) return [];
  const smooth = smoothing && smoothing.type !== "none" && smoothing.period > 1
    ? `(smooth='${smoothing.type.toLowerCase()}', period=${int(smoothing.period)})`
    : "";
  const r = records("ha_candles" + smooth, values);
  const [o, h, l, c] = barColumns(values.length, r);
  const out: ts.HeikinAshiCandle[] = [];
  for (let i = 0; i < values.length; i++) {
    if (o[i] == null || h[i] == null || l[i] == null || c[i] == null) continue;
    out.push({ time: times[i] as string, open: o[i] as number, high: h[i] as number, low: l[i] as number, close: c[i] as number });
  }
  return out;
}

/** Each value's own-history decile (harsiDeciles ownHistoryDeciles), 0 (the lowest tenth) to 9: its rank among every
 *  value the line has had up to and including it, ties counted half, null until minHistory values have been seen.
 *  HARSI MTF on Charts and the research pages' HARSI deciles rank with it. own_deciles. */
export function ownHistoryDeciles(v: readonly (number | null)[], minHistory: number): (number | null)[] {
  const out = none(v.length);
  const at: number[] = [];
  const vals: number[] = [];
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (x != null && Number.isFinite(x)) {
      at.push(i);
      vals.push(x);
    }
  }
  if (!vals.length) return out;
  const r = records(`own_deciles(min_history=${Math.max(0, Math.round(minHistory))})`, Float64Array.from(vals));
  const [d] = barColumns(vals.length, r);
  for (let k = 0; k < at.length; k++) out[at[k]] = d[k];
  return out;
}
// ── Fibonacci, Bases and Major Levels (step 8 part 2, batch B) ─────────────────────────────────────────────────────

/** Values as the engine reads them, a missing one NaN (a loop: Float64Array.from with a map function cost Fibonacci's
 *  draw most of a millisecond on 2,500 bars). */
const f64n = (v: ArrayLike<number | null | undefined>): Float64Array => {
  const out = new Float64Array(v.length);
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    out[i] = typeof x === "number" ? x : NaN;
  }
  return out;
};
/** Marks for the bars a record function is read at (its extra column), or undefined for the last bar. */
function marksOf(n: number, at?: readonly number[]): Float64Array | undefined {
  if (!at) return undefined;
  const m = new Float64Array(n);
  for (const i of at) if (i >= 0 && i < n) m[i] = 1;
  return m;
}

/** Fibonacci's ratios in the order of the engine's ladder (fib_levels' ten levels): the retracements, then the
 *  extensions past the later extreme. */
export const FIB_RETRACEMENTS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;
export const FIB_EXTENSIONS = [1.272, 1.618, 2.618] as const;
const FIB_LADDER: readonly number[] = [...FIB_RETRACEMENTS, ...FIB_EXTENSIONS];

/** A Fibonacci level: its ratio, whether it retraces the swing or extends it, and its price. */
export interface FibLevelPrice { ratio: number; kind: "retracement" | "extension"; price: number }
/** Fibonacci as of a bar: the swing, its levels above 0 in the ladder's order, and the place among them of the level
 *  nearest the close (-1 without a close above 0). */
export interface FibRead { swing: fibTs.FibSwing; levels: FibLevelPrice[]; nearest: number }
export interface FibBars { highs: readonly number[]; lows: readonly number[]; closes?: readonly number[]; dates?: readonly string[] }

/** Fibonacci as of each bar in `at` (the last bar by default), from the engine's fib_levels: the swing is the highest
 *  high and the lowest low of the last `lookbackBars` bars, the first of each where several tie, a missing value
 *  skipped; "up" when the high came at or after the low. A bar whose swing has no range has none. */
export function fibLevelsAt(o: FibBars, lookbackBars: number, at?: readonly number[]): Map<number, FibRead> {
  const out = new Map<number, FibRead>();
  const n = o.highs.length;
  if (!n) return out;
  const c = o.closes ? f64n(o.closes) : new Float64Array(n).fill(NaN);
  const look = Math.max(0, Math.round(Number.isFinite(lookbackBars) ? lookbackBars : 0));
  const r = records(`fib_levels(lookback=${look})`, { open: c, high: f64n(o.highs), low: f64n(o.lows), close: c, volume: new Float64Array(n) }, marksOf(n, at));
  if (!r) return out;
  const x = r.rows;
  for (let k = 0; k + r.width <= x.length; k += r.width) {
    const hi = x[k + 3], lo = x[k + 4], near = x[k + 6];
    const levels: FibLevelPrice[] = [];
    let nearest = -1;
    FIB_LADDER.forEach((ratio, j) => {
      const price = x[k + 7 + j];
      if (!Number.isFinite(price)) return;
      if (j === near) nearest = levels.length;
      levels.push({ ratio, kind: j < FIB_RETRACEMENTS.length ? "retracement" : "extension", price });
    });
    out.set(x[k], {
      swing: {
        highIdx: hi, lowIdx: lo, highDate: o.dates?.[hi] ?? "", lowDate: o.dates?.[lo] ?? "",
        swingHigh: x[k + 1], swingLow: x[k + 2], direction: x[k + 5] > 0 ? "up" : "down",
      },
      levels, nearest,
    });
  }
  return out;
}
/** Fibonacci as of the last bar. */
export function fibLevels(o: FibBars, lookbackBars = 252): FibRead | null {
  return fibLevelsAt(o, lookbackBars).get(o.highs.length - 1) ?? null;
}
/** The swing Fibonacci's levels are drawn on, as of the last bar. */
export function computeFibSwing(highs: readonly number[], lows: readonly number[], dates: readonly string[], lookbackBars: number): fibTs.FibSwing | null {
  return fibLevels({ highs, lows, dates }, lookbackBars)?.swing ?? null;
}

const BASE_EVENTS: basesTs.BaseEvent["kind"][] = ["confirmed", "up", "down", "failed"];

/** Charts' Bases on these closes, from the engine's bases: the bases as the walk ended them (a box a later failed break
 *  widened is drawn widened) and the walk's events, each on the bar it was known. None on a series more than 2% of
 *  whose closes aren't above 0. */
export function computeBases(closes: readonly number[], config: Partial<basesTs.BaseConfig> & { minBars: number }): basesTs.BasesOut {
  const out: basesTs.BasesOut = { bases: [], events: [] };
  if (!closes.length) return out;
  const set = [`min_bars=${num(config.minBars)}`];
  if (config.maxTightness != null) set.push(`max_tightness=${num(config.maxTightness)}`);
  if (config.maxHeightPct != null) set.push(`max_height=${num(config.maxHeightPct)}`);
  const r = records(`bases(${set.join(", ")})`, f64n(closes));
  if (!r) return out;
  const x = r.rows;
  for (let k = 0; k + r.width <= x.length; k += r.width) {
    if (x[k] === 0) {
      out.bases.push({
        startIdx: x[k + 1], endIdx: x[k + 2], confirmedIdx: x[k + 3], top: x[k + 4], bottom: x[k + 5], bars: x[k + 6],
        heightPct: x[k + 7], tightness: x[k + 8], status: x[k + 9] === 0 ? "open" : x[k + 9] > 0 ? "up" : "down",
        breakIdx: Number.isFinite(x[k + 10]) ? x[k + 10] : null, failedBreaks: x[k + 11],
      });
    } else {
      out.events.push({ idx: x[k + 1], kind: BASE_EVENTS[x[k + 2]], startIdx: x[k + 3], top: x[k + 4], bottom: x[k + 5] });
    }
  }
  return out;
}

/** Major Levels on a chart's bars, read at any bar with majorLevelsAt / majorReadsAt (the engine's major_levels).
 *  Hourly bars are read as daily ones: an hourly chart only holds about 2 years, so it can miss levels a daily chart
 *  shows. */
export interface MajorSeries {
  bars: MajorBars;
  freq: macdSr.BarFrequency;
  cfg: MajorCfg;
  /** Input bar of each bar (hourly input is read daily). */
  last: number[];
  /** The readings asked for so far, by bar of `bars`. */
  reads: Map<number, MajorRead | null>;
}
export function majorSeries(input: MajorBars, config: Partial<MajorCfg> = {}): MajorSeries {
  const cfg = { ...MAJOR_DEFAULTS, ...config };
  let freq = macdSr.inferBarFrequency(input.times);
  let bars = input;
  let last = input.times.map((_, i) => i);
  if (freq === "hourly") {
    const d = macdSr.resampleToTf(input.times, input, "daily");
    last = d.ranges.map((r) => r.last);
    bars = { times: last.map((i) => macdSr.barDate(input.times[i])), highs: d.highs, lows: d.lows, closes: d.closes };
    freq = "daily";
  }
  return { bars, freq, cfg, last, reads: new Map() };
}

const MAJOR_SOURCES: (MajorSource | undefined)[] = [undefined, "turns", "recordHigh", "recordLow", "yearHigh", "yearLow", "baseTop", "baseBottom"];

/** Levels and the nearest one each side as known at each bar of `ms` (bars of s.bars), in one engine call: null where
 *  there is no reading (no close above 0, or no ATR yet). */
export function majorReadsAt(s: MajorSeries, ms: readonly number[]): (MajorRead | null)[] {
  const n = s.bars.closes.length;
  const want = [...new Set(ms)].filter((m) => m >= 0 && m < n && !s.reads.has(m));
  if (want.length) {
    for (const m of want) s.reads.set(m, null);
    const c = f64n(s.bars.closes);
    const bars: EngineBars = {
      open: c, high: f64n(s.bars.highs), low: f64n(s.bars.lows), close: c, volume: new Float64Array(n),
      day: engineDays(s.bars.times.map((t) => macdSr.barDate(t))),
    };
    const { minTurns, years, swingAtr } = s.cfg;
    const r = records(`major_levels(min_turns=${num(minTurns)}, years=${num(years)}, swing_atr=${num(swingAtr)})`, bars, marksOf(n, want));
    const x = r?.rows ?? new Float64Array(0), w = r?.width ?? 1;
    for (let k = 0; k + w <= x.length; ) {
      const m = x[k], a = x[k + 5];
      const levels: MajorLevel[] = [];
      for (; k + w <= x.length && x[k] === m; k += w) {
        const place = x[k + 1];
        if (!Number.isFinite(place)) continue;
        if (!levels[place]) {
          const sources: MajorSource[] = [];
          for (let code = x[k + 3]; code > 0; code = Math.floor(code / 8)) sources.push(MAJOR_SOURCES[code % 8]!);
          levels[place] = { price: x[k + 2], turns: [], sources };
        }
        if (Number.isFinite(x[k + 4])) levels[place].turns.push(x[k + 4]);
      }
      const close = s.bars.closes[m];
      const side = (l: MajorLevel | undefined): MajorSide | null =>
        (l ? { ...l, distPct: (Math.abs(l.price - close) / close) * 100, distAtr: Math.abs(l.price - close) / a } : null);
      const support = side(levels.filter((l) => l.price <= close).at(-1)), resistance = side(levels.find((l) => l.price > close));
      s.reads.set(m, {
        idx: m, close, atr: a, levels, support, resistance,
        upDown: support && resistance && support.distPct > 0 ? resistance.distPct / support.distPct : null,
      });
    }
  }
  return ms.map((m) => s.reads.get(m) ?? null);
}
/** Levels and the nearest one each side, as known at bar `m` of `s.bars` (default: the last bar). */
export function majorLevelsAt(s: MajorSeries, m = s.bars.closes.length - 1): MajorRead | null {
  return majorReadsAt(s, [m])[0];
}

// ── Fractal Trendlines and Trendlines v2 (step 8 part 2, batch C) ──────────────────────────────────────────────────────

/** A number as the condition language writes it: it reads no exponent, so a tiny one is written out in full. */
const decimal = (x: number): string => {
  const v = Number.isFinite(x) ? Math.max(-1e20, Math.min(1e20, x)) : 0;
  const s = String(v);
  return s.includes("e") ? v.toFixed(40) : s;
};

interface FractalPivot { bar: number; known: number; price: number; high: boolean }
const CROSS_KINDS: readonly fractalTs.FractalCrossKind[] = ["cross_above_upper", "cross_below_upper", "cross_above_lower", "cross_below_lower"];

/** The engine's Auto Trendline walk (auto_trendline_events, the one auto_trendline_* read): every pivot with the bar it
 *  is known at (a pivot at i is known at i + n), and every cross. null where the engine is off. */
function fractalWalk(high: ArrayLike<number>, low: ArrayLike<number>, close: ArrayLike<number> | undefined, n: number): { pivots: FractalPivot[]; crosses: fractalTs.FractalCross[] } | null {
  const len = high.length;
  const c = close ? f64n(close) : new Float64Array(len).fill(NaN);
  const r = records(`auto_trendline_events(length=${int(n)})`, { open: c, high: f64n(high), low: f64n(low), close: c, volume: new Float64Array(len) });
  if (!r) return null;
  const pivots: FractalPivot[] = [], crosses: fractalTs.FractalCross[] = [];
  const x = r.rows;
  for (let k = 0; k + r.width <= x.length; k += r.width) {
    if (x[k] === 0) pivots.push({ bar: x[k + 1], known: x[k + 2], price: x[k + 3], high: x[k + 4] > 0 });
    else crosses.push({ kind: CROSS_KINDS[x[k + 2]], barIdx: x[k + 1], price: x[k + 3], line: x[k + 2] < 2 ? "upper" : "lower" });
  }
  return { pivots, crosses };
}

/** The line through a side's last two pivots, at bar x: measured from the newer one, as the engine reads it. */
function fractalLineAt(ps: readonly FractalPivot[], x: number): { slope: number; value: number } {
  const a = ps[ps.length - 2], b = ps[ps.length - 1];
  const slope = b.bar === a.bar ? 0 : (b.price - a.price) / (b.bar - a.bar);
  return { slope, value: b.price + slope * (x - b.bar) };
}

const FRACTAL_EMPTY = { resistance: null, support: null, pivotHighs: [], pivotLows: [], asOfTime: null } as const;

/** Charts' Fractal Trendlines, from the engine's Auto Trendline (auto_trendline_events): n-bar fractal pivots (a pivot
 *  high above each of the n bars on either side, strictly; a missing value is no pivot), and the resistance and support
 *  lines through the last two of each known at the as-of bar (the last bar whose date is on or before `asOfDate`, else
 *  the last bar), drawn on to the chart's last bar. */
export function computeFractalTrendlines(bars: fractalTs.FractalBar[], n: number, asOfDate?: string | null): fractalTs.FractalTrendlines {
  if (!Array.isArray(bars) || bars.length === 0 || !Number.isFinite(n) || n < 1) {
    return { ...FRACTAL_EMPTY, pivotHighs: [], pivotLows: [], n: Number.isFinite(n) ? n : 0 };
  }
  let cutoff = bars.length - 1;
  if (asOfDate) {
    let idx = -1;
    for (let i = 0; i < bars.length; i++) {
      if (bars[i].time <= asOfDate) idx = i;
      else break;
    }
    if (idx < 0) return { ...FRACTAL_EMPTY, pivotHighs: [], pivotLows: [], n };
    cutoff = idx;
  }
  const walk = fractalWalk(bars.map((b) => b.high), bars.map((b) => b.low), undefined, n);
  if (!walk) return { ...FRACTAL_EMPTY, pivotHighs: [], pivotLows: [], n };
  const highs: FractalPivot[] = [], lows: FractalPivot[] = [];
  for (const p of walk.pivots) if (p.known <= cutoff) (p.high ? highs : lows).push(p);
  const last = bars.length - 1;
  const point = (p: FractalPivot) => ({ time: bars[p.bar].time, value: p.price });
  const line = (ps: FractalPivot[], kind: "resistance" | "support"): fractalTs.FractalLine | null => {
    if (ps.length < 2) return null;
    const { slope, value } = fractalLineAt(ps, last);
    const pivots = [point(ps[ps.length - 2]), point(ps[ps.length - 1])];
    // The two pivots, then the line on to the chart's last bar (past the as-of bar: does later price respect it?).
    return { kind, points: [...pivots, { time: bars[last].time, value }], pivots, slopePerBar: slope };
  };
  return {
    resistance: line(highs, "resistance"),
    support: line(lows, "support"),
    pivotHighs: highs.map(point),
    pivotLows: lows.map(point),
    asOfTime: bars[cutoff].time,
    n,
  };
}

/** The line Fractal Trendlines draws on a chart ending at each bar, at that bar (null before two pivots are known):
 *  computeFractalTrendlines(bars up to t, n)'s line at its last point, for every t at once. */
export function fractalLineSeries(bars: fractalTs.FractalBar[], n: number, side: "resistance" | "support"): (number | null)[] {
  const out: (number | null)[] = bars.map(() => null);
  const walk = bars.length && Number.isFinite(n) && n >= 1 ? fractalWalk(bars.map((b) => b.high), bars.map((b) => b.low), undefined, n) : null;
  if (!walk) return out;
  const piv = walk.pivots.filter((p) => p.high === (side === "resistance"));
  let k = 0; // pivots known by bar t
  for (let t = 0; t < bars.length; t++) {
    while (k < piv.length && piv[k].known <= t) k++;
    if (k >= 2) out[t] = fractalLineAt(piv.slice(k - 2, k), t).value;
  }
  return out;
}

/** Fractal Trendlines replayed bar by bar (the Auto-Trendline backtest and its nightly alert): the engine's crosses of
 *  the close over the line through the last two pivots known at each bar, oldest first (on a bar, the resistance line's
 *  first). The engine's auto_trendline_break_up is cross_above_upper, its _break_down cross_below_lower. */
export function computeFractalCrosses(bars: fractalTs.FractalCrossBar[], n: number): fractalTs.FractalCross[] {
  const len = Array.isArray(bars) ? bars.length : 0;
  const win = Math.max(1, Math.round(Number.isFinite(n) ? n : 10));
  if (len < win * 2 + 2) return []; // two pivots and a bar after them need more
  return fractalWalk(bars.map((b) => b.high), bars.map((b) => b.low), bars.map((b) => b.close), win)?.crosses ?? [];
}

/** Charts' Trendlines v2, from the engine's walk (trendlines_v2_lines, the one trendlines_v2_* read): its pivots, every
 *  break (a close beyond a line drawn on the bar before), and the lines it draws on the last bar, oldest first. Without
 *  highs and lows it reads the closes. */
export function computeTvTrendlines(bars: TvBars, cfg?: Partial<TvTrendlineConfig> | null): TvTrendlines {
  const config = normalizeTvConfig(cfg);
  const out: TvTrendlines = { lines: [], breaks: [], pivotHighs: [], pivotLows: [], config };
  const n = bars.closes.length;
  if (n < 2 * config.pivotPeriod + 1) return out;
  const close = f64n(bars.closes);
  const high = bars.highs && bars.highs.length === n ? f64n(bars.highs) : close;
  const low = bars.lows && bars.lows.length === n ? f64n(bars.lows) : close;
  const r = records(
    `trendlines_v2_lines(period=${config.pivotPeriod}, pivots=${config.pivotCount}, max_lines=${config.maxLines}, tol=${decimal(config.tolPct)})`,
    { open: close, high, low, close, volume: new Float64Array(n) },
  );
  if (!r) return out;
  const lineOf = (support: boolean, i1: number, i2: number, p1: number, p2: number, drawnAt: number): TvLine => ({
    kind: support ? "support" : "resistance", i1, i2, price1: p1, price2: p2, slope: (p2 - p1) / (i2 - i1), drawnAt, brokenAt: null, breakDir: null,
  });
  const x = r.rows;
  for (let k = 0; k + r.width <= x.length; k += r.width) {
    if (x[k] === 2) (x[k + 2] > 0 ? out.pivotHighs : out.pivotLows).push(x[k + 1]);
    else if (x[k] === 1) {
      const support = x[k + 2] > 0, idx = x[k + 1], direction: "up" | "down" = support ? "down" : "up";
      out.breaks.push({ idx, direction, line: { ...lineOf(support, x[k + 3], x[k + 4], x[k + 5], x[k + 6], x[k + 7]), brokenAt: idx, breakDir: direction } });
    } else out.lines.push(lineOf(x[k + 1] > 0, x[k + 2], x[k + 3], x[k + 4], x[k + 5], x[k + 6]));
  }
  out.lines.sort((a, b) => a.i1 - b.i1);
  return out;
}
