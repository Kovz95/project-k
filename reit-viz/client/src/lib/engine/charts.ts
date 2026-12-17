// Charts' indicators on the alert engine (docs/one-indicator-library-plan.md §3.2, step 3).
//
// The functions Charts draws with, under the names and shapes its TypeScript gave them, each computed by the alert
// engine's own expression (./index). ChartPane and the indicator registry import them from here, so a pane, a wall,
// the scan view and Pair Math draw the alerts' numbers.
//
// Charts turns the engine on for its thread once it has started (chartsEngine(true), main.tsx). Until then, and in any
// thread that doesn't (the research workers, and viz's server jobs, which reach the registry through Pair Rank's judge
// pipes), each function is the TypeScript it replaces, unchanged. Step 4 moves those threads, with Pair Rank's recipe
// raised (R1); step 8 deletes the TypeScript and this switch.
//
// A bar the engine has no reading for (an indicator's warm-up, or a window whose price hasn't moved: E1) is left out of
// the line, as the TypeScript left out its own warm-up. Settings the engine refuses give no line (logged once).
import { engineSeries, engineStarted, type EngineBars } from "./index";
import * as ts from "../indicators";
import * as quant from "../quantIndicators";
import * as candle from "../candleIndicators";
import { computeMaByType as tsMaByType, type MaOptions, type MaType } from "../maEngine";
import type { AutocorrSource, DataPoint, OhlcBar } from "../indicators";

export type { DataPoint, OhlcBar };

let on = false;

/** Charts' thread computes with the engine from now on (main.tsx, once engineReady() resolves). */
export function chartsEngine(v: boolean): void {
  on = v;
}

/** Whether this thread's Charts functions are the engine's. */
export function chartsOnEngine(): boolean {
  return on && engineStarted();
}

// ── Plumbing ─────────────────────────────────────────────────────────────────

const refused = new Set<string>();
function run(expr: string, input: EngineBars | Float64Array): Float64Array | null {
  try {
    return engineSeries(expr, input);
  } catch (e) {
    if (!refused.has(expr)) {
      refused.add(expr);
      console.warn(`Charts: the engine refused ${(e as Error).message}`);
    }
    return null;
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
  return chartsOnEngine() ? onCloses(data, `sma(${int(period)})`) : ts.computeSMA(data, period);
}

export function computeEMA(data: DataPoint[], period: number): DataPoint[] {
  return chartsOnEngine() ? onCloses(data, `ema(${int(period)})`) : ts.computeEMA(data, period);
}

export function computeHMA(data: DataPoint[], period: number): DataPoint[] {
  return chartsOnEngine() ? onCloses(data, `hma(${int(period)})`) : ts.computeHMA(data, period);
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
  if (!chartsOnEngine()) return tsMaByType(values, period, type, opts);
  const n = values.length;
  const hl = opts?.highs && opts?.lows && opts.highs.length === n && opts.lows.length === n;
  const close = Float64Array.from(values, (v) => (Number.isFinite(v) ? v : NaN));
  const bars: EngineBars = {
    open: close,
    high: hl ? Float64Array.from(opts!.highs!) : close,
    low: hl ? Float64Array.from(opts!.lows!) : close,
    close,
    volume: new Float64Array(n),
  };
  const v = n ? run(maExpression(type, period, opts), bars) : new Float64Array(0);
  return Array.from({ length: n }, (_, i) => (v && Number.isFinite(v[i]) ? v[i] : null));
}

// ── Oscillators ──────────────────────────────────────────────────────────────

export function computeRSI(data: DataPoint[], period = 14): DataPoint[] {
  return chartsOnEngine() ? onCloses(data, `rsi(${int(period)})`) : ts.computeRSI(data, period);
}

export function computeMACD(data: DataPoint[], fast = 12, slow = 26, signal = 9): { macdLine: DataPoint[]; signalLine: DataPoint[]; histogram: DataPoint[] } {
  if (!chartsOnEngine()) return ts.computeMACD(data, fast, slow, signal);
  const a = `(${int(fast)}, ${int(slow)}, ${int(signal)})`;
  const r = linesOnCloses(data, { macdLine: `macd_line${a}`, signalLine: `macd_signal${a}`, histogram: `macd_histogram${a}` });
  return r;
}

export function computeROC(data: DataPoint[], period = 12): DataPoint[] {
  return chartsOnEngine() ? onCloses(data, `roc(${int(period)})`) : ts.computeROC(data, period);
}

/** The Stochastic of a line (its closes as the highs and lows), no slowing. */
export function computeStochastic(data: DataPoint[], kPeriod = 14, dPeriod = 3): { k: DataPoint[]; d: DataPoint[] } {
  if (!chartsOnEngine()) return ts.computeStochastic(data, kPeriod, dPeriod);
  const a = `(${int(kPeriod)}, 1, ${int(dPeriod)})`;
  return linesOnCloses(data, { k: `stoch_k${a}`, d: `stoch_d${a}` });
}

export function computeSlowStochastic(bars: OhlcBar[], kPeriod = 14, dPeriod = 3, slowing = 3): { k: DataPoint[]; d: DataPoint[] } {
  if (!chartsOnEngine()) return ts.computeSlowStochastic(bars, kPeriod, dPeriod, slowing);
  const a = `(${int(kPeriod)}, ${int(slowing)}, ${int(dPeriod)})`;
  return linesOnBars(bars, { k: `stoch_k${a}`, d: `stoch_d${a}` });
}

export function computeADX(bars: OhlcBar[], period = 14): { adx: DataPoint[]; plusDI: DataPoint[]; minusDI: DataPoint[] } {
  if (!chartsOnEngine()) return ts.computeADX(bars, period);
  const p = int(period);
  return linesOnBars(bars, { adx: `adx(${p})`, plusDI: `plus_di(${p})`, minusDI: `minus_di(${p})` });
}

export function computeCCI(bars: OhlcBar[], period = 20): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `cci(${int(period)})`) : ts.computeCCI(bars, period);
}

