# Screeners + Optimizers → one research hub: assessment and plan

Status: **Phases 0 + 1 implemented 2026-09-28 (see §9); Phases 2 / 2b next.** Written 2026-09-28 as a proposal. Inventory below was taken from the live source
(`pages/AllScreeners.tsx` 11 entries, `pages/AllOptimizers.tsx` 16 entries, every page read).

## 0 · The one rule

**Zero feature loss.** Every merge step in this plan mounts the *existing, unmodified* page
component (the same pattern the 2026-07-29 Sentiment / Setups / Event Lab shells used, see
`docs` history + memory `reit-viz-nav-consolidation`). No page internals are ported, no engine is
rewritten, every current route keeps working as an alias. The feature checklist in §6 is the
acceptance test: every line must still be reachable after each phase.

## 1 · What the two tabs actually contain

The user's three verbs are the right lens. Every page maps onto them:

- **SCREEN** — "which names meet this condition now" (universe / basket / pair fan-out, a "firing today" or "current signal" column).
- **OPTIMIZE** — "which config is best" (sweep / grid / shootout / walk-forward).
- **EVALUATE** — "how does this one config perform" (backtest of a fixed config, hit-rate table, equity curve).

| Page (hub key) | Route | Family | S | O | E | Scope | Engine → worker? |
|---|---|---|:-:|:-:|:-:|---|---|
| Universal Hit-Rate (`universal`) | `/universal-screener` | Cross-family catalog | ● | – | ● | universe / class / basket / global; derived pairs | `lib/universalSweep` (uses the optimizers' `EvaluatorPanel.buildBacktestResult`) → main thread |
| Scanner (`scanner`) | `/scanner` | Mean-reversion buckets | ● | – | ○ | workbook / basket / class; singles + pairs | in-page + `lib/pairSignalAnalyzer` → main |
| Stock Screener (`stock`) | `/screener` | Condition builder | ● | – | – | universe + basket scope + geo; single / pairs / pair-combo | `lib/indicators`, `lib/pairMath`, server `/api/pairs-screen` |
| Pair Screener (`pair`) | `/pair-screener` | Cointegration | ● | – | ● | universe / pair-combo; workbook / global | in-page ADF/OLS/half-life, real-P&L backtest gate |
| P/D Screener (`pd`) | `/pd-screener` | Valuation vs peers | ● | – | – | workbook / basket / class + peer dimension | `lib/fetchPeerRelative`, `lib/rvVerdict` |
| Setups Screener (`setups`) | `/setups-screener` | Analogs | ● | ○ (consensus ensemble) | ● | all / class / basket / global | `lib/similarSetupsAlgorithms` (shared with Similar Setups) |
| Pattern Screener (`pattern`) | `/pattern-screener` | Geometry | ● | – | – | single / universe / pair / pair-combo / basket, off-universe OK | `lib/computeAutoTrendlines` → `lib/detectChartPatterns` |
| Gap Fill (`gapfill`) | `/gap-fill` | Geometry | ● | – | – | universe + basket scope | in-page |
| Fibonacci (`fib`) | `/fib-analysis` | Geometry | ● | – | ● (level stats) | universe + basket scope; tickers / pairs | `lib/fibAnalysis` |
| Liquidity Capacity (`liqcap`) | `/liquidity-capacity` | Sizing | ● | – | – | workbook / global + basket scope; names / pairs | `lib/liquidityCapacity`, server `/api/liquidity/adv` |
| MA Slope (`maslope`) | `/ma-slope` | **Moving averages** | ● | ● (Deep Dive sweep, Shootout) | ● (event study, holdout) | universe / list / pairs / combos, hourly→monthly | `lib/maSlopeSweep`, `lib/eventStudy` → main |
| Z Optimizer (`z`) | `/z-optimizer` | Statistical transforms | – | ● | ● | single / universe / pair / pair-combo / basket | `lib/zscoreSweep` → worker |
| Pair Opt (`pair`) | `/pair-optimizer` | Pairs | – | ● | – | subsector scan / manual pair; basket scope | `lib/pairSweep` → worker |
| Momentum (`momentum`) | `/momentum` | Fundamental momentum | ○ (current signal col) | ● | ● | 5 modes | `lib/momentumSweep` → worker |
| RSI Regime (`rsi`) | `/rsi-regime` | **Oscillators** | ○ | ● | ● | 5 modes | `lib/rsiRegimeSweep` → worker |
| Combo Opt (`combo`) | `/combo-optimizer` | Trigger × filter | – | ● | ● | 5 modes | `lib/comboSweep` → worker |
| ROC Opt (`roc`) | `/roc-optimizer` | Oscillators | ○ | ● (+ grid ladder) | ● | 5 modes | `lib/rocSweep` → 2 workers |
| MA Cross (`macross`) | `/ma-crossover` | **Moving averages** | ○ | ● (+ Find Best Combo grid) | ● | 5 modes | `lib/maSweep` → 2 workers |
| Oscillators (`oscillators`) | `/oscillators` | Oscillators (Stoch / EWO) | ○ | ● | ● | 5 modes | `lib/oscillatorMath` → WorkerPool |
| Range Opt (`range`) | `/range-optimizer` | Conjunctive buckets | ○ (Now / Last Hit) | ● (walk-forward IS/OOS) | – | single / pool / pair / pair-combo / basket | `workers/rangeSearch` |
| HARSI Opt (`harsi`) | `/harsi-optimizer` | Oscillators | ○ | ● (grid sizes) | ● | 5 modes | `lib/harsi` → WorkerPool |
| SlowStoch Opt (`slowstoch`) | `/slow-stoch-optimizer` | Oscillators | ○ | ● (grid sizes) | ● | 5 modes | `lib/slowStochSweep` → worker |
| DualMA Opt (`dualma`) | `/dual-ma-optimizer` | **Moving averages** | – | ● (grid) | ● (trade-level backtest, Sharpe/MaxDD) | 5 modes | `lib/dualMaSweep` → worker |
| TVA Opt (`tva`) | `/tva-optimizer` | Oscillators (volume) | ○ | ● | ● | 5 modes | `lib/tvaSweep` → worker |
| PCA (`pca`) | `/pca` (also in Cross-Section nav) | Factor structure | – | ○ (analysis run) | – | universe + basket scope | `lib/pca` → main |
| Levels & Trendlines (`levels`) | `/levels` | Geometry | ● (crossing screener) | – | ○ (level stats) | universe / single / pair / pair-combo / basket | `components/SupportResistance`, `components/Trendlines` → main |
| Auto Trendline BT (`autotl`) | `/auto-trendline-backtest` | Geometry | ○ (last signal) | ○ (n-list sweep) | ● | single / pair / pair-combo / basket / universe | `lib/computeAutoTrendlines` → main |

● = full mode with its own UI · ○ = partial (a column or a light sweep) · – = absent.

**Reading the table:**
1. The Optimizers tab is not "optimize only": 13 of 16 already have an **Evaluate** tab, and 10 carry a
   **Current Signal** column, which is a screen in disguise. The Screeners tab is not "screen only":
   Universal, Setups, Pair Screener and Fib each embed an evaluate. **MA Slope already has all
   three verbs in one page** and is the working precedent for the target shape.
2. The confusing split is by *verb*, not by *signal*. "MA" lives in six places today: MA Cross
   (optimize/evaluate), DualMA (trade backtest), MA Slope (all three), Levels (MA-level crossings),
   Combo (MA triggers/filters), Universal (MA signals in the catalog). Oscillators are similar:
   RSI Regime, Oscillators (Stoch/EWO), Slow Stoch, HARSI, TVA, ROC, plus RSI conditions in the
   Stock Screener and RSI in Scanner.
3. Both hubs are already the same mechanism (multi-select → mount unmodified component in a
   collapsible section, state in `useWorkspaceState("all-screeners" | "all-optimizers")`). Merging
   the hubs is mechanically trivial; the value is in **regrouping by family with verb tabs**.

### Engine reality (why this must stay a nav/shell merge)

- Three independent MA engines with no shared kernel: `lib/maSweep` (MA Cross), `lib/dualMaSweep`
  (DualMA), `lib/maSlopeSweep` + `lib/findBestMA` (MA Slope). Three independent RSI implementations
  (`rsiRegimeSweep`, `oscillatorMath`, `comboSweep.computeRSI`).
- Ten optimizers share the scoring core `lib/forwardReturns` + `components/EvaluatorPanel`; DualMA,
  Range, Pair Opt, PCA, Levels, Auto TL do not.
- Two persistence mechanisms across the set (`useWorkspaceTab` vs `useWorkspaceState`), presets in
  `PresetBar kind=…` (13 optimizers) vs `PagePresets storageKey=…` (10 screeners); PCA, Levels,
  Auto TL have no preset bar; Universal has server-synced saved screens; Stock Screener has
  DB-backed `/api/screener-presets`.
- Hand-off protocols differ per page (trendline seeds, S/R seeds, gap zones, `pair-to-charts`,
  `pd-screener-handoff`, `optimizerRoute` drill-through from Universal rows, Command-Palette
  `PENDING_SCREEN_KEY`).

Porting internals into one mega-page would put all of that at parity risk for no user-visible
gain. The pages are 500–3,300 lines each and most are bundle reconstructions.

## 2 · Recommendation

**Yes, combine — as one "Research" hub grouped by signal family, with Screen / Optimize /
Evaluate as the tab vocabulary inside each family.** Keep every page component unchanged; the
merge is a registry + shells + aliases. Do it in three phases; stop after any of them and the app is
still coherent.

Proposed families (top level of the new hub):

| Family | Screen | Optimize | Evaluate |
|---|---|---|---|
| **Moving Averages** | MA Slope › Universe Scan; MA Cross / DualMA "current signal" | MA Cross; DualMA grid; MA Slope Deep Dive + Shootout | MA Cross Evaluate; DualMA trade backtest; MA Slope event study |
| **Oscillators** | current-signal columns (RSI Regime, Oscillators, Slow Stoch, HARSI, TVA, ROC); Scanner RSI/z buckets | RSI Regime; Oscillators (Stoch/EWO); Slow Stoch; HARSI; TVA; ROC (+grid) | each page's Evaluate tab |
| **Statistical & Cross-sectional** | Z / Momentum current signal; Range "Now" | Z Optimizer; Momentum; Combo; Range (walk-forward); PCA | Z / Momentum / Combo Evaluate |
| **Pairs** | Pair Screener; Scanner › Pairs; Stock Screener › pairs modes | Pair Opt | Pair Screener BT gate; PairBacktestModal (already reachable from Pairs) |
| **Geometry** | Pattern; Gap Fill; Fib; Levels crossing screener | Auto TL BT n-list sweep | Auto TL BT; Fib level stats; Levels level stats |
| **Fundamental & Valuation** | Stock Screener; P/D Screener; Universal Hit-Rate (firing) | – | Universal library (hit-rate table) |
| **Analogs** | Setups Screener | consensus ensemble | analog forward stats (→ Similar Setups) |
| **Liquidity** | Liquidity Capacity | – | – |

Cells are the *existing pages* (or an existing tab inside one). Nothing new is built for a cell to
exist; a family's verb tab simply lists which pages provide that verb and mounts them.

## 3 · Phases

### Phase 0 — registry only (no visible change, ~1 file)

- Create `lib/researchRegistry.ts`: one entry per page `{ key, label, route, family, verbs:
  {screen, optimize, evaluate}, Component (lazy), scopes, presetKind|presetStorageKey,
  workspaceKey, handoffs }` — the union of the two hub registries plus the metadata in the table
  above. Both existing hubs read from it (their local `REGISTRY` arrays become filtered views:
  `kind === "screener"` / `"optimizer"`), so nothing changes for the user.
- Verify: `verify-screeners-pages.mjs` (HUB group) + a new `verify-research-registry.mts` node
  probe: 27 entries, unique keys, unique routes, every route resolves to a `<Route>` in App.tsx,
  every `Component` import path exists.

### Phase 1 — one hub, two entrances (nav + hub, no page edits)

- New `pages/Research.tsx` (or rename `AllScreeners`): the same multi-select hub, but the picker
  is grouped by **family** and has a **verb filter** chip row (Screen / Optimize / Evaluate / All).
  Each mounted section shows its family and verb badges. Multi-select persists in
  `useWorkspaceState("research")`; on first load it migrates the union of `all-screeners` +
  `all-optimizers` selections so nobody loses their open set.
- "Run selected" keeps working: all 16 optimizers already implement `useOptimizerRunAll`; the
  screeners keep their own Run buttons (as today).
- Nav: replace the two top-nav buttons with **one** `Research` button. Keep `/screeners` and
  `/optimizers` as routes that open the hub with the verb filter preset (`initialVerb:"screen"` /
  `"optimize"`), so bookmarks, `/pd-screener`, the Command Palette `PENDING_SCREEN_KEY` flow and
  the Universal `optimizerRoute` drill-through all keep working unchanged. Optionally keep the two
  nav labels as *sub-buttons* for a release if muscle memory matters — decide in review.
- Every direct route (`/ma-crossover`, `/pattern-screener`, …) stays exactly as it is.
- Testids: keep `nav-screeners` / `nav-optimizers` as aliases on the new button for one release
  (probe suites `verify-screeners-*`, `verify-op-*`, `verify-detect-pages.mjs` click them); add
  `nav-research`, `research-family-<f>`, `research-verb-<v>`, `research-section-<key>`.
- Verify: run the existing screeners + optimizer + detect page suites unchanged (they navigate by
  route, so they must pass as-is), plus a new `verify-research-hub.mjs`: every one of the 27 keys
  mounts from the picker, family/verb filters produce the expected subset, migration of an old
  `all-screeners`/`all-optimizers` workspace selection, `/screeners` and `/optimizers` preselect
  the verb, `/pd-screener` still preselects P/D.

### Phase 2 — family shells for the three crowded families (page edits = zero)

Only where a family has ≥3 pages sharing a verb: **Moving Averages**, **Oscillators**, **Pairs**.

- `pages/families/MovingAverages.tsx` etc.: a shell with **Screen / Optimize / Evaluate** tabs;
  each tab renders the family's pages for that verb as collapsible sections (same section chrome
  as the hub). Pages mount unchanged; where a page has its own Optimize/Evaluate switch
  (`activeTab` / `view` / `viewMode`), the shell passes an `initialView` prop *only if* the page
  already accepts one — otherwise the page opens on its own default and the user clicks its tab.
  No page is forced to accept new props in this phase.
