# Valuation alerts, and one list for portfolios and baskets

Asked 2026-12-24: "build a plan to implement both of those changes - the alerts on valuation conditions and also one
shared list for portfolios and baskets". This is the plan only: nothing in it is built yet.

## 0. In short

- **Part V, valuation conditions.** An alert, a scan or Add Alert can read a workbook name's valuations, for example
  "P/FFO FY1 below 12", or "its dividend yield is 2 standard deviations above its own 3-year average".
  - For each workbook name, viz sends the alert database the per-share figure each multiple divides the price by.
  - The engine divides its own close by it. So the alert's number is the one Charts shows, on every day.
  - Today's value moves with today's close even before viz's evening run.
- **Part L, one list.** viz's saved lists (today's baskets) become the only list of names. Each also holds what a
  portfolio holds: pairs, a Discord webhook, and on/off.
  - The alert database keeps a copy, written by viz. The worker, the Inbox, Breadth and Direction Ranks read that copy
    as they read portfolios now.
  - Today's portfolios are imported once, keeping their ids. Lists that look the same are shown side by side for you to
    merge or keep.
- **First, before either part:**
  - a nightly backup of the alert database: no file or workflow in the repo backs it up today;
  - the Portfolios page stops receiving every portfolio's Discord webhook in the browser.

## 1. What there is today (read from the code, 2026-12-24)

### Valuations

- **Where they live.** viz keeps every series in each name's ticker file, on the mode's date axis.
  - `scripts/fixtures/valuation-metric-names.json` lists them with their kinds:
    - 24 price ÷ earnings: P/FFO, P/AFFO and P/E in FY0, FY1, FY2 and LTM; P / EPRA; P / Reported; PEG.
    - 19 price ÷ other: P / NAV, P/B, P/S, P/FCF, P/TBV.
    - 17 yields: dividend yield variants, FFO and AFFO yield, FCF/P.
    - 16 EV series.
    - The rest are carried fundamentals.
  - The two data modes spell some differently: "P/FFO (FY1)" beside "P/FFO FY2".
- **Which move with the close.** `shared/valuationRules.ts` (`classifyPriceSeries`) says.
  - On a new day a multiple is `v0 × c / c0` and a yield `v0 × c0 / c` (`server/priceTail.ts`). That is close ÷ the
    held estimate, because the vendor's multiples are close ÷ estimate.
  - The rebuild on FMP's bars (`rebuildOnStore`) multiplies by the close's change, and by the level for the five names
    with a step.
  - EV series are empty after the workbook's day. You decided this on 2026-12-08: there is no share count.
- **Q4 reports.** From a name's Q4 report day, FY1 takes FY2's series until the next upload (`server/fyRollDay.ts`,
  `tailAcrossRoll`).
- **When the price update runs:** 3 minutes after start, at 22:15 and 06:30 UTC, 45 s after any data write, and on
  demand. The US daily alert run is at 21:40 UTC, before it.
- **Which names.** Only the 72 workbook names have valuation histories.
  - The Global Universe files have one snapshot column (P/E FY2) and no history.
  - Neither app reads FMP's ratios.
- **The engine reads prices only.** A function gets the bars (`indicator.OHLCV`) and its settings. No function in the
  alert path reads any other per-name series.
  - The statistics that take any series through `input=` are `zscore`, `robust_zscore`, `percent_rank`, `percentile`,
    `highest`, `lowest`, `change`, `roc`, `sma` and `minmax_norm`.
- **Readings.** A triggered alert's readings (`expr.ExplainCondition`) carry values, but no date.
- **viz → alert database.** viz writes there twice today, both server to server: `PostScreenResult` (nightly screens)
  and `KeepDailyBars`. Migrations run to 031.

### Lists

- **Portfolios** are in the alert database:
  - `portfolios`: an id of 8 hex characters, name, webhook, enabled;
  - `portfolio_stocks`: holdings, any string, checked against nothing;
  - `portfolio_pairs`: two holdings, stored sorted, so the leg order is lost.

  No migration creates the first two; they are only in `schema.sql`. An alert doesn't belong to a portfolio: the only
  link is the alert's first ticker being a holding.
- **What reads portfolios:**
  - **Discord fan-out:** enabled portfolios with a webhook, holdings only, cached 5 minutes.
  - **Inbox `portfolio` rules:** holdings only.
  - **Breadth:** its portfolio groups.
  - **Direction Ranks:** `portfolio:<id>` groups, holdings and both legs of each pair.
  - **The Scanner:** a portfolio filter and a "Portfolio pairs" source. A nightly scan alert reads its portfolio again
    each night.
  - **Add Alert:** a portfolio filter, and "create for every holding".
  - **The Alerts list, Delete and Audit:** a ticker filter.

  Deleting a ticker removes it from holdings, but not from pairs.
- **Webhooks reach the browser.** `listPortfolios` sends every portfolio's webhook there.
- **Baskets** are viz's, in `/state/data/baskets.json` (`GET` and `POST /api/baskets`).
  - Each is `{id (a UUID), name, tickers (viz's spellings), weighting, rebalance, customWeights, volLookback,
    dataMode}`.
  - 98 client files read them.
  - Auto baskets (classification, country, exchange, tag values) are built in the browser and never saved.
- **The Long/Short Book** is the pref `reit-viz:book`: longs and shorts, each with a size, a note and the day added.
  The Book page, Daily Ranks, Weekly Ranks, Breadth, Direction Ranks and the Scanner's universe read it.
- **The Universe picker** offers the Book, baskets and auto baskets, never portfolios. Direction Ranks adds those itself.
- **Spellings.**
  - viz → alert symbol is one rule: `alertSymbolFor` (`vizActions/breadth-symbols.ts`). A name with no listing is left
    out, and the count is shown.
  - Alert → viz is `toChartSymbol`, which gives Charts' spelling, not a workbook ticker.
