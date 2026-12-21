# One indicator library

Plan, 2026-12-17.

**What you asked for.** Your words, 2026-12-17: "1 unified indicator library where it's calculated the same no matter
what", and later the same evening: "everything would feed off of one file, not fifty copies".

**What changes.** Earlier that day we settled on two libraries checked against each other by tests
(`one-price-source-plan.md` §6), because the only one-library option on offer was Charts asking the server for every
number. That is too slow for research that runs indicators thousands of times. This plan replaces that decision: the
alert engine's library also runs in the browser, so there is one.

**What it doesn't change.** The price side, `one-price-source-plan.md` steps 5–8, is unchanged and still needed:
- one library gives the same number on the same bars;
- one price source gives the same bars.

## 1. Goal

**One library computes every indicator, wherever it's read:** the alert engine's (`stockalert/indicator` and the
condition language `stockalert/expr`). It is the same Go code, built twice:
- **natively,** for the alert services, as today;
- **as WebAssembly,** for viz: the browser's main thread, each of its 54 background workers, and viz's own server jobs
  (Daily Ranks, Direction Ranks, nightly screens).

**When it's done:**
- **One copy of the maths.** Charts, every research page and the alert pages hold no indicator maths of their own,
  and a test fails if any comes back.
- **Charts and alerts agree by construction.** Comparing Charts with alerts is comparing the code with itself, so the
  number fixtures that hold the two libraries together today retire.

## 2. Where things stand (2026-12-17)

### 2.1 Nothing was left out

The audit of 2026-12-17:
- **Alert engine:** 206 functions now; none of the 184 at the merge was removed. Every function of the old Python app
  is still there.
