// Which Charts series are "compared stocks" (docs/charts-compare-stocks-plan.md): a real ticker
// shown next to the main one — via "+ Add stock" or Pick Series with another ticker.

/** Synthetic Charts tickers (tool-generated series, never a stock). Moved from pages/Dashboard. */
export const SYNTHETIC_TICKERS = new Set([
  "CORR", "RATIO", "LOGRATIO", "ZSCORE", "SPREADZ",
  "OLSRESIDZ", "PERCENTILE", "BETA", "R2", "BETAADJSPREAD",
  "SPREAD", "BETASPRD", "PCTRANK", "RELVAL", "PAIRS", "ATTR", "FORMULA",
]);

/** A series computed in the client with no server source: its data lives only inline, so
 *  saves must keep it and restores / ticker remaps must never re-fetch it by (ticker, metric).
 *  Sidebar Pairs & Formula series used to carry Leg A's REAL ticker with a "pairs:…" /
 *  "formula:…" pseudo-metric (new ones use PAIRS / FORMULA); the metric prefix covers those,
 *  which otherwise came back as "No data" after any snapshot restore. */
export function isClientDerivedSeries(s: { ticker?: string | null; metric?: string | null }): boolean {
  if (s.ticker && SYNTHETIC_TICKERS.has(s.ticker)) return true;
  const m = s.metric ?? "";
  return m.startsWith("pairs:") || m.startsWith("formula:");
}

/** Any real ticker other than the main chart's; macro overlays and synthetic series (CORR,
 *  RATIO, …) are tools, not compared stocks. */
export function isComparedTicker(tk: string | undefined | null, main: string | null | undefined): tk is string {
  return !!tk && tk !== main && tk !== "MACRO" && !SYNTHETIC_TICKERS.has(tk);
}
