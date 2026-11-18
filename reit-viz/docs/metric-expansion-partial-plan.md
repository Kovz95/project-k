# Metric expansion, round 2: the "partial fit" pages

**Goal.** Bring metric support to the pages the 2026-11-16 audit rated **Partial fit**: only *part* of each page makes sense on a non-price metric. Round 1 (docs/metric-expansion-plan.md, M0–M6, complete) covered the clean "Good fit" pages. This round reuses that foundation and its rules unchanged.

**Rules carried over from round 1** (all were learned the hard way):
- **Price stays the default.** An absent `metric` means price, saved presets load unchanged, and price output must be **bit-identical** (verbatim copies of the old code in every test) and **byte-identical on prod** (pre/post-deploy snapshot).
- **Signal or analysis on the metric; P&L and forward returns on PRICE,** unless the page's question is explicitly about the metric's own path (e.g. "what does P/FFO do after a print").
- **Change rules** (shared/metricChange.ts): % for price and multiples, bp level for yields and cap rates, level for series that can go ≤ 0. Client specs come from `metricView().spec` / `clientSeriesChangeSpec` (**the ×100 yield gotcha**).
- **Direction words** (lib/metricView.ts): Bullish/Bearish for price; Cheapening/Richening for valuation metrics; Rising/Falling for everything else.
- **Density guard** (shared/metricDensity.ts): block quarterly-or-sparser series for daily studies; warn on sparse ones.
- **Metric-switch hygiene:** tag runs and drop stale results; never merge price-only data (quotes, OHLC) into metric rows; clear the table on a switch so the loading state shows.
- **Universe scans batch-load the metric** (`getMetricSeriesForTickers` / `primeDailyMetrics`). Never fetch it name by name.
- **Verify on prod after every phase,** waiting for the metric run itself rather than a "Loading" label.

Shared building blocks already available: `metricView`, `MetricChangeControl`, MetricPicker `includePrice`, `fetchDailyMetric` (synthetic OHLC, `synthetic: true`), `carryForwardOntoDates`, `lib/signalSeries.ts` (signal/price split), `lib/metricOnPrice.ts`, `densityGate`, `sigmaMinChanges`.

---

## 1. Scope and verdicts

| # | Page | What can run on a metric | What stays price-only, and why | Value | Effort |
|---|---|---|---|---|---|
| P1 | **Event Lab › Earnings reaction** | The post-print **path** and forward stats of a metric: FFO FY2 revision path after a print, P/FFO re-rate, short-interest change | Reaction day, open gap, BMO/AMC timing, the Follow/Fade thresholds (tuned for price %) | High | M |
| P2 | **Event Lab › Drivers** | **Y = a metric's change across the print** (P/FFO re-rate, FY2 revision) instead of the price reaction | "Open gap" horizon | High | M |
| P3 | **PCA › returns mode** | PCA of **metric changes** across names (a common valuation factor); loadings, explained variance, residual s-score and half-life on the metric | Needs dense, aligned series, so quarterly series are refused | Medium–High | M |
| P4 | **Oscillators › EWO** | Elliott Wave Oscillator (MA5 − MA35) uses closes only, so the signal can run on the metric, with outcomes on price | Stochastic %K/%D needs high/low; offer a **close-only stochastic** variant (position in the N-day range of the metric) | Medium | S–M |
| P5 | **Slow Stoch Optimizer** | Close-only slow stochastic on the metric, outcomes on price | True high/low stochastic | Medium | S–M |
| P6 | **HARSI Optimizer + MTF Deciles** | Heikin-Ashi RSI from closes (opens are already approximated) on the metric, outcomes on price | Nothing extra, but the Deciles weekly/daily grid needs dense series | Medium | S |
| P7 | **Fractal Trendline Backtest** | The engine already reads a metric in single mode, and the picker was wired in M5. Extend it to **universe** mode via batch loading | Nothing | Low–Medium | S |
| P8 | **Levels & Trendlines** | **Horizontal levels** via the close-only feed trick, and MA crossings, on dense metrics. Overlaps with Re-rate + Residence bands, so keep it narrow | Diagonal trendlines and chart patterns (need OHLC) | Low–Medium | M |
| P9 | **Combo Optimizer** | Close-based legs (MA, ROC, z, RSI-on-close) on the metric, outcomes on price | Volume/OHLC legs (TVA, gaps, candle-based) are disabled for metric runs | Medium | M |
| P10 | **Analogs › result side** | Conditions already take any metric. Add **outcome = a metric's forward change** (e.g. what P/FFO did after setups like today's) | Nothing | Medium | S–M |
| P11 | **Trend Template** | Criteria C1–C7 (MA stack, 52w position, MA slope) on a metric = an "estimate uptrend" screen on FFO FY2 | C8 relative strength (a price-relative concept) is greyed out for metric runs | Low | S–M |
| P12 | **Fib Analysis** | Close-only swing detection on dense metrics (yields, 10Y) | Low value; ship only if cheap | Low | S–M |
| P13 | **Similar Setups / Setups Screener** | **Add** metric features (z of P/FFO, revision momentum) **alongside** price features. Not a replacement, since TVA and other features need OHLC/volume | Price/volume features stay | Medium | L |
| P14 | **Universal Screener › technical signals on a metric source** | Close-only technical signals (MA cross, ROC, RSI-on-close, z) computed on a chosen metric; forward returns on price | OHLC/volume/gap signals | Medium | L |
| P15 | **MTF Setups** | Daily-and-up close-only conditions | Hourly bars, OHLC conditions | Low | L |
| P16 | **Yield Corr** | Rebuilding its dataset per metric is better done in Macro Sensitivity (already multi-metric since M3) | — | Low | L, **recommend dropping** |

