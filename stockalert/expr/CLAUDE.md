# `expr/` — Expression Language for Stock Alert Conditions

## What This Package Is

`expr` is a **standalone Go module** (`stockalert/expr`) that implements a mini expression language for evaluating stock market alert conditions.

It takes a human-readable string like `"RSI(14)[-1] < 30"` and determines whether that condition is true or false for a given stock's price history. It is the **brain of the alert and scanner systems** — whenever the app needs to decide "did this alert trigger?", `expr` is doing the work.

---

## How It Fits Into The App

```
User creates an alert in the UI
  → Conditions are stored as strings in the database
  → alert/evaluator.go reads those strings from the database
      → Calls expr.Evaluator to evaluate each condition
          → expr fetches the computed indicator value from indicator/
          → expr compares the value and returns true or false
  → Alert fires (or doesn't)
```

There are two places in the codebase that use `expr` directly:

| File | What It Does |
|---|---|
| `alert/evaluator.go` | Wraps `expr.Evaluator` for the alert-triggering pipeline |
| `apps/grpc/price_service/scan.go` | Uses `expr` for the real-time market scanner feature |

The `expr` package **never touches the database** and **never fetches prices**. It receives already-loaded OHLCV price data and indicator functions from `indicator/`, then evaluates expressions. This makes it easy to test in isolation.

---

## File-by-File Breakdown

### `ast.go` — Data Structures

Defines the three core data types that represent a parsed expression:

```
Operand         → one side of a comparison
                  e.g. "RSI(14)[-1]" or the number "30"

Comparison      → a full binary comparison
                  e.g. "RSI(14)[-1] < 30"

CombinedCondition → a list of Comparisons with AND/OR logic
                  e.g. ["RSI(14)[-1] < 30", "close[-1] > 100"] combined with "AND"
```

**`Operand` fields:**

| Field | Type | Meaning |
|---|---|---|
| `IsNum` | bool | True if this is a plain number (like `30`) |
| `Number` | float64 | The number value when `IsNum` is true |
| `Indicator` | string | The indicator/column name, always lowercase (e.g. `"rsi"`, `"close"`) |
| `Params` | map[string]interface{} | Keyword arguments parsed from the expression |
| `Specifier` | int | The bracket index (e.g. `-1` from `[-1]`). Default is `-1` (last bar) |

---

### `tokenizer.go` — Lexer

Converts a raw expression string into a list of tokens. This is the first step in parsing.

**Token types:**
- `TokenIdent` — identifier like `Close`, `RSI`, `sma`
- `TokenNumber` — a number like `30`, `-2`, `14.5`
- `TokenLParen` / `TokenRParen` — `(` and `)`
- `TokenLBracket` / `TokenRBracket` — `[` and `]`
- `TokenComma` — `,`
- `TokenEquals` — `=` (used for keyword arguments)
- `TokenOp` — comparison operators: `>`, `<`, `>=`, `<=`, `==`, `!=`
- `TokenString` — quoted string: `'upper'`, `"Close"`
- `TokenEOF` — end of input

You typically never call the tokenizer directly. The parser calls it internally.

---

### `parser.go` — Parser

Converts tokens into `Operand` and `Comparison` structs.

**Public functions you call:**

```go
// Parse a single operand (one side of a comparison). Lenient: it stops after the
// operand and ignores what follows ("rsi(14)[-1] < 30" reads as rsi(14)[-1]).
op, err := expr.ParseOperand("RSI(14)[-1]")

// The same, but an error when anything follows the operand: for input that
// should be one operand only (PriceService.ComputeSeries, Charts' Alert indicator).
op, err := expr.ParseWholeOperand("mfi(14)")

// Parse a full condition like "RSI(14)[-1] < 30"
comp, err := expr.ParseCondition("RSI(14)[-1] < 30")

// Parse a list of conditions with combination logic
combined, err := expr.ParseConditionList(
    []string{"RSI(14)[-1] < 30", "close[-1] > 100"},
    "AND",
)
```

**Positional parameter remapping:** The parser automatically converts positional arguments to named arguments for each indicator. For example:
- `rsi(14)` → `{timeperiod: 14}` (the `14` maps to `timeperiod`)
- `macd(12, 26, 9)` → `{fast_period: 12, slow_period: 26, signal_period: 9}`
- `macd_sr_support(12, 26, 9, 6)` → `{fast: 12, slow: 26, signal: 9, lookback: 6}` (whole `macd_sr_*` family)
- `bbands(20, 2.0)` → `{timeperiod: 20, std_dev: 2.0}`

This remapping table lives in `remapPositionalParams()` inside `parser.go`.

---

### `catalog.go` — Catalog Condition Expander

The UI lets users pick "catalog" conditions from a dropdown instead of writing raw expressions. These are simple named shortcuts with optional values.

`ExpandCatalogCondition()` converts these into real expression strings:

| Catalog input | Expands to |
|---|---|
| `price_above: 150` | `close[-1] > 150` |
| `price_below: 100` | `close[-1] < 100` |
| `price_equals: 50` | `close[-1] == 50` |
| `price_above_ma: 20` | `close[-1] > sma(20)[-1]` |
| `price_above_ma: 20 (EMA)` | `close[-1] > ema(20)[-1]` |
| `price_below_ma: 50 (HMA)` | `close[-1] < hma(50)[-1]` |
| `ma_crossover: 10 > 20` | `sma(10)[-1] > sma(20)[-1]` |
| `ma_crossover: 10 > 20 (EMA)` | `ema(10)[-1] > ema(20)[-1]` |
| `ma_crossunder: 10 > 20` | `sma(10)[-1] < sma(20)[-1]` |
| `rsi_oversold: 30` | `rsi(14)[-1] < 30` |
| `rsi_oversold: 25 (21)` | `rsi(21)[-1] < 25` (custom level + period) |
| `rsi_overbought: 70` | `rsi(14)[-1] > 70` |
| `rsi_overbought: 75 (21)` | `rsi(21)[-1] > 75` (custom level + period; the period was dropped until 2026-12-15) |
| `price_near_ma: 50 within 2 (T3)` | `ma_distance_pct(50, ma_type='T3')[-1] < 2`: distance from the line `t3(50)` draws (any MA Add Alert offers; FRAMA and VWMA are computed from the bars) |
| `macd_bullish_crossover` | `macd(12, 26, 9, type=line)[-1] > macd(12, 26, 9, type=signal)[-1]` |
| `macd_bearish_crossover` | `macd(12, 26, 9, type=line)[-1] < macd(12, 26, 9, type=signal)[-1]` |
| `macd_histogram_positive` | `macd(12, 26, 9, type=histogram)[-1] > 0` |
| `price_above_upper_band` | `close[-1] > bbands(20, 2.0, type='upper')[-1]` |
| `price_below_lower_band` | `close[-1] < bbands(20, 2.0, type='lower')[-1]` |
| `volume_above_average: 1.5x` | `volume_ratio(20)[-1] > 1.5` |
| `volume_spike: 2x` | `volume_ratio(20)[-1] > 2` |
| `volume_below_average: 0.5x` | `volume_ratio(20)[-1] < 0.5` |

If the input string is NOT a catalog condition, `ExpandCatalogCondition` returns `""` and the evaluator treats it as a raw expression.

It also rewrites a comparison of two comparisons, which the parser can't read, into
plain and/or (`boolcompare.go`): `((A) != (B))` → `(A and not B) or (not A and B)`,
and `==` likewise, "not" being the flipped operator. Add Alert's Trend Magic "any
cross" writes that form. Every path (firing, the Scanner, condition history, the
scan view's readings, Discord's live values) expands conditions here first.

---

### `evaluator.go` — Evaluator

This is the entry point for actually running an expression against real price data.

**Creating an evaluator:**
```go
registry := indicator.NewDefaultRegistry()
eval := expr.NewEvaluator(registry)
```

**Evaluating a single condition:**
```go
triggered, err := eval.EvalCondition(data, "RSI(14)[-1] < 30", ctx)
```

**Evaluating multiple conditions with combination logic:**
```go
triggered, err := eval.EvalConditionList(
    data,
    []string{"RSI(14)[-1] < 30", "close[-1] > 100"},
    "AND",     // or "OR" or "1 AND (2 OR 3)"
    ctx,
)
```

