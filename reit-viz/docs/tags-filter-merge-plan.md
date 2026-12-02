# One "Tags" filter instead of one box per tag column (plan)

_Drafted 2026-12-02. Status: **built 2026-12-02 with D1–D4 as recommended** (local; not shipped yet): components/TagsFilterMenu.tsx; "Clear all tags" uses an optional `onChangeMany` where the caller supports it._

## 0. Ask (user's words)

> "every time i make a new column for a tag, it creates a separate box for each tag. can you just have one filter box
> where we have economy and all the filters at the top of every page instead of having each one individually? can you
> just have one tag dropdown window with all the available tags and then under that the values that you can filter by?
> instead of test, testing 1, 2, 3, 4, qrt, then i have another tag that's qrt and then the value test, it would
> combine those two into one dropdown window."
>
> "can you build a plan to fix that on every single page where this shows up?"

## 1. Today

Each tag column adds its own box to the filter row: `Economy · Sector · … · Subindustry · test ▾ · qrt ▾ · Book ▾`.
Three columns = three more boxes on every page, in every ticker picker, and in the basket editor.

Every one of those boxes comes from **three shared pieces**, so fixing them fixes every page:

| Piece | File | Where it shows |
|---|---|---|
| `TagFilterDropdowns` | `components/ClassificationFilters.tsx` | The filter row of the 25 pages using `ClassificationFilters` (Ranking, Universe › Workbook, Global Universe, Screener, Heatmap, Valuation Screener / Workbench, Universal Screener, Setups, Patterns, Levels & Trendlines, Liquidity, Macro Sensitivity, Ratings, Short Interest, Scatter, Earnings Calendar, Similar Setups, Pair Optimizer, Pairs Cointegration, Event Lab Drivers / Earnings / Perf / Sigma); the "Run on a group" control on 23 pages (`GroupScopeControl`: Correlation, PCA, Pair Rank, Rank Matrix, Scanner, Fib, Gap Analysis, Gap Fill, MTF Setups, MA Slope, Trend Template, Walls, Weekly Ranks, Book, Analogs peers / rank, Regression, HARSI deciles, …); the Global switch inside every ticker picker (`GlobalTickerPicker`, `GlobalNamePicker`); the Charts carousel dropdown; the Charts sidebar |
| `ClassFilterRow` | `components/ClassificationFilters.tsx` | The chip row at the top of every ticker picker (`UnifiedTickerPicker`, used by 27 files: all the optimizers, Oscillators, Analogs, Event Lab studies, pair-leg editors, Walls, …) and 8 other pickers (Attribution, Charts Compare, Stock symbol picker, Premium ÷ Discount, Pair Rank, Pairs, Screener, Rerate Residence) |
| `BulkAddByGroup` tag boxes | `components/BulkAddByGroup.tsx` | Basket editor's "Add by group" (Baskets tab, basket manager) |

Related, not a filter: the Charts sidebar's **Group by** row also adds one button per tag column (§3.4).

The filtering itself (`tag:<columnId>` keys in the filter object, `activeFilterKeys` / `matchesFilterKeys`) is fine
and stays as it is.

## 2. Design: one "Tags" dropdown

```
[Economy ▾] [Sector ▾] … [Subindustry ▾] [Tags ▾] [Book ▾] [Country ▾] [Exchange ▾]

          ┌ Tags ─────────────────────────────┐
          │ 🔍 Search tags and values…        │
          │ test                     clear    │
          │   ☑ testing 1                 4   │
          │   ☐ testing 2                 2   │
          │   ☐ testing 3                 1   │
          │ qrt                               │
          │   ☐ test                      3   │
          │ Theme                             │
          │   ☐ Logistics                 6   │
          │ ─────────────────────────────────  │
          │ Same tag: any ticked value.       │
          │ Different tags: must match all.   │
          │ Clear all tags                    │
          └───────────────────────────────────┘
```

- **One box** labelled **Tags**, after Subindustry. Closed, it reads `Tags: All`, or the picks:
  `Tags: test = testing 1`, then `Tags: test = testing 1 +1` for more.
- **Inside**: a search box (finds tag names and values), then one section per tag column (the column name as a
  heading, its values under it with tick boxes and name counts), a per-section **clear**, and **Clear all tags**.
- **Only what applies here**: a column with no value in the current list doesn't show (as now), unless something in it
  is ticked. If no tag applies to the list at all, the Tags box doesn't show.
