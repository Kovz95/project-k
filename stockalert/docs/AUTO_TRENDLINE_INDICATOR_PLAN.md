# Plan: Add "Auto Trendline" indicator + conditions (Go evaluator + Next.js builder)

## Context

We want to add a new technical indicator — **Auto Trendline** (ported from the Pine v5 "Auto Trendline MTF [DojiEmoji]" script) — to the alert app, with a new set of alert conditions in the Next.js Add-Alert / Scanner condition builder.

The Pine script is a *drawing* indicator: it finds pivot highs/lows (fractals) and draws two projected trendlines — a **resistance** line through the last two pivot highs and a **support** line through the last two pivot lows — then signals when price crosses them. Our Go evaluator can only return numeric `[]float64` series that conditions compare against, so the port computes the **projected y-value of each trendline as a series** and derives cross/break pulses from it.

**Decisions locked in (from grilling):**
- Layers: **Go (`indicator/` + `expr/`) + Next.js UI**. Python/Streamlit is legacy/undeployed → not touched.
- Conditions: **both value series and pulse signals**.
- Syntax: **keyword params only** → no `expr/parser.go` (`remapPositionalParams`) or `expr/catalog.go` changes.
- Timeframe: **single-timeframe v1** — compute on the alert's evaluation timeframe; ignore the script's `tf`/MTF (`request.security`). Slope uses bar index (evenly spaced) instead of time-ms.
- Pivot length `n` default = **8** (exposed and adjustable in the UI).

Out of scope for v1: MTF/HTF resolution, drawing history (`max_tl`), colors/widths, the cosmetic HH/HL/LH/LL labels (may be added later as pivot-structure conditions).

---

## Indicator math (single-TF port)

Pivot detection: a **pivot high** at bar `j` exists if `high[j]` is the strict-or-equal max of `high[j-n .. j+n]`; confirmed (usable) at bar `j+n`. Pivot low symmetric on `low`. (Mirrors `ta.pivothigh(n,n)` / `ta.pivotlow(n,n)`; the script reads the pivot price/time at `[n+1]`.)

State carried while scanning bars left→right:
- Last two confirmed pivot highs: `(idxUp1, priceUp1)` newest, `(idxUp2, priceUp2)` prior.
- Last two confirmed pivot lows: `(idxDn1, priceDn1)`, `(idxDn2, priceDn2)`.

Projected lines at bar `i` (once two pivots of that type exist, else `NaN`):
- `slopeUp = (priceUp1 - priceUp2) / (idxUp1 - idxUp2)`; `yUp[i] = priceUp1 + slopeUp*(i - idxUp1)` → **resistance**.
- `slopeDn = (priceDn1 - priceDn2) / (idxDn1 - idxDn2)`; `yDn[i] = priceDn1 + slopeDn*(i - idxDn1)` → **support**.

