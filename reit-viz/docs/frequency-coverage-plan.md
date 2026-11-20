# Frequency Coverage Plan (hourly / daily / weekly / monthly) + Growth-Adjusted Valuation

Owner request (2026-11-20): "go through the app page by page and double-check that all the frequencies
(hourly, daily, monthly, weekly) are implemented where they need to be … if there are pages that might be
missing a time frequency, let me know. Build a plan." Follow-up the same day: "is there a way, like PEG
ratios, to normalise valuation by growth … a percentile versus its own history relative to its growth
rate, or a z-score versus its own growth rate?" — answered in **Part B**.

Method: five read-only code audits run in parallel on 2026-11-20 (charts + macro; ranking, pairs, valuation and
sentiment; the 13 optimizers; screeners and setups; Event Lab + nightly alerts). About 15 of the bugs were re-read
in the code before writing this plan, and all were confirmed. Those are marked ✔. Every other file:line comes
from the auditor and should be re-confirmed when that item is picked up. Paths are under `client/src/` unless
they start with `server/` or `shared/`.

This plan supersedes the conclusion of the 2026-08 audit (`docs/monthly-frequency-plan.md`) that "no missing-monthly
surface remains". That held in August. Since then about 25 pages and tabs have been added, and several of the
August fixes have regressed or never reached secondary paths.

---

## 0. The short version

1. **Most pages that show a frequency picker honour it on their main run.** The trouble is the second path: the
   Evaluate button, a chart hand-off, a nightly alert, a detail chart, a sub-panel. Those quietly run daily.
   That is the biggest class of problem and the cheapest to fix (Phase F1).
2. **Windows labelled in time ("1Y", "63d", "3M") are applied as bar counts.** On a weekly chart the Charts
   z-score "1Y" window is really about 5 years. On Macro a "1Y" z on CPI covers 21 years. On Pair Rank's monthly rung
   the trend judge needs about 18 years of data, so it never votes (Phase F1/F2).
3. **Three nightly alerts re-run on daily bars** even when the page ran weekly/monthly: Analogs, Seasonal
   Upcoming, Regime flip. Universal Screener alerts and refreshes use the *current* control instead of the
   library's own setting.
4. **Pages that are missing a frequency they should have** (Phase F3):
   - Yield Corr (daily only)
   - Stock Screener single-stock conditions (daily only)
   - Correlation matrix (weekly hidden for normal universes)
   - Pairs page: the D/W/M chip is display-only, the stats never recompute
   - PCA (daily returns only)
   - Re-Rate Tails / Returns distribution (daily only)
   - Universal Screener: about 20 catalog signals are effectively dead on monthly
   - Live Signal Rank, Level Proximity Rank, Gap Fill, the Walls scan (daily only)
   - Sigma past-move analogs (daily only)
   - HARSI MTF Deciles (no monthly axis, although the study found monthly combos mattered)
5. **Hourly:** keep it where it already is: Charts, MA Slope, Gap Analysis, MTF Setups, Pair Rank, Correlation
   pairwise and the dislocation scan. Add it to the Pairs page and, as a pilot, one oscillator optimizer. Don't
   add it to cross-sections; it costs one intraday fetch per name and Yahoo's ~730-day fallback is too short for
   hit-rate statistics.

---

## 1. Coverage matrix: every page today

Legend: ✅ supported and reaches every path · ⚠️ supported but some path ignores it (see F1) · ➕ missing, worth
adding (see F3) · — not price-bar based / by design.