export function computeWilliamsR(bars: OhlcBar[], period = 14): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `willr(${int(period)})`) : ts.computeWilliamsR(bars, period);
}

/** % from a moving average of the chosen type; `absolute` drops the sign. */
export function computeMADistance(bars: OhlcBar[], period = 200, maType: MaType = "SMA", absolute = 0): DataPoint[] {
  if (!chartsOnEngine()) return ts.computeMADistance(bars, period, maType, absolute);
  return onBars(bars, `ma_distance_pct(timeperiod=${int(period)}, ma_type='${maType}', sign='${absolute ? "abs" : "signed"}')`);
}

const AUTOCORR_SOURCE: Record<AutocorrSource, string> = { returns: "returns", rsi: "rsi", rsiChange: "rsi_change" };

export function computeRollingAutocorr(bars: OhlcBar[], source: AutocorrSource = "returns", lag = 1, window = 63, rsiPeriod = 14): DataPoint[] {
  if (!chartsOnEngine()) return ts.computeRollingAutocorr(bars, source, lag, window, rsiPeriod);
  return onBars(bars, `autocorr(lag=${int(lag)}, timeperiod=${int(window)}, source='${AUTOCORR_SOURCE[source] ?? "returns"}', rsi_period=${int(rsiPeriod)})`);
}

export function computeDeMarker(bars: OhlcBar[], period = 13): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `td_demarker(${int(period)})`) : quant.computeDeMarker(bars, period);
}

export function computeTDREI(bars: OhlcBar[], period = 5, filter = 0): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `td_rei(${int(period)}, filter='${filter ? "demark" : "off"}')`) : quant.computeTDREI(bars, period, filter);
}

export function computeVortex(bars: OhlcBar[], window = 14): { plus: DataPoint[]; minus: DataPoint[] } {
  if (!chartsOnEngine()) return quant.computeVortex(bars, window);
  const p = int(window);
  return linesOnBars(bars, { plus: `vortex_plus(${p})`, minus: `vortex_minus(${p})` });
}

export function computeChoppiness(bars: OhlcBar[], window = 14): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `choppiness(${int(window)})`) : quant.computeChoppiness(bars, window);
}

export function computeVHF(bars: OhlcBar[], window = 28): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `vhf(${int(window)})`) : quant.computeVHF(bars, window);
}

// ── Bands and volatility ─────────────────────────────────────────────────────

export function computeBollingerBands(data: DataPoint[], period = 20, mult = 2): { basis: DataPoint[]; upper: DataPoint[]; lower: DataPoint[] } {
  if (!chartsOnEngine()) return ts.computeBollingerBands(data, period, mult);
  const a = `${int(period)}, ${num(mult)}`;
  return linesOnCloses(data, { basis: `bbands(${a}, type='middle')`, upper: `bbands(${a}, type='upper')`, lower: `bbands(${a}, type='lower')` });
}

