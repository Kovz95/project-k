# Nightly screen alerts — plan

> Since 2026-12-11 the results arrive in the Stock Alerts Inbox and the page is Stock Alerts › Nightly Screens;
> the bell and its own inbox are gone (`alerts-research-setups-overlap-plan.md`, Step 2).

Status: **PLAN, not started** (2026-10-09). In-app notifications only.

## What it does

Any screener's current settings can be saved as an **alert** ("Alert me" next to the presets bar). Every night, after the evening price update, the server runs every alert's screen with those settings. It compares the results with the previous run and posts only what is **new** to an in-app **Alerts inbox**. A badge in the nav shows the unread count. Clicking a hit opens the screen (or the chart) on that name.

Nothing needs to be open: the run happens on the server.

## The core problem, and the approach

Almost every screener computes **in the browser** (page code or Web Workers), loading data through browser-only loaders (`dataService`, `tickerData`, `fetchTickerOHLCV`: fetch + IndexedDB). The server cannot press "Run".

The maths is mostly **not** the problem. Most engines are pure TypeScript over plain arrays, and the server already imports client libs (`server/pairsScreenExtras.ts` imports `@/lib/maSlope`; esbuild and tsx honour the `@/` paths). The browser-only part is the **data loading**.

So the approach is **one engine, two loaders**:

1. **A server data module** (`server/screenData.ts`). It serves the same shapes the client loaders return (`{time,value}[]` metric series, OHLC bars, close series, A/B pair ratios, baskets, macro statics, cached Yahoo bars), read straight from `DATA_DIR` (ticker RLE files, `dates.json`, `yahoo-cache`, `data/macro`). It is parity-tested against the client loaders on the same data.
2. **Per-screen adapters** (`server/alerts/adapters/<screen>.ts`). Each one is: config → load data via (1) → call the **same** engine module the page uses → return hits.
3. Where a page's engine is written **inline in the page** (7 screens), it is first extracted into `client/src/lib/<screen>Engine.ts`, with the page calling that module. The page and the server then run identical code, and parity holds by construction.

I considered running the real pages nightly in headless Chrome on the server instead, and rejected it. It is heavy on the box (~0.5 GB per Chrome), slow, breaks whenever the UI changes, and still needs per-page "run and export results" hooks. Extraction also leaves the pages' engines testable, which pays off beyond alerts.

## Alert model

```
alerts      id, name, screenId, config (JSON: the page's existing preset capture()),
            enabled, mode ("new" | "every"), cooldownDays, createdAt, lastRunAt, lastStatus
alert_runs  id, alertId, ranAt, dataDate, hitCount, newCount, ms, error
alert_hits  id, alertId, runId, key, subject, label, direction, date, detail, link, firstSeenAt, readAt
```

These are new SQLite tables next to `prefs`. The ticker-renames tool gets them added to its table list.

