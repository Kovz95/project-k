// Gap Analysis (/gap-analysis): what the page opens on, and the constants its settings are read against. Pure: the
// page's state, its engine (lib/gapAnalysis, which re-exports the constants) and the connector's run all read it.
import type { GapFreq, GapSizeUnit, GapType } from "@/lib/gapAnalysis";
import type { PairFill } from "@/lib/gapBars";

/** The horizons a fill is judged at, in the run's own bars. */
export const GAP_HORIZONS: Record<GapFreq, number[]> = {
  hourly: [1, 3, 7, 35],      // 1h, ~half day, ~1 day, ~1 week
  daily: [1, 5, 20, 60],
  weekly: [1, 4, 13, 26],
  monthly: [1, 3, 6, 12],
};
export const BAR_UNIT: Record<GapFreq, string> = { hourly: "h", daily: "d", weekly: "w", monthly: "mo" };

/** Default size buckets (D5): % edges, and ATR-unit edges. */
export const DEFAULT_PCT_EDGES = [0.5, 1, 2, 3, 5];
export const DEFAULT_ATR_EDGES = [0.25, 0.5, 1, 2];

export type GapScope = "single" | "universe" | "pairs" | "combos";

/** What a run reads. */
export interface GapSettings {
  scope: GapScope;
  single: string;
  pairsText: string;
  freq: GapFreq;
  type: GapType;
  minPct: number;
  minAtr: number;
  datePreset: string;
  asOf: string;
  hourlyMode: "session" | "every";
  pairFill: PairFill;
  includeExDiv: boolean;
  bench: string;
}
/** What the tabs read of a finished run (no rerun). */
export interface GapViewSettings {
  dir: "both" | "up" | "down";
  earnings: "all" | "only" | "exclude";
  unit: GapSizeUnit;
  pctEdges: string;
  atrEdges: string;
  hIdx: number;
  splitDir: boolean;
  bySize: boolean;
}

export const GAP_DEFAULT_SETTINGS: GapSettings = {
  scope: "single", single: "O", pairsText: "", freq: "daily", type: "open", minPct: 0.5, minAtr: 0,
  datePreset: "5y", asOf: "", hourlyMode: "session", pairFill: "close", includeExDiv: false, bench: "SPY",
};
export const GAP_DEFAULT_VIEW: GapViewSettings = {
  dir: "both", earnings: "all", unit: "pct", pctEdges: DEFAULT_PCT_EDGES.join(", "), atrEdges: DEFAULT_ATR_EDGES.join(", "), hIdx: 2, splitDir: true, bySize: false,
};

/** The page's date ranges: a year or more, or every bar. */
export const GAP_RANGE_KEYS = ["1y", "2y", "3y", "5y", "10y", "all"] as const;

/** Gap events kept in memory per run (roughly 60 MB); past it the run stops collecting. */
export const GAP_MAX_EVENTS = 150_000;

/** Size-bucket edges as typed ("0.5, 1, 2"). */
export const parseGapEdges = (s: string) => s.split(/[\s,;]+/).map(Number).filter((x) => Number.isFinite(x) && x > 0);
