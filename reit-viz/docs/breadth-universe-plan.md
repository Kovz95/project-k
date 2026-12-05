# Breadth, round 2: your universes, every moving average, and what happened next (plan)

**Date:** 2026-12-05 · **Status:** P1–P4 built (decisions in §9: the recommended option
on each; as built in §10) · **Builds on:** `docs/breadth-plan.md` (P1–P3 built: the page,
the table, the drill-down)

## 0. Ask (user's words)

> "can you make a new plan to change the breadth page on the stock alerts tab? i want to
> be able to filter this by basket or portfolio or i want to connect it more with the
> universe in the app (whether it's a basket, a certain tag, or my long-short book like how
> we have it in other pages) and then show the breadth amongst those stocks."

> "can you also add all the different moving average options? just confirming: delta 1
> week, delta 1 month, is that in points so 11 percentage points? how is the percentile
> being calculated? maybe do some analysis on when a name is x% above or below its moving
> average and its percentile as well: how's it perform or something like that when you
> click into it and it shows all the members?"

**In one line:** run Breadth on any viz universe (a basket, a tag, the Long/Short Book),
offer every moving average the alerts offer, make the percentile mean one thing, and show
for each member how names that were this far from their average did over the next week,
month and quarter.

## 1. Answers to the two questions

**Δ 1W / Δ 1M are percentage points.** `+11` means the share above went from, say, 49% to
60%. They compare today's % above with 5 and 21 of the group's own sessions earlier (about
a week and a month of trading days; a group mixing calendars counts a day when any member
had a bar). Checked against the drill-down's history for Equity REITs, 200-day: −6.2 and
−4.7, equal to the table to the decimal.

**Percentile = the share of the group's daily readings at or below today's** (0–100; a
new high reads 100th). But **the table and the drill-down measure against different
windows**, and that can change the answer completely:

| Equity REITs, 200-day SMA (local data) | Percentile | Readings since |
|---|---|---|
| Table column | **12th** | 2025-08-18 (the in-memory 2-year panel, minus the 200-day warm-up) |
| Drill-down big number | **54th** | 2021-12-06 (every bar in the database) |

Both are labelled with their start date, but the same group reads "historically weak" in
one place and "middling" in the other. §5 fixes it.

## 2. What exists to build on

| Piece | Where | Use here |
|---|---|---|
| Breadth engine and RPC | `stockalert/indicator/breadth`, `PriceService.GetBreadth` (`apps/grpc/price_service/breadth.go`) | Groups come only from the alert DB: 6 RBICS levels, country, exchange, alert-app portfolio. MA types: SMA, EMA, WMA, HMA. |
| The drill-down's members | `breadthDetail` | Already loads each member's **full** history (2021-03 on) for groups up to 1,500 names, with its MAs: the study in §6 needs nothing more from the DB. |
| A picker of viz universes | `pages/weeklyRanks/RankSourcePicker.tsx` (Weekly Ranks "Ranking:") | The Long/Short Book (all / longs / shorts), saved baskets, auto baskets grouped by level, **including "Your tags"** (`Auto Tag: <column> › <value>`, `lib/autoBaskets.ts`). One picker covers basket, tag and book. |
| The book | `lib/bookStore.ts`, built-in tag column `sys-book` | Longs / shorts as a member list. |
| viz → alert symbols | server `resolvePriceSymbol` + `toYahooSymbol` (`server/yahooPrices.ts`), then `toAlertTicker` (`stock-alerts/viz/symbols.ts`) | The chain Create Alert already uses. |
| Every MA in Go | `stockalert/indicator` | All 18: SMA EMA WMA RMA HMA DEMA TEMA TRIMA KAMA FRAMA LSMA SLSMA T3 VWMA ALMA ZLEMA VIDYA McGinley. Add Alert lists 17 (no SLSMA); Charts lists 12 (`lib/maEngine.ts`). |
| An earlier extension study | `docs/ma-extension-study-results.md` | Its findings (a 1-week reversal of extension; 3-month continuation for the more extended name when both are above) are what §6 can confirm or not, per group. |

**Coverage, measured locally:** 95 of viz's 99 workbook names are in the alert price DB.
Missing: AVB, NSA, UDR, LABS.L. They aren't in the local `stock_metadata` at all, so
P0 checks prod, and the Global universe, before anything is built on it.

## 3. Your universes on Breadth

