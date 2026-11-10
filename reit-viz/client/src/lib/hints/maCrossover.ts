// MA Crossover Optimizer control hints (docs/control-hints-plan.md, T4 optimizer family).
// Keyed by data-testid. Shared optimizer text comes from ./optimizerCommon and is spread
// under this page's own keys; generic testids this page shares with other optimizers
// (optimizer-mode-*, return-basis-*, sort-header-*, plot-on-charts-*, …) carry the SAME
// text on every page because the hint registry is one global map.
// Engine facts: lib/maSweep.ts (grids, signal defs, MA math), lib/maCrossEngine.ts
// (current-signal freshness windows), lib/forwardReturns.ts (hit / composite).
import { MA_TYPES, FAST_PERIODS, SLOW_PERIODS, FAMILY_DESCRIPTIONS } from "@/lib/maSweep";
import { registerHints, type ExplainerCatalog, type Hint, type HintCatalog, type HintPageSpec } from "./types";
import * as C from "./optimizerCommon";

export const HINT_PAGE: HintPageSpec = {
  routes: ["ma-crossover"],
  name: "MA Crossover Optimizer",
  prefix: [
    "ma", "frama", "sort", "t3-vf", "alma", "signal-type", "signal-family", "return-basis", "peer-level",
    "indicator-source", "slope-lookback", "optimizer-ma-scope", "optimizer-mode", "min-hold", "grid-search-btn",
    "grid-row", "apply-top-long", "apply-top-short", "input-results-filter", "button-clear-results-filter",
    "export-csv", "plot-on-charts", "screen-config-row", "eval-frequency", "eval-firing-filter",
  ],
  files: ["client/src/pages/MACrossoverOptimizer.tsx"],
  // ma-date-start / ma-date-end sit on the shared DateInput (T5); ma-eval-basket /
  // ma-basket are BasketPicker testIdPrefix props (T5).
  exempt: ["ma-date-start", "ma-date-end"],
};

/** Also reused by the Dual MA catalog's Bias MA explainer. */
export const MA_TYPE_ROWS: Array<{ label: string; does: string; reads: string }> = [
  { label: "SMA", does: "Equal-weight mean of the last N closes.", reads: "Smoothest, laggiest; the reference." },
  { label: "EMA", does: "Exponential weights, α = 2/(N+1); every past bar counts, recent ones most.", reads: "Faster than SMA, still smooth." },
  { label: "HMA", does: "Hull: WMA of (2·WMA(N/2) − WMA(N)) over √N.", reads: "Very fast with little overshoot; more whipsaws." },
  { label: "WMA", does: "Linear weights N…1 over the last N bars.", reads: "Between SMA and EMA." },
  { label: "DEMA", does: "2·EMA − EMA(EMA).", reads: "Lag-compensated EMA; can overshoot turns." },
  { label: "TEMA", does: "3·EMA − 3·EMA² + EMA³.", reads: "Even less lag than DEMA, more overshoot." },
  { label: "KAMA", does: "Kaufman adaptive: speed set by the efficiency ratio (net move ÷ path length).", reads: "Hugs trends, flattens in chop." },
  { label: "FRAMA", does: "Fractal adaptive: EMA whose α follows the fractal dimension; FC / SC set the fast and slow limits.", reads: "Flat in noise, fast in trends." },
  { label: "T3", does: "Tillson: six-fold EMA blend, volume factor VF sets responsiveness.", reads: "Smooth with modest lag; VF 0.7 default." },
  { label: "ALMA", does: "Arnaud Legoux: Gaussian-weighted window, offset sets the peak position, sigma the width.", reads: "Tunable lag vs smoothness." },
  { label: "LSMA", does: "Least-squares (linear regression) end-point over N bars.", reads: "Tracks the trend line, overshoots reversals." },
  { label: "SLSMA", does: "Smoothed LSMA: LSMA of an LSMA (needs 2× the burn-in).", reads: "LSMA with the noise taken out." },
];

