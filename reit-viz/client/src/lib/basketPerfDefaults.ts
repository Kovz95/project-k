// Basket Performance's settings, pure (no React, no store): the page's controls start from these, its saved
// settings (a workspace, a preset, a built-in's partial config) are read by `basketPerfSettingsFrom`, and the
// connector's run (server/alerts/pageRuns.ts, server/mcp/pageTools.ts) reads the same.
import { PERIODS, type PeriodKey } from "@/lib/basketPerf";

// ── Basket sets ─────────────────────────────────────────────────────────────

export const MINE = "mine";
export const DEFAULT_SETS = ["Auto Sect", "Auto Sub", "Auto Tag", MINE];
export const SET_SHORT: Record<string, string> = {
  "Auto Econ": "Economy", "Auto Sect": "Sector", "Auto Subsect": "Subsector", "Auto IndGrp": "Ind. group",
  "Auto Ind": "Industry", "Auto Sub": "Subindustry", "Auto Ctry": "Country", "Auto Exch": "Exchange", "Auto Tag": "Tags", "Auto Fut": "Futures", [MINE]: "My baskets",
};

/** Ready-made starting points (partial settings; anything left out keeps its current value). */
export const BASKET_PERF_PRESETS: { name: string; title?: string; config: any }[] = [
  { name: "Sector leaders · 3M", title: "Sectors ranked by 3-month return, basket weights, vs the REIT universe", config: { sets: ["Auto Sect"], sortPeriod: "3M", sortCol: "ret", sortDir: "desc", weighting: "basket", bench: "universe" } },
  { name: "Subindustry momentum · 1M", title: "Subindustries ranked by 1-month return", config: { sets: ["Auto Sub"], splits: false, sortPeriod: "1M", sortCol: "ret", sortDir: "desc", weighting: "basket" } },
  { name: "Year to date", title: "Sectors and subindustries ranked by YTD return", config: { sets: ["Auto Sect", "Auto Sub"], splits: false, sortPeriod: "YTD", sortCol: "ret", sortDir: "desc" } },
  { name: "Unusual moves · 1M", title: "Subindustries ranked by Move z: 1-month moves that are unusual for each basket", config: { sets: ["Auto Sub"], splits: false, sortPeriod: "1M", sortCol: "z", sortDir: "desc" } },
  { name: "Equal-weight subindustries · 12M", title: "Every name counts the same; ranked by 12-month return", config: { sets: ["Auto Sub"], splits: false, sortPeriod: "12M", sortCol: "ret", sortDir: "desc", weighting: "equal", bench: "universe-eq" } },
  { name: "My baskets vs VNQ", title: "Your saved baskets and tags against VNQ, ranked by 3-month return", config: { sets: ["mine", "Auto Tag"], sortPeriod: "3M", sortCol: "ret", sortDir: "desc", bench: "VNQ" } },
];
export type BasketWeighting = "basket" | "equal";
/** "universe" | "universe-eq" | "VNQ" | "SPY" | a basket id */
export type BasketBench = string;
/** Where the page keeps its saved presets (components/PagePresets, a server pref). */
export const BASKET_PERF_PRESETS_KEY = "reit-viz:basket-performance:presets";

export interface BasketPerfSettings {
  sets: string[];
  splits: boolean;
  sortPeriod: PeriodKey;
  weighting: BasketWeighting;
  bench: BasketBench;
  customStart: string;
  search: string;
  metric: string;
  sortCol: string;
  sortDir: "asc" | "desc";
}
/** The page's controls as it opens. */
export const BASKET_PERF_DEFAULTS: BasketPerfSettings = {
  sets: DEFAULT_SETS, splits: false, sortPeriod: "3M", weighting: "basket", bench: "universe", customStart: "", search: "", metric: "P/FFO FY2", sortCol: "ret", sortDir: "desc",
};

/** Saved settings (a workspace, a preset, or a built-in's partial config) → the fields they set; anything left out
 *  keeps its current value. Group by is the page's own (a workspace's, never a preset's). */
export function basketPerfSettingsFrom(s: any): Partial<BasketPerfSettings> {
  const out: Partial<BasketPerfSettings> = {};
  if (!s || typeof s !== "object") return out;
  if (Array.isArray(s.sets)) out.sets = s.sets.filter((x: unknown) => typeof x === "string");
  if (typeof s.splits === "boolean") out.splits = s.splits;
  if (typeof s.sortPeriod === "string" && ([...PERIODS, "custom"] as string[]).includes(s.sortPeriod)) out.sortPeriod = s.sortPeriod as PeriodKey;
  if (s.weighting === "basket" || s.weighting === "equal") out.weighting = s.weighting;
  if (typeof s.bench === "string") out.bench = s.bench;
  if (typeof s.customStart === "string") out.customStart = s.customStart;
  if (typeof s.search === "string") out.search = s.search;
  if (typeof s.metric === "string") out.metric = s.metric;
  if (typeof s.sortCol === "string") out.sortCol = s.sortCol;
  if (s.sortDir === "asc" || s.sortDir === "desc") out.sortDir = s.sortDir;
  return out;
}