**Reading the values a condition resolved to** (display only, for the Discord
embed's live values; `explain.go`):
```go
met, vals, err := eval.ExplainCondition(data, "Close[-1] > ema(20)_weekly[-1]", ctx)
// vals[0] = {Op: ">", Left: 75.10, Right: 73.19}; literal sides are flagged
```
Compound "(A) and (B)" conditions give one entry per leaf and don't short-circuit.
`met` always agrees with `EvalCondition`.

The `ctx` parameter is a `map[string]interface{}` that carries runtime context. Currently only `ctx["ticker"]` is forwarded to indicators (used by a small number of indicators that need the ticker symbol).

**What happens inside `EvalCondition`:**
1. If the condition is a catalog shortcut, expand it first
2. Parse the condition string into a `Comparison`
3. Resolve each operand:
   - If it's a number, use the number directly
   - If it's a price column (`close`, `open`, `high`, `low`, `volume`), get that column from the OHLCV data
   - If it's an indicator, call the registered indicator function
4. Apply the `[-n]` bracket specifier to get a single scalar value from the series (default `-1` = last bar, `-2` = second to last, etc.)
5. Compare the two scalars with the operator

**NaN safety:** If either side of a comparison resolves to NaN (e.g., not enough data to compute the indicator), the comparison returns `false` rather than panicking.

**Panic safety:** If a go-talib indicator panics (e.g., period larger than data length), the panic is caught and returned as an error.

---

## Expression Syntax Reference

### Price columns (no parameters needed)

```
Close[-1]       last closing price
Open[-1]        last opening price
High[-1]        last high
Low[-1]         last low
Volume[-1]      last volume
```

Column names are case-insensitive. `Close`, `close`, `CLOSE` all work.

### Indicator with positional parameter

```
rsi(14)[-1]               RSI with period 14, last bar
sma(20)[-1]               SMA with period 20, last bar
ema(50)[-2]               EMA with period 50, second-to-last bar
atr(14)[-1]               ATR with period 14
```

### Indicator with keyword parameters

```
EWO(sma1_length=5, sma2_length=35)[-1]
bbands(20, 2.0, type='upper')[-1]
macd(12, 26, 9, type=line)[-1]
macd(12, 26, 9, type=signal)[-1]
macd(12, 26, 9, type=histogram)[-1]
supertrend(10, multiplier=3.0)[-1]
```

### Nested indicators (indicator-as-input)

```
zscore(rsi(14), lookback=20)[-1]          z-score of RSI
sma(period=20, input=rsi(14))[-1]         SMA applied to RSI values
abs(pivot_sr(...)[-2])                    an index inside the call is the bar it reads
```

An index on a nested operand says which bar it reads: on each bar, `f(x[-2])`
sees x from one bar earlier than `f(x)` does, and `[-1]` (or none) is the bar itself. Until 2026-12-15 an inner
index was silently dropped.

### Arithmetic between operands

Either side of a comparison may be an infix arithmetic expression over operands
(`+`, `-`, `*`, `/`, with `*`/`/` binding tighter and `(...)` grouping). Each
operand carries its own `[-k]` specifier; arithmetic is evaluated at the scalar
level after both sides resolve. Division by zero and NaN operands yield NaN (the
comparison then fails safe to false).

```
close[-1] - sma(20)[-1] > 0               price above its MA (spread)
(close[-1] - vwap(20)[-1]) / atr(14)[-1] > 2   distance from VWAP in ATRs
high[-1] - low[-1] > 3                     bar range
```

Arithmetic is only valid at the top level of a comparison operand — not inside a
function's parentheses (use nested indicators there instead).

### Transforms (operate on any indicator/column)

`abs` (absolute value per bar),
`crossover`/`crossunder`/`cross` (true cross detection, 1.0 on the crossing bar),
`rising`/`falling` (strictly monotonic over N bars), `change` (diff over N),
`highest`/`lowest` (rolling extreme), `slope` (regression slope), `bars_since`
(bars since input was last > 0), `streak` (consecutive bars input > 0). They take
a nested indicator, a column, or a constant:

```
crossover(rsi(14), 30)[-1] == 1           RSI just crossed above 30
highest(rsi(14), 50)[-1]                  50-bar high of RSI
bars_since(crossover(ema(10), ema(50)))[-1] < 5
streak(rising(Close, 1))[-1] >= 10
```

### Convergence family (`gap`, `gap_pct`, `converging`, `bars_to_cross`, `relative_gap`)

Two-operand transforms (`indicator/converge.go`) that answer "is A approaching B, and
how soon?" for any pair: price vs an MA, MACD line vs signal, %K vs %D, an oscillator
vs a level, price vs a support/resistance series. With `gap_t = A_t − B_t` and window
`n` (default 3):

| Series | Value | NaN when |
|---|---|---|
| `gap(a, b)` | `A_t − B_t` | either side NaN |
| `gap_pct(a, b)` | `(A_t − B_t) / |B_t| × 100` (negative = A below B) | `B_t == 0` |
| `converging(a, b, n)` | 1 when the last n+1 gaps are finite, same sign, and `|gap_t| < |gap_{t−n}|`; else 0 | warmup |
| `bars_to_cross(a, b, n)` | `|gap_t| / rate`, `rate = (|gap_{t−n}| − |gap_t|) / n` | not converging, sign flipped inside the window, warmup |
| `relative_gap(a, b, n, typical)` | `|gap_t|` / EMA of past `|gap|` over `typical` bars (default 100) | sign flipped in the last n bars, warmup (20 samples) |

```
bars_to_cross(Close, sma(200), 3)[-1] <= 5 and gap_pct(Close, sma(200))[-1] < 0
bars_to_cross(macd_line(12, 26, 9), macd_signal(12, 26, 9), 3)[-1] <= 3
  and gap(macd_line(12, 26, 9), macd_signal(12, 26, 9))[-1] < 0      # MACD S/R flip to blue
bars_to_cross(rsi(14), 30, 3)[-1] <= 4 and gap(rsi(14), 30)[-1] > 0   # RSI closing in on 30
converging(Close, macd_sr_support(fast=12, slow=26, signal=9, lookback=6), 3)[-1] == 1
```

Read `bars_to_cross` as "at least this many bars" (it extrapolates the recent closure
rate linearly; backtest in `docs/CONVERGING_SIGNALS_PLAN.md` §8). It fires
well above the random-bar rate, but `relative_gap` beats it on held-out data on every
price-vs-line pair and Fisher (plan §8e); it stays better only on standard MACD and
Tenkan/Kijun. `relative_gap(Close, sma(200), 3)[-1] <= 0.2` reads "within a fifth of the
usual distance, no cross in the last 3 bars". Positional form: `bars_to_cross(a, b, n)` →
`{a, b, length}`; `gap(a, b)` shares the crossover remap.

### Indicator response vs the stock's own history (`ind_response_*` / `ind_leg_*`)

"Is price responding to this indicator move the way it did the last times this
stock's indicator made a comparable move in the same direction?" No
overbought/oversold levels, no fixed window: a causal zigzag on the input
defines *legs* (pivot to pivot); the leg in progress is compared against
same-direction completed legs within `history` bars, with each analog's price
move sampled where it had covered the same indicator distance the current leg
has now. Price moves are % and signed in the leg's direction.

```
ind_response_pctile(harsi_rsi(14), 500)[-1] < 20   # price under-responding vs 80% of past comparable legs
ind_response_ratio(harsi_rsi(14), 1250)[-1] < 0.5  # price moved < half the median past response
ind_leg_move(harsi_rsi(14), 500)[-1] > 10          # only when the leg is meaningful (indicator units)
ind_leg_analogs(harsi_rsi(14), 500)[-1] >= 5       # enough analogs to trust the percentile
ind_leg_dir(harsi_rsi(14), 500)[-1] == 1           # up-legs only
ind_leg_price_pct / ind_leg_bars                   # the raw price move and leg length
```

Charts draws the past legs from `ind_response_legs` (`indicator.Records`, not in the registry): the same comparison at
one bar (`at=`), the leg in progress then each analog.

Positional args: `(input, history, reversal)`. Keyword-only: `reversal_mult`
(auto reversal = this × the input's std dev over the trailing `history` bars — causal, no repainting; default 1.0), `tol` (an analog
must have reached (1-tol) × the current leg size, default 0.2), `min_analogs`
(pctile/ratio are NaN below this, default 3). The zigzag runs from the first bar,
so loaders give these every stored bar (`RequiredBars`, below).

### How many bars a condition needs (`RequiredBars`, the same start)

A value an alert or a scan reads has to be the one computed from the name's first stored bar, which is what Charts
draws (reit-viz/docs/one-price-source-plan.md §3.3). `RequiredBars(conditions, timeframe, span)` (`start.go`) says
how many bars before the last a load must hold for that, per timeframe read (`_<tf>` operands under their own), with
`span` more for a caller that also reads the bars before the last. It adds up each function's rule
(`indicator.Start`, `indicator/start.go`) over nested inputs and `[-k]` indexes. A function is one of:

- **window**: reads a window and nothing older (SMA, Bollinger, Donchian, percentile, regression): exact.
- **converge**: its start fades (EMA, Wilder's RSI and ATR, MACD, HARSI, Kalman): loaded until the start counts for
  under 1e-12 (EMA(20) about 300 bars, RSI(14) about 390, EMA(200) about 3,000).
- **whole**: its start never fades (OBV and A/D, SAR, Supertrend, Trend Magic, TD counts, pivot and MACD S/R levels,
  trendlines, `bars_since`, `streak`, the `ind_response_*` zigzag, KAMA, VIDYA, McGinley): every stored bar
  (`AllBars`). So is a function with no rule, or a condition that doesn't parse.

The class is also each function's `start` in `reit-viz/shared/indicatorCatalog.json`. Tests (`start_test.go`): every
operand of every Add Alert condition, parity expression and function, computed on only its bars, has the value it
has from the first bar of a 6,000-bar history, to 1e-9 of the series' size; on only its bars, every `same` parity
expression gives the number Charts draws; the list's classes are the rules'. A new function fails
`indicator.TestEveryFunctionHasAStart` until it has a rule.

### Cross-timeframe operands (`_<tf>` suffix)

A `_hourly` / `_daily` / `_weekly` / `_monthly` suffix computes the operand on
that timeframe's bars and lines it up with the primary bars (`align.go`). The
caller passes the series in `ctx[CrossTimeframeDataKey]` (a
`map[timeframe]*indicator.OHLCV` with `Dates`); with no data the operand is
all-NaN and never fires.

```
Close[-1] > ema(20)_weekly[-1]            # daily alert: today's price vs the 20-week EMA
ema(10)_daily[-1] > ema(20)_daily[-1]     # hourly alert: daily trend up
```

Each primary bar sees the latest other-timeframe bar that was **complete** at
that point:
- Same kind on both sides (daily↔weekly↔monthly, or hourly↔hourly): stamp at or
  before the primary's. A Friday daily bar sees the week ending that Friday.
- Hourly primary, date-only other: the bar dated D is complete at **D 21:00
  UTC** (`rolloverClock`), so the hourly bars of D's own session never see it,
  even when it's already stored (history, scanner charts). 21:00 UTC works for
  every exchange because no session straddles it (`calendar`'s
  `TestSessionsFitRolloverWindow`). ASX bars stamped the evening before in UTC
  correctly see the previous local day.
- Date-only primary, hourly other: the daily bar dated D sees every hourly bar
  that opened before D 21:00 UTC, i.e. its whole session.

**An index on a suffixed operand counts the primary's bars, not the other
timeframe's.** The other series is aligned onto the primary bars first, then
indexed: on a daily alert `Close_weekly[-3]` is the weekly close as it looked 2
days ago, and mid-week `ema(20)_weekly[-1]` and `ema(20)_weekly[-2]` are the same
weekly bar. For "N weekly bars ago" compute it on the weekly bars instead:
`change(ema(20), 2)_weekly[-1] < 0` (what the custom setup rows emit,
`custom_setup_rules_test.go`).

"Intraday" is decided per series (any stamp off midnight), not per stamp:
Tokyo's first hourly bar opens at 00:00 UTC. Stamps may be `YYYY-MM-DD`,
`YYYY-MM-DD HH:MM:SS` or RFC3339, all UTC. `VisibleCounts` exposes the same rule
for callers that slice series as of an earlier bar (the alert checker's
alert-once previous-bar view, the mixed-timeframe scanner).

### Comparison operators

```
>    greater than
<    less than
>=   greater than or equal
<=   less than or equal
==   equal
!=   not equal
```

### Full condition examples

```
RSI(14)[-1] < 30
close[-1] > sma(20)[-1]
ema(10)[-1] > ema(50)[-1]
macd(12, 26, 9, type=line)[-1] > macd(12, 26, 9, type=signal)[-1]
close[-1] > bbands(20, 2.0, type='upper')[-1]
volume_ratio(20)[-1] > 1.5
zscore(rsi(14), lookback=20)[-1] > 2
```

### Combination logic

```
""              default, same as AND
"AND"           all conditions must be true
"OR"            any condition must be true
"1 AND 2"       conditions 1 and 2 must be true
"1 AND (2 OR 3)"  condition 1 AND (condition 2 OR condition 3)
"NOT 1 AND 2"   NOT condition 1, AND condition 2
```

Conditions are referenced by their 1-based index in the list.

---

## Indicator Aliases

These names in an expression are automatically mapped to their canonical registry name:

| Alias | Canonical |
|---|---|
| `bb` | `bbands` |
| `psar` | `sar` |
| `harsi` | `harsi_flip` |

---

## All Available Indicators

These are registered in `indicator/registry.go`. Use any of these names in an expression:

**Price / Volume:**
`close`, `open`, `high`, `low`, `volume`

**Moving Averages:**
`sma`, `ema`, `hma`, `frama`, `kama`

**Oscillators:**
`rsi`, `stoch_k`, `stoch_d`, `stoch_rsi_k`, `stoch_rsi_d`, `cci`, `willr`, `roc`, `mom`, `cmo`, `mfi`, `adx`

**Trend / Volatility:**
`atr`, `natr`, `atr`, `bbands` (alias: `bb`), `sar` (alias: `psar`), `sar_trend` (its side: +1 under the price, −1
over), `supertrend`, `supertrend_upper`, `supertrend_lower`, `supertrend_line` (the active band: support in an uptrend,
resistance in a downtrend). Supertrend has no reading before its first ATR, bar `period`, and starts up there (until
2026-12-17 its warm-up read TA-Lib's 0 ATR, so its bands were the bar's midpoint).

**MACD family:**
`macd`, `macd_line`, `macd_signal`, `macd_histogram`

**Statistical:**
`stddev`, `linear_reg`, `linear_reg_slope`, `aroon_osc`, `aroon_up`, `aroon_down`, `zscore`, `ma_spread_zscore`,
`percent_rank`, `percentile`, `rolling_median` (alias `median`), `mad`, `robust_zscore`,
`skew`, `kurtosis`, `winsor_zscore`, `entropy`

**Volume:**
`volume_ratio`, `obv`, `obv_macd`, `obv_macd_signal`, `anchored_vwap` (volume-weighted average of (H+L+C)/3 from the
first bar)

**Advanced / Custom:**
`ewo`, `harsi_flip` (alias: `harsi`), `harsi_close`, `harsi_open`, `harsi_high`, `harsi_low`, `harsi_rsi`, `harsi_ma`,
`slope_sma`, `slope_ema`, `slope_hma`,
`harsi_charts_rsi`, `harsi_charts_color`, `harsi_charts_flip`, `harsi_charts_k`, `harsi_charts_d`

The `harsi_charts_*` functions are viz's HARSI (`indicator/harsi_charts.go`): the RSI
of the Heikin-Ashi close, where `harsi_*` takes the RSI of the close. They can be
13 points apart at the same length, so neither replaces the other. Charts draws both, from the engine (since
2026-12-18): its own HARSI is `harsi_charts_*`'s, and "HARSI (alert version)" is `harsi_*`'s, TA-Lib's warm-up included
(`reit-viz/client/src/lib/harsiAlert.ts` is its TypeScript copy until the copies go, held to the engine's numbers by
`indicator_parity_test.go`: a change to `computeHARSI`, or to go-talib's RSI, EMA, SMA or WMA, has to be made there too).

Charts' HARSI's RSI is Wilder's, or with `rsi_type='simple'` the last `timeperiod` changes averaged (Charts'
"Simple"); `harsi_charts_k(14, 3, 1)` and `harsi_charts_d(14, 3, 1, 3)` are its %K and %D (stoch length, %K smoothing,
candle smoothing, %D smoothing): the Stochastic of the Heikin-Ashi candles, centred on 0, not on the RSI's scale.
`harsi_open`, `harsi_high` and `harsi_low` (length, smoothing) are the rest of `harsi_close`'s candle, with no reading in
the RSI's warm-up, as Charts draws it.

`viz_parity_test.go` checks that this engine and viz agree on every condition
viz carries into an alert (`testdata/viz_parity.json`, written by
`reit-viz/scripts/condition-bridge-fixture.ts`). If a change here breaks it,
either the change is wrong or the condition has to leave viz's
`condition-bridge.ts`.

**MA Slope + Curvature:**
`ma_slope_curve_ma`, `ma_slope_curve_slope`, `ma_slope_curve_curve`, `ma_slope_curve_turn_up`, `ma_slope_curve_turn_dn`, `ma_slope_curve_bend_up`, `ma_slope_curve_bend_dn`, `ma_slope_curve_early_up`, `ma_slope_curve_early_dn`

Its average has no reading in its warm-up, as Charts' MA Slope draws it (since 2026-12-18). Until then, every type but
SMA and EMA read go-talib's zeros there, so the slope jumped from 0 to the price at the warm-up's end, and that jump
could move a turn or bend years later. FRAMA is offered too, read from the bars' highs and lows, so it can't take a
custom `input`. No saved alert, Scanner preset or nightly screen read MA Slope when this changed.

**Ichimoku:**
`ichimoku_conversion`, `ichimoku_base`, `ichimoku_span_a`, `ichimoku_span_b`, `ichimoku_lagging`, `ichimoku_cloud_top`, `ichimoku_cloud_bottom`, `ichimoku_cloud_signal`

**Donchian:**
`donchian_upper`, `donchian_lower`, `donchian_basis`, `donchian_width`, `donchian_position`

**Pivot Support/Resistance:**
`pivot_sr`, `pivot_sr_crossover`, `pivot_sr_proximity`

**MACD Support/Resistance** (`indicator/macd_sr.go`; params `fast, slow, signal,
lookback` positional or keyword, plus `max_levels`, `ma_type`, `signal_ma_type`, and `break_rule`: 'wick', the
default, removes a level when a bar's low or high goes through it, 'close' when its close does, Charts' "Removed by"):
`macd_sr_line`, `macd_sr_signal` (the engine's own MACD/signal lines, ma types honoured),
`macd_sr_support`, `macd_sr_resistance` (nearest live level price),
`macd_sr_support_dist`, `macd_sr_resistance_dist` (% from close),
`macd_sr_break_down`, `macd_sr_break_up`, `macd_sr_new_support`,
`macd_sr_new_resistance`, `macd_sr_new_level` (0/1 pulses; `new_level` is
either cross), `macd_sr_support_count`,
`macd_sr_resistance_count`

Charts draws the book itself from `macd_sr_levels` (`indicator/records.go`), a record function: one row per level,
from the same code as these series. It isn't in the registry, so no condition reads it.

**Trend Magic:**
`trend_magic`, `trend_magic_signal`

**Kalman:**
`kalman_roc_stoch`, `kalman_roc_stoch_signal`, `kalman_roc_stoch_crossover`

**Custom:**
`my_smoothed_rsi`

**Transforms (compose over any operand):**
`crossover`, `crossunder`, `cross`, `rising`, `falling`, `change`, `highest`,
`lowest`, `slope`, `bars_since`, `streak`, `abs`, `gap`, `gap_pct`, `converging`, `bars_to_cross`, `relative_gap`

**Indicator response vs history (compose over any operand; see section above):**
`ind_response_pctile`, `ind_response_ratio`, `ind_leg_price_pct`, `ind_leg_move`,
`ind_leg_bars`, `ind_leg_dir`, `ind_leg_analogs`

**Tier-3 base indicators:**
`coppock`, `elder_bull`, `elder_bear`, `klinger`, `klinger_signal`, `hist_vol`,
`squeeze_on`, `squeeze_off`, `squeeze_momentum`

---

## Running Tests

From within the `expr/` directory:

```bash
go test ./...
```

Or from the project root:

```bash
cd expr && go test ./...
```

The test files are:
- `expr_test.go` — tokenizer, parser, evaluator, and catalog tests
- `nested_indicator_test.go` — tests for nested indicator expressions (zscore, MA-of-indicator, FRAMA/KAMA, MACD components)
- `ui_conditions_test.go` — every condition viz's Add Alert builder offers (`testdata/ui_conditions.json`, written by
  `reit-viz/scripts/ui-conditions-fixture.ts --write`) must evaluate, and hold on some bar and not on another, of
  three price series. A condition excused from that says why in the test.
- `indicator_catalog_test.go` — every registered function and alias is in `reit-viz/shared/indicatorCatalog.json`,
  the one list of indicators on both sides. A new indicator goes there too, with what Charts has for it.
- `indicator_parity_test.go` — the engine's numbers against the line Charts draws for the same expression
  (`testdata/indicator_parity.json`, written from Charts' own code by `reit-viz/scripts/indicator-parity-fixture.ts
  --write`). An entry the list calls `same` must agree to 1e-6 everywhere, one it calls `differs` must disagree
  somewhere. When a change here breaks it, either the change is wrong or the entry's status changes, with what differs.
- `catalog_draw_test.go` — the list's `draw` (how viz's hand-off reads an expression into a Charts indicator: each Charts
  setting's engine position, default and keywords, and where the input is read, for Indicator Response's Input) is read
  the engine's way: the default is the engine's, every keyword and position is the same setting, and some function of
  the entry reads it. A change to a function's defaults or keywords has to change the list too. A function that reads
  `input=` (tried with `input=High`: a nested input with a warm-up makes the function start later, so it would always
  differ) needs `"input": -1` in its entry's `draw`, else the hand-off would draw another series' input on the close.

---

## How To Extend

### Add a new catalog shortcut

Edit `catalog.go` and add a new `case` inside the `switch key` block in `ExpandCatalogCondition()`:

```go
case "my_new_shortcut":
    // valueStr is everything after the colon in "my_new_shortcut: <value>"
    if v, err := strconv.ParseFloat(strings.TrimSpace(valueStr), 64); err == nil {
        return fmt.Sprintf("my_indicator(14)[-1] > %g", v)
    }
    return ""
```

Then add a test in `expr_test.go` in the `TestExpandCatalogCondition` function.

### Add a new indicator

1. **Implement the function** in `indicator/` (add it to an appropriate file like `indicator/basic.go`, `indicator/advanced.go`, or create a new file):

```go
// MyIndicator computes my custom indicator.
func MyIndicator(data *OHLCV, params map[string]interface{}) ([]float64, error) {
    period := paramInt(params, "timeperiod", 14)
    // ... compute the series ...
    // IMPORTANT: return a slice with the same length as data.Close
    // Fill leading values (where calculation is impossible) with math.NaN()
    result := make([]float64, len(data.Close))
    for i := range result {
        result[i] = math.NaN()
    }
    // ... fill in real values starting at index `period-1` ...
    return result, nil
}
```

2. **Register it** in `indicator/registry.go` inside `NewDefaultRegistry()`:

```go
r.Register("my_indicator", MyIndicator)
```

3. **Add positional parameter remapping** (optional) in `parser.go` inside `remapPositionalParams()`, if your indicator should accept a shorthand positional argument:

```go
case "my_indicator":
    // Map the first positional arg to "timeperiod"
    // (Most indicators already get this via the default sma/ema/rsi case above)
```

4. **Add an alias** (optional) in `evaluator.go` in the `indicatorAliases` map:

```go
var indicatorAliases = map[string]string{
    "bb":           "bbands",
    "psar":         "sar",
    "harsi":        "harsi_flip",
    "myind":        "my_indicator",  // new alias
}
```

5. **Write tests** in `expr/expr_test.go` or `expr/nested_indicator_test.go`.

6. **Give it a rule** in `indicator/start.go`: window, converge or whole, and how far it reaches
   (`TestEveryFunctionHasAStart` fails until you do; `TestRequiredBarsGiveTheWholeHistoryValue` checks the reach).

7. **List it** in `reit-viz/shared/indicatorCatalog.json` with its `start` class: under the Charts indicator it
   matches, or with a `draw` and a `panel` as a Charts indicator of its own that the engine draws (viz's
   `client/src/lib/engineIndicators.ts`, one-indicator-library step 3 part 3b), or as `engine-only`
   (`indicator_catalog_test.go` and `TestStartClassesAreTheList` fail until you do).

### Add a new operator

Edit `ast.go` and add the operator to `ComparisonOps`. Then handle it in `compareValues()` in `evaluator.go`.

---

## Common Mistakes and Edge Cases

**"Unknown indicator" error:**
The indicator name in the expression does not match any registered name. Check spelling and case — all indicator names are compared lowercase. Make sure the indicator is registered in `indicator/registry.go`.

**NaN result (condition always false):**
This usually means there isn't enough price history to compute the indicator. For example, RSI(14) needs at least 14 bars. The evaluator silently returns `false` for NaN comparisons — it does NOT return an error.
`t3(n)` has no reading before bar 6×(n−1), and none at all on a shorter history (TA-Lib's lookback): until 2026-12-15
its warm-up read 0, so `Close > t3(n)` held there, and a short history was an error.

**Warm-up bars have no reading (since 2026-12-15).** A function's warm-up is NaN, not go-talib's 0
(`indicator/warmup.go`), so a condition read there doesn't hold: `Close > bbands(20, 2, type='upper')` used to hold
against a 0 band on a new listing's first 19 bars. The oscillators that sit at exactly 0 (Stochastic, StochRSI, Aroon,
MFI, momentum, CMO, the DIs, ROC, Williams %R) blank TA-Lib's lookback exactly; the rest blank their leading zeros where
the registry hands them out. HARSI keeps TA-Lib's warm-up (Charts' copy has it, and live alerts read `harsi_flip`),
except `harsi_rsi`'s own line, which has no reading there since 2026-12-16, as Charts draws it: it read 0 − 50, and
Indicator Response on it (Add Alert's `ind_response_pctile(harsi_rsi(14), 500)`) took the jump to the first RSI for a leg.
`TestNoZeroWarmup` fails on a new function whose first values are 0. A function of a nested input that starts empty
runs from the input's first reading (`callFromFirstReading`): `hma(20, input=rsi(14))` had no value at all, because
go-talib's running sums turn one NaN into NaN for every bar after.

**A frozen price has no reading (since 2026-12-17).** Where the price hasn't moved over a function's window, a function
that divides one movement by another (RSI, CMO, Stochastic, Williams %R, CCI, MFI, ADX and the DIs, z-scores, %B,
Donchian position, percent rank, skew…) has no reading, as it has none in its warm-up: that is 0 ÷ 0. go-talib read RSI
0 there once its averages fell under its fixed 1e-14 cutoff, so "RSI under 30" fired on a stock whose stored price had
stopped (`reit-viz/docs/one-indicator-library-plan.md` §2.3, choice E1). The list, with each function's window, is
`frozenRules` in `indicator/frozen.go`, applied where the registry hands functions out. Outside a frozen window every
value is the function's own. `TestFrozenPriceHasNoMadeUpReading` reads every function on a frozen price and fails on
one that answers without being listed there or, with why, as real (an average of a frozen price is the price).
A function of a nested input whose output such a gap leaves empty for good (a running sum) runs again on each stretch
between the gaps (`callPerFiniteRun`), so `sma(5, input=rsi(14))` has readings again after the spell.

**Panic caught as error:**
Some go-talib functions panic when the data is shorter than the period. The evaluator wraps the call in a recover, so you get an error like `indicator "rsi" panicked (data may be too short)` instead of a crash.

**MA periods:** `kama(20)` and `frama(20)` take 20 as `length`, like every other
MA (`KAMA(df, length=20)`, Add Alert's form, drops the `df`). Until 2026-12-15 the
number was dropped, so they ran as KAMA(21) and FRAMA(16), and the MA shortcuts,
which write `kama(N)`, compared one KAMA with itself. `supertrend_line(10, 2)`
takes 2 as the multiplier. `macd_line`, `macd_signal` and `macd_histogram` take `macd`'s positional order: until
2026-12-15 `macd_line(8, 21, 5)` ran as 12/26/9. `macd` reads `fast=`, `slow=` and `signal=` as well as `fast_period=`
and the like: until 2026-12-16 `macd(fast=8, slow=21, signal=5)` ran as 12/26/9 too. `harsi_charts_*(14, 3, 80)` takes
candle smoothing and scale second and third; until 2026-12-16 they were dropped. An MA type an MA-taking function can't compute
(`ma_distance_pct`, `harsi_ma`, `ma_slope_curve_*`) is an error; it used to be an
HMA without a word (`indicator.checkMaType`). Tests: `broken_conditions_test.go`.

**The statistics are Charts' (since 2026-12-15):** `zscore` uses the sample σ (÷ n−1; `ma_spread_zscore` keeps the
population σ); `percent_rank(N)` counts the window's other bars at or below the bar, over N bars with the bar itself
(TradingView's `ta.percentrank` over N−1); `skew`, `kurtosis` and `entropy` read the input's log returns, not its
values; `winsor_zscore` measures the current value unclipped against the clipped window. No saved alert, Scanner
preset or nightly screen used them when they changed. `indicator_parity_test.go` holds them to Charts' numbers.

**Ichimoku lagging span:** `ichimoku_lagging(...)` is the bar's own close, with or
without `visual=True` (which used to shift it 26 bars back, empty at `[-1]`, so
Add Alert's four lagging-span conditions never fired).
The spans and the cloud (`ichimoku_span_a`, `_span_b`, `_cloud_top`, `_cloud_bottom`, `_cloud_signal`) are read on
the bar they are worked out for, or with `visual=True` `displacement` bars later, where a chart draws them. viz's
hand-off to Charts follows that (an unshifted one is drawn with a displacement of 0), so a change here moves Charts too.
`ichimoku_span_b` takes its length as `periods`; `span_b_periods` is read only by the cloud functions.

**Positional param going to wrong key:**
If you add a new indicator with positional args and it's not in `remapPositionalParams()`, the first positional arg lands in `"period"` and the rest in `"_pos_1"`, `"_pos_2"`, etc. These `_pos_N` keys are deleted before the indicator function is called, so those params are silently lost. Always add a remapping entry for multi-param indicators.

**`[-1]` is the default:**
You don't need to write `Close[-1]` — `Close` alone defaults to specifier `-1`. But being explicit is clearer and always valid.

**Nested operands resolve at evaluation time:**
When you write `zscore(rsi(14), lookback=20)`, the inner `rsi(14)` is stored as a nested `*Operand` during parsing. At evaluation time, `computeSeries` recursively computes the inner series first, then passes it to the outer indicator under the key `_computed_input`. The outer indicator function must look for its input under `params["_computed_input"]` (not `params["input"]`).

---

## Module Structure

```
expr/
├── ast.go           Data types: Operand, Comparison, CombinedCondition
├── tokenizer.go     Lexer: string → []Token
├── parser.go        Parser: []Token → Operand / Comparison / CombinedCondition
├── catalog.go       Catalog expander: "rsi_oversold: 30" → "rsi(14)[-1] < 30"
├── evaluator.go     Evaluator: runs comparisons against real OHLCV data
├── align.go         Cross-timeframe alignment (which other-TF bar a primary bar sees)
├── line.go          ComputeLine: Charts' Alert indicator (one expression's line on a chart's bars, or why there is
│                    none), served by PriceService.ComputeSeries and computed in the browser by apps/engine_wasm
├── expr_test.go     Tests for all of the above
├── nested_indicator_test.go  Tests for nested indicator expressions
├── go.mod           Module: stockalert/expr, depends on stockalert/indicator
└── go.sum           Dependency checksums
```

The `expr` module has one dependency outside the standard library: `stockalert/indicator` (the sibling `indicator/` directory, referenced via `replace` in `go.mod`).
