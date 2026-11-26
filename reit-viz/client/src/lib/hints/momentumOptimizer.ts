// Momentum / Reversal Optimizer control hints (docs/control-hints-plan.md, T4 optimizer
// family). Keyed by data-testid; shared text from ./optimizerCommon. Engine facts:
// lib/momentumSweep.ts (horizons, percentile classification, SIGNAL_CATEGORY_META),
// lib/momentumEngine.ts (screen + firing), lib/forwardReturns.ts (hit / composite).
import { scoreHelp } from "@/lib/optimizerColumns";
import { MOMENTUM_HORIZONS, REVISION_HORIZONS, SIGNAL_CATEGORY_META } from "@/lib/momentumSweep";
import { registerHints, type ExplainerCatalog, type Hint, type HintCatalog, type HintPageSpec } from "./types";
import * as C from "./optimizerCommon";

export const HINT_PAGE: HintPageSpec = {
  routes: ["momentum"],
  name: "Momentum Optimizer",
  prefix: ["mom", "momentum-basket-mode", "optimizer-mode", "export-csv", "plot-on-charts", "screen-config-row", "eval-firing", "eval-screen-run"],
  files: ["client/src/pages/MomentumOptimizer.tsx"],
  // mom-date-start / -end sit on the shared DateInput; mom-rev-metric / mom-eval-rev-metric are the shared MetricPicker (T5).
  exempt: ["mom-date-start", "mom-date-end", "mom-rev-metric", "mom-eval-rev-metric"],
};

const MOM_DEF = "Momentum = price[i] / price[i − N] − 1 over the lookback; its percentile is taken against the trailing year (252 daily / 52 weekly / 12 monthly bars).";
const REV_DEF = "Revision momentum = (estimate[i] − estimate[i − N]) / |estimate[i − N]| on the chosen estimate series (EPS / FFO / AFFO / Sales / EBITDA FY1 / FY2). With Roll adjust on (the app-wide setting, on by default), the step to the next fiscal year's estimate at the Q4 report isn't counted as a revision.";
const CLASSES =
  "Classes (price momentum percentile × revision trend): Momentum Long = top band and revisions not negative; Momentum Short = bottom band and revisions negative; Oversold Quality = bottom band and revisions not negative; Overbought Fade = top band and revisions negative; Deep Value = bottom half-band and revisions positive; Value Trap = bottom half-band and revisions negative.";

/** SortHeader titles (no testids on the headers) — passed as hintText(...). */
export const MOM_COL: Record<string, Hint> = {
  ticker: { does: "The name. One row per name; click the row to expand the best config's six classes." },
  signal: { does: "The class this name is in on the last bar of the data under its best config (momentum percentile × revision trend).", read: CLASSES },
  category: { does: "The class whose historical forward returns scored highest for this name — what the Hit target / Avg fwd / Profit factor cells belong to." },
  hit: { does: "Share of the best class's signals whose forward path reached the target (or entered the band) within this horizon.", read: C.HIT_DEF, note: C.HORIZONS_NOTE },
  avg: C.COL_AVG,
  pf: C.COL_PF,
  // Score here is pickBestByRankMode (0.6 × composite + 0.4 × mean hit %, 0–100), not the raw composite.
  score: scoreHelp("blend", "config"),
  charts: { does: "Actions: Plot = open the best config's momentum series on Charts with the best class's entry dates; Screen = run this config over the scope and list the names in the class now." },
};

/** Inline text for the row Plot button (shared testid). */
export const MOM_PLOT_ROW: Hint = {
  does: "Open Charts in the research view on this name: price with the best config's momentum lookback as an indicator, the revision estimate in a pane below (roll-adjusted when Roll adjust is on), and the best class's entry dates as markers.",
  note: "The markers need a run from this session: a saved run (reloaded page or workspace) keeps no per-signal dates, so Plot opens without them until you re-run. Disabled for combined baskets (no chartable series).",
};