- Include the render-time prop-sync block from `Sentiment.tsx` (alias-route stale-family bug,
  4c0956f) in every shell.
- Alias routes: `/research/ma`, `/research/oscillators`, `/research/pairs` (+ `?verb=`). The
  hub's family header links to the shell.
- Cross-page glue that is cheap and safe: a **"Send config to Evaluate"** button in MA Slope's
  Deep Dive that opens MA Cross Evaluate with the same MA type/period (both already read
  `MA_TYPES` and the same period list), and the mirror from MA Cross to MA Slope Deep Dive.
  These are new links, not engine changes.
- Verify: `verify-research-families.mjs` — each shell mounts its pages, verb tabs show the right
  subset, alias routes land, the two MA send-config links carry type + period, and the full
  existing optimizer suites (`verify-op-*`) still pass against the shells' routes.

### Phase 3 — optional engine convergence (the only phase that touches compute)

Decide per item; none is required for the merge.

1. **MA kernel**: make `lib/maSweep`, `lib/dualMaSweep` and `lib/maSlopeSweep` consume one MA
   series function (`lib/maEngine.computeMaByType`, which P0-4 already proved bit-identical to the
   chart's SMA) — a refactor with a parity probe (`verify-detect-engines.mts` style: same inputs,
   identical series before/after).
