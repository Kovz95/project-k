// Pair Optimizer control hints (docs/control-hints-plan.md §1, T4). Keyed by
// data-testid. The page had almost no testids; new ones use the `pairopt-` prefix,
// the two pre-existing ones (`pair-opt-run`, `export-csv`) are kept.
// Engine facts: lib/pairSweep.ts (spread, z windows, half-life / Hurst / ADF,
// composite) and lib/computeSignalStats.ts (hit = endpoint return ≥ target).
import { Z_SCORE_WINDOWS } from "@/lib/pairSweep";
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["pair-optimizer"],
  name: "Pair Optimizer",
  prefix: ["pairopt", "pair-opt", "export", "plot-on-charts"],
  files: ["client/src/pages/PairOptimizer.tsx"],
  // Shared MetricPicker instance (T5 shared-component catalog).
  exempt: ["pair-opt-metric"],
};

const HEDGE =
  "Returns are measured on the hedge series: A's price rebased to 1 minus B's price rebased to 1 (a dollar-neutral long A / short B book), so 'buy' profits when A outperforms B and 'sell' when B outperforms A.";
const HIT_RULE =
  "Hit = the hedge return at the END of the horizon (1W, 2W, 1M, 2M, 3M, 6M) is at least the target; unlike the single-name optimizers the path in between is not checked. Win = any positive return.";
const SCORE_RULE =
  "Per z-window: each side with signals scores 80 × hit rate at its best horizon + up to 10 for signal count (20 signals = full) + up to 10 for profit factor; sides are averaged, × 1.15 when Hurst < 0.45, × 1.1 when ADF p ≤ 0.05, capped at 100. The window with the highest score is the row.";
const WINDOWS = Z_SCORE_WINDOWS.join(", ");

