// MA Slope Inflections hints for the M5 metric control (docs/metric-expansion-plan.md §3.12;
// catalog rules in docs/control-hints-plan.md). Keyed by data-testid / Hinted id. Only the
// ma-slope-metric control is catalogued so far; the tables carry their column hints through
// lib/maSlopeColumns (which add "Slope turns on {metric} · returns on price" on metric runs).
import { registerHints, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["ma-slope"],
  name: "MA Slope · slope metric",
  prefix: ["ma-slope-metric"],
  files: ["client/src/pages/MaSlope.tsx"],
};

export const MA_SLOPE_HINTS: HintCatalog = {
  "ma-slope-metric": {
    does: "What the moving average and its slope flips are computed on: price (default) or any metric the app holds — P/FFO, a yield, FFO FY2, short interest. The scan, the deep-dive sweep, the shootout and the conditioners all follow it.",
    read: "Slope turns on the metric, returns on price: % up, avg return, vs normal, t-stat, Edge × sample and the holdout edge are all measured on the stock's price after each flip. The metric is read as of its own dates and carried onto the price dates (weekly / monthly bars take it as of the bar's last day), never earlier.",
    note: "Hourly bars and pair ratios stay on price, so a metric switches Hourly off and pair rows show the reason. Quarterly series are refused (and monthly ones except on monthly bars); names without the metric, or whose metric has stopped updating, say so. Plot is off on metric rows (it would draw the price MA); Chart still sends the flip dates. Evaluate in MA Cross opens on price, because MA Cross can't take a metric yet. Switching the metric clears the results; run again. The nightly alert keeps the metric.",
  },
};

registerHints(MA_SLOPE_HINTS, undefined, HINT_PAGE);
