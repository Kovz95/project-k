# Plan: "Converging" signals across the indicator families (alert app)

_Drafted 2026-11-05 on `main` (HEAD c9a3cb1). Status: **P0 engine + P1 generic category + Tier A presets shipped 2026-11-05 (49954d7, 4d8b763); Tier B presets shipped 2026-11-05 (b0eac6d); Tier C backtested 2026-11-05, no presets built. **§8d corrects the §8, §8b and §8c comparisons against the distance rule; §8e records what shipped instead. Read those first.**_
_Scope: alert app only (Go `indicator/` + `expr/`, Next.js builder/scanner). The viz app is out of scope._

## 0. Ask (user's words)

> "find me all the stocks that are approaching their 200-day moving average or a certain moving
> average level, or maybe just anticipating a change in the color of the MACD support/resistance
> indicator (switch from orange to blue or blue to orange)? or even ways to (i don't know how you
> would define) moving towards or converging towards but maybe percent distance from or something
> like that"
>
> "I want to create a converging signal where relevant in each indicator family"

Today the builder can say *near* (Price Near MA ±%, Close within % of nearest MACD S/R level) and
*crossed* (every family has a cross/flip pulse). Nothing says *approaching*: the gap is shrinking
and, at the current rate, the cross is N bars away. That is the gap this plan fills.

---

## 1. Definition of "converging" (locked)

Every cross/flip signal in the app is a pair `(A, B)` where A crosses B: price vs an MA, MACD line
vs signal line, %K vs %D, +DI vs −DI, price vs a band / level / S-R line, an oscillator vs a level
or its zero line. Convergence is defined on that pair, so one engine serves every family.

For bar `t`, with `gap_t = A_t − B_t` and a window of `n` bars (default **3**):

| Series | Value | NaN when |
|---|---|---|
| `gap(A, B)` | `A_t − B_t` (raw units) | either side NaN |
| `gap_pct(A, B)` | `(A_t − B_t) / |B_t| × 100` (signed %; negative = A below B) | `B_t == 0` or NaN |
| `converging(A, B, n)` | `1` when `gap_{t−n..t}` are all finite, all the **same sign**, and `|gap_t| < |gap_{t−n}|`; else `0` | warmup (`t < n`) |
| `bars_to_cross(A, B, n)` | `|gap_t| / rate`, where `rate = (|gap_{t−n}| − |gap_t|) / n` (average closure per bar) | not converging (rate ≤ 0), sign changed inside the window (already crossed), warmup |

Notes that make this robust rather than cute:
- **Same-sign guard** — a pair that crossed inside the window is not "approaching", it already
  arrived; the cross pulse covers that bar. Without the guard the projection goes negative or
  explodes.
- **Net shrink, not strictly monotonic** — `rising`/`falling` demand every bar move the same way,
  which drops most real approaches on one noisy bar. Net shrink over `n` bars is the intended
  looseness; users who want strictness can still AND in `falling(gap(...), n)`.
- **Linear extrapolation** — bars-to-cross is a projection, not a forecast. A fractional value is
  fine (2.4 bars). Compare with `<= N`.
- **Side** — `gap < 0` means A is below B (price under its MA, MACD under signal = **orange**),
  so "flip to blue" / "touch from below" is `bars_to_cross(...) <= N and gap(...) < 0`.
- **Piecewise-constant B** (MACD S/R level, pivot, trendline, Donchian) works unchanged: the gap
  closes because A moves.
- `gap_pct` is the signed sibling of the existing `ma_distance_pct` (absolute). Both stay.

Reference expressions (typeable today once P0 lands):