export const PAIROPT_HINTS: HintCatalog = {
  // ── Header controls ───────────────────────────────────────────────────────
  "pairopt-mode-scan": {
    does: "Form every pair of names that share a value at the Group By level (after the classification, geo and basket filters) and test them all.",
    read: "Pairs with a composite score of 0 are dropped from the table; the rest stream in ten at a time.",
  },
  "pairopt-mode-manual": { does: "Test one pair you pick as Ticker A and Ticker B (baskets allowed as legs)." },
  "pairopt-ticker-a": {
    does: "The numerator / long leg of the spread: A/B or A − B. A 'buy' signal is long this leg.",
    read: "Baskets use the size-weighted aggregate of the metric and a rebased price index as the leg.",
  },
  "pairopt-ticker-b": { does: "The denominator / short leg of the spread. A 'buy' signal is short this leg." },
  "pairopt-group-by": {
    does: "Classification level used to form pairs in Group Scan: only names in the same group are paired.",
    read: "Finer levels mean fewer, more comparable pairs; Economy pairs everything with everything.",
  },
  "pairopt-spread-ratio": {
    does: "Spread = A ÷ B of the selected metric, so the z-score tracks relative valuation (e.g. one P/FFO multiple over another).",
    note: "Needs a positive B value on every date; inverse-direction metrics are sign-corrected before dividing.",
  },
  "pairopt-spread-difference": { does: "Spread = A − B of the selected metric, for additive series such as yields or growth rates." },
  "pairopt-return-threshold": { does: "Score hits against a single target: hedge return at the horizon's end ≥ target.", read: HIT_RULE },
  "pairopt-return-band": {
    does: "Score hits against a band: hedge return at the horizon's end inside [min, max].",
    read: "The Hit columns switch to the band hit rate and the composite uses it.",
  },
  "pairopt-target": { does: "Favourable hedge return, as a fraction, that makes a signal a hit (5 % default).", read: HIT_RULE + " " + HEDGE },
  "pairopt-band": { does: "Preset return band for band mode; Min % and Max % below edit the same band by hand.", read: "±1 % to ±5 % bands measure 'stayed put'; 1–3 %, 2–5 %, 3–7 % measure a controlled move." },
  "pairopt-band-min": { does: "Lower edge of the band in % of the hedge series (0–100)." },
  "pairopt-band-max": { does: "Upper edge of the band in % of the hedge series (0–100)." },
  "pairopt-buy-sigma": {
    does: "Z-score level that triggers buy-spread signals (long A / short B). Default −2: the spread is two standard deviations below its trailing mean.",
    read: "Breakout buys fire when z crosses DOWN through this level; Reversion buys when z crosses back UP through it. Step 0.5, no clamp.",
  },
  "pairopt-sell-sigma": {
    does: "Z-score level that triggers sell-spread signals (short A / long B). Default +2.",
    read: "Breakout sells fire when z crosses UP through this level; Reversion sells when z crosses back DOWN through it.",
  },
  "pairopt-signal-breakout": {
    does: "Signal when z crosses OUT through a threshold (into the extreme): buy as z falls below Buy σ, sell as z rises above Sell σ.",
    read: "Bets the stretch keeps reverting from the moment it appears.",
  },
  "pairopt-signal-reversion": {
    does: "Signal when z crosses back INSIDE a threshold (leaving the extreme): buy as z climbs back above Buy σ, sell as z drops back below Sell σ.",
    read: "Waits for the turn before entering.",
  },
  "pairopt-signal-both": {
    does: "Compute breakout and reversion signals; the score averages all four sides that fired.",
    note: "The table's Buy / Sell columns and the expanded detail show the BREAKOUT summaries only; reversion results affect the score but are not displayed.",
  },
  "pairopt-cancel": { does: "Stop the scan after the pairs already dispatched finish; completed rows stay." },
  "pair-opt-run": {
    does: "Fetch the metric and price series for every pair, build the spread, and for each z window (" + WINDOWS + " bars) detect threshold crossings and measure their hedge returns; the best window becomes the row.",
    read: "Half-life, Hurst and ADF are computed once per pair on the whole spread. Weekly / monthly runs, and the 'on daily' runs, fit them on the downsampled spread (≥ 30 weekly or 24 monthly bars needed); a pair needs ≥ 100 overlapping dates.",
    note: "Sweeps run in Web Workers. Windows longer than 80 % of the series are skipped.",
  },

  // ── Results header ────────────────────────────────────────────────────────
  "pairopt-sort-score": { does: "Order rows by composite score, best first (the default)." },
  "pairopt-sort-halfLife": { does: "Order rows by mean-reversion half-life, fastest first." },
  "pairopt-sort-hurst": { does: "Order rows by Hurst exponent, most mean-reverting (lowest) first." },
  "export-csv": {
    does: "Download the rows currently shown (after filters and sort) as CSV with the row's statistics per horizon.",
    read: "Here: both legs, metric, half-life, ADF p, Hurst, best window, score and the buy / sell hit rates for 1M and longer.",
  },

  // ── Table headers ─────────────────────────────────────────────────────────
  // Column definitions (docs/plain-english-headers-plan.md §B9). The page passes the
  // half-life / window entries with a frequency-aware unit ("days" on daily runs,
  // "bars" = weeks / months on weekly / monthly runs).
  "pairopt-col-pair": { does: "The two legs, A / B. Click a row to open the full buy and sell forward-return tables." },
  "pairopt-col-half-life": {
    does: "Time for a deviation of the spread from its mean to decay by half, from an AR(1) fit of Δspread on spread: trading days on Daily, weeks / months on Weekly / Monthly. The 'on daily' runs fit it on the native weekly / monthly bars and convert to trading days. ∞ = no mean reversion detected.",
    read: "Green under 30 trading days (6 weeks, about 1.4 months), yellow under 126 days (25 weeks, 6 months); shorter is a faster-reverting pair.",
  },
  "pairopt-col-hurst": {
    does: "Hurst exponent of the spread changes (rescaled-range estimate, 0–1). The 'on daily' runs measure it, and the ADF test, on the native weekly / monthly bars.",
    read: "Below 0.5 = mean-reverting (green), above = trending. Under 0.45 adds 15 % to the score.",
  },
  "pairopt-col-adf": {
    does: "Augmented Dickey–Fuller stationarity p-value of the spread, bucketed (<.01, .05, .10, .20, .50).",
    read: "≤ 0.05 (green) rejects a random walk: the spread looks tradeable. Adds 10 % to the score.",
  },
  "pairopt-col-window": { does: "The trailing z-score window that scored best for the pair (" + WINDOWS + " bars of the spread series: trading days on Daily and the 'on daily' runs, weeks / months on Weekly / Monthly; excluding the current bar)." },
  "pairopt-col-buy-sigs": { does: "Number of buy-spread signals (long A / short B) in the best window." },
  "pairopt-col-sell-sigs": { does: "Number of sell-spread signals (short A / long B) in the best window." },
  "pairopt-col-hit": {
    does: "Share of signals whose hedge return at the END of this horizon reached the target (in band mode: landed inside the band), averaged over the buy and sell sides weighted by signal count.",
    read: HIT_RULE,
  },
  "pairopt-col-pf": { does: "Profit factor at this horizon: sum of winning hedge returns ÷ sum of losing ones, for the buy side when it has signals, otherwise the sell side.", read: "Above 1.5 = healthy; ∞ = no losers (small samples)." },
  "pairopt-col-score": { does: "Composite score (0–100) of the pair's best z window; the default sort.", read: SCORE_RULE },
  // Expanded detail table (per side, per horizon).
  "pairopt-dcol-horizon": { does: "Bars after the signal at the run frequency: 1W = 5, 2W = 10, 1M = 21, 2M = 42, 3M = 63, 6M = 126 daily bars." },
  "pairopt-dcol-hit": { does: "Share of this side's signals whose hedge return at the end of the horizon reached the target (favourable direction for the side).", read: "Endpoint only: the path in between is not checked." },
  "pairopt-dcol-win": { does: "Share of this side's signals with any favourable hedge return at the end of the horizon." },
  "pairopt-dcol-avg": { does: "Mean hedge return at the end of the horizon, signed to this side's trade (a sell's return is flipped, so a falling spread is positive).", read: "Green = profit for this side, red = loss." },
  "pairopt-dcol-median": { does: "Median hedge return at the end of the horizon, signed to this side's trade.", read: "Green = profit for this side, red = loss." },
  "pairopt-dcol-peak": { does: "Mean of each signal's best interim hedge return within the horizon." },
  "pairopt-dcol-trough": { does: "Mean of each signal's worst interim hedge return within the horizon." },
  "pairopt-dcol-pf": { does: "Sum of winning ÷ losing hedge returns at the end of the horizon for this side.", read: "∞ = no losers." },
  "plot-on-charts-row": {
    does: "Open this pair's A/B ratio of the optimized metric on Charts as a temporary research view, with a z-score pane at the best window.",
    note: "A − B spreads have no chart series, so Charts shows the A/B ratio instead. Charts shows a 'Back to Research' link.",
  },
};

