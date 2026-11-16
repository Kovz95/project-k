// Control hints for the shared Evaluator panel (docs/control-hints-plan.md, T5):
// components/EvaluatorPanel.tsx = the Evaluate result card (horizon stats + equity
// curve + per-signal log) and the Hit Conditions sub-panel. The panel mounts on
// every optimizer page, so keys are CONSTANT `shared-eval-*` ids named by the
// `<Hinted id>` / `hintTitle()` call sites (no page testids, no routes), and the
// text must hold on every host page.
// Engine facts: lib/backtestResult.ts (buildBacktestResult: cooldown, rows, equity
// curve), lib/signalUtils.ts (buildSignalProfile / aggregateSignalProfiles: hit,
// win, trough, t) and EvaluatorPanel.tsx itself (analyzeHitConditions,
// aggregateFiltered, FEATURES). Keep it true to the code, not the labels.
import { registerHints, type Explainer, type ExplainerCatalog, type Hint, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  name: "Evaluator panel",
  prefix: "shared-eval",
  files: ["client/src/components/EvaluatorPanel.tsx"],
};

// ── Shared vocabulary ────────────────────────────────────────────────────────
const HORIZONS_NOTE =
  "Horizons are bars after the signal bar at the run's frequency: 1W = 5, 2W = 10, 1M = 21, 3M = 63, 6M = 126, 1Y = 252. A signal too close to the end of the data has no endpoint at the longer horizons and drops out of those cells.";

const HIT_DEF =
  "Hit target = the close-to-close path from the bar after the signal to the horizon's end bar reached the target move in the trade's direction at ANY bar (best up-move for longs, best down-move for shorts), measured against the entry close. With a 0 target it degrades to 'endpoint return in the trade's direction'.";

const WIN_DEF =
  "Ended up = the endpoint return (entry close to the horizon's end close) is in the trade's direction: > 0 for longs, < 0 for shorts. A hit can still be a loss (touched the target, then gave it back) and a signal that ended up the right way can miss the target.";

const AVG_DEF =
  "Avg fwd is the plain mean of endpoint returns in percent and is NOT direction-adjusted: a good short setup shows a negative Avg fwd. Under the Relative return basis it is the return minus the benchmark's return over the same window.";

const HC_SPLIT =
  "Hit Conditions splits the evaluated signals into hits and misses at ONE horizon (the Horizon control) using the same hit flag as the stats table (band hit when the host page scores a band), then compares every indicator's value AT the signal bar between the two groups.";

const LOOKAHEAD =
  "Every indicator reads data up to and including the signal bar only; fundamentals and macro use the last print on or before that date (carried forward up to 252 bars, 400 for user-added metrics).";

