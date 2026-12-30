# The whole app through the connector: the plan

Written 2026-12-25. The goal, in the owner's words: every button and feature of the app can be run through the
connector. Two examples set the bar:

- "Find the best EMA for this stock, or this group of stocks." A page's computation, run for Claude.
- "Make a chart with Heikin-Ashi and the 50- and 200-day averages for stock X", saved so that it is there to open
  in the app. Something set up in the app, for the person.

**Status (2026-12-29): done.** Every step below is built and live (the last, B5's widening and PCA's run, landed
2026-12-28 and 29, #354 to #364). Every line of the coverage list (`shared/mcpCoverage.json`, the table in §8) names the tool
that covers it or why it stays off; none is left to a step. 120 tools. The "Under way" notes below are kept as the
record of how each step went.

`mcp-tools-sweep-plan.md` was the first pass (reads and saves that had a route to wrap, 2026-12-24 and 25). This
plan takes over from it: what is left is mostly what had no route, because the page computes in the browser or
keeps its state there.

## 1. Where it stands

86 tools. What the app can already do through them:

- **Read** nearly every page whose data comes from the server: valuations, prices, pairs, ranks, signals, events,
  fundamentals, macro, the Book and the lists, the alert section, the data's health (`mcp-tools-sweep-plan.md` §2).
- **Save** what has a route: alerts, nightly scans, lists, Daily Ranks lists, tags, classifications, chart notes,
  Book snapshots, Scanner templates, ranking templates, the Setups log (§3 there), and a chart built to open.
- **Run** a page's own computation where it lives in the browser: the sixteen Research pages that have an Optimize
  mode, all of them now (`research_optimize` on MA Cross, RSI Regime, Oscillators, ROC, Slow Stochastic, TVA, Dual MA, HARSI,
  Z-Score, Momentum, Combo, MA Slope, Range, Pair Optimizer, the Fractal Trendline backtest and PCA; `research_pages` lists the pages and each one's settings), the pages outside Research the
  same way (`run_page` on Pair Rank and its validation, Correlation's three tabs and Analogs; `page_runs` lists the
  runs and each one's settings), and one Nightly Screen now (`run_screen`).

Both examples work: `research_optimize` with `page: macross` and `settings: { ma_types: "EMA" }`, and `save_chart` with `heikin_ashi: true` and
`indicators: ["sma(200)", "sma(50)"]`, which leaves the chart in Charts' My Charts menu.

## 2. What "done" means

A page is done when each thing a person can do on it is one of:

1. a tool (or an option of a tool) that does it with the page's own code and settings;
2. marked **off**, with the reason (§7);
3. marked **view only**: a way of looking (a sort, a column filter, a zoom) that an answer in words replaces.

Step 0 (§3) turned that into a table (§8) and a test that fails when a page or a route appears that the table
doesn't list.

## 3. Step 0: the inventory (done 2026-12-25)

The 2026-12-24 sweep set pages against routes. This goal needed it per thing a person does.

- **The file** is `shared/mcpCoverage.json`. For each of viz's pages (64, at 88 addresses) and the alert
  section's (21): what a person does there, and for each thing the tool that does it, the step that will, why it
  is off, or "view only". Then every Research verb, every nightly screen kind, every server route (272) and every
  action the alert section's bridge can call (133), each with the same kind of line.
- **Built from the code**, not from a browser: the route list in `App.tsx`, `researchRegistry.ts`,
  `shell/pages.ts`, each page's own imports (the routes it calls, its workers, what it saves), and the
  connector's source for what each tool calls.
- **The test** is `mcp-coverage`. It reads the pages, verbs, kinds, routes and actions from the code and fails on
  one the file doesn't list, on one the file lists that is gone, on a tool the file names that doesn't exist, on
  a tool no line names, and on a route or action given to a tool whose source never names it. So a new page or
  route can't land without someone deciding what it is.
- **§8** is the file as a table, written by `npx tsx --tsconfig tsconfig.json scripts/mcp-coverage.ts --write`.
  The test fails when the two differ.

How to read a line's status: a tool "does it" when it runs the page's own route or code for that thing. Where a
tool gives the same numbers another way and the page's own layout isn't reproduced, the line says partly.

What the inventory can't see: a control that neither calls the server, nor starts a worker, nor saves anything is
a way of looking, and is listed once a page as "view only", not control by control.

## 4. Three kinds of work

### A. Set things up in the app (new)

What a person would otherwise click together, left saved for them to open.

**A1. A chart, saved to open.** The chart itself is built (2026-12-25): `save_chart`, `list_charts`,
`delete_chart`.

- **Where it is saved: one of Charts' own saved charts**, the "My Charts" menu in Charts' toolbar (the server's
  `custom_charts`). A saved chart holds a chart and nothing else: its panes, series, bar size and every pane's
  indicators. Opening one changes Charts only, in place, and the chart is listed under its ticker.
- **Not a workspace**, which this plan first named. A workspace is the whole app: opening one reloads the app, and
  every page the workspace doesn't carry starts from its defaults. A workspace holding one chart would have reset
  the rest of the session on opening. A view template (`/api/chart-view-templates`) holds metric panes and no
  indicators.
- **What is asked for**: a name, a ticker, the bar size, the chart type, metric panes under the price (a workbook
  name's stored series), and indicators as alert-engine calls: the language `indicator_readings` and
  `list_indicators` already use (`sma(200)`, `rsi(14)`, `sma(40)_weekly`). The switches are Heikin-Ashi (with
  its smoothing), VWAP, Fibonacci and Trendlines v2.
- **Built by the page's own code**, in the Nightly Screens' worker (`lib/savedChart.ts`, the run
  `research-chart-state`):
  - the layout is a view's (`lib/chartViewLayout.ts`, which the page's loader now reads its labels, ids and
    starting settings from);
  - an expression becomes a Charts indicator by Open in Charts' rule (`viz/condition-indicators.ts`): Charts' own
    where the indicator list says the two give the same numbers, else the Alert indicator, the engine's line;
  - it goes onto the price pane by the hand-off's apply, which was a loop inside `ChartArea` and is now
    `lib/handoffApply.ts`, moved as it stood, which `ChartArea` calls. The moving-average helpers it needs moved
    from `ChartPane` to `lib/maLines.ts` the same way (re-exported, so nothing else changed).
- **Checked before saving**: the name has prices at that bar size, and the engine computes each call on the bars
  it will be drawn on. What Charts would refuse under the indicator's row is refused first, and nothing is saved.
- **Never over what is there**: a chart of that name is kept unless `replace` is passed, and `delete_chart`
  deletes one chart by id or exact name, when asked.
- **Renamed** (2026-12-27): `rename_chart` is Charts' rename box on a saved chart: the trimmed name posted to its
  rename route, which changes nothing else. A name another saved chart has is refused, so that each can still be
  found by name (the page itself doesn't refuse one).
- **A view** (2026-12-27): `save_chart_view` is the view menu's "Save view": a name and the series it lays out
  (`lib/chartViews.ts` `chartViewToSave`, the page's handler moved out as it stood, with the built-in views'
  tables, so a name a built-in view has is refused: the saved one would stand in for it in the menu's lookup). Each
  series is checked to be one a workbook name stores. `replace` saves the new one, then deletes the old;
  `delete_saved` (kind `chart_view`) deletes one.
- **Saved workspaces** (2026-12-27): `list_workspaces` is the Workspaces menu's list (no state), and
  `edit_workspace` its rename, move into a folder, folder rename and folder delete (its workspaces unfiled), each
  the manager's own post; `delete_saved` (kind `workspace`) its delete. The app's autosave row (`__autosave__`,
  which the app finds its last session by at start-up) is never listed or touched, and no workspace is given its
  name. Saving the session as it stands, writing over a workspace, and opening one stay off: a workspace is every
  page's state in the browser's tab, which the server never sees, and opening one reloads the app there.
- **A wall** (2026-12-27): `save_wall` makes a wall from a list of names (frozen) or a saved basket (live), as the
  pages' "wall" buttons do: the wall `createWallFromTickers` makes and the list `upsertWall` leaves, moved out of
  `lib/walls` as they stood into `lib/wallDefs.ts` (with the first-run seed, which a first wall is saved beside, as
  the page would have saved it), into the `walls:v1` pref. It opens at its overview. `delete_saved` (kind `wall`)
  deletes one. **A pairs wall** (2026-12-28): with `pairs: true` the tiles are every A/B pair of the names, as the
  Book's pairs wall is made (no names of its own, the legs in order), or of a basket's members, live, as the Walls
  page's "pairs of a basket" source; each tile plots A's series over B's. Up to 40 names (780 pairs). **A group wall**
  (2026-12-28): with `group` the wall's source is the Walls page's Group source, the group as its editor stores it
  (`{ source, filters, nations, exchanges, limit, manual? }`, the filters as `useGroupScope` serializes them), live as
  the page keeps it. The group is read the page's way in the screens' worker (`research-wall-tiles`: the pieces of
  `useWallTickers` it calls, moved out of the hook as they stood, and `resolveWallTickers`), which answers the names and
  what the group's pool holds at each level asked, so each word is held to it: another spelling of a value is read as
  the pool spells it, a value it lacks is refused with the ones close to it, and a group with no names is refused.
  **A group's pairs wall** (2026-12-28): `group` with `pairs: true` is the page's "pairs of a group" source, the group
  as its editor stores it and the legs its editor publishes: the group control's members (its pool joins the Global
  Universe's geography to the workbook too, and reads no hidden names), the largest by market cap first, the first 90
  (`MAX_PAIR_LEGS`, 4,005 pairs), with the editor's note on how many it pairs. The run reads them as the editor does;
  the legs' rule moved out of the editor into `lib/walls` (`wallGroupPairLegs`) as it stood, run against the old on
  4,000 random groups (8,000 checks: the same; 6 of 6 changes caught, a seventh does nothing). The page puts the legs in
  again when the group changes while it shows the wall. **A wall's settings** (2026-12-28): `edit_wall` changes
  what its card on the Walls page holds (its name, the tiles' series, + close, axis sync, crosshair, layout, tiles a
  page, sort, a metric sort's own series, and a tile's own series as the card's tile overrides row sets it) through
  the card's own edits, moved out of the card as they stood (`lib/wallCardEdits`, with `setTileOverride` and
  `wallPageSize` from `lib/walls`; the grids into `lib/gridLayouts`, which GridLayoutPicker re-exports). A layout, tiles a page or
  sort re-flows every page and so clears an arrangement made by hand, which the card asks about first: the tool
  refuses until `clear_arrangement` is given. `clear_tiles` (2026-12-28) gives tiles back the wall's own settings, as
  the tile overrides row's × does (`setTileOverride` with none): a tile's series, + close, indicators and view go, and
  the answer says what each had, by the row's own label (`summarizeIndicators`, moved into `lib/wallCardEdits` as it
  stood so the server reads it without React). So `edit_wall` is marked destructive. `arrange_wall` (2026-12-28) is the
  card's Arrange grid: each move is its drag of a tile onto a slot (`swapSlots`: the two swap, an empty slot takes it),
  on the pages the grid shows: the page's order (`useWallTickers`' steps, read in the screens' worker as
  `research-wall-order`, with the page's baskets and a metric sort's latest values) laid out by `wallPageTickers`.
  Its `reset` is the grid's "Reset to automatic". The slot functions moved into `lib/wallCardEdits` as they stood,
  the hook's ordering into `orderedWallTickers`. A wall that changed on the site while its order was read is
  refused. Destructive (a reset drops the arrangement).
- **A wall's indicators** (2026-12-28, `set_wall_indicators`): the wall page's Indicators panel. With no tiles it is
  the panel's apply to all (`wallIndicatorsForAll`, moved out of `WallPage` into `lib/wallCardEdits` as it stood, with
  `cloneIndicators`, out of `IndicatorsPanel` into `lib/indicatorClone`): the calls join the wall's own and every
  tile's own indicators are dropped (named in the answer). With tiles it is an edit on each (`applyTileEdit`), which
  is the wall's own while its Sync is on, so more than one tile is then refused. The calls become indicators as a saved
  chart's do (Open in Charts' rule, the hand-off's apply), in the screens' worker (`research-wall-indicators`); they
  are added beside what the tiles draw, unless `replace`. A tile is a line (its ChartPane has no candles and no name),
  so each call is checked on the tiles' own lines (a tile's first series, a pair's on its first leg's) as the Alert
  indicator computes one there: what reads highs, lows, opens or volume, or what Charts draws on candles only, is
  refused; one the engine computes on some tiles and not others is saved and those tiles named, as the page shows its
  note under them. A call on weekly or monthly bars is refused (a tile's C / W / M chip sets its bars). Destructive.
- **A pair's chart** (2026-12-27): `save_chart` takes a pair as `A/B`, Charts' pair target, read by the page's own
  rule (`parsePairTicker`, moved out of `Dashboard` into `lib/pairSymbol.ts` as it stood; run against the old on two
  seeds, 20,004 strings each: the same; 6 of 9 changes caught, the other 3 unobservable). Its price pane is the legs'
  ratio candles and every other series A's over B's (a rate or a yield A − B), as Charts plots a pair, so a pane's
  series must be both legs'. Each indicator is checked on the candles Charts' indicators read on a pair
  (`lib/ratioCandles` `ratioCandlesAt`: each field over B's on the days both legs have, weekly and monthly from each
  leg's own periods, the one still forming left out), from each leg's own bars. Refused: a basket leg, a name over
  itself, hourly bars (Charts builds a pair from daily ones) and VWAP (a ratio has no volume). Charts fetches both legs
  when the chart is opened, as it does for a pair saved there.
- **Names compared** (2026-12-27): `save_chart`'s `compare` adds names as Charts' "+ Add stock" does, after the rest:
  `below`, a price pane of its own at the price pane's frequency and scale (with the price pane's indicators,
  copied, when `copy_indicators`), or `overlay` on the price pane, which turns to Compare %. The layout is the
  page's (`lib/comparedLayout.ts`: the pieces of `Dashboard` addComparedStock, moved out as they stood, which the
  page calls; run against the old on two seeds, about 16,100 checks each: the same; 15 of 15 changes caught), with
  the ids the page hands out (the next pane, a series id no other series has). A name's label is the page's: with
  its workbook name, else the ticker (the page also knows names searched on that device). Each name needs prices at
  the chart's bar size; one below that copies the indicators has each checked on its own bars. Refused: the chart's
  own name, a name twice, a pair, and `copy_indicators` on an overlay (the page offers it only below).
- **Indicators on a metric pane** (2026-12-28, `pane_indicators`): calls drawn on one of the chart's metric panes,
  where Charts' hand-off puts a research run's indicators when the run was on that metric. The pane is found by the
  hand-off's own rule (`handoffTargetPane`, with `seriesByPaneOf`: ChartArea's, moved into `lib/handoffApply.ts`
  as they stood, which ChartArea calls) and the indicators go on by its apply, beside none on the price. A metric's
  pane is a line, one value a bar, so each call is checked on that line as the Alert indicator computes one there
  (the engine told it lacks candles): what reads highs, lows, opens or volume is refused with the engine's reason.
  Refused too: one Charts draws on candles only (a registry indicator that neither `worksOnCloseOnly` nor takes
  `ownCandles`: ChartPane draws nothing for it on a line, CCI for one), a valuation (a pane of its own), a test, a
  pane not in `panes`, the price pane, and a pair (the hand-off puts nothing on a pair's panes).
- **Links that open Charts** (2026-12-28, `client/src/lib/chartLinks.ts`, pure). Charts reads two parameters of the
  address's query when it mounts (`pages/Dashboard.tsx`), as it reads `?ticker=`, and takes both out once read, so a
  reload opens Charts as usual:
  - `?chart=<id>` opens a saved chart by the My Charts menu's own loader (`handleLoadCustomChart`). The first name's
    auto-load waits for it; a workspace restore that lands within 15 s of it (the start-up load) is applied and the
    chart opened again over it; a chart that isn't there says so and Charts opens as usual. `save_chart` and
    `list_charts` answer each chart's link (`open_it`).
  - `?scanview=<…>` is a scan's own view (`viz/scan-charts`), the one the Scanner's chart icon opens on a result,
    carried whole in the link (base64url JSON, at most 6,000 characters for nginx's 8 KB request line), so nothing is
    stored and the link keeps. Charts opens it over its layout as it opens the icon's hand-off, which it wins over. A
    link is typed, so each chart in it is checked too (`scanViewFromSearch`; the hand-off's check is
    `isScanChartSpec`). `scan_view_link` builds it with the page's own `scanChartSpec` from a scan (a name or a pair,
    `conditions` on a timeframe or `groups` of timeframes, the look-back, the matched bar, a label), reads each chart
    once as the view does (`scanner-actions.getIndicatorSeries`) and refuses what the view would fail on.
- **A1 is built** (§8).

**A2. Saves that were left on their pages** (`mcp-tools-sweep-plan.md` §5): a Stock Screener preset, a Scanner
preset (its list and filters), a multi-timeframe setup. Each needs the page's builder as a pure module first, the
same move as A1.
Under way (2026-12-27), in the session that built B6, C and A4, so the other one can leave it: A2, and what is left
of A1 above, one pull request a page, after A4's judge builder.

1. **The Stock Screener's presets** (2026-12-27): `save_screener_preset` saves a set of conditions as the page's
   "Save preset" does (`POST /api/screener-presets`, its label and the conditions without their ids:
   `screenerPresetBody` in `lib/stockScreenerDefaults`, moved out of the page as it stood and called by it). The
   conditions are research_screen's for the Stock Screener, each built as the editor row builds one
   (`stockScreenCondition`), or one of the page's ready-made screens as its Templates menu loads it; a metric no
   workbook name carries is refused. A label already saved is refused (the page would keep both). `delete_saved`
   takes `screener_preset`, the page's delete. The moved code was run against the old on two seeds (4,000 checks
   each: the same; 7 of 7 changes caught). The page's Templates bar is another save: the page's whole state, which
   `PagePresets` keeps as a server pref (`reit-viz:screener:presets`), as it does on every Research page; that is a
   later item.
