# Data-source modes: Bloomberg mode and FactSet mode

Status: PLAN ONLY, saved 2026-10-19. Nothing is built yet.

## Goal

The app runs in one of two data modes, **Bloomberg** or **FactSet**, and never
mixes them.

- Each mode has its own ticker data, dates, events, classifications, exclusions,
  universe, global universe, and anything built from those.
- Before an upload, the user picks the mode (in Data Management). The upload goes
  only into that mode. After it finishes, the app switches to that mode.
- The user can switch modes at any time from the header, Data Management, or the
  Workspaces menu. Every page (Universe, Global Classification groupings, Global
  Universe, screeners, Charts, baskets, and so on) then shows that mode's data
  only.
- The two parsers stay separate: `scripts/parse-workbook.py` for FactSet
  `_mktdata`, and `scripts/parse_bloomberg.py` for BQL sheets. Today a single
  upload runs both, depending on which sheets it finds. In mode-based uploads the
  chosen mode decides which parser runs.

## What exists today (why this is needed)

- All ticker data lives in one `data/` folder: `data/tickers/*.json`,
  `tickers.json`, `dates.json`, `events.json`, `sources.json`,
  `classification-overrides.json`, `excluded-tickers.json`, `fundamentals-meta`,
  `caprate-meta`, and `baskets.json`. The server hard-codes
  `DATA_DIR = path.join(process.cwd(), "data")` (15 places across routes.ts,
  adv.ts, index.ts, yieldCorr.ts, marketCaps.ts, yahooPrices.ts,
  intradayPrices.ts).
- `parse-workbook.py` decides which layout a sheet uses by the sheet itself
  (`_mktdata`, `_bbg`, BQL). A Merge upload of a FactSet workbook into the current
  Bloomberg data would silently mix the two. This plan is meant to prevent that.
- Prod is now 100% Bloomberg (77 names, `classSource: "bloomberg-bics"`). The
  FactSet-era names were deleted on 2026-10-06.
- `client/public/data/global-universe.json` is the Bloomberg/BICS build (54b68f3).
  The FactSet build is still in git at `3258479`.
- `lib/classTaxonomy.ts` already detects BICS (4 levels) vs FactSet (6 levels)
  from the loaded records. Classification UI therefore follows whatever data is
  loaded, so the mode switch gets that part almost for free.
- Client caches that hold data-derived values: IndexedDB price cache
  (`priceCacheIDB.ts`), universal screener cache (IDB), slim-record caches,
  `localStorage` / `usePersistedState` entries, and server prefs (`/api/prefs`).
- The SQLite stores (workspaces, presets, templates, annotations, prefs, screen
  alerts) have no mode field.

## Design decisions (recommended defaults; see Open questions)

1. **One active mode for the whole server**, stored in `data/active-mode.json`.
   This is a single-user app, so a server-wide mode is much simpler than tagging
   every request. Every data read resolves its folder through `dataDir()` instead
   of the constant.
2. **Per-mode folders**:
   ```
   data/
     modes/
       bloomberg/   tickers/ tickers.json dates.json events.json sources.json
                    classification-overrides.json excluded-tickers.json
                    fundamentals-meta.json caprate-meta.json global-universe.json
                    yield-corr/ audit/ (scan-warm, migrations marker)
       factset/     (same layout)
     active-mode.json
     macro/ yahoo-cache/ yahoo-intraday-cache/ intraday-store/ adv-cache.json
     market-caps/ earnings-calendar.json  ← SHARED (external, keyed by symbol)
   ```
   Shared data comes from FRED, Yahoo, and FMP. It describes the symbol, not a
   vendor's fields, so both modes use the same copy.
3. **Switching modes does a full page reload** after the server confirms the
   switch. The ticker caches are deliberately compact and identity-stable, so a
   reload is the only way to make sure nothing from the old mode survives in
   memory.
4. **Client caches are namespaced by mode**: the IDB database names, the slim
   cache keys, and the persisted-state keys that hold data. If you switch away
   and back, the old mode's warm cache is still there.
5. **User-made items are tagged with a mode, not split up.** This covers
   workspaces, custom baskets, presets, chart templates, drawings, and screen
   alerts. Each one remembers the mode it was made in. Loading one from the other
   mode asks: "This workspace was saved in FactSet mode. Switch to FactSet /
   open here anyway." Auto baskets need no tagging, because they are built from
   the active mode's classifications.
