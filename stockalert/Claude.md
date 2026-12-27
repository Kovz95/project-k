# Claude.md — AI Assistant Instructions for the Stock Market Alert App

> **Where this lives (2026-12-03).** The alert app is now `stockalert/` inside
> the merged repo `project-k` (local folder and GitHub repo; the folder was `Stock-market-viz-app` until 2026-12-05) (GitHub `Kovz95/project-k`, named `reit-viz-backup` until 2026-12-05), next
> to viz in `reit-viz/`. Paths in this file are relative to `stockalert/`. The
> web UI is moving into viz as its Stock Alerts section; the Go backend stays as
> it is (`reit-viz/docs/stock-alerts-merge-plan.md`). The original repo,
> `Kovz95/Stock-market-alert-app`, was archived on 2026-12-04: deploys come from here.

## Project Overview

A stock-market alerting platform that ingests OHLCV price data for 50 global
exchanges, evaluates user-defined alert conditions (expression language + 60+
technical indicators), and routes triggered alerts to Discord. It runs on a
recurring schedule (hourly / daily / weekly) driven by an Asynq worker, and is
operated through viz's **Stock Alerts** section (`reit-viz/`, `#/stock-alerts`).
The alert app's own Next.js UI was ported there and deleted in P8 Step 5
(`reit-viz/docs/p8-one-stack-plan.md`).

The system is a set of **Go microservices** exposed over **gRPC** behind an
**Envoy** proxy, with **PostgreSQL** for persistence and **Redis** (Asynq) for
the job queue. viz's server calls them through Envoy. The whole stack, viz
included on prod, is orchestrated with `docker compose`.

> History: this repo previously contained a Python/Streamlit application
> (`Home.py`, `pages/`, `src/`, `scripts/`, `tests/`, `pyproject.toml`). That
> stack was **removed** in favour of the Go stack documented here (with a
> Next.js UI, itself since replaced by viz). If you
> see references to Streamlit, `st.*`, or `src.services.*` anywhere, they are
> stale — do not reintroduce them.

---

## Architecture at a Glance

```
Browser  (stockalertappkovich.com, one login)
  │  HTTPS through nginx
  ▼
viz  (reit-viz/, the `viz` service)    ← container :3000, host 127.0.0.1:3000
  │  POST /api/sa/<module>/<fn> → ported Server Actions → nice-grpc clients
  ▼
Envoy proxy (envoy.yaml)               ← :8081  (gRPC, routed by service)
  │  routes by path prefix /stockalert.<svc>.v1.<Service>/
  ├──────────────┬──────────────┬─────────────────┐
  ▼              ▼              ▼                 ▼
AlertService  PriceService  DiscordConfigSvc  SchedulerService   ← each gRPC :50051
(apps/grpc/*)                                                      (separate containers)
  │              │              │                 │
  └──────────────┴──────────────┴─────────────────┘
                 │  pgx/v5 pool                 │  Asynq (Redis)
                 ▼                              ▼
           PostgreSQL  (host :5433)        Redis (host :6378)
                 ▲                              ▲
                 │                              │
            Asynq worker (apps/scheduler) ──────┘
            enqueues task:daily/weekly/hourly, fetches FMP prices,
            upserts to DB, evaluates alerts, sends to Discord
```

Key fact: there is no separate alert UI any more. The old Next UI on host
port 8501 is gone (P8 Step 5); the pages are viz's, under `#/stock-alerts`.

---

## Technology Stack

### Backend (Go)
- **Go** 1.24 workspace (`go.work`), multiple local modules under `stockalert/*`
- **gRPC** services; protobuf API in `proto/`, generated with **buf**
- **pgx/v5** (`pgxpool`) for PostgreSQL; **sqlc** generates the query layer
- **Asynq** (`hibiken/asynq`) over Redis for the recurring job queue
- **go-talib** + custom code for technical indicators
- **FMP API** (Financial Modeling Prep) as the price data source

### Frontend
- viz (`reit-viz/`): Vite/React client + Express server. Its Stock Alerts
  section holds the alert pages; the server's nice-grpc clients
  (`reit-viz/server/stockAlerts/`) call the services through Envoy. See the
  repo root's `CLAUDE.md`.

### Infra
- **Envoy** v1.31 (gRPC proxy; gRPC-Web and CORS still configured)
- **PostgreSQL 16**, **Redis 7**
- **Docker Compose** for local + production; **GitHub Actions** for deploy

---

## Repository Structure

```
.
├── proto/                     # Protobuf API definitions (source of truth)
│   ├── alert/v1/alert.proto
│   ├── price/v1/price.proto
│   ├── discord/v1/discord.proto
│   ├── inbox/v1/inbox.proto     # in-app alert channels (InboxService)
│   └── scheduler/v1/scheduler.proto
├── gen/
│   └── go/                    # buf-generated Go stubs (do not edit) — a go.work module
│                              # (the TS stubs go to ../reit-viz/server/stockAlerts/gen)
├── apps/
│   ├── grpc/
│   │   ├── alert_service/     # AlertService gRPC server (CRUD, audit, portfolios, evaluate)
│   │   ├── price_service/     # PriceService gRPC server (metadata, scanner, price updates)
│   │   ├── discord_service/   # DiscordConfigService + InboxService gRPC server (webhook config, in-app channels)
│   │   └── scheduler_service/ # SchedulerService gRPC server (status, control, queue)
│   └── scheduler/             # Asynq worker + schedule loop (cmd/worker, cmd/listqueue, …)
├── alert/                     # lib: alert evaluation orchestrator (Checker, PriceCache)
├── expr/                      # lib: condition expression parser + evaluator
├── indicator/                 # lib: 60+ technical indicators registry
├── calendar/                  # lib: exchange schedules, market hours, DST, next-run
├── discord/                   # lib: webhook routing, accumulator, notifier, formatter
├── inbox/                     # lib: in-app alert channels (routing + storage of triggered alerts)
├── database/                  # sqlc config, SQL schema/queries/migrations, generated/ Go
├── db/                        # postgres_schema.sql (Docker init bootstrap)
├── db_snapshot/               # restore instructions (the dump itself stays in the original repo)
├── deploy/                    # deploy-docker.sh / .ps1 (manual deploy to Vultr)
├── docs/                      # project documentation
├── ../.github/workflows/      # deploy-stack.yml, stockalert-ci.yml (in the repo root)
├── go.work                    # Go workspace (lists all modules)
├── buf.yaml / buf.gen.yaml    # protobuf lint + codegen config
├── docker-compose.yml         # full-stack orchestration
├── envoy.yaml                 # gRPC proxy config
└── Claude.md                  # this file
```

---

## Go Workspace & Modules

`go.work` (Go 1.24) wires together local modules — there are no remote imports of
our own code; everything is referenced as `stockalert/<module>`.

