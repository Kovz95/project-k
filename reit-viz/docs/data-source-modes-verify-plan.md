# Data modes — verification plan

Status: PLAN ONLY, written 2026-10-19. Nothing below has been run yet.
Scope: everything shipped for Bloomberg / FactSet data modes:
e95b468 → 2249e17 → 42398b9 → 8304af2 → 43f5f21 → 62b99f0 → 5f114bb → b720f9d → e30446f → 9eb9fb0.
The design and what each phase built are in `docs/data-source-modes-plan.md`. This plan checks
that the code, that plan, and prod all agree, and that nothing is mixed between modes.

Rules for running it
- Local work uses a scratch copy of `data/` (see "Harness"). Never the repo's `data/`.
- Prod: read-only by default (block writes at the network level). Any step marked
  **[prod-write]** needs the user's OK at that moment. That includes a mode switch, which
  empties the app for everyone while it's in FactSet mode.
- Snapshot prod stores before and after any prod-write step (tickers/dates/events/exclusions/
  overrides/baskets/workspaces list + 3 dense ticker records, hashed).
- Every finding gets a line in the Findings table at the bottom: what, where (file:line),
  severity, fixed in (commit) or "decided: leave".

---

## Phase A — Static consistency audit (read-only, code)

A1. **Server data paths.** Every per-mode file goes through `modeDataDir()`, and every shared one
    through `sharedDataDir()`.
- grep `process.cwd(), "data"` and `"data"` path joins in server/ and scripts/. The only allowed
  hits are dataMode.ts ROOT, shared caches (yahoo, intraday, adv, market-caps, macro), and uploads/.
- No module-level constant may capture a mode path at import or registration time. Re-check
  scanPrewarm, priceExtension, tickerRenames, yieldCorr, earningsSymbols, alerts, marketCaps
  and advNightly.
- Compare `PER_MODE_ENTRIES` in dataMode.ts against every per-mode file actually written.
  Anything written but not listed would stay at the root on a fresh migration
  (e.g. `ticker-renames/` is shared on purpose; is `failed-sheets` or `.progress` ever written
  to the mode dir?).

A2. **Empty-mode safety.** Every `readJSON(...tickers.json|dates.json|events.json|sources.json)`
in routes.ts and the server modules is guarded or wrapped in try/catch with a non-500 answer.
- `getDates()`, `readTickersMeta()` and seriesAudit are fixed. List the rest:
  fundamentals.ts, ratioCompare, realign callers, the alerts worker adapters, pairs-screen
  and peer-relative.

A3. **Write paths and the switch rule** ("only the active mode is ever written").
- Every upload write is preceded by `await setActiveMode(uploadMode)` before `beginDataWrite`:
  batch replace/merge, async replace/merge, server-parse replace/merge, merge-apply,
  ingest/finish.
- Replace paths call `assertReplaceIsUsable` before switching.
- These act on the active mode only, by design: remove-date, wipe, wipe-workbook,
  wipe-caprate, ticker-names, fundamentals-upload, caprate-upload. Confirm none of them
  captured a dir at registration.
- `POST /api/data-mode` returns 409 while a job is uploading/parsing/writing. Can a job
  register *between* the check and the switch? Look at the race window.
- `beginDataWrite(..., { skipHooks: true })` is used only by the mode switch.

A4. **Caches keyed by mode.** Each of these must include the mode or be cleared on switch:
- `datesCache`, `scanCache`/`scanInflight` (the signature carries the mode), `memberCache`
- prewarm `entries`/`lastWarmSig`
- earningsSymbols `cached`
- yieldCorr `DS`/`dashboardCache`/`staticCaches`
- advNightly `_records`
- `universeLoaderCache`
- any other `new Map()` cache in routes.ts that holds ticker data. Grep `new Map<` at
  module or registration scope.

A5. **Client storage scoping.**
- Diff every `usePersistedState(`, `useRunResultsState(`, `useSessionState(`, raw
  `localStorage.setItem(`/`sessionStorage.setItem(`, `saveServerPref(` key in client/src
  against `SCOPED_KEYS` in `lib/dataModeBoot.ts`.
