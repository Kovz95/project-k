# Long/Short Book: cleaner page, shared ticker picker, snapshots (plan)

_Drafted 2026-12-02. Status: **built 2026-12-02 with D1–D4 as recommended** (local; not shipped yet). Snapshot math: the kernel cuts each series at the as-of day (`cutSeries` in lib/bookCorr.ts) rather than taking an `endDay` task field; same result. History: lib/bookHistory.ts; tests scripts/test-book-history.ts._

## 0. Ask (user's words, trimmed)

> "make a plan to redo the long/short book page so it's a lot cleaner"
>
> "have our same dropdown menu that we're using on the charts page and other parts to search for a ticker … use that
> same window in order to add longs and shorts" — today it's "a text box … 'add long, add short' but then you click the
> global button and it actually has … the full thing"
>
> "same with 'most correlated with': any ticker … the same dropdown menu as on the charts page when you click on the
> carousel … the different sectors … and then it has a search bar"
>
> "add a way to save the date (click save) to have a snapshot and then you can pull it up from any date"
>
> "the 'find correlated names among', i don't really get what that is"

## 1. What's wrong today

| Area | Today | Problem |
|---|---|---|
| Adding names | Per side: a plain text box + **Add** + a separate **Global** button | Three controls per side; the box has no list, no sector chips, no names. The real picker hides behind "Global" |
| Lookup | The same text box + **Look up** + **Global** | Same problem |
| Settings bar | Lookback, Bars, Show top, Hide-book checkbox, Book-filter note, Refresh, Run and a status line, all on one row | Crowded. Most of it is set once and never touched |
| "Find correlated names among" | A full group-scope control (Workbook / Global, six level dropdowns, country, exchange, Start blank / All) always open | Unclear name. It is the pool each position's "top correlated" names are picked from; 95% of the time it stays "Workbook" |
| Row actions | Size, date, note, flip and remove are all inline columns | Wide rows; the useful numbers (P&L, top correlated, hedge) get squeezed |
| Bottom | Pairs in book, Lookup and Top pairs in scope as three side-by-side cards | Each card is cramped; Lookup is the one people use most and is the smallest |
| History | None. The book is only "now" | No way to see what the book was on a past date |

## 2. The shared ticker picker

`components/UnifiedTickerPicker.tsx` is the app's shared ticker search (29 files use it). It is the same window as the
Charts carousel dropdown:

- a search box (ticker or company name);
- the **same classification chips** as the Charts carousel (Economy → Subindustry, your tag columns, and now Book);
- a **Global** switch at the top that swaps the list for the 9,414-name Global Universe (same chips, same search);
- a "Use as Yahoo symbol" row for anything not listed (SPY, an ETF, a future);
- `clearOnSelect` ("add" mode): after a pick the box clears and the list stays open, so several names go in one after
  another.

The Charts carousel's own dropdown (in `ChartArea.tsx`) is an older inline copy of the same idea with baskets and A/B
ratios added. The Book page doesn't need baskets or ratios, so it uses UnifiedTickerPicker (D1).

Where it goes on the Book page:

| Today | New |
|---|---|
| Longs header: text box + Add + Global | **+ Add long** picker (add mode) |
| Shorts header: text box + Add + Global | **+ Add short** picker (add mode) |
| Lookup: text box + Look up + Global | **Most correlated with:** picker (pick = show its list) |

