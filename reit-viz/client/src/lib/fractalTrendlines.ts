// DojiEmoji-style "Auto Trendline" fractal indicator — the Charts "Fractal Trendlines" indicator.
//
// Detects n-bar Williams fractal pivots (a pivot high is strictly higher than
// the n bars on each side; a pivot low strictly lower), then connects the two
// most-recent confirmed pivot highs into a resistance line and the two
// most-recent confirmed pivot lows into a support line, projected forward.
//
// Supports "as-of" replay: when an anchor date is given, only bars up to (and
// including) that date are considered, and a pivot at bar i is only "known" once
// its confirmation bar (i + n) has occurred — matching which pivots the indicator
// would have known on that historical day. The line is then projected forward to
// the chart's right edge (the last bar), so you can see whether later price
// respected the level the historical fractals projected.

import { finishRuleForDates, splitForming } from "@shared/formingPeriod";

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

const EMPTY: FractalTrendlines = {
  resistance: null,
  support: null,
  pivotHighs: [],
  pivotLows: [],
  asOfTime: null,
  n: 0,
};

/**
 * Collapse a daily OHLC series into weekly bars: each calendar week (Mon–Sun)
 * becomes one bar with high = max of the week, low = min of the week, dated to the
 * week's LAST daily bar (a real chart date, so the resulting line points still map
 * onto the daily x-axis). Bars must be sorted ascending by time.
 */
export function resampleWeekly(bars: FractalBar[]): FractalBar[] {
  if (!Array.isArray(bars) || bars.length === 0) return [];
  const mondayKey = (dateStr: string): string => {
    const d = new Date(dateStr + "T00:00:00Z");
    if (Number.isNaN(d.getTime())) return dateStr;
    const dow = (d.getUTCDay() + 6) % 7; // Mon=0 … Sun=6
    d.setUTCDate(d.getUTCDate() - dow);
    return d.toISOString().slice(0, 10);
  };
  const out: FractalBar[] = [];
  let curKey = "";
  let high = -Infinity;
  let low = Infinity;
  let lastTime = "";
  const flush = () => {
    if (lastTime && Number.isFinite(high) && Number.isFinite(low)) {
      out.push({ time: lastTime, high, low });
    }
  };
  for (const b of bars) {
    const k = mondayKey(b.time);
    if (k !== curKey) {
      flush();
      curKey = k;
      high = -Infinity;
      low = Infinity;
    }
    if (Number.isFinite(b.high)) high = Math.max(high, b.high);
    if (Number.isFinite(b.low)) low = Math.min(low, b.low);
    lastTime = b.time; // last daily bar seen in this week (input is ascending)
  }
  flush();
  // Finished weeks only (F1, shared/formingPeriod.ts): the one still forming is no pivot an alert would read.
  return splitForming(out, "weekly", finishRuleForDates(bars.slice(-60).map((b) => b.time))).final;
}

/**
 * Collapse a daily OHLC series into monthly bars: each calendar month becomes one
 * bar with high = max of the month, low = min of the month, dated to the month's
 * LAST daily bar (a real chart date, so line points map onto the daily x-axis).
 * Bars must be sorted ascending by time. Mirrors resampleWeekly.
 */
export function resampleMonthly(bars: FractalBar[]): FractalBar[] {
  if (!Array.isArray(bars) || bars.length === 0) return [];
  const out: FractalBar[] = [];
  let curKey = "";
  let high = -Infinity;
  let low = Infinity;
  let lastTime = "";
  const flush = () => {
    if (lastTime && Number.isFinite(high) && Number.isFinite(low)) {
      out.push({ time: lastTime, high, low });
    }
  };
  for (const b of bars) {
    const k = b.time.slice(0, 7); // YYYY-MM
    if (k !== curKey) {
      flush();
      curKey = k;
      high = -Infinity;
      low = Infinity;
    }
    if (Number.isFinite(b.high)) high = Math.max(high, b.high);
    if (Number.isFinite(b.low)) low = Math.min(low, b.low);
    lastTime = b.time; // last daily bar seen in this month (input is ascending)
  }
  flush();
  return splitForming(out, "monthly", finishRuleForDates(bars.slice(-60).map((b) => b.time))).final;
}

/**
 * Compute fractal resistance/support trendlines for an OHLC bar series.
 *
 * @param bars      OHLC bars sorted ascending by time.
 * @param n         Fractal period — a pivot needs n strictly-lower/higher bars on each side.
 * @param asOfDate  Optional "as-of" date (YYYY-MM-DD). Only bars up to this date are used.
 */