Signals (using `Close`):
- `break_up`: `close` crosses **above** `yUp` (crossover) → 1 on that bar.
- `break_down`: `close` crosses **below** `yDn` (crossunder) → 1.
- `cross_upper` / `cross_lower`: either-direction `ta.cross(close, yUp/yDn)` → 1 (mirrors the script's own `alertcondition`).
- `cross_any`: `cross_upper OR cross_lower` → 1 when close crosses **either** trendline in **either** direction.
- Trendline-change pulses (fire on the bar a pivot is confirmed and a line is redefined):
  - `resistance_changed`: 1 when a new pivot **high** is confirmed (upper line redrawn).
  - `support_changed`: 1 when a new pivot **low** is confirmed (lower line redrawn).
  - `new_line`: `resistance_changed OR support_changed` → 1 when **one or both** lines change (mirrors "New trendline formed").

---

## Go changes (`indicator/` + `expr/`)

**New file `indicator/auto_trendline.go`** — one shared helper + registered `IndicatorFunc`s.
- Helper `computeAutoTrendline(data *OHLCV, n int) (yUp, yDn, newUp, newDn []float64)` does the single left→right pass above (`newUp`/`newDn` = 0/1 flags on the bar each pivot is confirmed). Returns NaN-padded value series the same length as input (per the registry contract — see existing indicators, e.g. `indicator/macd.go`, `indicator/supertrend.go`).
- Read params with existing helpers from `indicator/types.go`: `paramInt(params, "length", 8)`. (Keyword-only; no `source` param — pivots use High/Low, breaks use Close.)
- `IndicatorFunc`s (signature `func(*OHLCV, map[string]interface{}) ([]float64, error)` per `indicator/types.go`):
  - `AutoTrendlineUpper` → `yUp`
  - `AutoTrendlineLower` → `yDn`
  - `AutoTrendlineBreakUp` → crossover(Close, yUp) as 0/1
  - `AutoTrendlineBreakDown` → crossunder(Close, yDn) as 0/1
  - `AutoTrendlineCrossUpper` → either-direction cross of yUp as 0/1
  - `AutoTrendlineCrossLower` → either-direction cross of yDn as 0/1
  - `AutoTrendlineCrossAny` → `crossUpper OR crossLower` as 0/1
  - `AutoTrendlineResistanceChanged` → `newUp` 0/1
  - `AutoTrendlineSupportChanged` → `newDn` 0/1
  - `AutoTrendlineNew` → `newUp OR newDn` 0/1
- Reuse the existing cross helper if one exists in the package (check `indicator/basic.go`/`types.go` for a crossover utility; otherwise inline the `a[i-1]<=b[i-1] && a[i]>b[i]` test, NaN-guarded).

**`indicator/registry.go`** — register the 10 names in `NewDefaultRegistry()`:
```go
r.Register("auto_trendline_upper", AutoTrendlineUpper)
r.Register("auto_trendline_lower", AutoTrendlineLower)
r.Register("auto_trendline_break_up", AutoTrendlineBreakUp)
r.Register("auto_trendline_break_down", AutoTrendlineBreakDown)
r.Register("auto_trendline_cross_upper", AutoTrendlineCrossUpper)
r.Register("auto_trendline_cross_lower", AutoTrendlineCrossLower)
r.Register("auto_trendline_cross_any", AutoTrendlineCrossAny)
r.Register("auto_trendline_resistance_changed", AutoTrendlineResistanceChanged)
r.Register("auto_trendline_support_changed", AutoTrendlineSupportChanged)
r.Register("auto_trendline_new", AutoTrendlineNew)
```

**No changes** to `expr/parser.go` or `expr/catalog.go` (keyword-only syntax; generic `name(key=val)[-1] op value` parsing already handles it).

**New file `indicator/auto_trendline_test.go`** — follow the pattern in `indicator/indicator_test.go`:
- Series length == input length; correct NaN prefix before two pivots exist.
- Construct a synthetic uptrend/downtrend OHLCV and assert `yUp`/`yDn` are finite once pivots form, and that pulse series are strictly 0/1.
- One end-to-end assert via the evaluator: `auto_trendline_break_up(length=8)[-1] == 1` parses and evaluates on a crafted series.

Module note: `go.work` already wires `./indicator` and `./expr`; `expr/go.mod` has `replace stockalert/indicator => ../indicator`, so no cross-module config is needed.

---

## Next.js changes (`apps/ui/web/app/alerts/add/_components/`)

**`types.ts`**
1. Add `"auto_trendline"` to the `ConditionCategory` union.
2. Add a condition-type union:
   ```ts
   export type AutoTrendlineConditionType =
     | "break_resistance" | "break_support"
     | "cross_resistance" | "cross_support" | "cross_any"
     | "above_resistance" | "below_support"
     | "resistance_changed" | "support_changed" | "new_trendline";
   ```
3. Add params to `ConditionParams`: `autoTrendlineLength?: number;`
4. Add a `case "auto_trendline":` block in `conditionEntryToExpressionRaw()` emitting (with `length = params.autoTrendlineLength ?? 8`):
   - `break_resistance` → `auto_trendline_break_up(length=${length})[-1] == 1`
   - `break_support` → `auto_trendline_break_down(length=${length})[-1] == 1`
   - `cross_resistance` → `auto_trendline_cross_upper(length=${length})[-1] == 1`
   - `cross_support` → `auto_trendline_cross_lower(length=${length})[-1] == 1`
   - `cross_any` → `auto_trendline_cross_any(length=${length})[-1] == 1`
   - `above_resistance` → `Close[-1] > auto_trendline_upper(length=${length})[-1]`
   - `below_support` → `Close[-1] < auto_trendline_lower(length=${length})[-1]`
   - `resistance_changed` → `auto_trendline_resistance_changed(length=${length})[-1] == 1`
   - `support_changed` → `auto_trendline_support_changed(length=${length})[-1] == 1`
   - `new_trendline` → `auto_trendline_new(length=${length})[-1] == 1`
5. Add `"auto_trendline"` to the `presetCategories` array in `conditionEntryLabel()`.

**`ConditionBuilder.tsx`**
1. Add the 10 entries to the `ALL_CONDITIONS` search index (category `"auto_trendline"`, `categoryLabel: "Auto Trendline"`, one per type with readable labels, e.g. "Close breaks above resistance", "Close crosses either trendline", "Resistance line changed").
2. Add an `if (category === "auto_trendline")` block in `resolveParamsForAdd()` defaulting `autoTrendlineLength ?? 8`.
3. Add a JSX param block (rendered when `category === "auto_trendline"`): a single number `Input` for **Pivot length** (min 2, default 8), following the existing number-input pattern (e.g. RSI period / Donchian length).

**`IndicatorGuide.tsx`** (optional, static help): add a `<details>` section "Auto Trendline" listing the example expressions above and a one-line explanation of resistance/support lines.

---

## Condition reference (UI label → emitted expression)

| UI label | Type | Expression |
|----------|------|------------|
| Close breaks above resistance | `break_resistance` | `auto_trendline_break_up(length=8)[-1] == 1` |
| Close breaks below support | `break_support` | `auto_trendline_break_down(length=8)[-1] == 1` |
| Close crosses resistance (either way) | `cross_resistance` | `auto_trendline_cross_upper(length=8)[-1] == 1` |
| Close crosses support (either way) | `cross_support` | `auto_trendline_cross_lower(length=8)[-1] == 1` |
| Close crosses either trendline | `cross_any` | `auto_trendline_cross_any(length=8)[-1] == 1` |
| Price above resistance line | `above_resistance` | `Close[-1] > auto_trendline_upper(length=8)[-1]` |
| Price below support line | `below_support` | `Close[-1] < auto_trendline_lower(length=8)[-1]` |
| Resistance line changed | `resistance_changed` | `auto_trendline_resistance_changed(length=8)[-1] == 1` |
| Support line changed | `support_changed` | `auto_trendline_support_changed(length=8)[-1] == 1` |
| Any trendline changed | `new_trendline` | `auto_trendline_new(length=8)[-1] == 1` |

---

## Verification

1. **Go unit tests:** `go test ./indicator/... ./expr/...` — new test file passes; build is green.
2. **Build the UI:** `cd apps/ui/web && npm run build` (or `tsc --noEmit`) — type-checks with the new union members and params.
3. **End-to-end (Scanner):** In the Next.js app, add an "Auto Trendline" condition (e.g. "Close breaks above resistance", length 8), confirm the generated condition string is `auto_trendline_break_up(length=8)[-1] == 1`, and run a Scanner scan to confirm the Go `price_service` evaluates it without error and returns plausible matches.
4. **End-to-end (Add Alert):** Save an alert with an Auto Trendline condition; verify it persists and is picked up by the scheduler worker (`indicator.NewDefaultRegistry()` path) without "unknown indicator" errors.
5. **Sanity vs Pine:** Spot-check on one ticker that `auto_trendline_upper`/`_lower` values and a break event line up with where the TradingView script draws/breaks its lines (allowing for the single-TF simplification).

---

## Open item (non-blocking)
- Pivot length default assumed **8**; change if the original script used a different `input.int` default (that line wasn't in the pasted fragments).
