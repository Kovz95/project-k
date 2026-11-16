// Performance views › Group calls hints (docs/perf-group-calls-plan.md; catalog rules in
// docs/control-hints-plan.md). Keyed by data-testid; view-specific controls are listed here too.
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["event-lab", "performance"],
  name: "Performance group calls",
  prefix: "pgc",
  files: ["client/src/components/perf/PerfGroupCalls.tsx", "client/src/pages/eventlab/PerfFamily.tsx"],
};

export const PERF_GROUP_HINTS: HintCatalog = {
  "pgc-toggle": { does: "Show or hide the group calls for this view: which classification groups stand out against the rest of the scope." },
  "pgc-level": {
    does: "Which classification level the table lists (FactSet: six levels; Bloomberg BICS: four).",
    read: "Greyed levels put every scored name into one group, so there is nothing to compare.",
  },
  "pgc-validate-run": {
    does: "Walk forward through history: on each check date, score every name from earlier data only, make the calls exactly as this panel does, and score them on what the group then did vs the rest of scope.",
    read: "Compared with two placebos (shown as column headers). |t| ≥ 2 and beating both placebos is the bar.",
  },
  "pgc-validate-cancel": { does: "Stop the walk-forward check." },
  "pgc-export": { does: "Download every group row (all levels) with its mean, pool, breadth, p and q." },
  "pgc-lookback": {
    does: "The trailing window for the Periods / Quarterly group calls: each name's excess return vs the rest of the scope over the last 1, 3, 6 or 12 months.",
    read: "This is momentum, not seasonality. Validate checks whether the groups that led kept leading over the next window of the same length (non-overlapping checks).",
  },
  "pgc-ewin": {
    does: "The reaction window for the Event Returns group calls: each name's excess return vs the rest of the scope from the event-day close to 1 day, 1 week or 1 month later.",
    read: "Validate scores each call on the group's reaction at the NEXT event (macro: each release; earnings / ex-dividend: each name's next event in the quarter), using only earlier events.",
  },
  "pgc-bear-widen": {
    does: "Widen the bear end of each group's range (20th percentile of its own past outcomes on this view) in log space.",
    read: "Validate checks how often the group's realised outcome fell below / inside / above the range at every check and reports the fitted widening for 20% below.",
  },
  "pgc-bull-widen": {
    does: "Widen the bull end of each group's range (80th percentile of its own past outcomes) in log space.",
    read: "Validate reports the fitted bull widening that would have left 20% of outcomes above.",
  },
  "pgc-month": {
    does: "Which calendar month the Monthly group calls look at: the current month or the next one.",
    read: "Scores are each name's average excess return vs the equal-weight rest of the scope in that month, over every complete prior year.",
  },
};

export const PERF_GROUP_EXPLAINERS: ExplainerCatalog = {
  "pgc-explain": {
    title: "How a group call is made on this view",
    intro: "Every name gets one score from this view, always relative to the rest of the scope (so a market-wide move is never a call). Scores are averaged per group at each classification level and compared with the pool.",
    rows: [
      { label: "Test", does: "Permutation: shuffle which group each scored name belongs to (sizes kept) and see how often a random group is as far from the pool. Two-sided; Benjamini–Hochberg across every test.", reads: "Call = q ≤ 0.10. Lean = p ≤ 0.10 but not after the correction: could be chance." },
      { label: "Breadth", does: "≥ 3 scored names, ≥ 60% of them on the call's side of the pool.", reads: "Scores are winsorised at the scope's 5th / 95th percentile so one wild name can't carry a group." },
      { label: "Leave-one-out", does: "The call must survive dropping its most extreme name, and must hold against the rest of the scope with any one other group removed.", reads: "Stops a single strong group (which lifts the pool) from making every other group look like it underperforms." },
    ],
    more: "docs/perf-group-calls-plan.md",
  },
};

// ── Performance › metric picker (docs/metric-expansion-plan.md M1) ─────────────
// Lives here because this catalog already owns PerfFamily.tsx (two catalogs scanning one file
// would each see the other's Hinted ids). The picker itself is the shared MetricChangeControl
// (its change toggle and density chip use the shared-metric-* hints).
export const PERF_METRIC_HINTS: HintCatalog = {
  "perf-metric": {
    does: "Run Seasonal Patterns, Upcoming Windows, the in-window paths, Seasonal Rank and their group calls on any metric instead of price: a multiple (P/FFO, EV/EBITDA), a yield or cap rate, an estimate, short interest or a macro series.",
    read: "Price is the default. On a metric, a change is measured as a % change (multiples) or a level change (bp for yields and other percent metrics, the metric's own units otherwise); the toggle next to the picker overrides it. Bullish / Bearish become Cheapening / Richening on valuation metrics (a falling multiple or a rising yield is cheapening) and Rising / Falling on other metrics, with green on the cheapening side.",
    note: "Periods, Quarterly, Monthly, Event Returns and Regimes stay on price for now. Basket and pair rows are price only for now and are left out of a metric run. Series that update quarterly or less often are blocked (a calendar study would mostly reflect the reporting calendar).",
  },
  "perf-metric-price-only": {
    does: "This view still runs on price: the metric picked for the Seasonal views applies only to Seasonal Patterns and Seasonal Rank for now.",
  },
  "perf-metric-summary": {
    does: "What the Seasonal views are measuring: the metric, how its change is measured (% or level, with the unit) and what the two directions are called.",
  },
  "perf-metric-gate": {
    does: "How often the chosen metric changes value, checked on a sample of the scope's own series of it.",
    read: "Quarterly or sparser series are blocked for seasonal studies; semi-monthly series (short interest) and series that rarely change get a warning.",
  },
  "perf-metric-composites": {
    does: "Basket and pair rows run on price only for now, so they are left out while a metric is picked. Switch the picker back to Price to see them.",
  },
  "perf-metric-missing": {
    does: "Names in scope that have no series for the chosen metric (for example names outside the workbook, which have price only). They are left out, never filled in with price.",
  },
};

registerHints(PERF_GROUP_HINTS, PERF_GROUP_EXPLAINERS, HINT_PAGE);
registerHints(PERF_METRIC_HINTS, undefined, HINT_PAGE);