6. **Upload guard**: the upload carries `dataMode`. The parser runs with
   `--source bloomberg|factset` and **refuses** sheets of the other layout. For
   example: "This workbook has FactSet `_mktdata` sheets — you're uploading into
   Bloomberg mode." Nothing is written unless the source matches.
7. **Migration of current prod data** goes into `modes/bloomberg/`, because all of
   it is Bloomberg. FactSet mode starts empty, with the FactSet global universe
   restored from git `3258479`. It fills in on the first FactSet upload.

## Decisions confirmed by the user (2026-10-19)
1. One mode for the whole app (not per tab).
2. Workspaces, custom baskets, presets and alerts are shared and tagged with a mode.
3. FactSet mode starts empty.

Rule that follows from (1): **everything on the server works on the active mode
only.** Uploads switch to their target mode first, then write. Background jobs
(price extension, prewarm, yield corr, alerts, migrations) run on the active mode,
and get kicked off again right after a switch. The inactive mode's folder is never
touched.

## Phase 0 inventory (DONE 2026-10-19)

### Server: per-mode → `data/modes/<mode>/`
| item | where it's read/written |
|---|---|
| `tickers/` | routes.ts (scans, ticker API, every upload path, wipe, remove-date), priceExtension, realign, fundamentals, ratioCompare, seriesAudit |
| `tickers.json` | routes.ts, earningsSymbols.ts:36-46, marketCaps.ts:152 (list only), yieldCorr.ts:75 (`APP_DATA_DIR`), tickerRenames |
| `dates.json` | routes.ts:48 `getDates` (+ `datesCache`), alerts/index.ts:183, priceExtension, fundamentals, seriesAudit, ratioCompare |
| `events.json`, `sources.json`, `.ingest-manifest.json` | routes.ts upload/wipe/events paths, fundamentals |
| ~~`classification-overrides.json` (+ `.bak`)~~ | **Shared since 2026-12-01** (user decision): one `data/classification-overrides.json` for both modes — server/classificationOverrides.ts; the old per-mode files were merged on first boot and kept as `*.pre-shared` |
| `excluded-tickers.json` | routes.ts:5741, yieldCorr.ts ycUniverse, tickerRenames (both namespaces "workbook" and "global" follow the mode's universe) |
| `fundamentals-meta.json`, `caprate-meta.json` | routes.ts:5094-5280, fundamentals.ts, parse-cap-rates.py (server passes the dir) |
| `price-extension.json` | routes.ts:37, priceExtension.ts |
| `audit/` (scan-warm, migrations.json, series-audit.json) | scanPrewarm.ts, dataMigrations.ts, seriesAudit.ts. Stays out of the scan signature |
| `ticker-renames/` | tickerRenames.ts:100 |
| `yield-corr/data.json` | yieldCorr.ts:24 (the universe comes from the mode) |

### Server: shared, stays in `data/`
`macro/` (and the dist copy), `yahoo-cache/`, `yahoo-intraday-cache/`, `intraday-store/`,
`adv-cache.json`, `market-caps/`, `earnings-calendar.json` (raw FMP feed, filtered per request),
`baskets.json` (user-made, tagged in Phase 5), `uploads/` (outside data/),
`data.db` (SQLite: workspaces, presets, prefs, alerts; tagged in Phase 5).
The `data.json` entry in `SCAN_SIG_FILES` is a stray name. No such top-level file exists.

### Server: things to change in Phase 1
- Path constants: routes.ts:34 `DATA_DIR` (111 uses) plus route-scope `overridesFile` :5651,
  `excludedFile` :5741, `basketsFile` :5802 (shared), `MACRO_DIR` :2094 (shared, currently
  built from DATA_DIR). Handler-local `path.join(cwd,"data")` at :3738, :3980, :4267, :4588.
  yieldCorr.ts:24/75, marketCaps.ts:152, alerts/index.ts:183, index.ts:152 (migrations).
- Paths captured once at init: `initScanPrewarm(DATA_DIR)`, `initPriceExtension({dataDir})`,
  `registerTickerRenameRoutes({dataDir})`, `migrationStatus(DATA_DIR)`.
- Caches: `datesCache`, `scanCache`/`scanInflight` (the signature has no mode),
  `memberCache` :6650, prewarm `entries`/`lastWarmSig`, earningsSymbols `cached`,
  yieldCorr `DS`/`dashboardCache`/`staticCaches`.
- Timers that read ticker data: migrations (20 s), prewarm (90 s, +30 s after writes),
  price extension (3 min, 22:15 and 06:30 UTC, 45 s after writes), market-cap warm
  (4 min, 12 h), yield corr (boot, 23:30 UTC), alerts (22:45 UTC, 5 min after upload).
  ADV nightly reads the global universe only (Phase 4).
- dataMigrations.ts:45 extracts `data/tickers` and `data/dates.json` from deploy backups.
  It needs the `data/modes/<mode>/…` path, with the old path as a fallback for backups
  made before the split.
- Deploy: deploy-full.yml:104 tars all of `data/` (minus yahoo-cache), so `data/modes/`
  is covered. One-off workflows (server-vmrk-migration, server-remove-duplicate-metric)
  and server-diag hard-code `data/tickers.json`. Update server-diag; leave the one-offs.
- Static: prod serves no ticker data statically. Client static fallbacks to
  `/data/tickers.json` etc. get index.html back, so they're harmless.

### Client (Phase 3 / 5 work list)
- **Namespace by mode (DATA)**:
  - IDB `reit-viz-price-cache` (`dsc:`/`tdc:` keys, 4 h TTL). This is the top risk.
  - IDB `reit-viz-universal-screener` (scopeHash has no vendor, and `loadLatest` ignores scope).
  - `useRunResultsState` keys and `*:evalResult`/`screenRows`/`range:result`/`pca.result` and similar
    persisted results (about 40 keys across the optimizer and screener pages).
  - Seeded overlay keys `reit-viz-trendline-*`/`reit-viz-srlevel-*`.
  - The classification-filter keys (`*-class-filters-v1`, universal-screener class filters,
    pca color level, vrr groupBy).
  - `reit-viz:classification-overrides:v1` local mirror.
  - Server prefs `weekly-ranks:snapshots`, `pair-rank:snapshots`, `pair-rank:overrides`.
  - Best place to do it: a mode prefix inside `usePersistedState`/`useRunResultsState`/serverPrefs,
    applied with an allow-list. serverPrefs pushes local-only values up to the server, so both
    sides must use the same name.
- **Tag with mode (USER)**: workspaces (incl. a per-mode `__autosave__` row), baskets, screener presets,
  chart-view/ranking templates, custom charts, annotations, alerts, PagePresets (about 30 keys),
  optimizer presets, walls/wall-templates, weekly-ranks lists, localStorage ticker lists
  (sentiment/dist/rerate pairs, mtf bookmarks, sigma custom tickers, pair-rank legs,
  default-metrics rules, which use classification words).
- **Shared (UI)**: widths, toggles, dismissals, autosave plumbing, ratio-source choice.
- **Boot order**: AutoSaveManager.tsx:79 `fetchBootState()` and reclassificationOverrides.ts:126
  fetch at module import, before React mounts. Server-wide mode means the server answers these
  in the active mode with no client change. The client needs the mode before render only for
  cache namespaces, so read it synchronously (a localStorage mirror set on switch) in a module
  imported before `./App`, and check it against `/api/data-mode` at boot.
- **Global universe**: static `/data/global-universe.json` first, then `/api/global-universe`.
  It has about 11 consumers plus autoBaskets and universeContext ADV/geo maps (Phase 4).

## Phases

### Phase 0: Inventory (read-only, short). DONE, see above
- List every server read and write of `DATA_DIR` and each file under `data/`.
  Classify each as **per-mode** or **shared**, and write the result into this doc.
- List every client storage key and cache (IDB, localStorage,
  `usePersistedState`, server prefs keys). Classify each as data-derived
  (namespace by mode) or a UI preference (shared).
- List the background jobs that read ticker data: scan prewarm, price extension,
  nightly screen alerts, yield-corr build, ADV nightly, data migrations, the
  stalls recorder, the series audit.

### Phase 1: Server mode plumbing. BUILT 2026-10-19 (not committed or deployed)
What was built:
- `server/dataMode.ts`: `modeDataDir()` / `sharedDataDir()` / `getActiveMode()` /
  `setActiveMode()` / `onDataModeChanged()` / `ensureModeLayout()` / `dataModeStatus()`.
- Boot (`server/index.ts`): `ensureModeLayout()` runs before routes. It moves a pre-modes
  dataset into the folder of the vendor it came from. Any `classSource: "bloomberg-bics"` or
  `ratioSource` means Bloomberg, anything else means FactSet. Prod moves to `bloomberg/`;
  the local dev copy is FactSet-era and moves to `factset/`. A folder created empty gets its
  one-time migrations marked "not applicable".
- `GET /api/data-mode` returns `{active, modes:{bloomberg|factset:{tickers,lastDate,updatedAt}}}`.
  `POST /api/data-mode {mode}` returns 400 for an unknown mode and 409 while an upload job is
  running. It waits like a data write but skips before-write hooks, so the mode being left is
  never stripped or rewritten.
- On a switch: `datesCache` and the scan cache are cleared, the prewarm list is re-pointed to
  the new mode, migrations are re-checked, and yield corr is rebuilt if stale (prod). The
  write-lock release re-runs the prewarm (30 s) and price extension (45 s, prod) for the new
  mode. Alerts ignore "mode switch" writes until Phase 5 tags alerts with a mode.
- The scan signature and basket member cache include the mode. Price extension and yield corr
  throw away a run that started before a switch. An empty mode answers `/api/tickers` and
  `/api/dates` with `[]` and `/api/events` with `{}` (macro only).
- Shared and unchanged: macro, earnings calendar, baskets.json, ticker-renames/, Yahoo/ADV/
  market-cap caches. Per mode: exclusions and overrides (also in tickerRenames), alerts'
  `dataDate`, the market-cap warm list, and the earnings symbol index.
- `dataMigrations.ts` reads `data/modes/<mode>/…` from deploy backups, falling back to old
  `data/…` backups.
- `server-diag.yml` lists `data/active-mode.json` and the per-mode yield-corr dirs.

Verified locally (scratch copy of data/, server on :5391):
- The legacy FactSet data moved to `factset/`, and a Bloomberg-tagged copy moved to `bloomberg/`.
  A second boot does nothing.
- Switching works both ways, and exclusions stay separate per mode (FactSet AAT, Bloomberg ZZZ).
- The mode persists across a restart. An empty mode returns `[]`.
- `tsc` is clean.

**Rollback note:** code from before this change reads `data/tickers` etc. directly. Rolling
back the code after the prod boot needs the active mode's folder moved back:
`mv data/modes/bloomberg/* data/`.

Original plan text:
- New `server/dataMode.ts`: `getActiveMode()`, `setActiveMode()`,
  `dataDir(mode = active)`, and `sharedDir()`. Replace the hard-coded constants
  that Phase 0 marked per-mode.
- All caches keyed by data folder include the mode: the scan cache signature
  (`tickerDataSignature`), cachedScan, the slim batch cache, and the
  `dataWriteLock` scope.
- Endpoints: `GET /api/data-mode` returns `{ active, modes: { bloomberg:
  {tickers, lastUpload}, factset: {...} } }`. `POST /api/data-mode` takes
  `{ mode }`, waits for any running data write, switches, and invalidates the
  caches.
- One-time migration in `dataMigrations.ts`. It moves the current per-mode files
  into `data/modes/bloomberg/` under the data write lock. It takes a tar backup
  first, can be re-run safely, and keeps the old paths readable for one release
  as a fallback.
- Deploy pipeline: the backup tar and restore must include `data/modes/`.
  Remember the yahoo-cache tar breakage noted in liquidity-capacity.

### Phase 2: Upload path. BUILT 2026-10-19 (Phase 1 deployed e95b468; Phase 2 not committed yet)
What was built:
- Every upload carries `dataMode` (form or body field, or `x-data-mode`; default = active).
  That covers batch-job, server-parse-async (replace / merge / merge-preview / compare),
  server-parse, server-merge-apply and ingest/start. `uploadModeOf(req)` in routes.ts.
- The parser runs with `DATA_SOURCE=<mode>`. parse-workbook.py refuses a FactSet workbook
  (`_mktdata` sheets) in Bloomberg mode, and a Bloomberg one (`_bbg` sheets, or no `_mktdata`
  sheets) in FactSet mode, before anything is parsed or written. In FactSet mode the BQL
  parser never runs. The refusal text reaches the upload chip, because runPythonParser now
  prefers the parser's JSON error over the traceback.
- Reads (merge-preview conflicts, compare vs live) look at the target mode's folder. The
  server switches to the target mode only right before writing. A Replace is checked
  (`assertReplaceIsUsable`) before the switch, so a refused upload never changes the mode.
- Remove-date, wipes, ticker names, fundamentals and cap-rate uploads act on the active mode
  (the page always shows the active mode), so they need no mode parameter.
- Client: `lib/dataMode.ts` (status, `switchDataMode`, `followServerDataMode`, which reloads
  when an upload moved the server to another mode) and `components/DataModeUploadPicker.tsx`
  ("Upload into Bloomberg | FactSet", name counts, a switch notice). It sits above
  Merge/Replace/Update in Data Management. RatioSourcePanel is hidden in FactSet mode. The
  in-browser fallback parser (FactSet-only) is blocked in Bloomberg mode.

Verified locally (scratch server :5391 + verify Vite :5210, synthetic 2-name FactSet and BQL
workbooks):
- FactSet workbook into Bloomberg mode, and Bloomberg workbook into FactSet mode: both
  refused with clear messages, both folders unchanged (hashes), no switch.
- FactSet merge and Update Dates (batch) from Bloomberg mode: written to factset only, then
  switched.
- Bloomberg replace from FactSet mode: 2 BICS names written to bloomberg only, then switched.
- An empty Bloomberg replace is refused without switching.
- merge-preview shows conflicts against the target mode, and apply switches.
- UI: the picker shows the counts and the switch note. An Update Dates upload into
  Bloomberg reloaded the page about 3 s after it finished, and the picker then showed
  Bloomberg as active.

Original plan text:
- Data Management gets a **mode picker** at the top: Bloomberg | FactSet,
  defaulting to the active mode. It sits above Replace / Merge / Update Dates.
  The panel always says which mode the upload will write to.
- `dataMode` is passed through `batch-job`, `server-parse-async`, `server-parse`,
  `server-merge-apply`, `ingest/*`, `remove-date`, `wipe*`, `ticker-names`,
  `fundamentals-upload`, and `caprate-upload`.
- Parser: `parse-workbook.py --source bloomberg|factset` runs only that family
  (FactSet: `_mktdata`; Bloomberg: `_bbg` + BQL via `parse_bloomberg.py`). If any
  sheet has the wrong layout, it fails with a clear message before writing. The
  RatioSourcePanel (workbook/computed ratios) is shown only in Bloomberg mode.
- Merge, Replace, and Update Dates act only inside the chosen mode. A Replace in
  FactSet mode can never delete Bloomberg names.
- When the upload succeeds, the app switches to that mode (`POST /api/data-mode`)
  and reloads, with a toast: "Now in FactSet mode — 63 tickers".

### Phase 3: Client mode context and switcher. BUILT 2026-10-19 (Phase 2 deployed 2249e17 + prod-verified; Phase 3 not committed yet)
What was built:
- `lib/dataModeBoot.ts`, imported second in main.tsx: the mode is mirrored in localStorage
  (`reit-viz:data-mode`) and known synchronously at boot.
  - The `Storage.prototype` getItem/setItem/removeItem remap of data-derived keys is the
    choke point for about 50 call sites. Bloomberg is the identity (prod keys unchanged);
    FactSet uses `<key>@factset`.
  - Scoped keys: run results, seeded levels/trendlines, classification filters and
    overrides mirror, default-metrics rules, ranking snapshots.
  - `checkBootDataMode()` compares the mirror with the server and reloads once (30 s guard)
    if they differ.
- IndexedDB `reit-viz-price-cache` / `reit-viz-universal-screener` get `@factset` names in
  FactSet mode. serverPrefs sends the data-derived pref keys (weekly-ranks/pair-rank snapshots
  and overrides) as `<key>@factset`.
- `components/DataModeSwitch.tsx`:
  - The header badge + menu ("Bloomberg ▾", name counts and last date per mode).
  - An inline row in the Workspaces dialog and in Data Management → Current Data.
  - `EmptyDataModeBanner` ("No FactSet data yet…", Upload… / Switch back).
  - Switching is disabled while an upload runs. A switch writes the mirror and reloads,
    without clearing the caches of the mode being left.

Verified locally (scratch API :5391 + verify Vite :5210):
- The header switch to FactSet and back via the Workspaces row: `dualma:results` read "BBG"
  in Bloomberg and null → "FS" in FactSet, and was "BBG" again after switching back.
- IDB databases: `reit-viz-price-cache` and `reit-viz-price-cache@factset`.
- A wrong mirror self-corrected with exactly one extra reload.
- The empty-mode banner showed, and its Switch-back worked.
- Sidebar group-by showed 4 BICS levels in Bloomberg and 6 FactSet levels in FactSet.
- 0 page errors.
- Known gap: in an empty mode the Universe filters show BICS level names (taxonomy default
  with no records). Phase 4.
- Not done yet: workspaces/autosave are still one shared list (Phase 5). Server alerts read
  the unscoped pair-rank overrides pref (Phase 5).

Original plan text:
- `lib/dataMode.tsx`: `DataModeProvider` and `useDataMode()`, read once at boot
  from `/api/data-mode` (before the boot ticker fetch).
- **Header badge and switch**: "Data: Bloomberg ▾". It shows on every page. The
  same switch appears in Data Management and the Workspaces menu.
- Switching runs: save or flush the current autosave → POST → `clearAllCaches()`
  → reload.
- Namespace the Phase 0 data-derived keys and caches by mode (IDB DB names, slim
  caches, persisted-state keys for result sets, server prefs that hold ticker
  lists such as weekly-ranks lists).
- If a mode is empty, pages show "No FactSet data yet — upload in Data
  Management" instead of blank tables.

### Phase 4: Classification, Universe, Global Universe. BUILT 2026-10-19 (Phase 3 deployed 42398b9 + prod-verified read-only; Phase 4 not committed yet)
What was built:
- Two static files:
  - `client/public/data/global-universe.json`: Bloomberg BICS build (unchanged).
  - `client/public/data/global-universe.factset.json`: the FactSet/RBICS build restored
    from git 3258479 (built 2026-07-01, tagged `source: "factset"`).
  - Both list the same 9,414 names, so the shared ADV cache and nightly job serve both.
- `scripts/build-global-universe-factset.cjs`: the FactSet-era builder, restored and pointed
  at the `.factset.json` output; it takes an optional workbook path. The Bloomberg builder
  (`build-global-universe.cjs`) is unchanged.
- Client `lib/globalUniverse.ts` fetches the active mode's file (BOOT_DATA_MODE). It feeds
  the Global Universe page, the geo/ADV maps, auto baskets, the optimizer "Global" class
  filters and the screeners. Server `advNightly.loadGlobalUniverseRecords()` (earnings
  symbol index, ADV nightly) reads the active mode's file, cached per file.
- `classTaxonomy`: before tickers load, or in an empty mode, the default is the active
  mode's layout (`setEmptyTaxonomySource`, called from dataModeBoot). So an empty FactSet
  mode shows the six FactSet levels, not BICS names.
- Universe, Global Classification groupings, Sidebar group-by and every page's class
  controls already follow the loaded records (54d4535 taxonomy). Overrides and exclusions
  became per mode in Phase 1.

Verified locally:
- Global Universe in Bloomberg mode showed 4 BICS columns and a "Bloomberg BICS" subtitle.
- In FactSet mode it showed 6 FactSet/RBICS columns and a "FactSet / RBICS" subtitle.
- An empty FactSet mode showed six FactSet Universe filters and columns.
- 0 page errors.
- (The verify Vite proxies /data to the API, so the static file itself is checked on prod.)

Original plan text:
- Universe, Global Classification groupings, Sidebar group-by, and
  ClassificationFilters all read the active mode's tickers. `classTaxonomy` then
  gives 4 BICS levels in Bloomberg mode and 6 FactSet levels in FactSet mode.
  Check every page that lists its own levels (about 22 files, per the BICS
  audit).
- Exclusions are per mode, because their file lives in the mode folder.
  Classification overrides were too until 2026-12-01; they are now ONE shared store
  (data/classification-overrides.json, server/classificationOverrides.ts).
- Global Universe: one file per mode. The static-first fetch changes from
  `/data/global-universe.json` to `/api/global-universe?mode=` (or
  `/data/modes/<mode>/global-universe.json`).
  `scripts/build-global-universe.cjs` gets `--mode`. FactSet mode is seeded from
  git `3258479`, and Bloomberg mode keeps the current file. The geo filter, ADV
  nightly, workbookAdv, and FactorBacktest consumers follow the mode.
- Auto baskets are rebuilt from the active mode's classifications. They are
  already virtual, so nothing persisted changes.

### Phase 5: Workspaces, baskets, presets, alerts. BUILT 2026-10-19 (Phase 4 deployed 8304af2 + prod-verified; Phase 5 not committed yet)
What was built:
- **Workspaces:** a `data_mode` column (NULL = before modes = Bloomberg). Create and
  overwrite tag the active mode. `GET /api/workspaces` returns `dataMode` per row and lists
  only the active mode's `__autosave__`, so each mode restores its own last session.
  - The Workspaces dialog shows a chip on rows from the other mode. Loading one asks
    "Switch to <mode> and open" (switches the server, parks the load, reloads) / "Open in
    <current>" / Cancel.
  - The active-workspace id and per-tab page state (`reit-viz:workspace:*`,
    `reit-viz:page:*`) are mode-scoped. `setLocalInMode()` writes the id under the target
    mode when switching to open.
- **Baskets** (shared baskets.json): `dataMode` is set by the server on create (active mode),
  kept on edits, and absent on legacy baskets (= Bloomberg). The client keeps the field.
  BasketManager rows and BasketScopeSelect options mark baskets from the other mode. Auto
  baskets are never marked (they're always the active mode's).
- **Alerts:** a `screen_alerts.data_mode` column (NULL = Bloomberg), tagged on create. Nightly
  and post-upload runs only run the active mode's alerts. "Run now" on another mode's alert
  answers "This alert screens FactSet data — switch the app to FactSet mode to run it." The
  Alerts page marks other-mode alerts "<Mode> only".
- **Update 2026-10-19 (user asked):** Charts views (`chart_view_templates.data_mode`), My
  Charts (`custom_charts.data_mode`), page presets (PagePresets items' `dataMode`) and
  optimizer presets (PresetBar, `dataMode` on each preset) are now tagged too.
  - Saving or overwriting tags the active mode; untagged items count as Bloomberg.
  - `components/ModeTag.tsx`: `ModeChip` (shown only for the other mode),
    `useModeItemFilter()` and `OtherModeToggle` ("Show Bloomberg items (n)"). It's one
    app-wide toggle (`reit-viz:saved-items-show-other-mode`, default show).
  - Note: a My Chart autosaved while open in the other mode is retagged to that mode,
    because its state is now that mode's.
  - Still shared and untagged: screener/ranking templates, indicator sets, correlation
    templates, universal saved screens, walls, annotations.
- **Original decision on presets/templates** (screener presets, chart-view and ranking templates,
  custom charts, PagePresets, optimizer presets, walls): left shared and untagged. They hold
  settings (metric names, windows, thresholds), not data, and each page already hides
  metrics a mode doesn't have. Annotations are per symbol and price-anchored, so they're
  shared too.
- Known limit: the pair-rank alert worker reads the Bloomberg copy of the pair-rank overrides
  pref (the worker has no browser storage to tell the mode). It only matters for a
  pair-rank alert created in FactSet mode.

Verified locally:
- API: workspaces are tagged per mode, and each mode lists only its own `__autosave__`. A
  basket tagged FactSet on create kept its tag when edited in Bloomberg mode. An alert
  created in FactSet mode is refused with the message when run from Bloomberg mode.
- UI (FactSet mode): the Bloomberg workspace showed a chip and the prompt, and "Switch to
  Bloomberg and open" reloaded into Bloomberg with active workspace 1.
- Basket chips appear only in the other mode. 0 page errors.

Original plan text:
- Add a `dataMode` field to the workspace state, plus a column with a default of
  `bloomberg` for existing rows. Do the same for custom baskets, screen alerts,
  and the preset and template tables.
- The workspace list shows a small BBG / FDS chip on each workspace and can
  filter to the current mode. Loading one from the other mode shows the switch
  prompt (decision 5). Autosave rows (`__autosave__`) are kept one per mode.
- Saved references to metrics that don't exist in the other mode (BQL-only
  fields, FactSet-only fields) are hidden by the existing "unbacked metric"
  checks. Confirm with a crawl.

### Phase 6: Background jobs per mode. BUILT 2026-10-19 (Phase 5 deployed 43f5f21 + prod-verified)
Outcome (simplified by the "only the active mode is touched" rule):
- Done in Phase 1: price extension, scan prewarm, yield corr, migrations and the earnings index
  run on the active mode, and re-run after a switch. The write-lock release after the switch
  triggers the prewarm (30 s) and the price extension (45 s); yield corr rebuilds if stale.
  The inactive mode keeps its last extension until it is switched back.
- New: the market-cap warm re-runs 60 s after a switch (the other dataset's names).
- New: `/api/series-audit` and `/api/source-health` return `dataMode`. Series Health shows
  "· Bloomberg data" / "· FactSet data".
- Alerts run per their mode (Phase 5). ADV nightly, macro, earnings feed and Yahoo caches are
  shared, as before (both global universes list the same names).

Original plan text:
- Price extension (Yahoo past the workbook): run for both modes, each on its own
  ticker files.
- Scan prewarm: active mode only. It re-warms after a switch.
- Nightly screen alerts: each alert runs against its own mode's data.
- Yield Corr daily build: universe per mode, output under the mode folder.
- ADV nightly, market caps, macro, earnings, and Yahoo caches stay shared.
- Series Health / series audit / source health report the active mode and label
  it.

### Phase 7: Verify, then prod rollout. DONE for Bloomberg mode 2026-10-19
- Each phase was deployed separately (e95b468, 2249e17, 42398b9, 8304af2, 43f5f21, 62b99f0) and
  checked on prod. Phase 1 compared hashes of every data store before and after the data move.
- Full read-only prod crawl after Phase 6: 72 routes, 0 page/console errors, 0 failed or
  HTML-instead-of-JSON requests. Two minor DOM flags (/scanner one empty table, /regime one
  duplicate header) are on pages the data modes don't touch in Bloomberg mode.
- Not yet done on prod: a real FactSet upload and a live mode switch round-trip. FactSet is
  empty on prod, and switching empties the app while switched. The first FactSet upload
  (Data Management → Upload into: FactSet) is the user's step. Everything was exercised
  locally with synthetic workbooks.

Original plan text:
- Local E2E in a scratch worktree (the recipe in the Bloomberg-parser memory).
  1. Migrate. 2. Upload a FactSet workbook in FactSet mode, check that Bloomberg
  is untouched (diff of `modes/bloomberg/`), and check that the app is now in
  FactSet mode with 6-level classification. 3. Try a wrong-mode upload and
  confirm it is refused with nothing written. 4. Switch back and check Universe,
  Global Universe, and screeners. 5. Load a workspace across modes and check the
  prompt.
- Run the full-app crawl (`verify-full-crawl.mjs`) in both modes: 0 errors.
- Prod: snapshot stores (tickers, overrides, exclusions, baskets, workspaces),
  deploy, run the migration, verify Bloomberg mode is identical to before
  (ticker count, a few dense series), switch to empty FactSet mode, then switch
  back. The user then does the first real FactSet upload. Delete any leaked
  `__autosave__` rows after prod runs.

## Open questions for the user
1. "Factiva" means **FactSet** (the `_mktdata` / REITS.xlsm workbooks), right?
   The plan assumes yes.
2. **One mode for the whole app (recommended), or per browser tab?** Per tab
   would let you compare both side by side, but it means tagging every request
   with the mode. That is more work and more chances for mistakes.
3. **Workspaces, custom baskets, presets, alerts: tagged and shared (recommended),
   or fully separate lists per mode?**
4. **FactSet starting data:** start empty and re-upload a FactSet workbook
   (recommended), or try to restore the deleted FactSet-era names from old
   backups? Those backups are in old session scratchpads and may be gone.
5. Should a "Compare modes" view (the same ticker, Bloomberg vs FactSet) be
   planned later? It is not part of this plan.

## Risks / gotchas
- 15 hard-coded `DATA_DIR`s plus the scripts. Missing one means silent mixing.
  The Phase 0 inventory, plus a test that runs with only one mode folder present,
  will catch any that are left.
- The deploy only ships `dist/`, and the backup tar must cover `data/modes/`.
- The scan-cache signature and prewarm must include the mode, or a switch would
  serve the old mode's warm scans.
- The workspace boot fetch happens at module import, so the mode must be known
  before it. The `/api/data-mode` read goes first.
- Never use PS 5.1 pipes for bulk source edits. Use the Edit tool.
