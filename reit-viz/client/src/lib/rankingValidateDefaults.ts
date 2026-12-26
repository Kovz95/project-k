// Ranking › Validate's settings: the defaults, the ranges its inputs take and its rebalance choices. No imports, so
// the connector's tool (server/mcp/pageTools.ts) reads them as the tab (components/ranking/RankingValidate.tsx) and
// its run (lib/rankingValidateRun.ts) do.
export interface ValCfg { years: number; every: number; cadence?: "weekly"; alpha: number; tsWindow: number; scope: string; nBuckets: number; hitThreshold: number; lambda: number }
export const DEFAULT_VAL_CFG: ValCfg = { years: 5, every: 1, alpha: 1, tsWindow: 504, scope: "universe", nBuckets: 5, hitThreshold: 0, lambda: 0.1 };

/** The inputs' ranges, [lowest, highest]. */
export const VAL_LIMITS = { years: [1, 15], alpha: [0, 1], tsWindow: [0, 2520], nBuckets: [2, 10] } as const;

/** Rebalance: the menu's items, by the name the connector takes. */
export const VAL_EVERY = [
  { key: "weekly", value: "w", label: "Weekly", every: 1, cadence: "weekly" as const },
  { key: "monthly", value: "1", label: "Monthly", every: 1 },
  { key: "quarterly", value: "3", label: "Quarterly", every: 3 },
  { key: "semi-annual", value: "6", label: "Semi-annual", every: 6 },
  { key: "annual", value: "12", label: "Annual", every: 12 },
] as const;
