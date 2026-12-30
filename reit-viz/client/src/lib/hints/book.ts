// Long/Short Book control hints (docs/control-hints-plan.md). Keyed by data-testid;
// per-row testids (`book-flip-long-O`) are keyed by their base. Method:
// lib/bookCorr.ts (kernel) + lib/bookCorrLoad.ts (prices).
import { registerHints, type ExplainerCatalog, type Hint, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["book"],
  name: "Long/Short Book", prefix: "book",
  files: [
    "client/src/pages/Book.tsx",
    "client/src/components/book/BookMatrix.tsx",
    "client/src/components/book/BookRatioGrid.tsx",
    "client/src/components/book/BookWholeGrid.tsx",
    "client/src/components/book/ratioParts.tsx",
    "client/src/components/book/BookFind.tsx",
    "client/src/components/book/BookBaskets.tsx",
  ],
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
  // ── The legs as baskets (docs/book-baskets-plan.md) ──────────────────────
  "book-baskets-weighting": {
    does: "How both legs' baskets are weighted: your sizes (each position's Size %), equal, market cap (as of each day) or inverse volatility.",
    read: "Within a leg the weights are shares of that leg, so how big each leg is against capital changes neither basket. A position with no size takes its side's average; a side with no sizes is equal weight.",
    note: "Saved for every device. The same baskets are in every basket picker as \"Book: longs\" and \"Book: shorts\".",
  },
  "book-baskets-rebalance": {
    does: "How often each basket goes back to its weights: every day (held at the weights), monthly, quarterly, or never (each name drifts with its price).",
    note: "Off for market cap, which reads the caps afresh every day.",
  },
  "book-baskets-chart-long": { does: "Open the long leg on Charts as one stock: candles, any indicator, weekly and monthly bars. Your Charts layout is kept and comes back with Restore." },
  "book-baskets-chart-short": { does: "Open the short leg on Charts as one stock. It is the shorts' own prices, so a rising chart is the shorts going up (against you)." },
  "book-baskets-chart-ratio": {
    does: "Open the long basket ÷ the short basket on Charts as a pair.",
    read: "Rising = your longs beating your shorts. It isn't your P&L when the two legs are different sizes.",
  },
  "book-settings": { does: "Lookback, daily or weekly bars, how many correlated names to list, hiding book names, the Compare against pool, and refreshing prices." },
  "book-compare-toggle": {
    does: "Where each position's top correlated names come from: the REIT workbook unless you change it. Click to change it.",
    read: "Your book is always included. Point it at a Global group (say, US Software) to see which of those names each position moves with.",
  },
  "book-compare-open": { does: "Open the Compare against pool under the header." },
  "book-compare-done": { does: "Close the Compare against panel (the pool stays as set)." },
  "book-grouprow": { does: "A classification group on this side of the book: its positions' total size and average P&L. Click to fold or open it." },
  "book-viewing": {
    does: "What's on screen: your live book (editable), a saved snapshot, or the book on any date.",
    read: "A snapshot or a past date is read-only: correlations end on that date, P&L shows up to then and since.",
    note: "“Pick a date…” rebuilds the book from snapshots and the automatic change log, which starts when this feature shipped.",
  },
  "book-viewing-date": { does: "The date to show the book for." },
  "book-snapshot-save": { does: "Save the book as it stands now as a dated snapshot, with an optional note. Pull it up later from Viewing." },
  "book-snapshot-date": { does: "The date the snapshot stands for (today, or an earlier day to backfill)." },
  "book-snapshot-note": { does: "An optional note shown next to the snapshot (e.g. pre-earnings)." },
  "book-snapshot-confirm": { does: "Save the snapshot." },
  "book-snapshot-replace": { does: "Overwrite the snapshot already saved for this date." },
  "book-snapshot-keep": { does: "Keep the existing snapshot and add this one beside it." },
  "book-snapshot-delete": { does: "Delete this snapshot (the live book is not touched)." },
  "book-back-live": { does: "Return to your live, editable book." },
  "book-restore": {
    does: "Make this past book your live book again.",
    note: "Your current book is saved as a snapshot first (“Before restoring …”), so you can undo it from Viewing.",
  },
  "book-tile-hedge": { does: "Average correlation between your longs and your shorts.", read: "High = the shorts offset the longs' moves; low = the book is mostly unhedged." },
  "book-tile-same": { does: "Average correlation between names on the same side (long with long, short with short).", read: "High = the same bet held several times: the risk adds up instead of diversifying." },
  "book-tile-pnl": {
    does: "The book's P&L: with sizes set, the sum of size × signed return (on capital); without sizes, the average position's signed return.",
    read: "Live: since each name's added date. On a snapshot or past date: since that date.",
  },
  "book-row-menu": { does: "Move the name to the other side, edit its note, or remove it." },
  "book-tab-lookup": { does: "List the names any ticker moves with most." },
  "book-tab-pairs": { does: "Every pair of your positions and how closely they move." },
  "book-tab-top": { does: "The most correlated pairs among every name in the Compare against pool." },
  "book-tab-find": {
    does: "Find a new short your longs beat, or a new long that beats your shorts: every name in the Compare against pool, judged on its ratio charts against the other leg of your book, the ones that pass first.",
  },
  "book-tab-matrix": { does: "Your longs against your shorts as a grid: each long ÷ short ratio chart (is the long beating the short?), or their correlations (does the short hedge the long?)." },
  "book-matrix-shape": {
    does: "Longs × shorts: longs down the side, shorts across the top. Whole book: every position against every other (correlations in four blocks; charts in rank order, or in four blocks with Longs, then shorts).",
    read: "Correlation: in a long × short cell a high ρ is good (the short moves with the long, so it hedges it); in the long × long and short × short blocks a high ρ means the same bet held twice. Charts: a row going up beats its column.",
  },
  "book-matrix-order": { does: "Book order, or most hedged first: rows by their average ρ to the other side, highest first, so the least hedged longs (and the shorts that cover least) sit last." },
  "book-matrix-weights": {
    does: "How the averages and the long-vs-short-leg figures weigh each name: its weight today in its leg's basket. It is the same choice as Legs as baskets above, so picking here changes both, and the leg chart and Charts' Book: longs and Book: shorts.",
    read: "Your sizes: each position's Size % as a share of its side (a blank size takes its side's average; no sizes = equal). Equal: every name the same. Market cap and inverse volatility: each name's weight in its basket today, as the basket index holds it.",
    note: "A pair counts by the two weights multiplied, and each leg's returns are its names' returns at those weights.",
  },
  "book-matrix-metric": {
    does: "Charts: each cell is the long ÷ the short as a ratio chart, marked up when the long is beating the short. Correlation: each cell is how closely the two move together (how well the short hedges the long).",
    read: "You want both: a short that moves with your longs (high ρ) and that your longs beat (charts going up).",
  },
  "book-ratio-judge": {
    does: "What counts as a chart going up: one of Pair Rank's judges, read on the long ÷ short price ratio, so a pair gets the call Pair Rank gives it.",
    note: "Ride relative strength (the default) reads the ratio's 3, 6 and 12-month moves, its 50- and 200-day averages and their slope, higher highs and lows, and fresh 6-month highs. Fade the extreme prefers the leg that is stretched low; Catch the break, a fresh breakout. Your HARSI pullback reads the chart's weekly and daily HARSI candles (the alert version, as your TradingView script draws them).",
  },
  "book-harsi-judge": {
    does: "Your HARSI pullback reads each chart's own candles, weekly and daily together, so it has no timeframe setting. A chart is up when all four parts of the long setup hold, down when all four of the short one do, else unclear.",
    read: "Long: the weekly HARSI candle has come back to within 10 of 0 after closing at 20 or more in the last 13 weeks; it closed green after a red one in the 2 before; price is above its 20-week EMA, or the 10- and 20-week EMAs are both up on 4 weeks ago; the daily HARSI candle closes at 0 or below. Short is the mirror.",
    note: "HARSI = Heikin-Ashi candles of the 14-bar RSI of the close, high and low, less 50 (the alert version, the same as your TradingView script). A ratio's candles are high ÷ high and low ÷ low. Only finished weeks count. The setup is rare: most charts are unclear, and the cell's hover says how many parts hold.",
  },
  "book-ratio-tf": { does: "Judge the daily charts, the weekly charts, or require both to go up (a pair is up only when its daily and its weekly chart agree)." },
  "book-ratio-pass": {
    does: "The share of charts that must go up: for a long, how many shorts it must beat; for a short, how many longs must beat it.",
    read: "80% = 8 of 10; with 11 shorts a long needs 9. An unclear chart counts as not up.",
  },
  "book-ratio-order": { does: "Book order, or most wins first: longs by how many shorts they beat, shorts by how many longs beat them, so the weakest long and the shorts your longs don't beat sit last." },
  "book-ratio-cell": {
    does: "The long ÷ the short over the last 6 months (the dotted line is where it started). ▲ up: the long is beating the short. ▼ down: the short is beating the long. – unclear: no decided trend, or too little shared history.",
    note: "Hover for the move, how straight it is (R²), how far below its high, and each part of the judge. Click to open the ratio in Charts in a new window.",
  },
  "book-ratio-leg": {
    does: "Your whole long side ÷ your whole short side over the last year (100 = a year ago), judged like the cells. Each side is its basket (Book: longs, Book: shorts) under the weighting picked: the same index Charts draws for them.",
    read: "This is the line you want going up: one leg of the book beating the other.",
    note: "On a day one name's market is shut its basket holds that name's last close (0% for it), as the index does. On a snapshot or a past date it is that Book's names under today's weighting, to that date.",
  },
  "book-ratio-leg-chart": { does: "Opens Book: longs ÷ Book: shorts on Charts: the same two baskets, with every indicator. Charts draws the Book as it is now, also when you're viewing an earlier one." },
  "book-ratio-tile-longs": { does: "How many longs beat at least the pass share of your shorts." },
  "book-ratio-tile-shorts": { does: "How many shorts are beaten by at least the pass share of your longs. A short that fails is beating your book." },
  "book-ratio-tile-up": { does: "How many of the long ÷ short charts go up, and how many go down (the rest are unclear)." },
  // ── Find a long or short ─────────────────────────────────────────────────
  "book-find-side": {
    does: "New short: each of your longs ÷ the name, so a name passes when your longs beat it. New long: the name ÷ each of your shorts, so a name passes when it beats them.",
  },
  "book-find-judge": {
    does: "What counts as a chart going up: one of Pair Rank's judges, read on each ratio, as in the Long × short matrix's charts.",
    note: "Ride relative strength (the default) reads the ratio's 3, 6 and 12-month moves, its 50- and 200-day averages and their slope, higher highs and lows, and fresh 6-month highs.",
  },
  "book-find-tf": { does: "Judge the daily charts, the weekly charts, or require both to go up." },
  "book-find-pass": {
    does: "The share of the other leg's charts that must go up for a name to pass.",
    read: "80% = 8 of 10; with 11 longs a new short needs 9 of them beating it. An unclear chart counts against.",
  },
  "book-find-hide": { does: "Leave out names already in your book. Off, they are searched too and tagged \"in book\"." },
  "book-find-samesub": {
    does: "Search only names in the narrowest classification (sub-industry) of at least one name on the other leg: a short from your longs' own sub-industries, a long from your shorts'.",
  },
  "book-find-col-rank": { does: "The finder's order: passing names first, then the most charts going up, then strength. Click to go back to it after sorting by another column." },
  "book-find-col-name": { does: "Symbol, company name and sub-industry. Click the row for its charts against every name on the other leg." },
  "book-find-col-pass": {
    does: "For a new short, how many of your longs beat it; for a new long, how many of your shorts it beats. ✓ = at least the pass share.",
    read: "The list is ranked by this: passing names first, then the most charts going up, then strength.",
  },
  "book-find-col-charts": {
    does: "Each ratio against the other leg over the last 6 months, going up first. Up is always good for the side sought: your long ÷ the name for a short, the name ÷ your short for a long.",
    note: "Hover a chart for the judge's reasons.",
  },
  "book-find-col-strength": { does: "The judge's average score on the name's charts (−1 to +1; + = on your side). Charts with too little history are left out." },
  "book-find-col-rho": {
    does: "The name's average correlation with the other leg, from the Book's own correlations (its lookback and bars).",
    read: "For a short, high ρ with your longs means it also hedges them; for a long, a high ρ with your shorts means they hedge it.",
  },
  "book-find-col-adv": { does: "Average daily traded value in dollars over the last 90 sessions: how much you could trade." },
  "book-find-col-vfg": {
    does: "How cheap the name is for its growth, 0 to 100, among the workbook names in the pool and your book: the average of its FFO yield + growth (NTM) rank and its PEG (P/FFO, NTM) rank, ranked again. 100 = the cheapest for its growth.",
    read: "Green = the cheapest third, red = the richest third. Workbook names only: others have no estimates.",
    note: "On the workbook REITs both readings ranked the next 3 months (growth-adjusted study: rank IC +0.07, t 4.4 and 3.2). A record, not a promise.",
  },
  "book-find-col-harsi": {
    does: "Your HARSI pullback on the name's own chart, for the side you are looking for: Setup when all four parts hold, else how many do.",
    read: "Hover for each part with its numbers; click to open the name on Charts with the HARSI (daily and weekly) and the 10- and 20-week EMAs.",
  },
  "book-harsi-record": {
    does: "What your HARSI pullback's own test found: every ordered pair of the workbook REITs, each week since 2010, read on the bars up to that week. Did charts in the long setup go on up over the next 3 months, and charts in the short setup down?",
    read: "t is Newey-West's over the weeks; \"has worked\" needs t ≥ 2 in both halves of them. The rule was fixed before the test ran (plan §14.3).",
    note: "Price ratios of today's workbook names (survivors). Names on their own were in the setup too rarely to judge.",
  },
  "book-find-vfg-only": { does: "Show only the cheapest third for its growth (looking for a long) or the richest third (looking for a short). The ranks stay the finder's." },
  "book-find-harsi-only": { does: "Show only names whose own chart is in your HARSI pullback setup for the side you are looking for. The ranks stay the finder's." },
  "book-find-col-si": { does: "Short interest as % of float: the workbook's, else FINRA's (marked ᶠ). A crowded short squeezes." },
  "book-find-col-dtc": { does: "Days to cover (FINRA): shares short ÷ average daily volume." },
  "book-find-col-earn": { does: "The next earnings date on FMP's calendar, and the days to it. Amber = within a week." },
  "book-find-add": { does: "Put the name in your book on the side you are searching for, dated today." },
  "book-find-chart": { does: "Open the name in Charts." },
  "book-find-row": { does: "Show the name's charts against every name on the other leg, larger, with each one's move and shape." },
  "book-find-multi": { does: "This ratio over the last 6 months. Click to open it in Charts in a new window." },
  "book-find-wall": {
    does: "Open these ratios as a Chart Wall (price), one tile each.",
    note: "Walls read workbook names only: the button is off when a name isn't in the workbook.",
  },
  "book-find-more": { does: "Show the next 40 names." },
  "book-find-record": {
    does: "What the finder's own test found for this judge and side: at every month-end since 2010, on 200 random books shaped like yours from the workbook REITs, did names that passed go on to beat the other leg by more than names that failed?",
    read: "t is Newey-West's over the month-ends; \"has worked\" needs t ≥ 2 in both halves of the dates, and \"worked backwards\" t ≤ −2. The rule was fixed before the test ran (plan §4).",
    note: "Price returns, today's workbook names (survivors), an 80% pass on daily charts.",
  },
  "book-whole-order": {
    does: "Rank order: every name by its place in the order Daily Ranks gives a “My Book” list (each name's average margin over its pairs), longs and shorts mixed. Longs, then shorts: the same order within each side, the longs first, so the long ÷ long, long ÷ short, short ÷ long and short ÷ short blocks sit apart.",
  },
  "book-whole-rows": {
    does: "Which rows to show: every name, the longs, the shorts, or only the names out of line. The columns stay the whole book.",
    read: "Out of line: the order is against the side you hold (a long that loses to the rest of the book on balance, a short that beats it), the nightly Daily Ranks list is, or the size Daily Ranks' rule gives its place differs from yours by more than its 0.25% band.",
  },
  "book-whole-cell": {
    does: "The row ÷ the column over the last 6 months. ▲ the row is beating the column, ▼ the column is beating the row, – unclear. Short ÷ long cells are the long ÷ short charts upside down, drawn lighter.",
    note: "Hover for the move, how straight it is, how far below its high, and the judge's reasons. Click to open the ratio in Charts in a new window.",
  },
  "book-whole-tile-longs": { does: "Longs the order is against: each loses to the rest of the book on balance (Daily Ranks' rule, from the latest close)." },
  "book-whole-tile-shorts": { does: "Shorts the order is against: each beats the rest of the book on balance, which is what you are short." },
  "book-whole-tile-sizes": {
    does: "Positions whose size Daily Ranks' rule would change by more than 0.25%: it sizes each name by its place (toward its side) on your book's own long and short totals.",
    note: "It leaves out what the Book doesn't hold: each stock's own reading, its volatility and the volume limits Daily Ranks' Sizes tab adds.",
  },
  "book-matrix-cell": { does: "ρ between the row's and the column's names over the lookback. Click to open the pair in Pairs." },
  "book-matrix-to-whole": { does: "Show every position against every other, even with names on only one side." },
  "book-matrix-leg-rho": {
    does: "Correlation between the long side's return and the short side's return, each side the average of its names (by size when weighting by size).",
    read: "Near 1: the shorts move with the longs, so the book mostly nets out market and sector moves. Low: the two sides move on different things.",
    note: "A bar where names holding under half a side's weight have no return (a holiday in their market) is left out.",
  },
  "book-matrix-leg-beta": {
    does: "β of the long side on the short side: how many percent the longs move for each 1% the shorts move.",
    read: "1.3 means the longs move 1.3× the shorts, so shorts sized 1.3× the longs would cancel that common move.",
  },
  "book-matrix-roll": { does: "The long-vs-short-leg ρ over a rolling window (63 days, or 13 weeks on weekly bars), across the lookback: whether the hedge has held steady or only works some of the time." },
  "book-refresh": { does: "Reload every price series (the page keeps loaded prices while it stays open) and recompute." },
  "book-run": { does: "Correlate the book against this large pool now.", note: "Past 600 names the page waits for Run instead of recomputing on every edit." },

  // ── Positions ─────────────────────────────────────────────────────────────
  "book-weight": { does: "Position size in % of capital (optional).", read: "Fills the long / short / net / gross totals above the tables." },
  "book-flip": { does: "Move the name to the other side, keeping its date, size and note." },
  "book-remove": { does: "Take the name out of the book." },
  "book-note": { does: "Write the thesis or plan for this position (why, catalyst, exit)." },
  "book-note-icon": { does: "This position has a note: hover to read it, click to edit it." },
  "book-note-text": { does: "The note text." },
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
  "book-col-daily": {
    does: "The position's place on your Daily Ranks list, which compares every pair of names after each close (1 = beats the others by the most), and an arrow for the stock on its own.",
    read: "“against you” means a long that loses to most of the others, or a short that beats most of them. Hover for the detail.",
    note: "Unproven: no way of judging has been shown to predict returns. The list's track record is on the Daily Ranks page.",
  },
  "book-daily-list": { does: "Which saved Daily Ranks list the Daily rank column reads.", read: "Left alone, it is a list of your Book if you have one, else the list holding the most of your positions." },
  "book-col-pnl-asof": { does: "Price return from the added date to the as-of date, signed for the side: what the position had made by then." },
  "book-col-since": { does: "Price return from the as-of date to the latest close, signed for the side: how the position has done since." },
  "book-col-top": {
    does: "The names this position moves with most, highest correlation first. Click one to chart the ratio, add it to the book, or list its own neighbours.",
    read: `${RHO} L / S marks a name already in your book.`,
    note: "Correlation is not a hedge ratio: a high ρ names a candidate pair; size it on volatility or beta.",
  },
  "book-col-vsleg": {
    does: "The position's price return since you added it, against the other leg's basket over the same days (Book: shorts for a long, Book: longs for a short, under the weighting picked above).",
    read: "+ = on your side: a long ahead of the shorts, or a short behind the longs. Roughly the move of its ratio against the other leg since you added it.",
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
  "book-lookup-clear": { does: "Clear the lookup." },
  "book-lookup-add-long": { does: "Add the looked-up name to your longs." },
  "book-lookup-add-short": { does: "Add the looked-up name to your shorts." },
  "book-lookup-row-long": { does: "Add this name to your longs." },
  "book-lookup-row-short": { does: "Add this name to your shorts." },
};

export const BOOK_EXPLAINERS: ExplainerCatalog = {
  "book-view": {
    title: "Long/Short Book",
    intro: "List what you're long and short. For each name the page finds what it trades with, inside the book and in the Compare against pool (the REIT workbook unless you change it). Your book is also a Book filter (Long / Short) on every page.",
    rows: [
      { label: "+ Add long / + Add short", does: "The same ticker search as Charts: sector chips, a Global switch, any symbol; paste a list to add several.", reads: "A name on the other side moves over with its date, size and note." },
      { label: "Top correlated", does: "Each position's most correlated names in the pool plus your book.", reads: "A long's top names are short candidates that would hedge it; for a short, long candidates." },
      { label: "Best hedge", does: "The other-side position each name moves with most.", reads: "Low = unhedged inside the book." },
      { label: "Hedged / Doubled up", does: "Average ρ long vs short, and same side.", reads: "High hedged = a working hedge. High doubled up = the same bet held twice." },
      { label: "Save snapshot / Viewing", does: "Save the book with a date; pull up any snapshot, or the book on any date (from the change log).", reads: "Past books are read-only, with correlations as of that date and P&L to then and since." },
      { label: "Most correlated with", does: "A lookup for any ticker, saved nowhere.", reads: "Answers “what moves with X?”" },
    ],
    more: "Correlation = Pearson on log returns (daily or weekly), pairwise overlap, same sources as Correlation's group runs. lib/bookCorr.ts; history lib/bookHistory.ts",
  },
};

registerHints(BOOK_HINTS, BOOK_EXPLAINERS, HINT_PAGE);

/** The Group by row above Longs | Shorts (components/GroupByBar, id `book-group-by`): passed inline, the
 *  testid lives in the shared component. docs/universe-group-by-plan.md §15. */
export const BOOK_GROUP_BY_HINT: Hint = {
  does: "Groups your longs and your shorts by a classification level. With Nested on, it groups by every level from the top down to the one picked. With Nested off, it groups by that level only. One setting for both sides.",
  read: "Each header shows how many positions it holds, their total Size %, and their average P&L and 1D (every position counts the same, ones with no price left out). Click a header to fold it, on that side only.",
  note: "Sorting by Size % orders the groups by their total; by P&L or 1D, by their average. A symbol found in neither universe goes under —.",
};
