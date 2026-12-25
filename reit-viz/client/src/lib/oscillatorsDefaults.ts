// The Oscillators optimizer's settings as the page opens with them, and the grids its sweeps cover
// (pages/Oscillators.tsx).
//
// One list, read by the page's own state and by anything that runs the page's Optimize for it (the connector's
// `oscillators`, through server/alerts/research.ts). No imports that load an engine: the server reads this file too.
import type { Frequency } from "@/lib/useFrequency";

export const OSCILLATORS_DEFAULTS = {
  /** "stoch" (the slow Stochastic) or "ewo" (the Elliott Wave Oscillator). */
  subMode: "stoch",
  /** "cross_out_of_band": %K crossing up through oversold (buy) or down through overbought (sell);
   *  "k_crosses_d_in_zone": %K crossing %D while both sit in the zone. */
  stochSignalMode: "cross_out_of_band",
  returnMode: "threshold", targetReturn: 0.05, bandMin: 0.05, bandMax: 0.1, minHold: 0,
  datePreset: "10y", frequency: "daily" as Frequency,
};

export const OSC_FAMILIES = ["stoch", "ewo"] as const;
export const STOCH_SIGNAL_MODES = ["cross_out_of_band", "k_crosses_d_in_zone"] as const;

// ── The Stochastic's grid: 3 periods × 3 %K smoothings × 2 %D smoothings × 3 oversold × 3 overbought = 162 ──
export const STOCH_PERIODS = [5, 14, 21];
export const SMOOTH_K_OPTIONS = [1, 3, 5];
export const SMOOTH_D_OPTIONS = [3, 5];
export const OS_OPTIONS = [15, 20, 25];
export const OB_OPTIONS = [75, 80, 85];

export interface StochGrid { periods: number[]; smoothK: number[]; smoothD: number[]; os: number[]; ob: number[] }
export const STOCH_GRID: StochGrid = { periods: STOCH_PERIODS, smoothK: SMOOTH_K_OPTIONS, smoothD: SMOOTH_D_OPTIONS, os: OS_OPTIONS, ob: OB_OPTIONS };

// ── The EWO's grid: fast 2 to 100 and slow 4 to 200 in steps of 2 (fast under slow), six thresholds ──
export const EWO_FAST_PARAMS: number[] = (() => {
  const arr: number[] = [];
  for (let i = 2; i <= 100; i += 2) arr.push(i);
  return arr;
})();

export const EWO_SLOW_PARAMS: number[] = (() => {
  const arr: number[] = [];
  for (let i = 4; i <= 200; i += 2) arr.push(i);
  return arr;
})();

export const EWO_THRESH_PCT = [0, 0.25, 0.5, 1, 1.5, 2];

export interface EwoGrid { fast: number[]; slow: number[]; thr: number[] }
export const EWO_GRID: EwoGrid = { fast: EWO_FAST_PARAMS, slow: EWO_SLOW_PARAMS, thr: EWO_THRESH_PCT };
