// Sigma › Live "Past moves" hints (docs/sigma-analogs-plan.md §1.4, control-hints
// catalog rules in docs/control-hints-plan.md). Keyed by data-testid.
import { THIN_N } from "@/lib/sigmaAnalogs";
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

// Only the Past-moves controls are catalogued here; the rest of the Sigma tab is control-hints T4.
export const HINT_PAGE: HintPageSpec = {
  routes: ["sigma-move", "event-lab"],
  name: "Sigma › Past moves", prefix: ["sigma-analog", "sigma-study"],
  files: ["client/src/pages/eventlab/SigmaFamily.tsx", "client/src/components/eventlab/SigmaAnalogPanel.tsx"],
};

const LIVE_NOTE = "σ today is live and unfinished; analogs are close-to-close days, so read them as 'if it closes here'.";

export const SIGMA_HINTS: HintCatalog = {
  "sigma-analog-match": {
    does: "Which past days count as 'this type of move': a band around today's |σ| (±0.5σ, never narrower than 1σ wide) or every day at least this big.",
    read: "Band is what a trader means by 'a 3σ day' — it keeps 6σ crashes out. At-least is the old floor semantics of the study hand-off.",
  },
  "sigma-analog-direction": {
    does: "Same: only past days that moved the way today did. Either: both directions, with continuation still measured against today's sign.",
  },
  "sigma-analog-earnings": {
    does: "Drop past days within ±1 trading day of an earnings date (on by default).",
    read: "Most big REIT days are prints; a non-earnings 3σ day is a different animal. The panel strikes excluded days instead of hiding them when this is off.",
  },
  "sigma-analog-n": {
    does: "How many past days match today's move. Click to open the list, the stats and the average path.",
    read: "Rows under 1σ today show '<1σ': a 0.4σ day is not a move, so nothing is matched.",
    note: `Fewer than ${THIN_N} greys the numbers and drops the row from the analog sorts — read as anecdote, not odds.`,
  },
  "sigma-analog-1": {
    does: "Median next-day return after those past moves, with the share that kept going in today's direction underneath.",
    read: "A high 'continues' share on a down move means it tended to keep falling; a low one means it tended to snap back. Compare with the Base column in the panel.",
    note: LIVE_NOTE,
  },
  "sigma-analog-5": { does: "Median 5-day return after the past moves, with the continuation share underneath.", note: LIVE_NOTE },
  "sigma-analog-20": { does: "Median 20-day return after the past moves, with the continuation share underneath.", note: LIVE_NOTE },
  "sigma-analog-live-note": { does: LIVE_NOTE },
  "sigma-analog-busy": { does: "Past moves are being computed for the rows that have a σ-move; results fill in as each batch returns." },
  "sigma-study": {
    does: "Open the full Event Study for this move: same band (or floor), direction and σ window, auto-run, with distributions, the average path and a 60-day horizon.",
    note: "The study cannot exclude earnings days; the Past-moves columns can.",
  },
  "sigma-analog-panel-study": { does: "Open the full Event Study with this panel's band, direction and window." },
};

export const SIGMA_EXPLAINERS: ExplainerCatalog = {
  "sigma-analog": {
    title: "Past moves — what happened the last times this name moved like today",
    intro: "Each live row's σ-move is matched against the name's own history on the same trailing-σ definition (no look-ahead). Forward returns are measured from the matching day's close.",
    rows: [
      { label: "N", does: "Number of past days in the band (consecutive big days count once). Only rows at or above 1σ today are matched.", reads: `< ${THIN_N} = thin; greyed and excluded from sorts.` },
      { label: "Median", does: "Median simple return 1, 5 and 20 trading days after those days.", reads: "Size of the typical follow-through." },
      { label: "Continues", does: "Share of those forward moves with today's sign.", reads: "High = momentum, low = snap-back. Judge it against Base." },
      { label: "Base", does: "Unconditional share of all days moving in today's direction over the same history (panel only).", reads: "A 55 % 'continues' on a name that drifts that way 55 % of all days is nothing." },
      { label: "Band vs at-least", does: "Band = today's |σ| ± 0.5σ (min 1σ wide, floor 1σ). At-least = every day ≥ today's |σ| floored to 0.1σ.", reads: "Band is the default; at-least matches the old study hand-off." },
      { label: "Earnings", does: "Days within ±1 bar of an earnings date are dropped (default) or struck through in the panel.", reads: "Keeps prints from masquerading as technical moves." },
    ],
    finding: LIVE_NOTE + " History comes from the workbook close series (Yahoo-extended), so the sample is the full stored history, not the tab's lookback.",
    more: "docs/sigma-analogs-plan.md",
  },
};

registerHints(SIGMA_HINTS, SIGMA_EXPLAINERS, HINT_PAGE);