2. **RSI kernel**: same for the three RSI implementations.
3. **Give screen-only pages an Evaluate**: Pattern Screener, Gap Fill and Levels could reuse
   `components/EvaluatorPanel.buildBacktestResult` on their hit dates (Universal already does this
   for its catalog). This is new functionality, not a merge.
4. **Preset unification**: PCA / Levels / Auto TL get a `PresetBar kind` so every research page has
   named presets. Additive.

## 4 · What is deliberately NOT in the plan

- No porting of page internals into a shared "super optimizer". The three MA engines have
  different question shapes (crossover forward-returns vs trade-level equity vs slope inflection
  event study); unifying their UIs would lose columns (Sharpe/MaxDD/vsBH, Shootout, Lift, OOS…).
- No removal of any route, testid, preset store, workspace key, hand-off key or CSV export.
- No change to `AllOptimizers`' "Run selected" fan-out semantics.

## 5 · Risks and how each is closed

| Risk | Closure |
|---|---|
| Users lose their open hub selection | Phase 1 migration reads both old workspace keys once |
| Probe suites click `nav-screeners`/`nav-optimizers` | keep as alias testids one release; grep the suites before removing |
| Universal rows deep-link to `/z-optimizer` etc. | direct routes untouched |
| Command Palette saved-screen apply | `/universal-screener` route untouched; hub preselect path also drains `PENDING_SCREEN_KEY` |
| Oscillators has no `useWorkspaceTab` (results in plain state) | unchanged in phases 0–2; note for phase 3 |
| Duplicate PresetBar in HARSI / SlowStoch | cosmetic; fix only if touched |
| Mode/tab vocabulary differs per page (`mode`/`runMode`/`scopeMode`, `activeTab`/`view`/`viewMode`) | shells never drive page internals; verb tabs are a listing, not a remote control |
| Alias-route stale-family bug | copy the prop-sync block from `Sentiment.tsx` into every shell |
| Prod verification | after each phase: run the touched suites on the 5199 proxy, then on prod with prefs/baskets diffed before/after (existing recipe) |