const FRAMA_FC: Hint = {
  does: "FRAMA fast constant (Pine FC): the shortest EMA length the adaptive average may speed up to when the market trends. Default 1.",
  read: "Lower = snaps to trends faster. Applies wherever a FRAMA is computed in this view.",
};
const FRAMA_SC: Hint = {
  does: "FRAMA slow constant (Pine SC): the longest EMA length the adaptive average may slow down to in choppy markets. Default 198.",
  read: "Higher = flatter in noise.",
};
const T3_VF: Hint = {
  does: "T3 volume factor, 0–1 (Tillson default 0.7): how much of each EMA stage's overshoot is fed forward.",
  read: "Higher = more responsive (DEMA-like), lower = smoother (EMA-like).",
};
const ALMA_OFFSET: Hint = {
  does: "ALMA offset, 0–1 (TradingView default 0.85): where the Gaussian weight peak sits in the window; 1 = on the latest bar.",
  read: "Higher = more responsive to recent prices, lower = smoother.",
};
const ALMA_SIGMA: Hint = {
  does: "ALMA sigma (TradingView default 6): width of the Gaussian weight curve.",
  read: "Larger = wider and smoother, smaller = tighter and sharper.",
};

const EVAL_FREQ_NOTE = "Forward-return horizons stay in BAR units of the chosen frequency, so 1M on weekly bars is 21 weeks.";

/** Combo leg controls use `data-testid={tid("kind")}` (a helper call the static test
 *  cannot read), so they are hinted inline with these constants rather than catalog keys. */
export const MA_LEG_TEXT: Record<string, Hint> = {
  kind: {
    does: "What this leg tests: Px vs MA = price above / below one moving average; MA vs MA = a fast MA above / below a slow MA.",
    read: "Combo Bull fires on the bar both legs become true together; Combo Bear when either leg drops.",
  },
  polarity: { does: "The leg's required state: above or below. For Px vs MA it is price vs the MA; for MA vs MA it is the fast MA vs the slow MA." },
  maType: { does: "Moving-average type of the leg (the fast MA for MA vs MA).", read: "The 12 types are compared in the MA Scope '?' explainer." },
  fast: { does: "Period of the leg's MA (the fast MA for MA vs MA), in bars of the run frequency; 2–400." },
  slowMaType: { does: "Type of the slow MA in an MA vs MA leg — it may differ from the fast type." },
  slow: { does: "Period of the slow MA in an MA vs MA leg, in bars; 2–400." },
};

export const MA_GRID_SEARCH_HINT: Hint = {
  does: "Brute-force every combo per name — 12 Leg A MA types × 4 Px periods (20 / 50 / 100 / 200) × 12 × 12 Leg B fast / slow types × 9 fast / slow pairs = 62 208 combos — score each for bull and bear, and keep the top 25 per side.",
  read: "Use it to discover the best combo per name; use Test Combo to backtest ONE chosen combo across every name. Apply Top Long / Short copies a winner into the Leg A / Leg B boxes.",
  note: "Minutes per name on a cold cache; runs in Web Workers so the tab stays usable.",
};

/** MA Cross reads the LAST run's current signal, so its firing filter has state semantics
 *  the other optimizers lack (they date each signal). Inline on the select. */
export const MA_FIRING_FILTER_HINT: Hint = {
  does: "Narrow the screened names: all = every name of the last run; firing now = the config crossed within the engine window (63 bars for an MA cross, 21 for price × MA, combo flips); in direction (state) = currently on the config's side, whenever it crossed.",
  note: "Slope / indicator families report the current sign only, so for them 'firing now' = 'in direction'.",
};