// ── Hints ────────────────────────────────────────────────────────────────────
export const EVAL_HINTS: HintCatalog = {
  // Horizon stats table (SignalStatsTable) — th titles via hintTitle
  "shared-eval-col-horizon": {
    does: "Forward window the row is measured over; one row per horizon, always all six.",
    note: HORIZONS_NOTE,
  },
  "shared-eval-col-n": {
    does: "Signals (n): counted signals that have an endpoint at this horizon — the sample behind every statistic in the row.",
    note: "Signals suppressed by the hold / cooldown spacing are not counted. Below ~10 treat the row as anecdote.",
  },
  "shared-eval-col-hit": {
    does: "Hit target %: share of the row's signals that reached the target move inside the horizon (green ≥ 60 %, red ≤ 40 %).",
    read: HIT_DEF,
  },
  "shared-eval-col-win": {
    does: "Ended up %: share of the row's signals whose endpoint return is in the trade's direction (size ignored).",
    read: WIN_DEF,
  },
  "shared-eval-col-avg": {
    does: "Avg fwd %: mean endpoint return of the row's signals, in percent (green when ≥ 0).",
    read: AVG_DEF,
  },
  "shared-eval-col-median": {
    does: "Median fwd %: median endpoint return of the row's signals, in percent; robust to one or two outsized moves that dominate the average.",
    note: "Like Avg fwd it is not direction-adjusted: negative is good for shorts.",
  },
  "shared-eval-col-std": {
    does: "Return σ %: sample standard deviation (n − 1) of the endpoint returns at this horizon, in percent — the dispersion around Avg fwd.",
    note: "0 when n ≤ 1.",
  },
  "shared-eval-col-t": {
    does: "t-statistic of Avg fwd against zero: Avg fwd ÷ (σ ÷ √n). |t| ≥ 2 is roughly 95 % confidence that the mean is not noise; badge turns green there.",
    note: "0 when n ≤ 1 or σ = 0. Signals overlap in time, so the effective sample is smaller than n and |t| flatters.",
  },
  "shared-eval-col-maxdd": {
    does: "Avg worst dip % (formerly labelled Max DD): average worst adverse excursion inside the horizon: for each signal the most negative close-to-close move against the trade (capped at 0), then averaged over the signals.",
    read: "For longs it is the deepest dip below entry; for shorts the biggest rally above entry, shown negative. How much heat a position typically took before the horizon ended.",
    note: "Not an equity-curve maximum drawdown: it is a per-signal excursion averaged over the signals.",
  },

  // Per-signal detail (SignalDetailTable)
  "shared-eval-signal-detail-toggle": {
    does: "Show or hide the per-signal log: one row per counted signal with its entry date, entry price and the endpoint return at every horizon.",
    read: "The count reads 'kept of total' while column filters are active. A green dot after a return means the target was touched inside that window even if the endpoint gave it back.",
  },
  "shared-eval-signal-csv": {
    does: "Download the per-signal log as CSV: #, date, entry, one return column per horizon (percent, 4 decimals) and one 0/1 hit flag per horizon.",
    note: "Column filters are applied first; the current sort is not.",
  },
  "shared-eval-sig-col-num": {
    does: "Signal number in chronological order (1 = oldest counted signal). Click to sort by it; click again to flip.",
  },
  "shared-eval-sig-col-date": {
    does: "Bar on which the signal fired and the position is assumed opened at that close. Click to sort chronologically; click again to flip.",
  },
  "shared-eval-sig-col-entry": {
    does: "Close on the signal bar; every return and the hit test are measured from it. Click to sort; first click is descending.",
  },
  "shared-eval-sig-col-hz": {
    does: "Endpoint return from the entry close to this horizon's end bar, in percent (green ≥ 0). Click to sort by it; first click is descending, missing endpoints sort last.",
    read: "● = the target was reached at some bar inside the window (the Hit flag). — = no end bar yet for this signal.",
    note: HORIZONS_NOTE,
  },

  // Hit Conditions — controls
  "shared-eval-hc-horizon": {
    does: "Which horizon's hit flag defines 'hit' vs 'miss' for the whole Hit Conditions analysis: every median, KS, AUC, p / q and the filter sandbox recompute for that window.",
    read: "Pick the horizon you would actually hold for; short horizons give more hits with less signal, long ones fewer signals with endpoints.",
    note: "The starting value comes from the host page (its primary horizon).",
  },
  "shared-eval-hc-min-n": {
    does: "Minimum observations per group: an indicator is listed only if it has at least this many finite values among the hits AND at least this many among the misses.",
    read: "Lower it to see more rows on small samples; raise it to keep only comparisons with some weight. Floor is 3; a cleared box resets to 5.",
    note: "Rows below the floor are dropped before the BH correction, so Min n also changes every q value.",
  },
  "shared-eval-hc-group": {
    does: "Show only indicators of one category: Price action (trailing returns, realized vol, distance from 50d / 200d MA, 1Y drawdown), Technical (RSI, ATR, MACD, Stoch, HARSI and TVA regime), Valuation (P/FFO, FFO yield, dividend yield, EV/EBITDA and their 1Y z-scores, % off 52-week high / low), Fundamentals (growth, FFO revisions and any metric you add), Sentiment (short interest, ratings, bull / bear), Macro (10Y, 2s10s, IG / HY OAS, VIX, real yield, breakeven).",
    note: "A display filter only: p and q values were computed over every listed indicator before grouping.",
  },
  "shared-eval-hc-add-fundamental": {
    does: "Add one of the evaluated company's parsed fundamentals (leg A's in pair mode) as an extra indicator: its latest print on or before each signal date is compared between hits and misses like the built-in features.",
    note: "The list of added metrics is shared by every page that mounts Hit Conditions and is kept in this browser. Metrics the company has no series for compute as blank and fall below Min n.",
  },
  "shared-eval-hc-remove-fundamental": {
    does: "Drop this user-added metric from the indicator list on every page; its filter rules (if any) stop matching and drop out of the sandbox results.",
  },
  "shared-eval-hc-q05": {
    does: "Keep only indicators whose Benjamini–Hochberg q value is below 0.05 — the ones whose hit / miss separation survives correction for testing ~40 indicators at once.",
    read: "Unticked shows every indicator that clears Min n, so you can inspect weak but suggestive separations too.",
  },

  // Hit Conditions — column headers (SortHeader title)
  "shared-eval-hc-col-indicator": {
    does: "The indicator compared between hits and misses, with its category tag; hover a name for its exact definition. Click to sort alphabetically.",
    note: "The default order (before any header click) is KS × √min(Hits (n), Misses (n)), i.e. separation weighted by the smaller sample.",
  },
  "shared-eval-hc-col-hit-median": {
    does: "Median value of this indicator at the signal bars that went on to hit. Click to sort by it.",
  },
  "shared-eval-hc-col-miss-median": {
    does: "Median value of this indicator at the signal bars that missed. Click to sort by it.",
  },
  "shared-eval-hc-col-spread": {
    does: "Hit − miss median: hit median minus miss median, in the indicator's own units (percent, bp, stdevs or raw). Sign tells you which side of the indicator the hits sat on. Click to sort by it.",
  },
  "shared-eval-hc-col-d": {
    does: "Effect size = |Cohen's d|: difference of the hit and miss MEANS divided by the pooled standard deviation — a scale-free effect size. 0.2 small, 0.5 medium, 0.8 large (coloured from 0.5 up). Click to sort by it.",
  },
  "shared-eval-hc-col-ks": {
    does: "Separation (KS): two-sample Kolmogorov–Smirnov statistic between the hit and miss value distributions, 0–1; the largest vertical gap between their cumulative curves. Bigger = the two groups saw different indicator values. Click to sort by it.",
  },
  "shared-eval-hc-col-auc": {
    does: "Hit odds (AUC): probability that a randomly chosen hit's value exceeds a randomly chosen miss's value (ties count half). 0.5 = no information; ≥ 0.7 or ≤ 0.3 is meaningful and is coloured. Below 0.5 means hits had LOWER values. Click to sort by it.",
  },
  "shared-eval-hc-col-p": {
    does: "Two-sided asymptotic p value of the KS statistic for this indicator alone, uncorrected. Click to sort by it (ascending shows the strongest first).",
  },
  "shared-eval-hc-col-q": {
    does: "Benjamini–Hochberg adjusted p (false-discovery rate) across every indicator listed at the current Min n; bold green under 0.05. Click to sort by it.",
    note: "The one to trust when scanning many indicators: with ~40 features, two or three raw p < 0.05 are expected by chance alone.",
  },
  "shared-eval-hc-col-n-hit": {
    does: "How many hit signals had a finite value for this indicator; must be ≥ Min n for the row to exist. Click to sort by it.",
  },
  "shared-eval-hc-col-n-miss": {
    does: "How many miss signals had a finite value for this indicator; must be ≥ Min n for the row to exist. Click to sort by it.",
  },
  "shared-eval-hc-col-dist": {
    does: "Interquartile box (P25–P75) with a median tick for the hits (green, top) and the misses (red, bottom), both drawn on the indicator's full observed range, so overlapping boxes mean little separation.",
  },
  "shared-eval-hc-col-filter": {
    does: "Per-row button that turns the indicator into a sandbox rule to test whether gating on it would have raised the hit rate.",
  },

  // Hit Conditions — filter sandbox
  "shared-eval-hc-add-filter": {
    does: "Add this indicator as a sandbox rule, pre-filled as 'greater than the hit median'; the sandbox then recomputes the hit rate on the signals that pass every rule.",
    note: "Up to 3 rules, one per indicator; the button greys out once the indicator is already a rule or 3 are set. Flip the operator if the hits sat on the low side (negative Hit − miss median).",
  },
  "shared-eval-hc-pick-filter": {
    does: "Start the sandbox with any indicator, including ones hidden by Min n or the Group filter: adds a 'greater than' rule with the indicator's hit median as threshold (0 when it has no row).",
  },
  "shared-eval-hc-rule-feature": {
    does: "Swap which indicator this rule reads; the operator and threshold are kept, so re-check the threshold against the new indicator's units shown beside it.",
  },
  "shared-eval-hc-rule-op": {
    does: "Comparison the signal's indicator value must satisfy at the signal bar: greater than, less than, ≥ or ≤ the threshold.",
  },
  "shared-eval-hc-rule-threshold": {
    does: "Cut-off for this rule, in the indicator's own units as labelled beside it (percent 5 = 5 %, decimal 0.05 = 5 %, bp, stdevs, × multiple or raw). The hit and miss medians are shown for orientation.",
    note: "A blank box makes the rule unsatisfiable, so every signal is dropped until you type a number.",
  },
  "shared-eval-hc-rule-remove": {
    does: "Delete this rule; the remaining rules are re-applied at once and the sandbox disappears when none are left.",
  },
};