- **Backups.**
  - Every deploy backs up viz's `data.db` and `data/`: baskets, tags and the Book are in it.
  - Nothing in the repo backs up the alert database, apart from a hand-run dump of its price tables. Alerts,
    portfolios, Inbox channels and rules, Discord settings and the signal record have no copy.

## 2. Decisions (the recommended one first; yours to change)

- **V-A. What viz sends.**
  - **A1:** for each name and series, the figure the close is divided by on each day: `k = close ÷ multiple`, or
    `k = yield × close` for a yield. It comes from viz's own series and the store's closes. The engine computes close ÷ k
    (k ÷ close for a yield) on its own bars.
  - **A2:** the multiples themselves, with the engine scaling the last one by the close.
  - **Recommended: A1.** The value then moves with the alert's own close on every bar, weekly and hourly too, and equals
    viz's on every day viz has sent, by construction.
- **V-B. Names.**
  - **B1:** the 72 workbook names.
  - **B2:** also the Global Universe's P/E FY2 snapshot. That gives a level only: no history, so no z-scores.
  - **Recommended: B1.** It follows your 2026-12-08 decision that the Global Universe keeps the export's values.
- **V-C. Series.**
  - **C1:** every series `classifyPriceSeries` says moves with the close: price ÷ earnings, price ÷ other, yields and
    PEG. Each gets one key that covers both modes' spellings.
  - EV series stay out: by your 2026-12-08 decision they don't move between uploads.
- **L-A. Which side owns the list.**
  - **A1:** viz owns it, and the alert database keeps a copy written by viz.
  - **A2:** the alert database owns it, and viz reads it.
  - **Recommended: A1.**
    - viz is the only place either list is edited.
    - viz's state is backed up on every deploy.
    - 98 files already read the basket store.
    - What portfolios lack (weights, sides, sizes, notes) is viz's.
    - The worker still never asks viz: it reads the copy.
- **L-B. What reaches the alert side.**
  - **B1:** every saved list, and the Book as three lists (all, longs, shorts).
  - **B2:** only lists you mark "use in alerts".
  - **Recommended: B1.** A list without a webhook routes nowhere, so the copy changes no delivery by itself.
- **L-C. A nightly scan alert on a list.**
  - **C1:** it scans the list as it is that night, as one on a portfolio does now.
  - **C2:** it scans the list as it was when saved, as one on a basket does now.
- **L-D. Lists that look the same.** After the import they are shown side by side for you to merge or keep. They are
  never merged automatically.

## 3. Part V: valuation conditions

### V1. The engine reads a valuation (Go; nothing in viz uses it yet)

