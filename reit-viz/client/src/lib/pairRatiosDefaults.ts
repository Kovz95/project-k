// Pair Rank › Ratios' choices as the tab opens (components/pairRank/PairRatiosTab.tsx), pure so the connector's tool
// (server/mcp/pageTools.ts) offers the same.

export const LOOKBACK_OPTIONS = [
  { value: "60", label: "60d" },
  { value: "120", label: "120d" },
  { value: "252", label: "1Y" },
  { value: "504", label: "2Y" },
  { value: "all", label: "All" },
];

export const Z_THRESHOLDS = [1, 1.5, 2, 2.5, 3];
/** The sort dropdown. */
export const RATIO_SORTS = [
  { value: "zscore", label: "|Z-Score| (extreme first)" },
  { value: "name", label: "Name (A-Z)" },
  { value: "change30", label: "|30d Change|" },
  { value: "change90", label: "|90d Change|" },
] as const;
/** How the tab opens. */
export const PAIR_RATIOS_DEFAULTS = { metric: "close", lookback: "252", zThreshold: 2, sortBy: "zscore", filterMode: "all" } as const;
