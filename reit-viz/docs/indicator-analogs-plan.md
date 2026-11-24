# Indicator Analogs — "when this stock last looked like this, what happened next?" — plan

_Drafted 2026-11-07. Status: **Part A and the main Part C items built 2026-11-07; see §A8. Part B not done, by the user's choice.** Part A is the new tab. Part B compares the
indicators in reit-viz and Stock-market-alert-app and lays out how to make them match. Part C is how to
make the tab better. Part D lists decisions for the user._

Evidence: everything here comes from reading code. Nothing was run. "Same" in Part B means the formulas
match when read, not that the numbers were compared. Where a piece of evidence is weaker, it says so.

## 0. Ask (user's words)

> "pick a stock [Agree Realty, ADC] … look at these technical indicators where they are today and their
> values … use either the current values today exactly as they are or have a range of values … how has
> this stock performed in the past when the values were at the same levels? and maybe test it"

> "look at these five indicators … how it's performed for all five of them whenever those five indicators
> were at the same values together and then also each one individually"

> "compare this to the [reit-viz] app … i kind of want the set of indicators in both apps to be exactly
> the same"

> "tell me if this kind of feature is already in the app in any way, shape, or form"

**In one line:** pick a stock and some indicators, take today's readings, find every past date that
matched, and show what the stock did next, for all the conditions together and for each one alone.

## 1. Is this already in the app?

**Partly. Pieces exist, but nothing does the whole job.** Nothing takes today's values for indicators you
choose and reports the combination and each indicator alone in one result.

| Feature | Where | What it does | Why it isn't this |
|---|---|---|---|
| **Event Study** | Event Lab | Forward stats after conditions you set, with AND/OR | Closest match, but conditions are sigma moves, 52-week, gap, calendar and prints, not indicator values. Reports the combination only |
| **Similar Setups** | Setups tab, plus a Charts panel | Nearest past dates across up to 95 features | A similarity score, not "RSI was 42". No per-indicator view, and its z-scores use the full history, which looks ahead |
| **Sigma analogs** | Event Lab › Sigma | "After a move this size, what followed?" | One input only |
| **Signal Engine Analyzer** | Charts | About 26 signals, today's fixed bucket, forward averages | Each signal alone, never combined. Fixed buckets |
| **Scanner** | Research | Four signals, today's bucket, forward stats | Same limits |
| **Hit Conditions** | Evaluator panel | Which of 39 features separate winners from losers | Works on a trading signal, not today's reading |
| **Range Optimizer** | Research | Searches value ranges and combinations, flags "currently in" | Searches for the best range rather than testing today's. One combination size per run |
| **Universal Hit-Rate** | Universal Screener | Hit rates for about 50 signals across names | Fires when a signal crosses into a zone, not on a value match |
| **Attribution Study** | Valuation Screener | Valuation conditions, with the app's most careful statistics | Valuation only |
| **Quick Analyze** | Charts | Y's distribution when X is near today | Same-day relationship, not forward returns |
| **Indicator Response** | Charts | How price responded to similar indicator legs | Not a forward study |

**Best base: Event Study**, plus the statistics from Attribution Study. Event Study's engine already takes
a list of dates and any horizons, and it already builds one mask per condition, so "each alone plus the
combination" is a small step.

## Part A — The new tab

### A1. What it looks like

Working name: **Analogs**, route `/analogs`, a tab in the Setups hub beside Similar Setups (decision 1).

