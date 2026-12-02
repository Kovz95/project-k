# Filter any page by the Long/Short Book (plan)

_Drafted 2026-12-02. Status: **built 2026-12-02** with the §3 recommendations (D1–D4 all as recommended). See §7 for
where the build differs from the plan._

## 0. Ask (user's words)

> "is there a way to also filter pages by the long short book"
>
> "can you build a plan to implement this - i.e. on the rankings page filter by the stocks in the long short book"

So: on Ranking (and every other page with name filters) a **Book** filter: Long, Short, or both. It should always match
what the Long/Short Book page holds, with no setup.

## 1. What exists today

**It already works, opt-in.** The Book page has a "Copy to tag column 'Book'" toggle (off by default). When it's on, the
page writes Long / Short into a custom tag column named "Book" (docs/custom-tags-plan.md). Tag columns are filter keys
(`tag:<columnId>`) in the shared filter object, so Ranking's filter row gets a **Book** dropdown with no Ranking code:

| Piece | Where | Note |
|---|---|---|
| Ranking filter row | `pages/Ranking.tsx` → `ClassificationFilters` → `TagFilterDropdowns` | Tag dropdowns render for every live column |
| Matching | `lib/classFilterCore.ts` `applyClassFilters` → `lib/tickerTagsCore.ts` `matchesFilterKeys` / `filterValueOf` | OR within a key, AND across keys |
| Saved with the page | `serializeClassFilters` keeps `tag:` keys | Workspaces, presets, "Run on this group" carry it |
| Other pages | `ClassificationFilters` on 24 pages, `GroupScopeControl` on 23, every ticker picker's chip row, Charts sidebar "Group by" | All tag-aware |
| Baskets | `lib/autoBaskets.ts` "Auto Tag: Book › Long / Short" | Ranking's basket scope can use them |

**Gaps:**

1. **Hidden and off by default.** Nobody finds it. (Prod 2026-12-02: no "Book" column; a "Test" column holds VICI = Short.)
2. **A copy that can drift.** The column is an ordinary editable tag column. An edit on Universe isn't seen by the
   Book page, and the copy only refreshes while the Book page is open.
3. **Extra server writes** on every book edit, and a Universe column the user never asked for.
4. **Ranking's filter memo leaves `useTagVersion()` out of its deps** (`Ranking.tsx:1036`). That breaks the rule in
   the custom-tags plan: when tags load after the rows, a restored tag filter can stay stale until something else
   changes.

## 2. Design: a built-in, read-only "Book" tag column fed by the book itself

Not a copy: a **virtual tag column**, id `sys-book`, name "Book", values Long / Short. It is computed in the client from
the `reit-viz:book` pref and never stored in the tag store or sent to the server. Every tag-aware surface treats it as
a column, so it gets the filter everywhere with almost no page code.

### 2.1 One book store, loaded app-wide — `lib/bookStore.ts` (new)

Today only `pages/Book.tsx` loads the book, on mount. For a Book filter on Ranking without visiting /book first, the
book must load at app start:

- Move `BookBlob`, `BOOK_KEY`, `normalize`, `readLocal` out of Book.tsx.
- Module state: boot from the localStorage copy at import (instant), then `loadServerPref(BOOK_KEY)` once; the server
  wins. Re-hydrate on window focus (15 s throttle, like tags), so an edit made on another computer shows up.
- `useBook()` (useSyncExternalStore) and `updateBook(fn)`. The save is hydration-gated (`saveServerPref`), same rule as
  now: a stale boot copy never overwrites a newer server value.
- Book.tsx reads and writes through it instead of its own `useState` + save effect. No behaviour change on /book.
- Kicked off from `lib/tickerTags.ts` at import (tags hydrate there already), so any page that filters by tag loads
  the book.

### 2.2 Virtual columns in the tag core — `lib/tickerTagsCore.ts`

- `setVirtualTagColumn(id, name, values | null)` keeps built-in columns **beside** the user store.
- `getTagStore()` returns user columns + virtual columns merged; `liveColumns` includes them, so `activeFilterKeys`
  treats `tag:sys-book` as live.
- Edits must never persist the merged copy: `setTagStore` drops `sys-` ids, edit paths in `lib/tickerTags.ts` read
  the user-only store (`getUserTagStore()`), and the server rejects `sys-` column ids (defence in depth).
