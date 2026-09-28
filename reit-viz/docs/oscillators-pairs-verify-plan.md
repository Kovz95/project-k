# Oscillators + Pairs: verification plan

Second audit in the series (first: `docs/technical-detection-verify-plan.md`, same
method, same harness rules). Scope = every **oscillator** feature (compute → sub-pane /
band rendering → optimizer pages → screener signals → chart hand-offs) and every
**pairs** feature (ratio/spread engines → /pairs, /pair-ratios, /pair-screener,
/pair-optimizer, /pair-rank → pair modes inside other pages → hand-offs to Charts).

Date: 2026-09-28 · Status: **ALL PHASES DONE — deployed and prod-verified the same day**
(ea85a7f → 0f687f3 → 65295ff → 29d6d70 → 3bef91a → ae84d8e; bundle `index-Bblicd1L`).
26 ledger items: 18 fixed (O1–O6, O11, O12, P1, P3–P7, P10, P12–P14), 8 measured/documented
(O7–O10, P2, P8, P9, P11). Suites — engines 19/19 + Pair Rank goldens; charts 52/52 prod;
oscillator pages 53/53 prod; pairs pages 39/40 + 3/3 prod; hand-offs all sections green on
prod; prefs unchanged. Inventory from three parallel code sweeps; §2 is the defect ledger
(O = oscillators, P = pairs); §4 the checks; §5 the scoreboard.

Harness rules are unchanged from the first plan (§0/§3 there): network-level write
blocking, no request interception on worker pages, `window.__chartsPanes` for series,
canvas ink for markers/primitives, hover the pane before batched updates, throwaway
baskets only via `/api/baskets` and deleted afterwards, prod prefs snapshot before/after.

---

## 1 · Inventory (condensed — file:line pointers)

### 1.1 Oscillators

| Layer | What | Where |
|---|---|---|
| Engines | RSI/MACD/ATR/ROC/Stoch/OBV/ADX/CCI/Williams %R/Aroon/SlowStoch/autocorr on `DataPoint[]` | `lib/indicators.ts` (`computeRSI :123`, `computeMACD :94`, `computeStochastic :500`, `computeSlowStochastic :1010`, `computeCCI :692`, `computeWilliamsR :737`) |
| | DeMarker/TD REI/choppiness/VHF/vortex/TTM/%B/bandwidth/… | `lib/quantIndicators.ts` (`computeDeMarker :949`, `computeTDREI :975`) |
| | Oscillators-page kernel (stoch + EWO, arity-overloaded via `arguments`) | `lib/oscillatorMath.ts` (`_detectStochSignals :182`, `computeForwardProfileOsc :364`, `summarizeSignalsOsc :431`) |
| | HARSI, TVA, ROC signal families | `lib/harsi.ts :228`, `lib/tva.ts :92`, `lib/rocSignalDetect.ts :86/:229` |
| | Sweep kernels + workers | `lib/rsiRegimeSweep.ts`, `slowStochSweep.ts`, `rocSweep.ts`, `tvaSweep.ts`, `momentumSweep.ts`, `comboSweep.ts`; `workers/{oscillatorOptimizer,rsiRegimeSweep,slowStochOptimizer,harsiOptimizer,rocSweep,tvaSweep,momentumSweep,rangeSearch,comboSweep}.worker.ts` |
| Registry | category "Oscillators" = `cci :264`, `williamsr :290`, `slowstoch :315`, `madist :348`; oscillator-natured but filed "Trend": `demarker :1690`, `tdrei :1706`, `adx`, `aroon`, `choppiness`, `vhf`, `vortex`, `ttmsqueeze` | `lib/indicatorRegistry.ts` |
| Charts | built-in sub-panes rsi/macd/ha/atr/roc/stochastic/obv (`ChartPane.tsx` `SubIndicatorChart :583`, RSI `:824` refs 70/30, MACD `:874`, Stoch `:1029` refs 80/20, registry branch `:1103-1175`), sub-pane order/hide (`subPaneDescs :4959`), testids `sub-indicator-<key>[-resize|-up|-down|-maximize|-hide|-close]` | |
| Panel | "Oscillators" section = RSI/MACD/Stochastic/ROC `BuiltinInstanceSection`s (`IndicatorsPanel.tsx:1589-1637`); instance testids `inst-param-<key>-<i>-<param>`, `inst-freq-`, `inst-pane-`, `inst-add-<key>`, `inst-preset-<key>-<v>`, `toggle-<key>` | |
| Band hosts | RSI/MACD/ROC/Stoch as bottom price-scale bands | `lib/bandIndicators.ts :136/:185/:381/:423` (Macro, MacroRegime, Levels, Attribution, PD-subplots) |
| Pages | `/oscillators` (stoch + EWO evaluate/optimize, pair overlay `osc-pair-chart` → `PairSeriesDetailOverlay`), `/rsi-regime`, `/slow-stoch-optimizer`, `/harsi-optimizer`, `/roc-optimizer`, `/tva-optimizer`, `/momentum`, `/range-optimizer`, `/combo-optimizer` (routes `App.tsx:774-784`) | testid scheme `{p}-view-optimize/evaluate`, `{p}-eval-run`, `{p}-basket-mode`, `optimizer-mode-<m>`; Oscillators `osc-eval-note`, `osc-pair-chart` |
| Signals | `tech.rsi_extreme :626`, `tech.slow_stoch :723`, `tech.macd_cross :768`, `tech.williams_r :833`, `tech.roc_pctile :705`, `tech.demarker_extreme :587`, `tech.rei_extreme :605`, `pair.ratio_rsi :1348` (`lib/universalSignalCatalog.ts`); MTF families rsi/macd/stoch/cci/willr with hard-coded periods (`lib/mtfConditions.ts :297-390`) | |
| Hand-offs | none of the nine optimizer pages emit chart signals; only UniversalScreener/MTF/MaSlope/StudyFamily write `reit-viz:chart-signals:<T>` (`lib/chartBridge.ts :31/:52`) | |

