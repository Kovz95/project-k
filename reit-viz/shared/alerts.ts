// Nightly screen alerts (docs/screen-alerts-plan.md) — types shared by the
// server runner, its worker thread and the client.

/** One result of a screen run, as an alert sees it. `key` is the identity
 *  used for "new since last run" (subject + signal + event date, or subject +
 *  state for ranking screens). */
export interface AlertHit {
  key: string;
  /** Ticker, or "A/B" for a pair. */
  subject: string;
  /** Short human label ("▲ slope flip · EMA 50"). */
  label: string;
  /** 1 bullish / -1 bearish / 0 neutral. */
  direction?: 1 | -1 | 0;
  /** Event date (yyyy-mm-dd) when the screen has one. */
  date?: string;
  /** One line of supporting numbers. */
  detail?: string;
}

/** What "Alert me" stores. `spec` is exactly the input the page hands its own
 *  engine (resolved names + parameters), so the nightly run replays the same
 *  computation. `config` is the page's preset capture(), used to reopen the
 *  screen with these settings. */
export interface AlertDefinition {
  id: number;
  name: string;
  /** Adapter id (e.g. "ma-slope"). */
  screenId: string;
  /** Page route to open on click (e.g. "/ma-slope"). */
  route: string;
  /** PagePresets storageKey whose apply() restores `config` (optional). */
  presetKey?: string | null;
  config: unknown;
  spec: unknown;
  enabled: boolean;
  /** "new" = only hits not seen within cooldownDays; "every" = every hit, every run. */
  mode: "new" | "every";
  /** Data mode it was created in — it only runs while the app is in that mode. */
  dataMode: "bloomberg" | "factset";
  cooldownDays: number;
  createdAt: string;
  lastRunAt: string | null;
  lastStatus: string | null;
  /** Hits in the latest run (whether new or not). */
  lastHitCount: number | null;
}

export interface AlertInboxHit extends AlertHit {
  id: number;
  alertId: number;
  alertName: string;
  screenId: string;
  route: string;
  runAt: string;
  readAt: string | null;
}

/** Base universe a spec's frozen ticker list came from: a basket is
 *  re-resolved at run time so the alert follows its membership; a "class"
 *  universe (classification chips + search + manual names, optionally inside a
 *  universe basket) is re-resolved the same way, so a sub-sector alert follows
 *  the sub-sector. A "pairCombo" universe (the Levels page's Pair-combo legs: class
 *  chips + search + manual names over the workbook or the global universe) is
 *  re-filtered nightly and the unordered A/B pairs regenerated, so an auto-pairs
 *  alert follows its sub-sector too. Geo / liquidity-narrowed universes stay
 *  frozen lists. */
export type AlertUniverse =
  | { kind: "list" }
  | { kind: "basket"; id: string }
  | { kind: "class"; filters: Record<string, string[]>; search?: string; manualTickers?: string[]; basketId?: string | null; source?: "workbook" | "global"; nations?: string[]; exchanges?: string[]; limit?: number | null }
  | { kind: "pairCombo"; filters: Record<string, string[]>; search?: string; manualTickers?: string[]; source?: "workbook" | "global"; maxPairs?: number };

/** A screen's adapter id → the name of the page it's from. */
const SCREEN_LABEL: Record<string, string> = {
  "alert-scanner": "Scanner",
  "ma-slope": "MA Slope",
  "wall-scan": "Wall scan",
  "pattern-screener": "Pattern Screener",
  "levels-breakouts": "Levels breakouts",
  "attribution-screener": "Attribution Screener",
  "optimizer-signal": "Optimizer signal",
  "ma-cross-signal": "MA Crossover",
  "rsi-regime-signal": "RSI Regime",
  "oscillators-signal": "Oscillators",
  "slow-stoch-signal": "Slow Stoch",
  "harsi-signal": "HARSI",
  "tva-signal": "TVA",
  "roc-signal": "ROC",
  "momentum-signal": "Momentum",
  "combo-signal": "Combo",
  "zscore-signal": "Z-Score",
  "dual-ma-signal": "Dual MA",
  "macro-sensitivity": "Macro Sensitivity",
  "macro-regime-flip": "Macro regime flip",
  "fib-levels": "Fibonacci",
  "trend-template": "Trend Template",
  "pair-rank": "Pair Rank",
  "corr-dislocation": "Correlation dislocations",
  "seasonal-upcoming": "Seasonality windows",
  "mtf-setups": "MTF Setups",
  "stock-screener": "Stock Screener",
  "signal-scanner": "Reversion Scanner",
  "analogs": "Analogs",
  "earnings-reaction": "Earnings Reaction",
  "pair-screener": "Pair Screener",
  "gap-fill": "Gap Fill",
  "short-interest": "Short Interest",
  "ratings": "Ratings",
  "pd-screener": "P/D Screener",
  "setups-screener": "Setups Screener",
  "universal-screener": "Universal Screener",
  "fundamentals-print": "Fundamental prints",
  "range-bands": "Range Optimizer",
  "harsi-deciles": "HARSI MTF Deciles",
  "auto-trendline": "Fractal Trendline BT",
  "ranking": "Ranking",
  "heatmap-conviction": "Heatmap conviction",
  "val-rerate": "Re-Rate + Residence",
};
export const screenKindLabel = (screenId: string): string => SCREEN_LABEL[screenId] ?? screenId;

export const ALERT_RETENTION_DAYS = 90;
/** ≈ 5 trading days. */
export const DEFAULT_ALERT_COOLDOWN_DAYS = 7;