**Recommendation:** P1–P7 and P10 first, then P9, P8 and P11; P12–P15 only if wanted. Drop P16 and point users to Macro Sensitivity.

---

## 2. Phases

| Phase | Items | Why grouped |
|---|---|---|
| **R1** | P1 Earnings path, P2 Drivers re-rate | The same "metric across a print" engine piece; highest value |
| **R2** | P4 EWO + close-only stochastic, P5 Slow Stoch, P6 HARSI | Oscillator family; all reuse `lib/signalSeries.ts` from M5 |
| **R3** | P3 PCA returns on metrics, P10 Analogs outcome-as-metric | Cross-sectional / outcome-side additions |
| **R4** | P7 Fractal universe, P9 Combo close-legs | Finishes the optimizer family |
| **R5** | P8 Levels horizontal-only, P11 Trend Template | Narrow technical pickups |
| **R6** (optional) | P12 Fib, P13 Similar Setups features, P14 Universal technical-on-metric, P15 MTF | Large or low-value; each needs its own go/no-go |

Each phase: build → regression test (price bit-identical, metric correctness, ×100 yield check) → local browser check on price, P/FFO FY2, Dividend Yield and a quarterly series → pre-deploy prod snapshot → push → byte-identical compare and prod browser check.

---

## 3. Per-item specs

### P1. Earnings reaction: post-print path on a metric (R1)

> **R1 SHIPPED ad1e32b (2026-11-17)** with P2. Metric change measured from the last value before the reaction bar (so the print jump counts). Earnings: Follow/Fade hidden on a metric, the alert refuses to save on a metric, run-up and reaction/gap stay price. Drivers: Open gap / Excess vs disabled on a metric. Prod: price perf responses byte-identical; Earnings on FFO FY2 (14d median +1.23%, 78% rose) and Drivers re-rate on P/FFO FY2 verified. Known: step-held estimates are carried flat past the workbook end, so a print in the last day or two reads "no revision yet".
- **Now:** lib/earningsReaction.ts loads price via fetchDailyAnySymbol (~574) and adjusted closes (~588). Matched prints, the Screen and the Playbook all measure price.
- **Change:**
  - Add a "Measure" control (MetricChangeControl, Price default). On a metric:
    - the average path after prints, forward stats ("Fwd {h}d (bp)" etc.) and "% rose / cheapened / richened" measure the metric's change from the print date;
    - reaction-day, open-gap and BMO/AMC columns show "price only" (not blank) with a hover;
    - Follow/Fade verdicts are hidden (thresholds are price-tuned), with a note.
  - Print dates stay authoritative (FMP).
  - Pooled peers use the same metric.
