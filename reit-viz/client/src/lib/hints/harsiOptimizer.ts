// HARSI Optimizer control hints (docs/control-hints-plan.md §1, T4). Keyed by
// data-testid; templated ids (`optimizer-mode-${m}`, `harsi-signal-${k}`) per value,
// column headers (`harsi-col-hit-${h}`) by base. Engine facts: lib/harsi.ts
// (indicator), lib/harsiEngine.ts (detectors), workers/harsiOptimizer.worker.ts
// (grid sweep), lib/forwardReturns.ts (hit / composite). HARSI has NO Charts renderer.
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["harsi-optimizer"],
  name: "HARSI Optimizer",
  prefix: ["harsi", "optimizer-mode", "eval-firing", "plot-on-charts", "screen-config"],
  files: ["client/src/pages/HarsiOptimizer.tsx"],
};

const HIT_RULE =
  "Threshold: a signal is a hit when the forward return reached the target at ANY bar inside the horizon (peak for longs, trough for shorts), not just at the end. Band: a hit when the path entered the min–max band.";
const COMPOSITE_RULE =
  "Composite (0–100) = 40 % hit rate (weighted toward 3M / 6M), 25 % average return, 15 % profit factor, 10 % return/risk, 10 % signal-count factor (fewer than 20 signals is penalised, fewer than 3 heavily).";
const DATE_PRESET_NOTE =
  "Presets subtract 252 calendar days per year from today (not trading days), so 1Y spans roughly eight months; type the dates for an exact span.";
const RANK_BY_NOTE =
  "In the current build every option maps to the same weights (getScoreWeights ignores the choice), so switching it changes nothing; the row score is always 0.6 × composite + 0.4 × mean hit rate (as %), on the composite's 0–100 scale.";
const SCALE =
  "Everything is centred at 0: the RSI of the Heikin-Ashi close is rescaled to ±Stoch fit ((RSI − 50) × fit / 50) and the HA stochastic %K / %D run from −50 to +50, so OB thresholds are positive and OS thresholds negative (with fit 80, OB 20 ≈ RSI 62.5 and OS −20 ≈ RSI 37.5).";

const PLOT_ROW_HINT = {
  does: "Open this name on Charts as a temporary research view with the row's best-config indicator and, when a Screen run computed them, its dated entries. Charts shows a 'Back to Research' link.",
  note: "HARSI and TVA have no Charts renderer: there the button needs a Screen run (or Evaluate) first and plots the dated entries only. Combined baskets have no chartable series.",
};
const PLOT_EVAL_HINT = {
  does: "Open the Evaluate ticker on Charts with this setup's indicator and the evaluated entries as dated markers.",
  note: "Disabled until Evaluate has been re-run after any input change, and for combined baskets (no chartable series). HARSI and TVA plot the entries only.",
};
const SCREEN_ROW_HINT = {
  does: "Copy this row's best config into the Evaluate inputs and re-run the current scope with ONLY that config, recording when each name last fired it.",
  read: "The firing filter switches to 'Fired within N bars' and an 'Alert me' button appears so the screen can run nightly.",
  note: "A Screen run does not overwrite the saved full sweep; the next normal Run clears it.",
};
const SCREEN_LABEL_HINT = { does: "The one config the last Screen run tested on every name; the firing filter and Alert me refer to it." };
const FIRING_FILTER_HINT = {
  does: "Keep only names that fired the screened config on the latest bar, or within the last N bars.",
  read: "Needs a Screen run for exact-config firing dates; without one the page falls back to its live-signal column (today only), and names with no data at all are hidden.",
};
const FIRING_BARS_HINT = { does: "N for 'Fired within N bars': the most recent bar counts as 0.", note: "Clamped to 0–252." };

