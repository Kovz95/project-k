# Scan view → full Charts: Charts' own charts, tools and history — plan

**Date:** 2026-12-15 · **Status:** live since 2026-12-15 (PR #32; prod probe 32/32, checker 166/167, the one miss being Direction Ranks'
known Yahoo gap). Choices: A1, B1, C1, D2, E1. As built: §7.
Follows `scan-to-charts-plan.md` (live 2026-12-15, PR #27).

## 1. Goal

When a Scanner result opens on Charts, each timeframe's chart should be what you'd get by building it on the Charts
tab yourself:
- Charts' indicator panel: add any indicator, change its settings;
- drawings, the measure tool, zoom buttons (1M … Max), log / Z / %;
- as much history as there is.

And it must keep the rule of the first version: the numbers the strip shows are the scan's own.

Today's two limits:
1. The view draws only the engine's lines for what the scan read; there is nothing to add or draw.
2. It shows only the bars the scan loads: about 13 months daily, 5½ years weekly, 90 days hourly.

## 2. What the code allows (checked 2026-12-15)

**Charts' charts can take the scan's bars.**
- `ChartPane` (`client/src/components/ChartPane.tsx`), the component behind every Charts chart, takes candles under any
  name (`ohlcData` with a close series), its own time axis (`spacerTimes`, `intraday` for hourly), its own indicators
  (`activeIndicators`) and drawing tools. It fetches nothing itself.
- Walls already host it on their own (`pages/WallPage.tsx`), with Charts' `IndicatorsPanel` editing each tile's
  indicators.
- So the scan view can show one real Charts chart per timeframe, fed the engine's bars.

**Charts' main layout can't hold the scan's timeframes.**
- One frequency for the whole layout (1H puts every pane on hourly bars), and every pane scrolls together, bar for bar
  (`ChartArea.tsx` ~943, ~1370).
- Daily + weekly would be Charts' own weekly resample; hourly + daily side by side isn't possible at all.
- So the charts stay in the scan view, which already gives each timeframe its own axis.

**Charts' indicators give the scan's numbers on the scan's bars.**
- HARSI: Charts' `harsiCompute` equals the engine's `harsi_charts_rsi` to 1e-6, on highs, lows and closes
  (`stockalert/expr/viz_parity_test.go`).
- RSI(14): the same Wilder method in both (`lib/indicators.ts` `computeRSI`, talib `Rsi`), carried by the bridge.
- About 40 more are proven the same (`viz/condition-bridge.ts`): MACD, stochastics, ADX/DI, CCI, Williams %R, Aroon,
  Supertrend, SAR, Keltner, Bollinger, Donchian, Ichimoku, SMA/EMA/WMA/HMA/DEMA/TEMA/KAMA/ALMA/LSMA, ROC, DeMarker,
  highest/lowest.
- Not carried: FRAMA, T3, stretch, 52-week range, and the engine-only indicators (`harsi_*`, `ind_response_*`, …).
  Those keep the engine's own line.

**History.**

| | Alert database (the scan's prices) | The scan loads today | Charts' own prices |
|---|---|---|---|
| Daily | from 2021-03-01, ~1,450 bars (about 750 for listings added since) | ~276 bars | from 2010 (workbook, then Yahoo) |
| Weekly | ~300 bars (Friday-stamped, finished weeks) | ~285 | Charts' resample of daily, from 2010 |
| Monthly | ~69 bars | all | Charts' resample, from 2010 |
| Hourly | only for names an hourly alert reads, gappy (JPM's stopped 2026-10-13) | 90 days | 5 years (FMP) |

**More history moves some readings.** Loading more bars changes RSI, HARSI and MACD at the read bar by at most about
1e-7 (invisible), and window indicators (SMA, Bollinger, Donchian, ROC) not at all. Long EMAs move: EMA(200) by 0.07–1.2%
of the price, enough to flip a "close above EMA 200" condition. So the verdict, the ticks and the readings must stay
computed on the scan's own window, even when more history is drawn. The engine already does this in
`GetConditionHistory`: each bar is judged on its own trailing scan window (`condition_history.go` `windowStarts`).

**Charts' own prices would not give the scan's numbers.**
- Recent US closes match the alert database within 0.2%, often exactly. But highs and lows were never compared, and old
  splits may not be re-adjusted in the alert database.
- Charts' ratio is close-only, and its weekly bars are its own resample.

## 3. Design (with the recommended choices)

**Engine** (`price_service/scan.go`, `GetIndicatorSeries`):
- `full_history`: load everything the database holds (the `scanSinceKey` override `GetConditionHistory` uses).
- Judge each bar on its own trailing scan window, as `GetConditionHistory` does. The read bar's window is then the
  scan's own, so the strip stays exact. The cost drops from every-prefix to window-per-bar.
- `ConditionTrace` gains each operand's value per bar from that same trailing window: the strip's readings.

**Viz, the scan view** (`viz/scan-chart/`):
- Each timeframe chart becomes a `ChartPane`:
  - the engine's bars as candles under a name of its own (`scan:<name>:<tf>`);
  - its own axis, hourly marked `intraday`;
  - the view's own indicators, edited with Charts' `IndicatorsPanel` (as Walls do).
- A toolbar per chart: range buttons, drawing tools with colour and eraser, measure, Indicators, log / Z / %. Charts'
  toolbar is written inline in `ChartArea`. Move it into a component both use, so they can't drift apart.
- Preset indicators from the conditions:
  - every operand the bridge carries becomes that Charts indicator, at the scan's settings (`harsi_charts_rsi(14, 1)` →
    HARSI 14/1; `rsi(14)` → RSI 14; MAs → MA lines on the candles);
  - the rest keep the engine's line, in a sub-pane of their own.
- The levels the conditions compare with (RSI 50, HARSI 0) as lines on those sub-panes. Charts' sub-pane levels are
  fixed today (RSI 70/30, HARSI 0 and ±80): each indicator gets a "levels" setting, which Charts gets too.
- Unchanged from the first version:
  - the shading where conditions held (Charts' period bands; hourly needs a band type keyed by the hour);
  - the read-bar mark (a vertical line);
  - the strip (the engine's trailing-window readings).
- The strip compares Charts' reading with the scan's at the read bar. If they ever differ by more than rounding, it shows
  both numbers.
- Kept apart from your Charts layout underneath:
  - its own pane ids, and Charts' shared drawing state scoped to the view;
  - "apply drawing to all panes" off;
  - no "Add to wall";
  - no panels that need a real ticker (Find best MA, autocorrelation);
  - each chart's C/W/M chip hidden, since each chart already is its timeframe.

## 4. Choices

| | Question | Options | Recommendation |
|---|---|---|---|
| **A** | History | **A1** everything the alert database holds (daily from March 2021: about 5¾ years instead of 13 months; weekly and monthly gain little, the scan nearly has all of it) · **A2** A1, plus Charts' own prices before March 2021, marked as such · **A3** backfill the alert database from FMP to 2004 (the source it already uses, which splices exactly), a separate project | **A1 now.** Every bar drawn is a bar the scan could read. A2 joins two sources at a seam and draws indicators across it. Choose **A3** later if you want pre-2021 history everywhere: Breadth, Signal Performance and condition history gain too. It first needs the database's old-split re-adjustment gap fixed. |
| **B** | Lines | **B1** Charts' own indicators where the bridge proves them the same, the engine's line for the rest · **B2** always the engine's lines, Charts' indicators only if you add them | **B1.** They are real Charts indicators you can change, and on the scan's bars they draw the scan's numbers. The strip checks. |
| **C** | Hourly tools | **C1** drawing and measure off on hourly charts, as Charts does today · **C2** make them work on hourly (their time handling is date-only), for Charts' 1H too | **C1** now, C2 as its own step. |
| **D** | What you add, after Close | **D1** forgotten, like Charts' research view · **D2** your indicator setup remembered per timeframe (add MACD to the daily chart once and every scan's daily chart has it); drawings forgotten · **D3** both, per name | **D2.** |
| **E** | Between the charts | **E1** the crosshair linked by time (hover a day, the weekly chart marks its week) · **E2** none | **E1.** |

## 5. Build steps (with the recommendations)

1. **Engine.** Add `full_history` and trailing-window traces with values.
   - Go test: on a full load, the read bar's readings equal the scan's own (`formatOperandValues` on its window), and the
     passing bars equal `GetConditionHistory`'s dates.
2. **Charts' pieces.**
   - Per-indicator levels.
   - A sub-pane for a supplied line.
   - Hour-keyed shading bands.
   - Drawing state scoped per host.
   - The toolbar out of `ChartArea` into a component.
   - Charts checked unchanged: the checker, plus Charts' own suites.
3. **The scan view on `ChartPane`.**
   - `IndicatorsPanel`, the presets from the conditions, the strip's comparison.
   - Tests: the condition → indicator presets for every carried operand.
4. **D2**: the indicator setup per timeframe, in server prefs (`scan-view:v1`).
5. **E1**: the linked crosshair.
6. **Checks.**
   - Type-check, tests and a local browser run: add an indicator, draw on the daily chart, Close and reopen, and the
     indicator is still there.
   - The checker's Scanner step.
   - After a deploy, a prod probe:
     - O/NNN daily shows more than 1,000 bars;
     - the readings equal `runScan`'s own values, daily and weekly;
     - kv and workspaces are unchanged.

## 6. Out of scope

- Charts' main layout holding several timeframes at once (one frequency and one scroll for all panes).
- Drawing the scan on Charts' own prices.
- The alert database backfill (A3), unless chosen: a plan of its own.

## 7. As built (2026-12-15, live: PR #32)

- **Engine** (`apps/grpc/price_service`): `GetIndicatorSeries.full_history` loads every bar the database holds and
  reads each bar on the trailing window the scan would have loaded (`scanWindows`); each condition's trace carries
  those readings (`readings`), which the strip shows. `expr.OperandLabel` keeps the timeframe (`ema(20)_weekly`), and
  `ExtractIndicatorOperands` no longer folds `ema(20)_weekly` into `ema(20)`.
- **The view** (`viz/scan-chart/ScanChartView.tsx`) is one `ChartPane` per timeframe, with Charts' `IndicatorsPanel`,
  zoom buttons, drawing and measure tools (off on hourly, C1), on the engine's bars:
  - the time axis is the scan's own bars on every timeframe (`spacerTimes`), never viz's daily date list, so weekly
    candles, shading, drawings and the measure tool all sit on the scan's bars;
  - an H-line spans a pane's own axis when it has one (`ChartPane`, Charts' W/M/1H included);
  - `window.__scanCharts` holds the charts for checks.
- **Presets** (`viz/scan-presets.ts`): a condition becomes Charts' own indicator only when
  `shared/indicatorCatalog.json` says the two give the same numbers; the rest stay the engine's lines, named
  "(engine)" with the reason on hover. Levels from the conditions go on the indicator's pane. The strip adds
  "(Charts X)" where Charts' value on the read bar differs (a weekly RSI or MACD can, by a few hundredths: Charts
  reads the whole history, the scan its window).
- **D2**: the indicator setup per timeframe in server prefs `scan-view:v1`, without the presets.
- **E1**: `viz/scan-chart/linked-crosshair.ts` (the coarser timeframe's period).
- **Checks run.** Type-check; tests `scan-presets` (new), `scan-charts`, crosslinks, time zone, indicator catalog;
  `go test ./expr ./apps/grpc/price_service`. A local browser run (24/24) on the real engine's output for a synthetic
  name (1,511 daily and 303 weekly bars): presets, engine lines and levels, shading, CCI added and remembered without
  the presets, an H-line, Close and reopen. With the old axis line put back, its axis check fails (weekly bars at
  slots 5524..7034 of viz's daily list).
- **Still to do:** the prod probe and the checker's Scanner step after a deploy (§5 step 6).
