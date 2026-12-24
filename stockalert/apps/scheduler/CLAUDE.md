# `apps/scheduler/` — Go Scheduler Worker (Asynq)

## What This Service Is

The scheduler is an **Asynq-based Go worker** that processes stock market price updates and alert evaluations across 50 global exchanges. It runs four task types (`task:daily`, `task:weekly`, `task:monthly`, `task:hourly`) and a **schedule loop** that enqueues those tasks every 15 minutes with DST-correct timing. (Monthly only enqueues on the last trading day of the month, so its queue is legitimately empty most of the month.)

This is the Go port of the original Python scheduler, using Asynq for task queuing and go-talib for indicator computation.

---

## How It Fits Into The App

```
Schedule Loop (every 15 min)
  → Checks which exchanges are open (FMP API + calendar)
  → Enqueues tasks with ProcessAt (future run time) and Unique (dedup)
      → Asynq worker picks up tasks at ProcessAt time
          → Fetches prices from FMP API
          → Upserts prices to PostgreSQL
          → Loads alerts from DB
          → Pre-warms OHLCV cache
          → Evaluates alert conditions via expr/indicator packages
          → Sends triggered alerts to Discord (economy-based routing)
          → Writes audit records (bulk COPY)
          → Updates scheduler status in app_documents table
```

**External dependencies:**
- **PostgreSQL** — price data, alerts, audit records, status, Discord routing config
- **Redis** — Asynq task queue
- **FMP API** — price data fetching (daily, weekly, hourly candles)
- **Discord Webhooks** — alert notifications and job status updates

---

## Directory Structure

```
apps/scheduler/
├── cmd/
│   ├── worker/          # Main worker entry point (starts Asynq server + schedule loop)
│   ├── listqueue/       # CLI: inspect Asynq queue (scheduled, pending, active tasks)
│   └── resetqueue/      # CLI: purge all tasks from Asynq (requires --yes flag)
├── internal/
│   ├── config/          # Environment-based configuration (env vars → Config struct)
│   ├── handler/         # Task handlers (daily, weekly, hourly) + shared Execute() logic
│   ├── price/           # FMP API client, price updater, candle timing detection
│   ├── schedule/        # Schedule loop (enqueues tasks every 15 min)
│   ├── status/          # Status manager (writes heartbeat to app_documents table)
│   └── tasks/           # Task type constants and Payload struct
├── Dockerfile           # Multi-stage build (golang:1.24-alpine → alpine:3.21)
├── go.mod               # Module: stockalert/apps/scheduler
└── README.md            # Operational guide (concurrency, rate limiting, troubleshooting)
```

---

## File-by-File Breakdown

### `cmd/worker/main.go` — Entry Point

The main binary that starts everything:

1. Connects to PostgreSQL with retry logic (30 attempts, 2s backoff)
2. Creates all dependencies: indicator registry, alert checker, Discord router/notifier, FMP client, price updater
3. Starts Asynq server with configurable concurrency
4. Registers three handlers: `task:daily`, `task:weekly`, `task:hourly`
5. Starts schedule loop in a background goroutine
6. Sends Discord "worker online/offline" notifications on lifecycle events (one per cadence webhook), and records one "Worker online" / "Worker stopped" event for in-app System channels
7. Uses structured JSON logging (slog)

### `cmd/listqueue/main.go` — Queue Inspection

Prints a table of scheduled, pending, and active tasks. Useful for verifying task state without Asynqmon. Uses page size 500 to show all ~150 tasks (50 exchanges x 3 timeframes).

### `cmd/resetqueue/main.go` — Queue Reset

Purges all tasks from Asynq (scheduled, pending, retry, archived, completed). **Requires `--yes` flag** for safety (dry-run by default). Use when Redis has stale or corrupt task data.

### `internal/config/config.go` — Configuration