const MODE_HINTS: HintCatalog = {
  "optimizer-mode-single": { does: "Sweep one ticker (or the basket pill's synthetic series) on the chosen input series." },
  "optimizer-mode-universe": { does: "Sweep every ticker that passes the universe source and classification filters; one result row per name." },
  "optimizer-mode-pair": {
    does: "Sweep the A/B price ratio of two tickers as if it were one instrument.",
    note: "Pair modes run on daily bars; the frequency picker narrows or hides accordingly.",
  },
  "optimizer-mode-pairCombo": { does: "Sweep every pair in the leg set; each A/B ratio becomes one row." },
  "optimizer-mode-basket": { does: "Sweep a basket: each constituent on its own, or one combined series, per Basket Run Mode." },
};

const KIND = {
  rsi_threshold: {
    does: "Long when the centred HA-RSI crosses up through the OS threshold (negative), short when it crosses down through the OB threshold (positive).",
    read: "Grid axes: candle length × RSI length × OB × OS.",
  },
  stoch_kd_cross: {
    does: "Long when HA-stochastic %K crosses above %D with both below the OS threshold; short when %K crosses below %D with both above the OB threshold.",
    read: "Grid axes: candle length × RSI length × stoch length × smooth K × smooth D × OB × OS (the largest grid).",
  },
  ha_flip: {
    does: "Signal when the Heikin-Ashi candle colour flips (HA close − HA open changes sign): green = long, red = short, emitted after the confirmation bars.",
    read: "Grid axes: candle length × candle (open) smoothing × confirmation. Thresholds and RSI length are unused.",
  },
  composite: {
    does: "Long when the centred HA-RSI is at or below OS AND %K was below %D within the last L bars; short when RSI is at or above OB AND %K was above %D within L bars. Emits once per state change.",
    read: "Grid axes: the Stoch K-D Cross axes plus lookback L.",
  },
};

