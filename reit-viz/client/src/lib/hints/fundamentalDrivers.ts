// Event Lab › Drivers hints for the R1 metric control (docs/metric-expansion-partial-plan.md P2;
// catalog rules in docs/control-hints-plan.md). Keyed by data-testid. Only the drivers-ymetric-*
// control is catalogued so far; the tables carry their column hints through lib/driversColumns.
import { registerHints, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["fundamental-drivers", "event-lab"],
  name: "Drivers · reaction measured on",
  prefix: ["drivers-ymetric"],
  files: ["client/src/pages/eventlab/DriversFamily.tsx"],
};

export const FUNDAMENTAL_DRIVERS_HINTS: HintCatalog = {
  "drivers-ymetric": {
    does: "What the regression's y is: the price reaction (default) or a metric's change across the print — e.g. the P/FFO re-rate or the FFO FY2 revision — regressed on each KPI reading.",
    read: "On a metric, y = the metric's value on the close BEFORE the reaction bar vs its value on the reaction bar (Reaction day) or 5 / 20 / 60 trading days after it, per the change rule: % change for multiples, level change in bp for yields (4.00% → 4.40% = +40bp), level for series that can go below zero; the toggle overrides it. The slope (re-rate per +1σ), correlation, rank correlation, t, % same direction and implied re-rate then read in that unit. The metric is read as of each date, never ahead.",
    note: "The Open gap horizon and Excess vs a benchmark need price, so they are off on a metric. The KPI readings (x) and the pooled view's within-name z are unchanged. Names with no series for the metric are skipped and listed. Changing it clears the table; the Ticker view re-runs by itself, the Group view needs Run.",
  },
};

registerHints(FUNDAMENTAL_DRIVERS_HINTS, undefined, HINT_PAGE);
