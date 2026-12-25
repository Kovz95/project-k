# The MCP connector: tools still to add, page by page

A sweep of every page of the app on 2026-12-24, to list the read and write tools the connector
(`mcp-connector.md`) should still get. Batches 1 to 4 are built (§6); the rest is a plan.

**What comes next is in `mcp-full-app-plan.md`** (2026-12-25): every button and feature of the app through the
connector, including setting things up in the app (a saved chart) and running what the pages compute. This file
stays as the record of the first pass.

## 1. How the sweep was done

From the code, not from a browser: the pages viz mounts (about 85) and the alert section's (21), every server route
(268) and every action module the bridge lists (27), set against the 38 tools the connector had. A page counts as
covered when a tool wraps the route or action its data comes from.

Each tool below names the route or action it would wrap, read from route lists, action names and route comments.
**Read the route before building its tool**: what it takes, what it answers, and what else it does.

The rules a new tool keeps are the connector's own (`mcp-connector.md` §4): it wraps a route or an action and
computes nothing itself; one that changes something goes behind `viz:write`, can't run as a job, sends what the
site's own page would, and is named on the consent page.

## 2. Read tools

| Tool | Wraps | Gives |
|---|---|---|
| `condition_history` ✅ | `condition-history-actions.getConditionHistory` | what a set of tests did before on a name or a ratio |
| `pairs_screen` ✅ | `POST /api/pairs-screen` | every pair of a group: stretch, correlation, cointegration, half-life |
| `metric_pair` ✅ | `GET /api/pairs` | one pair on any metric: the ratio's history and statistics |
| `relative_value` ✅ | `GET /api/peer-relative`, `POST /api/rv-verdict-batch` | a name against its peers on a metric, with the verdict |
| `metric_cross_section` ✅ | `GET /api/scatter`, `POST /api/batch-trailing` | up to three metrics across the workbook on a day |
| `cohort_backtest` ✅ | `POST /api/cohort-backtest` | how a group did after a start day (sorting on a metric: §4) |
| `formula_series` ✅ | `POST /api/formula` | a formula of stored series, as the formula builder computes it |
| `seasonality` ✅ | `/api/performance/seasonal-patterns`, `monthly-seasonality` | a name's calendar patterns |
| `macro_series` ✅ | `/api/macro/catalog`, `/api/macro/series` | the macro series the site holds |
| `macro_regimes` ✅ | `/api/performance/regimes` | how names did in each macro regime (the spec is the page's: a preset of `REGIME_PRESETS`, or a driver's defaults through `normalizeSpec`) |
| `yield_sensitivity` ✅ | `/api/yc/curve-ranking`, `/api/yc/sector-heatmap` | sensitivity to rates and the curve |
| `rs_ratings` ✅ | `/api/rs-ratings` | relative-strength ratings |
| `liquidity` ✅ | `POST /api/liquidity/adv` | dollar ADV, for sizing |
| `basket_index` ✅ | `POST /api/basket/series`, `/weights`, `/coverage` | a saved list as an index: its series, weights and coverage |
| `harsi_setup` ✅ | `POST /api/harsi-setup` | the HARSI setup reading |
| `setups_log` ✅ | `/api/setups-log` | the logged month-end setups and their record |
| `vs_models` ✅ | `/api/vs-models/state` | Weekly Ranks against the models |
| `nightly_hits` ✅ | `/api/alerts/hits` | what the Nightly Screens found, run by run |
| `alert_history` ✅ | `alert-history-actions`, `dashboard-actions`, `getTopTriggeredAlerts` | which alerts fired, when and how often |
| `alert_monitoring` ✅ | `audit-actions`, `scheduler-actions` (reads only) | whether the checker ran, and what it couldn't read |
| `listings` ✅ | `stock-database-actions` (reads only) | the alert database's listings by exchange, country, sector |
| `tags` ✅ | `/api/ticker-labels`, `/api/classification-overrides` | the person's own tags and classification changes |
| `data_health` ✅ | `/api/data/status`, `/api/source-health`, `/api/series-audit`, `/api/price-sources` | how fresh and how whole the data is |

## 3. Write tools (behind `viz:write`)