// ── Explainers ───────────────────────────────────────────────────────────────
const STATS_EXPLAINER: Explainer = {
  title: "Evaluate statistics — Hit target vs Ended up vs Avg fwd",
  intro:
    "One exact setup on one series. Signals are the setup's firing bars over the date range, spaced by the hold / cooldown (a signal inside the window of the previous counted one is skipped). Each signal is then followed for six horizons.\n" + HORIZONS_NOTE,
  rows: [
    { label: "Signals (n)", does: "Counted signals with an end bar at the horizon.", reads: "Sample size; a small n makes every other column fragile." },
    { label: "Hit target %", does: HIT_DEF, reads: "Did the move happen at some point? The optimizer's hit rate uses the same rule." },
    { label: "Ended up %", does: WIN_DEF, reads: "Was the position green at the end of the window?" },
    { label: "Avg fwd % / Median fwd %", does: AVG_DEF + " Median is the middle endpoint return.", reads: "Typical size of the move. Negative is good for shorts." },
    { label: "Return σ % / t-stat", does: "σ = sample standard deviation of the endpoint returns; t = Avg fwd ÷ (σ ÷ √n), 0 when n ≤ 1.", reads: "|t| ≥ 2 ≈ 95 %. Overlapping signals inflate it." },
    { label: "Avg worst dip %", does: "Mean of each signal's worst close-to-close move against the trade inside the window (capped at 0). Formerly labelled Max DD; it is not an equity-curve drawdown.", reads: "Typical heat taken before the window closed." },
    { label: "Equity curve", does: "Running sum of the direction-adjusted endpoint return at the host page's primary horizon, one step per counted signal, in signal order.", reads: "Steady slope = consistent edge; a few big steps = a handful of signals carry the result." },
  ],
  finding:
    "Hit target, Ended up and Avg fwd disagree by design: a 70 % hit rate with a negative Avg fwd means the target was usually touched and then lost. Read Hit target for timing entries, Ended up / Avg fwd for holding to the horizon.",
  more: "lib/signalUtils.ts buildSignalProfile / aggregateSignalProfiles; lib/backtestResult.ts",
};

