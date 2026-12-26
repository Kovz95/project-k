// Universal Screener › Live Signal Rank's choices as the panel opens (components/SignalRankPanel.tsx), pure so the
// connector's tool (server/mcp/pageTools.ts) offers the same. The run's own settings (SR_DEFAULTS, SR_RANK_BY) are
// lib/signalRank's.

/** Horizons in calendar time (trading days; a weekly run counts them in weeks). */
export const SR_H_LABEL: Record<number, string> = { 5: "1 week", 10: "2 weeks", 21: "1 month", 42: "2 months", 63: "3 months" };
/** The horizons the panel offers. */
export const SR_HORIZONS = [5, 10, 21, 42, 63] as const;
/** How the panel opens: rank by, fewest walk-forward picks to be scored, Validate's years. */
export const SR_PANEL_DEFAULTS = { by: "expected", minRec: 6, years: 5 } as const;
/** The panel's inputs, [least, most]. */
export const SR_LIMITS = {
  liveBars: [1, 21], minOcc: [3, 100], maxPerYear: [2, 250], minT: [0, 5], minRec: [1, 60], years: [2, 20],
} as const;