export const HARSI_HINTS: HintCatalog = {
  // ── Header ────────────────────────────────────────────────────────────────
  "harsi-view-optimize": { does: "Show the grid search: sweep candle / RSI / stochastic lengths and thresholds for one signal kind and rank names by their best config." },
  "harsi-view-evaluate": { does: "Show the single-setup tester: score ONE exact HARSI configuration on one ticker or pair, with a full forward-return table and hit conditions." },
  "harsi-view-deciles": {
    does: "Weekly × daily HARSI RSI deciles: for every name and day, the weekly RSI (last completed week, no lookahead) and the daily RSI bucketed into deciles, then the forward return over 1W–6M — a 10 × 10 heatmap per horizon.",
    read: "Two grids side by side: deciles of each stock's own history, and fixed RSI levels (0–10 … 90–100). 'Today' shows which cell every name sits in now; click a cell for its dates and names. Runs on the app's selected universe and this page's date range.",
  },
  "harsi-date-preset": {
    does: "Set the history window both tabs run on to a trailing span ending today (All = the whole stored history, YTD = since 1 January).",
    note: DATE_PRESET_NOTE,
  },
  "harsi-date-start": { does: "First date of the history used for signals and forward returns; typing a date switches the preset to custom." },
  "harsi-date-end": { does: "Last date of the history used; forward returns past this date are not measured." },

  // ── Evaluate tab ──────────────────────────────────────────────────────────
  "harsi-eval-mode-single": { does: "Evaluate on one ticker (or a basket from the pill) with the chosen input series." },
  "harsi-eval-mode-pair": { does: "Evaluate on the A/B price ratio of two tickers (HA candles built from the ratio).", note: "Pairs always run on daily bars." },
  "harsi-eval-side-long": { does: "Score only the long (buy) signals: a hit is a rise of at least the target within the horizon." },
  "harsi-eval-side-short": { does: "Score only the short (sell) signals: a hit is a fall of at least the target within the horizon." },
  "harsi-eval-kind-rsi_threshold": KIND.rsi_threshold,
  "harsi-eval-kind-stoch_kd_cross": KIND.stoch_kd_cross,
  "harsi-eval-kind-ha_flip": KIND.ha_flip,
  "harsi-eval-kind-composite": KIND.composite,
  "harsi-eval-candle-len": { does: "Heikin-Ashi candle length: the lookback the HA stochastic's highest high / lowest low are taken over.", note: "2–50; default 14. Warm-up = max(candle, RSI, stoch length) + 30 bars." },
  "harsi-eval-rsi-len": { does: "RSI lookback in bars, computed on the (smoothed) HA close and rescaled to ±Stoch fit.", note: "2–50; default 14. Not used by HA Color Flip." },
  "harsi-eval-ob": { does: "Overbought threshold on the centred scale (positive): RSI OB/OS Cross shorts when RSI drops back through it; Stoch / Composite need the stochastic (or RSI) above it to short.", read: SCALE, note: "1–50; default 20." },
  "harsi-eval-os": { does: "Oversold threshold on the centred scale (negative): RSI OB/OS Cross goes long when RSI rises back through it; Stoch / Composite need the stochastic (or RSI) below it to go long.", note: "−50 to −1; default −20." },
  "harsi-eval-stoch-len": { does: "Lookback in bars for the HA stochastic's raw %K (HA close within the highest HA high / lowest HA low).", note: "2–50; default 14." },
  "harsi-eval-smooth-k": { does: "EMA period applied to raw %K.", note: "1–20; default 3." },
  "harsi-eval-smooth-d": { does: "EMA period applied to %K to make %D (the signal line).", note: "1–20; default 3." },
  "harsi-eval-open-smooth": {
    does: "EMA period applied to the Heikin-Ashi open / close / high / low before anything else is computed (1 = raw HA candles).",
    note: "Shared with the Optimize tab's Candle smooth (the HA Color Flip grid sweeps its own values).",
  },
  "harsi-eval-confirm": { does: "Bars of the same colour required after a Heikin-Ashi flip before the signal is emitted; the signal lands on the flip bar + N.", note: "0–10; 0 = signal on the flip bar itself." },
  "harsi-eval-lookback": { does: "Composite lookback L: how many recent bars (including the current one) a %K / %D ordering counts as 'recent'.", note: "1–20; default 5." },
  "harsi-eval-target": {
    does: "Favourable move, in %, that makes a signal a hit (reached at any bar inside the horizon).",
    note: "Shared with the Optimize tab's threshold target: changing it here changes the next sweep too.",
  },
  "harsi-eval-hold": {
    does: "Cooldown in bars: a signal within this many bars of the previous accepted signal is skipped.",
    note: "0 = keep every signal. Shared with the Optimize tab's Min hold.",
  },
  "harsi-eval-run": {
    does: "Compute HARSI with these exact parameters (plus the toolbar's RSI smoothed / Stoch fit) on the selected ticker or pair, find the chosen side's signals, and measure their 1W–6M forward returns (3M is the headline horizon).",
    read: "Fills the result panel below and, with 10+ signals, the Hit Conditions profile.",
  },
  "plot-on-charts-eval": PLOT_EVAL_HINT,

  // ── Optimize toolbar ──────────────────────────────────────────────────────
  ...MODE_HINTS,
  "harsi-basket-mode-stocks": { does: "Sweep each basket constituent on its own; one result row per name." },
  "harsi-basket-mode-combined": {
    does: "Blend the constituents into one synthetic OHLC series with the basket's weighting scheme and sweep it as a single name.",
    note: "Combined series cannot be plotted on Charts.",
  },
  "harsi-refresh": { does: "Re-download this ticker's price record from the server and update the fetched-at time." },
  "harsi-signal-rsi_threshold": KIND.rsi_threshold,
  "harsi-signal-stoch_kd_cross": KIND.stoch_kd_cross,
  "harsi-signal-ha_flip": KIND.ha_flip,
  "harsi-signal-composite": KIND.composite,
  "harsi-grid-quick": { does: "Smallest grid: candle 14, RSI {7, 14}, stoch 14 / 3 / 3, OB {20, 25}, OS {−20, −25}, confirmation {0, 1}, lookback {3, 5}, open smoothing 1–5 — 8 to 16 configs." },
  "harsi-grid-standard": { does: "Candle {10, 14, 21}, RSI {7, 9, 14}, stoch {10, 14, 21} × smooth {3, 5}², OB 15–30, OS −15 to −30, confirmation 0–2, lookback {3, 5, 8}, open smoothing 1–8 — 72 to 5,184 configs by kind." },
  "harsi-grid-deep": {
    does: "Candle 8–28 (7 values), RSI {5, 7, 9, 14}, stoch {10, 14, 21} × smooth {2, 3, 5}², OB 15–30, OS −15 to −30, confirmation 0–2, lookback {3, 5, 8}, open smoothing 1–10 — 210 to 36,288 configs by kind.",
    note: "The default. Composite and Stoch K-D Cross take minutes per name even in Web Workers; the count beside the buttons is per name.",
  },
  "harsi-return-mode": {
    does: "What counts as a hit: Threshold = the forward path reached the target %, Band = the forward path entered a min–max return band.",
    read: HIT_RULE,
    note: "Band mode scores and ranks on the band hit rate; the hit columns switch to it.",
  },
  "harsi-target": { does: "Favourable move that makes a signal a hit, as a fraction of the entry price (5 % default).", read: HIT_RULE },
  "harsi-band": {
    does: "Return band a signal's forward path must enter to count as a band hit (e.g. 3–7 %: moved at least 3 % but was seen inside 7 % at some bar).",
    read: "Bands separate 'moved the right amount' from 'ran away'; the composite then uses the band hit rate.",
  },
  "harsi-min-hold": {
    does: "Cooldown in bars after an accepted signal; later signals inside it are skipped so entries do not overlap.",
    note: "Units are bars at the run frequency despite the 'd' label. 0–60; default 1. Shared with Evaluate's Hold.",
  },
  "harsi-rsi-smoothed": {
    does: "On = Wilder (exponential) RSI; off = simple average of gains and losses.",
    note: "Applies to every config in the sweep and to Evaluate.",
  },
  "harsi-stoch-fit": {
    does: "Scale of the centred RSI: the 0–100 RSI is mapped to −fit … +fit so it overlays the ±50 HA stochastic. It is a scaling percentage, not a length.",
    read: SCALE + " Raising it stretches the RSI, so a fixed OB / OS threshold is crossed at RSI values nearer 50.",
    note: "5–200; default 80. Applies to every config and to Evaluate.",
  },
  "harsi-candle-smooth": {
    does: "EMA period applied to the Heikin-Ashi open / close / high / low before the RSI and stochastic are computed (1 = raw HA candles).",
    note: "1–20; default 1. Used by every kind except HA Color Flip, whose grid sweeps its own smoothing values. Shared with Evaluate's Open Smooth.",
  },
  "harsi-run": {
    does: "Load every name in scope, sweep the selected grid for the selected signal kind in Web Workers, and rank names by their best long or short config.",
    read: "Rows stream in every third name; each keeps its top 24 configs for the expand view.",
    note: "Disabled until the mode has a valid target (ticker, two different pair legs, or a non-empty universe).",
  },
  "harsi-cancel": { does: "Stop the sweep: the worker pool is terminated and completed rows stay." },
  "harsi-export-csv": {
    does: "Download the rows currently shown as CSV: one line per name and side (long, short) with its best config, score, signal count and per-horizon hit %, average return and profit factor.",
  },

  // ── Filter / rank bar ─────────────────────────────────────────────────────
  "harsi-filter-text": { does: "Keep only rows whose ticker or company name contains this text (case-insensitive)." },
  "eval-firing-filter": FIRING_FILTER_HINT,
  "eval-firing-bars": FIRING_BARS_HINT,
  "screen-config-label": SCREEN_LABEL_HINT,
  "harsi-rank-by": { does: "Intended to choose which statistic picks each name's best config and orders the rows.", note: RANK_BY_NOTE },

  // ── Results table headers ─────────────────────────────────────────────────
  "harsi-col-ticker": { does: "The name. Click a row to expand its top configs." },
  "harsi-col-live-signal": { does: "The live state of the best config on the latest bar: '→ Buy' / '→ Sell' when it fired on that bar." },
  "harsi-col-rsi": { does: "HA-RSI now: the latest centred HA-RSI (±Stoch fit scale, 0 = RSI 50)." },
  "harsi-col-k": { does: "HA Stoch %K now: the latest HA stochastic %K (−50 to +50)." },
  "harsi-col-d": { does: "HA Stoch %D now: the latest HA stochastic %D (−50 to +50)." },
  "harsi-col-ha": { does: "HA close now: the latest smoothed Heikin-Ashi close." },
  "harsi-col-score": { does: "The row score of the displayed side: 0.6 × composite + 0.4 × mean hit rate across the six horizons, on the composite's 0–100 scale (70 composite + 60% hit = 66).", read: COMPOSITE_RULE },
  "harsi-col-sigs": { does: "Signals (n): the number of signals the best config produced on that side after the min-hold cooldown.", note: "Fewer than 20 signals lowers the composite; fewer than 10 noticeably." },
  "harsi-col-hit": { does: "The share of the best config's signals that were hits within this horizon.", read: HIT_RULE },
  "harsi-col-avg": { does: "The mean point-to-point return of the best config's signals at this horizon (signed, not direction-adjusted)." },
  "plot-on-charts-row": PLOT_ROW_HINT,
  "screen-config-row": SCREEN_ROW_HINT,
  "harsi-hc": {
    does: "Open the Hit Conditions profile for this config: what other indicators looked like on the bars that went on to hit versus the bars that missed.",
    note: "Needs at least 10 signals and the name's price context from this run (not available after a reload).",
  },
};