- **Guard:** step-held estimates (FFO FY2) are expected to jump at prints. That is the point here, so the density gate is **not** applied to this page. The metric is read as of each date, with no lookahead.
- **Tests:** a planted post-print FY2 revision path appears in bp/% correctly; the price path is bit-identical.

### P2. Drivers: re-rate as Y (R1)
- **Now:** X = any reported KPI. Y = price reaction (lib/fundamentalDrivers.ts `loadPrintEvents` ~369).
- **Change:**
  - Add a "Reaction measured on" control. Y becomes the metric's change across the print (pre-print value vs value h days after), e.g. P/FFO re-rate or FY2 revision %.
  - Slope, correlation, rank correlation, t, % same direction and implied reaction all follow, with units in headers ("Re-rate per +1σ (%)", "(bp)" for yields).
  - The "Open gap" horizon is disabled on a metric.
  - The pooled view keeps raw readings (fixed in 1b12b01).
- **Tests:** synthetic Y = 2 × X-z gives slope ≈ 2 in metric units; the price path is bit-identical.

### P3. PCA: returns mode on metric changes (R3)

> **R3 SHIPPED afd0c118 + 42ad5080 (2026-11-18), prod-verified,** with P10. The fix commit makes Run wait for the outcome metric: on prod, Run right after picking a metric used to error with "Still loading".
> - **PCA:** returns modes (Factors / Clustering / Residual) get a **Series** control (Price default; `pca-series-*`).
>   - Metric runs are workbook-only, with one batch load (`buildMetricMatrix`).
>   - Changes come from `toMetricChanges`: % mode is exactly the price path's log changes, level mode is Δ × scale (bp for yields).
>   - Names are dropped (and listed) when the density gate blocks them (quarterly / monthly / barely moving) or when their own observations cover under 70% of the common window (`thinCoverage`).
>   - Loadings, scree and residual s-score / half-life all run on the metric.
> - **Analogs:** an **Outcome measured on** control (`analogs-outcome-*`).
>   - Forward stats, path, histogram, the regime split and peers all measure the metric's change in its unit, and "vs normal" is the metric's own every-day change.
>   - Compare with is off on a metric, and a pair run stays price.
>   - Peers batch-load the metric, and non-workbook peers are left out.
>   - Quarterly series are refused.
> - **Tests:** `scripts/test-metric-r3.ts`, 24 checks.
>   - Price is bit-identical to the pre-R3 engine and pool (fixtures in `scripts/fixtures/metric-r3-old/`).
>   - Planted % and bp outcomes are exact, a planted PCA factor is recovered (|corr| 0.998), and the ×100 gotcha is covered.
> - **Local browser check:** PCA on P/FFO FY2 (72 names) and Dividend Yield (bp; AHR, LINE dropped as sparse); Analogs on both.
> - **Known:** P/FFO loadings sit close to price, because FY2 FFO is step-held, so the multiple's daily moves are mostly price.
- **Now:** pages/PCA.tsx loads closes (~873, `getMetricSeries(..., "close")`); the residual table now has the OU s-score (07ec643).
- **Change:**
  - In returns mode, the "Series" picker (Price default) runs PCA on the chosen metric's changes per the change rule, after aligning names on common dates.
  - Loadings and explained variance get labelled "factors of P/FFO changes".
  - The residual s-score and half-life run on the metric's cumulative residual.
- **Guard:** densityGate blocks quarterly series. Require ≥ 70% common non-missing dates; list the names dropped.
- **Batch-load** the metric (getMetricSeriesForTickers).
- **Tests:** a planted common factor in synthetic metric changes is recovered as PC1; the price path is bit-identical.

### P4. Oscillators: EWO on a metric + close-only stochastic (R2)

> **R2 SHIPPED e277952 (2026-11-17)** with P5 and P6. lib/signalSeries.ts gains primeSignalMetric (batch) + closeOnlyBars; Oscillators gets an Input Series picker and a "Stochastic (close-only)" range mode (locked on a metric, opt-in on price); Slow Stoch and HARSI on a metric; MTF Deciles signalMetric with density gate. Score cell rounded to 1 decimal. Prod: price perf responses byte-identical; all four views verified on P/FFO FY2. Known: the Charts slowstoch indicator is still high/low (identical on a metric series); Slow Stoch Evaluate still ignores W-on-D.
- **Now:** lib/oscillatorsEngine.ts (~100), price OHLC.
- **Change:**
  - Input Series gets "Metric…" (the M5 `allowMetric` pattern, `lib/signalSeries.ts` split). EWO runs on the metric; outcomes stay on price.
  - Add a **"Stochastic (close-only)"** mode: %K = position of the close (or metric) within its own N-bar close range. It's available on price too, so it gets labelled clearly. A metric run auto-selects it, and true high/low stochastic is disabled for metrics.