```
# price approaching its 200-day SMA from below, touch projected within 5 bars
bars_to_cross(Close, sma(200), 3)[-1] <= 5 and gap_pct(Close, sma(200))[-1] < 0

# MACD S/R line expected to flip orange -> blue within 3 bars
bars_to_cross(macd_line(12, 26, 9), macd_signal(12, 26, 9), 3)[-1] <= 3
  and gap(macd_line(12, 26, 9), macd_signal(12, 26, 9))[-1] < 0

# RSI closing in on 30 from above
bars_to_cross(rsi(14), 30, 3)[-1] <= 4 and gap(rsi(14), 30)[-1] > 0

# within 2% of the nearest MACD S/R support AND closing the gap
macd_sr_support_dist(fast=12, slow=26, signal=9, lookback=6)[-1] <= 2
  and converging(Close, macd_sr_support(fast=12, slow=26, signal=9, lookback=6), 3)[-1] == 1
```

---

## 2. Architecture decision: one engine, table-driven presets

Two bad options were rejected:
- *A new `*_converging` indicator per family* (60+ Go funcs) — duplicates the cross logic the
  transforms already own and bloats the registry.
- *Hand-wiring a JSX block per family in `ConditionBuilder.tsx`* (already ~5 700 lines) — the
  per-category blocks are the maintenance sink of that file.

Chosen:
1. **Four generic transforms** in `indicator/transforms.go` (same `seriesArg` pattern as
   `crossover`), composable over any operand the registry knows, incl. constants.
2. **One generic builder category** "Converging" (like `indicator_cross`): pick A, pick B or a
   value, window, horizon, side. Covers every pair the presets don't.
3. **Per-family presets as data**: a `CONVERGE_PAIRS` table in `types.ts` maps a category to
   `(params) → { a, b, unit }` using that family's own param keys, and a single shared
   `<ConvergeFields/>` block renders the three convergence inputs for any category whose signal
   type starts with `converging_`. Adding a family = one table row + two catalog rows.

Direction vocabulary for the per-family signal types (fixed across families so labels stay
predictable): `converging_up` (A below B, approaching from below → bullish cross coming),
`converging_down` (A above B, approaching from above), `converging_any`.

---

## 3. Where it is relevant (family coverage)

Tier A — the user's explicit asks; build first.

| Category | A | B | Labels |
|---|---|---|---|
| `moving_average` | Close | `ma(period, type)` | Price converging on MA from below / from above |
| `macd` | `macd_line` | `macd_signal` | Bullish cross expected within N bars / Bearish cross expected |
| `macd_sr` | `macd_line` | `macd_signal` (same params) | **Flip to blue expected** (orange→blue) / **Flip to orange expected** |
| `macd_sr` | Close | `macd_sr_support` / `macd_sr_resistance` | Approaching nearest support / resistance (within N bars) |
| `price` | Close | fixed price | Approaching a price level from below / above |

Tier B — line-vs-line pairs (same machinery, one row each).

| Category | A | B |
|---|---|---|
| `stochastic`, `slow_stoch` | %K | %D |
| `adx` | +DI | −DI |
| `fisher` | fisher | trigger |
| `obv_macd` | line | signal |
| `kalman_roc_stoch` | k | signal |
| `vortex` | VI+ | VI− |
| `vwap`, `kalman`, `sar`, `supertrend`, `trend_magic` | Close | the line |
| `ichimoku` | Close | kijun (v1; cloud edges later) |

Tier C — price vs band / level.

| Category | A | B |
|---|---|---|
| `bollinger`, `keltner`, `percentile` | Close | upper / lower band |
| `donchian` | Close | upper / lower channel |
| `pivot_sr`, `auto_trendline` | Close | support / resistance series |
| `rolling_extreme` | Close | prior N-bar high / low (breakout anticipation) |