```
 ADC  Agree Realty   ·   as of 2026-11-06   ·   Daily
 ┌ Conditions ─────────────────────────────────────────────────────────┐
 │ ☑ RSI 14          today 41.2    match  ±3      → 38.2 to 44.2       │
 │ ☑ % from SMA 200  today +2.1%   match  ±1pt    → +1.1% to +3.1%     │
 │ ☑ MACD histogram  today -0.18   match  percentile ±10               │
 │ + Add indicator                                     [ Run ]         │
 └─────────────────────────────────────────────────────────────────────┘
 Result                  Episodes  1M median  3M median  Hit 3M   vs all days
 All 3 together             14      +1.8%      +4.2%     71%      +2.6 pts
 RSI 14 alone              212      +0.9%      +2.1%     58%      +0.5 pts
 % from SMA 200 alone      340      +0.7%      +1.7%     55%      +0.1 pts
 MACD histogram alone      188      +1.1%      +2.4%     59%      +0.8 pts
 Every day (baseline)    3,120      +0.8%      +1.6%     54%         —
```

The numbers above are made up, to show the layout.

The result is the point of the page: the combination, each indicator alone, and the stock's normal
behaviour all in one table, so you can see whether the combination adds anything.

Below the table:

- The list of matched dates, what happened after each, and a link to open that date on Charts.
- An average path chart: the median and range of the stock's move after a match, against the baseline.
- A histogram of outcomes, so one huge winner can't hide behind an average.
- Worst drop and best rise along the way, because a +4% median can include a -15% trip.
- A timeline of when matches happened, because 14 matches all in 2020 is really one event.
- A "how close" panel: dates that matched 4 of 5, and which one missed.

### A2. How matching works

**Exact values don't work on their own.** RSI is rarely exactly 41.2 twice. Exact match stays as an
option, but it needs a small tolerance, and the default is a range.

Each condition offers four ways to match:

| Mode | Example | Good for |
|---|---|---|
| Near today (± amount) | RSI 41.2 ± 3 | The default for most indicators |
| Your own range | RSI between 30 and 45 | Testing a zone you have in mind |
| Near today (± %) | Volatility within 10% of today | Values that scale |
| Same percentile (± band) | Today is at the 34th percentile, match 24th to 44th | Unbounded values, and anything that drifts over time |

Optional: **direction**, so RSI at 41 and rising can be separated from RSI at 41 and falling. These often
behave differently, so it's worth having from the start.

**Indicators in price units need converting first.** "The 200-day average was $64" means nothing across
years, because prices move. Compare the distance instead, such as +2.1% from the moving average. The
registry will declare each indicator's unit so the page does this by default:

| Unit | Examples | How it's compared |
|---|---|---|
| Bounded | RSI, Stochastic, Williams %R, Aroon, %B, DeMarker | Raw value |
| Price level | MAs, Bollinger, Keltner, Supertrend, Donchian, Ichimoku | % distance from price |
| Unbounded, in price terms | MACD, ATR, TTM momentum | As % of price, or percentile |
| Unbounded, unitless | Z-score, ROC, CCI, drawdown | Raw value or percentile |
| State | Supertrend direction, squeeze on, DeMark count | Equal to today |

Percentiles use only data up to each past date, never the whole history. That's the look-ahead mistake in
Similar Setups, and this page must not repeat it.

### A3. The statistics, and why they need care

Done carelessly, a page like this produces confident nonsense. These rules are the difference.

- **Count episodes, not days.** RSI near 41 for six days running is one event. Overlapping 3-month windows
  would count one rally six times. Matches on neighbouring days merge into one episode, and a new one
  needs a gap as long as the horizon being measured. Existing cooldowns are shorter than the long
  horizons, so this is new.
- **Always compare with normal.** ADC rising 1.6% in 3 months may just be what ADC does. Show every result
  next to the stock's baseline and, optionally, against the sector, a benchmark, or peers.
- **Say when the sample is thin.** With a handful of episodes, show a low-sample warning and no strong
  claims. Five conditions together will often leave very few matches, so show a funnel of how the count
  fell with each one added.
- **Honest t-stats.** Use the month-clustered or Newey-West versions already in the app, not plain t.
- **Testing many things finds luck.** Five indicators, a combination and six horizons is 36 tests.
  Benjamini-Hochberg is in the app but private, so export it and mark what survives.
