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

/** The Scan tab's own settings as the page opens with them (pages/MaSlope.tsx defaultSettings spreads these). */
export const MA_SLOPE_SCAN_DEFAULTS = {
  fixedType: "EMA",
  fixedPeriod: 50,
  scanKind: "fixed" as "fixed" | "auto",
  autoTypes: ["SMA", "EMA", "HMA", "KAMA"],
  autoPeriods: [10, 20, 50, 100, 150, 200],
  /** A turn within this many bars is fresh. */
  freshBars: 3,
};

/** The horizon configurations are ranked at when the page opens: 1M's bars on that bar size, else the longest
 *  (lib/maSlopeData defaultPrimaryHorizon is this). */
export function slopePrimaryHorizon(freq: SlopeFreq): number {
  const hs = SLOPE_HORIZONS[freq];
  const oneM = hs.find((h) => h.label === MA_SLOPE_DEFAULTS.primaryHorizon);
  return (oneM ?? hs[hs.length - 1]).bars;
}

interface SlopeScanSettings {
  scanKind: "fixed" | "auto"; det: Omit<MaSlopeParams, "maType" | "period">; fixedType: string; fixedPeriod: number; autoTypes: string[]; autoPeriods: number[];
}
/** The scan's mode as lib/maSlopeSweep runUniverseScan takes it: one configuration for every name, or each name's
 *  best of a grid. The page's Scan and its "Alert me" both build it here. */
export const maSlopeScanMode = (s: SlopeScanSettings) => (s.scanKind === "fixed"
  ? { kind: "fixed" as const, params: { ...s.det, maType: s.fixedType, period: s.fixedPeriod } }
  : { kind: "auto" as const, types: s.autoTypes, periods: s.autoPeriods, baseParams: s.det });

/** The screen's name on a saved alert, after "MA Slope · ". */
export const maSlopeScreenLabel = (s: Pick<SlopeScanSettings, "scanKind" | "fixedType" | "fixedPeriod">, freq: string) =>
  `${s.scanKind === "fixed" ? `${s.fixedType.toUpperCase()} ${s.fixedPeriod}` : "auto"} · ${freq}`;

/** What the page's "Alert me" saves (server/alerts/adapters.ts maSlope reads it). `liveBasketId`: the alert follows
 *  that basket's names; otherwise the names are the ones given. */
export function maSlopeScreenSpec(a: {
  targets: string[]; liveBasketId: string | null; freq: string; settings: SlopeScanSettings & { freshBars: number; minEvents: number; holdoutPct: number };
  primaryHorizonBars: number; metric?: string | null;
}) {
  return {
    targets: a.targets, universe: a.liveBasketId ? { kind: "basket", id: a.liveBasketId } : { kind: "list" },
    freq: a.freq, mode: maSlopeScanMode(a.settings), freshBars: a.settings.freshBars, primaryHorizonBars: a.primaryHorizonBars,
    minEvents: a.settings.minEvents, holdoutFrac: a.settings.holdoutPct / 100,
    ...(a.metric ? { metric: a.metric } : {}),
  };
}
/** The line under "Alert me". */
export const maSlopeScreenSummary = (a: { live: boolean; targets: number; metric?: string | null; freshBars: number }) =>
  `Every night: scan ${a.live ? "the basket's current names" : `these ${a.targets} names`} for a fresh inflection${a.metric ? ` on ${a.metric} (returns on price)` : ""} (within ${a.freshBars} bars) and report the new ones.`;