- **config** is exactly what the page's `PagePresets` `capture()` already produces. So "Alert me" = save the current settings, and "Edit alert" = open the page with that config applied (the same path as loading a preset). No new config formats.
- **Universe** (workbook / basket / list / pairs) lives inside the config as today. Baskets are resolved at run time, so a live basket keeps the alert current.
- **Hit identity (`key`)** comes from each adapter and is the basis of "new". For event screens it is subject + signal + event date (e.g. Wall Scan's existing `wallScanHitKey` minus the distance text; Pattern `ticker|type|endTime`; Gap Fill `ticker|direction|gapDate`). For **state/ranking** screens (Macro Sensitivity, Setups, Fib, Pair Rank) it is subject + state, so the alert fires when a name **enters** the list or state, not every night it stays there.
- **"New"** = a key not seen in the last `cooldownDays` (default 5 trading days). This stops a signal that flickers in and out from re-alerting daily. Mode `every` posts every hit every night, for watchlist-style alerts.

## Nightly run

- **When:** 22:45 UTC, after the price extension (22:15 UTC) has added the day's bar. Also after a workbook upload finishes (debounced, like the extension), plus a **Run now** button per alert and for all alerts.
- **How:** alerts run sequentially with `yieldToLoop()` between names, so the server stays responsive. Heavy screens (MTF, Universal, N×N pairs) run in a `worker_threads` worker, keeping them off the request loop. Reads take the data read lock.
- **Each run** stores its hit count, new count, duration and any error. A failing alert shows a red status in the inbox instead of failing silently.
- **Budget:** about 40 alerts in under ~10 min on the Vultr box. Per-screen costs from the inventory: most are per-ticker loops over about 100 names (seconds). The N×N pair screens are capped as on the page. Universal uses its cheap `refreshFiringStatus` path, not a full re-sweep.

## In-app notifications

- **Alerts inbox** at `/alerts`:
  - new hits grouped by day, then by alert, with unread ones bold;
  - filters by alert or screen, "mark all read", and a run-history drawer;
  - each alert's enable/disable, cooldown, mode and Run now.
- **Nav badge** with the unread count (polled every 5 min plus on window focus), and a toast once per day on first app open: "7 new alert hits".
- **Click a hit:** opens the screen with that alert's config applied and the row highlighted, or the chart (single name or A/B ratio) when the screen has no row view.

## Screen-by-screen (from the inventory)

| # | Screen | Engine today | Work for an adapter | Hit key | Phase |
|---|---|---|---|---|---|
| 1 | Wall Scan | pure (`wallScan.scanSeries`) | loader only | ticker\|kind\|label\|date | 1 |
| 2 | MA Slope | pure (`maSlopeSweep.runUniverseScan`), loader inside `scanOne` | inject loader | ticker + last inflection date | 1 |
| 3 | Pattern Screener | pure detectors, loop inline | move loop to lib | ticker\|type\|endTime | 1 |
| 4 | Levels & Trendlines breakouts | pure `keyTechnicals`/`srLevels`, loop inline | move loop to lib; add presets (workspace-only today) | ticker\|subtype\|crossDate | 1 |
| 5 | Optimizers' current signal (MA Cross, RSI Regime, Oscillators, SlowStoch, HARSI, TVA, ROC, Momentum, Range, Auto-TL, Combo, Z, DualMA) | pure sweeps | one shared adapter over the pinned "Screen this config" | ticker + config + signal date | 1 |
| 6 | Attribution Screener | nearly pure (one helper pulls in dataService) | split `buildRollingPath` out | ticker + state + start | 1 |
| 7 | MTF Setups | pure engine; `mtfData` mixes loaders + helpers | split file; hourly needs Yahoo intraday on the server | key + lastFiredLabel | 2 |
| 8 | Macro Sensitivity | pure, zero imports | loader | ticker + crossing (threshold / rank) | 2 |
| 9 | Fibonacci | pure | loader | key + level touched | 2 |
| 10 | Pair Rank | pure | loader | pair + verdict | 2 |
| 11 | Correlation dislocation | pure maths, loaders in the same file | split file | a\|b\|kind | 2 |
| 12 | Seasonality "upcoming" | already a server route | call it | ticker + window start | 2 |
| 13 | Stock Screener (single + pairs) | single inline in a 3.4k-line page; pairs on the server | extract `evaluateCondition` | ticker (+ match date) | 3 |
| 14 | Scanner | module-level pure fns in the page | move to lib | ticker or A/B + signal + bucket | 3 |
| 15 | Pair Screener | inline OLS/ADF/backtest | extract | A/B + z state | 3 |
| 16 | Gap Fill | inline | extract | ticker\|direction\|gapDate | 3 |
| 17 | Short Interest / Ratings / Sentiment | inline thresholds | extract | ticker + state | 3 |
| 18 | P/D Screener | mixed (server route + inline) | extract `runScreen` | ticker + verdict | 3 |
| 19 | Setups Screener (analogs) | pure kernel, orchestration in page | extract; global 9.4k universe is the cost ceiling | ticker + rank band | 3 |
| 20 | Universal Hit-Rate | worker-safe kernel, tangled with a React file + dataService | untangle `buildBacktestResult`; use `refreshFiringStatus` | subject\|signal\|preset\|dir + lastSignalDate | 4 |

Left out on purpose:
- **Liquidity Capacity:** it changes too slowly to alert on.
- **The views/rankings** (Heatmap, Ranking, Rerate, Weekly Ranks): they are not screens. Threshold alerts on them can come later.

## Phases

- **Phase 0 — plumbing (no screens yet).**
  - `server/screenData.ts` and its client-parity tests.
  - Alert tables, the API (`/api/alerts` CRUD, run, hits, read marks, unread count), the runner and scheduler.
  - The `/alerts` inbox, the nav badge and the daily toast.
  - The "Alert me" button inside `PagePresets`: every page with presets gets it, enabled only when the screen has an adapter (otherwise disabled, with "coming soon").
- **Phase 1 — six cheap, pure screens** (rows 1–6). Each is verified by running the same config in the browser page and in the server adapter on the same data date. **The hit sets must be identical.**
- **Phase 2 — rows 7–12.**
- **Phase 3 — the inline pages (rows 13–19).** Each extraction is its own commit, with the page re-verified unchanged (same results before and after).
- **Phase 4 — Universal.**

Each phase ships and is verified on prod before the next starts.

## Verification

- **Loader parity.** For a sample of tickers × metrics, `screenData` output must equal the client loader output (same dates, same values). This includes the price-extension tail and pair ratios.
- **Adapter parity.** For each screen, the page and the adapter run one saved config on the same data, and the hit keys must match exactly. This becomes a repeatable `verify-alerts-<screen>.mjs` suite.
- **Diff logic.** Seed two runs: hits that persist stay quiet, new ones post, and the cooldown suppresses flicker.
- **Prod.** Create a throwaway alert, Run now, check the inbox, then delete it. As with past prod runs, snapshot the stores before and after.

## Open questions for you

1. Which screens matter most? I'd start with Phase 1 regardless, but can reorder (e.g. pull the Stock Screener forward).
2. Should the default be "new only, 5-day cooldown"?
3. How long to keep history: 90 days of hits?