- **No looking ahead.** A horizon that hasn't finished is excluded, and today is never its own match.
  `computeSignalStats` and `computeForwardReturns` clamp the exit to the last bar, so unfinished horizons
  look like real returns. Don't use them. `computeForwardProfile` also ignores its benchmark argument.
- **Define "today".** Use the last close, as Sigma does, not a live price.

### A4. "And maybe test it"

Three levels, each more honest than the last:

1. **Basic:** the stats above, over the full history.
2. **Luck test:** pick the same number of random dates thousands of times and show how often random
   dates did as well. It's easy to explain, and it's the best single check here.
3. **Walk-forward:** at each past match, use only what was known then. Would this setup have looked good
   at the time, and did it then work? This shows whether a pattern held up or only looks good in hindsight.

### A5. What can be reused, and what's missing

Reuse:

| Need | Existing piece |
|---|---|
| Forward stats and horizons | `runEventStudy` (`lib/eventStudy.ts`), which takes any list of dates |
| One mask per condition, AND/OR | `computeStudyMask`, `combineConditions` (`lib/eventSources.ts`) |
| Clustered t, baselines, benchmarks, by year | `lib/attributionScreen.ts` (`summarize`) |
| Spacing and "exclude the recent past" | `computeSignalAnalogs` (`lib/pairSignalAnalyzer.ts`) |
| Newey-West t | `neweyWestT` (`lib/pairRank.ts`) |
| Multiple-testing correction | `bhCorrection` (private in `EvaluatorPanel`; move it to a lib) |
| Worker pattern | `lib/sigmaAnalogs.ts` and its small worker, the cleanest template |
| Open on Charts, presets, alerts, group scope | `emitChartSignals`, `PagePresets`, `AlertMeButton`, `useGroupScope` |

Missing, and the bulk of the work:

1. **A way to get an indicator's values.** This is the biggest gap. The 53 registry indicators can draw
   themselves, but none can hand over their numbers. Add `series(bars, params)` to `IndicatorDef`, returning
   named outputs with a unit. 23 of them use one helper, so those are quick; the rest need care. RSI, MACD,
   ATR, ROC, Stochastic, OBV and Bollinger sit outside the registry and need bringing in.
2. The matcher in A2.
3. A result that holds each condition, the combination and their overlap.
4. Episode grouping that follows the horizon.
5. Benchmark-relative returns and clustered t in the study engine.
6. Note: `combineConditions` drops a hit when its value is null, so new conditions must always emit one.

Interim option: `computeFeatures` already gives 95 numeric series. Its parameters are fixed (`rsi14` only)
and some use full-history z-scores, so it could prototype the page but shouldn't be what ships.

### A6. Build order

Each phase ships alone and is verified on prod. Pushing to main deploys.

| Phase | What | Size |
|---|---|---|
| **A0 Series layer** | `series()` and units on every numeric indicator, with tests that the numbers match what's drawn | Large |
| **A1 Engine** | Matcher, episodes, combination plus each alone, baseline, worker, plain-TS so alerts can reuse it | Medium |
| **A2 Page** | Stock picker, condition rows, results table, matched dates, open on Charts, saved setups | Medium |
| **A3 Honest stats** | Benchmarks, clustered t, multiple testing, funnel, thin-sample warnings, drawdown stats | Medium |
| **A4 Testing** | Luck test, then walk-forward | Medium |
| **A5 Reach** | Pairs, baskets, weekly and monthly, then Part C | Medium, per item |

Do Part B's reit-viz label fixes (B4 step 1) before A0, so the new page doesn't inherit misleading
numbers.

### A7. Verification

- Known answer: build a synthetic price series where the right result is known, and check the page finds it.
- Every indicator's series equals what its chart draws.
- Causality: cut history at a past date, recompute, and that date's reading must not change. This catches
  look-ahead better than anything else.
