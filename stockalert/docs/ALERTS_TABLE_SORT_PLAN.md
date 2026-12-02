# Plan: sortable columns on the Alerts page, and a check of paging + sorting

_Drafted 2026-12-02 on `main` (d69165b). Status: **decisions locked 2026-12-02 (user accepted
D1 and D2 as recommended, and chose to include the Delete Alerts page for D3). P0 done
2026-12-02: paging is correct on the live data (see P0). P1 done and committed 2026-12-02
(server sort). P2 (UI) done 2026-12-02, not committed; nothing deployed yet (P3).**_

## 0. Ask (user's words)

> "on the alerts page can you make the rows sortable by column" … "last triggered for example"
>
> "please build a plan to double check this page is working properly - switching thru pages as
> well as sorting by the columns"
>
> "yes and add delete alerts"

---

## 1. How the page works today (checked 2026-12-02)

| Piece | Where | What it means for this plan |
|---|---|---|
| Table | `app/alerts/_components/AlertsTable.tsx` + `AlertsTableRow.tsx`: plain `<table>`, columns Name, Ticker (ratio alerts show `ratio`), Timeframe, Exchange, Last Triggered, Updated. A row click expands its conditions | Headers are plain text, no sorting at all |
| Paging | `AlertsPagination.tsx`: Previous / "Page X of Y" / Next, per page 10/20/50/100. Page and size are Jotai atoms (`lib/store/alerts.ts`) | Changing page size or any filter resets to page 1 |
| Data, normal path | `useSearchAlerts` → `searchAlerts` → `AlertService.ListAlerts`, one page per request. No filters: `ListAlertsPaginated`; any filter: `SearchAlertsPaginated` + `CountSearchAlerts` | Rows are paged **on the server**, so sorting must happen there too: sorting the 20 rows on screen would not put the most recently triggered alert first |
| Data, browser-filter path | When both name *and* ticker search are set, or a condition type *and* condition text (`needsClientFiltering`), the page loads **every** matching alert with `SearchAlertsStream` and filters and pages in the browser | Sorting here has to happen in the browser, with the same rules as the server |
| Delete Alerts page | `app/alerts/delete/_components/DeleteAlertsContainer.tsx` + `DeleteAlertsTable.tsx`: the same `useSearchAlerts` / `useSearchAlertsStream` calls and the same two paths, a fixed 100 per page, Previous / Next arrows, checkbox selection by alert id ("select page" and "Select all filtered"). Columns: Name, Ticker, Timeframe, Exchange, Conditions, Last Triggered (no Updated column) | One server change serves both pages. Selection is by id, so sorting can't change what's selected |
| Order | Both SQL queries use `ORDER BY updated_at DESC, name ASC` | **Suspected paging bug:** this order isn't unique. Alerts sharing an `updated_at` and a name (bulk imports, same-transaction inserts) can come back in a different order per request, so a row can show on two pages and another on none. The stream reads in 100-row `OFFSET` chunks with the same order, so it can repeat or drop alerts too. Phase 0 checks this on the live data |

## 2. Proposal