export const HARSI_EXPLAINERS: ExplainerCatalog = {
  "harsi-signal": {
    title: "HARSI signal kinds",
    intro: "Heikin-Ashi candles are built from OHLC (HA close = (O+H+L+C)/4, HA open = previous (open+close)/2), optionally EMA-smoothed; the RSI runs on the HA close, the stochastic on the HA candles. " + SCALE,
    rows: [
      { label: "RSI OB/OS Cross", does: KIND.rsi_threshold.does, reads: "Exit-from-extreme timing on the smoothed RSI." },
      { label: "Stoch K-D Cross", does: KIND.stoch_kd_cross.does, reads: "K-D cross that also needs an extreme zone; largest grid." },
      { label: "HA Color Flip", does: KIND.ha_flip.does, reads: "Pure candle-colour trend flips; confirmation delays the entry." },
      { label: "Composite", does: KIND.composite.does, reads: "RSI extreme confirmed by recent stochastic agreement; fewest signals." },
    ],
    finding: COMPOSITE_RULE + " " + HIT_RULE,
    more: "lib/harsi.ts, lib/harsiEngine.ts",
  },
  "harsi-return-mode": {
    title: "Threshold vs Band — what 'hit' means",
    rows: [
      { label: "Threshold", does: "Hit when the forward path reached +target (long) or −target (short) at ANY bar inside the horizon window.", reads: "Did it get there at all?" },
      { label: "Band", does: "Hit when the forward path was seen inside [min, max] (sign-flipped for shorts) at any bar inside the horizon.", reads: "Did it move the right amount without running away?" },
      { label: "Avg / PF columns", does: "Always point-to-point returns at the horizon's end, independent of the mode.", reads: "Size and consistency." },
    ],
    finding: COMPOSITE_RULE + " Band mode feeds the band hit rate into the composite in place of the threshold hit rate.",
  },
};

registerHints(HARSI_HINTS, HARSI_EXPLAINERS, HINT_PAGE);
