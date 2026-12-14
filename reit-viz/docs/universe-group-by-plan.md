# Group by classification on Universe › Workbook — plan

**Date:** 2026-12-14 · **Status:** Workbook tab live since 2026-12-14 01:34 UTC (PR #11, `c1dedf5d`), as built in §11. Global tab live since 2026-12-14 02:06 UTC (PR #12, `b6d48252`), as built in §12. Baskets tab live since 2026-12-14 02:59 UTC (PR #13, `2c7efd96`), as built in §13. Basket Performance live since 2026-12-14 03:16 UTC (PR #14, `94791413`), as built in §14. The Long/Short Book (not a Universe tab) live since 2026-12-14 03:36 UTC (PR #15, `2b0fde64`), as built in §15. Daily Ranks › Today live since 2026-12-14 04:22 UTC (PR #16, `81810e0a`), as built in §16.

## 1. Goal

Add a **Group by** control to the Workbook table (`#/universe`, Workbook tab). It groups the table by any of the six
classification levels: Economy, Sector, Subsector, Ind. Group, Industry, Subindustry. Picking a level groups the table
by every level from Economy down to that one, as a tree, so picking Subindustry shows all six. Each group is a header
row you can fold, with its count and $ ADV totals.

## 2. What's there now

- `client/src/pages/Universe.tsx` (the Workbook tab, inside `pages/UniverseHub.tsx`) shows one flat table. It has
  Ticker, Name, Nation, Exchange, $ ADV 90d, $ ADV 30d and Last report, then one column per classification level, then
  any tag columns. Each classification cell can be edited (`ClassOverrideCell`). The table can be sorted by any column
  and filtered per column (`useColumnFilters`, key `universe`).
- No grouping at all.
- Which levels show comes from the taxonomy (`lib/classTaxonomy.ts`). FactSet data shows all six levels. Bloomberg BICS
  shows four, because the parser copies BICS level 1 into Economy and Sector, and level 2 into Subsector and Ind. Group.
  Since the 2026-10-09 audit, a picker shows every visible level, even one with a single value.
- Other pages already group with one level at a time: Valuation Re-Rate (`groupBy` select +
  `useCollapsedGroups("reit-viz:vrr:collapsed-v1")`), Heatmap, Weekly Ranks, Liquidity Capacity. None of them nests
  levels.

The local data (FactSet, 184 names) has 3 / 3 / 4 / 8 / 10 / 39 distinct values from Economy down to Subindustry.
Most of the upper levels are chains with one child each: Finance → Real Estate → Real Estate Investment Trusts (REITs) →
Equity REITs → Equity REITs. A plain six-level tree would put five header rows above the first REIT. §4 deals with that.

## 3. The control

A slim row just above the table, beside the column-filter bar:

`Group by [None ▾]  ☑ Nested  [Collapse all]`

- **Group by:** None, then every visible level, broadest first, using the taxonomy's labels (`tax.keys`,
  `tax.label`). FactSet data: six choices. Bloomberg data: four (Sector, Industry Group, Industry, Sub-Industry).
- **Nested** (on by default): group by every level from the top down to the chosen one. Off: group by the chosen level
  only, one header per value (the flat grouping the other pages have).
- **Collapse all / Expand all:** hidden while nothing is grouped, as on the other pages.
- A hover hint on Group by (the `Hinted` pattern), in plain English: what it does, that clicking a header folds it, and
  that sorting and filters apply inside each group.
- Saved like the page's other view state: `usePersistedState` keys `reit-viz:universe:groupBy` and
  `reit-viz:universe:groupNested`, plus `groupBy` and `groupNested` in the page's workspace entry (`universe-page`). A
  saved level that the current data hides (Subsector under BICS) opens as its visible twin (`visibleClassKey`).

## 4. What a grouped table looks like

The full tree on the local data, with the §4.2 merging (header row counts in brackets):

```
▾ Finance › Real Estate › Real Estate Investment Trusts (REITs) › Equity REITs   (131)
   ▾ Apartment Equity REITs   (11)
        AVB  …
   ▸ Data Center Equity REITs   (2)
   …
▾ Utilities   (52)
   ▾ Energy Utilities   (50)
      ▸ Electric Utilities   (32)
      ▸ Natural Gas Utilities › United States Natural Gas Utilities   (9)
      …
   ▸ Water Utilities › United States Water Utilities   (2)
▸ Telecommunications › … › General Communications Services   (1)
```

49 header rows for 184 names at full depth; 10 at Ind. Group; 3 at Economy.

### 4.1 Header rows

- One row per group, indented by depth, with ▾/▸. Clicking the row folds or opens it. Folding a parent hides everything
  under it. The children keep their own state, so opening the parent again shows them as they were.
