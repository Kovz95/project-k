// Ranking control hints (docs/control-hints-plan.md, T4) — the Table tab in
// pages/Ranking.tsx and the Validate tab in components/ranking/RankingValidate.tsx
// (only Ranking mounts it). Keyed by data-testid; templated testids
// (`rank-sort-val-${m}`, `rank-weight-sign-${m}`) are keyed by their base.
// Semantics: lib/rankingEngine (composite), lib/rankValidate (walk-forward),
// docs/ranking-validate-consolidation-plan.md.
import { DEFAULT_RV_CFG, RV_HORIZON_LABELS } from "@/lib/rankValidate";
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["ranking", "factor-backtest", "relative-strength", "ranker", "spread"],
  name: "Ranking",
  prefix: ["rank", "attr", "toggle", "rk", "template", "composite", "ranking", "save-template", "delete-template"],
  files: ["client/src/pages/Ranking.tsx", "client/src/components/ranking/RankingValidate.tsx"],
};

const COMPOSITE = "Composite Z = Σ(sign × weight × z) ÷ Σ weight over the metrics that have a z, where z is each metric's cross-sectional z-score across every name in the loaded data. Higher = better by convention, so lower-is-better metrics (multiples) need the − sign.";
const FIT_CAVEAT = "A ridge fit on a few dozen monthly rebalances of ~75 names overfits easily: the button is green only when the out-of-sample half confirms (OOS IC > 0 and |t| ≥ 2). Treat anything else as a suggestion to test, not a weight set to run.";

