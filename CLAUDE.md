# project-k — repo map

Two apps in one repo since 2026-12-03 (plan:
`reit-viz/docs/stock-alerts-merge-plan.md`, which tracks the merger phase by
phase; its last phase, P8 (one stack, login, domain switch), is planned step by
step in `reit-viz/docs/p8-one-stack-plan.md`).

| Folder | What | Runs as | Live |
|---|---|---|---|
| `reit-viz/` | viz: Vite/React client + Express server (better-sqlite3, per-ticker data files), including the alert app's UI (the Stock Alerts section). Plans in `reit-viz/docs/*-plan.md`. | the `viz` container (`stockalert-viz`, image `reit-viz/Dockerfile.runtime`) in the alert stack's compose, state in `/opt/reit-viz` (pm2 until P8 Step 3) | https://stockalertappkovich.com and https://45-63-20-126.sslip.io (one login) |
| `stockalert/` | the stock alert app's backend: Go gRPC services, Asynq worker, Postgres, Redis, Envoy. Its old Next.js UI was deleted in P8 Step 5. Read `stockalert/Claude.md` first; deeper ones in `stockalert/apps/scheduler/` and `stockalert/expr/`. | Docker Compose in `/opt/stockalert` | served through viz's Stock Alerts section |

Both run on the same Vultr box (45.63.20.126).

## Deploys