- Classify each uncovered key: data-derived (must be scoped), user-made (tagged or shared
  by decision) or UI.
- In particular, check keys added since the Phase 0 inventory, and the
  `reit-viz:universal-screener:*`, `pairs`, `walls` and research keys.
- Check that the `Storage.prototype` patch can't double-scope (a key that already ends in
  `@factset`) and that `localStorage.key(i)` enumerations (prefix clears) still work.
- IDB: only `reit-viz-price-cache` and `reit-viz-universal-screener` exist? Grep
  `indexedDB.open`.

A6. **Tagging semantics are the same everywhere.** Workspaces, baskets, alerts, Charts views,
My Charts, page presets and optimizer presets:
- Untagged → Bloomberg.
- Create → active mode.
- Content overwrite → retag to the active mode. Rename/move/folder → keep the tag.
  Check each one; baskets intentionally keep their tag on edit, so write that down as a decision.
- The server returns `dataMode` on every list/create/update response the client caches
  (the custom-charts update bug class).
- Chips: workspaces, baskets and alerts use hand-rolled chips; views, charts and presets use
  `ModeTag`. Decide whether to unify, and whether the "Show other mode's items" toggle
  should also filter workspaces, baskets and alerts.

A7. **Plan doc vs code.** Read `docs/data-source-modes-plan.md` section by section and confirm
each "What was built" bullet matches the code. Fix the doc where reality differs. Known
drift to check: Phase 6 "price extension per mode" wording; the Phase 2 list of routes that
take `dataMode`.