| Page / tab | H | D | W | M | Verdict |
|---|---|---|---|---|---|
| Charts `/` panes (global, per-pane, per-series, per-MA) | ✅ | ✅ | ✅ | ✅ | ⚠️ Z/% window unscaled ✔; Compare breaks on 1H; Similar Setups / P-D subplots always daily |
| Walls tiles `/wall/:id/:page` | — | ✅ | ✅ | ✅ | ⚠️ Indicators panel stuck on daily; ➕ wall scan daily only |
| Pairs Compare `/pairs` | ➕ | ✅ | ⚠️ | ⚠️ | Chip is display-only; z/β/corr/OLS/return distribution always daily |
| Scatter | — | ✅ | ✅ | ✅ | Backtest rebalance D/W/M ✅; cross-section by design |
| Heatmap | — | ✅ | — | — | By design (a level z barely changes with sampling) |
| Correlation › Pairwise | ✅ | ✅ | ✅ | ✅ | ✅ |
| Correlation › TF divergence | ✅ | ✅ | ✅ | ➕ | Add M (XS) |
| Correlation › Universe/Basket matrix | — | ✅ | ⚠️ | ➕ | Weekly only offered on group runs ✔; lookback says "days" while counting weeks |
| Correlation › Dislocations | ✅ | ✅ | ⚠️ | — | Spread-z / breakdown / Reversion rank daily only; pinning a row drops window + timeframe |
| PCA + Residual rank | — | ✅ | ➕ | — | Add weekly returns (mixed exchanges and holiday calendars) |
| Data `/data` | — | ✅ | ✅ | ✅ | ✅ |
| Macro dashboard | — | native | native | native | ⚠️ Z/% windows count daily points on monthly series |
| Regime `/regime` | — | — | — | ✅ | By design (monthly macro inputs) |
| Rates Forward | — | ✅ | ✅ | ✅ | ⚠️ VNQ overlay stays daily on W/M |
| Macro Sensitivity | — | ✅ | ✅ | ✅ (+Q) | ✅ The model page: windows scale, alert carries the frequency |
| Yield Corr | — | ✅ | ➕ | ➕ | **Daily only** ✔. Weekly is the standard for rate betas |
| Universe / Global / Baskets / Weekly Ranks / Market Hours / Alerts | — | — | — | — | N/A |
| Ranking › Table | — | ✅ | ➕ | ➕ | Point-to-point columns are fine. HV is daily-only; no weekly/monthly vol, beta or 12-1 momentum metrics |
| Ranking › Validate | — | — | ➕ | ✅ | Monthly rebalance only; weekly rebalance optional |
| Rank Matrix | — | ✅ | (mix) | (mix) | ✅ (strength column already mixes completed D/W/M) |
| Liquidity Capacity | — | ✅ | — | — | By definition ($ADV) |
| Pair Rank verdicts + Ladder + Validate | ✅ | ✅ | ⚠️ | ⚠️ | Judges keep daily-sized lookbacks and labels on W/M/H ✔; one min-bars for every rung; detail charts open daily |
| Pair Rank › Setups / Log / Ratios / Book | — | ✅ | (mix) | — | By design |
| Stock Screener (single-stock conditions) | — | ✅ | ➕ | ➕ | **Daily only** ✔. Weekly RSI / 40-week MA conditions are a staple |
| Pair Screener (pairs, cointegration) | — | ✅ | ➕ | — | Optional weekly (Low) |
| Valuation Workbench / Attribution | — | ✅ | ✅ | ✅ | ✅ (CSV has no frequency tag) |
| P/D, Bull/Bear, Valuation Screener tabs | — | — | — | — | N/A (valuation levels; their horizons are already calendar) |
| Re-Rate + Residence › Tails / Returns distribution | — | ✅ | ➕ | ➕ | Daily log-returns only (monthly VaR/skew is standard) |
| Sentiment (SI / Ratings) backtest modals | — | ✅ | — | ✅ | ✅ |
| 13 optimizers (D W M W/D M/D) | ➕ pilot | ✅ | ⚠️ | ⚠️ | 17 bugs (F1-B): Evaluate / pair / basket paths ignore the picker on 7 pages; Momentum monthly grid misdated ✔ |
| HARSI › MTF Deciles | — | ✅ | ✅ | ➕ | Add monthly axis (M×W, M×D) |
| Fractal Trendline Backtest | — | ✅ | ✅ | ✅ | ✅ |
| Research hub | | | | | Show each page's frequency chip (XS) |
| Universal Screener (sweep) | — | ✅ | ⚠️ | ⚠️ | Hand-off / refresh / alert / Live Rank ignore bar mode ✔; forming bar re-fires alerts; ~20 signals dead on M |
| Universal › Live Signal Rank | — | ✅ | ➕ | ➕ | Daily only, not labelled |
| MA Slope | ✅ | ✅ | ✅ | ✅ | ⚠️ Hourly "Plot" opens an N-day MA |
| Gap Analysis | ✅ | ✅ | ✅ | ✅ | ✅ (hand-off carries no frequency) |
| Gap Analysis › Open gaps (`/gap-fill`) | — | ✅ | ➕ | — | Unfilled weekly gaps are a standard read |
| Fibonacci, Trend Template, Pattern Screener, Levels scan | — | ✅ | ✅ | ✅ | ✅ ("Backtest in Universal" drops the timeframe) |
| Levels › Level Proximity Rank | — | ✅ | ➕ | — | Daily only, ignores the page's timeframe |
| Setups Screener, Similar Setups | — | ✅ | ➕ | — | Low priority |
| MTF Setups | ✅ | ✅ | ✅ | ✅ | Base offers H/D/M; add a **weekly base** (S) |
| Analogs | — | ✅ | ✅ | ✅ | ⚠️ Nightly alert re-checks bands on daily bars ✔ |
| Scanner | — | ✅ | ➕ | — | Low priority |
| Event Lab › Performance (all views) | — | ✅ | ⚠️ | ⚠️ | Seasonal path cache ✔; seasonal alert ✔; Event Returns window straddles the event on W/M; seasonal grid on M |
| Event Lab › Study | — | ✅ | ✅ | ✅ | ⚠️ Sigma → Study hand-off forces daily |
| Event Lab › Sigma | — | ✅ | ⚠️ | ⚠️ | Index panel daily; Live horizon 1 compares a 1-day move to weekly σ; past-move analogs daily only |
| Earnings reaction / Drivers | ➕ opt | ✅ | — | — | Event windows by design; optional hourly reaction path |
| Guidance walk / Earnings calendar | — | — | — | — | N/A |

---

## 2. Phase F1: correctness bugs where a picker exists but a path ignores it (do first)

These are silent wrong answers, which is worse than a missing option. Each fix is small. Group them by area so one
probe verifies each group.

### F1-A. Nightly alerts must re-run at the page's frequency (High, S)
| # | Alert | Problem | Fix |
|---|---|---|---|
| A1 ✔ | Analogs | Spec `{tickers, bands, setup}` has no frequency (`pages/Analogs.tsx:450-452`); adapter checks the bands on daily OHLCV (`server/alerts/adapters.ts:80-97`) | Put `freq` in the spec; adapter resamples before `setupToday` |
| A2 ✔ | Seasonal Upcoming (Performance) | Spec has no `bar` (`pages/eventlab/PerfFamily.tsx:588-589`); adapter calls `fetchSeasonalPatterns` without it (`server/alerts/adapters.ts:951-952`) although the fetch accepts `bar` | Add `bar` to spec + `extra` |
| A3 | Regime flip | Spec + fetch carry no `bar=` (`RegimesSection.tsx:483`, `adapters.ts:1259`); reopening from the alert doesn't restore it | Add `barMode` to spec/config |
| A4 ✔ | Universal Screener | Alert spec stores the *live* `settings` (`UniversalScreener.tsx:1362`), not the loaded library's; Refresh does the same (`:746`) | Use the library's saved settings (`loadedLibRef`) |
| A5 | "Screen this config" optimizers (MA, RSI, Oscillators, Slow Stoch, HARSI, TVA, ROC) | Spec uses the live picker; the last screen doesn't record its frequency | Copy Z-Score's freq-changed guard (`ZScoreOptimizer.tsx:1306`) |

Back-compat rule for every adapter: absent field = daily (what those alerts ran on before).