- The first cells, across Ticker to Exchange, show the group's name and how many names it holds. The $ ADV 90d and
  30d cells show the group's total (sum of the known values; the hover says "n of m names have $ ADV"). Other cells stay
  empty.
- Hovering the name shows each level it stands for, with labels: "Economy: Finance · Sector: Real Estate · …".
- Names with no value at a level go in a "—" group, listed last.

### 4.2 Chains with one child are merged

When a group has exactly one child group, the two share one header ("Finance › Real Estate › …"). A name repeated at
consecutive levels is written once ("Equity REITs › Equity REITs" → "Equity REITs"; "Utilities › Utilities" →
"Utilities"). This only changes what is drawn: the tree underneath is unchanged.

### 4.3 Order

- Groups are listed A→Z, with "—" last.
- When the table is sorted by a $ ADV column, groups are ordered by their total in that column, in the same direction.
  That keeps "sort by $ ADV" meaning "biggest first" at every level.
- Rows inside a group keep the table's sort, so clicking a header still works as it does now.

## 5. How it works with the rest of the page

| Part | Behaviour when grouped |
|---|---|
| The universe filters at the top (classification, geography, basket, $ ADV, search) | Groups are built from what they leave, as the table is now. |
| Column filters | Groups are built from the rows the table shows, so counts and totals match what you see. A group with no row left disappears. |
| Editing a classification cell | If the edit changes a level the table is grouped by, the name moves to its new group. That group opens, the table scrolls to the row, and the row flashes briefly, so the name doesn't vanish into a folded group. |
| Tag columns, the trash button, revert | Unchanged; they act on rows, wherever the row sits. |
| Workspaces | Group by and Nested ride the page's workspace entry; folded groups ride it through `useCollapsedGroups` (`groups:reit-viz:universe:collapsed-v1`). |
| Bloomberg ↔ FactSet | The picker and the tree only use visible levels, so BICS's copied levels never make duplicate headers. Folded-group keys hold classification names; a key from the other vendor's data matches nothing and does nothing (same as Heatmap's). |
| The Global tab | Not changed (§9). |

## 6. Build

### 6.1 `client/src/lib/universeGroups.ts` (new, no React)

- `buildClassGroups(rows, levels, opts)` returns the tree. `levels` = the visible levels down to the chosen one (or just
  that level when Nested is off). `opts` gives the sort (`compareRows`), an optional group order (`groupValue` for the
  $ ADV totals) and the $ ADV readers. Each node has `level`, `value`, `key`, `trail` (after §4.2 merging), `rows` (its
  own rows, leaves only), `count`, `adv90`, `adv30`, `advKnown`, `children`.
- `key` = the full path from the top, written as `JSON.stringify([[level, value], …])` down to the deepest level the
  header stands for. The level is in the key because Ind. Group and Industry can share a name ("Equity REITs").
- `flattenGroups(tree, isCollapsed)` returns what to draw, in order: `{ kind: "group", node, depth }` and
  `{ kind: "row", row, depth }`.
- `pathOf(row, levels)` gives the keys to open when an edit moves a row (§5).

### 6.2 `client/src/pages/Universe.tsx`

- State: `groupBy` (`"none"` or a level) and `groupNested`. Persisted as in §3, added to `serializeUniversePage` and
  `restoreUniversePage`.
- `const groups = useCollapsedGroups("reit-viz:universe:collapsed-v1")`.
- A `useMemo` builds the tree from `sortedRows` with the same row comparison the table already uses. Move that
  comparison out of the `sortedRows` memo into a function, so both use it.
- `<tbody>`: when not grouped, the rows as now. When grouped, walk `flattenGroups` and draw a header row
  (`data-testid="universe-grouprow-<key>"`, `data-depth`) or the existing row. Move the existing row into a
  `renderRow` function, so both paths draw it the same way. The header's colSpan uses the count the "no tickers" row
  already uses.
- The control row from §3: testids `universe-group-by`, `universe-group-nested`, `universe-collapse-all`.
- Reclassify follow (§5): give `ClassOverrideCell` an optional `onCommitted(field, value)` prop (the Global tab doesn't
  pass it, so nothing changes there). The page works out the row's new path, opens those keys, and keeps a
  `flashTicker` for about 1.5 s. An effect scrolls `universe-row-<ticker>` into view.

### 6.3 The hint

Put the Group by hint next to the column hints in `lib/universeColumns.ts`, as `UNIVERSE_GROUP_BY`.

## 7. Checks

- **Unit tests** `scripts/universe-groups.test.ts` (`npx tsx --test scripts/universe-groups.test.ts` from `reit-viz/`):
  - the tree at each depth and in flat mode
  - every row sits in exactly one leaf, and the counts add up
  - one-child chains merge, and a name repeated at consecutive levels is written once
  - blank values go to "—", listed last
  - BICS-style rows (Economy = Sector, Subsector = Ind. Group) with only the visible levels make no duplicate headers
  - keys stay the same when the sort changes, and differ for the same name at two levels
  - $ ADV totals skip missing values and count the known ones; groups follow a $ ADV sort in both directions
  - folding a parent hides its subtree, and the children keep their state
- **Type-check** from `reit-viz/` (`npx tsc`), and the existing tests.
- **Local look** on the verify server (`npx vite --config vite.verify.config.mts`, port 5210, data from the local
  container on 5001, which is FactSet): each level, Nested on and off, Collapse all, a column filter, a $ ADV sort, a
  reclassify that moves a row (then revert it), switching back to None, and a workspace save and load.
- **Prod after the deploy:** a probe through `verify-prod.yml` on a throwaway branch, with every write blocked and the
  stores compared before and after (the probe rules in memory). It opens `#/universe` and checks:
  - the picker lists the levels the live data has (six in FactSet mode)
  - each level renders, and the header counts add up to the rows shown
  - every row appears once
  - Collapse all leaves only top-level headers
  - no console errors
  It never edits a cell on prod.

## 8. Choices made here (say if you want them different)

1. **One picker, tree down to the chosen level**, with Nested to switch to a single level. The alternative is a
   multi-select of levels in any order; that's more control than six fixed, ordered levels need.
2. **One-child chains merged** into one header. Without it, the REIT half of the table opens with five headers in a row.
3. **Groups A→Z**, except by total when sorted by $ ADV.
4. **Header shows count and $ ADV totals.** No other per-group figures: the table has no numeric column besides $ ADV.
5. **Workbook tab first.** The Global tab (about 9,400 names) followed the same day: §12.
6. **A moved row is followed** (its group opens, the row flashes), rather than left to disappear.
7. **Off by default** (Group by = None), so the page looks as it does today until you pick a level.

## 9. Not in this plan

- Grouping by Nation, Exchange or a tag column. `buildClassGroups` takes any field reader, so they're a small step
  later, but the request is the classification levels.
- A "filter to this group" button on a header.
- Hide-the-whole-group (bulk exclude) from a header.
- Sticky group headers while scrolling.

## 10. Order and size

One PR, about half a day:

1. `lib/universeGroups.ts` + its test (about 150 lines each).
2. `Universe.tsx`: the control, `renderRow`, grouped rendering, workspace (about 150 lines changed).
3. The `ClassOverrideCell` prop and reclassify follow.
4. Hint, type-check, tests, the local look.
5. PR. Merging it to `main` deploys; then the prod probe (§7).

## 11. As built

Built as planned, with these details:

- **Files:** `client/src/lib/universeGroups.ts` (tree, merging, order, sums, `flattenGroups`, `allGroupKeys`,
  `pathKeysOf`); `client/src/pages/Universe.tsx` (control row, `renderRow` / `renderGroupHeader`, workspace fields,
  reclassify follow); `ClassOverrideCell` takes `onCommitted`; `useCollapsedGroups` gained `expand(keys)`;
  `UNIVERSE_GROUP_BY` hint in `lib/universeColumns.ts`.
- **Test ids:** every header row is `universe-grouprow`, with `data-group-key` (the JSON path), `data-depth`,
  `data-count` and `data-collapsed`. Inside it: `universe-grouprow-name`, `-count`, `-adv90`, `-adv30`. The control
  row is `universe-group-bar`, with `universe-group-by`, `universe-group-nested`, `universe-collapse-all` and
  `universe-group-summary` ("49 groups · 184 names").
- **Nested** is shown only while a level is picked, and is disabled at the top level (both settings give the same
  groups there).
- **The row follow** also runs in the flat table: after any classification edit, the table scrolls to the row and
  flashes it, since sorting by a classification column can move it there too. Groups are opened only when grouped.
- **$ ADV 90d totals** are drawn "~" and in italics when any of the names in the group uses the static Global
  estimate, like the row cells.
- **Tests:** `scripts/universe-groups.test.ts` (12 tests), added to `deploy-stack.yml`'s test list.

Local check (2026-12-14, viz's server from source in a scratch folder with a copy of the local FactSet data, 184 names,
through the verify Vite on 5210): 58 of 58 checks passed. Header rows per level: Economy 3, Sector 3, Subsector 5,
Ind. Group 10, Industry 14, Subindustry 49. Every level put each row in exactly one group, and every header's count
matched the rows under it. Nested off (Industry) gave one header per value. Collapse all, Expand all and folding one
header worked, and a child kept its state under its parent. A $ ADV sort ordered the groups both ways. A reclassify
into a folded group opened it, scrolled to the row and flashed it, and the revert put it back. The setting survived a
reload. No console errors came from the page; the only ones were the Stock Alerts badge's 500s, because the local
alert stack was down.

Prod check (2026-12-14 01:35 UTC, `verify-prod.yml` on a throwaway branch with `scripts/universe-group-probe.mjs`,
every write refused, stores compared before and after): 17 of 17 passed. Active mode FactSet, 71 of 72 names shown. The
picker listed the six levels. Every level put each name in exactly one group, with counts that add up. Flat mode,
Collapse all, Expand all and the $ ADV order worked. No page errors; no write was attempted, and no saved store changed.
On prod every name is an Equity REIT: Economy through Industry each hold one value (Finance › Real Estate › REITs ›
Equity REITs), so grouping by any of them gives one group of 71; Subindustry splits it into 14 groups (15 header rows).

## 12. Universe › Global

Asked for the same day, once the Workbook tab was live. Same control, same tree, same rules (§3–§5), with what the
Global tab needs on top:

- **Pages.** Global shows 200 lines a page (about 9,400 names, 48 pages). Groups are built from the whole filtered list,
  never from one page, so counts and totals are the group's. When grouped, a page holds 200 lines with the header rows
  counted, so folding groups shortens the list (all folded: one page). A page that starts inside a group first repeats
  the headers it sits under, marked "(continued)"; clicking one folds that group as usual. After folding, the table
  stays on the last page that still exists. Grouping, or changing the level, goes back to page 1.
- **Totals.** Headers total Mkt Cap, Sales and $ ADV (the three columns in $ millions; trillions read "42.69T").
  Sorting by one of them orders the groups by that total. The page's default sort is Mkt Cap, highest first, so by
  default the biggest groups come first.
- **Labels.** The picker and the header tooltips use the Global table's own level names (Sub-Sector, Industry Group,
  Sub-Industry under FactSet; BICS names under Bloomberg).
