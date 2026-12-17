# Indicators: the same number everywhere (the rest)

Plan, 2026-12-17. It follows the audit of 2026-12-17 (§2). It builds on three other plans and doesn't repeat them:
- `indicator-set-parity-plan.md` (done);
- `indicator-gaps-plan.md` (steps 4–7 open);
- `one-price-source-plan.md` (steps 5–8 open).

§5 orders their open steps with this plan's own.

## 1. Goal

**The goal:**
- Every indicator gives the same number on the same bar wherever viz or the alert app shows it.
- Every indicator on one side is on the other, or its entry says why it can't be.

**What stands in the way:**
1. **viz's own copies.** viz's research pages keep their own copies of the common indicators. Most agree with Charts
   today, but nothing holds them to it.
2. **Untested edge cases.** No test covers flat stretches, missing bars, zero volume or short histories, and the two
   sides already disagree on one of them.
3. **Alert-only indicators on Charts.** Charts offers the 38 alert-only indicators only behind a typed expression,
   and the 8 volume-based ones not at all on prod.
4. **Prices and the 12 Charts-only tools.** These are planned already (§3.4).

There stay two libraries, the Go engine and Charts' TypeScript, locked by tests (decided 2026-12-17,
`one-price-source-plan.md` §6). Inside viz there is one: Charts'.

## 2. Where things stand (the audit, 2026-12-17)

### 2.1 Nothing was left out

- **Alert engine:** 184 registered functions at the merge (`060b9129^`, 2026-12-04), 206 now, none removed. Every
  function of the old Python app (`stockalert/src/utils/indicators.py`, deleted in `5e55e6e0`) is still there;
  `ICHIMOKU` became its `ichimoku_*` parts.
- **Charts:** 63 indicator keys on 2026-12-04, 68 now, none removed. Its toggles went from 44 to 45, and the 12
  moving-average types are unchanged.