### F1-B. Optimizers: Evaluate / pair / basket paths (High, M)
| # | Page | Problem (auditor's file:line) |
|---|---|---|
| B1 ✔ | Momentum | Monthly grid scores signals at the wrong date: the bar→daily index map runs only for weekly (`lib/momentumSweep.ts:235-237`), so a monthly index is used on daily prices |
| B2 | Momentum | Evaluate / screen / hand-off use daily lookbacks on W/M bars (63 = 63 weeks) (`MomentumOptimizer.tsx:520,541`, `momentumEngine.ts:155`); the grid divides correctly (`momentumSweep.ts:163-167`) |
| B3 | Momentum | W/D and M/D percentile window is 52/12 *daily* bars (`momentumSweep.ts:197-200,304`) → M/D degenerate |
| B4 ✔ | TVA | Evaluate ignores frequency entirely (`TVAOptimizer.tsx:443`; deps at `:466`) |
| B5 | TVA | Weekly volume = last day's volume, not the week's sum (`tvaEngine.ts:122`) |
| B6 | ROC | Evaluate has no W/D or M/D branch → both run daily (`ROCOptimizer.tsx:1006-1029`) |
| B7 | ROC | `+126` warm-up unscaled on W/M in Evaluate and the Grid/alert kernel (`ROCOptimizer.tsx:1038-1043`, `rocSweep.ts:461-466`) |
| B8 | RSI Regime | `period+126` warm-up unscaled (`rsiRegimeSweep.ts:174,247`, `RSIRegimeOptimizer.tsx:753`) → ~10 years discarded on monthly |
| B9 | Slow Stoch, HARSI | Evaluate loads with `resampleMode`, so W/D and M/D run daily (`SlowStochOptimizer.tsx:642,662`, `HarsiOptimizer.tsx:1156,1193`) |
| B10 | Slow Stoch, HARSI | Pair modes offer W/M but load unresampled daily pair data; combined baskets ignore frequency (`slowStochEngine.ts:119-124,192-201`, `harsiEngine.ts:373-391`, worker `:66-83`) |
| B11 | Dual MA, Slow Stoch, HARSI, TVA | W/D and M/D are never projected onto daily: they duplicate W and M (`dualMaEngine.ts:25-26` etc.). Either implement or drop them from `allowed` |
| B12 | MA Crossover | Find Best Combo honours only W (`MACrossoverOptimizer.tsx:1179`) |
| B13 | MA Crossover | Pair mode with a leftover W: signals on weekly closes scored by index on daily (`maCrossEngine.ts:218,254`) |
| B14 | MA Crossover | Monthly Evaluate, relative basis: benchmark only resampled for weekly (`:995`) |
| B15 | Combo, Oscillators | Picker hidden in pair mode but the old value still applies, differently in grid vs Evaluate → pass `allowed=["daily"]` in pair modes |
| B16 | Oscillators | Preset restore drops `monthly_on_daily` (`Oscillators.tsx:1318`) |
| B17 | Z-Score, Pair Opt | W/D Plot sends `freq:"weekly"` with a window in daily bars; Pair Opt Plot uses the live picker, not `resultsFreq` |
| B18 | Shared EvaluatorPanel (Hit Conditions) | `PriceContext` has no bar mode; features use fixed 252/63/21 bars and √252 (`EvaluatorPanel.tsx:55-65,223-226`) |

### F1-C. Universal Screener secondary paths (High, M)
- **C1 ✔ Chart hand-off ignores bar mode.** `universalChartConfig` takes no bar mode (`lib/universalChartHandoff.ts:20`). A weekly SMA 20/50 row plots 20/50-*day* lines. Thread `barMode` → `HandoffFreq` (it already supports weekly/monthly).
- **C2 ✔ Forming week/month counts as a complete bar.** This causes daily re-fires and mid-week un-fires of weekly signals. `resampleBundle` keeps the partial period (`universalSweep.ts:611`); the alert key is `key|lastSignalDate` (`adapters.ts:1394`), and that date moves every night. Use completed bars for detection on W/M (see F2-b).
- **C3 ✔ Live Signal Rank is daily-only** while the Bars control says W/M (`SignalRankPanel.tsx:54,60`). Honour the bar mode, or label the tab "daily bars".
- **C4 ✔ Labels in daily units on W/M:** "252d", "200d MA", "3M lookback" (`universalSweep.ts:534`); the library caption omits the bar mode.

### F1-D. Charts, Walls, Correlation, Macro (High→Low, S)
- **D1 ✔ Charts Z/% window** (63d/1Y/…/5Y) is applied as a point count to W/M/1H series (`ChartPane.tsx:6244-6256` → `:4222-4227`). On W, "1Y" = ~5 years; on 1H it is ~36 sessions. Convert with `barsFor(dailyBars, paneFreq)` (hourly ×7), or relabel as bars. The same fix applies to Wall tiles. **High.**
- **D2 ✔ Charts Compare on 1H** swaps index-100 compare series for raw hourly prices (`ChartArea.tsx:1348-1356`). Skip the intraday substitution for compare series.
- **D3 ✔ Charts side panels:** Similar Setups (`ChartsSimilarSetupsPanel.tsx:327,356`, fed daily `ohlcCache`) should follow the chart's W/M. Label P/D subplots and the Correlation picker "daily".
- **D4 ✔ Wall IndicatorsPanel frequency hard-coded to daily** (`WallPage.tsx:1205`) → W/M tiles get daily parameter defaults.
- **D5 ✔ Correlation matrix:** the weekly option renders only when `groupRun` (`Correlation.tsx:4439`), and `groupRun` is false for ≤ 80 names. The lookback reads "N days" while counting weeks (`:4516-4521`). Always show D/W/M and label the lookback in bars or convert it. HRP vols are always daily. **High.**
- **D6 ✔ Disloc "pin"** drops the scan's window and timeframe (`Correlation.tsx:3577-3588`).
- **D7 ✔ Macro Z/% windows** count daily points on monthly/weekly FRED series (`Macro.tsx:205,395-409`). Series frequency is already in the metadata (`:48`), so make the window calendar-aware.
- **D8 ✔ Rates Forward VNQ overlay** stays daily on W/M (`RatesForward.tsx:500-504`).