- `bookStore` publishes the column whenever the book changes; an empty book removes it, so no empty "Book" dropdown
  appears.

### 2.3 Matching book names to rows

Book symbols are workbook tickers (O), Global names' price symbols (MSFT, COST), or any Yahoo symbol (SPY).

- Store each value under `tagKeyOf(symbol)` (workbook ticker, or Global row id via the ticker / FactSet-listing index)
  and the raw symbol. `tagValueOf` already tries row id, ticker and FactSet listing.
- **Gap to close:** a Global name picked by price symbol whose symbol is neither its row id nor its FactSet listing
  (foreign listings) wouldn't match. Extend `setTagGlobalIndex` to also index `priceSymbolOf(row)` (shared/priceSymbol)
  → row id.
- A symbol with no row anywhere (SPY) just has nothing to match. Ranking ranks workbook names, so only book names in the
  workbook can appear there.

### 2.4 Read-only wherever tags are edited

| Surface | Change |
|---|---|
| Universe › Workbook / Global tag cells (`TagCell`) | Book column renders as a non-editable L / S badge; tooltip "Edit on Long/Short Book" links to /book |
| Column ⋮ menu (`TagColumnMenu`) | Rename / Delete hidden for `sys-` columns |
| "+ Tag" / Tag members on basket cards (`TagMembersButton`), `BulkAddByGroup`, value datalists | `sys-` columns not offered as targets |

### 2.5 What each surface gets with no page code

- **Ranking**: a **Book** dropdown in the filter row (Long / Short; pick both for the whole book), saved with the
  page's presets and workspaces.
- The same dropdown on every page using `ClassificationFilters` or `GroupScopeControl`, and on every ticker picker.
- Charts sidebar "Group by: Book".
- "Auto Tag: Book › Long / Short" baskets, which also feed Ranking's **basket scope** select.

### 2.6 Ranking extras (small)

- **R1** Add `useTagVersion()` to the filter memo deps (gap 4). The rows then re-filter the moment the book loads or
  changes.
- **R2** Group By lists tag columns too (Book included). `grouped` reads `filterValueOf(r, key)` for `tag:` keys, and
  ungrouped names fall into "Not in book" / "Untagged", sorted last.
- **R3** A small L / S badge beside the ticker on Ranking rows for names in the book (green L, red S), so book names
  stand out even without the filter.

### 2.7 Retire the mirror toggle

With the built-in column, "Copy to tag column 'Book'" is redundant and the source of drift. Remove the toggle and its
effect from Book.tsx. A user column already named "Book" stays untouched; the user can delete it on Universe. (Prod
has none.)

## 3. Decisions (recommendation first)

| # | Question | Recommendation |
|---|---|---|
| D1 | Built-in read-only column (§2) or just turn the existing mirror on by default? | **Built-in.** One source of truth, no drift, no server writes |
| D2 | Remove the "Copy to tag column 'Book'" toggle? | **Yes** (§2.7) |
| D3 | Ranking extras R2 (Group By Book) and R3 (L/S badge)? | **Yes**, both small. R1 is a bug fix either way |
| D4 | Where the filter shows | **Everywhere tags already show** (free). Ranking is the one with extras |

## 4. Phases

| Phase | Work | Done when |
|---|---|---|
| B0 | `lib/bookStore.ts`; Book.tsx moved onto it | /book behaves exactly as now (existing `verify-book.mjs` 36/36); the book loads on app start without visiting /book |
| B1 | Virtual columns in `tickerTagsCore` + price-symbol index + write guards (client and server) | Unit tests §5.1 pass; a user tag edit never writes `sys-book` anywhere |
| B2 | Read-only UI (§2.4), mirror toggle removed (§2.7), hints updated (`lib/hints/book.ts`, tag hints) | Universe shows a read-only Book column; no edit path reaches it |
| B3 | Ranking R1–R3 | Ranking filter, Group By and badge work and survive reload / workspace restore |
| B4 | Verify locally, ship, verify prod (§5) | All green; stores unchanged on prod |

## 5. Verification

### 5.1 Unit (`scripts/test-book-filter.ts`, tsx, pure)

- Merged store = user + virtual; the persisted / serialized store has no `sys-` ids.
- `activeFilterKeys` keeps `tag:sys-book` while the column is live, ignores it once the book is empty.
- Matching: workbook ticker, Global row id, FactSet listing, and price symbol all find their row; SPY matches nothing.
- `applyClassFilters` with Book = {Long} returns the longs; {Long, Short} returns the whole book; AND with a Subindustry
  filter.