## 6 · No-feature-loss checklist (acceptance)

Every line must be reachable after each phase (route or hub section), with its unique feature intact:

- Universal: firing/library views, refresh-firing, saved screens (server), scope-mismatch banner, per-row horizons sub-table, chips, optimizer drill-through
- Scanner: singles/pairs, quality score, half-life, expected 20d/price, leg-implied prices, drill-down modals, presets
- Stock Screener: condition builder (metric/correlation/derived), lookback match dates, RV verdict filter, two CSVs, DB presets, pairs + pair-combo modes
- Pair Screener: OLS/ratio model, BT rolling/insample, min win-rate, stability shield, CSV, workspace-persisted results
- P/D Screener: 12×8 metric pickers, sigma factor, verdict badges, rationale column, peer-dimension split, hand-off to /premium-discount
- Setups Screener: consensus mode + columns, per-algo params, exclusion window, L/S edge columns, status column
- Pattern Screener: 18 pattern checkboxes + channels, latest/all, all five scopes, geometry seeds to Charts
- Gap Fill: gap-zone seeds, multi-select send, skipped list, CSV
- Fib: pair detail overlay, ladder expander, level stats + composite, multi-select send, CSV
- Liquidity: editable tier ladder, AUM chips, exit sizing, grouped table, two CSVs, pairs view
- MA Slope: hourly, detector knobs, Shootout, holdout column, conditioners, path chart/histogram/event log, send to charts
- Z: 11 transforms incl. frac-diff `d`, window×ticker heatmap, CSV · Pair Opt: ADF/Hurst/half-life, CSV · Momentum: signal modes incl. Revision, best category, two CSVs · RSI Regime: zone/transition + eval signal mode, recompute rank · Combo: trigger/filter catalog, Lift, HC panel · ROC: sweep + grid result sets, grid ladder + confirm, return basis · MA Cross: 5 families, return basis, Find Best Combo grid, two CSVs · Oscillators: Stoch/EWO family, signal mode, EWO raw/pct, pair detail overlay · Range: indicator builder + modal, walk-forward OOS columns, t-stat, pool CSV tickers column · HARSI: grid sizes, CSV, last-updated · SlowStoch: grid sizes, cancel, CSV · DualMA: trade backtest tiles/table, allow-short, equity chart, top-K by Sharpe · TVA: skipped entries, no-volume fallback · PCA: 4 modes, scatter, scree, loadings, factor pane, residual half-life · Levels: 6 method toggles, ~20 knobs, crossing screener, adj→raw send, seeds + toast · Auto TL BT: n-list sweep, skipped badge, last-run stamp, send to charts, CSV
- Hub: multi-select, collapsible sections, "Run selected" for optimizers, `/pd-screener` preselect