2. **The Scanner's presets** (2026-12-27): `save_scanner_preset` saves a scan as the alert Scanner's "Save preset"
   does (`scanner-preset-actions.saveScannerPreset`): its tests, logic, timeframe and look-back, and what it scans,
   as the page holds it: a symbol list, a list from its list picker (a saved list, the Book's or an auto basket),
   narrowed or not by its filters (each value one the listings hold), the listings by filters alone, a ratio group,
   or a list's own pairs. The object is `scannerPresetOf` in `stock-alerts/lib/scanner-preset`, moved out of the page
   as it stood, and what isn't given is `SCANNER_OPENS`, the Scanner's atoms' first values, which the store now
   reads from there. A name already saved is kept unless `replace` (the page writes over it), so the tool is marked
   destructive. `delete_saved` takes `scanner_preset`, the page's delete by name. The moved code was run against the
   old on two seeds (8,830 and 8,814 checks: the same; 22 of 22 changes caught). The Reversion Scanner's presets are
   its Templates bar: item 3.
3. **The Reversion Scanner's templates** (2026-12-27): `save_page_template` saves a configuration as a template on a
   Research page's Templates bar (`PagePresets`, a server pref a page). The list is made as the bar's own Save makes
   it: `presetsWithSaved` in `lib/pagePresetList`, moved out of the component as it stood, and the names kept with
   it, now in `lib/templateUniverse` (which `lib/universePin` re-exports, so that the server reads it without React).
   The template holds what the page's saved screens reopen it with (`reopenConfig` in `researchScreen`, which
   `save_research_screen` now reads too), so it takes `research_screen`'s settings and names, and applying it leaves
   the rest of the page as it stands. It is saved in the site's data source. A template of the same name is replaced
   only with `replace`; `delete_saved` takes `page_template`, the bar's remove. A page joins with one entry in
   `TEMPLATE_PAGES` (`server/mcp/pageTemplateKeys.ts`), whose key `mcp.test` holds to its Screen entry's and to one
   pref for both data sources; the Reversion Scanner is the first. The moved code was run against the old on two
   seeds (24,756 and 24,763 checks: the same; 23 of 23 changes caught).
4. **Saved Pullback in trend setups** (2026-12-27): `save_pullback_setup` saves a setup by name as the "Pullback in
   trend" builder's Save does on Add Alert and on the Scanner (`mtf-setup-actions.saveMtfSetup`, with the builder's
   own payload, `toSavedMtfSetup`). The setup is made from the builder's opening state by its own choices
   (`updateSetup`, `chooseSetupTrend` and `chooseSetupTrigger` in `pullbackPreset`, moved out of the component as
   they stood): so Custom with no rows starts from the built-in's rows, and a direction or built-in rule resets the
   threshold, as there. It is checked by the builder's `validateSetup` against the pair given (not saved: a setup
   loads onto either pair). A setup of the same name is kept unless `replace`; `delete_saved` takes
   `pullback_setup`. The coverage list had these actions under MTF Setups. They are the builder's; MTF Setups' own
   saves are its Templates bar (still to do: the page has no Screen entry yet) and its bookmarks, kept in the
   browser alone. The moved code was run against the old on two seeds (24,000 checks each: the same; 17 of 17
   changes caught).