- By hand: pick ADC and RSI, list the matches independently, and compare.
- Workbook and Yahoo names both work, and the existing app-wide parity checks stay identical.
- Both data modes. Flipping prod to Bloomberg needs the user's OK each time.

### A8. As built

The user's instruction when starting: no changes to the alert app, no changes to reit-viz indicators, use
the existing indicators. So:

- **A0 changed.** No `series()` field on `IndicatorDef`, and the registry is untouched. `lib/analogMeasures.ts`
  calls the existing compute functions and adds units, giving 38 measures.
- ATR uses the existing true-range `computeATRFromOHLC`, not the close-only chart version. Stochastic is the
  existing Slow Stochastic. OBV and VWAP aren't offered, because their chart forms are stand-ins and workbook
  data has no volume.
- The engine is new (`lib/analogEngine.ts`). `runEventStudy` wasn't reused, because it has no horizon-aware
  spacing and changing it would touch existing pages.
- Part B is not started.

Part C items built the same day:

- **Peers** (`lib/analogPool.ts`, `components/AnalogPeers.tsx`): the anchor's ranges on every name in a group,
  with t-stats clustered by month. The luck test shifts every name's dates by the same bars, because peers
  move together and independent random dates would look far too significant. A perfectly periodic pattern can
  fool a circular shift; real ones aren't periodic.
- **Macro and workbook metrics** (`lib/analogExternal.ts`): macro counts only from when it was public (1, 7, 45
  or 100 days by frequency). One "Workbook metric" measure covers valuation, estimates, short interest and
  ratings. The restatement and FY-roll traps above are not solved, so the page warns instead. Peer runs leave
  metrics out, because peers may not have them.
- **Pairs:** a second ticker runs everything on the ratio. High and low equal the close.
- **Alerts:** screen `analogs` keeps the ranges fixed and fires when the stock is back inside them. One
  stock only, not pairs.

- **Regime split** (`lib/analogRegime.ts`, `components/AnalogRegime.tsx`): any macro series, as rising or falling,
  high or low for its history, or above or below a level. Each episode takes the regime known on its first bar,
  and each regime is judged against ordinary days in that regime. The regimes share the main run's spaced
  episodes, so the counts reconcile. The luck test slides the regime dates along history, because shuffling
  labels would ignore long regimes and bunched episodes. On no-effect data it alarmed in 6 of 120 runs at 5%.
  Peer runs use the same split: one calendar from the anchor stock's bars, so peer dates before its history
  aren't counted, and one shared slide for every name (3 false alarms in 100 runs on no-effect data).

Not built: market breadth, decay view, "best indicator" search, near-match ranking, point-in-time
fundamentals.

## Part B — Indicators in both apps

### B1. The short version

- **reit-viz:** 53 chart indicators, plus 12 moving-average types, a set of built-ins (RSI, MACD, ROC,
  Stochastic, ATR, OBV, Bollinger, VWAP), and event-style signals such as patterns.
- **Alert app:** 184 registered names, though many are outputs of one indicator (13 for MACD S/R alone).
  Every one returns a number.
- **The two sets differ in shape.** reit-viz is stronger on statistics, regimes and shapes; the alert app
  is stronger on classic oscillators and volume. **They can't be made exactly the same by adding names,
  because about 25 share a name but compute something different.**

### B2. Same maths

SMA, EMA, WMA, ALMA, CCI, ROC, Keltner, Donchian, Ichimoku lines, Choppiness, Vortex, TTM Squeeze, DeMarker,
percentile, robust z, LSMA at offset 0, Bollinger overlay, historical volatility, TD Setup, TD perfection,
TD Combo, single-timeframe MACD S/R, fractal trendlines, MA Slope, Indicator Response. Slow Stochastic
matches at 14/3/3.

Defaults differ on a few (ROC 12 vs 10, volatility 21 vs 20, fractal 10 vs 8), so "same" needs the same
settings. Some were matched by library name, not read: talib CCI, WMA, TRIMA, TRIX, MFI, UltOsc, CMO,
LinearReg, Aroon and PlusDI.