A8. **Typecheck + build:** run `npx tsc --noEmit -p .` from reit-viz/ and `npm run build`.
The build must also pass with the deploy packaging (scripts/*.py included).

## Phase B — Repeatable local E2E suite (scratch harness)

Turn the one-off scratch probes from 2026-10-19 into a committed suite,
`verify-data-modes.mjs` (API) + `verify-data-modes-ui.mjs` (headless Chrome).

**Harness:** a scratch dir with junctions for node_modules and scripts, plus a `data/` copy
and its own DB_PATH. Run `npx tsx --tsconfig <repo>/tsconfig.json <repo>/server/index.ts`
(NODE_ENV=development, SKIP_CLIENT=1, PORT=5391), and
`VERIFY_API=http://localhost:5391 npx vite --config vite.verify.config.mts` from the repo (:5210).
- Gotcha: :5210 answers `/api/prefs` in memory, so seed prefs through :5210.
- Remove junctions with `cmd /c rmdir`, never `rm -rf`.

**Fixtures:** the synthetic workbooks (`mk_factset.py`: 2 `_mktdata` sheets + Tickerlist;
`mk_bql.py`: 2 BQL sheets with BICS) committed under `scripts/test-fixtures/`. Add a
3rd fixture that mixes `_mktdata` and `_bbg` sheets. Every ticker in a fixture needs a
ticker file (the 2026-10-19 runs had tickers.json entries without files → 404 noise).

B1. Migration
- A legacy FactSet layout moves to `modes/factset`, and a legacy Bloomberg layout
  (classSource bics) to `modes/bloomberg`.
- A second boot is a no-op. The partial case (both layouts present) logs and leaves things.
- The fresh mode gets its migrations marked "not applicable".
- The active mode file is created, and it persists across restarts.

B2. Switch and isolation
- Switch both ways. Hash both mode dirs before and after each step: only the active one
  may change.
- Exclusions, overrides, price-extension state and yield-corr per mode.
- 400 on an unknown mode, 409 while a job runs (start a slow upload and switch mid-parse).

B3. Uploads (each of: batch, server-parse-async, server-parse, merge-preview → merge-apply, ingest)
- A wrong-vendor workbook is refused in both directions, nothing written, no switch.
- A mixed workbook is refused.
- A correct upload into the other mode writes only there, then switches.
- An empty Replace is refused before switching.
- Update Dates merges by date.
- Compare-only writes nothing.
- The ratio-source panel is hidden in FactSet.

B4. Empty mode
- Sweep EVERY GET route in routes.ts (generate the list from `app.get("/api/`) plus the
  batch POSTs with minimal bodies in an empty mode. Expect 200/404/503 with JSON, never 500
  and never HTML.
- Then the same sweep in a populated mode, to catch regressions.

B5. Client
- Header switch, the inline switches (Workspaces, Data Management), and the empty banner
  with its two buttons.
- Reconcile reload (wrong mirror → exactly one reload, 30 s guard).
- Scoped keys: a set of representative keys from each SCOPED_KEYS group read back per mode.
- IDB names per mode.
- The switch is blocked while an upload runs.
- The upload picker defaults to the active mode and shows the switch notice.

B6. Saved items
- Workspaces: per-mode autosave rows, chips, cross-mode load (switch & open keeps the
  active id; open here), overwrite retags.
- Baskets: create/edit tags; chips not shown on auto baskets.
- Alerts: tag on create; nightly/post-upload runs skip the other mode; "Run now" message.
- Views/My Charts/page presets/optimizer presets: chip, toggle hides and shows across all
  lists at once, overwrite retags.
- Views: missing-metrics label, panes skipped, all-missing keeps the layout.

B7. Background jobs after a switch (PRICE_EXTEND=1, YC_NIGHTLY=1, MARKET_CAPS_WARM=1 in scratch)
- The prewarm re-runs for the new mode (`/api/prewarm-status`).
- The price extension runs within about 45 s, and the old mode's files stay untouched.
- Yield corr rebuilds only if stale and only for a mode with tickers.
- Market caps warm about 60 s later.
- Migrations are scheduled for the new mode.
- Alerts don't run because of a switch.

B8. Restart and rollback: restart the server mid-mode (the mode persists). Dry-run the
documented rollback (`mv data/modes/bloomberg/* data/` with pre-modes code from git
`63db44e`) in scratch to prove it works.

## Phase C — Realistic FactSet data

The suite above uses 2-ticker fixtures. Real confidence needs a real FactSet dataset:
- Option 1 (best): the user supplies a current FactSet workbook (REITS.xlsm `_mktdata`).
- Option 2: rebuild FactSet ticker files from the oldest deploy backup that predates the
  2026-10-06 Bloomberg Replace (`backups/reit-viz-*.tar.gz` on prod, read-only copy down),
  locally only.

With it, locally:
- C1. A full-app crawl (`verify-full-crawl.mjs`) in FactSet mode: 0 page/console errors.
  Diff against the Bloomberg crawl for pages that only break in one mode.
- C2. Class taxonomy: 6 FactSet levels everywhere (Universe, Global Universe, sidebar, the
  ~20 pages with level lists, auto baskets), BICS words never appear.
- C3. Metric names: FactSet names vs Bloomberg canonical names (`canonicalMetric`,
  `P/FFO FY1` ↔ `P/FFO (FY1)`). Do pickers, presets and views resolve both? Are any
  hardcoded metric lists Bloomberg-only (default metrics, built-in preset views, screener
  columns)?
- C4. Global Universe FactSet file: geo/ADV maps, earnings symbol index, optimizer
  "Global" mode.

## Phase D — Prod

- D1. Read-only, now: a full crawl in Bloomberg mode (all 72 routes), the
  `/api/data-mode` + `/api/source-health` + `/api/series-audit` modes, and the store hashes
  vs the 2026-10-19 snapshots (`scratchpad prod-before-modes/`). Check that the deploy backup
  tar contains `data/modes/` (server-diag.yml or a read-only ssh workflow).
- D2. **[prod-write]** Switch round trip, with the user's OK and at a quiet time: switch to
  FactSet → crawl all routes (expect only expected 404/503) → switch back → confirm hashes
  unchanged and the prewarm/price-extension log lines (`gh workflow run server-diag.yml`).
  A partial version of this happened unplanned on 2026-10-19 (prod found in FactSet mode).
- D3. **[prod-write]** First real FactSet upload, done by the user, with me watching the job.
  Bloomberg hashes unchanged; then the FactSet crawl (C1 on prod); then switch back.

## Phase E — Edge cases to probe (each gets a pass/fail line)

- E1. Two browser tabs, the mode switched in tab A, then tab B saves something (autosave,
  basket, preset): what mode does it tag, and does tab B reload on its next boot check only?
  (The mode is server-wide; tab B's storage names stay stale until reload.)
- E2. A sessionStorage hand-off across the switch reload (pending workspace load, walls
  offer, chart hand-offs): unscoped keys survive, scoped ones don't. Are any hand-offs scoped
  by accident?
- E3. Kiosk/automated autosave guards (`reit-viz:allow-automated-autosave`, autosave owner)
  still work with per-mode autosave rows.
- E4. Ticker renames tool: the log is shared, exclusions/overrides per mode. Renaming in
  Bloomberg mode doesn't touch FactSet exclusions. Is that the desired behaviour?
- E5. Pair-rank alert in FactSet mode reads Bloomberg overrides (known gap; decide whether
  to fix by passing the mode to the worker).
- E6. Earnings calendar in FactSet mode filters to FactSet names. ADV/market caps for
  FactSet-only symbols.
- E7. A Yahoo off-universe symbol and baskets as ratio legs in an empty or other mode.
- E8. Deploy while in FactSet mode: the restart keeps FactSet, and the client mirror stays
  correct.
- E9. Server-side `__autosave__` cleanup scripts/workflows (if any) and the research suite
  "leaked `__autosave__`" recipe: still find the right row per mode?
- E10. Price extension: after switching back to a mode left "extended", does
  the next upload strip correctly?

## Deliverables
1. Findings table (below) filled in, with fixes committed in small commits.
2. `verify-data-modes.mjs` + `verify-data-modes-ui.mjs` + fixtures committed, runnable in about
   5 min, with a README section in this doc.
3. `docs/data-source-modes-plan.md` corrected wherever it disagrees with the code.
4. Prod verdicts for D1 (and D2/D3 when the user OKs them).

## Run log

- **2026-10-20 Phase A (static audit): done.** A1 clean: the only raw `data/` paths are the
  shared caches (adv, yahoo, intraday, market-caps) and the baked global-universe lookups;
  nothing captures a mode path at import/registration time (`overridesFile`/`excludedFile`/
  `ycDir` are functions). `PER_MODE_ENTRIES` covers every file the server writes under the
  mode dir (`ticker-renames/` shared by design; the parser's `failed-sheets.json`/`.progress.json`
  land in uploads/, never in the mode dir). A2: every core-file read in routes.ts is wrapped or
  goes through `getDates()`/`readTickersMeta()`. A3: all 8 upload write paths call
  `setActiveMode` right before `beginDataWrite`; the 7 active-mode-only writes (remove-date,
  wipes, cap-rate, fundamentals, ticker-names) are by design. A4: every cache is keyed by mode
  or path, or cleared on switch. A6 see F3/F4. A7: the only "run for both modes" wording is in
  the original (unbuilt) plan text; built sections match the code. A8: `tsc` clean,
  `npm run build` ok, both global-universe files in `dist/public/data/`.
- **2026-10-20 Phase B: done.** `verify-data-modes.mjs` 51/51 and `verify-data-modes-ui.mjs`
  30/30 against a scratch server (see "How to run" below). Three first-run failures were
  harness bugs (boot-time reconcile stamp, server mode left by a previous test, a selector),
  not app bugs.

- **2026-10-20 Phase D1 (prod, read-only): done.** After deploying the Phase A/B commit:
  `/api/data-mode` active=bloomberg (77 names, FactSet empty); `/api/source-health` and
  `/api/series-audit` report bloomberg. Store hashes vs the pre-modes snapshot of 2026-10-19:
  tickers, dates, events, both exclusion lists, overrides, baskets and PLD identical; WELL and
  O differ only in the 2026-10-19 bar (today's live Yahoo close + the multiples computed from
  it: the price extension refreshing the current day, not a modes effect). Full crawl: 72
  routes, 0 page/console errors, 0 failed/HTML requests. Two routes (/scatter,
  /factor-backtest) were still loading at the crawler's 75 s cut-off on the cold post-deploy
  server; a fresh-profile probe of /scatter loaded in 4.8 s with 73/77 names, and a crawl
  rerun of /walls,/alerts,/scatter settled in 0.8 s (see F8). A second full crawl on the
  warm server: 72 routes, all settled, 0 errors, 0 failed requests. server-diag confirms the
  newest deploy backup tar (2026-10-19 23:08 UTC) contains `data/modes/` (103 entries).
- **2026-10-20 Phase D3 + C on prod (the user uploaded `D_D_REITS.xlsm`, 76 names, via
  Merge → apply into FactSet; 28 GB total source size reported by sources.json).** The server
  switched itself to FactSet; the Bloomberg record still shows 77 names, last written
  2026-10-06. Server log: merge-apply 1.0 s, mode switch, prewarm "warmed 12/20 scans in 91 s"
  (8 replays were 400: Bloomberg-mode dateIdx recorded from the old tab during the 1.5 s before
  it reloaded → F9, fixed), price extension clean (the workbook already runs to 2026-10-19),
  yield corr rebuilt for FactSet (77 names incl. VNQ, 37 s), market caps warmed 76/76.
  - Classification (C2): no classSource → six FactSet levels; economy/sector/subsector/
    industryGroup/industry have 2 distinct values each (REITs + a Utilities row), subindustry
    16. Universe table shows the six columns; Charts sidebar groups by Economy; Global
    Universe fetched `global-universe.factset.json` (9,414 rows, six RBICS columns).
  - Metric names (C3): 158 metrics; P/FFO comes as `P/FFO LTM`, `P/FFO FY2`, `P/FFO (FY0)`,
    `P/FFO (FY1)` — the canonical FY0/FY1 names, so views/presets resolve in both modes.
  - Universe overlap: 75 of 76 names are also in Bloomberg; FactSet has EQR, Bloomberg has
    VMRK + JAN.
  - Feeds (C4): earnings calendar 74 prints for FactSet names, Series Health "· FactSet
    data", source-health mode factset, Yahoo tail fetches running.
  - Full read-only crawl in FactSet mode: 72 routes, 0 page/console errors. Flags: `/` Charts
    unsettled at 75 s (cold); /weekly-ranks and /pair-rank tried to POST the new per-mode
    `weekly-ranks:lists@factset` (first visit creates the FactSet copy; the crawler blocks
    writes); /mtf-setups 404 on VMRK (F10).
  - First-visit notes for the user: FactSet exclusions start empty (AVB/NSA show as stale
    until excluded there too); Series Health counts everything as "new since last upload"
    on a mode's first audit; the Weekly Ranks "My Book" list starts empty in FactSet mode.
- **Not run:** D2 (planned switch round trip) — superseded by D3; the switch happened as part
  of the upload and the Bloomberg record is intact.

- **2026-10-20 decisions taken with the user (after the first FactSet upload):**
  - Nightly price extension + yield-corr rebuild run for BOTH modes (active last), so an
    inactive mode no longer goes stale. `POST /api/price-extension/run {mode}` for a manual run.
  - Open tabs follow a switch made elsewhere: re-check on focus/visibility and every 5 min,
    reload into the server's mode unless mid-upload (closes E1).
  - Walls are tagged like workspaces (they hold names); templates that hold only settings
    stay shared and untagged.
  - FactSet exclusions set on prod: AVB, NSA, FRMI. Weekly Ranks "My Book" left empty in
    FactSet (user's choice).
  - Auto-exclusion of delisted names: see F11.

## How to run the suites
```
cd reit-viz
node verify-data-modes.mjs            # API: migration, switch, uploads, sweeps, tags, restart (~2 min)
node verify-data-modes-ui.mjs         # browser: switches, storage, banner, picker, every tagged item (~5 min)
```
Both build a scratch dataset from `scripts/test-fixtures/` under the OS temp dir and remove
it afterwards (`--keep` to inspect; `--shots=DIR` for screenshots). They need python3 with
openpyxl + python-calamine, Chrome, and puppeteer-core in the global npm prefix.

## Findings

| # | Area | Finding | Severity | Status |
|---|------|---------|----------|--------|
| F1 | A3 switch race | A job can register between the 409 check and the switch's write-lock. Benign: every job captures its target mode and re-asserts it with `setActiveMode` before writing, so the switch never redirects a job's writes. | low | decided: leave, documented |
| F2 | A5 storage | ~10 keys holding ticker/pair lists were unscoped (pair-rank legs, pair-combo legs, maslope ddTicker, sigma custom tickers/pairs, attr compare symbols, dist/rerate/sentiment pairs, mtf bookmarks, weekly-ranks lists, disloc last config, vrr metricKeys, pca.metrics). | medium | fixed (SCOPED_KEYS, this commit) |
| F3 | A5 storage | A key already carrying `@factset` could be suffixed twice by the unanchored `/class-filters/` pattern. No caller does this today. | low | fixed (guard in the Storage patch) |
| F4 | A6 tagging | Baskets keep their tag when edited in the other mode (workspaces/My Charts retag on content overwrite). Alerts have no content-edit route. | info | decided: leave (a basket's members don't change vendor) |
| F5 | A5 storage | Still shared and untagged by decision: universal saved screens, correlation pair templates/matrix lists, disloc presets, walls/wall templates, scatter presets, pairs-corr presets, indicator sets, mtf... (settings/specs). `reit-viz-default-eps-config` legacy key is read once for migration. | info | decided: leave |
| F6 | dataModeBoot comment | Comment said per-tab page state "survives the switch reload"; it is per mode (each mode keeps its own). | info | fixed (comment) |
| F8 | D1 crawl | One cold post-deploy crawl caught /scatter at 75 s still mid-load with "REIT Workbook (0)" and FactSet-style empty-pool filter labels (scratchpad `crawl-d1/shots/scatter.png`). Not reproduced: fresh-profile load 4.8 s / 73 names / BICS labels; crawl rerun settled 0.8 s; a local empty-Bloomberg mode shows BICS labels on Universe and Scatter. | low | closed: warm-server full crawl clean (72/72 settled, 0 errors); cold-load artefact |
| F9 | D3 prewarm | After a switch, scan requests from the tab still showing the old mode (≈1.5 s before it reloads) were recorded into the new mode's prewarm list with the old axis's dateIdx; the replay answered 400 for 8 of 20 entries. | low | fixed: recorder skips a dateIdx past the current axis |
| F10 | C crawl | MTF Setups defaults to VMRK, which exists only in the Bloomberg universe → 404s in FactSet mode. | low | fixed: falls back to the first universe name |
| F11 | auto-exclusion | Nothing excluded stale/delisted names automatically. Now: the nightly price extension (per mode) hides a name when Yahoo says "No data found, symbol may be delisted" AND its workbook closes stopped ≥ 20 trading days ago; reason recorded in `price-extension.json.autoExcluded`, shown in Series Health as "hidden automatically". Less certain cases (closes stopped but Yahoo answers, failed sheet refresh, bad price ratio) keep a Series Health flag with an Exclude button. Yahoo's "No price data returned" (unknown symbol / empty answer) is deliberately not enough. | — | built |
| F7 | B parser | In FactSet mode a workbook that also contains Bloomberg BQL sheets parses the `_mktdata` sheets and silently ignores the BQL ones (no mixing; no warning either). | low | decided: leave, documented |
