# Long/Short Book: longs × shorts correlation matrix (plan)

_Drafted 2026-12-05. Status: **built 2026-12-05**, D1–D4 as recommended (a Book tab only, Whole-book switch,
leg tiles plus the rolling line, size weights with a switch). The tab is "Long × short matrix"
(`components/book/BookMatrix.tsx`); the colours are Correlation's, moved to `lib/corrHeat.ts`; the engine is
`legReturns` / `legStats` in `lib/bookCorr.ts` (tested in `scripts/test-book-corr.ts`, which the deploy runs)._

## 0. Ask (user's words)

> "can you then build a plan in my long-short book? is there a way for you to have a matrix showing the correlation
> of my longs versus my shorts? maybe a matrix: one side's my longs, one side's my shorts, and then you're
> calculating that pairwise matrix or maybe you could put it within the correlation page. i don't know"

## 1. What exists today

- **The numbers are already computed.** The Book's kernel (`lib/bookCorr.ts`, run in `workers/bookCorr.worker.ts`)
  returns `focusRho`, the full ρ matrix between every pair of book names, on the Book's own window (63 to 756 trading
  days) and frequency (daily or weekly), with the overlap count per pair (`focusN`). It follows the as-of view too
  (a snapshot or any past date cuts every series at that day).
- **Where they show up now:** the **Pairs** tab lists every pair as a sortable table, tagged "Long vs short
  (hedge)", "Two longs (same bet)" or "Two shorts (same bet)". The **Hedged** tile is the average long-vs-short ρ,
  and each position's row has its **Best hedge** (the most correlated name on the other side).
- **What's missing:** a grid you can read at a glance, showing which longs each short actually covers, which
  longs nothing hedges, and which shorts hedge almost nothing.
- **Correlation page:** its Matrix tab draws a square heatmap of any list of names, and a cell click opens the pair
  in Pairs › Compare. It doesn't know which side of the book each name is on, so it can't split rows into longs and
  columns into shorts. It also uses its own window and loading rather than the Book's.

## 2. Where it goes: a "Matrix" tab in the Book (recommended)

A fourth tab in the Book's bottom panel, beside Lookup / Pairs / Top pairs.

Why the Book rather than the Correlation page:

- the Book already knows each name's side, its size and the as-of date;
- the correlations are already computed with the Book's settings, so no second load is needed and the matrix
  always agrees with the Hedged tile and the Best-hedge column;
- the Correlation page would need a "book mode" that reads sides and sizes, which adds an extra mode to a big page
  (6,000 lines) for a view that only makes sense for a book.

A small link on the tab, **"Open in Correlation"**, can hand the same names to Correlation › Matrix for its extra
tools (lead/lag, p-values), as a square matrix (optional, §6 D1).

## 3. The matrix

**Layout: longs down the side, shorts across the top.** Each cell holds the ρ between that long and that short over
the Book's window, written as a number (2 decimals) on a coloured background.

- **Colour:** a diverging scale, two hues with a neutral grey at 0: positive ρ in one hue, negative in the other,
  stronger colour further from 0, following the dataviz rules. The number is always printed, so the colour is
  never the only signal, and a legend sits above the grid.
- **What a high number means here:** in this grid a high positive ρ is good. That short moves with that long, so
  it hedges it. The tab says so in one line ("Higher = the short moves with the long = a better hedge").