export function computeFractalTrendlines(
  bars: FractalBar[],
  n: number,
  asOfDate?: string | null,
): FractalTrendlines {
  if (!Array.isArray(bars) || bars.length === 0 || !Number.isFinite(n) || n < 1) {
    return { ...EMPTY, n: Number.isFinite(n) ? n : 0 };
  }

  // Resolve the as-of bar: the last bar whose time is <= asOfDate.
  let cutoff = bars.length - 1;
  if (asOfDate) {
    let idx = -1;
    for (let i = 0; i < bars.length; i++) {
      if (bars[i].time <= asOfDate) idx = i;
      else break;
    }
    if (idx < 0) return { ...EMPTY, n }; // anchor predates all data
    cutoff = idx;
  }
  const asOfTime = bars[cutoff].time;

  // Collect pivots confirmed by the as-of bar. A pivot at i needs n bars on each
  // side (i - n >= 0) and is only confirmed once bar i + n exists (i + n <= cutoff).
  const pivotHighIdx: number[] = [];
  const pivotLowIdx: number[] = [];
  for (let i = n; i + n <= cutoff; i++) {
    const h = bars[i].high;
    const l = bars[i].low;
    let isHigh = Number.isFinite(h);
    let isLow = Number.isFinite(l);
    for (let k = 1; k <= n; k++) {
      if (isHigh && !(h > bars[i - k].high && h > bars[i + k].high)) isHigh = false;
      if (isLow && !(l < bars[i - k].low && l < bars[i + k].low)) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) pivotHighIdx.push(i);
    if (isLow) pivotLowIdx.push(i);
  }

  const makeLine = (
    idxs: number[],
    kind: "resistance" | "support",
    pick: "high" | "low",
  ): FractalLine | null => {
    if (idxs.length < 2) return null;
    const i1 = idxs[idxs.length - 2];
    const i2 = idxs[idxs.length - 1];
    const v1 = pick === "high" ? bars[i1].high : bars[i1].low;
    const v2 = pick === "high" ? bars[i2].high : bars[i2].low;
    const slope = i2 === i1 ? 0 : (v2 - v1) / (i2 - i1);
    // Project the line all the way to the chart's right edge (last bar of the
    // full series), not just the as-of bar. The as-of cutoff only decides which
    // pivots are "known"; the line itself extends forward past the anchor so you
    // can see whether later price respected the projected level.
    const lastIdx = bars.length - 1;
    const endVal = v2 + slope * (lastIdx - i2);
    return {
      kind,
      // 3 points: the two real pivots (dot markers land here) then the
      // right-edge projection. All colinear, so it renders as one straight line.
      points: [
        { time: bars[i1].time, value: v1 },
        { time: bars[i2].time, value: v2 },
        { time: bars[lastIdx].time, value: endVal },
      ],
      pivots: [
        { time: bars[i1].time, value: v1 },
        { time: bars[i2].time, value: v2 },
      ],
      slopePerBar: slope,
    };
  };

  return {
    resistance: makeLine(pivotHighIdx, "resistance", "high"),
    support: makeLine(pivotLowIdx, "support", "low"),
    pivotHighs: pivotHighIdx.map((i) => ({ time: bars[i].time, value: bars[i].high })),
    pivotLows: pivotLowIdx.map((i) => ({ time: bars[i].time, value: bars[i].low })),
    asOfTime,
    n,
  };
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

/**
 * The Fractal Trendlines indicator replayed bar by bar: the resistance ("upper")
 * line is always the one through the two most recent CONFIRMED pivot highs,
 * the support ("lower") line through the two most recent confirmed pivot lows
 * (same strict n-bar pivot rule as computeFractalTrendlines — a pivot at i is
 * known at bar i + n). A cross is the close changing side of the current line
 * between consecutive bars. Pivots only become known n bars after they form,
 * so the stream carries no lookahead (truncating the input never changes
 * earlier crosses). Used by the Auto-Trendline backtest and its nightly alert.
 */
export function computeFractalCrosses(bars: FractalCrossBar[], n: number): FractalCross[] {
  const len = Array.isArray(bars) ? bars.length : 0;
  const win = Math.max(1, Math.round(Number.isFinite(n) ? n : 10));
  const crosses: FractalCross[] = [];
  if (len < win * 2 + 2) return crosses;

  const isPivot = (i: number, side: "high" | "low"): boolean => {
    const v = bars[i][side];
    if (!Number.isFinite(v)) return false;
    for (let k = 1; k <= win; k++) {
      const a = bars[i - k][side], b = bars[i + k][side];
      if (side === "high" ? !(v > a && v > b) : !(v < a && v < b)) return false;
    }
    return true;
  };

  type Line = { x1: number; y1: number; x2: number; y2: number };
  const valueAt = (l: Line, x: number) => l.y1 + ((l.y2 - l.y1) / (l.x2 - l.x1)) * (x - l.x1);
  let highPivots: number[] = [];
  let lowPivots: number[] = [];
  let upper: Line | null = null;
  let lower: Line | null = null;

  for (let t = 1; t < len; t++) {
    // A pivot at index t - win is confirmed at bar t.
    const c = t - win;
    if (c >= win) {
      if (isPivot(c, "high")) {
        highPivots = [...highPivots.slice(-1), c];
        if (highPivots.length === 2) upper = { x1: highPivots[0], y1: bars[highPivots[0]].high, x2: c, y2: bars[c].high };
      }
      if (isPivot(c, "low")) {
        lowPivots = [...lowPivots.slice(-1), c];
        if (lowPivots.length === 2) lower = { x1: lowPivots[0], y1: bars[lowPivots[0]].low, x2: c, y2: bars[c].low };
      }
    }
    const cPrev = bars[t - 1].close, cCur = bars[t].close;
    if (!Number.isFinite(cPrev) || !Number.isFinite(cCur)) continue;
    if (upper && t > upper.x2) {
      const vPrev = valueAt(upper, t - 1), vCur = valueAt(upper, t);
      if (cPrev <= vPrev && cCur > vCur) crosses.push({ kind: "cross_above_upper", barIdx: t, price: cCur, line: "upper" });
      else if (cPrev >= vPrev && cCur < vCur) crosses.push({ kind: "cross_below_upper", barIdx: t, price: cCur, line: "upper" });
    }
    if (lower && t > lower.x2) {
      const vPrev = valueAt(lower, t - 1), vCur = valueAt(lower, t);
      if (cPrev <= vPrev && cCur > vCur) crosses.push({ kind: "cross_above_lower", barIdx: t, price: cCur, line: "lower" });
      else if (cPrev >= vPrev && cCur < vCur) crosses.push({ kind: "cross_below_lower", barIdx: t, price: cCur, line: "lower" });
    }
  }
  return crosses;
}
