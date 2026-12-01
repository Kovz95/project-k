# Weekly Ranks — dated calls, history, scorecard (build plan)

Written 2026-12-01. Extends `/weekly-ranks` (`pages/WeeklyRanks.tsx`, engine
`lib/convictionGraph.ts`, original plan `docs/conviction-ranking-plan.md`).

**Status (2026-12-01): H0–H4 built and verified locally** (not yet committed).
- `scripts/test-rank-scorecard.ts`: 75 golden checks (both engines).
- `test-hints` and `tsc` pass, and the text contrast check passes in both themes.
- Headless probe (`verify-weekly-ranks-history.mjs`, session scratchpad): 47/47
  against the 5210 verify server, with every store blocked. Snapshot spread / IC,
  per-name returns and call A − B equal an independent in-page calculation from the
  same closes. The probe includes a regression pass over ties, conflict → Snap and
  the Changes view.

Changes from the plan:
- Pair Rank imports are dated and logged as `import`, but carry no per-call note
  (the list's own note already says where they came from).
- The reconcile effect now waits until a list's basket resolves. Otherwise, with
  async basket loading, it reconciled against the manual adds alone and dropped
  every basket name; that is an older latent bug, and it would now also log
  spurious "dropped" calls.
- Backdated snapshots: the ORDER is dated to the chosen day, but the calls in them
  only count from the save day (`callEvidenceDate`). Calls aren't invented in the
  past.

The analyst's ask: "if I say I like A over B, put it down in the app and later
recall that on this date I liked it." Today the page saves *rankings*
(snapshots) but:

1. **Calls have no date or reason.** A pin is a bare `[winner, loser]` tuple.
2. **Saved calls can't be seen.** Snapshots store `pins`/`ties`, but the page only
   reads `snapshot.order` (Prior rank / Places moved). A retracted call vanishes.
3. **Nothing says whether the calls were right.** No forward-return check of a
   snapshot or a call.

Three features, one release.

---

## 0 · Data model (all inside the existing `reit-viz:weekly-ranks:lists` blob)

Additive, optional fields, so old blobs load unchanged and the per-mode copy,
ticker-rename tool (walks any `snapshot` key) and Pair Rank import keep working.

```ts
interface CallMeta  { at: string /* ISO datetime */; note?: string }
interface CallEvent {                       // append-only call log
  at: string; kind: "pin" | "tie"; a: string; b: string;   // pin: a ▸ b
  op: "add" | "remove";
  src?: "row" | "duel" | "import" | "book";  // book = name left the book
  note?: string;
}
RankList  += { pinMeta?: Record<"A>B", CallMeta>; tieMeta?: Record<"A≈B" (sorted), CallMeta>; log?: CallEvent[] }
Snapshot  += { savedAt?: string; backdated?: boolean; pinMeta?; tieMeta? }
```

- `pins` stays a tuple array (the engine contract, presets, Pair Rank import).
  Meta rides alongside, keyed by the ordered pair.
- Log cap: newest 5,000 events per list (≈ 300 KB worst case).
- **Undated legacy calls** (made before this ships) get no invented date. The UI
  derives "by <date>" from the earliest snapshot that contains the pin, and the
  scorecard uses that date as the call's start.
- Snapshot `date` switches from the UTC date (`toISOString`) to the **local**
  date, so a snapshot saved at 8 pm New York time is no longer stamped tomorrow.

Pure helpers go in a new dependency-free `lib/rankHistory.ts` (no `@/` imports,
golden-testable under `npx tsx`):
`pinKey`, `tieKey`, `firstSeenIn(snapshots, a, b)`, `callDateOf(...)`,
`callInstances(log, snapshots, pins, pinMeta)` (the scorable list of calls, see
§3), `pairHistory(a, b, …)` (everything known about one pair, see §2).

## 1 · F1 — Dated calls with notes

Write paths (each stamps `pinMeta`/`tieMeta` and appends a log event):

| Action | Meta | Log |
|---|---|---|
| Row flag / quick duel / duel view pick | `at = now` | add, src row/duel |
| Tie (row ≈, duel T) | `at = now` | add |
| Retract (× in Your calls / Ties) | deleted | remove (keeps the note) |
| Duel **Undo** | deleted | the add event is **dropped** (a mis-click never happened) |
| Remove ticker / basket change prunes a call | deleted | remove, src book |
| Pair Rank import | `at = now`, note = "Pair Rank import" | add, src import |
| Copy lists from other mode | carried as-is | carried |
| Preset apply | preset's meta carried (capture now includes meta) | not logged |

UI (Rank view, right rail "Your calls"):
- each call shows its date (`Nov 3`; legacy → `by Oct 27` / `undated`) and a note
  toggle. Click the note icon → inline input, Enter/blur saves; the note also
  shows in the row's hint and in History.
- testids: `wr-pin-date-<a>-<b>`, `wr-pin-note-btn-<a>-<b>`, `wr-pin-note-<a>-<b>`
  (input); ties `wr-tie-date-…`, `wr-tie-note-btn-…`, `wr-tie-note-…`.
- CSV export gains a calls section? No: a separate **Calls CSV** button in
  History (below) keeps the rank CSV's columns stable for anyone parsing it.

Snapshots:
- "Save this week" gains a **date** field (`wr-snapshot-date`, DateInput, default
  today, max today). An earlier date records a ranking made before (e.g. from an
  old spreadsheet) and marks it `backdated`. The snapshot also stores `savedAt`
  and a copy of the meta, so History shows the call dates/notes as they were.
- Snapshot list sorted by date (a backdated save lands in date order; "latest"
  for the default compare = latest by date).

## 2 · F2 — History view (`wr-view-history`)

A fourth view next to Rank · Duel · Changes. Three panels:

**a. Snapshots** (left, `wr-hist-snaps`): one card per snapshot, newest first —
name, date (+ "backdated"), names, calls, rank corr. vs today. Click selects
(`wr-hist-snap-<id>`). An **As of** date (`wr-hist-asof`) jumps to the latest
snapshot on or before that date.

**b. Selected snapshot** (`wr-hist-detail`):
- header: name · date · saved at; actions **Compare against this**
  (`wr-hist-compare`, sets the Prior-rank baseline), **Load this order**
  (`wr-hist-restore`, confirm; replaces the working order only — calls are not
  touched), **CSV** (`wr-hist-csv`), **Delete** (`wr-hist-delete`, confirm).
- ranking table (`wr-hist-table`): Rank then · Ticker · Name · Rank now · Places
  moved since (same re-ranked definition as Changes). Sortable, filterable,
  sticky header in a capped wrapper.
- calls in force then (`wr-hist-calls`): pins + ties from the snapshot with their
  call date and note.

**c. Call log + pair lookup** (right):
- **Pair lookup** (`wr-hist-pair-a`, `wr-hist-pair-b`, `wr-hist-pair-result`):
  pick two names → current status (A ▸ B direct / implied, B ▸ A, tie,
  undetermined, contradiction), every logged call between them, and per snapshot
  who ranked higher (`#4 vs #11`). This is the literal "on this date I liked A
  over B" answer.
- **Call log** (`wr-hist-log`): every event newest first — when, `A ▸ B`/`A ≈ B`,
  made / retracted / dropped with the name / imported, note. Ticker filter
  (`wr-hist-log-filter`) and a **Calls CSV** (`wr-hist-log-csv`).

## 3 · F3 — Scorecard view (`wr-view-scorecard`)

Did the rankings and the calls work? Pure engine `lib/rankScorecard.ts`
(dependency-free, golden-tested).

**Prices.** Daily closes per name via `getCloseIndexMap` (slim, cached; workbook
closes + the Yahoo price extension; Yahoo for off-universe names) on the global
`getDates()` axis. Loaded lazily when the view opens, 6 at a time, with a
progress line. **Price return — dividends excluded** (said in the hints; over
weeks the REIT yield gap is small, over a year it isn't).

**Entry / exit.** Entry = close on the snapshot / call date, or the last trading
day before it. Exit = close `h` trading days later, or the latest close for
"Since then". A name without both prices is left out and listed as unpriced.
Calls made intraday use that day's close (stated in the hint).

**Controls:** Horizon `wr-sc-horizon` (Since then · 1W · 1M · 3M · 6M · 1Y —
5/21/63/126/252 trading days; a snapshot too young for the horizon shows "—"),
Buckets `wr-sc-bucket` (Top/bottom 5 · 10 · quintile (default) · third).

**a. Rankings table** (`wr-sc-snaps`), one row per snapshot:
date · name · names priced · Top-bucket return · Bottom-bucket return ·
**Spread** (top − bottom) · **Rank IC** (Spearman of rank vs return, + = your
order was right) · **Pairs right** (share of all ranked pairs where the higher
name did better; = (Kendall τ + 1) / 2). Summary tiles over all scored snapshots:
average spread, average IC, share with a positive spread.
Click a row → detail (`wr-sc-detail`): return by quintile (bar strip, Q1 = your
top fifth) and a per-name table (rank then · return · vs list average · rank now).

**b. Calls table** (`wr-sc-calls`), one row per call instance:
date made · `A ▸ B` · A return · B return · **A − B** · ✓/✗ · live/retracted ·
note. Tiles: calls scored, **hit rate**, average A − B. Filter `wr-sc-calls-scope`:
All calls ever made / Live calls only.

Call instances (`callInstances`): every logged `add` of a pin is one instance
dated when made; pins with no log entry (legacy, imported, or only in snapshots)
become one instance dated at their meta date or the first snapshot that contains
them. A pin re-made after a retraction is a new instance. Ties have no direction
and aren't scored.

## 4 · Files

| File | Change |
|---|---|
| `client/src/lib/rankHistory.ts` | new, pure: keys, first-seen, call instances, pair history |
| `client/src/lib/rankScorecard.ts` | new, pure: entry/exit lookup, ranking + call scoring |
| `client/src/pages/WeeklyRanks.tsx` | state + write paths (F1), History + Scorecard views; split the two views into `pages/weeklyRanks/HistoryView.tsx` and `ScorecardView.tsx` to keep the page file readable |
| `client/src/lib/hints/weeklyRanks.ts` | entries for every new testid |
| `scripts/test-rank-history.ts`, `scripts/test-rank-scorecard.ts` | golden vectors |

No server change: everything rides the existing server-prefs blob and price
endpoints.

## 5 · Phases

- **H0** pure engines + golden tests (`npx tsx scripts/test-rank-*.ts`).
- **H1** F1 data model + write paths + Your-calls dates/notes + snapshot date field.
- **H2** History view.
- **H3** Scorecard view.
- **H4** hints (`npx tsx scripts/test-hints.ts`), `tsc` from `reit-viz/`, text
  contrast check, headless probe on the 5210 verify server (stores blocked, so
  local data isn't touched), then commit, push and a prod check, with the user's OK.

## 6 · Verification

- Golden: entry on a holiday falls back to the prior close; horizon past the end
  → null; IC = +1 / −1 on perfectly right / reversed orders; pairs-right = 1 / 0;
  quintile buckets on n = 12 and n = 7; unpriced names dropped; call hit/miss;
  instances: retract + re-add = 2 instances, undo leaves none, legacy pin dated
  by its first snapshot.
- Probe (`verify-weekly-ranks-history.mjs`, scratchpad): fresh list of 6 real
  tickers → pin two calls (dates show) → add a note → save a snapshot backdated
  ~3 months → retract a call → History: snapshot detail, calls in force, pair
  lookup shows the call and the snapshot ranks, log shows add + retract →
  Scorecard: rows load, the spread and one call's A − B equal an independent
  in-page computation from the same closes. Reload: meta, log and note survive.
- Prod: same flow with every write blocked at the network level and the stores
  diffed before/after (memory: probe-must-block-kv-writes).

## 7 · Decisions taken (change any of these and I'll adjust)

- Price return, not total return (no dividend series on every name).
- Entry at the call/snapshot date's close.
- Calls are scored from the day made even if later retracted (status column
  shows it; filter for live only).
- Default buckets = quintiles; default horizon = since then.
- No automatic daily snapshots: rankings are recorded when you press Save
  (calls are recorded automatically, with their date, as you make them).
