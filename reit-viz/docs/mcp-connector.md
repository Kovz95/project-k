# The MCP connector

Claude can read this site as a connector: valuations, prices, indicators and what the pages load, as tools it calls
in a chat or a scheduled task. The server is viz itself: `POST /mcp`, code in `server/mcp/`.

## 1. Connect it

1. In Claude: Plugins (or Customize) → Connectors → Add custom connector.
2. Server URL: `https://stockalertappkovich.com/mcp`. Leave the OAuth fields empty.
3. Press Connect. A browser tab opens on this site: sign in if asked, then press **Allow**.

The address typed into Claude is the one the tokens are for. `https://45-63-20-126.sslip.io/mcp` works too, as a
connection of its own.

To end a connection: remove it in Claude, or `POST /api/mcp/connections/<id>/revoke` while signed in
(`GET /api/mcp/connections` lists them). Changing the site password ends every connection.

## 2. What is on, and when

- On only with the site login (`VIZ_LOGIN_HASH`). Without it the connector is off: nobody would be approving.
- `MCP_DISABLED=1` in viz's `.env` turns it off.
- `MCP_PUBLIC_URL=https://…` pins the address in the metadata. Unset, it is the request's own (`Host` and
  `X-Forwarded-Proto`, which nginx sends).
- `MCP_REDIRECT_URIS=a,b` adds addresses a client may be sent back to (§3).
- `VIZ_SESSION_SECRET` (prod's `.env` has it since `server-p8-login.yml`) keeps the signing key across restarts.
  Without it every restart would end the connections, as it ends the sessions.

## 3. The sign-in (`server/mcp/oauth.ts`)

OAuth 2.1 as Claude's connectors ask for it (claude.com/docs/connectors/building/authentication):

- `POST /mcp` without a token answers 401 with `WWW-Authenticate: Bearer resource_metadata=…`. The two metadata
  documents are `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-authorization-server`.
- Claude registers itself at `/mcp/register`. Nothing is stored: the `client_id` is a signed note of its redirect
  addresses. Only Claude's callbacks (`https://claude.ai/api/mcp/auth_callback`, the `claude.com` one), a loopback
  address (Claude Code, the MCP Inspector) and `MCP_REDIRECT_URIS` are taken.
- `/mcp/authorize` is behind the site login, so the person pressing Allow is signed in. PKCE (S256) is required.
- `/mcp/token` gives an access token (1 hour) and a refresh token (90 days from its last use). A refresh replaces
  the refresh token. A replaced one used again ends the connection, except within two minutes of the replacement,
  when it gets the current one (Claude can refresh twice at once).
- The client may ask for `viz:write` beside `viz:read`. The consent page then shows a box, unticked, "Also let it
  make changes", which lists what that covers: creating, editing and deleting alerts; saving, switching off and
  deleting nightly screens; adding and removing names in the Book, baskets and portfolios. Only a connection made
  with it ticked has the tools that change something (§4); the grant keeps what was allowed (`scopes`), and a
  refresh keeps it. A connection made before the box existed has to be removed in Claude and made again to be
  offered it.
- **One permission, widened on 2026-12-24.** Until then the box said "create alerts" and covered `create_alerts`
  alone. A connection ticked under that wording has the newer tools too, without being asked again: its owner
  asked for them behind the same permission. To take them away, remove the connection and make it again unticked.
  `run_now` (2026-12-24) joined the same way, and the box now names it; so did `save_list`, `delete_list`,
  `save_daily_ranks_list`, `mark_inbox` and `set_signal_read` (2026-12-25), and the pages' own saves the same day
  (`set_tag` to `log_setup`, §4), which the box names in one clause.
- Tokens are signed with a key derived from the password hash and the session secret, like the session cookie.
  A token is for the address it was issued at.
- `data/mcp-grants.json` (gitignored; `/state/data` in the container) holds one entry per connection: the client's
  name, when, and the id of the refresh token it accepts now. No token is in it.

These paths pass the site login and check their own callers: `/mcp`, `/mcp/register`, `/mcp/token`, `/mcp/revoke`
and the two `/.well-known/` documents (`MCP_OPEN_PATHS`, given to `installAuth`).

## 4. The tools (`server/mcp/tools.ts`)

Most tools only read. Each asks this server's own API over loopback with the internal token, as the worker threads
do, so a tool's numbers are a page's numbers. The alert section's actions are asked through its bridge,
`POST /api/sa/:module/:fn` (`sa()`), as its pages ask them. The tools that change something are in the second
table: a connection has them only with `viz:write`, and none can be run as a job.

The first batches are in `tools.ts`; ranks and signals, fundamentals and events, the Book and the lists, and the
tools that manage alerts are in `siteTools.ts`, which `buildTools` hands its helpers (`Kit`).

| Tool | Reads | Answers |
|---|---|---|
| `search_symbols` | `/api/yahoo-search`, `/api/tickers` | the site's spelling of a name, and whether it has valuation metrics |
| `list_names` | `/api/tickers`, `/api/classification-overrides` | the workbook's names and their classification, the saved overrides applied |
| `list_metrics` | `/api/tickers` | the exact metric names, which way is cheap, and a `note` on a series the site doesn't keep up (the workbook's volumes) |
| `valuation_snapshot` | `/api/batch-trailing` | each name's metric now, its place in its own history, and its rank in its sub-industry |
| `metric_history` | `/api/batch-trailing` | a metric through time, one value a month, week or day |
| `price_bars` | `/api/chart-bars`, else `/api/ticker/:t/ohlc`; `/api/quotes/live` | daily, weekly or monthly bars as Charts draws them, the live quote, and the bar Charts draws apart while a market trades (`forming`) |
| `chart_says` | `/api/abs-direction` | the "Chart says" reading |
| `list_indicators` | `shared/indicatorCatalog.json`; `valuation-actions.getValuationKeys`, `getWorkbookValuations` | the engine's functions; with `valuation`, Add Alert's Valuation category: the workbook series a name (or a ratio's two legs, or any workbook name) holds, and each form's test |
| `indicator_readings` | the bars above, then the engine | any engine expression's newest readings |
| `api_get` | any `GET /api/…` | a page's data, whole or a part of it |
| `pair_readings` | `scanner-actions.getIndicatorSeries` (ticker ÷ ticker2), `/api/batch-trailing` | each long ÷ short ratio: its moves, engine readings on it, and the pair's relative valuation |
| `screen` | `alert-scan-actions.scanTickers` | which names of a list, basket or universe pass a set of engine tests |
| `estimate_revisions` | `/api/batch-revision-momentum` | an estimate now and its 30, 60 and 90 day change |
| `performance` | `/api/batch-performance`, `/api/performance/group` | price returns over the Performance page's periods; a name outside the workbook as the page's group table reads it, on its own trading days |
| `alert_inbox` | `inbox-actions.listInboxNotifications`, `getInboxTimeframeCounts`, `listInboxChannels`, `listChannelRules`, `getRouteMatrix`, `previewInboxRouting` | the alerts that fired (marks nothing read), with the unread on each timeframe; `view: "channels"`, the In-App Channels page (each channel's rules, the routing table); `view: "where"`, its Test tab |
| `list_alerts` | `alert-actions.searchAlerts` | the saved alerts |
| `daily_ranks` | `/api/daily-ranks`, `/api/daily-ranks/setups/:id/latest`, `/api/daily-ranks/setups/:id/history` | the saved lists; one list's newest ranking by place, with each name's margin, own reading and place a session and a week before; `view: "record"` its Track record tab, `"over_time"` its Over time tab, `"sizes"` its Sizes tab (with `fund` and settings to try, `/api/prefs/reit-viz:book`, `/api/liquidity/adv-bulk`, `/api/liquidity/adv`) |
| `direction_ranks` | `direction-actions.getDirectionRanks` | each name's hourly, daily and weekly score, the page's average, and the strongest pairs |
| `signal_performance` | `signal-actions.getSignalTable`, `getSignalDetail`, `getSignalStocks`, `getDashboardSignals`, `getLastSignals` | every signal's fires and verdict; one signal's record by horizon and year and the names behind it; By stock; the Dashboard's signals; each name's last signal |
| `breadth` | `breadth-actions.getBreadth` | the share of each group above one or two averages, its change and percentile, a group's members |
| `earnings_calendar` | `/api/earnings-calendar` | upcoming report dates, bmo or amc, the EPS estimate, confirmed or projected |
| `earnings_history` | `/api/earnings-history/:symbol` | past prints: EPS and revenue, reported and estimated; the next scheduled report |
| `dividends` | `/api/dividend-history/:symbol` | ex-dividend dates, amounts and how often |
| `fundamentals` | `/api/fundamentals/:ticker`, `/api/fundamentals/:ticker/revisions` | a name's own fundamentals rows, then their values by fiscal quarter or year; with `revisions`, the cells a later upload overwrote |
| `short_interest` | `/api/batch-trailing`, `/api/finra-si` | the workbook's short-interest series now, a month earlier and against their history |
| `book` | `/api/prefs/reit-viz:book`, `reit-viz:book:snapshots` | the Long/Short Book: each side's names, sizes, notes and dates added; a saved snapshot, or the Book at the end of a past day, as the page's view picker reads them; the snapshots |
| `saved_lists` | `/api/lists?symbols=0`, `/api/lists/alert-status`, `portfolio-actions.listPortfolios` | the saved lists with their names, pairs and Discord switch, and the alert app's portfolios not imported yet (never a webhook) |
| `condition_history` | `condition-history-actions.getConditionHistory`, `scanner-actions.getResponseAnalogs` | every past bar a set of tests turned true on for a name or a ratio, and the returns after it beside any day's; with `legs`, Indicator Response's past legs behind an `ind_response_*` / `ind_leg_*` test |
| `pairs_screen` | `/api/pairs-screen` | every pair of a group: how stretched its ratio is, correlation, beta, cointegration and half-life |
| `metric_pair` | `/api/pairs` | one pair of workbook names on any series: the ratio, its z, the legs' correlation, the ratio against its own history |
| `relative_value` | `/api/peer-relative`, `/api/rv-verdict-batch` | a name's metric against its peer group's, its premium, where that premium stands for the name, and with a growth metric the Attractive / Neutral / Expensive verdict |
| `metric_cross_section` | `/api/scatter`, `/api/batch-trailing` | up to three metrics for every workbook name on a day, the day read (`as_of`), and the day of each value carried from an earlier one (`value_dates`); with `fit`, the Scatter page's fit of the second on the first (its line or a line a group, each name's residual, the names furthest above and below, the band, the LOESS curve) |
| `cohort_backtest` | `/api/cohort-backtest` | a group's forward returns from a start day beside the whole workbook's |
| `quintile_backtest` | `/api/scatter-backtest` | names sorted into quintiles on a metric at each rebalance: each quintile's return, the top-minus-bottom spread, the IC |
| `formula_series` | `/api/formula` | one series + − × ÷ another or a number, the newest value against its own history |
| `seasonality` | `/api/performance/monthly-seasonality`, `/api/performance/seasonal-patterns`, `/api/performance/group` (names outside the workbook), `/api/performance/seasonal-path`, `/api/performance/seasonal-course-study` | a name's months and its strongest recurring windows; with `window`, that window's path as the path panel reads it; with `course_study`, Seasonal Rank's out-of-sample check, as its panel posts it |
| `event_returns` | `/api/performance/event-returns` | how a name moved around its earnings prints, ex-dividend dates or macro prints: average, median and share up per window |
| `macro_series` | `/api/macro/catalog`, `/api/macro/series` | the macro catalog, or a series' newest value, standing and history |
| `yield_sensitivity` | `/api/yc/curve-ranking`, `/api/yc/sector-heatmap`, `/api/yc/health`, `/api/yc/dashboard` | each name's correlation with Treasury yields and the 10y–2y spread; with `view: "dashboard"`, one name's Yield Correlation page |
| `rs_ratings` | `/api/rs-ratings` | the 1–99 relative-strength rating of names in the global universe |
| `liquidity` | `/api/liquidity/adv` | trailing dollar volume (median, mean, a thin day) for sizing; with `fund`, the Liquidity and Capacity page's largest position, tier and days to exit for a fund size; with `pairs`, its Pairs view |
| `list_nightly_scans` | `/api/alerts` | the Nightly Screens: on or off, last run, hits |
| `nightly_hits` | `/api/alerts/hits`, `/api/alerts` | what the Nightly Screens found, run by run, with the Inbox's own filters; marks nothing read |
| `macro_regimes` | `/api/performance/regimes`, `/api/performance/regimes/validate`, `/api/performance/regimes/sensitivity` | names' returns in each state of a macro regime (a page preset, or a driver read by direction, level or percentile), today's state and how today's spell is going, luck, what followed a state's start; two regimes crossed; `view: "validate"` the walk-forward check, `"sensitivity"` the grid |
| `run_screen` | `/api/alerts`, `POST /api/alerts/:id/try`, `POST /api/alerts/try`, `GET /api/alerts/try/:key` | one screen run now by its page's code, everything that passes; saves and posts nothing |
| `research_pages` | none: `shared/mcpCoverage.json` and `server/mcp/researchTools.ts` | the Research hub's pages, the verbs each has and the tool that runs each; with a page, what its Optimize sweeps and its own settings with their defaults |
| `research_optimize` | `POST /api/alerts/try` (`research-ma-cross`, `research-rsi-regime`, `research-oscillators`, `research-roc`, `research-roc-grid`, `research-slow-stoch`, `research-tva`, `research-dual-ma`, `research-harsi`, `research-zscore`, `research-momentum`, `research-combo`, `research-ma-slope`, `research-ma-slope-shootout`, `research-range`, `research-pair-opt`, `research-auto-trendline`, `research-pca`), `GET /api/alerts/try/:key` | a Research page's Optimize run on names (MA Cross, RSI Regime, Oscillators, ROC, Slow Stochastic, TVA, Dual MA, HARSI, Z-Score, Momentum, Combo, MA Slope, Range, Pair Optimizer, Fractal Trendline backtest, PCA): each name's best configurations, what followed their signals (Dual MA: a trade backtest; Pair Optimizer: pairs, not names; PCA: the group as one), and where the name stands today |
| `research_screen` | `POST /api/alerts/try` with the page's nightly kind (`rsi-regime-signal`, `oscillators-signal`, `slow-stoch-signal`, `roc-signal`, `tva-signal`, `harsi-signal`, `momentum-signal`, `zscore-signal`, `combo-signal`, `dual-ma-signal`, `ma-cross-signal`, `gap-fill`, `fib-levels`, `ma-slope`, `signal-scanner`, `auto-trendline`, `pattern-screener`, `range-bands`, `macro-sensitivity`, `levels-breakouts`, `pd-screener`, `attribution-screener`, `stock-screener`, `universal-screener`), `GET /api/alerts/try/:key` | which of the names given are firing one configuration of a Research page now (RSI Regime, Oscillators, Slow Stochastic, ROC, TVA, HARSI, Momentum, Z-Score, Combo, Dual MA, MA Cross so far), each with its side and the bar it fired on, or what a scanner page's scan finds now (Gap Fill, Fibonacci, MA Slope, the Reversion Scanner, Fractal Trendline, the Pattern Screener, Range's pool search, Macro Sensitivity, Levels & Trendlines' breaks, the Valuation Screener's two tabs, the Stock Screener's conditions, the Universal Hit-Rate screener's setups firing now); nothing saved |
| `research_evaluate` | `POST /api/alerts/try` (`research-<page>-evaluate`), `GET /api/alerts/try/:key`, `/api/tickers`, `/api/classification-overrides`, `/api/baskets` | one configuration of a Research page on names given, signal by signal: the page's own Evaluate (RSI Regime, Slow Stochastic, TVA, Oscillators, ROC, HARSI, Z-Score, Momentum, Combo, MA Cross, Dual MA, MA Slope, Universal Hit-Rate, the Reversion Scanner, Fibonacci, Gap Analysis and the Valuation Screener's study); nothing saved |
| `page_runs` | none: `server/mcp/pageTools.ts` | the pages outside Research that run on demand (Pair Rank, its validation, Correlation's three tabs, Analogs, Similar Setups, the Setups Screener, Sigma Snapshot, Price action, Rank Matrix and its Pairs tab, Ranking, Re-rate and Residence, the Valuation Workbench's Bull / Bear, Attribution and the verdict's track record): each run, its page and what it answers; with a run, its settings with the page's defaults and choices |
| `page_screen` | `POST /api/alerts/try` (`research-screen-<kind>`, then the kind), `GET /api/alerts/try/:key`, `GET /api/fundamentals/periods` | a page's own nightly screen outside Research tried on settings given: the spec its "Alert me" would save, and what it finds now; saves and posts nothing |
| `run_page` | `POST /api/alerts/try` (`research-pair-rank`, `-pair-rank-validate`, `-correlation-pair`, `-correlation-matrix`, `-correlation-dislocation`, `-analogs`, `-similar-setups`, `-setups-screen`, `-sigma-snapshot`, `-price-action`, `-rank-matrix`, `-rank-matrix-pairs`, `-ranking`, `-val-rerate`, `-bull-bear`, `-attribution`, `-pd-verdict`, `-regression`, `-driver-scan`, `-pair-detail`, `-pair-signals`, `-book-matrix`, `-basket-performance`, `-rates-forward`, `-macro-regime`, `-signal-rank`, `-pair-ratios`, `-guidance-walk`, `-fundamental-drivers`, `-chart-similar-setups`, `-chart-patterns`, `-ratings-verdict`, `-si-verdict`, `-spread-technicals`, `-global-universe`), `GET /api/alerts/try/:key` | one of those runs, by the page's own code, with its settings held to the page's |
| `basket_index` | `/api/basket/series`, `/api/basket/weights`, `/api/baskets` | a saved list (or names, equal-weighted) as an index: its level against its own history, today's weights, when they were last set, what it could price; with `candles`, its last daily candles (`/api/basket/ohlc` answers the same bars as rows); with a metric, the members' weighted average |
| `alert_history` | `audit-actions.getDashboardStatsFromServer`, `getTriggerCountByDayFromServer`, `getAlertHistory`, `alert-actions.getTopTriggeredAlerts`, `alert-history-actions.getTriggerHistoryByTicker` | the dashboard's counts and fires a day, a stock's fires, an alert's checks |
| `alert_monitoring` | `scheduler-actions.getSchedulerStatus`, `getExchangeSchedule`, `audit-actions.getPerformanceMetrics`, `getFailedPriceData`, `getAuditLog`, `scheduler-actions.listQueueTasks` | whether the checker ran: the scheduler's state, the checks and their errors, the alerts whose prices failed, each exchange's last run, the queue's tasks |
| `setups_log` | `/api/setups-log`, `/api/setups-log/:id/entries` | the Setups logs, and one month-end's ranking and calls by horizon as the model wrote them |
| `vs_models` | `/api/vs-models/state`, `/api/prefs/:key` (the job's nightly store and your rankings) | the nightly job, and a ranking's newest reading by the models beside your own order |
| `harsi_setup` | `/api/harsi-setup` | your HARSI pullback read on stocks and pairs: which of the four parts are met, each side |
| `tags` | `/api/ticker-labels`, `/api/classification-overrides` | your tag columns and their values, the names carrying one, a name's tags and classification changes |
| `listings` | `scheduler-actions.listExchangeHours`, `stock-database-actions.countSymbolsByFilters`, `getSymbolsByFilters`, `getIndustryFilterOptions` | the alert database's exchanges, and its listings counted or named under the Stock Database page's filters |
| `data_health` | `/api/data/status`, `/api/source-health`, `/api/series-audit`, `/api/price-sources`, `price-database-actions.getDatabaseStats`, `/api/workbook-prices`, `/api/data/sources` | how fresh and whole the data is: the workbook, the outside sources, the series that stopped, the price check, the alert price database's counts, the workbook names' prices, the uploads |
| `start_job`, `job_status`, `job_result` | `server/mcp/jobs.ts` | a read tool run in the background, its state, and its answer in pages |

With `viz:write`:

| Tool | Calls | Does |
|---|---|---|
| `create_alerts` | `stock-database-actions.getFullStockMetadata`, `scan-alert-actions.createScanAlerts` | one alert per stock or pair, on one timeframe or on groups of tests per timeframe, duplicates skipped |
| `edit_alert` | `alert-actions.getAlert`, `alert-scan-actions.scanTickers`, `alert-actions.updateAlert` | an alert's name, timeframe, "only when it changes", and a flat alert's tests and AND/OR |
| `pause_alerts` | `alert-actions.getAlert`, `setAlertsPaused` | pauses or resumes alerts by id: kept, not checked |
| `delete_alerts` | `alert-actions.getAlert`, `bulkDeleteAlerts` | deletes alerts by id (50 a call) and names what it deleted |
| `save_nightly_scan` | `/api/alerts` (POST), `alert-scan-actions.scanTickers` | the Scanner's nightly scan alert over a list of names or pairs |
| `save_research_screen` | `POST /api/alerts/try` (the screen runs once first), `/api/alerts` (GET, POST) | one configuration of a Research page saved as its nightly screen, as the page's "Alert me" saves it (every page `research_screen` runs) |
| `save_page_screen` | `POST /api/alerts/try` (`research-screen-<kind>` builds the spec, then the screen runs once), `/api/alerts` (GET, POST), `GET /api/fundamentals/periods` | a page's own nightly screen outside Research saved as its "Alert me" saves it (Ranking, Fundamental prints, Heatmap conviction, Re-rate and Residence, Ratings, Short Interest, Trend Template, Setups Screener, Analogs, HARSI deciles, Pair Rank, Pair Screener, Correlation's Dislocations, Regimes, Earnings reaction) |
| `set_nightly_scan` | `/api/alerts/:id/update` | a Nightly Screen off or on (the site's pause), or renamed |
| `delete_nightly_scan` | `/api/alerts/:id/delete` | deletes a Nightly Screen with its history |
| `edit_list` | `/api/prefs/reit-viz:book`, `/api/baskets`, `portfolio-actions.addStocksToPortfolio` / `removeStocksFromPortfolio` | adds or removes names in the Book or a saved list (or a portfolio not imported yet) |
| `save_list` | `/api/baskets` (read), `/api/lists` (POST) | makes a saved list, renames one, adds or removes its pairs |
| `delete_list` | `/api/lists/:id/delete` | deletes a saved list by name and says what went |
| `save_daily_ranks_list` | `/api/daily-ranks/setups`, `/api/daily-ranks/setups/:id` | saves a Daily Ranks list or changes one |
| `mark_inbox` | `inbox-actions.markInboxRead`, `starInboxNotification` | marks the Inbox read up to an alert; stars or unstars one |
| `set_signal_read` | `signal-actions.getSignalTable`, `setSignalRead` | which way Signal Performance reads a signal |
| `set_tag` | `/api/ticker-labels`, `/columns`, `/values`, `/values/_bulk`, `/api/global-universe/live` | a tag of yours on names, or cleared; makes the column when asked |
| `set_classification` | `/api/tickers`, `/api/classification-overrides`, `/:ticker`, `/:ticker/delete` | a workbook name's classification, the person's own; `reset` drops it |
| `add_chart_note` | `/api/annotations` | a dated note on a chart |
| `delete_saved` | `POST /api/ranking-templates/:id/delete`, `scanner-template-actions.deleteScannerTemplate`, `DELETE /api/daily-ranks/setups/:id`, `/api/setups-log/:id/delete`, the pref `reit-viz:book:snapshots` | one thing a page saved deleted by its page's own delete, by id or exact label (a ranking template, a Scanner template you saved, a Daily Ranks list with its saved days, a Setups log with its month-ends, a snapshot of the Book); without one, the kind's saved ones listed |
| `set_tag_column` | `/api/ticker-labels`, `/api/ticker-labels/columns/:id`, `/:id/delete` | a tag column renamed, or deleted with its values, as the column's menu does (a built-in column, and the Book's, left alone) |
| `merge_lists` | `/api/lists/similar`, `/api/lists/merge`, `/api/lists/keep-both` | the Lists page's "Lists that look the same": the pairs, and Merge (the imported list's id kept, either list's name, either list's names or both, the other deleted) or Keep both |
| `edit_inbox_channel` | `inbox-actions.createInboxChannel`, `updateInboxChannel`, `reorderInboxChannels`, `deleteInboxChannel` | an Inbox channel made, changed (only what differs, as the Edit dialog and the row's switches send it), moved within its category or deleted, as In-App Channels' Channels tab does |
| `route_inbox` | `inbox-actions.setInboxRoute`, `copyInboxRoutes`, `setChannelRules` | a routing cell, Copy column, and rules added or removed, each save the channel's whole list of its tab's kinds, as In-App Channels' tabs send it |
| `mark_nightly_read` | `/api/alerts/hits/read`, `/api/alerts/hits` | the Nightly Screens' finds marked read, as the page's presses do: some by id, the ones a filter matches, or all |
| `set_setups_log` | `/api/setups-log`, `/api/setups-log/:id/update` | a Setups log paused, resumed or renamed, as the page's Pause and Resume do (resuming starts it again from today) |
| `edit_chart_note` | `/api/annotations`, `/api/annotations/:id/update`, `/:id/delete` | a chart's notes listed; one changed (Charts' own update: the text, day and colour whole) or removed |
| `exclude_names` | `/api/excluded-tickers/:namespace`, `/_bulk`, `/:ticker`, `/:ticker/delete` | hides names from the lists, or puts them back |
| `book_snapshot` | the prefs `reit-viz:book` and `reit-viz:book:snapshots` | the Book as it stands, kept under a day |
| `set_my_ranking` | the pref `reit-viz:weekly-ranks:rankings` | your own order of a group on Weekly Ranks, the group followed and today's order in its history, as the page saves it |
| `save_pair_composite` | the pref `reit-viz:pair-rank:composites` | a composite of Pair Rank's judges saved under a name (one of that name replaced, keeping its id), as the page's Save does |
| `set_rank_calls` | the pref `reit-viz:weekly-ranks:rankings` | your pins and ties on a Weekly Ranks ranking made, removed or noted, each logged, as the page's rows and note editor do |
| `restore_book` | the prefs `reit-viz:book` and `reit-viz:book:snapshots` | a snapshot, or the Book on a past day, put back as the Book, the Book as it stood saved first as a snapshot |
| `save_scan_setup` | `scanner-template-actions.listScannerTemplates`, `saveScannerTemplate`, `alert-scan-actions.scanTickers` | a Scanner template: the tests, their logic, timeframe and look-back |
| `save_ranking_template` | `/api/ranking-templates` | a Ranking page template: its metrics, which rank low first, weights |
| `log_setup` | `/api/setups-log` | starts a Setups log on a group |
| `run_now` | `/api/daily-ranks/setups/:id/run`, `/api/alerts/run`, `direction-actions.followDirectionRanks`, `/api/abs-direction/run`, `/api/setups-log/run`, `/api/vs-models/run` | starts one of the site's own scheduled jobs now and answers at once |

- `valuation_snapshot` ranks within `peers` or a saved `basket` when given, else the sub-industry, which is the
  workbook's under the saved classification overrides (`/api/classification-overrides`, which answers
  `{ overrides }`; applied by the pages' own rule, `lib/classOverrideApply`). Until 2026-12-25 the tools read that
  answer as the map itself, so `list_names`, `valuation_snapshot` and `screen`'s workbook filter grouped by the
  workbook's raw classification while the routes behind `relative_value`, `metric_cross_section` and
  `yield_sensitivity` applied the overrides. A route that doesn't answer the map is now an error.
- Batch 4's reads of the alert engine (2026-12-25) use the actions that throw, never the dashboard's own wrappers
  (`dashboard-actions`), which answer zeros when the engine is down: a count of 0 fires has to mean none fired. An
  action that answers `{ error }` beside an empty result (`countSymbolsByFilters`) is an error too.
- `alert_monitoring` and `listings` call only read actions: starting, stopping and running the scheduler, and deleting
  a ticker, stay off (§6). `alert_monitoring`'s `queue_tasks` (plan step C, 2026-12-26) is the Scheduler page's queue
  card for the `timeframe`'s tab, by its rules (`app/scheduler/_components/queueView.ts`). `data_health`'s
  `price_database` is the Price Database page's cards; the alert stack down is said there, and the rest still answers. Its
  `workbook_prices` is Data Management's "Workbook names' prices" and `uploads` its "Data sources", by their rules
  (`lib/workbookPricesView.ts`, `lib/uploadsView.ts`); `passing_names` adds the names that pass. `nightly_hits` reads `/api/alerts/hits` and never the route that marks hits read.
- `vs_models` reads the job's own stores by its key rule (`server/vsModels`): your rankings are one store for both
  data modes (`reit-viz:weekly-ranks:rankings`, `lib/rankingsStore`), the nightly readings one a mode (`modeKey`:
  Bloomberg's without a suffix). It normalises them with the page's modules (`lib/vsModels`, `lib/rankingsModel`).
  As first built it read the rankings under the mode's key too, so on production every ranking had its key for a
  name and no place of yours.
- `basket_index` with a `metric` is a plain average: `/api/basket/series` weights a metric only by a fixed `weights`
  array, which a saved list doesn't carry.
- `setups_log` answers an entry as logged. The forward record (how the calls did) is scored on the page from prices
  (`lib/setupsLog` `setupsLogRecord`): not in the tool yet.
- `basket_index` posts a saved list's own scheme (weighting, custom weights, vol look-back, rebalance) to both routes,
  as the basket charts do; names given without a list are weighted equally.
- `metric_cross_section` asks `/api/scatter` for one metric too (both axes), because `/api/metric/:metric/latest`
  doesn't say which day it read. Both routes carry a value forward inside its freshness window, so each value's own
  day comes from `/api/batch-trailing` (one day back, `end` = the day read) and a row dates the older ones.
- A workbook volume series (`classifyPriceSeries` = `volume`) carries a `note` in `list_metrics` and
  `metric_cross_section`: the site doesn't keep it up between uploads, and a FactSet workbook's dollar-volume rows
  are zero on all but its refresh days. `liquidity` is the tool for dollar volume. Retiring those rows is still
  decision 3 of `implied-cap-rate-removal-plan.md` (in Bloomberg mode they are real series).
- `price_bars` and `indicator_readings` take `hourly` (`/api/bars/hourly/:ticker`: finished candles at their open
  time, UTC). `price_bars`' `forming` is what Charts draws apart (plan step C, 2026-12-26): on 1H the store's hour in
  progress (`?forming=1`), else today's session from the live quote (`lib/liveBarFrom.ts`) folded into the week or
  month by Charts' own `withLiveBar`. It is never in `rows`, and no indicator reads it.
- Answers that name a stock carry `chart`, an address that opens it on Charts (`/?ticker=T#/`).
- A pair's ratio and a screen are the alert engine's own, on the alert database's bars, so they need the alert
  stack; the site's tickers go through `universe-actions.matchUniverse` first.
- `pair_readings` asks a bare expression as `expr > 0` (the scan reads comparisons) and answers its reading. A test
  answers `passes` and `operands`: each side's reading by the name it is written with (`operandReadings`). The
  engine's trace names a test's indicators only, so a price column (`close`) is read from the ratio's newest bar
  and a number has no entry. Until 2026-12-24 a test answered the first indicator's reading as its `value`:
  `close > sma(50)` gave the average where a reader took it for the close.
- **Jobs.** `start_job` runs any read tool with ten times its usual names (`screen`: 20,000, in engine calls of
  1,000; `pair_readings`: 600), no 100,000-character limit and 15 minutes a call to the site. Two run at a time, a
  finished one is kept two hours, all in this process's memory: a deploy forgets them.
- **`create_alerts`** builds the request the Scanner's "Create alerts…" dialog sends (`ScanAlertInput`), with each
  name's exchange and country from the alert database's listings, at most 50 a call (20 hourly). It can't be run
  as a job.
- **`edit_alert`** sends the whole alert back as loaded with what was asked changed, as the site's edit page does
  (`UpdateAlert` replaces an alert whole). The alert service doesn't parse a test, so new tests, or old ones on
  another timeframe, are first read by the engine on the alert's own stock (a pair's first leg): a test it can't
  read is refused and nothing is saved. An alert built from timeframe groups keeps its tests and timeframe.
  An edit leaves a paused alert paused: `UpdateAlert` doesn't touch the state.
- **`pause_alerts`** (2026-12-25) pauses or resumes alerts by id, as the Alerts page's own button does
  (`alert-actions.setAlertsPaused` → `AlertService.SetAlertsPaused`). A paused alert is kept and the checker never
  loads it (`stockalert/Claude.md`, "A paused alert"). It sends only the alerts whose state changes, names the ones
  already there, and takes ids only, never a search. `list_alerts` marks a paused alert and takes `state`.
- **`delete_alerts`** takes ids only, never a search. The alert service has no trash: its description tells the
  model to name the alerts to the person first and to delete only when asked.
- **`save_nightly_scan`** saves what the Scanner's dialog saves: `spec` (`ScanAlertSpec`, which the nightly run's
  `runSavedScan` reads) and `config.editor` (the Scanner's settings, so the Inbox card reopens the scan). It takes
  one flat list of tests over `tickers`, a `basket` (its names as they are that day) or `pairs`, in the alert
  database's spellings, at most 2,000. Explicit pairs reopen on the Scanner as one ratio group of their legs (the
  Scanner's own pair lists are a group or a portfolio); the nightly run keeps to the pairs given. A scan over
  filters or a portfolio, or with timeframe groups, is saved on the Scanner page.
- **`edit_list`** writes each list the way its page does. The Book is one saved blob: it is read, changed and
  written back with its change log extended by `lib/bookHistory`, as `bookStore.setBook` does (`changeBook`), and
  a new position is dated in the saved time zone (New York without one). A saved list goes back whole through
  `POST /api/baskets`, which keeps its pairs, Discord switch and import record (`keepListFields`); the alert app's
  copy follows within seconds (`server/lists/copy.ts`). A name added to the Book or a list has to be one the site
  can chart (a workbook name, or an exact hit of its symbol search). A browser tab that was open before the change
  and saves its own copy without reading again writes over it, as two tabs do.
- **Lists since the one-list change** (`valuation-alerts-and-lists-plan.md` part L). A portfolio row in the alert app
  that carries a saved list's id, or one of the Book's three, is viz's copy (`isListCopy`): `saved_lists` doesn't list
  it twice, and `edit_list` with `where: "portfolio"` changes the list (the copy refuses the old portfolio writes) or,
  for the Book's copy, says to change the Book. Only a portfolio not imported yet changes through the alert service,
  in alert symbols; once the import has turned `portfolio_writes` to refused, that call fails with the service's own
  message. A removed name that is a leg of one of the list's pairs is named (`still_in_its_pairs`): the Lists page
  keeps members and pairs apart too.
- **A valuation scan** (`valuation(key='…')` in a test): `save_nightly_scan` and `create_alerts` ask the engine about
  every name and leave out the ones it couldn't check, naming each with the reason, as the Scanner's dialog does
  (`withoutUnchecked`); a name the engine can't read a valuation on is no data on every check. On pairs (since
  2026-12-25) it is the first leg's valuation ÷ the second's, read only where both legs carry the series: the tools
  ask the Scanner's pairs mode (`pairScan`, `scanner-actions.runScan` with `pairs`) and leave out each pair it
  couldn't check, named as given. `edit_alert` reads a ratio alert's new tests on the pair itself, not its first leg.
