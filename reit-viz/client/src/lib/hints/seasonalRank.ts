// Seasonal Rank control hints (Event Lab › Performance › Seasonal Rank).
// Engine: shared/seasonalRank.ts; docs/seasonal-rank-plan.md.
import { registerHints, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["event-lab", "performance"],
  name: "Seasonal Rank", prefix: "srk", files: ["client/src/pages/eventlab/SeasonalRankSection.tsx"],
  // Per-row cells / chart buttons whose content says it all.
  exempt: ["srk-row", "srk-chart", "srk-sort"],
};

export const SRK_HINTS: HintCatalog = {
  "srk-mode": {
    does: "From Seasonal Patterns windows: rank stocks by their best window from the Seasonal Patterns view, with its criteria. Point-in-time forecast: a fixed span from today, scored on prior years only, with Validate.",
  },
  "srk-subject": {
    does: "Rank the scope's stocks, or the pair set's A/B ratios (set with the toolbar's Pairs button). A bullish pair = A has tended to beat B over that window.",
    note: "Pairs: peers are off (a ratio is already one name against another); Weekly Ranks and wall hand-offs are for stocks only.",
  },
  "srk-pairs-empty": { does: "Shown until a pair set is picked with the toolbar's Pairs button." },
  "srk-pairs-busy": { does: "The pair ratios' seasonal scan is still running." },
  "srk-windows": { does: "Stocks ranked by their best Seasonal Patterns window — bullish and bearish lists side by side." },
  "srk-forecast": { does: "The point-in-time seasonal score and its walk-forward test." },
  "srk-timing": {
    does: "Which windows count: any window, only windows open today, or windows open today / starting within N days.",
    read: "\"Live or starting soon\" is the tradeable list: what the patterns say about the next few weeks.",
  },
  "srk-soon-days": { does: "How far ahead a window may start and still count." },
  "srk-w-rankby": { does: "The window stat that picks each stock's best window and orders the list: t-stat, Avg %, Median % or Win % (default: the Seasonal Patterns setting)." },
  "srk-w-bull": { does: "Stocks with a qualifying bullish window, strongest first. Click a row for that window's path in every year." },
  "srk-w-bear": { does: "Stocks with a qualifying bearish window, strongest first (most negative avg / t; Win % = % of years down)." },
  "srk-w-weekly": { does: "Send the list to Weekly Ranks: best bullish first, best bearish last." },
  "srk-w-wall": { does: "Make a chart wall of the 12 strongest bullish names." },
  "srk-w-csv": { does: "Download both lists with every column." },
  "srk-w-caveat": {
    does: "The windows come from a scan of every year, so their stats are in-sample.",
    read: "Validated 2026-11-11 on the REIT universe: chosen on prior years only, the best windows ranked at IC t ≈ 0.7 (no edge); with every year visible they look like t ≈ 5.9.",
  },
  "srk-horizon": {
    does: "The span every name is scored on: from the as-of date's month-day forward 2 weeks, 1, 2 or 3 months.",
    read: "Each name's score uses the SAME span in prior years only, so it is what you could have known on that date.",
  },
  "srk-peers": {
    does: "Score the span's return minus the peer group's average that year (self excluded, needs 3+ other peers) instead of the raw return.",
    read: "On for ranking: a seasonal move every REIT shares (all up in November) cancels, leaving who beats whom.",
  },
  "srk-calendar": {
    does: "Subtract each year's average span return, so the score measures how much better THIS calendar span is than a typical span that year.",
    read: "On by default: without it, a name that simply outperformed its peers every year scores high on every date — that is drift, not seasonality (the calendar placebo flagged it at t ≈ −2).",
  },
  "srk-peer-level": { does: "Which classification level forms the peer groups (or the whole scope as one group)." },
  "srk-asof": {
    does: "Rank as of a past date instead of the latest close. Only years before that date's year are used.",
    read: "Use it to see what the ranking said at a past month-end.",
  },
  "srk-asof-latest": { does: "Back to the latest data date." },
  "srk-lookback": { does: "Use only the last N prior years (0 = every available year). Fewer years react faster but are noisier." },
  "srk-min-years": { does: "A name needs at least this many finished prior years of the span to get a score." },
  "srk-shrink": {
    does: "Shrinkage k: score = t × √(n / (n + k)). Larger k pulls names with few years toward 0.",
    note: "k = 0 is the plain t-stat.",
  },
  "srk-show-n": { does: "Show only the first N rows in the current sort (0 = all)." },
  "srk-weekly": { does: "Send the whole ranking (best first) to Weekly Ranks as a new list." },
  "srk-wall": { does: "Make a chart wall of the 12 best-scored names." },
  "srk-csv": { does: "Download the visible rows with every column." },
  "srk-busy": { does: "Prices loading / the ranking is being computed off the main thread." },
  "srk-meta": { does: "The span, the as-of date, which years feed the score, and how the score is defined." },
  "srk-hist": { does: "How the scores spread across the scope (−4 … +4)." },
  "srk-strong": {
    does: "Names whose |score| clears 2.",
    read: "With dozens of names a few will clear 2 by chance — check Validate before trusting the top of the list.",
  },
  "srk-table": { does: "One row per name: click a row for its prior-year returns and the span's day-by-day path." },
  "srk-score": { does: "The ranking score: shrunk t-stat of the span's prior-years return (excess vs peers when on)." },
  "srk-detail": { does: "The prior-year returns the score is built from, plus the in-window path for every year." },
  "srk-years": { does: "Each prior year's return over the span (minus peers when on). Hover for the value." },
  "srk-empty": { does: "Shown when fewer than two names in scope have enough daily history." },
  "srk-validate": {
    does: "Walk the score forward: at each month-end, rebuild the ranking from prior years only and compare it with the next 1M / 3M returns.",
    read: "IC = rank correlation (Spearman) with Newey-West t; Q1−Q5 = best fifth minus worst fifth per period.",
  },
  "srk-val-years": { does: "How many years of month-end rebalances to test." },
  "srk-val-within": { does: "Measure IC within each peer group (returns demeaned by group), so a sector's drift can't pass as seasonal skill." },
  "srk-val-mined": {
    does: "Also test the Seasonal Patterns scan's best windows as a score: found on prior years only (out of sample) vs on every year (in sample).",
    read: "The gap between the two is the price of mining many windows per name.",
  },
  "srk-val-run": { does: "Run the walk-forward with its placebos (on a worker)." },
  "srk-val-cancel": { does: "Stop the run." },
  "srk-val-result": { does: "Real score vs the calendar placebo and random walks; an edge must beat both." },
  "srk-val-verdict": { does: "Plain-words reading of the 1M row: an edge needs |t| ≥ 2 on the real score and not on the placebo." },
  "srk-val-table": { does: "Per score and horizon: mean IC, its t, share of months with IC > 0, and the top-minus-bottom-fifth return." },
  "srk-val-real": { does: "The ranking above, rebuilt each month-end." },
  "srk-val-placebo": { does: "Same returns with each year's calendar rotated at random: any edge here is noise." },
  "srk-val-rw": { does: "The whole pipeline on simulated prices with each name's volatility: the null distribution." },
  "srk-val-mined-oos": { does: "The scan's windows found on prior years only." },
  "srk-val-mined-is": { does: "The scan seeing every year — the look-ahead the Seasonal Patterns tables imply." },
};

registerHints(SRK_HINTS, undefined, HINT_PAGE);