- **Following a reclassify** goes to the page the row lands on, then opens its group, scrolls to it and flashes it. A
  move that gives a merged header a second child splits it, so its key changes; the row's own new path is opened and
  the old sibling keeps its state.
- **Shared code.** Both tabs now use `useClassGroupBy(pageKey, taxonomy)` (`lib/useClassGroupBy.ts`: the saved
  level, Nested, the folded groups, the levels to group by) and `<GroupByBar prefix>` (`components/GroupByBar.tsx`).
  The Workbook tab keeps its keys (`reit-viz:universe:*`) and test ids. Global's keys are
  `reit-viz:global-universe:groupBy` / `:groupNested` / `:collapsed-v1`; Group by and Nested also ride the page's
  workspace entry. Paging is `pageOfDraw` / `drawPageCount` in `lib/universeGroups.ts`.
- **Test ids:** `gu-group-bar`, `gu-group-by`, `gu-group-nested`, `gu-collapse-all`, `gu-group-summary`; header rows
  `gu-grouprow` (with `data-group-key`, `data-depth`, `data-count`, `data-collapsed`, `data-continued`) and the cells
  `gu-grouprow-name`, `-count`, `-mktcap`, `-sales`, `-dollarvol`; rows `gu-row-<ticker>` with `data-depth` (rows on
  the Workbook tab got `data-depth` too); pager `gu-page`, `gu-pages`, `gu-page-prev`, `gu-page-next`.
