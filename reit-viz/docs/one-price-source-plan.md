# One price source and one set of numbers: FMP everywhere, full history

Status: 2026-12-17, planned. Decided by you on 2026-12-17:
- **FMP for everything:** every bar in the app comes from the alert price database, filled from FMP. Workbook names
  move too.
- **Full history:** that database goes back to each listing's first FMP day, not 2021-03-01. **Changed 2026-12-17: to
  2003-01-01 at the earliest, nothing before** (`calendar.HistoryStartDay`; a listing that starts later goes back to
  its first FMP day).
- **Two indicator libraries, locked by tests:** Charts keeps its TypeScript and the engine its Go, and CI keeps them
  identical.

It replaces step 3 ("Alert prices" on Charts) of `indicator-gaps-plan.md`: with one source there is nothing to switch
between. That plan's steps 4–7 (gap 4) come after this one and run on the one store.

## 1. Goal

1. **One price source.** Charts, research, screeners, ranks, baskets, valuations, alerts and scans all read one
   store: the alert price database, filled from FMP. Each listing goes back as far as FMP has it.
2. **One set of numbers.** An indicator gives the same value on a given bar wherever it is computed: on Charts, in an
   alert, in a scan, in a research page. That takes three things:
   - **the same formula:** done, with 69 `same` entries in `shared/indicatorCatalog.json`, proven by the parity
     fixtures;
   - **the same bars:** this plan, §3.1–3.2;
   - **the same start:** this plan, §3.3. Today an alert reads about a year, so an EMA or RSI seeded inside that year
     differs from Charts' line, which starts at the first bar.
3. **Checked, not hoped.** A test fails when client code reads another source. A prod check compares Charts' value of
   each `same` indicator with the engine's on the last bar, for a sample of names, to the printed decimal.

## 2. Where things stand (read from the code and prod, 2026-12-17)

### 2.1 Four sources today

| Source | What reads it |
|---|---|
| **Workbook ticker files** (`data/modes/<mode>/tickers/`, index-aligned to `dates.json`, the axis from 2009-12-31) | Workbook names, nearly every research page, screeners, valuations, baskets (`/api/batch-*`, `/api/performance*`, `getMetricSeries`, `fetchTickerOHLCV`) |
| **Yahoo cache** (`server/yahooPrices.ts`, from 2010, with `adjCloses`) | Names outside the workbook, and **every** name in Direction Ranks, Pair Setups and the Setups log, Daily Ranks' total-return record, Find Best MA, Signal Engine Analyzer, `/api/performance/group`, RS ratings, ADV, yield correlation, "Chart says". Also the price extension (the workbook's days after its last), stand-ins, live quotes, symbol search |
| **viz's own FMP hourly store** (`server/intradayPrices.ts`, FMP's REST API directly, 5 years) | Every hourly chart and hourly research page |
| **The alert database** (FMP, from 2021-03-01) | Alerts, scans, Breadth, Signal Performance, the scan view, the Alert indicator's engine side, the price extension's gaps, stand-ins, the Price sources report |

Weekly and monthly bars are built six different ways on the client (`chartFrequency`, `resampleIndicatorBars`,
`weeklyDownsample`, `completedWeeks`, `directionRank`, the ratio resampler). The alert database stores Monday-to-Sunday
weeks stamped Friday, and calendar months.

### 2.2 The alert database

- **Depth:**
  - 6,975 of 11,042 listings start exactly on 2021-03-01, the database's first day.
  - About 2,000 more start in 2022–23, cut short by the 750-bar first download a new ticker gets.
  - FMP has much more: Apple from 1985 (10,571 bars), Shell, Toyota and SAP from 1985–90, Realty Income from 1994,
    Tencent from 2004.
- **Size and machine:**
  - The database is 6.0 GB: daily 2.15 GB (14.9M rows), hourly 3.1 GB, weekly 0.57 GB.
  - Disk: 86 GB free of 150 GB, after freeing 70.7 GB of build cache on 2026-12-17.
  - Memory: 8 GB, about 3.5 GB of it free.
  - Postgres is untuned: `shared_buffers` 128 MB, `work_mem` 4 MB.
- **A full download:** about 3.8 MB of JSON per long-listed name, 0.5 MB gzipped (FMP compresses). The whole backfill
  is about 3–4 GB over the wire, about 3 hours at one request a second. Full history roughly triples the daily and
  weekly rows: about 5 GB more on disk. From 2003 it is less, measured after step 2. FMP's limit on this plan is
  bandwidth over 30 days, about 150 GB (hit once, in 2026-10, by the old 750-bar daily fetches); the daily jobs now use
  about 3 GB a month.
- **What it lacks:**
  - dividends or adjusted closes, so no total return;
  - ETFs, indices, FX and crypto that viz reads (SPY, VNQ, ^VIX, ^TNX, BTC-USD, the FX for ADV). It holds stock
    listings only. To check in step 1.
  - hourly bars, except for names an alert reads hourly.

### 2.3 What breaks on the engine side with full history

Ranked, from the survey of `stockalert/` (2026-12-17):

1. **Breadth's memory** (`apps/grpc/price_service/breadth.go`): it holds every daily bar since 2000 in memory under
   `GOMEMLIMIT=1GiB`, and reloads every 30 minutes with a 5-minute timeout.
   - At full history the panel alone exceeds the limit, and a reload briefly holds two copies.
   - Signal Performance waits for this panel.
2. **The split fix stops at 2021** (`apps/scheduler/internal/price/history.go`, `historyStart`). A split rewrite would
   leave every older bar at the old level: the bug fixed in PR #66, back again.
   - New tickers get 750 bars (`dailyLimit`, price_service's `backfillLimit`).
3. **Signal Performance** (`signal_report.go`): its replay walks every stored bar within a 10-minute budget and drops
   what doesn't finish. `GetSignalFires` is one reply under price_service's 16 MiB send limit, and it grows with
   history.
4. **Monthly alerts change by themselves.**
   - Monthly loads ask for 11,000 days (worker, scanner) or 30 years (secondary timeframes). Today they get about 69
     monthly bars; after the backfill, about 240.
   - Long monthly indicators go from "not enough bars" to firing.
   - History-aware operands (`ind_response_*`, `trend_template`, `frac_diff`) widen the same way.
5. **Per-bar work** grows about 3.5×: `GetConditionHistory`, against viz's 120 s deadline, and `GetIndicatorSeries`
   with `full_history`, which returns at most 5,000 bars.
6. **Whole-table queries** (`GetDailyStats`, `LastDailyPerTicker`, the stale scans) are full scans.
7. **`LoadPriceData`** is unary, with at most 50,000 rows and no cursor.
8. **Hard date floors** drop older bars: 1990 in scans, condition history and Signal Performance; 2000 in Breadth.

### 2.4 What changes on the viz side

- **Valuations.** A workbook name's multiples are the vendor's close ÷ estimate. New days stay continuous because the
  price extension scales its source by k = workbook ÷ source. If FMP's close becomes the price, each price-based
  series must be rebuilt, or it stops equalling close ÷ estimate:
  - P/FFO, P/AFFO, P/E and their yields;
  - the client's `COMPUTED_RATIO_METRICS`;
  - `shared/derivedMetrics.ts`;
  - attribution's P = M × E;
  - re-rate.

  The rules that sort each series already exist (`shared/valuationRules.ts`, `rescaleWithClose`).
- **The date axis.** Every daily reader drops bars whose day isn't on `dates.json`. That axis is the workbook's days
  plus the extension's.
- **Adjusted closes.** About 20 readers use Yahoo's `adjClose`: optimizers, Find Best MA, gap bars, hourly
  adjustment, pair legs, correlation, RS, yield correlation, the Daily and Direction Ranks records.
- **Names outside the stock list:** ETFs, indices, FX and crypto.
- **Volume:** workbook names have none today, and gain it.

### 2.5 Why the same bars still give different numbers: the start

A series' value on a bar can depend on where the computation started:

- **Windowed** (SMA, Bollinger, Donchian, percentile, regression…): exact once its window is loaded. Listed in
  `indicator/warmup_test.go` (`TestWindowedFunctionsStartWhole`).
- **Converging** (EMA and its family, Wilder RSI, ATR, ADX, MACD, HARSI, KAMA, Kalman…): the start's weight fades as
  (1 − α)ⁿ, so enough warm-up makes it vanish below any printed precision.
- **Whole-history** (OBV, A/D and other running totals; zigzag legs, TD counts, `bars_since`, streaks, and
  path-dependent stops such as SAR and Supertrend): the start never fades. Only the same first bar gives the same
  number.

No list in code says which function is which. The gaps plan's `startDependent` flag was never built.

## 3. Design

### 3.1 One store: the alert database, deepened

- **Full history for every listing.**
  - A one-time backfill in the worker: resumable like the history check (`app_documents` `price_backfill`), at one
    request a second.
  - It downloads each listing's history since 2003 and writes it through `rewriteHistory`, which rebuilds weekly
    and monthly bars.
- **FMP's whole history is the truth.**
  - A rewrite deletes every stored day FMP lacks. This removes the 121 days and 4 weeks the first history-check pass
    kept (Taiwan, 4 names).
  - New tickers and split rewrites download the whole history: `historyStart` and the 750-bar limits go.
  - The history check compares from the first stored bar.
- **A history version per ticker**, bumped by every delete, so a copy elsewhere (§3.2) knows to fetch a ticker again
  rather than append. As built (step 1): `price_ticker_changes` (`changed_at`, `deleted_at`, `history_version`),
  kept by statement triggers on the daily, weekly and monthly tables and `dividends` (migration 025), so every writer
  is covered.
- **Dividends** (FMP's dividend history), kept by the worker in their own table. Adjusted closes are worked out on
  read by one function in price_service, not stored: FMP re-adjusts every past `adjClose` at each dividend, so a
  stored column would go stale the way the 750-bar split download did.
- **Non-stock symbols viz reads** (ETFs, indices, FX, crypto) go in a list of their own, kept fresh by the worker on
  their exchange's calendar.
  - They never enter `stock_metadata`, so they never join the Global Universe.
  - Alerts can read them.
- **Hourly is one store:** `hourly_prices`.
  - Any name viz asks for is fetched from FMP on demand by price_service and stored with the same rules (the forming
    candle dropped).
  - Alert names stay fresh as today. viz's own hourly store retires.
- **The engine ready for depth** (§2.3), before the backfill:
  - **Breadth:** a smaller in-memory panel (float32, from a fixed year) that loads only new days, not everything every
    30 minutes.
  - **Signal Performance:** the replay is resumable, and the reply is paged.
  - **History windows:** sized from §3.3.
  - **Date floors:** the 1990 and 2000 floors become the first stored bar.
  - **Paged reads:** a paged, per-ticker `StreamBars` read with a cursor.
  - **Stats:** whole-table counts come from estimates or a cached count.
  - **Postgres:** tuned (`shared_buffers`, `work_mem`, `maintenance_work_mem`), with the duplicate `(ticker, x DESC)`
    indexes on hourly, weekly and monthly dropped, and `VACUUM ANALYZE` after the backfill.

### 3.2 viz reads only the store

- **A mirror in viz** (`server/bars/`): a per-ticker copy of the store on viz's disk (`/state`). It holds daily,
  weekly and monthly bars and dividends.
  - **Sync:** it syncs after each exchange's daily job. It takes rows changed since the last sync (`updated_at`), and
    the whole ticker again when its history version changed.
  - **Why a mirror:** research reads thousands of names at once and needs local files. The store stays the only
    source.
- **Every loader reads the mirror:**
  - `dataService`, `tickerData`, `yahooBars.loadBars`, `fetchDailyAnySymbol`, `/api/yahoo-prices*`;
  - the server's batch routes, nightly jobs and workers.
  - Workbook and other names load the same way. `inWorkbook` keeps meaning "has fundamentals", never "has different
    prices".
- **Adjusted closes** come from the store's dividends, through the same function.
- **Weekly and monthly** are the store's own bars.
  - The forming period is built by the same rule: one TypeScript copy of the Go rule, tested against stored bars.
  - The six client resamplers go.
- **Hourly** comes from the store.
- **Final bars only.** Indicators read final bars on both sides. A forming bar (today's daily before close + 40, the
  current hour) is drawn apart and labelled, and never fed to an indicator. That is how alerts read today (choice F).
- **The date axis.** Research's axis is the days the mode's names traded according to FMP (the extension's 25% rule),
  from the axis start (choice A). Charts and the alert pages draw each name on its own bars over its whole history, as
  weekly charts already do (`spacerTimes`).
- **Valuations** (choice V).
  - A workbook name's price-based multiples are rebuilt on FMP's close: multiple(t) = FMP close(t) ÷ estimate(t).
  - The estimate is the workbook's (its close ÷ its multiple on its own days, held after its last day, as the
    extension holds it).
  - It is in the workbook's units through a fixed per-name factor (×100 for pence), never a drifting k.
  - A name whose FMP close and workbook close differ by more than units (currency, a wrong listing) is listed and
    decided one by one before its switch.
  - EV multiples, estimates and fundamentals stay the workbook's.
- **Retired:**
  - the Yahoo cache and every Yahoo fetch;
  - the price extension's price part (the fiscal-year roll and held estimates stay);
  - `anchorK` / `priceSources`, stand-ins, the bad-row overlay;
  - viz's hourly store.
  - Yahoo search becomes a search of the store's listings; live quotes become FMP's.
  - The Price sources report compares the workbook with the mirror while workbook names switch, then retires.
- **Names FMP can't price** (`fmp: false`; Bucharest) show "no prices: FMP has none", never another vendor's.

### 3.3 One set of numbers: the same start everywhere

- **The rule:** a series starts at the name's first stored bar, everywhere.
  - Charts already reads the whole history. *Not so, as `what=onesource` found (step 8 part 4): Charts read each name
    on the workbook's date axis from 2009-12-31. Since #129 it reads every bar the store holds (`/api/chart-bars`).*
  - The engine loads, per expression, enough bars that its last values equal the whole-history values. By class:
    - **window:** the window, exact;
    - **converge:** warm-up until the start's weight is under 1e-9 (about 10× the period for an EMA, 20× for Wilder
      smoothing);
    - **whole:** every stored bar.
- **The class is on the list.** Each engine function's class is a field of `indicatorCatalog.json` (`start`:
  `window` | `converge` | `whole`, with its warm-up). `expr.RequiredHistoryBars` reads it through a generated Go
  table.
- **Tests:**
  - A Go test computes every function on a long fixture both ways, the whole history and the engine's load. It fails
    when the last 50 values differ by more than 1e-9 relative.
  - The Charts side checks the same classes.
  - A new function fails CI until it has a class.
- **Cost:**
  - Alerts (175 today) load more history: fine.
  - A scan of a `whole` condition over 10,000 names reads each name's whole history. If timing needs it, price_service
    caches per-name panels. Measured in step 3.
