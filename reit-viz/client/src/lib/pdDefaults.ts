// The Valuation Workbench's Premium / Discount lens's defaults (components/valuation/PremiumDiscountLens.tsx), in a
// module of their own so the connector's tool (server/mcp/pageTools.ts) reads them without the lens's loaders.

/** The universe defaults' valuation and growth metrics (lib/universeDefaults reads them here), which the lens starts
 *  on. The growth one is a growth series: the P/D growth gap compares growth rates, not estimate levels. */
export const UNIVERSE_VAL_METRIC = "P/FFO FY2";
export const UNIVERSE_GROWTH_METRIC = "FY2 FFO Growth";
export const PD_COMPARE_MODES = ["peer", "ticker", "group", "basket"] as const;
export type PdCompareMode = (typeof PD_COMPARE_MODES)[number];
export const PD_LEVELS = ["economy", "sector", "subsector", "industryGroup", "industry", "subindustry"] as const;
export const PD_AGGREGATIONS = ["capWeighted", "median"] as const;
/** The verdict's band: how near a past day's growth gap (or premium) must be to today's, in σ. */
export const PD_BANDS = [
  { value: 0.05, label: "Ultra Tight (0.05σ)" }, { value: 0.1, label: "Very Tight (0.10σ)" }, { value: 0.2, label: "Tight (0.20σ)" },
  { value: 0.35, label: "Default (0.35σ)" }, { value: 0.5, label: "Loose (0.50σ)" },
] as const;
/** The peer pickers' All REITs option. */
export const PD_ALL_REITS_KEY = "__ALL__";
export const PD_DEFAULTS = {
  dimension: "subindustry", compareMode: "peer" as PdCompareMode, rvBand: 0.2, basketAggregation: "capWeighted" as (typeof PD_AGGREGATIONS)[number],
  groupADim: "subindustry", groupBDim: "subindustry", groupBValue: PD_ALL_REITS_KEY,
} as const;
/** The track record's walk: a verdict every 5 trading days from the 60th, against the 252-day relative return after. */
export const PD_TRACK = { horizonDays: 252, stepDays: 5 } as const;

// ─── The Valuation Screener's Premium ÷ Discount tab (components/valuation/PremiumDiscountScreenerTab.tsx) ──────

export const PD_SCREEN_DEFAULTS = { peerDimension: "subindustry", sigmaFactor: 0.2, verdictFilter: "all" };
/** The tab's Verdict filter. "all" on a nightly screen is the two verdicts worth a card. */
export const PD_SCREEN_VERDICTS = ["all", "Attractive", "Neutral", "Expensive"] as const;
/** The smallest σ band the tab's input takes. */
export const PD_SCREEN_MIN_BAND = 0.05;

/** The screen's name on a saved alert, after "P/D · ". */
export const pdScreenLabel = (valuationMetricSel: string, growthMetricSel: string, verdictFilter: string) =>
  `${valuationMetricSel} vs ${growthMetricSel} · ${verdictFilter === "all" ? "Attractive/Expensive" : verdictFilter}`;

/** What the tab's "Alert me" saves (server/alerts/adapters.ts pdScreener reads it): each name with its peer class,
 *  the verdict's settings, the verdicts to report and the table's column filters. `rowOf`: a name's workbook row. */
export function pdScreenSpec(a: {
  tickers: string[]; rowOf: (ticker: string) => any; peerDimension: string; valuationMetricSel: string; growthMetricSel: string; sigmaFactor: number; verdictFilter: string; colFilters: unknown;
}) {
  return {
    items: a.tickers.map((t: string) => { const m: any = a.rowOf(t); return { ticker: t, name: m?.name, [a.peerDimension]: m?.[a.peerDimension] }; }),
    settings: { peerDimension: a.peerDimension, valuationMetricSel: a.valuationMetricSel, growthMetricSel: a.growthMetricSel, sigmaFactor: a.sigmaFactor },
    verdicts: a.verdictFilter === "all" ? ["Attractive", "Expensive"] : [a.verdictFilter],
    colFilters: a.colFilters,
  };
}
/** The line under "Alert me". `activeFilters`: how many column filters are on. */
export const pdScreenSummary = (names: number, verdictFilter: string, activeFilters: number) =>
  `Every night: rerun the screen on ${names} names and report names whose verdict newly becomes ${verdictFilter === "all" ? "Attractive or Expensive" : verdictFilter}${activeFilters ? ` (and pass ${activeFilters} column filter${activeFilters === 1 ? "" : "s"})` : ""}.`;
