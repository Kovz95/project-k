// Rates Forward's choices, pure: the convexity score history's bars (the page's switch, kept per browser under
// SCORE_FREQ_KEY), which the page and the connector's run (server/mcp/pageTools.ts) both read.
export const SCORE_FREQS = ["daily", "weekly", "monthly"] as const;
export const SCORE_FREQ_DEFAULT = "weekly";
export const SCORE_FREQ_KEY = "reit-viz:rates-forward:score-freq";
