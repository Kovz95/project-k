// Since one-indicator-library step 8 (2026-12-21) this module keeps TVA's types; the indicator itself is the alert
// engine's, through lib/engine/charts (tvaCompute).
//
/**
 * TVA — Trend / Volume / Alpha Oscillator
 *
 * Algorithm (reverse-engineered from TVAOptimizer-D4A65F3C.js /
 * tva-DaeKqI67.js via EvaluatorPanel-BcObXxAZ.js):
 *
 * Called as: tvaCompute(closes, volumes, length, smo, mult)
 *   - length  : lookback window (default 15)
 *   - smo     : EMA smoothing period for the oscillator (default 3)
 *   - mult    : envelope multiplier (default 5)
 *
 * Steps:
 * 1. Compute VWMA (volume-weighted moving average) of close over `length`.
 * 2. Compute SMA of close over `length`.
 * 3. os_raw[i] = VWMA[i] − SMA[i]   (the raw oscillator)
 * 4. os[i]     = EMA(os_raw, smo)    (smoothed oscillator; the sign of os
 *                drives the regime signal: +1 = bull, −1 = bear)
 * 5. Compute a rolling standard-deviation of os_raw over `length` (σ).
 * 6. a[i] = os_raw[i] + mult * σ[i]  (upper envelope / bull pressure)
 *    b[i] = os_raw[i] − mult * σ[i]  (lower envelope / bear pressure)
 * 7. bullPressure[i] = EMA(a, smo)
 *    bearPressure[i] = EMA(b, smo)
 *
 * Consumer (EvaluatorPanel.tsx) reads:
 *   result.os[i]             — for regime sign and flip recency
 * TVAOptimizer additionally uses:
 *   result.bullPressure[i], result.bearPressure[i],
 *   result.a[i], result.b[i] — for threshold-cross and divergence signals
 */

export interface TvaInput {
  closes: number[];
  highs?: number[];
  lows?: number[];
  dates?: string[];
  period?: number;
  [key: string]: any;
}

export interface TvaOutput {
  values: (number | null)[];
  signal?: (number | null)[];
  /** Raw oscillator: VWMA(close,length) − SMA(close,length) */
  os_raw?: (number | null)[];
  /** Smoothed oscillator (EMA of os_raw over smo): regime sign +1 bull / −1 bear */
  os: (number | null)[];
  /** Upper envelope = os_raw + mult*σ, then EMA-smoothed */
  bullPressure: (number | null)[];
  /** Lower envelope = os_raw − mult*σ, then EMA-smoothed */
  bearPressure: (number | null)[];
  /** Unsmoothed upper envelope */
  a: (number | null)[];
  /** Unsmoothed lower envelope */
  b: (number | null)[];
  [key: string]: any;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------
