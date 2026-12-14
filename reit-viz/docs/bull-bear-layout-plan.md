# Bull / Bear: bigger charts, an All names view, fill the page (plan)

_Drafted 2026-12-14. Builds on `docs/bull-bear-multiple-plan.md` (the engine, the lens, the screener tab).
Status: **live 2026-12-14** (PR #17); prod check 32/32 (§5)._

## 0. Ask (user's words)

> "make the charts on the bull/bear page bigger and fill the page - can you also enable a view to see all
> the companies in rows with their bull bear mid blended cases and the R/R ratios - just build an all in
> one view so I don't have to toggle through each company. When you are done please fix the page so it
> fills the page - half the screen in black space"

## 1. What is wrong today

The page is Valuation Workbench › Bull / Bear (`components/valuation/BullBearLens.tsx`).

- Every chart is an SVG with a fixed viewBox (660 × ~170) and **`max-w-[760px]`**. The anchor table and
  footnote stop at **`max-w-[1100px]`**. On a 1920-wide window the right half of the page is empty.
- The charts keep their aspect ratio, so they never use the page's height either: the history chart is
  170 px tall however tall the window is.
- One name at a time. All names in one table exists only on another page (Valuation Screener › Bull /
  Bear), behind a Run button, with no picture of each range.

## 2. Design

### 2.1 One name: charts fill the page

- A `ChartBox` measures its cell (ResizeObserver) and each chart draws at that exact pixel size. Text
  stays 10–12 px at any width, instead of growing with a stretched viewBox.
- Layout (xl and up, two columns, filling the height below the summary):

  | | Left | Right |
  |---|---|---|
  | Top row (takes the spare height, at least 320 px) | Range by anchor (football field) | P/FFO history |
  | Bottom row (sized by the table) | Outcome distribution of the picked anchor | Anchor table |

  Below xl: one column, each chart a fixed comfortable height (field 300, history 320, distribution 220),
  and the lens scrolls.
- Summary cards spread across the full width (grid) with larger numbers.
- No `max-w-*` caps left in the lens.

### 2.2 All names: every company in one table

A **One name · All names** switch in the lens toolbar (`bb-view`), saved with the lens settings.

- **Rows** = every name in the Workbench's scope bar (class filters, search, geo, template pin). Peers
  still come from the whole universe, exactly as in the screener, so a name's numbers match the One
  name view and the screener.
- **Runs by itself** when the view opens and again when the scope or a setting changes (debounced). The
  loads are the session-cached ones the lens and screener share, so after the first load a change is a
  recompute of about 1 s, in the worker (main-thread fallback after 15 s, as in the screener).
- **Columns**: Ticker · Name · Sub-industry · Price · P/FFO now · Richness vs own history · **Range**
  (a bar per row: bear → bull as % price move from today on one axis shared by all rows, mid tick, today
  line) · Bear · Mid · Bull P/FFO · Bear $ · Mid $ · Bull $ · Down to bear % · To mid % · Up to bull % ·
  **R/R (up ÷ down)** · Anchor spread · Anchors used · Your P/FFO.
- R/R = upside to the bull case ÷ |downside to the bear case|, downside floored at 2% (the engine's
  `skew`, called "Up ÷ down" elsewhere). "all ↑" when the bear case is above today.
- Every column sorts (blanks last); the sort is saved like other tables (`usePersistedSort`).
- **Click a row** to open its charts inline: that name's football field and P/FFO history, full width,
  under the row. **Expand all** opens every row, so the whole universe can be read by scrolling, without
  picking names one by one. **Open** switches to the One name view on that name.
- Summary line: names, how many have R/R ≥ 1.5 and ≤ 0.67, how many have disagreeing anchors, skipped
  names. CSV of the rows in their current order (with the as-of columns).
- Sticky header (`ScrollTable fill`), row marks for valuation dates (`ValuationRowMark`).

### 2.3 Shared run helper

The screener's run (peer pool → load → worker with timeout → main-thread fallback) moves into
`components/valuation/bullBearUniverse.ts`, used by both the screener tab and the All names view, so the
two can't drift.

## 3. Files

| File | Change |
|---|---|
| `components/valuation/BullBearLens.tsx` | ChartBox, sized charts, new layout, view switch, All names view |
| `components/valuation/bullBearUniverse.ts` (new) | `runBullBearUniverse()`: shared run helper |
| `components/valuation/BullBearScreenerTab.tsx` | uses the helper (no behaviour change) |
| `pages/ValuationWorkbench.tsx` | passes the scope's tickers to the lens |
| `lib/hints/bullBear.ts` | hints for the new controls |

## 4. Checks

- `tsc` (from `reit-viz/`), `scripts/test-bull-bear.ts`, `scripts/test-hints.ts`.
- Local browser check at 1920×1080 and 1280×800: no element of the lens ends more than ~40 px short of
  the right edge; the history chart is taller than before; All names shows a row per name with a range
  bar, sorts, expands, Expand all, Open → One name; the screener tab still runs; no page errors.
- After deploy: the same check on prod through `verify-prod.yml` on a throwaway branch.

## 5. As built (2026-12-14)

**One name** (`BullBearLens.tsx`, charts in `bullBearCharts.tsx`):
- Changed from the plan: the anchor table moved to a **full-width bottom row**. In the bottom-right quarter its
  "What it says" notes were cut off and the rows grew tall.
- The xl grid is now:
  - left: Range by anchor (top), then the outcome distribution;
  - right: the P/FFO history, spanning both rows;
  - bottom: the anchor table across the full width.
- Rows are `minmax(250px,1fr) minmax(200px,0.8fr) auto`. The grid keeps its content-based minimum height (no
  `min-h` override), so the footnote can never be overlapped.
- Below xl it is one column (field 300, history 320, distribution 220) and the lens scrolls.
- Summary cards share one row (`auto-fit, minmax(190px,1fr)`). "Up ÷ down" now reads **R/R (up ÷ down)** in the
  lens. The glossary and the screener keep "Up ÷ down".
- The lens reloads after the nightly data update (`useDataRev`). It didn't before: the session cache cleared,
  but the open name stayed on yesterday's numbers.

**All names** (`BullBearAllNames.tsx`, run helper `bullBearUniverse.ts`):
- Changed from the plan: the header has **section rows**: Blended P/FFO, Price move to it (%), and Implied price
  ($), each over Bear · Mid · Bull. This follows the plain-English headers rule 1.4.
- **R/R sits right after the range bar**, so it is in view at 1280 without scrolling sideways.
- Every column except the range bar is `w-px`, so the bar takes the spare width: 456 px at 1920.
- "Anchors used" left the table. It is still in the spread cell's tooltip, the expanded row and the CSV.
- "Your P/FFO" shows only when one is set.
- The run key is the sorted scope, the settings and the data revision. The run is debounced by 300 ms and an
  older run is cancelled by a generation counter.
- The view stays mounted after its first visit, so going back to One name and returning keeps the rows.

**Checks:**
- `tsc`, `test-bull-bear.ts` and `test-hints.ts` all pass.
- Local browser check: 31/31 plus a scope check (the search box narrowed 180 rows to 5).
  - The local copy has no per-ticker files (`data/tickers` is empty) and prod needs the login. The check ran on a
    scratch server seeded with **synthetic** P/FFO histories for the 184 names, so these numbers are layout
    numbers, not findings.
  - Before: charts 760 × 120 px and everything left of x = 1113 at 1920.
  - After at 1920: lens and panels reach x = 1907. History 920 × 421, field 920 × 202, anchor table 1894 wide.
  - All names at 1920: 180 rows with no sideways scroll; a row's blend equals its One name blend (O
    14.7 · 20.2 · 23.1).
  - All names features: sorts, row expand, Expand all (180 of 180 drawn), a setting change re-runs, and Open
    switches to One name.
  - At 1200: one column with no sideways scroll. At 1280: two columns.
  - The screener tab still runs through the shared helper (180 rows). No page errors.

