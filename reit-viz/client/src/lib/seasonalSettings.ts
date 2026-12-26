// Seasonal Patterns' scan settings as the page opens them (moved from pages/eventlab/SeasonalSections.tsx and
// PerfFamily.tsx as they stood): pure, so the page and the connector's seasonality scan with the same defaults.
import type { SeasonalGrid } from "@shared/seasonalScan";
import type { SeasonalRankBy } from "@/lib/seasonalWindows";

/** Windows the server keeps per side for the page's filters to pick from. */
export const SEASONAL_POOL = 30;

export interface SeasonalSettings {
  grid: SeasonalGrid;
  minDays: number;
  maxDays: number;
  steps: number;
  minYears: number;
  distinct: boolean;
  showN: number;
  rankBy: SeasonalRankBy;
  /** Hide windows with |t-stat| below this; 0 = show all. */
  minAbsT: number;
}

export const SEASONAL_SETTINGS_DEFAULTS: SeasonalSettings = {
  grid: "semimonth", minDays: 30, maxDays: 180, steps: 3, minYears: 5, distinct: true, showN: 5, rankBy: "t", minAbsT: 2,
};