- **Charts:** 68 indicator keys now; none of the 63 on 2026-12-04 was removed.
- **Add Alert:** 21 conditions went since the Next app. All are "… Value" picks, removed on purpose (parity step 2,
  PR #30), and each of their indicators keeps other conditions.
- **The list:** `shared/indicatorCatalog.json` names all 122 entries:

| Status | Entries |
|---|---|
| `same` | 69, proven by number fixtures |
| engine-only | 38 |
| `never` | 12 Charts-only tools |
| building-block | 2 |
| `bridge` | 1 |

### 2.2 Three layers of maths today

1. **The engine** (Go). Alerts, the Scanner, Breadth, Signal Performance and condition history all use it: on the
   alert side it is one library already.
2. **Charts' TypeScript.** `lib/indicators.ts`, `maEngine.ts`, `candleIndicators.ts`, `quantIndicators.ts`, and the
   maths inside `indicatorRegistry.ts`, about 5,500 lines. About 100 files import them.
3. **About 50 copies in 20 research files,** left over from rebuilding those pages from the old site's compiled code.
   - **Fixed:** the Evaluator panel's ATR and MACD (PR #81, live 2026-12-17).
   - **Off on early bars:** Pair Rank's scoring EMA and TVA's EMA.
   - **Read a flat window their own way:** Pair Rank's RSI and the Combo optimizer's RSI.
   - **Labelled variants:** the oscillator engine's Slow Stochastic, ROC as a fraction, and one OBV's starting level.
   - Every other copy equals Charts on every bar.

### 2.3 What the fixtures never tested

A flat stretch, a missing bar inside a window, zero volume, or a history shorter than an indicator's warm-up. The
trial (§2.5) found how each side reads a price that stops moving:
- **Charts' TypeScript** reads 100 when the window was flat from the start, and after a move it holds the last
  reading for as long as the price stays frozen.
- **The engine** has no value when the window was flat from the start. After a move it also holds the last reading,
  until the averages fall below TA-Lib's fixed cutoff (10⁻¹⁴, whatever the price): about 200 bars for RSI(7), 400 for
  RSI(14). Then it reads 0.
- **Thirteen engine functions use that cutoff:** RSI, CMO, ADX, DX, ±DI, BOP, KAMA, PPO, StdDev, the Ultimate
  Oscillator, Beta and Correlation.

**This is live in alerts today.** Once a stored price has been frozen for months, its RSI reads 0, and "RSI under 30"
fires on it. Of the trial's 424 names, one had a frozen stretch that long (208 sessions). With one library, one rule
applies everywhere (choice E).

**Fixed in the engine 2026-12-17 (E1, step 2).** A survey read every engine function on a price that moves for 400
bars and then freezes for 600. 46 functions answered with a made-up number:
- TA-Lib's 0: RSI, CMO, ADX, the DIs, the Ultimate Oscillator;
- float noise: a z-score of 0.97, %B 0.73;
- a convention: Donchian position 0.5, percent rank 100, CCI 66.7.

They now have no reading on a bar whose window hasn't moved (`stockalert/indicator/frozen.go`). The other 142 have a
real value there: an average is the price, a change or a deviation is 0, a level or a count holds. A test reads every
function and fails on a new one that answers without being in one list or the other.

Before it shipped, a probe on prod evaluated all 175 alerts both ways on the same bars. The rule changed none of them
today, nor any of the 37,957 past bars it replayed (a year of daily bars, two of weekly, 300 hourly). In the last 400
days of daily bars, 78 of 11,858 tickers had a frozen run of 15 sessions or more (8 of 60 or more, none of 200), and 42
are frozen up to their newest bar. No alert reads them. Charts' TypeScript still holds a frozen window's value until
Charts reads the engine (step 3).

### 2.4 The engine in the browser: first measurements (2026-12-17)

- **It compiles unchanged.** `GOOS=js GOARCH=wasm go build` succeeds; go-talib is pure Go.
- **Download:** the whole registry is 3.8 MB, 1.0 MB gzipped. The condition language compiles too.
- **Speed:** 2,000 names × 2,500 bars in Node (the browser's engine), copying bytes once in and once out per call,
  with no batching yet:

| Indicator | Engine as WebAssembly | Charts' TypeScript |
|---|---|---|
| RSI | 144 ms | 71 ms |
| EMA | 123 ms | 47 ms |
| SMA | 91 ms | 228 ms |

- **Same answers:** RSI matches Charts to 2×10⁻¹⁴.

### 2.5 The trial (2026-12-17): go

**What was run.** Branch `trial/engine-in-browser`, nothing deployed:
- **The engine for viz:** `stockalert/apps/engine_wasm` and `client/src/lib/engine`.
- **The RSI Regime optimizer's sweep,** with its RSI switched to the engine's, as the page runs by default: daily,
  zone signals, a 5% threshold, 48 settings per name.
- **Data:** the 424 names with ten years of prices in viz's local price cache.
- **Where:** headless Chrome 159 through the verify server, and Node.

| What | Today's TypeScript | The engine | Against G1 |
|---|---|---|---|
| The sweep, 424 names, 8 workers (Chrome) | 8.4 s, 8.2 s | 8.0 s, 9.5 s | Pass. The two rounds differ more than the two sides do. On one thread (Node): 73.2 s and 73.1 s. RSI is under 1% of a sweep. |
| Same results | | 423 of 424 identical | The other name has the same best setting and today's signal: its frozen price (§2.3). |
| RSI bar by bar (424 names × 3 settings, 2.9M bars) | | equal to 10⁻⁹ | Except 94 bars of one line, the same frozen price. |
| First load | | 26 ms to fetch and compile, 22 ms to start; 1.06 MB gzipped to download, once | Pass (under 0.5 s more). |
| Later loads | | 17 ms and 2 ms | |
| A worker | | starts in 3–5 ms from the page's compiled module; 3.5 MB, 7.9 MB after a full sweep | Pass (under 64 MB). |
| One indicator on 2,500 bars (Chrome) | median 0.7 ms, 90th percentile 13 ms (Charts' 60) | median 0.5 ms, 90th percentile 4.6 ms (all 253 list expressions) | Pass. |
| Everything on one pane | 336 ms (Charts' 60) | 494 ms (253 expressions) | The 150 ms bar was wrong: Charts takes 336 ms today, and no pane draws 60. G1 now reads "per indicator, no slower than Charts". |
| One call | 0.03 ms (RSI) | 0.13 ms into Go and back; 0.15 ms with RSI | Matters only to code calling an indicator thousands of times per name. Batching halves it; §3.4 rewrites such code anyway. |

**Also found:**
- **Native Go is faster again.** The same 253 expressions take 216 ms natively, so the browser runs at about 2.3×
  native. The slowest are slow natively too (`percentile(252, 50)`: 25 ms native), so faster algorithms would help
  alerts as well.
- **The engine's memory grows to its largest call and never shrinks:** 52 MB after the whole Node run. Step 2 caps it.
- **Two lessons for the test harness, not the engine.** Chrome's request interception held the workers' module
  requests. A sweep's result is 2–3 MB (every signal's forward profile), too much to copy back from a worker
  424 times.

### 2.6 What `what=indicators` found on prod's bars (2026-12-17)

Its first run read 40 names, 5 pairs and 4 weekly sets on prod: 36.7 million readings, Charts' TypeScript against the
engine. Two entries the list calls `same` differed on late bars, both on a **tie**. Real prices are whole cents, so a
low can equal an earlier low to the bit. The parity fixture compared the last 150 bars of two real names, and no tie
landed there.
- **SAR** (94 bars in the last 150 of a series), two rules:
  - a low exactly at the SAR (which sits on an earlier low) reverses an uptrend in the engine (TA-Lib: `low <= sar`),
    but not in Charts (`low < sar`);
  - on a reversal bar that first made a new extreme, the engine puts the new SAR outside that bar, as TradingView does.
    Charts put it at the old extreme, inside the bar.
- **Indicator Response** (27 bars): the engine's Williams %R for a close at the window's low is −99.99…, Charts' is
  −100. The zigzag on %R took that tie the other way.

**Fixed on Charts' side**, as the one library will have it anyway: `computePSAR` and `computeWilliamsR` are
TA-Lib's arithmetic, step for step.
- Charts' SAR dots move only on those bars, onto the bar the alerts reverse on.
- %R moves by one rounding step, which nobody can see.
- No alert changes.

Guards:
- the parity fixture has a cent-priced set (`tickSeries`, 1,200 bars near $3, the last 650 compared), on which the old
  SAR fails the Go test;
- `engine.test.ts` holds both functions to the engine bit for bit.

On prod after the fix, SAR agrees on every bar, and Indicator Response's late differences fell from 27 to 7. What is
left is on RSI inputs:
- Charts' Indicator Response reads a third copy of RSI (`lib/rsi`, centred on 0). Its arithmetic is 1e-14 from TA-Lib's
  (`100 − 100/(1 + gain/loss)` against `100 × gain/(gain + loss)`) on about half the bars.
- The zigzag sometimes sits on that boundary: 7 of 2.7 million readings.
- Making one RSI copy exact wouldn't end it (the centring and the zigzag's own sums round differently). Charts reading
  the engine (step 3) does. Until then `what=indicators` prints it as known, and fails past 20 late bars.

Also seen, not failures:
- KAMA and TEMA differ on early bars only (each side's seed, gone well before a series' last 150);
- 2 Indicator Response bars read only in Charts: an input's frozen window (E1) carried into its zigzag.

## 3. Design

### 3.1 The engine for viz

- **A Go module, `stockalert/apps/engine_wasm`,** in `go.work`. It exposes:
  - **`series`:** one function, its settings and the bars, returning a typed array per output line;
  - **`batch`:** many names or many settings in one call, so a sweep crosses into the engine once, not once per name;
  - **`expression`:** any condition-language expression, which is the Alert indicator computed locally.
- **Its own tests run natively.** The Go gate tests the module as it tests every other one. CI also builds the
  `js/wasm` target.
- **Built from one script.** `npm run build:engine` (viz) builds `engine.wasm` and copies Go's `wasm_exec.js` from the
  same toolchain. `npm run dev` and `npm run build` run it first. The outputs are not committed. viz's CI job installs
  Go 1.24.
- **Loading:**
  - **Browser:** fetched once with streaming compile, then cached by the browser. The compiled module is handed to
    each worker, so nothing is fetched twice.
  - **Charts:** Charts waits for it before computing (`engineReady()`).
  - **Node** (viz's server jobs and the tests): read from disk.
- **`client/src/lib/engine/`** is the only door into it. Every other file asks it.

### 3.2 Charts on the engine

- **Every indicator is the engine's function.** Each Charts indicator becomes the engine function the list's `draw`
  already maps to it: settings by engine position and keyword, and Charts' lines by output. So Charts' 69 `same` keys,
  its 12 moving-average types, and the HARSI and TD tools all read engine numbers.
- **What Charts already does keeps working:**
  - indicator-on-indicator (the engine nests expressions);
  - Input choices (the engine's `input`);
  - several copies of one indicator;
  - ratio candles;
  - hourly.
- **The Alert indicator computes in the browser,** with no server round trip. The 38 alert-only indicators appear in
  Charts' panel under their own names, ordinary indicators like the rest. Research pages can use them too.
- **The volume-based ones need volume,** which Charts' candles get from one-price-source step 5.

### 3.3 Charts-only tools

- **Number-per-bar indicators move into Go:**
  - Kalman Trend, made honest (gaps plan K1), and HARSI MTF deciles;
  - CUSUM, and the Heikin-Ashi candle values.
- **Tools that become alertable move their detection into Go,** and Charts draws from the engine's output: Major
  Levels, Bases, Fractal Trendlines, Trendlines v2, Fibonacci. In the gaps plan, their readings were going to be
  ported beside the TypeScript, which would make two copies again.
- **Tools that stay `never` stay TypeScript,** because nothing else computes them, so there's still only one copy:
  HMM, S/R Levels, Chart Patterns. Any indicator value they need comes from the engine.

### 3.4 Research pages

- **Every research page asks `lib/engine`,** and the 50 copies go.
- **Their own logic stays TypeScript:** signals, sweeps, scoring, forward returns, statistics.
- **Research-only indicators move into Go,** under choice L1: TVA, Similar Setups' features, HARSI's deciles and its
  Heikin-Ashi candles, MA Slope's full series and the Trend Template's grading (step 4 part 2). The EWO variant, Stoch
  RSI, Donchian position and the Keltner channel were the engine's already: the pages read them through the door.
- **A sweep that computes per bar** (an indicator recomputed on a growing window) is rewritten to compute the series
  once and read it bar by bar, as the Evaluator panel now does.

### 3.5 How we know it's one

- **A source test fails on indicator maths outside the engine's door:** an RSI, EMA, true-range or moving-average
  formula, or an import of the retired files. Its short allow-list names the three `never` tools.
- **The parity fixtures retire.** `indicator_parity.json`, `viz_parity.json` and the TypeScript sides of the fixtures
  have nothing left to compare. The Go tests keep the numbers.
- **The list stays as the names list:** names, groups, `draw`. A test checks that every Charts item resolves to an
  engine call or is one of the three tools.
- **Before Charts switches:** the TypeScript and the engine compute every list entry on every name's real bars side by
  side (`what=indicators`). Every difference is listed for you before the TypeScript is deleted. Only choice E's edge
  cases are expected. The first run found two more, ties on cent prices, fixed in Charts (§2.6).

## 4. Choices

**Decided 2026-12-17: L1, E1, R1 and G1** (you: "yes", after the trial).

| | Question | Options | Recommendation |
|---|---|---|---|
| **L** | How far "one library" goes | **L1** every indicator, research-only ones included; logic stays TypeScript · **L2** only what Charts and alerts show; research-only indicators stay TypeScript, built on engine calls | **L1.** "One file" means a TVA or a Stoch RSI isn't computed somewhere else. |
| **E** | A reading that doesn't exist (a window where the price hasn't moved, a missing bar) | **E1** no value, everywhere: the engine is changed so a frozen window has no reading, in the 13 functions with TA-Lib's cutoff (§2.3) and the rest. Charts leaves a gap, and an alert doesn't fire. · **E2** TradingView's rules, changed once in Go: RSI 100 when flat, the last reading held | **E1.** A stock that hasn't moved for 14 bars has no RSI. 100 would fire "RSI over 70" on a halted name, and today's engine fires "RSI under 30" on one frozen for months. It changes live alerts, so it ships on its own in step 2, with the names it changes listed first. |
| **R** | Pair Rank's scoring (its EMA from the first bar, a flat RSI read as 50) | **R1** the engine's, with the recipe raised: Daily Ranks and Direction Ranks start new histories, old lists kept · **R2** keep its own as a listed exception | **R1, now.** Both histories are a week old (since 12-10 and 12-11), so restarting costs little. Later it costs more, and R2 leaves a second copy. |
| **G** | The go/no-go bar after the trial (step 1) | **G1** no research page over 25% slower end to end; each Charts indicator no more than 1 ms slower per draw on 2,500 bars (was "no slower than today's", until step 3 measured it, below; and before that every indicator on a pane under 150 ms, which Charts misses today, §2.5); first load under 0.5 s more; under 64 MB per worker · **G2** a bar you set | **G1.** The trial passed it: go (§2.5). Each later step is held to it too. **Restated 2026-12-17** (you chose "within 1 ms; fix slow ones"): Go's WebAssembly pays about 0.1–0.3 ms a call and runs a plain loop several times slower than V8 runs the same TypeScript, so a light indicator can't be "no slower"; the slow window statistics were made faster in Go first (§5 step 3). |

## 5. Build steps (with L1, E1, R1, G1)

1. **The trial: done 2026-12-17, go** (§2.5).
2. **The bridge for real** (**done 2026-12-17**, PRs #83 and #84):
   - the module and its tests (`scripts/engine.test.ts` holds the WebAssembly build to the parity fixture);
   - the build in CI and in development (`build-engine.mjs`, npm's `predev` and `prebuild`);
   - loading in the browser, in workers and in Node (`lib/engine/browser.ts`, `server/engine.ts`);
   - `batch`, of closes or of bars, sent in parts;
   - the engine's memory capped (40 MB of heap a thread);
   - `what=indicators`, comparing the TypeScript with the engine on prod's bars (its first run found SAR and
     Williams %R taking a tie differently: Charts fixed, §2.6);
   - E1 in Go, on its own: a frozen window has no reading, with the alerts it changes listed before it ships
     (**done 2026-12-17**: it changes none, §2.3);
   - the trial's switch on the RSI Regime sweep removed.

   Nothing switches yet.
3. **Charts onto the engine:** §3.2. This is the biggest step, about a week, in three parts.
   - **Checks before it switches:** `what=indicators` lists every difference, which should be E's only.
   - **Checks after:** the checker, a Charts probe and `what=indicators`.

   **Part 1, Charts' plain lines (live 2026-12-17, PR #86):**
   - **The door:** `client/src/lib/engine/charts.ts` has the same function names and shapes as Charts' TypeScript.
     Each gives the engine's line when the engine is on in that thread, and the TypeScript's when it isn't.
     - It covers every moving-average type, RSI, MACD, ROC, both Stochastics, ADX, CCI, Williams %R, ATR, Bollinger
       (bands, %B, width), Keltner, Donchian, Vortex, Choppiness, VHF, % from MA and TD DeMarker, REI and TDST.
     - Also the statistics: z-scores, percentile ranks, robust and winsorized z-scores, min-max, IQR position,
       percentile dispersion, skew, kurtosis, entropy, persistence, rank ROC, regression slope and R², residual,
       Hurst, half-life, autocorrelation and fractional difference.
     - Also OBV, VWAP, realized volatility and drawdown.
   - **Who uses it:** ChartPane, the pairs MiniChart, the indicator registry and the band indicators import from it, and
     a source test fails on the old imports.
   - **Where it is on:** only in the browser's main thread (`main.tsx` → `chartsBoot.ts`). The first render waits for
     it at most 0.5 s, and a chart drawn before it arrives draws again (`chartsRev.ts`). Viz's server jobs and workers,
     Daily Ranks' among them, keep the TypeScript until step 4 raises Pair Rank's recipe (R1).
   - **The comparison:** 180 calls (`scripts/charts-engine-cases.ts`), on the parity fixture's six series in
     `engine-charts.test` and on prod's bars in `what=indicators`. 150 are the same to 1e-9 on every bar. The rest
     differ only in ways listed with why:
     - warm-ups: TA-Lib's Stochastic gives %K from the bar %D starts on;
     - E1;
     - the seeds of DEMA, TEMA, KAMA, MACD and ADX, which TA-Lib seeds differently and which converge. On prod's
       shorter histories (450+ bars) DEMA and TEMA 50 still show it in the last bars, fading: at most 6e-5 there and
       4e-7 on the last bar. The check allows a seed's difference of at most 1e-2 in the last 150 bars when the last
       bar's is a tenth of that or less;
     - % from MA on T3: the engine's T3 reads (H+L+2C)/4, as Charts' own T3 line on candles does;
     - % from MA on SLSMA: the engine read p − 1 bars sooner; fixed in Go in part 2 (batch A).
   - **G1 in Chrome:** the 180 calls on 2,500 bars took 98 ms on the engine against 122 ms in TypeScript, warm. None
     was more than 0.8 ms slower, and the heavy statistics were much faster (percentile dispersion 14.3 → 0.5 ms, IQR
     position 11.8 → 0.5, robust z-score 26.5 → 8.7).
     - Getting there, the engine's window functions were made faster in Go with the same numbers, bit for bit.
       `stockalert/indicator/window.go` adds sorted windows, sliding highs and lows, and sums unrolled in their old
       order; `window_test.go` holds 26 functions to their old selves (named `fast_windows_test.go` until batch A: Go read
       that as Windows-only, so CI never ran it). Alerts and the Scanner get the speed too.
     - The door copies bars into the engine without decoding them.
     - The engine starts in about 70 ms on a local page, after one warm-up reading.
   - **Checked on prod (2026-12-17):**
     - `what=indicators`: the 180 calls on prod's 40 names, 5 pairs and 4 weekly series; 147 the same on every bar,
       the rest listed.
     - The checker: 167/167.
     - A Charts probe, with the engine and with its file blocked:
       - the engine was on in about 0.3 s, and the first render came a median 0.32 s later than without it;
       - 14 indicators drew the same lines both ways, to 1e-9 on the last 150 bars;
       - nothing was written.
     - Right after the deploy, with the box restarting its jobs, the 1 MB file took up to 11 s to arrive. Pages were
       slow either way then, and Charts draws with its TypeScript until the engine comes.
   - **Part 2:** the drawings with more than plain lines: Supertrend, SAR, Aroon, Ichimoku, TTM Squeeze, percentile
     bands, TD Sequential and Combo, MACD S/R, MA slope, both HARSIs, Indicator Response, the Trend Template, and the
     MiniChart's own VWAP and OBV. In Go first: Aroon up and down, SAR's trend, autocorrelation of a line's level, and
     the SLSMA warm-up. Three batches: A (below), B (TD Sequential and Combo, MACD S/R, MA slope), C (both HARSIs,
     Indicator Response, the Trend Template).

     **Batch A (live 2026-12-17, PR #87):**
     - **In Go** (`stockalert/indicator/charts_draw.go`, tests in `charts_draw_test.go`):
       - `aroon_up` and `aroon_down`, Charts' arithmetic, 100·(period − bars ago)/period, the latest extreme on a tie;
       - `sar_trend`, the side of TA-Lib's SAR (+1 under the price), step for step with `sar`;
       - `autocorr(source='level')`, the autocorrelation of a line's own values;
       - `anchored_vwap`, the volume-weighted average from the first bar: with a volume of 1 a bar, a line's running
         average, which is the MiniChart's VWAP;
       - `ma_distance_pct` on SLSMA starts where `slsma` does.
     - **Supertrend's warm-up (Go):** TA-Lib's ATR gives 0 before bar `period`, so the bands were the bar's midpoint
       there and the trend could flip on them, carrying a different side into the first real bars. The bands and the
       trend now have no reading before the first ATR, and the trend starts up there, as Charts' does. On 18,000 made-up
       series (six settings, cent prices and frozen days) the old and new sides agree on every bar from bar 263 at the
       latest; alerts read Supertrend on every stored bar, years of them, so live readings don't change.
     - **The door** gains `computeAroon`, `computeSupertrend` and `computePSAR` (each point with its side),
       `computeIchimoku`, `computeTTMSqueeze`, `computePercentRankBands`, `rollingAutocorrOfSeries`, and the
       MiniChart's `computeOBV` and `computeVWAP`. The registry, ChartPane, the MiniChart and the band indicators take
       them from it.
       - Percentile bands smooth as Charts' code did, over the line's own points, with the engine's moving averages
         (`ema(n)` on a line is seeded with an SMA, as Charts' was). The rescale to 0–100 is arithmetic on the engine's
         window low and high (`percentile` at 0 and 100).
     - **The comparison:** 207 calls. 173 are the same on every bar of the fixture's series; the new differences, each
       listed with why:
       - ties in a percent rank of a smoothed source: a moving average of cent prices can equal another exactly in one
         arithmetic and not in the other, so the count is one apart there (the bands themselves are the same);
       - RMA smoothing is the engine's `rma`, which starts at the first value (Charts' at the first values' SMA), so
         the bands start sooner and the start fades;
       - HMA smoothing of length 7, 8, 13–15…: quantIndicators' copy rounded √n to nearest, where Charts' own HMA and
         the engine's round it down (the copy missed the 2026-12-15 fix);
       - the MiniChart's OBV starts at the first bar's volume, as Charts' own OBV and TA-Lib's do, not at 0: the line
         is the same, one higher.
     - **G1 in Chrome:** the 207 calls on 2,500 bars; none more than 0.6 ms slower warm.
     - **Checked on prod (2026-12-17):**
       - `what=indicators`, before and after: 207 calls, 171 the same on every bar of prod's series, the rest listed;
       - the checker: 167/167 (a run straight after the deploy read the Dashboard's signal verdicts while
         price_service's signal report was still loading after its restart: 166/167, then 167/167);
       - a Charts probe, with the engine and with its file blocked: the 7 indicators drew 28 lines both ways, each
         titled line the same to 1e-9 on the last 150 bars; the first render 0.36 s later with the engine; nothing
         written.

     **Batch B (live 2026-12-18, PR #88):**
     - **Records, a second kind of answer.** MACD S/R draws a book of levels, each with the bar it is anchored to, the
       bar it starts on and the bar it ends on, which a value a bar can't carry. Go's `indicator.Records`
       (`indicator/records.go`) gives rows of numbers per call: `macd_sr_levels` writes one row per level (price,
       side, anchor, created, end, why it ended: standing, broken or pushed out by the cap). The door's
       `engineRecords(expr, bars, extra?)` reads them; `vizEngineRecords` is the browser's. A record function isn't in
       the registry: a row names bars after the one it is read on, which no alert may read.
     - **MACD S/R in Go** (`indicator/macd_sr.go`): its series and the book are one piece of code. Levels are seeded at
       each MACD cross (a resistance at the window's highest high on a cross down, a support at its lowest low on a
       cross up), on the chart's bars or on a higher timeframe's (the period of each chart bar is the record's
       `extra`), capped oldest first, and removed by the rule Charts calls "Removed by": `break_rule='wick'` (the
       default, as before) or `'close'`, new. The old and new series agree on 6,000 random series (336,126 levels),
       except where every high in a window was missing: the old book set a level at −∞ there, the new sets none.
       Tests: `macd_sr_levels_test.go`.
     - **MA Slope's warm-up (Go):** the engine's average for the slope read go-talib's zeros on its warm-up for every
       type but SMA and EMA (`maByTypeEngine`, `ma_slope_engine.go`), so the slope jumped from 0 to the price where the
       warm-up ends. Charts' has no reading there. Now neither has. FRAMA, refused before, is read from the bars' highs
       and lows. On 4,000 random series the lines agree wherever the old one had a reading; a turn or bend can still
       move, as far as the last bar (10 of about 1,700 DEMA, HMA and TEMA runs), because an early false turn changes
       the ones after it. A prod count (counts only) found no saved alert, Scanner preset, template or nightly screen
       reading `ma_slope_curve_*`.
     - **The door** gains `computeTDSequential` (the engine's `td_setup`, `td_perfection`, `td_countdown` and
       `td_combo`), `computeMacdSr`, `computeMacdSrHtf`, `computeMacdSrMtf`, `macdCrosses` and `computeMaSlope`. The
       registry takes them from it.
     - **The list:** MA Slope's type now also hands WMA, HMA, FRAMA, T3, ALMA, LSMA and SLSMA to Charts' MA Slope (each
       in the parity fixture), so Add Alert's WMA and HMA slopes open in Charts as Charts' own indicator. MACD S/R's
       `break_rule` is Charts' "Removed by".
     - **The comparison:** 249 calls, 205 the same on every bar of the fixture's series. The new differences:
       - TD Sequential's first count: Charts starts a setup on the first bar it can compare with four bars back, the
         engine only after a price flip, so the first 2 to 6 marks of a history are Charts' only;
       - MA Slope on DEMA, TEMA and KAMA: the seeds, as for their lines.
     - **G1 in Chrome:** the 249 calls on 2,500 bars took 316 ms on the engine against 317 ms in TypeScript, warm; none
       was more than 0.8 ms slower. Measured 61 or 201 times each, no batch B call was more than 0.6 ms slower. MA Slope asks the engine
       without curvature's events (`detect_curvature=False`), as Charts' TypeScript did: the slope doesn't read them,
       and they took about half its time.
     - **Checked on prod (2026-12-18):**
       - `what=indicators`, before and after: 249 calls, 201 the same on every bar of prod's series, the rest listed;
       - the checker: 167/167;
       - a Charts probe, with the engine and with its file blocked: TD Sequential, TD Combo, MACD S/R (with weekly and
         monthly levels, removed by a close), its oscillator and MA Slope on HMA drew 41 lines both ways; the 33 titled
         ones the same to 1e-9 on their last 150 bars, the 8 untitled (level segments, TD's carriers) the same set
         point for point. TD's marks aren't readable from the page; `what=indicators` compares them on prod's bars. The
         engine was on in about 0.26 s, the first render came 0.3 s later than without it, and nothing was written.

     **Batch C (live 2026-12-18, PR #89):** every indicator Charts draws is now the engine's, but HARSI MTF's deciles, which are
     research (`harsiDeciles`, L1) and stay TypeScript until step 4.
     - **In Go:**
       - Charts' HARSI's "Simple" RSI: `harsi_charts_rsi(..., rsi_type='simple')`, the last `timeperiod` changes of the
         Heikin-Ashi close averaged (`rsi_type='wilder'`, the default, is as before);
       - its %K and %D: `harsi_charts_k(stoch_length, smooth_k, candle_smoothing)` and `harsi_charts_d(..., smooth_d)`
         (`harsi_charts.go`), the Stochastic of the Heikin-Ashi candles centred on 0, EMA-smoothed as Charts smooths
         them;
       - the alert version's candle: `harsi_open`, `harsi_high` and `harsi_low` beside `harsi_close`
         (`advanced.go`), with no reading in the RSI's warm-up, where Charts draws none;
       - Indicator Response's past legs, a record function (`ind_response_legs`, `response_analog.go`): the leg in
         progress at one bar (`at=`) and each analog, from `ResponseAnalogDetailAt`, which price_service's Response
         Legs already read. A record function's nested input (here the indicator the legs are read on) is now computed
         as the series path computes it (`Engine.Records`), so the legs at a bar are `ind_response_pctile`'s there;
       - the Trend Template's 52-week low and high read the engine's sliding windows, the same numbers faster.

       Each new function has a start rule, a frozen-price rule and parity cases (21 new, all `same`), and the parser reads
       their positions.
     - **The door** gains `harsiCompute`, `harsiAlert` (from the bars `harsiAlertStarts` names, so each line starts
       where the TypeScript's does), `responseAnalogLine` (each of Indicator Response's lines, from its own engine
       function), `responseAnalogDetailOnBars` and `trendTemplateHistory`. The registry takes them from it.
     - **The list:** HARSI's RSI setting is `rsi_type`, and its %K and %D are drawn from the new functions; Indicator
       Response's Input "HARSI %K" (2) hands to Charts' HARSI, and "HARSI RSI" (1) does only on its Wilder RSI.
     - **The comparison:** 285 calls, 236 the same on every bar of the fixture's series. Indicator Response's
       differences are proved, series by series, to be its input's (`FROM_INPUT` in `scripts/charts-engine-cases.ts`):
       - The engine's input differs from Charts' only where it has no reading (warm-up, E1) or by under 1e-9.
       - Charts' own TypeScript, given the engine's input, draws exactly the engine's lines.

       A zigzag isn't continuous in its input, so those small differences can move its pivots:
       - **Ties.** A flat close leaves Wilder's RSI unchanged, exactly in one arithmetic and a last bit apart in the
         other, so a leg's start or end moves a bar.
       - **Missing readings.** The Slow Stochastic's two later warm-up bars, and E1 on a frozen price, change the legs
         after them, and the analogs that count those legs for `history` bars.

       The first rules for these, "only early bars differ", held on the fixture but not on prod's bars (step 3's
       `what=indicators` before merging found ties in the last 150 bars and one past legs' reading on the last bar). A
       test holds the proof to failing on one wrong reading.
     - **G1 in Chrome:** the 285 calls on 2,500 bars took 727 ms on the engine against 739 ms in TypeScript, warm; none
       was more than 0.7 ms slower. Batch C's 36 took 392 ms against 400. One Indicator Response draw (one line, each
       input and Plot, 61 runs interleaved) was at most 0.4 ms slower. In the page, all 285 run both ways: 236
       identical, 49 explained, none unexplained.
     - **Checked on prod (2026-12-18):**
       - `what=indicators`, before and after: 285 calls, 232 the same on every bar of prod's series, the rest listed
         (Indicator Response's proved to be its input's on every series);
       - the checker: 167/167;
       - a Charts probe, with the engine and with its file blocked, on a name with 4,266 daily bars: HARSI (Simple RSI,
         smoothed candles), HARSI (alert version), Indicator Response on HARSI %K, its past legs 120 bars ago and the
         Trend Template drew 46 lines both ways. The 19 titled lines and the three candle series were the same to 1e-9
         on their last 150 bars. 26 of the 27 untitled lines (leg paths, carriers) were the same point for point. The
         27th was a past leg's path whose start was one bar later at the same price and whose end was the same bar: the
         tie at a flat close. The engine was on in about 0.3 s, the first render came 0.28–0.32 s later than without
         it, and nothing was written.
   - **Part 3:** the Alert indicator computed in the browser, and the 39 alert-only indicators in Charts' panel (38 when
     this plan was written; batch A added `anchored_vwap`).
     - **3a, the Alert indicator in the browser:**
       - What `PriceService.ComputeSeries` did per expression is now Go's `expr.ComputeLine` (`stockalert/expr/line.go`),
         moved out of price_service unchanged: its refusals, and its check that a line doesn't read what the bars lack.
         The server and the browser run that one function.
       - The engine's door gains `vizEngineLine` (`engineAlertLine` in `lib/engine`). The store
         (`viz/alert-series/alert-series.ts`) computes the line as the pane draws when Charts' engine is on in the
         thread, with no pending state and no redraw. It asks the server only when the engine isn't on (not loaded, or
         it failed), as before. A server answer that failed is computed here once the engine is on.
       - Tests: `TestComputeLine` (expr), `TestLineIsComputeLine` (engine_wasm), `TestComputeSeries*` unchanged, and
         `alert-indicator` (the store answers at once with the engine's numbers and refusals, and never calls the
         server).
       - In Chrome on 2,500 bars: MFI 8 ms the first time, VIDYA 1.6 ms, `zscore(rsi(14), lookback=20)` 3.4 ms and the
         same as `engineSeries` on every bar. What the bars lack is refused with the server's words, and the server
         wasn't called.
       - Live 2026-12-18 03:04 UTC (PR #90). Checked on prod:
         - `what=indicators` from main gave the same counts as before it.
         - A probe in Chrome handed five Alert indicators to Charts on a stock with 4,266 bars. The engine drew four,
           and the server was never asked. MFI was refused: prod's candles have no volume.
         - With the WebAssembly blocked, the server drew the same four in one call, the same to 1e-9 on every point
           of their last 150, and refused MFI the same way.
         - Nothing was written. The checker passed 167/167.
     - **3b, the alert-only indicators in Charts' panel:**
       - The 39 are Charts indicators of their own, under their names and the list's groups, with their settings,
         several copies, W/M, indicator-on-indicator, and the research pages' judge builder. Their entries are `same`:
         the list is now 108 `same`, 12 `never`, 2 building blocks, the `bridge`, and no engine-only entry.
       - Nothing computes them in TypeScript. `client/src/lib/engineIndicators.ts` makes each registry def from the
         list: the entry's `draw` (how an alert's call reads into Charts' settings, which the hand-off already used)
         and a new `panel` (each setting's label and limits, each line's name, the levels). Each line is the engine
         call for the instance's settings, drawn through the Alert indicator's store (`expr.ComputeLine` in the
         browser, else the server), so the numbers are an alert's on the same bars. What the bars lack is refused with
         the engine's reason, shown under the indicator's row in the panel.
       - The hand-off opens them as Charts' own (Add Alert's MA types RMA, TRIMA and VWMA too). The Alert indicator
         keeps events, sides and what Charts has no line for; its suggestion list follows.
       - `catalog_draw_test` found three older entries whose functions read `input=` while their `draw` said nothing
         (Historical Volatility, % from MA, MA Slope), so the hand-off drew a non-close input on the close. It now
         fails such an entry; those three and the 19 new ones that read an input say so, and an input other than the
         close stays the engine's line. `pivot_sr` is a pane of its own: its codes aren't prices.
       - Pair Rank's worker and Daily Ranks' server worker start the engine only when a judge reads one of these, and
         the build ships `engine.wasm` beside the server bundle (`dist/engine.wasm`, which `engineReadyNode` reads).
       - Fixtures rewritten: `indicator_parity` gains 2 to 4 cases for each of the 39, at defaults and not, from the
         defs' own lines (a pair's volume indicators are refused on its zero-volume candles, as `ComputeLine` refuses
         them), and `ui_conditions`.
       - Tests: `engine-indicators` (new: the list and the defs, each setting's round trip, the numbers are
         `engineSeries`', the refusals, the research catalog), and the catalog, hand-off, scan view, Alert indicator
         and Go tests.
       - In Chrome on 2,500 new bars each, all 39 drew from the engine with no server call: 3 ms median, Kalman ROC
         Stochastic the slowest at 10 ms (they had no TypeScript to compare with: the Alert indicator drew them
         before, by the same code). Auto Trendlines had no line on that made-up walk, and has one on over 90% of the bars
         of the fixture's real stocks.
       - Live 2026-12-18 03:40 UTC (PR #91). The prod probe found that with the WebAssembly blocked, the server was
         asked and answered but nothing drew: only the Alert indicator's own panes listened for its answer. Every chart
         that draws registry indicators (ChartPane, MiniChart, and the seven pages and panels that use the band renderer) now does,
         through `useAlertStoreRev`, and a test fails on a new one that doesn't (PR #92, live 04:14 UTC).
       - Checked on prod:
         - `what=indicators` before and after: 108 `same` entries, the 39 new ones agreeing on 40 names' bars, with
           the same few differences as before them.
         - A probe in Chrome handed 12 of them to Charts on a stock with 4,266 bars. With the engine on, the ten that
           can draw did (14 lines), and the server was never asked. MFI and Klinger were refused, since prod's candles
           have no volume, and the panel said why under their rows.
         - With the WebAssembly blocked, the server drew the same 14 lines in three calls, the same to 1e-9 on every
           point of their last 150.
         - Nothing was written. The checker passed 167/167 after each deploy.
4. **Research pages onto `lib/engine`,** in three parts. **Check:** each page's results before and after. A difference
   that isn't E's is a bug, found before merging.
   - **Part 1, the research copies** (live 2026-12-18 14:16 UTC, PRs #93 and #94):
     - Research code takes every indicator from the door (`lib/engine/charts`): about 70 files. Private copies went
       from the Evaluator panel, the Signal Engine Analyzer, the combo, MA, Z-score, RSI and stochastic sweeps, the
       range engine, the oscillators and the correlation maths, among others; `computeMa.ts` is deleted.
     - Each research worker wraps its handler in `onEngine` (`lib/engine/worker.ts`), and each server job that reaches
       the door calls `engineOnNode` first.
     - The Pair Rank family stays TypeScript until part 3.
     - The pages' own statistics stay theirs: returns and ratios, population-σ z-scores, correlations and
       autocorrelations, trailing and causal percentiles, skew and kurtosis, the half-life regression, Absolute
       Direction's 30-week rule, and the Levels screen's volume ratio and band-width percentile.
     - `scripts/engine-research.test.ts` fails on an import of Charts' TypeScript, an indicator formula outside the door,
       or a worker or job that reaches the door without starting the engine.
     - The door reads a series as Charts does, both ways: an MA averages the values a series has, a series is read from
       its first value, and an MA longer than the series has no reading.
   - **Part 2, the research-only indicators into Go** (L1): TVA, Similar Setups' features, HARSI's deciles and its
     Heikin-Ashi candles (`harsiCompute`, which the Evaluator, the HARSI optimizer and the range engine read), MA Slope's
     full series, and the Trend Template's grading.
   - **Part 3, Pair Rank** onto the engine, its recipe raised (R1).

   **Part 1's check.** 1,625 cases from 46 research modules, run on main and on the branch: 1,194 identical. The series
   are the fixture's three names (900 days each), a cent-priced one, one with frozen stretches, and two pairs. The rest:
   - E1: no reading where the price is frozen (the RSI and what reads it: percentiles, z-scores, correlations of RSI
     lines).
   - Seeds and warm-ups Charts already lists (`charts-engine-cases.ts`): ADX's (TA-Lib's), MACD's, DEMA's, TEMA's and
     KAMA's, the Stochastic's %K starting with its %D, OBV's first bar. What follows from them differs too: pair states in
     their first year, Find Best MA's DEMA, TEMA and KAMA rows, signal timings near the start.
   - Ties on cent prices.
   - Two bugs fixed:
     - An MA of an indicator's line (RSI, ROC) was empty for SMA, EMA, DEMA, TEMA, KAMA and T3: the old SMA and EMA
       carried the line's warm-up through to its end. The MA sweep's indicator cross now tries them (1,156 configs on a
       daily series, from 595).
     - A Levels screen MA level had no line: the old copy knew only lower-case type names.
   - 16 long weekly FRAMA configs fall under the sweep's minimum: FRAMA now starts a full window after the RSI's first
     value, not on the RSI's warm-up.

   **Part 1 against G1:**
   - Memory: the engine's heap after all of a group's cases is 6.5–11 MB a thread (budget 64 MB).
   - Chrome, the Z-score and stochastic sweeps' kernels on 2,500 bars (one page, the door switched): 4.1 s on the
     TypeScript, 1.3 s on the engine. Robust z, winsorized z, IQR position and percentile dispersion are 60–93% faster.
   - Node, each page's kernel with the door on and off (best of several runs; single runs vary by up to 20%):

     | Page | 900 bars | 2,500 bars |
     |---|---|---|
     | MA sweep, every mode | −5% | −16% |
     | MA sweep, crossover on weekly bars | +25% to +46% | +9% |
     | Oscillators, the Stochastic grid | −11% to −25% | −10% to −26% |
     | Oscillators, the EWO scans | −9% to +16% | −4% to +25% |
     | MTF Setups (its condition matrix is under a tenth of it) | +1% | |
     | Z-score, correlation, catalog, universal screen, signal rank | −22% to −64% | |

   - **The one over:** the MA sweep's crossover on weekly bars of a short history (900 days, 180 weeks) is about 60 ms
     slower. On 180 bars an engine call costs about 6 µs against the TypeScript's 1, and that sweep is little else. Over
     2,500 days it is within.
   - What made it fit, all of it faster for Charts too:
     - The memory path: `engineSeries` writes its bars into the engine's own memory and calls `vizSeriesIO`
       (`go:wasmexport`). It makes no `js.Value`, which cost a finalizer each and most of a short call: 23 µs became
       about 6. Chrome gives the same lines both ways, on its main thread and in a module worker (24 of 24), and a
       180-bar call costs 6–9 µs there, against 18–22 through `js.FuncOf`. It takes a call that fits in the 512 KB
       the engine keeps for it (about 10,000 bars with candles, 16,000 closes); a bigger one goes through
       `vizEngineSeries`, where its cost is the bars'.
     - **The first deploy stopped at `engine.test`'s 64 MB check** (2026-12-18, nothing shipped): 72 MB. CI builds the
       engine with `go.work`'s Go, 1.24.0, and the gate here had run on 1.26. The memory path kept the buffers it grew
       to: a million-bar call's 48 MB for good, and call-by-call growth left blocks of every size in the heap. Now the
       engine makes its two 512 KB buffers when it starts and never grows them, and bigger calls take the old path. On
       1.24.0 the file ends at 44.3 MB, main's figure (45 on 1.26). The timings above hold on 1.24.0: a short call
       costs 5.7–9.4 µs; the MA sweep in all −0% at 900 bars and −13% at 2,500, its weekly crossover +27% at 900.
     - KAMA, ALMA and the in-order sum in Go, bit for bit (`window_test.go`). 100 KAMA lines on 2,500 bars took 83 ms
       and now take 20 (the TypeScript's 19).
     - The door sends MAs and EWO the closes alone, builds no typed array with a mapping function (ten times slower
       than a loop), and doesn't ask the engine for an MA longer than the series. `engine-research` holds that last
       one to the engine, for every type.
     - The Oscillators page computes each Stochastic once per period and smoothings, not once per threshold pair.
   - **Probing a page with workers:** Puppeteer's request interception stalls a module worker's imports. A probe that
     opens a research page leaves interception off.

   **Part 1 on prod** (2026-12-18, after PR #94's deploy at 14:16 UTC):
   - `what=indicators` before and after: unchanged. 108 `same` entries agree. Of Charts' 317 calls, 254 are the same
     on every bar, and the rest are warm-ups, E1 or listed.
   - A probe in Chrome ran MA Cross, the Z Optimizer, the SlowStoch optimizer and Oscillators on one name with 4,266
     bars, once with the engine and once with `engine.wasm` blocked:
     - Each finished with results both ways, and its first rows were identical.
     - With the engine, every research worker had it: 3 of 3. Before the release it was 0 of 3.
     - Blocked, the page and each worker said so and computed with the TypeScript.
     - The server computed an on-demand Chart says reading, and its log has no "didn't start" line.
     - Nothing was written.
   - The Z Optimizer on one name, four runs each way, timed in the page: about 95 ms on the engine, 70 on the
     TypeScript. Its pool starts a new worker for each run, and the engine starts in about 30 ms there. Over a
     universe the start is paid once per worker.
   - The checker passed 167/167.

   **Part 2 is in two batches.** Batch A: TVA, HARSI's price candles and its deciles' live weekly RSI and colours, MA
   Slope's whole reading and the Trend Template's grade. Batch B: Similar Setups' features (95, as built).

   **Part 2 batch A, as built** (2026-12-18):
   - Each is a record function in Go (`stockalert/indicator/research.go`): one row a bar, the lines of one computation.
     The door gives them under their TypeScript's names and shapes, and makes each line from the rows when it is first
     read.
     - `tva`: TVA's six lines (`tvaCompute`).
     - `harsi_charts`: HARSI's RSI, %K, %D and price candles in one call (`harsiCompute`, which the Evaluator, the HARSI
       optimizer, the deciles and the range engine read). It applies E1 as the registry's lines do, and
       `research_test.go` holds it to them bit for bit.
     - `harsi_charts_rsi_live`: the deciles' live weekly RSI, each bar's week read as if it closed that day.
     - `line_ha_colors`: the Heikin-Ashi colours of any line (`harsiCandleColors`).
     - `ma_slope_series`: MA Slope's MA, slope, curvature and turns (`computeMaSlopeSeries`, read by the deep dive, the
       sweep, the conditioners, Absolute Direction, strength rank and the pairs screen's extras).
     - `trend_template_parts`: the averages and 52-week high and low the Trend Template grades (`gradeTrendTemplate`;
       the grading itself stays TypeScript, L1).
   - `engineRecords` goes through the engine's memory (`vizRecordsIO`, as `engineSeries` does), and the engine keeps a
     records call's parse.
   - Two bugs found, fixed on both sides:
     - MA Slope's HMA, LSMA and SLSMA turned a frozen price into turns: their running sums' last digits made a slope
       out of nothing. Where a whole window is one price the average is now the price (E1).
     - The first Heikin-Ashi candle on a line is a tie (its open and close are both the first two values' midpoint).
       Its colour came from rounding.
   - The TVA sweep computes each (length, smoothing, multiplier) once, not once per signal type and threshold: its
     lines depend on neither.
   - `engine-research` holds each to its TypeScript on the fixture's series, a cent-priced one and one with frozen
     stretches. Only E1 differs: no RSI, %K or %D where the price is frozen, and so no live weekly RSI there.

   **Batch A's check.** 179 cases from the pages that read them (the optimizers' kernels, the deciles, the range
   engine, MA Slope's sweep, conditioners, direction and strength, the Trend Template), run on main and on the branch:
   162 identical. The rest are E1 on the frozen series and DEMA's seed (listed in step 3). Part 1's 1,625 cases, run
   again: every difference is on the frozen series, and two Pair Setups cases differ only in their timing field.

   **Batch A against G1.** Node, each page's kernel on three series, best of three, the door on against off on the
   branch (both with the TVA sweep's cache):

   | Page | 900 bars | 2,500 bars |
   |---|---|---|
   | TVA optimizer, every signal | +18% | +26% |
   | HARSI optimizer, the four kinds on its standard grid | +2% to +25% | −4% to +6% |
   | HARSI deciles, completed and live | +10% | −3% |
   | MA Slope deep dive, 24 configs | +1% | +1% |
   | Trend Template, 3 names × 3 frames | 2 → 2 ms | 4 → 7 ms |

   - Against main the TVA optimizer is level: 561 ms on main, 556–606 on the engine at 2,500 bars. Without the cache
     the engine was +50%: a TVA call costs about 0.39 ms on the engine against 0.18–0.24 in TypeScript (WebAssembly's
     loops), and the sweep asked for each setting up to six times.
   - A Trend Template grade costs about 0.8 ms on the engine against 0.45: under a second over a universe, whose bars
     the page loads from the server first.
   - Memory: the engine's heap after every case is 8–12 MB a thread.

   **Batch A on prod** (2026-12-18, after PR #95's deploy at 17:39 UTC):
   - `what=indicators` unchanged: the 108 `same` entries agree, and 255 of Charts' 317 calls are the same on every
     bar, the rest warm-ups, E1 or listed.
   - A probe in Chrome ran the TVA and HARSI optimizers, MA Slope's deep dive, the HARSI deciles and the Trend Template
     on one name with 4,267 bars, once with the engine and once with `engine.wasm` blocked:
     - Each finished with results both ways. With the engine every research worker had it (3 of 3); blocked, the page
       and the workers said so. Nothing was written.
     - Times on the engine, against the same probe before the release (one run each): TVA 723 ms (822 before), HARSI
       optimizer 835 (1,027), the deep dive 8,764 (11,365), the deciles 21,261 (25,341), the Trend Template 320 (293).
   - The deep dive's first rows differ between the engine and the TypeScript. Measured on the fixture's series, with
     their frozen prices and with every frozen spell broken, the differences are the same:
     - DEMA, TEMA and KAMA: TA-Lib's seeds, which Charts' MA Slope chart has drawn since step 3. The lines agree to
       1e-12 within about 100 bars, but an early turn that moves shifts later ones by a bar through the 5-bar spacing
       between turns, and so their scores move (by up to 0.18).
     - Every other type: the same turns and scores, slopes differing in their last digits (3e-10 at most).
   - The checker passed 167/167.

   **Part 2 batch B, as built** (2026-12-18): Similar Setups' features, 95 of them, not 50.
   - One record function, `setup_features(keys='…', has_open=…)` (`stockalert/indicator/setup_features.go`): a column a
     feature, in the order `keys` names them, the benchmark's closes as the extra column. The door's `computeFeatures`
     has the TypeScript's arguments and shape and makes one call. Similar Setups, the Setups Screener and
     `setupsScreenEngine` (which the nightly screen alerts run on the server) take it from the door, and
     `similarSetupsAlgorithms.ts` is now the door's fallback.
   - Each indicator a feature reads is the registry's, E1 included: the moving averages, RSI, MACD, the Stochastic,
     Williams %R, CCI, MFI, the Ultimate Oscillator, Stoch RSI, EWO, ADX and the DIs, Aroon, ATR, Bollinger, Donchian, the
     52-week high and low, skew, kurtosis, CMF, VWAP and OBV.
   - What the page defined its own way is written in Go as it wrote it, bit for bit:
     - returns, realised volatility and its volatility, drawdown, the days since a high or low;
     - streaks and the share of up days, z-scores, gaps, where a close sits in its bar;
     - the log price's regression (on the engine's least-squares line), its Hurst estimate, TSI;
     - the correlation and beta with the benchmark;
     - its own HARSI and TVA, which differ from Charts'.
   - What differs from the TypeScript, each listed in `engine-research` with why:
     - FRAMA is the engine's (Charts' `framaSeries`). The page's copy measured its second half-window over the whole
       window and started 24 bars late: a bug, fixed.
     - KAMA, T3, MACD, ADX, the DIs and the Stochastic's %K are seeded as TA-Lib seeds them. T3 starts at bar 294
       against 150 and MACD's line at 32 against 25. Each agrees once its seed fades: the last 100 bars within 1e-5 of
       the line's largest.
     - Next to a frozen price (E1):
       - the Stochastic's smoothing still holds frozen bars for a few bars after one;
       - Stoch RSI's window of a frozen price's RSI is flat;
       - R² and Bollinger's %B and width, on a window nearly all one price, read their deviations to about 1e-8.
     - MFI on a window with no money flow: TA-Lib reads 0, the page read 100 (or its own ratio under 1 of flow). The
       page's rule is kept there: it is a rule for an empty window, not the indicator.
     - Bollinger's width on a frozen window is 0 (a frozen price's deviation), and its %B has no reading, as the
       engine's `bb_percent_b` (E1). TA-Lib's running variance would leave both noise.
   - Found and fixed on the way:
     - A go-talib function panics on bars too few for its period. The evaluator recovers; the record path didn't, and in
       the browser the panic stopped the engine. `setup_features` reads its indicators with a recover, and
       `indicator.Records` turns any record function's panic into an error.
     - `highest` and `lowest` scanned every window: 2.7 ms for 252 bars on 2,500 in the browser. They read the sliding
       high and low (`window.go`), the same values bit for bit (`window_test.go`): 74 µs. Alerts, scans and Charts read
       them too.
     - A records call whose rows overflowed the memory path's room (8 values a bar) was computed twice: once to find
       it didn't fit, then again through `vizEngineRecords`. `engineRecords` takes the values a bar when the caller
       knows them, and goes the way they fit.
     - The 52-week "days since" features read their window through a queue (each bar read twice at most), the scan's
       answer exactly (`setup_features_test.go`).

   **Batch B's check.** 616 cases of the Setups Screener's whole work on a ticker (`analyzeOneTicker` on bars already
   fetched, which Similar Setups' features and matching share), the door off (main's code) against on:
   - the ten presets and all 95 features, the four algorithms, daily and weekly bars;
   - seven series: the fixture's three, the cent-priced one, the frozen one and two walks.

   Every field compared: 540 identical. The other 76 are all explained:
   - 35 on the frozen series (E1): its frozen bars have no reading, so they are no longer candidates.
   - 33 with a seeded feature: 31 with the kernel algorithm, whose weights reach every candidate, moving in the 4th to
     5th digit; 2 with the regime algorithm, which picked other neighbours.
   - 8 with all 95 features: T3's later start leaves 42 fewer candidates.

   `engine-research` compares every feature bar for bar in four modes (every price with a benchmark, no opens, closes
   only, closes and volume) on five series: 1,700 lines.

   **Batch B against G1.** Node, the Setups Screener's work on a ticker (features, z-scores, candidates and the
   matching), three series, best of two, the door on against off:

   | Algorithm, features | 900 bars | 2,500 bars |
   |---|---|---|
   | k-NN, Classic (6) | +20% | −6% |
   | k-NN, Kitchen Sink (18) | +6% | +8% |
   | k-NN, all 95 | −17% | −13% |
   | kernel, Classic / Kitchen Sink | +14% / +24% | +1% / +5% |
   | regime, Classic / Kitchen Sink | +9% / −4% | −12% / +5% |
   | DTW, Classic / Kitchen Sink | −13% / +1% | 0% / 0% |

   - A call's fixed cost is about 0.15 ms against the TypeScript's next to nothing: that is the +20% on 900 bars with
     six features. Before the fixes above, Kitchen Sink was +50% to +89% and all 95 +88% to +97%.
   - Every result was the same both ways in this timing: status, matches and the 3-month median.

   **Batch B on prod** (2026-12-18, after PR #96's deploy at 18:17 UTC):
   - `what=indicators` unchanged: 108 `same` entries agree, and 255 of Charts' 317 calls are the same on every bar.
   - A probe in Chrome ran Similar Setups (its default features, then Kitchen Sink) and the Setups Screener over its
     universe on one name with 4,267 bars, with the engine and with `engine.wasm` blocked: each finished both ways with
     the same rows, and nothing was written. Times on the engine, against the same probe before the release: 2,093 ms
     (2,038), 1,991 (1,968) and 6,879 (7,151).
   - The checker passed 167/167.

   **Part 3, Pair Rank, as built** (R1):
   - Pair Rank's RSI, MACD and moving-average judges read the engine's lines through the door: `kernelLines(read, xs)`
     (`lib/engine/charts.ts`), one engine call per reading for many series. A judge that reads the library says what it
     reads (`reads`: an RSI, a MACD histogram or an SMA, on the series or its last bars) and scores from those lines
     (`scoreWith`). `scorePairChunk` asks the engine once per reading for each run of 128 pairs; `score` asks for one
     series.
   - The RSI and MACD judges read every walk-forward date from one line (`scoreAt`): the engine's lines are causal, so
     the fast path is still the per-date path to the bit (`test-pair-rank-pipe`'s B1.5, and `engine-research`).
     The moving-average judge reads its averages on the bars it uses (the fast one's window; the slow one's and
     `slopeBars` more), every date's in one call.
   - The batch goes through the engine's memory (`vizBatchIO`, `engine_js.go`), as a single series does, in parts that fit
     its 512 KB; a series too long for it, and a part with an error, take the old path.
   - The builder's built-in indicators (RSI, MACD, Stochastic, ROC, ATR, Bollinger, the moving averages) come from the
     door (`indicatorCompute.ts`).
   - Pair Rank's worker starts the engine like every research worker (`onEngine`). Daily Ranks' and Direction Ranks'
     jobs start it and make no list without it: a list from Charts' TypeScript would join the engine's history.
   - New histories: Daily Ranks' stretches carry a recipe (`DAILY_RECIPE` 2, in `setupHash`), and `DIRECTION_RECIPE` is 2.
     Old lists are kept under their old hashes. `judgeHash`, which also keys the overrides users saved on the page, is
     unchanged.
   - Pair Rank's statistics and aggregation (Spearman, Newey–West, month ends, the fitted weights, the census, the
     derived results) moved to `pairRankStats.ts`, which `pairRank.ts` re-exports: the derive worker, Rank Validate and
     the dislocation, PCA, seasonal and attribution screens use them and don't load the engine.
   - `engine-research` lost its last exceptions: no file takes the door's functions from Charts' TypeScript, no file
     holds an indicator formula of its own, and no worker or job that reaches the door stays off it.
   - Found on the way: E1's one-column check counted every bar's run, about a quarter of a registry RSI's time in
     WebAssembly. It now compares neighbours and counts only where two are equal: the same runs, bit for bit
     (`window_test.go`'s "as registered" cases and `TestFrozenRunIsTheList`).

   **Part 3's check.** Main's kernel against the branch's (engine on), on the fixture's legs (its three names, the
   cent-priced and frozen series, a leg listed twice, a leg starting 120 bars late), for the three close presets,
   Direction Ranks' recipe and odd settings: today's scores and every month end's in the walk-forward. 3,360 cases,
   2,829 identical. The rest are all explained:
   - 390 judge parts and 13 totals: MACD's averages start from their first SMA, as TA-Lib's do, not from the first bar.
     The largest part moved by 0.047, in the first year of a series; the 13 totals moved by one or two float32 steps.
   - 128: E1. A ratio that never moves (a leg listed twice) has no RSI, where Pair Rank read 50: the judge abstains, so
     only the confidence changes.
   - No RSI or moving average changed anywhere else: the engine's RSI is Pair Rank's step for step, and its SMA on a
     window is the window's mean.

   **Part 3 against G1.** In Node, main's kernel against the engine's, on random walks. The ranking (per pair, best of
   several rounds) and the walk-forward (every month end of the record):

   | Preset | ranking, 900 bars | ranking, 2,500 bars | walk-forward, 900 bars | walk-forward, 2,500 bars |
   |---|---|---|---|---|
   | trend | +40% | +17% | +69% | +38% |
   | reversion | +75% | +62% | −38% | −58% |
   | breakout | −3% | −20% | −72% | −88% |

   - A pair costs 15 to 90 µs either way. Each engine call costs a few microseconds that the TypeScript doesn't pay,
     and the engine's RSI alone costs about 8 ns a bar in WebAssembly (TA-Lib's three divisions a bar).
   - The walk-forward reads each line once for every date. Main read the RSI and MACD again at each date.
   - Reversion's ranking is over G1's 25% in the kernel. The page's run is the kernel plus loading prices, building
     panels and aggregating, measured on prod below.

   **Part 3 on prod** (2026-12-18, after PR #97's deploy at 18:55 UTC):
   - `what=indicators` unchanged.
   - A probe in Chrome ran Pair Rank on its default group (71 legs, 2,485 pairs): each close preset twice, then the
     walk-forward (Validate) with breakout and reversion. The same probe ran on the release before. Times from the
     click to a steady result:

     | Run | before (TypeScript) | after (engine) |
     |---|---|---|
     | trend, first run (loads the prices) | 23.5 s | 25.3 s |
     | reversion, first and second run | 312 / 313 ms | 367 / 312 ms |
     | breakout, first and second run | 463 / 421 ms | 355 / 338 ms |
     | trend, second run | 236 ms | 216 ms |
     | Validate, breakout | 11.3 s | 2.1 s |
     | Validate, reversion | 5.4 s | 2.7 s |

     - The page made 12 workers, every one with the engine (40 before: a pool a run). The engine took 0.2 to 2 s to
       start in them; the page keeps its scoring workers between runs, so a run after the first doesn't pay it. The
       first run (25.3 s against 23.5) is mostly loading prices over the network, and has the workers' start in it.
     - The kernel's reversion cost (+62% to +75% a pair) is a few milliseconds of a run spread over 8 workers: the
       page's run is mostly building panels and aggregating. G1 holds end to end: the slowest is reversion's first run,
       +18%, with the workers' engine still warming.
     - Nothing was written.
   - Daily Ranks' catch-up after the deploy built each setup's stretch on the new recipe: both ran, in 54 s and 1.6 s,
     61 lists each. Direction Ranks' first run on its new recipe (19:40) took 9.2 s.
   - A second probe 50 minutes later agreed: reversion 360 / 320 ms, breakout 446 / 345, Validate 2.3 s and 2.8 s.
   - The checker passed 167/167.
5. **→ one-price-source step 5** (Charts' candles gain volume, and the volume indicators turn on).
6. **Charts-only tools into Go:** §3.3. This replaces the gaps plan's steps 4–6: the same tools, one copy each.
7. **→ one-price-source steps 6–7.**
8. **Close:**
   - the TypeScript maths deleted;
   - the source test;
   - the parity fixtures retired;
   - one-price-source step 8 and gaps step 7 (the `never` reasons);
   - `CLAUDE.md`, and this doc's "as built".

   One-price-source step 8 and gaps step 7 were done in their own plans (2026-12-20 and 2026-12-21). The rest is in
   three parts.
   - **Part 1, the door is the engine alone** (built 2026-12-21, below).
   - **Part 2, the Charts-only tools draw from the engine.** Kalman, CUSUM, Heikin-Ashi, HARSI MTF Deciles, Major
     Levels, Bases, Fractal Trendlines, Trendlines v2 and Fibonacci are engine functions with parity cases since the
     gaps plan, but Charts still draws them from their TypeScript. Each draws from its engine function, or a record
     function where the drawing is more than a value a bar, and its TypeScript goes.
   - **Part 3, the source test and the list test.** A source test fails on indicator maths anywhere outside the door
     (allowed: HMM, S/R Levels and Chart Patterns, K1, and statistics with their own definitions). A list test fails on
     a Charts indicator that is neither an engine call nor one of those three. Then `CLAUDE.md` and §8 here.

   **Part 1 as built** (2026-12-21):
   - `lib/engine/charts` has no TypeScript behind it. A thread without the engine draws no line (an empty one, or
     null for a record), and Charts draws again when it comes on (`chartsRev`). Pair Rank's readings (`kernelLines`)
     refuse, as Daily and Direction Ranks' workers already made no list without the engine.
   - The switch stays as the thread's "the engine answered" flag (`engineOnInThread`); only tests turn it off.
   - The modules it replaced keep only their types, settings and labels: `indicators` (also the whole-series
     statistics and Heikin-Ashi, part 2's), `quantIndicators`, `candleIndicators` (which bars an indicator reads, and
     the panel's note), `maEngine`, `harsi`, `harsiAlert`, `trendTemplate` (frames, relative strength), `tva`,
     `similarSetupsAlgorithms` (the feature list and the matching), `maSlope`, `macdSrLevels` (the book's reading at a
     bar). `lib/rsi` is deleted. About 5,000 lines of indicator maths went.
   - `responseAnalog` keeps `responseAnalogDetailAt` for the legs panel, which shows the reversal, median and ratio the
     engine's records don't carry. A test holds its legs on the engine's input to the engine's records
     (`engine-charts`: "the legs panel's legs are the engine's").
   - A page whose engine didn't start shows a red note with the reason and a Reload button (`EngineOffBanner`, kiosk
     walls included). Before, it drew the TypeScript's lines.
   - **The server's own thread.** It had no engine until a job started one, and two routes read indicators there, on the
     TypeScript until now:
     - Signal Performance's direction (Pair Rank's scoring) would have thrown;
     - the pairs screen's MA state would have come back empty.

     `server/index.ts` now starts the engine at boot, and both routes await it before computing. `engine-research`
     lists every server module whose imports reach the door, with the thread it runs on and where that thread turns
     the engine on (`SERVER_PATHS`): a new one fails until it is listed. The tests that computed without it (Major
     Levels, Daily Ranks, Direction Ranks, signals) start it too.
   - The first render waits until the engine has started or failed, at most 4 s (it was at most 0.5 s, when an early
     render drew the TypeScript's lines and redrew). The engine starts in about 50 ms once downloaded, so a load is
     slower only on a network slow enough to hit the cap. Then the charts redraw, and the page computes again as after a
     price update (`recomputeOpenPage`): a research page that computed before the engine came had no indicators.
   - **The tests.** `engine-charts` and `engine-research` compared each call with the TypeScript. They now hold it to
     the numbers it gave in the commit before the TypeScript went (`scripts/door-golden.ts`;
     `scripts/fixtures/engine-charts.golden.json` and `engine-research.golden.json`, 1,902 and 379 calls). A
     number moved past 1e-9 of its line's scale fails. `GOLDEN_WRITE=1` rewrites them, for a change made on purpose.
   - **The parity fixture** (`indicator_parity.json`) is written with the engine on, so it now proves the list's
     `draw` mapping and the code around the engine (the hand-off, the registry, the tools still in TypeScript), not a
     second set of maths. Rewriting it moved only warm-ups: KAMA, TEMA, DEMA, ADX and the DIs, which the engine seeds
     as TA-Lib does (up to 4e-4 of the line's scale in KAMA(37)'s first 525 bars). Everything else moved by at most a
     few parts in 10¹². `go test ./expr` passes on it.
   - The bridge fixture (`viz_parity.json`) is computed with the engine on and came out unchanged.
   - `what=indicators` (`scripts/indicators-check.ts`, the TypeScript against the engine on prod's bars) is retired:
     there is no TypeScript to compare. `what=onesource` holds Charts' readings to the alerts'.
   - The study scripts and the one-off checks of earlier plans (`study-*`, `test-metric-*` and their `-old`
     snapshots) take the deleted functions from the door and start the engine first.

   **Part 1 on prod** (2026-12-21, PR #143, deployed 12:54 UTC):
   - `what=onesource`: every bar and every `same` entry agree.
   - The checker: 167/167, nothing written.
   - A probe before and after the deploy (counts only, writes refused, `/api/kv` and `/api/workspaces` unchanged),
     12/12 both times, with the same counts:
     - Signal Performance's direction read on the server's own thread: 3 signals, 348 fires read, 21 unreadable;
     - the pairs screen's MA state: 66 of 66 pairs;
     - Charts: the engine on, its panes drawn and no "Indicators are off" note, on a first load and on a reload.
   - The engine came on in 400 ms on a first load before the deploy and in 356 ms after it, once the site was
     quiet. A first load during the post-deploy checks took 17.9 s: don't time the first minutes after a deploy.

   **Part 2 is in batches**, each its own PR:
   - batch A: Kalman Trend, Change Points, Heikin-Ashi, and HARSI MTF's rank;
   - batch B: Fibonacci, Major Levels, and Bases;
   - batch C: Fractal Trendlines and Trendlines v2.

   Each batch has two commits, as part 1 did:
   1. The door's new calls are checked against the TypeScript still in place, and their stored numbers are written.
   2. The TypeScript is deleted.

   **Part 2 batch A, as built** (2026-12-21):
   - **Kalman Trend and Change Points** draw from the engine's `kalman_trend*` and `cusum_mean` / `cusum_vol`,
     through the door's `computeKalmanTrend` and `computeCusumChangePoints`. Kalman's four lines come from one pass of
     the filter, a record function (`kalman_trend_lines`, held bit for bit to the four functions): four calls cost
     +0.94 ms on 2,500 bars, too close to G1's 1 ms. `adaptiveModels` keeps:
     - their types;
     - the pairs backtest's Kalman hedge ratio (a regression);
     - the HMM (K1).
   - **Heikin-Ashi's candles** are a record function, `ha_candles` (from the close alone, with Charts' smoothing).
     `ha_color` now reads it, and `computeHASignals` reads the flips off the door's candles.
   - **HARSI MTF.** Its RSI has been the engine's since step 4. Now its own-history rank is too: `own_deciles`, the
     rank `harsi_decile` reads. `harsiDeciles` re-exports the door's `ownHistoryDeciles`, so one rank serves:
     - Charts' HARSI MTF;
     - the HARSI deciles study, its monthly axes too;
     - its nightly alert;
     - the Universal Screener's signal.

     "Fixed RSI bands" is a binning of the RSI, and stays the page's own.
   - **Checked before the TypeScript went.** On the parity fixture's six series the door gave the TypeScript's
     numbers: 171,378 values, with CUSUM and the rank identical, and Kalman and Heikin-Ashi within 6e-15 of the line's
     scale. Those 84 calls' stored numbers were written then; none of the 1,902 stored before changed.
   - **The parity fixture**, rewritten from the door: of its 486 cases, 485 are identical (21 of them only
     relabelled) and Kalman's slope moved by 1e-15. `go test ./expr` passes.
   - `test-harsi-axes`, a one-off check from the frequency plan, now starts the engine. It had no HARSI RSI since
     part 1.
   - **G1** (Node, 2,500 bars, the median of 201 runs, engine against the deleted TypeScript): Kalman Trend +0.5 ms,
     Change Points +0.5 ms, Heikin-Ashi +0.3 ms, the rank +0.04 ms.

   **Batch A on prod** (2026-12-21, PR #144, deployed 14:20 UTC):
   - `what=onesource`: every bar and every `same` entry agree.
   - The checker: 167/167, nothing written.
   - A probe on one name before and after the deploy (counts only, writes refused, `/api/kv` and `/api/workspaces`
     unchanged), 8/8 both times. Charts was handed Kalman Trend at two settings, Change Points, HARSI MTF and
     Heikin-Ashi (EMA 10). It drew 19 lines: Kalman's lines and bands, HARSI MTF's weekly and daily deciles, and the
     Heikin-Ashi candles' four prices. A digest of each line's points was the same before (the TypeScript) and after
     (the engine). Change Points' markers aren't readable from the page; the stored numbers hold them.

   **Part 2 batch B, as built** (2026-12-21):
   - **Three record functions** give what Charts draws, from the walks the alerts already read:
     - `fib_levels`: each marked bar's swing, its ten levels and the one nearest the close (fib_direction's and
       fib_nearest's swing). The door's `fibLevels` / `fibLevelsAt`. Charts' Fibonacci Levels, MiniChart, the band
       indicators, the Fib screener (its touches stay S/R Levels') and Level Proximity Rank read it.
     - `bases`: the bases as the walk ended them, and its events (base_*'s walk). The door's `computeBases`;
       `computeBasesMtf` walks with it on days, weeks and months.
     - `major_levels`: each marked bar's levels, with their turns and sources, and the ATR (major_support_pct's walk; a
       named price joins the nearest level it falls on). The door's `majorSeries` and `majorLevelsAt` / `majorReadsAt`,
       which reads many bars in one call (Level Proximity Rank's month-ends). It reads the bars' days: the engine's memory
       now takes them as a sixth column.

     A record function read at chosen bars takes them as marks in its `extra` column (`recordAt`: a mark not 0, or the
     last bar when there are none).
   - **What stays TypeScript:** `fibAnalysis` keeps the Fib screener's touches and types (and re-exports the door's
     `computeFibSwing` and ratios); `bases` keeps the settings, types, `mergeSameBase` and `computeBasesMtf`;
     `majorLevels` keeps the settings, types and `majorWhy`. Major Levels' band width setting (`zoneAtr`, never set
     anywhere but its default of 1) is gone: the engine's band is one typical ATR.
   - **Checked before the TypeScript went.** At every bar of the parity fixture's six series, the door gave the
     TypeScript's numbers: 29,922 Fibonacci swings with 298,874 levels (three lookbacks, with and without holes), 263
     bases and 785 events (four settings, and a flat stretch spliced in), and 58,848 Major Levels readings with 326,558
     levels and 613,897 turns (four settings, on candles, closes alone and both). Worst difference 2.2e-14 of the
     value. The 78 new stored calls were written then; none of the 1,986 stored before changed.
   - **The parity fixture**, rewritten from the door: its 486 cases have the same numbers; 24 labels changed.
     `go test ./expr` passes. Go tests hold the three record functions to the alert functions' walks
     (`charts_levels_records_test.go`).
   - **G1** (Node, 2,500 bars, the median of 201 runs, engine against the deleted TypeScript): Fibonacci +0.06 ms, the
     Fib screener −0.07 ms, Bases on days, weeks and months +0.16 ms, Major Levels at the last bar −2.8 ms. The first
     build missed it (Bases +2.3 ms, Major Levels +2.4 ms, Fibonacci +0.7 ms). Three changes got there:
     - the base walk's search jumps past windows too short to be tight enough, reading the box over the bars it passes
       from tables of runs' lows and highs. It is the first walk bit for bit (`walkBasesRef`, kept as a test);
     - dates are read and written without Go's `time` package (`dates.go`, held to it on every day from 1600 to 2400);
     - the door turns arrays into `Float64Array`s with a loop: `Float64Array.from` with a map function cost Fibonacci's
       draw most of a millisecond.

   **Batch B on prod** (2026-12-21, PR #145, deployed 17:54 UTC):
   - A probe on one name before and after the deploy (counts only, writes refused, `/api/kv` and `/api/workspaces`
     unchanged), 8/8 both times. Charts was handed Fibonacci, Bases (twice) and Major Levels. It drew 34 lines: ten
     Fibonacci levels, the bases' close lines and edges, 16 major levels (four naming a base's edge) and the candles' four
     prices. A digest of each line's points was the same before (the TypeScript) and after (the engine).
   - The checker: 167/167, nothing written. Its first run, 166/167, found `/api/workspaces` changed while it ran: an open
     copy of the app saving a workspace (the checker's browser sent no write; nothing on the server saves one by
     itself).
   - `what=onesource`: every daily, monthly and hourly bar and reading agree. One weekly bar didn't, and it isn't the
     engine's: in the alert database, one listing's stored week to 2026-12-18 closes 0.11% away from that week's own
     Friday daily bar (open, high and low the same), which Charts reads. Friday's daily close was revised after the
     week was written, and nothing rewrote the week. The 43 weekly readings that differ all read that bar. A
     throwaway diagnostic (date and fields only) found it.

   **Part 2 batch C, as built** (2026-12-21):
   - **Two record functions** give what Charts draws, from the walks the alerts already read:
     - `auto_trendline_events`: every pivot, with the bar it is known at, and every cross of the walk
       `auto_trendline_*` read. The door's `computeFractalTrendlines` (as of a date too), `fractalLineSeries` and
       `computeFractalCrosses`. Charts' Fractal Trendlines, MiniChart, the band indicators, the seeded overlays, and
       the Auto-Trendline backtest and its nightly alert read it.
     - `trendlines_v2_lines`: Trendlines v2's pivots, its breaks and the lines it draws on the last bar, each with the
       bar it was first drawn on. The door's `computeTvTrendlines`; Charts' Trendlines (`trendlines.ts`), the seeded
       overlays, Absolute Direction and Key Technicals read it. The walk now takes Charts' Lines per side and tolerance
       as `max_lines` (3) and `tol` (0), so an alert can too; the defaults are what the alerts read before.
   - **What stays TypeScript:** `fractalTrendlines` keeps the types and its weeks and months (the one period rule);
     `tvTrendlines` keeps the settings, types and `tvLineValueAt`.
   - An infinite high or low is no pivot in the engine either (Charts never counted one).
   - **Checked before the TypeScript went.** On the parity fixture's six series and three random walks (one with holes
     and a flat stretch), the door gave the TypeScript's numbers to the bit: 48,803 Fractal pivots, 651 lines and 8,215
     crosses (seven lengths, seven as-of dates), and 27,310 Trendlines v2 pivots, 305 lines and 10,990 breaks (ten
     settings, with and without highs and lows). The 108 new stored calls were written then; none of the 2,064 stored
     before changed. The old check against a naive translation of the Pine script (`verify-tv-trendlines.mts`) passes
     23/23 on the engine.
   - **The parity fixture**, rewritten from the door: its 486 cases have the same numbers; 34 labels changed. Its
     Trendlines v2 cases now read what the drawing shows on the bars up to each bar. `go test ./expr` passes. Go tests
     hold both record functions to the alert functions (`charts_trendlines_records_test.go`).
   - **G1** (Node, 2,500 bars, the median of 201 runs, engine against the deleted TypeScript): Fractal Trendlines
     +0.33 ms, its crosses +0.02 ms, Trendlines v2 +0.43 ms (+0.45 ms at period 5, 6 pivots, 5 lines). The first build
     was about +0.47 ms for each, and +1.75 ms for Trendlines v2 at those settings. Two changes got there, and made the
     alerts' walks faster too:
     - Trendlines v2 keeps each line's check in arrays by pivot, not a map, and makes no new slices per pivot;
     - the Fractal walk calls no closures, works out each line's slope once, and makes no series when asked for its
       events.

   **Batch C on prod** (2026-12-21, PR #146, deployed 18:55 UTC):
   - A probe on one name before and after the deploy (counts only, writes refused, `/api/kv` and `/api/workspaces`
     unchanged), 7/7 both times. Charts was handed Fractal Trendlines (as of a date 60% into the history, so its lines
     run on past it) and Trendlines v2. It drew 9 lines: the two Fractal lines, three Trendlines v2 segments and the
     candles' four prices. A digest of each line's points was the same before (the TypeScript) and after (the engine).
   - The checker: 167/167, nothing written.
   - `what=onesource`: as after batch B, every bar and reading agree but the one stale week in the alert database
     (PR #148 fixes how it came about).

   **Part 3, as built** (2026-12-21):
   - **What was left.** A sweep of the client, the server and shared code found 17 places that still did an
     indicator's arithmetic themselves: moving averages, a window's high or low, Bollinger %B, Heikin-Ashi candles of a
     line, an efficiency ratio. Each now asks the door:
     - Pair Rank's breakout judge reads the engine's Aroon (bars since the window's high and low, the newest on a tie),
       and its trend gate the engine's efficiency ratio (its path added up in the same order). Both are the scans they
       replaced to the bit, on 45,424 readings, frozen windows included (E1: no Aroon there; its high and low are the
       last bar, as the scan found). So Daily and Direction Ranks keep their recipes and their histories.
       `engine-research` holds them to the scans.
     - A window's high or low of any series is the door's `highestSeries` / `lowestSeries` (the engine's `highest` /
       `lowest`, missing values left out; `partial` reads the bars so far before a full window). They read the signal
       catalog's new 52-week high and drawdown, the event study's 52-week highs and lows, a new n-print high of a
       fundamental, the MTF conditions' 252-bar range, Level Rank's and Gap Analysis' trailing year, the Trend
       Template's detail chart, MACD S/R's envelope and the levels screen's squeeze lookback. The two give a scan's
       values to the bit (144 lines on the fixture: full and partial windows, with holes), and each caller reads them
       where its scan read; the signal catalog's and the event study's events, compared whole, are the same.
     - Moving averages are `smaSeries`: Chart says' 200-day and 30-week averages (the week in progress at today's
       close is arithmetic on the engine's 29-week average), Similar Setups' distance from its averages, Direction Ranks'
       chart lines and Gap Analysis' volume average. Their values are a running sum's to 3e-15. Chart says' parts on the
       fixture: 2 of 19,500 differ, both on the cent-priced series, where a tie between two averages now rounds the
       other way.
     - HARSI's candles are the door's `computeHeikinAshi` of the RSI line, the registry's old candles to the bit.
     - Gap Analysis' %B is Charts' (`bb_percent_b`, the sample σ), not its own population σ: a little nearer 0.5, by
       0.023 at most on the fixture.
     - The Trend Template's grade lost a 52-week scan no caller reached (the door always gives the engine's).
   - **The source test** (`scripts/one-library.test.ts`) fails on a file of the client, the server or shared code that
     does an indicator's arithmetic itself: RSI's averages or formula, an EMA's factor, a true range, Heikin-Ashi's
     close, a path of bar-to-bar moves, or a running or trailing window's sum, high or low. Run on the code before
     these moves, it lists all 17. Statistics with their own definitions are listed with what they compute (18 files:
     z-scores, rolling regressions, correlations, sums of returns, the EWO optimizer's threshold scale, OHLC/4 as a
     price, help text). It replaces `engine-research`'s three-pattern check of the research files.
   - **The list test** (the same file) fails on a Charts indicator in the list that is neither an engine call (`same`,
     with its functions, or `bridge`) nor one of HMM Regimes, S/R Levels and Chart Patterns, which stay `never` and
     TypeScript (gaps plan K1).
   - What stays the pages' own, and isn't caught: arithmetic on a reading, and the pairs sweep's Hurst (R/S, not the
     engine's variance scaling) and half-life, the regression channels of the pattern screen and the signal catalog
     (σ units of a fit's residuals), the levels and key-technicals screens' relative volume (the bar against the 20
     sessions before that traded), and Pair Rank's higher-highs judge (its own block rule).

   **Part 3 on prod** (2026-12-21, PR #147, deployed 19:49 UTC):
   - A probe on one name before and after the deploy (counts only, writes refused, `/api/kv` and `/api/workspaces`
     unchanged), 7/7 both times. Charts was handed HARSI and MACD S/R's oscillator at their defaults. It drew 19 lines:
     HARSI's candles' four prices beside the price's, seven lines over the whole history (HARSI's and the oscillator's)
     and four two-point level lines. A digest of each line's points was the same before and after.
   - The checker: 167/167, nothing written.
   - `what=onesource`: as after batches B and C, every bar and reading agree but the one stale week in the alert
     database (PR #148).

**Rough size:**

| Step | Size |
|---|---|
| 1, the trial | a day |
| 2, the bridge | two days |
| 3, Charts | about a week |
| 4, research pages | three days |
| 6, Charts-only tools | about a week |
| 8, close | a day |
| **This plan, in all** | **about four weeks** |
| one-price-source steps 5–8 | about nine days more, alongside |

## 6. How each step is checked

- **Locally:** the Go gate (every `go.work` module), viz's `tsc`, and each step's tests.
- **On PRs:** the PR checks.
- **After deploy:**
  - the checker (167/167);
  - the step's own probe;
  - `what=indicators` from step 2 to step 8 part 1, which retired it; `what=onesource` since.
- **Prod probes** block writes and print counts only.

## 7. Out of scope

- **Prices:** `one-price-source-plan.md`.
- **Moving research logic into Go:** signals, sweeps, scoring and statistics stay TypeScript; only the indicators
  they read move.
- **HMM, S/R Levels and Chart Patterns as alerts:** gaps plan K1. They stay TypeScript drawings, the only copy.

## 8. Where it ends (2026-12-21)

Done: the last of step 8 went live on 2026-12-21 (part 1 PR #143, part 2 PRs #144–#146, part 3 PR #147), each checked
on prod before and after its deploy (above).

- **One library.** Every indicator the app draws, ranks, screens or alerts on is computed by the alert engine
  (`stockalert/indicator`, `stockalert/expr`): in Go for the alerts, as WebAssembly in viz's browser, workers and server
  jobs. viz reaches it through one door (`client/src/lib/engine`), and has no indicator maths of its own.
- **Held there by tests:**
  - `one-library`: no indicator arithmetic outside the door, and every Charts indicator an engine call but the three;
  - `engine-research`: no research file imports Charts' old modules, and every worker and job that reaches the door
    starts the engine;
  - `engine-charts` and `engine-research`'s stored calls: the door's numbers don't move unseen;
  - the parity fixtures and the catalog: Charts' and the alerts' numbers are the same.
- **Left as they are, on purpose:**
  - HMM Regimes, S/R Levels and Chart Patterns (K1): TypeScript drawings that look ahead, never alerts;
  - statistics with their own definitions, each listed in `one-library` with what it computes.
