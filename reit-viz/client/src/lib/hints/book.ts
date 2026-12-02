// Long/Short Book control hints (docs/control-hints-plan.md). Keyed by data-testid;
// per-row testids (`book-flip-long-O`) are keyed by their base. Method:
// lib/bookCorr.ts (kernel) + lib/bookCorrLoad.ts (prices).
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["book"],
  name: "Long/Short Book", prefix: "book",
  files: ["client/src/pages/Book.tsx"],
};

const RHO = "Pearson correlation of log returns over the lookback (1 = move together, 0 = unrelated, −1 = opposite). Each pair uses the bars both names have and needs at least half the window.";

export const BOOK_HINTS: HintCatalog = {
  // ── Settings ──────────────────────────────────────────────────────────────
  "book-window": { does: "How far back the correlations look, in trading days.", read: "Shorter = the current regime; longer = steadier, slower to notice a change." },
  "book-freq": {
    does: "Correlate daily or weekly returns.",
    note: "Weekly lines up markets that trade at different hours (a US name vs a European or Asian one), which daily bars understate.",
  },
  "book-topk": { does: "How many correlated names each position lists." },
  "book-hide-book": { does: "Leave names you already hold out of each position's list, so it shows only new candidates (hedges for a long, offsets for a short)." },
  "book-filter-note": {
    does: "Your book is a filter everywhere: Ranking and every page's filter row, ticker picker and Universe table get a “Book” choice with Long and Short.",
    read: "It always matches this page: add, flip or remove a name here and every Book filter follows. Ranking can also group by Book and marks book names with L / S.",
    note: "Read-only outside this page. Only names the other page lists can match (an off-universe symbol like SPY is in the book but on no REIT table).",
  },
  "book-refresh": { does: "Reload every price series (the page keeps loaded prices while it stays open) and recompute." },
  "book-run": { does: "Correlate the book against this large scope now.", note: "Past 600 names the page waits for Run instead of recomputing on every edit." },

  // ── Positions ─────────────────────────────────────────────────────────────
  "book-add-input": {
    does: "Type one or more tickers (comma or space separated) and press Enter to add them to this side.",
    note: "Any symbol works: workbook names, Global names, or any Yahoo ticker. A name on the other side moves over with its date, size and note.",
  },
  "book-add-btn": { does: "Add the typed tickers to this side, dated today." },
  "book-weight": { does: "Position size in % of capital (optional).", read: "Fills the long / short / net / gross totals above the tables." },
  "book-flip": { does: "Move the name to the other side, keeping its date, size and note." },
  "book-remove": { does: "Take the name out of the book." },
  "book-note": { does: "Write the thesis or plan for this position (why, catalyst, exit)." },
  "book-note-text": { does: "The note text; saved when you press Save or close the box." },
  "book-note-save": { does: "Save the note." },

  // ── Position columns ──────────────────────────────────────────────────────
  "book-col-ticker": { does: "Symbol and company name." },
  "book-col-size": { does: "Your size in % of capital, if set." },
  "book-col-added": { does: "The day you put the position on. Edit it to backdate.", read: "The P&L column starts at that day's close (or the last close before it)." },
  "book-col-pnl": {
    does: "Price return since the added date, signed for the side: a short gains when the price falls.",
    note: "From daily closes, dividends excluded. Blank when there is no close within a week before the added date.",
  },
  "book-col-pnl1d": { does: "The last bar's price change, signed for the side." },
  "book-col-top": {
    does: "The names this position moves with most, highest correlation first. Click one to chart the ratio, add it to the book, or list its own neighbours.",
    read: `${RHO} L / S marks a name already in your book.`,
    note: "Correlation is not a hedge ratio: a high ρ names a candidate pair; size it on volatility or beta.",
  },
  "book-col-hedge": {
    does: "For a long, the short in your book it moves with most; for a short, the long it moves with most.",
    read: "High ρ = that position offsets this one. Low or none = this position is unhedged inside the book.",
  },
  "book-nb": { does: "A correlated name: click to chart the ratio, add it as a long or short, or list its neighbours." },
  "book-nb-add-long": { does: "Add this name to your longs, dated today." },
  "book-nb-add-short": { does: "Add this name to your shorts, dated today." },
  "book-nb-lookup": { does: "Show this name's own most correlated names in the lookup panel." },

  // ── Pairs inside the book ─────────────────────────────────────────────────
  "book-pairs-all": { does: "Every pair of names in the book." },
  "book-pairs-hedge": { does: "Only long-vs-short pairs.", read: "High ρ = the short offsets the long's market and sector moves; what's left is the spread you meant to own." },
  "book-pairs-same": { does: "Only pairs on the same side (two longs or two shorts).", read: "High ρ = really one bet held twice: the risk adds up, not diversifies." },
  "book-pcol-pair": { does: "The two names; L / S shows each one's side." },
  "book-pcol-kind": { does: "Long vs short = a hedge; two longs or two shorts = the same bet." },
  "book-pcol-rho": { does: RHO },
  "book-pcol-n": { does: "Returns both names have in the window (the sample behind ρ)." },

  // ── Lookup ────────────────────────────────────────────────────────────────
  "book-lookup-input": { does: "Type any ticker and press Enter to list the names it moves with most in this scope.", note: "Nothing is saved; it doesn't touch the book." },
  "book-lookup-btn": { does: "List the typed ticker's most correlated names." },
  "book-lookup-clear": { does: "Clear the lookup." },
  "book-lookup-add-long": { does: "Add the looked-up name to your longs." },
  "book-lookup-add-short": { does: "Add the looked-up name to your shorts." },
  "book-lookup-row-long": { does: "Add this name to your longs." },
  "book-lookup-row-short": { does: "Add this name to your shorts." },
};

export const BOOK_EXPLAINERS: ExplainerCatalog = {
  "book-view": {
    title: "Long/Short Book",
    intro: "List what you're long and short. For each name the page finds what it trades with, inside the book and in the scope you pick (the workbook, or any Global group).",
    rows: [
      { label: "Top correlated", does: "Each position's most correlated names in the scope plus your book.", reads: "A long's top names are short candidates that would hedge it; for a short, long candidates." },
      { label: "Best hedge in book", does: "The other-side position each name moves with most.", reads: "Low = unhedged inside the book." },
      { label: "Pairs inside your book", does: "Every pair of positions with its correlation.", reads: "Long vs short with high ρ = a working hedge. Two longs (or shorts) with high ρ = the same bet twice." },
      { label: "Most correlated with", does: "A lookup for any ticker, saved nowhere.", reads: "Answers “what moves with X?”" },
      { label: "Pairs in the scope", does: "The most correlated pairs among every name in the scope.", reads: "Correlation › Matrix has the full grid." },
    ],
    more: "Correlation = Pearson on log returns (daily or weekly), pairwise overlap, same sources as Correlation's group runs. lib/bookCorr.ts",
  },
};

registerHints(BOOK_HINTS, BOOK_EXPLAINERS, HINT_PAGE);
