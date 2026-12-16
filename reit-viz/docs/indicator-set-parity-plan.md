# Indicator set parity: the Scanner and Charts offer the same indicators, computed the same way

Status: 2026-12-16. The choices are made (§4: A3, B1, C3, D1, E1, F1, as recommended). Step 1, the §2.5
fixes, is live (PR #29; a prod scan of each fixed form, 17/17). Step 2, the list and its guards, is live (PR #30; a prod
check of the Indicator Library, 13/13). Step 3, the number fixtures, is live (PR #34; a prod probe, 15/15, and the
checker, 167/167). Step 4's first family, the moving averages, is live (PR #35; a prod probe, 13/13, and the checker,
167/167). Its second, ATR, Stochastic, OBV and VWAP, is live (PR #36; a prod probe, 13/13, and the checker, 167/167).
Its third, the statistics, is live (PR #37; a prod probe, 17/17). Its fourth, HARSI, is live (PR #38; a prod probe, 16/16,
and the checker, 167/167). Its fifth, Ichimoku, is live (PR #39; a prod probe, 15/15, and the checker, 167/167). Its
last, the warm-up, is live (PR #40; a prod probe, 17/17, and the checker, 167/167). Step 5's first part, the hand-off and
the scan view reading the list, is live (PR #43; a prod probe, 20/20, and the checker, 167/167). Its second, Indicator
Response and VWAP, is live (PR #44; a prod probe, 21/21, and the checker, 167/167). Step 6's first part, the Alert
indicator on Charts, is live (PR #45; a prod probe, 22/22, and the checker, 167/167). Its second part, Open in Charts
drawing the rest as Alert indicators, is live (PR #46; a prod probe, 20/20, and the checker, 167/167). Step 7, pairs, is
live (PR #47; a prod probe, 17/17, and the checker, 166/167: its one failure was the user's own open tab saving its
workspace, not the checker). Step 8's first batch, Bollinger %B and bandwidth, drawdown, efficiency ratio and VHF, is
live (PR #48; a prod probe, 26/26, and the checker, 167/167). Its second, min-max, IQR position, rank rate of change,
percentile dispersion and band persistence, is live (PR #49; a prod probe, 26/26, and the checker, 167/167). Its third, regression slope and
residual, Hurst, half-life and autocorrelation, is live (PR #50; a prod probe, 29/29, and the checker, 167/167). Its
fourth, the list's last Charts-only entries resolved, is live (PR #51; a prod probe, 18/18, and
the checker, 167/167). Its fifth, the Trend Template and fractional
difference, is live (PR #52; a prod probe, 22/22, and the checker, 167/167): with it every Charts indicator is in the
engine or listed `never` with why. Step 9, the pickers, is live (PR #53; a prod probe, 34/34, and
the checker, 167/167). Every step is done.

## 1. Goal

Three promises, each checked by a test:

1. **Scan it, chart it.** Anything you can scan or alert on, you can put on Charts under the same name and settings,
   and Charts draws the scan's numbers.
2. **Chart it, scan it.** Anything on Charts that is a number per bar, you can scan for. Where one can't be scanned,
   the list says why.
3. **No silent drift.** CI fails when either side gains, loses or changes an indicator and the shared list doesn't
   say so.

Today none of the three holds in general. The condition bridge (`viz/condition-bridge.ts`) proves about 40 conditions
pass and fail alike on both sides. But it tests conditions, not the lines Charts draws, and it covers a third of what
the Scanner offers.

## 2. Where things stand (read from the code, 2026-12-15)

The alert engine's registry (`stockalert/indicator/registry.go`) has about 90 functions. The Scanner and Add Alert share
one picker, so they offer the same ones. Charts has about 70: 12 MA types, 11 built-ins and about 50 in its registry.

### 2.1 On both sides, and shown to agree (for conditions)

These are carried by the bridge and tested against `viz_parity.json`:
- **MAs:** SMA, EMA, WMA, DEMA, TEMA, KAMA (as `kama(length=n)`), ALMA, LSMA, SLSMA.
- **Oscillators:** RSI, ROC, CCI, Williams %R, Stochastic (the alert `stoch_k` is Charts' Slow Stochastic), ADX and
  ±DI, Aroon, MACD (12/26/9 only), TD DeMarker.
- **Bands and trend:** Bollinger, Keltner, Donchian, SuperTrend, Parabolic SAR, Ichimoku, rolling highest/lowest.
- **HARSI (Charts version):** `harsi_charts_*` equals Charts' HARSI to 1e-6 (`TestVizHarsiParity`). It is the only
  number-by-number check today.

The bridge evaluates with viz's MTF Setups code. For most of these that is the code Charts draws with. The SMA, EMA and
HMA lines on the candles are a separate path, which is how the HMA gap below got through.

### 2.2 On both sides under the same name, but computed differently

This is the dangerous group: the name promises a match that isn't there.

| Indicator | Alert engine | Charts | Effect |
|---|---|---|---|
| ~~**HMA**~~ | half period and √n rounded down | the line on the candles rounded them to nearest (`indicators.ts` `computeHMA`) | **Closed in step 4:** Charts rounds down too |
| ~~**ATR**~~ | true range, Wilder | built-in pane: \|change in close\| | **Closed in step 4:** the pane uses the true range on a stock's candles |
| ~~**Stochastic**~~ | `stoch_k` 5/3/3 on high/low/close | built-in pane: high and low of *closes*, no slowing | **Closed in step 4:** on a stock's candles the pane is `stoch_k(k, 1, d)` (the Slow Stochastic was already the engine's) |
| ~~**OBV**~~ | real volume | built-in: +1/−1 per bar, no volume | **Closed in step 4:** real volume where the candles carry it to the last bar. A running total, so the levels differ by where each side starts |
| ~~**VWAP**~~ | rolling 20-bar, HLC3 × volume | running average of price from the first bar, no volume | **Closed in step 4:** the engine's rolling VWAP, where the candles carry volume to the last bar |
| ~~**FRAMA**~~ | on high/low midpoint | on closes, and (found in step 4) its second half was n bars wide, its windows included the bar, and it started from the first bar | **Closed in step 4:** Charts computes the engine's FRAMA on a stock's candles |
| ~~**T3**~~ | on (H+L+2C)/4, TA-Lib's seeding | on closes, each EMA from the first bar | **Closed in step 4:** Charts uses the blend and TA-Lib's seeding on a stock's candles |
| ~~**HARSI**~~ | `harsi_*`: candles from the RSIs of close, high and low, about ±50 | RSI of the Heikin-Ashi close, ±80 (= engine `harsi_charts_*`) | **Closed in step 4:** Charts draws the engine's too, as "HARSI (alert version)", and both pickers name both |
| ~~**Z-score**~~ | population σ, 20 bars | sample σ, 63 bars | **Closed in step 4:** the engine uses the sample σ; the defaults still differ |
| ~~**Percent rank**~~ | share of the previous N bars at or below | (count at or below − 1)/(N − 1) | **Closed in step 4:** the engine counts Charts' window, the N bars with the bar itself |
| ~~**Skew, kurtosis**~~ | on the input (close) | on log returns | **Closed in step 4:** the engine reads log returns |
| ~~**Ichimoku**~~ | spans unshifted unless `visual=True` | spans shifted 26 bars ahead | **Closed in step 4:** the hand-off draws each span where the engine reads it |
| **ROC default** | 10 bars | 12 (Add Alert's default is also 12) | Only an expression with no period |
| Compared in step 3 | **Same:** MACD S/R, MA Slope + Curvature, Indicator Response, TD Combo, TTM Squeeze, Choppiness, Vortex, robust z. **Differ:** TD Sequential (the countdown's 13th: the engine keeps DeMark's bar-8 rule), TDST (Charts takes true highs and lows), TD REI (the engine keeps the range-expansion filter), ~~winsorized z (the engine clipped the current value too), entropy (Charts bins log returns, the engine levels)~~ (both closed in step 4), historical vs realized volatility (equal on daily bars; on weekly Charts annualizes by √52, the engine by √252) | | The list's notes say how; Trend Template stays Charts-only (alerts write it as MA conditions) |

### 2.3 Alert engine only (about 45)

- **MAs:** RMA/SMMA, TRIMA, VWMA, ZLEMA, VIDYA, McGinley, Kalman MA (Charts' "Kalman" is a different filter), linear
  regression.
- **Oscillators:** Momentum, Stoch RSI, CMO, MFI, TRIX, PPO (SMA mode), Ultimate Oscillator, Fisher, Connors RSI, Elliott
  Wave Oscillator, Coppock, Elder Ray, Klinger, Kalman ROC Stoch, OBV MACD, smoothed RSI.
- **Volatility and volume:** NATR, standard deviation, historical volatility (near Charts' realized volatility), volume
  ratio, A/D, CMF, Chaikin oscillator.
- **Trend:** Trend Magic, squeeze on/off, regression slope, MA slopes.
- **Statistics:** rolling median, MAD, percentile, MA spread z-score, distance from an MA.
- **Levels and patterns:** Pivot S/R, auto trendlines (Charts' Trendlines v2 is a different method), engine HARSI.
- **Building blocks** (not indicators, nothing to chart): crossover, rising, falling, change, bars since, streak,
  converging, gap.

### 2.4 Charts only (about 25)

- **Numbers per bar:** % from MA (the engine has an unsigned version), Bollinger %B and bandwidth, drawdown, efficiency
  ratio, VHF, regression slope + R², min-max, IQR position, rank ROC, percentile dispersion, percent rank + percentiles,
  persistence, autocorrelation, Hurst, AR(1) half-life, regression residual, fractional difference, MACD S/R
  oscillator, Heikin-Ashi candles, mean ± σ bands, HARSI MTF deciles.
- **Not a number per bar:** fractal trendlines, Trendlines v2, S/R levels, Fibonacci, patterns, bases, major levels.
- **Can't be scanned honestly:** the HMM regime overlay (it uses later bars), and the static mean band (it uses the whole
  window).

### 2.5 Alert conditions that can't fire, found on the way

**Fixed in the engine** (step 1), so alerts already saved in these forms are repaired too. Each fix has a test in
`stockalert/expr/broken_conditions_test.go` that failed before it. A read-only count on prod (2026-12-15) found none
of them in the 175 live alerts (292 conditions: `rsi` 232, `harsi_flip` 59, `relative_gap` and `ema` once each), the
one saved Scanner preset, or any nightly screen. So no live alert changes; what Add Alert and the Scanner write from
now on works.

Each was in Add Alert and the Scanner:
1. **Ichimoku lagging span** (4 conditions): the UI asks for `ichimoku_lagging(visual=True)[-1]`, which is always empty
   on the last bar, so the comparison is always false.
2. **Pivot S/R "near any" and "any crossover"**: the UI writes `abs(...)`, which the expression parser doesn't have.
3. **Trend Magic "any cross"** compares two comparisons; it probably doesn't parse (to confirm with a test).
4. **"Price near MA" with KAMA, FRAMA, T3, LSMA, SLSMA or VWMA** silently measures from an HMA: the engine's shared MA
   helper (`fMa`) turns unknown types into HMA. HARSI's MA, MA spread z-score and MA Slope share it.
5. **RSI overbought** ignores a custom period and always uses RSI(14).
6. **`kama(20)` and `frama(20)`** typed as expressions run as KAMA(21) and FRAMA(16): the period is dropped. Add Alert
   writes `length=`, so only hand-typed ones are hit.
7. **`supertrend_line(10, 3)`** drops the 3.

Also fixed while there: an index inside a function call (`abs(x[-2])`) was silently dropped and is now the bar it
reads; the engine's MA helper also takes `SMMA`, the other name the MA shortcuts accept for RMA.

**Found by step 2's test** (`ui_conditions_test.go`, which runs every condition the builder offers):
- **21 "Raw Value" picks** (ATR, CCI, ROC, SAR, the five Donchian values, EWO, HARSI, Kalman ROC Stoch, OBV MACD, MA
  z-score, percent rank, percentile, rolling median, MAD, skew, kurtosis, entropy) wrote a bare value with no
  comparison, which the engine refuses, so every alert or scan with one failed. They are out of the builder and the
  Indicator Library. The Scanner already shows each indicator's value as a column. None was in a live alert.
- **Two defaults that make a condition meaningless**, left as they are because the level is the user's to set:
  "Low entropy" starts at 0.2, below any 20-bar entropy on the test's bars (0.63 at the lowest), so it never holds;
  "MAD compare" starts at `> 0`, which holds whenever the price moved. The test runs them at 0.75 and 2.

## 3. Design

### 3.1 One list both sides read

`shared/indicatorCatalog.json`. It is JSON so the Go tests read the same file. One entry per indicator:
- `id`, `label` and `group`: the name and group both pickers show;
- the engine side: the function, its parameters with defaults, its output lines;
- the Charts side: built-in, MA type or registry id, how each parameter maps, which line;
- what it needs: close only, high/low, or volume; whether it works on pairs;
- `status`: `same`, `differs` (with what differs), `engine-only` or `charts-only` (with a reason), or `never` (with a
  reason).

The alert → Charts hand-off (`viz/condition-indicators.ts`) and the scan view's presets then read the list instead of
keeping tables of their own. A `differs` entry draws the engine's own line, never Charts' look-alike.

### 3.2 Number fixtures, both directions

The same pattern as the bridge's `viz_parity.json`, but for values, not pass/fail:
- `npx tsx scripts/indicator-parity-fixture.ts --write` runs **the code Charts draws with** (imported, not copied) for
  every `same` entry and a few settings each. It runs on the bridge's three bar sets (AAPL, ADC, a synthetic series,
  900 bars) plus one ratio. It writes `stockalert/expr/testdata/indicator_parity.json`.
- **Go test:** the engine's function on those bars equals each value to 1e-6 relative, after the warm-up the entry
  states.
- **TS test:** Charts' code still writes the same file. A change on either side fails until the other agrees, or the
  entry is marked `differs`.
- **Warm-up:** several engine functions leave TA-Lib's zeros in the warm-up bars instead of empty values (HMA, MACD,
  Bollinger, ADX, stochastics), so a condition there compares with 0. The fixture records both sides; §5 step 4 decides
  per function. Step 4 made them empty (§5, "Warm-up").

### 3.3 Completeness guards

These tests make promise 3 hold:
- **Go:** every name in `NewDefaultRegistry()`, aliases included, has an entry.
- **TS:** every Charts built-in key, MA type and registry id has an entry.
- **TS:** every function Add Alert / the Scanner can write has an entry.

A new indicator on either side fails CI until it is listed, with its counterpart or the reason it has none. The first
run fails on everything; seeding the list from §2 makes it pass.

### 3.4 Which definition wins when they differ

**The engine's, by default.** It is what fires alerts and passes scans, and Charts should show that. Changing Charts
moves a line on the screen. Changing the engine changes when live alerts fire. So any engine change first counts the
live alerts it touches (a read-only query on prod), and the PR states the count.

Exceptions:
- the engine is the one that's wrong (§2.5);
- Charts' definition feeds research pages, and no live alert uses the engine's (choice C).

### 3.5 Pairs

Charts draws a pair two ways. A relative-value pane (Open in Charts for a pair alert, the Relative Value presets) is one
line of closes, so high/low indicators read closes there. An "A/B" ticker (Pairs' and Correlation's "Open in Charts as
ratio") draws candles, each the envelope of the four divided fields, and its indicators read that envelope. The engine
builds ratio candles (high ÷ high, low ÷ low, close ÷ close; volume 0). With choice D1, Charts' pair panes get the same
candles from the same rule, and high/low indicators draw on pairs and match the scan. Volume indicators stay off on
pairs on both sides, because pairs have no volume.

## 4. Choices

| | Question | Options | Recommendation |
|---|---|---|---|
| **A** | Engine-only indicators on Charts | **A1** one Charts entry, "Alert indicator": Charts sends the pane's own bars and an engine expression to a new PriceService call and draws what comes back. Exact by construction, covers every engine indicator, including future ones · **A2** port each to TypeScript, fixture-tested · **A3** A1 now, A2 later for the few you use daily | **A3.** A1 closes the whole gap in one step and can't drift. Porting costs about 45 functions' worth of code that has to be kept equal. A1 needs the alert stack up and makes a round trip per change, so the everyday ones can be ported later. |
| **B** | Charts-only indicators in the Scanner | **B1** port the per-bar, honest ones (§2.4, first list) to Go, fixture-tested, in batches; list the rest with reasons · **B2** list all as Charts-only | **B1.** They are small functions, and the fixture proves each. |
| **C** | Where the maths differ | **C1** the engine's definition everywhere; Charts follows · **C2** Charts' everywhere; the engine follows · **C3** per row: C1 by default; C2 for the statistics (z-score, percent rank, skew, kurtosis) if no live alert uses the engine's | **C3.** Charts' statistics feed research pages; moving them would move past results. |
| **D** | Pairs | **D1** Charts' pair panes get ratio candles built like the engine's · **D2** keep pairs close-only and mark high/low indicators "not on pairs" on both sides | **D1.** Otherwise half the oscillators can't be checked on pairs, and pairs are what your templates scan. |
| **E** | The §2.5 conditions | **E1** fix first, in their own PR, each with a failing test and a count of live alerts affected · **E2** fold them into the rest | **E1.** They are live alerts that can't fire today, and the fixes are small. |
| **F** | The pickers | **F1** both pickers take names and groups from the list; their layouts stay · **F2** one shared picker component · **F3** names checked by a test only | **F1.** F2 is a large UI change for little gain. |

## 5. Build steps (with the recommendations)

1. **The §2.5 fixes (E1).** One Go or TS test each that fails now:
   - lagging span compares the current close with the close 26 bars back;
   - `abs()` in the parser (or the UI writes `== 1 or == -1`);
   - Trend Magic's cross as two conditions;
   - `fMa` covers every type the pickers offer, or refuses one it can't do (never a silent HMA);
   - RSI overbought keeps its period;
   - positional KAMA, FRAMA and SuperTrend arguments.

   Count the live alerts each one touches first (read-only; never `listPortfolios`).
2. **The list and its guards** (§3.1, §3.3), seeded from §2. No behaviour changes. **Built:**
   - `shared/indicatorCatalog.json`: 128 entries, every engine function (188) and every Charts key (85) once.
   - `stockalert/expr/indicator_catalog_test.go`: every registered function and alias is listed, and each entry's
     status matches its sides.
   - `scripts/indicator-catalog.test.ts`: every Charts MA, built-in and registry id is listed; every function the
     builder writes is a listed engine function; no condition writes a bare value.
   - The builder's own conditions, run by the engine: `scripts/ui-conditions-fixture.ts` writes every condition Add
     Alert and the Scanner offer, as the builder saves them (its defaults moved to `addDefaults.ts` for this), to
     `stockalert/expr/testdata/ui_conditions.json` (564 conditions). `ui_conditions_test.go` evaluates each on the
     bridge's three series and fails on an error, on a condition that never holds, or on one that always holds,
     unless it is excused with a reason. Not covered: cross-timeframe and pullback conditions (they need other
     timeframes' bars) and typed expressions.
3. **The fixtures** (§3.2) for every entry on both sides. The results move entries between `same` and `differs`, and
   settle §2.2's "not yet compared" row. **Live** (PR #34, 2026-12-15; a prod probe, 15/15, and the checker, 167/167):
   - `scripts/indicator-parity-fixture.ts --write` writes `stockalert/expr/testdata/indicator_parity.json`: 141 engine
     expressions then (176 now), two settings for most, each with the line Charts draws for it on
     the last 150 bars of the bridge's three sets, of the AAPL/ADC ratio candles (the engine's rule), and on the last 20
     bars of AAPL by week. What Charts draws comes from the alert → Charts hand-off, ChartPane's own paths (MAs, ATR,
     OBV, VWAP), or, where Charts draws a level book or markers (MACD S/R, MA Slope, TD Sequential), the function it
     draws with, read per bar.
   - `stockalert/expr/indicator_parity_test.go`: the engine equals Charts to 1e-6 relative (the weekly set to 1e-3: on
     188 bars recursive lines still carry their seeds, about 1e-4). An entry marked `same` must agree on every case, one
     marked `differs` must disagree somewhere, nothing else may have cases, and every `same` entry has one.
   - `scripts/indicator-parity.test.ts` (in `deploy-stack.yml`): the file is what Charts' code computes today, and every
     entry on both sides has cases.
   - Results. The list is now 33 `same`, 17 `differs`, none unchecked (127 entries):
     - The 25 `same` entries agreed, but one engine bug turned up: `macd_line`, `macd_signal` and `macd_histogram` took
       no positional settings (only `macd` was remapped), so `macd_line(8, 21, 5)` ran as 12/26/9. Fixed in the
       parser. No live alert reads MACD (the 12-15 count: rsi 232, harsi_flip 59, relative_gap 1, ema 1), and Add
       Alert writes `fast=`. The hand-off had the mirror bug: it didn't read `fast=`, so Charts drew those at 12/26/9.
     - The 13 unchecked and historical/realized volatility settled as in §2.2. The two volatility entries are now one.
     - Every `differs` row confirmed, ATR included: Charts' true-range ATR already equals the engine's, so step 4's ATR
       change is which function the pane calls.
     - The scan view now shows Charts' own MACD S/R for a `macd_sr_*` condition (the one newly `same` entry the
       hand-off draws), and the hand-off passes `max_levels` to it.
     - Left for step 4: go-talib's T3 panics with fewer than 6×(length−1)+1 bars, so `t3(37)` on a short history is an
       error, not an empty reading. The weekly case shows it. (Done in step 4's MA family.)
4. **Close §2.2**, one PR per family, by choice C:
   - **MAs:** Charts' HMA line rounds down like everything else. FRAMA and T3 take the engine's inputs on stocks, then
     the bridge carries them. **Live** (PR #35, 2026-12-15; prod probe 13/13: the scan view of O draws Charts' FRAMA 20,
     T3 10 and HMA 21 at the engine's readings, and a weekly T3(100) is no reading; checker 167/167):
     - HMA: `computeHMA` (the line on the candles, the Stock Screener, pair mini-charts) rounds down. The Screener's
       guard that carried only HMA periods where the two roundings agreed is gone.
     - T3 only differed in its input: on (H+L+2C)/4 Charts already matched to 1e-12. `t3Series` now also seeds and warms
       up as TA-Lib (first value at bar 6×(length−1), nothing on a shorter history), so the two agree from the first bar.
     - FRAMA differed in its formula too, not only its input: Charts' second half was n bars wide (Ehlers' is n/2), its
       windows included the bar (the engine's end the bar before) and it started from the first bar (the engine from
       bar n). By choice C1 `framaSeries` is now the engine's, on every page that uses it (Charts, MTF Setups, the
       optimizers, the screeners), so FRAMA moves there.
     - One engine bug: where a FRAMA half had no range (a halt), the engine read its previous *value*, a price, as the
       fractal dimension, which pinned the average to its slowest. It now keeps the last dimension, like Charts. And
       T3's warm-up is empty instead of zeros (a condition read Close > 0 there), and a history too short for it is no
       reading instead of an error (go-talib panicked). No live alert reads FRAMA or T3 (the 12-15 count).
     - `maEngine.candleMaOptions` is what gives FRAMA and T3 the bars, used by ChartPane (on the stock's own candles,
       resampled for a W/M instance; a metric line or a pair has only closes), MTF Setups and the fixture.
     - The bridge carries FRAMA and T3 from MTF Setups (bars 4.6× and 7× the period: FRAMA's settling, measured on the
       bridge's three sets, gave the EMA's 3.2× error), not from the Stock Screener and Universal Screener, which have
       only closes (the Screener says why). The hand-off reads Add Alert's `FRAMA(df, length=, FC=1, SC=198)` as Charts'
       FRAMA, and the reverse bridge finds its Setups row. The scan view now draws Charts' own HMA, FRAMA and T3.
     - The list: 36 `same`, 14 `differs`. A halted series pins the flat-half rule to the same numbers on both sides
       (`indicator/ma_parity_test.go`, `scripts/indicator-parity.test.ts`); the fixtures cover the rest.
   - **ATR, Stochastic, OBV, VWAP:** on a pane with real candles, the true-range ATR, the high/low stochastic, real
     volume, and the engine's rolling VWAP. The close-only stand-ins stay for metric lines, labelled "(close only)".
     **Live** (PR #36, 2026-12-15; prod probe 13/13: the scan view of O daily draws ATR 14 0.9007, %K(14) 35.74, %D(3)
     31.34, OBV's last move 5,354,325 and VWAP 20 59.115, each the engine's reading, where before it drew 0.478, 28.65,
     20.55, 1 and no VWAP; checker 167/167):
     - `lib/candleIndicators.ts` holds what Charts draws for the four, for ChartPane and the fixture. On a stock's own
       candles (the pane's, resampled for a W/M instance) they are the engine's: ATR from the true range, the
       Stochastic from the highs and lows with no slowing (= `stoch_k(k, 1, d)`; the list puts it beside the Slow
       Stochastic under `stoch`), OBV from volume starting at the first bar's, and VWAP over 20 bars of (H+L+C)/3 ×
       volume. On any other line the line stands in as o=h=l=c bars, which is the old close-only ATR and Stochastic.
     - Found on the way: Charts' candles carried no volume. They do now (`getOhlcData` from the stored volume, the
       hourly bars from Yahoo's, the scan view from the engine's; weeks and months add theirs up). But the stored
       volume stops at the workbook's last day, because the daily update leaves volume empty on the days it adds
       (live-valuation plan). OBV and VWAP use volume only when it reaches the last bar, so on a daily chart they say
       "(no volume)" from the day after an upload until the next one; hourly charts and the scan view have it. Filling
       volume on those days is the price update's change, not this one.
     - VWAP's stand-in is now the same 20-bar window with equal weights (a line without candles: its own 20-bar
       average), not the running average since the first bar, so the switch means one indicator everywhere. Its help
       text had described a volume-weighted line it never drew.
     - OBV is `same` in the list (one formula; the fixture runs both on the same bars) but stays the engine's line in
       the scan view: a running total's level depends on its first bar, and Charts' starts at the stock's first while
       the scan's starts at its window (`scan-presets.ts` `RUNNING_TOTALS`).
     - The engine test counts a bar where neither side has a reading as agreeing (VWAP over the pair's candles, which
       trade nothing), so its "too few to compare" guard still catches Charts drawing nothing where the engine reads.
     - `computeLines`' "Stochastic (fast)" (the judge builder's) still reads closes: changing it would move saved
       judges' numbers. The list: 39 `same`, 11 `differs`.
   - **Statistics** by choice C: the engine takes Charts' z-score, percent rank, skew, kurtosis, winsorized z-score and
     entropy (C3's C2 rows; the last two turned out to differ in step 3 and are statistics too). **Live** (PR #37,
     2026-12-15; a prod probe of the scan view of O daily, 17/17, each statistic drawn as Charts' own at the engine's
     reading, 8/17 before the deploy):
     - The count first (§3.4, a read-only prod read, 2026-12-15): none of the 175 alerts (292 conditions: rsi 232,
       harsi_flip 59, relative_gap 1, ema 1), the one saved Scanner preset, the Scanner templates or the nightly screens
       read any of the six. So no live alert moves.
     - `zscore` divides by n − 1 (Charts' sample σ). `ma_spread_zscore`, engine-only, keeps the population σ.
     - `percent_rank(N)` counts the window's other bars at or below the bar, over N bars with the bar itself: Charts'
       (count − 1) ÷ (N − 1), TradingView's `ta.percentrank` over N − 1. It read the N bars before, one more than Charts.
     - `skew`, `kurtosis` and `entropy` read their input's log returns (0 where a value isn't positive, as Charts), not
       its values, so the first reading is one bar later. Entropy bins in Charts' order of operations, so a return on a
       bin edge lands where Charts puts it.
     - `winsor_zscore` measures the current value as it is, against the clipped window; it clipped the value too, so a
       spike read about 2 however far out it was.
     - Kept: on a window with no spread the engine reads 0 where Charts draws nothing, and the engine's defaults (20 bars;
       percent rank 252) stay, so Add Alert writes what it did. The list's notes say both.
     - The hand-off (`condition-indicators.ts`) now carries the six and robust z-score (`same` since step 3) when they
       read the close, at settings Charts' panel takes. So the scan view and "Open in Charts" draw Charts' own; a
       statistic of another series (Add Alert's default z-score reads RSI), a smoothed percent rank, or a setting Charts'
       panel doesn't take (skew under 10 bars, Clip % outside 1–25) is named instead.
     - The scan view links an engine line to Charts' statistic by its window, reading the line's name as the hand-off
       reads a condition. The engine names a statistic by its window alone (`entropy(20)`) or by every setting, sorted
       (`winsor_zscore(input=Close, limit=0.05, lookback=20)`), so the first number, which links the other indicators,
       can be the limit, or the period of RSI inside a z-score of RSI. The pre-deploy probe showed both names.
     - Tests: the fixtures took a second setting for each (153 cases), and the engine's own tests were rewritten for the
       new definitions; three of the old ones passed on NaN. With the old engine code the parity test fails on exactly
       the six. The Indicator Library's descriptions say what each reads. The list: 45 `same`, 5 `differs`.
     - Left as `differs`: TD REI, TD Sequential's countdown, TDST, distance from an MA (unsigned in the engine) and
       historical volatility on weekly bars (Charts annualizes by the bars' spacing).
   - **HARSI:** the engine's version gets a Charts entry, "HARSI (alert version)"; both pickers name both versions
     plainly. **Live** (PR #38, 2026-12-15; a prod probe of the scan view of O daily, 16/16: each reading drawn at the
     engine's, and the last two candles, red then green, giving the engine's flip, 2; 9/16 before the deploy; the
     checker, 167/167):
     - Charts only: no engine change, so no live alert moves (59 of the 292 live conditions are `harsi_flip`).
     - `lib/harsiAlert.ts` is the engine's HARSI (`computeHARSI` and the four functions read from it) on Charts' bars:
       TA-Lib's RSI, EMA, SMA and WMA as go-talib runs them, warm-up included (its RSI writes 0 there, −50 once
       centred, and the candles' open carries that start forward), the engine's HMA and RMA, and the flip as a change
       of candle colour. Charts draws each reading from the first bar it is real.
     - The Charts indicator "HARSI (alert version)" (`harsialert`; the plan's "HARSI (alert)", named to match Add
       Alert's "HARSI (Charts version)"): the candles, coloured as the engine reads them, arrows on the flips
       (`harsi_flip` 2 and 1), the RSI line and the MA (SMA, EMA, HMA, WMA or RMA, Add Alert's five).
     - The hand-off carries `harsi_flip` (and `harsi`), `harsi_close`, `harsi_rsi` and `harsi_ma` at the engine's
       settings, read as the parser reads them: `harsi_close(10, 4)` drops the 4 and smooths by 1, as the engine does.
       Every setting is spelled out, so a condition on the close and one on its MA share a pane. Settings the panel
       doesn't take, or an average it doesn't draw (`harsi_ma` also takes DEMA and others), are named instead.
     - The scan view links the engine's HARSI lines by the setting their name carries (the RSI's length, or the MA's
       for `harsi_ma`), reads back the candle close, the RSI line and the MA, and draws no level at a flip's code (1 or
       2; likewise for Charts' own HARSI's flip and colour, which had drawn one).
     - Names: Add Alert lists "HARSI (alert version)" and "HARSI (Charts version)"; Charts lists its own "HARSI
       (Heikin-Ashi RSI)" and "HARSI (alert version)"; the Indicator Library says which is which.
     - Tests: 11 fixture cases (164 in all), at two settings and each of the five averages. Marked `differs`, the
       parity test fails because every case agrees. The compared bars are past the warm-up, so the warm-up's port
       rests on the code, line for line with go-talib. The list: 46 `same`, 5 `differs`.
   - **Ichimoku:** the list records the shift, so the hand-off draws it in the right place. **Live** (PR #39,
     2026-12-15; a prod probe of the scan view of O daily, 15/15: an unshifted Span A drawn ending on the last bar at the
     engine's 59.34, where it had shown 57.30; Add Alert's cloud 26 bars ahead at the engine's top 58.12 and bottom 57.3;
     the Tenkan and Kijun at the engine's 59.65 and 59.03; the checker, 167/167):
     - Charts only: no engine change, so no live alert moves.
     - Where the engine reads a span: on the bar it is worked out for, or, with `visual=True` (every cloud condition Add
       Alert writes), `displacement` bars on, where Charts draws it. The hand-off already drew the visual ones in the
       right place. An unshifted one (`ichimoku_span_a(...)` from the Scanner, with no `visual`) it drew 26 bars ahead
       of the bar the engine read; it now draws it with a displacement of 0. The list's note said the engine never
       shifts; it now says when it does.
     - Each function's settings are read as the engine reads them: the Tenkan and Kijun take `periods` only, Span B
       `periods` (not `span_b_periods`, which only the cloud functions read). It had drawn `conversion_periods=12` on
       a Tenkan the engine runs at 9. Settings Charts' panel doesn't take, a number by position or a keyword the engine
       doesn't know leave the engine's line, as before.
     - The scan view links the engine's Ichimoku lines by every setting, so an unshifted span and a visual one at the
       same lengths are two drawings, each linked to its own line.
     - The lagging span is the bar's own close (§2.5): Charts' Chikou, drawn `displacement` bars back beside the close
       Add Alert compares it with.
     - Tests: 16 fixture cases (176 in all; 4 before): the Tenkan and Kijun at two lengths, Span A and B unshifted and
       visual, Add Alert's cloud top, bottom and colour (`ichimoku_cloud_signal`, from Charts' two spans) and an
       unshifted cloud, and the lagging span against the Chikou. Marked `differs`, the parity test fails because
       every case agrees; with the old hand-off it fails on the unshifted Span A.
   - **Warm-up:** empty values, not zeros, where it changes no live alert. **Live** (PR #40, 2026-12-15; a prod probe,
     17/17, and the checker, 167/167):
     - The count (a read-only prod probe, 2026-12-15): the 175 live alerts read `rsi` (116) and `harsi_flip` (59),
       nothing else, and the Scanner's saved templates, presets and screens read none of the functions below. `rsi`'s
       warm-up was empty already. HARSI keeps TA-Lib's: Charts' "HARSI (alert version)" copies it, and `harsi_flip` is
       what the 59 alerts read. So no live alert moves.
     - Engine only (`stockalert/indicator/warmup.go`). 41 functions wrote go-talib's 0 on their warm-up bars, and a
       condition read it as a value: `Close > bbands(20, 2, type='upper')` held on a new listing's first 19 bars,
       `stoch_k < 20` on its first 8. They are empty now, so a condition there doesn't hold:
       - The oscillators that sit at exactly 0 (Stochastic, Slow Stochastic, StochRSI, Aroon, MFI, momentum, CMO, the
         DIs; and ROC and Williams %R, which blanked every leading 0) blank TA-Lib's lookback exactly. Blanking up to
         the first non-zero emptied a ROC of a flat input for good.
       - The rest (ADX, Bollinger, linear regression, LSMA, MACD, NATR, OBV MACD, SAR, standard deviation, the smoothed
         RSI) blank their leading zeros where the registry hands them out, so code that calls them itself keeps its
         numbers.
       - Some warm-ups weren't zeros but part of a value. Ichimoku's Span A averaged a 0 Kijun into its first bars
         (half the price) and the cloud a 0 Span B; Donchian's position was 0.5; the HMA was twice the half-length WMA
         while the full one was still 0 (bars 9 to 21 at 20); and the HMA, SMA and EMA slopes, the smoothed LSMA,
         `ma_spread_zscore` and `ma_distance_pct` on an HMA were taken across their averages' zeros. Each is empty now
         until what it's made of exists. Found by computing every function on a history and on the same history from
         bar 120: a windowed one agrees from its first reading, and these didn't for 2 to 20 bars.
     - A function of a nested input that starts empty (`hma(20, input=rsi(14))`) runs from the input's first reading
       (`expr/evaluator.go` `callFromFirstReading`). One with a running sum (go-talib's WMA under the HMA, LINEARREG,
       STDDEV, RSI, CMO) had no value on any bar after an empty one: the zeros above had hidden it, and an input that
       already started empty (any RSI) had it all along.
     - Tests: `TestNoZeroWarmup` (no registered function's first values are 0 on three random series, but HARSI's and
       the counts', each with why), `TestOscillatorWarmupIsTALibLookback` (against go-talib, 17 settings),
       `TestChannelWarmup`, `TestNestedInputReadFromFirstReading` and `TestWarmupBarHoldsNoCondition`. On the old
       code each fails: the first on all 41 functions, the nested one on 8 functions, the last on all 9 conditions.
       Charts is unchanged, and the parity fixtures and Add Alert's conditions pass as they were.
     - Left as it was: a history shorter than a function's lookback is still an error (go-talib panics); an HMA used
       as a smoothing option inside `kalman_roc_stoch`, `ma_slope_curve_*` and the percentile-rank smoother keeps its
       start (recursive or ranked, and in no live alert). Found on the way: the `slope_*` functions take a centred
       difference (`Gradient`), so on every bar but the last a slope takes in the next bar: `slope_sma(20)[-2]` isn't
       the slope as it read a bar earlier, and the scan view's engine line shows the same. No live alert reads one.
5. **The hand-off and the scan view read the list** (§3.1). The scan view then shows Charts' own indicator for every
   `same` entry. **First part live** (PR #43; a prod probe of the scan view on O, 20/20: Charts' ATR 0.918, Choppiness
   61.59, Vortex, TTM Squeeze, the EMA 50 slope 1.41, Slow %K 23.29 and Z 20 at the engine's readings; the checker,
   167/167):
   - Each entry's `draw` says how an engine expression becomes its first Charts indicator:
     - `params`: for each Charts setting, the engine's position, default and keywords;
     - `require`: values Charts can only draw at (FRAMA's HL2);
     - `pick`: a setting picked by name (MA Slope's type, an index on Charts);
     - `equal`: an engine setting that must equal a Charts one (TTM Squeeze has one length);
     - `fixed` and `scale`: constants and factors (the winsorized z-score's 0.05 is Charts' 5 %);
     - `input`: where the series it reads may be given;
     - `byFunction`: a function with settings of its own (`slow_stoch_*` on the Stochastic);
     - `lines`: which of Charts' lines each function is: a key, one worked out from two (Aroon's up − down,
       Ichimoku's cloud), `marks`, or `!` with why Charts doesn't draw that number;
     - `reader`: the code kept for HARSI (alert version), Ichimoku and the statistics.
   - `viz/condition-indicators.ts` draws a `same` entry from it. `viz/scan-presets.ts` takes from it which line
     to read back, and why an operand stays the engine's line. Their tables (`LINE_OF`, `FIRST`, `RUNNING_TOTALS`,
     `CODES`) are gone, and so are the fixture's `LINE` and most of `EXTRA`. Its 176 cases come out unchanged.
   - `stockalert/expr/catalog_draw_test.go` reads every setting the engine's way: the default is the engine's, each
     keyword and position is the same setting, and some function reads it. It found two engine bugs, both fixed. No live
     alert reads either (the 175 live alerts read only `rsi` and `harsi_flip`):
     - `macd(fast=8, slow=21, signal=5)` ran at 12/26/9. `macd` read only `fast_period` and the like;
       `macd_line` and the rest read the short names too. Now both do.
     - `harsi_charts_rsi(14, 3, 80)` dropped its second and third numbers. They are candle smoothing and scale now.
   - It also found hand-off bugs, fixed. None touches a live alert, and Add Alert writes each with its numbers:
     - a bare `kama()`, `frama()`, `t3()`, `alma()`, `lsma()` and `slsma()` were drawn at 20, where the engine
       runs 21, 16, 8, 9, 25 and 21;
     - a bare `roc()` was drawn at 12, where the engine runs 10;
     - `supertrend(timeperiod=…)` was drawn at that length, which the engine ignores (it reads `period`);
     - `bbands()` without a type was drawn as its middle line, where the engine reads the upper one.
     - a bare name (Add Alert writes TD Combo as `(td_combo[-1] == 13) and …`) was neither drawn nor named. A name the
       list knows is now read as the call at its defaults; a keyword's value (`type=line`) or a string isn't.
   - Newly drawn on the scan view and by "Open in Charts":
     - ATR, Choppiness, Vortex, TTM Squeeze (when the engine's two lengths are one) and TD Combo;
     - MA Slope: the slope. Its average, curvature and turns stay the engine's lines, with why;
     - the Slow Stochastic. `slow_stoch_*` moved under the Stochastic entry, as Charts' Slow Stochastic with %K smoothed
       by 3, with 4 new fixture cases.
   - The strip now also shows Charts' value at the read bar for Choppiness, Vortex, ATR, the statistics and TTM Squeeze's
     momentum.
   - Left for the second part: Indicator Response (its input is an indicator, which Charts takes as an Input choice) and
     VWAP (on Charts a switch at 20 bars, not an instance).
   - The list: 46 `same` (44 drawn), 5 `differs`, 125 entries (`slow_stoch` joined `stoch`).
   - Tests:
     - `catalog_draw_test.go`;
     - `indicator-catalog`: the hand-off draws every function of a `same` entry as its first Charts key, and nothing else;
     - `scan-presets`, `stock-alerts-crosslinks`, and `indicator-parity` (181 cases).

   **Second part built** (not deployed): every `same` entry is now drawn (46 of 46).
   - **Indicator Response.** The condition's input becomes Charts' Input choice (the list's `source`): the Charts
     indicator the hand-off draws the input as, at the choice's settings and line:
     - `rsi(N)` is RSI (Charts centres it on 0; a leg doesn't move with the centre);
     - `harsi_rsi(N)`, which every Indicator Response condition Add Alert writes reads, is RSI(N) − 50: RSI too;
     - `harsi_charts_rsi(N)` is HARSI RSI, `slow_stoch_k(N)` Slow Stoch %K, `willr(N)` %R, `cci(N)` CCI, `Close` Close.
     Another input (a smoothed HARSI RSI, %D, a z-score, an index of its own) stays the engine's line. History, reversal,
     tolerance and minimum analogs are Charts' settings; `reversal_mult` other than 1 isn't drawn. Each function is a
     Plot choice (`fixedBy`); Charts doesn't plot the leg's length in bars or its direction, which stay the engine's
     lines, saying so.
   - **An engine fix it needed.** `harsi_rsi`'s warm-up read TA-Lib's 0 − 50, so Indicator Response on it took the
     jump from −50 to the first RSI for a leg, and its auto reversal (the input's spread) counted the −50s: on a
     history shorter than `history` bars, every reading differed from Charts'. Its line now has no reading there, as
     Charts' HARSI (alert version) draws it. The candles, their MA and the flips keep TA-Lib's warm-up. Counted first
     on prod: none of the 175 live alerts, the Scanner preset or a nightly screen reads `harsi_rsi`, Indicator
     Response or `vwap`.
   - **VWAP.** `vwap(20)`, which is every VWAP condition Add Alert writes, turns on Charts' switch (the list's `flag`, a
     hand-off kind of its own). The scan view turns it on and off again with the setup it remembers, and reads its line
     back by a tag on ChartPane's VWAP. Another length stays the engine's line. A weekly or monthly alert's VWAP isn't
     opened on Charts' daily chart (the switch draws on the chart's own bars).
   - The scan view links an Indicator Response or VWAP line by every setting (its label names them all), so two
     conditions with the same history on different inputs each find their own.
   - The list: 46 `same`, all drawn.
   - Tests:
     - `catalog_draw_test.go` reads the input's position and keyword the engine's way;
     - `indicator-catalog`: each Input choice is one of Charts' and a `same` entry's own indicator;
     - `indicator-parity`: 195 cases. Add Alert's five on `harsi_rsi(14)`, each other input, and other settings agree to
       1e-6; the five on `harsi_rsi` fail on the old engine;
     - `stock-alerts-crosslinks` and `scan-presets`;
     - `expr_test.go`: `harsi_rsi` is RSI − 50 on every bar.
6. **Engine-only on Charts (A1):** `PriceService.ComputeSeries(bars, expression)` and the "Alert indicator" entry, with
   per-instance W/M (Charts resamples, then sends).

   **Part 1, as built: the Alert indicator.** Any alert-engine expression, drawn on Charts with the engine's own numbers.
   - **The engine** (`stockalert/apps/grpc/price_service/compute_series.go`): `ComputeSeries` takes a pane's bars (times,
     OHLC, volume) and up to 8 expressions, and returns each one's series on those bars, its label and its pane
     (`expr.PaneFor`: "price" when it is in price units), or why there is none. At most 50,000 bars and 400 characters an
     expression. It refuses, with the reason: a typo or more after the operand (`expr.ParseWholeOperand`; the lenient
     `ParseOperand` read `rsi(14)[-1] < 30` as `rsi(14)`), arithmetic (draw each side), a number, an index (`[-2]`), and
     a `_weekly`-style suffix (that reads the price database's own bars: set the indicator's timeframe instead).
   - **What the bars lack is refused, never made up.** `closes_only` (a ratio or derived line, closes standing in as
     candles) and `no_volume` (or empty volume: an index) make the engine compute each expression again on the same
     bars with candles or volume made up around them; a series that moves reads what isn't there and is refused ("it
     reads volume, and these bars have none"). So RSI draws on a ratio, MFI doesn't.
   - **Price units.** `overlayIndicators` (`expr/series.go`) gained the MAs, Keltner and TDST lines it lacked (DEMA, TEMA,
     ALMA, TRIMA, VWMA, ZLEMA, VIDYA, McGinley, Kalman, linear regression, VWAP, …). That also moves them onto the price
     pane in the scan view; firing is unchanged. A test reads every Moving averages entry of the list.
   - **viz:** `vizActions/alert-series-actions.ts` (`computeAlertSeries`, 60 s), and the store
     `client/src/stock-alerts/viz/alert-series/alert-series.ts`: answers kept by expression and bars (a hash of every
     bar; 64 kept), one call per bars for the expressions asked in one tick (8 a call), a refusal kept, a call that
     failed asked again after 30 s. Charts draws synchronously, so a pane draws nothing until the answer comes, then
     draws again (`useAlertSeriesRev` in its effect's dependencies). Hourly bars go as RFC3339 UTC.
   - **Charts:** two registry entries, `alertexpr` ("Alert indicator", its own pane) and `alertexprprice` ("Alert
     indicator (on price)", only a series in price units), category "Alert engine". A registry def can now have text
     settings (`textParams`, kept per instance in `text`, through `setInstances` and the legacy registry slot) and read
     the stock's own candles (`ownCandles`: ChartPane gives it `candleBarsFor` / `indicatorBars`, resampled for an
     instance's W/M, and `ctx.source` says whether they are candles and have volume). It is not offered to draw on another
     indicator's line (`REG_OVERLAY_EXCLUDE`).
   - **The panel** (`AlertExprField.tsx`): the expression (drawn on Enter or leaving the box), a list of every engine-only
     and differs function as a bare call, and the engine's answer or reason under it.
   - **The list:** one entry, `alert_indicator`, with a new status, `bridge` (a Charts key with no engine names; both
     catalog tests accept it). A hand-off `registry` entry can carry `text` (`{ kind: "registry", id: "alertexpr",
     params: {}, text: { expr: "mfi(14)" } }`); ChartArea applies it.
   - Tests: `compute_series_test.go` (the engine's own line for 8 expressions, every engine-only function's bare call
     draws, closes only, no volume, every refusal, hourly times); `alert-indicator` (the request, the store with a fake
     engine, both entries' drawing, the instance text, the field's list and note), in `deploy-stack.yml`.

   **Part 2, as built: Open in Charts draws the rest as the Alert indicator.**
   - `conditionIndicators` (`viz/condition-indicators.ts`) still opens Charts' own indicator wherever the list says
     `same` and Charts' panel takes the settings. What it used to name in `omitted` and leave out (engine-only, differs
     and unchecked entries, settings Charts' panel doesn't take, another series as the input, an MA type Charts lacks,
     VWAP on weekly bars) is now the Alert indicator for the call as the alert wrote it (`text: { expr: "mfi(14)" }`),
     at the alert's timeframe or the operand's own `_weekly` (left out of the expression: the chart sends weekly bars).
   - Where Charts draws the indicator but not the number the condition reads (a `!` line in the list's `draw`: Donchian's
     width, one SuperTrend band, MA Slope's curvature and turns, Indicator Response's leg bars and direction), both are
     opened. OBV's `!` is where the running total starts, which on Charts' own bars is the same: Charts' OBV only.
   - On the candles (`alertexprprice`) when the function is in price units, else its own pane. Which are is the list's
     new `priceUnits` (48 functions), which `indicator_catalog_test.go` holds to `expr.PaneFor`.
   - Still named in `omitted`: what has no line (a price level, `price_above: 150`), an operand with a `_weekly` inside
     (it reads the price database's bars, which a chart doesn't send), and an expression over 400 characters. The
     result's `engine` lists the expressions handed over; Charts' toast names them "Alert mfi(14)".
   - `ui_conditions.json` now carries each condition's Alert indicators (`alertIndicators`: 267 for 259 of the 564), and
     `ui_conditions_test.go` computes each one as `ComputeSeries` does and checks its place.
   - **The scan view is unchanged, on purpose.** It already draws the engine's line wherever Charts' isn't the same, read
     bar by bar on the window the scan loaded: the scan's own numbers. An Alert indicator computes once over every bar
     Charts has, which for a function that depends on where it starts (an EMA's warm-up, a running total) can differ from
     what the scan saw.
   - Tests: `stock-alerts-crosslinks` (the hand-off), `indicator-catalog` (the fixture is current),
     `ui_conditions_test.go` and `indicator_catalog_test.go` (`priceUnits`).
7. **Pairs (D1).**

   **As built.**
   - `client/src/lib/ratioCandles.ts` is the engine's rule (`ratioCandles`: the days both legs have, each field divided
     by the second leg's, a day dropped where any of the second leg's four isn't above zero, volume 0). A weekly or
     monthly pair is each leg's own weekly or monthly bars, divided (`ratioCandlesAt`), as the scan loads a pair at its
     timeframe; not the daily ratio resampled, whose highest high ÷ high is another number.
   - The candles drawn stay the envelope (a candle can't show a high below its close). They carry their legs (a tag,
     `pairDisplayCandles`), and what indicators read gets the engine's candles from them (`indicatorCandles`):
     `candlesUnder` (ATR, Stochastic, OBV, VWAP, FRAMA and T3, the Alert indicator), ChartPane's registry bars (panes
     and overlays) and Indicator Response's panel. Both resamplers (`chartFrequency.downsampleOhlc` for Charts' W/M
     view, `indicatorRegistry.resampleIndicatorBars` for an instance's W/M) keep the tag and resample each leg.
   - A pair's line must be its own closes for the candles to be used: a line from other prices (a basket leg's adjusted
     closes) gets its closes standing in, never mixed with candles.
   - Relative-value panes: the price ratio (`closeRatioPair`: RELVAL with metric `close`, or `ratio` from a
     `relval:close:` series) gets the pair's candles (Dashboard fetches them under the `A/B` key; ChartArea's
     `paneOhlcKey`). Any other ratio (P/FFO ÷ P/FFO) now gets no candles: it was given leg A's, so its high/low
     indicators and drawings read A's prices. A pane holding a stock's close keeps that stock's candles.
   - No volume: OBV stays flat and says "(no volume)", VWAP has no reading, and the Alert indicator refuses volume
     functions ("it reads volume, and these bars have none"), as the engine does on ratio candles.
   - The scan view needed nothing: it already draws the engine's own bars.
   - On ratio candles the close can sit outside the bar's high–low (the high is high ÷ high, the close close ÷ close; in
     the fixture's pair, 713 of 900 bars), so the Stochastic and Williams %R leave 0–100: the fixture's
     `stoch_k(14, 1, 3)` reads −24 to 130, and on prod O/ADC's %D read −15. Both sides do the same, so the numbers agree;
     a pair's 20/80 zones mean less than a stock's.
   - Tests: `pair-candles` (the rule, RatioOHLCV's three cases, per-leg weeks and months, both resamplers, `candlesUnder`,
     no volume, which relative-value series is a price), in `deploy-stack.yml`; the parity fixture's pair is now built
     by `ratioCandles`, and `TestIndicatorParityRatioIsRatioOHLCV` holds it to `indicator.RatioOHLCV` bar for bar.
8. **Charts-only into the Scanner (B1)**, in batches of about five, each with fixtures and its picker entry.

   **Batch 1, as built:** Bollinger %B and bandwidth, drawdown, efficiency ratio, VHF.
   - `stockalert/indicator/charts_ports.go`: `bb_percent_b(period, std_dev)`, `bb_width(period, std_dev)`,
     `drawdown(window)`, `efficiency_ratio(period)` and `vhf(period)`, each Charts' code (`quantIndicators.ts`)
     written again in Go, reading `input=` (default the close). The positional settings are `bbands`' (`expr/parser.go`).
   - %B and bandwidth keep Charts' bands, the SMA ± the **sample** σ (÷ n−1). Bollinger Bands, on both sides, use the
     population σ, so at 20 bars %B's bands sit 2.6% further from the basis: `bb_percent_b > 1` is a little beyond
     `close > bbands(type='upper')`. B1 ports Charts' numbers, so the list says so rather than moving either.
     Written first on the engine's bands, the parity test failed it at once.
   - Drawdown starts at the first bar, over the bars there are until the window fills, as Charts draws it. In the
     engine that also happens when the window is longer than the bars an alert loads (about 280 daily, 285 weekly), so
     Add Alert's window field stops at 252 (a typed expression can ask for more, and reads only what's loaded). Its first 0 is a reading (`zeroWarmupKept`).
   - The list: the five are `same`, with `draw`, so Open in Charts and the scan view draw Charts' own indicator for
     them. The parity fixture has two cases each (positional and named settings, default and other values) on all five
     bar sets, the pair included.
   - Add Alert and the Scanner: five categories, each a comparison with a level plus presets at Charts' reference lines
     (%B under 0 / over 1; bandwidth rising or falling; at the window's high; ER over 0.3; VHF over or under 0.35).
     Bollinger %B, BB Bandwidth and Drawdown sit in Volatility & Bands, Efficiency Ratio and VHF in Trend.
     `LevelCompareField` now shows the operator the expression writes when none is set (`defaultOperator`), so a
     field never shows `>` while the condition saves `<`. The Indicator Library describes each.
   - Signal Performance reads %B like an oscillator (under 0.2 up, over 0.8 down: `alert/signals.go`); the other four
     have no direction. Names in `shared/signalNames.ts`.
   - New functions only: no live alert or preset reads them, so no alert's result moves.
   - Tests: `charts_ports_test.go` (hand-worked numbers), the parity and ui_conditions fixtures (13 new conditions, each
     fires on some bar and not on another), `TestDefaultRead`.

   **Batch 2, as built:** min-max, IQR position, rank rate of change, percentile dispersion, band persistence.
   - In `charts_ports.go` too: `minmax_norm(window)`, `iqr_position(window)`, `rank_roc(window, lookback)`,
     `pctl_dispersion(window, upper, lower)` and `band_persistence(window, pct)`, each `input=`-able, defaults 63
     bars as Charts' daily ones (its weekly and monthly defaults are shorter; the engine's are 63 on every timeframe).
   - They reuse what the engine already shares with Charts: `percentileOf`'s linear interpolation (the engine's
     `percentile`) for the quartiles and percentiles, and `percent_rank`'s rank (the share of the window's other bars
     at or below the bar itself) for rank ROC and persistence.
   - Band persistence counts a run back over the bars there are. An alert loads about 280 daily bars, so a run there
     reads at most about 217 bars at a 63-bar window; Charts counts from the start of its history. The list says so.
   - The list, fixture (two cases each, positional and named) and pickers as in batch 1: five Statistical categories
     (Min-Max Position, IQR Position, Rank Rate of Change, Percentile Dispersion, Band Persistence) with presets at
     Charts' reference lines. Signal Performance reads min-max (under 20 up, over 80 down) and IQR position (under 0
     up, over 100 down) like oscillators and rank ROC as higher-is-up; dispersion and persistence have no direction.
   - New functions only. Tests: `charts_ports_test.go`, the two fixtures (15 new conditions), `TestDefaultRead`,
     `scan-presets`.

   **Batch 3, as built:** regression slope (+ R²), regression residual, Hurst exponent, AR(1) half-life, autocorrelation.
   - `reg_slope(window)` and `reg_r2(window)` (Charts' one indicator, two lines), `reg_residual(window)`,
     `hurst(window)`, `half_life(window)`, `autocorr(lag, window, source=, rsi_period=)`, each `input=`-able.
   - Charts reads the log of the series when every value it has is above 0, else the series itself, and decides over
     the whole history it draws (`logOrRaw`). The engine decides over the bars it loads. On prices it is always the
     log, so the two can differ only on a signed `input=` that went to 0 or below outside the engine's bars.
   - The slope is a yearly % at 252 bars a year on every timeframe, as Charts annualises it.
   - Autocorrelation rounds to 4 places as Charts does (JavaScript's `Math.round`, halves up), so its RSI sources use
     a line-for-line copy of Charts' RSI: the list's RSI is `same` within 1e-9, but rounding would show a difference
     at that size. Its source is a `pick` (returns, rsi, rsi_change → Charts' 0, 1, 2).
   - `catalog_draw_test.go` now also tries a setting under each of a pick's other values: the RSI length is read only
     on an RSI source. Both it and the parity test fail when the engine ignores that length.
   - Pickers: Regression Slope (Trend group; an R² ≥ 0.7 "clean trend" condition), Regression Residual, Hurst
     Exponent, Half-Life, Autocorrelation (Statistical). Autocorrelation's presets are Charts' 95% band, ±1.96 ÷
     √(window − lag), and its window is kept at least lag + 5. Two presets never hold on the fixture's bars, so the
     test runs them at other settings (`TEST_SETTINGS`): significant positive autocorrelation (on the RSI source) and
     Hurst above 0.6 (on 60 bars).
   - Signal Performance reads the slope and the residual as higher-is-up, as `linear_reg_slope` and
     `ma_distance_pct`; the rest have no direction.

   **Batch 4, as built:** the list's last eight Charts-only entries, without a new engine function.
   - **Percentile Bands is the engine's `percentile`** (until now listed engine-only): the same rolling percentile
     over the window with the bar itself, linear or nearest rank. An engine call is one of the bands, so it is drawn as
     Charts' middle line at its percentile (Mid %ile), with Charts' 80 and 20 around it. Proven by three parity cases.
     Add Alert's four Percentile Bands conditions now open as Charts' own indicator, not the Alert indicator. A smoothed
     percentile, or one of another series, is still the engine's own line, as `percent_rank`'s smoothing already
     was (`condition-indicators.ts`). `percentile` joins the price-unit tables (`expr/series.go`, the list's
     `priceUnits`), as `rolling_median`: its Alert indicator goes on the candles.
   - **Second Charts keys on entries that already match:** Percent Rank + Percentiles draws `percent_rank`'s line
     (its percentile lines are rescaled to the window's range there); the MACD S/R oscillator draws `macd_sr_line` and
     `macd_sr_signal` from the same settings; the rolling Mean ± Std Bands are `bbands` at `std_dev` 1 and 2 (the
     same SMA and population σ; the static band uses later bars). Each is tested equal to the line the entry's
     parity cases prove (`indicator-catalog.test.ts`).
   - **`never`, with why:** Charts' Kalman trend measures its noise over the whole history before filtering (later
     bars in every value); HARSI MTF's own-history deciles rank against all past bars; CUSUM's alarms depend on where the
     series starts; Heikin-Ashi is candles.

   **Batch 5, as built:** the last two, both ported, so no Charts indicator is left Charts-only.
   - **`trend_template(frame, above_low, within_high, slope_months)`**: how many of the Trend Template's 7 price
     criteria hold on each bar, as Charts' Trend Template draws them. The eighth, relative strength, ranks a stock
     against others, and Charts doesn't draw it per bar either. The engine is told its frame (daily 50/150/200 by
     default, weekly 10/30/40, monthly 3/7/10), where Charts' Auto reads the bars' spacing; the hand-off passes the
     frame. The 52-week range comes from highs and lows, or the closes when a line has none. Add Alert: All 7 Price
     Criteria Pass, Just Reached All 7, and a count against a level, in Trend.
   - **`frac_diff(d)`**: Charts' fractional difference of the log close, weights down to 10⁻⁴ in size. As Charts, the
     weights stop at the bars there are, so on a short history only the last bar has a reading.
   - Both reach back further than a load: a frame's year (252 daily bars), or the weights (282 bars at d = 0.4, 503 at
     0.1). `expr.RequiredHistoryBars` now asks for those bars too (`indicator.TrendTemplateBars`,
     `FracDiffBars`), so alerts, the Scanner, the scan view and "How did this do before?" load them, plus the usual
     250-bar margin.
   - At a small d the line keeps the stock's price level: on the test stocks d = 0.4 never went below 0. So Add Alert
     reads it against itself (rising or falling against N bars ago) or at a level the user picks, not against 0.
   - Tests: `TestTrendTemplate`, `TestFracDiff`, `TestRequiredHistoryBars`, and eight parity cases. A mutated
     engine (52-week range from the closes) fails the parity test.
9. **The pickers (F1).** Live (PR #53; a prod probe, 34/34, and the checker, 167/167):
   - The list holds the one name and group each indicator shows. `groups` gives their order. An entry's `conditions` are
     the Add Alert categories that compute it. `names` gives an item its own name where one entry has two (Slow
     Stochastic beside Stochastic; Percent Rank + Percentiles; MACD S/R Oscillator; Indicator Response: Past Legs; Mean ±
     Std Bands; Alert Indicator (on price)). `conditionsOnly` holds the categories that aren't one indicator: price, any
     moving average, volume, and the six that combine others.
   - Both pickers read it through `client/src/lib/indicatorNames.ts`:
     - Add Alert's Indicator type, which the Scanner shares;
     - the Indicator Library (`/indicators`);
     - Charts' panel: the More Indicators groups and rows, and the built-ins' headings.
   - Each picker keeps its layout. The rows lost their own copies (`categoryLabel` on every condition, the Library's
     curated names).
   - The groups are Add Alert's nine, so Add Alert and the Library keep every group they had. Charts' More Indicators
     moves from its own eight (Quant, Adaptive / Regime, Transforms, …) to the same nine.
   - The names are mostly the Library's longer ones, so some of Add Alert's short ones grew. Examples: SAR → Parabolic
     SAR, Hist Volatility → Historical Volatility, Keltner → Keltner Channels, ADX → ADX / DMI.
   - Charts' rows took the same names, for example Rolling Z-Score → Z-Score, Percentile Rank → Percent Rank, Realized
     Vol (ann. %) → Historical Volatility.
   - A `differs` entry's Charts row (Historical Volatility, Distance from MA, TD REI, TD Sequential, TDST) says
     "differs from alerts", its note on hover: same name, other maths.
   - Search in both pickers still finds the old short names: Add Alert matches the category id, Charts its registry
     label and id.
   - Tests (`indicator-catalog`):
     - every group is one of the list's;
     - every Add Alert category is placed once;
     - each picker shows the list's names, none twice;
     - an MA row reads its key;
     - the panel's headings come from the list;
     - each category sits beside the indicator its conditions compute (`ui_conditions.json`).

Every step adds its tests to `deploy-stack.yml`. Steps that change what's drawn also get the checker and a read-only
prod probe after deploy.

## 6. How this meets the scan view work

The scan view's phase 2 (`scan-view-full-charts-plan.md`, choice B1) shows Charts' own indicator only where the two are
proven the same, and the engine's line otherwise. Until step 5, it uses a small table of its own that leaves HMA out,
because of the gap in §2.2. After step 5, it reads the list, and each entry that turns `same` is one more Charts
indicator in the view.

## 7. Out of scope

- Deeper price history (`scan-view-full-charts-plan.md`, A3).
- Drawing tools (trendlines, Fibonacci, patterns) as scan conditions.
- Changing how alerts are evaluated, beyond §2.5 and the counted changes in step 4.
