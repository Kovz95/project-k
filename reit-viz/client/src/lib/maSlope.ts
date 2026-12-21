// Since one-indicator-library step 8 (2026-12-21) this module keeps MA Slope's settings, labels and types; the
// indicator itself is the alert engine's, through lib/engine/charts (computeMaSlopeSeries, computeMaSlope).
//
// MA slope inflection engine — detects turns in the slope of a moving average.
//
// Pure and frequency-agnostic: operates on bar arrays of any timeframe; the
// caller supplies closes (and highs/lows for FRAMA/T3) from maSlopeData.
//
// Slope is normalized to bps-per-bar (Δma / (L · ma) · 10000) so thresholds are
// comparable across price levels, MA types, and tickers. Detection is a
// Schmitt trigger, not a bare sign flip: the trend state only changes when the
// slope moves beyond ±θ, where θ = thresholdK × MAD of the trailing slope
// distribution (adaptive per series). Inside the dead zone (−θ, +θ) the state
// holds — this is where twitchy signals die. thresholdK = 0 degrades to the
// plain prevSlope≤0 && curSlope>0 flip of rocSignalDetect (regression check).
//
// No lookahead anywhere: θ uses trailing bars only, and a confirmBars > 1
// event is stamped at the confirmation bar — the bar you could have acted on.

import type { MaType } from "@/lib/maEngine";

export type SlopeMeasure = "diff" | "regress" | "kalman";
export type SlopeNormalization = "ma" | "atr";
export type SlopeThresholdMode = "mad" | "tstat";
export type SlopeFreq = "hourly" | "daily" | "weekly" | "monthly";

export interface MaSlopeParams {
  maType: MaType;
  period: number;
  /** L — bars the slope difference/regression spans. */
  slopeLookback: number;
  /** "diff" = (ma[i]−ma[i−L])/L (default; the MA is already the smoother);
   *  "regress" = OLS slope of the MA over max(5, L) bars (steadier for short
   *  periods on hourly bars, at the cost of a little extra lag);
   *  "kalman" = local-linear Kalman trend of log(MA) (max smoothness-per-lag;
   *  effective window tied to L). */
  measure: SlopeMeasure;
  /** Slope denominator: "ma" = per-bar change relative to the MA level
   *  (bps/bar); "atr" = per-bar change as a % of ATR(14) of the underlying
   *  bars — volatility units instead of price units. */
  normalization: SlopeNormalization;
  /** "mad" = adaptive hysteresis (±thresholdK · trailing MAD of the slope);
   *  "tstat" = significance gate — fire only when the regression slope's
   *  t-statistic escapes ±tCrit (always computed from the OLS fit over
   *  max(5, L) bars, regardless of the display measure). */
  thresholdMode: SlopeThresholdMode;
  /** Hysteresis width in slope-MAD units (thresholdMode "mad"). 0 = raw sign flip. */
  thresholdK: number;
  /** t-statistic dead zone half-width (thresholdMode "tstat"). */
  tCrit: number;
  /** Consecutive bars the signal must hold beyond ±θ before an event fires. */
  confirmBars: number;
  /** Refractory: suppress a same-direction event within this many bars. */
  minBarsBetween: number;
  detectCurvature: boolean;
  /** Long-trend regime filter on SLOPE events (research: counter-trend
   *  inflections carry the robust edge — see maSlopeConditioners):
   *  "counter" keeps up-flips only while the long-MA slope is ≤ 0 and
   *  down-flips only while it is ≥ 0; "with" keeps the opposite; "off" keeps
   *  all. Events during the long MA's warmup are dropped when filtering.
   *  Curvature events are never filtered. */
  trendFilter: "off" | "counter" | "with";
}

export interface InflectionEvent {
  idx: number;
  direction: "up" | "down";
  /** "slope" = the MA's slope changed sign (trend turn);
   *  "curvature" = the slope's slope flipped (early accel/decel warning). */
  kind: "slope" | "curvature";
  /** Normalized slope at the event bar, bps/bar. */
  slope: number;
  maValue: number;
}

export interface MaSlopeSeries {
  ma: (number | null)[];
  /** Normalized slope, bps/bar; null through MA warmup + L bars. */
  slope: (number | null)[];
  curvature: (number | null)[];
  events: InflectionEvent[];
  /** First index with a valid slope value (-1 if none). */
  warmupIdx: number;
}

export function defaultMaSlopeParams(maType: MaType = "EMA", period = 50): MaSlopeParams {
  return {
    maType,
    period,
    slopeLookback: 3,
    measure: "diff",
    normalization: "ma",
    thresholdMode: "mad",
    thresholdK: 0.3,
    tCrit: 2,
    confirmBars: 1,
    minBarsBetween: 5,
    detectCurvature: true,
    trendFilter: "off",
  };
}

export function configKey(p: MaSlopeParams, freq: SlopeFreq): string {
  const trigger = p.thresholdMode === "tstat" ? `t${p.tCrit}` : `k${p.thresholdK}`;
  const tf = p.trendFilter && p.trendFilter !== "off" ? `·${p.trendFilter}` : "";
  return `${p.maType}${p.period}·${freq}·L${p.slopeLookback}·${trigger}·c${p.confirmBars}·g${p.minBarsBetween}·${p.measure}·${p.normalization}${tf}`;
}

export function configLabel(p: MaSlopeParams): string {
  return `${p.maType} ${p.period}`;
}