## 7 · Open decisions for review

1. Hub name: **Research** (proposed) vs keeping "Screeners" as the single label.
2. One nav button or one button plus the two old labels as sub-entries for a release.
3. Whether Phase 2 shells are wanted at all, or Phase 1's family grouping + verb chips is enough.
4. Which Phase 3 items, if any.

## 9 · Status

| Phase | Local | Prod | Commit | Notes |
|---|---|---|---|---|
| 0 · Registry | ✅ 31/31 `verify-research-registry.mts` | n/a | d017e03 | `lib/researchRegistry.ts`: 27 entries, 8 families, verb levels, legacy hub + key migration (`pair` → `pair` screener / `pairopt` optimizer) |
| 1 · Research hub + nav + aliases + persistence | ✅ hub 35/35 `verify-research-hub.mjs`; persistence 17/17 `verify-research-persistence.mjs` (Scanner 98 rows, P/D 99, Setups 9, Universal 16 from the IndexedDB library, MA Slope 2 + 216 deep-dive, Oscillators 1 — all identical after reload); regressions: screeners HUB 6/6, detect P 39/39, detect M 20/22 (the 2 = M-6 preset persistence, dev-container only, prod-verified earlier) | ✅ deploy run 36477064428 green, bundle → `index-B5UQTMpa`; hub 35/35, persistence 17/17 (Scanner 75, P/D 75, Setups 9, Universal 20, MA Slope 2+216, Oscillators 1); prefs byte-identical, probe basket deleted, user baskets untouched | (this commit) | `pages/Research.tsx` replaces AllScreeners + AllOptimizers (files deleted); one `Research` nav button; `/screeners` → verb Screen, `/optimizers` → verb Optimize, `/pd-screener` → P/D preselected, legacy page/section/toggle testids kept; collapsed sections stay mounted (`hidden`); old hub selections migrate once; scroll restore; `lib/researchReturn` marker → Charts "← Back to Research" chip (read in a mount effect, not the state initializer — on hash nav Charts renders before the hub's unmount cleanup writes the marker). Tier-C results now persist: Scanner / P/D / Setups (`useWorkspaceState` resultFields, NaN revived from null), Universal (current-scope IndexedDB library restored on mount), MA Slope scan / deep-dive / shootout + Oscillators `results` + Pattern `rows` (`useRunResultsState`, budgeted slims for MA Slope's event studies). Decisions taken: hub named Research; single nav button; Phase 3 not started. |
| 2 · Family links (shells folded into the hub) | ✅ hub suite 32/35 locally (the 3 = `/data/global-universe.json` 404 in the local data copy); registry 31/31; `scratchpad families-test`: `/research/ma` → MA filter + "open all 3" mounts MA Cross, DualMA, MA Slope; `/research/oscillators/optimize` → family + verb; MA Slope Deep Dive row 7 (PLD FRAMA 125 L3) → MA Cross Evaluate auto-runs FRAMA(100→125) Slope [long], 42 signals; back → Deep Dive re-runs with FRAMA 125 selected | see commit | (this commit) | Decision: no separate `pages/families/*` shells — the hub already groups by family with verb filters, so a shell would duplicate it. Instead: routes `/research/<family>[/<verb>]` (verb as a PATH segment: the hash router keeps `?query` inside the path), family labels in the picker are links, "open all N" on the filtered family row. MA glue in `lib/maHandoff.ts` (one-shot apply slot from lib/alerts): Deep Dive **Evaluate in MA Cross** (`dd-send-macross`; ticker/pair, MA type, period, slope lookback, side, freq; MA Cross Slope/Curvature + close input, auto-Evaluate) and MA Cross **Deep-dive in MA Slope** (`ma-send-maslope`; disabled with a reason for basket mode, non-close input, on-daily freqs, non-single-MA signal types). The prefilled config is added to the deep-dive grid for that run if absent. Not carried: MA Slope's hysteresis gate (MA Cross scores a plain slope flip — said in the tooltip). |
| 3 · Engine convergence (items 1–2) | ✅ parity: MA — lib/maSweep.computeMA vs lib/maEngine.computeMaByType identical (≤1e-12, same warm-up) for all 12 types × periods 5/20/50/200 (lib/movingAverages already delegates to maEngine) → no refactor (differing FRAMA/T3/ALMA option plumbing = risk without gain). RSI — 8 implementations identical to the chart's Wilder RSI (periods 2/14/30, flat stretches) → rsiRegimeSweep, rangeEngine, scannerEngine, pairSignalAnalyzer, ChartsSimilarSetupsPanel now call `lib/rsi.wilderRSI`; comboSweep.computeRSI14 left as is (identical except 50 vs 100 on a 14-bar dead-flat window); mtfConditions already uses lib/indicators. FIX: EvaluatorPanel's Hit Conditions "RSI(14)" was a plain average of the last 14 changes (mean 6 / max 66 points off Wilder; 7% of bars disagree on <30) → Wilder, cached per series. verify-op-pages 53/53. | | | (this commit) | Item 4 DONE (next commit): PagePresets on PCA (`pca-presets`, settings via serializePca), Levels & Trendlines (`levels-presets`, the results-stripped workspace snapshot) and Auto Trendline BT (`atl-presets`); every research page now has named presets. Item 3 DONE as links (next commit): Universal's catalog already backtests these events walk-forward (event.gap_reversion = Gap Fill's gap definition; tech.trendline_break / tech.sr_break = Levels' key lines; tech.pattern_breakout = a DIFFERENT 18-pattern detector than Pattern Screener's computeAutoTrendlines), so each page gets **Backtest in Universal** (`gapfill-` / `levels-` / `pattern-backtest-universal`, components/BacktestInUniversalButton + lib/universalHandoff): sets Universal's enabled signals (+ their families), keeps its universe, no auto-run; chip `uhs-handoff-chip` with undo. |
| 2b · Research ↔ Charts bridge | ✅ `verify-research-bridge.mjs` 33/33 (B-1 planted drain: 4 descriptors → SMA/EMA lines + RSI + Slow Stoch panes, slot cleared, chip; B-2 MA Cross row Plot → MA lines, chip returns to /ma-crossover, Screen panel + firing filter; B-3 RSI → `rsi 14` pane; B-4 Slow Stoch → `slowstoch` pane; B-5 MA Slope deep dive → MA + maslope pane + 142 signal dates; B-6 Z → `zscore` pane); regressions `verify-op-pages.mjs` 53/53 | ✅ deploy run 36482299033 green, bundle → `index-BibT0k8v`; bridge 33/33 on prod (MA Cross KAMA 20 + EMA 200, RSI 14, Slow Stoch 5/5/5, Z window 504, MA Slope FRAMA 100 + maslope); prefs byte-identical, baskets untouched | cb6bb50 | `lib/chartIndicatorHandoff.ts` (protocol `reit-viz:chart-indicators:<TICKER>`, `sendConfigToCharts`, `toChartMaType`) + ChartArea drain (applies MA lines via `setMaLines`, built-in/registry panes via `setInstances`, toast `research-indicators-toast`, log `[ChartArea] Applied N research indicator(s)`); `lib/researchReturn` now carries the originating route so "← Back to Research" returns to the page the Plot came from. **Plot** (`plot-on-charts-row-<T>`, `plot-on-charts-eval`) + **Screen this config** (`screen-config-row-<T>`, firing filter `eval-firing-filter`) on all 13 optimizers + MA Slope: MA Cross (fast/slow MA lines per family; Screen = per-config current signals already on the rows, panel `ma-screen-panel`), DualMA (bias/trigger MA lines + eval entries; Screen = trade backtest per ticker over the scope), MA Slope (MA + `maslope` pane + inflection dates; Screen = fixed-config universe scan), RSI Regime (`rsi` pane), Oscillators (Stoch pane; EWO signals only), Slow Stoch (`slowstoch` pane; true grid-of-one), ROC (`roc` panes + persisted signal dates), HARSI / TVA (signals only — no chart renderer), Z (transform → registry id with window, "(on close)"), Momentum (`roc` lookback; revision = signals only), Combo (trigger/filter MAs, rsi, roc, maslope + in-memory entries), Range (band parts → indicators; firing filter on band tables, no Screen). Caveats: RSI Regime / TVA Screen constrain the sweep to the config's mode/type (engines take no config list) while the firing chip reflects the exact config; oscillator firing data is in-memory (recomputed by Screen), ROC's persists. |

