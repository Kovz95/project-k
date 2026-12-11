// Reversion Scanner hints for the M5 metric control (docs/metric-expansion-plan.md §3.11; catalog
// rules in docs/control-hints-plan.md). Keyed by data-testid / Hinted id. Only the scanner-metric
// control is catalogued so far; the tables carry their column hints inline (ColHead).
import { registerHints, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["scanner"],
  name: "Reversion Scanner · signal metric",
  prefix: ["scanner-metric"],
  files: ["client/src/pages/Scanner.tsx"],
};

export const SCANNER_HINTS: HintCatalog = {
  "scanner-metric": {
    does: "What the four signals read: price (default) or any metric the app holds. On a metric the rolling z, % from the 200-day average, RSI(14) and percentile are computed on that metric (\"z of P/FFO FY2\" is the classic valuation scan); the forward returns, % worked, quality, Trade and targets stay on the stock's price.",
    read: "The Bucket column says which side of its usual range the metric is on (rich / cheap for valuation metrics, high / low otherwise). On a yield or cap rate a high reading is cheap, so % reverted counts price RISES from high buckets. The metric is read as of its own dates and carried onto the price dates, never earlier; each name needs 250 bars once aligned.",
    note: "Singles only: Pairs scan the price ratio. Names outside the workbook, names without the metric, a metric that has stopped updating, and quarterly or monthly series (daily signals would mostly read the reporting calendar) are listed as skipped with the reason; the chip shows how often the series updates. Switching the metric clears the table; run again. Replay and the nightly alert use the same metric.",
  },
  // Drill-down bucket table headers (ColHead hintId=…). The page passes these hints inline too
  // (the price-range one changes with the metric); the catalog keeps the price text.
  "col-scan-bucket-label": { does: "A range of the signal; ▶ = the range today's reading is in." },
  "col-scan-bucket-n": { does: "Past days whose signal reading fell in this range.", read: "Greyed under 20 (too few to use)." },
  "col-scan-bucket-price": { does: "The $ prices this bucket maps to given today's mean and spread.", read: "RSI buckets show — (RSI has no single price). On a metric run the column shows that metric's levels instead." },
  "col-scan-bucket-quality": { does: "Bucket quality on the 20-day horizon: |avg 20d move| × (% reverted 20d − 50) × log10(n + 1) ÷ 100.", read: "Bigger = a larger, more reliable move. Negative = the bucket tended to keep going rather than revert. Needs n ≥ 20." },
};

registerHints(SCANNER_HINTS, undefined, HINT_PAGE);