A pick on the other side's list still moves the name over (keeping its date, size and note), as now. Pasting
`O, PLD, AVB` into the add box still works: a comma or space-separated paste adds every symbol (kept from today's box).

## 3. New layout

```
┌─ Long/Short Book ──────────────────────────────────────────────────────────────────────────────┐
│ Viewing: [ Live book ▾ ]   [ Save snapshot ]                     1y · daily · top 5   [⚙ Settings] │
├────────────────────────────────────────────────────────────────────────────────────────────────┤
│  LONGS 3 · 12%   SHORTS 3 · 8%   NET +4%   GROSS 20%   HEDGE ρ .62   SAME-SIDE ρ .41   P&L +1.8% │
├───────────────────────────────────────────────┬────────────────────────────────────────────────┤
│ Longs  [+ Add long ▾ search…]                 │ Shorts  [+ Add short ▾ search…]                 │
│ Ticker   Size  Added   P&L    1D   Top correlated            Best hedge    ⋯                    │
│ O        5%    03-02  -2.9%  +.4  NNN .79 S · ADC .73 · …   NNN .79       ⋯ (flip, note, remove)│
│ …                                             │ …                                               │
├───────────────────────────────────────────────┴────────────────────────────────────────────────┤
│ [ Most correlated with ] [ Pairs in my book ] [ Top pairs in scope ]   ← tabs, one wide panel    │
│ Most correlated with: [ ▾ search any ticker… ]   → ranked list, + Long / + Short on each row      │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Header**: the snapshot controls (§4) and a one-line summary of the settings ("1y · daily · top 5"); everything
  else moves into a **⚙ Settings** popover: Lookback, Daily / Weekly, Show top, Hide names already in my book,
  Compare against (below), Refresh prices.
- **Summary strip**: the numbers that matter as tiles: counts and gross per side, net, gross, average ρ long-vs-short
  (how hedged), average ρ same-side (how doubled-up), and P&L (size-weighted when sizes are set).
- **Tables**: Ticker (name under it), Size, Added, P&L, 1D, Top correlated chips, Best hedge, and a **⋯** menu holding
  Flip side, Note and Remove. A small note icon shows on rows that have a note. Size and Added stay click-to-edit.
- **Bottom**: one wide tabbed panel. "Most correlated with" is the first tab (it's the one used most).
- **Status** ("vs 98 names · 251 daily returns · 2025-12-01 → 2026-12-01") moves to small text under the summary strip.
- The "Run on N names" button only appears when the pool passes 600 names, as now.

### "Find correlated names among" → "Compare against"

What it is: each position's **Top correlated** list is picked from a pool of names. That pool is the workbook (every
REIT) plus your book, unless you change it. Point it at a Global group (say, US Software) and the lists show which
software names each position moves with.

New version (D4):
- Renamed **Compare against**, inside ⚙ Settings, as one line: `Compare against: REIT workbook (98 names) ▾`.
- The choices: **REIT workbook** (default) or **A Global group…**, which opens the existing group picker in the popover.
- Your book is always included, whatever the pool.
- The header summary shows it only when it isn't the default ("vs US Software, 412 names").

## 4. Snapshots

### 4.1 Save

**Save snapshot** opens a small box: date (today, editable for backfilling) and an optional note ("pre-earnings",
"after the NNN trim"). It saves a full copy: longs, shorts, sizes, added dates, notes, and the settings.

Stored in one server pref `reit-viz:book:snapshots` (shared by both data modes, like the book), newest first. Each entry:
`{ id, date, savedAt, note, longs, shorts, window, freq, topK }`. A second save on the same date asks "Replace the
2026-12-02 snapshot or keep both?".

### 4.2 Pull up any date

**Viewing:** dropdown: `Live book` (editable), then every snapshot by date with its note, then **Pick a date…**
(D2): any past date, not only saved ones. That needs an automatic history:

- Every edit appends to a change log stored with the book (`{ at, op: add | remove | flip | size, t, side, w }`).
  A few hundred bytes a day of edits; no full copies.
- The book on any date = the newest snapshot on or before it, with the logged changes up to that date replayed on top.
  Before the first log entry, the earliest snapshot is used. A date before any record says so.

### 4.3 What a snapshot view shows

A banner: **"Book as of 2026-11-15 · read-only"** with **Back to live** and **Restore as my book** (asks first; the live
book is snapshotted automatically before it is replaced, so a restore can be undone).

The numbers (D3):
- **Correlations as of that date**: the lookback window ends on the snapshot date, so the top correlated names, hedges
  and pairs are what they were then.
- **P&L, two columns**: "Added → snapshot" (what the position had made by then) and "Since snapshot" (how it has done
  since, to the latest close). The summary strip shows the book's P&L since the snapshot.
- **Changes vs live**: a line listing names added, removed and flipped since that date, e.g.
  "Since 11-15: +MAA long, −AVB, NNN short → long".

Viewing a snapshot never changes the live book or the app-wide **Book** filter (that always follows the live book).

### 4.4 Engine change

`lib/bookCorr.ts` gets an optional `endDay`: series are cut at that day before the axis is built, so the window ends
there (the median-last-bar rule then applies within the cut). The loader (`lib/bookCorrLoad.ts`) anchors
`sinceForWindow` to the as-of date. `positionReturn` gains an end day for "Added → snapshot". Golden tests extend
`scripts/test-book-corr.ts`: a cut at day D equals running on data that stops at D.

## 5. Decisions (recommendation first)

| # | Question | Recommendation |
|---|---|---|
| D1 | Which picker? | **UnifiedTickerPicker** (shared, same chips + Global switch + Yahoo row as the Charts carousel; add mode built in). The alternative, pulling the Charts carousel dropdown out of ChartArea into a shared component, is a bigger, riskier change for the same window minus baskets / ratios |
| D2 | Snapshots: manual only, or manual + any date? | **Both**: Save snapshot for named points, plus the automatic change log so "Pick a date…" works for any day from now on (history starts when this ships) |
| D3 | Numbers in a snapshot view | **As of that date** (correlations and P&L then) **plus a "Since snapshot" P&L column** |
| D4 | "Find correlated names among" | **Rename to "Compare against", move into ⚙ Settings as one line**, default REIT workbook. (Alternative: remove it and always use the workbook; Global names stay reachable through the picker and lookup) |

## 6. Phases

| Phase | Work | Done when |
|---|---|---|
| P1 | Pickers: UnifiedTickerPicker in add mode for longs / shorts (keeps paste of lists), and for the lookup | Add a Workbook name, a Global name (via the switch), a Yahoo symbol and a pasted list on each side; lookup the same three |
| P2 | Layout: header, ⚙ Settings popover (incl. Compare against), summary strip, slimmer tables with the ⋯ menu, tabbed bottom panel | Every existing control still reachable; `verify-book.mjs` updated and green |
| P3 | Snapshots: store, Save box, Viewing dropdown, read-only view, Restore, Delete, engine `endDay` | Save → reload → pick the snapshot → same names, as-of numbers match an independent calculation |
| P4 | Any-date history: change log + replay, "Pick a date…" | Edits on two days → pick each day → the book as it was |
| P5 | Verify locally, ship, verify on prod with stores blocked | All green; prod stores unchanged |

Hints (`lib/hints/book.ts`) and the page explainer are rewritten with the layout; test ids are kept where the control
survives (`book-row-*`, `book-top-*`, `book-hedge-*`, `book-status`, `book-freq`) so the existing probes keep working.

## 7. Verification

- **Unit**: `scripts/test-book-corr.ts` (as-of cut), new `scripts/test-book-history.ts` (log replay: add / remove /
  flip / resize across days, snapshot + log, date before any record).
- **Local** (5210 verify Vite): add through each picker path; paste a list; settings popover changes recompute;
  Compare against a Global group; save two snapshots on different dates; view each (as-of correlations vs an
  independent Pearson ending that day; P&L "since snapshot" vs Yahoo closes); restore and undo; Pick a date… after
  edits on two simulated days; the app-wide Book filter still follows the live book while a snapshot is viewed.
- **Prod**: the usual guarded probe (prefs / kv / overrides / alerts / ticker-labels blocked, workspace GETs answered
  with `[]`, non-GET refused, store snapshots before / after), with a test book and test snapshots seeded in the probe
  profile's localStorage.

## 8. Edge cases

- **Snapshot of names with no data then** (a recent IPO): listed, marked "no prices on that date".
- **Global / Yahoo names in an old snapshot**: priced the same way as live (Yahoo bars), so they still work.
- **Restoring while another computer edits**: restore is a normal book save; the server copy wins on the other machine's
  next focus, as now.
- **Change log growth**: capped at 5 years of entries; older entries fold into an automatic snapshot.
- **Weekly bars as of a mid-week date**: the last bar is that week's last real price up to the date (same rule as
  the live weekly range).