## 8 · Persistence and round-trip requirements (added 2026-09-28, from user review)

Three hard requirements for the combined tab, and what the code does today.

### 8.1 Results must survive mode switches, tab switches, refresh and the Charts round-trip

Current behaviour (verified in source):

| Tier | Where results live | Survives hub section switch / collapse | Page refresh | Charts jump + back | Pages |
|---|---|---|---|---|---|
| A | `localStorage` (`lib/runResultsState`, `usePersistedState`) | yes | yes | yes | Z, Pair Opt (snapshot), Momentum, RSI Regime, Combo, ROC (+grid), MA Cross (+grid), HARSI, SlowStoch, DualMA, TVA, Range (`range:result`), PCA (`pca.result`), Auto TL BT (`auto-trendline-bt:rows`); every optimizer's `*:evalResult` |
| B | `sessionStorage` workspace slot (`useWorkspaceState` / `useWorkspaceTab`, saved on unmount) | yes | yes, same browser tab only | yes, same tab | Stock Screener (`results` + `pairsResults`), Pair Screener (`allResults`), Gap Fill (`rows` + `skipped`), Fib (`rows` + `skipped`), Levels (`rows`, `detRows`, `skipped`), Liquidity (config; ADV server-cached) |
| **C** | **plain `useState`, lost on unmount** | **no** | **no** | **no** | **Scanner** (`singleResults` / `pairResults`), **P/D Screener**, **Setups Screener**, **Pattern Screener** (`rows`), **MA Slope** (`scanRows`, deep-dive, shootout), **Oscillators** (`results`; only `evalResult` persists), **Universal** (`rows`; the sweep *library* is cached in IndexedDB by scope hash so a re-run is cheap, but the table empties) |

