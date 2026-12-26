// The TVA optimizer's settings as the page shows them (pages/TVAOptimizer.tsx), in one place: the page's state
// starts here, and a run made off the page (the connector's `research_optimize`, through
// server/alerts/research.ts) starts from the same values, so "the page's defaults" can't drift apart.
import type { Frequency } from "@/lib/useFrequency";

/** The frequencies the page offers (its frequency picker's list). */
export const TVA_FREQS: Frequency[] = ["daily", "weekly", "monthly"];

/** The signal types a run can include, in the sweep's order (lib/tvaSweep SIGNAL_TYPES has one entry for each). */
export const TVA_SIGNAL_KEYS = ["regime", "threshold_cross", "divergence"] as const;

export const TVA_DEFAULTS = {
  includeRegime: true,
  includeThreshold: true,
  includeDivergence: true,
  targetReturn: 0.05,
  datePreset: "10y",
  frequency: "daily" as Frequency,
};

/** The signal types a run sweeps, from the page's three switches (the page's `enabledSignalTypes`). */
export function tvaEnabledSignalTypes(on: { includeRegime: boolean; includeThreshold: boolean; includeDivergence: boolean }): string[] {
  const types: string[] = [];
  if (on.includeRegime) types.push("regime");
  if (on.includeThreshold) types.push("threshold_cross");
  if (on.includeDivergence) types.push("divergence");
  return types;
}

/** The bars a frequency reads its prices on (the page's `resampleMode`). */
export const tvaResample = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";