- **`save_list`** makes a list as the Lists page does (`newListBody`, held to `lists-model.newList`; a new id, market-cap
  weights, no pairs, Discord off), with first members the site can chart. A rename or a change of pairs sends the
  stored list whole with that one field changed. Pairs keep their leg order and a pair is there once (`normalizePair`).
  It doesn't touch the Discord switch or the webhook: turning delivery on sends messages, and that stays on the Lists
  page. **`delete_list`** names any Daily Ranks list that read it, which then has no names.
- **`save_daily_ranks_list`** sends the editor's spec: the group (the workbook, the Book or a side of it, or a saved
  list by its id), the judging by its id (the route builds the rest: `normalizeSetupSpec`), `within` and the
  averaging. A change of name or of the on/off switch alone sends no spec, so the list's history goes on; anything
  else starts a new one, and the answer says so. A fixed set of names is made a saved list first: the editor's
  typed-names filter isn't sent from here. The ids are held to `DAILY_METHODS`.
- **`create_alerts` with `groups`** writes `mixedTimeframeParams` as the Scanner's dialog does (`alertConditions`, held
  to `scanAlertConditions`), and the alert's own timeframe is its quickest group's (`alertTimeframe`), which also
  sets the cap. A valuation test is checked group by group.
- **`mark_inbox`** moves the "all" view's read position, which the site and the phone share and which never moves
  back; `alert_inbox` still marks nothing read. **`set_signal_read`** changes how a signal's record is judged, not the
  record; the one verdict rule (`shared/signalStats.ts`) is untouched.
- **`macro_regimes`** (2026-12-25) sends the page's own spec: a preset from `REGIME_PRESETS` or a driver's
  defaults through `normalizeSpec` (`shared/macroRegimes.ts`), with the settings given on top, so a regime read
  here is the one the page would draw. Without names it lists the presets and drivers and asks the site nothing.
  The route answers every workbook name; the tool keeps the names asked for and the states the page shows (those that
  can occur and have days). `cross` sends a second regime as the page's Cross does (`spec2`), and the crossed table
  opens as the page's does, by today's spell at +1M; Validate and Sensitivity send the page's bodies and read their
  answers by the panels' rules (`lib/regimeChecks.ts`, step C 9).
- **`research_optimize` and `research_pages`** (2026-12-25) are the Research hub's tools: one set for every page,
  not a tool a page (`docs/mcp-full-app-plan.md`, B2). They took the place of `ma_cross`, `rsi_regime` and
  `oscillators`, whose runs, settings and answers they keep, and added the ROC optimizer.
  - `server/mcp/researchTools.ts` holds one entry a page (`OPTIMIZE`): the kind of its run in the worker, its own
    settings as a strict object whose defaults are the page's defaults module, how they become the page's run
    settings, and how a row is answered. `research_optimize` takes `page`, the names, what every run is asked
    (`frequency`, `period`, `target_return_pct`: left out, each is that page's own default) and `settings`, held to
    the page's object: a setting or a choice the page doesn't have is refused with the page's settings named,
    never dropped.
  - `research_pages` lists the hub's pages and verbs from `shared/mcpCoverage.json` (which tool runs each, or that
    none does yet), and a page's settings from its entry's own object: default, choices and a line each. Nothing
    is written twice. `mcp.test.ts` holds the pages `OPTIMIZE` runs to the ones the coverage list gives
    `research_optimize`, and every kind to one the worker has.
  - A page joins with: a defaults module the page's state reads, its run in `server/alerts/research.ts`, an entry
    in `OPTIMIZE`, and tests in `research-run` (the real engine) and `mcp.test.ts`.
