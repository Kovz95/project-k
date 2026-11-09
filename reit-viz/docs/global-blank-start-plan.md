# Global mode: start from a blank set

Status (2026-11-09): D1–D3 approved as recommended. **P0 + P1 shipped** (cfde3b3,
family A, 20 surfaces prod-verified). **P2–P4 built** (family B, Setups / Universal,
walls), swept locally against prod data.

Implementation notes (P2–P4):
- `applyClassFilters(…, { blank, geoActive })` (`lib/classFilterCore.ts`): blank with
  no level filter, search or geo → only the typed names. Absent = old rule.
- `components/ScopeStartToggle.tsx` (`ScopeStartToggle`, `ScopeBlankLine`) shared by
  `ClassificationFiltersWithSource` (new optional `start` / `onStartChange` / `blank`
  props; clicking a source resets start to its default) and `useOptimizerClassFilter`
  (start saved in its per-page SavedScope; ~13 optimizers).
- Pages: Pattern Screener, Pair Optimizer (plain state, start "all" until Global is
  clicked), Liquidity Capacity (start persisted + workspace + presets, D3 via
  `restoredScopeStart`). Setups / Universal screeners: `globalStart`, blank only while
  the dimension dropdown is "(no group)"; saved in workspace / saved screens.
- Already blank-first, unchanged: Pairs Cointegration Screener, Similar Setups
  (`filterTickersByClassification` already returns just the typed names).
  Earnings Calendar left as All (a calendar to browse).
- P4 walls: `SavedScope.manual` + `selectionOf` start "blank"; `resolveSavedScope`:
  nothing → nothing, typed alone → those tiles, group + typed. Wall editor saves
  typed names and hides the Start toggle (`GroupScopeControl showStart={false}`).
  Alerts unchanged (typed names already freeze to a list).
- Probe: scratchpad `blank-sweep-b.mjs` (7 surfaces).

Implementation notes (P0/P1):
- Rule: `ScopeSelection.start` + `applyScope` (`lib/groupScope.ts`); absent = "all",
  so pure callers (`scopeResolve`, alerts, `GlobalNamePicker`) are unchanged.
  `inSelection` is a filter test and ignores `start`.
- D3 lives in the pure `restoredScopeStart()` (unit-tested), used by `hydrate`.
- **A chosen basket counts as a pick.** Pages that narrow by the scope-menu basket
  read `group.rowsWithBasket(!!basket)`: with a blank start and no group it returns
  every row (+ typed names) so the basket defines the set. Swapped on Pair Rank,
  Macro Sensitivity, PCA, Screener, Fib, Gap-fill, MTF, MA Slope, Heatmap matrix.
  Perf / Sigma / Study / Earnings / Macro Regime never applied the basket in Global.
- UI: `GroupScopeControl` "Start from Blank | All names", amber blank line, name
  search in the Add box (ticker / listing / company name, 12 results, ↑↓ Enter);
  `GroupBlankNote` (GroupScopeSlot.tsx) in the results area of Performance, Sigma, PCA.
- Pair Rank "−0 pairs" fixed (`pairCount` guards n < 2).
- Probes: scratchpad `blank-sweep.mjs <base> <out> [prefixes]` (reveal steps for
  tab-hidden toggles), `test-group-scope.ts` blank + D3 cases.

## 1. The problem

Every "Global" mode in the app starts from the whole global universe (~9,400
names) and lets you narrow it. You can't start empty and build up: typed
tickers are always added on top of whatever the filters match, and with no
filter picked everything matches.

So "just these five names" or "only these names plus one sector" can't be
done. Switching to Global and typing three tickers gives 9,400 + 3 names, and
on pages that load prices for non-workbook names (Performance, Sigma, Macro
Regime, PCA, …) it starts a very large run nobody asked for.

The only workaround today is a basket (scope dropdown), which works but means
creating and maintaining a basket for every ad-hoc list.

The rule lives in two matchers, one per family of pages:

| Matcher | File | Rule |
|---|---|---|
| `applyScope` | `client/src/lib/groupScope.ts` | no level / country / exchange filter → every row matches; typed names (`manual`) join on top |
| `applyClassFilters` | `client/src/lib/classFilterCore.ts` | same: empty filters keep all rows; `manualTickers` are unioned back in |

Three places already do it the "blank" way, each with its own local guard:

- **Walls + nightly alerts** (`lib/scopeResolve.ts resolveSavedScope`): no
  group → no names ("an unfinished wall must not become 9,414 tiles"). But a
  saved scope has no `manual` field, so a wall/alert can't hold typed names.
- **Scanner** (`groupPicked` guard, `pages/Scanner.tsx:598`).
- **Weekly Ranks** (the "Add N names" button is disabled until something is
  picked, `pages/WeeklyRanks.tsx:704`).

## 2. Goal

In every Global mode:

1. **Start blank.** Switching to Global (or opening a page in Global) shows
   no names and a prompt: "Pick a group or add tickers".
2. **Build up.** Typed names alone → exactly those names. Pick a sector /
   industry / country / exchange → its members, plus any typed names. Top N
   still only trims the filter matches (typed names always stay).
3. **"All names" stays one click away**, as an explicit choice with the
   existing large-run warning, for the people who want the whole universe.
4. **Find names without knowing the Yahoo symbol.** The Add box should search
   the global universe by name / ticker / listing (the existing
   `GlobalNamePicker` already does this) instead of needing an exact symbol.
5. **Same behaviour everywhere**, from one rule in each matcher, so pages stop
   carrying their own guards.

Workbook mode is unchanged by default (it's ~76 names; "everything" is a fine
start there). See D2.

## 3. Decisions needed

- **D1 — Global default.** Recommend **blank** (above). Alternative: keep
  "everything" as the default and add a "Start blank" button. Blank is safer
  (no surprise 9,400-name runs) and matches walls / alerts / Scanner.
- **D2 — Workbook mode too?** Recommend **offer the same Blank / All toggle in
  Workbook mode, default All** (so nothing changes unless you click it). Lets
  you run on "just these 4 workbook names" without a basket.
- **D3 — Old saved state.** Workspaces, page presets and hand-offs saved
  before this have no "start" field. Recommend: if a saved Global scope has
  **no filters and no typed names**, restore it as **All** (what it showed
  when it was saved), otherwise as Blank (identical result either way, since
  filters or typed names are present). So no saved view changes what it shows.

## 4. Inventory (surveyed 2026-11-09)

### Family A — shared group scope (`useGroupScope` + `GroupScopeControl` / `GroupScopeSlot` / `SourceToggle`)

Empty-selection behaviour today: **whole global pool**, except where noted.

| Surface | File | Notes for the change |
|---|---|---|
| Performance (Event Lab) | `pages/eventlab/PerfFamily.tsx` | price-only rows load for every non-workbook member → biggest accidental-run risk |
| Sigma (Event Lab) | `pages/eventlab/SigmaFamily.tsx` | same price-only loading |
| Earnings (Event Lab) | `pages/eventlab/EarningsFamily.tsx` | forces "screen" view on Global |
| Event Study (Event Lab) | `pages/eventlab/StudyFamily.tsx` | forces "cross" mode on Global |
| Correlation — dislocation + universe corr | `pages/Correlation.tsx` (two scopes) | uni-corr already reads `hasScopeFilters` |
| Fib screener | `pages/FibScreener.tsx` | via `scopeTargets` (`lib/boundedRun.ts`) |
| Gap-fill screener | `pages/GapFillScreener.tsx` | via `scopeTargets` |
| Heatmap (matrix) | `pages/Heatmap.tsx` | |
| Levels & Trendlines | `pages/LevelsAndTrendlines.tsx` | uses `hasScopeFilters` for page levels |
| MTF Setups | `pages/MTFSetups.tsx` | via `scopeTargets` |
| MA Slope | `pages/MaSlope.tsx` | has its own `narrowed` flag |
| Macro Regime | `pages/MacroRegime.tsx` | price-only loading |
| Macro Sensitivity | `pages/MacroSensitivity.tsx` | |
| PCA | `pages/PCA.tsx` | |
| Pair Rank | `pages/PairRank.tsx` | N×N, so a 9,400-name start is the worst case of all |
| Scanner | `pages/Scanner.tsx` | **already blank** (local `groupPicked` guard → move to core) |
| Screener | `pages/Screener.tsx` | |
| Walls (tile source) | `pages/Walls.tsx`, `lib/walls.ts` | saved scope: **already blank**, but can't hold typed names |
| Weekly Ranks | `pages/WeeklyRanks.tsx` | **already guarded** (button disabled) → move to core |
| Analogs › Peers | `components/AnalogPeers.tsx` | |
| Nightly alert universes | `lib/scopeResolve.ts`, `server/alerts/adapters.ts` | **already blank**; typed names → frozen list (keep) |
| Global ticker picker | `components/GlobalTickerPicker.tsx` | **out of scope**: a search picker, it should keep listing everything |