- **Tests:** three more in `scripts/universe-groups.test.ts` (15 in all): every line once across pages at several
  page sizes, the continued headers, and 9,000 names grouped six levels deep (28 ms).

Local check (2026-12-14, scratch source server with the local data and the FactSet global file, 9,414 names): 35 of
35 passed. Levels have 12 / 32 / 91 / 323 / 754 / 1,443 values; nested to Sub-Industry that is 2,083 header rows and
11,497 lines on 58 pages. Walking every page at Economy, Industry Group, Sub-Industry and flat Industry Group: each
name appeared once, every header's count matched its rows, no page held more than 200 lines, and every page after
the first opened with the right continued headers. Collapse all gave the 12 economies on one page, ordered by total
market cap; a Sales sort reordered them by total sales. Folding everything from the last page landed on page 1 of 1.
Changing a page-1 name's Economy to Utilities moved the table to page 56 of 56 with the row open, in view and
flashing; the revert brought it back to page 1. The setting survived a reload, None gave the 48 flat pages back, and
there were no page errors. The Workbook tab's 58 checks passed again on the shared code.

Prod check (2026-12-14, after the 02:06 UTC deploy; the same one-off probe on a throwaway branch, signed in, every
write refused, stores compared before and after): 27 of 28. Global had 10,049 names on 51 flat pages (FactSet).
Nested to Economy (12 groups, 51 pages) and to Sub-Industry (2,095 header rows, 12,144 lines, 61 pages), every page
was walked: each name once, every count right, no page over 200 lines, the right "(continued)" headers on every page
after the first. Collapse all gave the 12 economies on one page, Technology first at 45.67T; None gave the 51 pages
back. The Workbook's checks passed as on the first deploy. The one miss was "starts ungrouped": the Workbook opened at
Sub-Industry, the user's own choice saved in the FactSet autosave workspace at 02:03 UTC (after the Workbook went
live, before this deploy). No write was refused, no store changed, no page errors.

