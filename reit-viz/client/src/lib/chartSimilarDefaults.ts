// Charts' Similar Setups panel (components/ChartsSimilarSetupsPanel.tsx): its signals, bar sizes and choices, moved
// from the panel as they stood, so the connector's tool (server/mcp/pageTools.ts, `chart_similar_setups`) reads them
// without the matching, which reaches the engine door (lib/chartSimilarSetups). Pure.

/** Bar size of the matching: the chart's weekly / monthly bars (completed periods), else daily.
 *  Day windows become bars of that size (50 / 200-day MA → 10 / 40 weeks or 3 / 10 months, 20 /
 *  63-day return → 4 / 13 weeks or 1 / 3 months, 30-day vol → 6 weeks / 3 months), forward
 *  1M / 3M / 6M / 1Y = 4 / 13 / 26 / 52 weeks or 1 / 3 / 6 / 12 months. */
export type SimBars = "daily" | "weekly" | "monthly";

// ── Signal keys + labels (bundle M2 / PT) ───────────────────────────────────
export type SignalKey = "smaDist50" | "smaDist200" | "ret20" | "ret63" | "vol30" | "rsi14";

export const SIGNAL_LABELS: Record<SignalKey, string> = {
  smaDist50: "Δ vs SMA50",
  smaDist200: "Δ vs SMA200",
  ret20: "1M return",
  ret63: "3M return",
  vol30: "30d real vol",
  rsi14: "RSI-14",
};

export const SIGNAL_KEYS: SignalKey[] = [
  "smaDist50",
  "smaDist200",
  "ret20",
  "ret63",
  "vol30",
  "rsi14",
];

/** The panel's settings as it opens. */
export const CHART_SIMILAR_DEFAULTS = { topN: 20, excludeLast: 252 };
/** Its N choices (nearest matches listed). */
export const SIMILAR_TOP_NS = [10, 20, 30, 50, 100];
/** Its "exclude last" choices: the days before today no match may come from. */
export const SIMILAR_EXCLUDE = [{ days: 63, label: "3M" }, { days: 126, label: "6M" }, { days: 252, label: "1Y" }, { days: 504, label: "2Y" }];
