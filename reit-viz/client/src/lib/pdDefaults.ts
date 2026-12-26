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