## 13. Universe › Baskets

Asked for the same day, after Global. The Baskets tab has no ticker table: its lists of names are each basket's
members, shown as chips. So Group by there groups **the members inside each basket**. The baskets themselves aren't
grouped: a basket's members usually span several classes.

- **One control for the tab**, above the saved baskets (`<GroupByBar prefix="baskets">`): None or any visible
  level, Nested, Collapse all / Expand all. It applies to every saved basket and every auto basket you open; the
  editor at the top (a basket being built) stays flat.
- **Members under headers.** Each open basket draws its members as chips under the same tree as the other tabs
  (merged one-child chains, A→Z, "—" last for a member neither universe knows). Folds are per basket: the key is
  `<basketId>|<group key>`, so folding Utilities in one basket leaves it open in the others. Collapse all folds
  every header in every basket.
- **Which class.** A member is read through `memberRowLookup` (`lib/scopeResolve.ts`), which knows every spelling a
  basket may hold: a workbook ticker, a Global listing's symbol (HSBA-GB, ROP-CH), or the row id older saves used
  (054052, 7182). Workbook rows win, and reclassifications apply (`useBasketMemberRows`: the workbook with
  overrides, plus the Global rows, hidden and delisted ones included).
- **Weights.** In an equal- or custom-weighted basket each header shows its share of the basket's weight (custom as
  normalized live, the same way the card's preview does: a member with no weight of its own counts 1/n). Market-cap,
  inverse-vol and price weights move with the data, so those baskets' headers (and every auto basket's, which are
  market-cap weighted) show counts only.
- **Adding a member** to a folded group opens the headers it lands under, so it shows. Remove (×) and Open in
  Charts work from a grouped chip as from a flat one.
- **Saved:** `reit-viz:basket-manager:groupBy` / `:groupNested` / `:collapsed-v1`. The tab has no workspace entry of
  its own, so `useClassGroupBy(..., { workspace: true })` puts the level and Nested in the workspace too
  (`group-by:basket-manager`, `group-nested:basket-manager`); folds ride it as on the other tabs.
- **Code:** pure `lib/basketGroups.ts` (`basketMemberTree`, `fixedBasketWeights`, `basketGroupKeys`,
  `memberPathKeys`), `components/BasketMemberGroups.tsx`, wired in `components/BasketManager.tsx`. `GroupByBar` takes
  an optional `summary` in place of "N groups · M names".
- **Test ids:** `baskets-group-bar`, `baskets-group-by`, `baskets-group-nested`, `baskets-collapse-all`,
  `baskets-group-summary`; headers `basket-grouprow` (with `data-basket`, `data-group-key`, `data-depth`,
  `data-count`, `data-collapsed`, `data-weight` when known) and `basket-grouprow-name`, `-count`, `-weight`; chip
  blocks `basket-group-chips`; chips `basket-<id>-member-<ticker>`; `basket-tickers-<id>` carries `data-grouped`.
- **Tests:** four more in `scripts/universe-groups.test.ts` (19 in all): the lookup under every spelling, the
  weights per scheme, the member tree with an unknown name and weights adding to 100%, per-basket fold keys.

Local check (2026-12-14, scratch source server, three test baskets made there: 11 names equal-weighted mixing
workbook REITs and utilities, ROP-CH, the row id 7182, NVDA and an unknown ZZZZQ; 3 custom-weighted; 4
market-cap): 35 of 35 passed. At every level, nested and flat, each member appeared once and every header's count
matched its chips (the equal basket: 5 / 7 / 7 / 9 / 11 / 15 headers from Economy to Sub-Industry). ROP-CH read
Healthcare, 7182 Finance (shown as 7182-JP), NVDA Technology, ZZZZQ went under "—", last. Equal weights were count
÷ 11 and added to 100%; the custom basket read Real Estate 69.2% and Utilities 30.8%, the card's own preview; the
market-cap basket and an auto basket (131 members) showed counts only. Folding Utilities in one basket left it open
in another; Collapse all and Expand all covered all three. Adding AAT to the custom basket with Real Estate folded
opened it with AAT inside; removing AAT from the grouped card saved the basket back to its three members. The
setting survived a reload, None gave the flat chips back, the Workbook tab's summary still read "3 groups · 184
names", and there were no page errors.

