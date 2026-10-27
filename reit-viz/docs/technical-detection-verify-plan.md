# Technical detection → charting: verification plan

Audit + verify every feature that **automatically detects** a technical
structure — chart patterns, trendlines/channels, support/resistance levels,
Fibonacci ladders, gap zones, DeMark counts, moving averages and MA-derived
signals — **and then draws it on a chart** (or hands it to Charts to draw).

Date: 2026-09-28 · Status: **ALL PHASES DONE — deployed and prod-verified the same day**
(689bac5 → 5a0c3b0 → ad3c583; deploy run 36410042193). 14 defects found (§2), 13 fixed
(D1 D2 D3 D4 D5 D7 D8 D9 D10 D11 D12 D13 D14 — D10/D12 root-caused and fixed in a follow-up
commit after 13 instrumented runs), D6 measured = no fix. Suites:
engines 43/43, charts 53/53 prod (2026-10-03: C-2/C-16 matched S/R by the old blue colour —
keyTechnicals 347074f colours levels by side, so the suite now matches flat dashed 2-point
lines + asserts the side colours), hand-offs 53/53 prod, pages 89/89 prod, parity 22/22 prod,
newpatterns 25/25 prod, engines 101/101 (2026-10-03 re-run: X-2/X-3 same stale S/R colour; L-6 read
"Candles ago" as the cross date after the Status column (8299441); L-8 single click hit an already-
sorted column; N-2 label regex missed "Inverse Cup & Handle" — all suite-side, app unchanged).
Inventory in §1 comes from a code audit (three parallel sweeps of `client/src`); §2 lists
defects found by reading plus those the probes surfaced. Check IDs in §5 are what each
phase ticks off; the status table in §8 is the scoreboard.

Related: `docs/indicators-panel-parity-plan.md` (the panel that hosts most
toggles), `docs/chart-wall-plan.md` §"probe safety" (network-level write
blocking — mandatory for every drive below).

---

## 0 · Scope and the one rule

In scope = the pipeline **detect → geometry → draw**, on every host:

```
engine (lib/*.ts)  →  page/panel state  →  renderer (LWC series / markers / primitives)
                   ↘  seed / signal key  →  Charts drains it  →  renderer
```

Out of scope: manual drawing tools (H-Line/Trendline/Measure/Freehand),
oscillator indicators with no structure (RSI, MACD…), analog/nearest-neighbour
"setups" pages (tables only, no geometry), Event Lab calendar events.

**Rule for every browser drive:** block writes at the NETWORK level before
navigating — `Network.setBlockedURLs({urls:['*api/prefs*','*api/kv*',
'*api/workspaces*','*api/custom-charts*','*api/classification-overrides*']})`
plus interception aborts for non-GET `/api/baskets`, plus a 1.5 s `settle()`
before every page close. One interception-only suite leaked a prod prefs write
on 2026-09-28. Seed keys for this plan are **localStorage/sessionStorage
only**, so a fresh `--user-data-dir` per run is full isolation for them.

---

## 1 · Inventory (what exists, where it draws)

All detection is client-side. `grep` of `server/` finds no pattern, pivot,
S/R, fib or MA computation — the server only stores MA-optimizer presets
(`/api/ma-optimizer-presets`) and serves prices.

### 1.1 Engines

| Engine | File | Detects | Consumers |
|---|---|---|---|
| Chart patterns | `lib/detectChartPatterns.ts` (keys = `PATTERN_KEYS`, `tuning()`, `rankRelevance()`) | 18 geometric: double/triple top+bottom, H&S + inverse, asc/desc/sym triangle, rising/falling wedge, rectangle, **cup & handle + inverse, bull/bear flag, bull/bear pennant (added 2026-09-28)**. Output = polylines + necklines (dashed) + markers + target + confidence | ChartPane (Pattern Recognition), Pairs ratio chart, PatternScreener via `computeAutoTrendlines.detectPatterns` |
| Regression channels | `lib/computeAutoTrendlines.ts` `detectChannels()` `:201` | OLS channel ±kσ over 50/100/200 bars; r², containment, touches | PatternScreener only |
| Pivot-trendline crosses | `lib/computeAutoTrendlines.ts` `computeAutoTrendlines()` `:291` | walk-forward fractal trendlines + 4 cross kinds (`trendlineDirectionMap.ts`) | AutoTrendlineBacktest |
| Fractal auto-trendline | `lib/fractalTrendlines.ts` `computeFractalTrendlines()` `:134` (+ `resampleWeekly/Monthly`) | last-2-pivot R and S lines with as-of anchor replay (pivot at i known only at i+n) | ChartPane "Fractal Lines", `fractal-anchor` toolbar tool, SeededOverlaysManager `computeSingle/Multi` |
| Diagonal trendlines | `components/Trendlines.tsx` `detectTrendlines` (config `:74-93`: pivot-pairs / fractals / RANSAC, `topN 10`, `filterBrokenLines`) | touch-scored lines with `broken`, `currentProjection`, `compositeScore` | ChartPane "Auto Trendlines" (top 6), /levels, Pairs |
| S/R levels | `lib/srLevels.ts` `detectSRLevels` `:272` (`DEFAULT_SR_CONFIG` `:6`; horizontal `:137`, MA `:180`, fib `:249`; `evaluateTouches` `:49`) | clustered Williams pivots (≥3 touches), MA-as-level (10 types × 4 periods = 40 MAs, expensive), fib retracements over 252 bars; compositeScore = .3 touch + .3 bounce + .2 hold + .2 recency | ChartPane "S/R Levels" (horizontal only, top 6), /levels, Pairs, `valuationRerate.computeCriticalLevels` (trimmed SMA/EMA 50/200) |
| Fib ladder | `lib/fibAnalysis.ts` `computeFibSwing` `:63` / `computeFibAnalysis` `:88` | 7 retracements + 3 extensions, no touch filter, signed distance, recent-bounce | ChartPane "Fib Levels", FibScreener, Pairs |
| Gap zones | `pages/GapFillScreener.tsx` (inline) | unfilled gaps: fill level + far edge + direction | Charts via `gapzone` seeds |
| Donchian / BB-squeeze breakouts | `pages/LevelsAndTrendlines.tsx` `:1025` / `:1052` (`rollingExtremePrior`, `rollingMeanStd`) | N-bar high/low break (20/55/252), BB bandwidth-percentile squeeze then break | /levels only (crossing rows → synthetic horizontal seed) |
| DeMark | `lib/quantIndicators.ts` (`computeTDST` `:921`) + registry `TD_SEQUENTIAL :1650`, `TD_COMBO :1661`, `TDST :1673` | setup/countdown counts, 9/13 arrows, TDST stepped S/R | every ChartPane host + band-renderer hosts; screener signals `tech.td_setup9/td_countdown13` |
| Moving averages (chart lines) | `lib/maEngine.ts` (12 types `:10`, `computeMaByType` `:303`) + `lib/indicators.ts` (SMA/EMA/HMA on points) | per-instance `maLines {p, f, labelsOff, priceLineOff}` (`ChartPane.tsx:241-263`, `getMaLines :329` / `setMaLines :349`); `maSourceFor :3559` resamples per line so SMA 200 D + W coexist | ChartPane `CORE_MA :3576` + `EXTRA_MA :3603`; `lib/bandIndicators.ts` (same 12 + per-line freq); Pairs own copy `:2473-2523` |
| Find Best MA | `lib/findBestMA.ts` (`hugError :77`, `srBounce :91`, `trendRegime :130`, composite `:194`) | ranks every type × 18 periods; MA-as-support is the `sr` mode | `components/FindBestMAPanel.tsx` inside IndicatorsPanel `:1581` |
| MA slope inflections | `lib/maSlope.ts` (Schmitt trigger, `detectFlips :144`), `maSlopeSweep.ts`, `maSlopeConditioners.ts`, `maSlopeData.ts` | slope/curvature turn events, train/holdout edge, shootout | /ma-slope; registry pane `maslope :1572`; Charts via chart-signals |
| MA crossover / dual-MA sweeps | `lib/maSweep.ts` (own 10-type MA copy `:341-586`, `runMaSweep :667`, `runMaGridSweep :1294`), `lib/dualMaSweep.ts` (uses `lib/movingAverages.ts` 6-type copy) | golden/death cross, price-cross, slope/curvature families; bias+trigger+slope grid | /ma-crossover, /dual-ma-optimizer (workers `maSweep.worker.ts`, `dualMaSweep.worker.ts`) |
| MA-derived registry panes | `indicatorRegistry.ts` `MA_DIST :349` (% from MA + percentile band), `MA_SLOPE :1572`, `ICHIMOKU :712` (components + `hiddenParts`), `DONCHIAN :661`, `KELTNER :574`, `SUPERTREND :500`, `PSAR :536`, `PCTLBANDS :629`, `KALMAN :822` | structure overlays / panes | all ChartPane + band-renderer hosts |
| MA screener signals | `lib/universalSignalCatalog.ts` `tech.ma_cross :646`, `tech.dist_200ma :667`, `pair.ratio_dist200 :1363`, `tech.donchian_break :807`, `tech.bollinger_touch :748`, `tech.supertrend_flip :784`, `event.channel_break`, `event.52wk_break`; `lib/mtfConditions.ts` families `ma/macross/madist :36`; `lib/comboSweep.ts` golden/death + `ma_slope_*` | table rows + optional chart-signals | /universal-screener, /mtf-setups, /combo-optimizer, /range-optimizer |