/** Mean ± 1σ and ± 2σ (population σ, as Bollinger's) over `period`: the "Mean bands" Charts draws. */
export function computeRollingMeanBands(data: DataPoint[], period: number): { mean: DataPoint[]; bands: { mult: number; data: DataPoint[] }[] } {
  if (!chartsOnEngine()) return ts.computeRollingMeanBands(data, period);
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
  return chartsOnEngine() ? onCloses(data, `atr(${int(period)})`) : ts.computeATR(data, period);
}

export function computeATRFromOHLC(bars: OhlcBar[], period = 14): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `atr(${int(period)})`) : ts.computeATRFromOHLC(bars, period);
}

export function computeKeltner(bars: OhlcBar[], period = 20, mult = 2, atrPeriod = 10): { basis: DataPoint[]; upper: DataPoint[]; lower: DataPoint[] } {
  if (!chartsOnEngine()) return ts.computeKeltner(bars, period, mult, atrPeriod);
  const a = `(${int(period)}, ${num(mult)}, ${int(atrPeriod)})`;
  return linesOnBars(bars, { basis: `keltner_middle${a}`, upper: `keltner_upper${a}`, lower: `keltner_lower${a}` });
}

export function computeDonchian(bars: OhlcBar[], period = 20): { upper: DataPoint[]; lower: DataPoint[]; mid: DataPoint[] } {
  if (!chartsOnEngine()) return ts.computeDonchian(bars, period);
  const p = int(period);
  return linesOnBars(bars, { upper: `donchian_upper(${p})`, lower: `donchian_lower(${p})`, mid: `donchian_basis(${p})` });
}

export function computeBollingerPctB(bars: OhlcBar[], period = 20, mult = 2): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `bb_percent_b(${int(period)}, ${num(mult)})`) : quant.computeBollingerPctB(bars, period, mult);
}

export function computeBollingerBandwidth(bars: OhlcBar[], period = 20, mult = 2): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `bb_width(${int(period)}, ${num(mult)})`) : quant.computeBollingerBandwidth(bars, period, mult);
}

export function computeRealizedVol(bars: OhlcBar[], window = 21, periodsPerYear = 252): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `hist_vol(timeperiod=${int(window)}, annual=${int(periodsPerYear)})`) : quant.computeRealizedVol(bars, window, periodsPerYear);
}

export function computeRollingDrawdown(bars: OhlcBar[], window = 252): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `drawdown(${int(window)})`) : quant.computeRollingDrawdown(bars, window);
}

// ── Statistics ───────────────────────────────────────────────────────────────

export function computeRollingZScore(bars: OhlcBar[], window = 63): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `zscore(Close, lookback=${int(window)})`) : quant.computeRollingZScore(bars, window);
}

export function computeRollingPercentile(bars: OhlcBar[], window = 252): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `percent_rank(timeperiod=${int(window)})`) : quant.computeRollingPercentile(bars, window);
}

/** The z-score of an indicator's line (an indicator drawn on another's pane). */
export function rollingZScoreOfSeries(s: DataPoint[], window: number): DataPoint[] {
  return chartsOnEngine() ? onCloses(s, `zscore(Close, lookback=${int(window)})`) : quant.rollingZScoreOfSeries(s, window);
}

/** The percent rank of an indicator's line. */
export function rollingPercentileOfSeries(s: DataPoint[], window: number): DataPoint[] {
  return chartsOnEngine() ? onCloses(s, `percent_rank(timeperiod=${int(window)})`) : quant.rollingPercentileOfSeries(s, window);
}

export function computeRobustZScore(bars: OhlcBar[], window = 63): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `robust_zscore(Close, lookback=${int(window)})`) : quant.computeRobustZScore(bars, window);
}

export function computeWinsorizedZScore(bars: OhlcBar[], window = 63, clipPct = 5): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `winsor_zscore(Close, lookback=${int(window)}, limit=${num(clipPct / 100)})`) : quant.computeWinsorizedZScore(bars, window, clipPct);
}

export function computeMinMaxNorm(bars: OhlcBar[], window = 63): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `minmax_norm(${int(window)})`) : quant.computeMinMaxNorm(bars, window);
}

export function computeIqrPosition(bars: OhlcBar[], window = 63): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `iqr_position(${int(window)})`) : quant.computeIqrPosition(bars, window);
}