Tier D — oscillator vs level or zero line (B is the family's existing level param or `0`).

`rsi`, `cci`, `willr`, `mfi`, `cmo`, `momentum`, `roc`, `ppo`, `trix`, `cmf`, `chaikin_osc`,
`klinger`, `coppock`, `aroon`, `elder_ray`, `ewo`, `harsi` (candle close vs candle open = colour flip; needs a `harsi_open` series; **low value, see §8**), `zscore`,
`robust_zscore`, `winsor_zscore`, `ma_zscore`, `percent_rank`, `connors_rsi`, `ult_osc`,
`choppiness`, `ma_slope_curve` (slope vs 0 = turn anticipation).

**Not relevant (excluded, by design):** `atr`, `hist_vol`, `volume`, `squeeze` (no natural
target); `mad`, `skew`, `kurtosis`, `entropy` (distribution stats); `td_*` counts;
`indicator_response`, `event_timing`, `indicator_trend`, `arithmetic`, `indicator_cross`
(meta-categories — the generic Converging category is their sibling).

Tier order is also the build order; each tier ships independently.

---

## 4. Go changes (`indicator/` + `expr/`)

**`indicator/transforms.go`** — add `Gap`, `GapPct`, `Converging`, `BarsToCross`.
- Args via `seriesArg(data, params, "a"|"b")`; `n` via `paramInt(params, "length", 3)`, floor 1.
- Shared helper `gapSeries(a, b) []float64` (NaN-propagating subtraction) used by all four.
- Boolean output `1.0/0.0` (never NaN after warmup) for `converging` so it nests in
  `bars_since`/`streak` like the other boolean transforms.

**`indicator/registry.go`** — register `gap`, `gap_pct`, `converging`, `bars_to_cross` next to
the transform block (`crossover` …).

**`expr/parser.go`** — positional remap: extend the `"crossover", "crossunder", "cross"` case
with `"gap", "gap_pct"` (a, b), and add a case for `"converging", "bars_to_cross"` mapping
`period→a`, `_pos_1→b`, `_pos_2→length`.

**`expr/series.go`** — `PaneFor`: the four names are pane indicators (`"converge"`, not
overlay). Check `ExtractIndicatorOperands` / the scanner's value labelling handles a transform
with **two nested operands + a length** (today's two-operand transforms carry no length;
`ind_response_*` carry a length but one operand). This is the P0 spike — the scanner's sortable
column for `bars_to_cross(...)` is half the value of the feature.

**`expr/CLAUDE.md`** — Transforms section: the four names, the definition table from §1, the
positional example.

**Tests** (`indicator/transforms_test.go` or new `converge_test.go`; `expr/converge_test.go`):
- Linear approach: `A = 100 − t`, `B = 90` → `bars_to_cross` at `t` equals `(10 − t)` exactly
  for any `n`; `converging == 1`; `gap` sign negative→positive flips at the cross bar and
  `bars_to_cross` is NaN on the bar after the cross (sign change inside window).
- Diverging series → `bars_to_cross` NaN, `converging == 0`.
- Flat gap → NaN / 0 (rate 0 is "not converging").
- NaN warmup length is exactly `n`; NaN in A or B propagates.
- `gap_pct(Close, sma(k))` equals `±ma_distance_pct(k)` with the sign of `gap`.
- `gap_pct` with `B == 0` → NaN (oscillator vs zero must use `gap`).
- expr: every UI-emitted shape parses and evaluates (keyword and positional), positional remap
  unit test, PaneFor classification, nested inside `bars_since`.

---

## 5. UI changes (`apps/ui/web`)

**`_components/types.ts`**
- `ConditionCategory` += `"converging"`; params `convLeftInd, convLeftPeriod, convRightMode,
  convRightValue, convRightInd, convRightPeriod` (mirrors `indicator_cross`), plus the three
  shared convergence params `convWindow` (default 3), `convWithinBars` (default 5),
  `convMaxGapPct` (optional; emits an extra `gap_pct` / `abs` clause only when set).
- `ConvergingConditionType = "converging_up" | "converging_down" | "converging_any"` — reused
  as the type name inside every family that gets presets (the type union per family grows by
  these three; serializer dispatch is shared).
- `CONVERGE_PAIRS: Partial<Record<ConditionCategory, (p: ConditionParams, type) => { a: string; b: string; pct: boolean } | null>>`
  — one row per family in §3, built from the family's existing param keys (e.g. `moving_average`
  reuses `maPeriod`/`maType`; `macd_sr` reuses the `args` string the `macd_sr` case already
  builds; `rsi` reuses `rsiLevel`). `pct: true` means "A vs price-scale B" where a `gap_pct`
  side clause reads better than raw units.