const HC_STATS_EXPLAINER: Explainer = {
  title: "Hit Conditions — how the separation statistics differ",
  intro: HC_SPLIT + "\n" + LOOKAHEAD,
  rows: [
    { label: "Hit / Miss median", does: "Median indicator value in each group, in the indicator's units.", reads: "Where the winners vs the losers sat." },
    { label: "Hit − miss median", does: "Hit median − miss median.", reads: "Direction and raw size of the gap." },
    { label: "Effect size |d|", does: "Cohen's d on the group MEANS with pooled SD.", reads: "0.2 small · 0.5 medium · 0.8 large." },
    { label: "Separation (KS)", does: "Max gap between the two cumulative distributions, 0–1.", reads: "Shape-agnostic separation; drives the default sort (KS × √min n)." },
    { label: "Hit odds (AUC)", does: "P(random hit value > random miss value), ties half.", reads: "0.5 none; ≥ 0.7 or ≤ 0.3 meaningful; < 0.5 = hits had lower values." },
    { label: "p (raw)", does: "Asymptotic two-sided KS p value, one indicator at a time.", reads: "Uncorrected — expect a few false positives in 40 tests." },
    { label: "q (FDR-adj.)", does: "Benjamini–Hochberg FDR adjustment of p across every row that clears Min n.", reads: "q < 0.05 is the bar; 'Only BH q<0.05' filters on it." },
    { label: "Hits (n) / Misses (n)", does: "Finite observations per group; both must reach Min n.", reads: "Under 10 either side, treat a 100 % hit-rate filter as noise." },
  ],
  finding:
    "Hits and misses were labelled with hindsight at the chosen horizon, so a strong separation shows association, not a tradeable rule, until the Filter sandbox confirms the lift on retained signals.",
  more: "components/EvaluatorPanel.tsx analyzeHitConditions",
};