### 1.2 Renderers — how a detection becomes ink

| Mechanism | Used for | How a probe sees it |
|---|---|---|
| LWC `LineSeries` (2-point, `autoscaleInfoProvider: () => null`) | auto trendlines `ChartPane.tsx:4026-4048`, S/R `:4050-4071`, fib `:4073-4099`, seeds `:4367-4530` + `:4561-4760`, pattern polylines `:4115`, fractal lines `:3978-4024` (width 4), MA lines | `window.__chartsPanes` → `pane.getSeries()` → `options().title`/`color`/`lineStyle`; count delta on toggle |
| `createSeriesMarkers` | pattern end-label `:4135-4141`, TD counts/arrows (`renderTDMarkers :1618`) | markers are not series — verify by canvas ink delta + `patterns-detected-count` DOM |
| `IchimokuCloudPrimitive` | gap-zone band `:4694-4742`, Ichimoku kumo, mean-band shade | primitives attach to a carrier series; ink delta in the zone's colour |
| `VerticalLinePrimitive` | chart-signals ▲/▼ (`ChartArea.tsx:571-584`, `:908-915` → `ChartPane :4207-4215`), fractal anchor ⚓ `:4199` | ink delta at the x of the signal date; `macroEventLines` length is React state, not exposed — use pixels |
| `/levels` own chart (`CombinedChart :255-454`, testid `lt-combined-chart`) | `createPriceLine` for horizontal/fib, `LineSeries` for MA levels, trendline segments + dotted future | it is **not** in `__chartsPanes`; probe by DOM (`lt-*` rows) + canvas ink |
| `lib/bandIndicators.ts` `renderBandIndicators` | Macro, MacroRegime, /levels, PremiumDiscount, RatesForward, Attribution, PD-subplots | **has no `srLevels` / `fibLevels` / `autoTrendlines` / `fractalLines` branch** (grep confirms 0 hits) → §2 D4 |

### 1.3 Hand-offs into Charts (detections that travel)

| Key | Store | Writers | Reader |
|---|---|---|---|
| `reit-viz-srlevel-seeds-v1` (one-shot) + `reit-viz-srlevel-persistent-v1` | localStorage, 24 h TTL | /levels `sendLevelsToCharts :1112` + `handleSendCross :1178`; FibScreener `seedRows :378` (`type:"fib"`); GapFill `sendToCharts :257` (`type:"gapzone"`); SeededOverlaysManager `computeMulti` horizontals | `ChartPane.tsx:4554-4797` (guard: pane has `close`/`ratio` metric, not intraday; one-shot key deleted after apply `:4790`; dedup `appliedSeedsRef :4586`) |
| `reit-viz-trendline-seeds-v1` + `-persistent-v1` | localStorage | /levels `sendLinesToCharts :1137` (adj→raw price conversion), SeededOverlaysManager `computeSingle/Multi` | `ChartPane.tsx:4368-4550` (registered in `drawingsRef` so Clear-drawings removes them) |
| `reit-viz:chart-signals:{TICKER}` | sessionStorage | `lib/chartBridge.ts emitChartSignals :53` ← MaSlope `:443-469`, MTFSetups `openOnChart :474`, StudyFamily, UniversalScreener `:638` | `ChartArea.tsx:571-584` → vertical ▲/▼ lines |
| `reit-viz.dashboard.pending-symbol` + event `reit-viz:goto-symbol` | localStorage | PatternScreener `handleChartNavigate :625` (**geometry is NOT seeded — Charts re-detects with its own `reit-viz.patterns.v1` settings**) | `Dashboard.tsx:1985-1993` |
| `reit-viz:pair-to-charts` | sessionStorage | MaSlope pair rows, MTFSetups pair rows | Dashboard pair-pane bootstrap `:1901` (drained on mount) |
| `reit-viz:auto-trendline:pending` | sessionStorage | `lib/sendAutoTrendlineToCharts.ts :17` ← AutoTrendlineBacktest `handleRowToCharts :1267` | **nobody** — `consumeAutoTrendlinePayload` has zero call sites → §2 D1 |
| `?ticker=` (real query) | URL | `lib/navigateToTicker.ts :13` | `Dashboard.tsx:1950-1959` |

### 1.4 Pages and their main testids