| Module | Purpose | Key exports |
|--------|---------|-------------|
| `apps/grpc/alert_service` | AlertService gRPC server | `main` |
| `apps/grpc/price_service` | PriceService gRPC server | `main` |
| `apps/grpc/discord_service` | DiscordConfigService gRPC server | `main` |
| `apps/grpc/scheduler_service` | SchedulerService gRPC server | `main` |
| `apps/engine_wasm` | The alert engine (indicator + expr) built as WebAssembly for viz (`reit-viz/scripts/build-engine.mjs`; `reit-viz/docs/one-indicator-library-plan.md`) | `main` (js/wasm: `vizEngineSeries`, `vizEngineBatch`, `vizEngineRecords`, `vizEngineLine`), `Engine` |
| `apps/scheduler` | Asynq worker + schedule loop | `cmd/worker`, `cmd/listqueue`, `cmd/resetqueue`, `cmd/migrate-alerts` |
| `alert` | Evaluation orchestrator | `Checker`, `CheckAlerts()`, `PreWarmCache()`, `PriceCache` |
| `expr` | Alert condition language | `ParseCondition()`, `ParseConditionList()`, `Evaluator`, `EvalConditionList()` |
| `indicator` | Indicator registry | `Registry`, `NewDefaultRegistry()`, `OHLCV`, `Series`, `IndicatorFunc` |
| `calendar` | Market hours / scheduling | `IsExchangeOpen()`, `ExchangeSchedules`, `GetNextDailyRunTime()`, `IsDSTActive()` |
| `discord` | Discord delivery | `Router`, `Notifier`, `Accumulator`, `NewRouter()` |
| `inbox` | In-app alert channels (stores triggered alerts next to Discord, and worker status events for System channels) | `Sink`, `Accumulator`, `Store`, `FromAlertInfo()`, `Routing`, `SystemEvent`, `SystemRecorder` |
| `database` | sqlc query layer | `Queries` (+ generated query methods) |
| `gen/go` | Generated protobuf/gRPC | (generated — do not edit) |

---

## gRPC Services

Each service is its own binary, listens on gRPC **:50051** inside its container
(override with the `PORT` env var), and connects to Postgres via a `pgxpool`.
Envoy fronts all four on **:8081** and routes by proto path prefix.

| Service | Proto package | Envoy route prefix | Notes |
|---------|---------------|--------------------|-------|
| **AlertService** | `stockalert.alert.v1` | `/stockalert.alert.v1.AlertService/` | Alert CRUD, search (streaming), bulk ops, dashboard/audit analytics, portfolios, `EvaluateExchange` (sync eval + Discord). Depends on `alert.Checker`, `discord.Router/Accumulator`, FMP. `CreateAlert`/`UpdateAlert` set exchange + country from the ticker's `stock_metadata` listing (ratio: first leg), overriding the client; Create rejects a ticker with no listing and no exchange, since no job would ever evaluate it (`listing.go`). |
| **PriceService** | `stockalert.price.v1` | `/stockalert.price.v1.PriceService/` | Metadata, DB stats, stale scans, `UpdatePrices` (streaming progress), `RunScan` (for single symbols it also returns how many names it `checked`, and each one it couldn't with the reason: a caller that filters on the scan must not read those as "no"), `ComputeSeries` (the engine's series for up to 8 expressions on bars the caller sends, for viz Charts' Alert indicator: `compute_series.go` calls `expr.ComputeLine` (`expr/line.go`), which the engine viz runs in the browser computes too; it refuses, with the reason, what it can't draw, and what reads highs, lows, opens or volume the bars lack, with `closes_only` / `no_volume`; its `pane` is `expr.PaneFor`, "price" for the `overlayIndicators` in `expr/series.go`), `GetConditionHistory` (every past bar a set of conditions turned true on for one name or ratio, and the 5/10/20/60-day returns after it beside any day's: `condition_history.go`, which judges each bar on its values from the first stored bar, as a live alert reads them), ticker delete, `GetSignalFires` (every time each signal fired and what the stock did next, each stock's usual lead over its group, plus today's signals replayed over past prices, for viz's Signal Performance: `signal_report.go`, `signal_score.go`; kept in memory and refreshed in the background, so the first call after a restart waits), `GetBreadth` (share of each group above its moving averages, for viz's Breadth page: the maths in `indicator/breadth`, members and closes in `apps/grpc/price_service/breadth.go`, which keeps every ticker's daily history since 2021-03-01 in memory (closes, plus highs, lows and volume for FRAMA, T3 and VWMA; fixed there so the backfill to full history changes neither its numbers nor its memory), about 500 MB with its cached states and up to ~1 GB during a big study, under `GOMEMLIMIT=1GiB`, refreshed in the background every 30 min by reading again only the tickers `price_ticker_changes` names; the drill-down's forward-return study is `indicator/breadth/study.go`). `GetBarTickers`, `StreamBars` and `GetBarDigests` (`bars_mirror.go`) are how viz's copy of the bars (`reit-viz/server/bars`) syncs and checks itself: the tickers changed since (`price_ticker_changes`), their rows per kind in one snapshot with the history version, and a sha256 of each ticker's rows. `GetHourlyBars` (`hourly_bars.go`, `reit-viz/docs/one-price-source-plan.md` step 7 part 3) answers any listing's or series' hourly candles from `hourly_prices`: a name's first ask fills five years from FMP in 60-day windows (replacing its stored rows from FMP's first candle on), later asks fetch the tail only when a candle can have closed since the last fetch (`hourlyTailDue`; `fresh_from` forces one), a tail whose overlap with the stored candles moved over 2% (a split: FMP's hourly history is adjusted) fills the five years again (`levelMoved`), FMP having nothing is remembered for a week, and each fill's state is a row of `hourly_fills` (migration 030). Closed candles only; the forming one comes apart when asked for. Each candle carries its session day (`calendar.HourlyBarDay`). At most 4 FMP calls at once. A kept series (below) is found by its calendar, except an `ANYDAY` one (FMP's hourly times are the market's own clock). `KeepDailyBars` (`keep_daily.go`, step 8 part 2) answers viz's copy when it misses a name: held under a spelling, none (a listing without bars, a name FMP's quote doesn't know), or, for a name FMP quotes, recorded in `kept_series` (migration 031; not `stock_metadata`, so in no list and no alert) for the worker to fill (`apps/scheduler/internal/price/kept.go`), at most 200 new names a day; a call may wait up to 60 s for the fills of the names it recorded. Envoy timeout **600s** (long streams). |
| **DiscordConfigService** | `stockalert.discord.v1` | `/stockalert.discord.v1.DiscordConfigService/` | Per-timeframe webhook config (hourly/daily/weekly), custom channels, routing resolution + test messages. |
| **InboxService** | `stockalert.inbox.v1` | `/stockalert.inbox.v1.InboxService/` | In-app alert channels: channel CRUD/reorder, economy route matrix, additive rules, feed (keyset paging), unread counts + read state, starring (`StarNotification`, the Starred view), routing preview, test message, import from Discord, and the live `StreamNotifications` stream (Envoy routes it with no timeout). **Hosted by the discord_service binary** (no container of its own); it also runs the retention cleanup (`INBOX_RETENTION_DAYS`). See "In-app alert channels" below. |
| **SchedulerService** | `stockalert.scheduler.v1` | `/stockalert.scheduler.v1.SchedulerService/` | `GetSchedulerStatus`, `GetExchangeSchedule`, `Start/StopScheduler`, `RunExchangeJob`, `ListQueueTasks`. Talks to Asynq (Redis) + Postgres. |

**A paused alert** (migration 034, `alerts.paused`): kept with its definition and history, and never loaded for
checking. The one query the worker and `EvaluateExchange` load alerts with (`ListAlertsByExchangeAndTimeframes`)
leaves it out, so it has no evaluation, audit row, Discord message, Inbox card or signal fire.
- `AlertService.SetAlertsPaused {alert_ids, paused}` is the only writer: `CreateAlert` makes a running alert and
  `UpdateAlert` leaves the state alone. It doesn't move `updated_at` (the lists sort by it) and answers the ids that
  name no alert in `not_found`.
- `ListAlerts` / `SearchAlertsStream` take `paused_filter` (`paused`, `running`; anything else is both).
- The dashboard's `active_alerts` (and its split by timeframe) and the schedule's per-exchange alert counts leave
  paused alerts out; `paused_alerts` counts them.
- Hourly prices are still kept for a paused alert's ticker (`ListAlertsByExchange`, the hourly need), so a resumed
  alert reads whole bars at once. A new query that loads alerts to evaluate them needs `AND NOT paused`.
- Tests: `TestAlertPauseIntegration` (`apps/grpc/alert_service/pause_integration_test.go`, in `stockalert-ci.yml`).

**A skipped check** (`alert.SkipAlreadyTriggered`, `alert.SkipDisabled`): an alert fires at most once a day on its
exchange's calendar (`shouldSkipAlreadyTriggered`), so after an hourly alert fires it is skipped for the rest of the
session, and an alert whose action is `off` is skipped always. The checker reads no price for it and writes an audit
row with the reason in `trigger_reason`.
- A skipped check is not a check made. alert_service's `auditSkipped` (`audit_handler.go`) leaves it out of every
  count of checks, price reads, errors and failed price data; the audit log lists it, and its status filter
  `skipped` lists only those. Rows from before 2026-12-26 carry no reason and are told by having no prices, no
  evaluation and no error.
- viz reads a row the same way (`reit-viz/shared/auditSkip.ts`): the Audit page's "Price data" says Skipped, and MCP's
  `alert_history` / `alert_monitoring` say `skipped`, never `no_prices`.
- Tests: `TestSkippedCheckSaysWhy` (`alert/skip_audit_test.go`), `TestAuditSkippedIntegration`
  (`apps/grpc/alert_service`, in `stockalert-ci.yml`), and viz's `mcp.test.ts`.

A third reason, `alert.SkipNoNewBar`: an hourly alert on a future whose contract didn't trade in the hour that closed
(`apps/scheduler/internal/handler/futures_hourly.go`; futures: `calendar/futures.go`, `reit-viz/docs/futures-plan.md`).

**Once a day, or once a bar** (migration 035, `alerts.repeat_within_day`): an hourly alert can lift the once-a-day
cap. It is then held to once a bar (`firedOnNewestBar`, `alert/checker.go`): skipped only when it last fired at or
after the newest bar's close, so a second run on the same candle sends nothing twice (`alert.SkipAlreadyTriggeredBar`,
a skipped check like the others). The bar's close is its open plus the bar length the newest opens show; a session's
short last candle reads as a whole one, so a second run on that candle isn't caught, and a real fire is never skipped.
- Read on hourly runs only: a daily, weekly or monthly run has one bar a day at most, so the cap stays there.
- Default false: every alert made before, and every alert that doesn't ask, keeps the cap. `UpdateAlert` takes it with
  presence, like `trigger_on_change`: an edit that doesn't send it keeps the stored choice.
