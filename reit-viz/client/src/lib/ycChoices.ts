// Yield Correlation's choices (pages/YieldCorrelation.tsx): its rolling windows, its return frequencies, and the name,
// window and frequency it opens on. Moved here from the page on 2026-12-26 as they stood, so the MCP connector's
// yield_sensitivity offers the page's own. Pure.
export const YC_WINDOWS = [
  { v: "63", l: "63d rolling (3mo)" }, { v: "126", l: "126d rolling (6mo)" }, { v: "252", l: "252d rolling (1yr)" },
  { v: "504", l: "504d rolling (2yr)" }, { v: "756", l: "756d rolling (3yr)" },
];
// Return frequency: daily REIT closes and FRED constant-maturity yields aren't snapshotted at the
// same moment, so daily rate betas are noisy; weekly (week-end to week-end) is the usual remedy.
export const YC_FREQS = [{ v: "daily", l: "D" }, { v: "weekly", l: "W" }, { v: "monthly", l: "M" }] as const;
export type YcFreq = (typeof YC_FREQS)[number]["v"];
/** What the page opens on: VNQ, the 252-day window, daily returns. */
export const YC_DEFAULTS: { ticker: string; window: string; freq: YcFreq } = { ticker: "VNQ", window: "252", freq: "daily" };