| Tool | Wraps | Does |
|---|---|---|
| `run_now` ✅ | the run routes of Daily Ranks, Nightly Screens, Direction Ranks, Chart says, the Setups log, Vs models | starts a scheduled job now |
| `save_daily_ranks_list` ✅ | `POST /api/daily-ranks/setups` | saves or changes a Daily Ranks list (deleting one: not yet) |
| `save_list`, `delete_list` ✅ | `POST /api/lists`, `/api/lists/:id/delete` | makes, renames or deletes a saved list, and its pairs (its Discord switch stays on the Lists page: §5) |
| `book_snapshot` ✅ | the pref `reit-viz:book:snapshots` | saves the Book as it stands (moving a name between sides is `edit_list`: a remove, then an add) |
| `mark_inbox` ✅ | `inbox-actions.markInboxRead`, `starInboxNotification` | marks read, stars (Nightly Screens' own hits: not yet) |
| `set_signal_read` ✅ | `signal-actions.setSignalRead` | which way a signal is read |
| `create_alerts` with timeframe groups ✅ | `scan-alert-actions.createScanAlerts` | alerts whose tests sit on more than one timeframe |
| `set_tag` ✅ | `/api/ticker-labels/values`, `/columns` | a tag on names (the key is the Global row id or the workbook ticker, by the page's own rule, now pure in `lib/tickerTagsCore.ts`) |
| `set_classification` ✅ | `/api/classification-overrides/:ticker` | a workbook name's classification, the person's own (a Global row: on the Universe page) |
| `add_chart_note` ✅ | `/api/annotations` | a dated note on a chart |
| `save_scan_setup` ✅ | the Scanner's template actions | a Scanner template to reuse (a preset with its list and filters, and an MTF setup, stay on the Scanner: page state a tool would make up) |
| `save_ranking_template` ✅ | `/api/ranking-templates` | a ranking template (a Stock Screener preset holds the page's own condition objects: not built, see §5) |
| `log_setup` ✅ | `/api/setups-log` | starts a Setups log on a group |
| `exclude_names` ✅ | `/api/excluded-tickers` | names hidden from the lists, or put back (never the clear-all route) |

## 4. Needs server work first

These pages compute in the browser or its workers, so there is no route to wrap:

- **Research's optimizers and Evaluate modes** (26 registry entries: 16 with Optimize, 19 with Evaluate, 21 with
  Screen). A server-side runner, as Daily Ranks, Direction Ranks and the Nightly Screens workers run client code,
  then a tool per mode. Page by page, most used first.
  - **The runner is there (2026-12-25):** `server/alerts/research.ts` holds a run per page (`RESEARCH`), run in the
    Nightly Screens' worker through a try (`POST /api/alerts/try { screenId: "research-…", spec }`), which answers
    the page's rows as `data` in place of hits. One at a time, never beside a nightly run, nothing stored.
  - **MA Cross, Optimize: done (2026-12-25), `ma_cross`.** The page's settings are a module
    (`client/src/lib/maCrossDefaults.ts`) the page and the tool both read; the run is the page's
    (`runMaCrossItem`, `runMaSweep`). Signals: crossover and price cross, on names. Not yet: the page's other
    signals (slope, combo, triple, indicator), pairs, a metric as the input series, its Evaluate and Screen modes.
  - **A page joins by** moving its settings' defaults into a pure module its component reads, adding its run to
    `RESEARCH` (rows slimmed in the worker), and a tool that builds the spec from those defaults.
  - **RSI Regime, Optimize: done (2026-12-25), `rsi_regime`** (`client/src/lib/rsiRegimeDefaults.ts`,
    `runRsiRegimeItem`). Zone and transition signals, on names. Not yet: pairs, a metric as the input, the hourly
    frequencies, Evaluate and Screen.
  - **Oscillators, Optimize: done (2026-12-25), `oscillators`** (Stochastic and EWO). Its Stochastic sweep was
    written inside the page's component: it moved, as it stood, to `client/src/lib/oscillatorsRun.ts`, which the
    page calls (`docs/mcp-connector.md` says how the move was checked). Not yet: pairs, baskets, a metric as the
    input, W/D, M/D and hourly, Evaluate and Screen.
  - A page whose sweep is inline joins the same way: move the block to a module with only its exits changed, run
    the old block against the module before deleting it, then the defaults module, the run and the tool.
  - Next in the Research hub's order: ROC, Slow Stoch, HARSI, Momentum, Z-Score, Combo, TVA.
  - **Found in the page while building it, fixed 2026-12-25** (each changed the optimizer pages' own results):
    - *Date presets.* `createDateRangeFromPreset` (`lib/forwardReturns`, ten optimizer pages and their nightly
      screens) stepped a preset's trading-day count back in calendar days: 10Y read 2,520 days, about 6.9 years; 1Y
      about 8 months. A preset is calendar time now. A nightly screen saved on a preset reads the longer window
      from its next run.
    - *Relative to peers, in Optimize.* `computeForwardProfile` took the peers' benchmark and never read it, so MA
      Cross's and ROC's Optimize (and Grid) answered the name's own returns on either basis. It reads it now, by
      Evaluate's rule, on the daily bars the returns are read on (`lib/peerBenchmark`): MA Cross's weekly and
      monthly runs had handed over a benchmark on the signal's bars, and ROC's none. `ma_cross` offers `basis`.
- **`run_screen`**: any of the Nightly Screens' roughly 40 adapters run once on demand. **Done (2026-12-25) for a
  saved screen and for the Trend Template on names given:** `POST /api/alerts/:id/try` and `POST /api/alerts/try`
  run an adapter in the screens' worker and store nothing (`server/alerts/tryRun.ts`). The other kinds run once
  saved on their page: each page builds its spec inside its component, so a tool can't send what the page would
  until that builder is a pure module (page by page, with the Research runner below).
- Weekly Ranks, Pair Rank, Rank Matrix, Correlation, PCA, Similar Setups, Analogs, Sigma Snapshot, Price Action and
  the walls.
- **Found while building batch 2** (the route is there, but doesn't answer what its page shows):
  - *The relative-value verdict* (Attractive / Neutral / Expensive). **Done (2026-12-25):** the maths moved to
    `shared/rvVerdict.ts`, `/api/rv-verdict-batch` runs it, and `relative_value` takes `growth_metric`.
  - *Returns around events.* **Done (2026-12-25):** `/api/performance/event-returns` runs the page's own kernel
    (`fillEventStats`, windows in trading days) on the page's checked dates (`shared/reportedPrints`,
    `shared/reportedExDates`), and `event_returns` wraps it. It had read `events.json` as a list of dates per name,
    found none in the file's `{ earnings, ex_dividend }` shape, and answered zero events for every name.
  - *Sorting on a metric* (quintiles, IC). **Done (2026-12-25):** the Scatter page's backtest moved, unchanged, to
    the pure `client/src/lib/planeBacktest.ts`; the page calls it, and `quintile_backtest` runs it on the same
    samples (`/api/scatter-backtest`). No new route.
- **Pausing one alert**: **done (2026-12-25).** The alert engine has it (migration 034, `alerts.paused`; the
  checker's alert query leaves a paused alert out; `AlertService.SetAlertsPaused`), the Alerts page has a
  Pause / Resume button, a "Paused" tag and a State filter, and the tool is `pause_alerts`. Not built: pausing
  every alert a filter matches in one press (the page pauses one at a time; the tool takes up to 50 ids).

## 5. Stays off

Discord channels, webhooks and test sends, and a list's Discord switch (turning it on sends messages); the scheduler's start, stop and run; uploads and wipes; deleting or
renaming a ticker; the data-mode switch; the price-source and workbook-price decisions; clearing audit data; push
devices; the connector's own grants. Each is either a secret, a way to break the data, or a way to message people.

Also off, for another reason: saving a Stock Screener preset, a Scanner preset or a multi-timeframe setup. Each
stores the page's own state (condition objects, filters, groups) that a tool would have to invent; they are saved
on their pages. A tool for one would first need the page's builder moved into a pure module both can call.

## 6. Order, and what is done

1. **Done (2026-12-24):** two fixes to shipped tools, then `run_now`, `condition_history` and `pairs_screen`.
   - `edit_list` and `saved_lists` follow the one-list change: a saved list is edited in viz, never through its
     copy in the alert app.
   - `save_nightly_scan` and `create_alerts` leave out the names a valuation scan couldn't check, as the Scanner's
     dialog does.
2. **Done (2026-12-25):** ten valuation and performance read tools (`metric_pair` to `liquidity` in §2).
   `macro_regimes` waits for a design of its spec; the verdict, event returns and metric sorting moved to §4.
3. **Done (2026-12-25):** `save_list`, `delete_list`, `save_daily_ranks_list`, `mark_inbox`, `set_signal_read`, and
   timeframe groups in `create_alerts`. Also the units fix for four of batch 2's tools (`/api/metric-units`).
   Still to build from §3: `book_snapshot`, `set_tag`, `set_classification`, `add_chart_note`, `save_scan_setup`,
   `save_screen_preset`, `log_setup`, `exclude_names`.
4. **Done (2026-12-25):** the ten read tools left in §2 (`basket_index` to `data_health`). `setups_log` answers
   an entry as logged: its forward record is scored on the page from prices and isn't in the tool yet. Only
   `macro_regimes` is left in §2.
5. **Done (2026-12-25):** the eight write tools left in §3 (`book_snapshot`, `set_tag`, `set_classification`,
   `add_chart_note`, `save_scan_setup`, `save_ranking_template`, `log_setup`, `exclude_names`). None deletes.
   Left out on purpose: a Stock Screener preset, a Scanner preset and an MTF setup (each holds page state).
6. **Done (2026-12-25):** `run_screen`, for a saved screen and the Trend Template (§4).
7. **Done (2026-12-25):** `macro_regimes`. Its spec needed no new design: the page's presets and
   `normalizeSpec` are in `shared/macroRegimes.ts`. Nothing is left in §2. Two regimes crossed (`spec2`), the
   walk-forward check of the regime rank and the sensitivity grid aren't in the tool.
8. **Done (2026-12-25):** the pause for one alert (§4), engine, page and tool.
9. **Done (2026-12-25):** the Research runner and its first page, `ma_cross` (§4). Since the same day `ma_cross`,
   `rsi_regime` and `oscillators` are `research_optimize` (`docs/mcp-full-app-plan.md`, B2): the runs are the same.
10. Next: the other Research pages one by one (§4 says how a page joins), which also gives `run_screen` its other
    kinds.
