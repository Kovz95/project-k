// Seasonal Patterns › Group calls hints (docs/seasonal-group-calls-plan.md G1; catalog rules in
// docs/control-hints-plan.md). Keyed by data-testid (templated buttons by their base id).
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["event-lab", "performance"],
  name: "Seasonal group calls",
  prefix: "sgc",
  files: ["client/src/components/seasonal/SeasonalGroupCalls.tsx"],
};

export const SEASONAL_GROUP_HINTS: HintCatalog = {
  "sgc-toggle": { does: "Show or hide the group calls: which classification groups the live and upcoming seasonal windows favour." },
  "sgc-lookahead": {
    does: "How far ahead 'upcoming' reaches: windows starting within 7, 14 or 30 days.",
    read: "Live windows are always included. A longer look-ahead adds more votes but blurs the period.",
  },
  "sgc-ex": {
    does: "Also scan every name ÷ the equal-weight rest of the scope, so a bullish window means 'beats everything else' rather than 'goes up'.",
    read: "This is the main source of relative calls. Plain price windows often all point the same way (in mid-November all 45 live / upcoming windows on prod were bullish), and then no group can stand out. Takes ~half a minute the first time (one close series per name), then it is cached.",
  },
  "sgc-level": {
    does: "Which classification level the table below lists (FactSet: six levels; Bloomberg BICS: four).",
    read: "Greyed levels put every name in scope into one group, so there is nothing to compare.",
  },
  "sgc-section": { does: "Table rows for windows live now, or for windows starting within the look-ahead." },
  "sgc-validate-run": {
    does: "Walk forward through past years: on the 1st and 15th of each month, mine each name's vs-scope windows from years up to Y−2 only, make the calls exactly as this panel does, and score them on what the group then did vs the rest of scope.",
    read: "Compared with two placebos: the same call six months later, and a random group of the same size over the same period. Takes ~half a minute.",
  },
  "sgc-validate-cancel": { does: "Stop the walk-forward check." },
  "sgc-pairs-scope": {
    does: "Fill the page's pair set from the scope: every name as a leg (up to 32 legs = 496 pairs; a bigger scope is spread evenly across the finest classification groups). Pairs you added one by one stay.",
    read: "Pair windows become relative votes (bullish A/B = A +1, B −1). The pairs also appear in the tables below, like any pair set. Scanning hundreds of pairs takes a while.",
  },
  "sgc-in-toggle": {
    does: "Show who leads or lags inside each sub-industry: windows on each name ÷ the other members of its own group, live and upcoming.",
    read: "Descriptive only: a name beating its own peers says nothing about the group vs the rest, so these never feed the group calls.",
  },
  "sgc-bear-widen": {
    does: "Widen the bear end of each call's range (the group's excess return over the period, 20th / median / 80th percentile of past years) in log space: ×1.5 / ×2 / ×2.25.",
    read: "Fitted on prod 2026-11-13 (684 group-periods): the raw range had 33.2% of outcomes below it, 39.2% inside, 27.6% above; ×2.27 would have put 20% below, so ×2.25 is the default. The bull end is also too narrow (27.6% above vs 20%). Validate re-fits for your settings. Ranges need the vs-scope windows on.",
  },
  "sgc-bull-widen": {
    does: "Widen the bull end of each call's range in log space: (1 + bull)^k - 1 when the bull is above zero (×1.5 / ×1.75 / ×2 / ×2.25).",
    read: "The raw bull end had 27.6% of outcomes above it on prod (target 20%); the fit was ×1.73, so ×1.75 is the default (with bear ×2.25). Validate re-fits both for your settings.",
  },
  "sgc-export": { does: "Download every group row (all levels, sections and window types) with its votes, p and q." },
};

export const SEASONAL_GROUP_EXPLAINERS: ExplainerCatalog = {
  "sgc-explain": {
    title: "How a group call is made",
    intro: "Every live or upcoming window on the page becomes a vote (weight = |t| capped at 4, halved). Votes are added up per group at each classification level, and a group is called only when its votes are broad and more one-sided than the whole pool in the same period.",
    rows: [
      { label: "vs rest of scope", does: "A window on name ÷ equal-weight rest of the scope. Bullish = the name tends to beat everything else then.", reads: "The cleanest 'outperform' evidence." },
      { label: "Pair windows", does: "A ÷ B windows from the page's pair set. Bullish = A +1 and B −1.", reads: "Breadth is judged against the group's names that are legs in the pair set (at least 2 of them voting, and 40% of its legs). A call must not rest on one other group: 'Office loses only to Storage' is Storage's call, not Office's." },
      { label: "Price windows", does: "Plain windows on each name. Bullish = goes up.", reads: "Often the market's own seasonality: if everything is bullish, no group stands out." },
      { label: "Call", does: "≥ 3 voting names, ≥ 40% of the group, and q ≤ 0.10 after a permutation test (shuffle which group each name belongs to) and Benjamini–Hochberg across every test.", reads: "Lean = p ≤ 0.10 but not after the multiple-testing correction: could be chance." },
    ],
    finding: "Validated 2026-11-13 on prod (walk-forward, 249 check dates 2016–2026, windows mined from years ≤ Y−2, two-sided permutation p, non-overlapping outcomes): no calls in ten years; 10 leans came true 40% of the time (mean −0.7%, t −1.1) — no edge. Read the panel as where seasonal evidence clusters, not a forecast.",
    more: "docs/seasonal-group-calls-plan.md",
  },
};

registerHints(SEASONAL_GROUP_HINTS, SEASONAL_GROUP_EXPLAINERS, HINT_PAGE);