Prod check (2026-12-14, after the 02:59 UTC deploy; a one-off probe on a throwaway branch, signed in, every write
refused, settings, workspaces, reclassifications and baskets compared before and after): 18 of 18. FactSet mode; the
tab opened at None. The four saved baskets with members (9 and 3 names on daily market cap, 58 equal-weighted, 74
on market cap) were opened and grouped at all six levels, nested and flat: each member once, every count right, the
equal basket's shares adding to 100%, the others counts only. Every member found its class (none under "—"). As on
the other tabs, the all-REIT data gives one header per basket down to Industry; Sub-Industry splits the 58 and 74
into 14 and 15 headers. Folding stayed per basket, Collapse all / Expand all covered all four, an auto basket grouped
with counts only, None gave the chips back. No write was refused, no store changed, no page errors.

## 14. Universe › Basket Performance

Asked for the same day, after Baskets. The page's main table lists baskets, already in sets (Sector, Subindustry,
My baskets…). Its table of stocks is the members table that opens under a basket row (returns per period, vs basket,
z, valuation). So, as on the Baskets tab, Group by groups **that members table**.

- **The control** sits in the opened basket's panel, just above the members table (`<GroupByBar prefix="bp">`): None
  or any visible level, Nested, Collapse all / Expand all, "N groups · M names". One setting for every basket (it
  stays as you move from basket to basket); folds are per basket (`<basketId>|<group key>`), and Collapse all folds
  only this basket's headers (`useCollapsedGroups` gained `collapse(keys)` for that).
- **Headers** show the members' **average return per period**, each member counting the same and members with no
  price left out (the tooltip says how many of the group were priced), and that average minus the basket's own return
  over the ranking period in the vs basket column. The z, valuation and sparkline columns stay blank on a header.
- **Order.** Members keep the table's sort inside each group. Sorting by a period or by vs basket also orders the
  groups by their average (`order.stat: "mean"` in `buildClassGroups`; a total would favour big groups); any other
  sort leaves the groups A→Z. "—" stays last.
- **Which class:** the same `useBasketMemberRows` lookup as the Baskets tab (workbook ticker, Global symbol, old row
  id; reclassifications apply).
- **Saved:** `reit-viz:basket-performance:groupBy` / `:groupNested` / `:collapsed-v1`, and Group by and Nested ride
  the page's workspace entry. Presets leave them alone (a preset is about what's ranked, not how members are drawn).
- **Test ids:** `bp-group-bar`, `bp-group-by`, `bp-group-nested`, `bp-collapse-all`, `bp-group-summary`; headers
  `bp-grouprow` (with `data-basket`, `data-group-key`, `data-depth`, `data-count`, `data-collapsed`), its cells
  `bp-grouprow-name`, `-count`, `bp-grouprow-ret-<period>` and `bp-grouprow-vs` (both with `data-value`, the raw
  number); member rows `bp-member-<id>-<ticker>` gained `data-depth`. Hints `bp-group-by`, `bp-grouprow` in
  `lib/hints/basketPerformance.ts`.
- **Tests:** one more in `scripts/universe-groups.test.ts` (20 in all): ordering by the average, not the total, with
  unpriced members left out.

Local check (2026-12-14, scratch source server, prices to 2026-12-11, 45 baskets): 34 of 34 passed. In the 131-name
Auto Sect: Real Estate basket, at every level nested and flat, each member appeared once, every count matched, and
every header's return in every period (7 periods, 112 cells at Sub-Industry) equalled the average of its members'
shown returns. With Equal weighting, vs basket equalled the group's 3M average minus the basket's −3.9%. Sorted by
1M the 15 sub-industry groups ran best first (+1.6% …), then worst first (−9.0% …), members in order inside each;
sorted by ticker, A→Z. Collapse all / Expand all, flat mode, and in the mixed test basket ROP-CH, 7182 and NVDA under
their own classes with ZZZZQ under "—", last. A group folded in one basket stayed open in another and was still folded
on going back. The setting survived a reload, None gave the plain table back, no page errors.

Prod check (2026-12-14, after the 03:16 UTC deploy; a one-off probe on a throwaway branch, signed in, every write
refused, settings, workspaces, reclassifications and baskets compared before and after): 25 of 25 on the second run.
23 baskets, prices to 2026-12-11, FactSet. In the biggest auto basket (a tag value, 71 names), at every level each
member appeared once, every count matched, and every header's return equalled its members' average (105 cells at
Sub-Industry); vs basket equalled the group's 3M average minus the basket's own weighted return (+0.6%). Flat at
Sub-Industry, sorting by 1M ordered the 14 groups best first (+1.6% …) and worst first (−8.9% …); by ticker, A→Z.
Collapse all / Expand all worked; the setting carried to the user's 74-name saved basket (15 headers, 105 averages
right); a group folded in one basket stayed open in the other and stayed folded in its own. No page errors. The
first run read 24 of 25: workspace 78 was saved at 03:16:38 (before the probe began) and again at 03:17:32 (during
it), with no write from the probe refused. Another open copy of the app was autosaving after the deploy. The rerun
changed nothing.

