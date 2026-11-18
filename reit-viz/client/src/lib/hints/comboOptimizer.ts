// Combo Optimizer control hints (docs/control-hints-plan.md, T4 optimizer family).
// Keyed by data-testid; shared text from ./optimizerCommon. Engine facts: lib/comboSweep.ts
// (buildTriggers / buildFilters / runComboSweep), lib/comboEngine.ts (screen + firing),
// lib/forwardReturns.ts (hit / composite / pickBestByRankMode).
import { registerHints, type ExplainerCatalog, type Hint, type HintCatalog, type HintPageSpec } from "./types";
import * as C from "./optimizerCommon";

export const HINT_PAGE: HintPageSpec = {
  routes: ["combo-optimizer"],
  name: "Combo Optimizer",
  prefix: ["combo", "plot-on-charts", "screen-config-row", "eval-firing", "eval-screen-run"],
  files: ["client/src/pages/ComboOptimizer.tsx"],
  // combo-date-start / -end sit on the shared DateInput (T5).
  exempt: ["combo-date-start", "combo-date-end"],
};

const TRIGGERS_NOTE =
  "Triggers (26): Golden / Death cross 10/50, 20/50, 50/200 (SMA); price crossing above / below SMA 20 / 50 / 200; ROC(20 / 50 / 200) crossing ±5 % or zero; RSI(14) crossing up through 30 / down through 70.";
const FILTERS_NOTE =
  "Filters (21): ROC(20 / 50) > +5 / +10 % or < −5 / −10 %; RSI < 30 / < 40 / > 60 / > 70 / in [40, 60]; price above / below SMA 50 / 200; SMA 50 / 200 slope up / down over 5 bars. A filter must be true ON the trigger bar.";

/** SortHeader titles (the headers carry no testid, so these are passed as hintText(...)). */
export const COMBO_COL: Record<string, Hint> = {
  ticker: { does: "The name. One row per name shows its best combo; click the row to expand the top-N combos." },
  trigger: { does: "The dated event the combo starts from (MA cross, price × MA, ROC threshold / zero cross, RSI cross).", read: TRIGGERS_NOTE },
  filters: { does: "Conditions that must also hold on the trigger bar, AND-combined; '(trigger alone)' is the unfiltered baseline.", read: FILTERS_NOTE },
  dir: { does: "Buy = trigger's bullish events scored as longs; Sell = bearish events scored as shorts. Direction comes from the trigger, never from the filters." },
  n: { does: "Signals (n): how many trigger bars survived the filters — the sample behind the row. Combos under Min N are discarded before ranking." },
  hit: { does: "Share of the combo's signals whose forward path reached the target inside the chosen horizon.", read: C.HIT_DEF },
  base: { does: "Trigger-alone hit: hit rate of the trigger ALONE (no filters) at the same horizon — what the filters are being compared against." },
  lift: { does: "Hit lift (pp) = Hit target − Trigger-alone hit, in percentage points: how much the filters improved (or hurt) the trigger's hit rate. Min Lift % drops combos below its value." },
  avg: { does: "Mean point-to-point return at the chosen horizon over the combo's signals (not direction-adjusted; a good Sell shows negative)." },
  pf: { does: "Profit factor of the combo's signals at the chosen horizon.", read: C.PF_DEF },
  hc: C.HIT_CONDITIONS,
  charts: { does: "Plot = open the row's trigger and filters on Charts with its signal dates; Screen = run this combo over the scope and list the names firing it now." },
};

/** Inline text for the row Plot button (its testid is shared app-wide, see above). */
export const COMBO_PLOT_ROW: Hint = {
  does: "Open Charts in the research view on this name with the combo's trigger and filter indicators drawn (SMAs, ROC, RSI, MA slope) and its signal dates as entry markers.",
  note: "Disabled for combined baskets (no chartable series).",
};