const HC_FILTER_EXPLAINER: Explainer = {
  title: "Filter sandbox — what a rule set does to the hit rate",
  intro:
    "Up to three AND rules of the form indicator (op) threshold, read at each signal bar. A signal is retained only if EVERY rule passes; a signal whose indicator value is unavailable at that bar fails the rule and is dropped.",
  rows: [
    { label: "Retained / Dropped", does: "Signals passing all rules vs failing at least one (or lacking a value).", reads: "Retained under 5 → the warning; no conclusion possible." },
    { label: "Filtered hit rate", does: "Hits ÷ retained, with hit defined at the selected Horizon.", reads: "The hit rate you would have had with the gate on." },
    { label: "Base hit rate", does: "Hits ÷ all signals at the same horizon, no rules.", reads: "The unconditioned starting point." },
    { label: "Lift", does: "Filtered hit rate ÷ base hit rate (0 when the base is 0).", reads: "≥ 1.2 green, 1–1.2 yellow, < 1 red: the gate hurt." },
    { label: "+ filter / Choose indicator", does: "Seed a rule as 'greater than the hit median'; change the operator when the hits sat below the misses.", reads: "The hit median is a convenient but in-sample threshold." },
  ],
  finding:
    "Thresholds taken from the same signals they are tested on are fitted, not forecast; a lift that survives only at one horizon or on fewer than ~20 retained signals is usually noise.",
  more: "components/EvaluatorPanel.tsx aggregateFiltered",
};

export const EVAL_EXPLAINERS: ExplainerCatalog = {
  "shared-eval-stats": STATS_EXPLAINER,
  "shared-eval-hc-stats": HC_STATS_EXPLAINER,
  "shared-eval-hc-filter": HC_FILTER_EXPLAINER,
};

registerHints(EVAL_HINTS, EVAL_EXPLAINERS, HINT_PAGE);
