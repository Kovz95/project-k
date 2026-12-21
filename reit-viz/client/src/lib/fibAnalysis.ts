// Fibonacci level analysis over the dominant swing of an OHLC window.
// Unlike srLevels' detectFibLevels (5 retracement ratios, minTouches-filtered),
// this computes the FULL ladder — retracements 0…1 plus extensions projected in
// the trend direction — with per-level touch/bounce stats and NO touch-count
// filtering, so a proximity screener can rank untouched levels too.
//
// The swing, its levels and the one nearest the close are the alert engine's (fib_levels,
// stockalert/indicator/fib.go, through lib/engine/charts: one-indicator-library step 8 part 2), which Charts'
// Fibonacci Levels draws and the engine's fib_* read. This module keeps the touches and the screener's types.
import { evaluateTouches, DEFAULT_SR_CONFIG, type TouchResult, type TouchEvent } from "@/lib/srLevels";
import { fibLevels } from "@/lib/engine/charts";

export { computeFibSwing, FIB_EXTENSIONS, FIB_RETRACEMENTS } from "@/lib/engine/charts";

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