export const PAIROPT_EXPLAINERS: ExplainerCatalog = {
  "pairopt-signal": {
    title: "Breakout vs Reversion entries",
    intro: "z = (spread − trailing mean) / trailing σ over the window, the current bar excluded. Buy σ (default −2) and Sell σ (default +2) are the thresholds. " + HEDGE,
    rows: [
      { label: "Breakout", does: "Buy when z crosses below Buy σ; sell when z crosses above Sell σ.", reads: "Enter as the stretch appears." },
      { label: "Reversion", does: "Buy when z crosses back above Buy σ from below; sell when z crosses back below Sell σ from above.", reads: "Enter once the turn has started." },
      { label: "Both", does: "Both sets are detected; the score averages every side that fired, the table shows the breakout sides.", reads: "Best of both for ranking, breakout for reading." },
    ],
    finding: HIT_RULE + " " + SCORE_RULE,
    more: "lib/pairSweep.ts, lib/computeSignalStats.ts",
  },
  "pairopt-score": {
    title: "Reading the pair table",
    rows: [
      { label: "Half-life (days / bars)", does: "AR(1) fit of Δspread on lagged spread; −ln 2 / ln(1 + β) bars of the spread series: days on Daily, weeks / months on Weekly / Monthly; 'on daily' runs fit on the weekly / monthly bars and convert to trading days. ∞ when β ≥ 0.", reads: "Fast reversion < 30 trading days (6 weeks); the colours scale to the run's bar." },
      { label: "Hurst (< 0.5 = reverting)", does: "Rescaled-range slope over block sizes 8–128 on spread changes.", reads: "< 0.5 mean-reverting, > 0.5 trending." },
      { label: "Stationarity p (ADF)", does: "Dickey–Fuller t-stat on the spread, mapped to 0.01 / 0.05 / 0.1 / 0.2 / 0.5.", reads: "≤ 0.05 = stationary enough to trade." },
      { label: "Hit target at end / In band", does: "Signal-weighted average of buy and sell hit rates at the horizon's END on the hedge series.", reads: "Compare against ~50 % for a coin flip." },
      { label: "Profit factor", does: "Winning ÷ losing hedge returns at the horizon (buy side if it has signals).", reads: "> 1.5 is healthy; ∞ = no losers (small samples)." },
      { label: "Score (0–100)", does: SCORE_RULE, reads: "Ranks pairs; the Hurst / ADF bonuses favour statistically reverting spreads." },
    ],
  },
};

registerHints(PAIROPT_HINTS, PAIROPT_EXPLAINERS, HINT_PAGE);