5. **Correlation's matrix lists** (2026-12-27): `save_matrix_list` saves a named list of series under the Matrix
   tab's Saved lists, as its Save does (`lib/matrixLists`, the tab's Save, ↻ and × moved out of the page as they
   stood), so one click there loads them. It takes `series` as `run_page`'s `correlation_matrix` does, or a saved
   `list` with a `metric`, and keeps them in the series picker's own spelling (`TICKER:close` for a bare ticker, a
   basket by its id), each once. A macro series must be in the catalog and a basket saved. A list of the same name
   in any case is replaced only with `replace` (keeping its id and name, as the Save does); `delete_saved` takes
   `matrix_list`. The tab's two other saves wait: a pair template is the Pairwise tab's charts and indicators as
   they stand (its layout and its indicators' state would have to come out of the page first), and a scan preset
   is what the Dislocations panel's nightly screen reopens with, which A3 builds (`corr-dislocation`). The moved
   code was run against the old on two seeds (47,066 and 47,149 checks: the same; 20 of 20 changes caught).
6. **The other Templates bars** (2026-12-27): `save_page_template` takes seven more pages, each the bar of a page
   whose saved screens reopen through it (its Screen entry's preset key is the bar's pref): Fibonacci Analysis, Gap
   Fill (Open gaps), Levels & Trendlines, MA Slope Inflections, Macro Sensitivity, the Pattern Screener and the
   Stock Screener. Each keeps the names where its bar keeps them once the template's state is applied; MA Slope's
   bar keeps none on a typed list, which is what a reopened screen is. The Valuation Screener's two tabs stay out:
   their reopen state can't hold names (their scope is a class filter) while their bars keep the names the scope
   gives. The pages whose Templates bar no saved screen reopens through (Pair Rank, Similar Setups, the Setups
   Screener, PCA, Event Lab's tabs and the rest) need the page's own state built first, page by page.
7. **Correlation's pair templates** (2026-12-27): `save_pair_template` saves a template on the Pairwise tab, as its
   Templates Save does: what the template keeps, how the Save makes one of the tab's state and the list a save or a
   delete leaves (`lib/corrPairTemplates`, moved out of the page as they stood, with the tab's opening chart
   choices, which the page's own state now starts from). It takes the legs and settings `run_page`'s
   `pair_correlation` takes, and a transform per leg; of a stock leg only the metric is kept (it must be a stored
   series or a bar's price), a macro leg whole, a basket leg not at all (applying it leaves the open pair's leg).
   The tab's charts, panes, layout and time range are as it opens, with no indicators, and each leg's sensitivity
   measure is its metric's default. A template of the same name (exactly, the tab's rule) is replaced only with
   `replace`; `delete_saved` takes `pair_template`. The scan preset still waits for A3's `corr-dislocation`. The moved
   code was run against the old on two seeds (15,003 checks each: the same; 20 of 20 changes caught).
8. **The Universal Hit-Rate screener's saved screens** (2026-12-27): `save_universal_screen` saves a screen in the
   page's Saved screens, as its "Save screen" does: the snapshot it makes of the page's state and the list a save or
   a delete leaves (`lib/universalSavedScreens`, moved out of the page as they stood, with the level its scopes open
   on). It reads what `research_screen` reads for the page, and the sweep's settings are the ones its Run builds
   from them (its Screen entry's library spec); nothing runs. The names are typed on the page's Global scope from
   blank, the page's only scope of typed names, and kept as the exact list, so both of the page's choices on
   applying it give them. `signals` isn't taken: the screener's signal ids are checked only by a run, and their
   catalog loads the indicator code. A screen of the same name (exactly, the page's rule) is replaced only with
   `replace`; `delete_saved` takes `universal_screen`. The moved code was run against the old on two seeds (10,002
   checks each: the same; 15 of 16 changes caught, the last a name trimmed again, which both callers trim first).
9. **Templates from a page's nightly screen** (2026-12-28): `save_page_template` takes three pages whose "Alert me"
   and Templates bar keep the same state, built as their nightly screen builds it (`pageScreens.ts`, the page's own
   code; nothing runs): MTF Setups' Templates bar (names kept only on its Universe scope, as its bar keeps them),
   the Pair Screener's (the names with it) and Correlation's scan presets, the Dislocations panel's own list
   (`lib/dislocPresets`, its save moved out of the page as it stood: 8,000 checks, 5 of 5 changes caught). They take
   what `page_screen` takes for their screen (`SCREEN_TEMPLATE_PAGES` in `pageTemplateKeys.ts`); `delete_saved`'s
   `page_template` lists and deletes them with the rest. A2 is done.

**A3. A nightly screen from any Research page.** `save_nightly_scan` saves the Scanner's kind only. Each Research
page's "Alert me" builds a spec inside its component; as phase B moves those builders out, the same tool saves
that page's kind. There are 43 kinds; `run_screen` already runs any one saved on its page.
Under way (2026-12-26): `save_research_screen` saves the screen of any page `research_screen` runs (six so far): a
page that joins `SCREENS` gets both.
Taken over (2026-12-28, the owner's call) by the session that built B6, C, A4, A1 and A2, so the other one can
leave it: every "save one: ☐ A3" line left in §8 (eighteen nightly kinds), with B4's two below. The other session
keeps B5 and PCA (B5's rest and PCA taken over too, later the same day: see B5).
Under way (2026-12-28): `page_screen` tries a page's own nightly screen and `save_page_screen` saves it, one entry a
page in `server/mcp/pageScreens.ts`; the spec is the page's own builder, run in the screens' worker where it reads
what the page has loaded (`server/alerts/pageScreenSpecs.ts`). So far: Ranking, Fundamental prints, Heatmap conviction,
Re-rate and Residence, Ratings, Short Interest, Trend Template, the Setups Screener, Analogs, HARSI deciles, Pair Rank, the Pair Screener, Correlation's Dislocations, Performance's Regimes and Earnings reaction, Seasonal Patterns' Upcoming panel, MTF Setups, and a wall's scan: all of A3's kinds.

**A4. The small saves, deletes and refreshes left.** What the inventory found beside tools that exist: change or
remove a chart note; delete a ranking template, a Scanner template, a Daily Ranks list, a Setups log; rename or
delete a tag column; mark a night's finds read; restore a Book snapshot and a note on a name; your own Weekly
Ranks; Pair Rank's judges and snapshots; In-App Channels' routing; "lists that look the same"; and the refresh
buttons (macro, rates, FINRA, RS ratings, ADV) as more of `run_now`. Each wraps a route or action that is already
there. A delete or an overwrite still takes a yes each time.
Under way (2026-12-26), in the session that built B6 and C, so the other one can leave it: one pull request a page.
Items 1 to 11 and 13 are live (2026-12-27, #286 to #299); 12, the judge builder, is the last.
1. **A chart's notes** (2026-12-26): `edit_chart_note` lists a chart's notes and changes or removes one, as Charts' own
   edit and delete do (the update sends the text, day and colour whole). A note on another chart is refused; it is
   marked destructive, and deletes only when the person asked for that note to go.
2. **A ranking template deleted** (2026-12-26): the deletes left are one tool, `delete_saved`, whose `kind` says what
   and which page's own delete it goes through (the Ranking page's template first). By id or exact label; two of one
   label are told apart by id; without `which` the kind's saved ones are listed. A Scanner template you saved goes
   through the Scanner's own delete, by its stored name (the ready-made ones aren't saved), and a Daily Ranks list
   through the page's Remove, a DELETE (the loopback API gained `delete` for it), its saved days with it.
3. **A Setups log changed or deleted** (2026-12-26): `set_setups_log` pauses, resumes or renames one through the
   page's own update (resuming starts it again from today, so the paused stretch stays empty, as on the page), and
   `delete_saved` deletes one with its month-ends, as the page's Delete does.
4. **A night's finds read** (2026-12-26): `mark_nightly_read` sends the Nightly Screens page's three presses (a find
   opened, "Mark filtered read" with nightly_hits' filters, "Mark all read") and says how many unread are left.
5. **Lists that look the same** (2026-12-26): `merge_lists` lists the Lists page's pairs and sends its Merge (one of
   the two names, the imported one's by default; either list's names or both, both by default) or Keep both, only on
   a pair the page offers. It is marked destructive: a merge deletes the other list.
6. **A tag column renamed or deleted** (2026-12-26): `set_tag_column` sends the column menu's Rename and Delete (its
   values go with it; the server keeps a copy first), and leaves a built-in column and the Book's alone. There is no
   tag rule on the page: its "Tag the N rows shown…" is `set_tag` on the names a filter gives.
7. **In-App Channels** (2026-12-26): `edit_inbox_channel` is the Channels tab (New channel; the Edit dialog, sending
   only what differs, with the row's On and Mute switches; a drag within a category, as the category's whole order;
   Delete), and `route_inbox` the Routing tab (a cell, Copy column) and the rules tabs. Each rules save sends the
   channel's whole list of its tab's kinds with the rule added or taken out, as the page does: which kinds a tab saves
   together, the add and the remove, the timeframe rule and a drag's order moved as they stood into
   `channelText.ts` (`RULE_TAB_KINDS`, `channelRulesOf`, `rulesWithAdded`, `rulesWithout`, `normalizeTimeframes`,
   `channelPlacements`), run against the old code on 4,000 random sets (24,000 checks: the same; 12 of 12 changes to
   it caught). A ticker becomes the alert app's spelling; a removal also matches it as typed, and a rule on a list or
   screen deleted since by its stored value, as the page's Remove does. An add beside a rule on a deleted list is
   refused before sending: the page's save would carry that rule too, and the alert app refuses it. Both tools are
   marked destructive.
8. **The Book's snapshots** (2026-12-26): `book` reads a saved snapshot or the Book at the end of a past day, as the
   page's view picker does, and lists the snapshots; `restore_book` is the page's "Restore as my book": the Book as it
   stands saved first as "Before restoring <day>", then the positions copied in, with the change log the store keeps.
   `delete_saved` deletes a snapshot as the page's Delete does. The page's view of a snapshot or a day and the
   snapshot's builder moved as they stood into `lib/bookHistory.ts` (`bookViewOf`, `bookSnapshotOf`), run against the
   old code on 4,000 random sets (8,000 checks: the same; 12 of 12 changes to it caught). `book_snapshot` now builds
   with it too, so its note is cut at 500 characters as the page's, not 200. A size or a note on a name was already
   `edit_list`. `restore_book` is marked destructive. The Rank Matrix's "Save a snapshot" needs nothing: the page
   saves one by itself after each finished run, and has no button for it.
9. **Your own order on Weekly Ranks** (2026-12-26): `set_my_ranking` puts in the order of a saved list, the Book's
   three, or an auto basket or a deleted list that already has a ranking, as the page does when rows are moved: the
   ranking loaded, made to follow the group's names (newcomers at the end; leavers dropped with their pins and ties,
   logged), the names given put first as History › Load this order puts an order in, then saved with today's order
   in the automatic history. Those four moved as they stood out of `pages/WeeklyRanks.tsx` into `lib/rankingsModel.ts`
   (`workingOf`, `reconciledOrder`, `callsOutside` and the drop's pieces, `orderWithFirst`, `mirroredRanking`), with
   the call keys and the log's append into `lib/rankCalls.ts` (no imports, so the server reads them), run against the
   old code on 4,000 random sets (32,000 checks: the same; 20 of 20 changes to it caught). It is marked destructive:
   it replaces the order. A new auto basket's ranking is left to the page, which labels it from the classification's
   names. A Weekly Ranks tab already open keeps its own copy until reloaded, and the tool says so.
10. **Pins and ties on Weekly Ranks** (2026-12-26): `set_rank_calls` makes and removes the page's calls on a ranking
   (a pin, a tie, a removal, a call's note) as its rows and note editor do, the ranking opened as `set_my_ranking`
   opens it; the order stays, as a call moves no row. The handlers' pieces moved as they stood into
   `lib/rankingsModel.ts` (`pinIsNew`, `pinsWith`, `tieIsNew`, `tiesWith`, `callAdded`, `tiesOf`, `metaWithNote`; the
   page applies each to its own state), with `noteLastAdd` and `sameTie` into `lib/rankCalls.ts`, run against the old
   handlers on 4,000 random runs of six presses (55,865 checks: the same; 17 of 17 changes caught). A removal of a pin
   that isn't there is answered "not there" and logs nothing (the page only offers it on a pin that stands). Marked
   destructive: a removal drops a call the person made.
11. **Pair Rank's composites** (2026-12-26): `save_pair_composite` saves a composite of the page's judges (a preset's,
   or built-in judges by id with weights, signs and settings) with how its votes combine, as the page's Save does (a
   name already saved is replaced, keeping its id); `delete_saved` deletes one as the page's Delete does; `pair_rank`
   runs one (`composite`, the page's Load); and `save_daily_ranks_list` judges a list by one, copying its judges as the
   Daily Ranks editor does. The page's Save, Delete and Load, the editor's list and judging, and the worker's judges
   moved as they stood into `lib/pairRankComposites.ts`, which loads only `lib/pairRank` (the server's own thread has
   it already, through `lib/dailyRank`), run against the old code on 4,000 random runs on two seeds (56,316 and 55,980
   checks: the same; 22 of 22 changes caught). Marked destructive: a save can replace a composite of that name. The
   judge builder's own judges are item 12.
12. **Your own judge** (2026-12-27): `save_pair_judge` builds a judge with Pair Rank's judge builder and saves it to
   "My judges", as its Save to library does: from a starter, one of yours or the builder's new judge, then the source,
   the indicators, the use, the rule, strength and direction, each pressed as the builder's controls press it. Those
   are `lib/pairRankJudgeBuild`, moved out of the builder and the page as they stood: the new judge, the rule picker's
   numbers, the controls, the library's save and delete, and a judge added to a run. A judge the controls couldn't make
   is refused with why (`pipeProblems`: an indicator, setting, line or number they don't offer). The indicators are the
   builder's own list (`lib/indicatorCompute`'s catalog), read with the engine on in the server's thread. `delete_saved`
   takes `pair_judge`, and `save_pair_composite` takes yours (`saved`) or a starter (`starter`) as the page's
   "+ starter / my judges…" adds them, so `pair_rank` and Daily Ranks run them in a composite. The moved code was run
   against the old on random judges and chains of presses on two seeds (49,315 and 49,286 checks: the same; 34 of 34
   changes caught). The builder's direction badge and preview are drawn on charts and aren't in the answer. Marked
   destructive: a save can replace a judge of that name.
13. **What no page has** (2026-12-26): no page has a working button for the macro, rates, FINRA, RS ratings or ADV
   refresh (the Macro page's "Refresh All Data" is off, the others have none). Each is a scheduled job, the rates
   build a heavy one, so `run_now` doesn't take them: the connector starts no job a person can't start on a page.
   Nor does the Alerts page pause every alert a filter matches: it pauses one at a time, and `pause_alerts` already
   takes 50 ids a call from `list_alerts`' filters, so that line needs nothing.
14. **Daily Ranks' Build a group** (2026-12-28): `save_daily_ranks_list` takes `built_group`, the editor's "Build a
   group" (levels, countries, exchanges, Top N, names typed in; from the workbook, as the editor's group control opens,
   or the Global Universe), each word held to what the group's pool holds as `save_wall`'s group is (`groupWordsRead`,
   now shared). Every list it saves is held to the editor's counts first: the group's members read with the nightly
   job's own resolver (`research-daily-group`, `lib/dailyGroup` `resolveDailyGroup`, read fresh), at least three (in
   "within" groups of three), at most the judging's limit, and the answer says how many names and pairs, with the
   editor's note on names off the workbook. Before, a list of two names or of 1,500 was saved and failed at night. The
   editor's build, the group's name, the basket names and the counts moved as they stood into `lib/dailySetupChecks.ts`,
   run against the old code on 4,000 random cases (20,000 checks: the same; 7 of 7 changes caught). The group's name is now the editor's
   ("Long/Short Book · Longs", not the tool's own "Long/Short Book: longs").

### B. Run what the pages compute (in progress)

The Research hub has 26 pages and three verbs: 16 have Optimize, 19 Evaluate, 21 Screen. Done: Optimize on MA
Cross, RSI Regime and Oscillators.

**B1. Optimize, the other 13 pages.** Each has its sweep in a module already (a worker runs it): a defaults module
the page reads, the run in `server/alerts/research.ts`, an entry in `research_optimize`, tests on the real engine.
Reading them showed that about half also keep the per-name run inside the page, so those are the Oscillators kind
of job (a move first), not the MA Cross kind.

| Page | Its sweep lives in | Where it stands (2026-12-25) |
|---|---|---|
| ROC | `rocEngine`, `rocSweep` | Done. The per-name run was inline in the page: moved (`runRocItem`). |
| Slow Stochastic | `slowStochEngine`, `slowStochSweep` | Done. Load and sweep were modules: no move. |
| TVA | `tvaEngine`, `tvaSweep` | Done. Load and sweep were modules: no move. |
| Dual MA | `dualMaEngine`, `dualMaSweep` | Done. The per-name run was inline in the page: moved (`runDualMaItem`). |
| HARSI | `harsiEngine`, `harsiSweep` | Done. The sweep's kernel was inside the worker file and the grids inside the page: both moved (`runHarsiSweep`, `harsiDefaults`). |
| Z-Score | `zscoreEngine`, `zscoreSweep` | Done. The per-name run was inline in the page: moved (`runZscoreItem`). |
| Momentum | `momentumEngine`, `momentumSweep` | Done. The per-name run was inline in the page: moved (`runMomentumItem`). |
| Combo | `comboEngine`, `comboSweep` | Done. The per-name run was inline in the page: moved (`runComboItem`). |
| MA Slope | `maSlopeSweep` | Done: its deep dive. The sweep and the loader were modules already; the grid rule moved (`deepDiveGrid`). |
| Range | `rangeEngine`, `rangeSearch` | Done: its Single mode. The single run was inline in the page: moved (`rangeSingleRun`). Pool, Basket, Pair and Pair Combo moved and taken in B5 (2026-12-28), and its other indicators. |
| Pair Optimizer | `pairOptEngine`, `pairSweep` | Done: its scan inside groups and its one pair. The pair analysis and the scan's pair list were inline in the page: moved (`runPairAnalysis`, `scanPairsOf`). A saved list as a leg and the band measure are B5. |
| Fractal Trendline backtest | `autoTrendlineEngine` | Done: names on their own price. The scan of one name was a module already (`atlScanItem`); the length-list rule moved (`parseNList`). Pairs, saved lists as one series and a metric as the input are B5. |
| PCA | `pcaRun`, `pcaMath` | Done: its workbook-sized run (Fundamentals, and the return modes on price). The run was inline in the page: moved (`pcaWorkbookRun`). Its group run (names outside the workbook) and its run on a metric's changes moved too (`pcaGroupRun`, `pcaMetricRun`, 2026-12-28). |

What each page's run still keeps in its component (the per-name load, the payload) is read before it is built;
where it is inline it moves as the Oscillators sweep did: line for line, and run against the old block before the
old block is deleted.

**B2. One set of tools, not one a page.** At 82 tools, a tool a page and verb would pass 130, and a model picks
worse from a longer list. Done for Optimize (2026-12-25, `server/mcp/researchTools.ts`):

- `research_pages`: the pages, their verbs, and each one's settings with the page's defaults (read from the
  page's entry, whose defaults are the defaults modules').
- `research_optimize`: a page, the names, and that page's settings, held to the page's own. A page joins with one
  entry in `OPTIMIZE`.
- `research_evaluate` and `research_screen` come with B3 and B4, the same way.
- `ma_cross`, `rsi_regime` and `oscillators` went in the same pull request: `research_optimize` runs their pages
  with the same settings and answers. Nothing a person says changes.

**B3. Evaluate** (19 pages): one configuration's full record, signal by signal. Most pages run it inside the
component (`buildBacktestResult`), so each moves first. For a condition the alert engine can write,
`condition_history` already answers this today; the plan is the page-only ones (HARSI, TVA, the combos).
Under way (2026-12-27): `research_evaluate` (`server/mcp/researchEvaluate.ts`) takes a page, the names, the
configuration the page's Screen takes, and how each signal is traded (side, target, wait). A page joins with one
entry in `EVALUATE` once its handler has moved to a module. Done: RSI Regime, Slow Stochastic, TVA, Oscillators,
ROC, HARSI, Z-Score, Momentum, Combo, MA Cross, Dual MA (a trade backtest: its statistics and trades), MA Slope (an
event study: the Deep Dive's panel for one configuration, each side's table and turns, and the conditioners) and the
Fractal Trendline backtest (its one Run with the sweep off, which `research_optimize` already runs), and Universal
Hit-Rate (its Run's table of qualified setups, whole), the Reversion Scanner (a name's Signal Analyzer: every bucket
of each of the four readings, with what followed it) and Fibonacci (a name's ladder: each level's touches, bounces
and holds), and Gap Analysis (the gap study itself, pooled and name by name, on settings of its own: it is a page
beside the Open gaps screen), and the Valuation Screener (its Attribution tab's "Study this setup": every past day
a condition was met across the names, and what followed, with a condition built by hand in place of a preset's).
Levels & Trendlines has no Evaluate of its own: its break score comes with `research_screen`'s rows. Done
(2026-12-27): every page's Evaluate is run by a tool.

**B4. Screen** (21 pages): which names meet one configuration now. The nightly adapters already run every page's
screen (`server/alerts/adapters.ts`, 43 kinds); what is missing is the page's spec builder as a pure module
(the same one A3 needs). Under way (2026-12-26): `research_screen` (`server/mcp/researchScreen.ts`) takes a page,
the names and one configuration, builds the spec the page's "Alert me" saves and tries the page's nightly kind. A
page joins with one entry in `SCREENS`. Done: RSI Regime, Oscillators, Slow Stochastic, ROC, TVA, HARSI, Momentum,
Z-Score, Combo, Dual MA.
What is left of B4 (MTF Setups' names on several timeframes, a wall's names scanned for a condition) was taken over
on 2026-12-28 with A3's last kinds (above). A wall's scan is run_page's `wall_scan` (2026-12-28): the panel's run,
moved out as it stood (`lib/wallScanRun.ts`), on the wall's names as the page orders them. MTF Setups' names on
several timeframes is run_page's `mtf_setups` (2026-12-28): the page's Run scan, moved out as it stood
(`lib/mtfRun.ts` `runMtfTargets`, with its Net bias), on the scope its nightly screen reads. B4 is done.

**B5. Widen each run**: pairs and ratios, a combined basket, a metric as the input series, the projected
frequencies (W/D, M/D) and hourly bars, MA Cross's other signals (slope, combo, triple, indicator). Settings of
runs that exist, added page by page after B1.
Under way (2026-12-27): MA Cross's Optimize, Screen, saved screen and Evaluate take the page's seven signals
(three averages, a stack, a two-leg combo, an average's slope and curvature, an indicator against its average),
each with the settings it reads (`server/mcp/maCrossSettings.ts`, one module for the four tools), on a workbook
metric as the input series (`metric`) and on the projected bars (`frequency: weekly_on_daily` or
`monthly_on_daily`, which a page's entry lists once its runs take them), and on pairs and on the names as one
basket. Those two are arguments of the four tools themselves (`pairs: ["A/B", …]` in place of names, or
`as_basket: true` with them), read once in `server/mcp/researchSubject.ts`; a page takes them where its entry
says so (`subjects`), with what each runs on there, and a page that doesn't says which does. On MA Cross a pair
is the page's Pair Combo row (daily bars, the price, its own returns) and a basket its Basket on "combined" (the
site's own index of the names, equal weights at its start). A saved screen reopens the page in that mode.
RSI Regime's four tools take all four too (a metric, the projected bars, pairs, a basket): what the optimizer
pages share is `server/mcp/researchInput.ts` (the `metric` setting, the five bars, the pages' rule for pairs and
a combined basket), so the next page is its entries and its tests.
ROC's four tools take all four as well (2026-12-28). Two things the ROC page did its own way were found on
the way and changed on the page the same day: a pair now follows the date range (it was read on every day both
legs have), and the projected bars read finished weeks and months (the page kept the one still forming, so a
cross made mid-week moved a bar forward each day and a nightly screen posted it again each night). The rule
that refused a `period` with pairs (a subject's `noPeriod`) stays for a page found doing the same.
Oscillators read a pair the same way and was changed before its widening (its projected bars already read
finished periods). Slow Stochastic and HARSI take a metric, pairs and a basket on their four tools (2026-12-28):
their pair branches already cut the ratio by the date range, and the pages offer a pair and the combined basket
daily bars alone (they load the basket's daily bars and resample nothing), so the tools refuse another frequency
for either (`optimizerSubjects({ basketDaily: true })`). Z-Score and Momentum read a pair on every day both legs
have, in their Optimize run and their Evaluate, and were changed the same day (`pairInRange`, the one rule); Combo
already clips a pair by its range. TVA read a pair's ratio on every day both legs have with leg A's volume
loaded inside the range only (no volume on the bars before it): changed the same day, ratio and volume on the
range's days (`pairInRange`). TVA also read a pair's first-leg volume from the workbook alone (most names have
none there, so nearly every pair was skipped): it now falls back to the price store's, as a name's does. Dual MA
has no date range (a pair and a name both run on every bar). Range loads
its pairs and baskets inside the page component: that code moves to a module before its tools are widened.
Z-Score and Momentum then took the projected bars on their four tools, and pairs and a basket on Optimize and
Evaluate (2026-12-28). Their Screens (the Evaluate tabs' "Screen this config") need a single-name scope on the
page, so the Screen tools take names alone there. Z-Score z-scores a pair's ratio or a basket's index itself,
whatever metric the page holds: the tools refuse a metric named with them and settle the settings on the price, so
the answer and the configuration's name say what was read. Momentum reads no estimate on a pair or a basket (its
Optimize says so in the row; its Evaluate refuses the revision mode).
Combo followed the same day: the projected bars on its four tools, pairs and a basket on Optimize and Evaluate,
its Screen on single names. No page code changed (its pair branch already cut the ratio by the range, and the
page offers a pair daily bars alone).

Which pages have what, read off each page's own Frequency list and Input Series (2026-12-27; an earlier count
of "twelve pages with projected bars" counted pages whose code names them but which don't offer them):
- **Projected bars (W/D, M/D)**: MA Cross, RSI Regime, ROC, Oscillators, Z-Score, Momentum and Combo (done).
  Slow Stochastic, HARSI, Dual MA, TVA and Range offer daily, weekly and monthly only.
- **A metric as the input**: MA Cross, RSI Regime, ROC, Oscillators, Slow Stochastic and HARSI (done), Range
  (its nightly kind takes `metric`), Dual MA, Momentum and Combo (done); Z-Score already takes its own metric.
- **Hourly bars**: RSI Regime (and D/H, its daily RSI on hourly bars), Oscillators, ROC, Slow Stochastic, HARSI and
  MA Slope, for single names on the price; Oscillators, ROC, Slow Stochastic and HARSI are done on Optimize and
  Evaluate (2026-12-28; no Screen: no nightly screen runs hourly bars), and RSI Regime's H and D/H on Optimize
  (its Evaluate reads daily bars on them, its hourly run every hourly bar, whatever the date range: both said),
  and MA Slope's on all four tools (its Alert me takes them, so its Screen does). An hourly run takes 60 names at
  most, as the five optimizer pages' runs do (MA Slope's have no cap). Z-Score and Momentum offer none (the coverage
  list's todo for them was wrong, and is gone).
- **Pairs and a combined basket**: every optimizer page has the modes; MA Cross, RSI Regime, ROC, Oscillators,
  Slow Stochastic, HARSI, Z-Score, Momentum, Combo, TVA and Dual MA are done (Oscillators' Evaluate has no combined
  basket on the page, so none there; Dual MA's has no pair; the Z-Score, Momentum, Combo and Dual MA Screens take
  single names, as the pages' do; TVA's input is a price series, so it has no metric).

Momentum and Combo took a metric on their four tools (2026-12-28): the page's Input Series, read by the momentum
and by every Combo leg, what followed read on the price; no page code changed.
Oscillators, ROC, Slow Stochastic and HARSI took hourly bars on Optimize and Evaluate (2026-12-28), through each
page's own hourly load and its 7 bars a session; no page code changed.
RSI Regime took H and D/H on Optimize (2026-12-28), through the page's own run; its Evaluate and Screen take neither,
and say why. MA Slope took hourly bars on its four tools (2026-12-28), through its own loader; the first hourly
Screen. ROC's Grid Search is `signal: grid` on research_optimize (2026-12-28), its per-name run moved out of the page.
TVA and Dual MA took another price series on their four tools (2026-12-28), read on a single name as the page reads
it; no page code changed.
MA Slope's Shootout is `shootout: true` on research_optimize (2026-12-28), the page's Shootout now on `deepDiveGrid` as
its Deep Dive is.
Range took its Pool, Basket, Pair and Pair Combo, and a metric or another price series, on its tools (2026-12-28): the
page's loads moved into `rangeEngine.ts`, its combined basket fixed (it had read no names).
PCA's other runs (2026-12-28): its group run, which is B6's PCA (any group's factors, clusters and residuals), and
its run on a metric's changes, both moved out of the page and offered on `research_optimize` (see the connector doc).
Range's other indicators (2026-12-28): `indicators` on its Optimize, Screen and saved screen, each the page's own
Indicator object (`rangeIndicatorsOf` in `rangeDefaults.ts`); no page code changed. With it B5 is done.
Taken over (2026-12-28, the owner's go, the other session having pushed nothing since 12:11 UTC) by the session
that built A2, A3 and B4, so the other one can leave it: the rest of B5 (Range, a metric on Momentum and Combo,
the hourly bars, the other price series of Dual MA and TVA, MA Slope's shootout and ROC's Grid Search) and PCA's
run (B6).

**B6. The pages outside Research that compute in the browser**: Weekly Ranks, Pair Rank, Rank Matrix,
Correlation, PCA, Similar Setups, Analogs, Sigma move, Price Action, the walls. Each needs its own run in a worker
on the server, as Daily and Direction Ranks have. Step 0 says which of these already answer from a route.

The runs are `server/alerts/pageRuns.ts` (`PAGE_RUNS`, in the screens' worker beside `RESEARCH`, reached through
a try). The tools are two for every page, as B2 made Research's (`server/mcp/pageTools.ts`): `page_runs` (the runs,
and a run's settings read off its schema) and `run_page` (a run and its settings). A page joins with one entry in
`PAGE_TOOLS`, never a tool of its own. One PR a page, in this order (1–4 went in one, when their six tools became
the two; Similar Setups and the Setups Screener, one search on two pages, in one more):

1. **Pair Rank's ranking** (run `pair_rank`, built 2026-12-25). The run is `research-pair-rank`: the page's nightly
   run (`runPairRankOrder`) with `detail`, the per-name numbers of its Rank and Calls tabs (`deriveResult`). The
   page's settings (defaults, presets, the run's settings, the within-group scope, the price-only gate) moved out
   of its component into `client/src/lib/pairRankSettings.ts`, as they stood, and the page calls them; the presets
   are `lib/pairRankPresets.ts`. Its tests (`page-runs`) hold the run's order and scores to the nightly's on the
   real engine. Not in it: the validation, Ratios, Setups.
2. **Pair Rank's walk-forward validation** (run `pair_rank_validate`, built 2026-12-26). The page's Validate tab on one
   bar size moved out of its component into `client/src/lib/pairRankValidate.ts` as it stood (run against the old
   block on 90 inputs: the same answer each time). `research-pair-rank-validate` scores each group's dates in one
   job. Not in it: the ladder's validation.
3. **Correlation** (runs `pair_correlation`, `correlation_matrix`, `dislocation_scan`, built 2026-12-26). Three runs,
   `research-correlation-pair`, `-matrix` and `-dislocation`, on the page's own calls. Its tabs' defaults and run
   rules moved out of the page into `client/src/lib/correlationRuns.ts` as they stood, and the page reads them. Not
   in it: the regression on drivers, and a basket leg (the page builds its close in the browser).
4. **Analogs** (run `analogs`, built 2026-12-26). `research-analogs` is the page's run; what it read and sent, spread
   across the page's effects, moved into `client/src/lib/analogsRun.ts` as it stood (run against the old code on
   528 inputs: the same answer each time), and the page calls it. Not in it: Across peers, Rank the group.
   **Similar Setups** (run `similar_setups`, built 2026-12-26). `research-similar-setups` is the page's search, its
   consensus and its per-name rows; what the component did moved into `client/src/lib/similarSetupsRun.ts`, and its
   defaults and choices into `lib/similarSetupsDefaults.ts` (run against the old code 1,027 times: the same answer
   each time). Not in it: Charts' Similar Setups panel. **The Setups Screener** (run `setups_screen`, built
   2026-12-26). `research-setups-screen` is the page's Run; its loop, composite, table order and top lists moved out of
   the component into `client/src/lib/setupsScreenEngine.ts`, beside the search its nightly screen already read, and
   its defaults and choices into `lib/setupsScreenDefaults.ts` (run against the old code 53,861 times: the same answer
   each time).
5. Sigma move and Price Action: today's move in sigmas, what followed a move. **Sigma Snapshot** (run
   `sigma_snapshot`, built 2026-12-26). `research-sigma-snapshot` is the page's Live and Period tables; what the
   component did to make them moved into `client/src/lib/sigmaRun.ts` as it stood, and its defaults and choices into
   `lib/sigmaDefaults.ts` (run against the old code on 311 settings: the same answer each time). Not in it: Earnings
   mode, the index rows, the past-moves analogs. **Price Action** (run `price_action`, built 2026-12-26).
   `research-price-action` is the page's Run on a name, a pair, a group or a pair set; what the component did around
   `computeStudy` (each name's series, its inputs, the group's and the pair set's loops, the table's order, the pooled
   summary) moved into `client/src/lib/priceActionRun.ts` as it stood, and the condition vocabulary out of
   `lib/eventSources.ts` into the pure `lib/studyConditions.ts`, which `eventSources` re-exports (run against the old
   code on 582 studies with 61,693 events, 690 group rows and 162 pair-set rows: the same answer each time). Not in
   it: the column filters, Price Action's presets and its CSV.
6. Weekly Ranks' models and Rank Matrix. **Rank Matrix's Stocks tab** (run `rank_matrix`, built 2026-12-26), which
   is also the models' ranks Weekly Ranks compares with (its Vs models reads the same columns). `research-rank-matrix`
   is the tab's Run on each ranking's defaults (the pages' saved settings live in the browser), Agreement, Split, the
   table's order and Validate. What the component did with the columns moved into `client/src/lib/rankMatrixTable.ts`
   as it stood, the page's own copy of `peerGroups` gave way to `lib/vsModelsCompute`'s (the same text), and the
   analogs history Validate reads runs its worker's kernel inline where there are no Web Workers, as the other columns
   did (run against the old code on 4 runs, 3,888 sorts and 16 validations: the same answer each time). Not in it:
   the course, chart and snapshot columns (other loaders, and a snapshot is saved), the column correlations, and the
   Pairs tab, next in a PR of its own. **The Pairs tab** (run `rank_matrix_pairs`, built 2026-12-26): the tab's pairs
   (one sub-industry or any two, and the newest saved Pair Book's), its Run, consensus, Split, Conflict, order and
   Validate, moved into `client/src/lib/pairMatrixTable.ts` as it stood. Disloc reversion's two batch calls moved
   out of its worker into `lib/dislocRank` (`pairsNow`, `pairsHistory`), which the worker calls and a thread without
   Web Workers runs inline. A server thread no longer posts a pref's local copy back (`lib/serverPrefs`, flag
   `__vizServerThread`). Run against the old code on 12 runs, 1,536 sorts and 48 validations: the same each time.
7. PCA (built 2026-12-28): not a run of `PAGE_TOOLS`, since the page is Research's and already one `research_optimize`
   entry. Its group run (any group, names outside the workbook too) and its run on a metric's changes moved out of
   the page (`lib/pcaGroupRun.ts`, `lib/pcaRun.ts`) and the entry picks the run as the page does.
8. **Ranking's composite and its Validate** (run `ranking`, built 2026-12-26). `research-ranking` is the Table's
   composite (each name's cross-sectional z of every metric over the whole workbook, signed and weighted, with each
   metric's own-history and group readings, in the table's order) on a template (the page's, or one saved on it) or
   on metrics given, and the Validate tab's walk forward, whose ridge fit is the Ridge Ranker's proposed weights
   (shown with whether they beat noise out of sample). The templates moved out of the page into
   `client/src/lib/rankingTemplates.ts`, the composite rows, the trails and the order into `lib/rankingTable.ts`, the
   Validate tab's run, its weights and its fit's reading into `lib/rankingValidateRun.ts` and the tab's defaults,
   ranges and rebalance choices into the pure `lib/rankingValidateDefaults.ts`, as they stood (run against the old
   code on 17 templates, 120 tables, 12,840 sorts and 10 validations: the same each time). Not in it: the revision,
   attribution and Chart says columns (loaders of their own), Validate's two-metric quadrant, and the CSV.
9. **Re-rate and Residence** (run `val_rerate`, built 2026-12-26). `research-val-rerate` is the page's table: for each
   name and metric, where it sits in its own history now, the scenario (a % move, the nearest critical levels or a
   moving average), the moves to its median and its ends, the time spent in each richness band and the forward return
   after a tail, with the Level and Tails columns when asked; or every pair of the names as a ratio (its pairs mode, up
   to the page's 4,005 pairs), and pinned pairs in the names table; the Cheap / Fair / Rich counts and the table's
   order. What the component did to make its rows (each name's cells, the pairs, the pinned pairs), a cell's reading
   under each column, the tails, the counts and the order moved into `client/src/lib/vrrTable.ts` as it stood, its
   defaults, choices, horizons and lookback presets into the pure `lib/vrrDefaults.ts` (`rerateEngine` and
   `valuationRerate` re-export them), and `computeReturns` out of a component into `lib/valuationContext.ts` (run
   against the old code on 108 runs, 99,144 cells and 16,128 sorts: the same each time). Not in it: the distribution
   views (small multiples, overlay, box, peers now), the grouping, the column filters and the CSV.
10. **The Valuation Workbench's Bull / Bear** (run `bull_bear`, built 2026-12-26). `research-bull-bear` is the lens's
   All names table: for each name a bear, mid and bull P/FFO from its four anchors (own history, peers, the growth its
   peers are paid for, the 10-year rate), their blend, the prices they give with the estimate held flat, the moves to
   them, R/R and the anchors' spread, in the table's order and with its counts; one `ticker` is the One name view, the
   name's row with its four anchors. Your own multiple for a name (the page's pref) is read, never written, and shown
   with its price and where it sits. The run is the All names view's own (`bullBearUniverse`, which with no Web Worker
   in the thread takes its own inline path); the table's columns, rows, order and counts moved out of
   `BullBearAllNames.tsx` into `client/src/lib/bullBearTable.ts`, the controls' settings and lists into the pure
   `lib/bullBearDefaults.ts` and its formatters, settings mapping and peer pool into `lib/bullBearUi.ts`, each as it
   stood (run against the old code on 180 tables, 7,560 sorts, 240 peer pools and the settings reads: the same each
   time; the One name view's own path gives the same row). Not in it: the charts (range by anchor, the history, the
   distribution), saving a multiple of yours, the CSV and the Valuation Screener's tab (a Research hub page).
11. **The Valuation Workbench's Attribution** (run `attribution`, built 2026-12-26). `research-attribution` splits a
   price move over a window into re-rating (the multiple) and revisions (the estimate), Δln(P) = Δln(M) + Δln(E). One
   `symbol` (a ticker or a pair A/B) is the Single view: the split, the shares, the page's one-line takeaway, where the
   multiple sits against its own last 5 years, and the cumulative and rolling paths at month ends. Else the Table: each
   name's split (names, a saved list or a group) in the page's order, and their equal-weight average (the basket strip).
   The page's FY roll switch is a setting (on, as on the page). The lens's view, paths, shares and takeaway moved out of
   `AttributionLens.tsx` into `client/src/lib/attributionView.ts`, the context helpers out of `AttributionValuation.tsx`
   into `lib/attributionContext.ts`, the Workbench's run over names, aggregate and order into `lib/attributionTable.ts`,
   and the settings into the pure `lib/attributionDefaults.ts` (`lib/attribution` re-exports them), each as it stood
   (run against the old code on 4,050 views and contexts, 4,030 takeaways, 200 aggregates and 3,200 sorts: the same each
   time). `run_page`'s description now names its runs by page, and page_runs says what each answers. Not in it: the
   charts, the Runs panel, a basket as one symbol (its names go in as the Table, whose average is the strip's), the CSV.
12. **The verdict's track record** (run `rv_track_record`, built 2026-12-26). `research-pd-verdict` is the Premium /
   Discount lens's own relative-value verdict (not `relative_value`'s, which is the screeners'): today's premium on the
   valuation metric against the premiums history paid at a growth gap like today's, and the growth gap against the
   gaps at a premium like today's, with both samples; then its track record, the verdict recomputed every 5 trading
   days from earlier data only against the subject's 1-year return less the comparison's, per verdict. The lens's four
   compare modes: the ticker's peers at a level, another name, a saved list (cap-weighted) and group against group
   (each side a level and name, or a list). The verdict and the track record moved out of the lens's memos into
   `client/src/lib/pdVerdictCore.ts`, its four modes' loaders out of its effects into `lib/pdLoad.ts`, and its
   defaults and band choices into the pure `lib/pdDefaults.ts`, each as it stood (run against the old code on 58 loads
   across the modes and weightings, 960 verdicts and 960 track records: the same each time). A list's **median** failed
   on the lens and on Charts' P/D subplots: `getGroupMedianSeries` gave its aggregate by date index, which
   `computePremiumDiff` can't pair with a dated series, so every premium came out empty. It now gives dated points, as
   the cap-weighted branch does (the same numbers on 56 calls), and the run takes `weighting: median` for a list (fixed
   2026-12-26, its own PR after step 12). Not in it: the charts, the universe scope and the peer filter (the run reads
   the whole workbook), the similar-days panel.
13. **Correlation's Regression and Drivers** (runs `metric_regression` and `driver_scan`, built 2026-12-26).
   `research-regression` is the Regression tab: Y's move for a typed move in X (each name's own metric, a macro series
   or one ticker's metric), fitted over non-overlapping windows on one name or pooled over a group (a level's value,
   typed names or a list), with the arithmetic part where Y is built from X, the page's verdict, past moves of about
   the size, the cuts, a placebo, timing and move-size slopes and each name's own and pulled slope. The panel's
   members, spec, fit settings, readings and cuts moved into `client/src/lib/regressionRun.ts` and its settings and
   choices into the pure `lib/regressionDefaults.ts`, as they stood (run against the old blocks on 30 member sets, 30
   fits, 180 readings and 120 window checks: the same each time). `research-driver-scan` is the Drivers tab: every
   cached macro series, and with `include_lists` every saved list and auto basket, correlated with a name's or a list's
   price or returns over the page's windows and lags. Its run moved out of the panel into `lib/driverScanRun.ts`, its
   defaults into the pure `lib/driverScanDefaults.ts` (36 scans, 3 refused alike, 75 rows and 78 progress calls: the
   same). Not in either: the charts, the CSV, the scope picker's nations and exchanges.
14. **Pairs › Compare** (runs `pair_detail` and `pair_signals`, built 2026-12-26). A leg is a ticker or a list (its
   `BASKET:<id>` leg), on one metric or one name on two; a leg off the workbook compares close, as the page does.
   `research-pair-detail` is the stats strip, rolling beta and R², the OLS residual, % Residence, the OLS fit of the
   returns and the Return Distribution tile, on daily, weekly or monthly bars with the page's windows.
   `research-pair-signals` is the Signal Analyzer (each signal now, the best one, a signal's buckets with the active one
   marked, its daily or month-end analogs) and the two valuation lenses (Ratio Attribution, Premium vs Growth on the
   universe's metrics). The page's load, statistics, residence, fit, signals and lenses moved as they stood into
   `client/src/lib/pairsDetail.ts`, its settings into the pure `lib/pairsDefaults.ts`, and the Return Distribution's
   statistics out of `components/valuation/DistributionViews.tsx` into `lib/distStats.ts` (which it re-exports). Run
   against the old blocks on 81 loads (9 refused alike), 72 stat reads, 288 distributions, 8 signal analyses and 7 lens
   pairs: the same each time. Not in either: the charts, quick pairs, templates, Open in Charts.
15. **The Long/Short Book's Matrix** (run `book_matrix`, built 2026-12-26). The Correlation view on the person's saved
   Book: its window and bars (or the ones asked), with its saved scope as the pool (the kernel's dates are every
   series' days, so the pool moves the window), each long against each short (`shape` all: every name against every
   other, with its average to the other side and to its own), the averages with each name weighted by its weight
   today in its leg's basket under the Book's weighting choice (since book-baskets B2), in book order or most hedged first, the overall, the Hedged tile and the long leg against the short leg (ρ, the
   longs' beta on the shorts, the rolling ρ and with `every` its line). The page's run moved as it stood into
   `client/src/lib/bookRun.ts`, the Matrix's block into `lib/bookMatrix.ts`, the scope's restore out of
   `lib/useGroupScope.ts` into `lib/groupScope.ts` (`initialScopeState`, `savedScopeFields`), the Book's choices and the
   Matrix's view defaults into the pure `lib/bookDefaults.ts`. Run against the old blocks on 24 scope restores, 360 rule
   sets, 216 runs (their progress too), 144 matrices and 36 pair lists: the same each time. The live Book only: not a
   snapshot or a past date, the page's Universe filter (an open tab's), the Matrix's other views (the judges' scores,
   Charts' indicators), the Ratios tab or the Find tab.
16. **Basket Performance** (run `basket_performance`, built 2026-12-26). The page's table: every basket of the sets
   switched on (an auto basket kind, or the saved lists), with its returns over each period and an optional custom start
   (its own index, or its members' plain average), against the benchmark (the universe either way, VNQ, SPY or a list),
   its members' breadth, spread, best and worst five on the sort period, and its Move z, in the page's sort under each
   set. `basket` opens one basket's member table: each member's returns, z in the basket, vs the basket, and its
   valuation on a metric against the basket's peers and its own 5 years. `preset` applies one of the page's presets
   first, a ready-made one or one saved on the page (another data mode's says so), then the settings given. (The plan's
   line here had said "correlation table and saved comparisons": the page has no correlation table; its presets are
   the saved comparisons.) The page's load and table moved as they stood into `client/src/lib/basketPerfRun.ts`, its
   settings, presets and their reading into the pure `lib/basketPerfDefaults.ts`. Run against the old blocks on 22
   setting applies, 100 loads (their progress too), 225 tables, 7,200 sorts, 225 member valuations and 6,000 member
   sorts: the same each time. Not in it: the sparklines, the heat colours, the member table's Group by.
17. **Rates Forward** (run `rates_forward`, built 2026-12-26). The page's readings on FRED's Treasury yields: the spot
   curve, the forward curve bootstrapped from it today and 30 and 90 days back, the cuts it prices by 12 and 24 months
   from the 3-month bill, the 2-year and the 2s10s with their changes, the 10-year split into expectations and term
   premium, and the convexity score (its four parts, each with the page's reading) with where it stands in its last 10
   years on the page's daily, weekly or monthly points (`history` adds the line). The page's maths, load and readings
   moved as they stood into `client/src/lib/ratesForward.ts`, its points switch into the pure
   `lib/ratesForwardDefaults.ts`. Run against the old code on 20 loads (one refused alike: a series that fails), 60
   reading sets and 14 first choices of the points: the same each time. Not in it: the charts and their indicators.
18. **Macro Regime** (run `macro_regime`, built 2026-12-26). The page's quadrants on FRED's GDP (the Atlanta Fed's
   GDPNow after the last print) and CPI: each month's regime from the 6-month moves in growth and inflation, its Mild /
   Strong tier, smoothed by the page's 1, 3 or 6 months' confirmation, the regime now and since when, the moves that
   would change it, the market's latest readings (10-year, Fed funds, the HY and IG spreads, CPI), each regime's share of
   history and the recent episodes, the last 24 months' path, and each name's return in each regime (or a workbook
   metric's % or level change) with the regime averages, in the page's sort. Names: a saved list or an auto basket (a
   level's group is its auto basket), typed tickers, or every workbook name as the page opens (hidden names out); names
   off the workbook read their closes, as the page's do. The page's maths, its two loads, the transitions and the
   table's rows and sort moved as they stood into `client/src/lib/macroRegime.ts`, its choices into the pure
   `lib/macroRegimeDefaults.ts`. Run against the old code on 60 macro loads (ten worlds: series missing, GDPNow before
   the print, junk rows, flat growth, falling prices), 234 transition reads, 200 stats loads (five metric views, five
   name sets, run, cancelled at once or later, stopped) with their averages and rows, and 5,200 sorts: the same each
   time. Not in it: the charts, the Global group scope, an open tab's universe filter, the column filters.
19. **The Universal Hit-Rate screener's Live Signal Rank** (run `signal_rank`, built 2026-12-26). At every month-end
   each stock's live signals (fired within the panel's few trading days) are scored on the trades finished by then,
   and the best is that month's pick; today's stocks with a live pick ranked by their past picks' record, with each
   one's training and walk-forward figures (and, asked for, its recent picks), and Validate's test of the record across
   the stocks with the panel's verdict. Daily or weekly (completed weeks), on the screener's enabled price/volume
   signals (its defaults unless given). Names: a saved list or auto basket, typed tickers, or every workbook name as
   the screener opens (hidden names out). The panel's run loop, list and verdict moved as they stood into
   `client/src/lib/signalRankScan.ts`, its choices into the pure `lib/signalRankDefaults.ts`; on the server the pool has
   no worker and runs each stock inline, as the panel does where a worker won't start. Run against the old code on 7
   id sets, 17 runs (seven settings, a mix of names on and off the workbook and nowhere, every signal, none, too little
   history, no names, cancelled at once or later, a state call that throws at the start or on a stock), every state
   call compared in order, and the list and verdict on each run's rows (350 lists, 3,150 verdicts): the same each time.
   Not in it: the Chart says column (`chart_says`), the CSV.
20. **Pair Rank's Ratios** (run `pair_ratios`, built 2026-12-26). Every pair of the legs on one metric (price as the
   tab opens, or a workbook metric): the ratio now, its z against its own lookback, its mean and spread, and its 30-
   and 90-day changes, with the tab's filters (beyond ±z only, a range a column), its sort and its search. Legs: a saved
   list or auto basket, typed tickers, or every workbook name (hidden names out), and lists as legs of their own (their
   series), with or without only the pairs holding one. The tab's load, screen, legs, filters, sort and search moved as
   they stood into `client/src/lib/pairRatiosRun.ts`, its choices into the pure `lib/pairRatiosDefaults.ts`. Run against
   the old code on 126 leg sets and loads (seven name sets, among them names off the workbook, names nowhere and a bulk
   load of 53; three metrics and one nobody holds; four sets of basket legs, among them a deleted and an empty one; and
   the per-name path without the batch route), 830 row sets (five lookbacks, both basket switches), 132,800 tables and
   219,120 searches: the same each time (three loads answered in another order, every value the same; the screen reads
   them in the legs' order). Not in it: the column header filters and sorts, the detail charts, the CSV.
21. **Event Lab's Guidance walk** (run `guidance_walk`, built 2026-12-26). One company's guidance for one metric family
   print by print from the uploaded fundamentals (the low–high band and midpoint, the Street's FY1 at each print, the
   fiscal-year actual), and the per-year table: initial guide → latest, raises and cuts, latest mid vs initial, the
   Street at issuance, and the actual against the initial, the latest and the Street. With no company it opens as the
   page does, on the first one, and lists every company covered with its families. The page's families moved into the
   pure `lib/guidanceDefaults.ts`; its load, pickers and per-year table into `client/src/lib/guidanceWalkRun.ts`, as
   they stood. Run against the old code on 400 random sheets (866 companies, 1,666 walks, 15,260 prints, 6,264 years,
   2,730 of them starting mid-year and 4,330 not yet reported, and the Street on 114,364 days): the same each time.
   Not in it: the chart itself.
22. **Event Lab's Fundamental drivers** (run `fundamental_drivers`, built 2026-12-26). Which reported KPIs moved a stock
   at its prints, and which way: the print-day reaction (the open gap, +5, +20 or +60 days, net of a benchmark if asked,
   or a metric's change across the print) regressed on each KPI's reading at every print, a row per KPI and measure
   (level, QoQ, YoY, YoY acceleration, vs Street, or the best of each), in the table's order (|t|), with the slope per
   1σ, r, R², ρ, the hit rate, the partial r beyond the headline surprise and what the latest print implied; one
   company, as the page opens, or a group pooled after a within-name z. The kernel and loader were already a module
   (`lib/fundamentalDrivers.ts`); its choices moved into the pure `lib/driverChoices.ts` (which it re-exports, so the
   tool reads them without it), with the page's benchmarks; the page's settings → kernel rule, reaction label, columns
   and sort values into `lib/driversRun.ts`; and the table hook's sort into `sortRowsBy` (`lib/useTableSort.tsx`), as
   they stood. Run against the old code on every setting (1,920, with 46,080 labels) and 3,000 random tables (48,968
   rows, 832,456 cells, 114,000 sorts): the same each time. Not in it: the scatter and the print list's chart.
23. **Charts' Similar Setups panel** (run `chart_similar_setups`, built 2026-12-26). The past bars of the name on the
   chart most like today on the panel's six signals (distance from the 50- and 200-bar averages, 1M and 3M return,
   30-day volatility, RSI-14), each z-scored against the name's own history: the nearest N (none from the last 3M to
   2Y), their distance and z's, and their forward 1M / 3M / 6M / 1Y against every candidate's (the base rates), on
   the chart's bar size (weekly and monthly on completed periods). It reads the name's bars on the date axis, as
   Charts hands them to the panel (choice A1). The matching moved out of `components/ChartsSimilarSetupsPanel.tsx`
   into `lib/chartSimilarSetups.ts`, its signals and choices into the pure `lib/chartSimilarDefaults.ts`, as they
   stood. Run against the old panel on 120 random price histories (60 to 5,200 bars, frozen and zero closes) on every
   bar size, N and exclusion with random signal sets (7,200 runs, 134,589 matches, 94,948 sorts): the same each time.
   The Patterns panel, the other half of that line, is step 24.
24. **Charts' Patterns panel** (run `chart_patterns`, built 2026-12-26). The chart patterns a daily Charts pane finds on
   a name's candles (Charts' own bars over the name's whole history, else the workbook axis's) with the panel's
   settings (sensitivity, max patterns, lookback, timeframe, which patterns): what the chart draws (with "Main lines
   only", Charts' default, the two key ones; else every one found), each with its dates, confidence, trigger and
   target, how many were found, and the panel's most relevant five. The panel's Both detects on daily bars, as Charts
   does, and the run says so. It also says, from the catalog's `patterns` entry, what in the detector reads later bars.
   ChartPane's two memos (the candles as the detector reads them, and the detection) moved into
   `lib/chartPatternsRun.ts`, Charts' `chartOhlc` out of `pages/Dashboard.tsx` into `lib/chartOhlc.ts`, and the panel's
   lists, sliders and the settings' defaults into the pure `lib/patternChoices.ts`, as they stood. Run against the old
   code on 160 random panes (25 to 4,000 bars, bad fields, close-only panes) with 24 random settings each (3,840
   detections, 19,979 patterns found, 10,195 drawn, 5,456 most relevant): the same each time. After it, B6's lines are
   all built but PCA, the other session's (built 2026-12-28 by the session that took it over: item 7).

### C. Read what is still unread

What step 0 found with a route or an action and no shaped tool: live quotes, a basket's candles,
a group's performance table, a seasonal window's path and its out-of-sample check, the regime page's cross,
walk-forward and sensitivity, the yield dashboard, In-App Channels' rules, the queue's tasks, the names behind a
signal, the Price Database's counts, Indicator Response's legs. §8 lists each. A plain GET among them can be
read today through `api_get`, unshaped.
Under way (2026-12-26), in the session that built B6, so the other one can leave it: each of these reads joins the
tool that already reads beside it (live quotes on `price_bars`, the names behind a signal on `signal_performance`,
In-App Channels' rules on `alert_inbox`, the queue on `alert_monitoring`, the Price Database's counts on
`data_health`), so the tool count stays where it is (B2). One pull request a page.
1. **Signal Performance and the Dashboard's signals** (2026-12-26): `signal_performance` takes `view`: `by_stock`
   (the By stock tab), `today` (the Dashboard's signal table and Recent triggers) and `last` (each name's newest
   signal), and a signal's detail adds the names behind it (`by_name`, its Name breakdown). The pages' rules (By
   stock's 5-fire floor and sorts, the breakdown's floor, a cell's value, the Dashboard's horizons) moved as they
   stood into `stock-alerts/viz/signals/signalViews.ts`. Run against the old pages' code on 400 random sets
   (56,000 By stock views, 445,172 rows; 1,200 breakdowns; 23,158 cells): the same.
2. **The Scheduler's queue and the Price Database's counts** (2026-12-26): `alert_monitoring` adds `queue_tasks`, the
   Scheduler page's queue card for the `timeframe`'s tab (its tasks, and how many wait, are ready and run), whose
   rules moved as they stood into `app/scheduler/_components/queueView.ts` (run against the old card on 3,000 random queues, 15,000 tabs: the same).
   `data_health` adds `price_database`, the Price Database page's cards (bars, names, first and last, by bar size); the
   alert stack being down is said there and the rest still answers.
3. **In-App Channels** (2026-12-26): `alert_inbox` takes `view: "channels"`, the page's channels in its order (by
   category, then position) with each one's unread count and rules named as its tabs name them (a keyword condition,
   a system level, a screen or a portfolio by name, one since deleted said so), and the routing table, each economy's
   channel per timeframe with the special and unused rows marked; and `view: "where"`, the Test tab's "Where would an
   alert go?", which stores nothing. The alerts view adds the timeframe filter's unread numbers. The tabs' words and
   rules moved as they stood into `app/inbox/channels/_components/channelText.ts`, run against the old tabs (the rules
   list rendered both ways on 4,000 random sets of channels and rules; 20,907 rules, 112,000 screen names, 20,050
   routing rows: the same). No answer carries a webhook: the Inbox's channels have none, and the tool names its fields.
4. **The live quote and the session so far** (2026-12-26): `price_bars` adds the `quote` (last, previous close, the
   market's state, its session) and `forming`, the bar Charts draws apart while a market trades: on 1H the store's
   hour in progress, else today's session, folded into the week or month by Charts' own `withLiveBar`. The quote's
   bar rule moved as it stood into `lib/liveBarFrom.ts` (`lib/liveBar.ts` polls and imports React; it re-exports
   it), run against the old one on 200,000 random quotes: the same. Never in `rows`, never read by an indicator.
5. **Indicator Response's past legs** (2026-12-26): `condition_history` takes `legs` (and `legs_at`, the bar to
   explain): the Scanner's result dialog's "Past comparable legs" for the tests' first `ind_response_*` / `ind_leg_*`
   condition on one stock, the leg in progress and every past leg of at least its size, weakest price response first
   with the current one among them. The dialog's and panel's rules (which condition stands for all, the table's
   order, the direction, legs enough to rank) moved as they stood into
   `app/scanner/_components/responseAnalogRows.ts`, run against the old ones on 20,000 random panels: the same.
6. **The valuation series an alert can read** (2026-12-26): `list_indicators` takes `valuation` (`ticker`, a ratio's
   `ticker2`, `timeframe`, and the category's settings `key`, `value`, `years`): Add Alert's Valuation category, the
   series the name holds (a ratio's: both legs'; with no ticker, every series any workbook name holds, as the Scanner
   offers), the one picked, and each of the twelve forms as the test the page writes (`valuationAddParams`,
   `valuationExpression`), for `create_alerts`' `conditions`. The two offers' rules moved as they stood out of
   `viz/valuation/valuation-offer.tsx`'s hooks into `valuation-forms.ts` (`nameValuationOffer`,
   `workbookValuationOffer`).
7. **Data Management's panels** (2026-12-26): `data_health` adds `workbook_prices`, the "Workbook names' prices"
   panel (the switch, the last check, the held names with why, your decision and whether FMP's prices could be used;
   `passing_names` lists the names that pass, as its table does), and `uploads`, its "Data sources" (each workbook
   upload, how old, its names, stale after 10 days). The panels' rules moved as they stood into
   `lib/workbookPricesView.ts` and `lib/uploadsView.ts`, run against the old ones on 20,000 random panels (75,496
   names, each decision cell rendered both ways) and 20,000 uploads: the same. `/api/bars/status` and `/api/bars/source`
   are the checks' (no page reads them) and stay `api_get`'s.
8. **Daily Ranks' Track record and Over time** (2026-12-26): `daily_ranks` takes `view` with a `list`: `record`, the
   Track record tab (the live lists' rows per horizon with the page's Reading and a t only where the lists are six
   stretches apart, the ten-year test's sentence and rows, the days filled in later, never judged), and `over_time`,
   the Over time tab's table (each name's place now and 20 saved days back, best, worst, average, share of days in
   the top fifth, own reading), sorted as it opens. The tabs' rules moved as they stood into `lib/dailyRanksViews.ts`,
   the page's words out of `lib/dailyRanksClient.ts` (which imports react-query) into `lib/dailyRanksWords.ts`, and
   the tables' sort out of `lib/useTableSort.tsx` into `lib/tableSortRows.ts`, and the own reading's words out of
   `lib/dailyRank.ts` into `lib/dailyRankReading.ts` (so the tool doesn't load Pair Rank and the engine); each old
   file re-exports what left it. Run against the old code on 20,000 random records and histories (656,460 Reading cells rendered both ways,
   320,000 sorts): the same. Sizes needs the Book, ADV and the capacity settings, and is its own line.
9. **Performance › Regimes' Cross, Validate and Sensitivity** (2026-12-26): `macro_regimes` takes `cross`, a second
   regime given as the first is, and answers every pair of states as the page's Cross does (no gap or luck, sorted by
   today's spell at +1M as the table opens); `view: "validate"`, the walk-forward check of today's-state rank
   (`years` 5, 8, 10 or all), with the panel's verdict and its table; and `view: "sensitivity"`, the grid (the
   median of the names, or one `ticker`), each cell's value, spells, thin and current marks and settings. Every row
   also carries today's spell (`todays_spell`: going its usual way or against it, and how such spells finished),
   the page's Course column. The panels' rules moved as they stood into `lib/regimeChecks.ts`, and the course's
   counts out of `components/CourseBadge.tsx` into `lib/courseColumns.ts` (which the badge already re-exports); run
   against the old code on 200,000 random checks each: the same.
10. **A seasonal window's path and "Does it stay the course?"** (2026-12-26): `seasonality` takes `window` (`from`
    MM-DD, `days`, `side`), the path panel for each name: its shape and the sentence on it, where the average move
    happens (each fifth's days and dates), time on the right side, half the move by, the average peak and end, the
    typical worst point, the years 2% against, how this year stands today and how years like it finished (with the
    panel's note that a window picked for working flatters those counts), and each year newest first. It also takes
    `course_study`, Seasonal Rank's out-of-sample check on the workbook names given, posted as the panel posts it
    (the page's scan settings as it opens, 30 to 180 days and distinct windows, each one settable, its pool of 30
    windows a side and the test years), with the panel's verdict at halfway and its six rows. The panel's words moved
    as they stood into `lib/seasonalPathWords.ts` and `lib/courseStudyWords.ts` (which the course panel re-exports),
    and the page's scan defaults and pool into `lib/seasonalSettings.ts`; run against the old code on 200,000 random
    cells, every summary of 4,000 random paths and every day label: the same.
11. **A group's table on its own calendar** (2026-12-26): `performance` and `seasonality` read a name outside the
    workbook as the page's group table does (`POST /api/performance/group`: periods with the range asked; months, and
    windows on the tool's scan settings), on its own trading days from the price store, listed in `own_calendar` (no
    peers in its months: the peer set is the workbook's sub-industries). They ask it as the page's loader asks, in
    chunks of 100, three at once, the cold names asked again four times 4 seconds apart: that loop moved as it stood
    out of `lib/perfGroupRows.ts` into `lib/perfGroupAsk.ts` (`askInChunks`), which the loader and the tools'
    `server/mcp/perfGroup.ts` both call; run against the old loader under 3,000 scripted interleavings (cold names,
    failed asks, aborts): the same asks in order and the same answers.
12. **Liquidity and Capacity's sizing and pairs** (2026-12-26): `liquidity` takes `fund` (the page's sizing settings,
    each its default when not given, sanitised as the page sanitises what it stores) and gives each name the page's
    row: the ADV sized on, the tier it clears, the largest position (% and $) and the days to exit its tier, with each
    tier's required ADV. `pairs` (the page's pair settings) runs the page's Pairs view (`buildLiquidityPairs`) on
    those rows, grouped by the level asked as the page's table shows it. Either reads the page's 63-day window unless
    asked for its 21 or 126. The page's row (`capacityOf`, `capacityRowClass`), its pair settings (`PairCfg`,
    `sanitizePairCfg`, `pairOptsOf`) and its windows moved as they stood into `lib/liquidityCapacity.ts` and
    `lib/liquidityPairs.ts`; run against the page's old code on 200,000 rows and 20,000 settings. A name with no live
    reading isn't sized: the page's Global mode falls back to the FactSet snapshot's ADV, which the tool doesn't read.
13. **Daily Ranks' Sizes tab** (2026-12-26): `daily_ranks` takes `view: "sizes"`: the newest list turned into position
    sizes with the list's saved settings (or `sizes` to try, never saved), the Book's sides and sizes, and the fund's
    volume limits (`fund`, as `liquidity` takes it: the page keeps them in the browser). The volumes are read as the tab
    reads them (the nightly figures, then a direct read of the rest, on 63 days). The answer is the tab's: each line's
    suggested size, change, Do, tier and what held it down; the totals against the targets; the notes under them, word
    for word; where it leans; what moves together; how many sizes "Copy to my Book" would change (the page's button,
    never the tool's). The tab's derivations (`components/dailyRanks/SizesTab.tsx`), the Today rows it reads
    (`TodayTab.tsx`) and the Book's position rule (`lib/bookStore.ts`, as `lib/bookPositions.ts`) moved as they stood
    into `lib/dailySizesView.ts`; run against the old code on 8,000 random lists, Books and volumes, the notes and side
    notes rendered from the old JSX.
14. **Scatter's fit** (2026-12-26): `metric_cross_section` takes `fit` with two metrics: the page's fit of Y on X over
    the names with both on the day, on its log axes if asked. It answers the page's line (from 3 names) with the label
    it writes on the plot, or with `by` a line a group at a classification level (groups of 3 or more, as the page's
    Regression choice draws them; a level the workbook doesn't use is refused with the levels it does), each name's
    residual from the line over every name, the page's Outliers (the three furthest above, "expensive", and below,
    "cheap", from 5 names), the mean response's band at a chosen level, and the LOESS curve with a span. The page
    draws no path over time: `metric_history` on each of the two metrics reads a name's. The fit and its labels moved
    as they stood from `pages/Scatter.tsx` into `lib/scatterFit.ts`; run against the old code on 30,000 random point
    sets (zeros, negatives, ties, one X for every name, log axes, every level and switch).
15. **A list's candles** (2026-12-26): `basket_index` takes `candles`: the index's last daily candles (open, high, low,
    close, and the members' volumes in the index's proportions), as the basket charts draw them. `POST
    /api/basket/ohlc`, which the charts read (`lib/basketOhlc.ts`), answers the same bars as rows that
    `/api/basket/series`, which the tool already read, answers as arrays (both run `computeBasketIndex` on the same
    spec), so the route is covered the same way and nothing moved.
16. **Fundamentals' revisions** (2026-12-26): `fundamentals` takes `revisions`: the cells a later upload overwrote, as
    the Data Explorer's Revisions toggle underlines them. With the row names it says how many the name has and on
    which rows; with values, each shown cell's revisions (both, oldest first, for a cell revised twice), old and new,
    with the upload's time and workbook. The table's rule for finding a cell's revisions (by row, cadence and period
    end) moved as it stood from `components/FundamentalsTable.tsx` into `lib/fundamentalRevisions.ts`.
17. **Ratings' loved / unloved quadrants** (2026-12-26): the page sorts a name's Buy% into them in its verdict backtest
    (a name's Backtest button), so they are one more run on `run_page`, `ratings_verdict`, beside the page's other runs:
    each state's dates and forward returns, the verdict, today's state and the analyst-follow correlation, on daily or
    monthly bars with the modal's settings. The modal's code moved as it stood into `lib/ratingsBacktest.ts` and
    `lib/ratingsBacktestLoad.ts`. The page's nightly screen is not part of it (its save is A3's).
18. **Yield Correlation's dashboard** (2026-12-26): `yield_sensitivity` takes `view: "dashboard"`, one name's page as
    `GET /api/yc/dashboard` answers it (the server computes it all): the full-period correlations and their
    autocorrelation-adjusted significance, the newest rolling correlation, beta, curve, spread and real-rate readings
    with where each stands in its own history, the excess return, the yields, the regime table and the regime now; with
    `every`, the rolling 10-year lines a value a period. The page's windows, frequencies and opening choice moved as
    they stood into `lib/ycChoices.ts`.
19. **The yield-curve spread's technicals** (2026-12-26): the page's Spread TA tab computes them in the browser, so they
    are one more run on `run_page`, `spread_technicals`: the spread with its RSI, MACD, Bollinger Bands and moving
    averages, the newest reading of each and with `bars` the newest points. The tab's choices moved as they stood into
    `lib/spreadTaChoices.ts`, its indicators into `lib/spreadTechnicals.ts`.
20. **The Short Interest page's verdict backtest** (2026-12-26): the list hadn't named it. A name's Backtest button on
    the page opens the same kernel as Ratings' (17), on short interest: one more run on `run_page`, `si_verdict`, with
    the page's source switch (the workbook's or FINRA's). The modal's monthly preset and run moved as they stood into
    `lib/siVerdict.ts`, its loading into `lib/siVerdictLoad.ts`. The page's nightly screen is not part of it (A3).
21. **The Global Universe's own rows** (2026-12-26): the page builds its table in the browser (the rows, each one's next
    earnings and last report, its filters and sort), so they are one more run on `run_page`, `global_universe`, with the
    page's level filters, search, pasted tickers, Reported filter, sort and Group by headers. The page's code moved as
    it stood into `lib/globalUniverseRows.ts`, `lib/globalUniverseChoices.ts`, `lib/earningsStatus.ts` and
    `lib/universeGroups.ts`. Its column funnels and tag columns stay the page's.

## 5. Rules that stay

They are the connector's (`mcp-connector.md`) and they are why the numbers can be trusted:

- A tool runs the page's own code with the page's own settings. Nothing is computed a second way.
- Code moved out of a page is moved as it stands, and the old block is run against the new module before it goes.
- A tool that changes something sits behind the write permission and says what it will change. It never deletes
  unless asked, and never overwrites what a person saved.
- Every run is tested on the real engine. A page's fault found on the way is reported and fixed apart, with a yes.
- One pull request a step. A merge to `main` deploys, so each waits for a yes.

## 6. Order

1. **Step 0**, the inventory and its test. Done.
2. **A1**, `save_chart` and its two companions. Done (the chart; §4 says what of A1 is left).
3. **B2 with the next page**: the generic research tools, starting with ROC. Done.
4. **B1**, the other optimizers, in the order step 0 gives (by use). Done (2026-12-26): all sixteen Research
   pages with an Optimize run through `research_optimize` (the table in §4 says what each run leaves for B5).
5. **B4 and A3** together, page by page: Screen, and saving it as a nightly screen. Done (2026-12-28): `research_screen`
   and `save_research_screen` take RSI Regime, Oscillators, Slow Stochastic, ROC, TVA, HARSI, Momentum, Z-Score, Combo,
   Dual MA, MA Cross, Gap Fill, Fibonacci, MA Slope, the Reversion Scanner, Fractal Trendline, the Pattern
   Screener, Range, Macro Sensitivity, Levels & Trendlines, the Valuation Screener's two tabs, the Stock
   Screener and Universal Hit-Rate: every page with a Screen.
6. **B3**, Evaluate on the pages `condition_history` can't answer. Done.
7. **B5**, widening. Done (2026-12-28).
8. **A2 and A4**, the presets and the small saves, each beside the page it belongs to where a step above is
   already there. Done.
9. **B6**, the pages outside Research. Done (PCA's on 2026-12-28, as a run of `research_optimize`).
10. **C**, and whatever step 0's table still shows open. Done (2026-12-27); nothing in the table is open.

Roughly 40 to 50 pull requests. Steps 1 to 3 are five or six of them and change what can be asked the most.

## 7. Stays off

Unchanged from `mcp-tools-sweep-plan.md` §5, and not part of "the full app" unless the owner says otherwise:
Discord channels, webhooks and test sends, and a list's Discord switch; the scheduler's start, stop and run;
uploads and wipes; deleting or renaming a ticker; the data-mode switch; the price-source and workbook-price
decisions; clearing audit data; push devices; the connector's own grants. Each is a secret, a way to break the
data, or a way to message people.

## 8. The table

Written from `shared/mcpCoverage.json` by `scripts/mcp-coverage.ts --write`; change the file, not this section.
`mcp-coverage` fails on a page, a Research verb, a nightly screen kind, a route, an action or a tool the file
doesn't list.

✅ a tool does it · ◐ partly, with the step that finishes it · ☐ to build, with its step · ✕ off, with why ·
view only: a way of looking that an answer in words replaces.

| What | Count |
|---|---|
| Things a person does on viz's pages | 299: 278 covered, 0 partly, 0 to build, 8 off, 13 need none |
| Things a person does in the alert section | 50: 40 covered, 0 partly, 0 to build, 9 off, 1 need none |
| Server routes | 272: 205 covered, 0 partly, 0 to build, 47 off, 20 need none |
| Alert section actions | 133: 84 covered, 0 partly, 0 to build, 47 off, 2 need none |

Steps: **A1** a chart, a view, a wall or a workspace saved to open; **A2** presets that hold a page's own state
(Stock Screener, Scanner, MTF setup, saved scans); **A3** a nightly screen saved from any Research page; **A4** the
small saves, deletes and refreshes left; **B1** Optimize on the other Research pages; **B2** one set of research
tools, and the list of pages; **B3** Evaluate; **B4** Screen, built from the connector; **B5** wider settings on
each run; **B6** pages outside Research that compute in the browser; **C** reads still unread.

### Charts

| Page | What a person does there | Through the connector |
|---|---|---|
| **Charts** `/` | A name's bars on any timeframe, with what the chart says | ✅ `price_bars`, `chart_says` |
|  | Any indicator's readings on a name or a ratio | ✅ `indicator_readings`, `list_indicators`, `pair_readings` |
|  | A valuation or fundamental series as a pane | ✅ `metric_history`, `formula_series`, `metric_pair` |
|  | A dated note on a chart | ✅ `add_chart_note` |
|  | Change or remove a note | ✅ `edit_chart_note` |
|  | Create an alert from what is on the chart | ✅ `create_alerts` |
|  | Build a chart (a name, its bar size, indicators, Heikin-Ashi and the other switches, metric panes) and save it to My Charts to open | ✅ `save_chart` |
|  | The saved charts; delete one | ✅ `list_charts`, `delete_chart` |
|  | A link that opens a saved chart (?chart=<id>), as the My Charts menu opens one | ✅ `save_chart`, `list_charts` |
|  | A saved chart of a pair (A ÷ B: its candles, its indicators and its series) | ✅ `save_chart` |
|  | A saved chart of names compared (+ Add stock: a pane below, or overlaid as Compare %) | ✅ `save_chart` |
|  | A saved chart with indicators on a metric pane | ✅ `save_chart` |
|  | Rename a saved chart | ✅ `rename_chart` |
|  | A view template (label and metric panes), saved or deleted | ✅ `save_chart_view`, `delete_saved` |
|  | The session as it stands saved as a named workspace, written over one, or opened | ✕ off: a workspace is every page's state in the browser's tab, which the server never sees: the Workspaces menu saves it, and opening one reloads the app there |
|  | The saved workspaces listed, renamed, filed in folders (a folder renamed or cleared) or deleted | ✅ `list_workspaces`, `edit_workspace`, `delete_saved` |
|  | Live quote and the session so far | ✅ `price_bars` |
|  | The Similar Setups panel: the past bars most like today, and what followed | ✅ `run_page`, `page_runs` |
|  | The Patterns panel: the chart patterns found, and the most relevant | ✅ `run_page`, `page_runs` |
|  | Drawings, zoom, colours, layout grid, PNG and CSV | view only |

### Universe

| Page | What a person does there | Through the connector |
|---|---|---|
| **Universe › Workbook** `/universe` | The workbook's names with their classification | ✅ `list_names`, `search_symbols` |
|  | Your tags and classification changes | ✅ `tags`, `set_tag`, `set_classification` |
|  | Hide names from the lists, or put them back | ✅ `exclude_names` |
|  | Rename or delete a tag column; tag every name shown | ✅ `set_tag_column`, `set_tag` |
|  | Import or reset every override at once | ✕ off: replaces what was set by hand in one press |
|  | Sort, filter, columns, export | view only |
| **Universe › Global** `/global-universe` | The alert database's listings by exchange, country and sector | ✅ `listings`, `search_symbols` |
|  | Tag or hide a listing | ✅ `set_tag`, `exclude_names` |
|  | The Global Universe's own rows (FactSet classification, size, next earnings, last report), with the page's level filters, search, Reported filter, sort and Group by headers | ✅ `run_page`, `page_runs` |
|  | Sort, filter, columns, export | view only |
| **Universe › Baskets** `/baskets` | Your saved lists and the Book's sides | ✅ `saved_lists`, `book` |
|  | Make, change, rename or delete a list | ✅ `save_list`, `edit_list`, `delete_list` |
|  | A list as one index, with its weights and coverage | ✅ `basket_index` |
|  | Merge lists into a new one; add every name of a group | ✅ `save_list`, `edit_list`, `list_names` |
| **Universe › Basket Performance** `/basket-performance` | A list's index against others and against its members | ✅ `basket_index`, `performance` |
|  | Its table of every basket (returns by period, breadth, spread, Move z), a basket's members, its presets | ✅ `run_page`, `page_runs` |

### Ranks

| Page | What a person does there | Through the connector |
|---|---|---|
| **Ranking** `/ranking` `/factor-backtest` `/relative-strength` `/ranker` `/spread` | Any metrics side by side across names, with own-history and peer readings | ✅ `metric_cross_section`, `valuation_snapshot`, `estimate_revisions`, `performance`, `rs_ratings` |
|  | Save a ranking template | ✅ `save_ranking_template` |
|  | Delete a ranking template | ✅ `delete_saved` |
|  | Validate: what sorting on a metric or a weighted score would have earned | ✅ `run_page`, `page_runs`, `quintile_backtest`, `cohort_backtest` |
|  | The weighted composite rank and the Ridge Ranker | ✅ `run_page`, `page_runs` |
|  | Grouping, columns, the wall of charts, CSV | view only |
|  | Its nightly screen (`ranking`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |
| **Weekly Ranks** `/weekly-ranks` | Your rankings against the models, and the models' record | ✅ `vs_models` |
|  | Run the models again now | ✅ `run_now` |
|  | Enter or change your own order of a group | ✅ `set_my_ranking` |
|  | Pin one name above another, or tie two, with a note | ✅ `set_rank_calls` |
|  | The models' ranks for a group (seasonal, strength, levels, analogs, residual…), run on demand | ✅ `run_page`, `page_runs` |
|  | Save a ranked group as a list | ✅ `save_list` |
| **Daily Ranks** `/daily-ranks` | A list's newest ranks, with each name's own reading | ✅ `daily_ranks` |
|  | The list's Track record and Over time tabs | ✅ `daily_ranks` |
|  | Sizes from the ranks | ✅ `daily_ranks` |
|  | Save or change a list; rank it now | ✅ `save_daily_ranks_list`, `run_now` |
|  | Build a list's group (levels, countries, exchanges, Top N, names typed in), held to the editor's counts | ✅ `save_daily_ranks_list` |
|  | Delete a Daily Ranks list | ✅ `delete_saved` |
| **Pair Rank** `/pair-rank` `/pair-ratios` | Rank a group by comparing every pair, with any judges | ✅ `run_page`, `page_runs` |
|  | Validate the judges (walk-forward) | ✅ `run_page`, `page_runs` |
|  | Save a composite of judges, or delete one | ✅ `save_pair_composite`, `delete_saved` |
|  | Load a saved composite and run it | ✅ `run_page`, `page_runs` |
|  | Build a judge of your own (the judge builder) and save it, delete it, or put it in a composite | ✅ `save_pair_judge`, `delete_saved`, `save_pair_composite` |
|  | Save a snapshot of a ranking | – the page has no such press: it saves one by itself after each finished run (one a day for each group and judges), and a connector run is a try, which stores nothing |
|  | Ratios: every pair of a group on a metric | ✅ `run_page`, `page_runs`, `pairs_screen`, `metric_pair` |
|  | The Setups log: start one, read it, run it now | ✅ `setups_log`, `log_setup`, `run_now` |
|  | Change or delete a Setups log | ✅ `set_setups_log`, `delete_saved` |
|  | Its nightly screen (`pair-rank`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |
| **Rank Matrix** `/rank-matrix` | Every rank of a group side by side, and where they disagree, with the page's Validate | ✅ `run_page`, `page_runs` |
|  | The Pairs tab: the pair rankings side by side, with the tab's Validate | ✅ `run_page`, `page_runs` |
|  | Save a snapshot | – the page has no such press: it saves one by itself after each finished run (one a day for each group and settings), and a connector run is a try, which stores nothing |

### Book

| Page | What a person does there | Through the connector |
|---|---|---|
| **Long/Short Book** `/book` | The Book: longs, shorts, sizes; a saved snapshot, or the Book on a past day | ✅ `book` |
|  | Add or remove a name on a side | ✅ `edit_list` |
|  | Save the Book as it stands | ✅ `book_snapshot` |
|  | Restore a snapshot, or a past day, as the Book | ✅ `restore_book` |
|  | Delete a snapshot | ✅ `delete_saved` |
|  | A size or a note on a name | ✅ `edit_list` |
|  | Every long against every short | ✅ `pair_readings`, `pairs_screen` |
|  | The longs × shorts correlation table and 'most hedged' | ✅ `run_page`, `page_runs` |
|  | Each name's Daily rank, HARSI setup and next earnings | ✅ `daily_ranks`, `harsi_setup`, `earnings_calendar` |
|  | Open as a pairs wall, ordering, charts | view only |

### Valuation

| Page | What a person does there | Through the connector |
|---|---|---|
| **Valuation, Distributions, Re-rate and Residence** `/valuation` `/distributions` `/val-rerate` `/val-residence` | A name's valuation against its own history and its peers | ✅ `valuation_snapshot`, `metric_history` |
|  | Re-rate: what followed when a name was this cheap or rich | ✅ `run_page`, `page_runs` |
|  | Residence: time spent in the tails, by name and by pair | ✅ `run_page`, `page_runs` |
|  | Its nightly screen (`val-rerate`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |
|  | Box, violin, small multiples, overlays | view only |
| **Valuation Workbench** `/valuation-workbench` `/premium-discount` `/attribution` | Premium or discount to peers, and whether it is unusual for the name (the verdict) | ✅ `relative_value` |
|  | The verdict's track record | ✅ `run_page`, `page_runs` |
|  | Attribution: a price move split into multiple and earnings | ✅ `run_page`, `page_runs` |
|  | Bull and bear: your own target multiples, and the prices they give | ✅ `run_page`, `page_runs` |
| **Valuation Screener** `/valuation-screener` `/pd-screener` `/attribution-screener` | Evaluate | ✅ `research_evaluate` |
|  | Screen | ✅ `research_screen` |
|  | Its nightly screen (`pd-screener`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | Its nightly screen (`attribution-screener`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
| **Scatter** `/scatter` | Two or three metrics across names on a day | ✅ `metric_cross_section` |
|  | What sorting on the metric would have earned | ✅ `quintile_backtest` |
|  | The fit line and each name's residual; a name's path over time | ✅ `metric_cross_section`, `metric_history` |
|  | Templates, colours, zoom, PNG and CSV | view only |
| **Heatmap** `/heatmap` | Metrics across names as values, z-scores or percentiles | ✅ `metric_cross_section`, `valuation_snapshot` |
|  | Pair matrix: every pair of a group | ✅ `pairs_screen` |
|  | Its nightly screen (`heatmap-conviction`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |

### Pairs

| Page | What a person does there | Through the connector |
|---|---|---|
| **Pairs** `/pairs` | One pair on any metric: the ratio's history and statistics | ✅ `metric_pair`, `formula_series` |
|  | The pair as the alert engine reads it, with any indicator | ✅ `pair_readings`, `condition_history` |
|  | Rolling beta and R², the OLS residual, % residence, return distribution | ✅ `run_page`, `page_runs` |
|  | Predictive signals, ratio attribution, premium vs growth | ✅ `run_page`, `page_runs` |
|  | Quick pairs, templates, Open in Charts | view only |
| **Pair Screener** `/pair-screener` | Every pair of a group: stretch, correlation, cointegration, half-life | ✅ `pairs_screen` |
|  | Save a pair screen preset | ✅ `save_page_template`, `delete_saved` |
|  | Its nightly screen (`pair-screener`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |
| **Correlation** `/correlation` | Correlation matrix of a group, clusters and HRP weights | ✅ `run_page`, `page_runs` |
|  | Pairwise: rolling correlation, beta, lag, across timeframes | ✅ `run_page`, `page_runs` |
|  | Regression: how much one metric moves for a move in another, on a name or pooled over a group | ✅ `run_page`, `page_runs` |
|  | Drivers: which macro series or lists move with a name or a list's close | ✅ `run_page`, `page_runs` |
|  | Dislocation scan: pairs that have come apart | ✅ `run_page`, `page_runs` |
|  | Its nightly screen (`corr-dislocation`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |
|  | Save a matrix list (its series, by name), or update or delete one | ✅ `save_matrix_list`, `delete_saved` |
|  | Save a pair template (what the Pairwise tab puts on the pair that is open), or delete one | ✅ `save_pair_template`, `delete_saved` |
|  | Save a scan preset | ✅ `save_page_template`, `delete_saved` |
| **Liquidity and Capacity** `/liquidity-capacity` | Dollar volume a name trades | ✅ `liquidity` |
|  | Largest position and days to exit for a fund size; the same for a pair | ✅ `liquidity` |

### Events

| Page | What a person does there | Through the connector |
|---|---|---|
| **Event Lab › Performance** `/event-lab` `/performance` | Returns over any periods | ✅ `performance` |
|  | Calendar patterns | ✅ `seasonality` |
|  | A group's table on its own calendar | ✅ `performance`, `seasonality` |
|  | A seasonal window's path, and the out-of-sample check ("Does it stay the course?") | ✅ `seasonality` |
|  | How names did in each state of rates, the curve, inflation or credit | ✅ `macro_regimes` |
|  | Two regimes crossed, the walk-forward check, the sensitivity grid | ✅ `macro_regimes` |
|  | Its nightly screen (`macro-regime-flip`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |
|  | Its nightly screen (`seasonal-upcoming`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |
| **Event Lab › Earnings calendar** `/earnings-calendar` | Who reports when | ✅ `earnings_calendar` |
| **Event Lab › Earnings reaction, Guidance walk, Fundamental drivers** `/earnings-reaction` `/guidance-walk` `/fundamental-drivers` | Past reports, surprises and the moves around them | ✅ `earnings_history`, `event_returns` |
|  | Reported and estimated fundamentals, with revisions | ✅ `fundamentals`, `estimate_revisions`, `dividends` |
|  | Guidance walk as the page lays it out: print by print, and each fiscal year's table | ✅ `run_page`, `page_runs`, `fundamentals` |
|  | The drivers regression as the page lays it out | ✅ `run_page`, `page_runs`, `fundamentals` |
|  | Its nightly screen (`earnings-reaction`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |
|  | Its nightly screen (`fundamentals-print`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |
| **Event Lab › Price action and Sigma move** `/price-action` `/sigma-move` | What followed each time a set of conditions fired, for a name, a pair, a group or a set of pairs | ✅ `run_page`, `page_runs`, `condition_history`, `cohort_backtest` |
|  | Today's move in sigmas across names, with the live session | ✅ `run_page`, `page_runs` |

### Macro

| Page | What a person does there | Through the connector |
|---|---|---|
| **Macro** `/macro` | Any macro series the site holds | ✅ `macro_series` |
|  | Refresh the macro data now | ✕ off: no page starts it (the Macro page's button is off): it runs on its own schedule, and the connector starts no job a person can't |
|  | Panes, overlays, templates | view only |
| **Macro Regime** `/regime` | The growth and inflation quadrants over time, and how names did in each | ✅ `run_page`, `page_runs`, `macro_series`, `macro_regimes` |
| **Rates Forward** `/rates-forward` | The forward path, term premium and convexity score | ✅ `run_page`, `page_runs`, `macro_series` |
| **Yield Correlation** `/yield-correlation` | Sensitivity to rates and the curve, by name and sector | ✅ `yield_sensitivity` |
|  | One name's dashboard: the correlations, their significance, the rolling lines, the regimes | ✅ `yield_sensitivity` |
|  | The spread's technicals (its moving averages, Bollinger, MACD, RSI) | ✅ `run_page`, `page_runs` |
|  | Refresh the rates data now | ✕ off: no page starts it: the rates build runs every night (for 40 minutes or more), and the connector starts no job a person can't |
| **Macro Sensitivity** `/macro-sensitivity` | Screen | ✅ `research_screen` |
|  | Its nightly screen (`macro-sensitivity`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | Save a template on its Templates bar, or delete one | ✅ `save_page_template`, `delete_saved` |
| **Market Hours** `/market-hours` | Each exchange's hours and whether it is open | ✅ `listings`, `alert_monitoring` |
|  | Market holidays | ✅ `api_get` |

### Sentiment

| Page | What a person does there | Through the connector |
|---|---|---|
| **Ratings** `/sentiment` `/ratings` | Analyst ratings and their change across names | ✅ `metric_cross_section`, `metric_history` |
|  | The loved / unloved quadrants: a name's Buy% states and what followed each (its Backtest) | ✅ `run_page`, `page_runs` |
|  | Its nightly screen (`ratings`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |
| **Short Interest** `/short-interest` | Short interest and its history | ✅ `short_interest` |
|  | A name's verdict backtest: short interest high or low, rising or falling, and what followed each (its Backtest) | ✅ `run_page`, `page_runs` |
|  | Refresh the FINRA data now | ✕ off: no page starts it: it runs on its own schedule, and the connector starts no job a person can't |
|  | Its nightly screen (`short-interest`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |

### Research

| Page | What a person does there | Through the connector |
|---|---|---|
| **Research hub** `/research` `/research/:family` `/research/:family/:verb` `/screeners` `/optimizers` | The list of Research pages, their verbs and settings | ✅ `research_pages` |
| **MA Cross** `/ma-crossover` | Optimize | ✅ `research_optimize` |
|  | Evaluate | ✅ `research_evaluate` |
|  | Screen | ✅ `research_screen` |
|  | Its nightly screen (`ma-cross-signal`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | Its other signals optimized, screened, saved as a nightly screen and evaluated: three averages, a stack, a two-leg combo, an average's slope and curvature, an indicator against its average | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
|  | A metric as the input series, and the bars projected onto daily ones (W/D, M/D), on all four | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
|  | Pairs (each the price of one name over another, the page's Pair Combo) and the names as one basket (its Basket on combined), on all four | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
| **Dual MA** `/dual-ma-optimizer` | Optimize | ✅ `research_optimize` |
|  | Evaluate | ✅ `research_evaluate` |
|  | Its nightly screen (`dual-ma-signal`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | A metric as the input series (the averages on the metric, the trades on the price) on Optimize, Screen, the saved screen and Evaluate; pairs and the names as one basket on Optimize; a basket on Evaluate (the page's Evaluate has no pair, and its Screen takes single names) | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
|  | Another price series as the input (HL2, OHLC4, Heikin-Ashi, log: the averages and the trades on it) on a single name, on Optimize, Screen, the saved screen and Evaluate | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
| **MA Slope** `/ma-slope` | Optimize | ✅ `research_optimize` |
|  | Evaluate | ✅ `research_evaluate` |
|  | Screen | ✅ `research_screen` |
|  | Its nightly screen (`ma-slope`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | Save a template on its Templates bar, or delete one | ✅ `save_page_template`, `delete_saved` |
|  | The Shootout: the deep dive once for each of the page's seven ways of measuring a slope, each with what it ranked, its holdout's verdicts and its best configurations | ✅ `research_optimize` |
|  | Hourly bars, a single name's on the price as the page's own loader reads them (the closes as they come, the horizons in hours), on Optimize, Screen, the saved screen and Evaluate (its Alert me takes them) | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
| **Trend Template** `/trend-template` | Screen | ✅ `run_screen` |
|  | Its nightly screen (`trend-template`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |
| **RSI Regime** `/rsi-regime` | Optimize | ✅ `research_optimize` |
|  | Evaluate | ✅ `research_evaluate` |
|  | Screen | ✅ `research_screen` |
|  | Its nightly screen (`rsi-regime-signal`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | A metric as the input series, the bars projected onto daily ones (W/D, M/D), pairs and the names as one basket, on Optimize, Screen, the saved screen and Evaluate | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
|  | Hourly bars, H and the daily RSI carried onto them (D/H), a single name's on the price, on Optimize, on every hourly bar the store holds as the page's hourly run reads them (it applies no date range); not on the Screen or the saved screen (no nightly screen runs them), nor on Evaluate (the page's Evaluate reads daily bars there) | ✅ `research_optimize` |
| **Oscillators** `/oscillators` | Optimize | ✅ `research_optimize` |
|  | Evaluate | ✅ `research_evaluate` |
|  | Screen | ✅ `research_screen` |
|  | Its nightly screen (`oscillators-signal`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | A metric as the input series, the bars projected onto daily ones (W/D, M/D) and pairs, on Optimize, Screen, the saved screen and Evaluate; the names as one basket on the first three (the page's Evaluate has none) | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
|  | Hourly bars (a single name's 60-minute bars from the price store, on the price) on Optimize and Evaluate; the Screen and the saved screen take none, as no nightly screen runs them (the page's Alert me refuses an hourly run) | ✅ `research_optimize`, `research_evaluate` |
| **Slow Stochastic** `/slow-stoch-optimizer` | Optimize | ✅ `research_optimize` |
|  | Evaluate | ✅ `research_evaluate` |
|  | Screen | ✅ `research_screen` |
|  | Its nightly screen (`slow-stoch-signal`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | A metric as the input series, pairs and the names as one basket (the last two on daily bars, as the page offers them), on Optimize, Screen, the saved screen and Evaluate | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
|  | Hourly bars (a single name's 60-minute bars from the price store, on the price) on Optimize and Evaluate; the Screen and the saved screen take none, as no nightly screen runs them (the page's Alert me refuses an hourly run) | ✅ `research_optimize`, `research_evaluate` |
| **HARSI** `/harsi-optimizer` | Optimize | ✅ `research_optimize` |
|  | Evaluate | ✅ `research_evaluate` |
|  | Screen | ✅ `research_screen` |
|  | Its nightly screen (`harsi-signal`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | Its nightly screen (`harsi-deciles`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |
|  | The pullback setup on a name or a pair | ✅ `harsi_setup` |
|  | A metric as the input series, pairs and the names as one basket (the last two on daily bars, as the page offers them), on Optimize, Screen, the saved screen and Evaluate | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
|  | Hourly bars (a single name's 60-minute bars from the price store, on the price) on Optimize and Evaluate; the Screen and the saved screen take none, as no nightly screen runs them (the page's Alert me refuses an hourly run) | ✅ `research_optimize`, `research_evaluate` |
| **TVA** `/tva-optimizer` | Optimize | ✅ `research_optimize` |
|  | Evaluate | ✅ `research_evaluate` |
|  | Screen | ✅ `research_screen` |
|  | Its nightly screen (`tva-signal`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | Pairs (the ratio, with the first leg's volume; daily bars) and the names as one basket (any of the page's bars) on Optimize, Screen, the saved screen and Evaluate | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
|  | Another price series as the input (HL2, OHLC4, Heikin-Ashi, log: the oscillator and what followed on it) on a single name, on Optimize, Screen, the saved screen and Evaluate | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
| **ROC** `/roc-optimizer` | Optimize | ✅ `research_optimize` |
|  | Evaluate | ✅ `research_evaluate` |
|  | Screen | ✅ `research_screen` |
|  | Its nightly screen (`roc-signal`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | A metric as the input series, the bars projected onto daily ones (W/D, M/D), pairs and the names as one basket, on Optimize, Screen, the saved screen and Evaluate | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
|  | Hourly bars (a single name's 60-minute bars from the price store, on the price) on Optimize and Evaluate; the Screen and the saved screen take none, as no nightly screen runs them (the page's Alert me refuses an hourly run) | ✅ `research_optimize`, `research_evaluate` |
|  | The Grid Search, every signal type at once over a grid size, as `signal: grid` (lib/rocEngine runRocGridItem, the page's per-name run, moved out as it stood) | ✅ `research_optimize` |
| **Reversion Scanner** `/scanner` | Evaluate | ✅ `research_evaluate` |
|  | Screen | ✅ `research_screen` |
|  | Its nightly screen (`signal-scanner`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | Save a template on its Templates bar, or delete one | ✅ `save_page_template`, `delete_saved` |
| **Z-Score** `/z-optimizer` | Optimize | ✅ `research_optimize` |
|  | Evaluate | ✅ `research_evaluate` |
|  | Its nightly screen (`zscore-signal`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | The bars projected onto daily ones (W/D, M/D) on Optimize, Screen, the saved screen and Evaluate; pairs and the names as one basket on Optimize and Evaluate (the page's Screen takes single names) | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
| **Momentum** `/momentum` | Optimize | ✅ `research_optimize` |
|  | Evaluate | ✅ `research_evaluate` |
|  | Screen | ✅ `research_screen` |
|  | Its nightly screen (`momentum-signal`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | The bars projected onto daily ones (W/D, M/D) on Optimize, Screen, the saved screen and Evaluate; pairs and the names as one basket on Optimize and Evaluate (the page's Screen takes single names) | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
|  | A metric as the input series (the momentum read on the metric, what followed on the price) on Optimize, Screen, the saved screen and Evaluate | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
| **Combo** `/combo-optimizer` | Optimize | ✅ `research_optimize` |
|  | Evaluate | ✅ `research_evaluate` |
|  | Its nightly screen (`combo-signal`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | The bars projected onto daily ones (W/D, M/D) on Optimize, Screen, the saved screen and Evaluate; pairs and the names as one basket on Optimize and Evaluate (the page's Screen takes single names) | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
|  | A metric as the input series (every leg read on the metric, what followed on the price) on Optimize, Screen, the saved screen and Evaluate | ✅ `research_optimize`, `research_screen`, `save_research_screen`, `research_evaluate` |
| **Range** `/range-optimizer` | Optimize | ✅ `research_optimize` |
|  | Screen | ✅ `research_screen` |
|  | Its nightly screen (`range-bands`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | Pool, Basket (each name, or combined), Pair and Pair Combo: the names pooled, the basket's index, a pair on its ratio, or the pairs pooled | ✅ `research_optimize` |
|  | A metric or another price series as the Input Series, on a name and a pool of names (its Alert me takes them) | ✅ `research_optimize`, `research_screen`, `save_research_screen` |
|  | Any of its indicators (the Add menu's thirteen kinds, each with the editor's settings and timeframe) in place of the six it opens with, on Optimize, Screen and the saved screen | ✅ `research_optimize`, `research_screen`, `save_research_screen` |
| **PCA** `/pca` | Optimize | ✅ `research_optimize` |
|  | Factors, clusters and each name's residual on any group: names outside the workbook, or more than the page runs itself, through its group run | ✅ `research_optimize` |
|  | A workbook metric's daily changes in place of price returns (the page's Series) | ✅ `research_optimize` |
| **Pair Optimizer** `/pair-optimizer` | Optimize | ✅ `research_optimize` |
| **Pattern Screener** `/pattern-screener` | Screen | ✅ `research_screen` |
|  | Its nightly screen (`pattern-screener`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | Save a template on its Templates bar, or delete one | ✅ `save_page_template`, `delete_saved` |
| **Levels and Trendlines** `/levels` | Evaluate | ✅ `research_screen` |
|  | Screen | ✅ `research_screen` |
|  | Its nightly screen (`levels-breakouts`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | Save a template on its Templates bar, or delete one | ✅ `save_page_template`, `delete_saved` |
| **Fractal Trendline backtest** `/auto-trendline-backtest` | Optimize | ✅ `research_optimize` |
|  | Evaluate | ✅ `research_optimize` |
|  | Screen | ✅ `research_screen` |
|  | Its nightly screen (`auto-trendline`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
| **Fibonacci** `/fib-analysis` | Evaluate | ✅ `research_evaluate` |
|  | Screen | ✅ `research_screen` |
|  | Its nightly screen (`fib-levels`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | Save a template on its Templates bar, or delete one | ✅ `save_page_template`, `delete_saved` |
| **Gap Analysis** `/gap-analysis` `/gap-fill` | Evaluate | ✅ `research_evaluate` |
|  | Screen | ✅ `research_screen` |
|  | Its nightly screen (`gap-fill`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | Save a template on Open gaps' Templates bar (/gap-fill), or delete one | ✅ `save_page_template`, `delete_saved` |
| **Universal Hit-Rate** `/universal-screener` | Evaluate | ✅ `research_evaluate` |
|  | Screen | ✅ `research_screen` |
|  | Its nightly screen (`universal-screener`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | Live signal rank | ✅ `run_page`, `page_runs` |
|  | Save a screen (its Saved screens: the settings and names, applied in one click), or delete one | ✅ `save_universal_screen`, `delete_saved` |
| **Stock Screener** `/screener` | Screen | ✅ `research_screen` |
|  | Its nightly screen (`stock-screener`) | ✅ run a saved one: `run_screen`; save one: `save_research_screen` |
|  | Save a screener preset, or delete one | ✅ `save_screener_preset`, `delete_saved` |
|  | Save a template on its Templates bar, or delete one | ✅ `save_page_template`, `delete_saved` |

### Setups

| Page | What a person does there | Through the connector |
|---|---|---|
| **Setups Screener** `/setups` `/setups-screener` | Names whose setup today looks like a chosen one | ✅ `run_page`, `page_runs` |
|  | Its nightly screen (`setups-screener`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |
| **Similar Setups** `/similar-setups` | Past moments most like a name's chart now, and what followed | ✅ `run_page`, `page_runs` |
| **MTF Setups** `/mtf-setups` | Names meeting a set of tests on several timeframes | ✅ `run_page`, `page_runs` |
|  | Its nightly screen (`mtf-setups`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |
|  | Save an MTF setup on its Templates bar | ✅ `save_page_template`, `delete_saved` |
|  | Bookmark a name | ✕ off: kept in the browser alone (localStorage), so nothing on the server can read or write it |
| **Analogs** `/analogs` | Past stretches most like a name's now, ranked, and what followed | ✅ `run_page`, `page_runs` |
|  | Its nightly screen (`analogs`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |

### Walls

| Page | What a person does there | Through the connector |
|---|---|---|
| **Walls** `/walls` `/wall/:wallId/overview` `/wall/:wallId/:page` | Make a wall of charts from a list or a basket and save it to open, or delete one | ✅ `save_wall`, `delete_saved` |
|  | A pairs wall: every A/B pair of a set of names, or of a basket's members | ✅ `save_wall` |
|  | A group wall: a classification group (levels, countries, exchanges, the largest N, names typed in), live | ✅ `save_wall` |
|  | A wall's settings changed: its name, series, + close, axis sync, crosshair, layout, tiles a page, sort, a tile's own series | ✅ `edit_wall` |
|  | A group's pairs wall: every A/B pair of a group's largest names, as its editor picks them | ✅ `save_wall` |
|  | A tile's own settings cleared (the tile overrides row's ×) | ✅ `edit_wall` |
|  | A wall's tiles arranged by hand (the Arrange grid's drags), or back to automatic | ✅ `arrange_wall` |
|  | A wall's tiles given indicators of their own, or every tile (the Indicators panel's apply to all) | ✅ `set_wall_indicators` |
|  | Scan a wall's names for a condition | ✅ `run_page`, `page_runs` |
|  | Its nightly screen (`wall-scan`) | ✅ run a saved one: `run_screen`; save one: `save_page_screen`, `page_screen` |
|  | Arrange windows, sync tiles, pick a bar | view only |

### Data

| Page | What a person does there | Through the connector |
|---|---|---|
| **Data explorer and Data Management** `/data` | How fresh and how whole the data is | ✅ `data_health` |
|  | Any stored series of a name; its fundamentals | ✅ `metric_history`, `list_metrics`, `fundamentals` |
|  | Price sources, the copy of the store, uploads' status | ✅ `data_health`, `api_get` |
|  | Uploads, wipes, deleting or renaming a ticker, the data-mode switch | ✕ off: ways to break the data |
|  | The price-source and workbook-price decisions, the price update, the concept mapping | ✕ off: data set-up, decided on the page |
| **Old addresses** `/alerts` | Redirects to Stock Alerts › Nightly Screens | view only |

### The alert section

| Page | What a person does there | Through the connector |
|---|---|---|
| **Dashboard** `/stock-alerts` | Which alerts fired, when and how often | ✅ `alert_history`, `list_alerts` |
|  | Today's signals on the dashboard | ✅ `signal_performance` |
| **Alerts** `/stock-alerts/alerts` `/stock-alerts/alerts/:id/edit` `/stock-alerts/alerts/history` `/stock-alerts/alerts/health` | Find alerts by name, list, condition or state | ✅ `list_alerts` |
|  | Change, pause, resume or delete alerts | ✅ `edit_alert`, `pause_alerts`, `delete_alerts` |
|  | Pause every alert a filter matches in one press | – the page has no such press: it pauses one alert at a time, and pause_alerts takes 50 ids a call from list_alerts' filters |
| **Add Alert** `/stock-alerts/alerts/add` | Create alerts: any condition, a ratio, timeframe groups, a valuation | ✅ `create_alerts`, `list_indicators` |
|  | How did this do before? | ✅ `condition_history` |
|  | Indicator Response's past legs | ✅ `condition_history` |
|  | Save a Pullback in trend setup by name, or delete one (its builder, here and on the Scanner) | ✅ `save_pullback_setup`, `delete_saved` |
| **Nightly Screens** `/stock-alerts/alerts/screens` | What the screens found, night by night | ✅ `nightly_hits`, `list_nightly_scans` |
|  | Run one now and read everything that passes | ✅ `run_screen` |
|  | Save, pause or delete a nightly scan alert; run them all now | ✅ `save_nightly_scan`, `set_nightly_scan`, `delete_nightly_scan`, `run_now` |
|  | Mark a night's finds read | ✅ `mark_nightly_read` |
| **Alert Monitoring** `/stock-alerts/alerts/audit` | Whether the checker ran, and what it couldn't read | ✅ `alert_monitoring` |
|  | Clear the audit data | ✕ off: deletes the record |
| **Signal Performance** `/stock-alerts/alerts/performance` | Each signal's record and verdict | ✅ `signal_performance` |
|  | Which way a signal is read | ✅ `set_signal_read` |
|  | The names behind a signal; each name's last signals | ✅ `signal_performance` |
| **Delete Alerts** `/stock-alerts/alerts/delete` | Delete alerts by id, never unless asked | ✅ `delete_alerts` |
| **Lists** `/stock-alerts/lists` `/stock-alerts/portfolios` | Every saved list and the Book's three, with their alert symbols | ✅ `saved_lists` |
|  | Change members and pairs; make or delete a list | ✅ `edit_list`, `save_list`, `delete_list` |
|  | Lists that look the same: merge, or keep both | ✅ `merge_lists` |
|  | A list's Discord switch and webhook | ✕ off: turning it on sends messages; the webhook is a secret |
| **Inbox** `/stock-alerts/inbox` | The inbox | ✅ `alert_inbox` |
|  | Mark read, star | ✅ `mark_inbox` |
| **In-App Channels** `/stock-alerts/inbox/channels` | Read the channels and their rules | ✅ `alert_inbox` |
|  | Make a channel, change which alerts go to it | ✅ `edit_inbox_channel`, `route_inbox` |
|  | Test notification; import from Discord | ✕ off: sends a message; reads Discord's set-up |
| **Discord Channels** `/stock-alerts/discord` | Channels, webhooks, test sends, the on/off switches | ✕ off: secrets, and a way to message people |
| **Custom Channels** `/stock-alerts/discord/custom` | Custom channels | ✕ off: secrets, and a way to message people |
| **Ticker Channels** `/stock-alerts/discord/tickers` | Ticker channels | ✕ off: secrets, and a way to message people |
| **Indicator Library** `/stock-alerts/indicators` | Every indicator the engine has, with its settings | ✅ `list_indicators` |
| **Scanner** `/stock-alerts/scanner` | A condition over a list, a basket or a whole universe; pairs too | ✅ `screen`, `pair_readings`, `start_job` |
|  | Alerts from a scan; a nightly scan alert | ✅ `create_alerts`, `save_nightly_scan` |
|  | Save a Scanner template, or delete one you saved | ✅ `save_scan_setup`, `delete_saved` |
|  | Save a preset with its list and filters, or delete one | ✅ `save_scanner_preset`, `delete_saved` |
|  | A scan's own view on Charts, as a link that opens it (the chart icon's view, carried whole in the link) | ✅ `scan_view_link` |
|  | Its nightly screen (`alert-scanner`) | ✅ run a saved one: `run_screen`; save one: `save_nightly_scan` |
| **Breadth** `/stock-alerts/breadth` | Share of each group above its averages, and what followed | ✅ `breadth` |
| **Direction Ranks** `/stock-alerts/direction` | Which way every stock and pair of a group points | ✅ `direction_ranks` |
|  | Follow a group; run now | ✅ `run_now` |
| **Price Database** `/stock-alerts/price-database` | A name's stored bars; what the database lists | ✅ `price_bars`, `listings` |
|  | The database's counts and freshness as the page shows them | ✅ `data_health` |
|  | Update prices now | ✕ off: data upkeep, run by the scheduler |
| **Stock** `/stock-alerts/database/stock` | A listing's details | ✅ `listings` |
|  | Delete a ticker | ✕ off: a way to break the data |
| **Scheduler Status** `/stock-alerts/scheduler` | Whether the scheduler is running, and each exchange's schedule | ✅ `alert_monitoring` |
|  | The queue's tasks | ✅ `alert_monitoring` |
|  | Start, stop, run an exchange's job | ✕ off: runs the alert checker, which messages people |
| **Exchange Hours** `/stock-alerts/exchange-hours` | Each exchange's hours | ✅ `listings`, `alert_monitoring` |

### Routes and actions without a tool yet

Every route and action is in the file with its line; these are the ones a step still has to reach.

Routes:


Actions:


Off, by reason: Discord: a secret, or a way to message people (34); a way to break the data (26); data upkeep, run
on its schedule or from Data Management (5); a scheduled job no page starts: the connector starts no job a person
can't (5); a phone's own sign-up for notifications (5); starts or stops the alert checker, which messages people
(4); the connector's own grants (2); the price-source switch (1); replaces every override in one press (1); clears
every override (1); the data-mode switch (1); clears every hidden name in one press (1); data set-up: which
reported line is which concept (1); ran once on 2026-12-25; nothing is left to import (1); the workbook-price
decisions (1); a workspace is every page's state in the browser's tab, which the server never sees: the Workspaces
menu saves it, and opening one reloads the app there (1); deletes the record (1); reads Discord's set-up (1); sends
a message (1); data upkeep, run by the scheduler (1).