**Sortable columns:** on Alerts, Name, Ticker, Timeframe, Exchange, Last Triggered, Updated (all
six). On Delete Alerts, Name, Ticker, Timeframe, Exchange, Last Triggered (Conditions stays plain:
sorting on a condition string isn't useful). Each page has its own sort, and both use the same
rules below.

- Click a header to sort by it. Dates start newest first, text starts A→Z. Click again to reverse.
  An arrow (↑ / ↓, as in the Stock Database table) and `aria-sort` mark the active column.
- **Default** (nothing clicked): Updated, newest first, which is today's order. On Delete Alerts,
  which has no Updated column, no header shows an arrow until one is clicked.
- **Sorting is across all alerts, not the page:** Last Triggered ↓ puts the most recently
  triggered alert anywhere in the list on page 1, row 1.
- **Never-triggered alerts go last** in both directions; they have no date.
- Text sorts ignore case. A ratio alert sorts by the ticker it shows.
- **Ties** break by Updated (newest first), then name, then alert id, so the order is always the
  same and paging can't repeat or skip rows.
- A new sort goes back to page 1. Next / Previous and a page-size change keep the sort. Filters
  and sort combine.

**Server (Go + proto):**
- `ListAlertsRequest` gains `string sort_by = 21` (`name`, `ticker`, `timeframe`, `exchange`,
  `last_triggered`, `updated_at`) and `bool sort_desc = 22`. Unknown or empty → the default.
  Old clients send neither, so nothing changes for them. `buf generate`.
- `SearchAlertsPaginated` gets an `ORDER BY` of `CASE` keys per column and direction (a static
  query, so sqlc keeps working and nothing is spliced into SQL), `NULLS LAST` for Last Triggered,
  and `alert_id` as the final tie-breaker. `ListAlertsPaginated` gets the same tie-breaker. A
  sorted request with no filters goes through `SearchAlertsPaginated` (with empty filters it
  matches every alert). `sqlc generate`.
- The stream keeps the default order (now with the tie-breaker), which fixes its repeat/drop risk
  as well.

**UI:**
- `alertsSortAtom` and `deleteAlertsSortAtom` `{ by, desc }`. The query key includes the sort,
  and `searchAlerts` passes `sortBy` / `sortDesc`.
- One shared sortable header (a button with the arrow and `aria-sort`) used by both tables; the
  Alerts row click still expands. One `compareAlerts(a, b, sort)` in `lib/alert-filters.ts`, with
  the SQL's rules, sorts the browser-filter path on both pages before it's paged.

## 3. Decisions (locked 2026-12-02: D1, D2 as recommended; D3 = both pages)

| # | Question | Recommendation | Alternatives |
|---|---|---|---|
| D1 | What does a third click do? | **Toggle** ↑/↓ only. The default (Updated ↓) is one click on Updated away | Third click clears back to the default (three states) |
| D2 | Remember the sort? | **For the session**, like page size today (a Jotai atom: kept while you move around the app, reset on reload) | Keep it in the URL (`?sort=last_triggered.desc`) so it survives reload and can be shared; or localStorage |
| D3 | The Delete Alerts page's table too? | **No, this page only.** It has its own table and selection logic; it can reuse the same server sort later | Both in one go |

## 4. Phases

### P0: Baseline the live page as it is (read-only, no code change)

A scratch script calls the live site's own server actions, the same way the browser does, so
nothing is written:
- Walk every page of the default list at 20 and at 100 per page. Check each page has the size
  "Showing X–Y of N" promises, the last page has the remainder, `hasNextPage` is false only on the
  last page, and the pages together hold **N distinct alerts**: none twice, none missing. The
  stream (`searchAlertsStream`) gives the full set to compare against, and must itself have no
  duplicates.
- The same with a server filter on (e.g. timeframe = 1d) and with a browser-filter combination.
- Count how many alerts share an `updated_at` + name. If any page walk repeats or drops a row, the
  tie-breaker fix in P1 is confirmed as needed. If not, it's still added (the order should never
  depend on luck).

Output: a short table of what was found, written into this doc.

**Result (run 2026-12-02 00:08 UTC against the live site, read-only, 3 s):**

| Check | Found |
|---|---|
| Full list (stream) | 119 alerts, 119 distinct: no repeats |
| Default list, 20 per page | 6 pages as expected; 20 rows per page, 19 on the last; `hasNextPage` false only on page 6; 119 distinct alerts, none on two pages, none missing |
| Default list, 100 per page (the Delete page's size) | 2 pages (100 + 19); same: every alert exactly once |
| Two walks in a row | Identical order both times |
| Filter timeframe = 1wk | 61 alerts in 1 page, equal to the filtered full list |
| Ties | No two alerts share an updated time *and* a name. Three pairs look tied at millisecond precision (bulk-created "COLD/VTR", "OUT/EQR", "MAA/TRNO" alerts), but Postgres keeps microseconds and returns them in a consistent order |

So **paging works on the live data today**, and the suspected tie bug doesn't show up there. The
tie-breaker still goes in (P1): the bulk-created pairs are a fraction of a millisecond apart, and
two alerts written in one transaction get the same `NOW()`.

What the live data can't exercise: it has no ratio alerts and no names starting lower-case, only
2 exchanges and 2 timeframes, and only 6 pages. Half the alerts (59) have never triggered, which
is a good test of "never-triggered last". The P2 fake backend covers the rest. The browser-filter
path pages an in-memory copy of the stream, so the stream check above covers its data side.

Script: scratchpad `p0/walk.mjs`. It takes the server-action ids from the live JS, because they
change with every build. The P3 re-run adds the sort arguments.

### P1: Server sort + stable order

- Proto fields, `buf generate` (the renamed `bufcli.exe` recipe; restore the churn in gen files
  for other services).
- SQL `ORDER BY` + tie-breakers, `sqlc generate` (pin v1.30.0), handler whitelist and routing.
- Tests:
  - Go: the handler maps every `sort_by` value and rejects unknown ones (falls back to default).
  - Go: a test reads the query text and checks that each `sort_by` value has a key in the
    `ORDER BY`, plus the tie-breaker, so a renamed column can't fail silently.
  - The SQL itself can't run locally (Postgres here only runs inside Docker, and starting Docker
    can bring back the local stack that sends to real Discord). `sqlc generate` checks every
    column name against the schema. The real ordering is checked on live data in P3.

