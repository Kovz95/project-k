// Charts' Fractal Trendlines: the shapes it draws, and its weeks and months. Since one-indicator-library step 8 part 2
// the engine computes it (stockalert/indicator/auto_trendline.go, the record function auto_trendline_events, the walk
// the alerts' auto_trendline_* read), and the door gives it: computeFractalTrendlines, fractalLineSeries and
// computeFractalCrosses in lib/engine/charts.ts.
//
// The method (DojiEmoji's "Auto Trendline"): n-bar Williams fractal pivots (a pivot high is strictly higher than the
// n bars on each side, a pivot low strictly lower; a missing value is no pivot), known n bars after they print; a
// resistance line through the last two pivot highs, a support line through the last two pivot lows. As of a date,
// only the pivots known then count, and the lines run on to the chart's last bar, so you can see whether later price
// respected them.

import { finishRuleForDates, splitForming } from "@shared/formingPeriod";
import { periodBars } from "@shared/periodBars";

export interface FractalBar {
  time: string; // YYYY-MM-DD (lexically sortable)
  high: number;
  low: number;
}

export interface FractalLine {
  kind: "resistance" | "support";
  /** Draw points: the two pivots then the right-edge projection (colinear). */
  points: { time: string; value: number }[];
  /** The two pivots the line was fit through. */
  pivots: { time: string; value: number }[];
  /** Slope in price units per bar (positive = rising). */
  slopePerBar: number;
}

export interface FractalTrendlines {
  resistance: FractalLine | null;
  support: FractalLine | null;
  /** Every confirmed pivot high up to the as-of bar (for optional markers). */
  pivotHighs: { time: string; value: number }[];
  /** Every confirmed pivot low up to the as-of bar. */
  pivotLows: { time: string; value: number }[];
  /** The bar date the indicator was evaluated as-of (latest bar if no anchor). */
  asOfTime: string | null;
  n: number;
}

/**
 * Collapse a daily OHLC series into weekly bars: each calendar week (Mon–Sun)
 * becomes one bar with high = max of the week, low = min of the week, dated to the
 * week's LAST daily bar (a real chart date, so the resulting line points still map
 * onto the daily x-axis). Bars must be sorted ascending by time.
 */
export function resampleWeekly(bars: FractalBar[]): FractalBar[] {
  return resampleBy(bars, "weekly");
}

/** Weeks or months by the one period rule (shared/periodBars.ts: highest high, lowest low above 0), each dated to its
 *  last daily bar, finished ones only. */
function resampleBy(bars: FractalBar[], freq: "weekly" | "monthly"): FractalBar[] {
  if (!Array.isArray(bars) || bars.length === 0) return [];
  const highs = bars.map((b) => b.high), lows = bars.map((b) => b.low);
  const out: FractalBar[] = periodBars({ dates: bars.map((b) => b.time), highs, lows, closes: highs }, freq)
    .filter((p) => Number.isFinite(p.high) && Number.isFinite(p.low))
    .map((p) => ({ time: p.last, high: p.high, low: p.low }));
  // Finished periods only (F1, shared/formingPeriod.ts): the one still forming is no pivot an alert would read.
  return splitForming(out, freq, finishRuleForDates(bars.slice(-60).map((b) => b.time))).final;
}

/**
 * Collapse a daily OHLC series into monthly bars: each calendar month becomes one
 * bar with high = max of the month, low = min of the month, dated to the month's
 * LAST daily bar (a real chart date, so line points map onto the daily x-axis).
 * Bars must be sorted ascending by time. Mirrors resampleWeekly.
 */
export function resampleMonthly(bars: FractalBar[]): FractalBar[] {
  return resampleBy(bars, "monthly");
}

// ── Walk-forward crosses ───────────────────────────────────────────────────────

export type FractalCrossKind =
  | "cross_above_upper"
  | "cross_below_upper"
  | "cross_above_lower"
  | "cross_below_lower";

export interface FractalCross {
  kind: FractalCrossKind;
  /** Bar of the crossing close. */
  barIdx: number;
  price: number;
  line: "upper" | "lower";
}

export interface FractalCrossBar {
  high: number;
  low: number;
  close: number;
}