### 1.2 Pairs

| Layer | What | Where |
|---|---|---|
| Ratio engines (five + one rule) | **A** `getYahooPairsRatio` (A/B on global axis, close-only Yahoo fallback) `lib/yahooPairsRatio.ts:107`; **B** `getPairsData` (ratio/logRatio/spread/z/corr/OLS/beta/coint bundle) `lib/dataService.ts:1180`; **C** `pairMath` (`alignSeries :12` drops ≤0 values) `lib/pairMath.ts`; **D** ratio OHLC `lib/mtfData.ts:157/:219` duplicated in `lib/maSlopeData.ts:92`; **E** `pairValuation.ratioSeries :36` (allows negatives); Charts rule `pairCombineMode` (`Dashboard.tsx:410`: yield/growth/… metrics → A−B spread) | |
| Cointegration | server `engleGranger` `server/cointegration.ts:99` (ADF with lags, OU half-life, aggregated-variance Hurst); client duplicates `PairsScreener.tsx:68` (no lags, step p-values, half-life `−ln2/ln(1+β)`), `lib/pairSweep.ts:75` (third ADF, R/S Hurst), `dataService.ts ~1353` | |
| Pages | `/pairs` (`Pairs.tsx`, `MiniChart :2160` full indicator parity, 15 chart defs, `usePairChartSync :132`), `/pair-ratios` (`computePairRatios :118` log-space z, `PairDetailCharts :347` + `PairSeriesDetailOverlay :243` used on 12 surfaces), `/pair-screener` (client ADF + backtest), `/pair-optimizer` (`lib/pairSweep.ts:138` + worker), `/pair-rank` (`lib/pairRank.ts` kernel, golden test `scripts/test-pair-rank.ts`), Sentiment › Pair Gaps | routes `App.tsx:726-773` |
| Pair modes | SimilarSetups, DividendSpread, ValuationRerate, Heatmap matrix, Distributions, Ranking, FibScreener, MaSlope, MTFSetups, AutoTrendlineBacktest, PatternScreener, Levels, Correlation dislocation, Scanner, LiquidityCapacity, PremiumDiscount | `usePairComboPicker` on 18 pages (`lib/usePairComboPicker.tsx`) |
| Hand-offs | `reit-viz:pair-to-charts` `{tickerA,tickerB,metric}` (writers PairRatios `:670`, MaSlope `:463`, MTFSetups `:492`; drain `Dashboard.tsx:1899` → `loadPairRatio :1577` one RELVAL pane); `reit-viz:pair-remap-to-charts` `"A/B"` (writers Pairs `:4222`, Correlation `:5192`, PremiumDiscount `:2090`; drain `:1920` → `remapLayoutToTicker`); `navigateToPairs` (14 call sites; `lib/navigateToPairs.ts:66`); signals keyed to leg A | |
| Server | `POST /api/pairs-screen` (Screener/UniversalScreener), `GET /api/pairs` (**no client caller**), `/api/yahoo-prices/:t`, `/api/yahoo-prices/closes` (LiquidityCapacity only) | `server/routes.ts:1013/1112/5185/5203` |