export const MOM_HINTS: HintCatalog = {
  // ── Header ────────────────────────────────────────────────────────────────
  "mom-view-optimize": C.VIEW_OPTIMIZE,
  "mom-view-evaluate": C.VIEW_EVALUATE,
  "mom-date-preset": C.DATE_PRESET,

  // ── Evaluate view ─────────────────────────────────────────────────────────
  "mom-eval-mode": {
    does: "Single = evaluate on one ticker's own series (input series chosen beside it); Pair = on the ratio A/B of two tickers.",
    note: "Pairs cannot be plotted with indicators and never screen.",
  },
  "mom-eval-side-long": C.EVAL_SIDE_LONG,
  "mom-eval-side-short": C.EVAL_SIDE_SHORT,
  "mom-eval-signal-mode-momentum": {
    does: "Signal = the price momentum over the lookback crossing the Threshold %: up through it for Long, down through it for Short.",
    read: MOM_DEF,
  },
  "mom-eval-signal-mode-revision": {
    does: "Signal = the estimate-revision momentum (Rev Metric over Rev Lookback) crossing the Threshold %: up for Long, down for Short.",
    read: REV_DEF,
    note: "Needs a name with the chosen estimate series in the workbook; pairs and off-universe names have none, so it is off for Global scope.",
  },
  "mom-eval-signal-mode-percentile": {
    does: "Signal = the momentum's trailing-year percentile crossing the Pctile Thresh (0–1): up through it for Long, down through it for Short — the same percentile the Optimize sweep classifies on.",
    read: MOM_DEF,
  },
  "mom-eval-lookback": { does: `Momentum lookback: ${MOMENTUM_HORIZONS.map((h) => `${h.label} = ${h.days}`).join(", ")} trading days (scaled to bars on weekly / monthly frequencies).` },
  "mom-eval-rev-lookback": { does: `Revision lookback in trading days: ${REVISION_HORIZONS.map((h) => `${h.label} = ${h.days}`).join(", ")}. The estimate N days ago is the base of the % change.` },
  "mom-eval-threshold": {
    does: "The level the signal series must cross. Momentum / Revision modes: percent (5 = a 5 % move). Percentile mode: a 0–1 percentile (0.7 = 70th).",
  },
  "mom-eval-target": C.EVAL_TARGET,
  "mom-eval-hold": C.EVAL_HOLD,
  "mom-eval-run": C.EVAL_RUN,
  "eval-firing-filter": C.FIRING_FILTER,
  "eval-firing-n": C.FIRING_N,
  "plot-on-charts-eval": C.PLOT_EVAL,
  "eval-screen-run": C.EVAL_SCREEN_RUN,
  "plot-on-charts-screen": C.PLOT_SCREEN,

  // ── Optimize scope ────────────────────────────────────────────────────────
  "optimizer-mode-single": C.MODE_SINGLE,
  "optimizer-mode-universe": C.MODE_UNIVERSE,
  "optimizer-mode-pair": C.MODE_PAIR,
  "optimizer-mode-pairCombo": C.MODE_PAIRCOMBO,
  "optimizer-mode-basket": C.MODE_BASKET,
  "momentum-basket-mode-stocks": C.BASKET_MODE_STOCKS,
  "momentum-basket-mode-combined": C.BASKET_MODE_COMBINED,
  "mom-ticker": { does: "The one name the sweep runs on in Single mode (its estimate revisions come from the workbook)." },

  // ── Optimize parameters ───────────────────────────────────────────────────
  "mom-return-mode-threshold": C.RETURN_MODE_THRESHOLD,
  "mom-return-mode-band": C.RETURN_MODE_BAND,
  "mom-target": C.TARGET_SELECT,
  "mom-band": C.BAND_SELECT,
  "mom-band-min": C.BAND_MIN,
  "mom-band-max": C.BAND_MAX,
  "mom-pctile": {
    does: "Width of the extreme bands, as a share of the trailing-year distribution: 20 % = top band is percentile ≥ 80, bottom band ≤ 20, and the 'deep' half-band ≤ 10.",
    read: CLASSES,
    note: "Narrower bands = fewer, more extreme signals. A signal is counted the bar a name ENTERS a class (consecutive bars in the same class are one signal).",
  },
  "mom-rev-delta": {
    does: "Revision trend threshold: revision momentum above +Δ counts as positive, below −Δ as negative, in between as neutral.",
    read: REV_DEF + " Names without revision data are treated as neutral, so they can only be Momentum Long or Oversold Quality.",
  },
  "mom-min-hold": {
    does: "Minimum hold passed to the forward-return profile, in trading days (0–252).",
    note: "The current engine accepts this value but does not use it: hit / peak / trough detection starts the bar after entry whatever the hold.",
  },
  "mom-cancel": C.CANCEL,
  "mom-run": {
    does: `For every name in scope: compute price momentum over ${MOMENTUM_HORIZONS.map((h) => h.label).join(" / ")}, cross its trailing-year percentile with the revision trend over ${REVISION_HORIZONS.map((h) => h.label).join(" / ")}, classify every bar into one of six classes, and score each class's entry signals against forward returns.`,
    read: CLASSES + " The row shows the best config's best class; expanding shows all six with the hit / win / avg / peak / trough / PF table.",
    note: C.COMPOSITE_DEF,
  },

  // ── Results toolbar ───────────────────────────────────────────────────────
  "mom-sort-score": { does: "Order the names by best composite score, highest first." },
  "mom-sort-signal": { does: "Order the names by their current class label (grouping names in the same class)." },
  "mom-sort-ticker": { does: "Order the names alphabetically." },
  "mom-rank-by": C.RANK_BY,
  "export-csv": C.EXPORT_CSV,
  "mom-hit-conditions": C.HIT_CONDITIONS,

  // ── Row actions ───────────────────────────────────────────────────────────
  // Shared testid across optimizers → shared registered text; the page passes MOM_PLOT_ROW inline.
  "plot-on-charts-row": C.PLOT_ROW,
  "screen-config-row": C.SCREEN_ROW,
};