- **Live alerts move once, at the switch.** Every alert whose reading changes (monthly loads, history-aware operands,
  start-dependent conditions) is counted by kind before deploying (no names in CI). The change is the old
  numbers being wrong, so it is reported, not avoided.

### 3.4 How we know it's one

- **A source test** fails on client or server code that reads prices other than through the mirror: Yahoo routes,
  `/api/intraday`, a ticker file's `close`, FMP's REST API. It works like the time-zone test's banned list, with
  reasons for each exception.
- **A prod check** (`verify-prod.yml what=onesource`, counts only):
  - for a sample of names on each timeframe, Charts' bars equal the store's;
  - Charts' last-bar value of every `same` indicator equals the engine's (`GetIndicatorSeries` on the same name) to the
    printed decimal.

## 4. Choices

| | Question | Options | Recommendation |
|---|---|---|---|
| **A** | Research's date axis start | **A1** 2009-12-31 as today: research windows keep their length, only the source changes · **A2** 2000 · **A3** each mode's earliest FMP day | **A1.** Charts and the alert pages show each name's full history either way. Moving every study's window at the same time as its source would make it impossible to tell which change moved a result. Widen it later as its own step if you want deeper studies. |
| **V** | Workbook names' valuations | **V1** rebuild price-based multiples on FMP's close, estimates held from the workbook (§3.2) · **V2** keep the vendor's multiples, only the price moves | **V1.** V2 leaves P/FFO ≠ price ÷ FFO on every day the two closes differ, which breaks attribution and re-rate. |
| **M** | Memory | **M1** fit in the 8 GB box (Breadth from a fixed year in float32 with incremental loads, Postgres tuned) · **M2** a bigger Vultr plan | **M1**, measured after step 1. M2 only if the probes show it doesn't fit. It costs money each month, so it's your call. |
| **H** | Hourly | **H1** one store, filled on demand · **H2** keep viz's hourly store (same vendor, its own copy) | **H1.** H2 is FMP too, but two copies with different rules for the forming candle is the kind of second source this plan removes. |
| **D** | Total return | **D1** a dividends table, adjusted on read · **D2** store FMP's `adjClose` | **D1.** FMP rewrites every past `adjClose` at each dividend, so a stored column goes stale. |
| **F** | Forming bars | **F1** indicators read final bars only, everywhere; the forming bar drawn apart · **F2** Charts' indicators include it | **F1.** It's the only way an alert and a chart agree on the last bar. |

## 5. Build steps (with the recommendations: A1, V1, M1, H1, D1, F1)

Each step follows the usual pattern:
- the local gate;
- the PR's checks;
- a prod probe before merging, showing only expected fails with stores unchanged;
- a probe and the checker after deploying;
- no deploy during the 21:40 and 22:30 UTC jobs.

0. **Done 2026-12-17.** Freed 70.7 GB of Docker build cache (the disk went from 90% to 40% full). The deploy's
   prune now drops all build cache older than 3 days, not only dangling cache older than 14 days.