---

## 2 · Defect ledger (found by reading; status updated as phases run)

| ID | Where | What | Status |
|---|---|---|---|
| **O1** | `lib/indicators.ts computeRSI :140` | Seed used `rs = 100` when the warm-up had no losses → first RSI point 99.0099 instead of 100 (the loop handles the same case as 100). | FIXED |
| **O2** | `pages/Oscillators.tsx:1259/1441` vs `lib/oscillatorMath.ts:202` | UI emits `k_crosses_d_in_zone`; kernel branches on `kd_cross_in_zone` → the zone-gated stoch mode fell through to the plain K/D cross in every backtest, while the page's live badge applied the zone. | FIXED (kernel accepts both spellings; zone rule also aligned to the canonical slowStochSweep/page-badge semantics — cross inside the OS/OB band — the reconstruction used the looser "not in the opposite extreme") |
| **O3** | `lib/oscillatorMath.ts summarizeSignalsOsc :463` | `profile.filter((_, i) => i < typeSigs.length)` sliced the PER-HORIZON profile by signal count. Latent (page only uses the stoch-detect overload). | FIXED (carries the full horizon profile; the `arguments` dispatch also treated any two arrays as the stoch overload, so the summarize form was unreachable — now dispatches on numeric series) |
| **O4** | `pages/RangeOptimizer.tsx:39-42` | HARSI indicator kinds call `window.__harsiCompute` / `__harsiLabel`, which nothing ever assigns → all five `harsi_*` kinds return `{}` → empty feature series. | FIXED |
| **O5** | `pages/Oscillators.tsx:205` | Evaluate result is plain `useState`; every sibling optimizer persists `<p>:evalResult`. | FIXED (`osc:evalResult`) |
| **O6** | `lib/indicatorRegistry.ts` | `demarker`/`tdrei` (bounded, OB/OS refs) filed under "Trend"; `madist` (unbounded) under "Oscillators". Panel grouping misleads. | FIXED |
| **O7** | `lib/indicators.ts`, `rsiRegimeSweep.ts:73`, `comboSweep.ts:87`, `RangeOptimizer.tsx:66`, `similarSetupsAlgorithms.ts`, `harsi.ts` | Six RSI implementations; seeds/flat-case differ (combo returns 50 on flat). Measure in P0, decide. | measure |
| **O8** | `lib/rocSignalDetect.ts:54` (fraction? percent?), `indicators.ts:489` (percent), `RangeOptimizer.tsx:92` (fraction) | ROC unit differs → a threshold of 0.05 means different things per page. | measure + document |
| **O9** | `lib/oscillatorMath.ts:193`, `Oscillators.tsx:1441` | `k_threshold` mode exists in the kernel and slowStochSweep but is unreachable from the Oscillators UI. | documented — in the kernel it is a pure alias of `cross_out_of_band` (same branch), so exposing it would only duplicate "Exit Band" |
| **O10** | `lib/similarSetupsAlgorithms.ts` | MFI/Ultimate/StochRSI/TSI/Chaikin exist only as similar-setup features (not chartable, not in catalog). | document |
| **O11** (probe-found O-8, FIXED) | `pages/HarsiOptimizer.tsx:1175` | Evaluate did `import("@/lib/harsi")` then `harsiModule.c ?? harsiModule.default` — neither export exists (the module exports `harsiCompute`) → `TypeError: computeHarsi is not a function` on every Evaluate. | FIXED |
| **O12** (probe-found O-10, FIXED) | `pages/TVAOptimizer.tsx` evaluate path | Read volume from the workbook OHLCV, which has no daily Volume series, then early-returned silently when the sum was 0 — the Evaluate button looked dead. The scan path already fell back to Yahoo volumes by date; evaluate now does the same and shows `tva-eval-note` when neither source has volume (also for missing ticker / history). | FIXED |
| **O13** (follow-up, FIXED) | `pages/Oscillators.tsx:88` | The Target return `<select>` rendered seven BLANK options: the page imports the numeric `TARGET_RETURN_OPTIONS` from `forwardReturns` but reads `.value`/`.label` (the object-shaped list lives in `optimizerConstants`). Surfaced by the React key warning (`key={v.value}` was undefined). Normalized to `{value,label}` in the page; MomentumOptimizer's `DateInput` null `value` warning fixed alongside. | FIXED |
| **P1** | `pages/PairsScreener.tsx:493-495` | "View" button calls `(useWorkspaceTab as any).getCachedState?.()/pushState?.()` — a hook has no such statics → both no-op → lands on /pairs with the previous pair. | FIXED |
| **P2** | `lib/chartBridge.ts:84 clearChartSignals` | Never called: chart-signal markers persist per ticker for the whole session. | FIXED (follow-up) — Charts toolbar shows `clear-chart-signals` ("Signals (N)") while markers are pinned; clears the ticker's and its pair anchor's slot |
| **P3** | `pages/eventlab/StudyFamily.tsx:504-508` | Pair branch emits signals keyed to leg A and navigates to leg A ALONE (no `pair-to-charts`), while the label says `Pair A/B`. MTFSetups/MaSlope do the dual write. | FIXED (dual write) |
| **P4** | `components/ChartArea.tsx:575` | Signals are looked up by `activeTicker`; on the remap path `activeTicker` is `"A/B"` so no writer's key ever matches → markers vanish for remapped pairs. | FIXED (`lib/pairSymbol.ts pairAnchor`) |
| **P5** | `pages/MTFSetups.tsx:490`, `pages/MaSlope.tsx:448/461` | naive `split("/")` for pair symbols → a `BASKET:<id>` leg (ids can contain `/`) hands Dashboard a truncated leg. | FIXED (`lib/pairSymbol.ts splitPairSymbol`) |
| **P6** | `components/PairsPickerPanel.tsx` | 356 lines, zero importers (superseded by Sidebar PairsFormulaSection). | FIXED (deleted) |
| **P7** | `lib/chartNavigation.ts` | `navigateToCharts`/`navigateToChartsWithPair` have zero call sites. | FIXED (deleted) |
| **P8** | `server/routes.ts:1013 GET /api/pairs` | No client caller; drifted from `dataService.getPairsData`. | document (server code, leave) |
| **P9** | `lib/pairSignalAnalyzer.ts:886/:924` | async `analyzePairSignals`/`analyzeSingleTicker` overloads are stubs returning null; only the sync overload is used. | document |
| **P10** | `pages/PairsScreener.tsx:379` | `BATCH_SIZE` (8) passed as the `spreadZWindow` argument (accidental coupling). | FIXED (`SPREAD_Z_WINDOW`) |
| **P11** | cross-page | z-score σ conventions differ (PairRatios population σ on log ratio; Ranking sample σ; overlays population σ); half-life `−ln2/λ` vs `−ln2/ln(1+β)`; four ADF variants; two Hurst estimators. | measure + document (not "fix" — each page's z is internally consistent with its detail overlay, verified 2026-08 sweep) |
| **P13** (probe-found H-4, FIXED) | `pages/Dashboard.tsx loadPairRatio` | The `pair-to-charts` loader asked the workbook (then Yahoo) for a leg literally named `BASKET:<id>` → empty ratio pane for any basket-leg pair sent from MTF Setups / MA Slope / Event Lab. Now resolves basket legs through the Dashboard's `fetchBasketOhlc` (same path as the Pairs page and the remap route); the drain also stops upper-casing basket tokens (ids are case-sensitive) and the lookup falls back to a case-insensitive id match. | FIXED (4165-pt ratio pane in the trace) |
| **P14** (probe-found R-4, FIXED) | `pages/Pairs.tsx:3477` `egBetaMode` | The EG-Spread β toggle (Rolling / In-sample) was read only by its two buttons; the Beta-Adjusted Spread chart always showed the full-sample β residual (so the default "Rolling" label was wrong). Fix: `pairMath.computeRollingBetaAdjSpread` (rolling OLS with intercept over `betaLookback`, past data only) feeds the chart in rolling mode; title carries the mode. | FIXED |
| **P12** | `lib/pairMath.ts:17` | `alignSeries` drops any point where a leg ≤ 0 → Sidebar Pair-Math silently truncates negative metrics (growth, spreads) while Ranking/ReRate keep them. | FIXED (`alignSeries(a,b,{keepNonPositive})`, Sidebar passes it for spread) |

---

## 3 · Phases

| Phase | Goal |
|---|---|
| 0 · Engines + pre-flight | `verify-op-engines.mts`: RSI seed/parity across implementations, stoch mode alias, summarize, HARSI direct call, ROC units, pair ratio engines A/C/E on a synthetic pair (incl. negative values), half-life formulas on an AR(1) series, Pair Rank golden test; ship O1–O6, P1, P3–P7, P10, P12 |
| 1 · Charts oscillator sub-panes | `verify-op-charts.mjs`: every built-in and registry oscillator pane draws, refs present, per-instance freq, hide/reorder/maximize, band hosts |
| 2 · Oscillator pages | `verify-op-pages.mjs`: /oscillators both modes (+ pair overlay), each optimizer evaluate + optimize (workers), universal/MTF oscillator signals |
| 3 · Pairs pages | `verify-pairs-pages.mjs`: /pairs (15 chart defs, templates, z/bands/EG modes, signal analyzer), /pair-ratios (z golden vs detail overlay), /pair-screener (run + View hand-off), /pair-optimizer (worker run), /pair-rank tabs |
| 4 · Pair modes + hand-offs | `verify-pairs-handoffs.mjs`: pair-to-charts (3 writers), pair-remap-to-charts (3 writers) incl. markers on the remap path (P4), navigateToPairs from 6 surfaces, basket legs (P5), StudyFamily pair (P3), PairsScreener View (P1), 5 pair modes spot-checked |
| 5 · Prod | deploy, re-run all four suites against prod, prefs before/after |

---

## 4 · Check list (IDs)

**E (engines):** E-1 RSI seed = 100 on lossless warm-up; E-2 RSI parity table across 6 implementations (max |Δ| after warm-up); E-3 stoch `k_crosses_d_in_zone` ≡ `kd_cross_in_zone` and ≠ plain cross; E-4 summarize carries all horizons; E-5 `harsiCompute` positional call returns rsi/stochK/stochD/haClose of input length; E-6 ROC unit table; E-7 ratio engines A/C/E agree on positive legs, C drops negatives, E keeps them; E-8 half-life formulas on AR(1) with known φ; E-9 `scripts/test-pair-rank.ts` all pass; E-10 DeMarker/TD REI bounded [0,1]/[−100,100].

**C (Charts):** C-1 RSI/MACD/Stoch/ROC/ATR/OBV panes add one sub-pane each with the expected ref lines; C-2 registry cci/williamsr/slowstoch/madist/demarker/tdrei/ttmsqueeze panes; C-3 second RSI instance at weekly (`inst-add-rsi`, `inst-freq-rsi-1`) → `rsi#i2` pane titled `RSI 14W`; C-4 instance presets; C-5 hide/show + reorder + maximize; C-6 indicator-on-indicator overlay pane (`ovl:`); C-7 band hosts (Macro) RSI/MACD/Stoch bands draw; C-8 no page errors; C-9 clear-all removes every sub-pane.

**O (pages):** O-1 /oscillators stoch evaluate (both modes; zone mode yields ≤ plain-cross count), O-2 EWO evaluate, O-3 optimize (worker) results table, O-4 pair overlay (`osc-pair-chart` → `osc-pair-detail`), O-5 evalResult survives navigation (post-O5), O-6 /rsi-regime evaluate + optimize, O-7 /slow-stoch-optimizer, O-8 /harsi-optimizer, O-9 /roc-optimizer (+ grid), O-10 /tva-optimizer, O-11 /momentum, O-12 /range-optimizer incl. a `harsi_*` indicator kind producing a non-empty series (post-O4), O-13 /combo-optimizer, O-14 universal `tech.rsi_extreme`/`tech.slow_stoch`/`tech.macd_cross` rows + optimizerRoute links, O-15 MTF rsi/stoch/macd conditions.

**R (pairs pages):** R-1 /pairs default ESS/MAA renders ratio chart + z; R-2 chart picker toggles all 15 defs; R-3 templates; R-4 z window presets/custom + bands static/expanding + EG rolling/insample change the z series; R-5 signal analyzer panel; R-6 residence panel; R-7 indicators panel on ratio (parity spot-check); R-8 `pairs-open-in-charts` → remap; R-9 /pair-ratios table + detail overlay + z golden (last z == table z); R-10 /pair-screener run, stable-only, View → /pairs shows the clicked pair (post-P1); R-11 /pair-optimizer run (worker) → configs; R-12 /pair-rank run → rank/matrix/logic/calls tabs, Validate; R-13 Sentiment › Pair Gaps.

**H (hand-offs + modes):** H-1 pair-to-charts from PairRatios/MaSlope/MTF → RELVAL pane; H-2 remap from Pairs/Correlation/PremiumDiscount → layout remapped, markers on leg A visible (post-P4); H-3 navigateToPairs from Heatmap/Ranking/PairRank/Distributions/FibScreener/Levels; H-4 basket legs `WELL/BASKET:<id>` through MTF/MaSlope (post-P5); H-5 StudyFamily pair show-on-chart lands on the ratio (post-P3); H-6 Pair modes: Heatmap matrix cell z, Ranking pairs mode, Distributions pair card, DividendSpread pair, ValuationRerate pair row; H-7 Sidebar Pair-Math with a negative metric keeps points in spread mode (post-P12); H-8 clear signals behaviour (post-P2).

---

## 5 · Status

| Phase | Local | Prod | Commit | Notes |
|---|---|---|---|---|
| 0 · Engines + pre-flight | ✅ 19/19 (`verify-op-engines.mts`) + Pair Rank golden tests all pass | n/a | (pending commit) | fixed: O1 O2 O3 O4 O5 O6 P1 P3 P4 P5 P6 P7 P10 P12; E-2: RSI(14) bit-identical across indicators.ts/rsiRegimeSweep/comboSweep after warm-up; E-6: both ROC implementations return PERCENT (RangeOptimizer's inline one returns a fraction — thresholds there are fractions by design); E-8: server OU half-life 6.41 vs true 6.58 on an AR(1) φ=0.9 |
| 1 · Charts oscillator panes | ✅ 52/52 (`verify-op-charts.mjs`, ~6 min) | ✅ 52/52 (bundle `index-Bblicd1L`) | 0f687f3 | no app defects; sub-pane ids carry `#i1`; `window.__subCharts` (Set of chart APIs) is the sub-pane hook — match by inventory diff; presets ADD an instance |
| 2 · Oscillator pages | ✅ 53/53 (`verify-op-pages.mjs`, ~35 min; `ONLY=OSC,OPT,SIG`) — run 1 caught O11 (HARSI TypeError) and O12 (TVA silent return), both fixed in 65295ff and green in run 2 | ✅ 53/53 | 29d6d70 | O-12: Range Optimizer HARSI RSI line now yields 12 qualifying bands (post-O4); O-14 needs `uhs-lookback` 60 on a 6-name basket; TVA optimize view still reports no-volume on the local container (workbook has no Volume; documented); out of scope: React key warning on /oscillators results, `value=null` warning on /momentum |
| 3 · Pairs pages | ✅ 41/42 (`verify-pairs-pages.mjs`, ~18 min; `ONLY=PAIRS,RATIOS,SCREENER,OPT,RANK,SENT`) — the miss was P14; after the fix the PAIRS subset is 18/18 | ✅ 39/40 + SENT 3/3 (R-13 needed a poll: the Pair Gaps family is a lazy chunk that takes ~4 s on prod) | 0f687f3 | R-9 golden: table z −5.04 == detail rolling z −5.043; R-10 View (P1) lands on the clicked pair |
| 4 · Pair modes + hand-offs | ✅ 45/46 (`verify-pairs-handoffs.mjs`, ~9 min; `ONLY=H-3a,H-6d` subsets) — the miss was P13 (receiver side); after the fix H-4 is 5/5 (the suite also had to bounce through about:blank so Dashboard remounts and drains the key) | ✅ prod: 33/39 first pass → all sections green on re-run: H-3a (Heatmap load > 90 s under three concurrent suites) passes alone; H-4/H-7 source-level proofs are dev-server-only (SKIP on bundled builds; their end-to-end halves pass); H-1b was a timing miss — prod keeps the MTF Run button disabled while the legs' hourly data loads and the suite clicked too early (now waits; 6/6 in 30 s) | 3bef91a | P4 confirmed: markers draw on a remapped "ESS/MAA" layout (green 17379 / red 3503 px); P3 confirmed end to end; P12 confirmed (spread keeps the negative point); H-8: signal slots persist across reloads with no dismiss path (P2 stays documented) |
| 5 · Prod | n/a | ✅ deploy green (bundle `index-C7JjDdzN`… → `index-Bblicd1L`); charts 52/52, oscillator pages 53/53, pairs pages 39/40 + SENT 3/3, hand-offs green across re-runs; prefs byte-identical before/after; throwaway baskets deleted | ae84d8e | prod-only lessons: three concurrent suites push Heatmap past its 90 s navigation timeout; MTF keeps Run disabled while hourly legs load; source-level `/src` proofs cannot run on a bundled build |
