// The derived series a pair can be read as (lib/pairMath computes them): their names, labels and groups. Pure.
// Moved here from lib/pairMath as they stood.

export type DerivedType =
  | "correlation"
  | "ratio" | "logRatio" | "spread"
  | "zscore" | "spreadZ" | "olsResidZ" | "percentile"
  | "beta" | "betaAdjSpread" | "r2";

export interface DerivedDef {
  type: DerivedType;
  label: string;
  tip: string;
  group: "Core" | "Z-Score" | "Stats";
}

export const DERIVED_DEFS: DerivedDef[] = [
  // Core
  { type: "ratio", label: "A/B", tip: "Ratio (A ÷ B)", group: "Core" },
  { type: "logRatio", label: "ln(A/B)", tip: "Log ratio", group: "Core" },
  { type: "spread", label: "A−B", tip: "Spread (A − B)", group: "Core" },
  // Z-Scores
  { type: "zscore", label: "Z-Score", tip: "Z-score of log(A/B)", group: "Z-Score" },
  { type: "spreadZ", label: "Spread Z", tip: "Spread Z (rolling-β adjusted)", group: "Z-Score" },
  { type: "olsResidZ", label: "OLS Resid Z", tip: "OLS Residual Z-score", group: "Z-Score" },
  { type: "percentile", label: "Percentile", tip: "Historical percentile rank of ratio", group: "Z-Score" },
  // Stats
  { type: "correlation", label: "Correlation", tip: "Rolling Pearson correlation", group: "Stats" },
  { type: "beta", label: "Beta", tip: "Rolling beta (OLS log returns)", group: "Stats" },
  { type: "r2", label: "R²", tip: "Rolling R² (OLS log returns)", group: "Stats" },
  { type: "betaAdjSpread", label: "β-Adj Spread", tip: "Beta-adjusted spread (full-sample OLS residual)", group: "Stats" },
];

export const DERIVED_GROUPS = ["Core", "Z-Score", "Stats"] as const;