- With the cap lifted an alert on a level ("RSI over 70") fires on every hourly candle the level holds; with
  `trigger_on_change` too, on each candle it becomes true.
- viz: the "At most once a day" box on Add Alert and the edit page, shown for an hourly alert only and stored the other
  way round (`reit-viz/client/src/stock-alerts/viz/once-a-day/`); MCP's `edit_alert` takes `once_a_day`, and
  `list_alerts` says `once_a_day: false` on an alert that lifted it.
- sqlc's output for the column (`database/generated`) was written by hand to what sqlc v1.30.0 writes (the workspace
  that added it could not run sqlc): the next `sqlc generate` should change nothing there.
- Tests: `TestFiredOnNewestBar` and `TestRepeatWithinDay` (`alert/repeat_within_day_test.go`),
  `TestRepeatWithinDayIntegration` (`apps/grpc/alert_service`, in `stockalert-ci.yml`), and viz's `mcp.test.ts`.

**Verifying gRPC directly** (Envoy has no server reflection — pass the proto):
```bash
grpcurl -import-path proto -proto scheduler/v1/scheduler.proto \
  -plaintext localhost:8081 \
  stockalert.scheduler.v1.SchedulerService/GetSchedulerStatus
```

---

## The Asynq Worker (`apps/scheduler`)

The recurring engine, separate from the gRPC services:
- A **schedule loop** enqueues `task:daily`, `task:weekly`, `task:hourly` with
  DST-correct `ProcessAt` times (dedup window ~12h daily/weekly, ~1h hourly).
- Handlers fetch prices from **FMP**, upsert to Postgres, run `alert.Checker`,
  and route triggered alerts to Discord via the accumulator.
- **The same start** (`reit-viz/docs/one-price-source-plan.md` step 3): what an
  alert or a scan reads is the value computed from the name's first stored bar,
  which is what Charts draws. `expr.RequiredBars` says how many bars each
  timeframe a condition reads needs for that (each function's rule is in
  `indicator/start.go`: a window, a smoothing loaded until its start counts for
  under 1e-12, or every bar for OBV, SAR, Supertrend, TD counts, S/R levels,
  zigzags, KAMA). `alert.AlertNeed` / `alert.ConditionsNeed` add the mixed
  groups, and `alert.SinceForBars` turns bars into a start date with room for
  holidays. The checker's `PreWarmCache` loads each ticker from the earliest
  start its alerts need (one query per start), and the scanner's loaders, the
  scan view and condition history likewise, never less than their usual ~1 year
  (alerts) / 400 days (scanner) daily look-back. Condition history and the scan
  view judge each past bar on the bars before it it needs (`needStarts`).
- **Hourly is gated on alerts.** An open exchange gets an hourly task only when
  some alert on it reads hourly bars (1h timeframe, a `_hourly` operand, or an
  hourly mixed-timeframe group), and the run fetches only those alerts'
  tickers. The rule is `alert.NeedsHourly` / `alert.ReadTickers`, used by the
  worker (`apps/scheduler/internal/hourlyneed`) and by the scheduler gRPC
  service for the status page and Start button. Creating an alert triggers
  nothing directly; the next 15-minute schedule cycle picks it up.
  `SCHEDULER_HOURLY_ALL_TICKERS=true` turns the gate off.
