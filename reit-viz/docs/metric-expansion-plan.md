# Run price-only analyses on any metric: plan

> **STATUS: COMPLETE (2026-11-17).** M0 67ebdeb · M1 f4d33ca · M2 2abc130 · M3 6ce69b6 (+ Sigma fixes → ed94bc0) · M4 985a051 · M5 33be501 · M6 48d7c9a. Every phase prod-verified with price responses byte-identical to a pre-deploy snapshot. Out of scope (§6 "partial fit") remains for a later pass.

**Goal.** Thirteen analyses only run on **price** today. Each should also run on any metric the app holds: valuation multiples (P/FFO, P/AFFO, EV/EBITDA), yields and cap rates, estimates (FFO FY1/FY2), short interest, buy %, and macro series (10Y, 2s10s, CPI …). **Price stays the default everywhere**, so nothing changes until someone picks a metric.

**Scope.** All 13 "Good fit" items from the 2026-11-16 audit (§3). The "Partial fit" items are out of scope (listed in §6).

**Ground rules**
- The analysis runs on the chosen metric. **Anything that is a P&L or a "forward return" stays on price**, with the signal from the metric and the outcome from price. The Z-Score Optimizer already works this way (`lib/zscoreEngine.ts:96–129`, `metricVals` / `priceVals`).
- "Change" means the right thing for the metric (§1.2).
- Labels flip to match the metric: Bullish/Bearish becomes **Rising/Falling**, and becomes **Cheapening/Richening** for valuation metrics (§1.3).
- Persisted keys and existing saved presets are unchanged. A missing metric field means price.
- Every expanded page gets a regression test and a prod check.

---

## 1. Shared foundation (phase M0: build first, ship with no visible change)

> **M0 SHIPPED 67ebdeb (2026-11-16).** Prod price responses for /api/performance, monthly-seasonality, event-returns, seasonal-patterns and regimes are byte-identical to the pre-M0 baseline; `?metric=` works on prod (P/FFO FY2, Dividend Yield; names without the metric are flagged `noMetric`). Built: shared/metricChange.ts, shared/metricDensity.ts, server/perfCore.ts (perf helpers + ChangeSpec), client metricDirection / metricChangeClient / MetricChangeControl (unmounted), MetricPicker `includePrice`, fetchDailyMetric. Notes for later phases: Regimes metric runs default to % change (level mode is M2); the startup pre-warm records price runs only; units are derived client-side with the shared rules (workbook routes return bare arrays); SCAN_CACHE_MAX = 24 is worth watching once pages send metric runs.

### 1.1 Server: a metric-aware series in place of `raw.close`
- `server/routes.ts:1208` `encodedMetric(raw, metric)` already reads any stored metric, including derived and "Reported ·" series. Add a helper `seriesFor(raw, metric = "close")` that returns `raw.close` for price and `encodedMetric` otherwise.
- Use it in the five `/api/performance*` routes (periods ~6561, monthly ~6609, events ~6723, seasonal-patterns ~6789, seasonal-path ~6248, course study ~6820), in `/api/performance/group` (~6272) and in `loadRegimeUniverse` (~6404).
- Add `metric` and `change` to each route's request and to the `cachedScanRoute` key. The key already includes the body or query, so this mostly comes for free.
- **Off-universe and Yahoo names have price only.** Rows for them show "no {metric}" instead of silently falling back to price.

### 1.2 One definition of "change": `shared/metricChange.ts`
- `type ChangeMode = "pct" | "level"`. Reuse `ChangeUnit` / `changeScale` from `shared/macroRegimes.ts:27` (`"%chg" | "bp" | "pp"`).
- `defaultChangeMode(metric)`:
  - **price and multiples → % change.** P/FFO going 15× → 16.5× is +10%.
  - **yields, cap rates and other percent metrics → level change in bp** (dividend yield 4.0% → 4.5% is +50bp). Uses `isPercentMetric` (`lib/dataService.ts:424`) / `catalogIsPercent`.
  - **anything that can be ≤ 0** (spreads, revisions, 2s10s, growth rates) **→ level change**.
- `changeOf(a, b, mode)` returns null when undefined (start ≤ 0 in pct mode). It replaces the hard-coded `> 0` filters and divide-by-start code at: `perfReturn` (routes.ts ~6010), `seasonalRankSeries.ts:26`, `loadRegimeUniverse` (~6404), `MacroRegime.tsx:403`, Sigma's log-return builder.
- Units in headers follow the mode: "Avg window %" becomes "Avg window (bp)" for a yield.
- The user can override the default with a "Change: % / level" toggle shown next to the metric picker. It is hidden for price.

