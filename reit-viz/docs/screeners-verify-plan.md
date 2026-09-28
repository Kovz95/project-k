# Screeners — feature verification plan

Third audit in the series (after `technical-detection-verify-plan.md` and
`oscillators-pairs-verify-plan.md`). Same method: code inventory → defect
ledger → engine probes → browser suites (dev verify server, then prod) →
fix → deploy → re-verify on prod with a prefs snapshot before/after.

Status legend: ☐ not started · ◐ in progress · ☑ done · ✗ won't fix / documented.

## 0. Status

| Phase | Status | Notes |
|---|---|---|
| Inventory (3 parallel sweeps: hub+pages, engines+catalog, hand-offs+server) | ☑ | §1 |
| Phase 0 — engine probes + mechanical fixes | ☑ | `verify-screeners-engines.mts` 26/26; bfdfe2e |
| Phase 1 — hub + Stock/Universal/Scanner/Setups/P-D screener suites (dev) | ☑ | `verify-screeners-pages.mjs` |
| Phase 2 — hand-off suite (dev) | ☑ | `verify-screeners-handoffs.mjs` |
| Phase 3 — deploy + prod runs + prefs diff | ☑ | see §5 scoreboard |

## 1. Inventory

Router is hash-based (`useHashLocation`). Only `/screeners` (hub) has a nav
entry; every other screener is reached via a hub chip, the command palette
or a direct URL.

| Route | Page | Engine | Scope | Persistence | Row hand-off |
|---|---|---|---|---|---|
| `/screeners` (+ alias `/pd-screener`) | `AllScreeners` hub, 11 lazy sections | — | per section | `useWorkspaceState("all-screeners")` | — |
| `/universal-screener` | `UniversalScreener` | `lib/universalSignalCatalog` + `lib/universalScreener` (~42 signals, inline async sweep) | all/classification/basket/global + geo | localStorage settings + saved screens (server-synced) + IDB library cache | `uhs-chart-{key}` → `emitChartSignals` (singles only); "Refine in optimizer" → route only |
| `/screener` | `Screener` (classic conditions builder) | `lib/indicators`, `lib/pairMath` DERIVED_DEFS, `POST /api/pairs-screen`, `POST /api/rv-verdict-batch` | universe filters + basket scope | `useWorkspaceTab("screener")`, server presets `/api/screener-presets`, PagePresets | `link-ticker-{t}` → `<Link href="/">` (no ticker); pair rows: none |
| `/scanner` | `Scanner` | `lib/pairSignalAnalyzer` (price_z/dist_200ma/rsi14/pct buckets) | workbook/basket/classification | PagePresets only | row → in-page analyzer overlay; no cross-page hand-off |
| `/pair-screener` | `PairsScreener` | server cointegration + client OLS/ratio | universe / pair-combo | workspace tab + PagePresets | `screener-view-{key}` → `navigateToPairs` (fixed in audit 2) |
| `/setups-screener` (+ Setups shell tab) | `SetupsScreener` | `lib/similarSetupsAlgorithms` (knn/dtw/kernel/regime, consensus) | all/classification/basket/global + geo | PagePresets only (workspace import unused) | row → `/similar-setups?ticker=` |
| `/pattern-screener` | `PatternScreener` | `lib/patternDetect` + channels | basket/universe | localStorage config | pending-symbol + trendline seeds |
| `/gap-fill` | `GapFillScreener` | gap detect | universe + basket | workspace + PagePresets | send → Charts |
| `/fib-analysis` | `FibScreener` | `lib/fibAnalysis` | universe + pairs | workspace + PagePresets | seeds → srlevel store; pairs → `/pairs` |
| `/liquidity-capacity` | `LiquidityCapacity` | ADV buckets | universe | workspace | `navigateToTicker` / `navigateToPairs` |
| `/ma-slope` | `MaSlope` | Schmitt-trigger slope engine | scan scope | workspace | `dd-send-to-charts` |
| hub `pd` | `PremiumDiscountScreener` | `fetchPeerRelative` + `computePeerDelta` + in-file `computePairDelta` | workbook/basket/classification | PagePresets | `pd-screener-handoff` → `/premium-discount` |
| `/ranker` | `RidgeRanker` | ridge walk-forward | universe × basket scope | none | none |
| `/setups`, `/similar-setups`, `/mtf-setups` | `Setups` shell | — | — | `useWorkspaceTab("setups")` | — |

