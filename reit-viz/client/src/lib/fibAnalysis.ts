// Fibonacci level analysis over the dominant swing of an OHLC window.
// Unlike srLevels' detectFibLevels (5 retracement ratios, minTouches-filtered),
// this computes the FULL ladder — retracements 0…1 plus extensions projected in
// the trend direction — with per-level touch/bounce stats and NO touch-count
// filtering, so a proximity screener can rank untouched levels too.
import { evaluateTouches, DEFAULT_SR_CONFIG, type TouchResult, type TouchEvent } from "@/lib/srLevels";
import { fibLevels } from "@/lib/engine/charts";

export const FIB_RETRACEMENTS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;
export const FIB_EXTENSIONS = [1.272, 1.618, 2.618] as const;

export interface FibConfig {
  /** Swing search window, in bars of whatever frequency the input is. */
  lookbackBars: number;
  tolerancePct: number;
  bounceLookahead: number;
  bounceThresholdPct: number;
  holdBars: number;
  /** A level "bounced recently" if a reversing touch happened within this many bars of the end. */
  recentBounceBars: number;
  /** Date (YYYY-MM-DD) the strength score's recency is measured from (the
   *  screen's As of). Empty/unset = today. */
  asOfDate?: string;
}

export const DEFAULT_FIB_CONFIG: FibConfig = {
  lookbackBars: 252,
  tolerancePct: 0.005,
  bounceLookahead: 5,
  bounceThresholdPct: 0.015,
  holdBars: 5,
  recentBounceBars: 10,
};

export interface FibSwing {
  highIdx: number;
  lowIdx: number;
  highDate: string;
  lowDate: string;
  swingHigh: number;
  swingLow: number;
  /** "up" when the high came at-or-after the low (same orientation test as srLevels' detectFibLevels). */
  direction: "up" | "down";
}

export interface FibLevelInfo extends TouchResult {
  ratio: number;
  kind: "retracement" | "extension";
  price: number;
  /** Signed: (lastClose − price) / price × 100. Positive = price above the level. */
  distancePct: number;
  /** Latest reversing touch within recentBounceBars of the end, if any.
   *  Bounces need bounceLookahead future bars to confirm, so touches in the
   *  last few bars may not (yet) qualify. */
  recentBounce: TouchEvent | null;
}

export interface FibAnalysis {
  swing: FibSwing;
  /** All retracement + extension levels, unfiltered. */
  levels: FibLevelInfo[];
  /** Level with the smallest |distancePct|. */
  nearest: FibLevelInfo;
  currentPrice: number;
}

export function computeFibSwing(
  highs: number[],
  lows: number[],
  dates: string[],
  lookbackBars: number,
): FibSwing | null {
  const n = highs.length;
  if (n === 0) return null;
  const start = Math.max(0, n - lookbackBars);
  // A missing high or low is skipped wherever it sits (on the window's first bar it once blanked the swing).
  let highIdx = -1, lowIdx = -1;
  for (let i = start; i < n; i++) {
    if (Number.isFinite(highs[i]) && (highIdx < 0 || highs[i] > highs[highIdx])) highIdx = i;
    if (Number.isFinite(lows[i]) && (lowIdx < 0 || lows[i] < lows[lowIdx])) lowIdx = i;
  }
  if (highIdx < 0 || lowIdx < 0) return null;
  const swingHigh = highs[highIdx], swingLow = lows[lowIdx];
  if (!(swingHigh - swingLow > 0)) return null;
  return {
    highIdx, lowIdx,
    highDate: dates[highIdx] ?? "",
    lowDate: dates[lowIdx] ?? "",
    swingHigh, swingLow,
    direction: highIdx >= lowIdx ? "up" : "down",
  };
}

/** The swing's levels: retracements measured back from the later extreme, then extensions projected past it in the
 *  trend direction (up-swing: above the high; down: below the low). Levels at or below 0 are left out. Charts'
 *  Fibonacci Levels draws these; the engine's fib_* (stockalert/indicator/fib.go) read them. */
export function fibLevelPrices(swing: FibSwing): { ratio: number; kind: "retracement" | "extension"; price: number }[] {
  const range = swing.swingHigh - swing.swingLow;
  const up = swing.direction === "up";
  return [
    ...FIB_RETRACEMENTS.map((ratio) => ({ ratio, kind: "retracement" as const, price: up ? swing.swingHigh - range * ratio : swing.swingLow + range * ratio })),
    ...FIB_EXTENSIONS.map((ratio) => ({ ratio, kind: "extension" as const, price: up ? swing.swingLow + range * ratio : swing.swingHigh - range * ratio })),
  ].filter((l) => Number.isFinite(l.price) && l.price > 0);
}

/** The level nearest the close by |(close − price) ÷ price|, the first in fibLevelPrices' order on a tie. */
export function nearestFibLevel<T extends { price: number }>(levels: T[], close: number): T | null {
  let nearest: T | null = null;
  for (const l of levels) if (!nearest || Math.abs(((close - l.price) / l.price) * 100) < Math.abs(((close - nearest.price) / nearest.price) * 100)) nearest = l;
  return nearest;
}

export function computeFibAnalysis(
  ohlc: { closes: number[]; highs: number[]; lows: number[]; dates: string[] },
  userCfg?: Partial<FibConfig>,
): FibAnalysis | null {
  const cfg = { ...DEFAULT_FIB_CONFIG, ...userCfg };
  const n = ohlc.closes.length;
  if (n === 0) return null;
  const currentPrice = ohlc.closes[n - 1];
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) return null;
  // The swing, its levels and the one nearest the close are the engine's (fib_levels); the touches are S/R Levels'.
  const fib = fibLevels(ohlc, cfg.lookbackBars);
  if (!fib) return null;
  const { swing } = fib;
  const touchCfg = {
    ...DEFAULT_SR_CONFIG,
    tolerancePct: cfg.tolerancePct,
    bounceLookahead: cfg.bounceLookahead,
    bounceThresholdPct: cfg.bounceThresholdPct,
    holdBars: cfg.holdBars,
    // A run of consecutive bars at the level is one touch; avg bounce counts
    // touches that broke through (negative moves); recency from As of.
    mergeTouchRuns: true,
    includeNegativeBounces: true,
    asOfDate: cfg.asOfDate || "",
  };
  const recentCutoff = n - cfg.recentBounceBars;

  const levels: FibLevelInfo[] = [];
  for (const { ratio, kind, price } of fib.levels) {
    const res = evaluateTouches(price, ohlc, touchCfg);
    let recentBounce: TouchEvent | null = null;
    for (let i = res.touches.length - 1; i >= 0; i--) {
      const t = res.touches[i];
      if (t.bouncedReverse && t.index >= recentCutoff) { recentBounce = t; break; }
    }
    levels.push({ ...res, ratio, kind, price, distancePct: ((currentPrice - price) / price) * 100, recentBounce });
  }
  const nearest = levels[fib.nearest];
  if (!nearest) return null;
  return { swing, levels, nearest, currentPrice };
}
