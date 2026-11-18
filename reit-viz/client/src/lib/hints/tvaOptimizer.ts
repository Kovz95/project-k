// TVA Optimizer control hints (docs/control-hints-plan.md §1, T4). Keyed by
// data-testid; templated ids (`optimizer-mode-${m}`) are keyed per value.
// Engine facts: lib/tva.ts (indicator), lib/tvaSweep.ts (grid, detectors),
// lib/forwardReturns.ts (hit / composite). TVA has NO Charts renderer.
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["tva-optimizer"],
  name: "TVA Optimizer",
  prefix: ["tva", "optimizer-mode", "eval-firing", "plot-on-charts", "screen-config"],
  files: ["client/src/pages/TVAOptimizer.tsx"],
};

const HIT_RULE =
  "A signal is a hit when the forward return reached the target at ANY bar inside the horizon (peak for longs, trough for shorts), not just at the end.";
const COMPOSITE_RULE =
  "Composite (0–100) = 40 % hit rate (weighted toward 3M / 6M), 25 % average return, 15 % profit factor, 10 % return/risk, 10 % signal-count factor (fewer than 20 signals is penalised, fewer than 3 heavily).";
const DATE_PRESET_NOTE =
  "Presets subtract 252 calendar days per year from today (not trading days), so 1Y spans roughly eight months; type the dates for an exact span.";
const RANK_BY_NOTE =
  "In the current build every option maps to the same weights (getScoreWeights ignores the choice), so switching it changes nothing; the row score is always 0.6 × composite + 0.4 × mean hit rate (as %), on the composite's 0–100 scale.";
const TVA_MATH =
  "os_raw = VWMA(close, length) − SMA(close, length); os = EMA(os_raw, smo); σ = rolling std of os_raw over length; bull pressure = EMA(os_raw + mult·σ, smo), bear pressure = EMA(os_raw − mult·σ, smo).";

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

const SIGNAL_TYPE = {
  regime: {
    does: "Long when the smoothed oscillator os crosses above 0 (VWMA above SMA: volume-weighted price leading), short when it crosses below 0.",
    read: "The live Sig column (BULL / BEAR) is the sign of os for the best config.",
  },
  threshold_cross: {
    does: "Long when bull pressure crosses above k × |upper envelope|; short when bear pressure crosses above k × |lower envelope|.",
    note: "As coded the short test compares the (normally negative) bear pressure with a positive level, so shorts fire only in strongly bullish stretches — treat short results of this type with suspicion.",
  },
  divergence: {
    does: "Long when bull pressure crosses above bear pressure, short when it crosses below.",
    note: "bull − bear = EMA(2·mult·σ) is never negative, so this type can fire a long once at warm-up and practically never a short; expect few or no rows from it.",
  },
};