**One new control, "Universe"**, the Weekly Ranks picker made shared (`components/UniversePicker.tsx`;
Weekly Ranks keeps its "ranked" badges through a prop):
- **All names** (today's behaviour: the whole alert DB, with the filters)
- **Long/Short Book**: all, longs, shorts
- **A saved basket**, or **an auto basket**: classification groups, country / exchange
  splits, and **Your tags**: each tag value is a basket already
- Search across all of it, as on Weekly Ranks

**Group by** keeps its levels and gains:
- **None (one row)**: the universe as a single group ("62% of my book is above its 50-day")
- **Book side**: Long / Short rows (with Universe = book)
- **Tag column**: one row per value of a chosen tag column (with any universe)
- **Baskets**: one row per saved basket, to compare baskets side by side

A **summary row** for the whole universe sits above the groups ("All 23 names: 61% above").
With a viz universe the country / exchange / asset-type filters start off, so a basket
that holds an ETF keeps it. Settings save as now; a deleted basket falls back to All
names with a note.

**How the names get there:**
- The page sends the universe's viz tickers to the `breadth` viz action.
- The action resolves each one (`resolvePriceSymbol` → `toYahooSymbol` → `toAlertTicker`)
  and calls `GetBreadth` with the symbols.
- Proto, all additions:
  - `repeated string symbols`: limits the universe;
  - `repeated BreadthGroup groups` (`name`, `symbols`): explicit groups, for Book side,
    Tag column and Baskets, with `group_by = "custom"`;
  - `repeated string unmatched` in the response.
- The page shows what didn't match: "21 of 23 priced; not in the price database: AVB,
  LABS.L" (§9 D2: what to do about them).

**Links in:** a "Breadth" button on basket cards, Basket Performance and the Book page
opens the page on that universe (`#/stock-alerts/breadth?universe=basket:<id>`, `book`,
`book:long`).

## 4. Every moving-average type

- The type menu lists all 18, in Add Alert's order, plus SLSMA.
- Each uses **Add Alert's own defaults** for its extra parameters (KAMA's fast/slow, T3's
  volume factor, ALMA's offset and sigma, FRAMA's FC/SC and HL2 source), so "62% above
  their 50-day KAMA" is exactly the share of members for which an alert `Close > KAMA(50)`
  would be true today. A Go test pins that for every type on fixtures.
