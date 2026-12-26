// Bull / Bear's settings (docs/bull-bear-multiple-plan.md): the option lists both views share (the Workbench lens and
// the Valuation Screener tab), their defaults, the periods and the targets pref. Moved out of
// components/valuation/bullBearControls.tsx and lib/bullBearData.ts as they stood; no imports, so the connector's tool
// (server/mcp/pageTools.ts) reads them as the page and its run (server/alerts/pageRuns.ts) do.
export type BBPeriod = "FY1" | "FY2" | "LTM";
export const BB_PERIODS: { key: BBPeriod; label: string }[] = [
  { key: "FY1", label: "P/FFO FY1" },
  { key: "FY2", label: "P/FFO FY2" },
  { key: "LTM", label: "P/FFO LTM" },
];

/** The peer levels (lib/classTaxonomy's PEER_GROUP_KEYS, written here so this module imports nothing). */
export const BB_PEER_LEVELS = ["subindustry", "industry", "industryGroup", "sector"] as const;
export type BBPeerLevel = (typeof BB_PEER_LEVELS)[number];

/** Server pref (mode-scoped): { "TICKER|FY1": 18.5, … } — your P/FFO per name and basis. */
export const TARGETS_KEY = "reit-viz:bullbear:targets";

export const BANDS = [{ k: 10, label: "10/90" }, { k: 20, label: "20/80" }, { k: 25, label: "25/75" }] as const;
export const HORIZONS = [{ k: 63, label: "3M" }, { k: 126, label: "6M" }, { k: 252, label: "12M" }] as const;
export const LOOKBACKS = [{ k: 1260, label: "5Y" }, { k: 2520, label: "10Y" }, { k: 100000, label: "Max" }] as const;
export const PEER_LABELS: Record<BBPeerLevel, string> = { subindustry: "Sub-ind.", industry: "Industry", industryGroup: "Ind. group", sector: "Sector" };
export const SHOCKS: { k: "hist" | number; label: string }[] = [{ k: "hist", label: "Hist" }, { k: 50, label: "±50bp" }, { k: 100, label: "±100bp" }];
/** Bear-case widening (log space): B3 found the blend's bear too mild (26.9% fell below vs 20%);
 *  the walk-forward fit on prod was ×1.49, so ×1.5 is the default (2026-11-13). */
export const BEAR_WIDENS = [{ k: 1, label: "Off" }, { k: 1.25, label: "×1.25" }, { k: 1.5, label: "×1.5" }] as const;

/** The user-facing settings both views share (and hand off). */
export interface BBUiSettings {
  period: BBPeriod;
  band: number;
  horizon: number;
  lookback: number;
  peerLevel: BBPeerLevel;
  shock: "hist" | number;
  bearWiden: number;
}
export const DEFAULT_UI: BBUiSettings = { period: "FY1", band: 20, horizon: 252, lookback: 2520, peerLevel: "subindustry", shock: "hist", bearWiden: 1.5 };
