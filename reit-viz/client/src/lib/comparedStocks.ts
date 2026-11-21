// Which Charts series are "compared stocks" (docs/charts-compare-stocks-plan.md): a real ticker
// shown next to the main one — via "+ Add stock" or Pick Series with another ticker.

/** Synthetic Charts tickers (tool-generated series, never a stock). Moved from pages/Dashboard. */
export const SYNTHETIC_TICKERS = new Set([
  "CORR", "RATIO", "LOGRATIO", "ZSCORE", "SPREADZ",
  "OLSRESIDZ", "PERCENTILE", "BETA", "R2", "BETAADJSPREAD",
  "SPREAD", "BETASPRD", "PCTRANK", "RELVAL", "PAIRS", "ATTR",
]);

/** Any real ticker other than the main chart's; macro overlays and synthetic series (CORR,
 *  RATIO, …) are tools, not compared stocks. */
export function isComparedTicker(tk: string | undefined | null, main: string | null | undefined): tk is string {
  return !!tk && tk !== main && tk !== "MACRO" && !SYNTHETIC_TICKERS.has(tk);
}