export const TVA_HINTS: HintCatalog = {
  // ── Header ────────────────────────────────────────────────────────────────
  "tva-view-optimize": { does: "Show the grid search: sweep length × smo × mult (× threshold) for the ticked signal types and rank names by their best config." },
  "tva-view-evaluate": { does: "Show the single-setup tester: score ONE exact TVA configuration on one ticker or pair, with a full forward-return table and hit conditions." },

  // ── Evaluate tab ──────────────────────────────────────────────────────────
  "tva-eval-mode-single": { does: "Evaluate on one ticker (or a basket from the pill) with the chosen input series." },
  "tva-eval-mode-pair": { does: "Evaluate on the A/B price ratio of two tickers (volume comes from leg A).", note: "Pairs always run on daily bars." },
  "tva-eval-side-long": { does: "Score only the long signals: a hit is a rise of at least the target within the horizon." },
  "tva-eval-side-short": { does: "Score only the short signals: a hit is a fall of at least the target within the horizon." },
  "tva-eval-signal-regime": SIGNAL_TYPE.regime,
  "tva-eval-signal-threshold_cross": SIGNAL_TYPE.threshold_cross,
  "tva-eval-signal-divergence": SIGNAL_TYPE.divergence,
  "tva-eval-length": { does: "Lookback in bars for the VWMA, the SMA and the rolling σ of the raw oscillator.", read: TVA_MATH, note: "Grid values 10, 15, 20, 30, 50; default 20." },
  "tva-eval-smo": { does: "EMA period that smooths the raw oscillator into os and the envelopes into bull / bear pressure.", note: "Grid values 3, 5, 10; default 5." },
  "tva-eval-mult": { does: "Envelope width in σ: upper = os_raw + mult·σ, lower = os_raw − mult·σ.", note: "Grid values 3, 5, 7, 10; default 5." },
  "tva-eval-threshold": { does: "k for Threshold Cross: the pressure must cross k × |envelope| to fire.", note: "Grid values 0.3, 0.5, 0.7, 0.9; default 0.5. Only Threshold Cross uses it." },
  "tva-eval-target": {
    does: "Favourable move that makes a signal a hit (reached at any bar inside the horizon).",
    note: "Shared with the Optimize tab's Target Return: changing it here changes the next sweep too.",
  },
  "tva-eval-hold": {
    does: "Cooldown in bars: a signal within this many bars of the previous accepted signal is skipped.",
    note: "0 = keep every signal. Evaluate only — the grid sweep does not apply a cooldown.",
  },
  "tva-eval-date-preset": {
    does: "Set the history window to a trailing span ending today (All = whole stored history, YTD = since 1 January). The same range drives the Optimize sweep.",
    note: DATE_PRESET_NOTE,
  },
  "tva-eval-date-start": { does: "First date of the history used for signals and forward returns; typing a date switches the preset to custom." },
  "tva-eval-date-end": { does: "Last date of the history used; forward returns past this date are not measured." },
  "tva-eval-run": {
    does: "Compute TVA with these exact parameters on the selected ticker or pair, find the chosen side's signals, and measure their 1W–6M forward returns (3M is the headline horizon).",
    read: "Fills the result panel below and, with 10+ signals, the Hit Conditions profile. An amber note explains an empty result (no volume, too little history).",
    note: "TVA needs daily volume: workbook 'Volume (shares)' first, Yahoo volumes as fallback.",
  },
  "plot-on-charts-eval": PLOT_EVAL_HINT,

  // ── Optimize controls ─────────────────────────────────────────────────────
  ...MODE_HINTS,
  "tva-basket-mode-stocks": { does: "Sweep each basket constituent on its own; one result row per name." },
  "tva-basket-mode-combined": {
    does: "Blend the constituents into one synthetic OHLCV series with the basket's weighting scheme and sweep it as a single name.",
    note: "Combined series cannot be plotted on Charts.",
  },
  "tva-date-preset": {
    does: "Set the history window to a trailing span ending today (All = whole stored history, YTD = since 1 January). Shared with the Evaluate tab.",
    note: DATE_PRESET_NOTE,
  },
  "tva-date-start": { does: "First date of the history used for signals and forward returns; typing a date switches the preset to custom." },
  "tva-date-end": { does: "Last date of the history used; forward returns past this date are not measured." },
  "tva-target": {
    does: "Favourable move, as a fraction of entry price, that makes a signal a hit.",
    read: HIT_RULE,
    note: "Shared with Evaluate's Target %. TVA has no band mode.",
  },
  "tva-signal-regime": { does: SIGNAL_TYPE.regime.does, read: "Ticked = its 60 configs (length × smo × mult) are swept; untick to drop them.", note: SIGNAL_TYPE.regime.read },
  "tva-signal-threshold": { does: SIGNAL_TYPE.threshold_cross.does, read: "Ticked = its 240 configs (length × smo × mult × k) are swept.", note: SIGNAL_TYPE.threshold_cross.note },
  "tva-signal-divergence": { does: SIGNAL_TYPE.divergence.does, read: "Ticked = its 60 configs are swept.", note: SIGNAL_TYPE.divergence.note },
  "tva-run": {
    does: "Load every name in scope (prices + volume), sweep the fixed grid for the ticked signal types in Web Workers, and keep each name's top 6 configs ranked by composite.",
    read: "A direction needs at least 5 signals to count. Names without volume or with fewer than 252 daily (52 weekly) bars are listed under Skipped.",
    note: "Disabled until the mode has a valid target (ticker, two different pair legs, or a non-empty universe).",
  },
  "tva-cancel": { does: "Stop the sweep after the names already dispatched finish; completed rows stay." },
  "tva-export-csv": {
    does: "Download the rows currently shown as CSV: live os / pressures / signal, best config and direction, score, and per-horizon hit %, average return and profit factor of the best config.",
  },

  // ── Results bar ───────────────────────────────────────────────────────────
  "tva-filter-text": { does: "Keep only rows whose ticker or company name contains this text (case-insensitive)." },
  "tva-sort": {
    does: "Order the rows: best score (highest first), ticker A→Z, or the live signal (BEAR / BULL / —).",
  },
  "tva-rank-by": { does: "Intended to choose which statistic picks each name's best config and orders the rows.", note: RANK_BY_NOTE },
  "eval-firing-filter": FIRING_FILTER_HINT,
  "eval-firing-bars": FIRING_BARS_HINT,
  "screen-config-label": SCREEN_LABEL_HINT,

  // ── Rows ──────────────────────────────────────────────────────────────────
  "tva-row": {
    does: "Expand this name to see its top 6 configs with per-direction signal counts, score and 1W–6M hit % / returns.",
    read: "Sig = sign of os for the best config on the latest bar; Dir = the better-scoring side of the best config; Score = 0.6 × composite + 0.4 × mean hit rate (as %), on the composite's 0–100 scale.",
  },
  "plot-on-charts-row": PLOT_ROW_HINT,
  "screen-config-row": SCREEN_ROW_HINT,
  "tva-hc": {
    does: "Open the Hit Conditions profile for this config and direction: what other indicators looked like on the bars that went on to hit versus the bars that missed.",
    note: "Needs at least 10 signals and the name's price context from this run (not available after a reload).",
  },
};

export const TVA_EXPLAINERS: ExplainerCatalog = {
  "tva-signal": {
    title: "TVA signal types",
    intro: TVA_MATH + " Every type fires on the bar its condition first becomes true; forward returns are measured from that bar's close.",
    rows: [
      { label: "Regime", does: "os crosses 0: up = long, down = short.", reads: "Volume-weighted price overtaking plain price." },
      { label: "Threshold", does: "Bull pressure crosses above k·|upper envelope| = long; bear pressure crosses above k·|lower envelope| = short.", reads: "Longs behave as expected; the short test is asymmetric as coded (see hint)." },
      { label: "Divergence", does: "bull pressure − bear pressure crosses 0.", reads: "Mathematically ≥ 0, so it almost never fires." },
    ],
    finding: COMPOSITE_RULE + " " + HIT_RULE,
    more: "lib/tva.ts, lib/tvaSweep.ts",
  },
};

registerHints(TVA_HINTS, TVA_EXPLAINERS, HINT_PAGE);
