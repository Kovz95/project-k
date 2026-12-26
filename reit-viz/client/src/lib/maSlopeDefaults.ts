// MA Slope's settings as the page opens with them (pages/MaSlope.tsx), in one place: the page's state starts here,
// and a run made off the page (the connector's `research_optimize`, through server/alerts/research.ts) starts from
// the same values. Types only are imported: the connector reads this on the server's own thread.
import type { MaSlopeParams, SlopeFreq } from "@/lib/maSlope";

/** How a turn of the slope is detected, as the page opens (lib/maSlope defaultMaSlopeParams spreads these). */
export const MA_SLOPE_DET_DEFAULTS: Omit<MaSlopeParams, "maType" | "period"> = {
  slopeLookback: 3,
  measure: "diff",
  normalization: "ma",
  thresholdMode: "mad",
  thresholdK: 0.3,
  tCrit: 2,
  confirmBars: 1,
  minBarsBetween: 5,
  detectCurvature: true,
  trendFilter: "off",
};

export const MA_SLOPE_MEASURES = ["diff", "regress", "kalman"] as const;
export const MA_SLOPE_NORMALIZATIONS = ["ma", "atr"] as const;
export const MA_SLOPE_THRESHOLD_MODES = ["mad", "tstat"] as const;
export const MA_SLOPE_TREND_FILTERS = ["off", "counter", "with"] as const;
/** The page's holdout menu: the share of the series, from its end, kept out of the ranking (0 = off). */
export const MA_SLOPE_HOLDOUT_PCTS = [0, 20, 30, 40] as const;

/** The horizons a turn's outcome is read at, in each bar size's own bars (lib/maSlopeData re-exports it). */
export const SLOPE_HORIZONS: Record<SlopeFreq, Array<{ bars: number; label: string }>> = {
  daily: [
    { bars: 5, label: "1W" }, { bars: 10, label: "2W" }, { bars: 21, label: "1M" },
    { bars: 42, label: "2M" }, { bars: 63, label: "3M" }, { bars: 126, label: "6M" },
  ],
  weekly: [
    { bars: 1, label: "1W" }, { bars: 2, label: "2W" }, { bars: 4, label: "1M" },
    { bars: 8, label: "2M" }, { bars: 13, label: "3M" }, { bars: 26, label: "6M" },
  ],
  monthly: [
    { bars: 1, label: "1M" }, { bars: 2, label: "2M" }, { bars: 3, label: "3M" },
    { bars: 6, label: "6M" }, { bars: 12, label: "1Y" },
  ],
  // 6.5 trading hours per day.
  hourly: [
    { bars: 7, label: "1D" }, { bars: 14, label: "2D" }, { bars: 33, label: "1W" },
    { bars: 65, label: "2W" }, { bars: 130, label: "1M" },
  ],
};

export const MA_SLOPE_DEFAULTS = {
  freq: "daily" as SlopeFreq,
  /** A configuration with fewer turns than this on its side is listed but never ranked. */
  minEvents: 10,
  holdoutPct: 30 as (typeof MA_SLOPE_HOLDOUT_PCTS)[number],
  /** The deep dive's grid of average lengths (lib/findBestMA DEFAULT_PERIODS, which the page falls back to). */
  ddPeriods: [5, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 175, 200, 250],
  /** The horizon configurations are ranked at when the page opens (lib/maSlopeData defaultPrimaryHorizon). */
  primaryHorizon: "1M",
};
