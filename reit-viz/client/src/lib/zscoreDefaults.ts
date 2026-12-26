// The Z-Score optimizer's settings as the page opens with them (pages/ZScoreOptimizer.tsx), in one place: the
// page's state starts here, and a run made off the page (the connector's `research_optimize`, through
// server/alerts/research.ts) starts from the same values. The page's date presets are lib/zscoreEngine's own
// (DATE_PRESETS); the opening one is written here and held to that module's DEFAULT_PRESET by a test. This module
// imports types only: the connector reads it on the server's own thread, where the engine's data layer has no place.
import type { Frequency } from "@/lib/useFrequency";
import type { TransformKind } from "@/lib/zscoreSweep";

/** The transforms a run can standardize the metric with (lib/zscoreSweep TransformKind; the page's menu). */
export const Z_TRANSFORMS = ["none", "fracdiff", "robustz", "detrend", "minmax", "pctile", "pctspread", "winsorz", "iqrpos", "rankroc", "pctldisp"] as const satisfies readonly TransformKind[];

/** Which crossings are signals (the page's Signal type menu). */
export const Z_SIGNAL_TYPES = ["breakout", "reversion", "both"] as const;

export const ZSCORE_DEFAULTS = {
  selectedMetric: "P/FFO LTM",
  transform: "none" as TransformKind,
  buyThreshold: -2,
  sellThreshold: 2,
  returnMode: "threshold" as "threshold" | "band",
  signalType: "breakout" as "breakout" | "reversion" | "both",
  targetReturn: 0.05,
  bandMin: 0.05,
  bandMax: 0.1,
  datePreset: "10y",
  frequency: "daily" as Frequency,
};

/** The bars a frequency reads its prices on (the page's `freqKey`). */
export const zFreqKey = (frequency: string): "daily" | "weekly" | "monthly" =>
  frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";
