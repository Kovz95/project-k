// ROC Optimizer control hints (docs/control-hints-plan.md, T4 optimizer family).
// Keyed by data-testid; shared optimizer text from ./optimizerCommon. Generic testids this
// page shares with MA Cross & co. (optimizer-mode-*, return-basis-*, sort-header-*,
// plot-on-charts-*, eval-firing-*) carry identical text there — one global registry.
// Engine facts: lib/rocSweep.ts (grids), lib/rocSignalDetect.ts (SIGNAL_META, slope
// definition), lib/rocEngine.ts (firing filter), lib/forwardReturns.ts (hit / composite).
import { ZERO_CROSS_PERIODS, FAST_SLOW_PAIRS, THRESHOLD_VALUES, SLOPE_LOOKBACKS } from "@/lib/rocSweep";
import { registerHints, type ExplainerCatalog, type Hint, type HintCatalog, type HintPageSpec } from "./types";
import * as C from "./optimizerCommon";

export const HINT_PAGE: HintPageSpec = {
  routes: ["roc-optimizer"],
  name: "ROC Optimizer",
  prefix: [
    "roc", "sort", "grid", "signal-type", "return-basis", "peer-level", "optimizer-mode", "min-hold", "min-signals",
    "input-results-filter", "button-clear-results-filter", "export-csv", "plot-on-charts", "screen-config-row", "eval-firing",
  ],
  files: ["client/src/pages/ROCOptimizer.tsx"],
  // roc-*-date-start / -end sit on the shared DateInput (T5); roc-basket is BasketPicker's testIdPrefix (T5).
  exempt: ["roc-date-start", "roc-date-end", "roc-eval-date-start", "roc-eval-date-end"],
};

const ROC_DEF = "ROC(N) = price[i] / price[i − N] − 1, in bars of the run frequency.";
const periods = ZERO_CROSS_PERIODS.join(" / ");

/** Differs from MA Cross's grid-search button (same `grid-search-btn` testid), so it is passed inline. */
export const ROC_GRID_SEARCH_HINT: Hint = {
  does: "Grid-search every ROC signal family at once — zero cross, threshold cross and reversion, fast / slow cross, slope / curvature — over the periods and thresholds of the chosen Grid Size, score each config for the long and the short side, and keep the top 25 per side per name.",
  read: "The button shows how many configs per name the grid holds; Deep and Exhaustive on a universe ask for confirmation first. Results open as one expandable block per name with sortable long and short tables.",
  note: "Min Signals hides thin combos from the grid tables; the main Run Optimizer sweep ignores it.",
};