export const RANKING_HINTS: HintCatalog = {
  // ── Templates ─────────────────────────────────────────────────────────────
  "template-dropdown": {
    does: "Replace the metric set (and, where the template carries them, the composite signs, weights, revision metric, column toggles and sort) with a preset view.",
    read: "Reported growth & quality / Reported acceleration rank uploaded fundamentals. Rel Value, Valuation Multiples, Yields, Growth, Performance, Short Squeeze are workbook metric sets. Relative Strength and Ridge Ranker carry the retired pages' defaults; Dividend Spread is the retired /spread page as metrics.",
    note: "Metrics the loaded data does not have are dropped silently. Custom templates save the current metrics + signs + weights to the server.",
  },
  "template-name-input": { does: "Name for saving the current metrics, revision setting, signs and weights as a custom template (Enter saves, Esc cancels)." },
  "save-template-confirm": { does: "Save the template under this name; it appears under Custom Templates in this menu.", note: "On the static deploy templates live in memory only and vanish on reload." },
  "template-name-cancel": { does: "Discard the name and close the save box." },
  "delete-template": { does: "Delete this custom template from the server (no undo)." },

  // ── Tabs ──────────────────────────────────────────────────────────────────
  "rk-tab-table": { does: "Show today's cross-section: one row per name, the chosen metrics with their z / percentile columns, and the composite." },
  "rk-tab-validate": {
    does: "Walk the Table's composite (its metrics, signs and weights over the current scope) forward through time: IC and bucket spreads per horizon, each member alone, and a fitted weight proposal.",
    note: "Replaces the retired Factor Backtest, Relative Strength and Ridge Ranker pages.",
  },

  // ── Metrics ───────────────────────────────────────────────────────────────
  "rank-metric-remove": { does: "Drop this metric from the ranking (its columns, its composite contribution and any sort on it).", note: "Hidden while it is the only metric." },
  "composite-weights-btn": {
    does: "Open the composite editor: a sign and a weight per metric.",
    read: COMPOSITE,
    note: "Shown only with two or more metrics. The same weights and signs feed the nightly Ranking alert and the Validate tab.",
  },
  "rank-weights-reset": { does: "Back to equal weights (1×) and + on every metric." },
  "rank-weight-sign": {
    does: "Flip how this metric enters the composite: + means a higher z helps the score, − means a lower value is better (its z is negated).",
    read: "Green + = positive contribution. Red − = sign flipped, e.g. P/FFO, P/AFFO, Short Interest.",
  },
  "rank-weight-slider": {
    does: "Relative weight of this metric in the composite, 0× to 2× (the slider's 0–100 maps to 0.00–2.00).",
    read: "1× is the default and equal weighting; 0× keeps the columns but removes the metric from the composite.",
  },

  // ── Period / date ─────────────────────────────────────────────────────────
  "rank-avg-days": {
    does: "Replace each metric's latest value with its trailing average over this many trading days before ranking.",
    read: "Latest = the as-of day's value. 20-day avg smooths a P/FFO through a noisy week; Custom takes any day count.",
    note: "Applies to the metric values and therefore to every z / percentile column; the sparkline trail is unaffected.",
  },
  "rank-avg-custom-days": { does: "Trading days to average over when Metric Avg is Custom (blank or 0 = latest)." },
  "rank-date": {
    does: "Rank the cross-section as of this date: metric values, estimate revisions and attribution are all read as they stood then.",
    read: "Empty = latest. Parsed-fundamentals values show the latest print chip as of that date.",
  },
  "rank-date-clear": { does: "Back to the latest date." },

  // ── Revisions / attribution ───────────────────────────────────────────────
  "toggle-revisions": {
    does: "Add estimate-revision columns: % change of the chosen estimate (FFO FY2 by default) over the last 30 / 60 / 90 days, its current value and a trail sparkline.",
    read: "Green = estimates rising, red = cut; bold beyond ±2 %. Pick the estimate line with the dropdown that appears.",
  },
  "toggle-attribution": {
    does: "Add attribution columns: each name's price move over the window split into multiple re-rating and estimate revision (Δln P = Δln multiple + Δln estimate).",
    read: "Tot = total price return, Mult = re-rating part, Est = estimate part, M% = the multiple's share of |move|, Split = the bar (sky = multiple, amber = estimate).",
    note: "FY-roll estimate jumps are chain-linked out when the app-wide roll adjustment is on.",
  },
  "attr-window-select": {
    does: "Trading-day window the attribution is measured over, ending at the as-of date (or today).",
    read: "1M = 21 d … 5Y = 1260 d; YTD runs from the first trading day of the year; Custom takes 2–5000 days.",
  },
  "attr-custom-window-input": { does: "Attribution window in trading days (2–5000); Enter or blur applies." },
  "attr-basis-select": {
    does: "Which multiple the decomposition uses: Auto picks the family the name is usually valued on (FFO for REITs, EPS otherwise), or force one family.",
    read: "The estimate is that family's chosen vintage; the multiple is price ÷ that estimate.",
  },
  "attr-period-select": {
    does: "Estimate vintage for the multiple × estimate decomposition.",
    read: "FY1 / FY2 = forward years, LTM = trailing twelve months, FY0 / ACT = the last reported year. The workbook carries FY1, FY2 and LTM for most names.",
  },

  // ── History / columns ─────────────────────────────────────────────────────
  "rank-history-select": {
    does: "Lookback for each metric's own history: the %ile-vs-own-history percentile, the Z-vs-own-history z-score and the Trend sparkline are all computed over this many trading days.",
    read: "Default 1yr (250 d). A print series (parsed fundamentals) is judged on its prints and needs at least 4 of them; a daily metric needs more than 5 bars.",
  },
  "rank-history-custom": { does: "History lookback in trading days (5–5000); Enter or blur applies." },
  "rank-columns-btn": {
    does: "Choose which sub-columns every metric shows: raw Value, cross-sectional z (Z vs all names), a percentile and / or z within each classification level, own-history percentile and z, and the sparkline Trend.",
    read: "Group columns compare a name only with names sharing its value at that level (Subindustry %ile is on by default); history columns compare a name with its own past.",
    note: "Hidden columns keep their filters but those filters are ignored; the CSV export follows the visible set.",
  },

  // ── Scope row ─────────────────────────────────────────────────────────────
  "rank-group-by": {
    does: "Group the rows by a classification level, each group headed by its member count and average composite Z; groups sort by that average.",
    read: "Ranks keep running across groups. Click a header to collapse the group.",
  },
  "rank-export-csv": { does: "Download the ranked table as shown (visible columns, current filters and sort, plus attribution when on) as CSV with plain numbers." },
  "ranking-open-wall": { does: "Create a Chart Wall whose tiles follow this ranked order, then open Walls." },
  "rank-backtest-topn": { does: "How many of the top-ranked rows form the cohort for the single-period Cohort Backtest (1–100)." },
  "rank-backtest-btn": {
    does: "Single-period check: forward 3M / 6M / 12M log returns of today's top-N cohort versus the whole universe, from the most recent date with enough forward data.",
    read: "Mean Edge and Win% Edge > 0 = the cohort beat the universe. One point estimate from one anchor date.",
    note: "For a rolling, out-of-sample test of the composite use the Validate tab. Local backend only (needs POST).",
  },

  // ── Table headers ─────────────────────────────────────────────────────────
  "rank-sort-metric": { does: "Sort the table by this metric's raw value (click again to flip direction)." },
  "rank-sort-composite": { does: "Sort by Composite Z. " + COMPOSITE },
  "rank-sort-val": { does: "Sort by the metric's value in its display units (the only sub-column in units; the rest are unitless)." },
  "rank-sort-z": { does: "Sort by Z vs all names: the metric's z-score across every loaded name, (value − mean) ÷ sample σ. Green ≤ −0.5 reads cheap / low, red ≥ +0.5 rich / high." },
  "rank-sort-gp": { does: "Sort by the metric's percentile within the name's own group at this classification level (0 = lowest in group, 100 = highest); needs at least two names in the group." },
  "rank-sort-gz": { does: "Sort by the metric's z-score within the name's group at this classification level." },
  "rank-sort-hp": { does: "Sort by %ile vs own history: where today's value sits in the name's own history over the History window (share of past values strictly below it)." },
  "rank-sort-hz": { does: "Sort by Z vs own history: (today − history mean) ÷ history σ over the History window." },
  "rank-sort-rev30d": { does: "Sort by the 30-day % change of the chosen estimate." },
  "rank-sort-rev60d": { does: "Sort by the 60-day % change of the chosen estimate." },
  "rank-sort-rev90d": { does: "Sort by the 90-day % change of the chosen estimate." },
  "rank-sort-rev-est": { does: "Sort by the estimate's current value." },
  "rank-sort-attr-total": { does: "Sort by total price return over the attribution window." },
  "rank-sort-attr-mult": { does: "Sort by Δln(multiple): the re-rating contribution to the move." },
  "rank-sort-attr-est": { does: "Sort by Δln(estimate): the earnings-revision contribution to the move." },
  "rank-sort-attr-share": { does: "Sort by the multiple's share of |move|: |Δln multiple| ÷ (|Δln multiple| + |Δln estimate|)." },
  "rank-open": { does: "Open this name on the Charts tab." },

  // ── Validate tab ──────────────────────────────────────────────────────────
  "rk-val-intro": {
    does: "Score = Σ sign × weight × z over the names in scope at each rebalance (the Weights contract, higher = better), then forward returns; nothing from the future enters a score.",
    read: `With XS share 1 and Universe scope the composite at a date equals the Table's Composite Z over the same rows. Horizons ${RV_HORIZON_LABELS.join(" / ")}.`,
  },
  "rk-val-years": { does: "How many years of month-end rebalances to walk, counted back from the latest usable month-end.", read: `Default ${DEFAULT_RV_CFG.years}; 1–15.` },
  "rk-val-every": {
    does: "Rebalance cadence: re-score the cross-section every 1 / 3 / 6 / 12 month-ends.",
    read: "Monthly gives the most rebalance dates (more t-stat power); horizons longer than the cadence overlap, and the Newey–West t only partly corrects for it.",
  },
  "rk-val-scope": {
    does: "Universe: z across every name in scope. Within a level: z inside each classification group and forward returns demeaned by the group, so sector drift cannot masquerade as metric skill.",
    read: "Within-level is the right test for a stock-picking composite; Universe is the right test for the Table as it ranks today.",
  },
  "rk-val-alpha": {
    does: "Share of each member that is the cross-sectional z; the rest is the name's own rolling time-series z of the metric (the retired Relative Strength blend).",
    read: "1 = the Table's composite exactly. 0 = pure own-history (is this name cheap versus itself).",
  },
  "rk-val-tswindow": { does: "Rolling bars for the time-series z when XS share < 1; 0 = expanding from the start of history.", read: `Default ${DEFAULT_RV_CFG.tsWindow} bars (2 years); needs ${DEFAULT_RV_CFG.tsMinBars} bars before a z is produced.` },
  "rk-val-buckets-n": { does: "Number of composite buckets per rebalance; Q1 is the best-scored bucket, Qn the worst, and the spread is Q1 − Qn.", read: `Default ${DEFAULT_RV_CFG.nBuckets} (quintiles); 2–10. More buckets = thinner buckets on ~75 names.` },
  "rk-val-run": {
    does: "Load closes and the metrics' history for every name in the Table's scope, then walk the composite forward in a worker: per horizon the rank IC (Spearman of score vs forward return), Q1 − Qn spread, bucket table, L−S equity, each member alone and the fitted weights.",
    read: "IC t-stat is Newey–West across rebalance dates; |t| ≥ 2 is bold. 'IC > 0' is the share of rebalances with a positive IC.",
    note: `Needs at least ${DEFAULT_RV_CFG.minNames} names with a year of closes. The result describes the composite it ran on: an amber 'composite changed' flag means re-run.`,
  },
  "rk-val-cancel": { does: "Stop loading or walking; nothing is shown from a cancelled run." },
  "rk-fit-apply": {
    does: "Write the proposed weights (|β| ÷ max |β|, weights under 0.05 zeroed) and sign flips into the Table's Weights, so the fitted composite becomes the one the Table ranks and the nightly alert scores.",
    read: "The fit is a walk-forward ridge of next-period forward returns on the members' as-of scores, fitted on earlier dates only; OOS IC is its out-of-sample Spearman.",
    note: FIT_CAVEAT,
  },
};