- **FRAMA needs highs and lows, VWMA needs volume**; the panel holds closes only. Add them
  to the panel as float32 (P0 measures the memory; today's panel is about 150–170 MB).
  If that's too much, FRAMA and VWMA read the extra columns per request instead.
- Periods stay 2–250 days. Weekly bars ("above the 40-week") are a separate option (§9 D6).

## 5. One percentile

- The table and the drill-down use **the same window**, and the table's header names it:
  "Percentile (since Dec 2021)".
- The drill-down also shows the other window as a second line, for context ("12th over the
  last year").
- Recommended window: everything since the average first exists (2021-12 for a 200-day).
  That needs the panel to hold all history, not 760 days: about 2.5× the closes, kept as
  float32 to hold memory down. P0 measures it. If it doesn't fit, both use the last year.

## 6. "How did names this far from their average do next?"

### 6.1 Per member (the drill-down's member list)

For every member on every past day, from the full history the drill-down already loads:
- **Distance** from the MA, %: `close / MA − 1`, as the table shows today.
- **Distance percentile**: where that day's distance sat in the name's own history up to
  that day (expanding window, no look-ahead; needs a year of readings first). "8% above,
  the 91st percentile for this name."
- **Forward return** over the next 5, 21 and 63 sessions (1W / 1M / 3M), raw and **vs the
  group's equal-weight average** over the same window (the long/short read: did it beat
  its peers, not just go up).

New member columns: **Distance pctile** (today) and **"Next 1M, past"**: the average
1M return vs the group on the name's past days in today's decile, with the day count and
hit rate ("+1.8% vs group · 214 days · 58% beat"). Clicking a member opens:
- its distance history, today marked;
- a table by **distance decile** (10 rows: the % range each decile spans for this name,
  days, 1W / 1M / 3M vs group, hit rate);
- the same table by **raw distance band** ("x% above or below": ≤ −10, −10 to −5, −5 to −2,
  −2 to 0, 0 to 2, 2 to 5, 5 to 10, ≥ 10%).

### 6.2 The group, pooled (the drill-down's header)

One name has few independent windows: 5 years ≈ 60 non-overlapping months. Pooling every
member gives the read worth trusting:
- a bar chart of 1W / 1M / 3M return vs the group, by distance decile, with today's
  members marked in their deciles;
- day counts, hit rates and t-statistics. Every day is sampled; t-stats count overlapping
  windows as one per horizon and cluster by date, so 300 members on one day don't count
  as 300 independent tests.

### 6.3 The group's own breadth

"When Equity REITs' % above its 200-day was in today's percentile band, the group's
equal-weight return over the next 1M / 3M averaged …, vs … on all days." Few independent
windows, so labelled as weak evidence.

### 6.4 Wording and limits, on the page

- Past tense only, like the Scanner's labels: "beat the group by 1.8% in the past", never
  "will".
- A fixed note under the study:
  - the data starts 2021-03, a single market regime;
  - no delisted names, so stocks that fell far below their average and then disappeared
    are missing, and below-average readings look better than they were;
  - windows overlap;
  - many members × deciles means some cells look good by chance.
- Computed in Go (`breadth.Study`), only when the drill-down asks for it (`study: true`),
  so the table stays fast.

## 7. Phases

| Phase | What | Ships |
|---|---|---|
| **P0 Measure** | Prod coverage of the workbook, Global, the book and baskets in the alert DB; panel memory with full history and H/L/V; Add Alert's MA defaults | nothing |
| **P1 MAs + percentile** | 18 MA types (§4), the one-window percentile (§5) | stockalert + viz |
| **P2 Universes** | proto `symbols` / `groups` / `unmatched`, the action's symbol resolution, the shared Universe picker, the new Group by options, summary row, links from Baskets / Book (§3) | stockalert + viz |
| **P3 Member study** | distance percentile and "Next 1M, past" columns, the member panel (§6.1) | stockalert + viz |
| **P4 Group study** | pooled deciles and the group-breadth study (§6.2, §6.3) | stockalert + viz |
| **Later** | weekly bars; deeper history (§9 D5); breadth alerts (`breadth-plan.md` P5) | |

The checker's Breadth block grows with each phase: a basket universe matches its members'
own count, `unmatched` lists exactly the missing names, each new MA type's above-count
matches the alert evaluator, and the study's day counts add up.

## 8. Risks

- **Names outside the alert DB** (AVB, NSA, UDR, LABS.L locally): the page must never
  quietly report a basket's breadth without them. It shows them, every time.
- **Small universes:** a 6-name book side moves 17 points a name; counts next to every
  percentage, and groups under 5 names greyed, as now.
- **Memory:** full history + H/L/V could double the panel; P0 decides between that and
  per-request loads.
- **Study over-reading:** survivorship and one regime (§6.4). The pooled view is the
  headline; per-name tables are context.
- **Symbol spellings:** a resolution miss looks like a missing name. `unmatched` shows both
  spellings, so a mapping bug is visible.

## 9. Decisions for you

1. **D1 Universe:** as a filter (Universe picker) plus the new Group by options
   (recommended: both, one picker shared with Weekly Ranks).
2. **D2 Names not in the alert price DB:** add those listings to the alert DB (recommended:
   alerts need them too), or price them from viz's Yahoo cache (two price sources on one
   page), or only list them as missing.
3. **D3 Percentile window:** all history since the average exists, for both table and
   drill-down (recommended, if P0 shows the memory is fine), or the last year for both.
4. **D4 Study returns:** vs the group's equal-weight average plus raw (recommended), over
   1W / 1M / 3M.
5. **D5 Deeper history:** the alert DB starts 2021-03. FMP returns daily history back to
   2004 that splices onto the stored bars exactly. Backfilling it, for every name or just the
   names in your universes, would put 2008, 2015–16 and 2020 into the percentiles and the
   study. It's a big database job on the prod box. Recommended: later, and only for your
   universes' names.
6. **D6 Weekly bars** ("above the 40-week") in this round, or later (recommended: later).

## 10. As built (2026-12-05)

Decisions taken: D1 both (Universe filter + new Group by, one picker shared with Weekly
Ranks), D2 add genuinely missing listings (see Coverage below), D3 all history for both,
D4 vs group plus raw over 1W / 1M / 3M, D5 and D6 later.

**The panel** (`stockalert/apps/grpc/price_service/breadth.go`). Every ticker's whole daily
history (`date >= 2000-01-01`; the database starts 2021-03), closes as float64, highs, lows and
volume as float32 (only FRAMA, T3 and VWMA read them). One panel serves the table and the
drill-down, so the 760-day window and the drill-down's own database read are gone, and the
percentile means one thing. Measured locally (12.9M bars, 11,069 tickers): load 5.4 s;
490 MB resident after a load (`debug.FreeOSMemory` hands back the load's spare capacity);
about 920 MB with four averages cached plus a US-wide study. The service runs with
`GOMEMLIMIT=1GiB` (a soft limit). A spec's states are computed on up to 4 cores
(FRAMA(50) over every ticker: 1.8 s locally, 4.8 s on one core).

**Averages** (`stockalert/indicator/breadth/breadth.go`). All 18, each through the indicator
registry with Add Alert's parameters: a bare period is `timeperiod` (or `length` for LSMA,
SLSMA, T3); KAMA is `length, fast_end 0.666, slow_end 0.0645` and FRAMA `length, FC 1,
SC 198`, as Add Alert writes them. `TestMAsMatchTheEvaluator` (price_service) pins every
type's last value, at 20 and 50 days, to what `expr.ExplainCondition` reads for Add Alert's
own condition string. A series shorter than a type's lookback reads as no value (talib
panics; the evaluator does the same): T3 needs six periods, and CURX had 202 bars.