### 5.2 Local (verify Vite on 5210, headless Chrome)

1. Book: long O, PLD; short NNN, SPY.
2. Fresh load straight onto **#/ranking** (never visiting /book): the Book dropdown lists Long (2), Short (1).
   - Long → exactly O, PLD.
   - Short → NNN.
   - Both → 3 rows (SPY not in the workbook).
3. AND with a Subindustry filter narrows further.
4. Group By Book → groups Long / Short / Not in book. L/S badges on O, PLD, NNN.
5. Add MAA on /book, back to Ranking → 3 longs, without a reload.
6. Reload and workspace restore keep the Book filter.
7. Universe: the Book column is read-only, with no Rename / Delete in its menu.
8. A user tag edit sends no request mentioning `sys-book`.
9. Charts sidebar "Group by: Book"; the "Auto Tag: Book › Long" basket has O, PLD.
10. One Global page (a `GroupScopeControl` tab, Global source) filters a Global-picked name by Book.

### 5.3 Prod (stores blocked, per the probe rules)

- `Network.setBlockedURLs` on prefs / kv / workspaces / custom-charts / overrides / exclusions / alerts /
  `ticker-labels/*`, plus CDP Fetch refusing non-GET `/api` except known reads. Snapshot the stores before and after
  (`snap-prod-stores.mjs`).
- With prefs blocked the user's real book can't load, so the probe **seeds the book in its fresh profile's
  localStorage** before opening #/ranking, then runs §5.2 steps 2–4 and 6.

## 6. Edge cases

- **Brand-new computer with a saved Book filter**: until the server's book arrives, the column isn't live, so the
  filter is ignored and every row shows for a moment. R1 then re-filters. Acceptable; the localStorage copy removes it
  on every later visit.
- **Empty book + saved Book filter**: the column isn't live, so the filter is ignored (the existing rule for a removed
  tag column), not "show nothing".
- **Search box**: tag values count in search (custom-tags D5), so typing "long" also matches book longs. That's
  consistent with other tags.
- **Screen alerts**: an alert built from a filtered Ranking freezes its name list at creation (narrowed universes are
  frozen; screen-alerts plan). A Book-filtered alert keeps the names the book had then. The Alert dialog should say so.
- **Web Workers** don't see tags (no localStorage), same as user tags today. A page that filters names inside a worker
  wouldn't apply the Book filter; Ranking filters on the main thread (`Ranking.tsx:1033`), so it's unaffected.

## 7. As built

- **Files**: `lib/bookStore.ts` (new), `lib/tickerTagsCore.ts` (virtual columns, `getUserTagStore`,
  `isSystemTagColumn`, `BOOK_TAG_COLUMN_ID`), `lib/tickerTags.ts` (edits start from the user store, `sys-` guards,
  imports the book store), `components/TagColumns.tsx` (read-only cell / header / menu), `pages/Book.tsx` (on the
  store, toggle removed), `pages/Ranking.tsx` (R1–R3), hints in `lib/hints/book.ts` and `lib/hints/ranking.ts`.
- **§2.3 price-symbol index: not needed.** `priceSymbolOf` always returns either the row id or its FactSet listing,
  and `setTagGlobalIndex` already indexes both, so a Global name picked by price symbol matches without a change.
- **Server: no change.** `/api/ticker-labels` already accepts only `c_…` column ids, so `sys-book` is refused there.
- **Book.tsx** keeps its own controls but boots from `getBook()`, waits for `whenBookHydrated()`, saves through
  `setBook()` (which skips an identical blob, so opening /book no longer writes the default blob when nothing
  changed), and re-applies the book when a focus re-read brings a newer server copy (`useBookServerRev`).
- **Book column order**: built-in columns come first in every tag list (filter rows, Universe, sidebar group-by).
- **Auto Tag baskets** come for free as planned: "Auto Tag: Book › Long / Short".
- **Universe master filter** gets the Book dropdown too (it is a tag-aware filter row), so the whole app can be
  narrowed to the book from Universe.
- **Tests**: `scripts/test-book-filter.ts` (33 checks); local browser runs `verify-book-filter.mjs` (33 checks:
  §5.2 steps 2–10, restore via a parked workspace load) and the existing `verify-book.mjs` (39 checks).

