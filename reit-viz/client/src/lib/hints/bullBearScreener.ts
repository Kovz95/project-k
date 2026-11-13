// Valuation Screener › Bull / Bear tab hints (docs/bull-bear-multiple-plan.md B2; catalog rules
// in docs/control-hints-plan.md). Keyed by data-testid (Seg buttons and per-row links by base id).
// The four-anchor explainer is shared with the Workbench lens (lib/hints/bullBear.ts, "bb-anchors").
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";
import { BULL_BEAR_HINTS, BULL_BEAR_EXPLAINERS } from "./bullBear";

export const HINT_PAGE: HintPageSpec = {
  routes: ["valuation-screener", "attribution-screener", "pd-screener"],
  name: "Valuation Screener · Bull / Bear",
  prefix: "bbs",
  files: ["client/src/components/valuation/BullBearScreenerTab.tsx"],
  // Per-row links and sortable headers say what they do in their own text.
  exempt: ["bbs-open-charts", "bbs-open", "bbs-sort"],
};

const same = (k: string) => BULL_BEAR_HINTS[k];

export const BULL_BEAR_SCREENER_HINTS: HintCatalog = {
  "bbs-period": same("bb-period"),
  "bbs-band": same("bb-band"),
  "bbs-horizon": same("bb-horizon"),
  "bbs-lookback": same("bb-lookback"),
  "bbs-peers": {
    ...same("bb-peers"),
    note: "Peers are drawn from the whole workbook universe, not just the scope above — screening one sub-industry still compares each name with its full peer group (so the load covers more names than the scope).",
  },
  "bbs-shock": same("bb-shock"),
  "bbs-anchors-toggle": {
    does: "Show each anchor's bear–bull range as its own column (✗ = computed but not in the blend).",
  },
  "bbs-run": {
    does: "Load P/FFO for the scope plus its peers, then compute every name's bear / mid / bull, Skew and implied prices.",
    read: "Loads are cached for the session: changing band, horizon, lookback or the 10Y move and running again only recomputes. Changing the multiple (FY1 / FY2 / LTM) reloads.",
  },
  "bbs-cancel": { does: "Stop the run; rows from the last finished run stay." },
  "bbs-export": { does: "Download the visible rows (after filters, in the current sort) as CSV, with every anchor's range and your multiples." },
};

export const BULL_BEAR_SCREENER_EXPLAINERS: ExplainerCatalog = { "bb-anchors": BULL_BEAR_EXPLAINERS["bb-anchors"] };

registerHints(BULL_BEAR_SCREENER_HINTS, BULL_BEAR_SCREENER_EXPLAINERS, HINT_PAGE);