- **Hourly runs evaluate closed candles only.** A run fires 10 minutes after
  each candle close (NYSE 10:40 … 15:40, then 16:10 for the 15:30–16:00
  candle, which closes at the session close and runs inside a 30-minute
  after-close grace). FMP's hourly endpoint includes the candle still forming;
  every hourly writer (the worker, the Price Database's manual update and
  `GetHourlyBars`' fills in price_service, alert_service's updater) drops it before storing via
  `calendar.HourlyCandleClosed`, so `[-1]` is the hour that just ended. Shared
  timing lives in `calendar/hourly.go`.
- **Scheduling rule (by design):** daily/weekly/monthly runs fire at the
  exchange's **real session close + 40 minutes** (e.g. NYSE 4:40 PM ET) to allow
  data to settle, **except Buenos Aires (+150), Budapest and Mexico (+90)**,
  whose FMP bars kept changing past +40 (measured 2026-12-03), and
  **Indonesia (+360, provisional** until its settle time is measured: 37 of 70
  closes were off at +40 on 2026-12-04) (`calendar.lateDailyRunOffsets`,
  `calendar.DailyRunOffset`). See
  `calendar.GetNextDailyRunTime`. **Half-days run at the
  regular close + 40 too**, not the early close: on 2026-11-27 (NYSE closed
  13:00) FMP's bar at 13:40 wasn't final and 23 of 25 weekly closes were
  intraday prices.
- **Daily/weekly/monthly bars are stored only when final.** A daily bar counts
  as final from that regular close + its run offset (`calendar.DailyBarFinal`, in
  `calendar/daily_final.go`); every daily writer (the worker, the Price
  Database's manual update, alert_service's updater) drops what isn't final,
  and weekly/monthly writers skip periods that haven't finished
  (`calendar.BarPeriodClosed`). The worker also checks each job's alert tickers
  for the session's bar (`apps/scheduler/internal/handler/freshness.go`): when
  most are one session behind (FMP late) it returns `ErrSessionBarMissing` and
  asynq re-runs it 15 minutes later (up to 4 times), and alerts whose tickers
  still lack the bar are recorded as "no price data" rather than evaluated on
  yesterday's bar, which would re-fire yesterday's triggers.