| Route | Page | Detects / draws | Key testids |
|---|---|---|---|
| `/` Charts | `Dashboard` → `ChartArea` → `ChartPane` | everything in §1.2 | panel: `toggle-indicators`, `toggle-auto-trendlines`, `toggle-sr-levels`, `toggle-fib-levels`, `toggle-fractal-lines`, `custom-fractal-period`, `panel-fractal-tf-{daily,weekly,monthly}`, `fractal-anchor-date`, `toggle-tdseq`/`toggle-tdcombo`/`toggle-tdst`, `toggle-{sma…slsma}`, `ma-period-{key}-{i}`, `ma-freq-{key}-{i}`, `ma-add-{key}`, `find-best-ma-run`, `find-best-ma-mode-{hug,sr,trend,composite}`, `find-best-ma-add-{i}`; patterns: `patterns-master-switch`, `patterns-detected-count`, `patterns-sensitivity-slider`, `patterns-timeframe-{daily,weekly,monthly,both}`, `patterns-mostrelevant-switch`, `patterns-mostrelevant-item-{i}`, `patterns-rescan-btn`, `patterns-toggle-{key}`; seeds: `seeded-overlays-manager`, `atl-overlay-n/tf/run/clear/multi`, `seeds-show-all/hide-all/delete-all`, `seeded-overlay-sr-{i}`, `seeded-overlay-tl-{i}`, `clear-seeded-overlays`, `clear-all-drawings`; toolbar `fractal-toolbar`, `fractal-period-{5,10,20}`; layout `chart-pane-{id}`, `remove-pane-{id}`, `clear-all`, `current-ticker`, `next-ticker` |
| `/levels` | `LevelsAndTrendlines` | horizontal / MA / fib / diagonal / Donchian / squeeze, own LWC chart | `cs-run`, `cs-stop`, `cs-source-{mode}`, `cs-single-ticker`, `cs-timeframe`, `cs-scan-{horizontal,ma,fib,trendlines,donchian,squeeze}`, `sr-ma-type-{t}`, `sr-ma-period-{p}`, `sr-min-touches`, `tl-method`, `tl-filter-broken`, `lt-combined-chart`, `lt-det-row-{ticker}`, `sr-level-row-{i}`, `sr-send-charts-{i}`, `sr-send-all-charts-{t}`, `tl-line-row-{i}`, `tl-send-charts-{i}`, `lt-future-bars`, `cs-detect-summary`, `cs-export-csv` |
| `/pattern-screener` | `PatternScreener` | 12 patterns + channels over a basket | `page-pattern-screener`, `btn-run`, `btn-stop`, `select-basket`, `cb-patterns-enabled`, `cb-pat-{id}`, `sl-pat-r2`, `cb-channels-enabled`, `pattern-presets-*` (config key `reit-viz.patternScreener.config.v1`) |
| `/fib-analysis` | `FibScreener` | fib ladder per ticker / pair ratio | `fib-page`, `fib-mode-{m}`, `freq-{f}`, `fib-lookback`, `fib-max-dist`, `fib-min-touches`, `fib-kind-{k}`, `fib-run`, `fib-row-…`, `fib-send-…`, `fib-send-selected`, `fib-expand-…`, `fib-pair-open-…` |
| `/gap-fill` | `GapFillScreener` | unfilled gaps | `gap-fill-page`, `gapfill-run`, `gapfill-min-gap`, `gapfill-dir-{d}`, `gapfill-row-…`, `gapfill-send-…`, `gapfill-send-selected` |
| `/auto-trendline-backtest` | `AutoTrendlineBacktest` | fractal-trendline crosses + fwd returns | `atl-run`, `atl-stop`, `atl-scope-{mode}`, `atl-tf-{tf}`, `atl-n`, `atl-n-list`, `atl-row-overlay-{idx}` |
| `/ma-slope` | `MaSlope` | slope/curvature inflections, universe scan, deep dive, shootout | `ma-slope-page`, `freq-{hourly,daily,weekly,monthly}`, `tab-{…}`, `fixed-ma-type`, `det-trigger-mode`, `det-measure`, `run-scan`, `run-deep-dive`, `run-shootout`, `dd-ticker-input`, `dd-config-table`, `dd-send-to-charts`, `ma-slope-scan-table` |
| `/ma-crossover` | `MACrossoverOptimizer` | crossover / slope / curvature signal sweeps | `ma-view-optimize`, `ma-view-evaluate`, `{leg}-kind`, `{leg}-ma-type`, `{leg}-fast`, `{leg}-slow`, `ma-eval-run`, `grid-search-btn`, `grid-results`, `grid-row-{ticker}` |
| `/dual-ma-optimizer` | `DualMAOptimizer` | bias/trigger/slope grid | `dualma-basket-mode`, run + results table |
| `/val-rerate` | `ValuationRerateResidence` | critical levels on the multiple's own history (text only, no chart) | `vrr-anchor-critical`, `vrr-page` |
| `/pairs`, `/correlation`, `/wall/:id/:page`, PairDetailCharts (12 surfaces) | parity hosts | same overlays on ratio / correlation / wall tiles | Pairs: own renderer `:2829-2913`; Correlation: `ChartPane` with `patternsScope="corr"`; Wall: `ChartPane` per tile |
| `/universal-screener`, `/mtf-setups` | signal catalogs | MA/DeMark/channel/Donchian signals → chart-signals | `mtf-run`, `mtf-row-{key}`; universal `openOnChart` |

---

## 2 · Defects already visible from the audit (fix or confirm in Phase 0)