### Family B — `ClassificationFiltersWithSource`, `useOptimizerClassFilter`, bespoke global modes

Empty-selection behaviour today: **whole global pool** (`applyClassFilters` union rule).

| Surface | File | Notes |
|---|---|---|
| Pattern Screener | `pages/PatternScreener.tsx` | `ClassificationFiltersWithSource` |
| Pair Optimizer | `pages/PairOptimizer.tsx` | pairs → N² blow-up from a full start |
| Pairs Cointegration Screener | `components/screener/PairsCointegrationScreener.tsx` | pairs, N² |
| Earnings Calendar | `pages/EarningsCalendar.tsx` | display page; blank start = empty calendar until picked (D1 applies, but "All" may be the better default here — see §6) |
| Liquidity Capacity | `pages/LiquidityCapacity.tsx` | |
| Similar Setups | `pages/SimilarSetups.tsx` | |
| MA Crossover / ROC / Z-Score optimizers | `pages/MACrossoverOptimizer.tsx`, `ROCOptimizer.tsx`, `ZScoreOptimizer.tsx` via `lib/useOptimizerClassFilter.ts` | one hook covers all three |
| Setups Screener | `pages/SetupsScreener.tsx` | own `universeMode === "global"` + single-dimension picker (`globalDim` / `globalDimVal`); has manual tickers via `manualToListing` |
| Universal Screener | `pages/UniversalScreener.tsx` | same bespoke global mode as Setups |
| Pairs › leg picker | `pages/Pairs.tsx` (`GlobalNamePicker`) | **out of scope**: picks one name |
| Global Universe explorer | `pages/GlobalUniverseExplorer.tsx` | **out of scope**: it's the browser for the whole universe |
| Baskets / Basket manager | `pages/Baskets.tsx`, `components/BasketManager.tsx` | **out of scope**: builds lists already |

## 5. Design

### 5.1 One rule per matcher

**Family A — `groupScope.ts`.** Add `start: "blank" | "all"` to `ScopeSelection`.
`applyScope`: if `start === "blank"` and `!hasScopeFilters(sel)` → return only
the typed names (resolved against the pool as now, unknown symbols kept as
bare rows). Otherwise unchanged (filters ∪ typed, Top N on filter matches).
`inSelection` and `levelOptions` unaffected (they ignore typed names already).

**Family B — `classFilterCore.ts`.** Add an options arg to `applyClassFilters`:
`{ blankWhenEmpty?: boolean }`. When set and no classification filter and no
search is active → only the manual tickers. Geo filters (`useGeoFilter`) count
as a filter: pass `hasActiveGeo` in so "Country = Japan" alone isn't blank.

### 5.2 State, persistence, hand-off