Two mechanics make tier C bite harder than it looks:

- The hubs **unmount a section when it is collapsed** (`AllScreeners.tsx:142`, `{!isCollapsed && ...}`) and when it is deselected. So "switching modes" inside the hub today means losing tier-C results.
- `navigateToTicker` (used by most row-to-Charts links) sets `?ticker=` and assigns `location.href`, a **full reload**. Tier A/B survive it; tier C does not. `navigateToPairs` and the pattern/fib/gap seed hand-offs are hash-only navigations, but the hub page still unmounts.

Required changes (all additive, no engine changes):

1. **Tier C becomes tier A or B.** Each tier-C page gets its results into the store that matches its size: `useRunResultsState` (localStorage, slimmed on persist) for MA Slope scan/deep-dive/shootout, Oscillators `results`, Pattern `rows`; `useWorkspaceState` `resultFields` for Scanner, P/D, Setups (small tables); Universal restores `rows` from the IndexedDB library on mount when the scope hash matches (the cache exists, only the mount-time read is missing). Every page keeps its own Run/Clear semantics.
2. **Hub sections stay mounted when collapsed** (`hidden` instead of conditional render; the 860 px box already bounds them). Deselecting still unmounts, since that is the user's explicit "close".
3. **A mode switch inside a family shell is a tab, not a remount**: Screen / Optimize / Evaluate tabs keep all three subtrees mounted (`hidden`), so a screen run and an optimize run coexist. Where a page owns both verbs internally (`activeTab` / `view`), that is already how it works: optimizer results and the eval result are separate persisted values.
4. **Return path**: after a Charts jump, the browser Back button or the Research nav button restores the hub from the workspace slot (selected sections and collapsed state already persist). Add scroll-position restore for the hub (`sessionStorage`) and a **"Back to Research"** chip on Charts whenever the arrival came from a research hand-off (hand-offs already carry a `source` tag).

Acceptance probe (`verify-research-persistence.mjs`): for every one of the 27 pages, run, read the row count, collapse the section, expand, same count; reload, same count; click a row's Charts link, land, Back, same count; open a second family tab and return, same count.

### 8.2 Optimizer to Screener: "optimize MA crossover, then screen for it"