### F1-E. Pair Rank scaling (Med, S–M)
- **E1 ✔ Judge lookbacks are daily-sized on every frequency.** Momentum 63/126/252, MA trend 50/200+20 (`lib/pairRank.ts:594`), Donchian 126, zRev 126/252. Labels print `L/21 + "M"` regardless of frequency (`:584`). On M the trend judge needs ~18 years, so it never votes. `BARS_PER_SESSION` (`:315`) exists but is unused. Scale defaults by `barsFor` (hourly ×7) when no per-rung preset overrides them, and label by frequency.
- **E2 ✔ One `minBars` for every ladder rung:** 126 = 10.5 years on M and ~18 sessions on H. Make it per-rung or scale it.
- **E3 ✔ Validate warm-up** `minBars + 60` mixes bar units (`PairRank.tsx:1012,1125`).
- **E4 ✔ Single-mode W/M detail chart + triangle open on daily** (`PairRank.tsx:1247-1251`, `PairRankTriangle.tsx:112`).
- **E5 ✔ CSV carries no frequency or ladder tag.**

### F1-F. Event Lab (Med, S–M)
- **F1 ✔ Seasonal path panel cache key has no bar** (`SeasonalPathPanel.tsx:55`; price runs pass `metricKey=""`). A daily→weekly switch shows cached daily paths for 10 min. Add `mv.bar` to the key at all four callers.
- **F2 ✔ Event Returns on W/M:** the event lands on the period-end bar that contains it (`dataService.ts:2746-2747`), so "−1W/−1M" includes the reaction. Anchor on the last bar *before* the event.
- **F3 ✔ Seasonal Patterns / Rank on monthly bars:** the semimonth grid snaps to month-end closes, mislabelling windows. Snap the grid to month starts (≥ 1 month), or hide M there. Hide the 2W horizon on M.
- **F4 ✔ Sigma index panel** ignores frequency (daily closes, W/M-sized lookback, √252) (`SigmaFamily.tsx:1494-1581`).
- **F5 ✔ Sigma Live, horizon 1 on W/M** compares today's 1-day move with weekly σ (understates ~√5). Use week-to-date / month-to-date.
- **F6 ✔ Sigma → Study hand-off** sends a weekly σ band and Study forces daily (`StudyFamily.tsx:1271-1279`). Accept the bar.
- **F7 ✔ Labels:** Regimes "≥ 126 days", "21-day blocks", "× 252" on coarse bars. Performance and Regimes CSV names have no bar tag. Monthly "Hit" on M bars means "closed ≥", not an intra-month touch: relabel it.

### F1-G. Small ones (Low, XS each)
- MA Slope hourly Plot maps to `"chart"` and opens an N-day MA (`MaSlope.tsx:268`). Disable it, or add `"hourly"` to `HandoffFreq`.
- "Backtest in Universal" from Levels / Patterns / Gap Fill drops the timeframe (`lib/universalHandoff.ts:5-9`).
- Valuation Workbench single-mode CSV omits the frequency.
- Holiday weeks: the "last bar is a Friday" completed-week test drops Thursday-holiday weeks (`gapBars.ts:121`, `mtfData.ts:379`). Use a bucket-key change (`shared/barMode.barKey`).

---

## 3. Phase F2: conventions to decide once, then apply everywhere

**a. What a horizon means.** Today it depends on the page:
- Most optimizer grids map W/M signals back to daily closes, so "1M" = 21 trading days.
- HARSI and Slow Stoch grids, Range, and every Evaluate panel count coarse bars, so "1M" = 21 weeks or 21 months.
- The hints contradict each other (`hints/sharedPickers.ts:348` vs `hints/optimizerCommon.ts:17`).

**Proposal:** a horizon labelled in time always means calendar time. Convert it with `barsFor` / `horizonBars`
(`shared/barMode.ts`), which Event Lab › Performance already uses. A bar-count knob is labelled "bars".

**b. Forming-bar policy.**
- Signals, backtests and **alerts** use completed W/M bars only. That stops mid-week re-fires.
- "Reading now" displays may show the forming bar, with a "(forming)" tag. Pair Rank's `prk-partial` toggle and
  HARSI's "live week" opt-in are the pattern.
- One shared helper, `completedBars(dates, mode, asOf)`, built on `barKey`.

**c. Window scaling.** Any window shown in time ("63d", "1Y") converts with `barsFor` (hourly ×7). Defaults swap
on a frequency change only when the user hasn't touched them. MACrossover and Universal's `BAR_MODE_DEFAULTS`
are the pattern.

**d. Alert specs** always store the run's frequency and bar mode; absent = daily.

**e. W/D and M/D honesty.** Offer them only where the engine really projects a coarse signal onto daily bars.

**f. Hand-offs** (Plot / Open in Charts / Backtest in Universal / Study) always pass the run's frequency, and the
receiver applies it.

---

## 4. Phase F3: add missing frequencies (new capability)

Ordered by value to a REIT analyst ÷ cost.

### High
1. **Yield Corr: add W (and M).** Daily REIT closes and FRED constant-maturity yields aren't snapshotted at the same
   moment, so daily rate betas are noisy. Weekly is the standard. Windows 63–756d become calendar windows.
   Server: `server/yieldCorr.ts`. Macro Sensitivity already does this; mirror it. **M.**
2. **Stock Screener: per-condition W/M** on completed bars (weekly RSI < 30, close > 40-week MA, monthly MACD).
   It must reach the nightly alert and the Charts hand-off. Engine: `lib/stockScreenerEngine.ts` (`screenTicker`).
   **M.**
