# Event Lab › Performance: a small path chart for every view (plan)

_Drafted 2026-11-11. Status: **P0–P4 BUILT 2026-11-11** (build notes §6)._

## 0. Ask (user's words)

> "on the events lab tab it has all the subtabs like seasonal patterns and it shows it around earnings. i just want
> to build a plan to add the path. i just want to add a small little chart that shows the path over the period that
> it's analyzing … the events lab performance page and then there are all the different periods: quarterly,
> monthly event returns, and seasonal patterns."

## 1. Today

Every Performance view is a table of **end-point numbers**: one return per cell. How the price got there is invisible.

| View | What a cell is | Path available today |
|---|---|---|
| Periods (1W / 1M / 3M / 6M / 12M / custom; End / Max / Min) | return from the period start to the last close | none |
| Quarterly (Avg Q1–Q4) | average quarter return across years | none |
| Monthly (Jan–Dec; Avg / Win / vs Subind / Hit ≥ %) | average month return across years | none |
| Event Returns (earnings, ex-div, CPI / NFP / FOMC / GDP; −1M … +3M) | average return from the event to each window | none |
| Seasonal Patterns / Upcoming / Seasonal Rank | a window's avg / win / t | **yes**: `SeasonalPathPanel` on row click (every year's path + average + this year), priced by `shared/seasonalScan` |

The seasonal path panel already solved the hard part: a path priced by the **same function as the table**, so the
path's last point equals the table's number. The plan generalises that to every view.

## 2. Design

### 2.1 Two sizes of chart

1. **Inline sparkline** (≈ 80 × 18 px, one per row, in a "Path" column next to the ticker). It shows the path over
   the period the view is analysing, with a zero line and the end point coloured by sign. Hover shows the day and
   cumulative return.
2. **Detail panel** on cell / row click (the existing `SeasonalPathPanel`, generalised to `PathPanel`). Every
   instance (year / event) is a thin line, the average is bold, the current or in-progress instance is highlighted,
   plus the existing shape summary (steady / front-loaded / back-loaded / choppy / lumpy). Years / events can be
   toggled.

### 2.2 What "the path" is per view

| View | Sparkline (row) | Detail panel (click) |
|---|---|---|
| **Periods** | the price over the longest visible period (12M, or custom), rebased to 0 at its start; ticks where 1W / 1M / 3M / 6M begin, so each column's return can be read off the line; the End / Max / Min touch points marked | click a period cell → that period's daily path with its max / min touch marked (the Max / Min stats) |
| **Quarterly** | the **average year by quarter**: four segments, each the average day-of-quarter cumulative path across years, joined; the current quarter highlighted | click a Q cell → every year's path through that quarter + the average (the cell's number = the average's last point) |
| **Monthly** | the **average seasonal year**: twelve average month paths chained Jan → Dec; the current month highlighted; switches with the Avg / Win / vs Subind / Hit stat (vs Subind = excess over peers) | click a month cell → every year's path through that month + the average; with Hit ≥ X% the threshold line drawn |
| **Event Returns** | the **average event path** from −1M to +3M around the event, day 0 marked; pre-event in grey, post in colour | click a window cell → every event's path (e.g. each earnings print) + the average, day 0 marked; hover an event for its date (and EPS / FFO surprise for earnings, from `lib/earningsReaction`) |
| **Seasonal Patterns** | the best visible window's **average path** (bull or bear), next to its stats | already there (`SeasonalPathPanel`) |
| **Upcoming / Seasonal Rank** | the same average window path in each row | already there |

### 2.3 One engine, priced like the tables

`shared/perfPaths.ts` (pure; server, client and tests):
- `rangePath(bars, startISO, endISO)` → cumulative % per calendar day (Periods).
- `calendarPaths(bars, unit: "quarter" | "month", key, years)` → per-year paths through Q*n* / month *m* + the average.
- `eventPaths(bars, eventDates, pre, post)` → per-event paths on a trading-day axis, −pre … +post, + the average.
- `downsample(path, n = 40)` for sparklines (keeps the last point exact).
- Reuses `shared/seasonalScan.seasonalWindowPaths` for the seasonal views.

**Reconciliation is the acceptance test.** Each path's end point equals the table cell (golden test per view, the
way the seasonal path panel asserts "year finals average == table Avg"). The pricing helpers are the ones each
table already uses (`perfReturn` / `perfFindDateIdx` server-side, `barReturn` / `firstBarAtOrAfter` for composites).

### 2.4 Data delivery

- **Sparklines in bulk:** a new `GET /api/performance/paths?view=periods|quarterly|monthly|events&…` (same
  `cachedScanRoute` cache as the table routes). It returns `{ ticker: number[] }`, 40 points per row. About 100
  names × 40 floats is a few KB.
- **Detail panels on demand:** `GET /api/performance/path-detail?view&ticker&key` returns every instance's full path
  (the `/seasonal-path` pattern).
- **Composites:** baskets, pairs and price-only Global names are computed client-side from their bars, like
  `basketSeasonalRow` (bars already in `basketRowData` / `pairRowData`).
- **Lazy rendering:** only rows in the `TableWindow` viewport draw. The bulk payload is one request per view +
  settings key.

### 2.5 UI details

- A **Path** column right after Ticker, toggled from the toolbar (`perf-paths-toggle`, default on) and saved with
  templates / workspaces.
- Colours follow the table (green up / red down; bearish seasonal windows read inverted, like the tables).
- Each view's column header gets a hint: "path over <the period>".
- CSV unchanged. No new numbers, only pictures of the existing ones.

## 3. Phases