Today this direction does not exist. Ten optimizers show a **Current Signal** column (what each ticker's *own best* config fires now), and Universal deep-links *into* optimizers (`optimizerRoute`), but nothing takes **one chosen config** and asks "which names fire it today across the universe".

The building block is already there: every optimizer's **Evaluate** tab runs one fixed config on the chosen scope, and scope includes universe / basket / pair-combo. A screen is that run filtered to "fires now".

Required changes:

1. **"Screen this config" action on optimizer result rows** (MA Cross, DualMA, RSI Regime, Oscillators, Slow Stoch, HARSI, TVA, ROC, Momentum, Z, Combo): copies the row's config into the page's Evaluate state, switches scope to the current universe/basket, runs, and shows a **Firing now** filter (new toggle on Evaluate results: all / fires today / fired within N bars). Persisted like any eval result (`*:evalResult`, tier A). In the family shell the same action opens the family's **Screen** tab with the config pre-filled.
2. **Config hand-off into the general screeners where a matching condition exists**: MA Cross to Stock Screener condition "SMA(fast) crosses above SMA(slow) within N bars" (the condition builder already has SMA/EMA/HMA/RSI/ROC/MACD/BB/ATR/Stoch sources); RSI Regime / Slow Stoch to RSI/Stoch threshold conditions. Uses `sessionStorage` (same pattern as the Command Palette `PENDING_SCREEN_KEY`) and the Stock Screener's existing preset-apply path. Only for signal kinds the condition builder can express; the rest use item 1.
3. **Screener to Optimizer** (already exists for Universal) is extended to MA Slope (Deep Dive config to MA Cross Optimize/Evaluate) and Stock Screener MA conditions to MA Cross.

### 8.3 Plot on Charts, then come back

What can be pushed to Charts today, all of it retained on the chart ("persistent retained" stores) and all of it surviving the round trip:

| From | What lands on Charts | Mechanism |
|---|---|---|
| Pattern Screener, Levels, Auto TL BT | trendlines / pattern geometry | `reit-viz-trendline-seeds-v1` + `-persistent-v1` |
| Levels, Fib, Gap Fill | S/R levels, fib levels, gap zones | `reit-viz-srlevel-seeds-v1` + `-persistent-v1` |
| Universal, MA Slope | signal dates as vertical lines | `chartBridge.emitChartSignals` (sessionStorage per ticker) |
| Universal, MA Slope, Fib (pairs) | pair ratio pane | `reit-viz:pair-to-charts` |
| Scanner, Stock Screener, Pair Screener, Liquidity | ticker only | `navigateToTicker` / `navigateToPairs` |

**Gaps:** none of the 13 worker optimizers has any hand-off to Charts, and **no hand-off anywhere carries an indicator configuration** (MA type/period, RSI length, Stoch params, EWO, HARSI, TVA, Z-window). Charts *can* show all of these (registry-driven `IndicatorsPanel`, per-instance MA lines via `lib/indicatorInstances` / `setMaLines`), but only when the user adds them by hand.

Required changes:

1. **Indicator hand-off protocol** `reit-viz:chart-indicators:<TICKER>` (sessionStorage, drained by ChartPane on mount, same shape as the seed stores): a list of `{ indicatorKey, params, pane: "price" | "own", label, source }`. ChartPane applies it through the existing instance API (`setInstances` / `setMaLines`), so an MA 50/200 crossover config becomes two MA lines on the price pane, an RSI Regime config becomes an RSI pane with zone bands, and a Stoch/EWO/HARSI/TVA/Z config becomes its pane, using the descriptors the Charts registry already renders. Tagged `source: "research:<page>"` so the "Back to Research" chip and a later "clear research overlays" action know what to remove.
2. **"Plot on Charts" on every optimizer result row and every Evaluate result** (13 optimizers), combining item 1 with `emitChartSignals` for the config's signal dates (the eval result already has them) so the chart shows the indicator *and* the entries. Row scope: single ticker, pair (via `pair-to-charts`), or basket constituent.
3. **MA Slope** gains the same indicator hand-off (today it sends only signal dates), and **Levels' MA-level method** sends its MA lines with the levels.
4. Charts-side **"Research overlays" section** in the Layout panel listing what arrived from research (source, page, config) with per-item remove; the seed stores get the same listing (today they are cleared only through "Clear Seeds").

Round trip: the hand-off never clears research results (they are tier A/B after 8.1), Charts retains overlays in its persistent stores, Back returns to the hub with sections and results intact. Acceptance: `verify-research-charts-roundtrip.mjs`. From MA Cross, DualMA, RSI Regime, Oscillators, Pattern, Levels, Fib and Gap Fill: Plot, Charts shows the expected series titles / seed counts (read via `window.__chartsPanes`), Back, hub rows unchanged, return to Charts, overlays still present.

### 8.4 Where this slots into the phases

- 8.1 items 1 and 2 go into **Phase 1** (prerequisites for a merged hub to feel safe); item 3 is part of the Phase 2 shells; item 4 with Phase 1.
- 8.2 item 1 and 8.3 items 1 and 2 form a **new Phase 2b, "research to charts bridge"**: page-additive (a button plus a protocol), one probe each. 8.2 items 2 and 3 and 8.3 items 3 and 4 follow as Phase 2c.