| ID | Where | What | Severity |
|---|---|---|---|
| **D1** (FIXED) | `lib/sendAutoTrendlineToCharts.ts` + `pages/AutoTrendlineBacktest.tsx:1267` | Row "overlay on Charts" writes `reit-viz:auto-trendline:pending` and navigates; `consumeAutoTrendlinePayload` is never called anywhere (grep: only its own definition). The row lands on Charts with **nothing drawn** — user has to re-run `atl-overlay-run` by hand. | High — a dead hand-off on a detection page |
| **D2** (FIXED) | `components/FindBestMAPanel.tsx:24` `TYPE_TO_FIELD` | Omits `DEMA` and `TEMA`, but `findBestMA` scores all 12 `MA_TYPES`. A winning DEMA/TEMA row's "Add" writes `activeIndicators[undefined]` → silent no-op. Also `apply :113` writes the legacy scalar field instead of `setMaLines`, clobbering per-line freq/chrome for that type. | Medium |
| **D3** (FIXED) | `components/PatternsPanel.tsx` `PATTERN_LIST :25-44` and `PatternScreener.tsx PATTERN_DEFS ~:110` | 18 toggles exposed; engine emits 12. `bull_flag`, `bear_flag`, `cup_handle`, `inv_cup_handle`, `rounding_top`, `rounding_bottom` can never fire. UI promises detections that don't exist. | Medium (UX honesty) |
| **D4** (FIXED — decision: RENDER) | `lib/bandIndicators.ts` vs `IndicatorsPanel` Trend section | Panel shows Fractal Lines / Auto Trendlines / S/R / Fib toggles on Macro, MacroRegime, PremiumDiscount, RatesForward, Attribution, PD-subplots and /levels, but the band renderer has no branch for any of them → **inert switches** (only `supportsPatterns` is gated). Pairs' `MiniChart` was fixed in the parity plan; these hosts were not. | Medium — same class as parity-plan G9 |
| **D5** (FIXED — deleted; `diag-compare.mjs` route list retargeted) | `reit-viz/diag-verify-sr.mjs` | Probes `#/support-resistance` + `sr-run` / `sr-mode-*` — route and testids no longer exist (page is `/levels`, `cs-run`). Stale script that would report FAIL against a healthy app. | Low — delete or retarget |
| **D6** (MEASURED — no fix) | `lib/maEngine.ts` vs `lib/maSweep.ts :341-586` vs `lib/movingAverages.ts` vs `lib/computeMa.ts` | Four MA implementations. `maEngine` blanks DEMA/TEMA/T3 warm-up and seeds `emaChain` at `arr[0]`; `movingAverages.computeMA` (DualMAOptimizer) seeds from SMA-seeded EMA and blanks nothing → the same DEMA(50) differs between the Dual-MA optimizer and the chart line. Signal dates in optimizers can disagree with what the chart shows. | Medium — quantify in Phase 0 (P0-4) before deciding |
| **D8** (probe-found, FIXED) | `lib/computeAutoTrendlines.ts detectPatterns` | The adapter looked up only dash keys (`ascending-triangle`) in `opts.enabled`, but PatternScreener passes the engine's underscore ids (`asc_triangle`) → every lookup was `undefined !== false` → **all screener per-pattern checkboxes were inert**. Fix: accept both spellings (+ triple top/bottom which have no dash alias). | High |
| **D9** (probe-found, FIXED) | `lib/detectChartPatterns.ts detectConsolidations` | Consolidation gate was `r² ≥ minR2` per side. r² of a FLAT side with 0.05 % noise is ≈ 0 (nothing to explain), so ascending/descending triangles and rectangles were only detectable on mathematically flat synthetic data — never on real prices. Fix: accept a side when r² clears the bar OR the pivots' RMS residual ≤ ½·priceTol; confidence uses the same tightness measure. Random-walk false-positive check: 13 consolidations across 30 × 600-bar walks. | High |
| **D10** (FIXED) | `components/ChartArea.tsx setIndicatorsMap` | React warning "Cannot update a component (Dashboard) while rendering a different component (ChartArea)" during indicator toggles. Cause (Vite-transformed line 341 → source `:487-503`): functional updates resolved `next` inside a `setLocalIndicatorsMap(prev => …)` updater and called the parent's `onIndicatorsMapChange(next)` from within it — updaters run during render. Fix: resolve `next` synchronously against a ref of the latest map, notify the parent outside any updater, then set local state. Isolated C-10/C-11 repro: 0 warnings after the fix. | Low |
| **D11** (probe-found, FIXED) | `components/SeededOverlaysManager.tsx makeTrendlineSeed` vs `ChartPane.tsx` trendline seed restore | Seeds from the in-Charts auto-trendline popover (single + multi, and the D1 hand-off) carry `slopePctPerYear` but not the per-bar `slope` the restore effect requires (`Number.isFinite(seed.slope)` else `continue`) → **every in-Charts seeded trendline was silently skipped** (only /levels sends `slope`). Fix in ChartPane: derive slope from (date2, price2) when missing. | High |
| **D12** (FIXED — root-caused via CDP `Runtime.exceptionThrown` frames after 13 instrumented runs) | Charts tab: any batched series update (frequency switch, ticker change, seed restore) while the mouse rests on the chart | LWC 5.1 `Error: Value is null`, ~1 run in 6, then **every later frame** (chart permanently broken until reload). Call chain: `_drawImpl → _adjustSizeImpl → setPaneHeight → recalculateAllPanes → updateCrosshair → hitTestPane → renderer → _makeValid → _updateOptions → barStyle → ensureNotNull`. Mechanism: LWC's data layer re-indexes **every** series' rows in place when one `setData` inserts a time point mid-axis, then fans `setData` out to the siblings one by one; each `setData` runs `model.updateCrosshair()`, which hit-tests all pane views **when a crosshair position is saved** (mouse over the chart, or a programmatic `setCrosshairPosition`). A sibling with a pending `applyOptions` (options invalidated, data not yet re-set) gets `_updateOptions` → styles its OLD items against rows whose indices already moved → bsearch miss → throw → the fan-out aborts, leaving stale pane views that throw on every draw. Isolated repros never hit it because their mouse was not over the chart. Fix (`ChartPane.tsx`, 5 effects: spacer, series sync, trendline/S-R seed restores, seeds-restored re-run): `chart.clearCrosshairPosition()` before batch-updating series — no saved position → no hit-test inside the fan-out; the next mouse move restores the crosshair; ChartArea/Wall crosshair sync gate on `param.sourceEvent`, so the programmatic clear does not echo. Verify: `DIAG=1 node verify-detect-charts.mjs` (hovers the pane before each switch; prints CDP frames + series inventory if it ever recurs). | Medium |
| **D13** (probe-found, FIXED) | `pages/Correlation.tsx:1804`, `pages/WallPage.tsx:505` → `ChartPane.tsx detectorOhlc` / `patternBars` | Both hosts mount `ChartPane` with `ohlcData={null}`; the detector inputs were built from `ohlcData` only, so Auto Trendlines / S/R / Fib / Pattern Recognition were **structurally dead on the Correlation grid and every Wall tile** (X-2, X-3: 0 series; MA lines unaffected). Fix: fall back to the pane's `closeData` with highs = lows = closes (Pairs MiniChart / band-renderer convention). | High |
| **D14** (probe-found, FIXED) | `server/storage.ts` MA optimizer presets | `/api/ma-optimizer-presets` CRUD wrapped every query in try/catch and nothing ever created the `ma_optimizer_presets` table → POST fabricated a `Date.now()` id, DELETE 404'd, GET stayed `[]` (M-6; same silent-failure class as the old custom-charts bug). Fix: `CREATE TABLE IF NOT EXISTS` at boot + rows mapped to `{id,label,config,createdAt}`. No client code calls this endpoint today (MA Crossover presets go through `/api/prefs`). | Low (unused endpoint) |
| **D7** (FIXED — geometry seeded) | `PatternScreener.handleChartNavigate :625` | Hand-off carried only the symbol; Charts re-detected with its own `reit-viz.patterns.v1` settings, and CHANNEL hits had no Charts renderer at all. Now every hit keeps its 2-point line geometry (`geom`: pattern sides/necklines with dashed flag, channel upper/lower) and the Chart button writes them as `pattern-screener:<type>` trendline seeds (both TL keys; previous screener seeds for that ticker replaced) → ChartPane draws exactly what the screener found (verified: AMH rising wedge → 2 seeds applied, upper = resistance / lower = support). | — |

---

## 3 · Harness (reuse, don't rebuild)

- **Local:** verify Vite on `:5199` (`vite.verify.config.ts`, already listening) proxying `/api` + `/data` to the 5001 container. Edits hot-reload; do not drive mid-HMR (corrupts runs).
- **Prod:** `https://45.63.20.126`, Chrome `--ignore-certificate-errors` + `acceptInsecureCerts`. Never curl it from Windows (schannel/no SNI + Wi-Fi filter false negatives).
- **Driver:** global `puppeteer-core` via `createRequire("C:/Users/NickK/AppData/Roaming/npm/node_modules/")`. Pattern to copy: `verify-charts-qol-prod.mjs` (`check()`, `firstChartSeries()` over `window.__chartsPanes`, `subPanesActive()`, `toggleOn()` with re-query, `ensureOff()`). Base suites assume clean slate; prod restores a dense server workspace → use the `-prod` hardened style (block GET+POST on workspaces/custom-charts so the chart mounts in the default layout).
- **Series introspection:** `window.__chartsPanes` (ChartArea `:831`) — Map of charts → `panes()` → `getSeries()` → `options()`. Sufficient for line-type overlays (title, colour, style, point count). Not for markers/primitives.
- **Pixel probe:** sum alpha>12 over the price canvases (ink) or count pixels matching an overlay's exact RGB (±24, α>200). Off→on delta per colour is the pass signal for markers, primitives, fib colours, MA colours. Extensions sit off-screen (autoscale null) — expected.
- **Gates:** MA/close overlays need `"N dates" > 100` in the Data Table (`closeData`); candles/registry overlays need canvas ink > 5000 (`ohlcData`). They fail independently. Prod default AVB has no workbook close → walk the carousel to CVI/UDR (MAA blank headless).
- **Workers:** MA Crossover / Dual-MA / MA Slope / Pattern Screener spawn module workers → never `setRequestInterception`; use `Network.setBlockedURLs` only.
- **Engine-level probes (no browser):** run with `npx tsx` from a scratchpad `.mts` importing `client/src/lib/*` directly (pure TS, no DOM), or load the lib through the verify Vite server as ESM into a page. Golden-vector pattern from `ma-slope` (`gen-maslope-golden.mjs`): synthetic series with a known answer.
- **One toggle per `evaluate` pass** — the panel re-renders after each click and eats the rest.
- Scripts live in the session scratchpad; the two prod-cleanup helpers (`prod-prefs.mjs`) are in the wall-spike scratchpad. Tracked suites in `reit-viz/` root may be extended (`verify-charts-qol*.mjs`) — add new ones as `verify-detect-*.mjs` so they survive the session.

