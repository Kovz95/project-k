// Macro Regime's choices, pure: the confirmation months it offers, how its table opens, its four regimes and the
// stats it shows for each. The page (pages/MacroRegime.tsx) and the connector's run (server/mcp/pageTools.ts) read them.
export const CONFIRM_MONTHS = [1, 3, 6] as const;
export const REGIME_KEYS = ["GOLDILOCKS", "REFLATION", "STAGFLATION", "DEFLATION"] as const;
export const REGIME_STAT_KEYS = ["annReturn", "hitRate", "sharpe"] as const;
export const MACRO_REGIME_DEFAULTS = {
  confirmMonths: 3,
  sortColumn: "GOLDILOCKS:annReturn",
  sortDir: "desc" as "asc" | "desc",
  metric: "close",
};
