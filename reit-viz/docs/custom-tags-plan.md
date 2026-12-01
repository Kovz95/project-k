# Custom tag columns on Universe › Workbook and Global, filterable everywhere (plan)

_Drafted 2026-12-01. Status: building (T0–T4), then prod verify (T5)._

## 0. Ask (user's words)

> "add a feature in the universe page for the workbook tab and the global page … add them either/or and it'll sync to one
> or the other. … create a custom tag maybe a column at the end where you could type in a word … tag it and then you can
> also filter by this tag … if you add it to one, it goes to the other and vice versa and then you can filter by that
> anywhere else if you're in one or searching for a ticker anywhere else in the app."
>
> "thoroughly go through everywhere you select a ticker symbol and have the feature to filter by a tag. then maybe have the
> ability to create multiple tags so you can add a new column with a new tag."

So: **user-made tag columns** (as many as wanted, e.g. "Theme", "Conviction", "Book"), a typed value per name, the
same columns and values on both Universe tabs, and a filter for each column on every ticker picker and universe filter
in the app.

## 1. What exists today (and is reused)

| Piece | Where | Reuse |
|---|---|---|
| One company, one key across both tabs | `lib/classOverrideApply.ts` `overrideKeyFor` (ticker, then FactSet listing) | Same matching rule for tags |
| Per-key server sync, never a full-map replace on edit | `lib/reclassificationOverrides.ts` (serialized per-ticker POSTs; hydrate merges) | Same pattern; the 2026-07 clobber lesson applies |
| Editable cell | `components/ClassOverrideCell.tsx` | A sibling `TagCell` with the same Enter / Esc / blur behaviour |
| Filter state | `ClassFilters` (`lib/classFilterCore.ts`), `ScopeSelection.filters` (`lib/groupScope.ts`) | Tag filters ride in the same object under `tag:<columnId>` keys, so saving, restoring and hand-offs (workspaces, presets, "Run on this group") need no new plumbing |
| Shared picker filters | `ClassFilterRow` + `useTickerClassFilter` / `classFilterChoices`, `ClassificationFilters` (+ `…WithSource`, `useOptimizerClassFilter`), `GroupScopeControl` (`useGroupScope`), `GlobalTickerList` (`GlobalPickerSwitch`, `GlobalPickButton`), `GlobalNamePicker` | Each gets the tag dropdowns; the pages using them get tags with no page code |
| Own filter rows | Charts carousel (`ChartArea` + `Dashboard`), Correlation `TickerClassSelect`, `BulkAddByGroup` | Updated one by one |

Identity check (2026-12-01): the Bloomberg and FactSet global files have the **same 9,414 row ids** with the same FactSet
listings, and workbook tickers are plain symbols in both modes.

## 2. Design

### 2.1 Store (server)

`sharedDataDir()/ticker-tags.json` (one file for both data modes, D2):

```json
{ "columns": [{ "id": "c_m3x9k2", "name": "Theme", "createdAt": 1764547200000 }],
  "values":  { "c_m3x9k2": { "NVDA": "AI", "EQIX": "AI", "AMT": "Towers" } } }
```

Routes (`/api/ticker-labels`, a neutral path: ad blockers ate `/api/prefs`, and "tags" is in filter lists):

| Route | Does |
|---|---|
| `GET /api/ticker-labels` | The whole store |
| `POST /api/ticker-labels/columns` `{id, name}` | Add a column (idempotent on id) |
| `POST /api/ticker-labels/columns/:id` `{name}` | Rename |
| `POST /api/ticker-labels/columns/:id/delete` | Remove a column and its values; snapshot to `ticker-tags.json.bak` first |
| `POST /api/ticker-labels/values` `{column, key, value}` | Set one name's value; empty clears it |
| `POST /api/ticker-labels/values/_bulk` `{column, keys[], value}` | Set (or clear) one value on many names: a merge, never a replace |

Validation: names ≤ 40 chars, values ≤ 60 chars, keys `^[A-Za-z0-9.*^=_/ -]{1,32}$`, at most 50 columns.

### 2.2 Client store

- `lib/tickerTagsCore.ts` — pure, no React: the cached store, `tagKeyOf(row)`, `tagValueOf(row, columnId)`,
  `filterValueOf(row, key)` (class level or `tag:` key), `isTagKey`, a global-index setter (fed by
  `loadGlobalRecords`, so this file imports nothing heavy).
- `lib/tickerTags.ts` — hooks + edits: `useTagColumns()`, `useTickerTags()`, `createTagColumn`, `renameTagColumn`,
  `deleteTagColumn`, `setTagValue`, `setTagValueBulk`. localStorage (`reit-viz:ticker-tags:v1`, **not** mode-scoped)
  is only a boot cache. Edits apply locally at once and go to the server through one serialized queue; the server copy
  is re-read on load and when the window regains focus, so a second browser catches up.

