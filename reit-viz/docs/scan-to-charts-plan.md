# Scanner → Charts: show what the scan checked — plan

**Date:** 2026-12-14 · **Status:** live since 2026-12-15 (PR #27). §7 = as built. Next: `scan-view-full-charts-plan.md` (Charts' own tools and more history).

## 1. Goal

In the Stock Alerts Scanner, "Open in Charts" on any result opens Charts showing what the scan checked, with the
scan's own numbers, whatever the scan was:

- one timeframe → one chart; timeframe groups → one chart per timeframe (Hourly, Daily, Weekly, Monthly, finest first);
- single names and ratio pairs;
- every indicator the conditions read, a line at each number they compare with, the bar the scan read marked;
- a strip saying what each condition read on that bar, and whether it passed.

Example: the template "Pairs: daily below 50, weekly above 50 (HARSI + RSI)" matches O/NNN. Charts opens the O/NNN
ratio on daily bars and on weekly bars, each with HARSI and RSI(14), dashed lines at 0 and 50, and the strip
`Daily · read Dec 14, 2026  ✓ harsi… < 0 → −12.44  ✓ rsi(14) < 50 → 44.1 — Weekly · read Dec 11, 2026  ✓ … → 6.02  ✓ … → 52.3`.

## 2. What was there before

1. The Scanner's chart icon sent only the ticker(s), the exchange and the match date (`<ChartLink>`): Charts opened
   the bare name or ratio, with no conditions and no timeframe.
2. Charts couldn't show it as the scan saw it:
   - its ratio view (`loadPairRatio`) is close-only, so HARSI, which needs highs and lows, draws nothing on a pair;
   - its research view is one pane, and every pane shares one time axis and one frequency;
   - a weekly pane would be Charts' own resample of daily prices, not the engine's weekly bars;
   - the condition bridge (`viz/condition-bridge.ts`) proves only some indicators the same in both engines.
3. `PriceService.GetIndicatorSeries` already returned the engine's own bars and lines for one ticker (the Scanner's
   small row chart uses it), but not for a pair, and not whether each condition passed.

## 3. Decisions (2026-12-14, "everything uniform from the prices to the scanner")

| | Decision | Why |
|---|---|---|
| **Prices** | The alert engine's bars, loaded by the scan's own loaders and windows; for a pair the engine's ratio (`RatioOHLCV`: high ÷ high, low ÷ low, close ÷ close). | Only these give the scan's numbers. Weekly means finished weeks, as the scan read them. |
| **Indicators** | The engine's own line for every operand a condition reads (`ComputeOperandSeries`), not Charts' indicators. | Exact for every indicator the engine has, including ones Charts can't draw or computes differently. Nothing is "not drawn". |
| **Pass/fail** | The engine's own answer per condition per bar (`EvalConditionList` on the bars up to each one), not worked out in the browser. | Identical to the scan by construction; a Go test holds it to that. |
| **Where** | A view of its own on the Charts tab, over Charts' layout, which stays loaded underneath and keeps saving as usual. One chart per timeframe, each with its own time axis. | Charts' panes share one axis and frequency (above). Unmounting Charts would let autosave write an empty layout. |
| **Hourly** | Included. Hourly charts use `applyHourlyTimeLabels`, and the read time carries its zone (`formatHourlyBar`). | "No matter what I'm scanning over." |

The earlier choices A–E are settled by this: A1 (engine bars), B1 (one chart per timeframe), C moot (the engine's
lines, not Charts' HARSI), D1 for now (the Scanner only), E2 (hourly now).

## 4. How it fits together

**Engine** (`stockalert/apps/grpc/price_service/scan.go`, `proto/price/v1/price.proto`):
- `GetIndicatorSeriesRequest.ticker2`: when set, the bars are the pair's ratio (`loadRatioOHLCVForKey`, the scan's path).
- Cross-timeframe operands get the same context the scan builds.
- `GetIndicatorSeriesResponse.conditions`: one `ConditionTrace` per non-blank condition, in order: the condition,
  the labels of the lines it reads, and `passes` per bar.
- The work is in the pure `indicatorChart()`, tested in `indicator_chart_test.go`: on a ratio, the AND of the traces
  equals `EvalConditionList` on every bar, and each line's value, formatted, equals the scan's own reading
  (`formatOperandValues`) on sampled bars.

**Viz server:** `scanner-actions.getIndicatorSeries` passes `ticker2` and returns `conditions` (a read).

**Viz, pure** (`client/src/stock-alerts/viz/scan-charts.ts`):
- `scanChartSpec(lastScan, row, { label })` → `{ ticker, ticker2?, name, label, panes: [{ tf, groups }], groupLogic,
  matchDate, lookbackDays, from }`: groups merged by timeframe, finest first; a flat scan is one pane.
