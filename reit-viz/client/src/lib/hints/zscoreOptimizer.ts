// Z-Score Optimizer control hints (docs/control-hints-plan.md, T4 optimizer family).
// Keyed by data-testid; shared text from ./optimizerCommon. Engine facts:
// lib/zscoreSweep.ts (CANDIDATE_WINDOWS, transforms, analyzeWindow), lib/zscoreEngine.ts
// (metricSign: yield-type metrics are sign-flipped so LOW always means cheap),
// lib/forwardReturns.ts (hit / composite). Unlike the other optimizers, this page's
// RANK BY really is honoured (its own scoreSignalStat).
import { CANDIDATE_WINDOWS, CANDIDATE_D } from "@/lib/zscoreSweep";
import { registerHints, type ExplainerCatalog, type Hint, type HintCatalog, type HintPageSpec } from "./types";
import * as C from "./optimizerCommon";

export const HINT_PAGE: HintPageSpec = {
  routes: ["z-optimizer"],
  name: "Z-Score Optimizer",
  prefix: ["z", "zscore-basket-mode", "optimizer", "export-csv", "plot-on-charts", "screen-config-row", "eval-firing", "eval-screen-run"],
  files: ["client/src/pages/ZScoreOptimizer.tsx"],
  // z-*-date-start / -end sit on the shared DateInput; optimizer-metric is the shared MetricPicker (T5).
  exempt: ["z-date-start", "z-date-end", "z-eval-date-start", "z-eval-date-end", "optimizer-metric"],
};

const SIGN_NOTE = "Yield-type metrics (FFO / AFFO yield, dividend yield, implied cap rate, short interest) are sign-flipped before standardising, so a LOW score always means cheap / depressed and a HIGH score rich / stretched.";
const SIGNALS =
  "Breakout: buy when the score crosses DOWN through Buy σ (entering the cheap extreme), sell when it crosses UP through Sell σ (entering the rich extreme). Reversion: buy when it crosses back UP through Buy σ (leaving the cheap extreme), sell when it crosses back DOWN through Sell σ.";
const WINDOWS = `Windows: ${CANDIDATE_WINDOWS.join(" / ")} bars (21 bars ≈ 1 month on daily data).`;

/** Heatmap header title (sortable th without a testid). */
export const Z_COL: Record<string, Hint> = {
  heatTicker: { does: "The name. Click the header to sort the heatmap rows alphabetically (click again to reverse)." },
};

