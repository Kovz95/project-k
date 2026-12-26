// Re-Rate + Residence's settings (pages/ValuationRerateResidence.tsx): the page's defaults, its choices, the forward
// horizons and how many pairs it runs before asking. No imports, so the connector's tool (server/mcp/pageTools.ts)
// reads them as the page and its run (server/alerts/pageRuns.ts) do.
export const HORIZONS = [
  { days: 21, label: "1M" },
  { days: 63, label: "3M" },
  { days: 126, label: "6M" },
];

/** The lookback presets (lib/valuationRerate re-exports them); the page also takes any number of days from 20. */
export const LOOKBACKS: { label: string; days: number }[] = [
  { label: "1Y", days: 250 },
  { label: "2Y", days: 500 },
  { label: "3Y", days: 750 },
  { label: "5Y", days: 1260 },
  { label: "7Y", days: 1750 },
  { label: "10Y", days: 2500 },
  { label: "Max", days: 100000 },
];

export const VRR_LEVEL_MODES = ["percent", "critical", "indicator"] as const;
export const VRR_BASES = ["trailing", "expanding"] as const;
export const VRR_IND_BASES = ["price", "metric"] as const;
export const VRR_PAIR_BASES = ["price", "multiple"] as const;

export const VRR_DEFAULTS = {
  metricKeys: ["P/FFO FY2"], pctMove: 20, levelMode: "percent" as (typeof VRR_LEVEL_MODES)[number],
  indMaType: "EMA", indMaPeriod: 200, indBasis: "price" as (typeof VRR_IND_BASES)[number],
  lookbackDays: 1260, basis: "trailing" as (typeof VRR_BASES)[number], horizon: 63,
  pairBasis: "price" as (typeof VRR_PAIR_BASES)[number], sortCol: "rich", sortDir: "desc" as "asc" | "desc",
  retBars: "daily" as (typeof VRR_RET_BARS)[number],
};

/** The Tails family's bars: every value, or every 5th or 21st counted back from the latest. */
export const VRR_RET_BARS = ["daily", "weekly", "monthly"] as const;
export function retBarsOf(retBars: string): { retStride: number; retPerYear: number } {
  const retStride = retBars === "weekly" ? 5 : retBars === "monthly" ? 21 : 1;
  const retPerYear = retBars === "weekly" ? 52 : retBars === "monthly" ? 12 : 252;
  return { retStride, retPerYear };
}

/** A pairs run of more pairs than this waits for the page's Run button. */
export const PAIR_CONFIRM_ABOVE = 4005;