1. **The engine ready for depth** (stockalert):
   - the fixes in §3.1's last bullet;
   - whole-history downloads for new tickers and rewrites, with the orphan rule (the 121 days go);
   - the history versions table, the dividends table and its worker job, the non-stock symbols list;
   - `StreamBars`, Postgres tuning, the index drop.
   - Probe: memory, and Breadth, Signal Performance and scan timings.

   As built (2026-12-17):
   - **Part A** (PR #69): the worker and the database.
     - Whole histories, the orphan rule and periods removed.
     - The backfill switch `PRICE_BACKFILL` (off).
     - `dividends` with the daily dividend calendar.
     - `price_ticker_changes` (migration 025).
   - **Part B**: price_service.
     - Breadth stays at 2021-03-01. Its panel already filled price_service's 1 GiB (14.9M bars).
     - Breadth refreshes read only the changed tickers.
     - Loaders asked for every bar start at 1900.
     - The manual update downloads a new ticker's whole history.
     - Stats and newest-bar queries read indexes (`GetDailyStats` took 47 s, `LastDailyPerTicker` 5 s).
     - Migration 026 drops the duplicate indexes (932 MB).
   - **Not needed after measuring:**
     - Paging Signal Performance's reply: 9,074 fires; the replay took 8.5 s for 350 jobs and keeps finished jobs.
   - **Moved:**
     - `StreamBars` to step 4, where it is first read.
     - Postgres tuning to just before the backfill: it restarts Postgres, and its settings depend on the backfill's size.
   - **2003 start** (PR after #72): nothing before 2003-01-01 is kept. Every daily writer drops older bars and
     dividends (`calendar.BeforeHistoryStart`), whole-history downloads ask FMP from 2003, and the check, the backfill
     and the dividend calendar pause for a day when FMP refuses a request (`ErrFMPRefused`).
   - **Part C moved to step 5**, where it is first read.
     - All 45 benchmark ETFs viz reads (SPY, VNQ, XLRE, RSP, IWM, TLT, the Sigma groups) are already alert listings
       with bars, measured 2026-12-17.
     - What is missing is `^VIX`, `^TNX`, `^GSPC`, Bitcoin, Ether and one FX rate per listing currency (`<CCY>USD`;
       ADV conversion only). viz reads no futures.
     - FMP has them all, deep: `^GSPC` from 1927, `^TNX` 1962, EUR/USD 1971, `BTCUSD` 2009.
     - They need calendars of their own. Bitcoin trades every day (1,766 weekend bars), which the stock rule
       (`calendar.WeekendDuplicates`) would drop; FX has stray weekend bars.
     - Free-text symbols typed into viz's pickers are decided with them.
2. **The backfill.** Every listing's history since 2003, then `VACUUM ANALYZE`. If FMP refuses a request (its
   bandwidth limit), the backfill stops there and leaves FMP alone for a day, so the daily jobs keep their allowance.
   - Before it: count the live alerts whose readings will change (monthly loads, history-aware operands).
     Counted 2026-12-17 (the alert loaders read daily 365 days, hourly 90, weekly 2,000 and monthly 11,000):
     - 175 alerts: 59 weekly, 58 daily, 58 hourly, no monthly;
     - 5 have a window that reaches before their ticker's first stored bar: 4 weekly and 1 daily;
     - hourly is not backfilled.
   - Postgres tuning goes in just before it (moved from step 1).
   - After it: rows, sizes, memory and timings again; the Price sources report; the checker.

   **Done 2026-12-17** (PRs #74–#76):
   - **Before:**
     - Postgres settings in `stockalert/docker-compose.yml`: `shared_buffers` 512MB, `maintenance_work_mem` 256MB,
       `autovacuum_work_mem` 64MB, `max_wal_size` 4GB, `checkpoint_timeout` 15min.
     - A backup of the price tables and dividends: `/opt/backups/stockalert/prices-20261217T0728Z.dump`, 377 MB.
   - **The run:** `server-price-backfill.yml` action `start`, 07:41–13:44 UTC (6 h).
     - 11,042 listings: 10,575 deepened, 467 that FMP has no prices for (the same 467 that had none stored), 0 failed.
     - 30.7M daily bars added.
     - 1,272 stored days FMP no longer has were deleted, and 17 weeks and 26 months.
     - 321,000 dividends, on 8,298 tickers.
     - 4,579 listings now start in 2003; the rest start at their first FMP day.
     - The daily jobs ran beside it with no failures.
   - **The vacuum:** `VACUUM (ANALYZE, PARALLEL 0)`. Parallel failed: it keeps `maintenance_work_mem` in /dev/shm,
     which Docker caps at 64 MB.
   - **Rows:**

     | Table | Before | After |
     |---|---|---|
     | daily | 14.9M | 45.6M (6.5 GB) |
     | weekly | 3.1M | 9.5M |
     | monthly | 0.4M | 2.1M |

     The database went from 6.0 GB to 10 GB; 74 GB of disk free.
   - **Timings after:**

     | | Before | After |
     |---|---|---|
     | Breadth's full reload (Postgres reads all 45.6M rows) | 31 s | 63 s |
     | Breadth's panel | 14.9M bars | 15.9M bars (shorter stored histories filled in after 2021) |
     | Signal Performance report | 9,074 fires, 17 s | 26,203 fires, 34 s |
     | Retired report | | 65 s |
     | `GetDailyStats` | | 1.4 s |

     price_service used 716 MB after both, under its 1 GiB.
   - **Checks:** the checker passed 167/167. The Price sources report passed 15/15 with a new baseline, since Charts'
     bars are now compared from 2009, not 2021:
     - 9,010 names; 32.6% with any issue, 25.3% with a day over 1%;
     - flags: 166 level changes, 56 scale, 2 units, 10 one side stops.

     These are Yahoo-vs-FMP adjustments that step 5 removes.
   - **`PRICE_BACKFILL` stays 1.** A finished backfill never runs again, and with it on the monthly check deepens any
     history stored short.
3. **The same start** (engine): the `start` class on every list entry, `RequiredHistoryBars` reading it, the both-ways
   test, scan timing, and the count of live alerts that change.

   **Built 2026-12-17** (PR #78). Two changes to §3.3:
   - The rules are Go's, and the list carries their class. A test holds the two equal; the plan had a Go table generated from the list.
   - A start counts for under 1e-12, not 1e-9.

   - **The rules** (`stockalert/indicator/start.go`): every registered function is one of three classes, each with
     how far it reaches at its settings.
     - **window:** a window's length, exact.
     - **converge:** the bars until the start's weight is under 1e-12. An EMA's decay, Wilder's, a chain of m EMAs
       (DEMA, TEMA, T3), and Kalman's spectral radius. EMA(20) needs about 300 bars, RSI(14) about 390, EMA(200)
       about 3,000.
     - **whole:** every stored bar. These are OBV and A/D, SAR, Supertrend, Trend Magic, the TD counts and TDST, pivot
       and MACD S/R levels, trendlines, `bars_since`, `streak`, the `ind_response_*` zigzag, KAMA, VIDYA,
       McGinley and Connors RSI.
   - **What a condition needs:** `expr.RequiredBars(conditions, timeframe, span)` adds the rules up over nested
     inputs, `[-k]` and `_<tf>` operands, per timeframe. `alert.ConditionsNeed` / `AlertNeed` add the mixed groups,
     and `alert.SinceForBars` turns bars into a start date. It allows 210 daily bars a year, 7.5 days a week, and 3
     hourly bars a day, so holidays and thin names fit. `RequiredHistoryBars`, `SinceForHistoryBars` and the fixed
     250-bar warm-up are gone.
   - **The loaders** hold `max(today's look-back, the need)`.
     - The checker loads each ticker from the earliest start its alerts need, one query per start.
     - The scanner loads the need plus the scan's look-back.
     - Condition history, the signal replay and the scan view judge each past bar on the bars before it it needs
       (`needStarts`), so every bar reads its value from the first bar.
     - Response analogs load every bar.
   - **Tests:**
     - `expr/start_test.go` runs every operand of Add Alert's 614 conditions, the parity expressions and every
       function at its defaults. On only its bars, each equals its value from the first bar of a 6,000-bar history:
       on the last 50 bars, and on the last alone, to 1e-9, on two random histories. Of 744 operands, 540 are
       checked and 204 need every bar.
     - On only its bars, every `same` parity expression gives the number Charts draws from the first bar.
     - A function without a rule fails `indicator.TestEveryFunctionHasAStart`.
     - The list's `start` (`startOf` for a function of another class) fails `TestStartClassesAreTheList` when it
       differs, and `indicator-catalog` checks every engine entry has one.
     - Rules planted too short (EMA, Wilder, SMA, Kalman) were caught.
     - 145 of the 614 Add Alert conditions need every bar.
   - **Live alerts (prod, before deploying, counts only):**

     | group | alerts | readings changed | met or unmet changed | bars loaded |
     |---|---|---|---|---|
     | all | 175 | 0 (largest 7e-9) | 0 | 56,106 → 120,158 |
     | daily | 58 | 0 | 0 | 14,495 → 27,890 |
     | hourly | 58 | 0 | 0 | 25,288 → 66,004 |
     | weekly | 59 | 0 | 0 | 16,323 → 26,264 |

     No live alert uses a whole function, so none moves at the switch. Loading and evaluating all 175 alerts took
     6.2 s, against 3.7 s before.
   - **Scans** (3,000 of 11,042 listings, daily, 20 at a time, as RunScan):

     | scan | loads from | time | bars read | heap peak |
     |---|---|---|---|---|
     | today: RSI(14) < 30, 400 days | 2025-11-12 | 3.7 s | 0.78M | 4 MB |
     | new: RSI(14) < 30 | 2025-01-10 | 3.8 s | 1.35M | 6 MB |
     | new: Close > EMA(200) | 2012-09-26 | 16.8 s | 8.2M | 24 MB |
     | new: Close > Supertrend (every bar) | all | 22.8 s | 11.9M | 37 MB |

     Over every listing that is about 14 s, 62 s and 84 s, inside RunScan's 600 s, so no per-name cache is needed.
   - **Condition history** (local, 5,500 daily bars): 0.0–0.3 s for RSI, EMA(200), Supertrend, TD Setup and pivot
     proximity; 4.3 s for Indicator Response, every bar from the first. viz's deadline is 120 s.
4. **viz's mirror**: `server/bars/`, its sync, and `StreamBars` on the client side. Nothing reads it yet. Its rows are
   checked against the store.

   **Built 2026-12-17** (PR after #79). Nothing reads the copy yet.
   - **The store's side** (price_service `bars_mirror.go`). Three calls replace the plan's one `StreamBars`:
     - `GetBarTickers`: every ticker with rows (a skip scan of the four tables), or those `price_ticker_changes`
       names since a time. Each comes with its `history_version`, and the reply carries the store's clock.
     - `StreamBars`: one block per ticker and kind (daily, weekly, monthly, dividends), with every row or only
       those written since (`updated_at`). The rows and their history version come from one REPEATABLE READ
       snapshot.
     - `GetBarDigests`: per ticker and kind, the row count, the first and last day, and a sha256 over the rows.
   - **viz's side** (`server/bars/`):
     - **Files:** one per ticker and kind under `BARS_DIR` (`/state/bars`, outside the deploy's backup: the store
       can rebuild it). A file is a 24-byte header, the days, then each column as raw little-endian typed arrays,
       so a read is one file and no parsing. A manifest lists each ticker's history version and rows, and the
       sync's cursor. Every write is renamed into place, and the manifest is written after its files.
     - **Sync, every 15 minutes:** it asks for the tickers changed since the cursor, less 15 minutes, because a
       write is stamped with its transaction's start. A ticker the copy lacks, or whose history version moved, is
       read whole; deleted rows can't be seen any other way. Any other ticker gets only its rows written since,
       merged in. The cursor moves only when every ticker was read; a first sync that fails part way goes on
       from its own clock rather than starting again.
     - **Check:** every Saturday at 12:00 UTC and after a first sync. It compares every ticker's digests and reads
       whole again any that differs. That also catches a ticker a migration renamed with an UPDATE, which leaves no
       delete for the old name.
     - **Status:** `GET /api/bars/status`, `/api/bars/name/:ticker`, `POST /api/bars/sync`, `/check`.
       `verify-prod.yml what=bars` (action `check` or `sync`) prints counts.
   - **Tests:**
     - The two digests write the same bytes: `testdata/bar_digest.json` is read by Go and by `bars-mirror.test.ts`.
     - The file format round-trips NaN, -0 and unaligned buffers.
     - Syncs run against a store in memory with the database's rules. They cover new and rewritten bars, deletes,
       a ticker gone, a late commit (the margin, and the check finding what no margin would), a failure part way,
       a rename, a damaged file, and runs never overlapping.
     - CI's database job runs the three calls on Postgres.
   - **Measured on prod before merging** (read-only probe, every 11th ticker, as the sync reads):
     - 11,995 tickers have rows.
     - A first sync is about 58M rows and 2.5 GB, with about 10 minutes of the database reading, in 100-ticker
       calls of about 5 s each. The largest block is 256 KB.
     - A full check is about 5.5 minutes.
     - The box's load stayed near 2.
     - On the backfill's day, 10,566 tickers changed and 651 had a delete. A normal day is one new bar per ticker.
5. **Names outside the workbook switch:**
   - every Yahoo-cache reader goes to the mirror;
   - adjusted closes come from dividends;
   - non-stock symbols, search and live quotes move.
   - Direction Ranks, Pair Setups, Daily Ranks' record and the rest of §2.1's "every name" readers move for workbook
     names too, since none of them reads valuations.

   **In parts** (2026-12-18, from a survey of the readers):
   - Every Yahoo reader but the hourly one (step 7) reaches the same server hub: `fetchYahooPrices`,
     `fetchYahooPricesPaced` and `readCachedPrices` (`server/yahooPrices.ts`). These are the routes
     `/api/yahoo-prices/:ticker`, `/bars` and `/closes`, which the client's four loaders (`fetchYahooDaily`,
     `fetchDailyAnySymbol`, `loadBars`, `fetchYahooLeg`) and about a dozen direct fetches call, and the server's own
     jobs (ADV, RS ratings, Chart says, baskets, performance, the pairs screen, signals). So the switch is made there,
     not in 90 files. (Chart says' nightly run read the cache files itself; found and moved to the copy on
     2026-12-19, step 6.)
   - **Part 1, the read path; nothing switches.**
     - `server/bars/read.ts` reads a viz ticker's daily bars from the copy in the Yahoo readers' shape. The ticker
       becomes a store symbol by the Global Universe's own join, else the chain Breadth uses (`alertSymbolFor`).
     - Its adjusted closes come from the store's dividends through `shared/adjustedCloses.ts`, Yahoo's and FMP's
       rule (D1): a dividend scales every close before its ex-date by 1 − dividend ÷ the close before it.
     - `GET /api/bars/prices/:ticker` serves it. `GET /api/bars/compare` compares every listed Global Universe
       name's store prices with its Yahoo cache, without fetching: closes, and the dividend adjustment over the
       span. `what=bars action=compare` prints the counts.
     - Where the adjustments part, `GET /api/bars/compare/fmp` asks for a third opinion: FMP's own dividend-adjusted
       closes, on a sample of the names (`thirdOpinion.ts`). FMP adjusts by the dividends the store copies, so it
       tells a short read of them apart from FMP and Yahoo disagreeing.
     - `bars-read.test` holds the rule against Yahoo's own adjusted closes: 426 cached histories locally, 343 with
       dividends, within 1e-5.
     - Found: 5 of those histories have an adjustment that steps up going back. The cache merges a newer download's
       tail onto older bars and keeps their adjusted closes when a later dividend goes ex (`mergeTail`). Adjusting
       on read has no such step.
   - **Part 1 on prod** (2026-12-18; PRs #98–#101, `what=bars action=compare`). The comparison took 4.5 minutes:
     10,039 listed names, 465 not in the copy, 562 with no Yahoo cache, 9,012 compared since 2010.
     - **Closes.** 54% of names have at least one day over 1% apart, and 11% have more than 1% of their days over
       1%. These are the Price sources report's disagreements (units, scale, stand-ins), read over a longer span.
     - **The adjustment over 2010–2026.** It agrees within 0.5% for 64% of names (US 87%) and within 2% for 76%.
     - **199,143 dividends, each read from its own side's adjusted closes and matched by day:**
       - 172,168 are the same.
       - 9,027 are 100× apart, all in London (7,092) and Johannesburg (1,835). Yahoo adjusts a pence or cents price
         by a dividend read as pounds or rand: one London name's 2p dividend is a 1.3% step in FMP's adjusted closes,
         and 0.013% in Yahoo's. **The store is right there**, and switching fixes 352 names' total returns.
       - 10,893 are otherwise apart. 2,038 of them sit at a split's ratio (2, 3, 4, 5 or 10): one side adjusted a
         dividend before a split and the other didn't (Tokyo 832, US 546). The rest spread over every ratio.
       - 5,538 only Yahoo has (Tokyo 1,729, São Paulo 697, Singapore 286, Hong Kong 277, Istanbul 260), and
         1,527 only the store has.
       - 92 are Yahoo's cache stepping up where it merged a newer download.
     - **The 2,197 names that part by over 2%, by what moves them most:** 100× apart 374, apart 1,051, Yahoo's alone
       518, the store's alone 229, nothing over 0.2% 26.
     - **FMP's own dividend-adjusted series is no referee.** Where the two part, it sided with the store 150 times
       and with Yahoo 45 times, and matched neither 193 times. On control names, where they agree within 0.5%, it
       still matched neither in 20 of 77. The third opinion (`/api/bars/compare/fmp`) stays for reference.
     - **A store defect.** FMP can list two dividends on one ex-date (Toyota's 2020 interim: ¥100 and a ¥5 special,
       ¥105 as paid), and the worker kept one row per ticker and day (`dividendArgs`: the last given won).
       - **Fixed** (PR #102, live 2026-12-18 23:50 UTC): a day's rows are summed. On four days of FMP's calendar
         (8,570 rows, 2019 to 2025) every day with two rows was a regular dividend and a special: 198 names on
         2024-03-28, 168 of them in Tokyo, and 137 on 2025-12-30, all US. No dividend was listed twice under the
         same label. The old endpoint gives no label, so pairs of the same size (¥10 and ¥10) look identical there,
         and they are summed too.
       - A one-time **dividend refresh** in the worker (`app_documents` `dividend_refresh`, versioned) reads every
         listed ticker's dividends again to store the sums. It started at 00:00 UTC on 2026-12-19 and takes about
         3 hours. `server-price-history.yml` shows it.
     - **What the switch means:** names' adjusted closes become FMP's. Beyond London and Johannesburg, the two
       vendors' dividend records disagree on about 1 dividend in 10; which is right is a per-name question, and the
       repository is public, so per-name rows are read in the app, not in CI.
   - **Part 2, the hub switches.**
     - For a name the copy holds, the three functions answer from the store, behind a switch, with the check's
       counts before and after and research spot checks.
     - The price extension's workbook closes stay on Yahoo until step 6's units check: it calls the same
       `fetchYahooPrices`.
     - A name the copy doesn't hold stays on Yahoo until part 3.
     - **As built:**
       - `server/bars/hub.ts` is the hub's reader. `server/yahooPrices.ts` asks it first, through
         `setStorePriceSource`, in all three functions.
       - It answers only while the switch is on and the copy has synced, and only for a name the copy holds. It looks
         the name up by the ticker as asked (the Global Universe's join), then by the symbol the hub resolved.
       - An answer is the store's daily bars from 2010, the Yahoo cache's span, so pages load the same amount. Its
         adjusted closes are computed over the whole history and then cut. It is named as Yahoo's would be and
         carries `source: "store"`.
       - The store keeps final bars only. A name's newest bar is therefore the last session's, from its job (close +
         40 minutes) plus the copy's sync (15 minutes). That is how workbook names already read; Yahoo's forming bar
         is no longer drawn for these names until step 7 draws forming bars apart (F1).
       - The switch is `server/bars/switch.ts`: `BARS_DIR/source.json`, off until it is set, kept across restarts and
         deploys. `GET /api/bars/source` reads it and counts the hub's asks, and `POST ?store=1|0` sets it.
         `verify-prod.yml what=bars` sets it with `action=store-on` or `store-off` and reads it with `source`. All
         three ask the hub's route for a sample of listed names and count which source answered.
       - `/api/data/status`'s data stamp carries the switch, so open tabs drop the prices they hold when it moves.
       - These callers pass `{ yahoo: true }` and stay on Yahoo:
         - the price extension, until step 6;
         - ADV, which converts by the listing's currency, which the copy doesn't hold (part 3);
         - the store's comparison with Yahoo.

         A forced whole download (Data Management's Yahoo repair) is Yahoo's too.
       - The Price sources report follows the hub. With the switch on, a name outside the workbook is drawn from the
         store, so the report compares the store with itself there: its counts fall to the workbook's names.
       - Tests: `bars-read` (the switch, the hub's order, the cut from 2010).
   - **Part 3, the store's missing symbols** (Part C of step 1):
     - `^VIX`, `^TNX`, `^GSPC`, `BTCUSD`, `ETHUSD` and the FX rates, with calendars of their own;
     - viz's spellings mapped to them (`BTC-USD` → `BTCUSD`, `GBPUSD=X` → `GBPUSD`);
     - then Event Lab's Sigma universe and ADV's currency conversion move. ADV also needs each listing's currency,
       which the copy doesn't hold yet.
     - **What prod's copy held first** (2026-12-19, every Sigma index-universe symbol and the 15 FX rates viz had cached):
       - 44 of Sigma's 49 symbols, all of them ETFs, from 2003 or their first day: SPY, VNQ, TLT and the rest are listings.
       - Missing: `^TNX`, `^VIX`, `VXX`, `BTC-USD`, `ETH-USD` and every FX rate.
     - **FMP has them all** (checked 2026-12-19):
       - `^VIX`, `^TNX` and `^GSPC` from 2003, with no volume;
       - FX `XXXUSD` from 2003;
       - `BTCUSD` from 2009, seven days a week;
       - `VXX`.
     - **When FMP's bars end:**
       - FX's daily bar ends at 17:00 New York: GBPUSD's bar for 2026-12-18 closes with that day's 16:00 hourly candle.
       - Since 2025-03-30 FMP also has a short Sunday-evening FX bar, whose open is Monday's. Yahoo has none.
       - Crypto's bar is a UTC day.
     - **Currencies:** FMP's company profile gives each listing's quote currency, 200 symbols a request. Minor units are
       spelled `GBp`, `ZAc` and `ILA`.
     - **As built, the alert side:**
       - The worker keeps these series in the same price tables, so the copy syncs them as it syncs any ticker
         (`stockalert/apps/scheduler/internal/price/reference.go`).
       - The series are `^GSPC`, `^TNX`, `^VIX` and `VXX` on NYSE's calendar, `BTCUSD` and `ETHUSD`, and a rate for
         every currency a listing is quoted in, plus the 15 viz used. A rate is the currency's market-convention quote
         against the dollar: `EURUSD`, `GBPUSD`, `AUDUSD` and `NZDUSD`, and `USDJPY`, `USDARS` and so on for the rest
         (from 2026-12-19, PR #106 below; the first pass kept `XXXUSD` for all).
       - FX and crypto get calendars of their own (`stockalert/calendar/series.go`). They are in no job schedule, and
         say only when a bar is final: FX at 17:00 New York + 40 minutes, Monday to Friday, its Sunday bars dropped
         as weekend duplicates; crypto at midnight UTC + 40, every day, its week ending on Sunday
         (`calendar.WeekClosed`).
       - Once a session, each group is refreshed through the jobs' own tail-or-whole-history refresh. A series
         without the session's bar is asked again until 3 hours after it was due. FMP's profiles are read once a
         week into `stock_metadata.currency` (migration 027), which `GetFullStockMetadata` returns.
       - `server-price-history.yml` shows each series' bars and the listings by currency.
       - **Live 2026-12-19 01:39 UTC (PR #104).** Its first pass, three minutes after the worker started:
         - currencies for 10,576 of the 11,042 listings, in 29 currencies, with no request failing. The largest groups
           are USD 4,184, JPY 1,395, HKD 731 and EUR 655. 337 are quoted in pence (`GBp`) and 82 in cents (`ZAc`); 466
           have none.
         - 34 series stored whole: 28 FX rates (the 15, and ARS, CLP, CZK, HUF, IDR, ISK, MXN, MYR, NOK, PLN, SGD, THB
           and ZAR for the listings), `^GSPC`, `^TNX`, `^VIX`, VXX, BTC and ETH. They run from 2003, or their first
           day (ETH 2015, TWD 2004), to 2026-12-18, with weekly and monthly bars. None is missing or behind.
       - The checker passed 167 of 167.
       - **The first comparison with Yahoo** (`what=bars action=reference`, after PR #105) failed two of its checks.
         Measured locally on each side's whole history since 2010:
         - Yahoo dates its FX bars a day after FMP: Yahoo's GBPUSD for day D is FMP's for D−1 to a median 0.04% (0.0%
           of days over 1% since 2021), against 0.29% on the same day. FMP's dating is the right one (its day ends at
           17:00 New York). The comparison now holds an FX rate to Yahoo's next day.
         - FMP rounds `XXXUSD` to six decimal places: `IDRUSD` is 0.000054, two significant figures, so it moves in
           1.7% steps. Its `ARSUSD` was wrong in June 2024 (0.0007, 1,428 pesos a dollar, while its `USDARS` was 905.5
           and Yahoo's 902). Its `USDXXX` quotes are precise and right: against Yahoo's `XXX=X` since 2021, `USDJPY`
           0.06% median and 0.1% of days over 1%, `USDARS` 0.02% and 0.8%, `USDZAR` 0.08% and 0.8%, `USDIDR` 0.18% and
           4%. The largest gaps are Yahoo's bad prints (`USDZAR` 14.86 on 2024-11-15, when it was 18.14).
         - So the worker keeps the convention quote (`fxPair`), migration 028 deletes the 25 inverted rates it stored
           on the first day, and viz inverts the held quote for the other direction.
         - Bitcoin agrees since 2021 (0.03% median, 0.2% of days over 1%). Before 2021, 17% of days are more than 1%
           apart: the two take their prices from different venues.
       - **Live 2026-12-19 02:19 UTC (PR #106).**
         - Migration 028 ran, and the worker stored the 28 convention quotes from 2003, with weekly and monthly bars.
           `USDISK` was a day behind: FMP hadn't published its 12-18 bar.
         - viz's copy synced them at 02:30 and holds 12,029 tickers, the 34 series included.
         - The checker passed 167 of 167.
         - `what=bars action=reference` passed 13 of 14. Since 2021:
           - Indices and crypto match on the same day: `^GSPC` 0 of 1,498 days over 1% apart, `^VIX` 1, `^TNX` 1,
             VXX 0; BTC 5 of 2,177 (median 0.03%), ETH 9.
           - FX against Yahoo's next day: the majors are 0.03–0.06% median and `USDHKD` 0.006%. The widest that pass
             are `USDBRL` (0.24%, 3.9% of days over 1%) and `USDIDR` (0.19%, 4.1%).
           - The failure is `USDCLP`, at 0.38% median with 7.9% of days over 1%. It is Yahoo's `CLP=X`:
             - stuck at 1,050.26 from 2022-07-18 to 07-20 while FMP's peso fell from 972 to 926;
             - 16 one-day spikes over 2% that reverse the next day since 2021, against FMP's 7;
             - 0.02–0.06% off FMP in 2021–22, then about 0.4% from 2023, with days 3–4% below FMP's (2024-01-29: 894.85
               against FMP's 928.51 the day before).
           - The check will list `USDCLP` as a known Yahoo fault, with that evidence, in the next code PR.
     - **As built, viz's side:**
       - The hub finds a series under Yahoo's spelling (`server/bars/hub.ts` `seriesSpellings`: `BTC-USD` → `BTCUSD`;
         `^VIX` is spelled alike). An FX rate is held as its convention quote: `GBPUSD=X` is `GBPUSD`, `JPYUSD=X` is
         `USDJPY` inverted (each price its reciprocal, the high the low's), `JPY=X` is `USDJPY` as held.
       - Its answer is in the quote currency, as Yahoo's is (dollars but for `JPY=X` and the like). A listing's answer carries the listing's quote currency, from
         `GetFullStockMetadata` through universeSync's cached listings (`listingCurrency`).
       - ADV now reads the hub. It converts by `currencyUnit`, which knows `GBp`, `GBX`, `ZAc` and `ILA` as hundredths:
         Yahoo's `ZAc` had been asked for as a "ZAC" rate, which doesn't exist. Its rates come from the hub (`GBPUSD=X`),
         so the store's when the switch is on.
       - A listing whose currency the alert database hasn't read asks Yahoo.
       - Event Lab's Sigma universe moves with the hub: its ETFs are listings, and its `^TNX`, `^VIX`, `VXX`, `BTC-USD`
         and `ETH-USD` are now series.
       - Checks: `what=bars action=source` (and `store-on` / `store-off`) also ask the hub for these series and count
         which the store answered. `action=reference` compares each series in the copy with Yahoo's own
         (`/api/bars/compare/reference`, `seriesAgreement`): since 2021, indices and crypto on the same day (under 2%
         of days over 1% apart), FX rates against Yahoo's next day (a median under 0.3%, under 6% of days over 1%:
         Yahoo's own FX history has bad prints). It also fails on an inverted rate left in the copy.
       - Measured before: Yahoo's `^TNX` is in FMP's units (4.979 against 4.98 on 2026-12-18), its `^VIX` closes are
         FMP's, and BTC's UTC-day close is within 0.03% of FMP's.
   - **Part 4, search and live quotes:** the store's listings and FMP's quotes. Yahoo then has no reader outside the
     price extension (step 6) and hourly (step 7).
     - **What reads them:**
       - search (`/api/yahoo-search`): the sidebar's ticker box, Charts' symbol pickers (`useYahooSearch`), and the
         alert pages' BSE India ISIN lookup (`stock-alerts/viz/chart-symbol.ts`);
       - live quotes (`/api/quotes/live`, Yahoo's spark endpoint): Event Lab's Sigma and Earnings pages.
     - **FMP's batch quote** (`/api/v3/quote/A,B,…`, checked 2026-12-19) answers listings, `^VIX`, `USDJPY` and
       `BTCUSD` alike, with `price`, `previousClose`, `timestamp` and `exchange` (NASDAQ, LSE, INDEX, FOREX, CRYPTO,
       JPX), and leaves out a symbol it doesn't know. It has no market state.
     - **As built** (both follow the price source switch; with it off nothing changes):
       - Search (`server/bars/search.ts`): the alert database's listings the copy holds, and its series, matched by
         symbol (either spelling), ISIN or name. A listing is offered under Charts' spelling (`toChartSymbol`), so a
         pick charts from the store. Ranking is exact symbol or ISIN first, then the symbol without its suffix, a
         symbol prefix, the name's start, a name word's start, then anything containing the query; bigger companies
         come first on a tie. An FX rate held as `USDJPY` is offered both ways, `JPY=X` and `JPYUSD=X`.
       - Yahoo's hits for names the copy doesn't hold follow, at most 5, tagged `source: "yahoo"`, which the sidebar
         and the pickers show as "Yahoo": their prices still come from Yahoo through the hub, until step 8 decides
         what happens to names outside the store. Typing a symbol as-is still works.
       - Live quotes (`server/bars/quotes.ts`): FMP's batch quote, 100 a request, for every asked name the copy
         holds (resolved as the price answers are: `resolveHeld`), a rate inverted where held the other way round,
         with the listing's currency. Yahoo answers the rest, and any batch FMP refuses.
       - Market state is worked out from viz's own session table (`shared/marketHours.ts` `statusAt`, with FMP's
         holidays) for the quote's exchange; FX is open Sunday to Friday 17:00 New York, crypto always. An exchange
         the table lacks gets none, and Sigma's live dot then stays off.
       - Check: `what=bars action=source` (and `store-on`) also ask search four public queries and quote four public
         symbols, and count which source answered.
     - Deployed 2026-12-19 02:53 UTC (PR #107), switch off: `action=source` 12/12 (search and quotes Yahoo's), the
       checker 167/167.
   - **The switch on** (2026-12-19 03:46 UTC, `what=bars action=store-on`):
     - **Before it**:
       - The dividend refresh finished at 03:28 UTC. It checked 11,042 tickers, with 0 failures, and stored 321,179
         dividends. 3,587 of them are summed days.
       - The copy synced at 03:40.
       - `action=compare` then ran on 9,013 names since 2010.
     - **What `action=compare` found:**
       - Closes are as part 1 found: 54.3% of names have a day over 1% apart, and 11.3% have more than 1% of their
         days so.
       - The adjustment agrees within 0.5% for 69.0% of names (part 1: 64%), and in the US for 92.0% (87%).
       - Dividends, with each day's rows now summed:
         - 174,542 are the same (part 1: 172,168);
         - 9,084 are 100× apart, in London and Johannesburg, where the store is right;
         - 8,472 are otherwise apart (10,893);
         - 5,529 only Yahoo has, and 1,525 only the store has.
       - The names that part by over 2%, by cause: 100× 371, apart 697 (1,051), Yahoo's alone 533, the store's
         alone 258, nothing over 0.2% 29.
     - **Checks with the switch on:**
       - `action=store-on`: 16/16. All 40 of 40 sampled names are answered from the store, and their bars are the
         copy's, from 2010. 21 of 21 series are answered from the store, in dollars. Search gave 17 hits from the
         price database and 20 marked Yahoo-only. FMP quoted 4 of 4 live.
       - The checker: 167/167.
       - The research probe (four optimizers, with the engine and blocked): 18/18. Its name has 4,267 bars from the
         store.
       - `action=reference`: 14/14, with USDCLP listed as Yahoo's fault.
       - `what=prices action=run`: 9,572 names. 9,569 agree, 3 have a day over 1% and 1 is flagged, all three
         workbook names. Charts' non-workbook names are now the store's own bars, so they agree by construction,
         as part 2 said. The other column counts 260,965 days that are off Charts' date axis, foreign sessions the
         axis lacks.
     - **Still on Yahoo:**
       - the price extension (workbook closes and valuations), until step 6;
       - hourly bars, until step 7;
       - names the copy doesn't hold, until step 8;
       - the store's comparison with Yahoo.
     - **To undo:** `what=bars action=store-off`. Open tabs reload their prices on the next data stamp.
6. **Workbook names switch:**
   - Before it, the units and currency check: every workbook name's FMP close against the workbook's, each one that
     differs by more than units listed for you.
   - Then the valuations rebuild (V1) and the axis from FMP's days, and the price extension's price part retires.
   - Checks: `what=valuation`, `what=prices`, and research spot checks (the same study, before and after, with
     differences explained).
   - **In parts:**
     - part 1: the check, the rebuild and its switch (deployed off), held names decided in Data Management;
     - part 2: the axis from FMP's days within the workbook range;
     - part 3: the price extension's Yahoo, anchor and bad-row overlay retire, once no name is held.
   - **Part 1, as built** (`server/workbookPrices.ts`, applied by `server/priceExtension.ts`):
     - **The switch:** `workbook` in `BARS_DIR/source.json`, beside `store` (`switch.ts`); off until set.
       `POST /api/bars/source?workbook=1|0` sets it and starts a price update. The data stamp carries it, so
       open tabs reload.
     - **The check** runs on every price update, switch on or off, for every workbook name:
       - It compares the workbook's closes with the copy's on every workbook day both have, since 2003. The report
         reads only the days since 2021-03 that the gRPC window gives it.
       - It leaves out the rows the extension already knows aren't closes (bad dates, placeholder rows).
       - It uses the report's own comparison (`compareBars`). Pence against pounds gets a fixed ×100 (or ÷100),
         never a drifting factor.
       - A name passes when no day is over 1% apart, there is no scale, step or end of the store's bars, it shares
         at least one day with the store, and the latest Price sources report doesn't list it.
       - Every other name is held on the workbook's prices, with its reasons.
     - **Your decision** (Data Management › "Workbook names' prices", `workbook-prices.json` in the mode's folder;
       `GET /api/workbook-prices`, `POST /api/workbook-prices/decision`):
       - "Use FMP's prices" moves a held name;
       - "Keep the workbook's" keeps it;
       - "Undo" forgets the decision.
       - Since 2026-12-24 a step (a split or spin-off one side never adjusted) can move too: its bars become the
         store's, step and all, and its multiples and yields move with the store's close brought to the workbook's
         level on its side of the step (`level`: each side's median ratio over its shared days), so the workbook's
         per-share figures, adjusted as its own closes were, still divide a close on their basis (`step-v1`).
       - Another scale with no step, or the store's bars ending, can only be kept: FMP's prices can't be the
         same name's.
       - A decision starts a price update.
     - **The rebuild** (switch on, for a name that passes): on every workbook day the store has:
       - open, high, low and close become the store's × the factor;
       - each P/x multiple moves × (new close ÷ workbook close), and each yield ÷. So a multiple is FMP's close ÷
         the workbook's own estimate that day (V1).
       - The price statistics (N-month change, 52-week high and low, % off them) are computed again from the
         rebuilt bars (`makePriceStat`, as on the extension's new days), where their look-back lies inside the
         axis. On the axis's first year they move with the close.
       - EV multiples, estimates and fundamentals stay the workbook's.
       - A day the store lacks keeps the workbook's bar (counted as "kept").
       - The days after the workbook come from the store too (`pickBars` with `primary: "store"`, source `store`),
         and the bad-row overlay doesn't touch a rebuilt name.
     - **Undoing it:** before a rebuilt file is written, every series the rebuild changed is saved as the workbook
       had it, with a hash of what was written (`price-rebuild/<TICKER>.json`). The strip, which runs before every
       data write and upload, puts a series back where the file still holds what was written, then the overlay's
       cells, then cuts the added days. A series written since is left, and logged. So an upload still sees the
       workbook as uploaded, and turning the switch off puts every name back on the next run.
     - The run's fingerprint carries the switch, the decisions, the report's list and a digest of every workbook
       name's store bars. A run with none of them changed rewrites nothing.
     - The state (`price-extension.json` `workbook`): each name's check, which were rebuilt, days set and kept.
       `/api/price-extension` shows it, and Series Health counts names on the store's bars.
     - **Checks:** `what=bars action=workbook` counts names that pass and names held, by reason (counts only).
       `workbook-on` / `workbook-off` set the switch and wait for the run. Then `what=valuation`, `what=prices
       action=run` (rebuilt names agree by construction), the checker and the research probe.
     - Tests: `workbook-prices` (the check, the rebuild, the price statistics, the record, and the price update
       end to end with a copy of the store).
   - **Part 1 on prod (2026-12-19, PR #108):**
     - Deployed 04:37 UTC with the switch off. The whole-history check: 72 workbook names, 60 pass, 12 held.
       - Reasons (a name can have several): days over 1% apart 11, a step 5, listed by Price sources 3, not in the
         store 1.
       - 9 of the 12 have over 20 days over 1%, and 11 have their largest difference before 2021-03, where the
         report doesn't look. That is why the report listed 3.
       - 6 held names can be moved from the panel; 6 can only be kept (5 steps, 1 not in the store).
     - Before: `what=valuation` 30/30, the checker 167/167, the panel probe 11/11.
     - **Switch on 04:52 UTC** (`what=bars action=workbook-on`): 60 names rebuilt, 226,782 workbook days set to the
       store's bar, 6 kept (the store lacks them), no held name touched, the run 71 s.
     - After:
       - `what=valuation` 30/30;
       - `what=prices action=run`: 9,569 of 9,572 agree; the 3 that don't are held workbook names, as before; the
         price update's days: 355 shared, 0% over 1%;
       - the checker 167/167, the research probe 18/18.
     - Every check had 0 artifacts.
     - Left: the 12 held names, decided in Data Management. To undo the switch: `what=bars action=workbook-off`.
     - **Every name on FMP's prices (2026-12-24, asked: "switch to FMP for all of them").** That morning 61 passed and
       11 were held (5 with a step), none decided.
       - "Use FMP's prices" was recorded for all 11: one from the panel, ten through CI.
       - The 6 without a step moved on the next price update: 67 pass.
       - PR #158 let a step move, its valuations kept at the workbook's level on each side (`level`, above). Deployed
         20:32 UTC; the next update rebuilt all 72, 0 held, 275,148 workbook days on the store's bars, 6 kept.
       - The 5 steps' levels:
         - 4 before 2021-03: 1.42, 1.36, 1.37 and 0.395.
           - In the first three the workbook's close drops at the step and FMP's doesn't: an event FMP's history
             adjusted for and the workbook's didn't, a spin-off perhaps.
           - In the last, FMP's close drops 62% in 2010 and the workbook's doesn't: FMP's bars unadjusted for a split.
         - one after: 0.929;
         - all 1.00 after their step.
       - (P/x × estimate) ÷ close equals the level on each side for every one of them. So the multiples didn't move
         at the step, and since it they are FMP's close ÷ the workbook's estimate like any other name.
       - Charts draws FMP's bars for them, the 2010 split's gap included, as the alerts read them.
       - After: `what=valuation` 8/8, `onesource` agrees, the checker 167/167.
       - A decision a run reads late waits for the next run: a run started by one POST reads the decision file once,
         after loading the alert bars (the first run read 3 of 10).
   - **Part 2, measured (2026-12-19): nothing to move.** The axis is already FMP's days for the workbook names.
     - It has 4,268 days, 2009-12-31 to 2026-12-18; FMP has 4,267 in that span. The one extra is 2009-12-31, the
       axis's first day, before the hub's 2010 start.
     - No FMP day is off the axis, and every listed workbook name has a bar on every axis day.
     - The price extension adds days after the workbook's last from the store's bars (part 1), so the axis keeps
       following FMP's days. Since 2026-12-19 it adds no weekend day (below).
   - **Weekend bars** (2026-12-19, asked: "only trading days' prices, nothing on weekends"). Measured on prod:
     - In the alert database, a weekend bar was real in crypto (BTCUSD 1,766, ETHUSD 1,186), which trades every day,
       and in India's special sessions on NSE and BSE: Muhurat on a weekend Diwali, Budget days, special Saturdays.
     - Not real were 422 Sunday copies in 134 retired tickers' histories (`.AX` 147, `.HK` 141, two without a suffix
       105, a few in `.KL`, `.T`, `.L`, `.JK`, `.TW`), mostly at daylight-saving changes. Migration 013 had cleaned
       only listed tickers. Also one listed ASX bar: a suspended listing's frozen price dated Sunday 2026-12-13, with
       no Monday beside it, which the writers' rule (a weekend bar with its weekday twin in the same fetch) kept.
     - In viz's Yahoo cache, besides crypto and India, 43 FX files held Yahoo's Saturday snapshot of the day. One
       Australian file was still in UTC days (written before 2026-12-16: its Sundays are Monday sessions). The
       hourly store had none.
     - Weekly bars were all stamped Friday; monthly bars on a weekend were India's and crypto's, and one retired
       ticker's.
   - **What changed (2026-12-19, PRs #109 and #110):**
     - The alert worker drops every weekend bar on an exchange with session data, all of which trade Monday to Friday
       but India's, and deletes a stored one (`calendar.WeekendDuplicates`). Crypto keeps every day.
     - Migration 029 deleted the 423 stored, rebuilt the 423 weeks and 1 month they sat in, and kept the 5,424
       real weekend bars. Its selection took 2.4 s on prod in a read-only dry run.
     - viz leaves them out where daily bars come in (`shared/weekendBars.ts`, `server/weekendGuard.ts`): the copy's
       reader, the Yahoo hub's answers, Chart says' worker and the price extension's new days.
       - Kept: crypto, India, and a market whose weekend bars are regular (at least 8, over a tenth of its bars: a
         Sunday-to-Thursday market). None is in either source today.
       - A Yahoo file still in UTC days is left as it is; it is downloaded again whole when next fetched.
       - Counted in `/api/source-health` (`weekendBars`).
     - Chart says' nightly run read its Global names from the Yahoo cache files, not through the hub. With the switch
       on, those files aren't refreshed for the names the copy answers, so its readings would have frozen. It now
       reads those names from the copy (`storeDailySymbol`).
   - **On prod (2026-12-19 16:33 UTC):** #109's own deploy stopped at viz's tests: a source check in `weekend-bars`
     matched text that a Windows checkout's CRLF hid from local runs. #110 narrowed it, and reads sources with LF so a
     local run sees what CI sees; every test of the deploy's test step was then run on an LF checkout before merging.
     - Migration 029 applied. The alert database's weekend bars are now India's (2,472 in 378 tickers) and crypto's
       (2,952 in 2), and nothing else (`server-price-history.yml`).
     - viz's copy re-read the 135 tickers 029 changed whole in its next sync (the 134 retired tickers and the ASX
       listing), and still matches the store.
     - Through the hub's route: `^GSPC`, `^VIX`, `^TNX` and four FX rates have no weekend bar; BTC and ETH keep theirs.
       Of 400 sampled listed names (385 from the store), the 10 with weekend bars are all Indian (BSE 9, NSE 1:
       2010 to the 2026-11-08 Muhurat session); the other 385 have none.
     - Chart says ran on the new code: 9,574 of its 9,581 Global names read from the copy, names stale 101 → 33,
       14 minutes.
     - The store check 8/8, the probe 16/16, `what=valuation action=server` 8/8, the checker 167/167; `/api/kv` and
       `/api/workspaces` unchanged; 0 artifacts.
7. **Weekly, monthly and hourly:** the store's bars and the one forming-period rule; hourly from the store; forming
   bars apart (F1). viz's hourly store retires. In three parts.
   - **Part 1, one period rule (2026-12-19):** before viz could read the store's weeks and months as its own, the two
     sides had to build them alike. They didn't, and neither did the store's own writers:
     - the three Go writers (the worker, price_service's manual update, alert_service's updater) each had a copy. On a
       0 low (FMP writes 0 for a low it lacks) the worker's let it give way to the next day's low, losing the days
       before it; the others, and migrations 014, 024 and 029, took the plain minimum. None returned the periods in
       order;
     - viz had six resamplers. All but one grouped Monday to Sunday; `weeklyDownsample` flushed at every Friday, so an
       Indian Sunday session became a week of its own. Their period volume dropped what came before a missing day.
   - Now one rule, `calendar.WeeklyBars` / `MonthlyBars` (`stockalert/calendar/period_bars.go`), and its TypeScript copy
     `shared/periodBars.ts`:
     - a week runs Monday to Sunday and the store stamps it Friday; viz still draws it at its last day, so its candle
       lands on a day the chart has. A month is the calendar month, stamped with its last daily bar;
     - first open, highest high, lowest low above 0 (0 only when no day has one), last close, volumes summed (viz: none
       when the last day has none). Since the follow-up below, the first open above 0, and a missing high never wins.
   - All three Go writers call it. In viz, Charts' frequency switch and the indicator registry's resampler
     (`lib/periodCandles.ts`), `weeklyDownsample`, `completedWeeks`, Pair Rank's and Direction Ranks' keys and a pair's
     legs go through it. Pair Rank's keys are the same numbers, so `judgeHash` and saved lists don't move.
   - `stockalert/calendar/testdata/period_bars.json`, written by Go (`UPDATE_PERIOD_BARS=1`), holds the Go rule, each
     writer's wrapper (`TestPeriodRuleIsTheFixture`) and the TypeScript rule to the same bars. `period-bars` holds every
     viz resampler to the rule on series with gaps, weekend sessions and 0 lows, and fails on an old grouping.
   - `verify-prod.yml what=bars action=periods` (`server/bars/periodsCheck.ts`, `GET /api/bars/periods`) runs the rule
     on every ticker's daily bars in the copy against its stored weeks and months: how many agree, which fields differ,
     and which old rule a differing low matches. What it finds decides whether stored periods are rebuilt.
   - **On prod (2026-12-19, PR #111, deployed 17:42 UTC):** the checker 167/167, `what=valuation action=server` 8/8,
     the worker restarted cleanly. `what=indicators` failed on one Charts MACD S/R (SMA) daily case: 5 readings a bar
     apart, values within 1e-13. The same check on the code before #111 failed the same way: a tie on current prod
     bars, not the rule.
   - **What the check found** (4/4; with #112's breakdown by ticker, year and field):
     - No stored low is either old rule's where it differs from the one rule: nothing to rebuild for the 0 low.
     - Weekly: 9,545,787 stored weeks, 99.86% the rule's. 13,076 differ in 1,276 tickers, only 53 of them listed:
       open 11,600, high 7,617, low 7,151, close 321, volume 13,024, nearly all 2023 (11,975), mostly retired tickers
       whose last bar is from June 2026. 3,312 stored weeks have no daily bar, all in 2021. 813 retired tickers lack
       their last week.
     - Monthly: 2,121,877 stored months, 99.98% the rule's; 368 differ in 185 tickers (27 listed). 1,232 tickers, none
       listed, have no monthly bars at all; 3,778 months are missing inside histories (2021 to 2023).
     - The 10,596 tickers "one month behind" were December, still forming: the check now counts the forming period
       apart.
   - **The repair (follow-up):** the worker's period rebuild (`apps/scheduler/internal/price/period_rebuild.go`):
     - once per `periodRebuildVersion`, it goes over every ticker with daily bars, listed or not. Where a stored week
       or month differs from the rule (any field or its stamp), a finished one is missing, or one inside the dailies'
       span has no daily bar, it writes every week (or month) of the span again;
     - no FMP. Bars stored before the first daily stay. The newest period of a series without a calendar stays until
       it has stopped for 14 days;
     - the monthly history check now compares the same way, not closes alone;
     - the rule now opens a period at its first open above 0 and never takes a missing high (a NULL in the store reads
       as 0, NaN in the copy), so a day FMP gave no open can't start a candle at 0.
     - The check counts what the rebuild leaves: bars before the first daily (`storeBefore`), the period forming
       (`forming`), and opens that are a first day's missing one (`openOld`). Progress: `server-price-history.yml`.
   - **On prod (2026-12-19, PR #113, deployed 18:43 UTC):**
     - The rebuild ran 18:53–19:10 UTC over 12,029 tickers, 0 failed:
       - weeks: 1,325 tickers rebuilt, 13,075 differing and 824 missing weeks written;
       - months: 1,426 tickers rebuilt, 368 differing and 72,855 missing months written, 3 rows stamped on another
         day replaced.
     - The open rule changed no stored bar (13,075 weeks differed, as the check had counted before it). It guards
       what comes.
     - `what=bars action=periods` after viz's copy synced:
       - 9,546,611 weeks and 2,194,732 months, all equal; no gap, none behind;
       - left: 3,312 weeks stored before their ticker's first daily bar (2021), 2 weeks after a ticker's last daily
         bar, and December still forming.
     - `what=indicators` passes with the MACD S/R tie listed. The checker 167/167: its first run, minutes after the
       deploy, failed one test while Signal Performance was still loading after price_service's restart. 0 artifacts.
   - **Part 2, forming bars apart (F1), Charts:** an indicator reads finished weeks and months only, as an alert does,
     and Charts draws the one still forming apart.
     - When a period is finished: `shared/formingPeriod.ts` (`periodFinished`). The store writes a week or month once
       the daily bar of its last session is final (`calendar.BarPeriodClosed`), and viz holds final daily bars only
       (every daily series sits on the date axis of finished sessions). So a period is finished once no session of the
       market is left in it after the series' newest daily bar, or once it has passed:
       - US listings know their holidays (`holidayCalendarFor`), others don't. A holiday on a period's last weekday keeps a
         foreign name's period forming until it has passed: late, never early;
       - crypto's week ends on Sunday.
     - Indicators: `resampleIndicatorBars` leaves the forming period out. Every Charts indicator with a bar size of its own
       goes through it: MAs, RSI and the rest, the registry's, the bands, MiniChart's, Indicator Response's legs panel.
       `finish: null` keeps it, for a reading that asks for it by name.
     - Charts: on a weekly or monthly chart, and on a pane's or a series' own bar size, ChartPane splits the forming
       period off before anything reads the bars (`splitPaneForming`, `lib/chartFrequency.ts`):
       - the candles, each price line (a close, a compared close, a pair's price ratio) and every indicator end at the
         last finished period;
       - the forming candle is hollow, a price line's forming point a dot, each labelled "Week forming" or "Month
         forming" on the price axis, and the pane's label row names it;
       - other lines (valuations, fundamentals) keep their newest value: they aren't bars.
     - MiniChart's W / M: the same, a dot apart.
     - **Today's session** (part 2b): viz's daily bars are finished sessions only (the date axis holds a day once it is
       final), so while a market trades Charts draws today's bar so far apart, from the live quote:
       - the quote route (`POST /api/quotes/live`: FMP's quote for a name the store holds, else Yahoo's) gives each
         quote its session's day in the exchange's zone (crypto UTC, FX none) and its open, high, low and volume. A
         symbol asked again within 30 s gets the same quote.
       - `lib/liveBar.ts`: one poller for the page, once a minute per symbol while its market trades (REGULAR, or POST
         before the day is final), every ten minutes otherwise, not while the tab is hidden; never a weekend day (the
         axis has none).
       - ChartPane (`liveDay`, Charts' own panes only; a pair's ratio has no one quote): on a daily chart a hollow
         candle and a dot after the close line, "Day forming", after the last finished day; at a week or month folded
         into the period's forming candle (`withLiveBar`). Never read by an indicator: it joins them once the day is
         final.
       - On prod (2026-12-19, PR #115, deployed 21:38 UTC, a Saturday):
         - the route's quotes carry their session's day and bar (3 of 3, all from FMP), and a repeat inside 30 s gets the
           same quote;
         - Charts asks once on opening, and shows no "Day forming" with every market shut; the month tags are as before;
         - probe 14/14, checker 167/167.
         - The tag itself is to be seen in a trading session.
     - **Research pages** (part 2c): they read finished weeks and months only too.
       - The census found no look-ahead: every page that builds weeks and months reads a period only at its last day.
         But about twenty readings "as of now" kept the period still forming as their newest bar: the optimizers' "signal
         now" and their screens, the Trend Template, strength and RS ranks, Analogs (and its nightly alert), the
         dislocation scan, MTF Setups, the SI and ratings backtests, pattern and level screens, fractal trendlines.
         Pages that already dropped it: the universal screener, Pair Rank's pipe, MA Slope, `completedWeeks`' readers.
       - The shared resamplers leave it out by default:
         - `weeklyDownsample`, `weeklyDownsamplePrices` (`lib/weeklyDownsample.ts`), Trend Template's `toFrameBars`
           and `resampleIndicatorBars`;
         - a series' rule is read from its own days (`finishRuleForDates`): weekend days mean it trades every day,
           so its week ends on Sunday;
         - `null` keeps the forming period.
       - Week builders of their own drop the same period: MA Cross's `weeklyClose` (now `weeklyDownsamplePrices`)
         and `weeklyHighLow` (the rule's periods), its benchmark and ROC's, the pattern screen's, the fractal
         trendlines' and the level rank's.
       - `finishedPeriods` (`lib/chartFrequency.ts`) splits it off `downsampleOhlc` / `downsampleSeries` as of a
         reading's day (an Analogs reading as of a past Wednesday leaves out that week). It is used by Analogs, its
         rank and nightly alert, the dislocation scan, the SI and ratings backtests (monthly) and Correlation (weekly,
         monthly; quarterly isn't an alert bar size).
       - What keeps the forming period, by name:
         - Sigma: its live move is the week or month so far. Its σ now reads only the closed periods, as its
           percentile did, and the group rows mark the period so far as the others do;
         - the universal screener drops it by its own rule, which knows the market's holidays.
       - MTF Setups' and MA Slope's "the last bar is a Friday" tests are gone. They dropped a finished week whose
         last session was a Thursday (a Good Friday week).
       - Left as they were: Charts' data table (a list of what the chart holds) and the Event Lab's bar modes, which
         measure a period so far on purpose.
       - Pair Rank's "forming bar" switch asks for it by name.
       - On prod (2026-12-19, PR #116, deployed 22:11 UTC, a Saturday):
         - a browser probe with every write refused ran MA Cross, the Z Optimizer and SlowStoch on one name at weekly
           and at monthly bars, each in a fresh profile. All six finish with results, as before the release (same row
           counts). The engine is on in every page and worker, there are no console errors, and `/api/kv` and
           `/api/workspaces` are unchanged: 11/11;
         - the checker passed 167/167. 0 artifacts.
     - Tests: `forming-bars`.
     - On prod (2026-12-19, PR #114, deployed 20:59 UTC), a Saturday:
       - a browser probe with every write refused: on the saved Charts layout at monthly, both panes are tagged "Month
         forming" and draw. At weekly there is no tag (Friday was the week's last session, so the week is finished). At
         daily there is none, before and after. No console errors; `/api/kv` and `/api/workspaces` unchanged;
       - the checker passed 167/167;
       - `what=indicators` passed, every difference listed as before.
   - **Part 3, hourly from the store (H1):** viz's hourly bars come from `hourly_prices`, and viz's own hourly store
     (`server/intradayPrices.ts`, `data/intraday-store`) retires.
     - What was there (2026-12-19):
       - viz's store fetched FMP's hourly bars itself, five years per name in 60-day windows, refreshed the tail at most
         every 20 minutes, and fell back to Yahoo for names FMP had none for. It kept the candle still forming as an
         ordinary bar.
       - It read FMP's times as New York time for every exchange. They are the exchange's own (checked 2026-12-19:
         ASX bars open 10:00 to 15:00, London 08:00 to 16:00; crypto and FX are New York). So every hourly bar outside
         the Americas was drawn at the wrong moment: Sydney's by about 15 hours.
       - Its readers turned a bar into a day by its UTC date (MTF Setups, MA Slope, Correlation, Direction Ranks) or
         its New York date (the hourly research keys, gaps). Both are right for US names only. With true times, New
         York dates put all of Asia-Pacific on the day before, and UTC dates put Sydney's and Auckland's first hours
         there.
       - `hourly_prices` holds what the alert worker fetched: since 2026-10-13 only the names hourly alerts read,
         before that every listing, about 400 bars at a time. It reads times in the exchange's zone since 2026-06-16, and
         has stored closed candles only since 2026-12-03.
     - **3a, the store answers any name** (price_service `GetHourlyBars`):
       - a listing (`stock_metadata`) or a series the worker keeps (US indices on NYSE's calendar, crypto, FX);
         anything else isn't held, and the caller asks elsewhere;
       - the first ask fills five years from FMP in 60-day windows and replaces what was stored for the name from the
         first bar found (older rows may be in another zone, or a partial last candle), closed candles only. FMP having
         nothing is remembered for a week (`hourly_fills`, migration 030);
       - later asks fetch the tail (from five days before the newest stored candle) only when a candle can have closed
         since the last fetch: ten minutes since it, the market open at some point in between, and the next candle's
         close passed. `fresh_from` asks for one fetched since then (Direction Ranks after each candle);
       - the candle still forming is never stored. It is answered apart when asked (`forming`), from the last fetch,
         refreshed every five minutes while asked;
       - each bar carries its session day, the day of the daily bar it belongs to (`calendar.HourlyBarDay`): the
         exchange's date; FX's day ends 17:00 New York, crypto's at midnight UTC;
       - FMP's times are read in `calendar.LocationFor`'s zone, as every hourly writer reads them;
       - at most four FMP calls at once, one fill per name at a time.
       - As built: `stockalert/apps/grpc/price_service/hourly_bars.go`, with the FMP and database halves behind
         interfaces. Tests:
         - the fill, the tail rule through a whole NYSE week (Christmas Eve's early close included), the miss, a
           fetch error, ASX times and days, with a fake FMP and store (`hourly_bars_test.go`);
         - the database half on the PR check's throwaway Postgres (`hourly_bars_integration_test.go`);
         - `calendar.HourlyBarDay` (`hourly_day_test.go`). `calendar.SeriesExchange` names a series' calendar, from
           the worker's own list (`calendar.ReferenceSeries`, which `reference.go` now reads).
       - A fill goes on if its caller gives up (a detached context, five minutes at most), so the next ask finds the
         name filled.
       - viz asks through `GET /api/bars/hourly/:ticker` (`server/bars/hourly.ts`): the daily hub's name mapping, an FX
         rate held the other way inverted. Nothing in viz reads it yet (3b). Check: `verify-prod.yml what=bars
         action=hourly`. It asks for four public series and a sample of listed names, which fills those, and checks:
         - order, and each candle's day;
         - no weekend day but crypto's and India's;
         - the forming candle newer than the stored ones;
         - ^GSPC on New York's :30 slots, against viz's own hourly store;
         - no FMP fetch on a second ask, and `fresh` fetching again.
       - **On prod** (PR #117, deployed 2026-12-19 23:01 UTC):
         - `what=bars action=hourly` passed 11/11. First fills took 7 to 12 s for five years: ^GSPC 8,755 candles
           from 2021-12-20, BTCUSD 43,818, GBPUSD and USDJPY about 30,600 each. All 8 sampled listings were kept and
           filled (NYSE, NASDAQ, Hong Kong, XETRA, ASX), none with a problem, 29 s in all;
         - ^GSPC's closes matched viz's own hourly store on all 8,755 times both hold;
         - a second ask made no FMP fetch (0 of 12), and `fresh` fetched again;
         - the checker passed 167/167.
     - **3b, viz reads it:** `/api/intraday/:ticker` answers a name the copy holds from the store (behind a switch, as
       the daily hub was), with each bar's session day, and Yahoo for the rest until step 8. Every hourly reader keys
       its days on the session day. viz stops calling FMP for hourly bars.
       - As built:
         - **The switch** is `hourly` in `BARS_DIR/source.json` (`POST /api/bars/source?hourly=1|0`, off until set).
           The data stamp carries it, so open tabs drop their hourly bars when it moves (`fetchIntradayBars`' cache
           is registered with `onDataCleared`).
         - **The hook:** `server/intradayPrices.ts` asks `setStoreHourlySource`'s source first for a 60m ask. The
           source is set by `server/bars/index.ts`: switch on and the copy synced, `intradayFromStore`
           (`server/bars/hourly.ts`). What it does with each answer:
           - Bars: the store's answer in `/api/intraday`'s shape, with `source: "store"`, `exchange`, and the
             forming candle apart (`forming`).
           - Not held ("not-kept"): Yahoo, and never FMP, so viz stops calling FMP for hourly bars.
           - The alert stack doesn't answer: the old path, FMP included.
           - Counts since the server started: `/api/bars/source`' `hourlyAsks`.
           - Memo: each answer is kept for a minute, unless a `freshFrom` newer than its fetch asks again.
         - **Session days on every answer:** `days[]`, one per bar, and `source`.
           - The store's: `calendar.HourlyBarDay`.
           - Yahoo's: the bar's date in its exchange's zone (`exchangeTimezoneName`, now kept with the cached file).
           - viz's own FMP bars: New York's date, since that store wrote FMP's wall times as New York's (3d retires it).
         - **The readers:** `IntradayBar.day` (`client/src/lib/fetchIntradayBars.ts`), and `barDay(b)`
           (`lib/chartFrequency.ts`; `barDayOf` in `hourlyRsiData.ts`) joins a bar to its day everywhere:
           - the hourly research keys' dates and adjustment factors;
           - the gaps page;
           - MTF Setups' and MA Slope's as-of cuts and day lists;
           - Correlation's daily fill;
           - Charts' daily series and earnings marks on 1H;
           - Direction Ranks' split healing (`HourlyCloses.days`). It also no longer drops a store answer's newest
             bars by New York's clock: they are finished by their own exchange's session.

           A label stays the bar's New York moment (`hourlyLabelOf`, shown converted by `<BarTime>`). A pair's
           merged bars carry the first leg's day.
         - **The warm-up** (`POST /api/bars/hourly-warm`, two names at a time): asks the store for every name viz's
           own hourly store holds, so no page waits for a first fill once the switch is on. Counts only.
         - **A split refills** (price_service): FMP's hourly history is split-adjusted (SNDK's 8:1 on 2026-11-20 came
           back at the new level for 11-19), so a tail fetch whose overlap with the stored candles moved by over 2%
           (the median of |ln| over the shared times, at least three) fills the name's five years again
           (`levelMoved`, `TestHourlySplitFillsAgain`).
         - Tests: `hourly-store` (the days, the store's shape, the hook, every reader on an ASX session, and a source
           test that no reader dates a bar by its own UTC or New York time), and the Go tests above.
         - Check: `verify-prod.yml what=bars` with `action=hourly-warm` (start the warm-up, wait up to 25 minutes,
           counts), `hourly-on` / `hourly-off` (set the switch), and `hourly`. All three then ask `/api/intraday` for
           the sample and check:
           - who answered;
           - every answer has a day for each bar;
           - with the switch on, every name the store keeps is answered from it, with the store's own candles.
         - The switch stays off until 3c draws the forming hour: the store's bars are closed candles only, so with it
           on a 1H chart would lose the hour in progress.
         - On prod 2026-12-19 23:44 UTC (PR #118), switch off:
           - `action=hourly`: 13/13. All 11 sampled answers carry their days; 9 came from viz's FMP and 2 from Yahoo.
           - Checker: 167/167.
           - Warm-up (`action=hourly-warm`, 3 minutes): of the 112 names viz's own hourly store holds, 108 were filled
             and 4 the store doesn't keep. None failed.
     - **3c, the forming hour apart** on Charts (F1): drawn hollow, "Hour forming", never read by an indicator.
       - As built:
         - The store's answer sends the hour in progress apart (`forming`). `fetchIntradayBars` keeps it beside the
           name's bars (`intradayForming(ticker)`), never among them, so no indicator or research page reads it.
         - ChartArea keeps each name's (`formingHours`) and hands the candles' pane its own (`formingHour`).
         - ChartPane draws it as a forming bar of period `hourly`, the way 2a draws the week or month still forming:
           - a hollow candle, or a dot after the price line;
           - titled "Hour forming", with the pane's `pane-forming-<id>` tag;
           - its time an epoch second, as every 1H time is;
           - only after the last closed candle.
         - It is the hour as of the fetch: Charts fetches a name's 1H bars once, as before.
         - ChartArea now fetches them again when the data stamp moves (`useDataRev`), so a 1H chart follows the
           switch.
         - Names Yahoo answers keep Yahoo's own last bar, forming or not, until step 8.
         - Tests: `hourly-store` (the fetcher keeps the forming hour apart and drops it with the data; the source
           draws it with epoch-second times).
         - Deployed 2026-12-20 00:24 UTC (PR #119). **The hourly switch went on at 00:25 UTC** (`action=hourly-on`,
           6/6). The 11 sampled names, all held by the store, were answered from it with its own candles: 5,072 of
           5,072 closes.
         - Throwaway-branch probe, 18/18:
           - BTC-USD (trading on a Sunday) came from the store with the hour in progress apart, after the last closed
             candle. Charts at 1H drew it as "Hour forming" and the panes drew. Back on daily, no hour tag.
           - ^GSPC, AAPL and SPY had no hour in progress while New York was shut.
           - Direction Ranks' sheet scored and drew its hourly, daily and weekly charts on the store's bars.
           - No console errors, saved state unchanged.
         - Checker: 167/167.
         - Left to see in a session (Monday 12-21): a US name's hour forming on 1H, and Direction Ranks' first hourly
           runs on the store.
         - `action=hourly-off` undoes the switch.
     - **3d, retire** `data/intraday-store` and the FMP half of `server/intradayPrices.ts`, once the switch has held.
       - As built (2026-12-20; the user asked for it the night the switch went on, before a weekday session):
         - **`server/intradayPrices.ts` is now the alert store and Yahoo:**
           - FMP's hourly fetches are gone: the windowed five-year backfill, the tail refresh, the misses, the backoff,
             and the New York reading of FMP's times.
           - So are the 30m and 15m sizes (no caller) and the pre-store cache migration.
           - Yahoo answers what the store doesn't: names it doesn't keep, every name while the switch is off, and when
             the alert stack doesn't answer. Its merging cache stays in `data/intraday-store`, Yahoo's files only,
             until step 8.
           - A source test fails on an FMP call there.
         - **The retirement** (`retireOldHourlyStore`), a minute after start-up with the switch on:
           - deletes the store's FMP files, its files at other sizes or unreadable, and the pre-store cache folder
             (`data/yahoo-intraday-cache`);
           - keeps Yahoo's 60m files;
           - counts what it did in `/api/bars/source`' `hourlyRetired`, which `what=bars action=hourly` prints and
             checks. It finds nothing to do when run again.
           - The deploy's data backup, taken before the new release starts, holds what it deleted.
         - **The warm-up is gone** (route, check action): it filled the names the old store held, which it no longer
           does.
         - `hourly-off` now means Yahoo for every name.
         - Tests: `hourly-store` (60m only, the retirement on a scratch folder, no FMP call).
         - Left for step 8: Yahoo's names keep Yahoo's last bar, forming or not.
         - On prod 2026-12-20 01:04 UTC (PR #120; the deploy's data backup, 225 MB, was taken first):
           - The retirement ran at 01:05:40. It deleted 110 FMP files (42 MB) and the pre-store cache folder's 6
             files, kept 2 Yahoo files, with 0 errors.
           - 2 of the 110 were names the alert store doesn't keep (the warm-up's 4 "not kept" were these 2 and the 2
             Yahoo files). They now come from Yahoo, about two years deep instead of FMP's five.
           - `action=hourly`: 15/15, including the retirement's check. The 11 sampled names came from the store, and
             ^GSPC's 8,755 closes are the store's.
           - Throwaway-branch probe, 4/4:
             - ^FTSE and ^N225, which the store doesn't keep, came from Yahoo with a day for each bar (725 days, no
               weekend day) and counted as not kept;
             - a 30m ask is refused.
           - Checker: 167/167.
         - **Part 3 is done, and with it step 7.** Left in step 6 (part 3, the price extension's Yahoo, once no
           workbook name is held) and step 8 (Yahoo removed).
8. **Close it:** Yahoo removed; the source test; `what=onesource`; this doc's "as built", CLAUDE.md, and the gaps
   plan's steps 4–7 rebased on the one store.
   - **What still reaches Yahoo** (2026-12-20, after step 7):
     - the daily hub's answer for a name the copy doesn't hold (`server/yahooPrices.ts`), and Chart says' reads of
       the Yahoo cache files for the Global Universe names the copy lacks;
     - `/api/intraday` for a name the store doesn't keep;
     - live quotes and search for names the copy doesn't hold;
     - the callers that ask Yahoo itself: the price extension (workbook closes: step 6 part 3, held names), ADV for
       a listing without a quote currency, the copy's comparisons with Yahoo, Data Management's Yahoo repair.
   - Nothing recorded which names those are, so what removing Yahoo would cost wasn't known.
   - **In parts:**
     - part 1, **the ledger**: every name Yahoo still answers, by use, the calls that ask Yahoo itself and why, and
       whether FMP has each name; listed in Data Management, counted by `what=bars action=yahoo-left`.
     - part 2, **the store keeps what viz asks for**: a name FMP has that the store doesn't is kept by the alert
       worker (its whole history on first ask, then each session, on its market's calendar), so the hub, hourly,
       quotes and search answer it from the store. Built from what part 1 finds.
     - part 3, **Yahoo removed**: the daily fallback, Yahoo's hourly, quotes and search, the Yahoo cache, stand-ins,
       the comparisons with Yahoo. A name FMP has none for shows "no prices: FMP has none" (§3.2). The price
       extension's Yahoo goes with step 6 part 3, once the held workbook names are decided (the user's).
     - part 4, **the guard and the close**: the source test (§3.4), `what=onesource`, this doc's "as built",
       CLAUDE.md, the gaps plan's steps 4–7.
   - **Part 1, as built** (`server/yahooLedger.ts`):
     - **What it notes:**
       - Each answer Yahoo gives is noted under the name's Yahoo spelling: daily (the hub's three readers, and Chart
         says' cache reads), hourly (`fetchYahooIntraday`'s Yahoo path), quote (`/api/quotes/live`'s Yahoo names).
       - A call that asks Yahoo itself (`{ yahoo: true }` or `{ full: true }`) says why (`why`: `extension`,
         `adv-currency`, `compare`, `repair`). A source test fails on one that doesn't.
       - Searches count whether Yahoo added hits.
       - A use counts only while the switch that would have answered it is on: the price source switch, or the
         hourly switch for hourly.
     - **Where it's kept:** `BARS_DIR/yahoo-left.json`, written 30 s after a change.
     - **What it found before it existed:** a minute after start-up, once, the server reads the Yahoo files written
       since each switch went on, which aren't written for a name the store answers. A name the store holds is left
       out: the callers that ask Yahoo itself write theirs.
     - **FMP's answer:** `GET /api/bars/yahoo-left?fmp=1` asks FMP's batch quote, at most once a week a name, under
       each spelling FMP may use:
       - an index as it is;
       - a future as its commodity against the dollar (`GC=F` → `GCUSD`);
       - an FX rate either way round;
       - a crypto without its dash;
       - a listing as the alert database spells it, then as it is.

       It keeps FMP's name and exchange for the hit, so a wrong match shows.
     - **A name's universe row** (added the same night): a Global Universe name is often keyed by its FactSet code
       (`ABC-GB`), its price symbol, which FMP doesn't know.
       - So FMP is asked first under the row's alert symbol, the code's alert symbols (`fdsToAlertSymbols`) and
         Yahoo's spellings of it.
       - Each name shows what the universe says of it: retired from the alert database, FMP can't price it, listed
         but not in the copy, or held under its row. Held under its row means the hub answers it when asked by the
         row's id, so Yahoo answered a reader that asked by another spelling.
       - The first count (2026-12-20 01:42 UTC, before this) found 353 names: 350 listings, 2 indices and 1 FX rate.
         FMP had 5 under the spellings then tried.
     - **What part 1 found** (2026-12-20 02:00 UTC, PRs #121 and #122):
       - **Yahoo still answers 353 names:** 351 with daily bars and 2 with hourly. None got a live quote or a Yahoo
         search hit.
         - FMP has 5 of them: 2 indices, 1 FX rate and 2 listings.
         - 7 more FMP can't price by universe sync's rule (Bucharest), 2 are retired from the alert database, and 3
           aren't in the Global Universe.
         - The other 341 are listed in the alert database but the copy holds no bars for them. By FactSet region:
           Turkey 154, Korea 122, Malaysia 18, Taiwan 10, Indonesia 8, Brazil 7, Bucharest 5, Italy 4, Germany,
           Sweden and Norway 3 each, Thailand 2, and 1 each elsewhere.
       - **The alert database lists 467 listings with no daily bar at all** (of 11,042; the backfill's `empty`
         count). None has a quote currency, so FMP's profile lookup found nothing for them either.
         - By exchange: Korea 241 of 814, Istanbul 154 of 326, Malaysia 18 of 103, Taiwan 10, Indonesia 8,
           São Paulo 7, XETRA 5, BSE India 4, Milan 4, Oslo 3, and 1 or 2 elsewhere.
         - The 241 Korean ones are `stockalert/migration/korea_fmp_uncovered.csv`: codes on neither of FMP's boards
           when the universe was loaded.
       - **FMP doesn't carry them.** FMP's current API (stable batch quote, symbol and ISIN search, checked
         locally, not in CI) has no quote for them under any spelling: Korea under `.KS` or `.KQ`, and Turkey's
         real-estate trusts and holdings by symbol or name. The Global Universe file gives the same counts by market:
         Turkey 154 of 326, Malaysia 18 of 104, Taiwan 10, Indonesia 8, Brazil 7, Germany 5, Italy 4, Norway and
         Sweden 3, Thailand 2.
       - So §3.2's rule, "a name FMP can't price shows no prices", which assumed Bucharest's handful, would take the
         prices off about 467 listings, close to half of Istanbul and almost a third of Korea. The alert app already
         can't alert on them (no bars). What happens to them is the user's decision, asked 2026-12-20.
       - **Decided by the user (2026-12-20): no prices, as planned.** Yahoo goes completely. A name FMP doesn't carry
         shows "no prices: FMP has none" and leaves the universe's lists, kept for lookups, as Bucharest's did. The
         other choices were Yahoo kept for FMP's gaps only, and Yahoo's bars stored for them.
     - **Where it shows:** Data Management › "Names still on Yahoo" lists every name, its kind, what Yahoo answered,
       when, and FMP's answer. `verify-prod.yml what=bars action=yahoo-left` prints counts only.
     - Tests: `yahoo-left`.
   - **Part 2, as built** (the store keeps what viz asks for):
     - **`kept_series`** (migration 031) holds each name viz asked for that FMP has and no listing holds:
       - FMP's spelling;
       - the calendar its bars are judged on, and FMP's own exchange word;
       - its status: `pending` until the worker's first fill, then `kept`, or `none` (FMP quoted it with no
         history: asked again after a week);
       - when it was added and last asked for.

       It is not `stock_metadata`, which the Global Universe follows: a kept name is in no list and no alert.
     - **`PriceService.KeepDailyBars`** (`apps/grpc/price_service/keep_daily.go`) takes up to 500 names, each with
       up to 8 spellings in order, and answers each with the first spelling that settles it:
       - `held`: the store has bars under it;
       - `none`, "listed; FMP has no bars for it": a listing with no bars (the 467), asked of no one;
       - `pending`: the first spelling FMP's batch quote knows, recorded for the worker;
       - `none`, "FMP doesn't know it": FMP's quote knows no spelling, remembered for a day;
       - `unasked`: FMP's quote didn't answer, or 200 new names were recorded in the last day (FMP's bandwidth is
         shared with the jobs).

       A call may wait up to 60 s for the fills of the names it recorded (`kept`, or `none` when FMP had no bars).
       A name already pending isn't waited for again: the worker is behind or down, and a page asking again
       shouldn't wait again. An ask for a kept name moves its `asked_at`.
     - **The calendar** (`calendar.KeptSeriesExchange`, `calendar/kept.go`):
       - FMP's `FOREX` or `CRYPTO` first, since `SOLUSD` reads as a dollar rate;
       - then a series `SeriesExchange` knows;
       - a common index by its market (`^FTSE` London, `^N225` Tokyo; a table of 50);
       - a listing by its suffix;
       - a US listing (no suffix, a US exchange) as NYSE.

       Anything else takes `ANYDAY` (`calendar/series.go`): a day is final once it has ended everywhere (midnight at
       UTC−12, plus the usual 40 minutes), every day can be a session, and its week ends Sunday.
     - **The worker** (`apps/scheduler/internal/price/kept.go`, its own goroutine and FMP client at one request a
       second, off with `REFERENCE_PRICES=0`):
       - Every 5 s it fills up to 20 pending names through the jobs' refresh (`UpdateTickers` "daily"). For a
         ticker with nothing stored, that is its whole history since 2003, its weeks and months by the one rule,
         and its dividends.
       - A name FMP answers without bars is `none` at once.
       - A lone name whose fill fails three times is `none`. A batch that fails whole is FMP refusing or down: its
         names stay pending, and the loop leaves FMP alone for an hour.
       - Every 15 minutes it refreshes the kept names asked for in the last 180 days, once their calendar's session
         bar is final, as the reference series are (`refreshGroup`, shared with `reference.go`).
       - Its document, `app_documents` `kept_series`, holds counts only: the names are what someone looked at, and
         the workflow logs are public. That is also why the names aren't in `reference_prices`.
     - **Hourly:** `GetHourlyBars` finds a kept name by its calendar (a listing's or kept name's own calendar comes
       before `SeriesExchange`). The exception is `ANYDAY`: FMP's hourly times are the market's own clock, which
       isn't known there. FMP stamps `^FTSE`'s candles 08:00–16:00, London's.
     - **viz** (`server/bars/keep.ts`):
       - The Yahoo hub's two async readers (`fetchYahooPrices`, `fetchYahooPricesPaced`) ask for a keep when the
         copy misses a name, and wait: up to 30 s for a new name's fill, then up to 20 s for the copy's sync.
       - The cached reader (`readCachedPrices`) only starts the ask. A waiting reader that joins a queued ask makes
         it wait.
       - Asks from one moment go as one call. Spellings: the universe row's alert symbol and the FactSet code's
         alert symbols first, then Yahoo's spellings as FMP spells them. An FX rate is asked only as written (the hub
         inverts the other way), and nothing with `=`.
       - Each outcome is remembered: a held or kept name's spelling for good, `none` for a day, `pending` for 2
         minutes, `unasked` for 10. The lasting ones are in `BARS_DIR/kept.json`. `resolveHeld` reads the kept
         spellings (`GC=F` → `GCUSD`), so hourly bars, live quotes and the ledger find the name too.
       - A remembered name the copy lacks is synced, at most once a minute, not asked about again.
       - Until part 3, a name that isn't kept still gets Yahoo.
     - **Where it shows:** `GET /api/bars/kept` (counts and each name remembered) and Data Management › "Names
       still on Yahoo" ("Kept on ask"). `POST /api/bars/kept/ask?name=` asks for one name now. `verify-prod.yml
       what=bars action=keep` asks for `^FTSE` and a name nobody lists, then checks each:
       - kept, and the hub answers its daily bars from 2010;
       - its hourly candles from the store, its live quote from FMP;
       - the other is `none`.
     - Tests: `bars-keep`, `go test ./calendar` (`TestKeptSeriesExchange`, `TestAnyDayFinal`), price_service's
       `TestKeep*`, the worker's `TestKept*`.
     - **Live 2026-12-20 02:43 UTC** (PR #123). `what=bars action=keep` passed 9 of 9:
       - `^FTSE`, not held before, was kept in 7.3 s; the hub answers 4,291 days from 2010-01-04;
       - its hourly candles come from the store, its live quote from FMP;
       - an unknown name is `none`.

       The checker passed 167 of 167.
   - **Part 3, in two:** 3a a switch that stops every Yahoo call (undone by setting it back), 3b the Yahoo code
     deleted once production has run on the switch.
   - **Part 3a, as built** (Yahoo off):
     - **The switch:** `yahooOff` in `BARS_DIR/source.json` (`POST /api/bars/source?yahoo=0`, `yahoo=1` undoes it;
       `verify-prod.yml what=bars action=yahoo-off` / `yahoo-on`). It takes effect only while the store and hourly
       switches are on and the copy has synced (`yahooOffNow`, installed into `server/yahooGate.ts`). The data stamp
       carries it, so open tabs reload their prices when it moves.
     - **What stops asking Yahoo:**
       - the daily hub's three readers: a name the copy doesn't hold is asked of the keeper and gets the store or an
         error, never Yahoo's cache or chart;
       - `/api/intraday`: a name the store doesn't keep is kept first (as the hub does), then the store is asked again;
       - live quotes: a name FMP doesn't quote has none;
       - search: FMP's symbol and name search (`fmpSearch`, `/stable/search-symbol` and `search-name`) finds the names
         the copy doesn't hold, tagged "FMP", and opening one keeps it;
       - Chart says reads no Yahoo cache file;
       - ADV leaves $ ADV blank for a listing whose currency the alert database hasn't read.
     - **The callers that asked Yahoo itself** are refused ("Yahoo is off"): the copy's comparisons count those names
       as having no Yahoo, the repair fails, and the price extension takes its new days from the alert database's bars
       alone, anchored on the workbook as before. That leaves the 12 held names' histories the workbook's. Only their
       new days move from Yahoo to FMP, so their decision is still the user's (step 6 part 3).
     - **What a page shows:** `/api/yahoo-prices/:t` answers 404 with the reason:
       - "no prices: FMP has none";
       - "no prices yet: the store is fetching FMP's history; try again in a minute";
       - "the store couldn't ask FMP just now";
       - "the copy hasn't synced it".

       Charts' "No data" mark names it (`priceFailureOf`, `client/src/lib/yahooFallback.ts`). Hourly says "no hourly
       prices: FMP has none", and a quote "no quote: FMP has none".
     - **The universe:** `joinUniverse` takes a test of whether the copy has bars for an alert symbol. A file row FMP
       can't price, and a listing (or added listing) without bars, get `listed: false, prices: false`: out of every list,
       kept for lookups. The join is built again when the switch moves. `stats.noPrices` counts them.
     - Data Management's "Names still on Yahoo" says when Yahoo is off.
     - The check: `what=bars action=yahoo` (or `yahoo-off` / `yahoo-on`, which set it first) checks, with Yahoo off:
       - listed names come from the store;
       - a name nobody lists has no prices daily, hourly and as a quote, each saying so;
       - search has FMP's hits and no Yahoo's;
       - the universe leaves the names without prices out of its lists;
       - nothing the check asked reached Yahoo (the ledger's counts didn't move).
     - Tests: `yahoo-off`.
     - **Deployed 2026-12-20 03:06 UTC** (PR #124). **Yahoo has been off in production since 03:09 UTC**
       (`action=yahoo-off`; `action=yahoo-on` undoes it).
       - Before the switch, `action=yahoo` passed 9 of 9. With Yahoo on, the new code changed nothing: an unknown name
         still went to Yahoo, and the universe left nothing out.
       - After it, the check passed 16 of 16:
         - 477 names without prices left the lists (10,049 → 9,572);
         - search "gold" gave 10 hits from the store and 5 from FMP;
         - an unknown name gets "no prices: FMP has none" daily, hourly and as a quote;
         - the ledger didn't move while the check ran.
       - A page probe passed 8 of 8, with no write: the Global Universe line counts 477 of 477, Charts' "No data" mark on
         such a name gives the reason, and Data Management says Yahoo is off.
       - The checker passed 167 of 167, `what=universe` 10 of 10, and `action=yahoo-left` 7 of 7.
       - That ledger called the 477 "retired from the alert database". It now counts them as "no prices" (PR #125,
         live 04:13: 472 no prices, 2 retired).
       - **Found while building 3b**, live since the store switch (2026-12-19): `/api/yahoo-prices/bars` and `/closes`
         (research pages' group loads) and the basket readers cut up to 15 zero-volume newest bars. That was meant for
         Yahoo's padding of dead names, but it also cut every store series without volume. `^VIX` and `^TNX` ended on
         2026-11-27 there, against 12-18 on the single-name route. Fixed by PR #126 (live 04:21 UTC; store answers whole):
         `what=bars action=tail` passed 6 of 6, and the checker 167 of 167.
       - The price extension's first new session without Yahoo is Monday 12-21's (the 22:15 UTC run): check it with
         `what=valuation`.
   - **Part 3b, as built** (the Yahoo code deleted): viz behaves as production did with Yahoo off, minus the switches.
     - **The daily hub** (`server/yahooPrices.ts`, its name kept) reads the copy only: a name it doesn't hold is asked of
       the keeper, then answered or refused with the reason. Gone: the chart fetch, the cache and its tail merge,
       `exchangeDay`, the misses file, the pacing and the `{ yahoo, full, why }` options. Where the copy isn't running
       (outside production without `BARS_MIRROR=1`) every name says so (`STORE_OFF`).
     - **The switches:** `source.json` keeps the workbook switch only. `POST /api/bars/source?store=`, `hourly=` or
       `yahoo=` is refused with a 400. The data stamp is the workbook switch's.
     - **Hourly** (`intradayPrices.ts`) is the store's only. **Quotes** are FMP's for held names, else "no quote: FMP
       has none" (`liveQuotes.ts` deleted; `LiveQuote` lives in `bars/quotes.ts`). **Search** is the copy's listings
       and series, then FMP's hits (tagged "FMP").
     - **Deleted with it:** the stand-ins (`yahooStandIns.ts`), the ledger (`yahooLedger.ts`, `/api/bars/yahoo-left`,
       Data Management's "Names still on Yahoo"), the gate (`yahooGate.ts`), the copy's comparisons with Yahoo
       (`/api/bars/compare`, `/compare/fmp`, `/compare/reference`, `compareRead.ts`, `thirdOpinion.ts`), the Yahoo
       repair routes, ADV's Yahoo currency fetch, the parser's Yahoo name lookup (a blank name is its ticker) and
       `withoutWeekendBars`.
     - **The price extension** takes each name's new days from one source: the copy's for a name rebuilt on it, else
       the alert price database's (`pickBars`). The automatic hiding of long-stopped names went with Yahoo (its record
       is carried). The bad-row overlay (`server/priceOverlay.ts`) stays until step 6 part 3, for the held names: it
       finds and fixes rows saved mid-session on the alert database's bars (the copy's, whole, where it holds the
       name; else the alert read's window), as before on Yahoo's; a rebuilt name takes the store's bars there. The
       fingerprint changed, so the first run after the deploy rebuilds once.
     - **Price sources** compares the alert database with the copy for names off the workbook: store against store,
       which agree by construction, so the report is about the workbook names. Its `charts` value is `store`
       (`yahoo` in an older report).
     - **The universe's priced rule** is on once the copy has synced.
     - **The bulk routes** (`/api/yahoo-prices/bars`, `/closes`; `server/bars/bulkRows.ts`) send each series to its
       last bar. Their trim of up to 15 zero-volume newest bars was for Yahoo's padding of dead names; on the store it
       cut the newest 15 bars off every index without volume (`^VIX`, `^TNX` ended 2026-11-27 on 12-20). PR #126
       left store answers whole first; here the trim is deleted, the baskets' too. Check: `what=bars action=tail`.
     - **Yahoo's old files** (`data/yahoo-cache`, `data/intraday-store`, `data/yahoo-intraday-cache`) are deleted a
       minute after start-up (`server/bars/retireYahoo.ts`, counted in `/api/bars/source`' `yahooRetired`).
     - **What keeps the name:** `/api/yahoo-prices*`, `/api/yahoo-search`, `fetchYahooPrices` and the other readers'
       names, `yahooSymbolCandidates`, the extension state's `yahooSig`, and much of the client's help text ("price-only
       names from Yahoo"), which a copy sweep can rename.
     - **The check:** `what=bars action=noyahoo` (`yahoo` still works): listed names from the store, a name nobody lists
       without prices daily, hourly and as a quote, search the store's and FMP's only, the universe's lists, Yahoo's
       files deleted, and the three switches refused. The actions `compare`, `reference`, `store-on`/`-off`,
       `hourly-on`/`-off`, `yahoo-on`/`-off` and `yahoo-left` are gone.
     - Tests: `no-yahoo` (it also fails on a Yahoo address anywhere in viz's server, client, shared or scripts).
     - **Live 2026-12-20 17:54 UTC** (PR #127). It had been held for Monday 12-21's nightly runs. The nightly probe
       (`scripts/nightly-check.mjs` on a throwaway branch, counts only) answered each of their questions on Sunday,
       from the runs after Yahoo went off: the 06:32 price update took 71 names' new days (60 from the store, 11 held
       ones from the alert database, none from Yahoo), Chart says ran without an error, and the store answers every
       name on both Daily Ranks lists (71 and 4) and in Direction Ranks' group (69). Monday's runs would only have
       tested the code before the PR.
       - After the deploy: `action=noyahoo` 18 of 18 (10,421 of Yahoo's files deleted, 3.2 GB, no error),
         `what=valuation action=server` 8 of 8, the checker 167 of 167 (an earlier run, during the alert stack's
         restart, failed five alert pages). The price update ran at start-up: 72 extended, 61 from the store, the 11
         held names from the alert database, none skipped.
       - The copy's sync after the deploy: one scheduled sync timed out while the alert stack restarted; one asked
         for (`action=sync`) took 15 s.
   - **Part 4, as built** (2026-12-20; PRs #128, #129, #130, stacked on #127):
     - **The check, `what=onesource`** (`scripts/onesource-check.ts`, its own job in `verify-prod.yml`; counts only, no
       names, saved state checked unchanged):
       - Names: 6 Global Universe listings and 3 workbook names rebuilt on the store's bars, picked by rule.
       - Bars: each timeframe's bars as Charts loads them, against the alert database's (`GetIndicatorSeries`, full
         history). Open, high, low and close must be equal; volume is compared apart.
       - Indicators: every `same` entry of the indicator list (one expression each, from the parity fixture). Charts'
         value on the alert's last bar must equal the alert's reading to the printed decimal.
       - Each difference is put down to the bars, the start, both, or unexplained. Exits 1 on any.
     - **What it found on prod before part 4** (Charts on `getOhlcData`'s bars):
       - 0 OHLC differences in 29,691 daily bars, and every hourly reading agreed.
       - Three gaps, which #129 closes:
         - The workbook names' volume: 12,804 daily bars differed (every bar of the three names), and CMF, VWAP and the
           other volume readings were missing. The workbook has no daily volume series at all, only its 3- and 6-month
           averages (found after #128 went live: `/api/ticker` holds no `Volume (shares)`, `volume` or `Volume` for
           any workbook name sampled, rebuilt or held).
         - Sessions off the date axis: `getOhlcData` places a name's bars on the workbook's axis, so a foreign
           listing's session on a day the axis lacks wasn't drawn (456 days). Weekly (342 bars) and monthly (52)
           differed with them.
         - The start: Charts read from 2010 and an alert from the name's first stored bar. `whole` readings (OBV, A/D,
           VIDYA, McGinley, anchored VWAP…) differed by their start, and monthly Hurst, the percentile bands and the
           trend template had too few bars on Charts.
     - **#128** (live 2026-12-20 18:56 UTC).
       - A name rebuilt on the store's bars takes the store's daily volume on every day it rebuilds, and on the price
         update's new days, in the series `DAILY_VOLUME` names (`shared/valuationRules.ts`), unscaled (a count). The
         workbook has none of them, so on prod it writes nothing: Charts' volume of a rebuilt name comes from #129.
         It is kept for a workbook that carries a daily volume.
       - The price update keeps a newest bar with no volume (dropping it was for Yahoo's phantom "today" rows; it held
         a quiet name back a day).
       - The update's fingerprint gained `volume-v1`.
     - **#129, Charts on each name's own bars** (§3, §3.3):
       - `GET /api/chart-bars/:ticker` (`server/bars/chartBars.ts`) answers every bar the copy holds, from the first
         (`fetchWholeHistory`; the hub's `since`).
         - A rebuilt workbook name gets the store's bars at the workbook's scale.
         - A held one gets 404, and Charts draws the workbook's.
         - The other readers keep 2010, research's span (choice A1).
       - Charts loads every candle series through `client/src/lib/chartBars.ts` (falling back to `getOhlcData`).
       - Daily is a view of its own, like weekly and monthly. Its axis is the date axis plus the days the active name
         traded that it lacks (`ownDailyAxis`). Every pane shares it, so another name keeps the days on it.
       - Weekly and monthly are built from the same bars, so all three start at the first stored bar. Another name's
         weeks and months are placed on the active name's by period (`barsOnPeriodAxis`), none outside them.
       - A compared stock (indexed to 100) keeps its own line. Only the daily view keeps the zoom when its axis changes
         (ChartPane's `keepViewOnAxisChange`), and 1H without bars stays on it.
       - `/api/chart-bars` answers 503 while the store is still getting a name ("no prices yet"); the client asks again.
       - Charts' Similar Setups panel stays on research's bars, so it lists what its page lists.
       - Not moved: MiniChart, the walls and research read `getOhlcData` as before.
       - Live 2026-12-20 19:23 UTC. The Charts probe on prod: 27 of 27 (18 of 27 before: the route, a held name's 404,
         a path refused, a foreign listing's 17 days off the axis drawn, a rebuilt workbook name drawn from 2003 rather
         than the workbook's 2009); the checker 167 of 167.
     - **#130, the source test** (`scripts/one-source.test.ts`, §3.4).
       - An FMP address may appear only in the files listed with what they read: live quotes, search, the
         ex-dividend calendar, earnings, market caps, holidays.
       - FMP's price endpoints may appear only for live quotes and the ex-dividend calendar.
       - No other price vendor's address may appear (Yahoo's: `no-yahoo`).
       - A ticker file's close isn't banned: a rebuilt name's is the store's, and a held one's is your decision.
       - `/api/intraday` is the store's.
     - **`what=onesource` on prod with #128 and #129 live** (2026-12-20, run from #130's branch): every bar and every
       `same` entry agree. Daily 34,746 bars, weekly 8,349, monthly 1,909 and hourly 20,000, none differing in open,
       high, low, close or volume; indicators 950, 959, 904 and 432 readings agree, none differ.
       - Its first run found one reading on one side only: `pivot_sr` on one name, daily and monthly, which Charts
         read as 0 and the alert's reading left out. price_service's `lastReading` (`scan.go`) gives no reading for a
         series that is zero on every bar, which it takes for go-talib's warm-up; `pivot_sr` with no signal in its
         last 20 bars is one. The condition passed, so the value was 0: the check now reads a passing `> -999999999`
         with no reading as 0. Alerts evaluate it correctly; only the reading shown beside a condition (the scan
         view's strip, Add Alert's test) shows none.
     - **Yield correlation** (`server/yieldCorr.ts`) asked FMP's daily history itself and fell back to Yahoo. It now
       reads the copy's adjusted closes. Data Management's source health counts the names the store priced. Its first
       build on the store is the nightly one at 23:30 UTC after #130: `/api/yc/health`'s `lastBuild.providers`.
     - **That build, 2026-12-20 23:30 UTC, never finished.** The first mode's failed at once on FRED's fetch (curl
       failed). The active mode's was still running at 00:14, over 40 minutes for 72 names read from disk, with nothing
       to show where it waited: the keeper had asked about no name since start-up, and every wait in it is bounded. The
       00:15 deploy (#136) ended it; the file stayed at 2026-12-17. Now the build says where it is (`progress` in
       `/api/yc/health` and source health: mode, phase, names read of how many, how many over the limit), fetches FRED
       off the event loop (a synchronous curl blocked the server for up to 90 s), gives each name 120 s and the build
       30 minutes (`server/limit.ts`), and fails rather than waits. Tests: `yc-build`. Live 2026-12-21 01:15 UTC
       (#138); the next build is 23:30 UTC that day.
     - **Checked 2026-12-24** (the nightly probe, day 2026-12-23): the 23:30 build finished, ok, 72 names, all 72 from
       the store, none without prices; its data runs through 2026-12-23. The same night's price update reached
       2026-12-23 (none of the 11 held names took a day from Yahoo), Daily Ranks made both setups' lists with every name
       answered by the store, and Direction Ranks' 69 names were all the store's. `what=valuation action=server` 8 of 8.
     - **#130 live 2026-12-20 19:41 UTC.** `what=onesource` from main: every bar and every `same` entry agree (the same
       counts as above). The checker 167 of 167.
     - **#131 live 2026-12-20 19:59 UTC:** the client's help text no longer says prices come from Yahoo (136 strings
       in 58 files: "price only", "the alert price store", FMP's quotes). The clock sweep (`what=clock`): 170 page
       loads, none failed, no writes. The checker 167 of 167; a run before that failed only its saved-state check, a
       workspace saved at 20:05 by an open viz tab (its guard refused no workspace call).
     - **Step 8 is done.** Every price viz shows or computes with is the alert price database's, through the copy of
       the store; Yahoo is gone, and Charts reads each name's own bars over its whole history. Left to you: the 11
       workbook names held on the workbook's prices (Data Management › "Workbook names' prices").

Rough size:
- step 1: two to three days;
- step 2: a day, mostly waiting;
- steps 3–4: a day each;
- step 5: two days;
- step 6: three days;
- step 7: two days;
- step 8: a day.

## 6. Out of scope

- One indicator library: `one-indicator-library-plan.md`. Charts calling the server for each number was decided
  against on 2026-12-17, because research runs indicators thousands of times. Later that day the engine itself running
  in the browser (WebAssembly) replaced the two libraries.
- Estimates, EV and fundamentals: the workbook stays their source.
- Macro series from FRED and the yield curve: not listing prices. Index levels Charts reads from Yahoo (^VIX, ^TNX)
  are in step 5.
- Widening research's axis before 2009-12-31 (choice A2/A3): its own step later, if you want it.