**Done 2026-12-02** (branch `feat/alerts-table-sort`, committed, not deployed):
- `proto/alert/v1/alert.proto`: `ListAlertsRequest.sort_by = 21`, `sort_desc = 22`. Regenerated
  `gen/go/alert/v1/alert.pb.go` and `gen/ts/alert/v1/alert.ts`; the churn in other gen files was
  restored. Old clients send neither field and get today's order.
- `database/sql/queries/alert_queries.sql`: `SearchAlertsPaginated` sorts by `CASE` keys (one ASC
  and one DESC per column). Text is `lower(...) COLLATE "C"`, so the order doesn't depend on the
  database locale and the browser can match it exactly. Blanks and never-triggered go
  `NULLS LAST`. It ends with `updated_at DESC, name ASC, alert_id ASC`, as do `ListAlerts` and
  `ListAlertsPaginated`. Regenerated `database/generated/alert_queries.sql.go` (sqlc 1.30.0;
  churn restored).
- `apps/grpc/alert_service/sort.go`: `alertSortKeys` plus `sortFromListRequest` (anything unknown
  → the default). `ListAlerts` uses `SearchAlertsPaginated` when there's a filter *or* a sort.
  The stream asks for the default order, so its 100-row chunks are now stable too.
- **Found: ratio alerts show "Yes" in the Ticker column** on both pages. The table shows `ratio`
  for them, and that field just holds "Yes"/"No". The server sorts ratio alerts by
  `TICKER1/TICKER2`, and P2 shows that same text. No live alert is a ratio alert today.
- Tests (`sort_test.go`): every key accepted with both directions; unknown, wrong-case and
  SQL-ish values fall back to the default. A second test reads the SQL and checks each key has
  exactly one ASC and one DESC entry, the SQL has no key the handler won't send, and both paged
  queries end with the tie-breaker. **Both kinds of mistake were made on purpose and the test
  caught each** (a DESC entry flipped to ASC; the tie-breaker removed), then restored.
- Gate: all 12 `go.work` modules build and test; UI lint 0 errors (19 existing warnings) and
  `pnpm build` green against the new TS types; `buf lint` reports only findings that were
  already there.

### P2: UI

- Sort atom, header buttons with arrows and `aria-sort`, query key, action arguments,
  `compareAlerts` for the browser-filter path, page reset on a new sort.
- Gate: `corepack pnpm lint` and `corepack pnpm build`.
- Local browser check: `next dev` against a throwaway in-memory AlertService (the fake-backend
  pattern used for the Scanner in the custom-setup work) serving ~250 made-up alerts that include
  every hard case: identical `updated_at` + name, never-triggered, mixed-case names, ratio
  alerts. Headless Chrome over CDP runs the checklist below (§5) except the live-only items. This
  checks the UI wiring; the fake's sorting isn't the real SQL, which P3 covers.

**Done 2026-12-02** (branch `feat/alerts-table-sort`, not committed yet):
- `lib/alert-sort.ts` (its own file rather than `lib/alert-filters.ts`): `ALERT_SORT_KEYS`,
  `AlertSort` (`by: ""` = default), `nextAlertSort` (header clicks), `alertTickerLabel`, and
  `compareAlerts` / `sortAlerts` with the SQL's rules (lower-case code-point order, blanks and
  never-triggered last both ways, ties by updated ↓, name, id). `sortAlerts` leaves the default
  order alone (the stream already arrives in it).
- `components/sortable-th.tsx`: header button with ↑/↓ (faint ↕ when inactive) and `aria-sort`.
- `alertsSortAtom` / `deleteAlertsSortAtom`; `searchAlerts(filters, page, size, sort)` sends
  `sortBy`/`sortDesc`; `useSearchAlerts` keys on the sort. A header click sets the sort and goes
  to page 1. The Alerts page shows Updated ↓ for the default; Delete Alerts shows no arrow until
  a click. Both browser-filter paths sort the full set before paging. The dashboard's top
  triggered list reuses `AlertsTable` without `onSort`, so its headers stay plain.
