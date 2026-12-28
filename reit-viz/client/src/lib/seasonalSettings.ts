// Seasonal Patterns' scan settings as the page opens them (moved from pages/eventlab/SeasonalSections.tsx and
// PerfFamily.tsx as they stood): pure, so the page and the connector's seasonality scan with the same defaults.
import type { SeasonalGrid, SeasonalScanOpts } from "@shared/seasonalScan";
import type { SeasonalRankBy } from "@/lib/seasonalWindows";
import type { BarMode } from "@shared/barMode";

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

/** The rank-by menu (moved from pages/eventlab/SeasonalSections.tsx). */
export const RANK_OPTIONS: { key: SeasonalRankBy; label: string; title: string }[] = [
  { key: "t", label: "t-stat", title: "Rank by t-stat: average return ÷ its standard error — size AND consistency" },
  { key: "avg", label: "Avg", title: "Rank by average return over the window" },
  { key: "med", label: "Med", title: "Rank by median return (less swayed by one big year)" },
  { key: "win", label: "% yrs right way", title: "Rank by % yrs right way: bullish = % of years up, bearish = % of years down" },
];

/** The scan the page runs on its settings, its pool of windows a side (PerfFamily's seasonalScanRaw, moved as it stood). */
export const seasonalScanOf = (s: SeasonalSettings): SeasonalScanOpts => ({
  minYears: s.minYears, minDays: s.minDays, maxDays: s.maxDays,
  steps: s.steps, grid: s.grid, top: SEASONAL_POOL, distinct: s.distinct,
});
/** Monthly bars: windows start on the 1st (month grid) and run whole months (31-day steps, so
 *  each end resolves to the right month-end close). A semimonth grid snapped to month-end
 *  closes and mislabelled every mid-month window (frequency plan F3). PerfFamily's seasonalScan, moved as it stood. */
export function seasonalScanOnBars(raw: SeasonalScanOpts, barMode: BarMode): SeasonalScanOpts {
  if (barMode !== "monthly") return raw;
  const m0 = Math.max(1, Math.round(raw.minDays / 30.4));
  const m1 = Math.max(m0, Math.round(raw.maxDays / 30.4));
  return { ...raw, grid: "month", minDays: 31 * m0, maxDays: 31 * m1, steps: Math.min(12, m1 - m0 + 1) };
}