- Shared serializer `serializeConverging(a, b, type, params)`:
  `bars_to_cross(a, b, W)[-1] <= N` + side clause (`gap(a,b)[-1] < 0` for `_up`, `> 0` for
  `_down`, none for `_any`) + optional `abs(gap_pct)` clause when `convMaxGapPct` is set
  (`gap_pct(a,b)[-1] >= -X and gap_pct(a,b)[-1] <= X`, since there is no `abs`).
  The per-category `case` in `conditionEntryToExpressionRaw` calls it when
  `type.startsWith("converging_")` **before** its own switch, so no family switch changes.
- `presetCategories` += `"converging"`.

**`conditionCatalog.ts`** — the generic category's three rows (`categoryLabel: "Converging"`),
plus per family in §3 two or three rows with family-specific labels (Tier A wording above; Tier
B–D use "<A> converging on <B> from below / above").

**`conditionGroups.ts`** — `converging: "Transforms"` (next to `indicator_cross`).

**`ConditionBuilder.tsx`**
- Defaults block for `converging` (mirrors `indicator_cross` defaults) and, for *any* category,
  `convWindow`/`convWithinBars` defaults when `type.startsWith("converging_")`.
- JSX: one `{category === "converging" && (<OperandPicker A/> <SelectField mode/> <value | OperandPicker B/>)}`
  block, and one **shared** `{type.startsWith("converging_") && <ConvergeFields/>}` block
  rendered after the per-category blocks (window, within-bars, optional max gap %). The family's
  own inputs (MA period/type, MACD fast/slow/signal, RSI level …) keep rendering from their
  existing blocks because the category is unchanged.
- Summary/label helper: "approaching", "within N bars".

**`lib/indicator-library.ts`** — "Converging" entry under Transforms with the §1 table and the
four reference expressions; each family entry in §3 gets its `converging_*` rows with examples.

**Scanner** — no code if the P0 spike passes: `ExtractIndicatorOperands` already yields one
sortable column per operand, so a scan on "Price converging on 200 SMA" can be sorted by
`bars_to_cross(Close, sma(200), 3)` ascending = most imminent first. If labels for the
two-operand-plus-length shape come out wrong, fix `shortValueLabel`
(`scannerResultsColumns.tsx`) rather than special-casing the server.

**`apps/ui/web/CLAUDE.md`** — category table rows.

---

## 6. Phases, verification, deploy

| Phase | Contents | Verify |
|---|---|---|
| **P0 engine** | four transforms, registry, parser remap, PaneFor, expr tests, docs; scanner-label spike | `go test ./indicator/ ./expr/ ./alert/` (expr binary via `go test -c -o` if App Control blocks it); a scratch scan through `RunScan` showing the `bars_to_cross` column |
| **P1 generic category** | "Converging" builder category, serializer, catalog, groups, library entry | `tsc --noEmit --incremental false`, eslint, `corepack pnpm build`; builder → expression preview matches §1 shapes |
| **P2 Tier A presets** | MA, MACD, MACD S/R (flip + level approach), Price | same + one live scan each on prod after deploy; sort by bars-to-cross |
| **P3 Tier B–D presets** | table rows + catalog rows per family; no new JSX | tsc/eslint/build; a loop test that serialises every `converging_*` catalog row with default params and `ParseCondition`s each (add to the existing Go-side catalog test if one exists, else a TS test over `ALL_CONDITIONS`) |
| **Deploy** | merge to `main` per phase (auto-deploy); grep SSR `/indicators` for "Converging" and the chunk for `bars_to_cross` | as done for `macd_sr` |

Each phase is a separate branch + merge so a Tier can ship while the next is in review.

---

