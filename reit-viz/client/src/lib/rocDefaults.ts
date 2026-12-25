// The ROC optimizer's settings as the page opens with them (pages/ROCOptimizer.tsx), in one place: the page's
// state starts here, and a run made off the page (the connector's `research_optimize`, through
// server/alerts/research.ts) starts from the same values, so "the page's defaults" can't drift apart.
import type { Frequency } from "@/lib/useFrequency";

/** The signal types Optimize sweeps, one a run (the page's Signal type menu; lib/rocSweep reads the same words). */
export const ROC_SIGNAL_TYPES = ["zero_cross", "threshold_cross", "threshold_reversion", "fast_slow_cross", "slope_curvature"] as const;

/** The date presets a run can read (lib/forwardReturns createDateRangeFromPreset reads the same words). */
export const ROC_PRESETS = ["1y", "3y", "5y", "10y", "20y", "all"] as const;

export const ROC_DEFAULTS = {
  returnMode: "threshold" as "threshold" | "band",
  targetReturn: 0.05,
  bandMin: 0.03,
  bandMax: 0.07,
  minHold: 1,
  returnBasis: "absolute" as "absolute" | "relative",
  peerLevel: "subsector",
  signalType: "zero_cross",
  period: 14,
  slowPeriod: 50,
  threshold: 0.05,
  slopeLookback: 5,
  datePreset: "10y",
  frequency: "daily" as Frequency,
};

/** The bars a frequency reads its prices on (the page's `timeframeMode`). */
export const rocTimeframe = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";