**One percentile.** The table's header names its window ("Percentile (since Dec 21)"), each
cell's tooltip gives the last year's, and the drill-down shows both. Equity REITs, 200-day
SMA, local data: table 53.6 = drill-down 53.6 (it was 12th vs 54th).

**Universes** (proto: `symbols`, `groups` with `group_by = "custom"`, `group_by = "all"`,
`unmatched`, `total`, `percentile_1y`).
- `components/UniversePicker.tsx` is Weekly Ranks' picker, shared: `RankSourcePicker` wraps it
  with its ranked badges, deleted-basket rankings and New basket box; Breadth adds "All names".
- Group by gains None (one row), Book side, Tag column (one row per value of a tag column,
  from the "Your tags" auto baskets) and My baskets. A total row sits above the groups.
- The action resolves viz tickers in `server/stockAlerts/vizActions/breadth-symbols.ts`:
  `yahooSymbolCandidates` (Global alias, retired-ticker successor, Yahoo's country spelling)
  then `toAlertTicker`, the first candidate the alert database lists (its symbols cached 30
  min). The symbol rules moved to `shared/alertSymbols.ts` (`viz/symbols.ts` re-exports them).
- The page always says what it couldn't find: "5 of 7 names found. Not in the alert app's
  price database: AVB, UDR", with the spelling looked up when it differs.
- Choosing a universe turns the asset-type filter to All, so a basket's ETF stays.
- Links in: a Breadth button on basket cards, Basket Performance rows and the Book page's
  header, through `navigateToSection("/breadth?universe=…")`. The section's query lives in
  the real URL (`/?universe=book#/stock-alerts/breadth`), not in the hash: a
  `#/stock-alerts/breadth?universe=` link finds no page.

**The study** (`stockalert/indicator/breadth/study.go`, `client/.../viz/breadth/BreadthStudy.tsx`).
- Run only when the drill-down asks (`study`), as its own call after the history and members.
- Per member per day: distance from the average, its expanding percentile among the name's
  earlier distances (after 252 readings), and the 5 / 21 / 63-session return, raw and minus the
  group's equal-weight index over the same window. A window holding a daily move over 50% is
  left out (bad prints).
- Pooled tables by decile and by band ("≤ −10%" … "≥ 10%"), with hit rate (beat the group) and
  a t-statistic clustered by day with the count divided by the horizon. A decile's range is
  the middle half of its readings: min to max overlapped, because an expanding window drifts.
- The group's own breadth: its % above as a percentile of its history, in quintiles, with the
  group index's return after.
- Member columns "Distance pctile" and "Next 1M, past"; a member panel (distance history,
  its own deciles and bands); the fixed limits note; |t| < 2 shown muted.
- Timings, local: Equity REITs detail + study 0.4 s; United States (about 5,000 names) 1.4 s.

**Local readings, through 2026-06-19 (one regime, survivorship-biased):** Equity REITs vs
the 200-day, pooled: the 1st decile (furthest below its usual range) beat the group by
+0.85% over the next month (t 1.5) and +2.95% over three (t 1.3); the 5th to 10th deciles
lagged slightly. No cell reached |t| = 2 at 1M. That matches the earlier MA extension
study's weak mean reversion, and it isn't an edge.

**Tests:** Go `indicator/breadth` (every type computes, H/L/V required, the study by hand,
bad moves, deciles and t), price_service (`TestMAsMatchTheEvaluator`, custom groups and
unmatched, universe limits, panel sorting); `scripts/breadth-universe.test.ts` (universes,
tag columns, custom groups, the symbol lookup; in deploy-stack.yml). The checker's Breadth
block adds: the table's percentile equals the drill-down's; the study's counts add up; KAMA,
FRAMA, T3, VWMA and McGinley count names; a universe counts its names once and lists exactly
the one it can't find; `?universe=book` opens the book and drops the query.

**Coverage (D2):** see the prod check after the deploy, below.