Server: `/api/screener-presets` (GET/POST/`:id/delete`), `/api/pairs-screen`,
`/api/rv-verdict-batch` (stub), `/api/cohort-backtest` (Ranking only),
`/api/ma-optimizer-presets` (no client caller), annotations CRUD (table never
created). Unknown `/api/*` fall through to the SPA `index.html` with 200.

## 2. Defect ledger

| ID | Where | Defect | Fix | Status |
|---|---|---|---|---|
| S1 | `server/rvVerdict.ts`, `Screener.tsx` | `computeRvVerdictBatch` is a stub returning `[]` → the Stock Screener RV filter silently empties every result set and the RV columns are blank | Compute verdicts client-side with the same peer-relative math the P/D screener uses: `lib/rvVerdict.ts` (extracted `computePairDelta`) + `fetchPeerRelative`/`computePeerDelta`; server stub route left in place | ☑ |
| S2 | `server/storage.ts` | `annotations` table never created; `createAnnotation` swallows the failure and fabricates an id | `CREATE TABLE IF NOT EXISTS annotations` + real insert/update | ☑ |
| S3 | `SetupsScreener.tsx:635` → `SimilarSetups.tsx:1315` | Hash router: `?ticker=` lands inside the hash; `window.location.search` is empty → every Setups Screener row click opens Similar Setups blank | Parse the query from `window.location.hash` too | ☑ |
| S4 | `Screener.tsx:2411` | Ticker link is `<Link href="/">` with no hand-off | `navigateToTicker(row.ticker)` | ☑ |
| S5 | `Screener.tsx:2757` | Pair result rows are inert | Row click → `navigateToPairs(A,B)` | ☑ |
| S6 | `UniversalScreener.tsx:1119` | "Refine in optimizer" deep-links carry no params; no optimizer reads any | Documented: routes only (`OPTIMIZER_ROUTE_BY_SIGNAL`); parameter hand-off would need per-optimizer contracts | ✗ |
| S7 | `UniversalScreener.tsx:1113` | Chart button suppressed for pair rows | Dual-write `reit-viz:pair-to-charts` + signals keyed to leg A (same as MTF/Event Lab) | ☑ |
| S8 | `FibScreener.tsx:378-412` | Pair rows seed the srlevel store then navigate to `/pairs`, which never reads seeds (toast claims success) | Pair rows write `reit-viz:pair-to-charts` and go to Charts, where the seeds render on the RELVAL pane anchor | ☑ |
| S9 | `PatternScreener.tsx:663` | Naive `split("/")`; BASKET rows drop the payload | `splitPairSymbol`; BASKET single rows hand off via pending-symbol like any ticker | ☑ |
| S10 | `server/static.ts`, `server/vite.ts` | Unknown `/api/*` returns 200 HTML → clients see "Unexpected token '<'" instead of a 404 | JSON 404 guard for `/api/*` before the SPA catch-all | ☑ |
| S11 | `UniversalScreener.tsx:315`, `StudyFamily.tsx:671` | Bare `fetch("/api/…")` without `API_BASE` | `apiRequest` / `API_BASE` prefix | ☑ |
| S12 | `lib/pairSymbol.ts` vs `lib/maSlopeData.ts:85` | Two `splitPairSymbol` implementations with different return shapes | `maSlopeData` re-exports a thin wrapper over the shared splitter | ☑ |
| S13 | `Scanner.tsx` | No cross-page hand-off from result rows | Ticker cell → Charts, pair cell → Pairs (analyzer overlay still opens from the row) | ☑ |
| S14 | `LiquidityCapacity.tsx:989/1056` | Hand-off sends the display symbol (not upper-cased) | Upper-case the ticker in both hand-offs | ☑ |
| S15 | `App.tsx:746`, `AllScreeners.tsx` | `/pd-screener` alias lands on an empty hub (hub never reads the route) | Hub accepts `initialKeys` and the alias preselects `pd` | ☑ |
| S16 | `Screener.tsx:1278/1840` | "Pair Combo" mode has no render branch → blank body, persisted into presets | Route the mode through the pairs table (pair-combo picker scopes the pair list) | ☑ |
| S17 | `SetupsScreener.tsx:5` | Dead `useWorkspaceTab` import; no persistence | Import removed (persistence is out of scope) | ☑ |
| S18 | `SetupsScreener.tsx`, `Scanner.tsx` | `text-${align}` dynamic Tailwind classes never compile → header alignment disagrees with cells | Static class map | ☑ |
| S19 | `RidgeRanker.tsx:175` | Run button silently disabled under 20 tickers; doubles as Cancel with an unchanged label | Tooltip + inline note; label flips to "Cancel" | ☑ |
| S20 | `PatternScreener.tsx:667` | Basket work items are keyed `BASKET:<name>` but Dashboard resolves baskets by id → basket row hand-off loaded nothing | Map name/id → `BASKET:<id>` before writing pending-symbol | ☑ |
| S21 | `Dashboard.tsx:1986-2055` | pending-symbol path upper-cased the token and required workbook membership → any `BASKET:<id>` was silently dropped | Basket tokens keep case and go straight to `loadViewForTicker` | ☑ |
| S22 | `PatternScreener.tsx` | Pair-row hits seed no geometry on Charts (geometry is in ratio space; guard `!ticker.includes("/")`) — Charts opens leg A without the pattern | Documented; follow-up: dual-write `pair-to-charts` and draw on the RELVAL pane like Fib (S8) | ✗ |
| E1 | `SetupsScreener.tsx:190` | `validTimeDimKeys` built from `featureMeta` instead of `timeFeatureMeta` → every enabled technical feature is overwritten with NaN → every ticker is skipped ("today z has NaN") — the Setups Screener never produced a row | `timeFeatureMeta` | ☑ |
| E2 | `SetupsScreener.tsx:184` | `computeFeatures` (a function) indexed as a record | Look up `featureMeta` directly | ☑ |
| E3 | `lib/pairSignalAnalyzer.ts` | `analyzeTicker` / `analyzeSingleTicker` duplicate + the async `analyzePairSignals` overload is a null stub (P9) | Documented | ✗ |
| E4 | `UniversalScreener.tsx:847` | "Reset to defaults" writes `[]`, which resolves to the defaults — a no-op only when the list already equals the defaults, otherwise it is the intended reset; but the UI shows no checkbox state change when the user had the defaults | Working as designed; comment added | ✗ |
| E5 | `lib/universalSignalCatalog.ts` `val.ffo_yield_z` | Label says "rich" but the rule fires on a cheap reading | Label/description corrected | ☑ |
| E6 | catalog | Ignored preset params (roc_pctile thresholds, slow_stoch 20/80, dist_200ma period, valuation z window) | Params wired where the compute function takes them | ☑ |
| E7 | `UniversalScreener` | `minOccurrences 8` starves fundamental signals (quarterly prints) | Documented; the field is user-editable | ✗ |
| E8 | catalog comments | Stale comments | Cleaned | ☑ |
| E9 | catalog DeMark signals | Run on close-only bars without `requires.ohlc` | `requires: { ohlc: true }` so degenerate bars are skipped | ☑ |
| E10–E13 | misc | Three `emptyClassFilters` definitions; `usePairComboPicker` imported from two paths; MTF/Similar absent from the hub registry; some screeners not in `useWorkspaceState` | Documented | ✗ |
| D1 | server | `/api/ma-optimizer-presets`, `DELETE /api/screener-presets/:id`, `POST /api/cohort-backtest` (unused by screeners), `createCustomChart` swallow-and-fake | Documented | ✗ |

