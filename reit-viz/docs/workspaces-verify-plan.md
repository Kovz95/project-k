# Workspaces — "saves everything as it is" verification plan

**Goal (user, 2026-10-04):** a workspace should capture the whole app exactly as it
is — every page, including Chart Walls — and restoring it should bring all of it
back. This plan (1) maps what a workspace actually saves today, (2) lists the
defects and gaps already visible in code, (3) asks the scope questions only the
user can answer, and (4) defines round-trip checks that prove every page saves and
restores correctly. Evidence: code read 2026-10-04 (file:line refs are to that tree).

---

## 1 · How workspaces work today

| Piece | Where | What it does |
|---|---|---|
| Tab cache | `lib/workspaceContext.tsx` | In-memory map `key → snapshot`. Pages register with `useWorkspaceTab(key, serialize, restore)`: restore on mount, push on every change, push on unmount. `restoreAll` **merges** incoming keys and bumps `restoreGen` so mounted pages re-restore. |
| Autosave | `components/AutoSaveManager.tsx` | On boot, loads the `__autosave__` row (`GET /api/workspaces`) into the cache. Every 3 s, if anything was pushed, writes `{ tabs, universe, fundamentalSheets }` back to that row. Off in kiosk windows and when `API_BASE` is set. |
| Named workspaces | `components/WorkspaceManager.tsx` (opened from the **Charts** toolbar only, `workspace-btn`) | Save / overwrite / load / delete / folders / export JSON / import. `onSave` = `Dashboard.serializeState` (Charts fields + `universe` + `tabs` + `fundamentalSheets`). `onLoad` = universe restore → fundamental sheets → `restoreAll(tabs)` → `restoreCharts(state)`. |
| Server | `server/storage.ts` `workspaces(id, name, folder, state TEXT, …)`, routes `server/routes.ts` | Opaque JSON text; no version, no concurrency control; 500 MB request limit. |

A workspace therefore contains **only** what pages pushed through `useWorkspaceTab`
(plus indicator colour/width/style overrides, the universe filters and uploaded
fundamental sheets). Pages are only in the cache if they were **visited this
session** (or were restored from `__autosave__`).

## 2 · Coverage map — what is and isn't in a workspace

### 2.1 Saved (registered pages — 26 keys)

| Area | Key(s) | Captures | Not captured |
|---|---|---|---|
| Charts | `charts` | panes, series (data stripped, refetched on load), active ticker, view, chart config, layout, indicators per pane, colour-by, uploaded sheets, in-memory chart views | **drawings** (trendlines, measure, annotations drawn on panes), active custom-chart id, per-series style map (partly via series) |
| Correlation | `correlation` | ~30 fields (tabs, specs, windows, transforms, matrix lists, universe filters, indicators) | sidebar width/collapse, dislocation indicators (localStorage), last disloc config (prefs) |
| Pairs | `pairs` | legs, metrics, windows, layout, visible charts, indicators | — |
| Ranking | `ranking` | mode, metrics, sort, filters, templates, column visibility, weights … | — |
| Heatmap / Macro / Ratings / Attribution / Premium-Discount / Relative Strength / Factor Backtest | own keys | page settings + filters | Attribution chart heights/toggles; RS last result (localStorage) |
| Screener | `screener` | conditions + **full results** + pairs results | (size risk) |
| 11 optimizers | `*-optimizer` | inputs + **slimmed** last results | eval results, screen rows (localStorage) |
| Event Lab / Sentiment / Setups shells | own keys | selected family only | the family pages' own state (except Ratings) |
| Indicator styling | `indicatorColors/Widths/Styles/Opacities/Gradients` | global indicator appearance | — |
| Universe | `universe` (top level) | filters, search, manual tickers, nation/exchange/ADV, basket | — |

### 2.2 NOT saved — pages with real state that never register (~45)

Walls (Walls, WallPage, WallOverview) · Universe page (filters are in `universe`) ·
WeeklyRanks · PairRank · RidgeRanker · PairRatios · PairsScreener · PairOptimizer ·
Scatter · Scanner · UniversalScreener · PatternScreener · FibScreener ·
GapFillScreener · PremiumDiscountScreener · SetupsScreener · SimilarSetups ·
MTFSetups · MacroRegime · MacroSensitivity · RatesForward · YieldCorrelation ·
Valuation · ValRerate/Residence · Distributions · DividendSpread ·
LevelsAndTrendlines · AutoTrendlineBacktest · Oscillators · MaSlope ·
LiquidityCapacity · PCA · DataExplorer · EarningsCalendar · GlobalUniverse ·
Research · ShortInterest · SentimentPairs · EventLab families (Perf, Study, Sigma).
Their settings live in `useState` (lost on reload) and/or localStorage (kept per
browser, but never in a workspace).

### 2.3 NOT saved — separate stores (global, outside any workspace)