### 1.3 Direction and wording
- `getRerateMetric(key).lowIsCheap` (`lib/valuationRerate.ts:87`, also `valuationHighIsCheap` in `lib/rvVerdict.ts`) gives the direction.
- `directionWords(metric)`:
  - price: Bullish / Bearish (unchanged)
  - valuation metric: **Cheapening / Richening**. For a multiple, falling is cheapening; for a yield, rising is cheapening.
  - other metrics: **Rising / Falling**
- Seasonal, Sigma, Regimes and Event Study labels and colours use it.

### 1.4 Client: fetch any metric for the analyses
- Several loaders call `getMetricSeries(sym, "close")` with "close" hard-coded: `lib/seasonalRankSeries.ts:26`, `lib/pairLegSeries.ts:14`, `lib/perfPathsData.ts:45`, `pages/MacroRegime.tsx:1190`, Sigma `fetchMetricSeriesBatch("close")` (SigmaFamily.tsx:1092/1583). Thread a `metric` parameter through each.
- New `fetchDailyMetric(ticker, metric)` beside `fetchDailyAnySymbol` (`lib/mtfData.ts:108`). It returns the same `DailySeriesInput` shape with O = H = L = C = the metric, no volume, and `synthetic: true`, so code that needs OHLC or volume can refuse it. Used by MA Slope, Scanner and the optimizers.
- **Aligning to price dates:** for signal-on-metric / outcome-on-price, carry the metric forward onto the price dates (helper at `lib/universalSweep.ts:172`), as of the metric's own date, so no future value leaks backwards.

### 1.5 Guard for sparse, step-held data: `shared/metricDensity.ts`
- For a metric series, measure **how often it updates** (daily / semi-monthly short interest / monthly macro / quarterly fundamentals) and **the share of non-zero changes** in the window.
- Rules:
  - **Seasonality and σ studies** on series that update quarterly or less often: block with an explanation (the result would mostly reflect the reporting calendar).
  - **Monthly series:** allowed for monthly views only.
  - **Others:** warn below 50% non-zero changes.
  - Macro series use their release lag where known.
- A chip next to the picker shows the series' update frequency.

### 1.6 UI: one shared metric picker
- The shared `MetricPicker` (already on every metric dropdown) gets a "Price" entry at the top, which is the default.
- Saved in workspace and preset state as `metric` plus `changeMode`. An absent field means price.
- Wherever the page has a title or summary line, it names the metric ("Seasonal windows — P/FFO FY2 (% change)").
- Hints: each page's hint catalog gets `*-metric` and `*-change` entries.

### 1.7 Signal vs outcome split for strategy engines (needed by M4 / M5)
- Strategy engines take `signalSeries` (the metric, carried forward onto price dates) and `returnSeries` (price), modelled on `lib/zscoreEngine.ts`.
- Turn on the hidden `inputSelection.kind === "workbook"` path by passing MetricPicker-backed options to `InputSeriesSelector` (`lib/inputSeriesSelector.tsx:38–44`).
- **Fix the existing hidden bug in that path at the same time:** it currently uses metric values as traded prices, in DualMA (`DualMAOptimizer.tsx:486–492`), RSI Regime (`lib/rsiRegimeEngine.ts:145–159`), Momentum (`MomentumOptimizer.tsx:382–394`), Range (`lib/rangeEngine.ts:504`) and Fractal Trendline.

**M0 tests:** `scripts/test-metric-expansion-core.ts` covers `changeOf` / `defaultChangeMode` on price, multiples, yields and spreads; direction words; carrying forward onto price dates with no lookahead; density classification on synthetic daily, monthly and quarterly series; and `seriesFor("close")` matching `raw.close` byte for byte.

---

## 2. Phases

Order follows value ÷ effort and shared dependencies. Each phase: build → tests → local crawl → push → prod check.