export const Z_HINTS: HintCatalog = {
  // ── Header ────────────────────────────────────────────────────────────────
  "z-view-optimize": {
    does: "Switch to the window sweep: standardise the metric over every candidate window and rank the windows (and names) by how reliable their extreme-crossing signals were.",
  },
  "z-view-evaluate": C.VIEW_EVALUATE,

  // ── Evaluate view ─────────────────────────────────────────────────────────
  "z-eval-mode-single": C.EVAL_MODE_SINGLE,
  "z-eval-mode-pair": C.EVAL_MODE_PAIR,
  "z-eval-side-long": C.EVAL_SIDE_LONG,
  "z-eval-side-short": C.EVAL_SIDE_SHORT,
  "z-eval-signal-type-breakout": { does: "Evaluate the ENTERING crossings: Long = score crossing down through −σ (becoming cheap), Short = crossing up through +σ (becoming rich).", read: SIGN_NOTE },
  "z-eval-signal-type-reversion": { does: "Evaluate the LEAVING crossings: Long = score crossing back up through −σ, Short = crossing back down through +σ.", read: SIGN_NOTE },
  "z-eval-signal-type-both": { does: "Evaluate entering and leaving crossings together as one signal set." },
  "z-eval-window": {
    does: "Rolling window the metric is standardised over, in bars of the run frequency (calendar equivalent in brackets).",
    read: WINDOWS + " Short windows react fast and fire often; long windows define 'extreme' against years of history.",
  },
  "z-eval-threshold": { does: "The ±σ level the standardised score must cross (0.5 steps): Long uses −threshold, Short uses +threshold." },
  "z-eval-target": C.EVAL_TARGET,
  "z-eval-hold": C.EVAL_HOLD,
  "z-eval-date-preset": C.DATE_PRESET,
  "z-eval-run": C.EVAL_RUN,
  "eval-firing-filter": C.FIRING_FILTER,
  "eval-firing-n": C.FIRING_N,
  "plot-on-charts-eval": C.PLOT_EVAL,
  "eval-screen-run": C.EVAL_SCREEN_RUN,
  "plot-on-charts-screen": C.PLOT_SCREEN,

  // ── Optimize: metric / transform ──────────────────────────────────────────
  "optimizer-transform": {
    does: "How the metric is turned into a ±σ-style score before the threshold crossings: a plain rolling z-score, a robust or bounded standardiser, or a pre-transform (fractional differencing, detrending) followed by a z-score.",
    read: "Open the '?' for each option's formula and what ±2 means on it.",
    note: SIGN_NOTE,
  },
  "optimizer-fracdiff-d": {
    does: `Fractional-differencing order d used by Evaluate, Screen and the Charts hand-off (${CANDIDATE_D.join(" / ")}); the Optimize sweep tries every d and reports the best per name (shown as d=… beside the best window).`,
    read: "d = 0 keeps the level (full memory), d = 1 is a plain difference (no memory); 0.3–0.5 keeps long memory while making the series stationary enough to z-score.",
  },
  "optimizer-mode-single": C.MODE_SINGLE,
  // Shared testid (MA Cross, ROC, Momentum) → shared text registered; Z_MODE_UNIVERSE goes inline.
  "optimizer-mode-universe": C.MODE_UNIVERSE,
  "optimizer-mode-pair": C.MODE_PAIR,
  "optimizer-mode-pairCombo": C.MODE_PAIRCOMBO,
  "optimizer-mode-basket": C.MODE_BASKET,
  "zscore-basket-mode-stocks": C.BASKET_MODE_STOCKS,
  "zscore-basket-mode-combined": C.BASKET_MODE_COMBINED,
  "z-date-preset": C.DATE_PRESET,

  // ── Optimize: thresholds & signal ─────────────────────────────────────────
  "optimizer-buy-threshold": {
    does: "Buy σ: the score level the buy signals are defined on (normally negative, e.g. −2 = two standard deviations cheap). Breakout buys cross down through it, reversion buys cross back up through it.",
    read: SIGN_NOTE,
  },
  "optimizer-sell-threshold": {
    does: "Sell σ: the score level the sell signals are defined on (normally positive, e.g. +2 = two standard deviations rich). Breakout sells cross up through it, reversion sells cross back down through it.",
  },
  "z-signal-type-breakout": { does: "Score the ENTERING crossings: the score pushing out through Buy σ (buy) or Sell σ (sell).", read: SIGNALS },
  "z-signal-type-reversion": { does: "Score the LEAVING crossings: the score coming back inside through Buy σ (buy) or Sell σ (sell).", read: SIGNALS },
  "z-signal-type-both": {
    does: "Score breakout and reversion separately and show both (BRK / REV rows per window); the window's composite averages every direction that produced signals.",
  },
  "z-return-mode-threshold": C.RETURN_MODE_THRESHOLD,
  "z-return-mode-band": C.RETURN_MODE_BAND,
  "z-target": C.TARGET_SELECT,
  "z-band": C.BAND_SELECT,
  "z-band-min": C.BAND_MIN,
  "z-band-max": C.BAND_MAX,
  "optimizer-cancel": C.CANCEL,
  "optimizer-run": {
    does: "For every name in scope and every candidate window (and every d for Frac-Diff): standardise the metric, collect the Buy σ / Sell σ crossings of the chosen signal type, measure their forward price returns, and pick the window with the best composite.",
    read: WINDOWS + " Window composite = mean of the buy-side and sell-side composite scores over the directions that fired. " + C.COMPOSITE_DEF,
    note: "Forward returns are always on PRICE even when the metric is a multiple or a yield.",
  },

  // ── Results ───────────────────────────────────────────────────────────────
  "z-rank-by": {
    does: "Which statistic picks a name's best window: the composite score, the signal count, or one metric (hit / band hit / avg return / PF / return-risk / win rate) at one horizon.",
    read: "Changing it re-ranks the windows and moves the ★ in each name's window table; the heatmap and the Best column follow.",
    note: "Unlike the other optimizers this page honours the choice (its own scoreSignalStat).",
  },
  "z-sort-score": { does: "Order the names by their best window's composite score, highest first." },
  "z-sort-ticker": { does: "Order the names alphabetically." },
  "export-csv": C.EXPORT_CSV,
  "z-expand": { does: "Expand or collapse this name's window table: every window's buy / sell signal counts, hit rates, averages and PF, best window starred." },
  "plot-on-charts-row": C.PLOT_ROW,
  "screen-config-row": C.SCREEN_ROW,
  "z-hit-conditions": {
    does: "Open the Hit Conditions panel for this direction's signals at the best window: how other indicators differed at hit bars vs miss bars.",
    note: "One button per direction with at least 10 signals (Buy / Sell × BRK / REV).",
  },
};

