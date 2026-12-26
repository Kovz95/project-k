// The Dual MA optimizer's settings as the page opens with them (pages/DualMAOptimizer.tsx), in one place: the
// page's state starts here (its saved configuration falls back to these), and a run made off the page (the
// connector's `research_optimize`, through server/alerts/research.ts) starts from the same values.
import type { Frequency } from "@/lib/useFrequency";

/** The page's configuration when nothing is saved (it was the page's own DEFAULT_CFG). */
export const DUAL_MA_DEFAULT_CFG = {
  biasMAType: "EMA",
  biasLen: 50,
  triggerMAType: "WMA",
  triggerLen: 20,
  slopeMethod: "diff",
  slopeLookback: 5,
  slopeMinPct: 0.001,
  allowShort: true,
  gridSize: "quick",
  topK: 10,
  mode: "single",
};

/** The grids a run can search (lib/dualMaSweep GRID_CONFIGS has one for each). */
export const DUAL_MA_GRID_SIZES = ["quick", "standard", "deep"] as const;

/** The frequencies the page offers a name (pairs run on daily bars only). */
export const DUAL_MA_FREQS: Frequency[] = ["daily", "weekly", "monthly"];

/** The page's frequency when it opens. */
export const DUAL_MA_FREQUENCY: Frequency = "daily";