| Phase | Items | Depends on |
|---|---|---|
| **M0** | Shared foundation (§1.1–1.6) | — |
| **M1** | Seasonal Patterns + Upcoming Windows + seasonal path (§3.1), Seasonal Rank (§3.3), Group calls (§3.5) | M0 |
| **M2** | Periods / Quarterly / Monthly / Events + Path sparklines (§3.2), Regimes outcome (§3.4) | M0 (server) |
| **M3** | Sigma (§3.6), Macro Sensitivity (§3.7), Macro Regime quadrants (§3.8) | M0 |
| **M4** | Event Study outcome + metric-condition trigger (§3.9) | M0, §1.4 |
| **M5** | Signal vs outcome split (§1.7) → the six optimizers (§3.10), Scanner (§3.11), MA Slope (§3.12) | M0, §1.7 |
| **M6** | Universal Screener valuation signals (§3.13) | M0 |

M2, M3 and M6 are independent of each other after M0 and can run in parallel.

---

## 3. Per-item specs

### 3.1 Performance › Seasonal Patterns, Upcoming Windows, seasonal path (M1)

> **M1 SHIPPED f4d33ca (2026-11-16)** with §3.3 and §3.5: toolbar "Run on" control on the Seasonal views (other views show "price only for now"); units follow the change rule; Top Cheapening/Richening (valuation) or Rising/Falling windows; client-side density gate (5-name sample, majority verdict) blocks quarterly series and warns on sparse ones; Seasonal Rank + Validate + group calls use the same change rule; basket/pair rows are price only for now; seasonal-upcoming alerts can carry a metric. Prod: price responses byte-identical; P/FFO FY2, Dividend Yield and the quarterly block verified in the browser. Known gaps: static SEASONAL_WINDOW_COLUMNS filter labels still say "%"; opening the page from a metric alert lands on price; path sparklines hidden in level mode.
- **Now:** `perfFillSeasonalRow(row, decodeMetricToMap(raw.close), …)` at routes.ts ~6789; seasonal-path ~6248; course study ~6820. The engine (`shared/seasonalScan` `scanSeasonalWindows(years, returnFor, …)`) doesn't care what series it gets; only `returnFor` (`perfReturn`, percent change) does.
- **Change:**
  - `returnFor` uses `changeOf(…, mode)`.
  - The Performance toolbar gets the metric picker and the Change toggle, sent to `/api/performance/seasonal-patterns` and seasonal-path.
  - Upcoming Windows, Top Bullish/Bearish and the path panel inherit it. "Bullish/Bearish" uses `directionWords`, so on P/FFO the tables read "Top cheapening windows" and "Top richening windows".
  - Units in headers follow the mode (§1.2).