### B3. Same name, different number

These matter most, because they look identical and disagree.

| Indicator | reit-viz | Alert app | Size of the gap |
|---|---|---|---|
| **ATR** | Chart pane is close-only (smoothed daily change) | True range | **Different indicator** |
| **OBV** | Chart counts ±1 steps | True volume | **Different indicator** |
| **VWAP** | Expanding mean of close | Rolling 20 of typical price | **Different indicator** |
| **Stochastic** | Fast, close-only %K | Slow 5/3/3 | **Different indicator** |
| **HARSI** | Heikin-Ashi of price, then RSI, ±80 | Heikin-Ashi built from RSI, ±50 | **Different indicator** |
| **Kalman** | Local trend on log price; noise uses the full sample, so not strictly causal | Alpha-beta filter on price | **Different indicator** |
| **FRAMA** | Second window spans n bars | Windows exclude the current bar | Different result |
| **TD REI** | Ungated | Gated by range expansion | Different result |
| **Skew, kurtosis, entropy** | On log returns | On raw level | Different result |
| **% from MA** | Signed | Absolute | Loses direction |
| **Momentum** | Return | Difference | Different units |
| **EWO** | HL2, raw | Close, percent | Different units |
| **Z-score** | Registry sample σ, catalog population σ | Population σ | Small |
| **Bollinger %B, bandwidth** | Sample σ, 2.6% wider at n=20 | Population σ | Small |
| **HMA** | Three versions in reit-viz alone; HMA(21) differs by which you get | Floor/floor | Small to moderate |
| **T3** | Close | HLCC4 default | Moderate |
| **LSMA/SLSMA offset** | Projects along the fit | Shifts bars | Moderate |
| **Winsor z** | Current value not clipped | Clipped | Small |
| **TD Countdown** | No bar-13 deferral | Has it | Occasional |
| **TDST** | True high/low | Differs | Occasional |
| **Ichimoku cloud** | Shifted | Unshifted by default | Display |
| **MACD, ADX, KAMA, PSAR, Supertrend, DEMA, TEMA** | Same formula, different starting seed or edge rule | | Fades with time |
| **RSI** | Same | Same, but a flat window gives 100 vs 0 | Edge case |

Three more findings:

- **The alert scanner loads only about 280 daily bars; reit-viz uses full history.** An EMA 200 on 280 bars
  still carries about 45% of its starting seed by this estimate, so identical formulas can show different
  numbers. Fixing this is a data change, not a formula change.
- **Two likely bugs in the alert app:** `ppo` uses SMA though its comment says EMA, and `fMa` has no case
  for KAMA, FRAMA, T3, LSMA, SLSMA or VWMA, so those silently become HMA in `ma_distance_pct` and `harsi_ma`.
- **reit-viz's own labels mislead.** ATR, Stochastic, OBV and VWAP on the chart are close-only stand-ins.
  Volume matters here too: workbook data has no volume, so volume indicators need Yahoo.

**Only in reit-viz:** Aroon up/down, autocorrelation, correlation, CUSUM, HMM regimes, min-max, regression
residual and slope, frac-diff, IQR position, persistence, percentile dispersion, rank ROC, drawdown, %B,
bandwidth, half-life, Hurst, efficiency ratio, VHF, Heikin-Ashi flips, Trendlines v2, S/R levels, fib, 18
patterns, pair and valuation signals, multi-timeframe MACD S/R.

**Only in the alert app:** RMA, TRIMA, VWMA, ZLEMA, VIDYA, McGinley, MOM, CMO, TRIX, PPO, Ultimate
Oscillator, Fisher, Connors RSI, Coppock, Elder, Klinger, MFI, AD, CMF, Chaikin, OBV MACD, StochRSI, NATR,
StdDev, Trend Magic, Kalman ROC Stoch, MAD, median, spread z-score, Pivot S/R, the convergence family, and
generic transforms like `crossover` and `streak`.