export const ROC_HINTS: HintCatalog = {
  // ── Header ────────────────────────────────────────────────────────────────
  "roc-view-optimize": C.VIEW_OPTIMIZE,
  "roc-view-evaluate": C.VIEW_EVALUATE,
  "roc-refresh": C.REFRESH,

  // ── Evaluate view ─────────────────────────────────────────────────────────
  "roc-eval-mode-single": C.EVAL_MODE_SINGLE,
  "roc-eval-mode-pair": C.EVAL_MODE_PAIR,
  "roc-eval-side-long": C.EVAL_SIDE_LONG,
  "roc-eval-side-short": C.EVAL_SIDE_SHORT,
  "roc-eval-signal-type": {
    does: "Which ROC event Evaluate scores: ROC crossing zero, crossing out through ±threshold, reverting back inside the threshold, a fast ROC crossing a slow ROC, or the ROC slope / curvature turning.",
    read: "The controls to the right follow the choice: Slow appears for fast / slow, Threshold for the two threshold types, Slope LB for slope / curvature. Open the '?' for what each event means.",
  },
  "roc-eval-period": { does: "ROC lookback N in bars of the chosen frequency (2–400, default 14). " + ROC_DEF + " For fast / slow cross this is the fast ROC." },
  "roc-eval-slow-period": { does: "Slow ROC lookback in bars for the fast / slow cross (3–400, default 50); should exceed the fast period." },
  "roc-eval-threshold": {
    does: "Threshold for the threshold-cross and reversion events, as a FRACTION here: 0.05 = ±5 % ROC.",
    note: "The Optimize view's Threshold % box takes percent (5 = 5 %); this one does not.",
  },
  "roc-eval-slope-lb": { does: "Slope lookback L in bars: slope[i] = ROC[i] − ROC[i − L]; a slope signal fires when it crosses zero, a curvature signal when slope[i] − slope[i − 1] crosses zero. Default 5." },
  "roc-eval-target": C.EVAL_TARGET,
  "roc-eval-hold": C.EVAL_HOLD,
  "roc-eval-date-preset": C.DATE_PRESET,
  "roc-eval-run": C.EVAL_RUN,
  "plot-on-charts-eval": C.PLOT_EVAL,

  // ── Optimize: signal & parameters ─────────────────────────────────────────
  "signal-type-zero_cross": {
    does: "Sweep ROC zero crosses: ROC turning from negative to positive (Bull, buy) and from positive to negative (Bear, sell).",
    read: `Grid: N = ${periods}. ` + ROC_DEF,
  },
  "signal-type-threshold_cross": {
    does: "Sweep threshold breakouts: ROC crossing above +threshold (Bull Breakout, buy) or below −threshold (Bear Breakdown, sell) — momentum continuation.",
    read: `Grid: N = ${periods} × threshold ${THRESHOLD_VALUES.map((t) => `${t * 100} %`).join(" / ")}. The Threshold % box is used by Evaluate and Screen, not by the sweep grid.`,
  },
  "signal-type-threshold_reversion": {
    does: "Sweep threshold reversions: ROC falling back below +threshold after being above it (Fade Short, sell) or bouncing back above −threshold (Bounce Long, buy) — mean reversion.",
    read: `Grid: N = ${periods} × threshold ${THRESHOLD_VALUES.map((t) => `${t * 100} %`).join(" / ")}.`,
  },
  "signal-type-fast_slow_cross": {
    does: "Sweep fast / slow ROC crosses: a short-lookback ROC crossing above a long-lookback ROC (Bull, buy) or below it (Bear, sell).",
    read: `Grid: fast / slow pairs ${FAST_SLOW_PAIRS.map(([f, s]) => `${f}/${s}`).join(", ")}.`,
  },
  "signal-type-slope_curvature": C.SIGNAL_TYPE_SLOPE_CURVATURE,
  "roc-period": {
    does: "ROC lookback N in bars of the run frequency (2–400): " + ROC_DEF + " The fast ROC for fast / slow cross.",
    note: "Used by Evaluate, Screen and the Charts hand-off; the Run Optimizer sweep tries its own period grid instead (see the signal-type hints).",
  },
  "roc-slow-period": { does: "Slow ROC lookback in bars for fast / slow cross (2–400); the sweep uses its own pair grid, this value feeds Evaluate / Screen." },
  "roc-threshold": {
    does: "Threshold in percent for the threshold-cross and reversion signals (0.1–50; 5 = ±5 % ROC).",
    note: "Feeds Evaluate / Screen; the sweep grid tries 2 / 5 / 10 % regardless. The Evaluate view's Threshold box takes a fraction instead.",
  },
  "roc-slope-lookback": {
    does: "Slope lookback L in bars (1–100): slope[i] = ROC[i] − ROC[i − L]. Slope signals fire when it crosses zero, curvature signals when slope[i] − slope[i − 1] does.",
    read: `The sweep grid tries L = ${SLOPE_LOOKBACKS.join(" / ")}; this value feeds Evaluate / Screen.`,
  },
  "roc-date-preset": C.DATE_PRESET,
  "return-basis-absolute": C.RETURN_BASIS_ABSOLUTE,
  "return-basis-relative": C.RETURN_BASIS_RELATIVE,
  "peer-level": C.PEER_LEVEL,
  "optimizer-mode-single": C.MODE_SINGLE,
  "optimizer-mode-universe": C.MODE_UNIVERSE,
  "optimizer-mode-pair": C.MODE_PAIR,
  "optimizer-mode-pairCombo": C.MODE_PAIRCOMBO,
  "optimizer-mode-basket": C.MODE_BASKET,
  "roc-basket-mode-stocks": C.BASKET_MODE_STOCKS,
  "roc-basket-mode-combined": C.BASKET_MODE_COMBINED,
  "roc-return-mode-threshold": C.RETURN_MODE_THRESHOLD,
  "roc-return-mode-band": C.RETURN_MODE_BAND,
  "roc-target": C.TARGET_SELECT,
  "roc-band": C.BAND_SELECT,
  "roc-band-min": C.BAND_MIN,
  "roc-band-max": C.BAND_MAX,
  "min-hold": C.MIN_HOLD,
  "min-signals": {
    does: "Grid Search only: hide any combo whose signal count on a side is below this (0–500) from that side's table.",
    note: "A display filter applied after the search; the top-25 cut is taken after it, so raising it surfaces thinner-but-next-best combos.",
  },
  "roc-cancel": C.CANCEL,
  "roc-run": {
    does: "Sweep the selected signal type's parameter grid over every name in scope, score every config's signals against forward returns, and rank names by their best config.",
    read: `Grid per type: zero cross ${ZERO_CROSS_PERIODS.length} periods; threshold cross / reversion ${ZERO_CROSS_PERIODS.length} × ${THRESHOLD_VALUES.length} thresholds; fast / slow ${FAST_SLOW_PAIRS.length} pairs; slope / curvature ${ZERO_CROSS_PERIODS.length} × ${SLOPE_LOOKBACKS.length} lookbacks. ` + C.RUN.read,
    note: C.COMPOSITE_DEF,
  },
  "grid-size": {
    does: "How many configs the Grid Search tries per name: Quick ≈ 16 (zero cross + fast / slow only), Standard ≈ 150, Deep ≈ 370, Exhaustive ≈ 2 000+ (every period 2–200).",
    read: "Open the '?' for exactly which periods, thresholds and lookbacks each size covers.",
    note: "Deep and Exhaustive over a universe ask for confirmation; they can take several minutes.",
  },

  // ── Firing filter / grid results ──────────────────────────────────────────
  "eval-firing-filter": C.FIRING_FILTER,
  "eval-firing-bars": C.FIRING_N,
  "grid-row": C.GRID_ROW,
  "roc-grid-signals": { does: "Show or hide this combo's dated signals (last 50) with each one's 1M / 3M / 6M forward return." },
  "roc-detail-signals": { does: "Show or hide this category's dated signals (last 50) with each one's 1M / 3M / 6M forward return." },
  "roc-hit-conditions": C.HIT_CONDITIONS,

  // ── Results toolbar ───────────────────────────────────────────────────────
  "roc-rank-by": {
    does: "Which statistic picks each name's best Long and Short config: Composite, Hit Rate, Avg Return or Profit Factor.",
    note: "Composite = the composite score these rows show. Hit Rate = mean hit rate; Avg Return = mean forward return in the signal's direction; Profit Factor = mean profit factor (∞ counted as 10). Each averages every horizon. Under the last three, a config with fewer signals than the Min signals box (default 10) ranks below every config that has enough (if none has, the best thin one is still shown). Row order follows the sort you choose.",
  },
  "input-results-filter": C.RESULTS_FILTER,
  "button-clear-results-filter": C.RESULTS_FILTER_CLEAR,
  "export-csv": C.EXPORT_CSV,

  // ── Main table headers (camelCase testids currentSignal / bestConfig / bestSignal are
  // titled directly in the page with hintText(C.COL_*); the test regex cannot see them) ─
  "sort-header-ticker": C.COL_TICKER,
  "sort-header-side": C.COL_SIDE,
  "sort-header-signals": C.COL_SIGNALS,
  "sort-header-hit": C.COL_HIT,
  "sort-header-avg": C.COL_AVG,
  "sort-header-pf": C.COL_PF,
  "sort-header-score": C.COL_SCORE,

  // ── Row actions ───────────────────────────────────────────────────────────
  "plot-on-charts-row": C.PLOT_ROW,
  "plot-on-charts-grid": C.PLOT_GRID,
  "screen-config-row": C.SCREEN_ROW,
};