| Store | Holds |
|---|---|
| Server prefs `walls:v1` | **every wall**: source, layout, page size, sort, slots, per-tile metric/indicator overrides, indicator presets, crosshair mode, period |
| Server prefs (other) | Indicator Sets, optimizer presets, Correlation pair templates / matrix lists / disloc presets, Universal Screener saved screens, Pair Rank overrides + snapshots, Weekly Ranks lists + snapshots, every page's PagePresets |
| Server tables / files | custom charts (own 2 s autosave), screener presets, chart view templates, ranking templates, annotations, MA presets, **baskets**, classification overrides, exclusions |
| localStorage | ~100 per-page settings keys (optimizer eval results, PCA result, Val re-rate, Liquidity, Levels/ATL, Sigma family, Scatter presets, pattern settings per pane, chart chrome/grid, default-metric rules, **trendline + S/R seeds**), wall window positions/screens, wall overview settings |
| sessionStorage | column filters / table sorts per page, cross-page hand-offs |
| Module memory (lost on reload) | **chart drawings**, series style overrides |
| Wall runtime | scan options + results, drawn scan hits, expanded tile (useState) |

**Bottom line:** today a workspace is "Charts + ~25 pages' settings + universe".
Walls, drawings, presets/templates and ~45 pages are outside it.

## 3 · Defects already visible in code

| ID | Severity | Defect | Evidence |
|---|---|---|---|
| W1 | **High** | Autosave writes the **boot-time** universe filters and fundamental sheets forever: the 3 s interval effect depends only on `[ready]` and calls `universe.serialize()` / `serializeFundamental()` from that render. Universe edits also never mark the cache dirty. | `AutoSaveManager.tsx:112-158` (verified) |
| W2 | **High** | Loading a workspace **merges** instead of replacing: tabs the workspace doesn't contain keep their current state, and most restores skip absent fields (`!== undefined`) — an older workspace never fully "comes back". | `workspaceContext.tsx` `restoreAll` (verified); per-page restores |
| W3 | Medium | Charts restored **twice** on a named load (`restoreAll` → hook restores `tabs.charts`, then `restoreCharts(state)` from the duplicated top-level copy); copies can disagree; refetches run twice. | `Dashboard.tsx` restoreState |
| W4 | Medium | Pinned family routes (`/ratings`, `/short-interest`, `/performance`, `/price-action`, `/sigma-move`, `/similar-setups`, `/mtf-setups`) push `{}` and wipe the saved family selection. | `Sentiment.tsx`, `Setups.tsx`, `EventLab.tsx` |
| W5 | Medium | A load doesn't mark the cache dirty, so loaded state for pages not currently mounted reaches `__autosave__` only after some later edit. | `restoreAll` (no version bump) |
| W6 | Medium | Restore race windows: pushes suppressed 1.5 s after a restore, deferred push at 1.6 s; async resets that land in that window are saved as truth. | `useWorkspaceTab` |
| W7 | Medium | Two browser tabs share `__autosave__` with last-write-wins every 3 s (and can each create a row). | `AutoSaveManager` |
| W8 | Low | Autosave failures are silent; no size guard (Screener stores full results). | `AutoSaveManager.tsx:150` |
| W9 | Low | No schema version; only Charts has a legacy migration, and only on autosave load. | — |
| W10 | Low | `useWorkspaceTab` `opts` (`universeSig`, `resultFields`) is accepted and ignored. | `workspaceContext.tsx` |
| W11 | UX | Named workspaces can only be saved/loaded from the Charts toolbar; no rename. | `Dashboard.tsx` |

## 4 · Scope decisions for the user (before any fix work)

"Saves everything as it is" can mean two different products:

1. **Per-page settings** (filters, selections, layouts, indicators) — clearly
   workspace material. → Register every page in §2.2.
2. **Global libraries** — walls, baskets, presets, templates, saved screens,
   classification overrides. These are shared across workspaces today (edit a wall
   once, every workspace sees it). Options:
   - **A. Keep global, snapshot on save:** the workspace stores a *copy* of the
     wall definitions (and optionally presets) and offers "restore walls from this
     workspace" on load — no accidental overwrite of today's walls.
   - **B. Make them per-workspace:** loading a workspace replaces walls/presets.
     Simple mental model, but loading an old workspace silently deletes newer walls.
   - **C. Leave global:** document that walls/presets/baskets are not part of a
     workspace.
3. **Chart drawings** — currently never persisted anywhere (lost on reload). Should
   they be saved per ticker globally, in the workspace, or both?
4. **Run results** (optimizer runs, screener results, PCA) — save them (large) or
   only the settings to re-run?

Recommendation: per-page settings + drawings **in** the workspace; walls via
**option A** (snapshot + explicit restore); presets/templates/baskets stay global;
run results saved only when small (slimmed), otherwise settings only.

## 5 · Verification plan

All probes run against a non-production backend when possible (5001 container);
on prod they use throwaway workspace names, block every other store at the network
level, snapshot all stores before/after, and delete what they create.

