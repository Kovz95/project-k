// Macro › Regime quadrants hints for the metric control (docs/metric-expansion-plan.md §3.8;
// catalog rules in docs/control-hints-plan.md). Keyed by data-testid. Only the mreg-*
// controls are catalogued so far; the table headers carry inline hints.
import { registerHints, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["regime"],
  name: "Macro Regime · metric",
  prefix: "mreg",
  files: ["client/src/pages/MacroRegime.tsx"],
};

export const MACRO_REGIME_HINTS: HintCatalog = {
  "mreg-metric": {
    does: "Run the per-regime stats (cards and per-ticker table) on any metric instead of price: what P/FFO, a yield, an estimate or short interest did in Goldilocks, Reflation, Stagflation and Deflation months.",
    read: "Price is the default. Multiples default to the % change (\"Ann. change in regime %\"); yields and other percent metrics to the level change in bp (\"Avg monthly change (bp)\", with no Sharpe). The toggle next to the picker overrides it. Green is the favourable side: a falling multiple or a rising yield (cheapening).",
    note: "Monthly changes need a series that updates at least monthly: quarterly series are left out. Names outside the workbook have price only and are left out of a metric run, never priced.",
  },
  "mreg-sharpe-note": { does: "Why the Sharpe column is missing: a level change (bp) has no return to divide by volatility." },
  "mreg-metric-skips": { does: "Names left out of this metric run: no series for the metric, or a series that updates less than monthly. Hover for the tickers." },
};

registerHints(MACRO_REGIME_HINTS, undefined, HINT_PAGE);