- **Tests:** a planted EWO cross on the metric gives P&L from price; the close-only stochastic equals the high/low version on series where H = L = C; the price path is bit-identical.

### P5. Slow Stoch Optimizer (R2)
- **Now:** lib/slowStochEngine.ts (~31).
- **Change:** same as P4: close-only slow stochastic on the metric, outcomes on price, `allowMetric` on the Input Series picker. Its workers carry the price array (see the M5 payload pattern).
- **Tests:** as P4.

### P6. HARSI Optimizer + MTF Deciles (R2)
- **Now:** lib/harsiEngine.ts (~171), with opens approximated from closes already.
- **Change:**
  - Optimizer: `allowMetric`; HA-RSI is computed from the metric closes; outcomes stay on price.
  - Deciles view: a metric picker; the weekly × daily grid is computed on the metric; forward returns on price.
  - The density gate blocks monthly and quarterly series for the daily grid.
- **Tests:** planted decile structure on the metric; the price path is bit-identical.

### P7. Fractal Trendline Backtest: universe mode (R4)

> **R4 SHIPPED 2dc6ac32 (2026-11-18), prod-verified,** with P9. On prod, ADC's Fractal universe rows on P/FFO FY2 equal a single-mode run, and Combo on P/FFO FY2 returns combos.
> - **P7 Fractal backtest:** universe mode shows the Input Series picker (`atb-universe-input`) and runs the metric through the single-mode M5 path. The page batch-loads the metric before the scan (`primeSignalMetric`), and the nightly alert adapter does the same. Pairs and baskets stay price.
> - **P9 Combo:** every Combo leg (RSI, ROC, price-vs-MA, MA cross, MA slope) reads closes only, so all of them run on a metric and none had to be disabled.
>   - `loadComboInput` returns the metric as the signal plus the traded `price`.
>   - The sweep payload's `outcomeRaw` / `outcomePrices` feed every forward profile, so P&L, hit rate, Trigger-alone hit and Hit lift are all on price.
>   - Evaluate trades and the hit-conditions context read price. The Screen and its nightly alert (`evalComboScreenTicker`) return price for outcomes.
>   - A metric switch clears results and drops a run in flight.
>   - Fixed a stale-closure bug along the way: `handleRun` didn't list `inputSelection` in its deps.
> - **Tests:** `scripts/test-metric-r4.ts`, 11 checks.
>   - Price sweeps are bit-identical to the pre-R4 fixture (daily, weekly, W-on-D).
>   - On a metric, signals match the metric run while every profile matches `computeForwardProfile` on price.
>   - The hidden path holds: same metric + a different price gives the same signals and different outcomes.
> - **Local browser check:** Fractal universe on P/FFO FY2 (72 names, 287 rows); ADC's rows equal a single-mode run exactly. Combo single on P/FFO FY2 returns combos, with the note.
- **Now:** the metric works in single mode only (M5 wired the picker).
- **Change:** universe mode with batch-loaded metric series; signals on the metric, outcomes on price. Horizon labels stay as they are (persisted keys).
- **Tests:** a universe run on a metric matches per-name single runs.

### P8. Levels & Trendlines: horizontal levels on a metric (R5)