---

## 4 · Phases

| Phase | Goal | Gate |
|---|---|---|
| **0 · Engines + pre-flight** | Prove each engine on synthetic inputs; measure D6; fix D1/D2/D3/D5 (small, mechanical); decide D4/D7 | all P0 checks; fixes committed |
| **1 · Charts overlays** | Every auto-detection toggle on the Charts tab draws, restyles, removes, survives ticker/freq change, and reports counts | all C checks on 5199 |
| **2 · Detection pages** | Each page runs, finds, tabulates and (where it has one) draws on its own chart | all L/P/M checks on 5199 |
| **3 · Hand-offs** | Every seed/signal key round-trips page → Charts and is visible + manageable + clearable | all H checks on 5199 |
| **4 · Parity hosts** | Pairs / Correlation / Wall tiles / PairDetailCharts render the same overlays; band-renderer hosts either render or hide the toggles (D4) | all X checks on 5199 |
| **5 · Prod** | Re-run the Phase 1–4 suites against prod after the deploy (unprompted, per standing instruction); read prod prefs before/after | prod PASS + no prefs drift |

Phase 0 fixes ship as one commit before Phase 1 so the suites test the intended behaviour, not the bugs. Phases 1–4 are independent given Phase 0 and can be spread across sessions; each writes its own `verify-detect-<phase>.mjs`.

---

## 5 · Check list

Pass criterion is stated per check. "series" = `__chartsPanes` introspection; "ink(c)" = pixel count of colour c on price canvases.

### P0 · Engines (node/tsx, synthetic inputs)

| ID | Engine | Input | Pass |
|---|---|---|---|
| P0-1 | `detectChartPatterns` | 400-bar synthetic: two equal peaks 3 % apart + a valley (double top); H&S with shoulders at 0.95·head; ascending triangle (flat top, rising lows); rectangle; a random walk with no structure | each shaped series returns ≥1 pattern of the intended key with confidence ≥ minConf at sensitivity 60; random walk at sensitivity 20 returns 0; `rankRelevance` puts the most recent completed pattern first; `lines[]` price/index within the synthetic geometry (±priceTol) |
| P0-2 | `detectSRLevels` horizontal | series bouncing 4× off 100 and 2× off 110, tolerance 0.5 % | one level at 100±0.5 with touchCount ≥ 4; none at 110 with `minTouches 3`; appears with `minTouches 2`; `bounceReverseRate`/`holdRate` ∈ [0,1] |
| P0-3 | `detectSRLevels` MA + `detectFibLevels` + `computeFibAnalysis` | monotone ramp 50→100 then pullback to 80 | fib swing high=100 low=50; 0.618 level = 69.1; extensions 1.272/1.618/2.618 above 100; `detectFibLevels` filters by minTouches, `computeFibAnalysis` does not (10 levels always) |
| P0-4 | MA parity (D6) | same 500-bar series through `maEngine.computeMaByType`, `maSweep.computeMA`, `movingAverages.computeMA`, `computeMa` for SMA/EMA/WMA/HMA/DEMA/TEMA at 20 and 50 | report max abs Δ after warm-up per type per implementation; SMA/WMA must be 0; document EMA/DEMA/TEMA differences as a table in §8 — that table decides whether D6 becomes a fix ticket |
| P0-5 | `computeFractalTrendlines` as-of replay | synthetic with pivots at known indices, n=5 | anchor = bar k: no pivot with index > k−n used (causality); anchor = last bar equals the no-anchor result; `resampleWeekly` bars dated to the period's last daily bar |
| P0-6 | `detectTrendlines` broken flag | line touched 3× then closed 2 % beyond it | `broken:true`, `brokenAtDate` = the breach bar; `filterBrokenLines:true` drops it |
| P0-7 | `computeAutoTrendlines` cross kinds | series crossing above a fitted upper line | exactly one `cross_above_upper` on the breach bar; no cross before the second pivot exists (walk-forward) |
| P0-8 | `computeTDST` / TD Sequential | 9 consecutive closes < close[4] | buy setup completes at bar 9; TDST resistance = max true-high of bars 1–9 |
| P0-9 | `findBestMA` | trending series with clean 50-bar pullbacks | `sr` mode ranks a ~50 period near the top; result contains DEMA/TEMA candidates (they exist → D2 must map them) |
| P0-10 | `maSlope` invariant | existing golden vectors `maslope-golden.json` (regenerate if engine changed) | thresholdK=0 ≡ raw sign flips; truncation-invariance holds |
| P0-11 | Dead code / inert UI (D1, D3, D5) | grep | `consumeAutoTrendlinePayload` gains a caller in `ChartArea`/`Dashboard` (or the sessionStorage key + helper are deleted and the row reuses the seed protocol); the 6 phantom pattern keys are removed from both `PATTERN_LIST` and `PATTERN_DEFS` (or the engine grows them — not in this plan); `diag-verify-sr.mjs` deleted or retargeted to `/levels` + `cs-run` |

### C · Charts tab overlays (route `/`, pane with CVI or UDR, daily, "N dates" > 100)

