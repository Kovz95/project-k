// Similar Setups' settings: the page's defaults and choices, which its state and selects read, and which the
// connector's run_page holds a run to (server/mcp/pageTools.ts). Pure: no loader, no engine.
import { defaultFeatures, featurePresets } from "@/lib/similarSetupsAlgorithms";

/** The page's settings when it opens: its algorithm's parameters (the component's state starts from these). */
export const SIMILAR_SETUPS_DEFAULTS = { n: 20, exclusion: 252, lookbackBars: 0, algo: "knn", dtwWindow: 60, kernelH: 0, regimeK: 5 } as const;
/** The page's choices for each setting (its selects read these). */
export const SIMILAR_SETUPS_CHOICES = {
  n: [10, 20, 30, 50, 100],
  exclusion: [{ value: 63, label: "3M" }, { value: 126, label: "6M" }, { value: 252, label: "1Y" }, { value: 504, label: "2Y" }],
  lookbackBars: [{ value: 0, label: "All" }, { value: 756, label: "3Y" }, { value: 1260, label: "5Y" }, { value: 2520, label: "10Y" }, { value: 3780, label: "15Y" }, { value: 5040, label: "20Y" }],
  dtwWindow: [20, 30, 40, 60, 90, 120, 180, 252],
  kernelH: [{ value: 0, label: "auto" }, { value: 0.5, label: "0.5" }, { value: 1, label: "1.0" }, { value: 1.5, label: "1.5" }, { value: 2, label: "2.0" }, { value: 3, label: "3.0" }],
  regimeK: [2, 3, 4, 5, 6, 8, 10, 12],
} as const;
/** The page's features when it opens. */
export const defaultSimilarFeatures = (): Set<string> => new Set<string>(defaultFeatures as string[]);
/** The presets its consensus view reads when it opens: every preset but the default features' own. */
export const defaultConsensusPresets = (): Set<string> =>
  new Set<string>(Object.keys(featurePresets as Record<string, unknown>).filter((k) => k !== "Classic (6)"));

export interface SimilarAlgoParams {
  n: number;
  exclusion: number;
  lookbackBars: number;
  algo: string;
  dtwWindow: number;
  kernelH: number;
  regimeK: number;
}