- **Counts** are narrowed by the other picks (as each box does today).
- **Matching** is unchanged and spelled out at the bottom of the panel: within one tag, any ticked value; across tags,
  a name must match all (D2).
- **Saved filters, workspaces, presets and alerts** keep working with no migration: the filter object still holds
  `tag:<columnId>` keys; only the UI is merged.
- **Book** stays its own box (D1). It's the filter you asked to be visible, and it has the empty-book note.

### 2.1 The component

New `components/TagsFilterMenu.tsx`: a presentational dropdown that takes

- `sections: { column, options, counts, selected }[]` (each caller already computes these today);
- `onChange(key, next)` (same signature the three pieces use now);
- `testIdPrefix`.

Then:
- `TagFilterDropdowns` renders one `TagsFilterMenu` for the user's columns (plus the Book box), instead of a box per
  column.
- `ClassFilterRow` replaces its per-column map with one `TagsFilterMenu`.
- `BulkAddByGroup` replaces its per-column map with one `TagsFilterMenu`. Its "add the union of picked groups" rule
  is unchanged.

### 2.2 Test ids and hints

- The box is `${prefix}-filter-tags`; each value row carries `data-col` / `data-value` (values can have spaces). The
  old per-column ids (`${prefix}-filter-tag-<id>`) go, except the Book box's `${prefix}-filter-tag-sys-book`, which
  stays.
- New shared hint `shared-tags-filter` replaces `shared-tag-filter` (`lib/hints/sharedPickers.ts`).
- Probes that click a tag box (`verify-book-filter*.mjs`, the custom-tags probes) are updated to the new ids.

## 3. Page-by-page

All the pages in §1 change by changing the three pieces. No page code changes, except:

1. **Ranking › Group By** already lists tag columns as single items in its select; unchanged.
2. **Universe and Global Universe tables**: each tag column keeps its own column-header filter. Those belong to table
   columns, not the filter row. The filter row at the top of both tabs gets the single Tags box like every other page.
3. **Charts sidebar filter**: uses `TagFilterDropdowns`, so it gets the single box.
4. **Charts sidebar "Group by"** (D3): today `Subindustry · Industry · … · test · qrt · Book` buttons. Proposed: the tag
   columns collapse into one `Tag ▾` button whose menu lists the columns (grouping still uses one column at a time).

## 4. Decisions (recommendation first)

| # | Question | Recommendation |
|---|---|---|
| D1 | Book: its own box, or a section inside Tags? | **Its own box.** You asked for it to be visible; it also carries the "Book: empty" note. (Alternative: the first section of Tags) |
| D2 | Two different tags ticked: must a name match both, or either? | **Both** (today's rule, same as Sector + Subindustry). Saved filters behave exactly as now |
| D3 | Charts sidebar "Group by" tag buttons | **Collapse into one `Tag ▾` button** |
| D4 | Where Tags sits in the row | **Right after Subindustry**, then Book, then Country / Exchange |

## 5. Phases

| Phase | Work | Done when |
|---|---|---|
| T1 | `TagsFilterMenu` + wire into `TagFilterDropdowns`, `ClassFilterRow`, `BulkAddByGroup`; hints | Unit + local checks below pass |
| T2 | Charts sidebar Group by `Tag ▾` (if D3) | Grouping by each tag column still works |
| T3 | Update probes; local sweep across the surfaces; ship; prod check with stores blocked | All green; prod stores unchanged |

## 6. Verification

- **Local** (5210 verify Vite, test tag columns made in the probe profile only, never on the server):
  - Two tag columns ("test": testing 1 / 2 / 3; "qrt": test) → every surface below shows **one** Tags box, with both
    sections; no `-filter-tag-c_…` boxes anywhere.
  - Ticking `testing 1` + `testing 2` → names with either; adding `qrt = test` → names with (testing 1 or 2) **and**
    test.
  - Counts match today's per-box counts for the same picks.
  - Search inside the box filters sections and values; clear per section and Clear all work.
  - A saved Ranking workspace with old per-column picks restores into the merged box with the same rows.
  - Surfaces: Ranking, Universe › Workbook filter row, Global Universe, Screener, a `GroupScopeControl` page
    (Correlation), a `UnifiedTickerPicker` (an optimizer), the Global switch in a picker, the Charts carousel, the
    Charts sidebar, the basket editor's Add by group.
- **Prod**: the usual guarded probe (writes blocked, store snapshots before / after). Tag columns can't be created on
  prod without writing, so prod checks use the user's existing columns read-only (today: "Test") and the Book box with
  a seeded test book.
