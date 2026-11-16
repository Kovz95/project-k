// Shared plain-English headers + hover text for the price-attribution tables
// (docs/plain-english-headers-plan.md §C1–C4, C8–C9). One wording for the same
// concept on the Workbench Attribution table / Runs / Compare › Valuation, the
// Valuation Screener › Attribution tab and the verdict backtest modal.
//
// Units matter here (plan §4a): the Workbench tables show the price move as a
// SIMPLE % change while re-rating and revisions are LOG % changes, so they do not
// add up there; the Screener's price move is log %, where they add up exactly.
import type { ColHelp } from "@/lib/columns/types";
import { G, GH } from "@/lib/columns/glossary";

export const ATTR_HEAD = {
  priceMoveSimple: (win?: string) => `Price move${win ? ` ${win}` : ""} (simple %)`,
  priceMoveLog: (win?: string) => `Price move${win ? ` ${win}` : ""} (log %)`,
  rerating: "Re-rating (log %)",
  revisions: "Revisions (log %)",
  shareFromRerating: "% from re-rating",
  moveSplit: "Move split",
  driversAgree: "Drivers agree?",
  driverState: "Driver state",
  richness: G.richness,
} as const;

const winTxt = (win?: string) => (win ? `the ${win} window` : "the window");

export const ATTR_HELP = {
  priceMoveSimple: (win?: string): ColHelp => ({
    does: `Simple % price change over ${winTxt(win)}: last close ÷ start close − 1.`,
    read: "Not a log change, so it does not equal Re-rating + Revisions exactly (those two are log %); the gap grows with the size of the move.",
  }),
  priceMoveLog: (win?: string): ColHelp => ({
    does: `Price change over ${winTxt(win)}, in log % (ln of last ÷ start close × 100).`,
    read: "Equals Re-rating + Revisions exactly.",
  }),
  rerating: (win?: string): ColHelp => ({
    does: `Change in the valuation multiple over ${winTxt(win)}, in log % (ln of multiple now ÷ multiple at the start × 100).`,
    read: "Positive = the multiple expanded (price rose more than estimates).",
  }),
  revisions: (win?: string): ColHelp => ({
    does: `Change in the consensus estimate over ${winTxt(win)}, in log %.`,
    read: "Positive = estimates were raised. With FY roll adj on, the February fiscal-year roll step is booked to the multiple, not here.",
  }),
  shareFromRerating: (): ColHelp => ({
    does: "How much of the move came from the multiple: |Re-rating| ÷ (|Re-rating| + |Revisions|), 0–100.",
    read: "100 = all from the multiple, 0 = all from estimates, 50 = evenly split.",
  }),
  moveSplit: (): ColHelp => ({
    does: "Bar of the move split: blue = multiple (re-rating), amber = estimate (revisions).",
    read: "A dark shade = that part was negative.",
  }),
  driversAgree: (): ColHelp => ({
    does: "aligned = re-rating and revisions moved the same way; offsetting = they moved opposite ways.",
  }),
  richness: (lookback = "trailing 5Y (or the available history when shorter)"): ColHelp => ({
    ...GH.richness(lookback),
    read: "100 = the most expensive it has been in that history, 0 = the cheapest.",
  }),
} as const;