- **ROC** (2026-12-25) is the fourth Research page, and the second whose run had to move.
  - The page's per-name Optimize run was written inside its component. It is `runRocItem` in
    `client/src/lib/rocEngine.ts` now, with only its exits changed (a skipped name is null, the row is returned, the
    sweep is handed in), and the page calls it on its own worker pool. Before the old block went, the two were run
    against each other on 500 inputs (five frequencies, both bases, the five signal types, threshold and band
    returns, two minimum holds, two date ranges, names with and without peers, too little history, no prices): the
    same answer each time. The settings are `client/src/lib/rocDefaults.ts`, which the page's state reads.
  - One signal type a run, as on the page: `zero_cross`, `threshold_cross`, `threshold_reversion`,
    `fast_slow_cross`, `slope_curvature`. The sweep leaves out a configuration with under three signals.
  - `now` is the page's: its reading on the name's best configuration, with the rate of change over that
    configuration's period (and its slow period on a fast/slow run), in percent.
  - The ROC page's minimum hold opens at 1 bar, MA Cross's at 0: each run takes its own page's.
  - Hourly bars came with B5 (below).
  - **The Grid Search** (2026-12-28, B5): `signal: grid` runs the page's Grid Search button in place of one signal
    type: every signal type at once over `grid_size`'s configurations (the page's Grid size menu: quick 16,
    standard 150, deep 374, exhaustive 2,881), on the same names, pairs, basket, metric and bars Optimize takes. Its
    per-name run moved out of the page as it stood (`lib/rocEngine.ts` runRocGridItem, which the page calls with its
    pool of workers; the sizes are `lib/rocDefaults.ts` rocGridConfigs) and runs in the worker as
    `research-roc-grid` (an entry's `kindOf`). Each configuration the page keeps (the 50 best with a signal) answers
    the Long and Short sides its grid table shows: signals, score, reached the target at 1M, 3M and 6M, the 3M average
    return and profit factor, and the date of each side's last signal. `grid_size` without `signal: grid` is refused.
  - **A metric, projected bars, pairs and a basket** (2026-12-28, B5): on Optimize, Screen, the saved screen and
    Evaluate, by the shared pieces RSI Regime uses (`server/mcp/researchInput.ts`, `researchSubject.ts`,
    `evaluateScope`). The page's own code already ran all four (`runRocItem`, `loadRocWork`, `rocEvaluateRun`): the
    runs hand it the Input Series, the basket and a pair's row.
    - `metric`: the ROC of a workbook metric, what followed on the price. On Optimize the relative basis still
      reads the name's peers.
    - `frequency: weekly_on_daily` or `monthly_on_daily`: the ROC on weeks' (months') closes, carried onto the
      days; a configuration starts max(period × 5, 21) + 126 bars in (period × 21 + 126 on months).
    - Pairs are the page's Pair Combo rows, on daily bars; a basket its Basket on "combined", on any of the five
      bars. Neither reads a metric nor, on Optimize, the relative basis (a pair and a basket have no peers).
    - **A pair follows the date range** (the page changed, 2026-12-28). The page read a pair on every day both
      legs have, whatever range was picked: its three pair branches took none. Each now cuts the ratio by the rule
      a name's bars are cut by (`pairInRange` in `lib/optimizerInputSeries.ts`, on `filterByDateRange`; "All" keeps every
      day, and a range with under a year of days is skipped as a name is). The tools take a `period` with pairs
      on ROC as elsewhere. The rule that refused one (`noPeriod` on a subject, `optimizerSubjects({ pairsAllDays })`)
      stays for a page found doing the same, with no page under it; `mcp.test.ts` holds it directly.
    - **Z-Score and Momentum: a pair follows the date range** (the pages changed, 2026-12-28). Both read a pair
      on every day both legs have, in the Optimize run (`runZscoreItem`, `runMomentumItem`) and in Evaluate. Each
      now cuts the ratio by `pairInRange`, as ROC and Oscillators do. Under a year of days in the range is skipped
      as a name is (Z-Score's Evaluate keeps its own floor of fifty days, on the days it reads). Combo already
      clipped a pair by its range.
    - **Dual MA** (2026-12-28) takes a metric on the four tools (the averages read the metric, the trades the
      price), pairs and the names as one basket on Optimize, and a basket on Evaluate. The page's Evaluate has no
      pair and its Screen needs single names, so those tools say so. The page has no date range, so a pair and a
      basket run on every bar, as a name does. The Optimize row's bars and its reading now (position, last
      entry) are read on the row's own series (a pair's ratio, the basket's index on the run's bars), and the
      reading is answered only where it reproduces the sweep's own best statistics. A refusal of pairs or a
      basket now names what the page does take.
    - **TVA** (2026-12-28) takes pairs and the names as one basket on the four tools. A pair is the page's Pair
      Combo row: the ratio with the first leg's volume, on daily bars (the load reads a pair so whatever bars are
      picked), and the run hands the load the date axis as the page does. A basket is its Basket on "combined",
      on daily, weekly or monthly bars. Its input is a price series, never a workbook metric, so there is no
      `metric` setting.
    - **TVA: a pair's first leg takes the price store's volume** (the page changed, 2026-12-28). For a pair the
      page read the first leg's volume from the workbook alone, and the workbook carries no daily volume for
      most names, so on production nearly every pair was skipped ("no leg A volume") and Evaluate answered a
      record with no signal in it. A name already fell back to the alert price store's volume by date; a pair's
      first leg now does the same (`fetchYahooVolumesByDate`, in the Optimize load and in Evaluate). The
      workbook's volume still comes first. Where neither has any, the Optimize load skips the pair with its
      reason as before, and Evaluate says so, as it does for a name.
    - **TVA: a pair follows the date range** (the page changed, 2026-12-28). TVA read a pair's ratio on every
      day both legs have while it loaded leg A's volume inside the date range only, so the bars before the range
      were read with no volume. Its Optimize load (`loadTvaWork`, which its Screen and nightly screen read too)
      and its Evaluate now cut the ratio by `pairInRange`: the ratio and leg A's volume are on the same days.
      Under the page's floor of daily bars inside the range a pair is skipped, as a name is.
    - **Another price series** (2026-12-28, B5): TVA and Dual MA take `price_series` on their four tools (close,
      hl2, ohlc4, heikin, log: the Input Series picker's price choices, `PRICE_SERIES` in
      `lib/optimizerInputDefaults.ts`), read as the page reads it: `withPriceVariant` on a single name's bars, so
      TVA's oscillator and what followed it, and Dual MA's averages and trades, are on that series. A pair's ratio
      and a basket's index are read on the closes whatever the picker says, so they refuse one, and on Dual MA a
      metric and a price series are one choice. The worker's spec carries `priceSeries`; the Screen's spec is the
      page's own (TVA's `variant`, Dual MA's `inputSelection`), and a saved screen reopens the page on the series.
      The answer says what the series is (`price_series_note`); on log a return is the log's change, as on the page.
    - **Combo** (2026-12-28) takes the projected bars on the four tools, and pairs and the names as one basket on
      Optimize and Evaluate; its Screen needs a single-name scope on the page, so those tools take names alone.
      On projected bars the triggers and filters read the finished weeks' or months' readings carried onto the
      days, against the day's price. The page runs a pair on daily bars alone and already cuts its ratio by the
      date range; a basket runs on any of the page's bars. No page code changed.
    - **Z-Score and Momentum** (2026-12-28) take the projected bars on the four tools, and pairs and the names as
      one basket on Optimize and Evaluate. Their Screens need a single-name scope on the page, so those tools take
      names alone. Z-Score reads a pair's ratio or a basket's index itself, whatever metric the page holds: a
      subject's rule can refuse on the settings as given (`ownSeries`: a metric named with a pair) and settle the
      settings the page reads (`settle`: the price), so the answer and the configuration's name say the ratio.
      Momentum has no estimate on a pair or a basket: Optimize's row says `estimate_read: false`, and Evaluate
      refuses `mode: revision` there.
    - **Slow Stochastic and HARSI** (2026-12-28) take a metric, pairs and the names as one basket on the four
      tools. Both pages already cut a pair's ratio by the date range. They offer a pair and the combined basket
      daily bars alone (the basket's daily bars are loaded and nothing is resampled), so another frequency is
      refused for either (`optimizerSubjects({ basketDaily: true })`); a metric runs on daily, weekly and monthly
      bars, the page's three. The runs hand the pages' own loaders the Input Series and the basket, and their
      sweeps the price beside a metric's series (`priceCloses`), as the pages do.
    - **Momentum and Combo on a metric** (2026-12-28): the four tools take `metric`, the page's Input Series on a
      workbook metric; Momentum's momentum and every Combo leg read it, what followed is read on the price. Optimize
      hands it to the page's run in its Input Series (Combo loads it for many names in one batch first, as its page
      does), Evaluate as `inputMetric`, and the Screen saves it as each page's "Alert me" does: in the settings'
      Input Series, and Momentum's beside them as `metric`. A saved screen reopens the page on it. A pair or a
      basket runs on the price, so a metric with one is refused. No page code changed.
    - **Hourly bars on Oscillators, ROC, Slow Stochastic and HARSI** (2026-12-28): research_optimize and
      research_evaluate take `frequency: hourly`, the pages' own Frequency button. The page's own load reads a name's
      60-minute bars from the price store (`lib/hourlyBars`: adjusted by each session's dividend factor, labelled
      `YYYY-MM-DD HH:MM` in New York time, a name under 700 bars skipped) and its sweep counts a horizon at 7 bars a
      session (`barsPerDay`, which the worker adds where the page's handler does: Slow Stochastic and HARSI; ROC's
      run and Oscillators' settings carry their own). The answer says so (`hourly`). As on the pages: single names
      on the price (a pair, a basket or a metric is refused, `hourlyRefusal` in `server/mcp/researchInput.ts`), and
      ROC's relative basis is refused there (the page offers it on hourly bars but runs them absolute: the peers'
      median is daily). The Screen and the saved screen take none: no nightly screen runs hourly bars, and each
      page's Alert me refuses an hourly run. A page whose tools take none says which do. Z-Score and Momentum have
      no hourly bars (the coverage list had said they did); RSI Regime (H and D/H) and MA Slope have them (below).
      An hourly run takes at most 60 names, as these pages' do (`HOURLY_MAX_NAMES`, checked before a bar is loaded):
      start_job's 400 are refused there (`hourlyCapRefusal`). MA Slope's runs have no cap (`hourlyAnyNames`).
    - **RSI Regime's hourly bars, H and D/H** (2026-12-28): research_optimize takes `frequency: hourly` (the RSI on
      hourly bars) and `daily_on_hourly` (the daily RSI, on the whole daily history, read on each hourly bar from the
      session's last bar on), which the page's own run (`runRsiRegimeItem`) reads as it does. Its hourly load
      (`lib/hourlyRsiData`) labels a bar by its session day and takes no date range: the answer says both (`hourly`,
      and `period` "none: …"), and a period asked with them is refused. Its Evaluate has no hourly run (on H or D/H the
      page's Evaluate reads the daily RSI on daily bars), so research_evaluate refuses them, saying so; the Screen takes
      neither. The same single names on the price as the other four.
    - **MA Slope's hourly bars** (2026-12-28): its four tools take `frequency: hourly`, which the page's own loader
      reads (`lib/maSlopeData`, for its Scan, Deep Dive and nightly screen alike): the closes as they come, each dated
      by its session day, a name under 250 bars skipped with the page's reason, and the horizons in its hours (1D, 2D,
      1W, 2W, 1M; 1M is 130 bars). Its Alert me takes hourly bars, so the Screen and the saved screen do too: the
      first hourly screen. Every other page's Screen refuses hourly bars and names MA Slope's. Single names on the
      price. No worker or page code changed.
    - **MA Slope's Shootout** (2026-12-28, B5): `shootout: true` on research_optimize runs the page's Shootout button
      (`research-ma-slope-shootout`): `runMethodologyShootout`, the deep dive once for each of the page's seven ways of
      measuring a slope (`SHOOTOUT_COMBOS`), on the deep dive's own grid and settings. The page wrote those settings
      out again for its Shootout; it now reads `deepDiveGrid` as its Deep Dive does (the two held equal on 288
      settings first). Each way answers what the page's summary shows (ranked, the holdout's confirmed, rejected and
      not called, the median holdout edge) and its best configurations in the deep dive's own rows (`slopeConfigOut`
      in the worker, `slopeConfigRow` in the tool). The ways set the measure, the normalization and the threshold mode,
      so `asked` leaves those out. Any of the page's bars, a metric too.
    - **Finished weeks and months on the projected bars** (the page changed, 2026-12-28). The page's own week
      resampler kept the week (month) still forming, so a cross made mid-week sat on the newest bar, moved a bar
      forward each day and could vanish, and a nightly screen saved on those bars posted it again each night (its
      key carries the cross's bar). `downsampleWeeklyLocal` is the shared `weeklyDownsamplePrices` now, as RSI
      Regime's projected bars are: the one period rule, finished periods only. Before the copy went, the two
      were run against each other on 800 series (weeks and months, gaps, weekend sessions) with the forming
      period kept: the same grouping each time. A screen saved on those bars before the change fires on finished
      weeks from its next run.
    - A saved screen reopens the page in that mode, on that Input Series and frequency, with the signal type and
      the wait; the page's own saved state has always carried its pair list.
    - Checked on the real runs: every Evaluate signal on a metric, on pairs, on a basket and on the projected
      bars counted again from the series with what followed it; the Screen's firing series with the bar and the
      side of the last cross; Optimize's counts for every configuration listed, and a side's return a month on
      held to the price after a metric's signal and to the ratio's own on a pair.
- **Slow Stochastic, TVA and Dual MA** (2026-12-25) are the fifth, sixth and seventh pages.
  - **Slow Stochastic** and **TVA** needed no move: each page's load and sweep were modules already
    (`loadSlowStochSeries` + `runStochOptimizer`, `loadTvaWork` + `runTvaSweep`), and the page's run is the two
    calls. Their settings are `slowStochDefaults.ts` and `tvaDefaults.ts`, which the pages' state reads.
    - Slow Stochastic: `signal` (one a run), `grid` (quick, standard, deep: 720 configurations in the zone, about a
      second a name), `close_only`, `min_hold_bars`. `now` is %K, %D and the reading on the best configuration.
    - TVA: three switches, one a signal type; with none on the call is refused. The sweep keeps a name's six best,
      so `top` is at most six. It reads volume: a name the page skips comes back in `skipped` with the page's own
      reason ("insufficient history", "no volume…"). `now` is the oscillator, its bull and bear pressure, and
      BULL / BEAR by the oscillator's sign.
  - **Dual MA** is a trade backtest, not signals against a target: the best configurations by Sharpe, each with
    its trades, returns, drawdown and buy and hold. Its per-name Optimize run was written inside the page; it is
    `runDualMaItem` in `client/src/lib/dualMaEngine.ts` now, exits only changed, and the page calls it. The old
    block and the module were run against each other on 324 inputs (five frequencies, two grids, four input
    series with a metric among them, two date ranges, single pairs and combo pairs): the same answer each time.
    - The page has no date range (it reads every bar since 2000) and no target, so `period` and
      `target_return_pct` are refused for it with that reason, and `research_pages` says "none" for both.
    - `now` is the best configuration's open position and last entry, read by the page's Screen row
      (`dualMaScreenRow` on `loadDualMaSeries`); it is given only where that reading's backtest is the grid
      search's own (same trades, Sharpe and total return). `research-run` holds every configuration's numbers to
      `runBacktest` on that series.
    - `grid_size` is the page's own count of its grid; a configuration whose trigger isn't shorter than its bias
      isn't traded. The deep grid is some 66,000 configurations: about half a minute a name.
    - The page's `DEFAULT_CFG` is `dualMaDefaults.ts` now.
  - `OPTIMIZE` entries can say they take no period or no target (`noPeriod`, `noTarget`), refuse settings that
    don't make sense together (`refuse`), and carry their own caution.
  - **The range a page opens on** (2026-12-25). Slow Stochastic, TVA, HARSI and Combo opened with 10Y lit and a range
    from 2000 to today, and Momentum with 10Y lit and no start at all, as RSI Regime and Oscillators had: a first
    run read every bar there was until a preset was pressed, and a nightly screen saved then was saved as a custom
    range. Each opens on its lit preset's range now. `research-run` reads every page that has a date preset and
    fails on one whose opening range isn't that preset's.
- **Range** (2026-12-26) is the thirteenth page: its Single mode, a name at a time. The single run was inline in
  the page: it is `rangeSingleRun` in `client/src/lib/rangeEngine.ts` (only its exits changed: the page's progress
  line is a callback, and what it handed its worker is returned), with the page's settings and choices in
  `rangeDefaults.ts`, which `rangeEngine` reads for the horizons. Old lines against new on 288 runs (three bar sizes,
  four input series, three sets of indicators, with and without walk-forward, names with and without history): the
  same payload, bit for bit, and the same refusal messages.
  - The answer is a name's long and short ranges (two or three indicators' buckets), strongest first, each with the
    bars in it, its mean and median return, the lift over every bar's mean, when the name was last in it and whether
    it is in it now. With walk-forward each range is read again on the bars it wasn't found on (`unseen`).
  - No date range and no target. The indicators are the six the page opens with unless others are asked (below).
  - `last_in_it` is the last bar in the range that already has an outcome, so it can be months old while
    `in_it_now` is true: the tool's text says so.
  - **Its other modes** (2026-12-28, B5). The page's Pair, Pair Combo, Pool and Basket runs were inline too: they are
    `rangePairRun`, `rangePairComboItems`, `rangePoolItems`, `rangeBasketRun` and the pool's payload `rangePoolPayload`
    in `rangeEngine.ts`, which the page calls. Pairs each are its Pair (the ratio of the legs' prices, daily), pairs
    with `pool: true` its Pair Combo, names with `pool: true` its Pool (its Basket stock by stock is the same run on
    the basket's names), `as_basket` its Basket combined. A pool's range lists the names (pairs) in it now
    (`names_in_it_now`) and has no walk-forward split, as on the page.
    - Two things the page did that changed. Its loads put a pool's names in the order their prices arrived, so a
      pool's sums moved in their last digits with the network: they keep the order asked now (the nightly screen
      already did). Its Basket combined handed `getBasketOhlc` the ticker list where it takes a basket, so the server
      read no names and the mode always ended "Insufficient history": the basket is built as the other optimizers
      build theirs (`buildBasketOhlc(basketTickers, baskets)`).
    - A metric or another price series (the page's Input Series) on a name and a pool of names, on Optimize and on the
      Screen and its saved screen (the page's Alert me is its Pool's). The page's restore read only the close and a
      metric back, so a workspace or a saved screen on hl2 reopened on the close: it reads the price series too now.
  - **Its other indicators** (2026-12-28, B5). `indicators` on Optimize, the Screen and its saved screen: a list of
    up to 12, each a kind from the page's Add menu (`INDICATOR_KINDS`, moved to `rangeDefaults.ts`, which
    `rangeEngine` re-exports) with the editor's fields for it (periods, averages, the slope's lookback, HARSI's eight,
    and the timeframe), each left out at the page's default. `rangeIndicatorsOf` makes the page's own Indicator
    objects: its Add menu's `createIndicator` with the fields set, labelled as its Save labels one, under fixed ids
    (`open-1`, …), so the same ask is the same spec. The six it opens with, however written, leave the spec as it was.
    A field a kind doesn't read and fewer indicators than `combo_size` are refused (the latter in the page's words);
    an average's own options (T3's, ALMA's, FRAMA's, LSMA's) stay at the page's defaults. A saved screen reopens with
    the indicators asked, all selected. No page code changed.