for (const side of ["long", "short"] as const) {
  const cols: Record<string, Hint> = {
    side: C.GRID_COL_SIDE, config: C.GRID_COL_CONFIG, signals: C.GRID_COL_SIGNALS,
    "hit-1M": C.GRID_COL_HIT_1M, "hit-3M": C.GRID_COL_HIT_3M, "hit-6M": C.GRID_COL_HIT_6M,
    "avg-3M": C.GRID_COL_AVG_3M, "pf-3M": C.GRID_COL_PF_3M, score: C.GRID_COL_SCORE,
  };
  for (const [k, v] of Object.entries(cols)) ROC_HINTS[`sort-grid-${side}-${k}`] = v;
}

export const ROC_EXPLAINERS: ExplainerCatalog = {
  "roc-eval-signal-type": {
    title: "ROC signal types",
    intro: ROC_DEF + " Every type yields dated buy / sell events that are scored on forward returns the same way.",
    rows: [
      { label: "Zero Cross", does: "ROC crosses from negative to positive (Bull) or positive to negative (Bear).", reads: "Momentum changes sign — the trend-following read." },
      { label: "Threshold Cross", does: "ROC crosses above +threshold (Bull Breakout) or below −threshold (Bear Breakdown).", reads: "Momentum strong enough to chase." },
      { label: "Threshold Reversion", does: "ROC was beyond ±threshold and comes back inside: Fade Short from above, Bounce Long from below.", reads: "Mean reversion after an extreme." },
      { label: "Fast/Slow Cross", does: "Short-lookback ROC crosses above (Bull) or below (Bear) a long-lookback ROC.", reads: "Short-term momentum vs the longer trend." },
      { label: "Slope/Curvature", does: "slope = ROC[i] − ROC[i − L] crosses zero (slope turn), or the slope's own change crosses zero (curvature turn).", reads: "Momentum accelerating or stalling before it changes sign." },
    ],
    finding: "Only the first four produce dated 'fired N bars ago' readings in the main table; slope / curvature rows report the current sign.",
    more: "lib/rocSignalDetect.ts · lib/rocSweep.ts",
  },
  "grid-size": {
    title: "Grid Search sizes",
    intro: "Each config is evaluated for both sides; the grid tables keep the top 25 per side per name.",
    rows: [
      { label: "Quick (~16)", does: "Zero cross at 5 / 10 / 14 / 20 / 30 / 50 / 100 / 200; fast / slow 5/20, 10/30, 10/50, 14/50, 20/50, 20/100, 50/100, 50/200.", reads: "Seconds; a sanity pass." },
      { label: "Standard (~150)", does: "Zero cross 5…200 step 5; fast 5–50 × slow 20–200; threshold cross + reversion at 8 periods × 2 / 5 / 10 / 15 %; slope at 8 periods × L 5 / 10.", reads: "The default; every family represented." },
      { label: "Deep (~370)", does: "Zero cross 5…200 step 2; 6 fast × 7 slow; thresholds 1–20 % (8 values) × 12 periods; slope L 3 / 5 / 10 / 20 × 12 periods.", reads: "Minutes on a universe; asks first." },
      { label: "Exhaustive (~2k+)", does: "Every zero-cross period 2…200; fast 5…50 × slow 20…200 step 5; and the Deep threshold / slope grids.", reads: "Long run; use on one name or a small basket." },
    ],
    finding: "A finer grid finds a better in-sample config almost by construction — compare its signal count and out-of-sample behaviour (Evaluate on a later date range) before trusting it.",
  },
};

registerHints(ROC_HINTS, ROC_EXPLAINERS, HINT_PAGE);