**As built (PR #161, 2026-12-24).** Where it differs from the plan below:
- Two tables, not one: `valuation_days` (a name's days, `estimates_as_of`, `sent_through`, `digest`) and
  `valuation_inputs` (a row per key, `k` aligned to the name's days; deleted with its name).
- A negative k is a reading: a loss-making name's P/E, a PEG on falling growth. A yield's k of 0 reads 0.
  A multiple's k of 0 has no reading.
- Weekly and monthly bars take the latest day sent up to their period's end, capped at `sent_through`.
- Hourly alerts are refused: "valuations are daily: use a daily, weekly or monthly alert".
- `GetValuationSeries` reads the whole history. Past the hold it answers with NaN and the reason.
- Signal Performance's replay loads valuations since 2026-12-25 (after V4): it and condition history load through
  one function (`historyContext`, `apps/grpc/price_service/condition_history.go`), so a valuation signal, on a name
  or a ratio, is run back over past prices as "How did this do before?" runs it (`TestSignalFiresIntegration`). The
  signal backfill needs nothing: it named triggers from before migration 023 once, and no valuation alert is that
  old. The Inbox stores the note in each condition's values text ("… (estimates as of D)"), which the card, the
  phone's pushes and the connector's `alert_inbox` show; its structured readings carry numbers only, and nothing
  shows those as text.

- **Storage.** Table `valuation_inputs` (migration 032, and `schema.sql`), with primary key (ticker, key).
  - Columns: `ticker` (the alert symbol), `key`, `kind` (`per_close` or `over_close`), `days date[]`, `k float8[]`,
    `estimates_as_of`, `sent_through`, `digest`, `updated_at`.
- **RPCs.**
  - `PriceService.PutValuationInputs` replaces a name's rows in one transaction, and drops keys no longer sent.
  - `GetValuationInputs` serves checks.
  - `GetValuationSeries` gives the engine's values on the store's bars, for V2's check.
- **Inputs on the bars.** `indicator.OHLCV` gets named inputs aligned to its bars. A bar takes the k of:
  - its own day, on daily bars;
  - its period's last day, on weekly and monthly bars, by the period rule;
  - its session day, on hourly bars.

  A day after `sent_through` keeps the last k for at most 5 sessions, which covers viz's 22:15 and 06:30 runs across a
  weekend or holiday. After that it has no reading.
- **The function.** `valuation(key='p_ffo_fy1')` (`indicator/valuation.go`) gives close ÷ k, or k ÷ close for a yield.
  - Where k is missing there is no reading.
  - An alert that can't be read is refused with the reason: "no valuations: not a workbook name", "no P/FFO FY1 for this
    name", or "valuations not sent since DATE". It is recorded as no data, never as false.
  - A frozen price has no reading (E1), as for every function.
- **Loading.** `expr` says which keys a condition reads. The checker's `PreWarmCache`, the Scanner's loader and condition
  history load those inputs once per run, beside the bars.
- **Ratio alerts** are refused for now ("a ratio has no valuation"; see V4). Since V4 a ratio reads leg A's ÷ leg B's;
  "a ratio has no valuation" is left only where nothing loaded the legs' figures (Signal Performance's replay).
- **Readings.** `expr.Reading` gets an optional note, "estimates as of DATE". Discord, the Inbox card and the trigger log
  show it.
- **Lists the engine keeps.**
  - The indicator list gets an entry, `valuation`, with a new status `data`: a workbook series that the engine computes
    from what viz sends, its numbers held to viz's by V2's check.
  - Its start is its own bar, plus whatever a statistic over it needs.
  - Its side rule in `signals.go`: a higher multiple is dearer, a higher yield is cheaper.
  - The `ui_conditions.json` fixture names carry inputs, so `TestUIConditionsEvaluateAndFire` fires valuation conditions.
  - It must pass every test a new function meets: the catalog, start, warm-up, frozen-price and side-rule tests.
- **Tests:**
  - `indicator/valuation_test.go`: alignment on days, weeks, months and hours; the 5-session hold; a missing key; both
    kinds.
  - `TestValuationIsVizsSeries`: k worked out from a fixture multiple series gives it back to 1e-12.
  - The PR check replays the migration on a throwaway Postgres.

### V2. viz sends them

**As built (2026-12-24).**
- `server/valuationInputs.ts` holds the pure parts and `server/valuationInputsJob.ts` the schedule and routes.
- It runs 5 minutes after start, then whenever `dates.json`, the price update's run or the workbook check moved
  (checked every 5 minutes).
- k comes from the copy of the store's raw closes, the bars the engine reads.
- A name the alert app refuses isn't marked sent: it goes again on the next change.
- Logs print counts and reasons, never names.
- Routes: `GET /api/valuation-inputs`, `POST /api/valuation-inputs/run`, `GET /api/valuation-inputs/check`.

- **When and what.** `server/valuationInputs.ts` runs after each price update (22:15, 06:30, after an upload or a
  decision) and at start. For each workbook name with an alert symbol (`price-extension.json`'s `symbol`), for each
  series C1 lists, it works out k on every day there is both a value and a store close.
- **Keys.** `shared/valuationKeys.ts` gives one key per series, covering both modes' spellings. A test fails on a C1
  series without a key.
- **Sending.**
  - Only names whose digest changed are sent.
  - A failed send is retried until the alert app has it, as nightly screens are.
  - It sends the data mode production runs.
- **Status.** `GET /api/valuation-inputs` gives counts and the last send.
- **Check.** `verify-prod what=valuation action=alerts` (`scripts/valuation-alerts-check.mjs`), counts only:
  - for every name and key, the engine's value equals viz's series on every day viz has (relative 1e-9);
  - after the US close and before 22:15, today's value equals what viz shows once its run is done.

### V3. Add Alert, the Scanner and the pages

**As built (2026-12-24).** Where it differs from the plan below:
- **What a name offers:** `vizActions/valuation-actions.ts` (`getValuationKeys(symbol)`, `getWorkbookValuations()`),
  pure part `vizActions/valuation-keys.ts`. A workbook name is found by the copy of the store's symbol for its ticker
  (`workbookStoreSymbols`, the rule V2 sends by), not `price-extension.json`; the first ticker (sorted) of a shared
  listing answers, as V2 sends it. It offers the keys whose series hold a value, named as viz names them. A name V2
  hasn't sent yet keeps its keys, with a note that an alert reads no data until it has.
- **The forms** (`types.ts` `valuationExpression`, 12 signals in `conditionCatalog.ts`), with `V` = `valuation(key='K')`:
  `V[-1] > X` / `< X`; crossing `(V[-1] > X) and (V[-2] <= X)` and the other way; `V[-1] > sma(period=N, input=V)[-1]`
  (N = 200); `zscore(input=V, lookback=L)[-1] > 2` (< −2); `percent_rank(input=V, timeperiod=L)[-1] > 80` (< 20);
  `roc(input=V, timeperiod=N)[-1] > 10` (< −10, N = 20). L is 1, 3 or 5 years in the alert's own bars: 252, 756, 1260
  on daily, 52 a year weekly, 12 monthly. `ui_conditions_test.go` runs every form on bars with valuation inputs.
- **The builder** (`viz/valuation/`): the series picker defaults to P/FFO (FY1) where the name has it. Nothing is added
  without a series, or on hourly (a timeframe group's own timeframe counts), or for a ratio (until V4). The z-score
  switch is off for the category.
- **The Scanner** offers every key a workbook name holds. RunScan's `checked` / `unchecked` now reach the page: a note
  says how many names couldn't be checked and lists them with the engine's reason (`viz/scan-unchecked.tsx`). For a
  valuation scan, "Create alerts…" and the nightly scan alert leave those names out (`withoutUnchecked`).
- **Open in Charts** opens the workbook ticker with each series as a metric pane under the price; a statistic over the
  valuation (its z-score, average…) is named as not drawn. The Alert indicator refuses `valuation(` with
  "drawn as the metric on Charts…", and never asks the server. The scan view keeps the engine's line (it is read on
  the scan's bars, which carry the inputs) and says Charts draws it as the metric.
- **Messages:** unchanged from V1 ("estimates as of D").
- **Signal Performance:** nothing to do: fires are in `signal_fires` like any other.
- **Checker:** a viz-only block (Add Alert on a workbook name and on one outside it, the Scanner on seven workbook
  names and one outside). Tests: `valuation-conditions`, and cases in `scan-alerts`, `test-alert-adapters`,
  `stock-alerts-crosslinks`, `alert-indicator` and `scan-presets`.

- **Add Alert** gets a "Valuation" category, offered for a workbook name. For any other name it shows a note: "valuations
  are the workbook's 72 names".
  - The metric picker lists the keys the name has.
  - Each form is a comparison, never a bare value:
    - the value against a number, or crossing it;
    - the value against its own average over N days;
    - its z-score in its own history (1, 3 or 5 years);
    - its percentile in its own history;
    - its % change over N days.
  - Defaults go in `addDefaults.ts`, and the fixture is written again.
- **The Scanner** gets the same category.
  - A name without valuations is listed with the reason, and never counts as a pass or a fail.
  - Scan → alerts sends the scan's exact strings, as it does now.
- **Messages** show the value and "estimates as of D", the workbook's day (from `valuationAsOf`).
- **Open in Charts** opens Charts' own metric for the workbook ticker (`HandoffSeries` kind `metric`). The ticker is
  mapped back from the alert symbol through `price-extension.json`.
  - The Alert indicator and the scan view draw `valuation` as that metric, not as an engine line: Charts has the series.
- **Signal Performance** reads a valuation signal like any other: its fires are in `signal_fires`.
- **The checker:**
  - Add Alert's valuation row saves (the save is blocked) with the expected string;
  - the Scanner runs on the workbook with one valuation condition.
- **Tests:** `indicator-catalog`, `ui-conditions`, the Scanner's adapters, `stock-alerts-crosslinks`.

### V4. Pairs (after V3, optional)

**As built (2026-12-25).** Where it differs from the plan below:
- **What a ratio reads:** leg A's valuation ÷ leg B's, each on its own close and its own k, on the ratio's bars (the
  days both legs have, as `RatioOHLCV` joins them). It is viz's `ratioSeries` (`client/src/lib/pairValuation.ts`, the
  pair ratio of the Re-Rating pages, the walls and Pair Rank, and Charts' own ratio of a metric): no reading where A's
  is missing, or B's is missing or 0; a negative is a reading. Weekly and monthly: each leg's k is aligned on its own
  bars first (the period rule), then the legs are joined. A higher ratio of multiples is A dearer
  (`alert/signals.go`'s side rule, unchanged).
- **The engine** (`stockalert/indicator/valuation.go`, `ratio.go`): `RatioOHLCV` carries each leg's aligned figures
  and closes onto the ratio's bars (`Valuations.Legs`), and Slice / From / Between cut them with the bars. Each leg
  keeps its own hold; the ratio reads up to the earlier leg's. A leg that can't be read refuses the ratio with its
  reason, naming the leg: "second leg: no valuations: not a workbook name", "first leg: no p_nav for this name",
  "second leg: valuations not sent since D". Both legs need the key. Hourly stays refused. A ratio whose legs carry
  no figures at all (nothing loaded them) keeps "a ratio has no valuation". "Estimates as of" names both legs' days
  when they differ ("D1 (first leg), D2 (second leg)"), one day when they don't. The kind (multiple or yield) is the
  first leg's.
- **Loading:** `AlertValuationKeys` answers for a ratio alert, and the checker loads both legs (`alertTickers`); the
  no-data message names the ratio `A/B`. The Scanner's pairs mode loads every leg's figures in one query when the
  conditions read one; condition history and the scan view (`GetIndicatorSeries` with `ticker2`) load both legs
  (`readTickers`). Signal Performance's replay too, since 2026-12-25 (V1's note).
- **The Scanner's pairs mode** now answers `checked` / `unchecked` for every pair scan, a pair named by both legs
  (`ScanUnchecked.ticker2`), so a pair whose leg lacks the series is listed as not checked with the engine's reason
  and left out of "Create alerts…" and the nightly scan alert (`withoutUnchecked`). Two changes ride along: a scan
  over timeframe groups (single names too) now lists what its newest bar couldn't read, as the flat scan does (a V3
  gap: a grouped valuation scan listed nothing), and a pair scan that is cut short answers an error, not part of its
  pairs.
- **viz:** Add Alert on a ratio offers the series both legs' workbook names hold (`pairValuationOffer`, two
  `getValuationKeys`), with a note that names a leg that isn't a workbook name; a ratio group (every pair of a list)
  offers none. The Scanner's pairs mode offers the workbook's keys. Open in Charts opens the pair as its other
  conditions do and names the valuation as not drawn: Charts' pair view draws the price ratio alone and takes no
  metric panes (its `ratio` series with a `metric` draws one metric's ratio in place of the prices, which would drop
  the other conditions' indicators: not used).
- **The check:** `PriceService.GetValuationSeries` takes `ticker2`. `GET /api/valuation-inputs/check-pairs` reads a
  fixed sample of 40 workbook pairs (`pairSample`: 10 names spread through the sorted list, each against each) and
  every series both legs send, the engine's ratio against `ratioSeries` of viz's two series on every day both legs
  have (relative 1e-9), and the bars after a leg's last day against the held figures; it starts no pair after 4
  minutes. `verify-prod.yml what=valuation action=alerts` runs it after the single names' check, counts only. A day
  the ratio has no bar on (a leg's store price of 0 or less, which `RatioOHLCV` leaves out) is counted apart.
- **Tests:** `go test ./indicator` (`TestValuationOnARatio*`), `./expr` (`TestRatioValuationIsVizsPairRatio`: the
  engine's ratio against a copy of `ratioSeries` on legs with their own days, holes, losses and B at 0), `./alert`,
  `./apps/grpc/price_service` (`TestValuationSeriesOnARatio`, `TestRatioValuationInTheScanAndHistory`); viz's
  `valuation-conditions`, `valuation-inputs` and `scan-alerts`.
- **The MCP connector** (2026-12-25, after V4): `create_alerts` and `save_nightly_scan` take a valuation on pairs,
  leaving out each pair the engine couldn't check (the Scanner's pairs mode, `pairScan`), and `edit_alert` reads a
  ratio alert's tests on the pair.
- **Live (PR #179, 2026-12-25 08:55 UTC).** `what=valuation action=alerts` passes 14 of 14:
  - the single names as before (4,311,512 of 4,311,512 days);
  - 40 sampled pairs, 702 series, the engine's ratio equal to viz's on 2,126,432 of 2,126,432 days (worst relative
    4.9e-16), no day without a ratio bar, 173 s.

  The checker's V4 steps (#188) pass from their branch (180 of 180). They cover a pairs scan with a leg outside the
  workbook ("second leg: no valuations: not a workbook name", no match), and Add Alert on a ratio of two workbook
  names, whose blocked save carries both legs and the condition.

- On a ratio alert, `valuation()` is leg A's value ÷ leg B's, each on its own closes.
- The Scanner's pairs mode gets it too.
- Pairs Compare's P/FFO ratio is the check.

### Not planned

- **Valuation against a group** (the premium to peers): each run would need every member's series.
- **Names beyond the workbook:** neither app has their estimate history.

## 4. Part L: one list

### L0. Backups and the webhook (first, and small)

- **A nightly backup of the alert database.**
  - A `pg_dump` of every table but the price tables (`daily_prices`, `weekly_prices`, `monthly_prices`,
    `hourly_prices`, `dividends`, which FMP can give again), to `/opt/backups/stockalert`, keeping 14.
  - It runs from a cron entry on the box, which the deploy installs, so it outlives the containers. Check the box for an
    existing one first.
  - Measure `alert_audits` first, and leave it out if it is most of the dump.
  - The dump holds webhooks, so it never leaves the box. `server-alert-backup.yml` shows the newest dump and its size,
    restores it into a throwaway database on the same Postgres, counts rows, and drops it. It prints counts only.
- **No webhooks in the browser.** `listPortfolios` returns `webhookSet` in place of the webhook. The edit dialog sets a new
  one or keeps the old. The test send stays server-side, as it is.
- **The Discord pages too** (2026-12-25, asked for after L4). Custom and ticker channels reach the browser with
  `webhookSet`, and the hourly, daily, weekly and monthly channels with `configured`, never the URL
  (`server/stockAlerts/discordView.ts`).
  - The timeframe form no longer fills in the stored webhook; a new one is pasted into a hidden field.
  - A custom or ticker edit left blank keeps the stored webhook, and every write takes only a Discord webhook URL.
  - `what=portfolios` checks the six Discord reads with `listPortfolios`.
  - Live (PR #174, 2026-12-25 07:29 UTC). Before it, 51 webhook URLs reached the browser (3 custom channels, 14 hourly,
    17 daily, 17 weekly). After it, `what=portfolios` passes 10 of 10: no URL, and every channel keeps its webhook.

### L1. One list in viz

**As built (2026-12-24).**
- `shared/lists.ts` has the shape; `server/lists/index.ts` has the file (written whole, through a file beside it) and
  both routes.
- `GET /api/lists` gives each list with `symbols` (members, pair legs, "inAlertApp of of"). When the alert app doesn't
  answer it gives `symbols: null` and `symbolsError`. `?symbols=0` skips the symbols.
- `POST /api/lists` checks the list fields, `POST /api/lists/:id/delete` deletes a list.
- A list's Discord switch is off unless set.
- `SetListWebhook` goes with the copy (L2), where the webhook is kept. The Book's three lists are made there too, from
  the pref.

- **Its shape.** `shared/lists.ts`: a saved list is today's basket, plus:
  - `pairs: {a, b}[]`, keeping the leg order;
  - `alerts: { enabled }`;
  - `kind`: `"list"` or `"book"`.
- **Storage.** Lists stay where baskets are (`baskets.json`, now behind `server/lists/`), so the deploy backup covers
  them.
  - `/api/baskets` answers as it does now, for its 98 readers.
  - `/api/lists` adds the new fields.
- **The webhook is never in viz.** It is set through `AlertService.SetListWebhook(id, url)` and kept in the copy. The page
  only sees whether one is set.
- **Alert symbols.** Each member's alert symbol comes from the one rule (`alertSymbolFor`), worked out on the server and
  refreshed when the listings change (the universe's 30-minute join). The list page says, for example, "12 of 14 in the
  alert app", and why the rest aren't.
- **Tests:** `lists`: the shape, the unchanged basket API, symbol resolution, a name without a listing.

### L2. The copy in the alert database

**As built (2026-12-24).**
- Migration 033: `portfolios.source` (`alert` / `viz`), `kind`, `digest`; `list_webhooks_kept`; the switch is
  `app_documents` `portfolio_writes` = `{"refused": false}`.
- `AlertService` (`apps/grpc/alert_service/lists_handler.go`):
  - `ReplaceLists(lists, complete, keep_ids)`: one transaction under an advisory lock. Symbols are trimmed and
    upper-cased, repeats dropped, pairs kept leg for leg.
  - A list is refused with its reason for an empty or over-64-character id, an empty name, an empty symbol, a pair
    without two different legs, an id sent twice, or an alert portfolio's id. The rest are written.
  - With `complete`, viz rows named neither in `lists` (refused ones count as named) nor in `keep_ids` are deleted.
- `GetListDigests` gives every row's digest, source, counts and `webhook_set`, plus the switch and the kept-webhook count.
- `SetListWebhook` checks viz's Discord rule and never echoes the URL.
- The eight old writes refuse a viz row whatever the switch says: an edit there would never be undone, since the stored
  digest is viz's.
- A ticker deletion leaves viz rows alone (`ticker_deletion_queries.sql`).
- viz: `server/lists/copy.ts` sends only differing lists, with the unchanged ones as `keepIds`. A lists file or Book pref
  that is there but can't be read writes nothing; it is not taken for "no lists". It logs counts and reasons only; an
  outage is logged once. `GET /api/lists/copy`, `POST /api/lists/:id/webhook`.
- The Book's lists are sent with Discord off: they have no switch until L4.
- Readers, checked against a viz row (UUID or `book:` id, many holdings, pairs in either order, off):
  - read as a portfolio: the fan-out (off and webhook-less rows are skipped, as now), Inbox rules (they route a list with
    its Discord off, as they do a disabled portfolio now), Breadth, the Scanner, Add Alert, and the Alerts list, Delete and Audit;
  - Direction Ranks refuses a group over 200 names, so a big `book:all` can't run there;
  - Breadth groups portfolios by name, so a list named like a portfolio merges with it;
  - the Scanner's nightly scan alert needs the list's id to stay the same.

- **Writing it.** `AlertService.ReplaceLists`: viz sends whole lists (id, name, enabled, alert symbols, pairs), one
  transaction per call.
  - Lists viz no longer has are deleted. Their webhook stays with the id for 30 days, as an undo.
  - Migration 033 adds `portfolios.source`, `digest` and `kind`, and a `CREATE TABLE IF NOT EXISTS` for the two tables no
    migration makes.
- **Keeping it in step.** viz writes the copy on every save and at start. Every 15 minutes it compares digests and writes
  again what differs, so a missed write heals.
  - The Book goes as three lists: `book:all`, `book:long`, `book:short`.
- **Readers don't change.** Discord fan-out, Inbox rules, Breadth, Direction Ranks, the Alerts filter and the Scanner's
  pairs read the copy as they read portfolios now.
- **The old writes stop.** Once the import has run, the alert service refuses its own portfolio writes (Create, Update,
  Delete, AddStocks, RemoveStocks, AddPair, RemovePair, ImportPortfolioCsv), with `FAILED_PRECONDITION`.
  - Deleting a ticker leaves lists alone; viz shows the name as not listed.
- **Check.** `verify-prod what=lists`: lists, members and pairs on each side, how many differ, and how many webhooks are
  set. Counts only: never a name, never a webhook.

### L3. Importing the portfolios

**As built (2026-12-24).**
- `server/lists/import.ts`: `POST /api/lists/import-portfolios { dryRun }` (GET answers the dry run), behind the login.
  - It reads the alert app's own portfolios: `ListPortfolios` joined with `GetListDigests`' sources. The webhook is read
    only as "set or not".
  - Each becomes a list with the portfolio's id, name, Discord switch, holdings and pairs (legs as stored), marked
    `imported: { from: "portfolio", at, asStored, keepApart }`.
  - A name a saved list already has gets " (portfolio)" after it: names stay unique, since the Baskets page upserts by
    name.
- **Spellings** (`spellingRule`): first the Global Universe's row whose `alertSymbol` is the holding (the active mode's
  live join), else Charts' spelling (`toChartSymbol`).
  - A spelling counts only if `alertSymbolFor` reads it back to the stored symbol, so the copy writes the holdings as
    they were.
  - Otherwise the symbol is kept as stored: "no listing" when the alert app has none (the copy leaves it out), or a
    listing no viz spelling reads back to.
  - The import refuses while the universe isn't joined live.
- **Order.** With the copy held off (`ListsCopy.exclusive`), viz's lists are written first, then
  `AlertService.AdoptPortfolios(ids)` makes the rows `source = 'viz'`, in one transaction under the lists' lock. The
  webhook, holdings and pairs stay as they are.
  - When no `source = 'alert'` row is left, `AdoptPortfolios` turns the switch on. Then the copy runs.
  - If the adopt fails, the lists are written and the answer says so. A re-run skips ids viz has (counted) and adopts
    them again.
  - An id viz has that it didn't import is never adopted.
- **The dry run** answers counts only:
  - portfolios, holdings and pairs;
  - each holding's and pair leg's spelling (viz, Charts', a listing kept as stored, no listing);
  - what the copy will send for them (the stored symbol, another listing, nothing);
  - ids viz has already, names changed, and webhooks set.
- **Check.** `verify-prod what=lists action=import-dry` prints the dry run's counts. `action=import` runs the import, and
  prints counts only.
- **Lists that look the same** (`server/lists/similar.ts`): `GET /api/lists/similar` gives, for each imported list, the
  saved list (not imported, not the Book's, not an auto basket) sharing the most names, when that is over 80% of the
  smaller list's names.
  - `POST /api/lists/merge { imported, other, name, members: imported | other | both }`: the portfolio's id is kept,
    with the name picked. The list gets the other list's basket settings (the import gave it the defaults) and both
    lists' pairs. The other list is deleted, in one write.
  - `POST /api/lists/keep-both` adds the other id to `imported.keepApart`. That pair isn't offered again, but the next
    closest list may be.
- Tests: `lists-import`; Go `TestPlanAdopt` and `TestAdoptPortfoliosIntegration` (stockalert-ci.yml's database job).

- **The import.** It runs once, server-side (`POST /api/lists/import-portfolios`), with a dry run through CI first
  (counts only). Each portfolio becomes a list with:
  - its id, name and enabled;
  - its webhook, which stays in the alert database;
  - its holdings in viz's spellings: the Global Universe's `alertSymbol` join read backwards, else Charts' spelling, else
    as stored, marked "no listing";
  - its pairs.
- **"Lists that look the same"** (on the Lists page) puts each imported list beside the saved list sharing most of its
  names (over 80%).
  - **Merge:** you pick the name, and the members of either list or both. The portfolio's id is kept, so Inbox rules and
    Direction groups still point at it.
  - **Keep both.**
- **Nothing that names a portfolio breaks.** Inbox `portfolio` rules, Direction Ranks groups and nightly scan alerts name
  portfolio ids, and the import keeps them.

**Run on prod (2026-12-25 04:49 UTC, `verify-prod.yml what=lists action=import`).** Before it: L2–L4 live since 04:29
(#169), a backup taken at 04:04, and the dry run (`action=import-dry`), whose counts matched the import's.
- 3 portfolios with 97 holdings, 0 pairs and 3 webhooks.
  - Holdings: 91 in viz's spelling, 5 in Charts' spelling, 1 with no listing anywhere. That one stays in viz's list; the copy
    leaves it out, as it leaves out any member without a listing.
  - 1 portfolio took a name a basket already had, so it is "… (portfolio)". The two are side by side for the user to
    decide (L-D).
- The alert app adopted all 3: none were missing or already adopted, and no alert-owned portfolio is left, so the old
  writes are refused.
- After it:
  - viz has 7 saved lists (241 names, 3 with Discord on);
  - the copy holds 10 lists (with the Book's 3) and 245 members, with all 3 webhooks kept and nothing refused;
  - `listPortfolios` answers 10 portfolios, 3 with a webhook set and no webhook URL.
- To undo: set those rows' `source` back to `alert`, turn the `portfolio_writes` switch off, and remove the 3 lists from
  viz (their ids are the portfolios'). Or restore the 04:04 dump.

### L4. One picker

**As built (2026-12-24).**
- **The Lists page** (`client/src/stock-alerts/viz/lists/ListsPage.tsx`, `#/stock-alerts/lists`; `/portfolios`
  redirects there, `shell/redirects.tsx`).
  - It shows every saved list and the Book's three (`GET /api/lists?book=1`). The Book's members are read-only: the
    Book page edits them.
  - For each list: members with their alert symbols, "N of M in the alert app", and why each of the rest isn't there
    ("no listing (looked for X)", or "kept as the portfolio stored it").
  - Pairs are added and removed with their legs in order. A name another list has is refused, since the Baskets page
    finds a basket by its name.
  - Discord on/off is `POST /api/lists/:id/alerts { enabled }`. The Book's lists' switches are the pref
    `reit-viz:book-lists`, which the copy sends; before L4 they went off.
  - The webhook is a password field. It is pasted to set and cleared through `POST /api/lists/:id/webhook`. The page
    only reads `GET /api/lists/alert-status`: each viz row's `webhookSet`, and how many of the alert app's own
    portfolios are left. It never reads a URL.
  - "Lists that look the same" offers Merge (name, and members from either or both) and Keep both.
  - The import's "Count first" runs the dry run (a GET). Import is pressed twice.
  - Saves go through `/api/lists` and then reload the Baskets page's store (`reloadSavedBaskets`), so the Baskets tab
    edits the same lists. Its own saves keep the list fields on the server (`keepListFields`).
- **The pickers** (`viz/lists/ListPicker.tsx`, the Universe picker with "My lists" and the Book):
  - Add Alert's ticker filter: "Create one alert for every name in the list".
  - The Scanner's sidebar list ("Filters & list"; "Pairs in a list").
  - The Alerts list's and Delete's filter sidebar (`AlertFilterSidebar`), and Audit's Browse tab.
  - Each gets the list as alert symbols (`useListPortfolios`, `PickedList` in `viz/lists/lists-model.ts`). A pair
    counts only when both legs have a listing.
  - The value is the list's id, which is its portfolio id in the alert app's copy. So a nightly scan alert or a
    Scanner preset saved with a portfolio's id names the same list once the import has kept that id. The nightly run
    still reads the copy by id each night (L-C as C1, as before).
  - A picked list that isn't there (still loading, deleted, or a portfolio not imported yet) matches no names. Before,
    the Scanner and Add Alert matched every name.
- **Direction Ranks** keeps the Universe picker. It offers `portfolio:<id>` only for the alert app's portfolios viz has
  no list for (not imported yet). Its "in my lists" pair marks come from the lists' pairs. A group saved as
  `portfolio:<id>` still runs: the server reads the copy, where the imported list kept the id.
- **Not converted:**
  - In-App Channels' portfolio rules (`PortfoliosTab`, not one of the pickers above). It reads the copy, where every
    list is a portfolio, and only its wording now points at Lists.
  - Breadth's "by portfolio" grouping, which reads the copy too.
  - The old Portfolios page's files (`app/portfolios/`) are unrouted and left for L5 (deleted there). Nothing in viz
    writes portfolios the old way now.
- **The checker:** the Portfolios step is a Lists page step (`vizOnly`, read only: one list opened, then "Count
  first"). Two more checks: the old address opens Lists, and Delete's list picker offers "All", the Book's three and
  every saved list. The Scanner step picks "Filters & list".
- Tests: `lists-pickers` (the pure parts, the Book's switches and the page's routes).

- **Pickers.** Add Alert, the Scanner, the Alerts list, Delete, Audit and Direction Ranks take the Universe picker's lists
  in place of their portfolio filters.
  - "Create for every holding" becomes "for every name in the list".
  - "Portfolio pairs" becomes "Pairs in a list".
- **Pages.** The Portfolios page becomes Lists, and `#/stock-alerts/portfolios` opens it. It shows members, pairs,
  Discord on/off and the webhook, and the alert symbols. The Baskets tab edits the same lists.
- **Nightly scan alerts** follow L-C.
- **The checker's** portfolio steps become list steps.

### L5. Clean-up

**As built (2026-12-25).** After the import (L3's run on prod) no alert-owned portfolio is left and the old writes
are refused, so:
- **Gone from viz's client:** the old Portfolios page (`app/portfolios/`, L0's settings dialog with it), the write hooks in
  `lib/hooks/usePortfolios.ts`, and the write actions' client stubs.
- **Gone from the bridge:** every portfolio write in `server/stockAlerts/actions/portfolio-actions.ts`: create, update,
  delete, add and remove stocks, add and remove a pair, the CSV import, and the webhook test send (which read the
  stored webhook for the old page's settings). `portfolioView.ts` keeps only the view; its webhook helpers went with
  the writes.
- **Kept, and why:**
  - `listPortfolios`, the one read left (no webhook, only `webhookSet`). In-App Channels' portfolio rules, the
    nightly scan alert (`server/alerts/adapters.ts`), the checker and the MCP tools read it.
  - `addStocksToPortfolio` and `removeStocksFromPortfolio`, on the server only (the client stub doesn't offer them):
    MCP's `edit_list` names them for a portfolio not imported yet. They answer the alert app's refusal, and go when
    that tool drops the branch.
  - `lib/discord-webhook.ts`: the Discord pages' webhook check (`server/stockAlerts/discordView.ts`, #174) reads it.
  - `usePortfoliosList` and `PORTFOLIOS_KEY`, for In-App Channels and the stock database's refresh.
  - The `/portfolios` redirect to Lists.
  - The import (`POST /api/lists/import-portfolios`) and its section on the Lists page. It answers 0 now, and the page
    says "Nothing left to import".
  - Direction Ranks' `getDirectionPortfolios` (the MCP tools read it) and the server's reading of `portfolio:<id>`: a
    group saved that way still runs, named by its list.
  - The alert app's eight old RPCs, still refused (`stockalert/Claude.md`): removing them is a proto change that
    nothing gains from.
- **Direction Ranks** no longer offers portfolio rows (`portfoliosLeft` is gone) or marks a portfolio's pairs: every
  portfolio is a list, whose pairs it already marks. Its picker's extra section is "Daily Ranks lists".
- **Not changed:** the MCP tools (`server/mcp/`). `edit_list`'s branch for a portfolio not imported yet still asks the
  bridge for `addStocksToPortfolio` / `removeStocksFromPortfolio`, kept for it. Nothing reaches it, since every row is
  a list's copy, and the alert app refuses it anyway.
- Tests: `portfolio-webhooks` holds the actions to those three; `lists-pickers` lost `portfoliosLeft`'s case.
- **Live (PR #176, 2026-12-25 08:08 UTC).** After it:
  - `what=portfolios` passes 10 of 10;
  - `what=lists`: 7 baskets, 241 tickers, the copy in step with 10 lists;
  - the checker passes 175 of 175, with the old Portfolios address opening Lists.

With L5 and V4 live, every step of this plan is done.

### Auto baskets as lists (2026-12-25, after L5)

Asked for after the plan: the auto baskets and tag values as lists in the alert app, so alerts on their names can be
routed (Discord, the Inbox's portfolio rules) and picked like a list's.
- **One rule.** `client/src/lib/autoBasketsCore.ts` builds them; the browser (`lib/autoBaskets.ts`) and the server
  (`server/lists/auto.ts`) call it, so the ids are the browser's (`auto:subindustry:Net Lease`,
  `auto:tag:c_ab12:Income`). The server reads the active mode's `tickers.json` without the hidden names, the stored
  reclassifications, the Global Universe and the tag file. The Book's tag column is the browser's own and isn't sent.
- **The copy.** Kind `auto`, sent after the Book's three, Discord off unless switched on (pref `reit-viz:auto-lists`).
  If they can't be built, the alert app's are kept, not deleted, and the status says why in fixed words.
- **The alert app.** Kind `auto` only on an `auto:` id; ids up to 200 characters (a value names the id). Breadth's
  portfolio grouping leaves them out: they repeat its other groupings.
- **The pages.** The Lists page folds them by kind, read-only, with the Discord switch and the webhook. The alert pages'
  list picker offers them folded. In-App Channels folds the ones without a rule.
- **Check.** The checker: the server builds them, the Lists page and the picker fold them, and the server's kinds and
  counts equal the browser's (Direction Ranks' picker), tags aside. `what=lists` prints the auto counts on both sides.
- **Live (PR #198, 2026-12-25 21:18 UTC).**

**Still open:** a look at the first real fiscal-year rolls in late January (`GET /api/valuation-inputs`:
`lastRun.ahead`). L-D was decided on 2026-12-29: the owner kept the imported "… (portfolio)" list apart from every
list it was offered beside (keep both, four pairs); "Lists that look the same" offers none now.

## 5. Order

1. **L0.** It protects what L2 and L3 rewrite.
2. **V1 → V2 → V3**, one PR each. Each is deployed and checked before the next. Nothing is migrated, and no decision but
   V-A to V-C is needed.
3. **L1 → L2 → L3 → L4 → L5.** The import (L3) ran first; "Lists that look the same" (L-D) is reviewed after it.
4. **V4.**

## 6. What can go wrong

- **A roll or upload day.** The alert run before viz's next send reads the old estimate: the US run at 21:40 comes before
  22:15.
  - An upload changes every name's estimates, as it changes viz's pages: the alerts read the new ones from the send
    after it.
  - A roll was the gap: one evening a year per name, about 5% off on FY1 (a threshold alert a day late, a cross at the
    roll missed), mostly late January to March.
  - **Done 2026-12-25:** viz sends the roll's day ahead.
    - Once a roll is due on the next session, by the price update's own rule, that day goes with each FY1 key on its
      FY2 key's figure.
    - The earnings store reads the last three days every hour, so a report's results are in before the alert run.
    - The engine reads the day by its date (`TestValuationDaySentAhead`).
    - The check reads such a day with the held bars.
- **The five names with a step.** k carries the level, and the check covers every day.
- **Webhooks are secrets.** No workflow prints one, and the import leaves them in the alert database.
- **A save while the alert stack is down.** The list is marked "not yet in the alert app" until the next write gets
  through. Routing uses the copy as it was.
- **Data modes.** A list keeps the data mode it was made in, as a basket does. Alert symbols don't depend on the mode.
- **Auto baskets and tag values** reach the alert side since 2026-12-25 (below, "Auto baskets as lists"), built on the
  server from the stored reclassifications, never one browser's.
