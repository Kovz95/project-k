// The Slow Stochastic optimizer's settings as the page shows them (pages/SlowStochOptimizer.tsx), in one place: the
// page's state starts here, and a run made off the page (the connector's `research_optimize`, through
// server/alerts/research.ts) starts from the same values, so "the page's defaults" can't drift apart.
import type { Frequency } from "@/lib/useFrequency";
import type { GridSize, ReturnMode, SignalKind } from "@/lib/slowStochSweep";

/** The signals Optimize sweeps, one a run (the page's Signal menu; lib/slowStochSweep reads the same words). */
export const SLOW_STOCH_SIGNAL_KINDS = ["kd_cross", "k_threshold", "kd_cross_in_zone"] as const satisfies readonly SignalKind[];

/** The grids a run can sweep (lib/slowStochSweep STOCH_GRIDS has one for each). */
export const SLOW_STOCH_GRID_SIZES = ["quick", "standard", "deep"] as const satisfies readonly GridSize[];

export const SLOW_STOCH_DEFAULTS = {
  signalKind: "kd_cross_in_zone" as SignalKind,
  gridSize: "deep" as GridSize,
  datePreset: "10y",
  returnMode: "threshold" as ReturnMode,
  targetReturn: 0.05,
  bandMin: 0.03,
  bandMax: 0.07,
  minHold: 1,
  closeOnly: false,
  frequency: "daily" as Frequency,
};

/** The bars a frequency reads its prices on (the page's `freqKey`). */
export const slowStochFreqKey = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";