**Prod, 2026-12-14** (`verify-prod.yml` on a throwaway branch, signed in; every write refused, 43 saved
settings compared before and after, none changed): 32/32.
- All names: the 71 names in the default scope in 23.7 s on first open. A setting change re-ran in 2.1 s.
- 70 of 71 names have an R/R. RYN reads "all ↑" because its bear case is above today's price.
- Every check from the local run passed on real data, including O's row matching its One name blend
  (10.5 · 13.2 · 15.2), the One name sizes at 1920, and 1200/1280.
- Seen only on real data: O's history starts November 2016, so its "2016" label sat on "2017". Fixed: year
  labels keep 34 px apart, and a partial first year gives way.

**FFO est column (2026-12-14, user ask).** All names gained **FFO FY1 est ($)**, the denominator of the multiple.
- It follows the Multiple switch: "FFO FY2 est ($)" for FY2 and "FFO LTM ($)" for LTM.
- It shows `est` = close ÷ today's multiple, the same number as the One name card's "est", and it is the
  `ffo_est` column in the CSV.
- Its hint says the estimate is held flat, stays at the workbook's date between uploads, and that after a Q4 report
  FY1 is the next year's estimate.
- Local checks (synthetic data):
  - 33/33 on the layout check: est on every row = price ÷ P/FFO now, O's est matches its One name card, no
    sideways scroll at 1920, R/R in view at 1280. The range bar is now 351 px wide at 1920.
  - Under FY2 and LTM: the right header, and price ÷ est = the multiple on all 180 rows.