export const MA_HINTS: HintCatalog = {
  // ── Header ────────────────────────────────────────────────────────────────
  "ma-view-optimize": C.VIEW_OPTIMIZE,
  "ma-view-evaluate": C.VIEW_EVALUATE,
  "ma-refresh": C.REFRESH,

  // ── Evaluate view ─────────────────────────────────────────────────────────
  "ma-eval-mode-single": C.EVAL_MODE_SINGLE,
  "ma-eval-mode-pair": C.EVAL_MODE_PAIR,
  "ma-eval-mode-basket": C.EVAL_MODE_BASKET,
  "ma-eval-basket-mode-stocks": C.EVAL_BASKET_MODE_STOCKS,
  "ma-eval-basket-mode-combined": C.EVAL_BASKET_MODE_COMBINED,
  "ma-eval-side-long": C.EVAL_SIDE_LONG,
  "ma-eval-side-short": C.EVAL_SIDE_SHORT,
  "ma-signal-type": {
    does: "Which MA signal Evaluate scores: a fast / slow MA crossover, price crossing one MA, the Combo legs from the Optimize view, a slope / curvature turn of one MA, or an indicator crossing its own MA.",
    read: "The controls to the right change with the choice: crossover needs two types and two periods, price cross one, slope / curvature adds Family and Slope LB, indicator × MA adds Source.",
  },
  "eval-frequency-daily": { does: "Compute the MAs and detect signals on daily bars.", note: EVAL_FREQ_NOTE },
  "eval-frequency-weekly": { does: "Down-sample to weekly bars (last close of each week), then compute MAs and signals on the weekly series.", note: EVAL_FREQ_NOTE },
  "eval-frequency-monthly": { does: "Down-sample to calendar-month bars, then compute MAs and signals on the monthly series.", note: EVAL_FREQ_NOTE + " Monthly gives few bars; expect small samples." },
  "eval-frequency-weekly_on_daily": {
    does: "Compute the MAs on weekly bars, then project them back onto every daily bar so signals are detected at daily resolution against weekly averages.",
    note: "Horizons are daily bars here (1M = 21 trading days).",
  },
  "eval-frequency-monthly_on_daily": {
    does: "Compute the MAs on calendar-month bars, then project them back onto daily bars for daily-resolution signals against monthly averages.",
    note: "Horizons are daily bars here (1M = 21 trading days).",
  },
  "ma-eval-ma-type": {
    does: "Moving-average type for Evaluate: the fast MA in crossover mode, the single MA otherwise.",
    read: "Open the '?' for how the 12 types differ in lag and smoothness.",
  },
  "ma-eval-slow-ma-type": { does: "Type of the slow MA in crossover mode — it may differ from the fast type (e.g. HMA 20 crossing SMA 200)." },
  "frama-fc-eval": FRAMA_FC,
  "frama-sc-eval": FRAMA_SC,
  "t3-vf-eval": T3_VF,
  "alma-offset-eval": ALMA_OFFSET,
  "alma-sigma-eval": ALMA_SIGMA,
  "ma-eval-fast-period": { does: "MA period in bars of the chosen frequency: the fast MA in crossover mode, the single MA otherwise (2–400, default 50)." },
  "ma-eval-slow-period": { does: "Slow MA period in bars for crossover mode (3–400, default 200); must exceed the fast period for a meaningful cross." },
  "ma-eval-source": {
    does: "Series the MA is applied to in indicator × MA mode: ROC = % change over Src Period bars, RSI = Wilder's RSI, Momentum = price[i] − price[i − N], Price = plain price (same as Price Cross MA).",
  },
  "ma-eval-source-period": { does: "Lookback N of the source indicator (ROC / RSI / Momentum), in bars of the chosen frequency; 1–200." },
  "ma-eval-family": {
    does: "Which sub-signals to score in slope / curvature or indicator × MA mode: " + Object.entries(FAMILY_DESCRIPTIONS).map(([k, v]) => `${k === "price_cross" ? "Price Cross (Ind × MA in indicator mode)" : k} = ${v}`).join("; ") + ".",
  },
  "ma-eval-slope-lb": {
    does: "Slope lookback L in bars: slope = MA[i] / MA[i − L] − 1; a slope signal fires when that flips sign, a curvature signal when the slope's bar-to-bar change flips sign. Default 5.",
  },
  "ma-eval-target": C.EVAL_TARGET,
  "ma-eval-hold": C.EVAL_HOLD,
  "ma-date-preset": C.DATE_PRESET,
  "ma-eval-run": C.EVAL_RUN,
  "ma-send-maslope": {
    does: "Open MA Slope's Deep Dive on this name with the current MA type, period and frequency pre-selected, to study the slope flips of this one average.",
    note: "Needs Slope/Curvature or Price Cross, a single ticker or pair, the Close input series and a Daily / Weekly / Monthly frequency; the button explains what blocks it otherwise.",
  },
  "plot-on-charts-eval": C.PLOT_EVAL,

  // ── Optimize: signal & scope ──────────────────────────────────────────────
  "signal-type-crossover": {
    does: "Sweep MA crossovers: Golden Cross (fast MA crosses above slow, buy) and Death Cross (fast crosses below, sell).",
    read: `Grid: fast ${FAST_PERIODS.join(" / ")} vs slow ${SLOW_PERIODS.join(" / ")} (fast < slow) for every MA type in scope; 'All (mixed)' also pairs different fast and slow types.`,
  },
  "signal-type-price_cross": {
    does: "Sweep price crossing a single MA: Price Cross Above (buy) and Price Cross Below (sell).",
    read: "Grid: every even period from 2 to 200 for each MA type in scope.",
  },
  "ma-eval-mid-period": { does: "Middle MA period for Price vs 3 MAs / MA Stack (Fast and Slow are the other two lines; all three use the MA Type)." },
  "ma-eval-with-price": { does: "MA Stack only: also require price beyond all three MAs (above for the bullish stack, below for the bearish one) — the sweep's '+Px' variant." },
  "signal-type-triple_price": {
    does: "Sweep price against THREE MAs of one type: Price > 3 MAs (price closes above all three, buy) and Price < 3 MAs (closes below all three, sell).",
    read: "Grid: period triples 5/20/50, 10/20/50, 10/50/100, 10/50/200, 20/50/100, 20/50/200, 20/100/200, 50/100/200 for each MA type in scope (all three lines share the type).",
  },
  "signal-type-ma_stack": {
    does: "Sweep three-MA stack alignment: Bullish Stack (fast > mid > slow forms, buy) and Bearish Stack (fast < mid < slow forms, sell). Each triple is also tested with '+Px' (price must be beyond all three too).",
    read: "Same period triples as Px > 3 MAs, one MA type per config. The Universe ranking shows which stack works best across all names.",
  },
  "signal-type-combo": {
    does: "Test the two-leg Combo set in the Leg A / Leg B boxes: Combo Bull = both legs turn true on the same bar, Combo Bear = either leg drops.",
    read: "Run Optimizer becomes Test Combo (that one combo on every name); Find Best Combo brute-forces all 62 208 leg combinations per name.",
  },
  "signal-type-slope_curvature": C.SIGNAL_TYPE_SLOPE_CURVATURE,
  "signal-type-indicator_cross": {
    does: "Apply the MA to an indicator (ROC, RSI, Momentum or price) instead of price and detect the indicator crossing its own MA, plus the slope / curvature turns of that MA-of-indicator.",
    read: "Source and Src Period pick the indicator; Family picks which of the crossings / slope / curvature signals are scored.",
  },
  "return-basis-absolute": C.RETURN_BASIS_ABSOLUTE,
  "return-basis-relative": C.RETURN_BASIS_RELATIVE,
  "peer-level": C.PEER_LEVEL,
  "indicator-source": {
    does: "Series fed into the MA for indicator × MA: ROC = % change over Src Period bars, RSI = Wilder's RSI, Momentum = price[i] − price[i − N], Price = the same as Price × MA.",
  },
  "indicator-source-period": { does: "Lookback N of the source indicator in bars of the run frequency (1–200). RSI uses N as its Wilder length." },
  "signal-family-price_cross": {
    does: "Score only the crossing pair: price (or the indicator) crossing above / below its MA.",
  },
  "signal-family-slope": { does: "Score only MA Slope Turn Up (slope goes positive, buy) and MA Slope Turn Down (slope goes negative, sell)." },
  "signal-family-curvature": {
    does: "Score only MA Curvature Turn Up / Down: the slope's own bar-to-bar change crossing zero — acceleration and deceleration of the average.",
  },
  "signal-family-all": { does: "Score all six signals: the two crossings, the two slope turns and the two curvature turns, each as its own category." },
  "slope-lookback": {
    does: "Slope lookback L in bars of the run frequency (1–100): slope = MA[i] / MA[i − L] − 1. Slope signals fire when it flips sign, curvature when its change flips sign.",
    read: "Short L = early, noisy turns; long L = fewer, later turns.",
  },
  "optimizer-ma-scope": {
    does: "Which moving-average types the sweep tries: All (mixed) scans every type and, for crossovers, mixes fast and slow types; a single type restricts the grid to that MA only.",
    read: "A single type is the way to find the best setup for one specific average; open the '?' to compare the 12 types.",
  },
  "frama-fc": FRAMA_FC,
  "frama-sc": FRAMA_SC,
  "t3-vf": T3_VF,
  "alma-offset": ALMA_OFFSET,
  "alma-sigma": ALMA_SIGMA,
  "optimizer-mode-single": C.MODE_SINGLE,
  "optimizer-mode-universe": C.MODE_UNIVERSE,
  "optimizer-mode-pair": C.MODE_PAIR,
  "optimizer-mode-pairCombo": C.MODE_PAIRCOMBO,
  "optimizer-mode-basket": C.MODE_BASKET,
  "ma-basket-mode-stocks": C.BASKET_MODE_STOCKS,
  "ma-basket-mode-combined": C.BASKET_MODE_COMBINED,
  "ma-return-mode-threshold": C.RETURN_MODE_THRESHOLD,
  "ma-return-mode-band": C.RETURN_MODE_BAND,
  "ma-target": C.TARGET_SELECT,
  "ma-band": C.BAND_SELECT,
  "ma-band-min": C.BAND_MIN,
  "ma-band-max": C.BAND_MAX,
  "min-hold": C.MIN_HOLD,
  "ma-cancel": C.CANCEL,
  "ma-cross-run": {
    does: "Sweep the MA-type × period grid of the chosen signal type over every name in scope, score each config's signals against forward returns, and rank names by their best config.",
    read: "With Signal = Combo the button reads Test Combo and instead backtests the one Leg A ∧ Leg B combo from the header on every name (per-name hit rate for THAT combo). " + C.RUN.read,
    note: C.COMPOSITE_DEF,
  },
  "grid-row": C.GRID_ROW,
  "apply-top-long": { does: "Copy this name's best long combo into the Leg A / Leg B boxes so Test Combo (or Evaluate) can run it on every name." },
  "apply-top-short": { does: "Copy this name's best short combo into the Leg A / Leg B boxes so Test Combo (or Evaluate) can run it on every name." },

  // ── Screen panel ──────────────────────────────────────────────────────────
  "ma-screen-clear": { does: "Close the screen panel and drop its config; the results table underneath is untouched." },
  "ma-hit-conditions": C.HIT_CONDITIONS,

  // ── Results toolbar ───────────────────────────────────────────────────────
  "input-results-filter": C.RESULTS_FILTER,
  "button-clear-results-filter": C.RESULTS_FILTER_CLEAR,
  "ma-rank-by": C.RANK_BY,
  "export-csv": C.EXPORT_CSV,

  // ── Main table headers (the camelCase testids currentSignal / bestConfig / bestSignal
  // fall outside the test's [a-z0-9-] regex, so the page titles those three directly
  // with hintText(C.COL_*)) ──────────────────────────────────────────────────
  "sort-header-ticker": C.COL_TICKER,
  "sort-header-side": C.COL_SIDE,
  "sort-header-signals": C.COL_SIGNALS,
  "sort-header-hit": C.COL_HIT,
  "sort-header-avg": C.COL_AVG,
  "sort-header-pf": C.COL_PF,
  "sort-header-score": C.COL_SCORE,

  // ── Row actions ───────────────────────────────────────────────────────────
  "plot-on-charts-row": C.PLOT_ROW,
  "plot-on-charts-screen": C.PLOT_SCREEN,
  "screen-config-row": C.SCREEN_ROW,
};