// Page-specific text for testids shared with the other optimizers (passed inline as `hint=`).
export const Z_PLOT_ROW: Hint = {
  does: "Open Charts in the research view on this name with the best window's transform drawn as an indicator on PRICE and the window's signal dates as markers.",
  note: "Charts computes the transform on price, not on the workbook metric; disabled for combined baskets.",
};
export const Z_EXPORT_CSV: Hint = {
  does: "Download the per-name results as CSV: best window (and d), composite score, and each window's buy / sell signal counts, hit rates and averages.",
};
export const Z_MODE_UNIVERSE: Hint = {
  does: "Run the sweep on every ticker in the universe (optionally narrowed by the classification filter) and show the composite-score heatmap: one row per name, one column per window.",
  note: C.MODE_UNIVERSE.note,
};

export const Z_EXPLAINERS: ExplainerCatalog = {
  "optimizer-transform": {
    title: "Standardisers and pre-transforms",
    intro: "All produce a score on a ±σ-like axis so the same Buy σ / Sell σ thresholds apply. 'Centered' options map the window's range or ranks so that ±2 is the edge of the window.",
    rows: [
      { label: "Z-Score", does: "(x − rolling mean) ÷ rolling std over the window.", reads: "Classic; a single spike inflates the std." },
      { label: "Robust-Z (MAD)", does: "(x − rolling median) ÷ (1.4826 × median absolute deviation).", reads: "Outliers barely move it." },
      { label: "Min-Max", does: "Position of x inside the window's [min, max], mapped so min = −2 and max = +2.", reads: "±2 = at the window's extreme." },
      { label: "Percentile", does: "Rolling percentile rank of x in the window, mapped (pct − 50) ÷ 25.", reads: "Rank position; immune to the range stretching." },
      { label: "Pctile Spread", does: "Position inside the window's [P20, P80] band, clipped, mapped to ±2.", reads: "Min-Max with the tails winsorised." },
      { label: "Winsorized-Z", does: "Z-score after clipping the window to its 5th–95th percentiles.", reads: "Z with tamed tails." },
      { label: "IQR Position", does: "((x − Q1) ÷ IQR × 100 − 50) ÷ 100, so the Tukey fences Q1 − 1.5·IQR / Q3 + 1.5·IQR sit at ±2.", reads: "±2 = a Tukey outlier." },
      { label: "Rank RoC", does: "10-bar change of the rolling percentile rank, ÷ 25.", reads: "±2 = the rank moved 50 points in 10 bars: momentum of the rank." },
      { label: "Pctile Dispersion → Z", does: "Z-score of the window's (P90 − P10) ÷ median — a volatility measure standardised on its own history.", reads: "+ = unusually wide range, − = compression." },
      { label: "Frac-Diff → Z", does: "Fractionally difference the series with order d, then rolling z-score.", reads: "Stationary but still remembers the level." },
      { label: "Detrend → Z", does: "Residual from a rolling log-linear fit (as % deviation), then rolling z-score.", reads: "Distance from the local trend line." },
    ],
    finding: SIGN_NOTE + " Charts draws the price-based equivalents (registry ids zscore, robustz, minmax, pctrank, winsorz, iqrpos, rankroc, pctldisp, fracdiff, regresid).",
    more: "lib/zscoreSweep.ts",
  },
  "z-eval-signal-type": {
    title: "Breakout vs reversion",
    intro: SIGN_NOTE,
    rows: [
      { label: "Breakout", does: "Long when the score crosses down through −σ (entering cheap); Short when it crosses up through +σ (entering rich).", reads: "Catch the extreme as it forms; more signals, earlier." },
      { label: "Reversion", does: "Long when the score crosses back up through −σ; Short when it crosses back down through +σ.", reads: "Wait for the extreme to start unwinding." },
      { label: "Both", does: "Both sets scored and shown separately (BRK / REV rows in the window table).", reads: "Compare which side of the extreme pays on this name." },
    ],
    finding: "Hit = the forward PRICE path reached the target inside the horizon, whatever metric the score came from.",
  },
};

registerHints(Z_HINTS, Z_EXPLAINERS, HINT_PAGE);