- Ratio alerts now show `TICKER1/TICKER2` on both pages.
- Go test `TestAlertSortKeysMatchUI` reads `ALERT_SORT_KEYS` and checks it equals `alertSortKeys`
  (a renamed key was caught on purpose, then restored).
- Gate: `corepack pnpm lint` 0 errors (19 existing warnings), `corepack pnpm build` green; the
  sort rules pass 23 checks under Node (scratchpad `p2/sortcheck.mts`).
- Local browser run (scratchpad `p2/drive.mjs`; fake with 250 alerts incl. 4 groups of 5 with the
  same updated time and name, 13 ratio alerts, 125 never triggered, mixed-case names and tickers,
  blank exchanges/timeframes): **148/148 checks passed**, every item in §5 except the live-only
  ones. Each column × direction walked page by page on both pages and both data paths: every
  alert once, in order, request carries the right `sort_by`/`sort_desc`, no console errors.

### P3: Deploy and check on live data

Deploying means merging to `main`. Then, all read-only:
- Re-run the P0 script, now also for **every column × both directions** at 20 and 100 per page:
  each page in order by the rules in §2, the pages together = the full set with nothing repeated
  or missing, and page 1 row 1 equal to the first alert of the whole set sorted in the script.
- Drive the live page in headless Chrome: click each header, check arrows and the first rows, page
  through, change the page size, combine with filters (§5).

## 5. The checklist (what "working properly" means)

**Paging**

| # | Check | Expected |
|---|---|---|
| P-1 | Open the page | "Showing 1–20 of N", "Page 1 of ⌈N/20⌉", Previous disabled |
| P-2 | Next through to the last page | 20 rows per page, the remainder on the last, Next disabled there |
| P-3 | All pages together | N different alerts: none twice, none missing |
| P-4 | Previous back to page 1 | The same rows per page as on the way forward |
| P-5 | Per page 10 / 50 / 100 | Back to page 1; counts and page total update |
| P-6 | Change a filter while on page 3 | Back to page 1; count and pages match the filter |
| P-7 | Browser-filter combination (name + ticker search) | Paging behaves the same as P-1 to P-5 |
| P-8 | Edge cases | Exactly one page; N a multiple of the page size; no results |
| P-9 | Alerts with the same updated time and name | Same page every time, never on two pages |

**Sorting**

| # | Check | Expected |
|---|---|---|
| S-1 | Click each header, then click again | Sorts by it (dates newest first, text A→Z), then reverses; arrow and `aria-sort` follow |
| S-2 | Last Triggered ↓ | Page 1 row 1 is the most recently triggered alert of all, not just of the old page 1 |
| S-3 | Last Triggered ↑ and ↓ | Never-triggered alerts at the end both ways |
| S-4 | Name / Ticker | Case doesn't matter; ratio alerts sort by the ticker shown |
| S-5 | Sort, then Next / Previous / page size | The sort stays; rows continue in order across pages |
| S-6 | New sort while on page 4 | Back to page 1 |
| S-7 | Sort + a filter, both data paths | Same ordering rules; count unchanged by sorting |
| S-8 | Nothing clicked | Updated, newest first (today's order) |
| S-9 | Header click vs row click | A header click sorts and expands nothing; a row click still expands |

**Delete Alerts page** (paging is 100 per page with arrows; nothing is deleted during checks)

| # | Check | Expected |
|---|---|---|
| D-1 | Page through with the arrows | Same as P-2 to P-4 at 100 per page: every alert once, "Page X of Y" right |
| D-2 | Sort each of its five columns, both directions | Same as S-1 to S-7 |
| D-3 | Select some rows, then sort or change page | The same alerts stay selected (by id); the count in the action bar doesn't change |
| D-4 | "Select page" after sorting | Selects exactly the rows now shown |
| D-5 | "Select all filtered" with a sort | Selects the same set as without a sort |

## 6. Known edges

- Sorting by Last Triggered or Updated can't use an index (`ORDER BY CASE …`). With alerts in the
  thousands, sorting them in Postgres takes milliseconds; revisit only if the table grows a lot.
- Alerts change underneath you: an alert that triggers while you're on page 2, sorted by Last
  Triggered, moves to page 1. Paging is a live view, not a snapshot. Same as today with Updated.