**Effort to add to reit-viz:**
- Quick: RMA, TRIMA, ZLEMA, McGinley, VWMA, MOM, CMO, TRIX, PPO, NATR, StdDev, Aroon oscillator, Elder,
  Coppock, median, MAD, volume ratio, Donchian width and position.
- Moderate: StochRSI, MFI, AD, CMF, Chaikin, true OBV, Ultimate, Fisher, Connors, VIDYA, Klinger, Trend
  Magic, spread z-score, alert-style Kalman and HARSI.
- Hard: OBV MACD, Pivot S/R, the convergence and transform family (needs an expression layer).

**Effort to add to the alert app:**
- Quick: signed MA distance, %B, bandwidth, drawdown, min-max, IQR position, rank ROC, persistence,
  dispersion, efficiency ratio, VHF, Aroon up/down, regression slope/R²/residual, log-return input.
- Moderate: frac-diff, half-life, Hurst, autocorrelation, Heikin-Ashi, causal Kalman.
- Hard: CUSUM, HMM, S/R levels, Trendlines v2, fib, 18 patterns, multi-timeframe MACD S/R.
- **Can't match without new data:** valuation and fundamental signals (no such data), and correlation and
  spreads (the evaluator takes one series).

### B4. Getting to one set

"Exactly the same" takes a shared definition, not just more indicators. Proposed order:

1. **Fix what's wrong on each side.** reit-viz: real ATR, Stochastic, OBV and VWAP where OHLC or volume
   exists, one HMA. Alert app: `ppo`, `fMa`. This is the most valuable step and is small.
2. **Write one spec.** A single reference file naming each indicator with its formula, seed, defaults and
   edge cases. Where the apps disagree, this decides (decision 3).
3. **Cross-check with golden files.** Run both apps on the same price files and compare every output to
   a tolerance, in CI on both repos. Without this, they drift apart again. It also replaces this
   document's "formulas look the same" with real proof.
4. **Fill the gaps,** quick ones first, per B3.
5. **Lookback:** give the alert scanner enough warm-up bars that long averages settle.
6. **Hard items last.** Shapes such as patterns and trendlines need a numeric form in Go, such as distance
   or a break pulse.

**Risk:** changing a formula in the alert app changes when live alerts fire. Each change needs a list of
affected alerts first. It's a separate repo with its own auto-deploy, and it shares one FMP key with
reit-viz, so more history per name uses a quota that has run out before.

**Sensible exceptions:** valuation, fundamental and pair signals can't exist in the alert app without new
data, so "exactly the same" should mean the technical set (decision 4).

## Part C — Making it better

Roughly in order of value for effort.

**More kinds of condition.** The engine shouldn't care where a number comes from.

| Condition | Example | Note |
|---|---|---|
| Valuation | P/FFO in its own 20th to 30th percentile | Daily series exist. Needs a daily level condition; today's only fires on print days |
| Valuation vs peers | Discount to sector at its widest third | Premium/Discount has the logic |
| Estimates | FY1 revisions up over 3 months | Data exists |
| Short interest, ratings | SI above its 80th percentile | Data exists |
| Macro regime | 10Y rising, VIX below 20, curve inverted | FRED is in the app. Likely the most useful addition for REITs |
| Calendar | Within 10 days of earnings | Event Study has these |
| Relative strength | ADC vs its sector, near a 6-month high | Ratio series exist |
| Market breadth | Share of REITs above their 200-day | Would need building |

**Data traps with fundamentals**, which need solving before trusting these results:

- **Restated numbers:** merges overwrite past values, so history can show figures nobody had then. Old
  values are saved but no series reads them. Point-in-time series are the proper fix.
- **Report timing:** dates are good but approximate, and fall back to period end plus 60 to 75 days.
- **Carried values:** a quarterly number matches every day of the quarter, which inflates counts unless
  grouped by print.