| Phase | Deliverable | Files |
|---|---|---|
| **P0: engine** | `shared/perfPaths.ts` + golden tests: each view's path end = its table value (synthetic bars and a fixture), downsample keeps the end, event alignment on trading days, quarter / month boundaries incl. Feb 29 | new `shared/perfPaths.ts`, `scripts/test-perf-paths.ts` |
| **P1: server** | `/api/performance/paths` (bulk sparklines) + `/api/performance/path-detail`; cache; composites client-side | `server/routes.ts`, `client/src/lib/fetchPerfData.ts` |
| **P2: components** | `Sparkline` (SVG, hover readout, markers) + `PathPanel` (generalised from `SeasonalPathPanel`, which keeps its testids) | `components/perf/Sparkline.tsx`, `pages/eventlab/PathPanel.tsx` |
| **P3: views** | Path column + cell-click panels in Periods, Quarterly, Monthly, Event Returns; inline sparkline in Seasonal Patterns / Upcoming / Seasonal Rank rows | `pages/eventlab/PerfFamily.tsx`, `SeasonalSections.tsx`, `SeasonalRankSection.tsx` |
| **P4: verify + prod** | headless probe: sparklines render on every view; a cell's panel average end = the cell (pixel-free, from the panel data); events panel day-0 marker; composites; prod after deploy | scratchpad `verify-perf-paths.mjs` |

## 4. Decisions (recommendations; say if you want any changed)

1. **Periods sparkline = the 12M (or custom) path with period ticks**, not five separate mini charts.
2. **Quarterly / Monthly sparkline = the chained average year**, so one glance shows the name's seasonal shape. The
   cell click shows the per-year spread.
3. **Event Returns on a trading-day axis** (−21 … +63 bars), matching the table's windows.
4. **On by default**, toggleable. It costs one small request per view.

## 5. Risks

- **Width:** the Monthly table is already wide. The Path column is 80 px and can be hidden.
- **Overlapping instances:** events closer than the window overlap (FOMC every ~6 weeks vs a 3M window), so their
  paths share days. That's correct (the table averages them the same way), but the panel says so.
- **Performance:** the bulk route runs on the same cached closes as the table routes, so no extra price loads.

## 6. Build notes (2026-11-11)

**Design change from §2.4: no new server routes.** Every path is built in the browser from the same closes the
tables price with. The Event Returns table is already computed client-side, and workbook closes / Yahoo closes /
composite bars are all available there. `shared/perfPaths.ts` reproduces each table's pricing rules exactly
(server `perfFindDateIdx` / `perfReturn` for Periods, Quarterly, Monthly and Seasonal; client `fillEventStats` for
events). Two benefits: reconciliation is testable against the live table cells on the 5001 container, and nothing
depends on a server deploy.

**Pieces**
- **Engine** `shared/perfPaths.ts` (index-based):
  - `cumPath` / `resample` / `meanPath`;
  - `periodsSpark` + `periodDetail` (12M or custom line with 6M/3M/1M/1W start ticks; detail = daily path with the
    highest / lowest close marked);
  - `quarterDetail` / `monthDetail` (every year's path resampled to a common length, mean incl. the open
    quarter / month exactly as the tables average it) and `quarterSpark` / `monthSpark` (average year: segment
    averages compounded);
  - `eventDetail` (−21 … +63 trading bars rebased at the event close);
  - `seasonalSpark` (a window's average path, server pricing).
- **Data** `lib/perfPathsData.ts`: `pathSource` per row (workbook → global axis via new `dataService.getCloseIndexMap`;
  price-only → Yahoo closes on their own calendar; baskets / pairs → their composite bars), `usePerfSparks` (first 400
  rows, progressive, cached per settings), `useSeasonalSparks`, `pathDetailFor`. Event dates via new
  `dataService.getEventDatesFor` (same lookup as `getEventReturns`).
- **UI**
  - `components/perf/Sparkline.tsx` (SVG, hover readout, ticks / highlight / day-0 line, bearish inverts colour).
  - `pages/eventlab/PathPanel.tsx` (generic detail: average / median / middle-half band / best-worst / each of the
    last 10 / in-progress, key chips, per-instance table, a note on how it ties to the table).
  - PerfFamily: a Path column on Periods / Quarterly / Monthly / Event Returns; every value cell is clickable and
    opens that cell's panel under the row.
  - Path sparklines in Top Bullish / Bearish, Upcoming and Seasonal Rank (windows) rows.
  - Toolbar **Paths** toggle (`perf-paths-toggle`), saved with templates / workspaces.

**Event pre-windows:** the path is rebased at the event (day 0 = 0%), so post-event points equal the +k cells exactly.
A pre-event point v is the move from the event back to that day, and the table's −k column is the same move the other
way, 100 / (1 + v / 100) − 100. That's exact per event and golden-tested. The panel says so under the chart.

**Verified**
- Golden `scripts/test-perf-paths.ts`: all pass. It compares against verbatim copies of the table code on prices with
  gaps:
  - all five periods + custom, sparkline and detail ends;
  - Q1–Q4 means incl. year counts, and the chained-spark segment finals;
  - 12 months (worst 2e-15);
  - event post windows (3e-15) and pre windows via the inversion (4e-15), with live events flagged;
  - 19 seasonal windows (0.0).
- tsc, vite build and hints are clean.
- Headless probe (scratchpad `verify-perf-paths.mjs`, local 5210): all pass.
  - Periods: sparklines render; PEB 3M panel +36.75% = cell; 12M via chip +81.12% = cell; highest / lowest marked.
  - Quarterly: FR Q1 +9.14% / Q3 +0.68% = cells; the Q2 panel lists every year.
  - Monthly: FRMI Jan +9.00% / Dec −51.49% = cells.
  - Events: 76 earnings sparklines; WELL +3M +9.48% = cell.
  - Sparklines in Seasonal Patterns, Upcoming and Seasonal Rank.
  - The toggle hides the column. No page errors.