## 7. Open questions (defaults chosen; change here, not in code)

- Window `n` default **3** and horizon **5 bars**: short enough to be "anticipating", long enough
  to survive one noisy bar. Both are inputs.
- `bars_to_cross` units are **bars of the alert's timeframe** (daily alert → trading days,
  weekly → weeks). No calendar conversion.
- Ichimoku v1 uses kijun only; cloud-edge convergence (price vs senkou A/B) can be a Tier C row
  later since the spans are plain series.
- No `abs()` in the expression language; the max-gap clause is two comparisons. If that reads
  badly in the preview, add `abs` as a one-operand transform in P0 (cheap).
- Not porting to the viz app in this plan. Its Universal catalog could take `tech.converge_*`
  hit-rate signals later to test whether anticipating a cross beats waiting for it.

---

## 8. Backtest of `bars_to_cross` on the MACD colour flip (2026-11-05)

Script + full tables: `research/converge-bars-to-cross/` (`main.go`, `results.md`). Universe: 403
global daily series from the viz Yahoo cache (mostly US, 2010→2026, adjusted closes, 1.5M bars).
The rule has no fitted parameters, so there is no in-sample/out-of-sample split to worry about.
Pair = MACD line vs signal line (12/26/9), i.e. the MACD S/R blue↔orange flip; window n = 3.

| Alert "flip within H bars" (F ≤ H) | fires on | actually flips within H | random bar | converging-only | naive tiny-gap rule, same count | flips that were called in the prior H bars |
|---|---|---|---|---|---|---|
| H = 1 | 5.6% of bars | **62%** | 8% | 15% | 40% | 43% |
| H = 3 | 14% of bars | **64%** | 22% | 37% | 50% | 76% |
| H = 5 | 20% of bars | **68%** | 35% | 52% | 56% | 90% |

Calibration: F is a **lower bound**, not a point estimate. F in 0–1 → median actual 1 bar (62% exact);
F in 2–3 → median actual 4; F in 3–5 → median 5; F > 10 means "not soon" (median 8–9 bars). Misses
are late, not wrong: fewer than 0.5% of converging bars never flip. Direction is symmetric
(orange→blue 65%, blue→orange 63%). Window n = 2/3/5 changes precision by ±1 pt (n = 5 slightly
more precise, less recall); n = 3 stays the default. A faster MACD (5/13/5) flips so often that the
base rate is 42% at H = 3 and the lift collapses to 1.7×; the forecast is most useful on the
standard 12/26/9.

Consequences for the build: keep the definition in §1 unchanged; document F as "at least this
many bars"; in the scanner the value is best used as a **sort key** (most imminent first) with the
horizon as a coarse filter; default horizon 5 keeps 90% recall at 68% precision.

### 8b. Weekly bars and the HARSI colour flip (same run, `results.md`)

**Weekly MACD flip = daily MACD flip.** On weekly bars (310k) every number lands within a point of
the daily table: H = 3 fires on 14% of bars, 65% flip within 3 weeks vs 23% for a random week,
75% of flips called in the prior 3 weeks. The rule is scale-free, as expected; hourly is untested
(no intraday history on hand) but there is no mechanism that would make it differ.

