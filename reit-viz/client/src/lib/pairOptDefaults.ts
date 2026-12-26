// The Pair optimizer's settings as the page opens with them (pages/PairOptimizer.tsx), in one place: the page's
// state starts here, and a run made off the page (the connector's `research_optimize`, through
// server/alerts/research.ts) starts from the same values. Types only are imported.
import type { Frequency } from "@/lib/useFrequency";

/** How the two legs' metric becomes one series (the page's Spread buttons). */
export const PAIR_SPREADS = ["ratio", "difference"] as const;
/** Which crossings of the z-score levels are signals (the page's Signal buttons). */
export const PAIR_SIGNALS = ["breakout", "reversion", "both"] as const;
/** The page's two modes: every pair inside a group, or one pair by hand. */
export const PAIR_MODES = ["scan", "manual"] as const;
/** What a scan groups names by before pairing them (the page's Group by menu). */
export const GROUP_BY_OPTIONS = [
  { key: "economy", label: "Economy" },
  { key: "sector", label: "Sector" },
  { key: "subsector", label: "Sub-Sector" },
  { key: "industryGroup", label: "Industry Group" },
  { key: "industry", label: "Industry" },
  { key: "subindustry", label: "Sub-Industry" },
];

export const PAIR_OPT_DEFAULTS = {
  selectedMetric: "P/FFO LTM",
  returnMode: "threshold",
  targetReturn: 0.05,
  bandMin: 0.05,
  bandMax: 0.1,
  /** The z-score under which the spread counts as cheap, and over which as dear. */
  buyThreshold: -2,
  sellThreshold: 2,
  signalType: "breakout" as (typeof PAIR_SIGNALS)[number],
  mode: "scan" as (typeof PAIR_MODES)[number],
  groupBy: "subsector",
  spreadMethod: "ratio" as (typeof PAIR_SPREADS)[number],
  frequency: "daily" as Frequency,
};