export function computeRegResidual(bars: OhlcBar[], window = 63): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `reg_residual(${int(window)})`) : quant.computeRegResidual(bars, window);
}

export function computeFracDiff(bars: OhlcBar[], d = 0.4): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `frac_diff(${num(d)})`) : quant.computeFracDiff(bars, d);
}

export function computeRollingSkew(bars: OhlcBar[], window = 63): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `skew(timeperiod=${int(window)})`) : quant.computeRollingSkew(bars, window);
}

export function computeRollingKurtosis(bars: OhlcBar[], window = 63): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `kurtosis(timeperiod=${int(window)})`) : quant.computeRollingKurtosis(bars, window);
}

export function computeRollingEntropy(bars: OhlcBar[], window = 63, bins = 8): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `entropy(timeperiod=${int(window)}, bins=${int(bins)})`) : quant.computeRollingEntropy(bars, window, bins);
}

export function computePersistence(bars: OhlcBar[], window = 63, pct = 20): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `band_persistence(${int(window)}, ${num(pct)})`) : quant.computePersistence(bars, window, pct);
}

export function computePctileDispersion(bars: OhlcBar[], window = 63, hiPct = 90, loPct = 10): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `pctl_dispersion(${int(window)}, ${num(hiPct)}, ${num(loPct)})`) : quant.computePctileDispersion(bars, window, hiPct, loPct);
}

export function computeRankRoc(bars: OhlcBar[], window = 63, lookback = 10): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `rank_roc(${int(window)}, ${int(lookback)})`) : quant.computeRankRoc(bars, window, lookback);
}

export function computeHalfLife(bars: OhlcBar[], window = 126): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `half_life(${int(window)})`) : quant.computeHalfLife(bars, window);
}

export function computeHurst(bars: OhlcBar[], window = 252): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `hurst(${int(window)})`) : quant.computeHurst(bars, window);
}

export function computeEfficiencyRatio(bars: OhlcBar[], period = 20): DataPoint[] {
  return chartsOnEngine() ? onBars(bars, `efficiency_ratio(${int(period)})`) : quant.computeEfficiencyRatio(bars, period);
}

export function computeRegSlope(bars: OhlcBar[], window = 63): { slope: DataPoint[]; r2: DataPoint[] } {
  if (!chartsOnEngine()) return quant.computeRegSlope(bars, window);
  const p = int(window);
  return linesOnBars(bars, { slope: `reg_slope(${p})`, r2: `reg_r2(${p})` });
}

// ── TD ───────────────────────────────────────────────────────────────────────

/** TDST's levels; `trueHL` = 1 takes the setup bars' true highs and lows. */
export function computeTDST(bars: OhlcBar[], trueHL = 1): { resistance: DataPoint[]; support: DataPoint[] } {
  if (!chartsOnEngine()) return quant.computeTDST(bars, trueHL);
  const a = `(hl='${trueHL ? "true_range" : "bar"}')`;
  return linesOnBars(bars, { resistance: `tdst_resistance${a}`, support: `tdst_support${a}` });
}

// ── Volume (lib/candleIndicators) ────────────────────────────────────────────

export const atrLine = (bars: OhlcBar[], period: number): DataPoint[] => computeATRFromOHLC(bars, period);

export const stochLines = (bars: OhlcBar[], kPeriod: number, dPeriod: number): { k: DataPoint[]; d: DataPoint[] } =>
  computeSlowStochastic(bars, kPeriod, dPeriod, 1);

/** Volume through the last bar, else each bar counts as one share (lib/candleIndicators). */
const volumeOrOnes = (bars: readonly OhlcBar[]): number[] => candle.volumesOf(bars) ?? bars.map(() => 1);

export function obvLine(bars: readonly OhlcBar[]): { line: DataPoint[]; volume: boolean } {
  if (!chartsOnEngine()) return candle.obvLine(bars);
  const b = barsOf(bars, volumeOrOnes(bars));
  return { line: b.times.length ? line(b.times, run("obv", b.bars)) : [], volume: candle.hasVolume(bars) };
}

export function vwapLine(bars: readonly OhlcBar[], period = candle.VWAP_PERIOD): { line: DataPoint[]; volume: boolean } {
  if (!chartsOnEngine()) return candle.vwapLine(bars, period);
  const b = barsOf(bars, volumeOrOnes(bars));
  return { line: b.times.length ? line(b.times, run(`vwap(${int(period)})`, b.bars)) : [], volume: candle.hasVolume(bars) };
}
