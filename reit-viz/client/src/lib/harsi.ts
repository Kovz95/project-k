// Since one-indicator-library step 8 (2026-12-21) this module keeps Charts' HARSI's types; the indicator itself is the
// alert engine's, through lib/engine/charts (harsiCompute, harsiLiveRsi, harsiCandleColors).
//
/**
 * HARSI — Heikin-Ashi RSI Hybrid Oscillator
 *
 * Algorithm (reverse-engineered from HarsiOptimizer-BXuhMFq0.js / harsi-NMVnsDcX.js):
 *
 * 1. Build Heikin-Ashi candles from raw OHLC data.
 *    haClose[i] = (open[i] + high[i] + low[i] + close[i]) / 4
 *    haOpen[i]  = (haOpen[i-1] + haClose[i-1]) / 2  (seed: first haOpen = close[0])
 *    haHigh[i]  = max(high[i], haOpen[i], haClose[i])
 *    haLow[i]   = min(low[i], haOpen[i], haClose[i])
 *
 * 2. Optionally smooth each HA series with an EMA of period `candleSmoothing`.
 *    (candleSmoothing=1 means no smoothing.)
 *
 * 3. Compute RSI of period `rsiLength` on the (smoothed) haClose series.
 *    When `rsiSmoothed=true` the Wilder/EMA-smoothed RSI formula is used;
 *    otherwise a simple SMA-of-gains formula is used.
 *    The raw 0-100 RSI is mapped to [-stochFit … +stochFit] so it aligns
 *    with the stochastic output: rsiFit = (rsi - 50) * (stochFit / 50).
 *
 * 4. Compute %K and %D stochastics from (smoothed) HA candles:
 *    rawK[i] = (haClose[i] - minLow[i, period]) / (maxHigh[i, period] - minLow[i, period]) * 100 - 50
 *    (centred at 0 like the RSI fit above)
 *    %K = EMA(rawK, smoothK),  %D = EMA(%K, smoothD)
 *
 * Consumer (EvaluatorPanel.tsx) reads:
 *   result.haClose[i], result.haOpen[i]    — for color direction
 *   result.rsi[i], result.stochK[i], result.stochD[i]
 */

export interface HarsiInput {
  closes: number[];
  highs?: number[];
  lows?: number[];
  period?: number;
  [key: string]: any;
}

export interface HarsiOutput {
  values: (number | null)[];
  signal?: (number | null)[];
  /** Smoothed Heikin-Ashi close series (length = closes.length) */
  haClose: (number | null)[];
  /** Smoothed Heikin-Ashi open series (length = closes.length) */
  haOpen: (number | null)[];
  /** Smoothed Heikin-Ashi high series */
  haHigh: (number | null)[];
  /** Smoothed Heikin-Ashi low series */
  haLow: (number | null)[];
  /** Centred RSI series mapped to ±stochFit */
  rsi: (number | null)[];
  /** Stochastic %K, centred at 0 */
  stochK: (number | null)[];
  /** Stochastic %D (EMA-smoothed %K), centred at 0 */
  stochD: (number | null)[];
  [key: string]: any;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
