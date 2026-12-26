// Pairs › Compare's settings: its starting pair and windows, the Return Distribution tile's lookbacks and bins, and
// the % Residence panel's bases, moved as they stood from pages/Pairs and components/pairs/PairReturnDist (which read
// them) into a module that imports nothing, so the connector's page list (server/mcp/pageTools.ts) can offer them
// without reaching the engine door.

export const PAIRS_DEFAULTS = {
  tickerA: "ESS", tickerB: "MAA", metricA: "close", metricB: "close",
  zWindow: 60, betaLookback: 52, spreadZWindow: 8, olsResidWindow: 52, statsFreq: "daily" as "daily" | "weekly" | "monthly",
};
/** The page's floors on its windows (bars of the Stats-on size), and the raw z's typed maximum. */
export const PAIRS_WINDOW_MIN = { zWindow: 2, betaLookback: 5, spreadZWindow: 2, olsResidWindow: 5 };
export const PAIRS_Z_MAX = 1000;

/** Lookbacks in calendar years (the cut is a date, so it means the same on D / W / M returns). */
export const RETURN_DIST_WINDOWS: { key: string; label: string; years: number | null }[] = [
  { key: "1y", label: "1Y", years: 1 },
  { key: "3y", label: "3Y", years: 3 },
  { key: "5y", label: "5Y", years: 5 },
  { key: "all", label: "All", years: null },
];
export const RETURN_DIST_DEFAULTS = { win: "all", bins: 30 };
export const RETURN_DIST_BINS = { min: 10, max: 80 };

export type ResidenceBasis = "zscore" | "percentile";
export const RESIDENCE_BASES: ResidenceBasis[] = ["zscore", "percentile"];
