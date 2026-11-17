// Event Lab › Earnings reaction hints for the R1 metric control (docs/metric-expansion-partial-plan.md
// P1; catalog rules in docs/control-hints-plan.md). Keyed by data-testid. Only the earnings-measure-*
// control is catalogued so far; the tables carry their column hints through lib/earningsColumns /
// lib/forwardStatsColumns.
import { registerHints, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["earnings-reaction", "event-lab"],
  name: "Earnings reaction · measure",
  prefix: ["earnings-measure"],
  files: ["client/src/pages/eventlab/EarningsFamily.tsx"],
};

export const EARNINGS_REACTION_HINTS: HintCatalog = {
  "earnings-measure": {
    does: "What the forward stats, the average post-print path, the matched prints' Fwd columns and the Screen's median / % / vs-all-prints columns measure: price (default) or the change in any metric across the print — e.g. P/FFO re-rating, the FFO FY2 revision, a dividend yield, short interest.",
    read: "On a metric each figure is its change from the close BEFORE the reaction bar (its last value before the market saw the print) to h trading days after the reaction bar, so the jump at the print itself is included. Multiples default to % change; yields and other percent metrics to the level change in bp (a yield going 4.00% → 4.40% reads +40bp); the toggle next to the picker overrides it. '% up' becomes '% rose' ('% richened' / '% cheapened' on valuation metrics). The metric is read as of each date, never ahead.",
    note: "Which prints exist (FMP / workbook dates), the reaction bar, the reaction-day move, the open gap, BMO / AMC and the run-up stay on price, and the reaction band still matches on the price reaction. Follow / Fade is hidden on a metric (its thresholds are tuned for price %), and the nightly alert stays price-only. Pooled peers use the same metric; names with no series for it are left out, never measured on price. The Relative-to and pair views stay on the price ratio. Changing the measure clears the Screen; run it again.",
  },
};

registerHints(EARNINGS_REACTION_HINTS, undefined, HINT_PAGE);