**HARSI green/red flip: the forecast adds almost nothing.** HARSI candles flip every ~3 bars, so a
random daily bar already has a 61% chance of flipping within 3 bars and 81% within 5. The forecast
reaches 74% at H = 3 (lift 1.2×) and the naive "candle body is tiny" rule gets 71% — a 2-point edge.
Recall is poor (34% at H = 3) because most HARSI flips arrive with no multi-bar convergence first.
Weekly is identical. Calibration collapses: whatever F says, the median actual is 2 bars.
Heavier smoothing does not rescue it. Smoothing 3 makes flips rarer (random bar flips within 3
bars 47% of the time, not 61%) and the forecast reaches 64% at H = 3 — but the naive tiny-body rule
reaches 66%, i.e. the closure *rate* carries no information beyond the body size. Smoothing 5 is
the same story (60% vs 64% naive). The HA open is itself a lagging average of past closes, so the
body is a momentum quantity that mean-reverts on its own schedule; extrapolating its shrink rate
adds nothing.
The distance clause alone (|candle body| <= X RSI points, `results.md` sweep) is flat: at
smoothing 1 the hit rate within 3 bars only moves from 65% (X = 5, fires on 74% of bars) to 72%
(X = 0.25, fires on 4.5%) against a 61% base — the body size barely discriminates. Smoothing 3 is
the best of a weak set: body <= 1 point fires on 13% of bars, flips within 3 bars 66% vs 47% random
(1.4×), recall 46%. ANDing "body shrinking" lifts precision to ~74–78% but fires on only 1–5% of
bars (recall 5–20%).
Decision: keep `harsi` out of the Tier D presets at every smoothing (the generic Converging
category can still do it for anyone who wants it); do not build a `harsi_open` series for this.

Rule of thumb from both pairs: convergence forecasting pays off when the pair flips rarely
(standard MACD: a random bar flips within 3 bars 22% of the time) and is noise when the pair
flips constantly (fast MACD 42%, HARSI 61%). Expect the same split in Tier B–D: slow pairs like
price vs the 200-day MA, +DI/−DI, and S/R levels should behave like MACD 12/26/9; fast
oscillators vs their levels will behave like HARSI. Backtest each tier with the same script before
wiring its presets.

### 8c. Tier B backtest (line-vs-line and price-vs-line pairs, daily, n = 3)

> **Superseded by §8d.** The naive column below pooled raw gaps across stocks, which handicapped it on
> every price-scale pair, and the ship rule below was loosened after seeing the results.

Script: `research/converge-bars-to-cross/tierb/` (operands computed by the app's own registry
via `expr.ParseOperand`, exactly as the builder emits them). Full tables in
`research/converge-bars-to-cross/results-tier-b.md`. Verdict rule: ship when lift >= 1.5× **and**
the projection beats the naive "gap is tiny" rule (same signal count) by >= 5 points; a pair with
lift >= 2× or a >= 5-point naive edge on the marginal row also ships.

| family | pair | fires on | flips<=3 when fired | random | lift | naive | verdict |
|---|---|---|---|---|---|---|---|
| ichimoku | Tenkan vs Kijun | 9.9% | 48% | 11% | 4.3× | 23% | **ship** |
| supertrend | Close vs active line | 10.7% | 35% | 9% | 4.0× | 22% | **ship** (`supertrend_line` added) |
| sar | Close vs SAR | 13.9% | 62% | 26% | 2.4× | 43% | **ship** |
| ichimoku | Close vs Kijun | 11.2% | 47% | 23% | 2.1× | 43% | ship (2× lift) |
| stochastic | %K vs %D (5,3,3) | 10.3% | 90% | 69% | 1.3× | 68% | ship (+22 pts over naive) |
| fisher | Fisher vs trigger | 10.2% | 72% | 50% | 1.4× | 65% | ship (+7 pts) |
| vortex | VI+ vs VI− | 12.9% | 52% | 25% | 2.1× | 61% | skip — naive beats it |
| obv_macd | line vs signal | 9.6% | 54% | 26% | 2.1× | 57% | skip — naive beats it |
| adx | +DI vs −DI | 12.8% | 45% | 23% | 1.9× | 59% | skip — naive beats it |
| vwap | Close vs VWAP(20) | 12.9% | 51% | 28% | 1.8× | 54% | skip — naive beats it |
| trend_magic | Close vs line | 12.8% | 47% | 30% | 1.6× | 46% | skip — no edge over naive |
| kalman_roc_stoch | KRS vs signal | 10.3% | 32% | 6% | 5.3× | 40% | skip — naive beats it |
| slow_stoch | slow %K vs %D | 11.5% | 79% | 63% | 1.25× | 70% | skip |
| kalman | Close vs Kalman | 9.4% | 73% | 67% | 1.1× | 72% | skip |