> **R5 SHIPPED 94a9790e (2026-11-18), prod-verified,** with P11. **Round 2 R1–R5 is complete;** R6 items (P12–P15) only on request.
>
> **R6 SHIPPED 2026-11-18 on the user's go (P12 a0674cff, P14 3412320d, P13 71c1e1be, P15 144eb1a5), each prod-verified. Round 2 is fully complete; P16 stays dropped.**
> - **P8 Levels:** a **Levels on** control (`cs-metric-*`).
>   - Single and universe tickers read the metric carried onto price dates, close-only (`scanLevelsItem` `metric` param), batch-loaded for multi-name runs.
>   - Horizontal, MA and Fib levels, MACD-cross levels and Donchian / squeeze breakouts all run on the metric.
>   - Diagonal trendlines and chart patterns are disabled and labelled "(price only)".
>   - Pairs keep their ratio and baskets their composite.
>   - Level values drop the "$". Distance stays % of the level (only positive series are allowed: names whose metric reaches ≤ 0 are skipped).
>   - Quarterly / monthly series are skipped (density gate).
>   - Charts hand-offs open the metric series, and the nightly alert carries the metric.
>   - The hint points to Re-rate + Residence for valuation bands.
> - **P11 Trend Template:** a **Graded on** control (`tt-metric-*`).
>   - C1–C7 run on the metric (`loadTrendMetricBars`, batch-primed). C8 is ungraded (`withoutRs`: "price-relative concept"), and a pass = 7 of 7.
>   - Headers, chips, quick filters and badges all switch to "of 7".
>   - Density gate and ≤ 0 skip as for Levels.
>   - Alerts stay on price: saving one on a metric is refused.
> - **Tests:** `scripts/test-metric-r5.ts`, 14 checks.
>   - A planted uptrending metric passes 7 of 7; a downtrend doesn't.
>   - The price grade is unchanged.
>   - Close-only levels on a ranging metric land at its bands (13.97 / 16.03).
> - **Local browser check:**
>   - Trend Template on P/FFO FY2: "of 7", 2 pass all 7.
>   - Levels on ADC P/FFO FY2: levels at 14.20 / 16.14, trendlines and patterns disabled, no "$".
>   - Price runs unchanged ("of 8"; "$67.63").
- **Now:** lib/levelsScreenEngine.ts (~271), bases "close" and "ratio".
- **Change:**
  - Add a "metric" basis. Horizontal S/R levels come from `detectSRLevels` with the close-only feed (the default config, unchanged since 1b12b01 kept the old behaviour), plus MA crossings.
  - Diagonal trendlines, the Detector patterns and candle-based items are disabled for a metric basis, with a note.
  - "Distance to level" is in the metric's unit.
- **Overlap:** link to Re-rate + Residence for valuation bands rather than duplicating them.
- **Tests:** levels on a synthetic metric; the price path is bit-identical.

### P9. Combo Optimizer: close-based legs (R4)
- **Now:** lib/comboEngine.ts (~68).
- **Change:**
  - With "Metric…" selected, legs that use closes only run on the metric; legs needing OHLC or volume are disabled and listed.
  - Outcomes stay on price.
  - The "Trigger-alone hit" and "Hit lift" columns follow the M5 pattern.
- **Tests:** a combo of two close legs on a metric gives P&L on price; the price path is bit-identical.

### P10. Analogs: outcome on a metric (R3)
- **Now:** conditions already take any metric; the outcome is price (pages/Analogs.tsx ~286).
- **Change:**
  - Add an "Outcome" control (Price default). On a metric, the forward stats (median/avg/% up/vs normal/luck odds) measure the metric's change, in its unit.
  - AnalogPeers and AnalogRegime follow.
  - "vs normal" uses the metric's own every-day mean.
- **Tests:** a planted outcome in metric units; luck odds run; the price path is bit-identical.

### P11. Trend Template on a metric (R5)
- **Now:** lib/trendTemplateScan.ts (~17–19), price closes.
- **Change:**
  - Add a metric picker. C1–C7 are evaluated on the metric; C8 (relative strength) is greyed out with "price-relative concept".
  - "Criteria met (of 8)" becomes "of 7" on a metric.
  - Batch-load the metric.
  - The density gate blocks quarterly series.
- **Tests:** a planted uptrending metric passes C1–C7; the price path is bit-identical.

### P12–P15 (R6, optional; each needs a go/no-go)
- **P12 Fib:** close-only swings on a dense metric; the Fib-only config change from 1b12b01 applies. Effort S–M; low value.
  > **P12 SHIPPED a0674cff (2026-11-18), prod-verified,** on the user's go: "Fib on" control (fib-metric-*), close-only metric feed in lib/fibScreenEngine (density gate, ≤0 skip), pairs keep the ratio, Charts handoff opens the metric, alerts carry it. Test: scripts/test-metric-r6.ts.