## 15. Long/Short Book

Asked for the same day, after Basket Performance. The Book's tables of stocks are its two cards, Longs and Shorts,
so Group by groups **each card's positions**.

- **The control** is one row above the two cards (`<GroupByBar prefix="book">`): None or any visible level, Nested,
  Collapse all / Expand all, and "N groups in M longs · K groups in L shorts". One setting for both sides; folds are
  per side (`long|<key>`, `short|<key>`), so folding Finance in Longs leaves it open in Shorts. Collapse all covers both.
- **Headers** show how many positions they hold, their **total Size %** (positions with no size left out; the tooltip
  says how many had one), and their **average P&L and 1D**, each position counting the same, ones with no price left
  out. Both are from the position's side: a short that fell is a gain, as in its own row. Added, Daily rank, Top
  correlated and Best hedge stay blank on a header. In the as-of view P&L and 1D are the "P&L to <date>" and
  "Since <date>" columns, averaged the same way.
- **Order.** Positions keep the card's sort inside each group. Sorting by Size % orders the groups by their total; by
  P&L or 1D, by their average (`order.stat: "mean"`); any other sort leaves them A→Z. "—" stays last.
- **Which class:** the same lookup as the basket tabs (`useBasketMemberRows`): a workbook ticker, a Global symbol or
  an old row id finds its class, reclassifications apply; any other Yahoo symbol goes under "—".
- **Width.** A header's name wraps inside 220px. A long merged path (NVDA's Technology › … › Data Center Graphics
  Accelerator/Controller) would otherwise widen the Ticker column and push the other columns off the card.
- **Saved:** `reit-viz:book:groupBy` / `:groupNested` / `:collapsed-v1` (none collide with the book's own
  `reit-viz:book` and `reit-viz:book:snapshots` server prefs), and the workspace (`group-by:book`,
  `group-nested:book`), like the Baskets tab.
- **Test ids:** `book-group-bar`, `book-group-by`, `book-group-nested`, `book-collapse-all`, `book-group-summary`;
  headers `book-grouprow` (with `data-side`, `data-group-key`, `data-depth`, `data-count`, `data-collapsed`), their
  cells `book-grouprow-name`, `-count`, `-size`, `-pnl` and `-pnl2` (the last three with `data-value`, the raw number);
  position rows `book-row-<side>-<ticker>` gained `data-depth`. The control's hint is `BOOK_GROUP_BY_HINT`, passed
  inline (its testid lives in the shared component, so a catalog key would read as dead); `book-grouprow` is in
  `BOOK_HINTS`.

Local check (2026-12-14, scratch source server, FactSet, a scratch book of 9 longs, O PLD AVB EQR DLR EQIX PSA NVDA
ZZZZQ, and 5 shorts, SPG MAC EXR CUBE AMT, two with no size): 31 of 31 passed. At every level nested, and at
Sub-Industry flat, on both sides: each position once, counts right, every header's size equal to the total of its
positions' sizes, and its P&L and 1D equal to the average of its positions' shown values; every header spans the
whole table. NVDA went under Technology, ZZZZQ under "—", last. Flat at Sub-Industry, sorting by P&L ordered the
groups +9.1% … −40.3% and back, positions in order inside each; by Size %, 5.5 3 3 2.5 2 2 1; by ticker, A→Z.
Finance folded in Longs stayed open in Shorts; Collapse all and Expand all covered both sides. The setting survived a
reload, None gave the plain tables back, grouping left both tables as wide as the plain ones (879px; Ticker column
215px against 150px plain), no page errors.

Prod check (2026-12-14, after the 03:36 UTC deploy; a one-off probe on a throwaway branch, signed in, every write
refused, settings, workspaces, reclassifications, baskets, the book and its snapshots compared before and after):
30 of 30, nothing written, nothing changed. The live book held 3 longs (ELS, O, ADC) and 1 short (KIM), with the
Daily rank column showing. At every level, both sides: each position once, counts right, header size = total of its
positions' sizes, header P&L and 1D = their average, headers spanning the table with the Daily rank column in it;
tables no wider than ungrouped (Ticker column 182px). Finance folded in Longs stayed open in Shorts; Collapse all,
Expand all, reload, None and the hint all checked; no page errors. With 2 priced groups and 1 sized one on the long
side, the group order by P&L and by Size % had too few groups to test there; it was tested locally (above).

## 16. Daily Ranks › Today

Asked for the same day, after the Book. The page's table of stocks is the Today tab's list, 1…N, so Group by groups
**that list**. Sizes, Over time and Track record are left as they are (Sizes already has its own by-group tilts).