Loads all settings from environment variables. Provides typed accessors and defaults. See [Environment Variables](#environment-variables) below.

### `internal/tasks/types.go` — Task Types

Defines constants and the shared `Payload` struct:

```go
const (
    TypeDaily  = "task:daily"
    TypeWeekly = "task:weekly"
    TypeHourly = "task:hourly"
)

type Payload struct {
    Exchange  string
    Timeframe string
}
```

### `internal/handler/common.go` — Shared Handler Logic

The `Common` struct holds all dependencies. The `Execute()` method is the main job lifecycle, called by all three handlers:

1. Check if hourly job should run (`calendar.IsExchangeOpen`)
2. Notify Discord job start, and record it for in-app System channels (`Common.System`)
3. Update prices via `Updater.UpdateForExchange()`
4. Load alerts from DB (with timeframe variant matching: `"daily"/"1d"`, `"weekly"/"1wk"`, `"hourly"/"1h"`)
   - Daily/weekly/monthly: check the alert tickers have the session's daily bar (`freshness.go`; session = `calendar.LastFinalSession`). If most are one session behind (FMP late), return `ErrSessionBarMissing`: the worker's `RetryDelayFunc` re-runs the job in 15 min, up to 4 times. Otherwise alerts with a stale ticker get a "no price data" result through `alert.WithPrecheck` instead of evaluating yesterday's bar again.
5. Pre-warm price cache via `Checker.PreWarmCache()`
6. Evaluate alerts via `Checker.CheckAlerts()` with trigger callback
7. Trigger callback accumulates Discord embeds and queues the same alert for the in-app inbox (`Common.Inbox`, nil when `INBOX_ENABLED=false`)
8. Flush the inbox first (`flushInbox`: one DB transaction on its own 30 s timeout, errors only logged), then the accumulated embeds
9. Report success/error to status manager, Discord and `Common.System`

**In-app System channels** (`Common.System`, an `inbox.SystemRecorder`; nil when `INBOX_ENABLED=false`): every status message the Discord status webhooks get (job started, complete with price/alert counts, skipped by the session-bar recheck, failed) is also recorded, whether or not a status webhook is configured. `inbox.Store.WriteSystem` stores an event only for channels with a `system` rule that takes its level and timeframe, so nothing is written until such a channel exists. `Record` runs on its own 10 s timeout, detached from the job's context, and only logs errors: it never fails or delays a job beyond that. Hourly runs skipped because the exchange is closed send nothing, as on Discord.

**Shadow mode:** When `SCHEDULER_SHADOW_MODE=true`, writes triggered alert IDs to JSON files for Go-vs-Python comparison.

### `internal/handler/daily.go`, `weekly.go`, `hourly.go` — Task Handlers

Thin wrappers that implement `asynq.Handler`. Each unmarshals the `Payload` and delegates to `Common.Execute()`. Hourly handler checks `calendar.IsExchangeOpen()` and returns `SkipRetry` if market is closed, except within `hourlyCloseGrace` (30 min) after today's close (`calendar.ClosedWithin`), so the session's last candle (NYSE 15:30–16:00, run 16:10) is evaluated.

### `internal/schedule/scheduler.go` — Schedule Loop

Runs every 15 minutes. For each cycle:

- **Daily:** Enqueues with `ProcessAt(market close + 40min)`, `Unique(12h)` (Buenos Aires +150, Budapest and Mexico +90, Indonesia +360 provisional: `calendar.DailyRunOffset`). Only on trading days. A scheduled (not "Run now", `Payload.Manual`) daily/weekly/monthly task that fires after the close but before the bar is final was queued before its run time moved; it finishes as a no-op so its uniqueness lock is released and the next cycle re-queues it (`internal/handler/early.go`). Half-days use the REGULAR close + 40 (FMP's bar isn't final at the early close + 40; see `calendar/daily_final.go`).
- **Weekly:** Same as daily, but only on Fridays.
- **Hourly:** Enqueues with `ProcessAt(candle close + 10min)`, `Unique(1h)`. Only when exchange is open **and** some alert on that exchange needs hourly bars (`internal/hourlyneed`, built on the shared `alert.NeedsHourly` / `alert.ReadTickers`); otherwise no task and no FMP candle probe (logged as `hourly_skipped_no_alerts`). Nothing happens at alert-creation time: a new hourly alert is picked up by the next 15-min cycle. A stopped (paused) hourly queue stays stopped. The scheduler gRPC service applies the same rule for the Scheduler Status page's hourly rows and its Start button (`apps/grpc/scheduler_service/hourly_need.go`).

Uses FMP API to fetch real market hours (with fallback to calendar). `nextHourlyRunTime()` probes FMP to detect actual candle duration (handles lunch breaks, 30min/15min candles for non-US exchanges). The session's last candle is capped at the session close (`calendar.CapAtSessionClose`, half-days included), so NYSE runs at 10:40, 11:40, …, 15:40 and 16:10. When FMP's newest candle is too old to time from (e.g. just after the open, before today's first candle is published) it falls back to `calendar.NextHourlyCandleClose` rather than enqueueing a past time that would run at once on yesterday's bars. The scheduler gRPC service uses `calendar.NextHourlyCandleClose` for the status page's Next Run and the Start button.

"Task already exists" errors are expected (due to Unique dedup) and logged at Debug level.

### `internal/price/updater.go` — Price Updater

Orchestrates FMP API calls and bulk price upserts:

- **Daily:** INCREMENTAL (`daily_incremental.go`). A ticker with stored bars in the last 30 days fetches only its last 15 bars (`timeseries=15`). When the overlapping closes disagree (a split or back-adjustment, rel tol 2e-4, newest stored bar skipped) or fewer than 2 overlap, its whole history is downloaded (`FetchDailyRange` from `calendar.HistoryStartDay`, 2003-01-01: nothing older is kept, and every daily writer drops older bars and dividends, `calendar.BeforeHistoryStart`; FMP's endpoint without `from` gives only 5 years). Then `rewriteHistory` (`history.go`) deletes the stored days FMP no longer has (unless over a tenth of the download, which looks like a broken download), and replaces every weekly and monthly bar with ones built from it (`replaceWeeks` / `replaceMonths` also delete the stored periods the new set lacks). The ticker's dividends are downloaded again too. A new ticker (nothing stored) gets the whole history. A ticker with no bars in the last 30 days gets a 15-bar tail: the whole history only if FMP has a day after its newest stored one that the writers would store (a gap), else nothing changes (`stopped`). Until 2026-12 the downloads were 750 bars, and before that the whole history stopped at 2021-03-01. FMP bills bandwidth: never go back to full-history-every-run. Daily bars are written one statement per ticker (`BulkUpsertDailyPrices`, which skips rows that didn't change). Logs `daily FMP fetch tail=… whole_history=… failed=… stopped=…`.
- **Price history check** (`history_check.go`): once a month, in the worker, with its own FMP client at one request a second (~3 h a pass). It compares each ticker's first stored bars with FMP's for the same 30 days, asking from 14 days before them. When the level differs (median ratio off by over 0.5%), it rewrites the whole history as above, at most 2,000 tickers a pass. When FMP has bars before the first stored one (`short`: the Price Database's manual update still writes 750), it counts it, and with `PRICE_BACKFILL=1` deepens it the same way. Then it rebuilds a ticker's weekly or monthly bars when one stored bar isn't what its dailies give by the one rule (any field or its stamp), a finished period is missing, or a stored one has no daily bar (`rebuildPeriods`, `period_rebuild.go`). Progress and counts are in `app_documents` `price_history_check` (`current` resumes after a restart, `last` = the last finished pass). `PRICE_HISTORY_CHECK=0` turns it off. When FMP refuses a request (`ErrFMPRefused`: a 429 the retries didn't clear, a 401 or 403, or an `Error Message` body such as the plan's bandwidth limit, which the daily jobs share), the pass stops at that ticker, uncounted, and the loop (check, backfill, dividend calendar) leaves FMP alone for a day, then resumes there (`pauseIfRefused`). Logs `FMP refused a request; pausing`.
- **The backfill** (`PRICE_BACKFILL=1` in `/opt/stockalert/.env`, default off; `reit-viz/docs/one-price-source-plan.md` step 2): runs once, in the same loop, before any check, and the check waits for it. Every listed ticker's history since 2003 (`calendar.HistoryStartDay`; the database keeps nothing older) and its dividends since then are written over the stored ones, as a split rewrite does. Progress and counts in `app_documents` `price_backfill` (`deepened`, `days_added`, `empty` = FMP has no bars, `dividends`); a finished one never runs again. **Ran 2026-12-17**, 07:41–13:44 UTC: 10,575 deepened, 467 empty, 0 failed, 30.7M daily bars and 321k dividends added. `PRICE_BACKFILL=1` stays set on prod, so the monthly check deepens a history stored short. `server-price-backfill.yml` (repo root) shows Postgres's settings and the tables' sizes, takes a `pg_dump` of the price tables to `/opt/backups/stockalert`, sets or clears the switch (`start` / `stop`) and vacuums (`PARALLEL 0`: Docker's /dev/shm is 64 MB, too small for a parallel vacuum's `maintenance_work_mem`).
- **Dividends** (table `dividends`, migration 025): FMP's per-ticker history (`/historical-price-full/stock_dividend/`), written whole by the backfill and by every whole-history download (a split changes the adjusted amounts). The same loop reads FMP's dividend calendar once a day (`/stock_dividend_calendar`, 21 days back to 60 ahead, one request for every market) and stores the listed tickers' rows (`app_documents` `dividend_calendar`). `amount` is FMP's `adjDividend` (split-adjusted like the bars), else the declared amount. One row per ticker and ex-dividend day: FMP lists a regular and a special dividend going ex the same day as two rows (Toyota's ¥100 + ¥5 on 2020-09-29; 198 names on 2024-03-28, mostly Tokyo), and the day stores their sum (`dividendArgs`; until 2026-12-18 the last row won). The **dividend refresh** reads every listed ticker's dividends again once per `dividendRefreshVersion`, after the backfill and before any check (`app_documents` `dividend_refresh`: `checked`, `dividends`, `summed`, `version`); version 1 stores those sums. viz's copy of the store (`reit-viz/server/bars`) reads them.
- **The period rebuild** (`period_rebuild.go`; `reit-viz/docs/one-price-source-plan.md` step 7): once per `periodRebuildVersion`, in the same loop after the dividend refresh and before the check (which waits for it), every ticker with stored daily bars, listed or retired (`LastDailyPerTicker`), has its weeks and months compared with the one rule (`calendar.WeeklyBars` / `MonthlyBars`) on its dailies, and where any stored one differs, a finished one is missing, or one inside the dailies' span has no daily bar, every week (or month) of the span is written again (`replaceWeeks` / `replaceMonths`). Bars stored before the first daily stay. On a calendar the worker doesn't know (a series without metadata) the newest week and month are left unless the ticker stopped 14 days ago. No FMP; a 10 ms pause after each ticker. Progress and counts in `app_documents` `period_rebuild` (`weeks_differ`, `weeks_missing`, `weeks_rebuilt`, `weeks_removed`, the same for months, `version`); `server-price-history.yml` shows it. Raise the version after changing the rule. Version 1 (2026-12-19): viz's periods check had found 13,076 stale weeks and 368 stale months, mostly in retired tickers, 1,232 retired tickers without months and 3,778 months missing inside histories, and the rule began opening a period at its first open above 0.
- **Revised days** (`revised_periods.go`, 2026-12-21): every daily job stores its tail of the last 15 bars again, so FMP's later revisions of a finished day (most often its volume, sometimes its close, high or low) land in `daily_prices`. The weekly and monthly jobs build a period once, after it ends, so the job then builds the finished weeks and months its tails reach (from the week, or the month, its tail begins in) by the one rule from the stored dailies, and writes those that differ from the stored bar or aren't stored; an unchanged one isn't written. A whole-history download is left to `rewriteHistory`. Logs `rebuilt weeks and months whose days were revised`. viz's periods check had found 1,948 such weeks, the newest finished week of markets whose Monday run had read Friday's bar again; three days later 3 were left. A tail's first day is the earliest of its rows: FMP sends the newest first, and until 2026-12-24 the job read that one, so a finished week begun in the month before (and that month) was never built again (the 3: weeks ending 2026-12-04, a day of which the 12-23 run stored revised). `server-price-history.yml` lists the job's log lines (time, exchange, weeks, months) and counts, by week and exchange, the stored weeks whose volume isn't their days' sum.
- **Reference series and listing currencies** (`reference.go`; `reit-viz/docs/one-price-source-plan.md` step 5 part 3): series viz reads that aren't listings, kept in the same price tables so viz's copy of the store syncs them: `^GSPC`, `^TNX`, `^VIX`, `VXX` (NYSE's calendar), `BTCUSD`, `ETHUSD` (`calendar.ExchangeCrypto`: a UTC day, every day) and an FX rate (`calendar.ExchangeFX`: FMP's day ends 17:00 New York, Monday to Friday, no holidays) for every currency the listings are quoted in, plus the 15 viz used before (`baseFXCurrencies`). A rate is the currency's market-convention quote against the dollar (`fxPair`: `EURUSD`, `GBPUSD`, `AUDUSD`, `NZDUSD`; `USDJPY`, `USDARS` and so on for the rest): FMP rounds the other direction to six decimal places (`IDRUSD` 0.000054) and its `ARSUSD` was wrong in June 2024, so viz inverts the held quote instead. Migration 028 deleted the inverted rates stored on the first day. The two series "exchanges" are in `calendar/series.go`: in no schedule, only final-bar and week rules (`calendar.WeekClosed`: a crypto week ends Sunday). Its own goroutine and FMP client (one request a second): every 15 minutes it refreshes each calendar's group once its session's bar is final (`calendar.LastFinalSession`), through `Updater.UpdateTickers` weekly then monthly (the jobs' tail-or-whole-history refresh), and asks again for the series still without the session's bar until 3 hours after it was due. Once a week it reads every listing's quote currency from FMP's profiles, 200 a request, into `stock_metadata.currency` (migration 027; FMP's spelling: `GBp`, `ZAc`, `ILA` are minor units), which `GetFullStockMetadata` returns. A rate FMP has no bars for is listed as `missing`. Document `app_documents` `reference_prices`; `server-price-history.yml` shows it. `REFERENCE_PRICES=0` turns it off.
- **Kept series** (`kept.go`; `reit-viz/docs/one-price-source-plan.md` step 8 part 2): names viz asked for that FMP has and no listing holds, recorded `pending` in `kept_series` (migration 031) by price_service's `KeepDailyBars`. Its own goroutine and FMP client (one request a second): every 5 s it fills up to 20 pending names through `UpdateTickers` "daily" (for a ticker with nothing stored: its whole history since 2003, weeks and months by the one rule, dividends) and marks each `kept`, or `none` when FMP has no bars (a lone name whose fill fails three times too; a batch failing whole leaves FMP alone for an hour). Every 15 minutes it refreshes the kept names asked for in the last 180 days once their calendar's session bar is final (`refreshGroup`, shared with the reference loop), on the calendar `calendar.KeptSeriesExchange` gave them (`calendar/kept.go`; `ANYDAY` for an unknown market: a day is final once it has ended everywhere, every day can be a session). Its document, `app_documents` `kept_series`, holds counts only: the names are what someone looked at, and the workflow logs are public. Off with `REFERENCE_PRICES=0`.
- **`price_ticker_changes`** (migration 025): statement triggers on `daily_prices`, `weekly_prices`, `monthly_prices` and `dividends` note each ticker any writer changes (`changed_at`), and on a delete also `deleted_at` and `history_version`, for a copy of the prices to sync from (plan step 4). No code writes it. `changed_at` is the writing transaction's start: a reader re-reads a margin before its cursor.
- **Weekly:** same incremental daily refresh, then weekly bars rebuilt from stored dailies for the last 5 weeks (all fetched weeks for a full download), `UpsertWeeklyPrice`. Monthly: same, last 3 months. Daily bars that aren't final yet (`calendar.DailyBarFinal`: before the regular close + 40) and weekend-dated bars on an exchange that never trades at weekends (`calendar.WeekendDuplicates`: every one but India's real sessions and crypto's; any stored one is deleted) are dropped before the upsert (`storableDailyRows`), weeks are Monday-to-Sunday stamped Friday (`calendar.WeekEndingFriday`), the weekly/monthly upserts replace any other row of the same week or month (one bar per period), and a week or month that hasn't finished (a manual run mid-period) is skipped rather than stored partial (`calendar.BarPeriodClosed`).
- **Hourly:** Parallel fetch (configurable concurrency), bulk upsert in 10k-row chunks via `BulkUpsertHourlyPrices`. Only the tickers an alert reads at hourly resolution (hourly timeframe, a `_hourly` operand, or an hourly mixed-timeframe group; ratio alerts → both legs) — not the whole exchange. `SCHEDULER_HOURLY_ALL_TICKERS=true` restores fetching every ticker (needed only if the hourly scanner/charts must stay fresh for all names). FMP's `/historical-chart/1hour` includes the candle still forming; `ClosedHourlyRows` (`candle_timing.go`) drops it before the upsert, so an hourly alert's `[-1]` is the hour that just closed, not 10 minutes of the next one.

Returns `PriceStats{Total, Updated, Failed, Skipped}`.

### `internal/price/fmp_client.go` — FMP API Client

HTTP client with global rate limiting and 429 retry:

- Rate limit via `FMP_MIN_INTERVAL_MS` (default 200ms = ~5 req/s)
- Retries 429 responses up to 3 times with backoff from Retry-After header
- `FetchDaily(ticker, limit)` — `/historical-price-full/{ticker}?timeseries={limit}`
- `FetchHourly(ticker)` — `/historical-chart/1hour/{ticker}`

### `internal/price/candle_timing.go` — Candle Timing Detection

Determines true candle duration for each exchange by fetching recent candles from FMP:

- Some exchanges use 30min bars (Hong Kong, Paris), some have lunch breaks (90+ min gaps)
- Fetches last 5 candles, finds minimum gap >= 15min (filters out lunch breaks)
- `ExchangeRepresentativeTicker` maps each exchange to a liquid ticker for probing (e.g. AAPL for NYSE, SHEL.L for London)
- Falls back to arithmetic timing based on `HourlyAlignment` map

### `internal/status/manager.go` — Status Manager

Writes scheduler status to `app_documents` table (key: `"scheduler_status"`):

- `UpdateRunning()` — sets status=running, records current job + heartbeat
- `UpdateSuccess()` — clears current_job, sets last_run + last_result
- `UpdateError()` — sets status=error, records last_error

Read by SchedulerService.GetSchedulerStatus for the Scheduler page's "worker status" (viz's Stock Alerts section).

### `internal/price/cache.go` — Run Cache

Simple in-memory cache tracking which tickers were updated in the current run. Not shared across jobs. Distinct from the alert checker's OHLCV cache.

---

## Shared Packages

The scheduler depends on these sibling modules via `replace` directives in `go.mod`:

| Package | Purpose | Key Exports |
|---|---|---|
| `indicator/` | 60+ technical indicators (go-talib + custom) | `Registry`, `NewDefaultRegistry()`, `OHLCV`, `IndicatorFunc` |
| `expr/` | Expression language parser + evaluator | `ParseCondition()`, `ParseConditionList()`, `NewEvaluator()`, `EvalConditionList()` |
| `alert/` | Alert evaluation orchestrator | `Checker`, `CheckAlerts()`, `PreWarmCache()` |
| `calendar/` | Market hours, DST handling, exchange schedules | `IsExchangeOpen()`, `GetNextDailyRunTime()`, `ExchangeSchedules` |
| `discord/` | Webhook notifications + routing | `Notifier`, `Router`, `Accumulator`, `StatusNotifier` |
| `database/` | sqlc-generated PostgreSQL client | `Queries`, all query methods |

See `expr/CLAUDE.md` for detailed documentation of the expression language.

---

## Environment Variables

### Required

| Variable | Description |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `REDIS_ADDR` | Redis address for Asynq (default: `localhost:6379`) |
| `FMP_API_KEY` | Financial Modeling Prep API key |

### Scheduler Tuning

| Variable | Default | Description |
|---|---|---|
| `SCHEDULER_CONCURRENCY` | `2` | Parallel Asynq jobs per worker process |
| `SCHEDULER_JOB_TIMEOUT` | `900` | Job timeout in seconds (15 min) |
| `SCHEDULER_FMP_DAILY_CONCURRENCY` | `10` | Parallel FMP fetches for daily jobs |
| `SCHEDULER_FMP_WEEKLY_CONCURRENCY` | `10` | Parallel FMP fetches for weekly jobs |
| `SCHEDULER_FMP_HOURLY_CONCURRENCY` | `10` | Parallel FMP fetches for hourly jobs |
| `FMP_MIN_INTERVAL_MS` | `200` | Min ms between FMP requests (~5 req/s) |

### Discord

| Variable | Default | Description |
|---|---|---|
| `DISCORD_SEND_ENABLED` | `false` | Enable Discord sending (`true`/`false`, `1`/`0`). The app's switches on viz's Discord pages (`discord_delivery`, `discord/delivery.go`) can turn alerts and status messages off separately at runtime |
| `DISCORD_ENVIRONMENT` | — | `PROD` or `DEV` (prefixed to messages) |
| `DISCORD_WEBHOOK_INTERVAL_SEC` | `2` | Min seconds between sends to same webhook |
| `DISCORD_WEBHOOK_DAILY` | — | Webhook URL for daily job status |
| `DISCORD_WEBHOOK_WEEKLY` | — | Webhook URL for weekly job status |
| `DISCORD_WEBHOOK_HOURLY` | — | Webhook URL for hourly job status |

### Shadow Mode

| Variable | Default | Description |
|---|---|---|
| `SCHEDULER_SHADOW_MODE` | `false` | Write triggered alert IDs to JSON for Go-vs-Python comparison |
| `SCHEDULER_SHADOW_OUTPUT_DIR` | `shadow_results` | Output directory for shadow JSON files |

---

## Key Architectural Decisions

### Task Scheduling (Not Cron)

The schedule loop runs every 15 minutes and enqueues tasks with **`ProcessAt`** (future execution time) and **`Unique`** (dedup window). This is intentional — it allows DST-correct scheduling and handles the fact that different exchanges close at different times.

- Daily/weekly: `ProcessAt(market close + 40 min)` (`calendar.DailyRunOffset`: +150 Buenos Aires, +90 Budapest/Mexico, +360 Indonesia), `Unique(12h)`
- Hourly: `ProcessAt(candle close + 10 min)`, `Unique(1h)`

### Deferred Bulk Writes

Alert evaluation collects audit records and trigger updates in memory, then flushes them in bulk after all alerts finish:

- Audit records: bulk COPY protocol
- Trigger updates: bulk `UPDATE ... WHERE id IN (...)`

This avoids per-alert round trips to the database.

### Price Cache Strategy

Two distinct caches:

1. **Run cache** (price updater): tracks which tickers were updated this run to avoid duplicate FMP calls
2. **OHLCV cache** (alert checker): pre-warmed via batch query before evaluation. One query loads all tickers for an exchange+timeframe. Not shared across jobs.

### Panic Recovery

go-talib panics when data length < period. The evaluator wraps indicator calls in `recover()` and returns an error instead of crashing the worker.

### NaN Safety

If either side of a comparison resolves to NaN (insufficient data), the comparison returns `false` — never panics, never triggers.

### Timeframe Variant Matching

Alerts in the DB may use `"daily"` or `"1d"`, `"weekly"` or `"1wk"`, `"hourly"` or `"1h"`. The handler queries for both variants when loading alerts.

### Economy-Based Discord Routing

Triggered alerts are routed to different Discord channels based on the ticker's economy (loaded from `discord_routing` table). The `Accumulator` batches embeds (max 10 per message) and the `Notifier` rate-limits sends (2s per webhook).

---

## Building and Running

### Local Development

```bash
# From project root (go.work handles module resolution)
cd apps/scheduler

# Run the worker
go run ./cmd/worker/

# Inspect the queue
go run ./cmd/listqueue/

# Reset the queue (dry run)
go run ./cmd/resetqueue/

# Reset the queue (for real)
go run ./cmd/resetqueue/ --yes
```

### Docker Build

The Dockerfile uses a multi-stage build. Context **must be the repo root** (not `apps/scheduler/`):

```bash
# From project root
docker build -f apps/scheduler/Dockerfile -t scheduler .
docker run --env-file .env scheduler
```

The Dockerfile copies only needed modules (alert, calendar, database, discord, expr, indicator, apps/scheduler) and does NOT copy `go.work` to avoid pulling in gRPC/gen/go modules.

### Build constraints

- `CGO_ENABLED=0` — static binary, no CGo dependencies
- `GOOS=linux` — targets Linux for container deployment
- Base image: `alpine:3.21`

---

## Running Tests

```bash
# All scheduler tests
cd apps/scheduler && go test ./...

# Specific packages
cd apps/scheduler && go test ./internal/handler/ -v
cd apps/scheduler && go test ./internal/price/ -v

# Shared package tests (from project root)
go test ./indicator/...
go test ./expr/...
go test ./alert/...
go test ./calendar/...
```

### Test Patterns

- Integration tests use mock FMP client (`internal/price/mock_fmp.go`) and in-memory caches
- Unit tests verify indicator calculations against known values
- Expression tests verify parsing and evaluation logic
- All tests use standard Go `testing` package

---

## Operational Notes

### Inspecting the Queue

Use `cmd/listqueue` or the Asynq CLI:

```bash
# In-repo CLI
go run ./cmd/listqueue/

# Official Asynq CLI
go install github.com/hibiken/asynq/tools/asynq@latest
asynq dash --redis-addr=localhost:6379
```

### Common Log Messages

| Message | Level | Meaning |
|---|---|---|
| `schedule daily skipped (already enqueued)` | Debug | Expected — Unique dedup working correctly |
| `scheduled_hourly=0, open_exchanges=0` | Info | No exchanges open right now (weekend, off-hours) |
| `indicator "X" panicked` | Warn | go-talib panic caught — data too short for period |
| `FMP 429, retrying` | Warn | Rate limited by FMP — auto-retries with backoff |

### Troubleshooting

1. **No hourly jobs running:** First check that an alert actually reads hourly bars (1h timeframe, a `_hourly` operand, or an hourly mixed-timeframe group) on that exchange, since an exchange without one never gets an hourly task. The Scheduler Status page's Hourly tab shows this per exchange ("Open · scheduled" vs "Open · idle"). Then check the exchange is open (`calendar.IsExchangeOpen`) and the hourly queue isn't stopped.
2. **Tasks stuck in "scheduled":** They haven't reached their `ProcessAt` time yet. Daily/weekly tasks schedule for market close + 40 min.
3. **429 errors from FMP:** Increase `FMP_MIN_INTERVAL_MS` (e.g. 300 or 500) or decrease `SCHEDULER_FMP_*_CONCURRENCY`.
4. **Worker won't start (DB connection):** Retries 30 times with 2s backoff. Check `DATABASE_URL` is correct and PostgreSQL is reachable.

---

## Key Metrics and Limits

| Metric | Value |
|---|---|
| Exchanges supported | 50 |
| Indicators available | 60+ |
| Tasks per 15-min cycle | ~150 (50 daily + 50 weekly + 50 hourly) |
| FMP rate limit | ~5 req/s (~300/min) at default 200ms interval |
| Discord rate limit | 2s min interval per webhook (~30 req/min) |
| Hourly upsert chunk size | 10,000 rows per bulk upsert |
| Daily FMP fetch limit | 15-bar tail; the whole history since 2003 for a new or gapped ticker, after a split, or when the tail can't be checked |
| Max Discord embeds per message | 10 |
| DB connection retries | 30 attempts, 2s backoff |

---

## How To Extend

### Add a New Task Type

1. Add the constant in `internal/tasks/types.go`
2. Create a handler in `internal/handler/` (implement `asynq.Handler`)
3. Register it in `cmd/worker/main.go`
4. Add scheduling logic in `internal/schedule/scheduler.go`

### Add a New Exchange

1. Add the exchange schedule in `calendar/exchanges.go` (`ExchangeSchedules` map)
2. Add a representative ticker in `internal/price/candle_timing.go` (`ExchangeRepresentativeTicker`)
3. Add candle timezone mapping in `internal/price/candle_timing.go` (`fmpCandleTimezone`)
4. Add hourly alignment if non-standard in `calendar/exchanges.go` (`HourlyAlignment`)

### Add a New Indicator

See `expr/CLAUDE.md` for the full process. In short:

1. Implement the function in `indicator/` (return `[]float64` same length as input, NaN-fill leading values)
2. Register in `indicator/registry.go` → `NewDefaultRegistry()`
3. Optionally add positional param remapping in `expr/parser.go`
4. Optionally add an alias in `expr/evaluator.go`
5. Write tests

---

## Module Dependencies

```
apps/scheduler
├── github.com/hibiken/asynq    (task queue)
├── github.com/jackc/pgx/v5     (PostgreSQL driver)
├── stockalert/alert             (alert evaluation orchestrator)
│   ├── stockalert/expr          (expression parser/evaluator)
│   │   └── stockalert/indicator (technical indicators + go-talib)
│   └── stockalert/database      (sqlc-generated queries)
├── stockalert/calendar          (market hours, DST, exchange schedules)
├── stockalert/discord           (webhook notifications + routing)
│   └── stockalert/database
└── stockalert/indicator
```

All local dependencies use `replace` directives in `go.mod` pointing to sibling directories (e.g. `../../alert`).