- **FY rolls:** multiples step at each roll, and the rescaling changes past levels with later rolls.
- **Unverified:** whether consensus history is point-in-time. Check this first.

**Better results:**

- **Peer pooling.** One stock has few matches. Running the same setup across all net-lease REITs gives many
  more episodes and shows whether it's a real pattern or an ADC quirk. Group scope makes this cheap, and it
  may be the single biggest improvement to reliability.
- **Current screen.** Save a setup, then show which stocks are in it today.
- **Alert when a saved setup recurs,** through the nightly alert engine.
- **Pairs:** the same question on ADC/O as a ratio.
- **Regime split:** "worked in rising rates, not falling".
- **Near-matches.** Rank past dates by closeness across all conditions at once, using the causal version of
  the Similar Setups idea, with the exact-match table as the honest check.
- **Decay:** see whether it worked in 2015 but stopped.
- **Trade view:** turn a setup into an entry, stop and exit, and hand it to the optimizers.
- **Best indicator search:** "which indicators best explain ADC's forward returns today?" This is the
  riskiest, because searching finds luck, so it must use walk-forward and multiple-testing correction.

## Part D — Decisions for the user

1. **Where does it live?** Recommended: a new Analogs tab in the Setups hub.
2. **Default match:** recommended ± range around today, with exact, custom range and percentile as options.
3. **Which app wins when they disagree?** Recommended, per indicator: the standard textbook or TradingView
   definition, so real ATR, OBV and VWAP come from the alert app, and the statistics from reit-viz. HARSI and
   Kalman need your call, because both versions are legitimate and your alerts may rely on the alert app's.
4. **Does "exactly the same" cover only technical indicators?** Recommended: yes, since valuation signals
   need data the alert app doesn't have.
5. **Order:** recommended: B4 step 1 (fixes), then the tab, with the rest of Part B alongside. A0 needs the
   fixes first, and everything else can run in parallel.
6. **Start with all indicators, or a core set?** Recommended: ship the tab with about 15 common ones
   (RSI, MACD, MA distance, Bollinger %B, ATR, Stochastic, ADX, ROC, z-score, drawdown, and so on), then
   widen. Value comes sooner, and the matching rules get tested first.

## Rank the group (2026-11-11)

The user asked for an analog-based ranking: which names' current setups have historically been followed by the best returns.
- **Section:** Analogs › **Rank the group** (`components/AnalogRank.tsx`, kernel `lib/analogRank.ts`, loader
  `lib/analogRankLoad.ts`, worker tasks `rank` / `rankValidate`).
- **How names are matched:** every name in a group scope gets the page's conditions matched around **its own**
  readings today. That's the difference from Across peers, which reuses the anchor's fixed bands.
- **Engine:** each row runs through `runAnalogs` (luck trials off). Rows equal the single-stock study on that name
  (golden test), and prices load the study's way (`fetchTickerOHLCV`; Yahoo bars only for non-workbook names).
- **Ranking:** by edge vs normal (default), median, mean, hit or t at the page's horizon, with a min-matches filter.
  Name → open its study; Weekly Ranks / wall / CSV.
- **Left out:** macro / workbook-metric conditions (each name would need its own feed).

**Validate.** At each month-end, the ranking is rebuilt from bars up to that date only (golden test: later prices
never change an earlier score) and tested with `runRankValidate`, next to a drift control (each name's ordinary-day
mean up to the date).
- **Golden test** (`scripts/test-analog-rank.ts`): a planted post-drop bounce is found at IC t 6.6 vs drift t 0.07,
  and random walks show t 0.8.