- `useGroupScope`: `start` state; default from D1 when the source becomes
  Global; in `serialize` / `hydrate` (D3 migration for saves without it);
  carried by `scopeHandoff` ("Run on this group" from Universe › Global keeps
  its filters, so it's unaffected either way).
- `SavedScope` (`lib/scopeResolve.ts`) gains `manual?: string[]` so a wall or
  alert can be a hand-picked global list. `resolveSavedScope`: typed names
  join; no filters + typed → just the typed names; nothing → nothing (as now).
  `alertUniverseOfScope` already freezes scopes with typed names into a list —
  keep.
- Family B: the `start` flag lives next to each page's existing
  `source` / `clfSource` state and is saved with it (same D3 migration).

### 5.3 UI (one component per family, so every page gets it free)

- `GroupScopeControl` (Global, and Workbook per D2):
  - **Start from: [Blank] [All names]** segmented toggle.
  - Blank + nothing picked → summary reads "No names yet — pick a group or add
    tickers" (amber), count 0, no run starts.
  - **Add** box becomes a name search over the pool (reuse `GlobalNamePicker`
    behaviour: name, ticker, FactSet listing, Yahoo symbol) with Enter still
    accepting a raw symbol (off-universe ETFs etc.).
  - "Clear" also returns to Blank.
- `ClassificationFiltersWithSource` and `useOptimizerClassFilter`'s
  `universeSourceUI`: the same toggle + empty-state line when Global.
- Setups / Universal screeners: replace the bespoke single-dimension global
  picker with the same toggle + their existing manual-ticker box; longer term
  move them onto `GroupScopeControl` (separate step, P3).

### 5.4 Pages

Most pages need **no logic change** — they read `members` / the filtered list
and get `[]`. Each needs an **empty-state check**: with zero names the page
must show a prompt, not a spinner, a crash, or "No results" that looks like a
failed run. Remove the local guards (Scanner `groupPicked`, Weekly Ranks
disabled button, MA Slope `narrowed`) once the core rule covers them.

## 6. Phases

| Phase | Scope | Notes |
|---|---|---|
| **P0 — core, family A** | `applyScope` + `ScopeSelection.start`; `useGroupScope` state / serialize / hydrate / D3; `GroupScopeControl` toggle, empty state, name-search Add; extend `scripts/test-group-scope.ts` | No page code changes yet; pages start receiving `[]` |
| **P1 — family A pages** | Empty-state pass on the 19 pages + AnalogPeers in §4; drop Scanner / Weekly Ranks / MA Slope local guards | One commit per few pages; Pair Rank, Performance, Sigma, Macro Regime first (largest accidental runs) |
| **P2 — family B core + pages** | `applyClassFilters` option; `ClassificationFiltersWithSource` + `useOptimizerClassFilter` toggle; Pattern Screener, Pair Optimizer, Pairs Cointegration, Liquidity, Similar Setups, 3 optimizers; extend `scripts/test-opt-scope.ts` | Earnings Calendar: decide default (likely All — it's a calendar to browse, not a run) |
| **P3 — Setups + Universal screeners** | Blank start + typed names in their bespoke global mode; optionally migrate to `GroupScopeControl` | |
| **P4 — walls + alerts** | `SavedScope.manual`; wall editor "Add tickers" for Global sources; alert specs from typed lists | `resolveSavedScope` stays blank-by-default |
| **P5 — verify + ship** | Per-page headless probe (below), deploy, prod verify | |

## 7. Verification (every page in §4, local then prod)

Probe per page, read-only (`?kiosk=1`, store writes blocked):

1. Switch to Global → **0 names**, empty-state prompt visible, **no
   price-only fetch started** (watch network for `/api/performance/group`,
   Yahoo batch calls).
2. Add 3 names, one a non-workbook listing found **by company name** →
   exactly those 3 run (count shows 3; result rows = 3).
3. Pick a sector → sector count; with 3 typed names → sector + 3; Top N trims
   the sector only.
4. **All names** → ~9,400 with the large-run note (don't run to completion on
   prod; cancel).
5. Workspace save → reload → same state (Blank / typed names / filters); an
   old workspace saved before the change restores unchanged (D3).
6. Family B pairs pages: 3 typed names → 3 pairs, not 9,400².
7. Wall with a typed global list → those tiles only; alert from it → frozen list.

## 8. Risks

- Pages with silent empty states will look broken at 0 names → P1's
  empty-state pass is the real work, not the matcher.
- Saved state (D3) — the migration rule must keep every existing workspace
  showing what it showed.
- Name search over 9,400 rows must stay fast (pre-built lowercase index, cap
  results at ~50).
