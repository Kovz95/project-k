// The HARSI optimizer's settings, grids and configuration count as the page has them (pages/HarsiOptimizer.tsx), in
// one place: the page's state starts here, and a run made off the page (the connector's `research_optimize`,
// through server/alerts/research.ts) starts from the same values. The grids and the count were the page's own and
// moved here as they stood (2026-12-25).
import type { Frequency } from "@/lib/useFrequency";

export const GRID_PRESETS: Record<string, any> = {
  quick: {
    candleLength: [14],
    candleSmoothing: [1, 2, 3, 4, 5],
    rsiLength: [7, 14],
    stochLength: [14],
    smoothK: [3],
    smoothD: [3],
    obThresholds: [20, 25],
    osThresholds: [-20, -25],
    confirmation: [0, 1],
    compositeLookback: [3, 5],
  },
  standard: {
    candleLength: [10, 14, 21],
    candleSmoothing: [1, 2, 3, 4, 5, 6, 7, 8],
    rsiLength: [7, 9, 14],
    stochLength: [10, 14, 21],
    smoothK: [3, 5],
    smoothD: [3, 5],
    obThresholds: [15, 20, 25, 30],
    osThresholds: [-15, -20, -25, -30],
    confirmation: [0, 1, 2],
    compositeLookback: [3, 5, 8],
  },
  deep: {
    candleLength: [8, 10, 12, 14, 18, 21, 28],
    candleSmoothing: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    rsiLength: [5, 7, 9, 14],
    stochLength: [10, 14, 21],
    smoothK: [2, 3, 5],
    smoothD: [2, 3, 5],
    obThresholds: [15, 20, 25, 30],
    osThresholds: [-15, -20, -25, -30],
    confirmation: [0, 1, 2],
    compositeLookback: [3, 5, 8],
  },
};

export const SIGNAL_KINDS = ["rsi_threshold", "stoch_kd_cross", "ha_flip", "composite"];
export const GRID_SIZES = ["quick", "standard", "deep"];
// ── Helper: count combos ───────────────────────────────────────────────────────

export function countCombos(grid: any, kind: string): number {
  const a = grid.candleLength.length;
  const S = grid.candleSmoothing.length;
  const y = grid.rsiLength.length;
  const c = grid.stochLength.length;
  const x = grid.smoothK.length;
  const l = grid.smoothD.length;
  const s = grid.obThresholds.length;
  const i = grid.osThresholds.length;
  const o = grid.confirmation.length;
  const j = grid.compositeLookback.length;
  switch (kind) {
    case "rsi_threshold":
      return a * y * s * i;
    case "stoch_kd_cross":
      return a * y * c * x * l * s * i;
    case "ha_flip":
      return a * S * o;
    case "composite":
      return a * y * c * x * l * s * i * j;
    default:
      return 0;
  }
}

export const HARSI_DEFAULTS = {
  signalKind: "rsi_threshold",
  gridSize: "deep",
  datePreset: "10y",
  rsiSmoothed: true,
  candleSmoothing: 1,
  stochFit: 80,
  returnMode: "threshold",
  targetReturn: 0.05,
  bandMin: 0.03,
  bandMax: 0.07,
  minHold: 1,
  frequency: "daily" as Frequency,
};

/** The bars a frequency reads its prices on (the page's `resampleMode`). */
export const harsiResample = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";