- **Too little shared history** (overlap under the Book's minimum): the cell shows "—", and its tooltip gives the
  count.

**Margins:**

- Row end: each long's **average ρ to the shorts**, plus its best hedge's name. A long with a low average is the
  one the book leaves unhedged.
- Column foot: each short's **average ρ to the longs**. A short with a low average hedges little of the book.
- Corner: the **overall average**, which is the same number as the Hedged tile, so the two can't disagree.
- When every position has a size, the averages can be **size-weighted**: each pair counts by the two sizes
  multiplied together (switch beside the legend; equal-weight otherwise).

**"Whole book" view** (switch at the top of the tab): one square matrix of all positions, with longs first, then
shorts, and lines between the four blocks.

- The long×short blocks are the hedges.
- The long×long and short×short blocks are **same-bet overlaps**: two longs that move together are one bet held
  twice.
- In those two blocks the meaning of a high ρ flips (concentration, not cover). The block labels and tooltips say
  so.

**Sort:** book order (default), or by average ρ (most hedged first, least hedged last), for rows and columns
alike.

**Hover:** the tooltip reads like "Long O vs short NNN: ρ 0.81 over 251 daily returns (2025-12-04 → 2026-12-04)".
It adds "a good hedge" / "a weak hedge" for long-vs-short pairs, and "the same bet" for same-side pairs.

**Click:** a cell opens the pair in Pairs › Compare, the same click-through as Correlation's heatmap.

**Size:** books up to about 40 × 40 fit on screen. Bigger books scroll, with the row and column headers sticky.

## 4. Long leg vs short leg (one number, plus how it moved)

A pairwise grid doesn't answer "does my short book as a whole track my long book?". Two extra items do:

- **Tile "Long leg vs short leg ρ"**: the correlation between the long side's daily return and the short side's.
  - Each side's return is the size-weighted average of its names' returns when every name has a size, and
    equal-weight otherwise.
  - Next to it: β of the long leg on the short leg. A β of 1.3 means the longs move 1.3× the shorts, which says how
    big the shorts would need to be to cancel the longs' moves.
- **A rolling line** under the grid: that same ρ over a rolling 63-day window (13 weeks on weekly), across the
  Book's window. It shows whether the hedge has been steady or only works some of the time.

**Engine:** two small pure functions in `lib/bookCorr.ts`, `legReturns` (the weighted average of simple returns on
the shared axis; days where a name has no bar re-weight over the names that have one, and a bar where under half
the side's weight has a return is left out) and `legStats` (ρ, β and the rolling ρ). They run on the
series the worker already loads, so nothing extra is fetched. Tests go in `scripts/test-book-corr.ts` (golden
values, plus a check against an independent Pearson).

## 5. What doesn't change

Nothing changes in the Book's settings, loading, snapshots, store or the built-in "Book" tag column, and nothing
changes on the Correlation page unless D1 picks the link. No server change.

## 6. Decisions (recommendation first)

- **D1. Where.**
  - (a) A Matrix tab in the Book **(recommended)**.
  - (b) Option (a) plus an "Open in Correlation" link.
  - (c) A book mode on the Correlation page instead.
- **D2. Shape.**
  - (a) Longs × shorts by default, with the "Whole book" switch **(recommended)**.
  - (b) Longs × shorts only.
- **D3. Long leg vs short leg (§4).**
  - (a) The tile and the rolling line **(recommended)**.
  - (b) The tile only.
  - (c) Neither.
- **D4. Weights.**
  - (a) Size-weighted when every position has a size, equal-weight otherwise, with a switch **(recommended)**.
  - (b) Always equal-weight.

## 7. Steps

1. **Matrix tab** (`components/book/BookMatrix.tsx`):
   - the grid, colours, margins and sorts, built from `result.focusRho` / `focusN`, with no kernel change;
   - the Whole-book switch;
   - the cell click-through to Pairs › Compare;
   - hints `book-matrix-*` in `lib/hints/book.ts`;
   - the tab key `matrix` saved like the other tabs.
2. **Leg tile and rolling line** (if D3):
   - `legReturns` / `rollingCorr` in `lib/bookCorr.ts` with golden tests;
   - the tile beside Hedged;
   - the line under the grid (Recharts, one series, a zero line, a hover readout).
3. **"Open in Correlation" link** (if D1 b).
4. Tests, local check, deploy, prod check (§8).

## 8. Verification

- **Unit:** `scripts/test-book-corr.ts` gains leg returns (equal and size-weighted, missing bars re-weighted), the
  rolling ρ, and β against hand-computed values.
- **Local** (5210 verify server, server writes refused): seed a book (3 longs, 3 shorts, sizes on), then check:
  - every cell matches an independent Pearson on the same closes;
  - the margins and corner match, and the corner equals the Hedged tile;
  - "—" appears on a short-history name;
  - Whole book shows the four blocks, and the L×L block matches the Pairs tab's "Two longs" rows;
  - the sort orders;
  - a cell click opens the right pair in Pairs › Compare;
  - weekly and an as-of date change the numbers the same way the Pairs tab's do;
  - the leg tile matches an independent leg calculation.
- **Prod:** a `verify-prod.yml` probe run on a throwaway branch, signed in, with every store write refused and
  the book seeded into localStorage (the recipe from the book-filter probe), with the stores compared before and
  after.

## 9. Edge cases

- No shorts, or no longs: the tab explains that the matrix needs both sides and offers Whole book.
- One long and one short: one cell, and the margins equal it.
- A name with no data in the window: its row or column is greyed out with "no prices in this window", and it's
  left out of the averages.
- Stale names: the axis already ends at the middle name's last bar (the kernel's rule), so one stale name can't
  shift everyone's window.
- The as-of view of a past snapshot: the grid shows that day's book and correlations, with the as-of banner already
  on the page.
