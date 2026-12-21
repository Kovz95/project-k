# The last indicator gaps: five that differ, twelve that can't be alerted on, two price sources

Status: 2026-12-21, done: every step is live (§8). Of the twelve tools no alert could read, nine are `same`, read on
every bar as known then; HMM Regimes, S/R Levels and Chart Patterns stay `never`, each naming what looks ahead and
the honest readings to use instead (step 7, PR #142). Step 4 is live: part 1 (Fractal Trendlines, PR #132) and part 2
(Heikin-Ashi and Fibonacci, PR #133). Step 5 is live: CUSUM (PR #134), Bases (PR #135), HARSI MTF's deciles with each
bar's date in the browser's engine (PR #136) and Major Levels (PR #137). Step 6 is live: Kalman Trend (PR #140) and
Trendlines v2 (PR #141). Step 1 (gap 3) is live (PR #55, §8); step 2 (gap 5, measure) is live (PR #58, §8), with Australia's dates, Anzac Day, Chile's stand-ins and the alert database's split histories fixed, and Mexico's and Argentina's closes left as they are. Step 3 is replaced by `one-price-source-plan.md` (2026-12-17: FMP for every bar, full history, the same start everywhere); steps 4–7 follow it, on the one store. It follows `indicator-set-parity-plan.md`, whose nine steps are live.
That plan's list (`shared/indicatorCatalog.json`) still has three kinds of gap:
- 5 `differs` entries (gap 3);
- 12 `never` entries (gap 4);
- the bars themselves (gap 5). The list's fixtures prove two formulas agree on the same bars, which says nothing
  about whether Charts and the alert engine read the same bars.

## 1. Goal

1. **Gap 3, the five that differ.** Each becomes `same`:
   - Open in Charts draws an engine expression with the engine's numbers.
   - Charts' own line can be written as an alert condition.
   - The parity fixture proves both, as it does for the other 64.
2. **Gap 4, the twelve that can't be alerted on.** Each one either:
   - gets a reading you can alert on that is honest (bar t uses bars up to t only) and gives the same numbers on
     both sides; or
   - stays `never`, with a reason a test can check and the honest reading to use instead.

   Where Charts' own drawing uses later bars, Charts says so.
3. **Gap 5, two price sources.** When you compare a chart with an alert or a scan, both read the same bars. Where
   the two sources disagree by more than rounding, you can see where and why, and real data errors get fixed.

## 2. Where things stand (read from the code, 2026-12-16)

### 2.1 The five that differ

| Indicator | Alert engine | Charts | Whose rule is the standard | Charts' version also feeds |
|---|---|---|---|---|
| TD REI | DeMark's range-expansion filter: a bar counts only when its range overlaps the one 5–6 bars back, so a steady trend reads 0 | No filter. Its code says this was on purpose: the filter "zeros the read during clean trends" | The engine's (DeMark) | Analogs' measures, the Universal Screener's signals |
| TD Sequential countdown | The 13th bar also needs its low (buy) at or below countdown bar 8's close; until then it stays at 12 | Counts 13 on the next qualifying bar | The engine's (DeMark) | The Universal Screener's signals. Setups and perfection already agree. |
| TDST | Each setup bar's own high and low | The true high and low (the prior close counts) | Charts' (DeMark defines TDST on the true range) | Charts only |
| Distance from MA (%) | Unsigned: \|price − MA\| ÷ MA. An alert like "within 2% of the 50-day" relies on this | Signed | Neither | Analogs, the Range Optimizer, the Universal Screener's hand-off |
| Historical Volatility | × √`annual`, which is 252 unless the condition says otherwise | × √(bars per year from the bars' spacing: 252, 52 or 12) | Charts' on weekly and monthly bars | Analogs' measures |

Historical Volatility agrees on daily and hourly bars (both use 252). On weekly bars the engine reads 2.2× Charts'
line (√(252/52)).

How many live alerts use each of the five is not yet counted. Step 1 counts them on prod.

### 2.2 The twelve that can't be alerted on

Surveyed from the code. "Looks ahead" means a bar's value depends on later bars. "Remembers its start" means the
value changes if the series starts later, so two sides agree only if they start on the same bar.

| Charts tool | Looks ahead? | Remembers its start? | An honest per-bar reading | The engine today |
|---|---|---|---|---|
| **Heikin-Ashi** | No | Hardly (the error halves each bar) | Candle green, colour flip, streak length | Builds an HA close for `harsi_charts_*` from real highs and lows. Charts builds HA from closes only (open = previous close). No colour. |
| **Fibonacci Levels** | No: the 252-bar high and low. The drawing spans the whole chart. | No | Retracement depth (%), nearest ratio, crossing a ratio | `donchian_*(252)` gives the swing ends, but not which came last, so not the swing's direction |
| **Fractal Trendlines** | No: a pivot counts once its n bars to the right have printed (`computeFractalCrosses` already replays this). The drawing starts each line at its older pivot. | No | Break up/down, the line's value, distance to it | **Already in the engine** as `auto_trendline_*`, the same method. Differences: default length 8 vs Charts' 10; the engine's cross compares with the previous bar's line, which can be the old line on the bar a new one appears; weekly bars are bucketed differently. This is really a `differs`, not a `never`. |
| **Trendlines v2** | No: pivots are confirmed 20 bars later, and a break is a close through the line drawn as of the previous bar. The drawing back-fills each line from its older pivot. | Weakly (needs the last three pivots in the load) | Break up/down at t, nearest live line's value, distance to it | Nothing |
| **Major Levels** | No: built as-of ("everything at bar m uses bars ≤ m only"). `majorLevelsAt` already gives distance in % and ATRs; Level Proximity Rank uses it. | Yes: record high and low since bar 0, five years of turns | % and ATRs to the nearest support and resistance | Nothing |
| **Bases** | Its events are causal (`baseTimeline`, `openBasesAt`). The drawn box can widen after a failed break that later bars decide. | Yes: 500-bar volatility, a start search up to 1,500 bars back | In a base, bars in it, % to top and bottom, break at t | Nothing |
| **HARSI MTF Deciles** | No | Own-history deciles: yes (expanding window, 252 bars of burn-in). Fixed bands: no. | Own-history decile at t (fixed bands are already `harsi_charts_rsi`) | Fixed bands only. Also: on a Friday the engine's `_weekly` sees the week ending that day, but Charts' default (completed weeks) shows the previous week. |
| **Change Points (CUSUM)** | No | Strongly: the sums reset at each alarm, so two runs line up only after a shared alarm | Alarm at t (which of the four), the running sums, bars since the last alarm | Nothing |
| **Kalman Trend** | **Yes**: the noise level is the variance of every return in the loaded series. It sets the bands and both process noises. | Yes (recursive from bar 0) | % from trend, close beyond a band, slope sign | `kalman` is a different filter (fixed gains, no noise estimate) |
| **HMM Regimes** | **Yes**, four ways: the model is fitted on the whole window; each bar's state uses the backward pass (later returns); states are named by sorting the fitted means; and the minimum-run smoothing depends on how long a run lasts | Yes | The forward-only probability, from a model fitted on bars up to t | Nothing |
| **S/R Levels** | **Yes**: a level is a cluster of every pivot in the window, so a later pivot can merge clusters and move a level. Its three touches can include future ones. Bounce and hold read five bars ahead. Recency is measured against today. Key mode filters by the last close. | Yes (the window decides everything) | % to the nearest level as known at t: a full re-run per bar (O(n²)), and the chained clustering can't be made incremental | `pivot_sr*` is similar in spirit but different (greedy clustering, levels from the whole load, signal codes on recent bars only) |
| **Chart Patterns** | **Yes**: the typical bar move behind flag poles is the median over the whole series; a later, more confident pattern deletes an earlier overlapping one; triangle, wedge and rectangle windows always end at the last bar; the trigger reads later closes | Yes | "Pattern X triggered at t", found from bars up to t: a re-run per bar on a trailing window | Nothing (684 lines to port) |

So the twelve fall into three groups:
- **8 are honest already** and only need a reading and an engine port: Heikin-Ashi, Fibonacci, Fractal Trendlines,
  Trendlines v2, Major Levels, Bases, HARSI MTF, CUSUM. Four of them remember their start (Major Levels, Bases, HARSI
  MTF's own-history deciles, CUSUM), so they need the engine to load all the history it holds, and they match Charts
  only when Charts reads the same bars (gap 5).
- **2 look ahead, but the fix is contained**: Kalman (one estimate to make trailing) and HMM (a forward-only refit;
  large, and the shading would look quite different).
- **2 look ahead by design**: S/R Levels and Chart Patterns. Honest versions mean a full re-run per bar and, for
  patterns, a 684-line port. Major Levels is already the honest "distance to a level" reading.

### 2.3 The two price sources

| | Alert engine | Charts |
|---|---|---|
| Daily | The alert database: FMP's plain bars (not dividend-adjusted), from 2021-03-01 for every name. A bar is stored only once it's final; weekend copies are dropped. | A workbook name (the REIT universe): the workbook's prices, then, after its last day, Yahoo bars × k (k = workbook ÷ Yahoo close, which must hold steady), then the alert database. Any other name: Yahoo's raw daily bars, from listing. |
| Weekly / monthly | Their own stored bars, built Monday to Sunday and stamped Friday | Resampled from its daily bars |
| Hourly | Stored only for names an alert reads hourly; the forming candle is dropped | FMP's hourly endpoint direct (`server/intradayPrices.ts`, Yahoo without a key), its own cache |
| Volume | Yes | Yahoo names yes; workbook names no (gap 1) |
| History an alert or scan reads | About a year (400 days for a scan), more when `expr.RequiredHistoryBars` asks | Everything loaded |

What already reads the engine's bars is the scan view (`GetIndicatorSeries` with `full_history`). The Alert indicator
and Open in Charts run the engine's formula on **Charts'** bars, so an alert's reading and Charts' can still differ.
Nobody has measured by how much (the one case seen: 0.28 vs 0.2765). The likely causes:
- vendors disagreeing on a close, most likely outside the US;
- the scaled Yahoo tail on workbook names;
- different week bucketing;
- indicators that remember their start (OBV, A/D, CUSUM…) read over a year in an alert and over everything on Charts;
- a wrong listing, a pence/pound mix-up or an unadjusted split in one store.

## 3. Design

### 3.1 Gap 3: both forms on both sides

The plan suggests no winner. Picking one changes either when live alerts fire, or what Charts and the research pages
built on its functions have shown. Instead each side learns the other's form, as a setting whose default is today's:

| Indicator | The engine gains (a keyword; default = today) | Charts gains (a setting; default = today) |
|---|---|---|
| TD REI | `filter='off'` (default `'demark'`): no range-expansion filter | Range filter: Off (default) / DeMark's |
| TD Sequential countdown | `deferral='off'` (default `'bar8'`): 13 on the next qualifying bar | 13th bar: Next qualifying bar (default) / Needs bar 8 |
| TDST | `hl='true_range'` (default `'bar'`): true highs and lows | Setup bars': True high / low (default) / Own |
| Distance from MA | `sign='signed'` (default `'abs'`) | Distance: Signed (default) / Absolute |
| Historical Volatility | (has `annual` already) | Bars per year (0, the default, = by the bars' spacing) |

The keywords take words, not true/false: the expression parser reads a bare `true` or `false` as a boolean.
`paramChoice` (`indicator/registry.go`) refuses any value but the listed ones, naming the keyword.

Each entry's `draw` maps keyword ↔ setting, as `fixed` and `require` already do for other entries:
- Open in Charts on `td_rei(5)` draws REI with the filter on.
- Charts' default REI line is `td_rei(5, filter='off')` in Add Alert.
- Add Alert's settings for these five gain the new keyword, so you can pick Charts' form there too.

New parity cases cover every form, and all five become `same`.

Nothing that exists today changes. No live alert fires differently, and no saved chart or research result moves.

### 3.2 Gap 4: honest readings, ported in batches

The same rules as step 8 of the parity plan:
- a Go port with Charts' numbers;
- parity cases from Charts' own code;
- an Add Alert condition;
- the entry turns `same`.

On top of that:
- **Readings, not drawings.** Each tool gets per-bar outputs computed as known at bar t (§2.2's column). The drawings
  stay as they are. Where a drawing back-fills (a trendline drawn from its older pivot, a base box widened by a later
  failed break), the indicator's tooltip says so, and the readings never do it.
- **Start-dependent tools load everything.** Major Levels, Bases, HARSI MTF (own-history deciles) and CUSUM go into
  `expr.RequiredHistoryBars` with "all", as `trend_template` and `frac_diff` did. Their entries are marked
  `startDependent`.
  - *Rebased on the one store (2026-12-20, `one-price-source-plan.md` step 8 part 4).* Both sides now read the same bars
    from the same first bar. The alert database holds each name from its first FMP bar (2003 at the earliest). Charts
    draws every name on those bars over its whole history (`/api/chart-bars`).
  - So these tools need no "alert prices" switch, and no note about a shorter history. Open in Charts and the hand-off
    open them on Charts' own bars.
- **Fractal Trendlines first.** The engine already has it, so this is a `differs`-to-`same` job: settle the cross
  rule (the current line, Charts' way, unless the live alert count says otherwise), use one week bucketing, and map
  the length.
- **Kalman** gets a trailing noise estimate on both sides. Charts' line moves a little, and it stops using later bars.
- **HMM, S/R Levels and Chart Patterns** stay `never` by default (choice K). Their reasons are rewritten to name what
  looks ahead and which honest reading to use instead (Major Levels for S/R).

### 3.3 Gap 5: measure, fix, then "Alert prices" on Charts

1. **Measure.** A "Price sources" check compares Charts' daily bars with the alert database's for every name both
   hold, over their shared days. Per name it reports:
   - the shared days, and the days whose closes differ by more than 0.1% and 1%;
   - the largest difference;
   - the days missing on each side;
   - flags for a split or unit mismatch.

   The report lives behind the login, in Data Management next to Series Health. CI prints counts only, because the
   repo is public.
2. **Fix what's wrong.** A name whose sources disagree for long stretches is a data error in one store: a wrong
   listing, pence vs pounds, or a missed split. Fix it where it's wrong:
   - viz: renames, exclusions, overrides;
   - the alert database: a reviewed migration, as 017–021 were.
3. **Alert prices on Charts.** A price-source choice per chart: Charts' prices (today), or the alert database's.
   - With alert prices, a pane loads the database's own bars for its timeframe, as stored: daily, weekly, monthly, and
     hourly where held, back to 2021-03, with volume. Every indicator computes on them: Charts' own and the Alert
     indicator.
   - Every hand-off from the alert side opens with alert prices: `<ChartLink>` (Open in Charts on the Alerts table,
     Inbox cards, the dashboard's recent triggers, Signal Performance, Direction Ranks, Breadth) and the scan view's
     own link. So the chart shows the alert's own numbers.
   - A chip on the chart names the prices and their first day.
   - A chart opened any other way keeps Charts' prices.
   - In this mode, volume indicators work for every alert name (most of gap 1).
   - The seam to use is the one baskets use: a ticker key (`AAPL@alert`) that the data layer resolves from a new
     server route over `PriceService.LoadPriceData`. Every page that takes a ticker can then take it.
4. **"As the alert read it."** Even on the same bars, an alert reads about a year and a chart reads everything, so
   start-dependent lines differ in level. Charts doesn't try to fix this. On an alert's chart, a link opens the scan
   view, which already reads each bar on the alert's own window (`ConditionTrace`).

## 4. Choices

| | Question | Options | Recommendation |
|---|---|---|---|
| **H** | Gap 3, the five that differ | **H1** both forms on both sides, defaults unchanged (§3.1) · **H2** the standard rule wins per row and the other side changes: Charts, Analogs and the Universal Screener move for REI and the countdown; live TDST alerts move · **H3** Charts follows the engine everywhere | **H1.** Nothing you've seen or set up moves, and every form becomes alertable and chartable. H2 is tidier but moves past research results or live alerts for no new capability. |
| **K** | Gap 4, the tools that look ahead | **K1** Kalman made honest on both sides; HMM, S/R and Patterns stay `never` with better reasons · **K2** K1, plus a causal HMM (Charts gains a "known at the time" mode, and today's shading stays, labelled "hindsight") · **K3** K2, plus as-of S/R and Patterns (a re-run per bar on a trailing window; the largest ports) | **K1.** The level study (`scripts/level-hold-study.ts`) found no level definition holds price better than a random line, so an as-of S/R port buys little, and Major Levels is already the honest "distance to a level". HMM and Patterns are large ports for readings no one has asked to alert on. Revisit them if you want them. |
| **G** | Gap 5, prices | **G1** measure and fix data errors only · **G2** G1, plus "Alert prices" on Charts, used by every hand-off (§3.3) · **G3** G2, plus every non-workbook name on Charts always reads the alert database from 2021-03 (Yahoo before) | **G2.** G1 explains differences without removing them. G3 makes most names match with no switch, but it moves every research result for those names and adds a Yahoo/FMP seam at 2021-03. Your REIT research keeps the workbook either way. |
| **O** | Order | **O1** gap 3, then gap 5, then gap 4 · **O2** gap 4 first | **O1.** Gap 3 is small and stands alone. Gap 4's start-dependent tools can only be checked against Charts once alert prices exist. |

## 5. Build steps (with the recommendations: H1, K1, G2, O1)

*Steps 4–7 on the one store (2026-12-20).* Since `one-price-source-plan.md` there is one price source: the alert
database's bars, which Charts, research and the alerts all read (Charts from each name's first bar, research from
2009-12-31). So:
- step 3's "alert prices" is gone (replaced);
- steps 4–7 port each tool against the bars both sides already share;
- `what=onesource` checks every `same` entry's last-bar reading on prod.

Every step follows the usual pattern:
- an engine change first counts the live alerts it touches;
- the local gate, the PR's checks, and a prod probe before merging, showing only expected fails with stores unchanged;
- after deploying, a prod probe and the checker.

1. **Gap 3** (one PR, engine and Charts).
   - Count the live alerts using `td_rei`, `td_countdown`, `tdst_*`, `ma_distance_pct` and `hist_vol` (expected
     effect: none, since the defaults stay).
   - Add the five keywords (engine), the five settings (Charts) and the `draw` mappings.
   - Add the new keywords as Add Alert settings, with `ui_conditions.json` rewritten.
   - Add parity cases for each form. The five become `same`, and the "differs from alerts" tag disappears from Charts'
     panel.
   - Tests: `indicator-catalog`, `indicator-parity`, `condition-indicators`, the Go parity, catalog-draw and
     ui-conditions tests.
   - Prod probe: Open in Charts on each of the five draws the engine's numbers on the pane's bars (via
     `ComputeSeries`). The Add Alert builder writes each new keyword.
2. **Gap 5, measure** (viz only).
   - The Price sources report: a server job over `fetchAlertBars` and Charts' own loader, cached and refreshed
     nightly, with a panel in Data Management.
   - Read it on prod and fix any data errors it finds: each fix is its own reviewed change.
3. **Gap 5, Alert prices** (viz only). *Replaced on 2026-12-17 by `one-price-source-plan.md`: every bar comes from the alert database, so there is no second source to switch to.*
   - The `@alert` ticker key and its server route (`LoadPriceData`, daily, weekly, monthly and hourly), and the
     per-chart price-source switch and chip.
   - Every alert hand-off opens on alert prices.
   - The alert-chart link to the scan view.
   - Prod probe: for a scanned name, the chart's value of a `same` indicator on its last bar equals the scan's to the
     printed decimal.
4. **Gap 4, batch 1: what the engine nearly has.**
   - Fractal Trendlines (`differs` to `same`), Heikin-Ashi colour, flip and streak (Charts' close-only form), and
     Fibonacci retracement depth and nearest ratio (with the swing's direction).
5. **Gap 4, batch 2: start-dependent.**
   - Major Levels' distances, Bases' readings, HARSI MTF's own-history decile and CUSUM's alarms.
   - Each goes into `RequiredHistoryBars` as "all" and is marked `startDependent`.
   - Fixtures are built on a series read from its first bar, as both sides now read it.
   - Prod probe: on Charts' own bars, which are the store's, Charts' last-bar reading equals the alert's.
     `what=onesource` (one price source step 8 part 4) reads every `same` entry, so each new port joins it there.
6. **Gap 4, batch 3: Trendlines v2 and Kalman.**
   - Trendlines v2's break and distance readings.
   - Kalman's trailing noise estimate on both sides, then its port.
7. **The list's leftovers.**
   - HMM, S/R Levels and Chart Patterns keep `never`, with the rewritten reasons.
   - A test fails if any `never` entry lacks the honest reading to use instead, or a reason naming what looks ahead.
   - CLAUDE.md and this doc's "as built".

Rough size:
- step 1: a day;
- steps 2–3: two to three days;
- step 4: a day;
- step 5: two days (Major Levels and Bases are the big ports);
- step 6: a day.

## 6. How each step is checked

- **Formulas.** The parity fixtures, both ways, for every new form and port. Mutation checks (break one side, see the
  test fail) for each new guard.
- **Bars.** The Price sources report, before and after any data fix. For Alert prices, the probe's last-bar
  comparison with a scan on prod.
- **Nothing moved.** For gap 3, a fixture case per indicator running today's default call, whose numbers must not
  change. On prod, the live-alert count and the store diffs before and after each deploy.
- **Pages.** `verify-stock-alerts.mjs` (the checker) after each deploy. Nothing is tested by triggering alerts
  locally: the local worker posts to real Discord.

## 7. Out of scope

- Gap 1's remaining part: volume on Charts' own prices for workbook names. The workbook carries none, and Alert
  prices covers the alert names. *Done by the one store (2026-12-20). A workbook name rebuilt on the store's bars takes
  the store's volume (one price source step 8 part 4). A name held on the workbook's prices keeps the workbook's.*
- Gap 2: the 38 engine-only indicators as named Charts items (A3's optional second half).
- Deepening the alert database before 2021-03. FMP has history to 2004, but backfilling it is its own decision: it
  changes Breadth, Signal Performance and every scan's history. *Done since: `one-price-source-plan.md` step 2
  backfilled every name to 2003 (2026-12-17).*
- A "Create alert from this indicator" button on Charts' panes. Today Charts' Create alert fills in only the symbol.
  It would be the natural next step after gap 3.

## 8. As built

### Step 1 (gap 3), 2026-12-16: live (PR #55)

- **On prod after the deploy:**
  - On O, Charts' own TD REI, % from MA, Realized Vol and TDST (both lines) are drawn as Open in Charts now hands them
    over. They agree with the Alert indicator's numbers on all 600 bars compared, to 1e-13 or better.
  - Charts' panel shows no "differs from alerts" tag.
  - Add Alert writes all four new forms, and the blocked save would send them.
  - The engine refuses a word a keyword doesn't know, naming the keyword (`td_rei: filter must be 'demark' or 'off'`).
    Before the deploy it read such a word as the default.
  - Stores were unchanged and there were still 175 alerts.
- **The checker:** 163/167. The four failures are London's zone label: the top bar, and the Scheduler's times, read
  "GMT+0" rather than "GMT". The CI runner's image changed between two runs that day (Chrome 158.0.8127.36 → .88 on
  Linux), and the earlier run passed all 167 on the same code. A local Chrome 158.0.8127.109 still says "GMT".

- **Live alerts:** a read-only prod count found none of the 175 alerts reading `td_rei`, `td_setup`, `td_countdown`,
  `td_perfection`, `tdst_*`, `ma_distance_pct` (or `price_near_ma`) or `hist_vol`, and none writing the new keywords.
- **Defaults unchanged:** every default call on both sides was saved before the change and compared after. Engine:
  `td_rei` at three lengths, setups, perfection, every countdown flavour, TD Combo, TDST, `ma_distance_pct` on four MA
  types, `hist_vol` at three settings. Charts: TD REI, TD Sequential in all eight flag combinations, TDST, % from MA,
  Realized Vol. Both were byte-identical.
- **Engine** (`stockalert/indicator/`):
  - `paramChoice` in `registry.go`;
  - `filter` in `tom_demark.go`;
  - `deferral` and `hl` in `tom_demark_sequential.go` (the aggressive countdown has no bar-8 rule, so it ignores
    `deferral`);
  - `sign` in `basic.go`;
  - tests in `both_forms_test.go`.
- **Charts:**
  - `computeTDREI`'s `filter`, `computeTDSequential`'s `deferral` and `computeTDST`'s `trueHL`
    (`lib/quantIndicators.ts`);
  - `computeMADistance`'s `absolute` (`lib/indicators.ts`);
  - the five settings in `lib/indicatorRegistry.ts`. TD Sequential gets its own list, so TD Combo doesn't show the
    13th-bar choice.
- **A bug found on the way:** Charts' TDST skipped an empty line. With no buy setup yet (weekly AAPL in the fixture),
  the support line was read as the first line, `l0`, the resistance. Its lines are now keyed `l0` and `l1`
  (`OverlayRenderCtx.register` takes a key). The old `differs` status had hidden it.
- **The list:** all five `same`, each with a `draw`:
  - `td_rei` picks `filter`;
  - `td_sequential` gains a `draw`, picking `aggressive` from `flavor` and `deferral` from `deferral`;
  - `tdst` picks `trueHL` from `hl`;
  - `ma_distance` picks `absolute` from `sign`;
  - `hist_vol` maps `annual` to `ppy`.
  No `differs` entry is left, so the "differs from alerts" tag shows nowhere.
- **Draw test:** `catalog_draw_test.go`'s alternative values gained the new words. A keyword that shows only on rougher
  bars (the bar-8 rule needs a countdown at 12; true range needs a gap) is also looked for on a gapped random walk
  (`gappedOHLCV`).
- **Fixtures:** the parity fixture has a case for every form, and its countdown reader takes the hand-off's settings.
  Each new form differs from its default on the fixture's bars, and matches the engine. The bar-8 rule changes only 3
  of 181 standard countdown marks there, and no aggressive one. So `indicator-parity` also checks, on 3,000 random
  bars, that the rule holds the standard countdown only.
- **Add Alert:**
  - TD REI: Range filter;
  - TD Sequential's standard countdowns: 13th bar;
  - TDST: Levels from the setup bars';
  - a new moving-average condition, "Price % From MA (below is negative)":
    `ma_distance_pct(N, ma_type='X', sign='signed')`, a level or a range. A setting on "Price Near MA" wouldn't make
    sense, since near is unsigned.

  Each default writes the string it wrote before. `ui_conditions.json` gained the new condition. Its TD and HV
  conditions now open in Charts as Charts' own indicators, not as Alert indicators.
- **Mutation checks**, each one caught:
  - the list's five mappings each swapped or dropped (the parity test);
  - the engine's `sign` default flipped (the draw test);
  - the engine ignoring `filter`, and Charts ignoring `trueHL` (the parity test);
  - Charts applying the bar-8 rule to the aggressive countdown (`indicator-parity`'s new test);
  - a draw naming a setting Charts lacks (`indicator-catalog`).

### Step 2 (gap 5, measure), 2026-12-16: live (PR #58)

**The first run on prod** (2026-12-16, FactSet data, `verify-prod what=prices action=run`):
- **Coverage.** 10,040 names in 616 s; 9,006 compared (71 workbook, 8,935 Yahoo). 691 had no Yahoo bars cached, and
  343 had no bars in the alert database.
- **Overall.**
  - 5,600 agree: no shared day over 1%, no flag, no day missing on Charts.
  - 2,557 have a day over 1%, 2,246 have days missing on Charts, and 378 are flagged: 369 level changes, 46 scale,
    10 where one side stops, 1 units.
- **Workbook names agree.** The price extension's 142 shared days have none over 1%; 2.1% of all their shared days do.
- **US names mostly agree:** 1.5% of shared days are over 1%, and 2% of names differ on the newest day.
- **Where many days differ** (share of shared days over 1%): Australia 26.5%, Brazil 26.4%, India NSE 19.9%,
  Lisbon 13.8%, Argentina 11.7%, Chile 8.8%, Madrid 7.9%, Taiwan 6.9%, Istanbul 6.8%.
  - Only Australia looks like bars under the wrong date: in 19% of its neighbouring days that differ, the alert close
    is Charts' close from the day before. No other exchange shows this (under 1.5%).
  - Australia also has 39,356 alert-database days that Charts' axis has and Charts left empty, three quarters of all
    such days.
- **The newest day differs by more than 0.1%** on Chile (96% of names), Argentina (91%), Mexico (55%), Ireland (25%) and
  Hong Kong (13%). Either the alert database's bar for those markets isn't the final close, or Yahoo's isn't.
- **Level changes.** 128 in Tokyo, 70 US, 21 Istanbul, 16 KOSDAQ and the rest spread out. These are likely splits one
  side never adjusted; which side has to be checked name by name.
- The check prints counts only (the repo is public). The names are in Data Management › Price sources.

**Australia's dates: fixed** (PR #60, 2026-12-16).
- **The cause.** Yahoo stamps a daily bar with its session's open, and the store took that instant's day in UTC. Sydney's
  10:00 open is 23:00 UTC the day before from October to April, so every summer bar sat a day early. A Monday became a
  Sunday that Charts' axis dropped, and Friday was left empty. Auckland's open is always the day before in UTC; the
  report has no Auckland names, but their files are repaired the same way.
- **The fix** (`server/yahooPrices.ts`):
  - `chartBarsOf` dates each bar in `meta.exchangeTimezoneName`.
  - Files carry `exchangeDays`.
  - An unmarked file on an exchange where UTC days could differ is downloaded again whole on its next refresh, and
    nothing of it is kept.
  - `/api/source-health` counts these as `yahooFetches.redated`.
  - Tests: `yahoo-exchange-days`.
- **On prod:** all 281 Sydney files were re-dated the evening of the deploy (282 counted), and the report was run again:

  | Sydney (281 names) | before | after |
  |---|---|---|
  | shared days over 1% | 26.5% | 3.1% |
  | names with a day over 1% | 100% | 22.8% |
  | alert-database days missing on Charts | 39,356 | 275 |
  | days only on Charts | 2,935 | 416 |
  | highs/lows over 1% | 31.8% | 3.3% |

- **What is left on Australia, neither of it about Charts' dates:**
  - **Anzac Day: removed** (PR #62, 2026-12-16). 269 of the 275 missing days were 2025-04-25, when the ASX was closed,
    a bar FMP holds for nearly every Australian ticker.
    - Migration 024 deleted it and rebuilt that week's and April 2025's bars.
    - `calendar.ClosedDayBar` (`stockalert/calendar/closed_days.go`) keeps every daily writer from storing it again.
    - After the next run: Sydney's missing days 275 → 6, names with any issue 97.5% → 23.1%, and names agreeing
      everywhere 5,607 → 5,816.
  - **Price adjustments.** The 8 names with the most days over 1% differ by a level that changes once:
    - two are a 5:1 consolidation one side never adjusted (flagged);
    - two are a 7% and a 10% change in 2024, below the 15% the step flag needs;
    - four are a steady 1.5% before a corporate action.

    These belong with the splits work below, which should also catch steps smaller than 15%.

**Latin America's newest day** (2026-12-16). The report said the newest shared day differs by more than 0.1% on Chile
(96% of names), Argentina (91%) and Mexico (55%). That covered two different things. Read against both sources' live
data on public listings:
- **Chile: Yahoo's stand-ins, fixed** (PR #64).
  - **The cause.** For a session it has no data for, Yahoo's daily history holds a copy of the close before: volume 0,
    open = high = low = close. Santiago's has one for nearly every session from 2026-07-20 to 2026-10-09, on 2026-10-22,
    and on the newest sessions then (2026-12-14 and 15). Yahoo never fills them in. Charts drew Chilean names flat for
    three months. On every real day, Yahoo and FMP agree to the cent.
  - **The fix** (`server/yahooStandIns.ts`). Before a Yahoo file is written, each stand-in from 2021-03-01 takes the
    alert database's bar for that day. It must be a real bar (volume > 0), and the two sources must agree on the real
    days around it (median gap 0.5% or less, up to 10 days each side).
    - The file lists those days in `fromAlerts`. A later download that brings Yahoo's copy back keeps the filled bar;
      one that brings a real Yahoo bar takes it. The tail merge's overlap check skips filled days.
    - A stand-in is asked about once, and again only within 30 days of the last check.
    - Counted in `/api/source-health` (`yahooFetches.standIns`); the prices check prints them.
    - Colombia's and Lima's Yahoo histories have shorter runs; the report has no names there.
  - **On prod**, every Santiago file was downloaded again:

    | Santiago, 26 names | before | after |
    |---|---|---|
    | Yahoo stand-ins since 2021-03 | 1,514 on 26 names | 11 on 5 (1,503 filled) |
    | newest shared day off by >0.1% | 96.2% of names | 0% |
    | shared days over 1% | 8.8% | 5.4% |
    | names with a day over 1% | 100% | 73.1% |

  - **What is left in Chile** is adjustments, not stand-ins. A few names (7 to 15 a year) sit at a steady ratio to
    the alert database for long stretches: about 0.92 in 2021–2022 and 1.06 in 2023–2024. That looks like corporate
    actions (rights issues) one vendor adjusted for. The steps are under the 15% the level-change flag needs, so they
    go with the splits work.
- **Argentina and Mexico: no stand-ins.** Each vendor publishes its own daily close, and they differ by 0.1–0.9% on
  about three days in four, every day, not only the newest. Neither store has a data error.
  - **Mexico.** Yahoo's daily bar holds the session's last trade (it equals FMP's own last 5-minute bar). The previous
    close both vendors' quotes show is FMP's daily close. So the alert database has the official close, and Charts
    shows the last trade instead.
  - **Argentina.** Each vendor's quote agrees with its own daily close, and neither close is the last trade, so the
    data can't say which is official.
  - Making Charts match means taking these markets' closes from the alert database (a source switch for 53 names, which
    moves their research), or waiting for step 3, which opens every alert hand-off on the alert database's own bars.
    **Decided 2026-12-16: leave both as they are.**

**Level changes** (2026-12-16, PR #66). The report flagged 370. A counts-only probe found which side jumps on the step
day, and whether the newer part then agrees:

- **297 were the alert database's.** Its series jumped where Charts' didn't, and 268 of those agreed with Charts after the
  jump. They were mostly split ratios (2:1, 3:1, 5:1, …), dated 760 to 900+ sessions before today, two thirds of them in 2023.
- **The cause was the alert worker.** When a split back-adjusts FMP's history, its daily job sees the newest stored bars
  disagree. It then downloaded only the last 750 bars again, so every older bar kept the pre-split level. The daily job
  also rebuilt no weekly or monthly bar, which left 2,878 weekly and 956 monthly closes (183 and 138 names) off from
  their own dailies.
- **The fix**, in `stockalert/apps/scheduler/internal/price/history.go`:
  - A disagreeing tail now downloads the whole history from 2021-03-01.
  - It deletes stored days FMP no longer has inside it, unless there are too many, which looks like an incomplete
    download.
  - It rebuilds every weekly and monthly bar.
- **A monthly price history check** in the worker (`history_check.go`) finds and repairs what was stored before:
  - It runs at one FMP request a second, with progress in `app_documents` `price_history_check`.
  - It compares each ticker's first stored bars with FMP's, and its weekly and monthly closes with its dailies.
  - Its status: `server-price-history.yml`, counts only.
- **The first pass** (2026-12-16 22:13 to 01:20 UTC):
  - 10,575 tickers checked: 10,184 at FMP's level, 376 whole histories rewritten, 15 unclear (FMP lacks their first
    bars), 0 failed;
  - 451 stored days FMP no longer has deleted, and 121 kept on the few names where FMP's download looked incomplete;
  - weekly bars rebuilt on 108 names, monthly bars on 198.

  | after the pass (report rerun, then the probe) | before | after |
  |---|---|---|
  | level changes | 370 | 151 |
  | of which the alert database's side | 297 | 83 |
  | steps 760–899 sessions back (the 750-bar mark) | 153 | 16 |
  | Tokyo / US level changes | 128 / 70 | 10 / 21 |
  | names that agree | 5,818 | 6,028 |
  | weekly closes off from their dailies by >1% | 2,878 | 4 |
  | monthly closes off from their dailies by >1% | 956 | 15 |
  | scale / units flags | 46 / 1 | 48 / 2 |

- **What is left is the vendors disagreeing, not a stored-data bug.**
  - The 83 alert-side steps now sit where FMP's own history has them: the check found the stored bars at FMP's level.
  - 54 are Yahoo's, and 13 can't be told apart.
  - Scale and units went up by three: rewritten names whose whole history is now FMP's adjustment, which Yahoo doesn't
    share.
  - The smaller steps in Australia and Chile were part of the same bug where FMP has adjusted for them.

**Still to do in this step:** the 151 level changes and 50 scale/units flags left are FMP and Yahoo adjusting
differently. Each needs a decision on which vendor to trust (or step 3's hand-off on the alert database's own bars).
The 121 kept days could go too, once their names are checked. Each fix is its own reviewed change.

**The check itself:** the first post-deploy run crashed in its browser part. A click hit an element the app had just
replaced, and on prod the app reloads once to apply the saved workspace. Its steps now click inside the page and survive
the reload, and a browser failure is a failed check, never a skipped store comparison. Rerun: 14/14, stores unchanged.


- **The report:** `server/priceCompare/`.
  - `compare.ts` compares one name.
  - `index.ts` runs over every name: workbook names (the mode's `tickers.json`) and every Global Universe row with an
    alert symbol that is still listed.
  - It reads the alert database in batches of 30 symbols back to 2021-03-01 (`loadAlertDaily`, split out of
    `fetchAlertBars`).
  - It waits for the price extension to finish, since that rewrites the ticker files.
  - The report is `price-compare.json` in the mode's folder; a failed run keeps the previous rows and adds `lastError`.
  - It refuses to run when the alert database's listings don't answer (the Global Universe then falls back to its file),
    or when not one name has bars on both sides. Either would have stored an empty report over a good one.
  - Nightly at 09:40 UTC in production (`PRICE_SOURCES_NIGHTLY=1` elsewhere), and 15 minutes after a restart when the
    report is missing or older than 20 hours.
- **Charts' side, as its panes read it:**
  - a workbook name: the ticker file's closes, highs and lows on `dates.json` (the workbook, then the price extension's
    bars);
  - any other name: the Yahoo cache (`readCachedPrices`, up to 14 days old), the axis's days only, and final bars only
    (`finalThrough`).
- **Per name:**
  - the days both could have (the later first day to the earlier last day), and the shared days;
  - shared days over 0.1% and over 1%, the largest gap, the newest shared day's gap, and the median Charts ÷ alerts ratio;
  - days missing on Charts, split into days on its axis (`alertOnly`) and days off it (`offAxis`: a local trading day
    the axis lacks);
  - days only on Charts, and how many of them repeat the close before;
  - highs and lows over 1%;
  - for workbook names, the price extension's days again (`tail`);
  - the flags:
    - `units`: the ratio is within 10% of 100 or 1/100;
    - `scale`: the ratio is steady outside 0.8–1.25;
    - `step`: the ratio moves by 15% or more between two steady 10-day windows; dated to the first day at the new
      level, and named when it is a common split;
    - `stops`: one side's bars end more than 7 days before the other's.
- **Data Management › Price sources** (`PriceSourcesPanel.tsx`): the counts; the names with an issue, filtered by kind,
  source and search; Run now. Click a name for its days, read again from both sides (`GET /api/price-sources/name/:ticker`).
- **CI:** `verify-prod.yml what=prices` (`scripts/price-sources-check.mjs`) prints counts only, by Charts' source and by
  the alert symbol's exchange suffix, because the repo is public. Action `run` compares again first.
- **Tests:** `price-sources`:
  - the comparison: units, scale, a split, a single bad print, missing days on and off the axis, the extension's days,
    one side stopping, highs and lows;
  - reading a ticker file;
  - the job's batches.
  - Mutation checks: six rules broken one at a time, each caught.

### Step 4 part 1 (gap 4, batch 1: Fractal Trendlines), 2026-12-20: live (PR #132)

- **On prod after the deploy** (21:04 UTC):
  - `what=indicators`: `auto_trendlines` 26 cases, 3,878,940 bars compared, 0 differ. All 108 `same` entries agree on
    every moving bar of each series' last 150 apart from the known (Indicator Response), and every difference of
    Charts' functions is a warm-up, E1 or listed.
  - `what=onesource`: Charts' bars equal the alert database's on daily, weekly and monthly (0 OHLC differ), and the
    indicators' last-bar values agree (0 differ).
  - The checker: 167/167, no writes to `/api/kv`.

Charts' Fractal Trendlines tool and the alert engine's `auto_trendline_*` now give the same numbers. The list's
`fractal_lines` entry (`never`) is gone: `builtin:fractalLines` sits in `auto_trendlines` (`same`), named "Fractal
Trendlines" there, after the engine's own Auto Trendline, which the hand-off still opens.
- **Live alerts first.** No alert read any `auto_trendline_*` function (175 alerts, counted on prod; counts only), so
  the engine's cross rule could move to Charts' without changing an alert.
- **The engine** (`stockalert/indicator/auto_trendline.go`) takes Charts' rules:
  - **Cross:** the close changing side of the line as it stands at that bar, read at the bar before and at this one.
    The old rule compared the close with the previous bar's line, which on the bar a new pivot is confirmed was the
    old line: a redrawn line under the close read as a break, and a cross of a line that had just appeared was
    missed. On the tests' random walks the two rules differ on 84 bars of 6,000.
  - **Pivots:** a missing value at the pivot or beside it is no pivot (as in Charts; the old `findPivotHighs` let a
    missing neighbour through). The pivots were already strict on both sides.
  - **The line** is measured from the newer pivot on both sides, the same arithmetic, so the same numbers to the bit
    (Charts' crosses measured from the older one).
- **The length** stays mapped, not changed: Charts' n is the engine's `length` (Charts 10 by default, Add Alert and the
  engine 8). Changing a default would have moved the Auto Trendline on Charts and Add Alert's examples.
- **One week rule:** the tool's weekly and monthly pivots read the one period rule's bars (`shared/periodBars.ts`:
  highest high, lowest low above 0), the store's weeks and months. Its own grouping took a 0 low as the week's low.
- **Proof:**
  - The parity fixture holds 23 new cases from the tool's own code: its line on each bar is the one it draws on a chart
    ending there (`fractalLineSeries`, which `indicator-catalog` holds to `computeFractalTrendlines` on every bar; one
    pass, so `what=indicators` can run it on prod's whole histories), its crosses are `computeFractalCrosses` (the
    Auto-Trendline backtest's), and its line changes are the bars its pivots are confirmed on; at lengths 10 and 3 and
    the engine's default.
    `indicator_parity_test.go` holds the engine to them, on every set (daily, pair, weekly, cent-priced).
  - Go: `TestAutoTrendlineIsChartsFractalTrendlines` (the rule written out the long way, on three random walks) and
    `TestAutoTrendlineMissingValueIsNoPivot`.
  - `indicator-catalog`: the tool's weeks and months are the period rule's.
  - Mutation checks: the old cross rule fails the parity test (`auto_trendline_break_up(length=10)` and two more), and
    the old pivot rule fails the missing-value test.

### Step 4 part 2 (gap 4, batch 1: Heikin-Ashi and Fibonacci), 2026-12-20: live (PR #133)

- **On prod after the deploy** (22:12 UTC):
  - `what=indicators`: `heikin_ashi` 7 cases, 1,044,330 bars compared, and `fib_levels` 6 cases, 895,140 bars, 0
    differ. All 110 `same` entries agree on every moving bar of each series' last 150 apart from the known (Indicator
    Response), and every difference of Charts' functions is a warm-up, E1 or listed.
  - `what=onesource`: every bar and every `same` entry agree.
  - The checker: 167/167, no writes to `/api/kv`. A first run minutes after the deploy timed out waiting for Add Alert's
    prefilled ticker (163/166: its two save checks counted one save short); the rerun passed.

Charts' Heikin-Ashi and Fibonacci Levels are read as numbers by the alert engine, each with Charts' own numbers. Both
list entries go from `never` to `same`, and Add Alert gains a condition for each.
- **Live alerts first:** none of the 175 alerts reads a Heikin-Ashi, Fibonacci or Donchian function (counted on prod;
  counts only). `harsi_flip` (59 alerts) is HARSI's, a different Heikin-Ashi, and is untouched.
- **Heikin-Ashi** (`stockalert/indicator/heikin_ashi.go`) is Charts' HA pane: candles built from the close alone (each
  candle's open is the close before, as `computeHeikinAshi` makes them from a line), smoothed first by Charts' Smooth
  (`smooth` = none, sma, ema or wma, `period` = its Period, 10), with Charts' own SMA, EMA and WMA arithmetic.
  - `ha_color` is the candle's colour: 1 green (close at or above open), -1 red.
  - `ha_flip` is a change of colour, the HA Signals arrows: 1 turned green, -1 turned red, 0 otherwise.
  - `ha_streak` counts candles of one colour in a row, signed.
  - On a frozen price the open trails toward the price and never reaches it, so the candle keeps the last move's
    colour, as Charts draws it: `ha_color` and `ha_streak` are listed as real on a frozen price (`realOnFrozen`, E1),
    and `ha_flip` reads 0 there.
  - A bar without a close has no candle, and the next candle opens on the close before it: Charts builds the candles
    from the close line's points, the values it has. A run of one colour goes on past such a bar.
  - `harsi_charts_*` read another Heikin-Ashi close, from real highs and lows; nothing there changes.
- **Fibonacci** (`stockalert/indicator/fib.go`) is the swing Charts' Fibonacci Levels draws (`computeFibSwing` over
  252 bars), read on the bars up to each one (§3.2: a reading known at bar t):
  - `fib_direction`: 1 when the window's highest high came at or after its lowest low, else -1 (the first of each where
    several tie);
  - `fib_depth`: where the close sits in the swing, as the retracement ratio × 100 measured back from the later end
    (0 at it, 61.8 on the 61.8% level, 100 back at the start; beyond 0 or 100 outside it);
  - `fib_nearest`: the ratio of the level nearest the close (the Fib screener's Nearest, extensions included, the first
    on a tie). A one-price window has no swing, so no reading (E1 holds without a rule).
  - Every function takes `lookback` (252), positional or by keyword.
  - **A fix on both sides:** a missing high or low is skipped wherever it sits in the window. Charts' `computeFibSwing`
    started its search from the window's first bar, so a missing value there blanked the swing for that bar (inside
    the window it was always skipped). Charts' Fibonacci Levels and the Fib screener take the fix too; with no missing
    value, nothing moves.
  - Charts' level arithmetic is one function now, `fibLevelPrices` (`lib/fibAnalysis.ts`), which Charts' Fibonacci
    Levels, `computeFibAnalysis` (the Fib screener) and the parity fixture call, with `nearestFibLevel` for the nearest.
- **The hand-off:** a switch (`flag`) carries settings now. Open in Charts turns on Charts' Heikin-Ashi with the
  alert's smoothing (`flagSetting` in `lib/chartIndicatorHandoff.ts`: "Heikin-Ashi EMA 21"), and Charts' Fibonacci
  Levels for a 252-bar swing (another lookback opens as the engine's line only). The numbers themselves aren't lines
  Charts draws (`draw.lines` "!"), so each also opens as the Alert indicator. The scan view takes the same switches.
  `catalog_draw_test.go` lets a switch carry settings; only `equal` stays refused.
- **Add Alert:** Heikin-Ashi (green, red, turned green, turned red, green or red N in a row; Smooth and its period) and
  Fibonacci (swing up, swing down, the golden zone 50 to 61.8% back, depth against a level, nearest level is; the
  lookback). Signals read green and an up swing as up (`alert/signals.go`); `fib_nearest` has no side.
- **Proof:** 13 parity cases from Charts' own code: `computeHeikinAshi` and `computeHASignals` at four smoothings,
  and `computeFibSwing` with `fibLevelPrices` / `nearestFibLevel` at three lookbacks. `indicator_parity_test.go` holds
  the engine to them on every set. The fixture's bars have no missing value, so Go's `heikin_fib_test.go` holds that
  a bar without a close is as if it weren't there (Heikin-Ashi, three smoothings), and that a missing high or low first
  in the window or inside it is skipped (Fibonacci); `indicator-catalog` holds Charts' swing to the same rule. Both Go
  tests fail on the old rules.

### Step 5 part 1 (gap 4, batch 2: CUSUM), 2026-12-20: live (PR #134)

Charts' Change Points (CUSUM) is read as the alert engine's `cusum_mean` and `cusum_vol` (`stockalert/indicator/cusum.go`),
Charts' numbers to the bit, and the list's `cusum` entry goes from `never` to `same`. It is the first of batch 2's
start-dependent tools, and the one-price-source plan made it simple: the alarms carry every bar since the first, and
both sides now read every name from its first stored bar.
- **The readings:** `cusum_mean` is Charts' μ+ (1) and μ− (-1), `cusum_vol` its σ+ and σ− markers; 0 on a bar the
  CUSUM tests without an alarm (refractory bars included), no reading in its 30-return warm-up or on a bar without a
  close above 0. `k`, `h` and `baseline` are Charts' Drift k, Threshold h and Baseline HL, positional in that order.
- **The whole history:** the start rule is "whole", so `expr.RequiredBars` gives an alert using it every stored bar,
  the bars Charts draws it on.
- **A fix on Charts' side:** it drew nothing on a series under 40 points, so a new listing's first alarms appeared
  only once it had 40, after the fact. The gate is gone: each bar is judged on the bars up to it, on both sides
  (`TestCusumReadsEachBarOnTheBarsUpToIt` cuts the series at seven bars, 39 among them). A chart of 40 points or more
  doesn't change.
- **A frozen price (E1):** once the close hasn't moved for 31 returns (the warm-up's length), `cusum_vol` has no
  reading. Each return is then 0 against a baseline decaying toward none, so its σ− alarms measure nothing; on a price
  frozen from the start they would fire every 30 bars on the 1e-10 floor. Charts, which draws CUSUM in TypeScript,
  still marks them (E1's "the rest still holds a value"). `cusum_mean` reads 0 there, an event that doesn't happen.
- **Add Alert:** Mean Shift Up / Down and Volatility Up / Down, with k, h and the baseline. Signals read a mean shift up
  as up; a volatility shift has no direction. `ui_conditions_test.go` checks the alarms as rare (every bar a full
  window reaches). σ− at the defaults needs about 24 very quiet bars in a row, which none of its three series has, so
  it is excused there with that reason; the parity cases hold σ− to Charts'.
- **Proof:** 8 parity cases from `computeCusumChangePoints` at three settings (the defaults written both ways), with alarms both ways on every set (up to
  29 μ+ and 23 μ− on the cent-priced one). Go: `TestCusumLeavesOutAMissingClose` (a NaN or 0 close is as if the bar
  weren't there) and the cut-series test.
- **On prod after the deploy (22:50 UTC):** `what=indicators` ran the 8 cases on 1,193,520 bars, 0 differ (111 `same`
  entries); `what=onesource` agrees; the checker passed 167/167 with no writes.

### Step 5 part 2 (gap 4, batch 2: Bases), 2026-12-20: live (PR #135)

Charts' Bases is read on each bar as known then, as the alert engine's `base_open`, `base_bars`, `base_top_pct`,
`base_bottom_pct` and `base_break` (`stockalert/indicator/bases.go`), Charts' numbers to the bit. The list's `bases`
entry goes from `never` to `same`.
- **Charts' readings:** `baseReadings` (`lib/bases.ts`) reads the walk's events up to each bar: in a base (confirmed, or
  back inside after a failed break), its bars so far, the close's distance to its top and bottom in % of the close, and
  a break up or down on the bar it happens (one that later fails included). The readings never carry a box a later
  failed break widened, as the drawn box can; the walk itself was already causal (`scripts/test-bases.ts`).
- **A fix on Charts' side:** its rule for a series around zero (more than 2% of the closes not above 0: no bases) read the
  whole series, so a later run of bad closes erased earlier bases. The walk is now apart from the rule
  (`walkBases`): the drawing applies it as of its last bar, as before, and the readings as of each bar.
- **On the bars' own size:** `min_bars` is Charts' shortest base for the chart's bar size (126 daily, 52 weekly, 24
  monthly, 140 hourly). Add Alert asks for it, and Open in Charts sets the daily one. Charts' weekly and monthly boxes on
  a daily chart come from its own resampled closes and aren't these readings. `tightness` and `max_height` are Charts'
  two Max heights, in the same units.
- **The whole history:** the walk carries one base at a time from the first bar, and σ reads 500 bars, so the start
  rule is "whole".
- **A frozen price (E1):** the readings are real there: a base is a box of real closes, and a price frozen inside it
  stays in it. A window of only the frozen price has no height, so it is never a base. `base_break` reads 0.
- **Add Alert:** In a Base, In a Base for at Least N Bars, Close Near Its Top / Bottom (within x% of the close), Breaks
  Out Up / Down. Signals read a break up as up; being in a base has no direction.
- **Proof:** 11 parity cases from `baseReadings` at five settings, with bases on every set of 150 bars or more and breaks
  both ways. Go: the series cut at seven bars reads what the whole one did; the rule about zeros as of each bar; a
  missing close carried as Charts carries it. Both rules' tests fail on the old ones. `indicator-catalog` holds
  `baseReadings` to `computeBases` on the bars up to each bar, through a run of zeros. The draw test now tries a cap's
  smallest value on its long walk too: the wavy bars' bases are under 1% tall, so `max_height` showed nowhere.
- **On prod after the deploy (23:10 UTC):** `what=indicators` ran the 11 cases on 1,316,613 bars, 0 differ (112 `same`
  entries); `what=onesource` agrees; the checker passed 167/167 with no writes.

### Step 5 part 3 (gap 4, batch 2: HARSI MTF's deciles), 2026-12-21: live (PR #136)

Charts' HARSI MTF Deciles in its Own history mode is the alert engine's `harsi_decile` (its daily line) and
`harsi_week_decile` (its weekly line), `stockalert/indicator/harsi_decile.go`, Charts' numbers to the bit. The list's
`harsi_mtf` entry goes from `never` to `same`; its note's reason (an alert's year of bars can't hold an expanding rank)
went with the one-price-source plan, which gave every alert every stored bar.
- **The reading:** each bar's HARSI RSI (Charts' HARSI at HARSI MTF's settings: `harsi_charts_rsi`, read 0 to 100, on
  the bars Charts' door builds) ranked against every value since the first bar, the bar's own included, ties counted
  half, as a decile drawn 1 to 10; none until Min history values. `timeperiod` and `min_history` are its HARSI RSI
  length and Min history. Its Fixed RSI bands mode is the HARSI RSI's level, which `harsi_charts_rsi` already is.
- **The weekly line:** the last completed week's RSI, each day reading the week before its own, so a week's value counts
  once on each of the next week's days, as Charts ranks it (the decile can move mid-week; the RSI can't). The weeks are
  the one period rule's (`calendar.WeeklyBars`). On bars that are already weeks, it is the daily line. It is named
  `harsi_week_decile` because the parser reads any name ending `_weekly` as a timeframe suffix, even after its
  settings.
- **Each bar's date in the browser's engine:** the weekly line is the first engine function to read the bars' dates,
  which only the server's bars carried (`OHLCV.Dates`). The browser's engine now takes each bar's day (days since 1970)
  as a sixth column (`DatedColumns`; `EngineBars.day`, made by `engineDays` from daily, weekly and monthly bars'
  dates), kept as numbers (`OHLCV.Days`) and turned into dates only by a function that reads them
  (`OHLCV.DateStrings`), so no other call pays for it. The Alert indicator store sends it, a line's closes as candles
  that are the close (what the engine makes of closes alone). Intraday bars send none: their session day isn't their
  UTC date, and the weekly line refuses intraday bars on the server too.
- **The period rule moved** to `calendar/periods`, which imports nothing but Go's own: `calendar` imports the time zone
  database, which made the engine 6.4 MB instead of 4.5. `calendar` keeps every name (`WeeklyBars`, `MonthlyBars`,
  `DayBar`, `WeekEndingFriday`), so no writer changed.
- **A frozen price (E1):** the HARSI RSI has no reading once the bars haven't moved for its length and one, as the
  `harsi_charts` record has it, so a frozen price never enters the rank.
- **The whole history:** the rank reads every value since the first bar, so the start rule is "whole".
- **Add Alert:** HARSI MTF Deciles, Decile at Least / at Most, on each day's RSI or the last completed week's. Both are
  levels (no direction in Signals).
- **Open in Charts** draws HARSI MTF itself (its lines are `daily` and `weekly`), and the Scanner's chart view carries
  it as Charts' own.
- **Proof:** 7 parity cases from `harsiCellSeries` (four daily, three weekly, at four settings). Go: ties counted half
  against a count, each bar read on the bars up to it (cuts on each day of a week), days and dates giving the same
  weeks, the week's RSI changing only on a Monday, the weekly line on weeks being the daily one, and refusals (no dates,
  intraday). Each test fails on its mutation (ties counted whole, a day reading its own week, no pass-through on weeks).
  `alert-indicator` computes the weekly line in the browser's engine on daily bars, and `engine` holds `engineDays`.
  The frozen-price test's bars and the draw test's carry days now, so every function that reads dates is in them.
- **The first deploy failed (00:15 UTC) in the images**, with nothing restarted: `indicator` now imports
  `calendar/periods`, and the images build each app without `go.work`, through its go.mod's `replace` lines (a
  dependency's aren't read). Five modules that build `indicator` had none for `calendar`; CI built with `go.work`,
  which hid it. #139 added them, and both Go jobs now build each image's module (and `engine_wasm`) with
  `GOWORK=off`.
- **On prod after the deploy (00:36 UTC, with #139):** `what=indicators` ran the 7 cases on 1,044,330 bars, 0 differ
  (113 `same` entries, the known differences unchanged); `what=onesource` agrees; the checker passed 167/167 with no
  writes.

### Step 5 part 4 (gap 4, batch 2: Major Levels), 2026-12-21: live (PR #137)

Charts' Major Levels is read on each bar as known then, as the alert engine's `major_support_pct`,
`major_resistance_pct` and `major_updown` (`stockalert/indicator/major_levels.go`), Charts' numbers to the bit. The
list's `major_levels` entry goes from `never` to `same`, and step 5 is done.
- **The readings:** Charts draws the levels as of the chart's last bar (`majorLevelsAt`); these are that reading on each
  bar: the % from the close down to the nearest level at or below it, up to the nearest above it, and the second ÷ the
  first. None where a side has no level (price at its lowest or highest on record), or without a close above 0 or an
  ATR. `min_turns`, `years` and `swing_atr` are Charts' three settings; its Levels each side is display only.
- **What a level is** (ported as it stands): a band of at least `min_turns` turns, one typical ATR wide, over the last
  `years` (a turn is a swing followed by a move of 5 ATRs the other way on daily bars, 3 weekly, 2 monthly, or
  `swing_atr`), densest first; or a named price that falls on no band: the record high and low and the year's, once a
  close has come 2 ATRs away, and the top and bottom of an open base on the chart's bars, weeks and months (Charts'
  Bases at its long-base lengths, the same stretch on two of them counted once).
- **The bar size** is read from the dates as Charts reads it (the first 60 bars' median spacing), so the engine reads
  the bars' dates (the browser's engine has them since part 3). Charts reads an hourly chart's levels on its days; an
  hourly alert is refused rather than read on hours.
- **Two fixes on Charts' side**, both of the kind part 2 fixed, and neither changes a drawing (each reads as before at
  the last bar):
  - the open bases a reading takes apply Bases' rule for a series around zero (more than 2% of the closes not above 0:
    none) as of the bar, on each time frame's closes known then (`baseTimeline` keeps each close's known-from bar and
    a running count; `openBasesAt` finds it by halving). It read the whole series.
  - a series of closes alone reads an ATR 1.95 times wider. That rule read the whole series too, so on a name whose
    early bars are closes alone and later ones full candles, the early bars read the candles' ATR. Bars before the
    first full candle now read the close-only ATR and its turns (`MajorSeries.early`). Level Proximity Rank's month-end
    readings go through `majorLevelsAt`, so they are as-of too.
- **A frozen price (E1):** the readings are real there: a level is a price the stock turned at before, or a record, and
  a frozen close is really that far from it.
- **The whole history:** every turn, record and base since the first bar counts, so the start rule is "whole".
- **Add Alert:** Major Levels, Close Near Support / Near Resistance (within x% of the close) and More Room Up Than Down
  (up ÷ down at least x). The library says what the level study found: none held price better than a random line.
  Signals read none of them as a direction: they are distances.
- **Proof:** 7 parity cases from `majorLevelsAt(majorSeries(…), m)` on every bar at five settings, with both sides on
  every set. Go: each bar read on the bars up to it (cuts around a run of zeros and the first full candle, on candles,
  closes alone, and both), the open bases as of each bar against a fresh run, the sides and their ratio, and the bar
  size (days and dates alike; no dates or intraday bars refused). Each as-of test fails on its mutation (either rule
  read on the whole series). `test-major-levels` (now in CI with `test-bases`) holds Charts' side to the bars up to
  each bar through both. A reading of every bar takes about 140 ms on 6,000 bars on Charts' side, 125 ms in the engine.
- **On prod after the deploy (00:59 UTC):** `what=indicators` ran the 7 cases on 992,286 bars, 0 differ (114 `same`
  entries, the known differences unchanged); the checker passed 167/167 with no writes. `what=onesource` first failed
  ("the alert only" for Major Levels on every name): the check gave the engine no days, which the bar size reads. With
  #138 it sends them, as the Alert indicator store does, and every bar and every `same` entry agree (01:15 UTC).
- **The local gate had been gating the main checkout** (its script began with a `cd` there), not the PR's worktree,
  for parts 3 and 4; each PR's LF run (the deploy's test list and build on its own commit), the direct runs in its
  worktree and the deploy's own tests did check the branch. The gate now runs where it is started and names the
  commit.

### Step 6 part 1 (gap 4, batch 3: Kalman Trend), 2026-12-21: live (PR #140)

- **The look-ahead, removed on Charts' side** (`client/src/lib/adaptiveModels.ts` `computeKalmanTrend`): the noise R
  was the sample variance of every log return in the series, and it sets both process noises (R/W², R/W⁴) and the
  bands, so each bar's line depended on later bars. R is now the variance of the returns up to each bar (a running
  mean and sum of squares). At the chart's last bar these are the same returns, so the drawn line moves only before
  it, most in the first years. The filter starts on the 10th close above 0 (`KALMAN_FIRST`), the fewest it ever read,
  with that close's R; before, it started on the first close with the whole series' R.
- **The engine:** `kalman_trend` (the level), `kalman_trend_upper` / `kalman_trend_lower` (± band × the one-step σ)
  and `kalman_trend_slope` (% a bar), settings `window` (60) and `band` (2), Charts' Window and Band σ
  (`stockalert/indicator/kalman_trend.go`). Start rule "whole": it carries every bar since the first. The level and
  bands are price lines (`expr.PaneFor`, the list's `priceUnits`). The engine's own `kalman` is another filter and
  stays (`kalman_ma`).
- **The list:** `kalman_charts` goes from `never` to `same`. Its lines are Charts' Kalman's three (`l0`, `l1`, `l2`);
  the slope has none on Charts and is drawn as the engine's line. 9 parity cases at five settings.
- **Add Alert:** a Kalman Trend category, the plan's readings: Close Above / Below the Trend by %, Close Above the
  Upper Band, Close Below the Lower Band, Trend Rising, Trend Falling. Open in Charts draws the first four as Charts'
  Kalman Trend.
- **A frozen price (E1):** the readings are real there (the trend closes in on the price, the slope on 0, the bands
  narrow). The slope's first reading is 0, the filter's start, as Charts draws it.
- **Tests:** Go `TestKalmanTrendReadsEachBarOnTheBarsUpToIt` (with closes at 0 and NaN, which both sides skip),
  `…StartsOnTheTenthClose`, `…BandsAndSlope`; TS `test-kalman-trend` (in CI). Both as-of tests fail when R is the
  whole series' again (82 readings in Go, one test in TS).
- **On prod** (deploy 01:56 UTC): `what=indicators` ran the 9 cases on 1,342,710 bars, 0 differ, before the merge and
  after it; `what=onesource` agrees on every bar and all 115 `same` entries; the checker passed 167/167 with no writes.

### Step 6 part 2 (gap 4, batch 3: Trendlines v2), 2026-12-21: live (PR #141)

- **Nothing looked ahead.** Charts' Trendlines v2 (`client/src/lib/tvTrendlines.ts`) confirms a pivot `period` bars
  after it prints and keeps a line until a close crosses it, reading only bars up to the one it is on. What it lacked
  was a reading on each bar: it draws the lines as of the chart's last bar and lists the breaks.
- **Charts' readings:** `tvTrendlineReadings` records, in one pass of the same walk (`computeTvTrendlines` is
  unchanged), each bar's break up (a close through a resistance line drawn the bar before), break down (through a
  support line), and the nearest lines on the bar at that bar: the highest support line and the lowest resistance
  line. All the lines it draws count, not only those Main lines shows.
- **The engine:** `trendlines_v2_break_up`, `_break_down`, `_support`, `_resistance`, `_support_pct` and
  `_resistance_pct` (the close's distance in % of the close), settings `period` (20) and `pivots` (3), Charts' Pivot
  period and Pivots per side (`stockalert/indicator/trendlines_v2.go`). Start rule "whole". The two lines are price
  lines; a long frozen price (E1) has none (every line breaks and no pivot forms), which is a real reading.
- **The list:** `trendlines_v2` goes from `never` to `same`, 11 parity cases at five settings. Charts draws lines, not
  these numbers, so each is drawn as the engine's line; Open in Charts also turns on Charts' Trendlines v2 at the
  alert's settings (a hand-off switch, `flag: "autoTrendlines"`, whose settings go into `autoTrendlineCfg`).
- **Add Alert:** a Trendlines v2 category: Breaks a Falling Resistance Line Up, Breaks a Rising Support Line Down,
  Close Near a Support Line, Close Near a Resistance Line.
- **Tests:** Go `TestTrendlinesV2ReadsEachBarOnTheBarsUpToIt` (with missing closes and highs),
  `…BreaksAFallingLine`; TS `test-trendlines-v2` (in CI) holds each bar's reading to `computeTvTrendlines` on the bars
  up to it. Both fail when a pivot is confirmed one bar early (52 readings in Go, one test in TS).
- The parity fixture reads a function's name with its digits (`trendlines_v2_…`); it stopped at the first one.
- **On prod** (deploy 02:34 UTC): `what=indicators` ran the 11 cases on 953,446 bars, 0 differ, from the branch and
  after the deploy; `what=onesource` agrees on every bar and all 116 `same` entries; the checker passed 167/167 with no
  writes.

### Step 7 (the list's leftovers), 2026-12-21: live (PR #142)

- **The twelve, at the end.** Nine are `same`: Heikin-Ashi, Fibonacci, Fractal Trendlines, Trendlines v2, Major Levels,
  Bases, HARSI MTF's deciles, CUSUM and Kalman Trend, each read on every bar as known then, number for number on
  both sides. Three stay `never` (choice K1): HMM Regimes, S/R Levels and Chart Patterns.
- **Their reasons** (`shared/indicatorCatalog.json`): each `never` entry now says what in it reads later bars
  (`looksAhead`, from §2.2) and names the honest readings to use instead (`instead`, entry ids):
  - HMM Regimes: Change Points (CUSUM), a shift in the returns' mean or volatility on the bar it is known, and
    Historical Volatility;
  - S/R Levels: Major Levels, the nearest support and resistance as known on each bar;
  - Chart Patterns: Bases (a range and its break) and Trendlines v2 (a break through a sloping line).
- **The test:** `indicator-catalog` fails when a `never` entry lacks either, when `instead` names an entry that isn't
  `same` (or has no engine functions), or when another entry carries them. Checked: removing an entry's `instead`, or
  naming a missing entry, fails it.
- Nothing on a page shows these notes: labelling Charts' HMM shading "hindsight" was choice K2, not taken.
- **On prod** (deploy 03:03 UTC): `what=indicators` unchanged (116 `same` entries, the 4,545 known differences in
  Indicator Response, KAMA and TEMA), `what=onesource` agrees, the checker passed 167/167 with no writes.
