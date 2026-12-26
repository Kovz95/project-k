// The Range optimizer's settings as the page opens with them (pages/RangeOptimizer.tsx), in one place: the page's
// state starts here, and a run made off the page (the connector's `research_optimize`, through
// server/alerts/research.ts) starts from the same values. Types only are imported.
import type { Frequency } from "@/lib/useFrequency";

/** How many indicators make one range (the page's Combo size menu). */
export const RANGE_COMBO_SIZES = [2, 3] as const;
/** How many buckets each indicator's readings are cut into (the page's Bins menu). */
export const RANGE_BINS = [3, 4, 5, 10] as const;
/** The horizons a range is judged at, in bars of the series searched (lib/rangeEngine re-exports it as
 *  HORIZON_OPTIONS). The labels are daily bars': on weekly bars 21 is 21 weeks, as the page's own hint says. */
export const RANGE_HORIZONS = [
  { days: 5, label: "1W" },
  { days: 10, label: "2W" },
  { days: 21, label: "1M" },
  { days: 42, label: "2M" },
  { days: 63, label: "3M" },
  { days: 126, label: "6M" },
];

export const RANGE_DEFAULTS = {
  comboSize: 2 as (typeof RANGE_COMBO_SIZES)[number],
  bins: 5 as (typeof RANGE_BINS)[number],
  horizonDays: 21,
  /** The fewest bars a range needs inside it to be kept. */
  minHits: 30,
  /** Percentage points a range's mean return has to differ from every bar's mean. */
  minLiftPct: 1.5,
  walkForwardEnabled: false,
  /** With walk-forward on: the share of the bars, from the start, the ranges are found on. */
  trainPct: 70,
  frequency: "daily" as Frequency,
};

/** The bars a run reads (it was the page's own line): W/D and M/D read daily bars. */
export const rangeFreqMode = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";