3. **Correlation matrix: D/W/M always offered** (see D5); weekly fixes non-synchronous closes in mixed groups. **S.**
4. **Universal catalog on W/M.** About 20 signals return nothing on monthly bundles and two on weekly; it's silent
   because combos under `minOccurrences` are just dropped.
   - Dead on weekly and monthly: `tech.harsi_mtf_cell` and `tech.harsi_pullback` (an explicit < 3-day spacing guard).
   - Dead on monthly because windows assume daily bars:
     - every `val.*_z` (window 252, needs 126+ points);
     - `val.div_yield_pctile`, `tech.roc_pctile`;
     - `tech.dist_200ma`, `pair.ratio_dist200`;
     - `event.drawdown_extreme`, `event.52wk_break`;
     - `tech.seasonal_edge`, `tech.sr_break`, `tech.pattern_breakout`;
     - `pair.ols_spread_z`, and every "252d" preset.
   - "Technical on <metric>" is skipped entirely on monthly by the density gate (`universalSweep.ts:399-400,444`).

   Fix: presets declare windows in calendar terms and scale them with `barsFor`; the HARSI signals use a monthly ×
   weekly variant on coarse bundles. Show a "N signals not applicable at this bar size" note. **M.**

### Medium
5. **Pairs page compute frequency.** Make the D/W/M chip (or a page-level control) recompute z, β, corr, spread-z
   and OLS-z on that frequency, with windows in bars (`dataService.getPairsData`, `:1557-1623`).
   - Return Distribution gets D/W/M; weekly fixes the cross-calendar pairs it already warns about.
   - Optional **hourly** for entry timing: two tickers, a cheap fetch.
   - **M.**
6. **PCA: weekly returns option** (group runs mix exchanges; names on other holiday calendars drop out). Residual
   rank stays daily (Avellaneda–Lee). **M.**
7. **Re-Rate › Tails / Returns distribution: D/W/M returns basis** (σ √252→√52/√12, monthly VaR/CVaR/skew). **S.**
8. **Derived price metrics** in `shared/derivedMetrics.ts`, so Ranking, Screener, Pair Rank and Charts all get
   them at once:
   - HV 52-week (weekly returns), HV 36-month (monthly)
   - Beta 2Y weekly vs VNQ / SPY
   - Momentum 12-1

   This answers the August "Ranking is daily by design" verdict properly. **M.**
9. **HARSI MTF Deciles: monthly axis** (M×W and M×D grids, Today columns). The 2026-11-19 study
   (`docs/harsi-mtf-study-results.md` §2, §5) found monthly-percentile combos significant. **M.**
10. **Sigma past-move analogs on W/M** ("last time it fell 3σ in a week …"). **M.**
11. **Level Proximity Rank, Gap Fill, Walls scan, Live Signal Rank: add weekly** (each currently daily-only and
    unlabelled). **S–M each.**
12. **Macro dashboard optional W/M display** so daily rates line up with monthly prints (after D7). **S.**

### Low
- MTF Setups weekly base (S)
- Range optimizer "Monthly (completed months)" feature timeframe (S)
- Ranking › Validate weekly rebalance + 1W/2W horizon (S)
- Correlation TF-divergence +M (XS)
- Disloc base timeframe D/W for the non-cross-TF modes (S)
- Pair Screener / cointegration weekly (M)
- Scanner weekly (M)
- Setups Screener / Similar Setups weekly (L)
- Research hub frequency chip per page (XS)
- Liquidity ADV 1M/3M/6M window (XS)

### Hourly
- **Pilot:** RSI Regime optimizer with "daily regime, hourly trigger" (an H and D/H mode).
- **Reuse:** `lib/mtfData.ts` already loads 60m bars and keeps hourly → last-completed D/W/M maps.
- **Needs:**
  - a timestamp-keyed data path;
  - bar counts ×7 (1W = 35 bars, annualise at 252×7);
  - gap-aware true range;
  - dividend/split adjustment of raw hourly closes;
  - a single-ticker or small-basket limit (the intraday cache holds 60 tickers for 15 min).
- **Size:** pilot M; then a shared hourly optimizer data path for Slow Stoch / Oscillators /
  HARSI / ROC (L) — SHIPPED (`lib/hourlyBars`, owner asked for it 2026-11-20).
- **Optional:** an hourly earnings-reaction path (gap → first hour → close) via `/api/intraday` (~5y on FMP). M.
- **Not:** cross-sections (Ranking, Heatmap, PCA, matrices, Universal), Yield Corr (yields are daily), or the pair
  optimizers.

### By design: leave as is
Heatmap, Scatter (rebalance already D/W/M), Regime `/regime` (monthly inputs), Liquidity, Pair Rank Setups/Log
(fixed D + completed-week model), Pair Ratios, Pair Book (execution stats), P/D, Bull/Bear and the Valuation
Screener tabs (valuation levels with calendar horizons), Sentiment (twice-monthly SI), Earnings/Drivers event
windows, Signal Analyzer (labelled daily), Residual rank (daily by method).

---

## 5. Sequencing and verification

| Order | Item | Size | Why first |
|---|---|---|---|
| 1 | F1-A alerts carry frequency | S | Nightly results are silently wrong today |
| 2 | F1-B optimizers B1–B18 | M | Wrong backtest numbers behind visible buttons |
| 3 | F2 conventions (horizon semantics, completed bars, window scaling) | S (decide) | Every later fix depends on these choices |
| 4 | F1-C Universal + F1-D Charts / Correlation / Macro windows | M | High-traffic pages |
| 5 | F1-E Pair Rank, F1-F Event Lab, F1-G | M | |
| 6 | F3 High (Yield Corr W, Stock Screener W/M, matrix D/W/M, Universal catalog scaling) | M–L | |
| 7 | F3 Medium, then Low; hourly pilot | — | |

Each group gets:
- a golden test (`npx tsx --tsconfig tsconfig.json scripts/test-<area>-freq.ts`) that runs the engine at D/W/M,
  asserts the coarse runs differ from daily and are non-empty, and checks hand-off/alert specs carry the frequency;