- **No weekend bars but real sessions.** FMP's daily history for exchanges that
  never trade at weekends (ASX above all, around daylight-saving changes) holds
  a Sunday copy of Monday's bar, or a Saturday copy of Friday's, and a suspended
  listing can get a Sunday copy of its frozen price with no Monday beside it.
  Every daily writer drops every Saturday and Sunday bar on an exchange with
  session data, and deletes any stored one (`calendar.WeekendDuplicates`,
  `calendar/weekend.go`), except on NSE/BSE India, whose weekend sessions are
  real (Muhurat, special Saturday and Budget-day sessions), and crypto
  (`calendar.ExchangeCrypto`), which trades every day. Until 2026-12-19 only a
  weekend bar with its weekday neighbour in the same fetch went. Weekly bars
  group Monday-to-Sunday weeks stamped Friday (`calendar.WeekEndingFriday`), so
  a real weekend session joins the week it ends. Migration 013 cleaned up the
  copies stored before for listed tickers, and 029 every other weekend bar but
  India's and crypto's (422 Sunday copies in 134 retired tickers' histories,
  and one frozen ASX listing's Sunday), rebuilding the weeks and months they
  were in. viz leaves them out too (`reit-viz/shared/weekendBars.ts`). The repo
  root's `server-price-history.yml` counts the weekend bars stored, by kind:
  anything but crypto and India is one to look at.
- **No bars for closed days FMP carries.** FMP's ASX history holds a bar for
  Anzac Day 2025 (2025-04-25, the exchange closed) on nearly every ticker. Every
  daily writer drops the days listed in `calendar/closed_days.go`
  (`calendar.ClosedDayBar`), which a backfill would otherwise store again.
  Migration 024 deleted the stored ones and rebuilt that week's and April 2025's
  bars. The generated holiday list starts in 2026 and drives scheduling only;
  add a day to the short list only once it is found in FMP's data and confirmed closed.
- **A split rewrites the whole history.** When FMP back-adjusts a ticker (a
  split, or a rights issue's smaller adjustment), the jobs' tail check sees the
  stored bars disagree and download its whole history again (since 2003, or its first
  bar, which a new ticker also gets), delete the stored days it lacks, and
  replace every weekly and monthly bar with ones built from it
  (`apps/scheduler/internal/price/history.go`). Until 2026-12 they downloaded only
  the last 750 bars, leaving older bars at the old level: viz's Price sources
  report found 268 such names. A monthly, slow price history check in the worker
  (`history_check.go`, `app_documents` `price_history_check`,
  `PRICE_HISTORY_CHECK=0` off) finds them: it compares each ticker's first
  stored bars with FMP's, and its weekly and monthly closes with its dailies.
- **History since 2003** (`reit-viz/docs/one-price-source-plan.md`): the
  database holds each ticker's daily bars from 2003-01-01, or its first FMP bar
  if later (deepened from 2021-03-01 by the backfill on 2026-12-17: 45.6M
  daily rows; `server-price-backfill.yml`). Nothing older is kept (decided 2026-12-17): every
  daily writer drops bars and dividends dated before `calendar.HistoryStartDay`
  (`calendar.BeforeHistoryStart`), and a whole-history download asks FMP from
  it. The worker's one-time backfill (`PRICE_BACKFILL=1`, step 2) did it; it
  never runs again, and with the switch left on the monthly check deepens any
  history stored short. When FMP refuses a
  request (its bandwidth limit, which the daily jobs share), the backfill and
  the monthly check stop there for a day. Dividends are in `dividends`, and
  `price_ticker_changes` (statement triggers, migration 025) says which tickers'
  bars changed when, for a copy to sync from. See `apps/scheduler/CLAUDE.md`.
  price_service is ready for it: loaders asked for every bar read every stored
  one (`allHistorySince`), the Price Database's manual update downloads a new
  ticker's history since 2003, the stats and newest-bar queries read indexes rather
  than every bar (`GetDailyStats` took 47 s), and Breadth stays at 2021-03-01.
  Migration 026 dropped the duplicate `(ticker, x DESC)` indexes (932 MB).
  The worker also keeps series viz reads that aren't listings (US indices, FX
  rates, crypto) in the same tables, on calendars of their own
  (`calendar/series.go`), and each listing's quote currency from FMP's profiles
  (`stock_metadata.currency`, migration 027): `apps/scheduler/internal/price/reference.go`,
  described in `apps/scheduler/CLAUDE.md`.
- **One bar per week and per month.** `UpsertWeeklyPrice` / `UpsertMonthlyPrice`
  (and alert_service's bulk equivalents) replace the period's bar: they delete
  any other row of the ticker in the same Monday-to-Sunday week or calendar
  month. A legacy builder had stamped holiday and partial weeks Monday to
  Thursday next to the Friday rows, and partial months stored mid-month stayed
  next to the full month (prod: 2026-08-04 beside 2026-08-31). Migration 014
  rebuilt every such period from the stored dailies. Every writer builds the
  bars with one rule, `calendar.WeeklyBars` / `MonthlyBars`
  (`calendar/period_bars.go`): first open above 0, highest high, lowest low
  above 0 (FMP writes 0 for a value it lacks; a NULL reads as 0), last close,
  volumes summed. Until 2026-12-19 the three writers each had a copy that
  differed on a 0 low, and a period whose first day had no open opened at 0.
  The worker's period rebuild (`apps/scheduler/internal/price/period_rebuild.go`,
  `app_documents` `period_rebuild`) builds every ticker's stored weeks and
  months again by the rule once per `periodRebuildVersion` (raise it after
  changing the rule), reading and writing the database only. viz
  builds its weeks and months with a copy of it (`reit-viz/shared/periodBars.ts`);
  `calendar/testdata/period_bars.json` holds both, and each writer's
  `TestPeriodRuleIsTheFixture` holds its wrapper to it. After changing the rule
  on purpose, write it again with `UPDATE_PERIOD_BARS=1 go test ./calendar`.
- The Go `calendar` package's session hours, holidays, and early closes are
  **generated offline from `exchange_calendars`** (`scripts/codegen/gen_calendar.py`
  → `calendar/sessions_generated.go`, `holidays_generated.go`); there is no runtime
  Python dependency. It handles DST, weekend skips, holidays, and half-day closes.
  Holiday data runs through `HolidayDataThrough` (about a year out) and must be
  regenerated before then (`scripts/codegen/README.md`). India and Singapore end
  sooner (`HolidayDataShortThrough`), and six small venues have none.

CLI helpers: `go run ./apps/scheduler/cmd/listqueue` (inspect), `.../resetqueue`
(purge).

---

## Front-End (viz's Stock Alerts section)

The alert app's Next.js UI (`apps/ui/web`) was ported into viz page by page
(`reit-viz/docs/stock-alerts-merge-plan.md`) and deleted in P8 Step 5. The pages
now live in `reit-viz/client/src/stock-alerts/` (same layout:
`app/<route>/page.tsx`, `components/`, `lib/`), and are edited there; the
repo root's `CLAUDE.md` describes the section.

**Data flow (one direction, server-side gRPC):**
```
viz page (client)
  → TanStack Query hook (lib/hooks/use*.ts)
    → client stub (actions/*.ts) → POST /api/sa/<module>/<fn>
      → ported Server Action (reit-viz/server/stockAlerts/actions/*.ts)
        → nice-grpc client (reit-viz/server/stockAlerts/channel.ts)
          → Envoy (STOCKALERT_GRPC_ENDPOINT; envoy:8081 in the container)
            → Go gRPC service
```

- **gRPC clients are server-only** (`reit-viz/server/stockAlerts/channel.ts`):
  `alertClient`, `priceClient`, `discordClient`, `inboxClient`,
  `schedulerClient`. The browser never speaks gRPC. The live inbox stream is
  re-sent as Server-Sent Events by `reit-viz/server/stockAlerts/inboxStream.ts`.
- **Proto types** come from `reit-viz/server/stockAlerts/gen` (buf output).
- **Serialization rule:** convert protobuf types before returning from an
  action — `Timestamp` → `.toISOString()`, `int64` → `Number(...)`, messages →
  plain `*Data` objects. Keep proto types out of client components.

Routes (under `#/stock-alerts`) include: the dashboard, `/alerts` (+ `/add`,
`/audit`, `/delete`), `/lists` (viz's lists; `/portfolios` redirects there), `/discord` (+ `/custom`, `/tickers`),
`/inbox`, `/inbox/channels`, `/scanner`, `/price-database`, `/database/stock`,
`/scheduler`, `/breadth`.

---

## Data Layer

### PostgreSQL (sqlc + pgx)
- Connection string via `DATABASE_URL`; pool created with `pgxpool.New`.
- **Schema source of truth:** `database/sql/schema.sql`. Queries in
  `database/sql/queries/*.sql`. Numbered DDL in `database/sql/migrations/`.
- **Migrations run automatically at service startup.** `database.RunMigrations`
  (`database/migrate.go`) embeds `database/sql/migrations/*.sql`, applies any not
  recorded in the `schema_migrations` table in filename order, each in its own
  transaction, and is called by all four gRPC services and the worker. A Postgres
  advisory lock serialises the concurrent starts; a failure is fatal, on the
  grounds that serving against an unexpected schema is worse than not starting.
  A service answers its healthcheck only after its migrations finish, so the
  gRPC healthchecks in `docker-compose.yml` have a 5-minute `start_period`;
  Envoy waits for all four to be healthy. Keep a data migration well inside
  that on the prod VPS, which runs several times slower than a dev machine
  (migration 014 took 13 s locally and over 55 s on prod). On a pull request,
  `stockalert-ci.yml` applies the branch's migrations to a throwaway Postgres
  holding `main`'s schema, replays the new ones, and runs the inbox's database
  tests there; `*_integration_test.go` skips everywhere else.
  When adding DDL: add it to **both** `schema.sql` (for fresh databases) and a
  new numbered migration, and **write it idempotently** (`CREATE ... IF NOT
  EXISTS`, `ADD COLUMN IF NOT EXISTS`, guarded `DO $$` blocks) — migrations
  predating the runner were applied by hand, so the first run against an existing
  database replays every file.
- `database/generated/` is **sqlc output — do not edit by hand**. Regenerate:
  ```bash
  cd database && sqlc generate
  ```
- `db/postgres_schema.sql` is the bootstrap schema Docker loads on first
  Postgres start.
- Notable tables: `alerts`, `alert_audits`, `daily_prices`, `weekly_prices`,
  `hourly_prices`, `continuous_prices`, `stock_metadata`, `futures_metadata`,
  `portfolios` (since migration 033 also viz's copied lists, `source = 'viz'`, among them its auto baskets, kind
  `'auto'` with ids `auto:…`, which Breadth's portfolio grouping leaves out:
  `apps/grpc/alert_service/lists_handler.go`; viz's import makes the alert app's own ones viz's with
  `AdoptPortfolios`, webhook kept, which turns `portfolio_writes` on once none is left), `portfolio_stocks`, `portfolio_pairs`, `app_documents`
  (JSON blobs for Discord routing config + scheduler status), and the
  `inbox_*` tables for in-app alert channels (see below).
- `signal_fires` (migration 023): which one-sided signal fired, one row per trigger and
  signal, kept for good. `alert/signals.go` splits an alert's conditions into signals,
  `alert/signal_fires.go` writes the ones that were met beside the trigger log; an error
  there is logged and never stops an alert. It has no foreign key to `alerts`, and a
  migration that renames a ticker has to rename it here too. Triggers from before 023 are
  named once, when price_service starts (`signal_backfill.go`; done when `app_documents`
  has `signal_fires_backfill`). Its database test needs `SIGNALS_TEST_DATABASE_URL`, which
  only `stockalert-ci.yml` sets.
- `stock_metadata` symbols are FMP's spellings (migration 021 respelled 260 the
  June screen loader got wrong: BSE `NAME.BO`, `-UN.TO`, Iceland `.IC`, …).
  viz's Global Universe follows this table (`reit-viz/server/universeSync.ts`):
  retiring a listing here hides it there within 30 minutes, and a stock listed
  here with no Global Universe row is added there. A new FactSet screen export
  loads through the repo root's `server-universe-refresh.yml`
  (`reit-viz/scripts/universe-refresh.ts` + `migration/refresh_stock_universe.sql`,
  add and update only); removals stay reviewed migrations (017–021).
- Local Postgres is `user=stockalertapp`, `db=stockalertapp`, host port **5433**.
- A full data snapshot (`stockalert_full.dump`) is kept outside this repo;
  `db_snapshot/README.md` says where to get it and how to restore it.
- **Nightly backup** (since 2026-12-24; `reit-viz/docs/valuation-alerts-and-lists-plan.md` L0):
  - `deploy/backup-alert-db.sh` runs at 02:30 UTC from a cron entry the deploy writes. It dumps every table but
    the price tables' rows (daily, weekly, monthly, hourly, dividends: 10 GB that FMP can give again).
  - The newest 14 dumps are kept in `/opt/backups/stockalert/nightly`.
  - Restore with `pg_restore --no-owner --no-privileges` into a new database. The repo root's
    `server-alert-backup.yml` `restore-check` does that with the newest dump, compares row counts, and drops it.
  - The dumps hold Discord webhooks: they stay on the box.
- **Webhooks stay on the server.** viz's portfolio read, `listPortfolios`, returns `webhookSet` in place of the
  webhook (`reit-viz/server/stockAlerts/portfolioView.ts`). A list's webhook is set from viz's Lists page through
  `SetListWebhook`, which answers only whether one is set. The Discord pages' channels say only whether one is set
  too (`reit-viz/server/stockAlerts/discordView.ts`, 2026-12-25); an Update request without `webhook_url` keeps the
  stored one.
- **The eight old portfolio writes are refused** (`CreatePortfolio`, `UpdatePortfolio`, `DeletePortfolio`,
  `AddStocksToPortfolio`, `RemoveStocksFromPortfolio`, `AddPairToPortfolio`, `RemovePairFromPortfolio`,
  `ImportPortfolioCsv`; `apps/grpc/alert_service/portfolio_handler.go`, guarded by `guardPortfolioWrite` in
  `lists_handler.go`). They answer `FAILED_PRECONDITION` for a viz row always, and for every row since viz's import
  (2026-12-25) left no `source = 'alert'` portfolio and turned `portfolio_writes` on. Why: the portfolios are viz's
  lists now, written by `ReplaceLists`, and an edit here would leave a row unlike viz's list without viz noticing
  (the stored digest is viz's). viz's bridge no longer offers them (plan L5). They stay in the proto on purpose:
  removing them is a proto change that nothing gains from. `GetPortfolio` and `ListPortfolios` still answer.

### Redis (Asynq)
- Job queue only. Address via `REDIS_ADDR` (`redis:6379` in compose; host **6378**).

### Discord routing
- **On/off switches** (`discord/delivery.go`): `app_documents`
  `discord_delivery` = `{"alerts": bool, "status": bool}` (missing = on), set
  from viz's Discord pages through `DiscordConfigService.Get/SetDiscordDelivery`.
  The worker's and alert_service's `Notifier.Delivery` (a `DeliveryGate`,
  re-read every 15 s) checks `alerts` in `SendEmbeds`/`Accumulator.FlushAll`
  (an off batch is dropped, not kept for later) and `status` in `SendMessage`.
  `DISCORD_SEND_ENABLED` still overrides both. The inbox stores alerts either
  way, and the channel pages' test sends ignore the switches.
- `discord.Router` loads `discord_channels_config` from `app_documents` at
  startup and caches `stock_metadata`, mapping ticker/timeframe/economy →
  webhook URL. Embeds are batched (≤10/message) and rate-limited (~2s/webhook).
- A triggered alert also fans out to portfolio, ticker and **custom condition**
  channels (`apps/scheduler/internal/handler/common.go` `dispatchTriggered`).
  Custom channels match a condition string exactly (after normalization), or one
  of two category keywords: `price_level` (any price-vs-number condition) and
  `multi_timeframe` (any `_<tf>` operand or mixed-timeframe groups, e.g. the
  "Pullback in trend" preset). Matching lives in `discord/custom.go`; the
  keywords are also accepted by `apps/grpc/discord_service` validation.
- The embed (`discord/formatter.go`) shows the alert's name when it says more
  than the title, and groups conditions by timeframe once they span more than
  one (`discord/conditions.go`). Each condition is followed by its live values on
  the triggering bar (`→ **38.57**`, `→ **75.10** vs **73.19** (+2.6%)`): the
  checker fills `CheckResult.Readings` for triggered alerts via
  `expr.Evaluator.ExplainCondition`, and `discord/values.go` renders them.
- **Times in Discord messages** are `discord.ReaderTime` (`<t:UNIX:f>`), which
  each reader sees in their own zone; never write a clock time out
  (`discord/time_test.go` fails on one). It doesn't work in embed titles or
  footers: an alert's footer says "Triggered" and the embed's `Timestamp`
  supplies the time. The inbox's stored job lines (`inbox/system.go` `etTime`)
  stay New York text in one fixed format, which viz finds and converts.

### In-app alert channels (`inbox`)
- Plan: `docs/IN_APP_ALERT_CHANNELS_PLAN.md`. **P1 (recording), P2 (the
  InboxService API, in discord_service), P3 (the `/inbox/channels`
  management page), P4 (the `/inbox` feed), P5 (live delivery) and P6
  (System channels, starring, keyboard shortcuts) are built**.
- System channels (P6, `inbox/system.go`): the worker records the same status
  events the Discord status webhooks get (job started, complete with its
  price/alert counts, skipped, failed; one "Worker online"/"Worker stopped"
  per change) through `Common.System` (`inbox.SystemRecorder`, nil when
  `INBOX_ENABLED=false`, never fails a job; it works without any Discord
  status webhook). They're stored only for channels with a `system` rule
  (value = lowest level: info | warning | error, plus timeframes; an event
  without a timeframe matches every rule), as `source = 'system'` rows with a
  `system` JSON payload, and are left out of "All alerts" and its unread
  count. Managed on the System tab of `/inbox/channels`.
- Nightly screens (`inbox/screen.go`, migration 022): viz runs saved screens on
  its own data and posts what each newly found with `PostScreenResult`
  (discord_service `inbox_screen.go`), one `source = 'screen'` row per screen and
  run with a `screen` JSON payload. `dedup_key` names the run, so viz can post
  again after an unclear failure. They're in "All alerts" and in channels with a
  `screen` rule (value = one screen's id, '' = all; the migration makes a
  "Screens" channel with one), and no other rule kind applies. Never in Discord.
- Starring (P6): `StarNotification` sets `starred_at`; `ListNotifications`
  with `starred` lists them from every channel (`/inbox?view=starred`, not
  read-tracked), and retention keeps them. `/inbox` keyboard shortcuts are
  listed in viz's `lib/inbox-keys.ts` (j/k, s, c, e, h, `[` `]`, `/`, r, ?).
  (The UI paths in this section are under `reit-viz/client/src/stock-alerts/`.)
- Live delivery: `inbox.Broker` (`inbox/broker.go`) holds a `LISTEN
  inbox_new` connection in discord_service (plus a 30 s safety poll) and fans
  new rows out to `StreamNotifications` streams, which backfill from
  `after_id` (at most 200, else a `resync` heartbeat) and send a heartbeat
  every 20 s. The browser holds one `EventSource` per tab on
  `/api/sa/inbox/stream` (`reit-viz/server/stockAlerts/inboxStream.ts`);
  `components/inbox/inbox-live-provider.tsx` (mounted app-wide by
  `shell/StockAlertsLive.tsx`) adds alerts to the cached feeds, refreshes unread
  counts, shows a toast (plus desktop notification and sound when turned on
  in the Inbox's Notifications menu, saved per browser), puts the unread count
  in the tab title, and refetches every 30 s while the stream is down.
- `/inbox` (`app/inbox/`) lists channels with unread counts
  ("All alerts" first; `?channel=<id>` bookmarks a view) and the feed: alert
  cards (`components/inbox/alert-card.tsx`, the Discord embed's content;
  `lib/inbox-format.ts` mirrors `discord/conditions.go` grouping and
  `displayAlertName`), timeframe chips (each shows how many of the view's
  alerts were unread when it opened, plus any arriving since: `CountByTimeframe`
  from the feed's `last_read_id`), ticker search, "Load older" keyset
  pages, and a "new since you last looked" line from the feed's
  `last_read_id`. Opening an unfiltered view marks it read up to the newest
  alert shown. The sidebar's Inbox badge counts unread in unmuted channels.
- `/inbox/channels` (`app/inbox/channels/`) has tabs for channels
  (drag to reorder), the economy routing matrix, condition, ticker/pair and
  portfolio rules, a routing preview and test send, and the Discord import.
  Server actions are `reit-viz/server/stockAlerts/actions/inbox-actions.ts`
  (mutations return `{ok, data | error}`, a habit from Next, which hid thrown
  messages in production);
  hooks are `lib/hooks/useInbox.ts`, and every mutation invalidates the whole
  `["inbox"]` key. The rule inputs it shares with the Discord custom and ticker
  pages live in `components/channel-rules/`.
- Every triggered alert is also stored for the app, next to the Discord send.
  The worker's `dispatchTriggered` and alert_service's `EvaluateExchange`
  build `inbox.FromAlertInfo(...)` from the same `discord.AlertInfo` as the
  embed, queue it on an `inbox.Sink`, and flush it **before** the Discord
  accumulator. Its errors are only logged; it never blocks Discord or fails a job.
- Tables: `inbox_notifications` (one row per trigger, always stored),
  `inbox_deliveries` (notification × channel), `inbox_channels` (stable UUID,
  so channels can be renamed), `inbox_routes` (exclusive economy routing, one
  channel per key × timeframe), `inbox_channel_rules` (additive
  condition/ticker/pair/portfolio/all rules, plus `system` rules),
  `inbox_read_state`. `inbox_notifications.starred_at` and `.system`
  (migration 016) hold stars and system-event payloads.
- Routing mirrors Discord: `discord.ChooseRoute` (pinned to
  `Router.ResolveWebhookURL` by `TestChooseRouteMatchesRouter`) plus the
  shared `discord.CustomConditionMatcher` and `discord.PairKey`.
- `inbox.Store.Write` runs one transaction under an advisory lock (ids commit
  in order) and ends with `pg_notify('inbox_new', {"max_id","count"})`.
- `INBOX_ENABLED=false` turns it off. It is independent of `DISCORD_SEND_ENABLED`.
- The API (`apps/grpc/discord_service/inbox_*.go`) manages channels, routes
  and rules and serves the feed. `ImportFromDiscord` builds channels from the
  Discord config; its routes come from `discord.RouteTargets`, pinned to
  `ResolveWebhookURL` by `TestRouteTargetsMatchRouter`. discord_service also
  deletes notifications older than `INBOX_RETENTION_DAYS` (default 90) daily,
  except starred ones.

---

## Code Generation (proto-first)

The protobuf files in `proto/` are the API contract. After editing any `.proto`:

```bash
buf generate
```

This writes Go stubs to `gen/go/` and TypeScript stubs to
`../reit-viz/server/stockAlerts/gen/` per `buf.gen.yaml` (plugins:
`protoc-gen-go`, remote `grpc/go`, local `protoc-gen-ts_proto` →
nice-grpc-compatible).

`protoc-gen-ts_proto` comes from viz's node_modules (ts-proto, pinned in
`reit-viz/package.json`). Run `npm ci` in `reit-viz/` and put its `.bin` on
`PATH` before generating:
```powershell
$env:PATH = "$(Resolve-Path ..\reit-viz\node_modules\.bin);$env:PATH"
buf generate
```
After regenerating, rebuild the affected Go service and update viz's callers.
Never edit the generated files by hand.

---

## Local Development

**Canonical full stack** (closest to production):
```bash
cp .env.example .env          # set POSTGRES_PASSWORD, FMP_API_KEY, Discord webhooks
docker compose up --build -d   # the alert backend; viz is behind the `viz` profile
# Envoy: localhost:8081
docker compose logs -f worker
```

**Infra-only + run a service from source:**
```bash
docker compose up postgres redis envoy -d
# Run a single gRPC service against local infra (override PORT to avoid clashes
# if running more than one on the host — each defaults to 50051):
cd apps/grpc/alert_service
DATABASE_URL=postgresql://stockalertapp:<pw>@localhost:5433/stockalertapp \
  PORT=50051 go run .
```

**Front-end:** viz's dev server (`reit-viz/`, `npm run dev`) talks to the
local Envoy on 127.0.0.1:8081 by default (`STOCKALERT_GRPC_ENDPOINT`). Run it
from a scratch copy, not `reit-viz/` itself, if you don't want its local data
migrated; see the repo root's `CLAUDE.md`.

---

## Ports Reference

| Service | Container port | Host port | In-cluster address |
|---------|----------------|-----------|--------------------|
| viz (profile `viz`) | 3000 | **3000** | `viz:3000` |
| Envoy (gRPC) | 8081 | **8081** | `envoy:8081` |
| PostgreSQL | 5432 | **5433** | `postgres:5432` |
| Redis | 6379 | **6378** | `redis:6379` |
| Each gRPC service | 50051 | (not published) | `<service>:50051` |

Host ports are published on **127.0.0.1 only** (`127.0.0.1:5433:5432` etc.):
Docker-published ports skip the host firewall, and until 2026-12-04 they put
Postgres, Redis (no password), Envoy and the old UI on the internet. On prod,
nginx and viz reach them on the box; nothing else should. Don't publish a new
port without the `127.0.0.1:` prefix.

---

## Key Environment Variables

| Variable | Used by | Notes |
|----------|---------|-------|
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | postgres, services | default user/db `stockalertapp` |
| `DATABASE_URL` | all services + worker | full Postgres DSN |
| `REDIS_ADDR` | scheduler_service, worker | `redis:6379` (compose) |
| `GRPC_ENDPOINT` | UI (server) | default `127.0.0.1:8081` (Envoy) |
| `FMP_API_KEY` | price/alert services, worker | required for any price fetch |
| `PORT` | gRPC services | gRPC listen port (default 50051) |
| `SCHEDULER_CONCURRENCY`, `SCHEDULER_JOB_TIMEOUT`, `SCHEDULER_FMP_*_CONCURRENCY` | worker | tuning |
| `DISCORD_SEND_ENABLED`, `DISCORD_ENVIRONMENT`, `DISCORD_WEBHOOK_{DAILY,WEEKLY,HOURLY}` | worker | sending + status pings |
| `INBOX_ENABLED` | worker, alert_service | store triggered alerts for in-app channels (default `true`) |
| `INBOX_RETENTION_DAYS` | discord_service | days to keep in-app notifications (default 90; `0` keeps them forever; starred ones are always kept) |

Secrets belong in `.env` (gitignored) — never hard-code them.

---

## Deployment

Deployment targets a **Vultr** server (`/opt/stockalert`) via Docker Compose.

- **Auto-deploy on push to `main`.** One workflow deploys the whole box since
  P8 Step 3 (`reit-viz/docs/p8-one-stack-plan.md`): the repo root's
  `.github/workflows/deploy-stack.yml`. It runs on every push to `main` except
  docs and workflow-only changes, and on `workflow_dispatch`. It replaced
  `stockalert-deploy.yml` and viz's pm2 `deploy-full.yml` (both deleted).
  **Merging or pushing to `main` redeploys production** — don't merge unless you
  mean to deploy. A `concurrency` guard queues overlapping deploys.
- **Flow:**
  - Gates, run in parallel: Go build + test across every `go.work` module, and
    viz's type-check, tests and build. The Go gate can be skipped with the
    `skip_tests` input.
  - The `deploy` job tars `stockalert/` to `/opt/stockalert`, and viz's
    CI-built release to `/opt/stockalert/viz`.
  - It backs up viz's data, then **builds images first and only recreates
    changed containers** (`docker-compose build` → `docker-compose up -d
    --remove-orphans`, **no `down`**). A failing build leaves the running
    containers serving: no outage.
  - The prune keeps the build cache, so unchanged images rebuild in seconds.
- **viz is a compose service here** (`viz`, profile `viz`, prod only). It runs
  the image `reit-viz/Dockerfile.runtime` with state in `/opt/reit-viz`. On
  prod, run compose commands with `COMPOSE_PROFILES=viz` so they include it.
  Without the profile, compose leaves the viz container alone; it doesn't
  remove it as an orphan.
  - Manual control: `server-p8-viz.yml` (inspect or restart). A bad release
    that passed its health check: revert it on `main`.
  - A failed viz health check puts the previous image back
    (`stockalert-viz:prev`).
- **SSH:** root with the `SSH_PASSWORD` secret, else viz's `VULTR_SSH_PASSWORD`
  (same box); host, user and directory from the repo variables `VULTR_HOST`,
  `VULTR_USER`, `STOCKALERT_DIR` (defaults 45.63.20.126, root, /opt/stockalert).
  The failure ping needs a `DISCORD_WEBHOOK_URL` secret and is skipped without one.
- **Manual scripts:** `deploy/deploy-docker.sh` (Linux) / `deploy/deploy-docker.ps1`
  (Windows), run from `stockalert/`, do an equivalent package → scp → rebuild flow
  for the alert services only (not viz).
- PR checks: `stockalert-ci.yml`. The one-off `sync-db-to-vultr`,
  `sync-tickers-to-vultr` and `diag-fmp-usage` workflows, and the stale
  `verify-discord-vultr`, stayed in the original repo.

> ℹ️ The Go gate iterates the modules from `go work edit -json` running
> `go build ./... && go test ./...`. No Python remains in `stockalert/`.

---

## Coding Conventions

### Go
- Standard `gofmt`/`goimports`; package-per-directory; small focused packages.
- Services own a `pgxpool` and the generated `database.Queries`; pass `context`
  through. Don't open ad-hoc DB connections.
- Business logic lives in the shared libs (`alert`, `expr`, `indicator`,
  `calendar`, `discord`); gRPC handlers stay thin (decode → call lib → encode).
- Never edit `gen/go` or `database/generated` — regenerate instead.

### TypeScript (viz)
- The UI is viz's (`reit-viz/`, npm). Data goes through the `/api/sa` bridge to
  server-side actions, never from the browser to gRPC.
- All gRPC access funnels through `reit-viz/server/stockAlerts/channel.ts`.
  Convert proto types to plain serializable objects in the action.
- See the repo root's `CLAUDE.md` for the section's conventions.

### Protobuf
- `proto/` is the contract. Change proto → `buf generate` → update both Go and TS
  callers in the same change. Keep `buf lint` clean.

---

## Common Commands

| Command | Purpose |
|---------|---------|
| `docker compose up --build -d` | Start the alert backend (viz needs `--profile viz`) |
| `docker compose up postgres redis envoy -d` | Infra only for local service dev |
| `docker compose logs -f worker` | Tail the scheduler worker |
| `buf generate` | Regenerate Go + viz's TS from `proto/` |
| `cd database && sqlc generate` | Regenerate the Go DB query layer |
| `go test ./...` | Run Go tests across the workspace |
| `go run ./apps/scheduler/cmd/listqueue` | Inspect the Asynq queue |
| `go run ./apps/scheduler/cmd/resetqueue` | Purge the Asynq queue |
| `grpcurl -import-path proto -proto <svc>.proto -plaintext localhost:8081 …` | Call a gRPC method through Envoy |

---

## Version History

| Version | Date | Changes |
|---------|------|---------|
| 2.2.0 | 2026-12-04 | Next.js UI deleted (P8 Step 5); viz's Stock Alerts section is the UI |
| 2.1.0 | 2026-12-03 | Moved into the merged viz repo as `stockalert/` (workflows in the repo root) |
| 2.0.0 | 2026-06-17 | Rewritten for the Go microservices + Next.js stack (Streamlit/Python stack removed) |
| 1.1.0 | 2026-01-31 | (legacy) Scripts directory organization |
| 1.0.0 | Initial | (legacy) Initial Streamlit Claude.md |

---

*Keep this in sync with the codebase as it evolves.*