export const RANKING_EXPLAINERS: ExplainerCatalog = {
  "composite-weights-btn": {
    title: "Composite Z — how the score is built",
    intro: COMPOSITE,
    rows: [
      { label: "+ sign", does: "The metric's z enters as is: a high value raises the score.", reads: "Growth, yields, momentum." },
      { label: "− sign", does: "The z is negated: a low value raises the score.", reads: "P/FFO, P/AFFO, P/E, EV/EBITDA, short interest." },
      { label: "Weight", does: "Relative weight 0–2×; the sum normalises, so only ratios matter.", reads: "0× keeps the columns, removes the vote." },
      { label: "Missing z", does: "A metric with no value for a name is skipped and its weight leaves the denominator.", reads: "Names with no metric at all get no composite." },
    ],
    finding: "The composite is a cross-sectional ranking at one date. Whether it has ranked forward returns is the Validate tab's question; the fit there proposes the signs and weights the data would choose.",
    more: "lib/rankingEngine.ts · docs/ranking-validate-consolidation-plan.md",
  },
  "rank-columns-btn": {
    title: "Per-metric columns",
    intro: "Each metric can show up to five kinds of column. Colours: green = low / cheap side, red = high / rich side (by value, not by sign).",
    rows: [
      { label: "Value", does: "The raw value in display units, with the latest print chip for parsed fundamentals.", reads: "Only column the filters read in units." },
      { label: "Z vs all names", does: "Cross-sectional z-score of the metric across every loaded name.", reads: "±0.5 tinted, ±1.5 strong." },
      { label: "%ile in <Level>", does: "Percentile within the name's group at that classification level.", reads: "0 = lowest in group; needs ≥ 2 names." },
      { label: "Z in <Level>", does: "Z-score within the name's group at that level.", reads: "Same tints as Z vs all names." },
      { label: "%ile vs own history", does: "Share of the name's own past values (History window) strictly below today's.", reads: "Low = cheap versus its own history." },
      { label: "Z vs own history", does: "(today − own mean) ÷ own σ over the History window.", reads: "Off by default." },
      { label: "Trend", does: "Sparkline of the metric over the History window with today marked.", reads: "Visual only." },
    ],
  },
  "rk-val-scope": {
    title: "Validate scope",
    rows: [
      { label: "Universe", does: "z across every name in the Table's scope at each rebalance; forward returns raw.", reads: "Tests the Table exactly as it ranks today." },
      { label: "Within <level>", does: "z inside each group at that level; forward returns demeaned by the group; buckets and IC pooled over groups.", reads: "Sector drift cannot pose as skill; a stock-picking test." },
    ],
    finding: "Within-level needs enough names per group: groups shrink the cross-section, so expect noisier ICs at the finest levels.",
    more: "lib/rankValidate.ts",
  },
  "rk-val-run": {
    title: "Validate metrics",
    intro: "Every number is computed per rebalance date with data up to that date only, then summarised across dates.",
    rows: [
      { label: "mean IC", does: "Average Spearman rank correlation between the composite and the forward return at that horizon.", reads: "> 0 = higher score, higher return. ±0.05 is already useful on ~75 names." },
      { label: "IC t-stat", does: "Newey–West t of the IC series across rebalance dates (lag = overlap).", reads: "|t| ≥ 2 bold; overlapping horizons run optimistic." },
      { label: "IC > 0", does: "Share of rebalance dates with a positive IC.", reads: "Consistency, not size." },
      { label: "Q1 − Qn", does: "Mean forward return of the best bucket minus the worst, per period.", reads: "The tradable spread; t and hit beside it." },
      { label: "By member", does: "Each metric alone with its own sign, same loop.", reads: "Which member carries the signal." },
      { label: "Fitted weights", does: "Walk-forward ridge of forward returns on member scores; OOS IC from fits on earlier dates only.", reads: "Green only when OOS IC > 0 and |t| ≥ 2." },
    ],
    finding: FIT_CAVEAT,
    more: "lib/rankValidate.ts · docs/ranking-validate-consolidation-plan.md",
  },
};

/** Static header cells of the ranking table that are not sort buttons. */
export const RANKING_COL_HINTS: HintCatalog = {
  "rank-col-rank": { does: "Position in the current sort order (1 = top). Re-sorting any column renumbers it." },
  "rank-col-trail": { does: "Sparkline of the metric over the trailing window, so the current value can be read against its own recent path." },
};

registerHints(RANKING_HINTS, RANKING_EXPLAINERS, HINT_PAGE);
registerHints(RANKING_COL_HINTS, undefined, HINT_PAGE);