- a UI probe on the 5199 verify server;
- prod verification after each push.

Reuse the August probe patterns (`verify-eval-freq`, `verify-eval-mtf-semantics`: signal counts fall
monotonically D → W/D → M/D).

### Progress (2026-11-20, committed locally, NOT pushed yet)
| Item | Commit | Status |
|---|---|---|
| F1-A alerts carry frequency (Analogs, Seasonal, Regime flip, Universal, optimizer screens) | 3cd9e180 | done · test-alert-freq.ts |
| F1-B optimizers B1–B18 + F2-a calendar horizons in the shared kernel | e9230f87 | done · test-optimizer-freq.ts; 11-page UI probe green |
| F1-C Universal hand-off / completed bars / Live Rank label; F1-D Charts + Macro windows | 7724c8e5 | done · test-window-freq.ts |
| F1-D Correlation matrix D/W/M, disloc pin, Rates Fwd overlay, wall panel, Compare 1H, Similar Setups label | c470e500 | done |
| F1-E Pair Rank lengths + min bars per rung, Validate warm-up, detail charts, CSV | 0beed083 | done |
| F1-F Event Lab: seasonal cache, event anchoring, monthly seasonal grid, 2W, Sigma Live / index / Study, labels | 714c4d5b | done |
| F1-G MA Slope hourly plot, Backtest-in-Universal timeframe, Workbench CSV | 0bee60fa | done |
| F3 #1 Yield Corr weekly / monthly | dc408437 | done · test-yield-corr-freq.ts |
| F3 #2 Stock Screener per-condition W/M | a1fb191a | done · test-screener-freq.ts |
| F3 #3 Correlation matrix D/W/M | c470e500 | done |
| F3 #4 Universal catalog day windows on W/M | d5bbe3e0 | done (keyTechnicals S/R & pattern walk-forward still need ~250 bars; seasonal edge stays daily) |
| F3 #5 Pairs "Stats on D/W/M" (z, β, corr, R², spread-z, OLS-z, %ile, cointegration on period-end joint rows) + Return Distribution D/W/M | b8bed955 | done · test-pairs-freq.ts (Signal Analyzer + legs-vs-MA stay daily; hourly not added) |
| F3 #6 PCA weekly returns (page, metric-source and group-worker paths) | 59432e90 | done · Friday-dated week ends line up mixed calendars |
| F3 #7 Re-Rate Tails / Returns distribution D/W/M | dfea18df | done · stride 5 / 21 trading days (the trailing series carries no dates) |
| F3 #8 derived "HV 52W", "HV 36M", "12-1M Price Chg%" | b864718f | done · Beta 2Y weekly not added (the derived layer reads one ticker; Macro Sensitivity has beta) |
| F3 #12 Macro D/W/M display bars (period-end values on a shared date) | 2667d082 | done · pushed + prod-verified with #5–#8 (bce4b924 Pairs label fix verified too) |
| F3 #9 HARSI MTF Deciles axes W×D / M×D / M×W (+ alert carries axes) | dd649fae | done · test-harsi-axes.ts; candles / pullback setups stay W×D |
| F3 #10 Sigma past-move analogs on W/M (next / 4wk / 13wk; next / 3mo / 12mo) | f2aa4ad2 | done · test-sigma-analogs §6 |
| F3 #11 weekly: Level Proximity Rank, Gap Fill (+ alert), Live Signal Rank, Wall scan (+ alert) | c1422efb, 84f9b38f, 503a5682, 42dba598 | done · completed weeks for anything an alert can fire on · #9–#11 pushed da1eca3b + prod-verified |
| Low: Correlation TF Divergence + monthly | ac7c0dae | done |
| Low: Liquidity $ ADV window 1M / 3M / 6M (Global stays 3M: nightly job) | cc79a198 | done |
| Low: Research hub bar-size chip per tool | acc156b0 | done |
| Low: MTF Setups weekly base (+ W/M-base alerts use completed periods) | 03ced0da | done · test-mtf-weekly.ts |
| Low: Range optimizer "Monthly (completed months)" feature timeframe | 4b31fd2a | done |
| Low: Ranking › Validate weekly rebalance, 1W / 2W horizons | 67eee803 | done |
| Low: Disloc weekly base for breakdown / spread-z / recoupling (+ alert) | b6271654 | done |
| Low batch above | 59ef7994 | pushed + prod-verified 7/7 (Disloc weekly headers fixed in 6694c88b) |
| Low: Pair Screener (cointegration) weekly (+ alert) | 76152a1d | done · test-coint-weekly.ts; half-lives reported in days |
| Low: Scanner singles weekly (+ alert; pairs / replay stay daily) | 6f05a977 | done · test-scanner-weekly.ts; daily byte-identical (m5b) |
| Cointegration + Scanner weekly, Disloc header fix | 66dca1cd | pushed + prod-verified (verify-f3e.mjs) |
| Low: Setups Screener weekly (+ alert, consensus) | 4f074ab8 | done · test-setups-weekly.ts; Similar Setups (Charts panel / page) stays daily, labelled |
| Hourly pilot: RSI Regime H and D/H (adjusted 60m closes, horizons in hourly bars, ≤ 60 names, no alert) | e654e930 | done · test-hourly-rsi.ts; also fixes W/D, M/D "current RSI" (was empty) |
| Setups weekly + hourly pilot | f8458e72 | pushed + prod-verified (Setups weekly 90 rows; RSI Regime H best RSI(21) 20/80, D/H RSI(21) 35/65) |
| Charts Similar Setups panel on the chart's weekly / monthly bars | 6db63767 | done · test-similar-weekly.ts (the standalone Similar Setups page stays daily) |
| test-hints green (Pair Rank Setups + Log coverage, pre-existing failure) | ca02d133 | done |
| Hourly on Slow Stoch, Oscillators (EWO + Stochastic), HARSI, ROC: shared `lib/hourlyBars` (adjusted 60m OHLC, "YYYY-MM-DD HH:MM" New York labels), sweeps + Evaluate count calendar horizons in 7-bar sessions (1W = 35), single names on price only, ≤ 60 names, no alert, ROC relative basis off (peer median is daily) | 8343c12d | done · test-hourly-optimizers.ts; daily parity suites unchanged |
| "Plot on Charts" off on hourly runs (Slow Stoch, ROC incl. Grid, Oscillators, HARSI, RSI Regime H / D/H): Charts research views open on daily bars, so an N-hour config would draw as N-day (same rule as MA Slope F1-G) | 2e527039 | done · prod-verified |
| Hit Conditions on hourly bars: time-named features (1M/3M/6M/1Y return, 50d/200d MA distance, 1Y drawdown, fundamental / macro z-scores and changes) span 7-bar sessions; realised vol annualises with 252 × 7; fundamentals / macro dated D reach hourly bars from the next session (no lookahead); RSI Regime pilot passes bar "hourly" | see git log | done · test-hourly-hit-conditions.ts |
| test-metric-r4 frozen Combo copy carries the deliberate post-R4 changes (5eb47543, 7a934c55) | 6777da1b | done · all 12 checks pass |
| Performance › Monthly "Hit" says what it measures per bar size: "Closed ≥" on monthly bars (no intra-month path), weekly closes on W, daily closes on D (tooltip, threshold box, CSV header) | 46a3293d | done · prod-verified |
| Correlation matrix HRP vols on the matrix's bars: 52 completed weeks / 36 completed months (daily unchanged, 253 days); vol column header + CSV name the bars | 46a3293d | done · prod-verified (weekly 72-name matrix: "Weekly vol % (1Y)", 3.5–6%) |
| Period starts: every month / quarter runs from the PREVIOUS period's last close. Server quarters used the close ON the quarter's 1st when it traded (shared/periodStart quarterBounds now: prior quarter-end); basket / pair composite rows started each month / quarter at its first bar and used 30/91/182/365-day trailing windows — they now price exactly like per-ticker rows (calendar-month periodStartDate, last bar ≤ start). Paths (shared/perfPaths) follow; the daily Hit tooltip says "vs the prior month-end close" | see git log | done · test-perf-paths (composite = server rules on the same bars), test-metric-m2 (Q2 now exactly −30bp) |
| Remaining, optional: hourly earnings-reaction path | — | owner declined (2026-11-20) |