Two lessons. (1) For ADX, Vortex, OBV MACD, VWAP and KRS the *distance* between the lines is the
better signal: "lines within X of each other" beats the closure-rate projection, sometimes by a lot
(ADX: 59% vs 23% random). Those families are better served by a plain proximity signal than by a
converging preset; the generic Converging category's max-gap clause only covers price-scale pairs
today — a raw-units max-gap for oscillator pairs is the natural follow-up. (2) The rule of thumb
from §8b holds: rare-flip pairs (TK cross, SuperTrend, SAR) get 2–4× lift; constant-flip pairs
(stochastic, Fisher, Kalman) get little lift, though the fast stochastic is the exception where the
projection still clearly beats proximity.

### 8d. Correction: fair baselines, Tier A re-test, Tier C (2026-11-05)

Script: `research/converge-bars-to-cross/tierb/`; full tables: `results-tiers-abc.md` (same folder as
`results.md`). `results-tier-b.md` is superseded.

**What was wrong.** (1) From the second script onward the "tiny gap" baseline pooled raw gaps across
all stocks, so $0.50 meant the same on a $10 and a $500 stock. Oscillator pairs share a scale, so
only price-scale pairs were handicapped, which is exactly where the §8c ship verdicts landed.
(2) §8c added exceptions to the verdict rule after seeing results. (3) Tier A's MA and level presets
shipped without being backtested. (4) The MACD S/R level pairs need the level-break pulse as the
outcome: levels are deleted when traded through, so the gap almost never changes sign.

**Baselines now.** Gap as % of close for price pairs; gap relative to the ticker's own trailing typical
gap for all pairs; both tuned to the forecast's signal count. The deciding baseline also drops bars
with a cross in the last n bars, because the forecast excludes those by construction and a pure
distance rule otherwise scores on chop. Its threshold is global, a mild in-sample advantage. Verdict
thresholds are unchanged (ship = lift >= 1.5x and +5 points; marginal = 1.3x and +3), no exceptions.

| tier | pair | forecast, flips <= 3 | random | best like-for-like distance rule | edge | verdict |
|---|---|---|---|---|---|---|
| B | Tenkan vs Kijun | 47.7% | 11.2% | 43.1% | +4.7 | marginal |
| A | MACD line vs signal | 64.4% | 22.4% | 61.2% | +3.2 | marginal |
| B | Stochastic %K vs %D | 90.3% | 69.4% | 88.2% | +2.1 | skip |
| B | Fisher vs trigger | 71.9% | 50.1% | 74.6% | -2.7 | skip |
| B | Close vs SAR | 62.2% | 26.3% | 64.9% | -2.7 | skip |
| B | Close vs Kijun | 47.4% | 22.8% | 52.3% | -4.8 | skip |
| B | Close vs SuperTrend line | 34.6% | 8.5% | 39.8% | -5.2 | skip |
| A | Close vs SMA(200) | 36.2% | 8.0% | 42.4% | -6.2 | skip |
| A | Close vs SMA(50) | 41.9% | 17.0% | 48.7% | -6.8 | skip |
| A | Close to MACD S/R resistance (break) | 40.4% | 11.2% | 46.9% | -6.5 | skip |
| A | Close to MACD S/R support (break) | 32.5% | 8.0% | 40.0% | -7.6 | skip |

Tier C, all skip: Bollinger -2.4 / -2.5, Keltner -4.8 / -3.8, percentile band -5.1 / -4.4,
Donchian offset 1 -4.3 / -4.2, auto trendline -7.0 / -6.3, prior 20-bar closing extreme -5.3 / -5.3.
`pivot_sr` is untested: it has no level series and only scores the last 20 bars. No Tier C presets.

