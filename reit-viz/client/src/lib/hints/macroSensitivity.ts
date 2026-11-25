// Macro › Sensitivity hints for the Y-metric control (docs/metric-expansion-plan.md §3.7;
// catalog rules in docs/control-hints-plan.md). Keyed by data-testid. Only the msens-y-*
// controls are catalogued so far; the rest of the page carries inline column hints.
import { registerHints, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["macro-sensitivity"],
  name: "Macro Sensitivity · Y metric",
  prefix: "msens-y",
  files: ["client/src/pages/MacroSensitivity.tsx"],
};

export const MACRO_SENS_HINTS: HintCatalog = {
  "msens-y-metric": {
    does: "What each name's regression explains: its price (default) or the change in any metric it holds — a multiple (P/FFO, EV/EBITDA), a yield or cap rate, an estimate, short interest.",
    read: "Multiples default to the % change (β = % change in the multiple per +100bp of a rate factor); yields and other percent metrics default to the level change in bp (β = bp of the yield per bp of the factor, so 1.0 means one-for-one); a level change in anything else is in the metric's own units (β per +100bp). The toggle next to the picker overrides it. Beta, R² and correlation then describe the metric's change, not the stock's return.",
    note: "A series that updates quarterly runs only at Quarterly sampling, a monthly one at Monthly or Quarterly; names with no series for the metric (outside the workbook) are skipped, never priced. The market control stays a price return.",
  },
  "msens-y-summary": { does: "What Y is on this run and the unit the betas are in." },
};

registerHints(MACRO_SENS_HINTS, undefined, HINT_PAGE);
