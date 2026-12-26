// Sigma Snapshot's settings (Event Lab › Sigma, /sigma-move): the page's defaults and the choices its controls offer,
// which its state reads, and which the connector's run_page holds a run to (server/mcp/pageTools.ts). Pure.

/** The price series the Live and Earnings modes measure moves on. A metric run
 *  (docs/metric-expansion-plan.md M3, the "Run on" picker) swaps in the chosen metric. */
export const SIGMA_SERIES_METRIC: string = "close";

export const EARNINGS_LOOKBACK_OPTIONS: { label: string; years: number }[] = [
  { label: "1Y", years: 1 },
  { label: "3Y", years: 3 },
  { label: "5Y", years: 5 },
  { label: "10Y", years: 10 },
  { label: "All", years: 999 },
];

export const LOOKBACK_OPTIONS: { label: string; days: number }[] = [
  { label: "30d", days: 30 },
  { label: "60d", days: 60 },
  { label: "90d", days: 90 },
  { label: "180d", days: 180 },
  { label: "1Y", days: 252 },
  { label: "2Y", days: 504 },
];

export const DEFAULT_LOOKBACK_DAYS = 90;

export const HORIZON_OPTIONS: { label: string; n: number }[] = [
  { label: "1d", n: 1 },
  { label: "5d", n: 5 },
  { label: "10d", n: 10 },
  { label: "21d", n: 21 },
];

export const DEFAULT_HORIZON_N = 1;

// Trailing-window presets for "Period" mode (trading days)
export const PERIOD_WINDOW_OPTIONS: { label: string; days: number }[] = [
  { label: "Daily", days: 1 },
  { label: "Weekly", days: 5 },
  { label: "Monthly", days: 21 },
  { label: "2mo", days: 42 },
  { label: "3mo", days: 63 },
];
export const DEFAULT_PERIOD_WINDOW = 5;

// Lookback presets for the per-ticker distribution plot (independent of vol LB)
export const DIST_LOOKBACK_OPTIONS: { label: string; days: number }[] = [
  { label: "6mo", days: 126 },
  { label: "1Y", days: 252 },
  { label: "2Y", days: 504 },
  { label: "5Y", days: 1260 },
];
export const DEFAULT_DIST_LOOKBACK = 252;

/** The bar sizes it measures on (earnings mode reads daily). */
export const SIGMA_FREQS = ["daily", "weekly", "monthly"] as const;
/** The live and period tables' sortable columns but the past-moves ones (the page's headers). */
export const SIGMA_SORT_KEYS = ["absSigmaMove", "sigmaMove", "sigmaMoveEwma", "percentile", "pctChange", "dollarChange", "last", "sigmaAnnualized", "sigmaEwmaAnnualized", "ticker"] as const;
/** The live table's order when it opens: the biggest move in sigmas either way first. */
export const SIGMA_LIVE_SORT = { key: "absSigmaMove", dir: "desc" } as const;
