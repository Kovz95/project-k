// The Z-Score optimizer's settings as the page opens with them (pages/ZScoreOptimizer.tsx), in one place: the
// page's state starts here, and a run made off the page (the connector's `research_optimize`, through
// server/alerts/research.ts) starts from the same values. The page's date presets are lib/zscoreEngine's own
// (DATE_PRESETS); the opening one is written here and held to that module's DEFAULT_PRESET by a test. This module
// imports types only: the connector reads it on the server's own thread, where the engine's data layer has no place.
import type { Frequency } from "@/lib/useFrequency";
import type { TransformKind } from "@/lib/zscoreSweep";
import type { ScreenCfg as ZScreenCfg } from "@/lib/zscoreEngine";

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

// ── Screen this config (the Evaluate tab's Screen, and what "Alert me" saves) ──

/** A window's label in its own bars and in calendar time (it was the page's windowLabelFor, moved as it stood). */
export function zWindowLabel(w: number, frequency: string): string {
  const unit = frequency === "weekly" ? "w" : frequency === "monthly" ? "mo" : "d";
  const months = frequency === "weekly" ? w / 4.33 : frequency === "monthly" ? w : w / 21;
  const cal = months >= 12 ? `${(months / 12).toFixed(1).replace(/\.0$/, "")}Y` : `${Math.max(1, Math.round(months))}M`;
  return `${w}${unit} (${cal})`;
}

/** The transforms' names (it was the page's TRANSFORM_LABELS, moved as it stood). */
export const Z_TRANSFORM_LABELS: Record<string, string> = {
  none: "Z-Score", robustz: "Robust-Z", minmax: "Min-Max", pctile: "Percentile", pctspread: "Pctile Spread",
  winsorz: "Winsorized-Z", iqrpos: "IQR Position", rankroc: "Rank RoC", pctldisp: "Pctile Dispersion→Z",
  fracdiff: "Frac-Diff→Z", detrend: "Detrend→Z",
};

/** A screened configuration's name (the page's zConfigLabel calls this with its transform, frequency and metric). */
export const zScreenLabel = (on: { transform: string; frequency: string; metric: string }, window: number, d: number | undefined, threshold: number, sigType: string, side: string): string =>
  `${Z_TRANSFORM_LABELS[on.transform] ?? on.transform} ${zWindowLabel(window, on.frequency)}${d != null ? ` d=${d}` : ""} ${sigType} ±${Math.abs(threshold).toFixed(1)}σ [${side}] on ${on.metric}`;

/** The Evaluate inputs and the firing window the page opens on. */
export const Z_SCREEN_DEFAULTS = { window: 63, threshold: 2, signalType: "breakout" as "breakout" | "reversion" | "both", side: "long" as "long" | "short", fracDiffD: 0.4, firingN: 5 };

/** The Evaluate inputs as the configuration its Screen runs (it was the page's currentEvalCfg). */
export const zEvalCfg = (v: ZScreenCfg): ZScreenCfg =>
  ({ window: v.window, threshold: v.threshold, signalType: v.signalType, side: v.side, transform: v.transform, fracDiffD: v.fracDiffD });

// ── Evaluate: one configuration's record on one series ──
/** What the Evaluate tab opens on beside the configuration (its side is the Screen's, Z_SCREEN_DEFAULTS.side). */
export const Z_EVAL_DEFAULTS = { minHold: 0 };
