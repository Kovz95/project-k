// Event Lab › Event Study hints for the M4 metric controls (docs/metric-expansion-plan.md §3.9;
// catalog rules in docs/control-hints-plan.md). Keyed by data-testid. Only the study-outcome-*
// (outcome metric) and study-mc-* (metric-condition trigger) controls are catalogued so far;
// the tables carry their column hints through lib/studyColumns / lib/forwardStatsColumns.
import { registerHints, type HintCatalog, type HintPageSpec } from "./types";
import { SHARED_PICKER_HINTS } from "./sharedPickers";

export const HINT_PAGE: HintPageSpec = {
  routes: ["event-lab", "price-action"],
  name: "Event Study · outcome + metric condition",
  prefix: ["study-outcome", "study-mc"],
  files: ["client/src/pages/eventlab/StudyFamily.tsx"],
};

export const EVENT_STUDY_HINTS: HintCatalog = {
  // The page also mounts the shared Cancel button; same text as the shared catalog.
  "shared-run-cancel": SHARED_PICKER_HINTS["shared-run-cancel"],
  "study-outcome": {
    does: "What the forward stats measure after each event: price (default) or the change in any metric — P/FFO, FFO FY2, a yield, short interest, a macro series. The trigger still decides the event dates.",
    read: "Multiples default to the % change; yields and other percent metrics to the level change in bp (a yield going 4.00% → 4.40% reads +40bp); the toggle next to the picker overrides it. Avg / median / std dev / any-day columns, the path, the distributions, the cross-section and every event log then read in that unit, and '% up' becomes '% rose' (or '% richened' / '% cheapened' on valuation metrics). Colours follow the metric: on a multiple a rise (richening) is red.",
    note: "Pair studies stay on the price ratio. The opening-gap trigger needs price opens, so it is off while the outcome is a metric. Names with no series for the metric show \"no <metric>\" and never fall back to price; names outside the workbook are left out. Changing the outcome clears the results; run again.",
  },
  "study-mc-metric": {
    does: "The metric the condition tests (any metric the app holds). It is independent of the outcome: trigger on P/FFO z ≤ −2, measure price after it.",
    read: "Values are read as of their own dates and carried forward onto the bars, so a quarterly print fires on the first bar at or after its date, never earlier.",
  },
  "study-mc-op": {
    does: "What fires: the metric crossing a level (up or down), its rolling z-score passing ±k, a σ move of at least k in its change unit, or a new 52-week high / low.",
    read: "Every test fires on the bar the condition TURNS true, then waits out the cooldown, so a z-score that stays below −2 for a month is one event. Crossings and 52-week extremes work on any series; z-score and σ move need a daily-ish series and are refused (no events, with the reason) on quarterly or step-held ones.",
  },
  "study-mc-threshold": {
    does: "The level the metric must cross, in its displayed units (P/FFO 15 = 15×; Dividend Yield 4.5 = 4.5%).",
    read: "Crosses above fires on the first value at or above the level after one below it; crosses below the reverse.",
  },
  "study-mc-k": {
    does: "How many standard deviations: the z-score threshold (z ≥ k or z ≤ −k) or the size of the σ move.",
    read: "z = (value − trailing mean) ÷ trailing std dev over the window, excluding today. σ move = today's change ÷ the trailing std dev of changes (% change for multiples, bp for yields).",
  },
  "study-mc-window": {
    does: "Trailing window, in bars of the run's frequency, for the z-score's mean / std dev or the σ of changes.",
    read: "252 daily bars = one year. Needs 60% of the window filled before anything fires.",
  },
  "study-mc-direction": { does: "Which σ moves count: either direction, rises only or falls only." },
  "study-mc-cooldown": {
    does: "Bars after a firing during which a new firing is ignored (0 = none).",
    read: "Stops a condition that flickers on and off from stacking overlapping events; a condition that simply stays true never refires anyway.",
  },
  "study-mc-density": {
    does: "How often the condition's metric updates for the sample name, and whether this condition can run on it.",
    read: "Blocked = z-score / σ move on a series that updates monthly or less often, or has too few real changes in the window.",
  },
};

registerHints(EVENT_STUDY_HINTS, undefined, HINT_PAGE);