A push to `main` deploys production. Since P8 Step 3 one workflow deploys
both apps: `.github/workflows/deploy-stack.yml`. Docs-only (`*.md`,
`reit-viz/docs/`) and workflow-only pushes don't deploy.
- It runs Go tests, and viz's type-check, tests and build. It also builds each image's Go module with
  `GOWORK=off`, as its Dockerfile does: a module that starts importing another needs that one's `replace` line in
  every go.mod that builds it (#136's first deploy failed on one).
- It ships `stockalert/` and the viz release, backs up viz's data, then runs
  `docker-compose build` and `up -d` with the `viz` profile.
- It also installs the alert database's nightly backup
  (`/etc/cron.d/stockalert-db-backup`, 02:30 UTC, `stockalert/deploy/backup-alert-db.sh`):
  - every table, with the price tables' schema but not their rows (FMP can give those again);
  - the newest 14 dumps are kept in `/opt/backups/stockalert/nightly`;
  - they hold Discord webhooks, so they never leave the box.

  `server-alert-backup.yml` shows them (`status`), takes one (`run`) and test-restores the newest into a throwaway
  database (`restore-check`). Before 2026-12-24 nothing backed it up.
- A viz that fails its health check is replaced by the previous image.
- `server-p8-viz.yml` inspects or restarts the viz container. To undo a bad
  release that passed its health check, revert it on `main`.
- viz no longer uses pm2 (P8 Step 6): the pm2 deploy (`deploy-full.yml`) and
  `ecosystem.config.cjs` are deleted, and deploy-stack.yml refuses to start
  the container if pm2 ever lists `reit-viz` again. pm2 still runs another
  app on the box (`cut-plan-app`).

Don't merge or push to `main` unless you mean to deploy. PRs touching
`stockalert/` get `stockalert-ci.yml` checks.

## The Stock Alerts section in viz

The alert app's UI lives inside viz as `#/stock-alerts/...`. It was ported page
by page from the alert app's Next.js UI (plan phases P1–P7). P8 Step 5 deleted
that UI, so the ported files are now viz's own source: edit them directly. Their
first line still names the Next file they came from. How it fits together:

- `reit-viz/server/stockAlerts/`: the gRPC client (`channel.ts`, endpoint
  `STOCKALERT_GRPC_ENDPOINT`, default `127.0.0.1:8081` = the published Envoy),
  the buf output `gen/` (the TS target in `stockalert/buf.gen.yaml`, so
  `buf generate` updates it; its plugin is ts-proto from viz's devDependencies),
  `POST /api/sa/:module/:fn` (`routes.ts`),
  which calls the ported Server Actions in `actions/`, and the inbox's live
  stream `GET /api/sa/inbox/stream` (`inboxStream.ts`, Server-Sent Events).
- `reit-viz/client/src/stock-alerts/`: the pages, laid out like the Next app
  they came from (`app/<route>/page.tsx`, `components/`, `lib/`, `actions/`
  client stubs). `shell/` (section layout, sidebar, page list,
  query client; `StockAlertsLive` and `StockAlertsNavBadge`, which App.tsx
  mounts app-wide: the inbox live provider with its toasts, and the unread
  badge on the top-nav entry, on every viz page; the live provider stays off in
  kiosk mode), `lib/nav.tsx` (next/link + next/navigation on wouter),
  `lib/remote.ts`, and `components/ui/` (adapters onto viz's primitives, plus
  copies of the alert app's Base UI combobox and friends, which viz lacks, and
  `table`, whose spacing differs from viz's). The dialog adapter drops viz's
  `data-fit-dialog`: viz's global CSS caps it with `!important`, which
  overrode every alert dialog's own width. The section puts its QueryClient
  into jotai's default store (`queryClientAtom`), which the Discord pages'
  `atomWithQuery` stores read; the alert app's `<QueryClientAtomProvider>`
  would make a new store, and reset the pages' state, on every mount.
- Until P8 Step 5 the rest, and `server/stockAlerts/actions/`, was generated
  by a port script (`scripts/stock-alerts-port.mjs`, now deleted) from the Next
  originals. A server action module is listed in `server/stockAlerts/actions/index.ts`
  and has a client stub in `client/src/stock-alerts/actions/`.
- A new page: add it to `shell/pages.ts` (`ported: true`) and
  `PAGE_COMPONENTS` in `shell/StockAlertsSection.tsx`, and to the checker
  (`PAGES`, or `VIZ_ONLY_PAGES`, plus any new read actions). A route that
  isn't a sidebar entry (`/alerts/:id/edit`, or one of the Next app's old
  server-side redirects, rewritten in `shell/redirects.tsx`) goes in
  `OTHER_ROUTES` instead.
- Cross-links (P7) live in `client/src/stock-alerts/viz/`, written by hand.
  "Open in Charts" on the alert pages is `<ChartLink>` (`viz/chart-link.tsx`).
  "Create alert" on viz's Charts, screeners and Setups is `CreateAlertButton`
  (`viz/create-alert.tsx`): it opens Add Alert with `?ticker=`, `?ticker2=`,
  `?timeframe=`, `?conditions=` (JSON `ConditionEntry`s without ids), `?once=1`
  and `?from=`, which `AddAlertPrefill` reads and clears. Symbol spellings are in
  `shared/alertSymbols.ts` (re-exported by `viz/symbols.ts`; the server's Breadth
  action reads them too). Since migration 021 (2026-12-05) the alert database
  spells listings as FMP does: Iceland `.IC`, Toronto units `-UN.TO`, Santiago
  `X-A.SN`, BSE India `NAME.BO`, `BT-A.L`. `toChartSymbol` still reads the old
  spellings, `toAlertTicker` turns an old one into the new listing (the list is
  `shared/alertSymbolRespellings.json`), and Bucharest stays `.BU` ↔ `.RO`
  (retired from the alert DB, FMP has no prices). Alert conditions → Charts indicators in
  `viz/condition-indicators.ts`; a viz page's conditions → alert conditions in
  `viz/*-prefill.ts`. Tests: `npx tsx --test
  reit-viz/scripts/stock-alerts-crosslinks.test.ts`.
- **Joined up with Setups and Research**
  (`reit-viz/docs/alerts-research-setups-overlap-plan.md`, §9 = as built):
  - `viz/condition-bridge.ts` is the one table of conditions that cross between
    viz and the alert engine. Only ones both engines answer the same way are in
    it; the rest say why, and the page shows it. Both sides are tested against
    `stockalert/expr/testdata/viz_parity.json`. After changing an indicator on
    viz's side, rewrite it with `npx tsx scripts/condition-bridge-fixture.ts
    --write` and run both tests. "Create alert" on MTF Setups, the Stock Screener
    and the Trend Template, and "Test this setup" on Add Alert and the Scanner, use it.
  - **Nightly Screens** (`/alerts/screens`, `viz/nightly-screens/`) is viz's old
    Screen Alerts page; `#/alerts` redirects there. `server/alerts/inboxPost.ts`
    posts each run's new names to the Inbox as one card (source `screen`), and
    retries until the alert app has it. Never to Discord. A **try** (`server/alerts/tryRun.ts`,
    `POST /api/alerts/:id/try`, or `/api/alerts/try` with a spec) runs one adapter in the same worker and stores
    nothing; a try and a real run wait for each other. MCP's `run_screen` reads through it.
  - The Scanner and Add Alert take viz's Universe picker
    (`viz/universe/alert-universe.tsx`); viz tickers become alert symbols in
    `vizActions/alert-symbols.ts`, which Breadth uses too.
  - The Stock Screener's **Alert condition** (`lib/screenerAlertScan.ts`,
    `viz/alert-scan/`, `vizActions/alert-scan-actions.ts`) asks the alert engine
    about the names viz's own conditions left. A name the engine couldn't check is
    listed with the reason and never counts as a pass; an engine that doesn't
    answer is an error, on the page and in the nightly run.
  - "How did this do before?" (`viz/history/`, `PriceService.GetConditionHistory`).
  - Every function a listed action module exports can be called from the
    browser, so helpers go in a file `vizActions/index.ts` doesn't list.
  - Research's Scanner is called Reversion Scanner (still `/scanner`), and
    `RESEARCH_LINKS` lists the alert Scanner in the hub. `components/HoursPage.tsx`
    holds Market Hours and Exchange Hours as tabs; each address opens its own.
  - Ready-made Scanner templates (`viz/scanner-templates.ts`) sit above the saved ones in the Scanner's "Load
    template…" menu: they can't be deleted, and one may switch the scan to Ratio pairs. Charts' HARSI line is centred
    on 0, so its "50" is 0. A pairs template's "Create alert" opens Add Alert as a ratio alert with its groups and the
    pair left to pick (`?ratio=1`, read by `AddAlertPrefill`). Tests: `scanner-templates`.
  - **Scan → alerts** (`reit-viz/docs/scan-to-alerts-plan.md`, §8 = as built). The Scanner's "Create alerts…" opens
    after any finished scan: single names or pairs, flat or timeframe groups. It makes one alert per stock or pair,
    for the matches or everything scanned, with the exact strings the scan sent. Alerts you already have are
    skipped. There is a cap of 1,000 alerts, or 100 when hourly. The other choice is one nightly scan alert
    (Nightly Screens kind `alert-scanner`), which posts newly passing names to the Inbox and reopens the Scanner
    with its scan.
    - The core is `viz/scan-alerts.ts`; the server action is `vizActions/scan-alert-actions.ts`.
    - Tests: `scan-alerts`, and `scripts/test-alert-adapters.ts`.
  - **Scan → Charts** (`reit-viz/docs/scan-to-charts-plan.md` §7, and `scan-view-full-charts-plan.md` §7 for
    Charts' own charts). The Scanner results' chart icon (`viz/scan-chart/scan-chart-link.tsx`) opens the scan's own
    view on Charts (`viz/scan-chart/ScanChartView.tsx`, laid over Charts' layout, which stays loaded and saving): one
    Charts `ChartPane` per timeframe the scan read, hourly included, on every bar the engine holds
    (`GetIndicatorSeries.full_history`; a pair's ratio via `ticker2`), each bar read on the window the scan would have
    loaded, with its pass/fail per condition per bar (`ConditionTrace`). A condition is drawn as Charts' own indicator
    only where `indicatorCatalog.json` says `same` (`viz/scan-presets.ts`), else as the engine's line. The strip's
    numbers are the scan's: keep it that way. Each chart's time axis is the scan's own bars (`spacerTimes`), never
    viz's daily date list. Added indicators are remembered per timeframe (`scan-view:v1`), drawings aren't. Pure parts
    and the sessionStorage hand-off in `viz/scan-charts.ts`. Tests: `scan-charts`, `scan-presets`, and
    `go test ./apps/grpc/price_service` (`TestIndicatorChart*`).
  - **One indicator list** (`reit-viz/docs/indicator-set-parity-plan.md`): `reit-viz/shared/indicatorCatalog.json`
    names every alert-engine function and every Charts indicator, and whether the two give the same numbers
    (`same`, `differs` with how, `unchecked`, or one side only with why). A new indicator on either side fails CI
    until it is listed: `stockalert/expr/indicator_catalog_test.go` (engine) and `indicator-catalog` (Charts). Every
    condition the Add Alert builder offers is run by the engine (`ui_conditions_test.go`) from
    `stockalert/expr/testdata/ui_conditions.json`: after changing a condition, its defaults (`addDefaults.ts`), the
    catalog or the Charts hand-off (`condition-indicators.ts`), rewrite it with `npx tsx --tsconfig tsconfig.json scripts/ui-conditions-fixture.ts --write`. A condition
    must write a comparison, never a bare value. `same` and `differs` are proven by numbers:
    `stockalert/expr/testdata/indicator_parity.json` holds the line Charts draws for 176 engine expressions, from Charts'
    own code (`scripts/indicator-parity-fixture.ts --write`), and `indicator_parity_test.go` fails when the engine's
    numbers don't fit an entry's status. After changing an indicator on either side, rewrite it and run both
    (`indicator-parity` is the Charts side). Since one-indicator-library step 8 Charts' code computes with the engine, so
    the file proves the list's `draw` and the code around the engine (hand-off, registry, the tools still in TypeScript).
    An entry's `draw` is how an engine expression becomes its first Charts indicator: each setting's engine position,
    default and keywords, and which of Charts' lines each function is. The hand-off (`viz/condition-indicators.ts`) and
    the scan view (`viz/scan-presets.ts`) read only that, and draw only `same` entries. `stockalert/expr/catalog_draw_test.go`
    reads every setting the engine's way; a change to a function's defaults or keywords changes the list too. Indicator
    Response's input becomes Charts' Input choice (`source`: `harsi_rsi(14)`, Add Alert's, is RSI − 50, Charts' RSI), and
    VWAP is Charts' switch at 20 bars (`flag`, a hand-off kind of its own: `{ kind: "flag", field: "vwap" }`).
    **The Alert indicator** (step 6): Charts' entries `alertexpr` (own pane) and `alertexprprice` (on the candles, price
    units only) draw any alert-engine expression with the engine's own numbers, computed on the pane's bars by Go's
    `expr.ComputeLine` (`stockalert/expr/line.go`): in the browser, synchronously, when Charts' engine is on in the
    thread (`engineAlertLine`, one-indicator-library step 3 part 3), else by `PriceService.ComputeSeries`, which runs the
    same function (`vizActions/alert-series-actions.ts`). The store, which tries the engine first and else asks the
    server once per bars and redraws the pane when its answer comes, is `viz/alert-series/alert-series.ts`. The expression is a registry def's text
    setting (`textParams`, per instance `text`; a hand-off `registry` entry may carry `text`), and `ownCandles` gives it
    the stock's own candles. What the bars lack (closes only, no volume) is refused with the reason, never made up. Its
    list entry has status `bridge`. Tests: `alert-indicator`, `go test ./expr` (`TestComputeLine`), `./apps/engine_wasm`
    (`TestLineIsComputeLine`) and `./apps/grpc/price_service` (`TestComputeSeries*`).
    Open in Charts (step 6 part 2) opens every condition Charts can't draw as its own as one, the call as the alert wrote it
    (`conditionIndicators`' `engine`; on the candles when the list's `priceUnits`, held to `expr.PaneFor`, says so), and names
    only what has no line. `ui_conditions.json` carries each condition's (`alertIndicators`) and `ui_conditions_test.go`
    computes them. The scan view keeps its own engine lines: they are read on the scan's windows. Since one-indicator-library
    step 3 part 3b the engine's own indicators are Charts', so what reaches the Alert indicator is an event, a side, an
    input other than the close (`draw.input`, which `catalog_draw_test.go` requires of an entry whose functions read
    `input=`), or a line Charts derives (`draw.lines`' "!" or "=").
    **Pairs** (step 7): a pair's indicators on Charts read the engine's ratio candles (high ÷ high, low ÷ low, volume 0;
    weekly and monthly from each leg's own bars), `client/src/lib/ratioCandles.ts`. The drawn candles stay the envelope
    and carry their legs; `candlesUnder`, ChartPane's registry bars and both resamplers turn them into the engine's, so
    new code reading a pane's candles for an indicator goes through `indicatorCandles`. A relative-value price ratio
    (`closeRatioPair`) gets the pair's candles, any other ratio none. Tests: `pair-candles` and
    `TestIndicatorParityRatioIsRatioOHLCV`.
    **Charts-only into the engine** (step 8, in batches): Charts indicators the engine lacked are written again in Go
    with Charts' own numbers (`stockalert/indicator/charts_ports.go`), each `same` in the list with parity cases and an
    Add Alert condition. Batch 1: `bb_percent_b` and `bb_width` (on Charts' sample-σ bands, a little wider than
    `bbands`'), `drawdown`, `efficiency_ratio`, `vhf`. Batch 2: `minmax_norm`, `iqr_position`, `rank_roc`,
    `pctl_dispersion`, `band_persistence`. Batch 3: `reg_slope` / `reg_r2`, `reg_residual`, `hurst`, `half_life`,
    `autocorr` (rounded as Charts rounds; its RSI sources use a copy of Charts' RSI). Batch 4 ported nothing: Charts'
    Percentile Bands is the engine's `percentile` (drawn as its middle line), three more Charts indicators join entries
    they match, and four are `never` with why. Batch 5: `trend_template` (told its frame) and `frac_diff`, which reach
    back further than a load, so `expr.RequiredBars` asks for their bars too. Tests: `charts_ports_test.go` and the
    two fixtures.
    **The pickers** (step 9): an indicator's name and group in Charts' indicator panel and in Add Alert's Indicator type
    (which the Scanner and the Indicator Library share) come from the list, through `client/src/lib/indicatorNames.ts`.
    The list's `groups` give the order; an entry's `label` and `group`; its `conditions` (the Add Alert categories that
    compute it); `names` for a second item of one entry; `conditionsOnly` for categories that aren't one indicator. A new
    Add Alert category or Charts indicator fails `indicator-catalog` until the list places it. A `differs` entry's
    Charts row says "differs from alerts".
    **Both forms** (`reit-viz/docs/indicator-gaps-plan.md` step 1): the five that differed each take the other side's
    form as a setting whose default is today's, so all five are `same`:
    - `td_rei(filter='off')` is TD REI's Range filter;
    - `td_countdown(deferral='off')` is TD Sequential's 13th bar;
    - `tdst_*(hl='true_range')` is TDST's Setup bars';
    - `ma_distance_pct(sign='signed')` is % from MA's Distance;
    - `hist_vol`'s `annual` is Realized Vol's Bars per year.

    A choice keyword takes a word, read by `paramChoice` (`indicator/registry.go`), never true/false. A registry overlay
    whose line may be missing registers its lines with keys, as TDST does, so the next line doesn't take its place.
    **Honest readings** (step 4, gap 4 batch 1): Charts' Fractal Trendlines tool (drawn from the engine's walk since
    one-indicator-library step 8 part 2) is the engine's `auto_trendline_*` number for number, listed in `auto_trendlines` beside the engine's own Auto Trendline:
    its n is `length` (10 on Charts, 8 in the engine), a cross is the close changing side of the line as it stands at
    that bar, a missing value is no pivot, and its weeks and months are the period rule's. The parity fixture's cases
    for it read the tool's own code (`FRACTAL_EXPR`). Batch 1 part 2: Charts' Heikin-Ashi (from the close, with its
    Smooth) is `ha_color` / `ha_flip` / `ha_streak` (`indicator/heikin_ashi.go`), and its Fibonacci Levels' 252-bar
    swing is `fib_direction` / `fib_depth` / `fib_nearest` (`indicator/fib.go`; Charts' levels are `fibLevelPrices`).
    Both open in Charts as their switch, which a hand-off `flag` now carries settings to (`flagSetting`), beside the
    engine's line. Batch 2 (start-dependent) part 1: Charts' Change Points (CUSUM) is `cusum_mean` / `cusum_vol`
    (`indicator/cusum.go`), whole-history (the start rule makes an alert load every stored bar), each bar judged on the
    bars up to it on both sides (Charts' old 40-point gate is gone). Part 2: Charts' Bases is `base_open`, `base_bars`,
    `base_top_pct`, `base_bottom_pct` and `base_break` (`indicator/bases.go`), read from the walk's events up to each bar
    (Charts' `baseReadings`), whole-history; `min_bars` is the shortest base in the alert's own bars. Part 3: HARSI MTF
    Deciles' own-history lines are `harsi_decile` (daily) and `harsi_week_decile` (the last completed week's; a name
    ending `_weekly` would be read as a timeframe), `indicator/harsi_decile.go`. The weekly one reads the bars' dates:
    the browser's engine takes each bar's day as a sixth column (`EngineBars.day` from `engineDays`, Go
    `OHLCV.Days`; read through `OHLCV.DateStrings`), which the Alert indicator store sends for daily, weekly and monthly
    bars. The period rule is `calendar/periods` (calendar keeps its names), which the engine imports without calendar's
    time zone database. Part 4: Charts' Major Levels on each bar are `major_support_pct`, `major_resistance_pct` and
    `major_updown` (`indicator/major_levels.go`), whole-history, the bar size read from the dates; Charts' base edges
    and close-only ATR in them are read as of each bar (`openBasesAt`, `MajorSeries.early`). Step 6 part 1: Charts'
    Kalman Trend takes its noise from the returns up to each bar (it read every return in the series) and is
    `kalman_trend`, `_upper`, `_lower` and `_slope` (`indicator/kalman_trend.go`), whole-history. Part 2: Charts'
    Trendlines v2 read on each bar (what it draws on the bars up to the bar) are `trendlines_v2_break_up`,
    `_break_down`, `_support`, `_resistance` and their `_pct` (`indicator/trendlines_v2.go`); Open in Charts turns on
    Charts' Trendlines v2 as a hand-off switch (`flag: "autoTrendlines"`). Step 7: the three that stay `never` (HMM
    Regimes, S/R Levels, Chart Patterns) say what in them reads later bars (`looksAhead`) and name the `same` entries to
    use instead (`instead`); `indicator-catalog` fails on a `never` entry without both.
    **Price sources** (step 2): Data Management's "Price sources" panel compares Charts' daily bars with the alert price
    database's for every name both hold. It counts days over 0.1% and 1%, days one side lacks, and flags units (×100),
    scale, a level change (an unadjusted split) and one side stopping.
    - Charts' bars are read as its panes read them: a workbook name's from its ticker file, any other from the copy of the
      store (the hub), on the date axis's days only. Since step 8 part 3b a name off the workbook is store against store.
    - Code: `server/priceCompare/`. `compare.ts` is pure; `index.ts` is the job (09:40 UTC, off outside production unless
      `PRICE_SOURCES_NIGHTLY=1`) and its routes (`GET /api/price-sources`, `/name/:ticker`, `POST /run`). The report is
      `price-compare.json` in the mode's folder.
    - Check on prod with `verify-prod.yml what=prices`: counts only; action `run` compares again first. Tests: `price-sources`.
    - Most level changes were the alert database's: after a split its worker downloaded only the last 750 bars again. It
      now downloads the whole history (since 2003: nothing older is kept), and a monthly history check in the worker repairs what was stored before
      (`stockalert/apps/scheduler/internal/price/history.go`, `history_check.go`; see `stockalert/Claude.md`).
  - **The copy of the store** (`reit-viz/docs/one-price-source-plan.md` step 4): `server/bars/` keeps every ticker's
    daily, weekly and monthly bars and dividends from the alert price database on viz's disk (`BARS_DIR`, `/state/bars`
    in the container, not backed up).
    - **The daily hub** (step 5 part 2; the only source since step 8 part 3b): `fetchYahooPrices`,
      `fetchYahooPricesPaced` and `readCachedPrices` in `server/yahooPrices.ts` (names kept from Yahoo's days), which
      every daily reader goes through, answer from the copy (`hub.ts`): daily bars from 2010, final bars only, adjusted
      closes from its dividends (`read.ts`, `shared/adjustedCloses.ts`), `source: "store"`. Where the copy isn't
      running every name says so (`STORE_OFF`). `BARS_DIR/source.json` (`switch.ts`) keeps only the workbook switch;
      the data stamp carries it.
    - **Series that aren't listings** (part 3): the alert worker keeps `^GSPC`, `^TNX`, `^VIX`, `VXX`, `BTCUSD`,
      `ETHUSD` and each listing currency's convention quote against the dollar (`GBPUSD`, `USDJPY`;
      `stockalert/apps/scheduler/internal/price/reference.go`), so the copy holds them; the hub finds them under Charts' (Yahoo's old)
      spellings (`seriesSpellings`: `BTC-USD`; `JPYUSD=X` is `USDJPY` inverted, `JPY=X` as held). FMP's FX bars are
      dated a day before Yahoo's (its day ends 17:00 New York). A listing's answer carries its quote currency (`stock_metadata.currency`, FMP's spelling: `GBp`, `ZAc`,
      `ILA` are hundredths) through `listingCurrency` (`server/universeSync.ts`), so ADV reads the hub and converts by
      the store's rates; a listing without one has no $ ADV.
    - **Search and live quotes** (part 4). `/api/yahoo-search` answers from the listings and series the copy holds
      (`server/bars/search.ts`, Charts' spellings, by symbol, ISIN or name), then FMP's hits for names it doesn't hold
      (`fmpSearch`, tagged "FMP"; opening one keeps it). `/api/quotes/live` asks FMP's batch quote for every held name
      (`server/bars/quotes.ts`, a rate inverted where held the other way), with the market state from
      `shared/marketHours.ts`; any other name has "no quote: FMP has none".
    - **Trading days only** (2026-12-19): no daily bar dated Saturday or Sunday reaches viz but crypto's and India's
      real sessions (Muhurat, Budget days), or a market whose weekend bars are regular (8 at least, over a tenth).
      The rule is `shared/weekendBars.ts`; `server/weekendGuard.ts` applies it in the copy's reader
      (`server/bars/daily.ts`, which the hub and Chart says' worker read) and the price extension's new days, and counts it in `/api/source-health` (`weekendBars`). The alert worker drops
      them too (`calendar.WeekendDuplicates`, migration 029). Tests: `weekend-bars`.
    - **One period rule** (step 7 part 1): every weekly and monthly bar, in the alert database and in viz, is built by
      one rule: `calendar.WeeklyBars` / `MonthlyBars` (`stockalert/calendar/period_bars.go`), which all three Go
      writers call, and its copy `shared/periodBars.ts`, through which every viz resampler groups and aggregates
      (Charts' frequency switch and the indicator registry's through `lib/periodCandles.ts`, `weeklyDownsample`,
      `completedWeeks`, Pair Rank's and Direction Ranks' week and month keys, a pair's legs). Weeks run Monday to
      Sunday (the store stamps them Friday, viz draws them at their last day), months are calendar months; first
      open above 0, highest high, lowest low above 0 (FMP writes 0 for a value it lacks, a NULL reads as 0, NaN in
      the copy), last close, volumes summed. A new resampler goes through it.
      `stockalert/calendar/testdata/period_bars.json` holds both sides (Go writes it: `UPDATE_PERIOD_BARS=1 go test
      ./calendar`). Check: `verify-prod.yml what=bars action=periods` (the rule on the copy's dailies against the
      store's own weeks and months, `server/bars/periodsCheck.ts`). The worker's **period rebuild**
      (`apps/scheduler/internal/price/period_rebuild.go`, once per `periodRebuildVersion`, no FMP) writes the rule's
      weeks and months for every ticker with dailies, retired ones too, where the stored ones differ, are missing, or
      have no daily bar; after changing the rule, raise the version. Its progress: `server-price-history.yml`. The
      monthly history check compares the same way. The daily job reads its tail of finished days again every run and
      stores FMP's revisions (a volume, sometimes a close), so it also writes the finished weeks and months its tails
      reach where the rule's bar differs from the stored one (`revised_periods.go`, 2026-12-21: 1,948 newest weeks had
      kept a revised day's old numbers until the next weekly job). Tests: `period-bars`, `go test ./calendar`, each
      writer's `TestPeriodRuleIsTheFixture`, `TestPeriodRebuild` and `TestRevisedPeriods`.
    - **The bar still forming** (step 7 part 2, F1): an indicator reads finished weeks and months only, as an alert
      does. `shared/formingPeriod.ts` says when one is finished: no session of the market left in it after the newest
      daily bar (US holidays known, crypto's week ends Sunday), or the period over. `resampleIndicatorBars` leaves the
      forming one out (`finish: null` keeps it), and ChartPane splits it off its weekly and monthly bars before anything
      reads them (`splitPaneForming`): drawn apart, a hollow candle or a dot, labelled "Week forming" / "Month
      forming". MiniChart likewise. A new Charts resampler splits it too. While a market trades, Charts' panes draw
      today's session so far apart the same way ("Day forming", folded into the week or month forming), from the live
      quote, which now carries its session's day and bar (`lib/liveBar.ts`, `withLiveBar`; ChartPane's `liveDay`).
      Research pages read finished periods too (part 2c). `weeklyDownsample`, `weeklyDownsamplePrices`, `toFrameBars`
      and `resampleIndicatorBars` leave the forming one out (`null` keeps it: Sigma's live move, the universal
      screener's own rule). `finishedPeriods` (`lib/chartFrequency.ts`) splits it off `downsampleOhlc` /
      `downsampleSeries` as of a reading's day. A new resampler leaves it out too.
      Tests: `forming-bars`.
    - **Hourly from the store** (step 7 part 3a): `PriceService.GetHourlyBars` answers any listing's or series'
      hourly candles from the alert database's `hourly_prices`, filling a name from FMP (five years) the first time
      it is asked for and fetching the tail only when a candle can have closed (`stockalert/apps/grpc/price_service/
      hourly_bars.go`). FMP's times are the exchange's own (`calendar.LocationFor`; crypto and FX New York's), each
      candle carries its session day (`calendar.HourlyBarDay`: an ASX candle at 23:00 UTC is the next day's), and
      the forming candle is never stored. viz asks through `GET /api/bars/hourly/:ticker` (`server/bars/hourly.ts`,
      the hub's name mapping, FX inverted where held the other way). Check: `verify-prod.yml what=bars
      action=hourly`. A tail whose overlap moved over 2% (a split: FMP's hourly is adjusted) fills the name again.
      **3b:** `/api/intraday` answers a 60m ask from the store (`setStoreHourlySource` in `server/intradayPrices.ts`,
      `intradayFromStore`), keeping a name first; a name it can't keep has "no hourly prices: FMP has none" (the
      switch went in step 8 part 3b). **3d:** viz makes no hourly call of its own and answers 60m only.
      Every answer carries each bar's session day (`days`, `source`), and every hourly reader joins bars to days by
      it: `IntradayBar.day` through `barDay(b)` (`lib/chartFrequency.ts`), never a UTC or New York date of its own
      (`hourly-store` fails on one). Labels stay the bar's New York moment. **3c:** the store's hour in progress comes apart (`forming`,
      `intradayForming(ticker)`), and Charts' 1H pane draws it hollow, "Hour forming" (ChartPane's `formingHour`,
      period `hourly`), never in any indicator's bars; ChartArea fetches 1H bars again when the data stamp moves.
    - **The store keeps what viz asks for** (step 8 part 2): when the copy misses a name, the hub asks
      `PriceService.KeepDailyBars` (`server/bars/keep.ts`; `apps/grpc/price_service/keep_daily.go`) under its FMP
      spellings.
      - A name FMP's quote knows and no listing holds goes into `kept_series` (migration 031, not `stock_metadata`:
        in no list, no alert). The worker fills its whole history within seconds and refreshes it every session
        after (`apps/scheduler/internal/price/kept.go`), on the calendar `calendar.KeptSeriesExchange` gives it, or
        `ANYDAY` for an unknown market.
      - The async readers wait for the fill and the copy's sync; the cached reader only starts it.
      - Outcomes are remembered in `BARS_DIR/kept.json`; `resolveHeld` reads the kept spellings (`GC=F` → `GCUSD`),
        so hourly and live quotes follow.
      - A listing without bars (the 467 FMP doesn't carry) is `none`, never asked of FMP.
      - `GET /api/bars/kept`; check: `verify-prod.yml what=bars action=keep`. Tests: `bars-keep`.
    - **No Yahoo** (step 8 part 3b): nothing in viz asks Yahoo. The hub, `/api/intraday`, live quotes and Chart says
      answer from the store or say "no prices: FMP has none" (or "not yet" while a keep fills).
      - The universe gives a row or listing the copy has no bars for `listed: false, prices: false` (out of the
        lists, kept for lookups) once the copy has synced.
      - Yahoo's old files (`data/yahoo-cache`, `intraday-store`, `yahoo-intraday-cache`) are deleted a minute after
        start-up (`server/bars/retireYahoo.ts`, `yahooRetired` in `/api/bars/source`).
      - The names stay (`/api/yahoo-prices`, `/api/yahoo-search`, `fetchYahooPrices`, `yahooSymbolCandidates`).
      - A Yahoo address anywhere in viz's server, client, shared or scripts fails `no-yahoo`. Check:
        `action=noyahoo`.
    - **One source, checked** (step 8 part 4):
      - **Charts draws each name on its own bars over its whole history**, from its first stored bar.
        - The server: `GET /api/chart-bars/:ticker` (`server/bars/chartBars.ts`, `fetchWholeHistory`). A rebuilt
          workbook name gets the store's bars × its factor; a held one gets 404 and is drawn from the workbook.
        - The client: `client/src/lib/chartBars.ts`, through Dashboard's `chartOhlc`.
        - Daily is a view (`client/src/lib/dailyView.ts`) on `ownDailyAxis`: the date axis plus the active name's own
          days, shared by every pane. Weekly and monthly place another name's periods on the active name's
          (`barsOnPeriodAxis`). A new candle path for other panes goes onto the shared axis the same way.
        - The hub's other readers, research, MiniChart and the walls keep 2010 and the date axis (`getOhlcData`,
          choice A1). So does Charts' Similar Setups panel.
      - **The source test** (`one-source`): an FMP address only in the files it lists with what they read; FMP's
        price endpoints only for live quotes and the ex-dividend calendar; no other price vendor. Yield correlation
        reads the copy.
      - **The check**: `verify-prod.yml what=onesource` (`scripts/onesource-check.ts`). For a sample, each
        timeframe's Charts bars must equal the alert database's, and every `same` entry's last-bar value must equal
        the alert's reading. Counts only.
      - A rebuilt workbook name takes the store's daily volume (`DAILY_VOLUME`).
      - Tests: `chart-bars`, `one-source`.
    - Chart says' nightly run reads its Global names from the copy (`storeDailySymbol`).
    - One file per ticker and kind (`format.ts`: raw typed arrays), and a manifest (`store.ts`).
    - `sync.ts` syncs every 15 minutes through PriceService's `GetBarTickers` / `StreamBars`
      (`price_ticker_changes`: changed rows merged; a moved history version read whole). It checks every Saturday
      through `GetBarDigests` and repairs what differs.
    - Production only, unless `BARS_MIRROR=1`.
    - Check: `verify-prod.yml what=bars` (`action=source`: which source a sample of names, the series, search and
      quotes are answered from). Tests: `bars-mirror`, `bars-read`.
  - Tests: `condition-bridge`, `inbox-screens` and `screener-alert-conditions`
    (`npx tsx --test reit-viz/scripts/<name>.test.ts`).
- The Inbox pop-out (`reit-viz/docs/inbox-popout-plan.md`): `?popout=inbox`
  or a window named `stock-alerts-inbox*` (`lib/popout.ts`) makes App.tsx
  render only `shell/InboxPopout.tsx`, with no AutoSaveManager (like kiosk).
  The Inbox code reaches viz through `viz/inbox-window.tsx`:
  read only while a pop-out has focus, main windows quiet while one is open
  (BroadcastChannel `stock-alerts-inbox`), the Pop out / Keep on top buttons.
  In a pop-out, `lib/nav.tsx` sends any page but the Inbox to the viz window
  that opened it (`viz/main-window.ts`). Viz-only controls carry
  `data-viz-only`, which the checker leaves out of its text comparison.
- **Timeframe colours** (`reit-viz/docs/inbox-timeframe-colors-plan.md`): hourly sky, daily emerald, weekly
  violet, monthly orange, from one table (`lib/timeframe-colors.ts`, plain data: the server reads its emoji for
  pushes; `<TimeframeTag>` / `<TimeframeDot>` in `components/inbox/timeframe-color.tsx`). Cards carry the tag before
  the title, and the stripe follows the timeframe unless "Card stripe: Channel" is picked (`inbox.cardColor`, per
  browser). Toasts get the dot, phone and desktop notifications the emoji (`pingTimeframe` in `lib/inbox-ping.ts`).
  A new tint follows viz's chip rule (`bg-x-500/15 text-x-800 dark:text-x-300`): light mode remaps 50–400. Tests:
  `npx tsx --test reit-viz/scripts/inbox-timeframe-colors.test.ts`.
- **Viz-only pages** (no Next original): the page lives in
  `client/src/stock-alerts/viz/<name>/`, its server module in
  `server/stockAlerts/vizActions/` (listed in `vizActions/index.ts`, which
  `routes.ts` merges with the ported `ACTION_MODULES`), with a client stub
  beside the page. Register it in `shell/pages.ts`
  and `PAGE_COMPONENTS` like a ported page, and in the checker's
  `VIZ_ONLY_PAGES` (it has no old-site page to compare with) plus its own
  block. The first is **Breadth** (`viz/breadth/`, Data group;
  `reit-viz/docs/breadth-plan.md`, `breadth-universe-plan.md`): the share of each
  RBICS level / country / exchange / portfolio / book side / tag value / basket
  above one or two moving averages (any of Add Alert's 18 types), within any viz
  universe (Universe picker = `components/UniversePicker.tsx`, shared with Weekly
  Ranks), from `PriceService.GetBreadth`; the drill-down adds how members did
  after being this far from their average. The action turns viz tickers into
  alert symbols (`vizActions/breadth-symbols.ts`) and lists the ones it can't
  find. Links in (basket cards, Basket Performance, the Book) use
  `navigateToSection("/breadth?universe=…")`: the section's query lives in the
  real URL, not the hash. Tests: `npx tsx --test
  reit-viz/scripts/breadth-universe.test.ts`. Not a page but the same pattern: **Discord on/off**
  (`viz/discord-delivery/`, `vizActions/discord-delivery-actions.ts`), two
  switches (alerts, job status) that the shell shows above every `/discord*`
  page, plus an "alerts off" note on the sidebar's Discord heading; the worker
  reads them before each send (`stockalert/discord/delivery.go`). **No webhook reaches the browser** (2026-12-25):
  the Discord pages' custom, ticker and timeframe channels say only whether one is set (`webhookSet`, `configured`;
  `server/stockAlerts/discordView.ts`), as portfolios and lists do. A blank field on an edit keeps the stored webhook,
  a write takes only a Discord webhook URL, and `verify-prod.yml what=portfolios` checks all of them. Tests:
  `discord-webhooks`.
- **Time zone** (`reit-viz/docs/time-zone-plan.md`, §12 = the whole app): every time in viz, not only this section, is
  shown in the zone picked in the top bar (default: the device's). `useTimeZone()` (`client/src/lib/timeZone.ts`) gives
  it, and only `client/src/lib/timeFormat.ts` formats a date or time (`formatMoment` for a "saved" or "ran" stamp): a
  test fails on `toLocaleDateString`, `Intl.DateTimeFormat`, `America/New_York` or `new Date(x).toLocaleString()` anywhere
  else in the client, apart from a short list with reasons. Moments convert; daily, weekly and monthly bars are calendar
  days (`formatBarDay`, `formatCalendarDay`) and never do. Hourly research keys are New York time: show them with
  `<BarTime>` / `formatResearchBar`. A column heading names the place, a lone time carries its abbreviation.
  `?tz=Europe/London` sets one page load and saves nothing. On 1H charts `lib/chartTimeAxis.ts` formats the labels and
  never moves the bars, whose UTC times are how panes match them. Outside the app: Discord messages carry Discord's own
  timestamps (`discord.ReaderTime`), so each reader sees their device's zone, and a job's time in a push notification is
  written in the zone picked in the app, else the one the phone last reported (`shared/timeZonePref.ts`). Day counts ("triggered today", the trigger filters)
  send the zone to alert_service, which works out where each day starts (`apps/grpc/alert_service/days.go`). Tests:
  `npx tsx --test reit-viz/scripts/time-zone.test.ts`.
  **12-hour or 24-hour** (`reit-viz/docs/clock-format-plan.md`): a switch in the same popover (and the phone's More tab),
  saved for every device (`reit-viz:clock:v1`, default 12-hour). A formatter that writes a time of day takes
  `useTimeView()` (`{ zone, clock }`, one object per pair, so memos keyed on it rerun), not the bare zone: the type-check
  finds a call that forgets. Wall-clock readings (Market Hours, an exchange's hours, the scheduler's "Close (local)" text)
  go through `formatWallClock` / `wallClockText`; help tips through `localizeHelpTimes`. Downloaded files stay 24-hour.
  `?clock=24h` sets one page load. The source test also fails on `hourCycle`, `hour12` or an "AM"/"PM" literal outside
  `timeFormat.ts`. Check every page in both clocks: `verify-prod.yml what=clock` (`scripts/clock-sweep.mjs`).
- Check with `node reit-viz/scripts/verify-stock-alerts.mjs [vizBase]`
  (read-only; opens each page and runs its steps, checking that each renders
  its data; it presses Add Alert's save, blocked in the browser, to check what
  it would send). Its second argument was the old site to compare against;
  with the old site gone it defaults to `none`. Also
  `npx tsx reit-viz/scripts/stock-alerts-bridge.test.ts` (the
  `/api/sa` bridge, including the heartbeat that keeps long calls alive
  through nginx, and the inbox stream). The checker opens the Inbox only on
  its Starred view: any other view marks alerts read.
- **Site login** (`reit-viz/server/auth.ts`, P8 Step 2): with `VIZ_LOGIN_HASH`
  in viz's `.env`, every request needs the session cookie except `/login`,
  `/logout`, `/healthz` and `/api/auth/status`. viz's own calls to itself
  (worker threads, scan prewarm) must send `internalHeaders()`. A new
  server-to-self fetch that skips them gets 401. The checker and
  `reit-viz/scripts/prod-read.mjs` sign in with `VIZ_PASSWORD`. In CI,
  `.github/workflows/verify-prod.yml` does it with the `VIZ_LOGIN_PASSWORD`
  secret: `login`, `read` (get/list/search only) or `checker`. Tests:
  `npx tsx reit-viz/scripts/auth.test.ts`.
  The repository is public, so every workflow log is: a check `verify-prod.yml` runs prints counts, kinds and the
  symbols the script names itself, never a ticker, company, portfolio, alert or basket name, condition or saved key
  from the data. It does that through `reit-viz/scripts/ci-redact.ts` (`names`, `hidden`, `scrub` for error texts,
  `route` for URLs, `numbersOf`, `safeJson`); `SHOW_NAMES=1`, never set in CI, prints them on your own machine
  (2026-12-24, PR #159: the checker, the universe, short-interest and valuation checks had printed them). `what=read`
  prints an action's whole answer, so it is for actions whose answer holds no names.
- **One list** (`reit-viz/docs/valuation-alerts-and-lists-plan.md`, part L). A saved list is a basket plus `pairs`
  (legs in order), `alerts: { enabled }` (Discord on/off; the webhook stays in the alert app) and `kind` (`shared/lists.ts`).
  - All in `baskets.json` through `server/lists/`. `/api/baskets` answers as before, for the basket readers. A basket
    saved there keeps the stored list fields (`keepListFields`).
  - `/api/lists` adds the list fields and each member's alert symbol (`alertSymbolFor` on `alertSymbols()`).
  - **The copy in the alert database** (L2, `server/lists/copy.ts`): every saved list and the Book as `book:all`,
    `book:long`, `book:short` go to the portfolio tables as `source = 'viz'` rows (migration 033), which the fan-out,
    Inbox rules, Breadth, Direction Ranks, the Scanner and Add Alert read as portfolios. Members are alert symbols; one
    without a listing is left out and counted. Each list carries viz's digest; `AlertService.GetListDigests` against
    ours says what differs, and `ReplaceLists` (`complete`, unchanged ids as `keepIds`) writes only that, 5 s after a
    save (lists, baskets, the Book's pref), a minute after start and every 15 min. Production only, unless `LISTS_COPY=1`.
    - A list viz deleted is deleted there; its webhook waits 30 days under the id (`list_webhooks_kept`) and comes back
      if the id does. `ReplaceLists` never touches a webhook or a `source = 'alert'` row (an id clash is refused).
    - The webhook: `POST /api/lists/:id/webhook {url}` → `SetListWebhook`, answers only `{ webhookSet }`.
    - The old portfolio writes refuse a viz row always, and every row once `app_documents` `portfolio_writes` is
      `{"refused": true}` (on since L3's import ran, 2026-12-25). Deleting a ticker leaves viz rows alone.
    - `GET /api/lists/copy`: counts only (`verify-prod what=lists`).
  - **The import** (L3, `server/lists/import.ts`): `POST /api/lists/import-portfolios { dryRun }` (GET = the dry run,
    counts only; `verify-prod what=lists action=import-dry`). Each `source = 'alert'` portfolio becomes a list with its
    id (Inbox rules, Direction groups and nightly scan alerts name it), name, Discord switch, holdings and pairs in viz's
    spellings, marked `imported`. It ran on 2026-12-25 and none is left, so it answers 0 now; the route and the Lists
    page's section stay ("Nothing left to import").
    - Spellings: the Global Universe's `alertSymbol` join read backwards, else `toChartSymbol`, else as stored. A
      spelling counts only if `alertSymbolFor` reads it back to the stored symbol.
    - Order: viz's lists are written (copy held off, `ListsCopy.exclusive`), then `AlertService.AdoptPortfolios`
      flips the rows to `source = 'viz'` (webhook kept) and turns the switch on when no alert row is left, then the
      copy runs. A re-run skips and re-adopts.
    - "Lists that look the same" (`server/lists/similar.ts`): `GET /api/lists/similar`, `POST /api/lists/merge`
      (the portfolio's id kept, the other list deleted) and `/api/lists/keep-both` (remembered in `imported.keepApart`).
  - **The Lists page and the pickers** (L4, `client/src/stock-alerts/viz/lists/`): `#/stock-alerts/lists` (the old
    `/portfolios` redirects there) shows every saved list and the Book's three (`GET /api/lists?book=1`, the Book's
    members read-only).
    - It edits members, pairs (legs in order) and Discord on/off (`POST /api/lists/:id/alerts`; the Book's switches
      are the pref `reit-viz:book-lists`). The webhook is pasted and cleared there, and the page only reads
      `GET /api/lists/alert-status`: `webhookSet` per list, never a URL.
    - It also has the alert symbols, "Lists that look the same" and the import (dry run first).
    - Add Alert, the Scanner, the Alerts list, Delete and Audit pick a list with `ListPicker` (the Universe picker).
      They get its alert symbols (`useListPortfolios`), and the value is the list's id, the portfolio id in the copy.
      A missing list matches no names.
    - Direction Ranks offers no portfolio rows. A group saved as `portfolio:<id>` still runs and is named by its list:
      the copy keeps the id.
  - **Clean-up** (L5): the old Portfolios page (`app/portfolios/`) is gone, with its hooks and every portfolio write
    action the page used (create, update, delete, pairs, the CSV import, the webhook test send). The bridge offers
    `portfolio-actions.listPortfolios`, through `portfolioView.ts` (no webhook, only `webhookSet`): In-App Channels'
    portfolio rules, the nightly scan alert, the checker and the MCP tools read it. `addStocksToPortfolio` and
    `removeStocksFromPortfolio` stay on the server for MCP's `edit_list` only (the client stub doesn't offer them);
    they answer the alert app's refusal. The alert app keeps its eight old RPCs and refuses them (`stockalert/Claude.md`).
  - **Auto baskets as lists** (2026-12-25, after L5): every auto basket (each classification value, country, exchange,
    a subindustry's country / exchange split, each tag value) goes to the alert app's copy as kind `auto`, id `auto:…`.
    - The rule is `client/src/lib/autoBasketsCore.ts` (`buildAutoBasketDefs`), which the browser's `lib/autoBaskets.ts`
      and the server's `server/lists/auto.ts` both call. The server reads its own files: the mode's `tickers.json`
      without the hidden names, the reclassifications, the Global Universe and `ticker-tags.json`. The Book's tag column
      (made in the browser) isn't sent: the Book's three lists are.
    - Discord is off unless switched on (the pref `reit-viz:auto-lists`); the webhook is pasted on the Lists page like
      a list's. A renamed value is a new id; the old one's webhook waits 30 days.
    - Built on each copy run and on each `GET /api/lists?auto=1`. A tag, reclassification or hidden-name write pokes the
      copy (a middleware in `routes.ts`). When they can't be built (a file unreadable: fixed reasons, never the file's
      text) the copy keeps the alert app's auto lists as they are.
    - Read-only everywhere: the Lists page folds them by kind (`AutoIndex`), `ListPicker` offers them in the Universe
      picker's folded groups, In-App Channels' portfolio rules fold the ones without a rule, and Breadth's "Alert
      portfolio" grouping leaves them out (`auto:` ids). `POST /api/lists` and `/api/baskets` refuse an `auto:` id; the
      alert app takes kind `auto` only on an `auto:` id (ids up to 200 characters).
    - The checker holds the server's groups to the browser's (Direction Ranks' picker), tags aside.
  - Tests: `lists`, `lists-copy`, `lists-import`, `lists-pickers`, `portfolio-webhooks` (the actions are those three),
    and `go test ./apps/grpc/alert_service` (`lists_handler_test.go`;
    the database half, `TestListsCopyIntegration` and `TestAdoptPortfoliosIntegration`, runs in `stockalert-ci.yml`
    with `LISTS_TEST_DATABASE_URL`).
- **Global Universe ↔ the alert price database** (`reit-viz/docs/universe-sync-plan.md`):
  the alert DB's `stock_metadata` decides which companies the Global Universe
  lists. `server/universeSync.ts` joins the mode's static file with the listings
  (30-min cache) and serves `GET /api/global-universe/live?mode=`, which
  `useGlobalUniverse`, the server's nightly loaders, walls and screen alerts read
  first: file rows carry `alertSymbol`; `listed: false` = dropped there (out of
  every list, kept for lookups, so tags and baskets still resolve); `fmp: false` =
  FMP can't price it (kept; once the copy of the store has synced, it and every
  listing without bars are `listed: false, prices: false`); `source: "alert"` = a listing with no file row
  (Korea), unclassified in Bloomberg mode. A down alert stack leaves the file in
  charge. FactSet code → alert symbol is `fdsToAlertSymbols` in
  `shared/alertSymbols.ts`, the one rule for both apps. A new FactSet screen
  export loads through `server-universe-refresh.yml` (`scripts/universe-refresh.ts`;
  dry run first; add and update only, retired symbols stay out). Check:
  `verify-prod.yml what=universe` (`scripts/universe-sync-check.mjs`). Tests:
  `npx tsx --test reit-viz/scripts/universe-sync.test.ts`.
- **The old domain** (P8 Step 4, `server-p8-domain.yml`): stockalertappkovich.com
  serves viz too. The old Next page paths (`/inbox?channel=x`) get a 302 into
  the section (`server/oldSiteRedirects.ts`, list in
  `shared/stockAlertsOldSite.ts`), and a bare `/` on that host opens
  `#/stock-alerts` (`shell/alertSiteHome.ts`). With no old site left to compare
  against, the checker runs with `none` as its second argument (viz alone).
  Tests: `npx tsx reit-viz/scripts/old-site-redirects.test.ts`.
- **The phone app** (`reit-viz/docs/phone-app-plan.md`): the section as an
  installable iPhone app with lock-screen notifications. `/app` (302, behind the
  login) → `/?app=alerts#/stock-alerts/inbox`; `?app=alerts` or a window named
  `stock-alerts-app` (`client/src/lib/phoneApp.ts`, `isPhoneApp`) makes App.tsx
  render only `shell/PhoneApp.tsx` (bottom tabs Inbox · Alerts · Add · More, no
  AutoSaveManager), and `lib/nav.tsx` keeps `app=alerts` in the query. Phone-only
  bits live in `viz/phone/` (More page, push settings, push client); components
  that differ on the phone check `isPhoneApp` (Pop out, shortcuts, Open in
  Charts hidden; Alerts' filters folded; Add Alert one column). Install files in
  `client/public/` (`manifest.webmanifest`, `sw.js` = push and notification
  taps only, no caching, icons from `icons/icon.svg` via
  `scripts/make-app-icons.mjs`) are open paths in `server/auth.ts`, which also
  renews a session older than 7 days. Web Push: `server/stockAlerts/push/`
  (`web-push` builds the encrypted request, `send.ts` allows only the known push
  services; `watcher.ts` follows the inbox stream from the last id it pushed and
  sends each device what the in-app toasts would show, same rules as
  `lib/inbox-ping.ts`, skipping alerts older than 15 min), devices (with the time zone each last reported) and VAPID keys
  in `data/push-devices.json` / `data/push-vapid.json` (gitignored; `/state/data`
  in the container, so they survive deploys: losing the keys breaks every
  phone's sign-up). Actions in `vizActions/push-actions.ts`. Tests:
  `npx tsx --test reit-viz/scripts/push.test.ts` and `phone-app.test.ts`.

## Futures

`reit-viz/docs/futures-plan.md`. FMP's 40 continuous front-month futures are listings on an exchange of their own,
`FUTURES` (`stockalert/calendar/futures.go`; migration 036, `asset_type` `Future`), so jobs, alerts and the Scanner take
them like any listing. viz's copy of the table is `shared/futures.ts`; `stockalert/calendar/testdata/futures.json` holds
the two together (`UPDATE_FUTURES=1 go test ./calendar`).
- The session opens at 18:00 New York the evening before its day: code that asks for an open, a candle's day or a
  session goes through `calendar` (or `futuresSessionDay`), never `RegularSessionOpen` on the same date.
- `RTYUSD`, `MGCUSD`, `SILUSD` and `ALIUSD` look like exchange rates, and `USX` is US cents: ask `isFuture` / `FutureOf`
  before a pattern on the symbol.
- They are in no list of companies (`universeSync.ts`), and have no dollar volume.
- A search box finds them by name, root or sector with `searchFutures` (`shared/futures.ts`): Charts' boxes
  (`components/FuturesResults.tsx`), the pickers, the store's search and the site-wide one. A new symbol box calls it too.
  Universe › Global lists all 40 in its Futures section (`components/FuturesSection.tsx`).
- Prices are raw. Roll days are estimated (`futuresRollDays`) by rules read off the overnight gap in FMP's bars (plan §3),
  marked on Charts and noted on alerts; say "estimated". None before 2023, nor for five contracts that show none.
- A one-price daily bar from the last few days is FMP not done yet: no writer stores it, the worker builds the day from
  hourly candles (`calendar.UnfinishedFuturesDay`, `price/futures_day.go`). Never read a roll off the newest bars.
- Hourly alerts are checked only on an hour the contract traded (skip reason `no_new_bar`).
- Tests: `futures`, `go test ./calendar`.

## The MCP connector

`reit-viz/docs/mcp-connector.md`. Claude reads the site as a custom connector at `POST /mcp` (`server/mcp/`): valuations
against history and peers, price bars, "Chart says", any engine expression's readings, pairs (read in depth, or a whole
group screened), screens, what a set of tests did before, estimate revisions, the alert inbox, Daily and Direction Ranks,
Signal Performance, Breadth, earnings, dividends, fundamentals, short interest, the Book and the saved lists, a pair or a
formula on any stored series, a name against its peers, metrics across names, a group's forward returns, a sort on a metric backtested, seasonality,
returns around events, macro series, returns by macro regime, the Research optimizers' backtests (MA Cross, RSI Regime, Oscillators, ROC, Slow Stochastic, TVA, Dual MA, HARSI, Z-Score, Momentum, Combo, MA Slope, Range, Pair Optimizer, Fractal Trendline backtest, PCA) and the list of Research pages, rate sensitivity, RS ratings, liquidity, a saved list as an index, what the Nightly
Screens found, which alerts fired and whether the checker ran, the Setups log, Weekly Ranks against the models, the HARSI
setup, tags, the alert database's listings, the data's health, Charts' saved charts, and any page's GET data. What is still to add: `reit-viz/docs/mcp-full-app-plan.md` (every button and feature of the app through the
connector; the first pass, page by page, is `mcp-tools-sweep-plan.md`).
- On only with the site login. Its sign-in is a small OAuth server (`oauth.ts`): Claude registers itself, a signed-in
  person presses Allow on `/mcp/authorize` (behind the login), and the tokens are signed notes keyed like the session
  cookie, so a new password ends every connection. `data/mcp-grants.json` lists the connections
  (`GET /api/mcp/connections`, `POST /api/mcp/connections/:id/revoke`).
- Its open paths (`MCP_OPEN_PATHS`: `/mcp`, `/mcp/register`, `/mcp/token`, `/mcp/revoke`, two `/.well-known/` documents)
  pass the gate through `installAuth`'s `openPaths` and check their own callers.
- Every tool (`tools.ts`, `siteTools.ts` for ranks and signals, fundamentals and events, the Book and the lists,
  and managing alerts, and `researchTools.ts` for the Research pages) asks this server's own API over loopback with `internalHeaders()` (the alert section's
  actions through `/api/sa`, `sa()`): a new tool wraps a route or an action, it doesn't read the data files or compute
  an indicator.
- Most read. The ones that change something (`create_alerts`, `edit_alert`, `delete_alerts`, `save_nightly_scan`,
  `save_research_screen`, `save_page_screen`, `set_nightly_scan`, `delete_nightly_scan`, `edit_list`, `save_list`, `delete_list`, `merge_lists`, `save_daily_ranks_list`,
  `pause_alerts`, `mark_inbox`, `mark_nightly_read`, `edit_inbox_channel`, `route_inbox`, `set_signal_read`, `run_now`, and the pages' own saves `set_tag`, `set_tag_column`, `set_classification`,
  `add_chart_note`, `edit_chart_note`, `save_chart`, `rename_chart`, `delete_chart`, `save_chart_view`, `edit_workspace`, `save_wall`, `edit_wall`, `arrange_wall`, `set_wall_indicators`, `exclude_names`, `book_snapshot`, `restore_book`, `set_my_ranking`, `set_rank_calls`, `save_pair_composite`, `save_pair_judge`, `save_scan_setup`,
  `save_scanner_preset`, `save_ranking_template`, `save_screener_preset`, `save_page_template`,
  `save_pullback_setup`, `save_matrix_list`, `save_pair_template`, `save_universal_screen`, `delete_saved`, `log_setup`, `set_setups_log`) are registered with `writes`: a connection has them only
  when the box on the consent page was ticked (`viz:write`), and none runs as a job. Another one goes behind that
  scope too, and the consent page's box (`consentPage`) has to name what it does.
- A tool that writes sends what the site's own page would (the alert update whole, the Scanner's nightly scan
  alert, the Book's blob with its change log): `mcp.test.ts` holds each to its source. `pause_alerts` pauses or
  resumes alerts by id through the Alerts page's own action (`setAlertsPaused`): a paused alert is kept and the
  checker never loads it (`stockalert/Claude.md`, "A paused alert"); an edit leaves the state alone.
- A workbook percentage (yield, growth, payout) is stored as a decimal. A tool on a route that answers stored values
  scales by the site's own rule (`POST /api/metric-units` = `metricDisplayMult`), as `/api/batch-trailing` already does.
- The relative-value verdict is `shared/rvVerdict.ts` for the pages (`client/src/lib/rvVerdict.ts` fetches and calls it)
  and the server (`POST /api/rv-verdict-batch`, which reads the two series with `peerRelativeSeries`): change the
  maths there only. `relative_value` asks the route when given a growth metric.
- The workbook's names are classified through `workbook()` (`tools.ts`): `/api/tickers` is raw, so it applies the saved
  overrides (`/api/classification-overrides` answers `{ overrides }`) by the pages' rule, `lib/classOverrideApply`.
  A tool that groups or labels names reads them there or from a route that applies them (`readTickersMeta`).
- A read of the alert engine uses an action that throws (`audit-actions`, `alert-actions`), never a dashboard wrapper
  that answers zeros when the engine is down; an action that answers `{ error }` is an error.
- A read tool shapes its route's answer (the names asked for, rounded) and adds at most where the newest value stands
  in its own history (`ownHistory`) and one value a period (`lastOfEach`). A definition a page owns is imported from
  the page's own pure module (`computePeerDelta`), never written again.
- A saved list is edited in viz (`/api/baskets`, which keeps the list's own fields), never through its copy in the
  alert app (`isListCopy`): `edit_list` and `saved_lists` tell the two apart. A valuation scan's alerts and nightly
  scan leave out the names and pairs the engine couldn't check, as the Scanner's dialog does (`uncheckedNames`,
  `pairScan`: on a pair it is leg A's valuation ÷ leg B's), and `edit_alert` reads a ratio alert's tests on the pair.
- `run_now` presses a page's own "Run now" (Daily Ranks, Nightly Screens, Direction Ranks, Chart says, the Setups
  log, Vs models): a write, because a Nightly Screens run posts to the Inbox. `run_screen` is a read: it tries one
  screen (a saved one, or the Trend Template on names given) and nothing is stored or posted. A spec it builds is
  the page's own (`TREND_TEMPLATE_DEFAULTS`); another kind needs its page's spec builder as a pure module first.
- **Research pages** compute in the browser, so a tool on one runs the page's own code in the Nightly Screens'
  worker: its run goes in `server/alerts/research.ts` (`RESEARCH`, kinds named `research-…`), reached through a try
  (`POST /api/alerts/try`), which answers its rows as `data`. The spec is built from the page's defaults, a pure
  module the page's own state reads too (`client/src/lib/maCrossDefaults.ts`, `rsiRegimeDefaults.ts`,
  `oscillatorsDefaults.ts`, `rocDefaults.ts`, `slowStochDefaults.ts`, `tvaDefaults.ts`, `dualMaDefaults.ts`,
  `harsiDefaults.ts`, `zscoreDefaults.ts`, `momentumDefaults.ts`, `comboDefaults.ts`, `maSlopeDefaults.ts`, `rangeDefaults.ts`, `pairOptDefaults.ts`, `autoTrendlineDefaults.ts`, `pcaDefaults.ts`). Where a page's run was written inside its
  component or its worker file it moved out as it stood, and the page calls it (`lib/oscillatorsRun.ts`
  runStochSweep, `lib/rocEngine.ts` runRocItem and runRocGridItem (its Grid Search), `lib/dualMaEngine.ts` runDualMaItem, `lib/harsiSweep.ts`
  runHarsiSweep, `lib/zscoreEngine.ts` runZscoreItem, `lib/momentumEngine.ts` runMomentumItem, `lib/comboEngine.ts`
  runComboItem, `lib/maSlopeSweep.ts` deepDiveGrid (its Deep Dive's and Shootout's), `lib/rangeEngine.ts` rangeSingleRun (and its Pair, Pair Combo, Pool and Basket runs), `lib/pairOptEngine.ts` runPairAnalysis and scanPairsOf, `lib/pcaRun.ts` pcaWorkbookRun and pcaMetricRun, `lib/pcaGroupRun.ts` pcaGroupCompute, its group run): move the next one
  the same way, and run the old block against the module before the old block goes.
  - The tools are one set for every page (`server/mcp/researchTools.ts`): `research_pages` (the hub's pages and
    verbs from the coverage list, a page's settings from its entry) and `research_optimize` (a page, names, and
    that page's settings). A page joins with one entry in `OPTIMIZE`: its worker kind (`kindOf` where a setting picks another of its
    runs: ROC's `signal: grid`, its Grid Search), its settings as a strict
    object whose defaults are the page's defaults module, its spec builder and its row. A page with no date range
    or no target says so (`noPeriod`, `noTarget`) and the tool refuses them for it, as it does a frequency the page
    doesn't offer (`frequencies`). Hourly bars are `hourly` in that list (an Evaluate entry's `hourly: true`), and RSI
    Regime's D/H `daily_on_hourly`: a single name on the price (`hourlyRefusal`, `server/mcp/researchInput.ts`), on a Screen
    only where the page's Alert me takes them (MA Slope). A page whose hourly run reads every hourly bar says so
    (`hourlyNoPeriod`), and one that reads them its own way says how (`hourlyNote`).
    An entry can add what a run says of itself as a whole (`summary`: a scan's pairs,
    PCA's group). No tool a page. A setting only some of a page's signals read is refused with a signal that
    doesn't (MA Cross's seven signals, B5: `MA_SIGNAL_TYPES` and the rest in `maCrossDefaults.ts`; a combo leg is
    written as the page labels one, `maLegOf`). What MA Cross's four tools share (the settings its signals read,
    which signal reads which, a configuration's name as the sweep names it, the input series) is
    `server/mcp/maCrossSettings.ts`. MA Cross measures a slope by `lib/maSweep` `slopeAt`: an average's own
    relative to its earlier value (the earlier value's sign kept, so it is right under nought), an indicator
    average's by its plain change (it crosses nought), in the turns as in the line for "now". A workbook metric as the input series is a page's `metric` setting (signals on
    the metric, what followed on the price), and another price series its `price_series` (TVA and Dual MA: `PRICE_SERIES` in
    `lib/optimizerInputDefaults.ts`, a single name's alone); the projected bars (`weekly_on_daily`, `monthly_on_daily`) are taken
    by a page whose entry lists them in `frequencies` (MA Cross, RSI Regime, ROC, Oscillators, Z-Score, Momentum and Combo so far). Pairs and the names as one basket are
    arguments of the four tools themselves (`pairs: ["A/B"]`, or `as_basket` with names), read once in
    `server/mcp/researchSubject.ts`; a page takes them where its entry says so (`subjects`, MA Cross, RSI
    Regime, ROC, Oscillators, Slow Stochastic, HARSI, TVA and Dual MA so far: the page's Pair Combo rows on daily bars, and its
    Basket on "combined", the site's own equal-weighted index; Oscillators' Evaluate takes pairs alone, as the
    page's has no combined basket, and its pair rows are spelled the page's way where the page spells them,
    `oscPairRows`; Slow Stochastic and HARSI offer the combined basket daily bars alone, `basketDaily`, and take a
    metric on their three bars; Z-Score, Momentum and Combo take them on Optimize and Evaluate, their Screens single names
    as the pages' do; Z-Score reads a pair's ratio or a basket's index itself, so a rule can settle the settings
    for a subject, `settle`, and refuse on the settings as given, `ownSeries`), and a saved screen reopens the page
    in that mode (`scopePreset`). A page that applies
    no date range to a pair says so in its rule (`noPeriod`, `optimizerSubjects({ pairsAllDays })`): a period is
    refused with pairs there and the answer says there is none. No page known does now: ROC, Oscillators, Z-Score,
    Momentum and TVA read a pair on every day both legs have until their pages were changed (`pairInRange` in
    `lib/optimizerInputSeries.ts`, beside the rule a name's bars are cut by; Combo clips a pair itself), and ROC's projected bars read
    finished weeks and months since the same change (the shared `weeklyDownsamplePrices`). What the optimizer
    pages share for all this is `server/mcp/researchInput.ts` (the `metric` setting, the five bars `WITH_PROJECTED`,
    `optimizerSubjects`); the runs' side is `evaluateScope` in `server/alerts/research.ts`. Which pages offer the
    projected bars is each page's own Frequency list, not whether its code names them (the plan's B5 lists them).
  - **Screen** (`server/mcp/researchScreen.ts`, `research_screen`): which names fire one configuration of a page
    now. No run is written for it: the nightly screens already run every page's screen (`server/alerts/adapters.ts`),
    so the tool builds the spec the page's "Alert me" saves and tries that kind, saving nothing. A page joins with
    one entry in `SCREENS`; its spec builder is a pure function in the page's defaults module, which the page's
    "Alert me" calls too (`rsiRegimeDefaults.ts` `rsiScreenSpec`, `oscillatorsDefaults.ts` `oscScreenSpec`,
    `slowStochDefaults.ts` `slowStochScreenSpec`, `rocDefaults.ts` `rocScreenSpec`, `tvaDefaults.ts`
    `tvaScreenSpec`, `harsiDefaults.ts` `harsiScreenSpec`, `dualMaDefaults.ts` `dualMaScreenSpec`, and
    `screenAlertDefaults.ts` `evalScreenSpec` for the Evaluate tabs' screens of Momentum, Z-Score and Combo),
    beside the configuration's name by the rule the page's sweep uses. What the optimizer pages share is `lib/screenAlertDefaults.ts`; the input they open on is
    `lib/optimizerInputDefaults.ts`. A defaults module loads types, other defaults modules and
    `lib/forwardReturns` (which loads nothing) only. A page's setting never takes a word the tool's own arguments
    use (`period` is the date range: ROC's is `roc_period`; `side` keeps one side of the hits: a configuration's
    is `signal_side`). A page with no date range says so (`noPeriod`). What a page gets wrong is said with the answer
    (`caution`), not changed here.
    A scanner page (Gap Fill, Fibonacci, MA Slope's Scan) and MA Cross have no "fired within N bars" (`noFired`):
    the answer is what the nightly kind reports now, each row with its own line (`says`). MA Cross's configuration
    is looked up by the sweep's own name for it (`maCrossLabel`), so it has to be one the sweep reads. A scanner
    keeps its own date menu (`periods`, `lib/scanScopeDefaults.ts`), preset key (`presetKey`) and reopen state
    (`config`: a group scope of typed names, `typedNamesScope`). Their builders: `maCrossDefaults.ts`
    `maCrossScreenSpec`, `gapFillDefaults.ts` `gapFillScreenSpec`, `fibDefaults.ts` `fibScreenSpec`,
    `maSlopeDefaults.ts` `maSlopeScreenSpec`, `scannerDefaults.ts` `scannerScreenSpec`, `autoTrendlineDefaults.ts`
    `atlScreenSpec`, `patternScreenDefaults.ts` `patternScreenSpec`, `rangeDefaults.ts` `rangeScreenSpec` (the names as
    one pool, on the page's opening indicators under fixed ids), `macroSensDefaults.ts` `macroSensScreenSpec`. What a
    page needs of the site before its spec can be built is `prepare` (Macro Sensitivity: the factor's entry in the
    macro catalog), and quarters are that page's alone. `levelsDefaults.ts` `levelsScreenSpec` is Levels & Trendlines'
    (the detectors' opening configs live there too); its entry has `ownName` (the page's name for the screen has no
    title), and its nightly screens reopen through the page's templates (`levelsAlertConfig`). The Valuation
    Screener's two tabs are two entries, the second a tab of the first's hub page (`hub`: `valattr` under
    `valscreen`; `pdDefaults.ts` `pdScreenSpec`, `attributionScreenDefaults.ts` `attrScreenSpec`); their scope can't
    hold a list of names, so a saved screen reopens the tab's settings only (`reopenNote`). The Stock Screener (`stock`)
    takes its conditions as a list of small objects, each built as the page's editor row builds one
    (`stockScreenerDefaults.ts` `stockScreenCondition`, `stockScreenSpec`; the condition model lives there, and
    `lib/stockScreenerEngine` re-exports it). Universal Hit-Rate (`universal`) screens a library its own Run builds, so
    its entry has a `library`: a research run built first (`research-universal-sweep`), whose rows join the settings
    before the spec is built (`universalSweepDefaults.ts` `universalSweepSettings`, `universalScreenSpec`); its
    "Alert me" keeps no state, so `presetKey: null`. What a page needs of the bars or of how many names were asked for is `refuseAsk` (the Reversion
    Scanner's pairs: daily bars, 80 names at most); a window that starts at one bar is `noLatestBar` (Fractal Trendline).
  - **Saving it** (`save_research_screen`, A3): the same registry. The tool reads what was asked as
    `research_screen` does (`readAsk`), runs the screen once (a screen that hasn't run is never saved), and posts
    what the page's "Alert me" posts: the page's kind, address (`route`), preset key (`preset`), name (`title`),
    the spec, and the state the page reopens with (`scopePreset` and the page's `reopen`: keys the page's own
    restore reads; `mcp.test.ts` holds each to the page's source). A page that joins `SCREENS` gets both tools.
  - **Evaluate** (`server/mcp/researchEvaluate.ts`, `research_evaluate`, B3): one configuration's record on each
    name, signal by signal. A page's Evaluate handler moves out of its component as it stood (its exits answer
    null) into a module the page calls (`lib/rsiRegimeEvaluate.ts` `rsiEvaluateRun`, `slowStochEvaluate.ts`,
    `tvaEvaluate.ts`, `oscillatorsEvaluate.ts`, `rocEvaluate.ts`, `harsiEvaluate.ts`, `zscoreEvaluate.ts`,
    `momentumEvaluate.ts`, `comboEvaluate.ts`, `maCrossEvaluate.ts`, `dualMaEvaluate.ts`; a note the page wrote in place of a result is
    answered as `{ note }`), and a research run (`research-<page>-evaluate`, through `evaluateEach`) calls it per
    name. Where a page's Screen already takes `min_hold_bars`, that and the tool's `min_hold_bars` are one wait;
    where it takes `signal_side`, that and the tool's `side` are one side. A setting that is the Screen's alone is
    named in the entry and refused (`screenOnly`: MA Cross's `cross`); a page whose Evaluate is a backtest says so
    (`trades`: Dual MA) and answers its statistics and trades, with no side, target, wait or date range. A page whose
    Evaluate is an event study says so too (`study`: MA Slope, the Deep Dive's panel for one configuration, whose
    pieces are `lib/maSlopeEvaluate.ts`; its summary is `slopeConfigRow`, research_optimize's own words). The Fractal
    Trendline backtest's Evaluate is its Optimize with the sweep off. A page whose Evaluate is its Run's own table
    says so (`table`: Universal Hit-Rate, the run its Screen's `library` names, asked `full`). A page whose Evaluate is
    a view it opens for one name says so (`detail`, with its own spec, row and caution: the Reversion Scanner's Signal
    Analyzer, `scannerActiveBucket`; Fibonacci's ladder, `fibLadder`). The date ranges are the page's own (its Screen
    entry's `periods`). A page whose Evaluate isn't its Screen's configuration gives settings of its own (`own`: Gap
    Analysis, a page beside the Open gaps screen; its run is `lib/gapAnalysisRun.ts`, its defaults the pure
    `lib/gapAnalysisDefaults.ts`), and a `detail` page can add what its run says of the names as a whole (`summary`).
    An entry can be a tab's (`valattr`, the Valuation Screener's Attribution tab: its "Study this setup", on the
    tab's Screen settings and four of its own; the study's horizons, request and verdict are
    `lib/attributionScreenDefaults.ts`, the tab's Load `server/alerts/adapters.ts` `attributionInputs`): it stands
    for its hub page in the coverage list, and research_pages lists it under that page with its own `page`. A page joins with one entry in `EVALUATE`; its configuration
    is its `SCREENS` entry's (settings, refusals, name). Run the old handler's body against the module before the
    old body goes.
  - Tests: `research-run` (the real engine) and `mcp.test.ts`.
- **Pages outside Research** (the plan's B6) are one set too (`server/mcp/pageTools.ts`): `page_runs` (each run, its
  page and its settings with the page's defaults) and `run_page` (a run and its settings). A run joins with one entry
  in `PAGE_TOOLS`: its settings as a strict object, its handler, and its run in the screens' worker
  (`server/alerts/pageRuns.ts` `PAGE_RUNS`, ids `research-…` so none can be saved as a screen). The runs so far:
  `pair_rank` (Pair Rank's nightly run with `detail`, its settings in `client/src/lib/pairRankSettings.ts`, presets
  `pairRankPresets.ts`), `pair_rank_validate` (its Validate tab on one bar size, `lib/pairRankValidate.ts`),
  `pair_correlation`, `correlation_matrix` and `dislocation_scan` (Correlation's tabs, `lib/correlationRuns.ts`),
  `analogs` (the Analogs page's run, `lib/analogsRun.ts`), `similar_setups` (Similar Setups' search, consensus and
  per-name rows, `lib/similarSetupsRun.ts`; its defaults and choices `lib/similarSetupsDefaults.ts`), `setups_screen`
  (the Setups Screener's Run, composite, table order and top lists, `lib/setupsScreenEngine.ts`; its defaults and
  choices `lib/setupsScreenDefaults.ts`), `sigma_snapshot` (Sigma Snapshot's Live and Period tables: the rows'
  history, the live quotes, each row's move, the order and counts, `lib/sigmaRun.ts`; its defaults and choices
  `lib/sigmaDefaults.ts`), `price_action` (Price action's Run on a name, a pair, a group or a pair set: each name's
  series and inputs, the group's and the pair set's loops, the table's order and the pooled summary,
  `lib/priceActionRun.ts`; its conditions' vocabulary the pure `lib/studyConditions.ts`, which `lib/eventSources`
  re-exports), `rank_matrix` (Rank Matrix's Stocks tab, which is also the models' ranks Weekly Ranks compares with:
  its Run on each ranking's defaults, Agreement, Split, the order and Validate, `lib/rankMatrixTable.ts`),
  `rank_matrix_pairs` (its Pairs tab, `lib/pairMatrixTable.ts`; the group as the page builds it, `matrixNames`),
  `ranking` (Ranking's Table composite and its Validate tab with the Ridge Ranker's fit: `lib/rankingTemplates.ts`,
  `lib/rankingTable.ts`, `lib/rankingValidateRun.ts`; the tab's settings the pure `lib/rankingValidateDefaults.ts`),
  `val_rerate` (Re-rate and Residence's table, its pairs mode and pinned pairs: `lib/vrrTable.ts`; its settings the
  pure `lib/vrrDefaults.ts`), `bull_bear` (the Valuation Workbench's Bull / Bear: the All names run
  `bullBearUniverse`, `lib/bullBearTable.ts`; `ticker` = the One name view; your multiples read, never written; its
  settings the pure `lib/bullBearDefaults.ts`), `attribution` (the Workbench's Attribution: `symbol` = the Single
  view, `lib/attributionView.ts`; else the Table, `lib/attributionTable.ts`; its settings the pure
  `lib/attributionDefaults.ts`), `rv_track_record` (the Premium / Discount lens's own verdict and its walk-forward
  track record, its four compare modes: `lib/pdVerdictCore.ts`, `lib/pdLoad.ts`, the pure `lib/pdDefaults.ts`),
  `metric_regression` (Correlation's Regression tab: `lib/regressionRun.ts`, the pure `lib/regressionDefaults.ts`),
  `driver_scan` (its Drivers tab: `lib/driverScanRun.ts`, the pure `lib/driverScanDefaults.ts`), `pair_detail` and
  `pair_signals` (Pairs › Compare: its stats, residence, fit and return distribution; its Signal Analyzer and valuation
  lenses: `lib/pairsDetail.ts`, `lib/distStats.ts`, the pure `lib/pairsDefaults.ts`), `book_matrix` (the Long/Short
  Book's Matrix on the saved Book: `lib/bookRun.ts`, `lib/bookMatrix.ts`, the pure `lib/bookDefaults.ts`),
  `basket_performance` (Basket Performance's table, a basket's members and its presets: `lib/basketPerfRun.ts`, the
  pure `lib/basketPerfDefaults.ts`), `rates_forward` (Rates Forward's curve, cuts, term premium and convexity score:
  `lib/ratesForward.ts`, the pure `lib/ratesForwardDefaults.ts`), `macro_regime` (Macro Regime's quadrants and each
  name's figures in each: `lib/macroRegime.ts`, the pure `lib/macroRegimeDefaults.ts`), `signal_rank` (the Universal
  Hit-Rate screener's Live Signal Rank: `lib/signalRankScan.ts`, the pure `lib/signalRankDefaults.ts`), `pair_ratios`
  (Pair Rank's Ratios: `lib/pairRatiosRun.ts`, the pure `lib/pairRatiosDefaults.ts`), `guidance_walk` (Event Lab's
  Guidance walk: `lib/guidanceWalkRun.ts`, the pure `lib/guidanceDefaults.ts`), `fundamental_drivers` (Event Lab's
  Fundamental drivers: `lib/driversRun.ts`, the pure `lib/driverChoices.ts`), `chart_similar_setups` (Charts' Similar
  Setups panel: `lib/chartSimilarSetups.ts`, the pure `lib/chartSimilarDefaults.ts`), `chart_patterns` (Charts' Patterns
  panel: `lib/chartPatternsRun.ts`, `lib/chartOhlc.ts`, the pure `lib/patternChoices.ts`), `ratings_verdict` (the Ratings
  page's verdict backtest: `lib/ratingsBacktest.ts`, `lib/ratingsBacktestLoad.ts`), `si_verdict` (the Short Interest
  page's: `lib/siVerdict.ts`, `lib/siVerdictLoad.ts`), `spread_technicals` (Yield
  Correlation's Spread TA: `lib/spreadTechnicals.ts`, the pure `lib/spreadTaChoices.ts`), `global_universe` (Universe ›
  Global's table: `lib/globalUniverseRows.ts`, `lib/earningsStatus.ts`, the pure `lib/globalUniverseChoices.ts`),
  `wall_scan` (a wall's scan panel: the wall's names as the page orders them, `research.ts` `wallTickersFor`, each
  series and the tiles' detectors, `lib/wallScanRun.ts`; its kinds, limits and list the pure `lib/wallScanChoices.ts`),
  `mtf_setups` (MTF Setups' Run scan and Net bias: `lib/mtfRun.ts` `runMtfTargets`, `mtfNetBias`; its settings the pure
  `lib/mtfDefaults.ts`, read through `settingDoc.ts` `MTF_FIELDS` / `mtfSettingsAsk` as its nightly screen reads them). `run_page`'s description names its runs by page (`runsByPage`) and stays under
  1,200 characters; page_runs says what each answers. A
  server thread running the client's code never posts a server pref's local copy back (`__vizServerThread`, set by
  `browserStandIns.ts`): `loadServerPref`'s one-time migration would save a deleted value again. Each page
  calls the module its code moved into. Tests:
  `page-runs` (the real engine) and `mcp.test.ts`.
- **A page's own nightly screen** (A3 for the pages outside Research, `server/mcp/pageScreens.ts`): `page_screen` tries
  one and `save_page_screen` saves it, as the page's "Alert me" saves it (its kind, address, preset kind, name and
  reopen state); `page_runs` lists them (`screen`). A page joins with one entry in `PAGE_SCREENS`: its kind, its
  settings as a strict object, and how its spec is built. The spec is the page's own: its "Alert me" builder moves into
  a pure module the page calls (`lib/rankingTable.ts` `rankingScreenSpec`, `lib/fundamentalPrintScreen.ts`,
  `lib/heatmapEngine.ts` `heatmapScreenSpec`, `lib/vrrDefaults.ts` `vrrScreenSpec`, `lib/ratingsEngine.ts`
  `ratingsScreenSpec`, `lib/shortInterestEngine.ts` `siScreenSpec`, `lib/trendTemplate.ts` `trendTemplateScreenSpec`,
  `lib/setupsScreenDefaults.ts` `setupsScreenSpec`, `lib/analogsRun.ts` `analogsScreenSpec`, `lib/harsiDecilesAlert.ts`
  `harsiCellAlertCfg`, `lib/pairRankSettings.ts` `pairRankScreenSpec`, `lib/pairScreenerAlert.ts` `pairScreenerScreenSpec`
  with the page's defaults and field limits, `lib/correlationRuns.ts` `dislocScreenSpec`, `lib/regimeAlert.ts`
  `regimeScreenSpec` with the Regimes view's settings, `lib/earningsReactionDefaults.ts` `earningsReactionScreenSpec` with
  Earnings reaction's settings, menus and choices, which `lib/earningsReaction` re-exports, `lib/seasonalUpcomingAlert.ts`
  `seasonalUpcomingScreenSpec` with the Upcoming panel's look-ahead menu and opening state in
  `lib/seasonalUpcomingDefaults.ts` and the page's scan in `lib/seasonalSettings.ts` `seasonalScanOf` / `seasonalScanOnBars`,
  `lib/mtfDefaults.ts` `mtfScreenSpec` with MTF Setups' settings, defaults, horizons and scan scopes, which
  `lib/mtfEngine` re-exports, `lib/wallScanChoices.ts` `wallScanScreenSpec` with the wall scan panel's kinds, limits
  and history menu), and where
  the page builds it from what it has loaded, the spec is built in the screens' worker by the page's own code
  (`server/alerts/pageScreenSpecs.ts` `SCREEN_SPECS`, ids `research-screen-<kind>`), which answers it with the
  page's name, reopen state, and the names it left out; a page's refusal comes back as `{ refused }`. No names = the
  workbook without its hidden names, as the page runs read it; a page that keeps a pin reopens on exactly the names
  asked (`universePin`). A page's column filters are asked for by a column's key or label and set as its boxes set them
  (`lib/columnFilters.ts` `withFilter`, the units stamp included; `activeFiltersOf` is the table's `active`). A page
  whose run already reads its settings reads them the same way for its screen (`pageRuns.ts` `vrrAsked`, `setupsAsked`,
  `analogsAsked`, `pairRankSetup`; Pair Rank's settings as the connector takes them are `server/mcp/pairRankAsk.ts`,
  for its run and its screen, and the fields two tools take are `server/mcp/settingDoc.ts`'s: Dislocations', and a macro
  regime's, `REGIME_FIELDS` / `regimeSpecOf`, which `macro_regimes` reads too, and Seasonal Patterns' scan,
  `SEASONAL_SCAN_FIELDS`, which `seasonality`'s course study reads too, MTF Setups' `MTF_FIELDS` / `mtfSettingsAsk`, which
  run_page's `mtf_setups` reads too, and a wall scan's `WALL_SCAN_FIELDS`). A page whose "Alert me" passes no preset kind (Trend Template, HARSI deciles) is saved with its keys,
  which it doesn't apply when the screen is opened: the tool says so.
  A screen that hasn't run once is never saved. Where a page's "Alert me" and its Templates bar keep the same state
  (MTF Setups, the Pair Screener, and Correlation's scan presets, `lib/dislocPresets.ts`), `save_page_template` saves
  that state as a template (`pageTemplateKeys.ts` `SCREEN_TEMPLATE_PAGES`), built by the screen with nothing run.
  Tests: `page-runs` and `mcp.test.ts`.
- **An optimizer's forward returns** (`client/src/lib/forwardReturns.ts`, `computeForwardProfile`) are read on the
  name's daily bars, also for weekly and monthly signals. On "Relative to peers" the return to a horizon's end is
  less the peers' return over the same bars (Evaluate's rule, `lib/signalUtils`); the path inside it stays the
  name's own. The benchmark handed in must be on those daily bars: `benchmarkOnBars` (`lib/peerBenchmark.ts`). A
  date preset (`createDateRangeFromPreset`) is calendar time: 10Y is ten years to the day. Tests:
  `forward-returns`, and `research-run` for MA Cross and ROC on daily, weekly and monthly bars.
- **Links into Charts** (`client/src/lib/chartLinks.ts`): `?chart=<id>` opens a saved chart (`save_chart` and
  `list_charts` answer it), `?scanview=` a scan's own view carried whole (`scan_view_link`, built by the page's
  `scanChartSpec`). Charts reads both when it mounts and takes them out of the address.
- **A chart saved to open** (`save_chart`): one of Charts' own saved charts (My Charts, `/api/custom-charts`), never a
  workspace, which reloads the app with every page it doesn't carry at its defaults. Its state is built in the
  screens' worker (`research-chart-state`, `client/src/lib/savedChart.ts`) from the page's own pieces: a view's
  layout (`lib/chartViewLayout.ts`, which `Dashboard`'s loader reads too), Open in Charts' rule for each indicator
  (`viz/condition-indicators.ts`), and the hand-off's apply (`lib/handoffApply.ts`, which `ChartArea` calls; the
  moving-average helpers are `lib/maLines.ts`, re-exported by `ChartPane`). A change to how Charts keeps a pane's
  indicators goes in those modules, not in a second place. A pair is Charts' pair target `A/B` (`lib/pairSymbol.ts`
  `parsePairTicker`, the page's rule, re-exported by `Dashboard`): its indicators are checked on the legs' ratio candles
  (`lib/ratioCandles.ts`), and every series is A's over B's. Names compared are "+ Add stock"'s layout
  (`lib/comparedLayout.ts`, moved out of `Dashboard` addComparedStock, which calls it). Tests: `saved-chart`, and
  `mcp.test.ts`.
- Pairs (`pair_readings`) and screens (`screen`) are the alert engine's, so they need the alert stack. A long run goes
  through `start_job` / `job_status` / `job_result` (`jobs.ts`, in memory: a deploy forgets them).
- **What it covers** is one list, `reit-viz/shared/mcpCoverage.json` (the plan's §8 is its table): every page, Research
  verb, nightly screen kind, server route and alert-section action, with the tool that covers it, the step that will, or
  why it stays off. A new page, route or action fails `mcp-coverage` until the list has a line for it; so does a new
  tool no line names. After changing the list, write the table again:
  `npx tsx --tsconfig tsconfig.json scripts/mcp-coverage.ts --write`.
- Tests: `npx tsx --tsconfig tsconfig.json --test scripts/mcp.test.ts`, `scripts/mcp-coverage.test.ts` and
  `scripts/saved-chart.test.ts`.

## Valuations between workbook uploads

`reit-viz/docs/live-valuation-plan.md`. The daily price update
(`reit-viz/server/priceExtension.ts`) adds each finished session's close after
the workbook's last day, from the alert price database (the copy of the store for
a name rebuilt on it). Price ÷
earnings multiples and yields move with it; estimates are held; EV multiples
stay at the workbook's day on purpose (no share count).

**Workbook names on FMP's prices** (`reit-viz/docs/one-price-source-plan.md` step 6 part 1,
`server/workbookPrices.ts`): each price update checks every workbook name's closes against the copy of the store
over its whole history.
- With the workbook switch on (`workbook` in `BARS_DIR/source.json`, `POST /api/bars/source?workbook=1`; on in
  production since 2026-12-19 04:52 UTC, 60 of 72 names rebuilt, `action=workbook-off` undoes it), a name that
  passes is rebuilt on the store's bars: OHLC, P/x multiples and yields moved with the close (FMP's close ÷ the
  workbook's own estimate), price statistics computed again, EV, estimates and fundamentals the workbook's.
- A name that disagrees is held on the workbook's prices until it is decided in Data Management › "Workbook names'
  prices" (`workbook-prices.json`). Another scale with no step, or the store's bars ending, can only be kept. A step
  (a split or spin-off one side never adjusted) can move since 2026-12-24: its bars become the store's, step and all,
  and its multiples and yields move with the store's close at the workbook's level on each side of the step (the
  check's `level`), so they don't jump at it.
- What the rebuild changed is saved per name (`price-rebuild/<T>.json`), and the strip puts it back before any data
  write, so an upload still sees the workbook as uploaded.
- Check: `verify-prod.yml what=bars action=workbook` (`workbook-on` / `workbook-off`). Tests: `workbook-prices`. Which series is which:
`shared/valuationRules.ts`, the one rule list. A page showing a valuation
carries its dates: `<ValuationAsOfChip metrics tickers>`, `<EvHeldMark>`,
`<ValuationRowMark>` (`client/src/components/ValuationAsOf.tsx`), and
`asOfCsvCols` for its CSV. `MetricPicker`, `MetricChangeControl` and the
input-series picker include what they need already.

Open tabs follow the update (`client/src/lib/dataRefresh.ts`, on `dataStamp` in
`/api/data/status`). A module that keeps price- or valuation-derived data for the
session registers how to drop it with `onDataCleared` (`lib/dataCaches.ts`); an
effect that loads series itself puts `useDataRev()` in its dependencies
(react-query pages need neither). A metric carried forward onto other dates stops
at `maxStaleLag(metric)` (`shared/derivedMetrics.ts`).

From a name's Q4 report until the next upload its FY1 rows are the workbook's FY2
estimate, and FY2 is that same year (`shared/fyLabels.ts`, `server/fyRollDay.ts`):
code that divides FY2 by FY1 must ask `sameYearFrom` (`shared/fyRoll.ts`) first.
Check all of it on prod with `verify-prod.yml what=valuation`
(`reit-viz/scripts/valuation-freshness-check.mjs`; action `server` skips the browser).

**Valuation alerts** (`reit-viz/docs/valuation-alerts-and-lists-plan.md`, part V). The alert engine reads a workbook
name's valuation on its own bars: `valuation(key='p_ffo_fy1')` (`stockalert/indicator/valuation.go`) is close ÷ k
(a yield: k ÷ close), where viz sends k per name, series and day.
- viz's side (V2): `server/valuationInputs.ts` works out k = store close ÷ multiple (yield × close) on every day it has
  both, from the ticker files and the copy's raw closes. `server/valuationInputsJob.ts` sends what changed through
  `PriceService.PutValuationInputs` after each price update, and tries a failed send again every 10 minutes
  (production, or `VALUATION_INPUTS=1`). Status: `GET /api/valuation-inputs`.
- Keys: `shared/valuationKeys.ts`. Every stored series that moves with the close gets one (52); EV and the
  growth-adjusted series get none.
- The engine holds the last k 7 days past the last day sent, then refuses. Hourly alerts are refused.
  An alert it can't read is no data, never false.
- **A fiscal-year roll** (2026-12-25). viz's price update applies a name's roll (its FY1 series become its FY2 ones)
  from the roll day's close, at 22:15 UTC, after that day's alert run. So once a roll is due on the next session,
  viz sends that day ahead (`rollAheadDay` and `withRollAhead` in `server/valuationInputs.ts`):
  - the roll is the price update's own rule (`rollDayFor`), with that session added to its new days;
  - each FY1 key takes its FY2 key's figure, the rest their own;
  - the engine reads the day by its date, and its real figures replace it at the next send.

  The earnings store reads the last three days every hour (`refreshRecentEarnings`), so a report's results come in
  before the market's alert run, and the sender runs again when the store changes. Tests: `valuation-inputs`,
  `TestValuationDaySentAhead`.
- A ratio alert (V4) reads leg A's valuation ÷ leg B's, each on its own close and k, on the days both legs have:
  viz's `ratioSeries` (`client/src/lib/pairValuation.ts`), no reading where B's is 0 or missing. `RatioOHLCV` carries
  both legs' figures (`Valuations.Legs`); each leg keeps its own hold, and a leg it can't read refuses the ratio with
  its reason, naming the leg ("second leg: no valuations: not a workbook name"). Both legs need the key. The checker,
  the Scanner's pairs mode, condition history and the scan view load both legs.
- The figures are in the alert database's `valuation_days` / `valuation_inputs` (migration 032).
- Check: `verify-prod.yml what=valuation action=alerts` (the engine's reading against viz's series on every day, and
  a fixed sample of 40 pairs' ratio against `ratioSeries` through `GET /api/valuation-inputs/check-pairs`, counts
  only; `alerts-send` sends first). Tests: `valuation-inputs`, `go test ./indicator ./expr ./alert`,
  `./apps/grpc/price_service`.
- Add Alert and the Scanner (V3): a "Valuation" category for a workbook name only (`viz/valuation/`, keys from
  `vizActions/valuation-actions.ts`, pure part `valuation-keys.ts`). Each form is a comparison on `valuation(key=…)`
  (`valuationExpression` in `types.ts`); own history is years × the alert's bars a year. The Scanner lists names it
  couldn't check with the engine's reason (`viz/scan-unchecked.tsx`), and a valuation scan's alerts leave them out.
  Open in Charts opens the workbook ticker with the series as metric panes; the Alert indicator refuses `valuation(`.
  A ratio (V4) offers the series both legs hold (`pairValuationOffer`); the Scanner's pairs mode lists a pair it
  couldn't check by both legs (`ScanUnchecked.ticker2`), and Open in Charts names a ratio's valuation as not drawn.
  Tests: `valuation-conditions`.

## Daily Ranks

`reit-viz/docs/daily-ranks-plan.md` (§14 = as built). `#/daily-ranks`: saved groups ranked 1…N every
trading night by comparing every pair, with each stock's own reading against cash, sizes and a record.
- `server/dailyRanks/`: tables `daily_rank_setups/_runs/_state` in viz's SQLite, the schedule (23:05 UTC on
  trading days, 10:00 UTC for foreign names and misses), `/api/daily-ranks`. `worker.ts` runs the client's own code
  (`lib/dailyRankRun.ts`) against this server; it is a build entry in `script/build.ts`.
- The scoring is Pair Rank's kernel (`scorePairsAtDates`). `lib/dailyRank.ts` = one day's list and
  `setupHash`: changing the group, judging, "within" or averaging starts a new history, and so does raising
  `DAILY_RECIPE` (how a list is computed: 2 since Pair Rank moved onto the engine). Sizing settings (`spec.sizes`)
  don't. A list made live is never replaced by a rebuilt one. The worker makes no list without the engine.
- Other pages read a list's newest places from `/api/daily-ranks/places` (`lib/dailyPlaces.ts`): the Book's
  "Daily rank" column, and Weekly Ranks › Vs models, which joins lists to the model readings by date on the
  page (`withDaily`): never saved with them, never in the consensus, never a list from a later day.
- Pure parts: `lib/dailySizing.ts` (ranks → sizes), `lib/dailyRankRecord.ts` (does it work). None of the
  eight ways of judging has been shown to predict returns, and the page says so: keep it saying so.
- Tests: `npx tsx --tsconfig tsconfig.json --test scripts/daily-ranks.test.ts`. The server is off by default
  outside production; `DAILY_RANKS_NIGHTLY=1` turns the schedule on.

## Signal Performance and Direction Ranks

`reit-viz/docs/signal-performance-and-direction-ranks-plan.md` (§12 = as built).
- **A signal** is a timeframe, a condition and one side ("1D RSI(14) under 30"). The alert checker writes the side that fired
  to `signal_fires` (migration 023), which outlives the alert, the trigger log and the Inbox. A migration that renames a
  ticker has to rename it there too. Splitting and default reads: `stockalert/alert/signals.go`; a new two-sided indicator
  goes in its table (a test fails otherwise).
- `PriceService.GetSignalFires` scores every fire from the next open against the same country and sector, and replays today's
  signals over past prices. It also sends each stock's usual lead over that group on an ordinary day, which is taken off before
  judging (`beyondUsual`): watched names beat their group anyway, so without it every signal read up looks good (§12.5). viz's server makes the tables (`server/stockAlerts/signals/`), the numbers and the **one verdict
  rule** are in `shared/signalStats.ts`: fixed before any result was seen, on the whole record. Don't tune it to make
  something pass. Which way each signal is read is saved in `data/signal-reads.json` (gitignored).
- **Direction Ranks** (`#/stock-alerts/direction`, `viz/direction/`): every stock and pair of a group on 1H, 1D and 1W.
  Scoring = Pair Rank's `scoreSeries` with look-backs in each chart's own bars (`client/src/lib/directionRank.ts`; changing
  `DIRECTION_SPECS` means raising `DIRECTION_RECIPE`). `server/directionRanks/` runs it 10 minutes after each hourly candle
  and at 7:20 PM New York in a worker (a build entry in `script/build.ts`), tables `direction_groups` and `direction_runs`. Off outside
  production; `DIRECTION_RANKS_HOURLY=1` turns it on. The page's charts use the job's own loader (`lib/directionLoad.ts`),
  so their scores are the list's. `/api/intraday/:ticker?freshFrom=<ms>` asks for bars fetched since then.
- No direction has been shown to predict returns, and the page says so: keep it saying so. Daily Ranks is how much to own,
  Direction Ranks is which way it points now.
- Tests: `npx tsx --tsconfig tsconfig.json --test scripts/signals.test.ts` and `scripts/direction-ranks.test.ts`.

## One indicator library

`reit-viz/docs/one-indicator-library-plan.md`. The alert engine (`stockalert/indicator`, `stockalert/expr`) is also built
as WebAssembly for viz, so that Charts, the research pages and viz's server jobs compute every indicator with it, not
with copies. Step 2 (the bridge) is done, step 3 part 1 puts Charts' plain-line indicators on it, part 2 batch A
SuperTrend, SAR, Aroon, Ichimoku, TTM Squeeze, the percentile bands and the MiniChart's OBV and VWAP, batch B TD
Sequential and Combo, MACD S/R (levels, oscillator, higher timeframes) and MA Slope, and batch C both HARSIs, Indicator
Response (with its past legs) and the Trend Template: every indicator Charts draws but HARSI MTF's deciles (research).
Part 3 computes the Alert indicator in the browser (3a) and makes the 39 indicators only the engine had Charts' own (3b). Step 4
part 1 puts the research pages on the door; part 2 moves the research-only indicators into Go: batch A, and batch B,
Similar Setups' features (below); part 3 puts Pair Rank and the ranks built on it on the engine (R1).
- `stockalert/apps/engine_wasm` is the module: `engine.go` is portable and tested natively, `engine_js.go` is the
  browser's door.
- `reit-viz/scripts/build-engine.mjs` builds `client/src/lib/engine/engine.wasm` and copies Go's `wasm_exec.js` (both
  gitignored). npm's `predev` and `prebuild` run it, and CI sets up Go for it. Without Go it warns and keeps an earlier
  build.
- `client/src/lib/engine` offers `engineSeries(expr, bars | closes)`, `engineLine`, and `engineBatch` /
  `engineBatchCloses`. A batch is sent in parts of `BATCH_VALUES`; with `onError`, a series the engine can't compute is
  NaN. Start the engine once per thread: `engineReady()` (`./browser`) in the browser and workers, `engineReadyNode()`
  (`server/engine.ts`) in Node. Its heap is capped at 40 MB a thread.
- `engineSeries` writes the expression and bars into the engine's own memory and calls `vizSeriesIO` (`go:wasmexport`
  in `engine_js.go`; `vizIO` gives the buffer). No `js.Value` per call: a short series costs about 6 µs, not 23. Only a
  call that fits in the 512 KB the engine keeps (`ioKeep`, made when it starts: about 10,000 bars with candles) goes that
  way; a bigger one, and a build without those exports, goes through `vizEngineSeries`. Node looks for `ENGINE_WASM`,
  then `dist/engine.wasm`, then the client's: a stale `dist/` copy is what a local script measures unless
  `ENGINE_WASM` is set.
- CI and prod build the engine with `go.work`'s Go (1.24.0), whose heap grows differently from a newer local Go:
  measure memory and speed on that build (`GOTOOLCHAIN=go1.24.0 node scripts/build-engine.mjs`). `engine.test`'s
  64 MB check passed locally on go1.26 and failed in the deploy on go1.24.0 (2026-12-18).
- A frozen price has no reading in the engine (E1, `stockalert/indicator/frozen.go`; live in alerts since 2026-12-17).
  Charts leaves a gap there for what it draws with the engine; the rest (step 3 part 2) still holds a value.
- **Charts on the engine** (step 3): `client/src/lib/engine/charts.ts` is Charts' door.
  - It has the same function names and shapes as Charts' old TypeScript (`indicators.ts`, `quantIndicators.ts`,
    `candleIndicators.ts`, `maEngine.ts`, `harsi.ts`, `harsiAlert.ts`, `trendTemplate.ts`; Indicator Response's are
    `responseAnalogLine` and `responseAnalogDetailOnBars`), and nothing behind them but the engine (step 8 part 1,
    2026-12-21): those modules keep only types, settings and labels. A thread where the engine isn't on
    (`engineOnInThread` sets `chartsEngine(true)`) gets no line, and Pair Rank's `kernelLines` refuses.
  - The browser's main thread turns it on in `main.tsx` → `chartsBoot.ts`. The first render waits until it has started
    or failed (at most 4 s, on a slow network; 0.5 s before step 8, when the TypeScript stood in). A chart drawn before
    redraws through `chartsRev.ts`'s `useChartsEngineRev`, and the page computes again (`recomputeOpenPage`,
    `lib/dataRefresh.ts`). A page where it failed shows `EngineOffBanner` (the reason, and Reload).
  - `responseAnalog.ts` keeps `responseAnalogDetailAt` for the legs panel (the reversal, median and ratio the engine's
    records lack); `engine-charts` holds its legs to the engine's.
  - **Charts' own tools** (step 8 part 2, in batches) draw from the engine through the door too. Batch A:
    - Kalman Trend: `kalman_trend_lines`, the four `kalman_trend*` lines from one pass of the filter;
    - Change Points: `cusum_mean` / `cusum_vol`;
    - Heikin-Ashi's candles: record function `ha_candles`, which `ha_color` reads;
    - the own-history decile rank: `own_deciles`, for HARSI MTF, the HARSI deciles study, its nightly alert and the
      Universal Screener's signal (`harsiDeciles` re-exports the door's `ownHistoryDeciles`).

    `adaptiveModels` keeps their types, the pairs backtest's Kalman hedge and the HMM. Batch B:
    - Fibonacci: `fib_levels`, each marked bar's swing, ten levels and the nearest (`fibLevels` / `fibLevelsAt`), which
      Charts, MiniChart, the band indicators, the Fib screener and Level Proximity Rank read;
    - Bases: `bases`, the bases and the walk's events (`computeBases`; `computeBasesMtf` in `lib/bases` walks with it);
    - Major Levels: `major_levels`, each marked bar's levels with their turns and sources (`majorSeries`,
      `majorLevelsAt` / `majorReadsAt`, one call for many bars). It reads the bars' days, the sixth column the engine's
      memory takes.

    A record function read at chosen bars takes them as its `extra` column of marks (`recordAt`: not 0, or the last bar
    without marks). The base walk jumps past windows too short to be tight enough, held bit for bit to the first walk
    (`walkBasesRef`). `fibAnalysis`, `bases` and `majorLevels` keep their types, settings, labels, the touches and the
    reading on several bar sizes. Batch C:
    - Fractal Trendlines: `auto_trendline_events`, every pivot (with the bar it is known at) and cross of the walk
      `auto_trendline_*` read (`computeFractalTrendlines`, `fractalLineSeries`, and `computeFractalCrosses`, which the
      Auto-Trendline backtest and its nightly alert read);
    - Trendlines v2: `trendlines_v2_lines`, its pivots, breaks and the lines it draws on the last bar, from the walk
      `trendlines_v2_*` read, which takes Charts' Lines per side and tolerance (`max_lines`, `tol`)
      (`computeTvTrendlines`: Charts' Trendlines in `trendlines.ts`, Absolute Direction, Key Technicals).

    `fractalTrendlines` keeps the types and its weeks and months, `tvTrendlines` the settings, types and
    `tvLineValueAt`.
  - **Research (step 4 part 1):** research code computes every indicator through the door too, never with a copy of
    its own or Charts' TypeScript.
    - A research worker wraps its handler in `onEngine(...)` (`lib/engine/worker.ts`): the engine starts there once,
      before the first job.
    - A server job that reaches the door calls `engineOnNode()` (`server/engine.ts`) first: screen alerts, Setups' log,
      Vs models, and Chart says (its worker and its on-demand reading). The server's own thread starts it at boot
      (`server/index.ts`), and a route that reads an indicator there awaits it (the pairs screen's MA state, Signal
      Performance's direction). `engine-research` lists every server module whose imports reach the door
      (`SERVER_PATHS`): list a new one with where its thread turns the engine on.
    - Pair Rank (part 3, R1): its RSI, MACD and moving-average judges say what they read (`reads`) and score from the
      engine's lines (`scoreWith`); `kernelLines` (the door) reads one indicator for many series in one engine call
      (`vizBatchIO`), once per reading for each run of 128 pairs, and once per series for every walk-forward date (the
      lines are causal). The judge builder's indicators (`indicatorCompute.ts`) are the door's. Daily and Direction
      Ranks' workers make no list without the engine. Its statistics are `pairRankStats.ts` (re-exported), so the
      threads that only aggregate don't load the engine. `judgeHash` keys users' saved overrides: never change it.
      Its breakout judge reads the engine's Aroon and its trend gate the efficiency ratio (step 8 part 3), the scans
      they replaced to the bit, so the recipes stayed (`engine-research` holds them to those scans).
    - What stays the page's own: arithmetic on a reading (a rescale, a centring, a shift), and statistics with their
      own definitions (population-σ z-scores, correlations, trailing percentiles, returns).
    - The door reads a series as Charts does, both ways: an MA averages the values a series has (an RSI's warm-up and
      E1's holes are left out), a series is read from its first value, and an MA longer than the series has no reading
      (the engine isn't asked).
    - `scripts/engine-research.test.ts` fails on any of these: an import of Charts' TypeScript (a static one, or one
      loaded on demand with `import()`), or a worker or job that reaches the door without turning the engine on. Each
      exception there says why.
  - **No indicator maths outside the door** (step 8 part 3): `scripts/one-library.test.ts` fails on a file of the
    client, the server or shared code that does an indicator's arithmetic itself (RSI's, an EMA's factor, a true range,
    Heikin-Ashi's close, a path of moves, a running or trailing window's sum, high or low). A statistic with its own
    definition is listed there with what it computes. A window's high or low of any series is the door's
    `highestSeries` / `lowestSeries` (the engine's `highest` / `lowest`; `partial` reads the bars so far). Its list
    test fails on a Charts indicator in the list that isn't an engine call, but HMM Regimes, S/R Levels and Chart
    Patterns (gaps plan K1, the only TypeScript drawings left).
  - **Research-only indicators (step 4 part 2):** what only research computed is in Go too, as record functions (one
    row a bar, several lines of one computation; `stockalert/indicator/research.go`), and the door gives them under
    their TypeScript's names and shapes, each line made when first read. Batch A: `tvaCompute` (`tva`), `harsiCompute`'s
    price candles (`harsi_charts`, which gives the RSI, %K, %D and candles in one call, the registry's lines to the
    bit), `harsiLiveRsi` (the deciles' live week, `harsi_charts_rsi_live`), `harsiCandleColors` (`line_ha_colors`),
    `computeMaSlopeSeries` (`ma_slope_series`) and `gradeTrendTemplate` (`trend_template_parts`). `engine-research`
    holds each to its stored numbers on the fixture's series (written while the TypeScript agreed but for E1).
    - Batch B: Similar Setups' 95 features (`computeFeatures`, read by Similar Setups, the Setups Screener and its
      nightly screen alerts) are one `setup_features(keys='…', has_open=…)` call, a column a feature, with the
      benchmark's closes as `extra` (`stockalert/indicator/setup_features.go`). Each indicator a feature reads is the
      registry's, E1 included. What the page defined its own way (returns, realised volatility, the log-price
      regression, its Hurst, TSI, z-scores, beta and correlation with the benchmark, its HARSI and TVA) is written in Go
      as the page wrote it. `engine-research` lists what differs:
      - FRAMA is the engine's: the page's copy measured its second half-window wrongly;
      - KAMA, T3, MACD, ADX, the DIs and %K are seeded as TA-Lib seeds them;
      - next to a frozen price (E1), each with why.
    - MFI keeps the page's 100 where a window has no money flow. Bollinger's width is 0 and its %B has no reading on a
      frozen window.
    - `engineRecords` goes through the engine's memory (`vizRecordsIO`) as `engineSeries` does, and `Engine.Records`
      keeps its parses. A caller that knows how many values a bar its rows hold says so (`perBar`): rows wider than the
      8 a bar the memory path leaves room for were computed twice, once to find they didn't fit.
    - A go-talib panic in a record function (bars too few for a period) is an error (`indicator.Records`): in the
      browser it stopped the engine.
    - MA Slope's HMA, LSMA and SLSMA are the price where their whole window is one price (E1: an average of a frozen
      price is the price): their running sums' last digits otherwise turned a frozen price into turns.
    - The first Heikin-Ashi candle drawn on a line is a tie (its open and close are both the first two values'
      midpoint), on both sides: its colour came from rounding.
  - ChartPane, MiniChart, `indicatorRegistry.ts` and `bandIndicators.ts` import from it; a source test fails on the old
    imports.
  - Tests: `engine-charts` runs the calls of `scripts/charts-engine-cases.ts` on the fixture's series and holds each to
    its stored numbers (`scripts/door-golden.ts`, `scripts/fixtures/*.golden.json`, written in step 8 while the
    TypeScript still agreed but for warm-ups, E1 and listed differences). A number moved past 1e-9 of its line's scale
    fails; after a change made on purpose, rewrite them with `GOLDEN_WRITE=1` and say why in the PR.
- The engine's window statistics are made for WebAssembly's costs (`stockalert/indicator/window.go`): sorted windows,
  sliding highs and lows (`highest` and `lowest` too), sums unrolled in their old order. `window_test.go` holds them to the old functions
  bit for bit, a zero's sign aside. A new rolling function should use them: Charts' bar is no indicator more than
  1 ms slower than its TypeScript on 2,500 bars (G1).
- Batch A's functions in Go are `charts_draw.go` (`aroon_up` / `aroon_down`, `sar_trend`, `anchored_vwap`); the door
  gives SuperTrend's and SAR's points their side from the engine's trend function. Supertrend has no reading before its
  first ATR (its warm-up read TA-Lib's 0 ATR).
- **Records** (batch B): a drawing with more than a value a bar comes from `engineRecords(expr, bars, extra?)` →
  `{ width, rows }` (Go `indicator.Records`, `indicator/records.go`; JS `vizEngineRecords`). The first is
  `macd_sr_levels`: MACD S/R's book, one row per level (price, side, anchor, created, end, why it ended), with the
  higher timeframe's period per bar as `extra`. Record functions aren't in the registry, so no alert reads them: a row
  names later bars. MACD S/R's `break_rule` ('wick', the default, or 'close') is Charts' "Removed by". The second is
  `ind_response_legs` (batch C): Indicator Response's past legs at one bar (`at=`), the leg in progress then each analog,
  from `ResponseAnalogDetailAt`, which price_service's Response Legs reads too. A nested input in a records call is
  computed as the series path computes it (`Engine.Records`).
- Batch C in Go: Charts' HARSI's RSI setting is `rsi_type` ('wilder' or 'simple'), its %K and %D are `harsi_charts_k` /
  `harsi_charts_d` (`harsi_charts.go`); the alert version's candle is `harsi_open`, `harsi_high`, `harsi_low` beside
  `harsi_close` (no reading in the RSI's warm-up). "HARSI (alert version)" draws from the bars `harsiAlertStarts`
  (`lib/harsiAlert.ts`) names.
- A tie on cent prices (SAR touched by a low, a close at %R's window low) goes TA-Lib's way, the engine's; the parity
  fixture's cent-priced set (`tickSeries`) is there for ties.
- **The engine's own indicators** (part 3b): the 39 the engine had and Charts didn't (MFI, VIDYA, Fisher, Klinger,
  Trend Magic, the trendlines…) are Charts indicators, made by `client/src/lib/engineIndicators.ts` from their list
  entries' `draw` and `panel` (labels, limits, line names, levels). There is no TypeScript for them: each line is the
  engine call for the instance's settings, drawn through the Alert indicator's store, and what the bars lack is
  refused with the engine's reason under the panel row (`EngineIndicatorNote`). A new engine function becomes one by
  giving its entry a `panel`. Pair Rank's worker and Daily and Direction Ranks' server workers start the engine
  (part 3); the build copies `engine.wasm` to `dist/`, where `engineReadyNode` finds it. Where the
  engine isn't on they wait for the server like the Alert indicator, so every chart that draws registry indicators puts
  `useAlertStoreRev(...)` (`lib/indicatorInstances.ts`) in its drawing effect's dependencies (`engine-indicators` fails
  on one that doesn't).
- Tests: `npx tsx --tsconfig tsconfig.json --test scripts/engine.test.ts`, which holds the WebAssembly build to the parity
  fixture, `scripts/engine-charts.test.ts`, `scripts/engine-indicators.test.ts` (the engine's own indicators),
  `scripts/engine-research.test.ts` (the research pages) and `scripts/one-library.test.ts` (no indicator maths outside
  the door). A script or test that computes an indicator starts the
  engine first (`engineOnNode()`), or gets nothing.
- Check on prod: `verify-prod.yml what=onesource` (Charts' readings against the alerts'). `what=indicators`, Charts'
  TypeScript against the engine on prod's bars, was retired with the TypeScript (step 8 part 1).

## Local

- `stockalert/.env` (gitignored) sets `COMPOSE_PROJECT_NAME=stock-market-alert-app`,
  so `docker compose` run in `stockalert/` reuses the existing local containers
  and volumes.
- The local alert worker posts to **real Discord**. Don't trigger evaluations,
  scheduler starts or Discord test sends locally.
- Viz's verify server (`npx vite --config vite.verify.config.mts` in
  `reit-viz/`, port 5210) serves the client from source and answers `/api/sa/`
  from source against the local alert stack's Envoy; the rest of `/api` goes
  to the local viz container on 5001.
- Don't start the built viz server (`node dist/index.cjs`) with `reit-viz/` as
  its working directory: on boot it moves the tracked `data/*.json` into
  `data/modes/<vendor>/` (`server/dataMode.ts`, data under `process.cwd()`).
  To smoke-test a build, run it from a scratch folder.