- **P13 Similar Setups / Setups Screener:** add up to 2 metric features to the feature vector (z of P/FFO, 63d revision momentum), weighted like the others; outcomes stay on price. Effort L.
  > **P13 SHIPPED 71c1e1be (2026-11-18), prod-verified:** lib/similarMetricFeatures — feature keys `m:z252:<metric>` / `m:chg63:<metric>` live in the enabled-feature set (persist with it, survive preset swaps); z252 = trailing 252-bar z of the level, chg63 = the shared change rule (% / bp / level, client ×100 yields); carried as of each print, density gate, causal. components/MetricFeatureSlots ("Metric" row, ss-mfeat-* / setups-mfeat-*). Similar Setups: single names + each name of a per-ticker run (pairs / composites have none, noted). Setups Screener engine loads them per name (pairs / baskets skip; `metricNote` when left out); consensus = presets only. Tests in scripts/test-metric-r6.ts (Setups price run bit-identical vs scripts/fixtures/metric-r6-old/setupsScreenEngine.ts).
- **P14 Universal technical-on-metric:** a "Source" picker for close-only signals; recompute the causality audit for each. Effort L.
  > **P14 SHIPPED 3412320d (2026-11-18), prod-verified:** `SweepSettings.techSource` (absent = price, scope hash unchanged) + "Technical on" control (uhs-tech-source-*). lib/universalSweep `techSourceView` = the metric carried onto price dates from its first value, close-only (density gate, holes / ≤0 refused); technical-family signals detect on it (OHLC / volume signals off), indices offset back to price bars so hit rate / returns stay on price; rows carry `source` ("· on P/FFO FY2"), refresh re-detects on it, Charts opens the metric. Causality audit runs every close-only technical signal on the metric view (`id@metric`): 0 non-causal of 80. Tests in scripts/test-metric-r6.ts (price run bit-identical vs scripts/fixtures/metric-r6-old/universalSweep.ts).
- **P15 MTF Setups:** daily-and-up close-only conditions only. Effort L; low value.
  > **P15 SHIPPED 144eb1a5 (2026-11-18), prod-verified:** `MtfSettings.condMetric` (absent = price) + "Conditions on" control (mtf-metric-*). lib/mtfData `buildMetricMtfBundle` / pure `metricMtfBundleFrom`: the metric carried onto price dates from its first value, O = H = L = C, no hourly, `closeOnly` + `outcome` (price on the daily / monthly base bars); density gate, holes and ≤0 refused. lib/mtfConditions `OHLC_FAMILIES` (12 high / low families) skipped on such bundles; runMtfScan + the custom combo measure on `outcome`; rows carry `source`, Charts opens the metric. Pairs keep the ratio; alerts carry condMetric (batch-primed). Tests in scripts/test-metric-r6.ts (price scan bit-identical vs scripts/fixtures/metric-r6-old/mtfEngine.ts).

### P16 Yield Corr: recommend dropping
Rebuilding the per-metric dataset duplicates Macro Sensitivity (multi-metric since M3). Add a link from Yield Corr to Macro Sensitivity, with a note: "for a metric's rate sensitivity, use Macro Sensitivity".

---

## 4. Risks and decisions

**Risks**
- **Duplication:** Levels (P8) vs Re-rate + Residence bands, and PCA metric residuals vs Re-rate. Keep P8 narrow and link rather than rebuild.
- **Step-held series around prints** (P1/P2) are the signal, not noise. Don't apply the density gate there; do apply it everywhere else.
- **Close-only stochastic** is a new indicator variant. Label it clearly so it isn't mistaken for the classic one.
- **Universal signals** (P14) must pass the causality audit; it was extended to the valuation family in M6.

**Open decisions (defaults in bold)**
1. Scope: **R1–R5**, with R6 items only on request.
2. P16 Yield Corr: **drop, and add a link to Macro Sensitivity.**
3. P1 Follow/Fade on a metric: **hidden** (alternative: recalibrate thresholds per unit).
4. P4/P5 close-only stochastic on price runs: **offered as an option, default off** (classic high/low stays the default for price).
5. P11 Trend Template on a metric: **7 criteria** (alternative: substitute a metric-relative strength for C8).