- **Add Alert:**
  - 421 conditions in the Next app, 456 now.
  - The 21 that went are the "… Value" picks, removed on purpose by parity step 2 (PR #30): a condition must
    compare, never return a bare value.
  - Each of their 17 indicators keeps other conditions.
- **Guards:** a new indicator on either side fails CI until the list names it (`indicator_catalog_test.go`,
  `indicator-catalog.test.ts`).

### 2.2 Charts and the engine

`shared/indicatorCatalog.json` has 122 entries:

| Status | Entries | What it means |
|---|---|---|
| `same` | 69 | Proven by computing 176 expressions both ways (`indicator_parity.json`). Every test passes. |
| engine-only | 38 | Charts draws them only through the Alert indicator (§2.4). |
| `never` | 12 | Charts-only tools that can't be alerted on yet (§3.4). |
| building-block | 2 | Engine transforms: nothing to chart. |
| `bridge` | 1 | The Alert indicator itself. |

**Untested edge cases.** The fixtures' price series always move (`indicator-parity.test.ts` says so), so no test
covers:
- a flat stretch;
- a missing bar inside a window;
- zero volume;
- a history shorter than an indicator's warm-up.

One check already shows a gap: RSI(14) over 14 flat bars is 100 on Charts (TradingView's convention) and no value in
the engine.

The engine is one source: Breadth's averages call the registry (`indicator/breadth`).

### 2.3 viz's own copies

The audit ran about 50 copies in 20 files against Charts' own functions on one 800-bar series with highs, lows and
volume. Charts' own functions are `lib/indicators`, `lib/candleIndicators` and `lib/maEngine`: what the parity
fixture holds to the engine.

**Equal on every bar:**
- every RSI (`lib/rsi.ts` is the shared one, which eight files call), though two read a flat window their own way
  (below);
- every SMA, every Bollinger %B and HMA;
- KAMA, CCI, ADX/DMI, fast Stochastic;
- MTF Setups, which calls Charts' functions directly.

**Different:**

| Copy | Used by | Difference | Plan |
|---|---|---|---|
| Evaluator panel ATR(14) / price | 10 optimizer pages | A plain average of 14 true ranges, about 14% off Charts' ATR on every bar | **Fixed: PR #81** |
| Evaluator panel MACD histogram | 10 optimizer pages | Skipped bars 12–25 of the fast EMA: off early, then equal | **Fixed: PR #81** |
| `pairRank.ts` `ema` (MACD judge) | Pair Rank, Daily Ranks, Direction Ranks | Seeded with the first bar, not the SMA: off early only | Choice R |
| `pairRank.ts` `rsiLast` | the same | A flat window reads 50 | Choice R |
| `tva.ts` `ema` | TVA optimizer, Evaluator | Seeded with the first bar: its first ~15 bars | Choice T |
| `comboSweep.ts` `computeRSI14` | Combo optimizer | A flat start reads 50 (Charts: 100) | Step 1 |
| `oscillatorMath.ts` stochastic | Oscillators | Charts' Slow Stochastic (14,3,3) exactly, labelled "Slow Stoch" | Nothing to do |
| `rangeEngine.ts`, `maSweep.ts` ROC | range engine, MA sweeps | Fractions, not %: ×100 is Charts' exactly | Nothing to do (internal) |
| `similarSetupsAlgorithms.ts` OBV | Similar Setups | Starts at 0, Charts at the first bar's volume: a constant offset | Step 1 |

**Not compared yet:**
- Similar Setups' MFI: no Charts version, so it has to be held to the engine's;
- its Donchian %, Keltner %, Stoch RSI and CMF;
- the Signal Engine analyzer's ATR% percentile.

### 2.4 Alert-only indicators on Charts

Charts' panel has one "Alert indicator", where you type an engine expression (`mfi(14)`). The engine computes it on the
pane's bars, so its numbers are the engine's.

None of the 38 appears in the panel by name. On prod, the 8 that read volume are refused, because Charts' candles carry
no volume there:
- MFI, CMF, A/D, Chaikin Oscillator;
- Klinger, OBV MACD, VWMA, Volume Ratio.

### 2.5 Prices

The same maths gives different numbers on different bars. Charts reads Yahoo and workbook prices; alerts read FMP's from
the alert database.

`one-price-source-plan.md` moves Charts onto the alert database's bars. Its step 4, viz's copy of them, went live on
2026-12-17 and is confirmed:
- 11,995 tickers and 45.5M daily rows;
- 0 differ after the first check.

## 3. Design

### 3.1 One TypeScript library inside viz

- **Call Charts' function.** Each copy calls Charts' function (`lib/indicators`, `lib/rsi`, `lib/maEngine`,
  `lib/candleIndicators`) wherever that gives the same numbers at the same speed.
- **Keep a copy only for speed.** A copy that must stay for speed stays, held to Charts' numbers by a test: a hot loop
  over `Float64Array`s, or a per-bar update inside a sweep. It moves to a `lib/` file and is exported, never kept in a
  component.
- **A refactor that moves nothing.** Every page's outputs before and after are the same to the bit, on the audit's
  series and the edge series (§3.2). Only choices T and R, and the two fixes named in step 1, move a number.
- **Guards:**
  - `scripts/indicator-copies.test.ts`: the audit made permanent. Every copy left is checked against Charts' function
    on the normal and edge series.
  - A source test, as `time-zone.test.ts` does for dates: an RSI, EMA or true-range formula outside the library's
    files fails, apart from a short list with reasons.
  - A copy of an engine-only indicator (Similar Setups' MFI) is held to the engine's numbers by a fixture the Go side
    writes.

### 3.2 Edge cases on both sides

- **New fixture series:**
  - 20 flat bars mid-series;
  - a missing bar inside a window;
  - zero volume;
  - a history shorter than each warm-up;
  - a split-sized jump.
- **Every `same` entry is computed both ways on them,** extending `indicator_parity.json` and `viz_parity.json` (the
  same fixture writers).
- **One convention, both sides (choice E).** Where the sides disagree, both follow the one chosen convention, and
  `ui_conditions.json` is rewritten. A scan lists a name with no value as "couldn't check", as it already does for a
  missing bar.

### 3.3 Alert-only indicators by name on Charts

- **Named in the panel.** Charts' indicator panel lists each engine-only entry under its own name and group (the list's
  `label` and `group`).
- **Drawn by the engine.** Picking one adds an Alert indicator with the entry's default call. A new `call` field in the
  list supplies it where `draw` has none. The numbers are the engine's by construction.
- **Where it's drawn.** It goes on the candles when the list's `priceUnits` names it, otherwise in its own pane.
- **Volume ones.** The 8 volume-based ones say "needs volume: comes with the price switch" until one-price-source step
  5 gives Charts' candles volume.
- **Not in research loops,** because they need the server. A research page that wants one in the browser is choice N2.

### 3.4 What other plans already do

- **The 12 Charts-only tools:** `indicator-gaps-plan.md` §3.2, steps 4–7, with choice K1 already made.
  - Kalman becomes honest on both sides.
  - Major Levels, Bases, HARSI MTF deciles, CUSUM, Fractal and Trendlines v2 readings, Heikin-Ashi and Fibonacci get
    ports.
  - HMM, S/R Levels and Chart Patterns stay `never`, with better reasons.

  Two things are rebased since that plan was written:
  - They read from each name's first stored bar, since 2003, through step 3's `whole` start class, rather than from
    2021-03.
  - There is no "Alert prices" switch: one price source replaced it.
- **Prices:** `one-price-source-plan.md` steps 5–8.

## 4. Choices

| | Question | Options | Recommendation |
|---|---|---|---|
| **E** | A value that doesn't exist (a flat window, a missing bar) | **E1** no value on both sides: Charts leaves a gap, an alert doesn't fire, a scan says "couldn't check" · **E2** TradingView's conventions on both (RSI 100 when flat) · **E3** each side keeps its own, listed in the catalog | **E1.** A stock that hasn't moved for 14 bars has no RSI. Reading 100 would fire "RSI over 70" on a halted name. Charts' lines change only on such stretches. |
| **T** | TVA's EMA | **T1** Charts' EMA, seeded with the SMA (as TradingView's `ta.ema`) · **T2** as is | **T1.** The first ~15 bars of each series move, nothing after. |
| **R** | Pair Rank's scoring: the MACD judge's EMA from the first bar, a flat RSI as 50 | **R1** leave it, documented as part of the scoring recipe · **R2** Charts' EMA with the recipe raised: Daily Ranks and Direction Ranks start new histories | **R1.** The seed fades to under a thousandth by the judge's 95-bar minimum, and the score goes through tanh. R2 resets two histories for a change you couldn't see in a list. A flat RSI of 50 already reads "no value" as neutral, E1's spirit. |
| **N** | The 38 alert-only indicators on Charts | **N1** by name, drawn by the engine · **N2** N1, plus native ports for any a research page asks for · **N3** native ports for all 38 | **N1.** It needs no new maths and can't drift. N3 is parity step 8 in reverse: about a week, and 38 more pairs to lock. |

## 5. Build steps (with E1, T1, R1, N1)

0. **Done 2026-12-17.** The audit, and the Evaluator panel's ATR and MACD (PR #81).
1. **viz's copies** (viz only):
   - §3.1's refactor, file by file;
   - T1, comboSweep's RSI onto `wilderRSI`, and Similar Setups' OBV started as Charts' is;
   - the copies test and the source test;
   - the rest of §2.3's "not compared yet": MFI against a Go-written fixture.

   Check: every page's outputs before and after, the same to the bit apart from the three named changes.
2. **Edge cases** (both sides):
   - the new fixture series;
   - E1 wherever the sides disagree;
   - the fixtures rewritten and both test suites run;
   - Add Alert's conditions rerun (`ui_conditions.json`).

   Check: the live alert count before and after on prod (`server-price-history.yml`'s read-only pattern). Any alert
   whose answer changes is listed for you before merging.
3. **Alert-only indicators by name on Charts** (viz only, N1):
   - the list's `call` field;
   - the panel's items, held by the catalog test;
   - the 8 volume ones marked until step 4.
4. **→ one-price-source step 5** (names outside the workbook). Charts' candles gain volume, and step 3's 8 volume
   indicators turn on.
5. **→ gaps plan step 4** (batch 1: Fractal Trendlines, Heikin-Ashi, Fibonacci). It doesn't depend on prices and can
   move earlier.
6. **→ one-price-source steps 6–7** (workbook names; weekly, monthly and hourly).
7. **→ gaps plan steps 5–6** (start-dependent tools, Trendlines v2, Kalman), checked on the one store.
8. **Close:**
   - one-price-source step 8 and gaps step 7.
   - A prod check, `verify-prod.yml what=indicators`:
     - for a sample of names, it reads the copy's bars;
     - it runs Charts' functions and the engine (`ComputeSeries`) on the same bars for every `same` entry;
     - it compares the last 250 bars and prints counts only.
   - This doc's "as built", and `CLAUDE.md`.

**Rough size:**

| Steps | Size |
|---|---|
| 1 | a day and a half |
| 2 | two days |
| 3 | a day |
| 8's check | half a day |
| one-price-source 5–8 | about nine days, per its plan |
| gaps 4–7 | about five days, per its plan |

## 6. How each step is checked

- **Locally:** the Go gate (every `go.work` module), viz's `tsc`, and the tests named in each step.
- **On PRs:** the PR checks (Go build and test, migrations and database tests).
- **After deploy:**
  - the checker (167/167);
  - the step's own probe;
  - `verify-prod.yml what=prices` and `what=valuation` where the step touches prices.
- **Prod probes** block writes and print counts only.

## 7. Out of scope

- **One library** (Charts calling the Go engine): decided against on 2026-12-17.
- **HMM, S/R Levels and Chart Patterns as alerts:** gaps plan choice K1; they stay `never` with better reasons.
- **Research-only indicators** (TVA, the optimizers' own signals): they are on neither Charts nor alerts. This plan
  holds only their building blocks to Charts'. Adding one to Charts or alerts is its own request.