| ID | Feature | Drive | Pass |
|---|---|---|---|
| C-1 | Auto Trendlines | `toggle-auto-trendlines` on/off | series delta = +k (1 ≤ k ≤ 6) coloured `#ef5350` or `#26a69a`, 2 points each, `lineStyle` Dashed iff `broken`; off → delta 0; no console errors |
| C-2 | S/R Levels | `toggle-sr-levels` | +k (≤ 6) `#60a5fa` Dashed series with `lastValueVisible`; both points same price; all prices inside the visible OHLC range |
| C-3 | Fib Levels | `toggle-fib-levels` | +10 Dotted series; retracement prices between swing low/high; 3 extension series beyond the extremes (ink may be 0 — assert via series, not pixels); ink(purple `#a855f7`) delta ≥ 0 |
| C-4 | Fractal Lines | `toggle-fractal-lines`, `custom-fractal-period` = 10, `panel-fractal-tf-weekly`, set `fractal-anchor-date` to 6 months back | 2 series `Fractal R (n10, W) @ <date>` / `Fractal S…`, lineWidth 4; ⚓ vertical ink at the anchor x; changing anchor moves the lines (price at last bar changes); right-click on a line offers delete (`pickFractalAt`) |
| C-5 | Fractal toolbar tool | `fractal-toolbar` → `fractal-period-20` → click on chart | same two series appear with n20 and anchor = clicked date |
| C-6 | Pattern Recognition | `patterns-master-switch` on, `patterns-sensitivity-slider` → 80, `patterns-rescan-btn` | `patterns-detected-count` > 0 within 3 s; series delta = Σ polylines with `pointMarkersVisible`; necklines Dashed; marker ink delta > 0 in green/red/blue; `patterns-mostrelevant-list` shows ≤ maxPatterns items ordered by relevance; sensitivity 10 → count decreases or 0 |
| C-7 | Pattern timeframe | `patterns-timeframe-weekly` then `-both` | weekly rescans on resampled bars (count changes); `both` = union; monthly needs ≥ 40 monthly bars else count 0 with no error |
| C-8 | Pattern per-key toggles | `patterns-toggle-double_top` off | no series/markers labelled Double Top after rescan; the 6 phantom keys are gone (post-D3) |
| C-9 | Pattern settings persistence | reload | `reit-viz.patterns.v1` restores sensitivity/timeframe/enabled; `corr:` scoped keys untouched |
| C-10 | TD Sequential / Combo / TDST | `toggle-tdseq`, `inst-param-tdseq-0-signalsOnly`, `toggle-tdst` | tdseq: invisible carrier series + marker ink delta > 0; signalsOnly reduces ink; tdst: 2 stepped series `TDST R`/`TDST S`, Dashed |
| C-11 | MA lines, 12 types | for each key: `toggle-{key}`, read period | one series per type titled `<TYPE> <p>`; distinct colours; ink(colour) > 0 each; lag ordering sanity via price-scale legend (TEMA/DEMA hug, FRAMA/T3 trail) |
| C-12 | Per-line MA frequency | `ma-add-sma` → second line 200, `ma-freq-sma-1` = weekly | titles `SMA 200` and `SMA 200W` coexist; W line has fewer distinct values; switching chart to weekly makes the W suffix disappear (no-op at/below bar freq); hourly chart: weekly resample no-op |
| C-13 | MA labels / price line per line | `ma-labels-sma-0`, `ma-pxline-sma-0` | `shownTitle` empty / `priceLineVisible` false only for that instance (`verify-charts-qol` already covers — reuse) |
| C-14 | Find Best MA | `find-best-ma-toggle`, `find-best-ma-mode-sr`, `find-best-ma-run`, then `find-best-ma-add-0` | rows ranked by score desc; add → the winner's series appears titled with its period; a DEMA/TEMA winner also adds (post-D2); existing lines of that type keep their freq/chrome (post-D2 `setMaLines`) |
| C-15 | MA-derived registry | `toggle-madist`, `toggle-maslope`, `toggle-ichimoku` + hide `senkouB` via components | madist pane with zero line + percentile band; maslope pane bps/bar with zero ref; ichimoku cloud ink delta, hidden part removes one series |
| C-16 | Ticker / frequency survival | with C-1..C-4 on: `next-ticker`; then `btn-freq-weekly` | overlays recompute (series count same class, prices differ); weekly recompute uses weekly bars (fewer pattern/level candidates, no error); hourly: S/R seeds skipped by the intraday guard, auto overlays still run |
| C-17 | Remove & clear | chip ✕ / `clear-all` | every detection series gone; `__chartsPanes` series count back to baseline |
| C-18 | Seeded overlays manager (in-Charts detection) | `seeded-overlays-manager` → `atl-overlay-n` 5, `atl-overlay-tf` daily, `atl-overlay-run`; then `atl-overlay-multi` on, `atl-overlay-max-diag` 4, `atl-overlay-max-horz` 3, run | single: 2 trendline seeds tagged `auto-trendline-single` appear in list + 2 series (+dotted future); multi: ≤4 diagonal + ≤3 horizontal, `seeds-hide-all` removes ink, `seeds-show-all` restores, `atl-overlay-clear` strips only `auto-trendline-*` sources, `seeds-delete-all` empties both persistent keys |

### L · Levels & Trendlines page (`/levels`)

| ID | Drive | Pass |
|---|---|---|
| L-1 | `cs-source-single`, `cs-single-ticker` = CVI, all six `cs-scan-*` on, `cs-run` | `cs-detect-summary` shows counts per method; `lt-det-row-CVI` present; `lt-combined-chart` has candles + ≥1 price line + ≥1 diagonal segment; no errors |
| L-2 | Horizontal only (others off), `sr-min-touches` 3 → 5 | row count non-increasing; every `sr-level-row` price within the lookback range; colour rule: rows above last close red, below green (DOM class or ink) |
| L-3 | MA levels: `sr-ma-type-sma` + `sr-ma-type-ema` only, `sr-ma-period-50` + `-200` | rows labelled `MA: SMA(50)…` only for the chosen 4 combos; chart draws the MA as a full `LineSeries` (not a flat price line); run time < 5 s single ticker |
| L-4 | Fib only | rows with fibLevel ∈ {.236,.382,.5,.618,.786}; Dashed price lines |
| L-5 | Trendlines: TradingView Trend Lines v2 only (no `tl-method` since 2026-10-27), `tl-tv-period` 10, `tl-filter-broken` | pivot-period knob present, rows returned; filter-broken hides `broken` rows; broken lines Dashed on chart |
| L-6 | Donchian `cs-donchian-55` + squeeze `cs-squeeze-pctile` 20 | crossing screener rows of both kinds with dates ≤ today, score ∈ (0,1]; `lt-future-bars` 60 extends the dotted projection |
| L-7 | `cs-timeframe` weekly, monthly | detection reruns on resampled bars, fewer rows, no errors |
| L-8 | Sorts + collapse | every `sr-sort-*` / `tl-sort-*` header reorders; `cs-detector-collapse` / `cs-screener-collapse` toggle |
| L-9 | Basket scope `cs-source-basket` (small throwaway basket via `/api/baskets`, deleted after) | one `lt-det-row-*` per ticker; `cs-stop` aborts mid-run |
| L-10 | Workspace state | reload → knobs + rows hydrate (`useWorkspaceState("levels-trendlines")`) — local only (workspace POST blocked on prod) |
| L-11 | D4 on this page | Trend toggles in the page's IndicatorsPanel either render on `lt-combined-chart` or are hidden |

### P · Pattern / fib / gap / auto-trendline pages

| ID | Page | Drive | Pass |
|---|---|---|---|
| P-1 | `/pattern-screener` | `select-basket` small, `cb-patterns-enabled`, `sl-pat-r2` .5, `btn-run` | rows with pattern name ∈ the 12 engine keys, confidence ≥ minConfidence, age ≤ `maxAgeBars`; `cb-pat-{id}` off removes that kind; channels on → channel rows with r² ≥ minR2 and containment ≥ .9; `btn-stop` aborts; config persists to `reit-viz.patternScreener.config.v1` |
| P-2 | `/pattern-screener` presets | `pattern-presets-*` save/apply | round-trip (server prefs blocked → localStorage fallback locally is acceptable) |
| P-3 | `/fib-analysis` | `fib-mode-tickers`, `freq-daily`, `fib-max-dist` 100, `fib-run` | rows sorted by abs distance; `fib-kind-extension` shows only 1.272/1.618/2.618; `fib-min-touches` 2 filters; `fib-expand-…` shows all 10 levels; `fib-only-bounces` filter |
| P-4 | `/fib-analysis` pairs | search "FR", `fib-mode-pairs`, run | ≥1 pair row; `fib-pair-open-…` opens `PairSeriesDetailOverlay` with fib `refLines` drawn |
| P-5 | `/gap-fill` | `gapfill-min-gap` 2, `gapfill-dir-up`, `gapfill-run` | rows with gap% ≥ 2, direction up, fill level > far edge; `gapfill-include-filled` adds filled rows |
| P-6 | `/auto-trendline-backtest` | `atl-scope-single`, `atl-tf-daily`, `atl-n` 5, `atl-run` | cross rows with kind ∈ 4 kinds, direction per map, fwd returns for 6 horizons; `atl-n-list` "5,10" doubles config rows |
| P-7 | Universal / MTF signals | `/universal-screener` `tech.ma_cross` 50/200, `tech.donchian_break`, `tech.td_setup9`; `/mtf-setups` `mtf-run` with a `macross` family condition | rows produced; dates align with a golden cross visible on Charts (spot-check one ticker: date of `SMA 50` crossing `SMA 200` from series data equals the row date ±1 bar) |

