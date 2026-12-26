// The Combo optimizer's settings as the page opens with them (pages/ComboOptimizer.tsx), in one place: the page's
// state starts here, and a run made off the page (the connector's `research_optimize`, through
// server/alerts/research.ts) starts from the same values.
import type { Frequency } from "@/lib/useFrequency";

/** Which triggers are swept: every one, or only the buys or the sells (the page's Direction buttons). */
export const COMBO_DIRECTIONS = ["both", "buy", "sell"] as const;
/** The horizon a combination is judged at (the page's Horizon buttons). */
export const COMBO_HORIZONS = ["1M", "2M", "3M", "6M"] as const;
/** How many filters may stand beside a trigger (the page's Max Filters buttons). */
export const COMBO_MAX_FILTERS = [0, 1, 2] as const;
/** What the combinations are ordered by (the page's Rank by menu; lib/forwardReturns RANK_BY_OPTIONS has the same). */
export const COMBO_RANK_BY = ["composite", "hitRate", "avgReturn", "profitFactor"] as const;

export const COMBO_DEFAULTS = {
  horizon: "3M" as (typeof COMBO_HORIZONS)[number],
  rankBy: "composite",
  direction: "both" as (typeof COMBO_DIRECTIONS)[number],
  maxFilters: 2,
  targetReturn: 0.05,
  /** A combination with fewer signals than this isn't kept. */
  minSignals: 15,
  /** Percentage points a filtered combination's hit rate has to add to its trigger's alone. */
  minLift: 0,
  minHold: 1,
  /** How many combinations a name keeps, best first. */
  topN: 10,
  /** The preset the page opens on: its button is lit, and the range read is that preset's. */
  datePreset: "10y",
  frequency: "daily" as Frequency,
};

/** The bars the triggers are read on (it was the page's own line): W/D and M/D read daily bars. */
export const comboResample = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";