- **Pair Optimizer** (2026-12-26) is the fourteenth page, and the first whose rows are pairs. Its analysis of one
  pair was inline in the page: it is `runPairAnalysis` in `client/src/lib/pairOptEngine.ts` (only its exits changed:
  the page hands it its saved lists and its worker pool's sweep), and the scan's pair list is `scanPairsOf` there.
  The page's settings and choices are `pairOptDefaults.ts`. Old lines against new on 1,215 pair analyses (three bar
  sizes, both spreads, the three signal words, two metrics, names with and without history) and 12,000 pair lists:
  the same answers.
  - `pairs: groups` is the page's scan: every two of the names given that share a `group_by` value, the pairs that
    scored kept, best first, `max_pairs` of them listed (the page lists all). `pairs: pair` is its manual mode:
    exactly two names, A then B, kept whatever it scored. The answer says how many pairs were read and how many
    scored (`pairs_read`, `pairs_with_a_score`).
  - A row is a pair: its score, best z-score window, half-life (in the run's bars), ADF p-value, Hurst exponent, and
    each side that had signals. A buy is long A and short B, read on the page's hedged price (A's price less B's,
    each set to 1 on the first day both have, plus 1); a horizon past the newest bar is read to the newest bar.
  - No date range. Not offered: a saved list as one leg, the band return measure, the W/D and M/D frequencies.
  - Found on the way, the page's and not changed: the hedged price nears zero where the second leg has far outrun
    the first over a long history, and a mean return on it is then huge. The tool's caution says to read the
    medians first.
  - `OPTIMIZE` entries can add what a run says of itself as a whole (`summary`), and `refuse` is asked again with
    the names (one pair that isn't two names never reaches the worker).
- **Fractal Trendline backtest** (2026-12-26) is the fifteenth page. Its scan of one name was a module already
  (`atlScanItem` in `client/src/lib/autoTrendlineEngine.ts`, which the nightly screen's adapter calls too), so
  nothing of the run moved: the page's settings, its horizons, its cross kinds and its length-list rule
  (`parseNList`, moved as it stood) are `autoTrendlineDefaults.ts`, which the page and the engine read.
  - A row is one fractal length and one kind of cross (breakout, bounce, rejection, breakdown: the page's words):
    how many crosses, and at the horizon the share after which the price was the trade's side of its entry, with
    the average and median return signed to the trade, the last cross and the bars since. A name's rows come in the
    page's opening order (that share, highest first). `sweep: true` reads each of `lengths`.
  - No date range and no target. A name the scan skips carries the scan's reason; a name none of whose kinds came
    often enough, which the page lists nothing for, says so.
  - Not offered: a pair, a set of pairs or a saved list as one series, a metric in place of the price, and the
    table's own filters.
- **PCA** (2026-12-26) is the sixteenth page, and the last with an Optimize: every Research page that has one
  runs through `research_optimize` now. It isn't a sweep: one principal-component analysis of the whole group.
  - The page's workbook-sized run (Fundamentals, and Factors, Clustering and Residual on price) was inline in the
    page: it is `pcaWorkbookRun` in `client/src/lib/pcaRun.ts` (only its exits changed: progress and the cancel are
    the caller's, and what the page set in its state is returned). The page's settings, limits, candidate metrics and
    its weekly min-obs rule are `pcaDefaults.ts`. Old lines against new on 1,170 runs (five sets of names, the four
    modes, daily and weekly, both standardisations, components, clusters, three bars for min obs, three sets of
    metrics): the same results, progress and refusal messages.
  - The answer is a row a name (its loadings on the first components; its cluster; its residual's s-score, half-life
    and factor betas, in the residual table's opening order; or its scores in Fundamentals) and `group`: the names
    kept, the observations and their dates, the variance each component explains, the clusters' sizes, each
    metric's loadings.
  - The window is the one every name kept shares, so one short history shortens it for all; the tool's text says so.
  - Daily and weekly only (`frequencies` on an `OPTIMIZE` entry; monthly is refused). No date range and no target.
  - Not offered: the charts.
  - **Its other runs** (2026-12-28, B5 and B6's PCA). The page's run on a metric's changes and its group run were
    inline too. The first is `pcaMetricRun` in `pcaRun.ts`, beside `METRIC_MIN_COVERAGE`. The group run's page side
    (the workbook names' closes it gathers, `pcaGroupGiven`, and how it reads the answer, `pcaGroupResult`) is there
    too, and its worker's run (the store's bars, the alignment, the factoring) is `pcaGroupCompute` in
    `client/src/lib/pcaGroupRun.ts`, which loads only `pcaMath` and the bar loader, as the worker did; the worker
    calls it. The threshold past which the page sends workbook names to the group run is `PCA_GROUP_RUN_NAMES`
    (`pcaDefaults.ts`). The worker's `research-pca` picks the run as the page's does: a metric (`metric`, `change`)
    runs its changes on the workbook names, a name outside the workbook or more than 150 names go to the group run,
    and the rest run on the page's own. The answer's `group.run` says which ran, and a name left out says why in the
    page's own words (no prices, a short history, stopped trading, the metric too sparse or too thin).
    - Fixed in the page: the group run kept the workbook names in the order their closes arrived, so the group's
      columns, and a component's sign, could move from one run to the next. They keep the order asked now.
  - `research_pages` says "this page has no Optimize" for a page without one, where it said no tool ran it yet.
- **`research_screen`** (2026-12-26, `server/mcp/researchScreen.ts`) is the hub's Screen: which names fire one
  configuration now. On the page it is "Screen this config"; the nightly screens already run it for every page
  (`server/alerts/adapters.ts`) from the spec the page's "Alert me" saves. So no run is written for it: the tool
  builds that spec and tries the page's nightly kind. Nothing is saved, recorded or posted.
  - A page joins with one entry in `SCREENS`: its nightly kind, the configuration's settings (a strict object, each
    default the page's), the configuration's name, and the spec, built by the page's own spec builder from the page's
    defaults and what was asked. The builder is a pure module the page's "Alert me" calls too, so what is tried is
    what the page would save.
  - Every screen is asked the bars, the range the indicator is read over, and how recent a signal has to be:
    `fired: recent` with `within_bars` (the page's own count unless given) or `latest_bar`.
  - **RSI Regime** is the first page. Its "Alert me" spec, the name of a screened configuration and the save
    dialog's line were inline in the page: they are `rsiScreenSpec`, `rsiScreenOf` and `rsiScreenSummary` in
    `rsiRegimeDefaults.ts`, where the categories and the four crossings moved too (the sweep and the engine re-export
    them). Old lines against new on 20,000 inputs: the same spec, label and line, key for key. The input the
    optimizers open on is `optimizerInputDefaults.ts`.
  - `research_pages` lists a page's Screen beside its Optimize (`screen`: what a configuration is, what every screen
    is asked, its settings), and `screen_runs_on` names the pages.
  - Checked on the real adapter: seven configurations' hits, dates and bars-ago counted again from the test site's
    closes (the RSI, the signal's last occurrence).
  - **Oscillators and Slow Stochastic** (2026-12-26) joined the same way. Each page's "Alert me" spec is a pure
    function in its defaults module (`oscScreenSpec`, `slowStochScreenSpec`), with the configuration's name by the
    rule its sweep uses (`stochCfgLabel`, `ewoCfgLabel`, `slowStochCfgLabel`: the sweeps call them) and the screen
    of a configuration (`slowStochScreenOf`). Old lines against new on 20,000 inputs: the same specs, labels and
    lines. Oscillators takes both families (the Stochastic's two signals, closes alone; the EWO).
  - What the optimizer pages share is `lib/screenAlertDefaults.ts`: a saved screen never keeps "all rows" (it is
    saved as fired recently), and the save dialog's line.
  - A defaults module may load other defaults modules, and nothing else: `mcp.test.ts` follows the chain.
  - Checked on the real adapters: %K's crossings of the two levels counted again from the test site's bars for both
    pages (names, dates, sides, bars ago), and the other signals and the EWO held to each page's own firing.
  - **ROC, TVA and HARSI** (2026-12-26) joined the same way: `rocScreenSpec`, `tvaScreenSpec`, `harsiScreenSpec`
    in the pages' defaults modules, each beside the configuration's name by the sweep's rule (`buildConfigLabel`,
    `tvaCfgLabel`, `harsiCfgName`, which the sweeps call) and the configuration of what was asked (`rocConfigOf`,
    `tvaParamsOf`; HARSI's is the page's own parser, `parseHarsiConfig`, moved as it stood, on the grid the page
    opens with). Old lines against new on 20,000 inputs: the same specs, names, keys and parses.
    - ROC's period is `roc_period`: `period` is the date range, for every page. A test keeps a page's setting from
      taking a word the tool's own arguments use.
    - A defaults module may also load `lib/forwardReturns` (ROC's names use its percent format), which loads
      nothing itself: the test holds it to that.
    - Checked on the real adapters: ROC's zero crosses, level crosses and reversions counted again from the closes;
      TVA's regime flips and HARSI's level crosses counted again from the engine's lines; the other signals, weekly
      and monthly bars held to each page's own firing.
    - Two faults of the pages found on the way were fixed on 2026-12-26, on the pages themselves:
      - ROC's two reversion signals sat on the other side in lib/rocSweep's lists (which the Long / Short rows, the
        Grid Search, the Screen and its nightly alert read) from the one their detector and label give them
        (lib/rocSignalDetect). The lists follow the detector now: the bounce back inside −threshold is long, the
        fall back inside +threshold short. Which names fire didn't change; a saved screen's arrows on a reversion
        did, and its Inbox keys (name, configuration, date) didn't, so nothing is posted twice.
      - TVA's "Bull / Bear Divergence" could not fire (bull pressure is the smoothed oscillator plus the multiplier ×
        its deviation, bear pressure the same minus it, so they don't cross). The type is gone from the page, the
        sweep and both tools; a saved run or screen that names it finds no signals, as before.
  - **Momentum, Z-Score, Combo and Dual MA** (2026-12-26): the Screen on their Evaluate tabs.
    - Momentum, Z-Score and Combo save one shape (`lib/screenAlertDefaults` `evalScreenSpec`: names, one
      configuration, its name, the page's run settings, the firing window), which one nightly adapter reads. Each
      page's name for a configuration (`momScreenLabel`, `zScreenLabel`, `comboScreenLabel`) and its Evaluate inputs
      as a configuration (`momEvalCfg`, `zEvalCfg`, `comboEvalCfg`) are in its defaults module, moved as they stood.
    - Combo's triggers and filters (`buildTriggers`, `buildFilters`) moved from the sweep to its defaults module
      unchanged, so the tool names them as the page does and refuses one that isn't there. A trigger has to be
      named (the page opens with none picked); the side is the trigger's own unless given.
    - Dual MA has no date range (`noPeriod`: a `period` is refused); its "within" is the tool's "recent"
      (`dualMaScreenSpec`). A trigger no shorter than its bias is refused, as the sweep doesn't trade one.
    - A configuration's side is `signal_side`: `side` is the tool's own word (keep the long or the short hits).
    - The hub lists no Screen for Dual MA, Z-Score and Combo, so the coverage list has no Screen line for them;
      their nightly kinds are marked saved.
    - A setting may be a list of text (Combo's filters), and may be left out (Combo's side).
    - Checked on the real adapters: Momentum's return crossings counted again from the closes; every other case
      held to the page's own evaluator and firing rule, name by name, on daily, weekly and monthly bars.
  - **MA Cross, Gap Fill, Fibonacci and MA Slope** (2026-12-26): the first pages whose Screen isn't "fired within
    N bars".
    - Such a page says so (`noFired`, with what it reads in its place): `fired` and `within_bars` are refused for
      it, the answer's `asked` carries neither, a row's date is `date` (not `fired_on`), and each row says what was
      found (`found`, the nightly hit's own line: `says`). `research_pages` shows `fired: "none: …"` for it.
    - MA Cross (`maCrossScreenSpec`): the optimizer's run as the page holds it and one configuration to read out
      of it by its name, which the sweep and the tool both build (`maCrossLabel`, `maPriceCrossLabel`). The
      configuration has to be one the sweep reads (`fast` 10, 20 or 50; `slow` 50, 100 or 200; a price cross's even
      `length`), or the nightly run would find nothing under that name. `cross: fresh` is the page's "firing now"
      (crossed within the engine's window: 63 bars for two averages, 21 for the price against one), `standing` its
      "in direction". Two average types make the run sweep every type against every other, as the page's "all"
      scope does.
    - Gap Fill (`gapFillScreenSpec`), Fibonacci (`fibScreenSpec`, names on the price) and MA Slope's Scan on one
      fixed configuration (`maSlopeScreenSpec`, `maSlopeScanMode`, which the page's Scan builds its mode with too).
      Gap Fill and Fibonacci have their own date menu (`periods`: `lib/scanScopeDefaults` `SCAN_DATE_PRESETS`, held
      to `lib/datePresets`); MA Slope has no date range.
    - A saved scanner screen reopens its page under the page's own preset key (`presetKey`) with the page's own
      state (`config`): a group scope of the names typed (`typedNamesScope`: a blank start, nothing picked, each
      name typed), or MA Slope's "Ticker list" scope. The page's own basket narrowing is kept apart from that state
      and still applies when the page opens.
    - MA Cross's nightly kind wrote its signal's figures, an object, straight into the hit's detail, which read
      "[object Object]" on the Inbox card. Fixed on 2026-12-26: the page's table, its Screen and the nightly kind
      word them with one function (`lib/maCrossDefaults` `maSignalDetailText`).
    - Checked on the real adapters: MA Cross's sides and fresh crosses counted again from the closes on simple
      averages; Gap Fill's open gaps counted again from the bars of a name with jumps in it; Fibonacci held to the
      page's scan and table filter; MA Slope's hits held to the fresh turns of the page's scan.
  - **The Reversion Scanner and Fractal Trendline** (2026-12-26).
    - The Reversion Scanner (`lib/scannerDefaults` `scannerScreenSpec`; the pair alert's rule moved there from
      `lib/scannerPairRow`, which re-exports it): singles, or every pair of the names with the pair rule. Pairs
      grow with the square of the names, so a call takes at most 80 names for them (`refuseAsk`, which reads the
      bars and how many names were asked for); weekly bars are singles'. Its name carries how many names
      (`label` is handed the count). The page's own note that its rankings showed no edge is said with every
      answer (`caution`).
    - Its saved screen reopens the page on the names as a group scope with the mode, the bars (written only when
      weekly, as the page saves them), the sample floor and the pair rule. The page's template apply restored
      neither the bars nor the pair rule until 2026-12-26 (the workspace restore did): fixed on the page.
    - Fractal Trendline (`lib/autoTrendlineDefaults` `atlScreenSpec`) keeps "fired within N bars": the table's
      "Live only" window. That window starts at one bar on the page, so `fired: latest_bar` isn't offered
      (`noLatestBar`). The names run as the page's list scope, on the price, without column filters; the saved
      screen reopens with "Live only" on and that window.
    - Checked on the real adapters: the scanner held to the page's own row for each name and pair, the table's
      "hide small" rule and the pair rule's strongest few; Fractal Trendline's rows counted again from the bars
      with the door's crosses on daily bars, and held to the page's scan on weekly and monthly ones.
  - **The Pattern Screener** (2026-12-26): its Universe scope on the names given (`lib/patternScreenDefaults`
    `patternScreenSpec`; the pattern list, the channel types and the detectors' opening settings moved there from
    the page and the engine, which re-exports the list). The tool's `frequency` is the detectors' bars; the patterns
    and channel types are named by id and refused when unknown. A saved screen reopens the page with those settings
    on the Universe scope pinned to exactly the names (`scopeDef` with an exact `universePin`, as a template's saved
    list is). Checked on the real adapter: every hit listed is one the page's own scan and table filters show.
  - **Range and Macro Sensitivity** (2026-12-26).
    - Range (`lib/rangeDefaults` `rangeScreenSpec`; the indicators' types, names and constructors moved there from
      `lib/rangeEngine`, which re-exports them): the names given are searched as one pool, as the page's Pool and
      Basket runs are, on the six indicators the page opens with, and a name is listed for each of the 25 strongest
      long or short bands its newest bar sits in. The indicators carry fixed ids (`rangeOpeningIndicators`): the
      page's own are stamped with the time, and a spec that differed on every build could never be read again by
      asking again. A saved screen reopens the page on the names as a list run name by name, with those six
      indicators selected and the search's settings.
    - Macro Sensitivity (`lib/macroSensDefaults` `macroSensScreenSpec`; the page's menus are resolved by
      `macroSensEffective`, which the page calls too: bars never shorter than the factor prints on, the two
      windows, the control's symbol). The factor is a macro catalog id or a symbol; the catalog's entry, which the
      page holds beside the id, is read off `/api/macro/catalog` before the spec is built (`prepare`, a step a page
      can add: what it needs of the site, joined to the settings). `period` is the page's Lookback. Quarters are
      this page's alone (`frequency: quarterly`; every other page refuses them). A saved screen reopens the page
      with the factor, the bars, the control and the windows, on the names as a template's exact saved list
      (`universePin`), which the page runs as its targets.
    - Checked on the real adapters: Range's hits held to the pool search asked directly, and each bucket counted
      again from the name's own readings; Macro Sensitivity's hits held to the page's own row of each name, and
      where no control stands beside the factor counted again from the closes (the rolling slope of the name's
      log returns on the factor's changes, and where the newest stands among them).
  - **Levels & Trendlines** (2026-12-26): the breaks the page's nightly alert reports (`lib/levelsDefaults`
    `levelsScreenSpec`), on the Universe scope as a frozen list of the names.
    - The detectors' opening configs moved there as they stood (`KEY_DEFAULTS` from `lib/keyTechnicals`,
      `DEFAULT_SR_CONFIG` from `lib/srLevels`, `TrendlinesPanel` from `lib/trendlines`; each re-exports its own),
      with the page's opening values and the builders the page now calls: the S/R, trendline and MACD configs from
      the knobs as typed, which detectors are on, the alert's name and its summary.
    - It keeps "fired within N bars": the page's Lookback, which counts from 1, so `fired: latest_bar` is a
      Lookback of 1 and `within_bars: 0` is refused. `period` is the page's date preset.
    - The page's "Alert me" passed no preset key and no state until 2026-12-26, so its nightly screens opened the
      page as it stood. It now passes the page's templates' key and the page's saved settings without the date
      range's two days (`levelsAlertConfig`), and the page's restore measures a preset's range from the day when a
      state carries the preset alone. A screen saved here reopens the page on the names as a group of typed names,
      with the bars, the preset, the window and every detector's knobs. The screen's name is the page's own, which
      carries no page title (`ownName`): "Level breaks · universe (N)" and the like.
    - Checked on the real adapter: the hits equal the breaks of the page's own scan on a settings object built
      from the page's opening values, and N-bar highs and lows are counted again from the bars.
  - **The Valuation Screener** (2026-12-26): two tabs, two nightly kinds, one hub page. A registry entry can be a
    tab of a hub page (`hub`): `valscreen` is the Premium ÷ Discount tab and `valattr` the Attribution tab, each its
    own `page` for both tools; `research_pages` shows the tab under its page (`screen_tabs`), by either key.
    - Premium ÷ Discount (`lib/pdDefaults` `pdScreenSpec`): each name goes with its peer class off its workbook row
      (reclassifications applied), so a name off the workbook has no verdict. The two metrics are checked against
      the workbook before anything runs (`prepare`): the tab's opening growth metric isn't in every data source.
    - Attribution (`lib/attributionScreenDefaults` `attrScreenSpec`; the states, fields, measures and presets moved
      there from `lib/attributionBacktest` and `lib/attributionScreen`, which re-export their own): the condition
      is one of the tab's presets, `period` is its Lookback, and a hit is a name that entered a state within 5 bars.
      Its rows carry no side: the nightly kind gives none.
    - Neither tab can be reopened on exactly the names: the Valuation Screener's scope is a class filter (with
      names added by hand, never a list alone), and a template's exact list isn't part of what its apply reads. A
      saved screen reopens the tab with its settings, and the save's answer says the scope stays (`reopenNote`).
    - Checked on the real adapters: the P/D hits equal the tab's own row of each name, and each name's premium is
      counted again from the series; the Attribution hits' state, days in it and condition are counted again from
      the price, multiple and estimate the tab loads, for every name where the condition reads only the split.
  - **The Stock Screener** (`stock`, 2026-12-27): its single-name mode. The setting `conditions` is a list of small
    objects (the tools' `settings` take one since), each a plain-metric condition as the page's editor row builds it:
    a new condition with the row's own edits patched on (`lib/stockScreenerDefaults` `stockScreenCondition`), so what
    an edit doesn't touch stays as a new condition has it. `template` is one of the page's ready-made screens, as
    the page loads it. The call's `frequency` is every condition's bars unless a condition names its own (`bars`).
    - The condition model, its checks, its label and the templates moved from `lib/stockScreenerEngine` to the pure
      `lib/stockScreenerDefaults` as they stood (the engine re-exports them), and the derived series' names from
      `lib/pairMath` to `lib/derivedDefaults`. The page's "Alert me" spec, name and summary are that module's
      `stockScreenSpec`, `stockScreenLabel` and `stockScreenSummary`.
    - Names: a workbook name goes with its peer class on the verdict's level; a name off the workbook is price-only,
      and a condition on a workbook metric leaves it out before the run, as the page does (`stockScreenNames`). The
      answer says so (`caution`). Each metric is checked against the workbook first (`prepare`).
    - `rv_filter` keeps one relative-value verdict among the names passing (a price-only name passes unjudged). The
      page's saved state doesn't hold that filter, so a screen saved with one reopens without it, and the save's
      answer says so (`reopenNote`).
    - Not offered: a correlation or derived pair series as a left side, an alert-engine condition, a custom date
      range, an as-of day, column filters, and the pairs and cointegration modes.
    - A page behaviour said with the answer, not changed: "any in" a stretch reads a series' own last bars with no
      freshness rule, so a series that stopped still passes on them (a row's date shows it).
    - Checked on the real adapter: for each kind of condition (a value, another metric through an indicator, a
      percentile of its own history, a cross on any of the last 63 bars, two conditions, weekly bars) the names
      passing are counted again from the series; with the verdict filter, against the verdicts asked for directly.
  - **Universal Hit-Rate** (`universal`, 2026-12-27): the last Screen page. Its nightly kind re-detects a library
    of qualified setups, which the page builds with its Run, so the registry entry has a `library`: a research run
    built first (`research-universal-sweep`, `server/alerts/research.ts`: the page's own `runUniversalSweep` on the
    names, on the settings as the page resolves them), whose rows join the settings before the spec is built. Both
    tools build it first; while it runs the answer says so, and nothing is tried or saved.
    - The settings are the page's opening ones on the bars asked for, switched by the page's own bar switch (so the
      bar-denominated knobs are those bars' defaults), then each value given as the page's inputs set it
      (`lib/universalSweepDefaults` `universalSweepSettings`; the settings' type, `BAR_MODE_DEFAULTS` and
      `DEFAULT_SWEEP_SETTINGS` moved there from `lib/universalSweep`, the bar switch from the page).
    - A signal id the screener doesn't have is refused by the run with the list of them (the catalog isn't a pure
      module, so the tool doesn't hold it). No signal picked is the screener's default signals.
    - A library with no setup, or over the 10,000 a screen re-detects, is refused with what to change.
    - The page's "Alert me" passes no preset key and no state, so a saved screen has none (`presetKey: null`): its
      cards open the page as it stands.
    - Single names only: pairs, a metric as the technical signals' source and the as-of day stay on the page.
    - Checked on the real engine: each name's rows equal the page's own kernel on that name's bundle; every row
      meets the thresholds asked for; firing now is a signal within the stretch on the bar its date says; and the
      nightly kind on that library lists exactly the firing setups.
  - **Evaluate** (B3, `server/mcp/researchEvaluate.ts`, `research_evaluate`, 2026-12-27): one configuration's
    record on each name, signal by signal. A page's Evaluate was a handler inside its component, so each moves
    first: its body goes to a module as it stood (only its exits change: where the page left the result empty and
    returned, the module answers null), the page calls the module, and a research run in the screens' worker
    (`research-<page>-evaluate`) calls it on each name as the page's single-name mode reads one.
    - A page joins with one entry in `EVALUATE`: its worker kind, what the tab opens on (bars, range, side,
      target, wait) and its state from what was asked. Its configuration is its Screen entry's (`SCREENS`: the
      same settings, refusals and name), so "screen this", "evaluate this" and "save this" speak of one thing.
    - The answer per name: the signals' count and first and last dates; each horizon's table (signals old enough
      to reach it, hit rate, win rate, average, median, standard deviation, t-statistic, average worst move
      against); the page's running total (each signal's 3M return, signed by the side); and the signals newest
      first (`signals` of them, 20 unless given). Returns are the price's own move, so a short wins on a negative.
    - RSI Regime first (`lib/rsiRegimeEvaluate` `rsiEvaluateRun`). The old handler's body was run against the
      module on the engine: 400 random states (single, universe, basket, pair, a metric input, five frequencies),
      179 records and 4,454 signals, each equal. On the real engine each name's record is counted again from its
      closes with an RSI written out in the test: every signal's bar, entry and return at every horizon, each hit,
      and the table's figures.
    - A page fault seen on the way, not changed: on the "All" range the page's pair mode keeps no bar (its range
      test compares a date with nothing), so a pair evaluates to nothing there. The tool doesn't offer pairs.
    - **Slow Stochastic, TVA, Oscillators and ROC** (2026-12-27): `lib/slowStochEvaluate` `slowStochEvaluateRun`,
      `lib/tvaEvaluate` `tvaEvaluateRun`, `lib/oscillatorsEvaluate` `oscEvaluateRun` (the page's per-name loader
      moved with it, `oscFetchTickerData`) and `lib/rocEvaluate` `rocEvaluateRun`. One helper in the worker runs
      any of them per name (`evaluateEach`).
      - Where a page wrote a note in place of a result (TVA: no volume, too few bars; Oscillators: no usable
        prices), the module answers `{ note }`, the page shows it as before, and the tool lists the name under
        `not_evaluated` with the page's words. A name with too little history and no note stays under
        `too_little_history`.
      - **One wait.** Slow Stochastic and ROC have one Min Hold for the sweep, the Screen and Evaluate, and their
        Screen entries already take it as the setting `min_hold_bars`. For those pages the tool's `min_hold_bars`
        and the setting are one thing: either sets it, both with two values are refused. TVA and Oscillators take
        it as the tool's word alone.
      - What each Evaluate tab opens on beside its configuration is in its defaults module
        (`SLOW_STOCH_EVAL_DEFAULTS`, `TVA_EVAL_DEFAULTS`, `OSC_EVAL_DEFAULTS`, `ROC_EVAL_DEFAULTS`), which the
        page's state reads; `oscFreqKey` is the Oscillators page's bars for a frequency.
      - ROC's check that the input series hadn't switched while it ran sat before the record was built; the page
        now reads the module's answer and drops it, which shows the same.
      - Old handler bodies against the modules on the engine: 300 random page states a page (single, universe,
        basket, pair, a metric input, five frequencies), 26,645 signals in all, every answer equal. On the real
        engine each name's record is counted again from its bars: the Stochastic's crossings (three signal kinds,
        both pages), the EWO written out as two averages, the ROC written out, and TVA's flips from the engine's
        line.
    - **HARSI, Z-Score, Momentum and Combo** (2026-12-27): `lib/harsiEvaluate` `harsiEvaluateRun`,
      `lib/zscoreEvaluate` `zEvaluateRun`, `lib/momentumEvaluate` `momEvaluateRun` and `lib/comboEvaluate`
      `comboEvaluateRun`.
      - Momentum's loader (`fetchSeriesData`) sat beside its handler, which alone called it, so it went into the
        module with it; the handler's dependency list took the two values it had carried (`rollAdj`,
        `inputSelection`). Its check that the input hadn't switched now reads the module's answer, as ROC's does.
      - **One side.** Z-Score, Momentum and Combo screen the configuration of their Evaluate tab, so their Screen
        settings already carry the tab's Side as `signal_side`. For those pages the tool's `side` and the setting
        are one thing: either sets it, both with two values are refused. Combo's default is the trigger's own side
        (a buy trigger is long), as its Screen's is. HARSI takes the side as the tool's word alone.
      - HARSI runs on the page's opening switches for the unsmoothed RSI and the Stochastic fit, Momentum on the
        page's Screen's roll adjust (`MOMENTUM_DEFAULTS.rollAdjust`), Combo with its running total at the page's
        opening Horizon (3M).
      - Old handler bodies against the modules on the engine: 300 random page states a page, 13,207 signals in
        all, every answer equal. On the real engine each name's record is counted again from its bars: HARSI's
        RSI line from the engine with its crossings counted in the test, the z-score written out (mean and
        population σ of the window before the bar) on a multiple, a yield and the close, the momentum return and
        its percentile written out, and Combo against the signals its nightly Screen's own pass finds
        (`evalComboScreenTicker`), on daily and weekly bars.
    - **MA Cross and Dual MA** (2026-12-27): `lib/maCrossEvaluate` `maCrossEvaluateRun` and `lib/dualMaEvaluate`
      `dualMaEvaluateRun`. Every optimizer page's Evaluate runs through the connector now.
      - **MA Cross** reads the configuration its Screen takes: a crossover's two lengths and types, or a price
        cross's one. The Screen's `cross` (fresh or standing) is the Screen's question alone: an entry names such
        settings (`screenOnly`), the tool refuses them and research_pages doesn't list them under Evaluate. The
        tab's other inputs (the three-average signals' lengths, the slope, the indicator, the two legs) open on the
        page's values (`MA_CROSS_EVAL_DEFAULTS`, which the page's state reads) and are asked since B5 (below), and
        the returns are the name's own (the page's Relative basis stays the page's). Its side and wait are the Screen's `signal_side`
        and `min_hold_bars`.
      - **Dual MA's Evaluate is a backtest**, not a record of signals: an entry says so (`trades`), the tool
        refuses a side, a target, a wait and a date range for it (the page reads every bar since 2000), and the
        answer is the backtest's statistics in percent (trades, win rate, average and median trade, average win
        and loss, profit factor, total and annual return, volatility, Sharpe, the deepest drawdown, time in the
        market, buy and hold) and its trades newest first (side, entry, exit, bars, prices, return). The module
        also hands back the bars' dates, which the page didn't keep. The page swallowed an error and showed
        nothing; the run answers such a name as having no record.
    - **MA Slope and the Fractal Trendline backtest** (2026-12-27).
      - **MA Slope's Evaluate is an event study**: the Deep Dive's panel for the configuration picked in its
        table. An entry says so (`study`), the tool refuses a side, a target, a wait and a date range for it, and
        the Screen's `fresh_bars` is the Screen's alone. The run (`research-ma-slope-evaluate`) is the deep dive
        on a grid of the one type and length (`deepDiveGrid`), on the price, then the panel's own pieces, which
        moved out of the page into `lib/maSlopeEvaluate` (`slopeStudyOf`, `slopeHorizonRows`, `slopeEventLog`,
        `slopeConditioners`) and which the panel calls. The answer:
        - the configuration as the deep dive ranks it, in research_optimize's own words (`slopeConfigRow`, one
          function for both tools): the side its edge is on, the edge and t at the horizon, the holdout's verdict;
        - each side (turns up, turns down, the curvature's two when it is detected): its table at every horizon
          (turns, mean, median, share up, quartiles, every bar's mean, the edge, and the t of the mean against nought,
          as the page's table has it: `mean_t`, not the edge's t) and its turns newest first,
          each with the slope at the turn and the return to each horizon;
        - the conditioners for the slope's two sides: what else was true at a turn, the turns with and without
          it before the holdout, the uplift, and whether the holdout kept its sign.

        A side's table is over every bar; the summary's edge is on the bars before the holdout when one is kept.
        The average-path and distribution charts, a metric in place of the price, pairs, hourly bars and the
        as-of replay stay the page's.
      - **The Fractal Trendline backtest has one Run**: with its sweep off it is one length's backtest, which is
        what the hub calls its Evaluate. `research_optimize` already runs that (`sweep: false`, as the page
        opens), so the coverage list names it for the page's Evaluate and its entry says so. The page keeps no
        list of the crosses themselves.
    - **Universal Hit-Rate** (2026-12-27): its Evaluate is the Run's own table, every setup that qualified on
      each name. An entry says so (`table`); the run is the one its Screen builds its library with (the Screen
      entry's `library`, `research-universal-sweep`), asked for whole (`full`: each setup keeps its every horizon
      and its latest counted signals, which the Screen's library drops). No page code moved: the run already
      called the page's sweep. The answer is each name's setups in the page's opening order (the hit rate at the
      horizon, highest first), `signals` the most shown a name: the signal, its setting and side, signals and how
      many a year, hit and win rates, average and median return and t, the first and last signal, firing now,
      every other horizon, and the latest signals the record counts. The last signal is the condition's newest
      firing; one inside another's cooldown isn't counted, so it can be newer than the newest counted one. A
      library with no setup is an empty table, not an error. The tool also applies the Screen entry's `prepare`
      and `refuseAsk` now (monthly bars have no 1W or 2W horizon).
    - **A name's own view** (2026-12-27): a page whose Evaluate is a table it opens for one name says so
      (`detail`: why it has no side, target or wait, the run's spec, a name's row and what to know of it). The
      date ranges are each page's own now (`periods` on its Screen entry): Fibonacci has no 20y or all, an
      optimizer no 6m.
      - **Reversion Scanner**: the Signal Analyzer, the page's drill-down. The run
        (`research-scanner-evaluate`) reads the prices the scan itself reads and calls `analyzeTicker`. The
        answer is the four readings, each with every bucket of the name's history (days, the average return
        after and the share that moved back at each horizon, the prices the bucket maps to today, quality), the
        bucket today's reading is in, and the best reading now. Which bucket holds today's reading moved out of
        the page (`scannerActiveBucket`). The Screen's settings (pairs, the fewest cases) are the Screen's
        alone, so its Evaluate has none; a pair's analyzer stays the page's.
      - **Fibonacci**: a name's ladder, the page's expanded row. The run (`research-fib-evaluate`) takes the
        spec the page's "Alert me" saves and calls `fibScanItem`, then `fibLadder` (the ladder's order and its
        nearest level, moved out of the page): every level with no table filter, and the nearest of the kind
        asked for however far. The table's own filters (`within_pct`, `min_touches`, `only_recent_bounces`)
        are the Screen's alone.
      - **Levels & Trendlines** has no Evaluate of its own: the hub's "partly" is the break score, volume and
        distance on each row, which `research_screen`'s rows already carry. The coverage list names it.
    - **Gap Analysis** (2026-12-27) is a page of its own beside the Open gaps screen, which is the hub page's
      Screen. So its Evaluate has settings of its own, not the Screen's: an entry gives them (`own`: settings,
      their words, the bars and the date ranges), read in place of the Screen entry's. The page's defaults are
      `lib/gapAnalysisDefaults` (pure; the engine re-exports its horizons and edges), which the page's state
      reads too.
      - The page's Run moved out as it stood into `lib/gapAnalysisRun` (`gapAnalysisRun`), with the detector
        handed in: the page's worker pool there, the engine's own `detectGaps` in the connector's run
        (`research-gap-evaluate`). The tabs' filter (`filterGapEvents`) and the Summary tab's three groups
        (`gapSummaryGroups`) moved too.
      - The answer is pooled and name by name. Pooled (`detail.summary`): the Summary's three columns, the
        timeline, the size buckets and the conditions, each the page's own function on the gaps the view's
        direction and earnings filters leave. Each name: By name's row and its gaps from the Gap log, newest
        first (500 at most).
      - `horizon` is the place among the bars' four horizons (1 to 4), as the page's picker is.
      - Hourly bars, pairs, the as-of replay, the threshold and time-to-fill curves, and a tab narrowed to one
        name or one condition's bucket stay the page's.
    - **The Valuation Screener's "Study this setup"** (2026-12-27) is its Attribution tab's study, so its entry is
      the tab's (`valattr`, as `research_screen` names the tab) and stands for the hub page in the coverage list.
      `research_pages` lists it under the Valuation Screener with its own `page`.
      - Its settings are the tab's Screen's with four more (`own`): `states` and `clauses` (a condition built by
        hand, which takes the preset's place; a clause is text, a field, `>=` or `<=` and a number), `cooldown_bars`
        and `first_day_only`.
      - What moved out of the tab into `lib/attributionScreenDefaults` (pure) as it stood: the look-back's first
        day (`attrLookbackStart`), the study's horizons (`attrStudyHorizons`), its request to the engine
        (`attrStudyParams`) and the headline's verdict (`attrStudyVerdict`). The tab's Load is one function for
        the nightly screen and the study (`server/alerts/adapters.ts` `attributionInputs`).
      - The run (`research-valattr-evaluate`) loads the names, asks the tab's engine
        (`lib/attributionScreen` `createAttrEngine().study`) and answers the Stats-by-horizon table for each
        measure with the all-days baseline, the verdict and the breakdowns by group and by year at the horizon and
        measure asked for, who meets the condition now, and each name's line of the By name table with its events
        (the newest 3,000 of the study, 500 a name).
      - Peers and scope are read against the other names given, where the page reads its whole scope: with fewer
        than two others (in the group, for peers) there is no reading, and the answer says so (`no_reading`).
      - The day-by-day path with its band, the histogram and the triggers drawn on Charts stay the page's.
      - With it every Research page's Evaluate is run by a tool.
      - Old handler bodies against the modules on the engine: 300 random page states a page (MA Cross on all
        seven of its signal types), 7,759 signals and 16,512 trades, every answer equal. On the real engine MA
        Cross's crossings are counted again from averages written out in the test, and each Dual MA trade is held
        to its bars: the prices on its dates, its return from them, one position at a time, the statistics
        counted from the trades, and the whole against the page's Screen's own pass.
  - **`save_research_screen`** (A3, 2026-12-26) saves that screen to run every night: what the page's "Alert me"
    posts after "Screen this config" (`components/AlertMeButton`).
    - It reads what was asked exactly as `research_screen` does (one function, `readAsk`), so the saved spec is the
      one the screen runs.
    - The page offers "Alert me" only on a screen that has run, so the tool runs it once first (a try): a screen
      that fails, or is still running, is not saved.
    - It posts the page's nightly kind, its address, its preset key (`optimizer:<kind>`), the spec, and the page's
      state to reopen with (`config`): a list of these names run one by one, the bars, and the signal the page's
      own restore takes (`scopePreset`, a page's `reopen`). Oscillators names the list mode `basketRunMode` and
      keeps an input in its state only when it is a metric; the registry says so (`scope`).
    - The name is the page's own ("<page> · <configuration>") unless given. A screen of the same page and name is
      not saved twice.
    - A write: behind `viz:write` (the consent page's "save, switch off and delete nightly screens"), never as a
      job. `set_nightly_scan` and `delete_nightly_scan` switch it off or delete it by its id.
    - The test holds each page's kind, address, preset key and name to the page's own "Alert me", and each key of
      `config` to a line of the page's restore.
    - Not checked: the reopened page in a browser.
  - `horizon_bars` is in bars of the series searched: on weekly bars 21 is 21 weeks, as the page's own hint says.
  - A name with no prices or too little history carries the page's own message (`skipped`).
  - Well under a second a name. `research-run` counts the baseline again from the name's closes.
- **MA Slope** (2026-12-26) is the twelfth page: its deep dive, which the hub lists as its Optimize. The sweep and
  the loader were already modules (`lib/maSlopeSweep.ts` runDeepDiveSweep, `lib/maSlopeData.ts` loadSlopeSeriesFor),
  so little moved: the page's grid rule (an empty list is every type or the default lengths, a prefilled
  configuration joins the grid) is `deepDiveGrid` in `lib/maSlopeSweep.ts`, compared with the page's lines on
  20,000 inputs; the detection defaults, the horizons table and the page's opening settings are
  `client/src/lib/maSlopeDefaults.ts`, which `lib/maSlope.ts` and `lib/maSlopeData.ts` read.
  - It is an event study, not a read against a target: at one horizon, a turn's mean return against every bar's
    (`edge_points`), on the stronger side, ranked by the edge shrunk for few turns. The row says which bars the
    numbers are from, and with a holdout whether the edge was still there in the bars the ranking never saw
    (`held`: true, false, or "too few turns to say").
  - No date range and no target (`noPeriod`, `noTarget`): it reads every bar the name has.
  - Settings: `metric` (turns read on a valuation series, returns on price), `ma_types` and `periods` (the page's
    words `all` and `default`, or comma-separated lists), `horizon` (a label of the bar size's own table),
    `min_events`, `holdout_pct`, and the detection settings. A horizon the bar size doesn't have, an unknown type
    and a length that isn't one are refused before anything runs.
  - Up to a minute a name on the full grid of 216 configurations (44 seconds on production for a name with 17 years of bars; 12 here); fewer types or lengths for many names.
  - A row's own fields can depend on `horizons: true` now (`row`'s third argument).
- **Combo** (2026-12-26) is the eleventh page. Its per-name run was inline in the page: it is `runComboItem` in
  `client/src/lib/comboEngine.ts` (only its exits changed), with the page's settings in `comboDefaults.ts` and its
  ordering weights as `comboScoreWeights`. Old block against new on 304 runs (five frequencies, the close, another
  price series and a metric as input, the three directions, 0 to 2 filters, the four horizons and the four ways of
  ordering, names inside and outside the workbook, pairs): the same answer each time.
  - A combination is a trigger alone or with one or two filters, judged at one `horizon` against its trigger alone.
    The row is not a configuration with sides: each combination has its signals, the share that reached the target,
    its trigger's own share and signals, the lift in points, and the profit factor (the page's 99, "no losing
    signal"). No score and no "now": the page has neither.
  - `direction`, `max_filters`, `horizon`, `min_signals`, `min_lift_pct`, `min_hold_bars`, `rank_by`. The sweep keeps
    the page's ten, or as many as `top` asks: it cuts after ordering, so a longer list starts with the shorter.
  - The page's "composite" order is `hitRate`'s: a combination has no blended score, so what is left of the blend
    is the mean share that reached the target. `research-run` holds the two to the same order.
  - A name with no combination that has `min_signals` signals is skipped by the page without a reason; the run
    watches the sweep and says so (`skipped`), apart from a name with too little history. On weekly bars ten years
    seldom give a trigger 15 events.
  - `research-run` counts each combination's signals again from the bars (the trigger's events that pass every
    filter and have an outcome at the horizon) and checks that every filter the sweep builds is run.
  - `research_pages`' `not_offered` is a page's own where the usual list is wrong for it (`notOffered`): Combo's W/D
    and M/D, and the Z-Score page, whose input is its metric.
- **HARSI, Z-Score and Momentum** (2026-12-25) are the eighth, ninth and tenth pages. Each kept part of its run
  outside a shared module, so each moved first, as it stood, and was run against what it replaced.
  - **HARSI**: the sweep's kernel was written inside the page's worker file. It is `runHarsiSweep` in
    `client/src/lib/harsiSweep.ts` now (its progress report handed in, where the worker posted it itself), and the
    worker is its message loop. The grids, the signal and grid lists and the configuration count were the page's
    own: they are `client/src/lib/harsiDefaults.ts`, with the page's settings. Old kernel against new on 192 sweeps
    (four signals and an unknown one, three grids, three frequencies, band returns, a metric's price): the same rows,
    the same errors and the same progress reports.
    - `signal` (one a run), `grid`, `min_hold_bars`. The RSI's smoothing, the candle smoothing and the Stochastic's
      fit stay the page's defaults. One name at a time: the deep grid is 12,096 configurations on `stoch_kd_cross`
      (about 20 seconds a name) and 36,288 on `composite` (about a minute).
    - The kernel reads "now" on the first of its best configurations (a stable sort keeps the grid's order among
      equal scores), not the last as the reduces elsewhere do: the run lists them the kernel's way.
  - **Z-Score**: the per-name run is `runZscoreItem` in `client/src/lib/zscoreEngine.ts`; settings in
    `zscoreDefaults.ts`. Old block against new on 333 runs (five frequencies, a multiple, a yield, the close and a
    metric no name has, the three signal types, every transform, names inside and outside the workbook, pairs).
    - `metric` (any workbook metric, or the close), `signal` (the page's words: `breakout` is the z-score going out
      through a level, `reversion` coming back, `both`), `buy_level`, `sell_level`, `transform`. A yield is turned
      over, so low is always cheap.
    - The answer is windows, not configurations: each with its score and its sides. `research-run` counts a
      window's crossings from the metric itself. When every name is skipped the answer says the likely reason (the
      metric's name) in `note_on_names`.
    - The page's date presets are its own (`lib/zscoreEngine`), and the run reads its range from them.
    - No "now": the page's Optimize row has none. `valuation_snapshot` says where a metric stands in its history.
  - **Momentum**: the per-name run is `runMomentumItem` in `client/src/lib/momentumEngine.ts`; settings, the
    page's configuration label and its list of buy classes in `momentumDefaults.ts`. Old block against new on 182
    runs (five frequencies, the close, another price series and a metric as input, the estimate with and without
    the fiscal-year roll taken out, an estimate no name has, names inside and outside the workbook, pairs).
    - `revision_metric`, `momentum_share`, `revision_threshold_pct`, `min_hold_bars`, `roll_adjust` (the app-wide
      switch's default, on). A name without the estimate has four configurations and `estimate_read: false`.
  - `OPTIMIZE` entries can say what to tell the reader when the page skipped every name (`allSkipped`).
- **MA Cross** (2026-12-25, first as `ma_cross`) was the first Research page run for the connector. Research's optimizers compute in
  the browser, so there was no route: `server/alerts/research.ts` runs a page's own per-name code in the Nightly
  Screens' worker, through a try (below), and the try answers the page's rows (`data`) in place of hits.
  - The spec is the page's run settings: `client/src/lib/maCrossDefaults.ts`, which the page's own state reads
    too, with what was asked (signal, types, frequency, period, target, minimum hold). Unasked, it sweeps every
    MA type, as the page does: about a thousand configurations a name, a second or two each. `mcp.test.ts` holds
    it to those defaults and to every field `MaCrossRunSettings` reads; `research-run.test.ts` runs it on the real
    engine.
  - The worker slims each row as the page does before keeping a run: the best configurations, both sides, six
    statistics a horizon, no per-signal profiles and no price arrays. The tool turns fractions into percent.
  - A cross down is a sell signal: its target is a fall, its "went its way" counts falls, and its returns stay the
    price's own (negative when it worked).
  - `period` is the page's preset, in calendar time since 2026-12-25: 10Y is ten years to the day. (It had
    stepped a preset's trading-day count back in calendar days: 2,520 days, about 6.9 years.) The tool answers the
    dates read.
  - A research run can't be saved as a Nightly Screen (`POST /api/alerts` refuses a `research-` kind).
  - **The page's other five signals** (2026-12-27, the plan's B5): `signal` takes all seven of the page's Signal
    buttons. The engine already ran them; what was missing was the settings each reads.
    - `triple_price` and `ma_stack` sweep the page's eight sets of three lengths for each type; `slope_curvature`
      one average of 2 to 200 bars and what `family` reads of it over `slope_lookback` bars; `indicator_cross` the
      same on `indicator` (ROC, RSI or momentum of `indicator_period`, or the price) against its own average;
      `combo` is one configuration of two legs.
    - A combo leg is written as the page labels one (`lib/maSweep` `legLabel`): "Px > SMA50", "SMA50 > SMA200".
      `maLegOf` reads it into the page's leg object, and `research-run` holds the two together for every type.
    - `peers_by` is the peers' level on the relative basis, and `frama_fc`, `frama_sc`, `t3_vf`, `alma_offset` and
      `alma_sigma` each average's own parameters, with the page's inputs' limits (`MA_CROSS_LIMITS`).
    - A setting moved off the page's default has to be one the signal reads, or the run is refused: nothing
      asked for is quietly dropped.
    - A side says which way it reads (`reads: buy` or `sell`) from the page's own list of its short sides.
    - The signals, families, indicator sources, sides and limits moved into `lib/maCrossDefaults`, which the page's
      buttons read.
    - Checked on the engine: the three-average entries, the stacks, two combos, an average's slope and curvature
      turns, the price crossing it, and a rate of change against its average, each counted again from the closes.
    - Still the page's: pairs, the names as one basket, a metric as the input, W/D and M/D bars.
  - **Those signals on Screen, a saved screen and Evaluate** (2026-12-27, B5): `research_screen`,
    `save_research_screen` and `research_evaluate` take `signal` as `research_optimize` does.
    - `server/mcp/maCrossSettings.ts` is what the four tools share: the settings the signals read with the page's
      defaults and limits, which signal reads which (`MA_SHARED_READ_BY`, `MA_CONFIG_READ_BY`), the refusal of a
      setting the signal doesn't read (`maStray`), a leg's reading (`maLegOf`), and one configuration's name
      (`maConfigLabel`), scope (`maConfigScope`) and Evaluate inputs (`maConfigEval`).
    - One configuration is named as the sweep names it, by the builders `lib/maSweep` itself calls, which moved
      into `lib/maCrossDefaults` (`maTripleLabel`, `maComboLabel`, `maSlopeLabel`, `maIndicatorCrossLabel`,
      `maLegLabel`, `maIndicatorName`, `MA_TRIPLE_PERIODS`): the nightly kind looks the configuration up by that
      name. `lengths` is one of the sweep's eight sets ("50/100/200"), `with_price` the stack's price variant,
      `length` an even 2 to 200 for a slope or an indicator as for a price cross.
    - Long and short per signal: the price over all three averages or under them; the three lined up shortest on
      top or on the bottom; a combo's legs both true or not; a slope, a curvature or the price's side up or down.
    - `cross: fresh` is the engine's own window (the state entered, or the combo changed, within 63 bars). A slope
      and an indicator have no fresh cross (`MA_FRESH_SIGNAL_TYPES`): the spec is still the page's, and the answer
      says `cross: standing`.
    - `family: all` on a Screen reads whichever of the three readings scored best on each name's own past (the
      sweep's `bestCategory`), so the answer carries a `caution` saying two names' lines can be different readings.
    - An indicator's row says its value and its average with a "$" (`maSignalDetailText` words every signal's
      figures as prices, on the page's table and the Inbox card too): the Screen's `caution` says they aren't.
    - A saved screen reopens the page on what its signal reads (`signalFamily`, `slopeLookback`, `indicatorSource`,
      `indicatorSourcePeriod`, `legA`, `legB` and the averages' parameters): keys the page's restore reads.
    - Evaluate hands the tab's state what the page's own does: three lengths as `evalFastPeriod`, `evalMidPeriod`
      and `evalSlowPeriod`, `evalWithPrice`, the legs, the family, the indicator. With `family: all` a record is
      the three readings' turns together, each bar once.
    - **An indicator's slope, fixed on the page** (2026-12-27). An indicator's slope and curvature turns were read
      from the ratio of its average to the average `slope_lookback` bars before, which is the wrong way round
      wherever that average is under nought, as a rate of change's or a momentum's often is, and means nothing near
      it. They are read on the average's plain change now (`lib/maSweep` `slopeAt`, `slopeSeries`, measure
      `change`), in the sweep and in Evaluate, as the page's line for "now" always read it. An average's own slope
      (`slope_curvature`) keeps the ratio less one, carrying the earlier value's sign (measure `relative`): to the
      bit what it was above nought, where a price's average is, and the right way round for a metric under it.
      - What moved: a rate of change's and a momentum's slope and curvature turns. On an RSI or the price as the
        indicator the slope turns are the same bars and the curvature turns move a little (the change's change in
        place of the ratio's). Nothing else: an average's own turns on the price or a metric above nought, the
        price-cross family, the other five signals and every line for "now" came out equal, old against new, on
        89 sweeps and 20 Evaluates.
      - The answers' `page_fault` note that said this (and the entries' `pageFault` hook) went with the fault.
    - Evaluate starts counting a signal's length and 5 bars in, where the sweep starts its length and 126 bars in:
      an Evaluate can count a few early signals an Optimize of the same configuration doesn't. The page's, as it is.
    - Checked on the real adapter and run: each name's line (side, fresh or standing) on three sets of three
      averages, four stacks, three combos, four average lengths in each family and three indicators, and every
      Evaluate signal on 23 configurations, counted again from the closes on simple averages.
  - **A metric as the input, and projected bars** (2026-12-27, B5): on all four of MA Cross's tools.
    - `metric` (a shared setting, the page's Input Series): `close` is the price; a workbook metric by its exact
      name puts the signals on the metric and leaves what followed on the price. The run takes it as the nightly
      kind does (`spec.metric`, and `inputSelection` on the workbook metric in the state); Evaluate's run reads
      `inputMetric`. A price by any of its names (`isPriceMetric`) is no metric. A Screen refuses a metric no
      workbook name carries; an Optimize row a name can't be read on says why; a saved screen reopens the page on
      that Input Series.
    - `frequency: weekly_on_daily` or `monthly_on_daily`: the averages on finished weeks' (months') closes, carried
      onto the days from each period's last bar on, the signals and the forward returns on the days. A page's
      entry lists them in `frequencies` once its runs take them (`MA_FREQUENCIES`, the page's five Frequency
      buttons); asked of another page the refusal names the pages that take them.
    - Checked on the real runs: every Evaluate signal of a metric crossing its own average with the price's
      return after it, an Optimize side's average return a month on held to the price, a Screen's side on the
      metric, and on W/D the weekly averages built here from each week's last close (a week counts once no weekday
      is left in it) for Evaluate, Optimize's counts and the Screen's side.
  - **Pairs, and the names as one basket** (2026-12-27, B5): on all four of MA Cross's tools.
    - Two arguments of the tools themselves, read once for all four (`server/mcp/researchSubject.ts`,
      `readSubject`): `pairs: ["A/B", …]` in place of `tickers` or a `list`, each pair one series, the price of A
      over the price of B on the days both have one; `as_basket: true` with `tickers` or a `list`, the names as
      one series. A page's entry takes them where it says so (`subjects`: what each runs on there, for
      research_pages' `also_takes`, and what doesn't go with it); asked of another page the refusal names the
      pages that take them.
    - On MA Cross a pair is the page's Pair Combo row (`{ ticker: "A/B", pairA, pairB }`, mode `pairCombo`; the
      Evaluate run reads it as the page's Pair mode on its legs) and a basket is its Basket on "combined": one
      row `BASKET:<A+B+C>` and the definition the page builds with no weighting given (`combinedBasket`), which
      the site's own index answers (`POST /api/basket/ohlc`, `server/basketIndex.ts`: equal weights at its start,
      then held, a later listing bought in at its weight, from 100). A saved list's own weighting isn't read, as
      the page's combined basket of a picked list doesn't read it.
    - As the page has them: pairs on daily bars only (its pair modes offer no other frequency), both on the price
      (a metric is refused; the page ignores one there) and on their own returns (the relative basis reads a
      name's class: refused). A pair needs a year of days on which both legs have a price.
    - The answer says what the series is (`read_on`): a level or an entry is the ratio's, or the index's.
    - A saved screen reopens the page in that mode (`scopePreset`): `mode: "pairCombo"` with
      `pairCombo: { pairs: [{ a, b }] }`, which the page's restore hands its picker (`hydrate`: explicit pairs
      stand before the legs' combinations, and with no `legs` given the legs the browser keeps are left alone); or
      `basketMode: "combined"` with the names.
    - The page's own saved state carries its pair list too, in Pair Combo mode alone (`captureState`:
      `pairCombo: pairCombo.serialize()`, the picker's legs and its explicit pairs), since 2026-12-27. Until then it
      saved none, though its restore read one: a screen, preset or workspace saved on the page in that mode
      reopened on whatever legs the browser held. Ones saved before the fix still do. Oscillators and Combo had
      the same gap and save theirs the same way (Combo through its picker's ref: the picker is made after the
      saved state is defined); every optimizer page that restores a pair list now saves one (`mcp.test.ts`).
    - Checked on the real runs: Optimize's counts and a side's average return a month on, the Screen's side now
      and every Evaluate signal, each counted again on the ratio of the two closes and on the index, with a leg
      that has too little history, a pair's reverse, and a basket on weekly bars.
  - **`basis: relative`** works since 2026-12-25. Until then the page's "Relative to peers" changed nothing in
    Optimize: the run loaded the peers' median and `computeForwardProfile` (`lib/forwardReturns`) never read it
    (found on production: the same numbers either way). Now the return to a horizon's end is less the peers'
    return over the same bars, which is Evaluate's rule (`lib/signalUtils`); the path inside the horizon (target,
    high, low) stays the name's own. The benchmark is on the daily bars the returns are read on, also for weekly
    and monthly signals (`lib/peerBenchmark`). A name with no peer in the workbook's sub-sector is listed in
    `no_peer_group`: its returns are its own.
  - The worker runs one try at a time. A tool that starts one while another holds it (a second `research_optimize` or
    `run_screen` call, or the nightly run) waits its turn within the same looks, and gives the site's refusal
    only if they run out.
- **RSI Regime** (2026-12-25, first as `rsi_regime`) is the second Research page: `research-rsi-regime` runs `runRsiRegimeItem` and
  `runRsiRegimeSweep`, the page's own, on `client/src/lib/rsiRegimeDefaults.ts`, which the page's state reads too.
  - `signals`: `zone` (a signal is the RSI entering one of five zones) or `transition` (its crossing of the
    oversold or overbought level, in or out). Each side says which way the page reads it (`reads`); a side with no
    signal in the window is left out of the answer.
  - `now` is the page's: the RSI and its reading on the name's best configuration, once a name.
  - Not in it: pairs, a metric as the input series, the hourly frequencies, Evaluate and Screen.
  - The page opened with 10Y lit and a range from 2000 to today, so a first run read every bar there was until a
    preset was pressed. It opens on the lit preset's range now.
  - **A metric, projected bars, pairs and a basket** (2026-12-27, B5): on Optimize, Screen, the saved screen and
    Evaluate, as on MA Cross and by the same shared pieces (`server/mcp/researchInput.ts`: the `metric` setting,
    the page's five bars, and the pages' rule for pairs and a combined basket; `researchSubject.ts` for the two
    arguments).
    - `metric`: the RSI on a workbook metric, what followed on the price (the engine's `loadSignalSeries`). The
      runs take it as the nightly kind does (`spec.metric`; Evaluate's run reads `inputMetric`).
    - `frequency: weekly_on_daily` or `monthly_on_daily`: the RSI on finished weeks' (months') closes, carried onto
      the days; a configuration starts its period × 5 (× 21) and 126 bars in (`rsiWarmup`).
    - Pairs are the page's Pair Combo rows, on daily bars only; a basket its Basket on "combined", on any of the
      five bars. Neither reads a metric ("Pairs and combined baskets run on price", the page's own note): refused.
    - A saved screen reopens the page in that mode, on that Input Series and frequency; this page's own saved
      state has always carried its pair list.
    - `evaluateScope` (`server/alerts/research.ts`) is the one rule for how a page's Evaluate handler is told what
      it reads: a pair's row is the page's Pair mode on its legs, a basket its Basket on "combined".
    - Checked on the real runs: every Evaluate signal, the Screen's firing names and Optimize's counts for a
      sample of configurations in both signal modes, each counted again from a Wilder RSI written out in the test,
      on the metric, on the ratio, on the index and on weekly closes carried onto days.
- **Oscillators** (2026-12-25, first as `oscillators`) is the third Research page, and the first whose sweep had to move.
  - The page's Stochastic sweep was written inside its component. It is `runStochSweep` in
    `client/src/lib/oscillatorsRun.ts` now, line for line, and the page calls it; the settings, grids and labels are
    in `oscillatorsDefaults.ts` and `oscillatorsRun.ts`. Before the move the page's block and the module were run
    against each other on 1,152 inputs (every frequency, both signals, close-only, a metric, band returns, a
    minimum hold, a grid of one with its firing info): the same answer each time. `research-run` holds the module
    to the nightly screen's own copy of the pass (`oscScreenFiring`) from then on.
  - The EWO's kernels were already `lib/workerPool`'s. `ewoTaskOf` builds the task the page hands its worker, for
    the page and for the run; `research-oscillators` calls the kernel with it, one name at a time (a name's grid is
    about 22,000 configurations, four seconds).
  - `now` is the page's: %K, or the EWO and its size against the name's average price, on the best configuration.
    The sweeps pick a name's best with a reduce that keeps the last of equal scores, so the run lists equal scores
    that way round and the best first (`ranked` in `server/alerts/research.ts`).
  - Not in it: the hourly frequency.
  - **A metric, projected bars, pairs and a basket** (2026-12-28, B5): on Optimize, Screen and the saved screen;
    Evaluate takes the first three (the page's Evaluate has a Pair mode and no combined basket, so a basket is
    refused there with the pages that take one). By the shared pieces RSI Regime and ROC use.
    - `metric`: the oscillator of a workbook metric, what followed on the price. The metric is its own high and
      low, so the Stochastic is read on closes alone there, as the page reads it (`closeOnlyRun`); the EWO reads a
      metric too. The Optimize run loads a list's metric in one request, as the page does (`primeSignalMetric`).
    - `frequency: weekly_on_daily` or `monthly_on_daily`: the oscillator on finished weeks' (months') last bars,
      carried onto the days; a configuration starts max(its three lengths × 5, 21) + 126 bars in.
    - Pairs: the tools' rows carry a pair by its label and legs; the page's own spelling for one
      (`__PAIR__:A:B`, which its fetch and its nightly screen read) is written where the page writes it: the
      Optimize run for its fetch, `oscPairRows` for the saved screen's list. Evaluate runs the page's Pair mode.
    - A basket is the page's Basket on "combined", its bars shaped as the page shapes them.
    - A saved screen reopens the page in that mode, on that Input Series and frequency; the page saves its pair
      list since #322.
    - Checked on the real runs: every Evaluate signal on a metric, on pairs and on the projected bars counted
      again from the Stochastic of that series, with what followed; the Screen's firing series on each and on a
      basket; Optimize's buys and sells for a third of the listed configurations on each, and a side's return a
      month on held to the price after a metric's signal and to the ratio's own on a pair; the EWO run on each.
  - The page opened with 10Y lit and a range from 2000 to today, as RSI Regime did. It opens on the lit preset's
    range now.
  - **A pair follows the date range** (the page changed, 2026-12-28). The page read a pair on every day both legs
    have, whatever range was picked, as ROC did: its one fetch (`fetchOscTickerData`, which its sweeps, its
    Evaluate and its nightly screen all go through) cut a name's bars by the range and a pair's by nothing. It
    cuts a pair by the same rule now (`pairInRange`, moved beside `filterByDateRange` in
    `lib/optimizerInputSeries.ts` for both pages); a range with under a year of days is skipped, as a name is.
    A pair screen saved on the page reads its own range from its next run. Its projected bars needed nothing:
    the Stochastic and the EWO both read finished weeks and months through the shared resampler already.
- **`page_runs` and `run_page`** (2026-12-26) are the pages outside Research (the full-app plan's B6), one set as
  `research_pages` and `research_optimize` are for the hub (B2): `page_runs` lists the runs and, with one, its settings,
  each read off the run's own strict schema (type, choices or limits, the page's default); `run_page` takes a run and
  its `settings` and refuses one it doesn't have with the run's list. A run is one entry in `PAGE_TOOLS`
  (`server/mcp/pageTools.ts`): its settings and its handler, which asks its run in the worker
  (`server/alerts/pageRuns.ts`, `PAGE_RUNS`, beside `RESEARCH`) and shapes the answer. The runs:
- **`page_screen` and `save_page_screen`** (2026-12-28, the plan's A3 for the pages outside Research) are each page's
  own nightly screen, the one its "Alert me" saves. `page_runs` lists them, and with `screen` gives a screen's
  settings off its strict schema. `page_screen` builds the spec the page would save and tries the kind on it (a read:
  nothing saved, nothing posted); `save_page_screen` does the same, then posts what the page posts: its kind, address,
  preset kind, name, reopen state and the spec. A screen still on its first run, or a name already saved for the
  kind, is left unsaved. The spec is the page's own: Fundamental prints' (the tear sheet's, `lib/fundamentalPrintScreen.ts`)
  is fixed; Ranking's is built in the screens' worker (`research-screen-ranking`, `server/alerts/pageScreenSpecs.ts`)
  from the page's loader on the names asked (else the workbook) by `rankingScreenSpec` (`lib/rankingTable.ts`), which
  the page's "Alert me" calls; the reopen state is the page's own keys (`restoreRanking`). The page's refusal (fewer
  than 3 names) is the tool's. Heatmap conviction (`heatmapScreenSpec`: the page's rows on its opening columns, then
  its |z|≥ buttons), Re-rate and Residence (`vrrScreenSpec` on the names table's own rows, its settings read by the
  table run's `vrrAsked`), Ratings (`ratingsScreenSpec`) and Short Interest (`siScreenSpec`) are built in the worker the
  same way. No names = the workbook without its hidden names; Heatmap and Re-rate reopen pinned to the names asked
  (`universePin`), the others on the page's own scope. Ratings' and Short Interest's column filters are asked for by a
  column's key or label and set as the boxes set them (`withFilter`, stamped in today's display units); a filter the
  column can't read, or a column the page lacks, is refused with the page's list. Trend Template
  (`trendTemplateScreenSpec`, its thresholds held to the page's inputs' bounds, `TREND_PARAM_BOUNDS`) is saved with
  the page's keys, which the page doesn't apply (its screens have no preset kind); the Setups Screener (`setupsScreenSpec`, its settings read by the table run's
  `setupsAsked`, its column filters or its top 10) reopens pinned to the names asked. Analogs reads one name or a
  pair's ratio (`analogsAsked`, the run's own), takes today's readings on the page's bars (`readToday`) and fixes each
  band there (`analogsScreenSpec`). HARSI deciles is the grid cell's alert (`harsiCellAlertCfg`,
  `buildHarsiDecilesAlertSpec`), built in the tool: one cell, entered, on the axes and weekly value given. Pair Rank
  takes `pair_rank`'s settings (`server/mcp/pairRankAsk.ts`, read by both) and builds in the worker on the run's own
  setup (`pairRankSetup`, then `pairRankScreenSpec`); it reopens on the settings, the page's names its own. The Pair
  Screener's spec is built in the tool (`lib/pairScreenerAlert.ts`, whose defaults and field limits the page's fields
  read) and reopens pinned to the names. Correlation's Dislocations takes `dislocation_scan`'s fields (`DISLOC_SETTINGS`)
  and names read as it reads them, builds in the worker (`dislocScreenSpec`, with the group run's history), and reopens
  with the names typed into the tab's scope, which the tab reads as additions. Regimes' regime flip takes a regime as
  `macro_regimes` does (`REGIME_FIELDS`, `regimeSpecOf` in `settingDoc.ts`), no names (it ranks every workbook name), and
  Performance's outcome metric and bars, built in the worker (`lib/regimeAlert.ts`, on `lib/metricView`'s view). Earnings
  reaction takes names or a pair set and the Screen view's settings (`lib/earningsReactionDefaults.ts`, whose menus the page
  reads), built in the worker on the page's own rows; it is price only, as the page's alert is, and typed names join the
  page's whole workbook when it reopens. Seasonal Patterns' Upcoming panel takes the page's scan (`SEASONAL_SCAN_FIELDS`,
  the fields `seasonality`'s course study takes, within the page's limits), its rank, Show N and min |t|, and the panel's
  look-ahead and side, on Performance's metric and bars; built in the worker by the page's scan (`seasonalScanOf`,
  `seasonalScanOnBars`) and fetcher, a name outside the workbook scanned on its own as the page scans its scope's
  (`loadPerfGroupRows`). It reopens the panel's controls and the metric; the scan settings are the page's own, since the
  panel's alert keeps none of them. The page reads a window's month-days in today's year, so in late December a window
  starting after New Year is not yet "upcoming" (only live windows cross the year): the tool's answer is the page's.
  MTF Setups takes names (one = Single, several = Ticker list), pairs (one = Pair, several = Pair combos as explicit
  pairs) or none (Universe: the workbook without its hidden names), and the page's fields in the order its switches
  apply them: the scope (pairs open at 1.5%, `targetOnScope`), the base (its density defaults, `defaultsForBase`), then
  each field given; all of it in `lib/mtfDefaults.ts` (pure, which `lib/mtfEngine` re-exports). The spec and reopen
  state (the page's serialize) are built in the worker.
  A wall's scan (`wall_scan`) takes the wall by its id or name from the saved walls (a starter wall the page only
  shows can't be read at night) and the panel's fields (`settingDoc.ts` `WALL_SCAN_FIELDS`; one left out is the
  panel's opening value, `DEFAULT_WALL_SCAN`, merged in the worker). The panel keeps no reopen state: its cards open
  the wall (`route`, `/wall/<id>/1`). run_page's `wall_scan` is the panel's Scan on the same fields.
  run_page's `mtf_setups` is MTF Setups' Run scan (`lib/mtfRun.ts`, which the page's Run calls) on the screen's
  fields and scope (`settingDoc.ts` `MTF_FIELDS`, `mtfSettingsAsk`; the worker's `mtfScopeOf`), with the page's
  As of, Only active, and the table as it opens (hit rate, highest first).
- **`pair_rank`** (2026-12-25) was the first. Pair Rank's nightly run
  was already one function, `runPairRankOrder` (`client/src/lib/pairRankAlert.ts`): closes, panel, every pair's
  verdict, the person's saved overrides, the order. `research-pair-rank` (`server/alerts/pageRuns.ts`, `PAGE_RUNS`,
  beside `RESEARCH` in the worker) calls it with `detail`, which adds what the page's Rank and Calls tabs show: its
  `deriveResult` per name (won, lost, too close, margin, agreement, best and worst pair, group and pooled place) and
  the strongest decided pairs.
  - The settings are the page's: its defaults, a preset's neutral band, floor and basis, the effective ratio or
    spread, the ladder, the within-group scope and what it leaves out, the price-only gate. They were inline in the
    page's component; they are `client/src/lib/pairRankSettings.ts` now, which the page calls (its "Alert me" spec
    too). The presets are `lib/pairRankPresets.ts`, which the tool reads for its list without loading the kernel.
  - A workbook name carries its classification (with the reclassifications); another name has prices only, so a
    valuation preset refuses it as the page does, and it is in no group.
  - Not in it: Ratios, the Setups tab, the Global universe's classification.
  - Tests: `page-runs` (the real engine: the order and scores are the nightly's to the digit) and `mcp.test.ts`.
- **`pair_rank_validate`** (2026-12-26) is the page's Validate tab on one bar size. Its code was inline in the
  page's component; it is `client/src/lib/pairRankValidate.ts` now, as it stood, and the page calls it: the legs and
  groups with enough history, the rebalance dates, the judge sets ("compare all presets"), each scoring job's
  payload, and what a set's scored dates come to (`walkForwardEval`, `pairWalkForwardEval`, each member alone, the
  fitted weights). Before the move the page's block and the module were run against each other on 90 inputs (every
  frequency but hourly, price and multiple bases, all pairs and within groups, a preset, a composite, every preset,
  the rank-average rule, 1 to 4 worker slices; 99 judge sets and 9 refusals of 5 kinds): the same answer each time.
  - `research-pair-rank-validate` scores each group's dates as one job in its thread; the page splits them across
    its workers. The slices are merged by date, so the numbers are the same (`page-runs` holds the run to three
    slices).
  - Not in it: the ladder's validation (refused by name, not dropped), the judge builder's fitted-weights "apply".
- **`pair_correlation`, `correlation_matrix`, `dislocation_scan`** (2026-12-26) are Correlation's Pairwise, Matrix and
  Dislocations tabs on the page's own code: `fetchPairwiseCorrelation`, `fetchMatrixCorrelation` or
  `fetchGroupMatrix` with `hrpCluster`, and `runDislocationScan` or the nightly screen's group walk
  (`groupDislocationScan`). The tabs' defaults and run rules were inline in the page: they are
  `client/src/lib/correlationRuns.ts` now, which the page reads (when a matrix or a scan is a group run, a matrix's
  lookback in its own bars, a group run's inputs, the vols HRP weighs by, a scan's clamped settings).
  - A leg is a spec as the page writes one (`TICKER`, `TICKER:metric`, `MACRO:id`). A basket leg is refused: the page
    builds its close from the members in the browser.
  - A name off the workbook has no subindustry here, so the idio mode leaves it out, as the nightly screen does.
  - Not in it: the regression on drivers, the saved lists and presets (A2).
  - Tests: `page-runs` (the real engine, against the page's own calls) and `mcp.test.ts`.
- **`analogs`** (2026-12-26) is the Analogs page's run. What it read and sent was spread across the page's effects
  and its Run button; it is `client/src/lib/analogsRun.ts` now, which the page calls: the bars cut at the as-of date
  (a pair's ratio, finished weeks or months), the macro and metric readings carried onto them, the outcome on a
  metric or the benchmark, the regime split (its loader moved there from `components/AnalogRegime.tsx`, which
  re-exports it), the request `runAnalogs` takes, and the page's one-line reading (`plainRead`). Before the move the
  page's code and the module were run against each other on 528 inputs (three bar sizes, pairs, as-of dates,
  benchmarks, a metric outcome, macro and metric conditions, every regime mode and a missing series): the same
  answer each time, `runAnalogs`' whole result included.
  - The run is seeded, so a repeat gives the same luck test.
  - Not in it: Across peers and Rank the group (the page's other panels), Similar Setups.
  - Tests: `page-runs` and `mcp.test.ts`.
- **`similar_setups`** (2026-12-26) is the Similar Setups page's search. What the page did in its component (the
  series for a selection with SPY aligned onto it, the consensus across feature presets, the per-name list and each
  name's row, the note on metric features) moved into `client/src/lib/similarSetupsRun.ts` with the page's top-level
  helpers, and its defaults and the choices its selects offer into `lib/similarSetupsDefaults.ts`, which `run_page`
  holds a run's settings to. The page calls both. Before the move the old code and the module were run against each
  other 1,027 times (twelve subjects: names, a short one, a missing one, a typed pair, Pair mode, two lists, two
  groups; seven feature sets with time and metric features; ten algorithm settings; the consensus; the per-name rows of
  names and pairs): the same answer each time.
  - A subject is a name, a pair's ratio (`A/B` or `pair_with`), a saved list's own index (its weighting), or a group's
    equal-weight index; `per_name` adds each member's search, held to 100 names a call (1,000 as a job).
  - The answer: today's z on each feature (and the features left out, with why), the horizons' statistics against
    every bar's, the matched dates nearest first, the consensus and the per-name rows as the page sorts them.
  - Not in it: Charts' Similar Setups panel.
  - Tests: `page-runs` (the real engine) and `mcp.test.ts`.
- **`setups_screen`** (2026-12-26) is the Setups Screener's Run. The page's search per name was already the engine
  module's (`client/src/lib/setupsScreenEngine.ts`, which its nightly screen reads); its Run loop (SPY, then batches
  of 6 names, 4 with the consensus), the composite on each row, the table's order and its two top-ten lists moved
  there from the component, and its defaults and choices into `lib/setupsScreenDefaults.ts`. The page calls them, and
  its Alert me takes the consensus' presets by the same rule. Before the move the old code and the module were run
  against each other 53,861 times (352 runs over four universes, daily and weekly bars, an as-of date, four feature
  sets, four algorithms, the consensus with all, some and no presets; on each, the composite, the top lists and the
  order on every column both ways at each horizon): the same answer each time.
  - Names come as tickers or a saved list's: 100 a call, 1,000 as a job.
  - The answer: the rows the table opens with (composite highest first) at the horizon, the top ten each way, and the
    names it didn't search with why.
  - Tests: `page-runs` (the real engine) and `mcp.test.ts`.
- **`sigma_snapshot`** (2026-12-26) is Event Lab's Sigma Snapshot, Live and Period. What its component did to make the
  table (each name's history and volatility: workbook names, names off it, pairs, a group's outsiders in bulk, on price
  or a workbook metric, daily, weekly or monthly; then the live quotes, a pair's from its legs, each row's move, the
  period rows, the order and the counts strip) moved into `client/src/lib/sigmaRun.ts` as it stood, and its settings'
  defaults and choices into `lib/sigmaDefaults.ts`. The page calls them. Before the move the old code and the module
  were run against each other on 311 settings (every bar size, mode, horizon and lookback, price and a metric in both
  change modes, with names off the workbook, pairs, a list's outsiders and names with no prices): the rows, the quotes,
  1,555 period tables, every sort both ways and the counts, the same each time.
  - Names: tickers (the workbook's, or any name the store holds, on price), pairs `A/B`, a saved list; none = the whole
    workbook. 500 a call, 5,000 as a job.
  - The answer: the table as it opens (largest move either way first, or `sort`), its counts (beyond 1, 2 and 3σ, up,
    down), when the quotes were read and the market's state, and the names with no prices. A metric with no series for
    any name asked is refused.
  - Not in it: Earnings mode, the index and ETF rows, the past-moves analogs and the distribution chart.
  - Tests: `page-runs` (the real engine) and `mcp.test.ts`.
- **`price_action`** (2026-12-26) is Event Lab's Price action: every bar where its conditions fired, and what followed
  at each horizon against an ordinary bar's (the edge). The study was already `lib/eventStudyRun`'s `computeStudy`;
  what the component did around it (each name's series: the workbook's, a basket's or the store's; the calendar,
  fundamental and metric inputs; one name's and one pair's study; the group's run, the workbook's names then the names
  off it in bulk; the pair set's run; the table's order; the pooled summary) moved into
  `client/src/lib/priceActionRun.ts` as it stood. The condition vocabulary (types, kinds, a new condition's defaults)
  moved out of `lib/eventSources.ts`, which reaches the engine, into the pure `lib/studyConditions.ts`, which
  `eventSources` re-exports, so the connector's settings read it. The page calls them. Before the move the old code
  and the module were run against each other on 582 studies (18 condition sets of every type, daily, weekly and
  monthly bars, price and a metric outcome, a name, a basket, names off the workbook and a missing one, pairs) with
  61,693 events, 690 group rows, 162 pair-set rows, 7,560 sorts and 105 pooled summaries: the same each time.
  - Conditions are the page's, in its own field names (`sigma`, `sigmaWindow`, `mcMetric`, …); a field left out is
    the page's new condition's. The subject is one of `ticker` (with `pair_with` for a pair), `pairs`, `tickers` or a
    saved `list`; none is the whole workbook as a group. 1,000 names a call.
  - The answer: one subject's stats and baseline at each horizon and its newest events; a group's or a pair set's rows
    in the page's order (edge at 20 bars, or a weekly or monthly study's third horizon) and the pooled summary, with
    the names it couldn't load or left out and why.
  - Not in it: the column filters, the presets and the CSV.
  - Tests: `page-runs` (the real engine) and `mcp.test.ts`.
- **`rank_matrix`** (2026-12-26) is Rank Matrix's Stocks tab: every ranking of a group as a column of oriented
  percentiles (Technical strength, Earnings momentum, PCA cheapness, Seasonal, Analogs, Live signal, Macro regime,
  Near support, and the HARSI pullback, shown but never counted), Agreement (their mean over at least `min_have`
  counted columns), Split (best less worst), and Validate if asked. These are the models Weekly Ranks' Vs models
  compares a ranking with, so it is also the models' ranks for any group on demand. The columns were already
  `lib/rankMatrixRun`'s; what the component did with them (the Run on one load of prices, which columns count, the
  table's filter and order, Validate's extra histories and its test) moved into `client/src/lib/rankMatrixTable.ts`
  as it stood. The analogs history Validate reads now runs its worker's kernel inline where there are no Web Workers,
  as the other columns already did. Before the move the old code and the module were run against each other on 4 runs
  (all nine columns, seven, three, and seven with every history), 3,888 sorts and 16 validations: the same each time.
  - It runs on each ranking's defaults (the page's "defaults" settings mode): the pages' saved settings live in the
    browser. 8 names or more, as on the page; none is the whole workbook.
  - The group is built as the page builds it (`matrixNames`): the workbook less the hidden names
    (`fetchWorkbookTickers`), each with its classification, and a name off the workbook with its Global Universe
    row's (matched by ticker, FactSet code or price symbol, as a basket's outsiders are). The classification is the
    seasonal column's peers.
  - The answer: each column (what ranks high, how many readings, its own validate t), the rows in the page's order
    with each column's percentile, rank and reading, and Validate's rank correlations and top-minus-bottom returns
    with the page's warning about many tests.
  - Not in it: the course, chart and snapshot columns, the column correlations, and the Pairs tab.
  - Tests: `page-runs` (the real engine) and `mcp.test.ts`.
- **`rank_matrix_pairs`** (2026-12-26) is Rank Matrix's Pairs tab: every pair of the group (two of one sub-industry,
  or any two) and the newest saved Pair Book's pairs in it, each pair ranking's call (the Pair Book, Disloc
  reversion, Seasonal pairs, Relative earnings: the leg it favours and how strongly), the consensus leg, Split,
  Conflict, and Validate if asked (the consensus and each ranking but the Pair Book, which has no history).
  - The tab's code (the pairs in scope, the Run on one load of the legs' prices, the filter and order, Validate's
    extra histories and its test) moved into `client/src/lib/pairMatrixTable.ts` as it stood. Disloc reversion's
    two batch calls moved out of `workers/dislocRank.worker.ts` into `lib/dislocRank` (`pairsNow`,
    `pairsHistory`): the worker calls them, and where there are no Web Workers `lib/pairMatrixRun` runs them inline,
    as Seasonal pairs already did. Run against the old code (the old worker through a stand-in) on 12 runs, 1,536
    sorts and 48 validations: the same each time.
  - The group is `matrixNames`'s, as for `rank_matrix`. `book` is `newest` (the tab's start), `none`, or a saved
    Pair Book's date. At most 20,000 pairs, as on the tab.
  - The Pair Book is read from the saved Pair Rank snapshots (`loadServerPref`). A server thread never posts a
    pref's local copy back (`lib/serverPrefs`: `__vizServerThread`, set by `server/alerts/browserStandIns.ts`): its
    stand-in localStorage lives as long as the thread, and the one-time migration would otherwise post an earlier
    read's copy back once the server's value is gone (a deleted snapshot saved again by a read). There a value the
    server no longer has reads as none; the copy is still the answer when the server can't be reached.
  - Not in it: the Chart says column and sort (the browser's own direction reader) and the CSV.
  - Tests: `page-runs` (the real engine; the migration guard proved by turning the flag off) and `mcp.test.ts`.
- **`ranking`** (2026-12-26) is Ranking's Table and its Validate tab: each name's cross-sectional z of every metric
  (over the whole workbook, as on the page), the composite (the signed, weighted mean of the z's), and each metric's
  value in the page's units with its percentile and z in its own history and in its group.
  - What is ranked: a template from the page's menu (only the metrics the workbook holds, as `applyTemplate` keeps
    them), one saved on the page (`/api/ranking-templates`), or metrics given; weights and signs given replace the
    template's. The order is the template's (`templateOrder`) unless `sort` names a metric and a reading.
  - Validate (`validate: true`, or the tab's settings: years, rebalance, within a level, the cross-section's share,
    buckets) is the tab's own run on the names ranked: rank correlation and best less worst bucket by horizon, the
    buckets, each metric alone, the compounded buckets, and with two metrics or more the ridge fit (the Ridge
    Ranker): its out-of-sample rank correlation and t, `beats_noise` (the tab's rule) and the weights "Apply to
    Weights" would set.
  - The page's code moved as it stood: the templates into `client/src/lib/rankingTemplates.ts`, the composite rows,
    trails and order into `lib/rankingTable.ts`, the tab's run into `lib/rankingValidateRun.ts`, its settings into
    the pure `lib/rankingValidateDefaults.ts` (which the tool reads: `rankingTemplates` reaches the engine door, so
    the tool names its templates in prose and the run's refusal lists them). Run against the old code on 17
    templates, 120 tables, 12,840 sorts and 10 validations: the same each time.
  - Not in it: the revision, attribution and Chart says columns, Validate's two-metric quadrant, and the CSV.
  - Tests: `page-runs` (the real engine) and `mcp.test.ts`.
- **`val_rerate`** (2026-12-26) is Re-rate and Residence's table (`/valuation`): for each name and metric (the page's
  units), where it sits in its own history now (richness 0–100 by the metric's orientation, so 100 is always rich; z),
  the scenario, the moves to its median and its ends, the time spent in each richness band with its tail spells and the
  median return over the horizon after days in a tail. `columns` gives each column in the page's own words.
  - The scenario is the page's Anchor: a % move (for a valuation multiple a price move), the nearest support and
    resistance found on the metric's own history, or a moving average of the price or the metric. The lookback is a
    preset or days; each day is judged against the lookback before it, or all history before it (`basis`).
  - `families` are the page's column groups: rerate and time (its defaults), level (average, spread, premium) and
    tails (the shape of the daily changes, or every 5th or 21st bar's).
  - `pairs` is the page's pairs mode, every pair of the names as a ratio (the price's, or the first metric's), up to
    the page's 4,005; `pinned` adds chosen pairs to the names table as the page's pinned rows. A name whose series is
    too short or stopped printing has no reading (the page's freshness rule), and the answer lists it.
  - The page's code moved as it stood: its rows (each name's cells, the pairs, the pinned pairs), a cell's reading
    under each column, the tails, the Cheap / Fair / Rich counts and the order into `client/src/lib/vrrTable.ts`; its
    defaults, choices, horizons and lookback presets into the pure `lib/vrrDefaults.ts` (`rerateEngine` and
    `valuationRerate` re-export them); `computeReturns` out of a component into `lib/valuationContext.ts`. Run against
    the old code on 108 runs, 99,144 cells and 16,128 sorts: the same each time.
  - Not in it: the distribution views (small multiples, overlay, box, peers now), the grouping, the column filters and
    the CSV.
  - Tests: `page-runs` (the real engine) and `mcp.test.ts`.
- **`bull_bear`** (2026-12-26) is the Valuation Workbench's Bull / Bear lens (`/valuation-workbench`): for each name, a
  bear, mid and bull P/FFO (this year's estimate, next year's, or the last twelve months) from four anchors (its own
  history, its peers, the growth its peers are paid for, the 10-year rate), the blend of the ones that hold, the price
  each gives with the estimate held flat, the moves to them, R/R (up ÷ down, the downside floored at 2%) and how far
  apart the anchors are. `columns` gives each in the page's words, with its warning that R/R did not predict 12-month
  returns.
  - `ticker` is the One name view: the name's row with each anchor's bear, mid, bull, prices, sample and note. Else the
    All names table: the names, a saved list or a group (none = the whole workbook), the peers from the whole workbook.
  - Your own multiple for a name and basis (saved on the page, a server pref per data mode) is read, never written: its
    price, the move to it, where it sits against the blend and, with anchors, its percentile in each anchor's outcomes.
  - The page's code moved as it stood: the table's columns, rows, order and counts into `client/src/lib/bullBearTable.ts`;
    the controls' settings and lists into the pure `lib/bullBearDefaults.ts` (`bullBearControls` and `bullBearData`
    re-export them), its formatters, settings mapping and peer pool into `lib/bullBearUi.ts`. The run is the All names
    view's (`bullBearUniverse`), whose Web Worker a Node thread lacks, so it takes its own inline path. Run against the
    old code on 180 tables, 7,560 sorts and 240 peer pools: the same each time.
  - Not in it: the charts, saving a multiple of yours, the CSV and the Valuation Screener's Bull / Bear tab.
  - Tests: `page-runs` (the real engine) and `mcp.test.ts`.
- **`attribution`** (2026-12-26) is the Valuation Workbench's Attribution lens (`/valuation-workbench`): a price move over a
  window split into re-rating (the multiple) and revisions (the estimate), Δln(P) = Δln(M) + Δln(E), with each one's
  share and whether they agree. The price move is a simple %, the two parts log %, as on the page (`columns` says so in
  the page's words), so they don't add up exactly.
  - `symbol` (a ticker or a pair A/B) is the Single view: the split, the page's one-line takeaway, where the multiple
    sits against its own last 5 years (rich or cheap), and the cumulative and rolling paths at month ends, on daily,
    weekly or monthly bars. Else the Table: each name's split (names, a saved list or a group; none = the whole
    workbook) in the page's order, with their equal-weight average.
  - `basis` auto is the page's: FFO, then EPRA, then EPS. `roll_adjust` is the page's FY roll switch, which books a
    fiscal-year roll's step to the multiple; the run sets it in the worker's own memory only.
  - The page's code moved as it stood: the view, paths, shares and takeaway into `client/src/lib/attributionView.ts`,
    the context helpers into `lib/attributionContext.ts`, the Workbench's run over names, aggregate and order into
    `lib/attributionTable.ts`, the settings into the pure `lib/attributionDefaults.ts`. Run against the old code on
    4,050 views and contexts, 4,030 takeaways, 200 aggregates and 3,200 sorts: the same each time.
  - Not in it: the charts, the Runs panel, a basket as one symbol (give its names: the Table's average is its strip),
    the CSV.
  - Tests: `page-runs` (the real engine) and `mcp.test.ts`.
- **`rv_track_record`** (2026-12-26) is the Valuation Workbench's Premium / Discount lens (`/premium-discount`): its own
  relative-value verdict on a name (Attractive, Neutral or Expensive: today's premium against the premiums history paid
  at a growth gap like today's, and the gap against the gaps at a premium like today's, with both samples), and the
  verdict's track record (recomputed every 5 trading days from earlier data only, against the subject's 1-year return
  less the comparison's after each day: per verdict the samples, the median and the share called right). Verdicts lean
  long with drift, so Attractive's share is read against the Neutral row. This is the lens's verdict; `relative_value`
  gives the screeners' (`shared/rvVerdict.ts`).
  - `compare`: `peer` (the ticker's group at `level`, or `peer_value`), `ticker` (`vs` another name), `basket` (a saved
    `list`) or `group` (`group_a` against `group_b`, each a level and name or a list; All REITs by name). A list is
    cap-weighted or its median (`weighting`).
  - A list's median failed on the lens until 2026-12-26 (`getGroupMedianSeries` gave its aggregate by date index, so
    every premium came out empty, on Charts' P/D subplots too); it now gives dated points, as the cap-weighted one does.
  - The page's code moved as it stood: the verdict and the track record into `client/src/lib/pdVerdictCore.ts`, the
    four modes' loaders into `lib/pdLoad.ts`, the defaults and band choices into the pure `lib/pdDefaults.ts` (the
    universe defaults' two metrics live there too). Run against the old code on 58 loads, 960 verdicts and 960 track
    records: the same each time.
  - Not in it: the charts, the universe scope and the peer filter (the whole workbook is read), the similar-days panel.
  - Tests: `page-runs` (the real engine) and `mcp.test.ts`.
- **`metric_regression`** (2026-12-26) is Correlation's Regression tab (`/correlation`): if X moves this much, how much
  does Y move, on one name (`names: one`, `focus`) or pooled over a group (`group` a level and name, `tickers` or a
  `list`; none = every workbook name), each name against its group that window when `vs_peers`.
  - X is each name's own metric (`x_metric`), a macro series (`x_macro`) or one ticker's metric (`x_ticker`,
    `x_ticker_metric`); `% or level` change each (default the metric's own). `window` 1, 3, 6 or 12 months, `lag`
    −3 to 3 windows, `outliers` the share of the biggest X moves dropped, `side`, `history` (all or the last 15, 10, 5
    years), `roll` (a fiscal-year roll's step removed).
  - The answer and its likely range; where Y is built from X, the arithmetic part and the rest; the page's verdict and
    warning; past moves of about this size; the cuts (rises, falls, earlier and later halves, the arithmetic and the
    rest) with each fit's slope per step, range, t, p, R² and counts; far-off points counted less, the placebo and the
    dates slid; slopes by timing and by move size; each name's own and pulled slope (by the pulled slope, `top`).
    Slopes are per the page's step of X (+1%, +100bp, +1pp, +1 unit). How two moved together, not cause.
  - The panel's code moved as it stood into `client/src/lib/regressionRun.ts`; the settings and choices into the pure
    `lib/regressionDefaults.ts`. Run against the old blocks on 30 member sets, 30 fits, 180 readings and 120 window
    checks: the same each time.
  - Not in it: the scatter and the charts, the CSV, the scope picker's nations and exchanges.
  - Tests: `page-runs` (the real engine) and `mcp.test.ts`.
- **`driver_scan`** (2026-12-26) is Correlation's Drivers tab: every cached macro series (and, with `include_lists`,
  every saved list and auto basket, as the page's list holds them) correlated with a name's or a list's aggregate close
  (`list`, by name or id) as its price or its 1, 5, 21 or 63-day returns (`target`), over windows of 30 to 756 bars
  and leads / lags of −60 to +60 bars (+ = the factor leads).
  - Per factor, strongest first: its best |correlation| and sign, rank correlation, window, lag, steadiness across
    windows, observations, p-value and its best per window. Each row is the best of every window and lag tried, so its
    p-value is smaller than one test's.
  - The run moved as it stood out of the page into `client/src/lib/driverScanRun.ts`; the defaults into the pure
    `lib/driverScanDefaults.ts`. Run against the old code on 36 scans (3 refused alike), 75 rows and 78 progress
    calls: the same.
  - Tests: `page-runs` (the real engine) and `mcp.test.ts`.
- **`pair_detail`** (2026-12-26) is Pairs › Compare (`/pairs`) on one pair: `a` / `b` tickers or `list_a` / `list_b`
  (a saved list or auto basket by name or id: its series for the leg's metric), on `metric` (default close) or one name
  on two (`metric_b`); a leg the workbook doesn't hold compares close (`price_only_legs`).
  - The stats strip now: the ratio, its log, its z over `z_window` bars, the spread z on a `beta_lookback`-bar beta
    over `spread_z_window`, the OLS residual z over `ols_resid_window`, correlation, rolling beta and R², the percentile
    rank, the beta-adjusted spread rolling and in sample; the ratio's mean, σ, low and high; the cointegration test
    (ADF, p-value, half-life, hedge ratio). A stale pair has no readings now (`data_ends`).
  - % Residence on both bases (each band's share and bars, the band now, each tail's runs and their median length),
    the OLS fit of A's log returns on B's, and the Return Distribution tile (`dist_window` 1y, 3y, 5y or all,
    `dist_bins`, `dist_bars`): its histogram, mean, median, quartiles, σ, tail statistics and where the latest return
    stands. `stats_on` puts every statistic on weekly or monthly bars, each window counting those bars.
  - `every` (week or month) adds each line's history, one value a period, over the last `years`.
  - The page's code moved as it stood into `client/src/lib/pairsDetail.ts`, its settings into the pure
    `lib/pairsDefaults.ts`, and the Return Distribution's statistics into `lib/distStats.ts`. Run against the old blocks
    on 81 loads (9 refused alike), 72 stat reads, 288 distributions, 8 signal analyses and 7 lens pairs: the same.
  - Not in it: the charts, quick pairs, templates, Open in Charts.
- **`pair_signals`** (2026-12-26) is Pairs › Compare's Signal Analyzer and valuation lenses, same legs. On the pair's
  daily rows (200 days at least): each signal now (ratio z, OLS residual z, spread z, percentile), the best one now with
  its direction, expected 20-day move and the prices it implies, and one `signal`'s buckets (the ratio's average move
  and hit rate 5, 10, 20 and 60 days after, the bucket now marked) with its closest past analogs (`analog_bars` daily,
  or monthly at 1, 3 and 6 months). Then Ratio Attribution (the ratio's trailing 1-year move: the multiple's part and
  the FY2 estimates') and Premium vs Growth (A's premium to B on `P/FFO FY2`, the growth gap on `FY2 FFO Growth`, the
  universe's metrics), for two workbook names; `every` adds their history. What followed in the pair's own past, not
  a forecast.
  - Tests: `page-runs` (the real engine) and `mcp.test.ts`.
- **`book_matrix`** (2026-12-26) is the Long/Short Book's Matrix (`/book`), its Correlation view, on the person's saved
  Book, as the page runs it:
  - the Book's window and bars, or `window` (60, 120, 252, 504 trading days) and `freq` (daily, weekly);
  - its saved scope as the pool: the kernel's dates are every series' days, so the pool moves the window;
  - each long against each short with `pairWords`' reading, each row's and column's average and each long's best short
    (`shape` all: every name against every other, with its average to the other side and to its own);
  - the averages with each name weighted by its weight today in its leg's basket, under the Book's own weighting choice
    or the one asked (`weighting`: sizes, equal, market_cap, inverse_vol; docs/book-baskets-plan.md B2), with each
    leg's rule in words and the weights (`weighting_rule`, `weights_now`), in book order or most hedged first (`order`);
  - the overall long-vs-short ρ, the Hedged tile, and the long leg against the short leg: ρ, the longs' beta on the
    shorts, the rolling ρ now, lowest and highest (`every` adds its line).
  - The page's run moved as it stood into `client/src/lib/bookRun.ts`, the Matrix's block into `lib/bookMatrix.ts`, the
    scope's restore into `lib/groupScope.ts` (`savedScopeFields`), the choices into the pure `lib/bookDefaults.ts`. Run
    against the old blocks on 24 scope restores, 360 rule sets, 216 runs, 144 matrices and 36 pair lists: the same.
  - The live Book only: not a snapshot or a past date, an open tab's Universe filter, the Matrix's other views, Ratios
    or Find. How they moved, not what comes next.
- **`basket_performance`** (2026-12-26) is Basket Performance (`/basket-performance`), the page's table:
  - every basket of the `sets` switched on (Economy … Tags, by key or label, and My baskets; `splits` adds the
    subindustries by country and exchange; `search` narrows by name or member);
  - its returns over 1D … 12M, YTD and `custom_start`, by its own index or (`weighting` equal) its members' plain
    average, and how far it is from the `bench` (the universe cap-weighted or equal, VNQ, SPY, or a list);
  - its members' breadth, spread, best and worst five on the sort `period`, and its Move z, in the page's sort
    (`sort_by`, `dir`) under each set, `limit` rows a set;
  - `basket`: its member table, each member's returns, z in the basket, vs the basket, and its valuation on `metric`
    (the value, its z against the basket's peers, its percentile against its own 5 years);
  - `preset`: one of the page's presets first (ready-made, or saved on the page: another data mode's says so), then
    the settings given. Only the settings given reach the run, so a preset's stand.
  - The page's code moved as it stood into `client/src/lib/basketPerfRun.ts`, the settings and presets into the pure
    `lib/basketPerfDefaults.ts`. Run against the old blocks: the same.
  - Not in it: the sparklines, the heat colours, Group by. What happened, not what comes next.
- **`rates_forward`** (2026-12-26) is Rates Forward (`/rates-forward`), the page's readings on FRED's Treasury yields:
  - the spot curve, and the forward curve bootstrapped from it today, 30 and 90 days back;
  - the cuts it prices by 12 and 24 months from the 3-month bill;
  - the 2-year and the 2s10s with their changes (the page's: 44 and 131 calendar days back), the 10-year split into
    expectations and term premium;
  - the convexity score, its four parts with the page's reading of each, and where it stands in its last 10 years on
    `score_freq` points (daily, weekly as the page opens, monthly); `history` adds the line.
  - The page's code moved as it stood into `client/src/lib/ratesForward.ts`, its points switch into the pure
    `lib/ratesForwardDefaults.ts`. Run against the old code: the same. What is priced now, not a forecast.
- **`macro_regime`** (2026-12-26) is Macro Regime (`/regime`), the page's growth × inflation quadrants:
  - each month's regime and Mild / Strong tier from FRED's GDP (GDPNow after the last print) and CPI, confirmed after
    `confirm_months` (1, 3 as the page opens, 6); the regime now, since when, the 6-month moves behind it, the moves
    that would change it, and the market's latest readings;
  - each regime's share of history, the recent `episodes`, the last 24 months' path;
  - each name's return in each regime (or a `metric`'s change, `change` pct or level), the regime averages, in the
    page's sort (`sort_by` a regime or name, `stat`, `dir`), `limit` rows;
  - names: a `list` (saved, or an auto basket), `tickers`, or every workbook name (hidden names out); names off the
    workbook read their closes, and a metric run says it can't read them.
  - The page's code moved as it stood into `client/src/lib/macroRegime.ts`, its choices into the pure
    `lib/macroRegimeDefaults.ts`. Run against the old code: the same. What happened, not a forecast.
- **`signal_rank`** (2026-12-26) is the Universal Hit-Rate screener's Live Signal Rank (`/universal-screener`, its Rank
  view):
  - at every month-end each stock's live signals (fired within `live_bars` trading days) are scored on the trades
    finished by then, and the best is that month's pick;
  - today's stocks with a live pick, ranked by their past picks' record (`rank_by`, scored from `min_picks`), each with
    its training and walk-forward figures (`picks` adds its recent month-end picks and what followed);
  - Validate's test of the record across the stocks over `years`, with the panel's verdict;
  - signals: the screener's enabled price/volume ones (its defaults unless `signals`); `bars` daily or weekly
    (completed weeks); names: a `list`, `tickers`, or every workbook name (hidden names out).
  - The panel's scan, list and verdict moved as they stood into `client/src/lib/signalRankScan.ts`, its choices into
    the pure `lib/signalRankDefaults.ts`. Run against the old code: the same. A long run: start it as a job. Chart says'
    column is `chart_says`.
- **`pair_ratios`** (2026-12-26) is Pair Rank's Ratios tab (`/pair-rank`, `/pair-ratios`):
  - every pair of the legs on one `metric`: the ratio now, its z against its own `lookback`, its mean and spread, its
    30- and 90-day changes;
  - the tab's filters (`extreme_only` beyond `z`, `filters` a range a column), its sort (`sort_by`) and its `search`;
  - legs: a `list`, `tickers`, or every workbook name (hidden names out), and `basket_legs` (lists as legs of their
    own, by their series; `basket_pairs_only`). A leg off the workbook is its price in its own currency.
  - The tab's code moved as it stood into `client/src/lib/pairRatiosRun.ts`, its choices into the pure
    `lib/pairRatiosDefaults.ts`. Run against the old code: the same. Where a ratio stands, not a forecast.
- **`guidance_walk`** (2026-12-26) is Event Lab's Guidance walk (`/guidance-walk`), from the uploaded fundamentals:
  - one company's guidance for one `family` (FFO, AFFO, EPS, Revenue or EBITDA) print by print: the low–high band and
    midpoint, the Street's FY1 at each print, the fiscal-year actual on its Q4 print (`prints: false` leaves these out);
  - the per-year table, newest first: initial guide (`first_on_file` when the sheet starts mid-year) → latest, raises
    and cuts, latest mid vs initial, the Street at issuance (FY1 about 30 days after the initial), and the actual
    against the initial, the latest and the Street (`pending` until reported);
  - with no `ticker` it opens on the first company, as the page does, and lists every company covered.
  - The page's code moved as it stood into `client/src/lib/guidanceWalkRun.ts`, its families into the pure
    `lib/guidanceDefaults.ts`. Run against the old code: the same. What guidance did, not a forecast.
- **`fundamental_drivers`** (2026-12-26) is Event Lab's Fundamental drivers (`/fundamental-drivers`), from the uploaded
  fundamentals:
  - which reported KPIs moved the stock at its prints: the reaction (`horizon`: the reaction day, the open gap, +5, +20
    or +60 days; `excess` net of a `benchmark`; or a `metric`'s change across the print) regressed on each KPI's reading,
    a row per KPI × `measure`, in the table's order (|t| unless `sort_by`), with the slope per 1σ, r, R², ρ, the hit rate,
    the partial r beyond the headline surprise (`control`) and what the latest print implied;
  - one `ticker` (the first covered, as the page opens), or `view: group` pooled after a within-name z over a `list`,
    `tickers` or every covered name (names without fundamentals listed);
  - `expected_false`: how many rows with |t| ≥ 2 chance alone would give.
  - The page's code moved as it stood into `client/src/lib/driversRun.ts`, the kernel's choices into the pure
    `lib/driverChoices.ts`, the table's sort into `sortRowsBy`. Run against the old code: the same. A regression on past
    prints, not a forecast.
- **`chart_similar_setups`** (2026-12-26) is Charts' Similar Setups panel, on the name's bars on the date axis (as Charts
  hands them to the panel):
  - today's six signals on `ticker` (distance from the 50- and 200-bar averages, 1M and 3M return, 30-day volatility,
    RSI-14, or the `signals` given), each z-scored against the name's own history;
  - the `top_n` past bars nearest them (none from the last `exclude_last`), with their distance and z's, nearest first
    unless `sort_by`;
  - their forward 1M / 3M / 6M / 1Y: median, mean, quartiles, the share up and down, and the same shares over every
    candidate (the base rates);
  - on the chart's `bars`: weekly and monthly match on completed periods, an hourly chart on days.
  - The panel's matching moved as it stood into `client/src/lib/chartSimilarSetups.ts`, its signals and choices into
    the pure `lib/chartSimilarDefaults.ts`. Run against the old panel: the same. What followed, not a forecast.
- **`chart_patterns`** (2026-12-26) is Charts' Patterns panel, on a daily Charts pane's candles (the name's own bars over
  its whole history, else the workbook axis's):
  - the patterns the detector finds with the panel's `sensitivity`, `max_patterns`, `lookback_bars`, `timeframe` and
    `patterns`: what the chart draws (`main_lines_only`, Charts' default: the two key ones; off: every one found), each
    with its dates, side, confidence, trigger and target, and how many were found;
  - the panel's most relevant five (`most_relevant`), with what their relevance is made of;
  - `timeframe: both` detects on daily bars, as Charts does, and the answer says so.
  - Read with hindsight: the answer quotes the catalog's `patterns` entry on what reads later bars, and names the
    engine's entries to use instead. ChartPane's code moved as it stood into `client/src/lib/chartPatternsRun.ts`, Charts'
    candles into `lib/chartOhlc.ts`, the panel's lists and defaults into the pure `lib/patternChoices.ts`. Run against the
    old code: the same.
- **`ratings_verdict`** (2026-12-26, plan step C) is the Ratings page's verdict backtest on one workbook name (its
  Backtest button):
  - Buy% (Buy ÷ the Buy, Hold and Sell analyst counts) on each sampled date sorted into loved / unloved × rising /
    falling (and mid) against its own history; each state's dates and forward returns (median, against all dates, %
    up, the overlap-adjusted t); the verdict at `horizon`; today's state; how the Buy% change lined up with the return
    after it (`analyst_follow`); with `samples`, the last sampled dates as the modal's CSV has them.
  - Daily or monthly `bars`, each with the modal's preset; the boxes it lets you change (`hi_pctile`, `lo_pctile`,
    `trend`, `deadband`, `step`, `horizon`) at the floors its boxes take. Too short a history is the modal's "Not
    enough" note.
  - The modal's labels, presets, Buy% and the monthly resample moved as they stood into `client/src/lib/ratingsBacktest.ts`,
    its loading into `lib/ratingsBacktestLoad.ts`. Run against the old code: the same.
- **`si_verdict`** (2026-12-26, plan step C) is the Short Interest page's verdict backtest on one workbook name (its
  Backtest button), the kernel `ratings_verdict` reads too:
  - short interest (the workbook's `Short Interest%`, or FINRA's with `source: "finra"`, as the page's source switch)
    on each sampled date sorted into high / low × rising / falling (and mid) against its own history; each state's
    dates and forward returns; the verdict at `horizon`; today's state; how the change in short interest lined up with
    the return after it (`si_follow`); with `samples`, the modal's CSV rows.
  - Daily or monthly `bars`, each with the modal's preset, and the boxes it lets you change. Too short a history is the
    modal's "Not enough" note.
  - The modal's monthly preset and run moved as they stood into `client/src/lib/siVerdict.ts`, its loading into
    `lib/siVerdictLoad.ts`. Run against the old code: the same.
- **`spread_technicals`** (2026-12-26, plan step C) is Yield Correlation's Spread TA tab: the 10y–2y (or 5y–2y, 10y–5y)
  spread from `/api/yc/spread-ta`, with the tab's RSI(14), MACD(12, 26, 9), Bollinger(20, 2) and every moving average
  it offers, computed by the engine as the tab draws them. It answers the newest reading of each (the spread's change on
  the day too) and, with `bars`, the newest points with each line and the averages in `mas` (left out, the tab's
  `sma_50`), in basis points as the tab shows them; a line's warm-up is null.
- **`global_universe`** (2026-12-26, plan step C) is Universe › Global's table, as the page lists it:
  - the listings the alert database keeps, less the names hidden on the page, with the reclassifications;
  - each row's levels, price, market cap, sales, volume, P/E, next earnings (FMP's calendar) and last report (FMP's
    actuals, else the upload's last print);
  - the page's level filters, search, pasted tickers, "Reported in the last" filter and sort, and with `group_by` its
    group headers (count, and total market cap, sales and $ ADV). The column funnels and tag columns stay the page's.
  - The page's join, sort, pasted-ticker reading, Reported cut-off, taxonomy rule and choices moved as they stood into
    `client/src/lib/globalUniverseRows.ts` and the pure `lib/globalUniverseChoices.ts`; the upcoming-earnings index into
    `lib/earningsStatus.ts` (out of `lib/earningsNow.tsx`); Group by's levels into `lib/universeGroups.ts` (out of
    `lib/useClassGroupBy.ts`). Run against the old code: the same.
  - The tab's choices moved as they stood into the pure `client/src/lib/spreadTaChoices.ts`, its indicators into
    `lib/spreadTechnicals.ts`. Run against the old code: the same.
- **`run_screen`** (2026-12-25) is a read: a try (`server/alerts/tryRun.ts`) runs one adapter in the Nightly
  Screens' own worker and stores nothing: no run row, no hit, no "seen" key, no Inbox card, so a nightly run's
  "new since last time" is what it would have been.
  - One try at a time, never beside a real run: each waits for the other (a screen's worker may hold 2 GB).
  - The route answers at once with a key; a try that is running, or finished within 15 minutes on the same data
    day, is answered again, not run again (`fresh` runs it again). The tool looks every two seconds, for three
    minutes as a call and fourteen as a job, then answers `running`: the same call again reads the same run.
  - A saved screen runs on its saved spec, from its beginning, not from where a budgeted nightly run stopped.
  - A spec that isn't saved has to be what the screen's page would save. The tool builds one only for the Trend
    Template (`TREND_TEMPLATE_DEFAULTS`, the page's `getSpec`): every other page builds its spec inside its
    component, so those run here once saved on their page. Another kind joins by moving its page's spec builder
    into a pure module the page and the tool both call.
- **The pages' own saves** (2026-12-25) each send what the page sends, and none deletes: a note, a template, a
  snapshot or a log is removed on its page.
  - **`set_tag`** saves under the company's own key, the Global row id before the workbook ticker, and clears a
    copy under another spelling first, as `setTagValueBulk` does. The key rule is the page's (`tagKeyIndex`,
    `tagKeysBy` in `lib/tickerTagsCore.ts`, pure, which the page's own `tagKeysOf` now calls). The built-in Book
    column isn't a stored column, so it can't be written.
  - **`set_classification`** posts the name's whole record, as `syncTickerToServer` does: the change already there
    goes back with the new one, a field set to the workbook's own value is dropped, and an empty record is the
    delete. Workbook names only: a Global row's key and baseline are the page's.
  - **`exclude_names`** never calls the route that clears every hidden name.
  - **`book_snapshot`** builds what `saveBookSnapshot` builds and passes it through `normalizeSnapshots`. A day
    after today is refused, as the page's date box refuses it. `replace` swaps the one snapshot the page's Replace
    would (the day's newest). It doesn't touch the Book: moving a name between sides is `edit_list`, a remove then
    an add. It builds with the page's own builder (`bookSnapshotOf`), so its note is cut at 500 characters.
  - **`restore_book`** is the page's "Restore as my book": `saveBookSnapshot` of the Book as it stands, dated today,
    noted "Before restoring <day>", then the longs and shorts of the book shown (`bookViewOf`: a snapshot, or a day
    from the newest snapshot on or before it and the change log after) copied in, with `setBook`'s change log. Every
    other field of the Book stays. An empty book is refused, as the page's button is off for one.
  - **`save_scan_setup`** saves a template only. A preset (a scan with its list and filters) and a multi-timeframe
    setup carry page state a tool would have to make up, so they stay on the Scanner.
  - **`save_ranking_template`** sends only the metrics read lower-is-better and the weights that aren't 1, as
    `handleSaveTemplate` does. The Stock Screener's presets hold the page's own condition objects and stay there.
  - **`log_setup`** sends the names only: the route's default settings are the page's, and a log already running
    on the same names and settings is answered, not started twice. The route checks for a month-end at once.
- **`run_now`** presses the page's own "Run now". It changes no list, alert or setting, but it isn't a read: a
  Nightly Screens run posts newly passing names to the Inbox (and the phone), and a Direction Ranks run follows the
  group from then on, as opening it on the page does. Each route answers at once (`started`), one run of a kind at a
  time; the result is read with the job's own tool. Daily Ranks runs one list by name; a list the scheduled run made
  live is never replaced. It can't be a job (no write tool can), and needs none.
- **`condition_history`** steps through every bar the alert database holds (the price service's own maths), so one
  call can take a minute or two on a long hourly history. A signal is a bar the tests turned true on; the answer
  carries the count and says so when there are fewer than ten.
- **The valuation and performance tools** (2026-12-25) each wrap one page's route and shape its answer: only the names
  asked for, rounded, with the route's own definitions said in the description. What they add to the route's numbers
  is the helper `valuation_snapshot` already had (`ownHistory`: where the newest value stands among its own past) and
  one value a week or month of a series (`lastOfEach`, as `metric_history` keeps them).
  - **Units.** `/api/pairs`, `/api/peer-relative`, `/api/scatter`, `/api/metric/:metric/latest` and `/api/formula` answer
    stored values, and the workbook stores a yield, a growth rate or a payout as a decimal (0.044 = 4.4%), while
    `/api/batch-trailing` (valuation_snapshot, metric_history) answers display units. The tools ask the site's own
    rule, `POST /api/metric-units` (`metricDisplayMult`), and scale by it, so every tool says 4.4 (fixed 2026-12-25:
    the first version of these four answered the decimal). A ratio of two series carries both units; z-scores,
    correlations and premiums don't change. `formula_series` sends a constant of a sum in the stored unit and
    refuses a sum of a percentage and a plain number.
  - `relative_value`'s premium is the site's own (`shared/rvVerdict.ts` `computePeerDelta`): (value − peers) ÷ |peers|
    on the days both have one. With `growth_metric` it adds the verdict from `POST /api/rv-verdict-batch`, which since
    2026-12-25 runs the maths the screeners run in the browser (`rvVerdictRow`, moved to shared code unchanged; the
    client module keeps only the fetching). The route reads the two peer-relative series itself
    (`peerRelativeSeries`, which `/api/peer-relative` answers from too), puts the growth series in percent by
    `metricDisplayMult` and takes the cheap side from the metric's name (`isInverseValuation`, held to the pages'
    curated list). Always against the group's median, as the pages do.
  - `cohort_backtest` returns the route's log returns as percent and leaves its histograms out.
  - `quintile_backtest` is the Scatter page's Plane Backtest. The route only samples (X, Y and the close of every
    name at each rebalance date), and the page computes the quintiles, the spread and the IC, so the tool imports the
    page's own function (`planeBacktest`, `client/src/lib/planeBacktest.ts`) and runs it on the route's answer. One
    metric is the plane's X; with `against`, the metric is Y and the sort its residual from the day's fit. Steps and
    look-backs are the page's (daily, weekly, monthly; 1, 2, 3 or 5 years).
  - `event_returns` answers the Event Lab's own table. The route runs the page's kernel (`fillEventStats`: windows in
    trading days from the event day's close, the run-up windows for earnings only) on the dates the page uses: a
    company's checked prints and ex-dividend dates (the workbook's list against FMP's history), macro dates from
    `server/macro-events.json`. Daily bars, the names asked for only.
  - `seasonality` runs the window scan only when windows are asked for; a new set of window lengths is a new scan of
    the workbook, cached by the route.
  - `macro_series` asks `/api/macro/series`, which fetches a series the site hasn't cached yet, as the Macro Overlay
    does.
  - `yield_sensitivity` reads the ranking and the group averages. Its `view: "dashboard"` (2026-12-26, plan step C)
    asks the page's own request for one name (`ticker`, `window`, `bars`; left out, what the page opens on, from
    `client/src/lib/ycChoices.ts`, where the page's choices moved as they stood) and answers its tables and the newest
    point of each rolling line, with where it stands in its own history, never the several MB of series. `every`
    adds the rolling 10-year lines one value a week or a month.
  - `liquidity` asks the route the Book's ADV column asks; a name whose values were blanked (stopped trading,
    delisted) is named with why.
- **`pairs_screen`** sends the Pairs Screening page's own request with one series for both legs. Longs against shorts
  (or `book: true`) go as one list with `splitAt`, so only pairs across the two sides are scored, each long ÷ short.
  60 names a call (1,770 pairs), 150 in a job. The page's optional extras (relative multiple, MA state) aren't asked.
- `direction_ranks` reads a group's lists and never follows it: a group nobody opened on the site has none.
  `daily_ranks`, `direction_ranks` and `signal_performance` carry the site's own caution that none of it has been
  shown to predict returns, and give verdicts as the site judged them.
- `signal_performance`'s views (plan step C, 2026-12-26) show what the pages show, by the pages' own rules, moved as
  they stood into `client/src/stock-alerts/viz/signals/signalViews.ts`:
  - `by_stock` is the By stock tab: names with under 5 fires left out unless `include_thin`, sorted as the table
    sorts (a name or property type up first, the rest down);
  - one `signal`'s `by_name` is its Name breakdown, from 5 fires (compared, else with a price);
  - `today` is the Dashboard's signal table (its edges after 5 and 20 days, blank without a compared fire) and its
    Recent triggers, "today" in the site's saved zone, else `time_zone`, else UTC (a connector has no device);
  - `last` is each name's newest signal (Direction Ranks shows it), a name by the alert database's spelling or the
    site's ticker.
- `earnings_calendar` starts today, New York's day as the route's own (`marketDay`: a UTC day left out an
  evening's after-the-close reports). It doesn't pass `?from=`, which would make the route fetch the vendor again.
- `earnings_history` answers past prints; the reports still to come that the site's history also holds (a date and
  estimates) aren't among them, and the nearest is `next`.

- Which way is cheap comes from `shared/valuationRules.ts` (`cheaperWhen`): a price or EV multiple lower, a yield
  higher. A multiple at or below zero has no `cheap_pct`.
- Weekly and monthly bars go through `shared/periodBars.ts`, and an indicator reads finished periods only
  (`shared/formingPeriod.ts`), as an alert does.
- `indicator_readings` computes with `engineAlertLine` on the server's own thread (Go's `expr.ComputeLine`, the
  Alert indicator's code), after `engineOnNode()`.
- `api_get` refuses anything that isn't a GET under `/api/`, the alert section's actions (`/api/sa/`), streams and
  file downloads. A GET for a stock the store doesn't hold makes the store start keeping it, as opening its chart
  does.
- An answer over 100,000 characters is refused with a note to ask for less (Claude takes about 150,000).
- A tool call has 240 seconds on Claude's side; the loopback call gives up at 200.

- **A chart saved to open** (`save_chart`, `list_charts`, `delete_chart`; `mcp-full-app-plan.md` A1). The chart is
  one of Charts' own saved charts (the My Charts menu, `/api/custom-charts`), never a workspace: opening a workspace
  reloads the app with every page it doesn't carry at its defaults.
  - Its state is built in the Nightly Screens' worker (`research-chart-state` → `client/src/lib/savedChart.ts`):
    a view's layout (`lib/chartViewLayout.ts`), each indicator read by Open in Charts' rule
    (`viz/condition-indicators.ts`) and put on the price pane by the hand-off's apply (`lib/handoffApply.ts`, the
    loop `ChartArea` runs). The server's own thread reads only its defaults (`lib/savedChartDefaults.ts`).
  - Before the worker is asked, the tool loads the name's bars at the chart's bar size (`barsOn`) and has the
    engine compute each call on the bars it will be drawn on (`…_weekly` on weekly bars). A call the engine
    refuses, a test in place of a call, and a valuation as a line are refused, and nothing is saved.
  - A chart of that name is kept unless `replace: true` (Charts' own `/update`, the name as it was).
    `delete_chart` deletes one chart, by id or exact name.
  - `list_charts` reads each chart from the state Charts saved (`savedChartSummary`): a chart made by hand too.

A new tool that changes something goes behind `viz:write` (registered with `writes`, so it is left out without the
scope and can't be a job), and the consent page (`consentPage`) has to name what it does: the box is the person's
whole say in it.

## 5. Tests

`npx tsx --tsconfig tsconfig.json --test scripts/mcp.test.ts`: the signed notes, the redirect list, the whole
sign-in over HTTP (register, the consent page behind the login, code, tokens, rotation, revoking), and every tool
through a real MCP client against a stand-in for the site's API mounted behind the same login. The tools that
change something are held to what the site's own pages send (the alert update, the Scanner's nightly scan alert,
which `runSavedScan` then reads, the list, the Book's log, each run-now route), and what `siteTools.ts` copies from
the client (the Book's key, the Scanner's preset key, Breadth's averages, which scans read a valuation) to its
sources. The valuation and performance tools are held to the query or body each page sends its route. Where `engine.wasm` is built (CI),
one test computes an expression with the real engine through the tool's own function.

## 6. Not there yet

- Changing an alert's stock or pair, or the tests of an alert built from timeframe groups; a nightly scan over
  filters or a portfolio.
- A list's Discord switch and webhook; deleting a Daily Ranks list; tags, classification changes, chart notes,
  Scanner and Screener presets, the Setups log, excluded names, a Book snapshot.
- Everything else: `mcp-full-app-plan.md` (every button and feature of the app through the connector). Its §8 is
  the table of what is covered, written from `shared/mcpCoverage.json`, which `mcp-coverage` holds to the code: a
  new page, route or action needs a line there. `mcp-tools-sweep-plan.md` is the first pass.
- A page in the site that lists connections (the two `/api/mcp/connections` routes are there for it).