| Part B V1 growth-adjusted metrics: "PEG (P/FFO, NTM)", "PEG (P/AFFO, NTM)", "FFO yield + growth (NTM)", "AFFO yield + growth (NTM)" (shared/growthAdjusted) | see git log | done · test-growth-adjusted.ts; checked on prod data (O PEG 3.6 / 11.3%, PLD 3.7, VICI 9.1, EQIX FY0-basis guard) |

| Part B V2 "P/FFO vs own growth fit z (NTM)" + V3 "P/FFO %ile at similar growth (NTM)" (+ AFFO) | 80d84268 | done · slope held ≥ 0 (own-history R² is ~0–0.2, so an R² gate blanked most days) |
| Part B V5 validate: `docs/growth-adjusted-study-results.md` | see git log | done: **cross-sectional** yield + growth (IC +0.072, t 4.4) and PEG (+0.067, t 3.2) work in both eras and beat plain cheapness (+0.035) or growth (+0.050) alone; **own-history** cheapness, growth-adjusted or not, is negative (value trap, worse since 2021). V4 (peer residual vs own history) deprioritised: the cross-section is where the edge is, and plain levels already capture it |

Left from F1 (closed 2026-11-20): monthly "Hit" relabel on Performance › Monthly — DONE; HRP vols in the matrix — DONE (on the matrix's bars); holiday-week completeness — DONE for US-listed series (2026-11-20): `isPeriodComplete(date, mode, isHoliday?)` skips NYSE holidays when the caller passes `holidayCalendarFor(symbols)` (shared/usMarketCalendar — the Setups-log NYSE rules), which it does only when EVERY leg is a plain US listing; foreign suffixes, row ids, indices, FX / crypto, baskets and unknown symbols keep the late-never-early rule (a non-US name trades on Juneteenth / July 4). Wired at all 10 forming-period drops (Similar Setups panel, Gap Fill, Scanner, Setups Screener, Stock Screener, Universal sweep + firing refresh, Live Signal Rank, Wall scan, Cointegration, Pair Screener, HRP vols); Pair Rank already used a time-based rule. test-holiday-weeks.ts.

### Decisions (owner, 2026-11-20: "go with your recommendations")
- Horizons mean calendar time (F2-a).
- W/D and M/D are removed where the engine doesn't project onto daily bars (Dual MA, Slow Stoch, HARSI, TVA).
- Part B: NTM growth, FFO default, 1% growth floor for the ratio form.
- Pairs spread-Z defaults: unchanged until the owner says otherwise.

### Open questions for the owner (answered above, kept for the record)
1. **Horizon semantics (F2-a):** OK to standardise on calendar time ("1M" = one month whatever the bar)?
   Recommended.
2. **Pairs page spread-Z defaults** are β 52 / z 8 / OLS 52 *days* (`Pairs.tsx:1177-1179`; same in the pair
   screener). They look sized for weekly bars. Intended?
3. **W/D on Dual MA / Slow Stoch / HARSI / TVA:** implement a real projection, or remove the button?

---

## Part B. Growth-adjusted valuation (PEG-style, own history)

### B.1 What the app can do today (verified 2026-11-20)
1. **`PEG ratio` series**, in the current data for names like O (≈ 3.0).
   - Definition: computed by the Bloomberg parser as **trailing P/E ÷ FY1→FY2 EPS growth in %**
     (`scripts/parse_bloomberg.py:536-543`).
   - Because it's an ordinary metric, it already works on these surfaces:
     - Ranking: "%ile vs own history" and "Z vs own history" sub-columns (`lib/rankingColumns.ts:65-70`).
     - Re-Rate + Residence: own-history richness 0–100, plus a nightly "entered rich ≥ 90 / cheap ≤ 10" alert.
     - Charts: Percentile and Z-score pane transforms, All or rolling window (`lib/transforms.ts:178-198`).
     - Universal Screener: `val.any_z`.
   - Caveats:
     - It is **EPS-based**, which is a poor fit for REITs, where depreciation distorts EPS.
     - The Yahoo price extension leaves PEG empty past the workbook date (`server/priceExtension.ts`), so it goes
       stale between uploads.
     - Only Bloomberg-mode data has it.
2. **Charts › Pairs & Formula** (Sidebar), one name at a time.
   - Arithmetic `O : P/FFO (FY1) ÷ O : FY2 FFO Growth`, then the pane's **Percentile** or **Z** transform. That gives
     an own-history percentile or z of a P/FFO-to-growth ratio.
   - Growth is stored as a decimal (0.0442), so this ratio is 100× smaller than a conventional PEG. Cosmetic only.
   - It can't feed Ranking, the Screener or alerts.
   - The Pair-math "OLS Resid Z" with the same ticker on both legs looks like a "z vs own growth" tool, but it isn't
     usable as one: it regresses **log on log** and **drops every date with growth ≤ 0** (`lib/pairMath.ts:22,110-134`).
3. **Scatter**: P/FFO vs FFO growth across names, a regression by classification level, and a **Residual**
   quintile backtest with 1M–1Y forwards. That is growth-adjusted cheapness **vs peers today**, not vs own history.
4. **Valuation Workbench › Bull/Bear** anchor C, "Growth-justified" multiple: Theil–Sen of ln(P/FFO) on FY2/FY1
   growth across peers, dropped when R² < 0.1 or the slope ≤ 0 (`lib/bullBearMultiple.ts:481-549`).
5. **Attribution** splits a price move into re-rating vs estimate growth, which tells you whether a re-rating was
   growth-driven.

**Gaps:**
- No growth-adjusted multiple exists as a universe-wide metric.
- Nothing measures "rich or cheap *for its growth* vs **its own** history".
- Nothing has been validated against forward returns.

### B.2 Design cautions
- **A ratio PEG is unstable for REITs.**
  - Growth is low single digits. At P/FFO 15, 4.4% growth gives 3.4, but 1% gives 15.
  - Negative growth flips the sign.
  - So use a growth floor for the ratio, and prefer measures that tolerate low or negative growth (B3 V1b, V2).
- **FY roll.** FY1→FY2 growth changes definition every January/February. Use **constant-maturity NTM** estimates
  and growth: the blend `lib/bullBearMultiple.ts` already uses (`ntmEstimate`), moved to `shared/`.
- **FFO vs AFFO.** Offer both. Default to FFO, which has the longest history.

### B.3 Proposed measures
**V1. Growth-adjusted metrics** in `shared/derivedMetrics.ts` (S).
- Metrics:
  - **(a) "P/FFO-to-growth (NTM)"** = P/FFO NTM ÷ (NTM FFO growth × 100). Blank when growth < 1%. Plus an AFFO
    twin.
  - **(b) "Growth-adjusted FFO yield (NTM)"** = NTM FFO yield + NTM FFO growth. This is a total-return proxy:
    higher = cheaper, and it doesn't blow up near zero or below.
- Being metrics, they automatically appear in Ranking (including **%ile vs own history** and **Z vs own
  history**), Re-Rate + Residence (with its nightly rich/cheap alert), the Screener, Charts, the Valuation
  Screener, Universal `val.any_z`, and Ranking › Validate.
- That alone answers "percentile vs its own history relative to its growth".

**V2. "Z vs own growth fit"** (M). This is what "a z-score versus its own growth rate" means statistically.
- Method:
  - For each name, over the History window (e.g. 5Y), fit ln(P/FFO NTM) = a + b·growth_NTM.
  - Use growth in levels, so negative growth is fine.
  - Today's residual → a z and a percentile vs that name's own residual history.
- How to read it: +1.5σ = priced richer than this stock has historically been priced *at this growth rate*.
- Guards (like anchor C): when the slope ≤ 0 or R² < 0.1, flag "growth doesn't explain this name's multiple" and
  fall back to the plain own-history z.
- Surfaces:
  - Ranking sub-columns: "Z vs own growth fit" and "%ile vs own growth fit".
  - A Re-Rate mode.
  - A Charts Pair-math output, "Resid Z (A on B, levels)", that keeps zero/negative growth. This also fixes item 2's
    trap.

**V3. Growth-conditioned own-history percentile** (S–M).
- Today's multiple ranked only against the name's past dates whose NTM growth was within ±1.5pp of today's
  (minimum 60 samples, else widen).
- The easiest to explain: "cheapest it has been when it was growing this fast".
- A column next to V2.

**V4. Peer-relative growth residual vs its own history** (M–L).
- Run the Scatter / anchor-C cross-sectional fit **each month-end**, giving each name a residual series.
- Today's residual → a percentile vs that name's own residual history.
- How to read it: cheap vs peers for its growth, *and* is that unusual for this name?
- A Valuation Screener tab, "Growth-adjusted".

**V5. Validate before trusting** (S, right after V1).
- Ranking › Validate (IC by 1M/3M/6M/12M, PRE vs POST 2021) on V1a, V1b, V2, V3 vs plain P/FFO own-history
  percentile.
- Plus a study script in the style of `scripts/study-harsi-mtf.ts`.
- Expectations are modest: own-history cheapness has been weak since 2021 (MA-extension and Pair Setups studies;
  Bull/Bear cheapness Skew IC −0.04).
- The test is whether growth adjustment *improves* on plain cheapness.

**Order:** V1 → V5 quick check → V2 + V3 (if V5 shows any lift) → V4.

**Owner choices:**
- NTM (recommended) vs FY1/FY2 growth.
- FFO vs AFFO default.
- Growth floor for the ratio form (1% proposed).