export const MOM_EXPLAINERS: ExplainerCatalog = {
  "mom-eval-signal-mode": {
    title: "Evaluate signal modes",
    intro: "Each mode turns one series into dated crossings of the Threshold; Long scores the up-crossings, Short the down-crossings.",
    rows: [
      { label: "Momentum", does: MOM_DEF.split(";")[0] + ". Signal when it crosses Threshold % (e.g. 5 = +5 %).", reads: "Raw trend strength." },
      { label: "Revision", does: REV_DEF + " Signal when it crosses Threshold %.", reads: "Analysts moving numbers." },
      { label: "Percentile", does: "Trailing-year percentile (0–1) of the momentum; signal when it crosses Pctile Thresh.", reads: "Relative extreme — what the Optimize sweep classifies on." },
    ],
    finding: "Plot on Charts: Momentum and Percentile show price with the matching indicator; Revision shows the estimate with an ROC over the lookback (the ROC is the signal). With Roll adjust on, that estimate is its roll-adjusted version (\"FFO FY2 (roll-adjusted)\"), the series the signal read: today's value is the real estimate, but history before each roll is rescaled to chain onto it, so read its changes, not its old levels.",
  },
  "mom-pctile": {
    title: "The six momentum × revision classes",
    intro: "Price momentum is bucketed by its trailing-year percentile (Mom %ile sets the band width); the revision trend is positive / negative / neutral against Rev Δ. A signal is the bar a name enters a class.",
    rows: Object.entries(SIGNAL_CATEGORY_META).map(([k, v]) => ({
      label: v.label,
      does: v.description,
      reads: k === "momentum_buy" || k === "reversal_buy" || k === "oversold_quality" ? "Scored as a long" : "Scored as a short",
    })),
    finding: "Deep Value and Value Trap use the half-band (percentile ≤ Mom %ile ÷ 2) and take precedence over the bottom-band classes.",
    more: "lib/momentumSweep.ts",
  },
};

registerHints(MOM_HINTS, MOM_EXPLAINERS, HINT_PAGE);