- **The control** sits between the column filters and the list (`<GroupByBar prefix="dr-today">`; the prefix isn't
  `dr`, because the list editor's group picker already uses `dr-group…` test ids). One setting for every list; folds
  per list (`<setup id>|<group key>`). It groups the names the column filters leave.
- **Headers** show how many names they hold and their **average place** ("average place #36.0", next to the name),
  and their average margin, strength, own rank, expected move and volatility in those columns. Each name counts the
  same. Beats – loses, Range by measure, On its own and the Book column stay blank on a header.
- **Order.** Names keep the table's sort inside each group. Sorting by a number column (Rank, 1 day, 1 week, Beats,
  Margin, Range, On its own = Strength, Own rank, Expected, Volatility) also orders the groups by their average, so,
  as the list opens (Rank ascending), the best-placed group comes first. Ticker, Company, Group and Book leave them
  A→Z. "—" stays last.
- **Cash.** The "Cash would be here" line shows only when the list isn't grouped: inside groups it has no place.
- **The chart.** Clicking a dot opens its name's groups first (`pathKeysOf`), then scrolls to its row and opens it.
- **Which class:** the same lookup as the basket tabs and the Book (`useBasketMemberRows`).
- **Width.** A header's name and average place are one run of text, wrapping inside 460px. A long merged path
  (NVDA's whole Global classification) would otherwise widen the first five columns.
- **Saved:** `reit-viz:daily-ranks:groupBy` / `:groupNested` / `:collapsed-v1`, and the workspace
  (`group-by:daily-ranks`, `group-nested:daily-ranks`).
- **Fixed on the way:** the cash line, the opened row's detail and the "No stock passes these column filters" row
  spanned one column too few (`cols` counted 8 fixed columns; there are 9).
- **Test ids:** `dr-today-group-bar`, `dr-today-group-by`, `dr-today-group-nested`, `dr-today-collapse-all`,
  `dr-today-group-summary`; headers `dr-today-grouprow` (with `data-setup`, `data-group-key`, `data-depth`,
  `data-count`, `data-collapsed`), their cells `dr-today-grouprow-name`, `-count`, `-rank`, `-margin`, `-strength`,
  `-own`, `-exp`, `-vol` (all but name and count with `data-value`, the raw average); rows `dr-row-<ticker>` gained
  `data-depth`. The control's hint is `DR_GROUP_BY_HINT`, passed inline; `dr-today-grouprow` is in `DR_HINTS`.

Local check (2026-12-14, scratch source server, FactSet): 32 of 32 passed. The scratch server can't rank a list (its
worker reads `/api/ticker/<t>`, which a scratch folder doesn't serve), so the check fed the page two made-up newest
runs in the server's own format, from a fixed seed: Whole workbook (the 184 workbook names plus NVDA and an unknown
ZZZZQ, 186 names, cash at #112) and My Book (14 names, with the Book column). No test record, so no Expected column.
At every level nested and at Sub-Industry flat: each name once, counts right, every header's average place, own rank
(exact), margin and strength (within 0.5 of the shown rounded values) and volatility equal to its names' average;
every header spans the table, which stays as wide as ungrouped (1,773px). The cash line went away grouped and came
back ungrouped. Sorted by Rank the groups ran #13.0, #24.0, #28.0 … and the other way #180.0, #177.0 …, names in rank
order inside each; by Strength, +65 … and −80 …; by ticker A→Z; "—" last. Collapse all and Expand all; a dot on the
chart opened IRM's folded group and its row; the setting carried to My Book; a group folded in one list stayed
folded there; the setting survived a reload, None gave the plain list back, no page errors. The test record,
Expected column and real lists are left to the prod check.

Prod check (2026-12-14, after the 04:22 UTC deploy; a one-off probe on a throwaway branch, signed in, every write
refused, never touching Run now, Change, Remove, the nightly switch or a quick-add; settings, workspaces,
reclassifications, baskets, the book and the lists compared before and after): 30 of 30, nothing written, nothing
changed. The real lists: Whole workbook (71 names, closes of Dec 11, with the Group and Book columns) and My Book (4).
At every level on Whole workbook, and at Sub-Industry on My Book: each name once, counts right, every header's
average place, margin, strength, own rank and volatility equal to its names'; headers span the table, which stays
1,673px wide. Grouped, the cash line went away. Flat at Sub-Industry, the groups ran by average place #5.2 (Hotel and
Motel), #11.7, #16.5 … and the other way #56.3 …; by Strength +66 … and −32 …; by ticker A→Z. Collapse all, a dot
on the chart (APLE) opening its folded group, Expand all; the setting carried to My Book, folds stayed per list; the
setting survived a reload; None gave the plain list and its cash line back; no page errors. Neither real list shows
the Expected column (their test hasn't found a bigger reading followed by a bigger move), so that column's average
is still checked only by the code path it shares with the others.