## 3. Check IDs

### Engine probes (`verify-screeners-engines.mts`, tsx)
- SE-1 SetupsScreener feature/time-dim split: `timeFeatureMeta` keys are disjoint from `featureKeys`; `computeTimeDim` returns exactly those keys.
- SE-2 `analyzeOneTicker`-style pipeline on a synthetic 400-bar series with all default features enabled yields finite `todayZ` (regression for E1).
- SE-3 `splitPairSymbol` parity: `lib/pairSymbol` and `lib/maSlopeData` agree on `A/B`, `basket:x/Y`, and reject `A`, `A/A`.
- SE-4 RV verdict math: `computeRvVerdict` labels Attractive / Expensive / Neutral on constructed premium-vs-growth clouds; percentiles ∈ [0,100].
- SE-5 catalog: every signal id in `OPTIMIZER_ROUTE_BY_SIGNAL` exists in the catalog; every DeMark signal declares `requires.ohlc`; `val.ffo_yield_z` label mentions cheap.
- SE-6 catalog params: `slow_stoch` honours 20/80 and `dist_200ma` honours the period param (two runs differ).
- SE-7 `lib/pairSignalAnalyzer.analyzeTicker` on synthetic prices returns buckets for all 4 signal types.
- SE-8 `/api/*` 404 guard: `server/static.ts` and `server/vite.ts` register the JSON guard before the catch-all (source check).
- SE-9 `storage.ts` creates the `annotations` table (source check + in-memory sqlite round trip if `better-sqlite3` loads).