**Key per company (D3):** its Global row id when the company is in the Global file (the same id in both data modes),
else its workbook ticker. A lookup also tries the row's ticker and FactSet listing, so a value saved either way is found.

### 2.3 Filtering

- Tag filters live in the existing filter objects under `tag:<columnId>`. OR within a column, AND across columns and
  levels, exactly like classification levels.
- The matching code (`applyClassFilters`, `matchesClassFilters`, `hasClassFilters`, `applyScope` / `levelOptions`,
  `filterTickersByClassification`, `useTickerClassFilter`, `classFilterChoices`) reads values through
  `filterValueOf`, so a tag filter works on any row that has a ticker, with or without classification fields.
- A filter on a column that no longer exists is ignored (D4).
- Rows from the two choke points (`useUniverse().allTickers`, `useGlobalUniverse()`) also carry the values as
  `tag:<id>` fields, so tables, CSV and column filters can read them directly.
- Text search boxes (picker searches, filter-bar search, Ctrl+K) also match tag values (D5).

### 2.4 UI

**Universe › Workbook and Universe › Global**
- Tag columns at the end of the table. Header: name, sort, column filter (funnel), and a menu: Rename, "Tag the N
  rows shown…", Delete.
- **+ Tag column** button at the end of the header row: name it, and it appears on both tabs.
- Cells: click → type (datalist of the column's values) → Enter / blur saves, Esc cancels, clear the text to remove.
- Global CSV export includes tag columns. The help line under each table says edits sync with the other tab.

**Every ticker picker / universe filter:** one `TagFilterDropdowns` component renders a dropdown per tag column
(values with counts, narrowed by the other picks), placed after the classification dropdowns. It hides a column
nobody in the list has tagged, and hides entirely when there are no tag columns. Pickers that list names show the
name's tag values as small pills.

## 3. Coverage (every place you pick or filter tickers)

| Surface | Gets tags through | Pages |
|---|---|---|
| `ClassFilterRow` (+ `useTickerClassFilter`, `classFilterChoices`) | shared | UnifiedTickerPicker (every "Add leg" / pair-combo / optimizer single picker), StockSymbolPicker (Charts Pick Series, + Add stock, compared chip, Pairs & Formula legs), ChartsComparePanel, Pairs legs, Pair Rank, Premium/Discount peers, Valuation Re-rate |
| `ClassificationFilters` | shared | Universe master filter (so every universe-following tab), Universe › Global filter, `ClassificationFiltersWithSource` pages, all `useOptimizerClassFilter` pages |
| `GroupScopeControl` | shared | the ~21 group-scope pages (Correlation, Performance, Seasonality, Analogs, Walls…) |
| `GlobalTickerList` | shared | every Global switch and every free-typed box's Global button |
| `GlobalNamePicker` | shared | its pickers |
| Charts carousel | own row | Charts |
| Correlation `TickerClassSelect` | own row | Correlation driver picker |
| `BulkAddByGroup` | own row | bulk add by group |
| Ctrl+K palette | search | everywhere |

Not included: server-side nightly alert universes (they don't read client filters today), group-by selectors
(Performance "group calls by level" etc. group by classification; tags are not a level there).

## 4. Phases

| Phase | Scope | Done when |
|---|---|---|
| **T0** | Server store + routes; `tickerTagsCore` + `tickerTags`; `scripts/test-ticker-tags.ts` | Test green: keys (row id / workbook / listing fallback), lookups, filter matching, removed-column filters ignored |
| **T1** | Universe › Workbook + Global tag columns (add, rename, delete, edit, bulk tag, sort, column filter, CSV) | Local probe: add a column on Workbook, tag a name, see it on Global, and the reverse; reload keeps it |
| **T2** | Filter core reads tags (`classFilterCore`, `groupScope`, `filterTickersByClassification`, choke-point fields) | `tsc` clean; T0 test covers matching |
| **T3** | `TagFilterDropdowns` on every surface in §3; tag pills in pickers; search matches tags; Ctrl+K | Local probe: filter by tag in UTP, StockSymbolPicker, Global list, GroupScopeControl, ClassificationFilters, carousel |
| **T4** | Hints for the new controls (`lib/hints`), `scripts/test-hints.ts` green | — |
| **T5** | Commit, push, prod verify (write guard; any test column removed and the store compared with its snapshot) | Prod probe green, store unchanged |

## 5. Decisions (defaults chosen)

- **D1 One value per name per column.** A second tag on a name goes in another column (e.g. "Theme" and "Book").
- **D2 Shared across data modes.** Unlike reclassifications (per mode, because level names differ), tags are your
  own labels, so switching between Bloomberg and FactSet keeps them.
- **D3 Key = Global row id, else the workbook ticker** (§2.2).
- **D4 Removing a column** asks first (saying how many names lose a value), snapshots the file, and drops any filter
  on that column instead of leaving pickers empty.
- **D5 Search matches tag text,** so typing "AI" in a ticker search also finds names tagged AI.