- `readIndex(bars, tf, spec)`: the last bar, or for a look-back match the match's own bar (or the last one finished by
  then; an hourly match reads the day before on daily and coarser charts).
- `conditionLevels` (a number a condition compares one line with), `readingsAt`, `paneHeld` (the shading),
  `scanVerdict`, `formatReading`, `shortCondition`.
- The hand-off: `stashScanChart` / `peekScanChart` / `clearScanChart` (sessionStorage `reit-viz:scan-chart`, an hour).

**Viz, UI:**
- `viz/scan-chart/scan-chart-link.tsx`: the Scanner results' chart icon (`data-testid="sa-open-scan-in-charts"`).
  It builds the spec from `scannerLastScanAtom`, stashes it and opens `#/`. Before any scan has run it falls back
  to `<ChartLink>`; hidden in the phone app.
- `viz/scan-chart/ScanChartView.tsx`: loads every timeframe at once (`maxBars` 5000, the scan's whole window); any
  failure shows which timeframe and why, with Try again, never a partial view. Per chart: the engine's candles,
  green shading on bars where that timeframe's conditions held, the engine's lines (on the candles, or one pane per
  kind), dashed level lines, a "read" mark. The strip: the verdict, then per timeframe the read bar and each
  condition's reading with ✓/✗.
- `pages/Dashboard.tsx`: reads the hand-off in a `useState` initializer (StrictMode-safe), clears it once mounted,
  and lays the view `absolute inset-0` over the ChartArea's wrapper. **Back to Scanner** returns with the results;
  **Close** shows Charts' own layout.

## 5. Out of scope

- Changing how the scan or alerts compute anything.
- "Open in Charts" on alert pages (Inbox cards, Alerts table) for alerts with timeframe groups: the same view could
  serve them (`scanChartSpec` takes any timeframe groups), a later step.
- The Scanner's small row-click chart (unchanged).
- Charts' own indicators on the scan view: it shows the engine's lines only, so its numbers are the scan's.

## 6. Checks

- Go: `go test ./apps/grpc/price_service` (`TestIndicatorChart*`).
- Viz: `npx tsx --test scripts/scan-charts.test.ts` (in the deploy), with `time-zone`, `scan-alerts`, `scanner-templates`.
- The checker (`verify-stock-alerts.mjs`): Scanner › "open a result in Charts": the Price Above 200 scan's first
  result opens one daily chart whose verdict is the scan's, then Back.
- After a deploy: a read-only prod probe opening a real pair from the template (kv and workspaces compared).

## 7. As built (2026-12-14, branch `feat/scan-to-charts`)

- Engine: `ticker2`, cross-timeframe context, `ConditionTrace`s; Go tests pass (33 readings compared against the
  scan's own formatting; the AND of the traces equals the scan on every bar).
- Viz: `scan-charts.ts` + 10 unit tests; `ScanChartView`, `ScanChartLink`, the Charts overlay; the checker step.
- Local browser run (verify server, bridge stubbed with made-up engine answers), 24/24:
  - the pairs template on O, NNN, ADC → O/NNN opens Daily above Weekly, each asking the engine for the ratio with
    only its own timeframe's conditions, both drawn with HARSI and RSI panes; strip and verdict right;
  - Back returns to the Scanner with its results; Charts opened from the nav afterwards has no scan view;
  - a one-timeframe scan on single names opens one chart, titled with the saved scan; Close shows Charts;
  - Hourly + Daily + Weekly open as three charts, the hourly read time with its zone ("8:30 PM GMT");
  - an engine error on one timeframe shows which and why, no charts, and Try again loads it;
  - nothing written, no page errors.
- Type-check, `npm run build`, every Go module builds.
- Live 2026-12-15: PR #27 (merge 2ba9f382), deploy 49423822403.
  - Checker 49425038690: 167/167, including Scanner › "open a result in Charts".
  - Prod probe 49425527420 (throwaway branch, deleted): 19/19.
    - Hourly JPM: one hourly chart, read time with its zone.
    - The pairs template on 10 REITs: 3 of 45 pairs match; O/EPRT opens Daily (275 bars) above Weekly (286), passes,
      all four ticked; Back keeps the results.
    - The view's readings equal `runScan`'s own values on O/NNN and O, daily and weekly. O/NNN daily: HARSI 17.55,
      RSI 57.37; weekly 39.32, 64.47.
    - kv (37) and workspaces (2) unchanged; alerts 175 → 175.
  - Note: a timeframe-group scan reports no `conditionValues`; a one-timeframe scan does.
- Found after release: Charts' arrow keys and Ctrl+Z still acted on the hidden layout under the view. Fixed on
  `fix/scan-view-keys`.