export const COMBO_HINTS: HintCatalog = {
  // ── Header ────────────────────────────────────────────────────────────────
  "combo-view-optimize": C.VIEW_OPTIMIZE,
  "combo-view-evaluate": C.VIEW_EVALUATE,
  "combo-date-preset": C.DATE_PRESET,
  "combo-refresh": C.REFRESH,

  // ── Optimize scope ────────────────────────────────────────────────────────
  "combo-mode-single": C.MODE_SINGLE,
  "combo-mode-universe": C.MODE_UNIVERSE,
  "combo-mode-pair": C.MODE_PAIR,
  "combo-mode-pairCombo": C.MODE_PAIRCOMBO,
  "combo-mode-basket": C.MODE_BASKET,
  "combo-basket-mode-stocks": C.BASKET_MODE_STOCKS,
  "combo-basket-mode-combined": C.BASKET_MODE_COMBINED,

  // ── Optimize parameters ───────────────────────────────────────────────────
  "combo-dir-both": { does: "Sweep every trigger: bullish ones scored as longs, bearish ones as shorts, ranked together." },
  "combo-dir-buy": { does: "Sweep only the bullish triggers (golden crosses, price above MA, ROC up, RSI up through 30), scored as long entries." },
  "combo-dir-sell": { does: "Sweep only the bearish triggers (death crosses, price below MA, ROC down, RSI down through 70), scored as short entries." },
  "combo-horizon": {
    does: "Forward window the sweep scores on: the hit rate, lift, average and PF columns and the Min Lift test all use this one horizon (1M = 21, 2M = 42, 3M = 63, 6M = 126 trading days).",
    note: "Signals without a full window at this horizon are dropped from the sample, so 6M shrinks N on short histories.",
  },
  "combo-target": {
    does: "Hit threshold in percent (0.5–50): the forward path must reach +target (Buy) or −target (Sell) at some bar inside the horizon.",
    read: C.HIT_DEF,
  },
  "combo-max-filters-0": { does: "Trigger alone: no filters, so every row is a baseline and Lift is 0 — use it to rank the raw triggers." },
  "combo-max-filters-1": { does: "Try each single filter on top of the trigger (1 + 21 combos per trigger)." },
  "combo-max-filters-2": { does: "Try every single filter and every pair of filters AND-ed together (1 + 21 + 210 combos per trigger)." },
  "combo-min-n": {
    does: "Minimum sample: a combo with fewer trigger bars than this (after filtering, with a full horizon window) is discarded before ranking.",
    note: "Default 15. Below ~20 the composite score is penalised anyway; a 90 % hit rate on 5 signals is noise.",
  },
  "combo-min-lift": {
    does: "Minimum improvement over the trigger's own hit rate, in percentage points: filtered combos below it are dropped (the unfiltered baseline always stays). 0 = keep all.",
    read: "5 = show only filter sets that lift the hit rate by at least 5 pp at the chosen horizon.",
  },
  "combo-min-hold": {
    does: "Minimum hold in bars passed to the forward-return profile (0–60).",
    note: "In the current engine computeForwardProfile accepts this value but does not use it: hit / peak / trough detection starts the bar after entry whatever the hold. Kept for compatibility.",
  },
  "combo-top-n": { does: "Keep this many of the best combos per name (1–50) after the Min N and Min Lift filters; the row shows the best, expanding shows the rest." },
  "combo-cancel": C.CANCEL,
  "combo-run": {
    does: "For every name in scope: detect each trigger's bars, apply every allowed filter set, measure hit rate / average / PF at the chosen horizon, drop thin or low-lift combos, and keep the top N ranked by 0.6 × composite + 0.4 × mean hit rate (0–100).",
    read: TRIGGERS_NOTE + " " + FILTERS_NOTE,
    note: C.COMPOSITE_DEF,
  },

  // ── Results toolbar ───────────────────────────────────────────────────────
  "combo-results-filter": { does: "Type to keep only rows whose ticker contains this text; the count beside shows how many names remain." },
  "combo-results-filter-clear": C.RESULTS_FILTER_CLEAR,
  "combo-rank-by": {
    does: "Which statistic orders the qualifying combos: Composite, Hit Rate, Avg Return or Profit Factor.",
    note: "Composite and Hit Rate both order by mean hit rate here (combos have no composite). Avg Return = mean forward return in the trade's direction; Profit Factor = mean profit factor (∞ counted as 10). Each averages every horizon. Small samples are handled by Min signals, not by Rank by.",
  },
  "combo-export-csv": {
    does: "Download every name's top combos as CSV: ticker, trigger, filters, direction, N, hit, baseline, lift, average and PF at the chosen horizon.",
  },
  "combo-hit-conditions": C.HIT_CONDITIONS,
  // Registered under the shared text (the same testid exists on five other optimizers and
  // the registry is global); the page passes the combo-specific COMBO_PLOT_ROW inline.
  "plot-on-charts-row": C.PLOT_ROW,
  "screen-config-row": C.SCREEN_ROW,

  // ── Evaluate view ─────────────────────────────────────────────────────────
  "combo-eval-mode-single": C.EVAL_MODE_SINGLE,
  "combo-eval-mode-pair": C.EVAL_MODE_PAIR,
  "combo-eval-side-long": C.EVAL_SIDE_LONG,
  "combo-eval-side-short": C.EVAL_SIDE_SHORT,
  "combo-eval-trigger": {
    does: "The dated event to evaluate, with its natural direction in brackets; pick filters below to AND onto it.",
    read: "Scoring a buy-side trigger as Short (or vice versa) is allowed — the page warns about the mismatch and the result then measures the fade.",
  },
  "combo-eval-target": C.EVAL_TARGET,
  "combo-eval-hold": C.EVAL_HOLD,
  "combo-eval-horizon": {
    does: "Horizon the Evaluate panel and the screen table report on (also the Optimize view's horizon — it is one setting).",
  },
  "combo-eval-run": C.EVAL_RUN,
  "combo-eval-filter": {
    does: "Toggle this filter into the evaluated combo; every selected filter must be true on the trigger bar (AND). Amber = selected.",
    read: FILTERS_NOTE,
  },
  "eval-firing-filter": C.FIRING_FILTER,
  "eval-firing-n": C.FIRING_N,
  "plot-on-charts-eval": C.PLOT_EVAL,
  "eval-screen-run": C.EVAL_SCREEN_RUN,
  "plot-on-charts-screen": C.PLOT_SCREEN,
};

