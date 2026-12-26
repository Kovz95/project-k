// The Dual MA optimizer's settings as the page opens with them (pages/DualMAOptimizer.tsx), in one place: the
// page's state starts here (its saved configuration falls back to these), and a run made off the page (the
// connector's `research_optimize`, through server/alerts/research.ts) starts from the same values.
import type { Frequency } from "@/lib/useFrequency";
import type { DualMAParams } from "@/lib/dualMaSweep";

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

// ── A configuration's name (moved from lib/dualMaSweep as they stood, which re-exports them) ──

export const SLOPE_METHODS: Record<string, string> = {
  diff: "Lookback Diff",
  ols: "OLS Slope",
  diff_pct: "Diff + Magnitude",
};

export function paramsLabel(p: DualMAParams): string {
  const slopeStr =
    p.slopeMethod === "diff_pct"
      ? `${SLOPE_METHODS[p.slopeMethod]}(${p.slopeLookback}, ${(p.slopeMinPct * 100).toFixed(2)}%)`
      : `${SLOPE_METHODS[p.slopeMethod]}(${p.slopeLookback})`;
  return `${p.biasMAType}${p.biasLen}/${p.triggerMAType}${p.triggerLen} · ${slopeStr}${p.allowShort ? "" : " · long-only"}`;
}

// ── Screen this config (the Evaluate tab's Screen, and what "Alert me" saves) ──

/** The Screen's firing filter: every row, a new entry on the latest bar, or within a count of bars. */
export type DualMaFiringFilter = "all" | "today" | "within";

/** The firing filter and window the page opens on. */
export const DUAL_MA_SCREEN_DEFAULTS = { firingFilter: "within" as DualMaFiringFilter, firingBars: 5 };

/** The page's Evaluate inputs as the configuration its Screen runs. */
export const dualMaParamsOf = (v: { biasMAType: string; biasLen: number; triggerMAType: string; triggerLen: number; slopeMethod: string; slopeLookback: number; slopeMinPct: number; allowShort: boolean }): DualMAParams =>
  ({ biasMAType: v.biasMAType, biasLen: v.biasLen, triggerMAType: v.triggerMAType, triggerLen: v.triggerLen, slopeMethod: v.slopeMethod, slopeLookback: v.slopeLookback, slopeMinPct: v.slopeMinPct, allowShort: v.allowShort });

/** What "Alert me" saves for a screened configuration: the nightly screen `dual-ma-signal` reads it
 *  (server/alerts/adapters.ts). The page has no date range. A saved screen never keeps "all". */
export function dualMaScreenSpec(a: {
  list: unknown[]; params: DualMAParams; label: string; inputSelection: unknown; frequency: string; metric?: unknown;
  firingFilter: DualMaFiringFilter; firingBars: number;
}) {
  return {
    list: a.list, params: a.params, label: a.label,
    settings: { inputSelection: a.inputSelection, frequency: a.frequency },
    ...(a.metric ? { metric: a.metric } : {}),
    firingFilter: a.firingFilter === "all" ? "within" : a.firingFilter, firingBars: a.firingBars,
  };
}

/** The line the save dialog shows. */
export const dualMaScreenSummary = (names: number, label: string, firingFilter: DualMaFiringFilter, firingBars: number): string =>
  `Every night: check ${names} name${names === 1 ? "" : "s"} for a new ${label} entry ${firingFilter === "today" ? "on the latest bar" : `within ${firingBars} bars`}.`;