**Conclusions.** The signals do fire 2-8x above the random-bar rate, and the precision figures in §8 stand.
What does not stand is that the projection adds information beyond distance: the §8 claim and the §8b
rule of thumb are withdrawn. Adding "gap shrinking" to a distance rule also did not beat the distance
rule alone at equal signal count on price-scale pairs. The better primitive for "approaching" looks
like a gap normalised by the pair's own typical gap, with no recent cross. Tier D is expected to
repeat this and has not been run.

**Separate bug found.** `donchian_upper` / `donchian_lower` include the current bar, so at the default
offset 0 `Close > donchian_upper(...)` cannot be true on clean data: 52 crossings in 1.5M bars. The
Donchian price-vs-channel and breakout signals in `types.ts` used that form. Fixed in §8e.

### 8e. `relative_gap`, preset changes, Donchian fix (2026-11-05)

Script: `research/converge-bars-to-cross/approach/`; tables: `results-relative-gap.md`.

**Signal.** `relative_gap(a, b, n, typical)` is `|gap|` over the pair's own EMA of past `|gap|`
(100 bars), NaN for n bars after a sign change. It is scale-free, so one default works across
pairs and tickers.

**Rule, fixed before the run.** Choose one threshold on even tickers, first half of bars: best median
gain over random among thresholds firing on at least 3% of bars. Score on odd tickers, second half.
Pass at H = 3 needs lift >= 1.5x, +5 points over random, and precision at the shipped forecast's
signal count (`bars_to_cross <= 5`) no worse than the forecast. Result: T = 0.20.

| pair | fires | precision | random | lift | edge vs forecast, same count | result |
|---|---|---|---|---|---|---|
| Close vs SMA(200) | 3.8% | 47.9% | 8.2% | 5.85x | +7.1 | pass |
| Close vs SMA(50) | 4.7% | 58.5% | 16.8% | 3.47x | +7.9 | pass |
| Close vs EMA(20) | 4.4% | 62.8% | 30.3% | 2.07x | +7.1 | pass |
| Close to MACD S/R support (break) | 3.4% | 57.3% | 8.2% | 7.00x | +5.7 | pass |
| Close to MACD S/R resistance (break) | 4.1% | 60.8% | 10.9% | 5.58x | +6.0 | pass |
| Close vs Kijun | 4.1% | 62.7% | 22.7% | 2.76x | +6.1 | pass |
| Close vs SuperTrend line | 3.5% | 55.1% | 8.6% | 6.42x | +4.9 | pass |
| Close vs SAR | 2.6% | 82.1% | 26.2% | 3.14x | +4.2 | pass |
| Fisher vs trigger | 3.1% | 79.7% | 50.3% | 1.58x | +3.5 | pass |
| %K vs %D | 4.5% | 89.3% | 69.5% | 1.28x | -1.9 | fail |
| MACD line vs signal | 5.9% | 74.0% | 22.1% | 3.35x | -0.8 | forecast stays |
| Tenkan vs Kijun | 5.9% | 49.5% | 11.1% | 4.44x | -2.4 | forecast stays |

Precision means the cross or level break follows within 3 bars. It measures proximity, not a trading
edge: nothing here tests returns after the signal. Truncated history is safe: on Close vs SMA(200),
275 loaded bars (scanner) agree with full history on 99.4% of fires, and 520 bars (alerts) on 100%.

**Presets.** Moved to `relative_gap`: MA, MACD S/R approaching support/resistance, Ichimoku approaching
Kijun, SuperTrend, SAR, Fisher. Unchanged on `bars_to_cross`: MACD, MACD S/R flip, Tenkan/Kijun, and
the generic `converging_*` entries, which gain `approaching_*` distance siblings. Removed: Stochastic.
Price approaching a fixed level is untested and unchanged. Saved alerts store their expression string,
and `bars_to_cross` stays in the engine, so existing alerts keep evaluating as saved.

**Donchian.** Price-vs-channel and breakout presets at offset 0 now compare against the prior bar's
channel, `donchian_upper(20, 1)`. Saved alerts keep the old string and stay dead until recreated.