### Pages (`verify-screeners-pages.mjs`, puppeteer; `ONLY=HUB,STOCK,UNI,SCAN,SETUPS,PD,RANKER`)
- SP-1 Hub: `/screeners` empty state; toggle `universal` + `stock` → two sections in registry order; `/pd-screener` preselects the P/D section.
- SP-2 Stock Screener single: one RSI(14) < 70 condition → run → `text-match-count` > 0; `link-ticker-{t}` click → Charts shows that ticker.
- SP-3 Stock Screener RV filter: `btn-rv-filter-attractive` → run → rows have a non-"—" `rv-label-{t}`; count ≤ unfiltered count; no "RV filter failed".
- SP-4 Stock Screener pairs: run pairs screen → `text-pairs-count`; row click → `/pairs` with A/B loaded.
- SP-5 Stock Screener Pair Combo: mode button → pairs table renders (not blank); Run works.
- SP-6 Universal: run with default signals (basket scope, small) → results table rows; `uhs-chart-{key}` on a single row → Charts signals badge; pair mode chart button exists and lands on Charts with a RELVAL pane.
- SP-7 Scanner: run singles on a basket → `singles-row-*`; ticker cell → Charts; pairs tab → `pairs-row-*` → cell → Pairs.
- SP-8 Setups Screener: run (knn, N=10, 1M) on a basket → ≥1 `status=ok` row (E1 regression); row click → Similar Setups with the ticker filled (S3).
- SP-9 P/D Screener (hub section): run on a basket → verdict badges; row link → `/premium-discount` with the ticker.
- SP-10 Ridge Ranker: under-20 note visible when scope is small; run on the full universe produces weights.

### Hand-offs (`verify-screeners-handoffs.mjs`)
- SH-1 Fib pair row send → Charts RELVAL pane + `[ChartPane] Applied N srlevel seed(s)` on the anchor.
- SH-2 Pattern pair row → Charts with anchor A + trendline seeds; BASKET single row → Charts pending symbol.
- SH-3 Liquidity Capacity row → Charts ticker upper-cased; pair row → Pairs.
- SH-4 Unknown `/api/nope` → JSON 404 (dev + prod).

## 4. Phases

- Phase 0 (engines + mechanical fixes): S1–S5, S7–S19, E1, E2, E5, E6, E8, E9; probe file.
- Phase 1 (pages suite, dev verify server on :5199).
- Phase 2 (hand-offs suite, dev).
- Phase 3: commit, push (auto-deploy), `gh run watch`, bundle hash check, prod prefs snapshot → prod suites → prefs diff → memory note.

## 5. Scoreboard

| Suite | Dev | Prod |
|---|---|---|
| `verify-screeners-engines.mts` | 26/26 | n/a |
| `verify-screeners-pages.mjs` | 87/87 | 87/87 (bundle `index-BAvelmR-`) |
| `verify-screeners-handoffs.mjs` | 28/28 | 28/28 (SH-4 JSON 404 asserted on prod) |

Prod state (prefs/kv walls/workspaces/screener-presets/custom-charts/ranking-templates/baskets/annotations/overrides): snapshot before/after each prod run; must be byte-identical. 2026-09-28 prod run: identical EXCEPT one new `__autosave__` workspace row (1 KB of default Charts indicator styles) created by a fresh headless profile — `AutoSaveManager` POSTs a NEW row when its GET is blocked and no id is known; deleted via `/api/workspaces/22/delete`. Suites now navigate with `?kiosk=1`, which never mounts `AutoSaveManager`.
Throwaway baskets: created via `POST /api/baskets`, deleted via
`/api/baskets/<id>/delete` at the end of every run.