// Grid tables: one header set per side, same columns.
for (const side of ["long", "short"] as const) {
  const cols: Record<string, Hint> = {
    side: C.GRID_COL_SIDE, legA: C.GRID_COL_LEG_A, legB: C.GRID_COL_LEG_B, signals: C.GRID_COL_SIGNALS,
    "hit-1M": C.GRID_COL_HIT_1M, "hit-3M": C.GRID_COL_HIT_3M, "hit-6M": C.GRID_COL_HIT_6M,
    "avg-3M": C.GRID_COL_AVG_3M, "pf-3M": C.GRID_COL_PF_3M, score: C.GRID_COL_SCORE,
  };
  for (const [k, v] of Object.entries(cols)) MA_HINTS[`sort-grid-${side}-${k}`] = v;
}

export const MA_EXPLAINERS: ExplainerCatalog = {
  "ma-signal-type": {
    title: "MA signal types",
    intro: "Every type turns into dated buy / sell events whose forward returns are then scored the same way.",
    rows: [
      { label: "MA Crossover", does: "Fast MA crosses the slow MA. Golden Cross = up (buy), Death Cross = down (sell).", reads: "Trend change; few, late signals." },
      { label: "Price Cross MA", does: "Price crosses one MA from below (buy) or above (sell).", reads: "Earlier and noisier than a crossover." },
      { label: "Combo (A ∧ B)", does: "Two legs (price vs MA and / or MA vs MA): Bull when both turn true on the same bar, Bear when either drops.", reads: "Confluence entry; legs are set in the Optimize view." },
      { label: "Slope/Curvature", does: "The MA's slope (MA[i] / MA[i − L] − 1) flips sign, or the slope's own change (curvature) flips sign.", reads: "Turns of the average itself; no price cross needed." },
      { label: "Indicator × MA", does: "The MA is applied to ROC / RSI / Momentum / price; signals are the indicator crossing its MA plus that MA's slope / curvature turns.", reads: "Smoothed-indicator regime changes." },
    ],
    finding: "Current-signal freshness exists only for the cross families (63-bar window for MA cross, 21 for price × MA, combo flips); slope and indicator families report the current sign only.",
  },
  "optimizer-ma-scope": {
    title: "The 12 moving-average types",
    intro: "All share lib/maEngine (bit-identical to the Charts indicators). Burn-in is 1.25 × period (2 × for SLSMA), so long periods on short histories produce few signals.",
    rows: MA_TYPE_ROWS,
    finding: "FRAMA FC / SC, T3 VF and ALMA offset / sigma apply to every FRAMA / T3 / ALMA in the run; the other types have no extra parameters.",
    more: "lib/maSweep.ts · lib/maEngine.ts",
  },
};

// Sanity: every MA type has an explainer row (fails loudly in dev if the engine grows).
if (MA_TYPES.some((t) => !MA_TYPE_ROWS.find((r) => r.label === t))) console.warn("[hints] maCrossover: MA type without explainer row");

registerHints(MA_HINTS, MA_EXPLAINERS, HINT_PAGE);