### M · Moving-average pages

| ID | Page | Drive | Pass |
|---|---|---|---|
| M-1 | `/ma-slope` | `freq-daily`, `fixed-ma-type` EMA 50, `run-scan` on a small scope; `tab-deep-dive`, `dd-ticker-input` PLD, `run-deep-dive` | scan table rows with events/side ≈ 8/yr for PLD EMA50 (~65/side over 4165 bars — regression anchor); deep-dive grid populated; `run-shootout` finishes (~55 s) with 7 methodology rows |
| M-2 | `/ma-slope` → Charts | `dd-send-to-charts` | sessionStorage `reit-viz:chart-signals:PLD` written; Charts shows ▲/▼ vertical ink at ≥ 3 event dates; label `MA Slope PLD EMA 50 daily · N inflections` |
| M-3 | `/ma-crossover` optimize | leg A `price_cross` SMA 50, leg B `ma_cross` 50/200, `ma-eval-run`; `grid-search-btn` | eval result with trade count > 0; grid rows per ticker; worker progress advances; `eval-frequency-weekly` changes counts |
| M-4 | `/ma-crossover` ↔ Charts consistency | take one golden-cross date from M-3; on Charts add SMA 50 + SMA 200 for that ticker | series data shows 50 > 200 first at that date ±1 bar (this is the D6 question in the wild — SMA must match exactly) |
| M-5 | `/dual-ma-optimizer` | default cfg, run quick grid | topK rows; best-config stats finite; DEMA/TEMA configs present; note if their signal dates differ from a Charts DEMA line (D6) |
| M-6 | Server presets | `GET /api/ma-optimizer-presets` | 200 JSON (not HTML); POST/DELETE round-trip on 5001 only |
| M-7 | `/val-rerate` critical anchor | `vrr-anchor-critical` | support/resistance columns show `S/R` / `SMA 200` / `Fib 0.618` / `52wk H/L` labels; reward:risk finite |

### H · Hand-offs into Charts

| ID | Path | Drive | Pass |
|---|---|---|---|
| H-1 | /levels → Charts levels | L-1 then `sr-send-charts-0` | `reit-viz-srlevel-persistent-v1` has the entry; Charts pane for that ticker draws a solid horizontal (or Dashed fib / MA line) + dotted future segment; one-shot key deleted after apply; `seeded-overlays-manager` lists it; re-navigating does not duplicate (dedup signature) |
| H-2 | /levels → Charts lines | `tl-send-charts-0` | trendline series at **raw** prices (adj→raw conversion: endpoint price equals the raw close within tolerance on the anchor date); registered as a drawing → `clear-all-drawings` removes it |
| H-3 | /levels crossing → Charts | `cs-send-…` | synthetic `horizontal` seed at `levelValueAtCross` |
| H-4 | /fib-analysis → Charts | `fib-send-…` / `fib-send-selected` | `type:"fib"` seeds; Dashed lines with `Fib 0.618`-style titles; extension seed accepted |
| H-5 | /gap-fill → Charts | `gapfill-send-…` | `gapzone` seed → solid fill line + dashed far edge + shaded band ink (green up / red down) |
| H-6 | /auto-trendline-backtest → Charts (D1) | `atl-row-overlay-0` | post-fix: Charts arrives with the fractal lines for that n/timeframe drawn (via seed protocol or a live consumer); pre-fix: document FAIL |
| H-7 | /pattern-screener → Charts (D7) | row chart button | lands on the ticker (`reit-viz.dashboard.pending-symbol` drained); pattern panel enabled and the same pattern kind present after rescan — if not, record the settings mismatch |
| H-8 | Pair hand-offs | MaSlope pair row, MTF pair row | `reit-viz:pair-to-charts` drained on mount (read-back null = success); RELVAL pane + signals on leg A |
| H-9 | Guards | send a level, open Charts on an hourly pane / a pane without `close` | seed not applied, no error, stays in persistent store for a qualifying pane |
| H-10 | Clear & TTL | `clear-seeded-overlays`; set `createdAt` 25 h old | all four keys cleared for that ticker; stale entries ignored on mount |

### X · Parity hosts

| ID | Host | Drive | Pass |
|---|---|---|---|
| X-1 | `/pairs` ratio chart | Trend toggles + patterns in the Pairs panel | same colours/styles as C-1..C-3, C-6 (highs=lows=closes); `reit-viz:patterns-*` events fire |
| X-2 | `/correlation` LWC grid | `toggle-sr-levels`, patterns | ChartPane draws; pattern settings under `corr:` keys don't leak into Charts' `reit-viz.patterns.v1` |
| X-3 | `/wall/:id/:page` tile | indicator preset with SMA 50/200 + S/R | tile draws lines; overview thumbnails unaffected |
| X-4 | PairDetailCharts overlay (e.g. from /fib-analysis or /heatmap) | panel Trend toggles | draws via ChartPane |
| X-5 | Band-renderer hosts (Macro, PremiumDiscount, RatesForward, Attribution, PD-subplots, /levels) — D4 | Trend toggles | decision recorded: either `renderBandIndicators` gains the four branches (closes-only detectors, like MiniChart) or the panel hides them via a `supportsTrend` prop; verify whichever shipped |
| X-6 | MA renderer parity | SMA 200 D + W on Macro and Pairs | both hosts show `SMA 200` and `SMA 200W` |

---

## 6 · Gotchas carried in from earlier work

- Prod Charts restores a dense server workspace with legacy bare-key panes; block GET+POST on workspaces/custom-charts for a clean mount, filter the probe's own `net::ERR_FAILED` console spam out of the error assertion.
- `reit-viz-srlevel-seeds-v1` is one-shot; assert on the `-persistent-v1` twin after navigation.
- Warm IDB cache finishes small scans before a poll sees the Stop button — detect completion by results-signature change.
- `[data-testid^="fib-send-"]` prefix-matches the disabled header button first; exclude `fib-send-selected`.
- Default `fib-max-dist` 3 % hides everything on tiny scopes — set 100.
- Charts data gates differ: MA/close overlays need `"N dates"`, candle/registry overlays need ink. Prod AVB has no workbook close.
- Hash navigation to a different family re-renders the same shell — use a fresh page per route.
- UnifiedTickerPicker commits on mousedown: real `input.click()` + Ctrl+A + `keyboard.type` + ArrowDown + Enter.
- Fib extensions are legitimately off-screen; assert via series, not ink.
- Markers and primitives are invisible to `__chartsPanes` — pixels are the only pass signal for them (same rule as the measure tool and crosshair work).

---

## 7 · Deliverables

1. Phase 0 commit: D1 consumer wired (or key removed), D2 map + `setMaLines`, D3 phantom keys removed, D5 script retargeted/deleted, D6 parity table added to §8, D4/D7 decision recorded in §8.
2. `verify-detect-engines.mts` (P0), `verify-detect-charts.mjs` (C), `verify-detect-pages.mjs` (L/P/M), `verify-detect-handoffs.mjs` (H), `verify-detect-parity.mjs` (X) — each with `BASE` env (5199 / prod) and the network-level write block.
3. This document updated per phase with counts (`n/n`) and commit hashes, same as the other plans; memory note `reit-viz-technical-detection-verify` on completion.

