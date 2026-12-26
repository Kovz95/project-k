// Price Attribution's settings (the Valuation Workbench's Attribution lens): the bases, periods, windows and rolling
// windows, moved out of lib/attribution.ts and components/valuation/AttributionLens.tsx as they stood, and the
// Workbench's defaults. No imports, so the connector's tool (server/mcp/pageTools.ts) reads them as the page does.
export type BasisFamily = "FFO" | "AFFO" | "EPS" | "EPRA" | "Default";
/** FY0 / FY1 / FY2 / LTM = consensus vintages from the market workbook; ACT = the company's REPORTED trailing-twelve-month
 *  per-share figure from the parsed fundamentals (docs/fundamentals-integration-plan.md, Phase B / P8), a step series that
 *  moves only at prints — so Δln(E) is the print and Δln(M) everything between prints. */
export type BasisPeriod = "FY0" | "FY1" | "FY2" | "LTM" | "ACT";
export type BasisMode = "auto" | BasisFamily;

export const BASIS_FAMILIES: BasisFamily[] = ["FFO", "AFFO", "EPS", "EPRA", "Default"];
export const BASIS_PERIODS: BasisPeriod[] = ["FY0", "FY1", "FY2", "LTM", "ACT"];

export const WINDOW_OPTIONS = [
  { label: "1M", days: 21 }, { label: "3M", days: 63 }, { label: "6M", days: 126 },
  { label: "YTD", days: 0 }, { label: "1Y", days: 252 }, { label: "2Y", days: 504 },
  { label: "3Y", days: 756 }, { label: "5Y", days: 1260 },
];

export const ROLLING_OPTIONS = [
  { label: "5d", days: 5 }, { label: "21d", days: 21 }, { label: "63d", days: 63 }, { label: "126d", days: 126 },
];

export type AttrFreq = "daily" | "weekly" | "monthly";
export const ATTR_FREQS: AttrFreq[] = ["daily", "weekly", "monthly"];
/** The Workbench table's sorts (pages/ValuationWorkbench.tsx's sortedRows); its default is the multiple's share. */
export const ATTR_SORT_KEYS = ["ticker", "basis", "direction", "totalPct", "multiplePct", "estimatePct", "multipleShare"] as const;

/** The Workbench's first state (pages/ValuationWorkbench.tsx). */
export const ATTR_DEFAULTS = {
  basisMode: "auto" as BasisMode, basisPeriod: "FY2" as BasisPeriod, windowDays: 252, rollingDays: 21, attrFreq: "daily" as AttrFreq,
  sortKey: "multipleShare" as string, sortDir: "desc" as "asc" | "desc",
};