- **Guard:** quarterly series are blocked (§1.5); short interest (semi-monthly) gets a warning.
- **Course check** ("Seasonal: on track?"): runs on the same metric.
- **Tests:** a synthetic metric with a planted March rise shows up as a rising window. A yield in level mode reports bp. Price output is unchanged before vs after (snapshot of one ticker's rows).

### 3.2 Performance › Periods / Quarterly / Monthly / Events, Path sparklines (M2)

> **M2 SHIPPED 2abc130 (2026-11-16)** with §3.4: one "Run on" control across all Performance views; cells/headers/heat in the metric unit, Monthly touch threshold in the change unit, monthly-view density gate; basket rows on the weighted basket metric series, pair rows price only; path sparklines/panels work in level mode (summed). Regimes outcome on any metric incl. level mode (summed, not compounded) across stats, after-start, course, luck, rank, Validate, sensitivity; regime-flip alerts can carry a metric. Fixed an M1 bug: client-side changes on decimal-stored percent metrics (yields) were 100× too large — metricView().spec now uses clientSeriesChangeSpec. Prod: price responses byte-identical; Periods/Monthly/Events/Regimes on Dividend Yield verified in the browser. Data note: MPT Dividend Yield shows a ~+1,230bp 1M move on both server and client — a data issue, not scaling.
- **Now:** routes.ts ~6561 (periods/quarterly), ~6609 (monthly `perfMonthStats`; "touched ±X%" uses the intra-month high of closes), ~6723 (events). Group route ~6272 uses Yahoo closes. Baskets and pairs: `getBasketOhlc` (PerfFamily.tsx:1142), `loadLegCloses` (:1164). Sparklines: `lib/perfPathsData.ts:45`.
- **Change:**
  - Same metric and change parameters on all four routes and the group route.
  - "Touched ±X%" becomes "touched ±X bp" in level mode.
  - **Baskets:** use the existing basket metric series (`lib/basketMetricSeries`). **Pairs:** the A ÷ B ratio of the metric.
  - Events (macro-print windows) answer "how P/FFO or the 10Y moves around CPI/FOMC".
- **Tests:** level-mode monthly stats on a synthetic yield; basket and pair rows on a metric; price output unchanged.

### 3.3 Performance › Seasonal Rank (M1)
- **Now:** `lib/seasonalRankSeries.ts:26` `getMetricSeries(symbol, "close")` filtered to `> 0`. `shared/seasonalRank` `buildReturnTable({date, close})` builds percent returns.
- **Change:**
  - Pass the metric; drop the `> 0` filter in level mode; `buildReturnTable` takes a change mode.
  - **Validate:** the calendar placebo and random-walk null (`dailyVol`) must use the same change definition.
  - Rank Matrix's seasonal ranking stays on price.
- **Tests:** a planted seasonal metric ranks top in-sample; placebo and random-walk t near 0; price unchanged.

### 3.4 Performance › Regimes, outcome side (M2)
- **Now:** the driver is already any FRED or custom series. The outcome comes from ticker closes via `loadRegimeUniverse` (routes.ts ~6404, `c > 0`) → `dailyReturns`.
- **Change:**
  - Outcome metric picker + change mode, answering "what does P/FFO / FFO FY2 / short interest do in rising-10Y regimes". Reuse `ChangeUnit` (bp / pp / %chg).
  - Optionally a ticker metric as the driver too (a level series such as a basket's average P/FFO). Stretch goal.
- Validate, luck odds and the Charts shading follow the outcome metric.
- **Tests:** a synthetic outcome that rises only in regime A gives a positive gap; price unchanged.

### 3.5 Performance › Group calls (M1)
- **Now:** `lib/pairLegSeries.ts:14` `fetchLeg` → `getMetricSeries(sym, "close")`, called from PerfFamily.tsx ~1423.
- **Change:** thread the page's metric and change mode through `fetchLeg`. Group calls then work on the metric automatically for both Seasonal and Perf.
- **Tests:** existing `test-seasonal-group-calls` / `test-perf-group-validate`, plus one metric case.

### 3.6 Event Lab › Sigma (M3)

> **M3 SHIPPED 6ce69b6 + Sigma fixes badf0b2 / fd8d948 / e364831 / ed94bc0 (2026-11-17)** with §3.7 and §3.8. Sigma: σ of the chosen change (bp vol for yields), density floor = 60% of the window (15–60; a fixed 60 refused every metric on 30/60d lookbacks), SPY/VNQ stay on price. Macro Sensitivity: Y metric (β in bp of Y per bp). Macro Regime: quadrant stats in the metric unit, Sharpe hidden in level mode. Post-deploy prod check caught Sigma showing PRICE rows under metric headers; fixed with a history-run token, quote merges tied to the run and to the CURRENT metric (ref), and clearing the table on a metric switch so the loading state shows. Prod: price perf responses byte-identical; Sigma (P/FFO, Dividend Yield), Macro Sensitivity and Macro Regime on Dividend Yield verified.
- **Now:** SigmaFamily.tsx:1092 `fetchMetricSeriesBatch("close", minBars)`, :1583 `fetchMetricSeries(t.ticker, "close")`, :1283 `loadBars` for names outside the universe. SigmaAnalogPanel's past moves.
- **Change:**
  - Metric picker. σ is σ of the chosen change (log return for price and multiples, level change in bp for yields and spreads).
  - Live, Period, Earnings and past-moves modes all follow it. Earnings mode on a metric answers "how much did P/FFO re-rate on prints".
  - Benchmark rows (SPY/VNQ) stay on price and are labelled as such.
- **Guard:** step-held series give σ ≈ 0 and then spikes. Require ≥ 60 non-zero changes in the lookback, otherwise "—" with the reason.
- **Tests:** a planted 3σ level move on a synthetic yield is flagged; a quarterly series is refused; price unchanged.

### 3.7 Macro › Sensitivity (M3)
- **Now:** Y = the stock's price (`lib/macroSensEngine.ts:156` `fetchTickerOHLCV`). The factor is FRED or a ticker's price (:114).
- **Change:**
  - **Y metric picker:** Y = ΔP/FFO, Δdividend yield or Δimplied cap rate, answering "how much does the multiple move per 10Y move".
  - Factor optionally a ticker metric too. Beta units follow both change modes ("bp of yield per bp of 10Y", "% of P/FFO per bp").
  - Monthly and quarterly sampling (`samplePeriods`) already suits sparse metrics; allow quarterly series only at quarterly sampling.
- **Tests:** a synthetic Y = 2 × factor + noise recovers beta 2 in level units.

### 3.8 Macro › Regime quadrants (M3)
- **Now:** `pages/MacroRegime.tsx:1190` `getMetricSeriesForTickers(tickers, ["close"])` (fallback :1198). `computeTickerRegimeStats` (:395–425) computes monthly percent change and requires > 0.
- **Change:** pass the metric and use `changeOf`; "Ann. return in regime %" becomes "Avg monthly change (bp)" etc. by mode.
- **Tests:** level-mode quadrant stats on a synthetic yield; price unchanged.

### 3.9 Event Lab › Event Study (M4)

> **M4 SHIPPED 985a051 (2026-11-17).** Outcome control (forward stats/paths/aggregate/per-ticker in the metric unit; "% cheapened/richened"; gap trigger disabled for metric outcomes) and a "Metric condition" trigger (cross level, z ≥/≤ k, σ move ≥ k, 52-week high/low; own dates, no lookahead; new cooldown, default 10 bars; density gate). Still price-only: pairs/pair sets, Move Inspector + its std-dev table, Biggest moves; Sigma→Study hand-off resets to price. Prod: perf price responses byte-identical; Dividend Yield outcome and a P/FFO z ≤ −2 trigger (18 events) verified in the browser.
- **Now:** outcome = price (StudyFamily.tsx:829–837 `getTickerSlim(["close","open"])`, :910 universe, :938 `loadBars`). Triggers are price technicals (`lib/eventSources.ts:25`: sigma, 52w high/low, gap), the calendar, and fundamental Concept/Guidance prints.
- **Change:**
  - (a) **Outcome metric:** what P/FFO, FFO FY2 or short interest does after earnings / FOMC / a price trigger. Open-based outcomes and the gap trigger are disabled for metrics.
  - (b) **New "Metric condition" trigger:** any metric crosses a threshold / z ≥ k / σ move ≥ k / hits a 52-week high or low. Reuse the `fundSeriesMetric` fetch pattern, and record events on the metric's own dates (no lookahead).
- **Tests:** a planted trigger produces the expected events; outcome-on-metric forward changes are correct in both modes.

### 3.10 Optimizers: MA Crossover, ROC, Dual MA, RSI Regime, Momentum, Range (M5)

> **M5 SHIPPED 33be501 (2026-11-17)** with §1.7, §3.11, §3.12. lib/signalSeries.ts splits signal (metric, carried forward, no lookahead) from outcomes (price). Input Series "Metric…" on MA Crossover (added to the Optimize tab — it had no picker there), ROC, Dual MA, Momentum, RSI Regime, Range, Fractal Trendline; hidden workbook path that traded the metric fixed (Range ignored it). Scanner buckets and MA Slope turns on the metric, outcomes on price; hourly disabled for metrics. Metric universe scans load the metric in ONE batch request (per-name loads took 5+ min); metric values no longer shown with "$". Prod: price perf responses byte-identical; MA Crossover, Scanner and MA Slope deep dive on P/FFO FY2 verified. Known: ROC monthly signal indices not mapped back to daily (pre-existing); MA Slope→MA Cross handoff carries no metric; Scanner pairs stay on price.
- **Now:**
  - `lib/maCrossEngine.ts:116`
  - `lib/rocEngine.ts:121`
  - DualMA (`DualMAOptimizer.tsx:486–492`), RSI Regime (`lib/rsiRegimeEngine.ts:145–159`), Momentum (`MomentumOptimizer.tsx:382–394`) and Range (`lib/rangeEngine.ts:504`) each have a hidden metric path.
- **Change (after §1.7):**
  - The signal is computed on the metric; entries, hit rates, forward returns and P&L on price.
  - The Input Series picker offers metrics.
  - Result tables state "Signal on {metric} · returns on price".
  - Weekly and monthly resampling on step-held series is fine.
- **New screens this enables:** ROC on FFO FY2 = estimate-revision momentum; ROC on P/FFO = re-rating momentum; MA cross on short interest; RSI regime on 2s10s.
- Plot on Charts and Screen config carry the metric. Alert specs gain an optional `metric` (absent = price).
- **Tests per engine:** signal on a planted metric with returns on a separate price series gives P&L from price; a price-only run is unchanged.

### 3.11 Scanner (M5)
- **Now:** `lib/scannerEngine.ts:64–66` `loadScannerPrices` (closes, > 0, ≥ 250 bars); Yahoo path :72–76.
- **Change:**
  - Signal buckets (rolling z, distance from 200d MA, RSI, percentile) on the metric; forward-return buckets stay on price.
  - "z of P/FFO" is the classic valuation scan. The Trade label uses direction words.
  - Replay and the scanner alert pass the metric.
- **Tests:** existing `test-scanner-*`, plus metric signal / price outcome.

### 3.12 MA Slope (M5)
- **Now:** `lib/maSlopeData.ts:172–175` `fetchDailyAnySymbol` (adjusted closes).
- **Change:**
  - Slope flips computed on the metric (via `fetchDailyMetric`); edge, t and score stay on price returns.
  - Hourly mode is disabled for metrics. The MA Slope ↔ MA Cross handoff carries the metric.
- **Tests:** planted slope turns on a metric; edge measured on price.

### 3.13 Universal Screener › valuation signals (M6)

> **M6 SHIPPED 48d7c9a (2026-11-17).** Opt-in "Valuation z (any metric)" (val.any_z), metric picked in the Signals popover, oriented by lowIsCheap; metric carried in the preset id (bare = P/FFO FY2); causality audit extended (0 non-causal of 50). Limits: one metric per sweep; quarterly series not blocked in the picker.
- **Now:** a fixed list in `lib/universalSignalCatalog.ts:1506–1545` (`valuationZSignal` for P/FFO FY2, EV/EBITDA FY2, FFO Yield FY2; dividend-yield percentile).
- **Change:** `valuationZSignal({metric})` already takes the metric. Add a "Valuation z (any metric)" signal with a metric parameter in the signal's settings, oriented by `getRerateMetric().lowIsCheap`. The fixed four remain for saved presets.
- **Tests:** the catalog causality audit (no lookahead) passes for the new signal on two metrics.

---

## 4. Verification (every phase)
1. `npx tsc --noEmit -p .` and `npx tsx scripts/test-hints.ts` from reit-viz/.
2. The phase's `scripts/test-metric-*.ts` plus the existing suites for the touched engines. **Price-unchanged snapshots** for every expanded analysis.
3. Local crawl with headless Chrome on 5210 (`VERIFY_API` proxy). For each expanded page: run once on price, once on P/FFO FY2, once on Dividend Yield. Check no errors, units in headers match the change mode, direction words flip, and blocked or warned states appear on a quarterly series.
4. Push, wait for the deploy, then repeat the step-3 checks on prod (https://45-63-20-126.sslip.io; ~45 s per page; one browser per page).
5. Server routes: call `/api/performance/*` directly on prod with and without `metric` and compare the price response to before (it should be identical).

---

## 5. Risks and decisions

**Risks**
- **Server cache size.** Metric × change × parameters multiplies cached scan entries. `SCAN_CACHE_MAX` may need raising, or metric runs may need a shorter TTL.
- **Compute time.** Performance scans across the universe already take ~45 s cold on prod. Metric runs don't use the price pre-warm, so the first run per metric is cold.
- **Lookahead.** Fundamentals and estimates must be used as of their own dates when carried forward onto price dates. The M0 tests guard this.
- **Coverage gaps.** Some names lack a metric (Global / off-universe). Show "no {metric}" per row and never fall back to price silently.
- **Alerts.** Alert specs get an optional `metric`. Existing alerts have none, so they stay on price.

**Open decisions (defaults in bold)**
1. Quarterly-series seasonality: **block** (alternative: allow with a warning).
2. Change-mode default for percent metrics: **level in bp** (alternative: pp).
3. Direction words for valuation metrics: **Cheapening/Richening** (alternative: Rising/Falling everywhere).
4. Optimizers on a metric: **signal on metric, returns on price** (alternative: also offer "returns on the metric itself", e.g. for trading a pair ratio, as a later option).

## 6. Out of scope (the audit's "Partial fit" list, for a later pass)
Earnings reaction (post-print path only), Drivers (re-rate as Y), PCA returns mode, Levels & Trendlines (horizontal levels), Fractal Trendline, HARSI, Oscillators (EWO / close-only stochastic), Slow Stoch, Combo, Similar Setups / Setups Screener (add metric features), Universal technical signals on a metric, Trend Template, Fib, Yield Corr, MTF Setups, Analogs outcome-as-metric.
