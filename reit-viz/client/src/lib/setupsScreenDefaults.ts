// Setups Screener's settings: the page's defaults and the choices its controls offer, which its state and selects
// read, and which the connector's run_page holds a run to (server/mcp/pageTools.ts). Pure: no loader, no engine.
import { defaultFeatures, featurePresets } from "@/lib/similarSetupsAlgorithms";
import type { ColumnFilterState } from "@/lib/columnFilters";

/** The page's settings when it opens (the component's state starts from these). */
export const SETUPS_SCREEN_DEFAULTS = {
  algo: "knn", dtwWindow: 60, kernelH: 0, regimeK: 5, n: 20, exclusion: 252, bars: "daily", horizon: "3M", sortCol: "composite", sortDir: "desc",
} as const;
/** The page's choices for each setting (its selects and toggles read these). Kernel h 0 is "auto". */
export const SETUPS_SCREEN_CHOICES = {
  dtwWindow: [20, 30, 40, 60, 90, 120, 180, 252],
  kernelH: [0, 0.5, 1, 1.5, 2, 3],
  regimeK: [2, 3, 4, 5, 6, 8, 10, 12],
  n: [10, 20, 30, 50, 100],
  exclusion: [{ value: 63, label: "3M" }, { value: 126, label: "6M" }, { value: 252, label: "1Y" }, { value: 504, label: "2Y" }],
  bars: ["daily", "weekly"],
  horizon: ["1M", "3M", "6M", "1Y"],
} as const;
/** The page's features when it opens. */
export const defaultSetupsFeatures = (): Set<string> => new Set<string>(defaultFeatures as string[]);
/** The presets its consensus reads when it opens: every preset but the default features' own. */
export const defaultSetupsConsensusPresets = (): Set<string> => new Set(Object.keys(featurePresets as object).filter(k => k !== "Classic (6)"));
/** The consensus' chosen presets as the run takes them, in the page's order. */
export function setupsPresetsMap(consensusPresets: Set<string>): Record<string, string[]> {
  const presetsMap: Record<string, string[]> = {};
  for (const key of Object.keys(featurePresets as object)) {
    if (consensusPresets.has(key)) presetsMap[key] = (featurePresets as Record<string, string[]>)[key];
  }
  return presetsMap;
}

/** The page's "Alert me" (pages/SetupsScreener.tsx), moved here as it stood: its name for the screen, and the spec the
 *  nightly kind reads (the page's settings and universe, its column filters when any is set, else its top 10). */
export const setupsScreenName = (consensusMode: boolean, algo: string, selectedHorizon: string, filtered: number) =>
  `Setups · ${consensusMode ? "consensus" : algo} · ${selectedHorizon}${filtered ? " · filtered" : " · top 10"}`;
export function setupsScreenSpec(s: {
  asOf: string; universeTickers: string[]; consensusMode: boolean; consensusPresets: Set<string>; algo: string; exclusion: number; selectedHorizon: string;
  setupsBars: "daily" | "weekly"; enabledFeatures: Set<string>; nNeighbors: number; dtwWindow: number; kernelH: number; regimeK: number;
  active: number; filters: ColumnFilterState;
}): { error: string } | { spec: Record<string, unknown>; summary: string } {
  const { asOf, universeTickers, consensusMode, consensusPresets, algo, exclusion, selectedHorizon, setupsBars, enabledFeatures, nNeighbors, dtwWindow, kernelH, regimeK } = s;
  if (asOf) return { error: "Clear the as-of date first — a nightly alert runs on each night's data." };
  if (universeTickers.length === 0) return { error: "Universe is empty" };
  const presets: Record<string, string[]> = consensusMode ? setupsPresetsMap(consensusPresets) : {};
  if (consensusMode && Object.keys(presets).length === 0) return { error: "Consensus mode requires at least one selected preset" };
  return {
    spec: {
      tickers: universeTickers, consensusMode, presets, algo, exclusion, horizon: selectedHorizon, ...(setupsBars === "weekly" ? { bars: "weekly" } : {}),
      enabled: [...enabledFeatures], algoParams: { n: nNeighbors, dtwWindow, kernelH, regimeK },
      colFilters: s.active ? s.filters : null, topN: 10,
    },
    summary: `Every night: run the analog screen on ${universeTickers.length} names and report names that newly ${s.active ? `pass ${s.active === 1 ? "the column filter" : `all ${s.active} column filters`}` : `enter the top 10 by ${selectedHorizon} composite`}.`,
  };
}