export const COMBO_EXPLAINERS: ExplainerCatalog = {
  "combo-eval-trigger": {
    title: "Trigger families",
    intro: "A trigger is a dated event on the price series (combo MAs are SMAs). Filters never fire on their own; they only keep or drop trigger bars.",
    rows: [
      { label: "Golden / Death", does: "SMA fast crosses above (Golden, buy) or below (Death, sell) SMA slow: 10/50, 20/50, 50/200.", reads: "Trend change." },
      { label: "Px↑MA / Px↓MA", does: "Close crosses above (buy) or below (sell) SMA 20 / 50 / 200.", reads: "Earlier, noisier trend read." },
      { label: "ROC ±5 %", does: "ROC(20 / 50 / 200) crosses above +5 % (buy) or below −5 % (sell).", reads: "Momentum breakout." },
      { label: "ROC 0", does: "ROC(20 / 50 / 200) crosses up (buy) or down (sell) through zero.", reads: "Momentum sign change." },
      { label: "RSI(14)", does: "RSI crosses up through 30 (buy) or down through 70 (sell).", reads: "Oversold bounce / overbought fade." },
    ],
    finding: "Hit = the forward path reached the target inside the horizon; Lift = combo hit rate − trigger-alone hit rate at that horizon.",
    more: "lib/comboSweep.ts",
  },
};

registerHints(COMBO_HINTS, COMBO_EXPLAINERS, HINT_PAGE);