- **Local (ADC's subindustry, 15 names, RSI + % from MA, 3M, 33 month-ends):** analog score IC t 0.26 (no edge),
  drift t 1.68.

## Indicator timeframe + Same decile + pair alerts (2026-11-24)

The user asked to read a setup as "weekly RSI is in decile X and daily RSI is in decile Y" for a stock or a pair.
- **Timeframe per condition:** `params.tf` = `"W"` / `"M"` (absent = the run's bars, so old configs, presets and
  alerts are unchanged). `lib/analogMeasures.measureSeries` runs the measure on Charts-identical W/M bars
  (`downsampleOhlc`) and gives each bar the **last completed** week's / month's value: a week counts from the next
  bar after it ends, the same timing as `lib/completedWeeks` and HARSI › MTF Deciles. On a Friday close the weekly
  reading is still the week before. Only coarser-than-the-bars choices are offered (`tfChoices`); switching the
  bars drops a timeframe that's no longer coarser. `measureName` prefixes it ("Weekly RSI 14"). Because `tf` lives
  in params, peer bands, Rank the group, Rank Matrix and alerts all carry it without extra plumbing; every
  `m.series` call site in the analog libs now goes through `measureSeries`.
- **Same decile** match mode (`MatchMode "decile"`): the fixed tenth of its own causal-percentile history today's
  reading sits in (10th–20th pct = decile 2), both edges included, like a peer band. `decileOf` in analogEngine.
- **"Weekly × daily RSI deciles"** button: sets weekly RSI 14 + daily RSI 14, both Same decile (daily bars only).
- **Pairs:** the ratio is built by `lib/analogPair.ratioOhlcv`, shared by the page and the nightly alert, so the
  weekly timeframe reads the ratio's own weekly bars. **Alerts now work on a pair** (`spec.pairB`; absent = single
  stock); workbook-metric conditions are refused on a pair. Hit subject = `A/B`.
- **Tests:** `scripts/test-analogs.ts` (weekly = last completed week's RSI; constant through the week; equals the
  weekly-bars run; no look-ahead for every measure at W and M cut mid-week/month; decile band; band keeps tf;
  ratio), `scripts/test-alert-freq.ts` (weekly-timeframe band, pair alert, pair + weekly, missing leg).
- **"Incl. Friday's close" timing** (`params.tfAt = "close"`, added the same day on the user's ask): a week (month)
  also counts on its own last bar, whose close IS the week's close, so no later price is used. "Last bar of its
  week" is a calendar fact: the next bar is in a new week, or on the newest bar the next weekday is (Friday counts;
  a Thursday before Good Friday counts only once the next bar arrives). Named "Weekly RSI 14 (Fri close)" /
  "(month-end close)"; picked as "Weekly, incl. Friday's close" in the Timeframe picker; absent = from the next bar.
  Tests: own-week value on every week's last bar, mid-week = last completed, newest-bar Friday vs Wednesday,
  month-end, no look-ahead for every measure at W and M, band and alert keep it.
- **Peers and Rank the group on a pair** (same day): a "pair set" picker in each section (`lib/analogPairSet`):
  each name ÷ B, A ÷ each name (which hedge for A), or every unordered pair in the group (first-listed on top;
  the anchor keeps the page's orientation; a ranking's bottom = the other way up's top). Peers leave the anchor
  pair out; Rank keeps it, and its row equals the study above (same loader). Legs load once on the main thread
  (`analogRankLoad.loadRankLegs`, the study's sources); the worker builds each ratio, uses it and drops it
  (`lib/analogRankBuild.buildPairName`, worker `pairs` + `raw` payload on pool / rank / rankValidate), so memory
  stays flat (990 synthetic pairs: rank 24 s, peers 8 s, ~175 MB heap). Caps: 2,000 pairs per run, 150 for
  Validate (it holds every series). Pair rows: study button opens that pair; chart button opens the ratio pane
  (`OpenInChartsButton pairB` → `pairToCharts`); no Weekly Ranks / Wall. Choices persist as `peerPairs` /
  `rankPairs` in the page config.
- **Not built:** a "live week" option (the in-progress week as a bar, like MTF Deciles' live mode).