---

## 8 · Status

| Phase | Local | Prod | Commit | Notes |
|---|---|---|---|---|
| 0 · Engines + pre-flight | ✅ 43/43 (`verify-detect-engines.mts`) | n/a | (pending commit) | D6 parity table below; D1/D2/D3/D5/D8/D9/D11 fixed |
| 1 · Charts overlays | ✅ 51/52 → 50/52 (`verify-detect-charts.mjs`, 4 runs) | ✅ 52/52 (run 2, after C-6 hardening) | 689bac5 | misses = D10 React warning (low, every run) + D12 LWC "Value is null" on the weekly switch (2 of 4 runs); C-13 delegated to `verify-charts-qol.mjs` |
| 2 · Detection pages | ✅ 84/86 (`verify-detect-pages.mjs`, ~15 min; `ONLY=L|P|M` to subset) — both misses = M-6 (D14, server fix; only verifiable on a rebuilt container/prod) | ✅ 84/86 — **M-6/D14 confirmed fixed on prod** (autoincrement id 1, delete 200); the 2 misses were test heuristics (weekly found 20 levels vs daily 19; engine label "Head & Shoulders" vs the screener's "H&S" regex) — both relaxed in the suite | ad3c583 | notes: /levels `cs-lookback` defaulted to 1 bar (crossing tables empty until widened) — **changed to 20 in the follow-up** (saved workspaces keep their value); MA Slope shootout empties the config grid until a shootout row is picked; MA Crossover grid search only exists under `signal-type-combo`; M-4 cross-page date alignment closed by construction (P0-4 proves the optimizer's SMA is bit-identical to the chart's); P-6 sweep mode implemented in the follow-up (`atl-sweep` checkbox → `atl-n-list` "5,10": 4 → 8 rows, n ∈ {5,10}, n=5 subset identical to the single run) |
| 3 · Hand-offs | ✅ 54/54 (`verify-detect-handoffs.mjs`, run 5 incl. D7 geometry checks) | ✅ 53/53 (needs `NODE_TLS_REJECT_UNAUTHORIZED=0 QOL_API=https://45.63.20.126` for the throwaway-basket fetch; the old "Charts re-detects the same kind" check is now informational — the hit travels as seeded geometry) | 5a0c3b0 | D1 confirmed end-to-end (backtest row → Charts draws 2 fractal seeds); notes: /levels crossing screener defaults `cs-lookback`=1 so "No crossings" is the normal first impression (H-3 uses 60); pattern-screener CHANNEL hits have no Charts-side renderer (D7 second half); pair hand-offs keep `current-ticker` = leg A by design |
| 4 · Parity hosts | ✅ 22/22 (`verify-detect-parity.mjs`, run 6 after the D13 fix; ~8 min) | ✅ 22/22 | ad3c583 | X-1 Pairs 5/5, X-4 PairDetailCharts 3/3, X-6 MA freq parity 4/4, D4 table: all 7 band hosts draw all 4 Trend toggles; X-2/X-3 were D13. D4 decision: RENDER — `renderBandIndicators` now draws Fractal Lines / Auto Trendlines / S/R / Fib on closes (highs=lows=closes), same colours/styles as ChartPane and Pairs MiniChart |
| 5b · D10/D12 follow-up | ✅ 6/6 instrumented runs clean (hover before every switch; 52/52 each) | ✅ deploy run 36429149143 green, bundle `index-C7JjDdzN` → `index-BsVpI6kQ`; 2/2 prod runs 52/52; prefs unchanged | 6b12b2b | before the fix: 2 hits in 13 instrumented runs (runs 3 and 12, both at C-12 "chart daily"), plus run 13's CDP capture that gave the call chain |
| 6 · Cup & handle + flag family | ✅ 82/82 engines (P0-1b), charts 52/52, pages P 39/39, `verify-detect-newpatterns.mjs` 25/25 | ✅ deploy run 36465762819 green, bundle → `index-BAvelmR-`; newpatterns 25/25 (DLR cup hand-off, 11 seeds), charts 52/52; prefs byte-identical, baskets untouched | 4f95989 | `detectCups()` = ~equal pivot rims 20..300 bars apart, convex-parabola bowl (r² ≥ max(0.35, minR2)), bottom in the middle 60 %, ≥38 % of bars in the lowest 30 % of depth (V ≈ 30 %, parabola ≈ 55 %), handle ≥1.5 % and ≤ min(20 %, depth/2) within min(60, span/2) bars, completes on a close through the rim. `detectFlags()` = 3-bar tip after an efficient pole (net/path ≥ 0.55, rise ≥ 5 % and ≥ `poleMult`(5.5..3.0 by sensitivity)·median-move·√len), 5..40-bar channel fitted through the swing envelope, drift ∈ [−50 %, +5 %] of the pole, width ≤ 60 %, ≥90 % of closes inside; parallel → flag, converging → pennant; flag/pennant of one direction dedupe as one family. Real-data (99 workbook tickers, 500-bar lookback, sensitivity 60, uncapped): bull_flag 235, bear_flag 136, bull_pennant 91, bear_pennant 61, cup_handle 62, inv_cup_handle 103 vs double_top 663; avg 2 ms / ticker. Screener default `patternMaxBars` 120 drops cups longer than ~5 months — widen it for long cups. |
| 5 · Prod | n/a | ✅ deploy run 36410042193 green, bundle `index-He3up4DY` → `index-C7JjDdzN`; charts 52/52, handoffs 53/53, parity 22/22, pages 84/86 (heuristics); **prod prefs byte-identical before/after**; both throwaway baskets deleted (prod list back to the user's 2) | ad3c583 | Charts prod run 1 was 45/52 (C-6 cluster: the first rescan fired on a momentarily blank chart — prod's intermittent data load; C-16 = D12 once more); C-6 hardened to wait for candle ink + poll the count → run 2 clean |

### Phase 0 results (2026-09-28, local)

`npx tsx --tsconfig tsconfig.json verify-detect-engines.mts` → 43 passed, 0 failed.

P0-4 MA parity — max |Δ| after 4×period warm-up vs `maEngine.computeMaByType`, 500-bar random walk priced ≈ 100:

| Type | `maSweep.computeMA` | `movingAverages.computeMA` (DualMA) | `computeMa` (/levels) |
|---|---|---|---|
| SMA 20/50 | 0 | 2e-13 | 0 |
| EMA 20/50 | 0 | 0 | 0 |
| WMA 20/50 | 0 | 0 | 0 |
| HMA 20/50 | 0 | 1e-13 | n/a |
| DEMA 20/50 | n/a | 4.3e-3 / 5.4e-3 | n/a |
| TEMA 20/50 | n/a | 7.3e-3 / 2.6e-3 | n/a |

DEMA/TEMA differ by < 0.01 % of price after warm-up (seeding only). **D6 verdict: no fix** — signal
dates cannot move by a bar on that delta; optimizer/chart disagreement is not a practical risk.

Probe-found defects (all fixed in Phase 0 except D10): D8 screener pattern checkboxes inert,
D9 flat-side consolidation gate (triangles/rectangles undetectable on real prices), D11 in-Charts
seeded trendlines never drawn (missing per-bar slope).