### Phase 0 — Payload audit (read-only, ~15 min)
- Dump the `__autosave__` row and every named workspace: top-level keys, tab keys,
  per-key byte size, total size.
- Diff tab keys against the registry (§2.1): flag keys never present (page never
  visited) and keys present but unknown (stale/renamed).
- Check the `universe` block against the live universe filters (W1 symptom).

### Phase 1 — Round-trip harness (per registered page)
For each of the 26 keys, a scripted check:
1. Open the page, set **distinctive non-default values** for every serialized field
   (record what was set).
2. Save as named workspace `__probe_<page>_<ts>`.
3. Change every one of those values to something else (and navigate away).
4. Load the workspace → return to the page → read back each value from the DOM /
   debug hooks → **assert equal** to step 1.
5. Reload the browser (autosave path) → assert the same values come back from
   `__autosave__`.
6. Delete the probe workspace.

Charts gets extra checks: panes, series per pane, active ticker, view, chart type,
frequency, layout, indicators per pane (incl. multi-instance), colour-by, uploaded
series data inline, BASKET/pair/synthetic series, refetched data non-empty.

### Phase 2 — Cross-cutting behaviour
| Check | Expectation |
|---|---|
| Load an **older** workspace that lacks a page's key | that page resets to the workspace's view, not today's (W2) |
| Edit universe filters, wait 5 s, reload | universe filters persisted by autosave (W1) |
| Load workspace, don't touch anything, reload | loaded state is what comes back (W5) |
| Edit within 1.5 s of a load | the edit is saved (W6) |
| Named load on Charts | charts restored once, from one source (W3) |
| `/ratings`, `/sigma-move` … then reload | family selection kept (W4) |
| Two tabs editing different pages | neither tab's edits are lost (W7) |
| Page never visited this session, save named workspace | its previously saved state is still in the workspace |
| `?ticker=` / pair hand-off then load | documented precedence holds |
| Large Screener result | save succeeds; size reported; load time acceptable |
| Export → import JSON | byte-identical state after re-export |

### Phase 3 — Coverage of what's missing (after §4 decisions)
For every page in §2.2 and every store chosen to be in scope in §4 (walls snapshot,
drawings, …): the same Phase 1 round trip, added as each page is registered.
Walls-specific checks: wall list, sources, layout/page size, sort, slots, per-tile
overrides, indicator presets, crosshair mode, period; overview settings; window
positions (if in scope).

### Phase 4 — Fixes + gates
Fix W1–W11 (and register missing pages) one at a time; each fix ships with its
round-trip check; gate = full Phase 1 + 2 suite green locally and on prod, prod
stores snapshot-identical apart from the probe rows created and deleted.

## 6 · Status

| Phase | Status |
|---|---|
| Inventory + defect read (§1–3) | ✅ 2026-10-04 |
| §4 scope decisions | ✅ user: "go with your recommendations" — settings + drawings in; walls = snapshot + explicit restore prompt (option A); presets/templates/baskets/screens stay global; results only when small (`slimTabs`, 400 KB/tab) |
| Phase 0 — payload audit (prod, read-only) | ✅ 8 duplicate `__autosave__` rows, 0 named; current autosave 3 KB / 7 of 26 keys; old rows 6.8–11 MB with legacy keys |
| Phase 1 — round-trip (72 keys, local) | ✅ 56 PASS first run. Real bugs fixed: optimizer input series (HL/2, OHLC/4, Heikin, Log) dropped on restore in 9 optimizers → `parseInputSelection`; Charts restored layout overwritten by first-ticker auto-load → `chartsRestoredRef`. Remaining DIFFs are harness artifacts (page clamps/derives the mutated value: Attribution heights, Range label, Scatter quadrant medians, MTF 3 leg slots, Sigma option lists, ROC minSignals ≥ 0, WallPage `page` route-owned). 3 NO_SNAPSHOT = conditional panels (Perf seasonal view, Study cross mode, YC ranking tab) |
| Phase 2 — cross-cutting | ✅ 11/11: W1 universe autosaved, W2 load applies + REPLACES (absent key → defaults), W5 loaded ws becomes autosave, W4 pinned family kept, drawings round-trip + drawn, walls offer shown / restores / no offer when equal, W7 focused tab owns autosave |
| Phase 3 — coverage | ✅ ~45 pages registered (+ wall scan options, Attribution layout, Correlation sidebar); WorkspaceManager in the nav bar on every page, Rename added |
| Phase 4 — fixes + gates | ✅ W1–W11 fixed (faithful load via reload, refs in save loop, single Charts restore, pinned routes, version v2 + normalize, slimming, failure toast, multi-tab ownership). Regressions: Charts QoL PASS, hover diag 0 misses, detect-charts 50/53 with the 3 C-6/C-7 failures identical on the pre-change baseline (local data) |
