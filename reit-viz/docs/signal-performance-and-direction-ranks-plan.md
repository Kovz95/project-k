# Signal Performance by signal, a clearer Dashboard, and Direction Ranks — plan

**Date:** 2026-12-11 · **Status:** all seven steps built on 2026-12-11 with the recommended decisions (§9), and
live since that evening (pull request 7). §12 says what was built, how it differs from this plan, and what hasn't been checked.

## 1. The ask

> On the Stock Alerts page, make Signal Performance way better and more insightful: break it down by
> signal, as well as aggregated across all signals. On the Dashboard, break it down more by signal too:
> right now it doesn't say which signals are working. Then build a page, or add to an existing one,
> where each stock ranks on 1 hour, 1 day and 1 week on direction, and the same for pairs.

## 2. Short answer

| | What you get |
|---|---|
| **Signal Performance** | One row per signal (timeframe, condition and side), an "all signals" total, a comparison with what the same kind of stock did anyway, and a plain verdict. Click a signal for its full record. |
| **Dashboard** | "Which signals are working", with today's and this week's triggers split by signal. Recent triggers say what fired and how the stock has done since. |
| **Direction Ranks** (new page) | Every stock ranked on 1H, 1D and 1W, with how many timeframes agree. A second tab does the same for every pair. |

Two things have to be fixed first, or the breakdown would be misleading:

1. **The app doesn't keep which side fired.** Every alert you have is two-sided (§3.1).
2. **The page has nothing to compare with.** Its +0.95% is what your REITs did anyway (§3.2).

## 3. What I found

Read from prod on 2026-12-11, plus a replay of your live signals on Yahoo prices for the 58 names in your
QRT portfolio.

### 3.1 Every live alert mixes a bullish and a bearish signal

You have 175 alerts on 69 symbols, built from three setups:

| Alerts | Timeframe | Condition | What it really holds |
|---|---|---|---|
| 58 | 1H | RSI(14) under 30 **or** over 70 | Oversold and overbought |
| 58 | 1D | RSI(14) under 30 **or** over 70 | Oversold and overbought |
| 59 | 1W | `harsi_flip > 0` | Turned down (1) and turned up (2) |

So there are **six signals**, and the page can't tell any of them apart. The trigger log only stores
"conditions_met", which is also why the Dashboard's Recent triggers can't show the condition it promises.
You don't need to change your alerts: the app can split them.

### 3.2 The current numbers look good because REITs went up

The page's last 90 days are **all weekly HARSI flips** (the RSI alerts only started on 2 December). It shows
+0.95% after 5 days with a 63% win rate, and +3.40% after 20 days with 78%. The same weeks, replayed:

| After 5 days | Flips | Average | Rose | The 58 names on the same days | Difference |
|---|---|---|---|---|---|
| Both, as the page counts them | 138 | +1.08% | 62% | +1.11% | **−0.03%** |
| Turned up | 90 | +0.16% | 50% | +0.67% | **−0.51%** |
| Turned down | 48 | +2.80% | 85% | +1.93% | **+0.86%** |

The flips added nothing. The bearish ones were followed by rises 85% of the time, and the page counts each of
those as a win.

### 3.3 What a by-signal breakdown would show over a longer history

Each signal's first trigger in a run, compared with the average of the 58 names on the same days. 1D since March
2021, 1W since 2022, 1H since early 2024.

| Signal | Times fired | 5 days: vs group | t | 20 days: vs group | t |
|---|---|---|---|---|---|
| 1D RSI under 30 | 1,050 | **+0.13%** | 3.1 | +0.16% | 1.2 |
| 1H RSI under 30 | 3,436 | **+0.12%** | 2.3 | +0.03% | 0.8 |
| 1D RSI over 70 | 1,154 | −0.06% | 0.2 | −0.01% | 0.4 |
| 1H RSI over 70 | 3,690 | −0.07% | −1.5 | −0.12% | −1.3 |
| 1W HARSI turned up | 1,814 | +0.03% | 1.1 | +0.05% | 1.6 |
| 1W HARSI turned down | 1,825 | +0.07% | 0.4 | +0.20% | 0.8 |

- **Oversold RSI is the only one with a hint of something**, and 0.13% is less than a round trip costs.
- The t is worked out on weekly averages, so many names firing in one week count once. Above 2 is worth a look.
  With this many tests, one or two would pass by luck.
- These are today's names only, which flatters the past.

### 3.4 Other faults on the page

- **The leaderboard ranks luck.** It sorts by average return with no minimum, so the top is nearly all single
  triggers with "100%". It never shows the worst.
- **One event counts several times.** An alert fires again every day its condition still holds. Daily RSI was
  beyond 30/70 on 6,984 bars but crossed into that only 2,204 times.
- **It scores a price you couldn't get.** A daily alert arrives 40 minutes after the close, and is scored from that
  close.
- **Scoring only happens when someone opens the page.**
- **Old triggers have lost their signal.** "Last 365 days" holds 28,685 scored triggers, almost all from June to
  September and from alerts you've since deleted. The June database snapshot on this PC can name them: it has 34,388
  alerts made of just four signals (a new trendline, and price crossing one, on 1D and 1W). All 50 of the alert IDs I
  checked were in it.

### 3.5 Direction on three timeframes

I ran the app's own trend scoring on 55 of the names and their 1,485 pairs, weekly from July 2024 to now.

| | 1H and 1D agree (1.00 = same order) | 1D and 1W | 1H and 1W |
|---|---|---|---|
| Pair Rank's timeframe setting, reused as it is | **0.99** | 0.98 | 0.97 |
| The same scoring, with look-backs counted in each chart's own bars | **0.51** | 0.65 | 0.23 |

- **Reusing what exists would give you the same list three times.** Pair Rank's 1H setting still looks back 3 to
  12 months, only on hourly bars. The new page needs its own setting (§6.1).
- **None of the three predicts returns.** Against the next 5 and 20 days, t runs from −1.6 to +0.4. Stocks pointing
  up on all three trailed the group by 0.14% the next week (t −1.0). Pairs are no better. That fits the earlier Pair
  Rank and Daily Ranks tests. The page is a map of where things are pointing, and has to say so.
- Speed is fine: all 1,485 pairs on three timeframes took 0.4 seconds here.

## 4. How a signal is defined and judged

This is shared by the Signal Performance page and the Dashboard.

**A signal** is a timeframe, a condition and a side: "1D · RSI(14) under 30".
- An **or** alert counts for whichever condition was met, or for both.
- An **and** alert, or one mixing timeframes, is one signal as a whole.
- A condition that covers two directions is split by the value that fired. One table lists these (HARSI flip,
  trendline crosses, new trendlines, and the rest of the catalog). A test fails if a new indicator isn't in it.

**What gets measured**

| | Now | Planned |
|---|---|---|
| Entry price | That day's close | The next open. For 1H, the next hourly candle's open |
| Horizons | 5, 10, 20, 60 days | 1, 5, 10, 20, 60 days |
| Compared with | Nothing | The average stock of the same country and sector on the same days. A pair is compared with its own ordinary days |
| Repeats | All counted | The first of each run. Repeats shown as a number |
| "Win" | Price rose | Beat the group in the direction the signal is read |

**Direction.** "Working" needs a side: oversold is read as up, overbought as down, turned up as up, and so on. Each
signal gets a default you can change on the page (Up, Down or Just watch). This belongs to the signal's record. It
doesn't bring back the Buy/Sell labels you had removed from alerts.

**Verdict.** The rules are fixed now, before seeing results, and use one horizon per timeframe (1H: 5 days, 1D: 10,
1W: 20), so a signal can't pass by picking its best one.

| Verdict | Rule |
|---|---|
| **Too early** | Fewer than 30 triggers, or fewer than 12 different weeks |
| **Working** | Beats the group by more than 0.2% (a round trip's cost), t of 2 or more, and ahead in both halves of the period |
| **Backwards** | The same, in the wrong direction |
| **No edge so far** | Everything else |

On §3.3's numbers, all six would read "No edge so far" today. 1D RSI under 30 comes closest.

**Live and replay, always apart.** *Live* is what your alerts really did. *Replay* runs the same signal back over the
stored prices for the same names. The RSI alerts are nine days old, so live alone would say "Too early" for months,
and replay fills that gap. A live verdict takes over once there's enough of it.

## 5. The pages

### 5.1 Signal Performance (same address)

```
Signal Performance            [Live | Replay]  Window [90 days]  [All 1H 1D 1W]  Names [All]  CSV
------------------------------------------------------------------------------------------------
None of your 6 signals is beating its group yet. Closest: 1D RSI under 30, +0.1% after 5 days.
------------------------------------------------------------------------------------------------
Signal                  Read as  Fired  Names  Last    1d   5d   10d   20d   60d   Beat   Verdict
ALL SIGNALS                                           (versus group, shaded)
1D RSI(14) under 30     Up
1D RSI(14) over 70      Down
1H RSI(14) under 30     Up
1W HARSI turned up      Up
...
```

- **The sentence at the top** answers "is anything working?" in words.
- **The table** sorts by any column and groups by timeframe or indicator. A switch shows the plain return instead of
  "versus group". Thin samples are greyed.
- **Click a signal** for:
  - its average path from day 0 to 60, with the group's line beside it;
  - the spread of outcomes, so one big winner can't hide;
  - its record by year, by property type and by stock, best and worst, with a minimum count;
  - live next to replay;
  - every trigger with its value (such as RSI 28.2), and links to the chart and the alert.
- **By stock** replaces the leaderboard: best and worst, at least 5 triggers.
- **Retired signals**, such as the trendline ones, sit behind a switch.

### 5.2 Dashboard

| Today | Planned |
|---|---|
| Triggers today and this week, by timeframe | The same cards, also split by signal and side |
| Activity chart, one colour | Stacked by signal |
| Signal performance: one average and the three "best" alerts | **Which signals are working:** a row per signal with its verdict, 5 and 20 days versus its group, fired this week, and last fired. Links to the signal's detail |
| Recent triggers: ticker and timeframe | Adds what fired ("RSI 28.2, under 30") and the stock's move since, against its group |
| Most triggered (30 days) | Says which side it has been firing on |

## 6. Direction Ranks

A new page in Stock Alerts, next to Scanner and Breadth. Being in this section, it also works in the iPhone app.

### 6.1 How direction is scored

The same recipe on each timeframe, counted in that chart's own bars:

| Part | Measures | 1H covers about | 1D | 1W |
|---|---|---|---|---|
| Momentum over 10, 20 and 60 bars | How far it has moved for its volatility | 1.5 to 9 days | 2 to 12 weeks | 10 to 60 weeks |
| 20- and 50-bar averages, and the 50's slope | Which side of its trend it's on | 3 to 7 days | 4 to 10 weeks | 20 to 50 weeks |
| Higher highs and lows | The shape of the trend | 7 days | 10 weeks | a year |
| A new 60-bar high or low | A fresh break | 9 days | 12 weeks | 60 weeks |

The result runs from −100 (down) to +100 (up), with Daily Ranks' words and cut-offs: Up from 50, Lean up from 20,
then Flat, Lean down, Down. It uses finished bars only, like your alerts.

### 6.2 Stocks tab

```
                     1H            1D            1W
#   Stock        rank  score   rank  score   rank  score   Agree   Order   Change   Last signal      Book
1   WELL          3    +71      2    +80      5    +64     3 up     1       +4      1D RSI over 70   Long
```

- Each timeframe has its own 1 to N rank. "Order" is the rank of the three scores averaged. Sort by any column.
- **Agree** says whether all three point the same way. One click filters to "up on all three" or "down on all three".
- **Versus the others** (a switch) ranks by the share of pairs each stock wins on that timeframe, which is every pair
  boiled down to one 1 to N list.
- Click a stock for its three charts side by side and the reason for each score.

### 6.3 Pairs tab

- Every pair in the group once, with the rising side first ("WELL over BXP"), ranked on 1H, 1D and 1W with the same
  columns. 69 names make 2,346 pairs.
- **At most 3 pairs per stock** by default. Without that, one strong stock fills the top of the list with itself.
- Filters: one stock, the same property type only, pairs already in your Book or portfolios, and all three agree.
- From a row: the ratio chart, Pair Rank, and Create alert on the pair.

### 6.4 Groups and timing

- Pick any group: names with alerts (the default), the Book, a portfolio, a basket, the workbook, or a saved Daily
  Ranks group. The limit is 200 names, because each needs hourly prices.
- 1H updates 10 minutes after each finished hourly candle, 1D after the evening price update, and 1W after Friday's
  close. Each column shows the time of its last bar.
- Every run is kept. That feeds "Change", a history chart per stock, and a **Track record** tab which states §3.5's
  result from the first day.

### 6.5 How it differs from Daily Ranks

Daily Ranks answers "how much should I own?": 3 to 12 months of relative strength, once a night, with sizes. Direction
Ranks answers "which way is it pointing right now?" on three charts. Each page links to the other and says this in a line.

## 7. Steps

Each step ships and is checked on its own. Steps 5 and 6 don't depend on 1 to 4, so they can go first.

| Step | What | Size |
|---|---|---|
| **1. Record what fired** | Keep the signal, side and values for every trigger, for good. Fill in the past: exact values from the Inbox since early December, your weekly flips from stored prices, and the old trendline triggers from the June snapshot | Medium |
| **2. Score it fairly** | Next-open entry, the group comparison, first-of-run, a nightly job, and the replay | Medium to large |
| **3. Signal Performance page** | §5.1 | Medium |
| **4. Dashboard** | §5.2 | Small |
| **5. Direction Ranks: Stocks** | §6.1, 6.2, 6.4 | Medium |
| **6. Direction Ranks: Pairs** | §6.3 | Small to medium |
| **7. Join them** | Split each signal by the direction at the time: "1D RSI under 30 **while 1W is up**" against "while 1W is down". Likely the most useful question here, and it needs both halves. Each split is another chance to be fooled, so it gets the same fixed rules | Small |

## 8. How it's built

**Alert backend (Go)**
- `alert/signals.go`: conditions plus readings → signals and sides, with the table of two-sided conditions. The checker
  already works out which condition was met and its values (`CheckResult.Readings`), and today only the Inbox and
  Discord get them.
- Migration 023: `signal_fires` (one row per trigger and signal) and `signal_fire_returns` (one per horizon, with the
  group's return). Separate tables, because "Clear audit data" empties the trigger log and the Inbox drops alerts after
  90 days. `signal_outcomes` stays as it is until the new page replaces it.
- Rows are written next to the trigger log. An error there is logged and never stops an alert.
- Scoring and replay go in `price_service`. It already holds every stock's daily closes and sectors in memory for
  Breadth, and steps conditions back through history for "How did this do before?" (`condition_history.go`).
- One new call, `PriceService.GetSignalReport`. The old one stays until nothing uses it.

**viz**
- The page stays at `app/alerts/performance/`, with its parts in `viz/signals/`. The Dashboard cards read the same report.
- Direction Ranks follows Daily Ranks' pattern: `lib/directionRank.ts` (pure, on Pair Rank's own scoring),
  `server/directionRanks/` (worker, schedule, two SQLite tables), page in `viz/direction/`, registered like Breadth.
- 1H prices come from viz's own hourly store. The alert database keeps about a year of hourly bars, and only for names
  with hourly alerts.

**Checks**
- The total row equals the sum of the signals. PLD's replayed weekly flips match prod's own dates (they already do).
- The old page's 90-day numbers are reproduced before the new rules are switched on, so every change is explained.
- No later price reaches an earlier score. Reversing a pair flips its sign and nothing else.
- The migration runs on the throwaway Postgres in the pull request's checks. `verify-stock-alerts.mjs` gains both pages.
- Prod is checked read-only after each deploy. Nothing is triggered locally, since the local worker posts to real Discord.

## 9. Decisions

| # | Question | Recommended | Alternative |
|---|---|---|---|
| 1 | Where do the 1H / 1D / 1W ranks live? | A new page in Stock Alerts: works on your phone, updates hourly | A tab in Daily Ranks, which is nightly and about sizes |
| 2 | Compare each signal with what? | Same country and sector, so US real estate for yours | Only the names you watch, or the whole market |
| 3 | Which way is each signal read? | Oversold up, overbought down, turned up up, turned down down. You can change each | Leave it open, so there's no verdict, only numbers |
| 4 | Entry price | The next open, which you could have traded | That day's close, as now |
| 5 | The old trendline triggers | Bring them back as "Retired", hidden by default | Leave them out |
| 6 | Default group for Direction Ranks | The 69 names with alerts | The Book or the workbook |
| 7 | Order | 1 to 4, then 5 to 7 | 5 and 6 first, if you want the ranks sooner |

## 10. Limits and risks

- **Expect plain answers.** On this evidence the page will mostly say "No edge so far". That's its job, and it's where
  you'd see a signal that does work.
- **Short history.** Alert prices start in March 2021 and hold almost no delisted companies. 1H replay covers about a
  year.
- **The numbers will change** when the new rules go live, mostly downward. The page will say why.
- **Not checked yet:** how long scoring and replay take on prod, and whether every old trendline alert is in the
  snapshot (50 of 50 checked).
- The replay in §3 uses Yahoo prices and the 58 QRT names; your HARSI alerts cover 59, so its counts differ slightly
  from prod's.

## 11. Left out on purpose

- Changing or splitting your alerts. The app does the splitting.
- Switching off alerts that don't work. The page links to them, and you decide.
- Buy/Sell labels on alerts.
- Position sizes. Those stay in Daily Ranks.

## 12. As built (2026-12-11)

### 12.1 Where it is

| Part | Files |
|---|---|
| What fired, kept for good | `stockalert/alert/signals.go` (conditions → one-sided signals, default reads), `signal_fires.go` (the checker writes them), migration `023_signal_fires.sql` |
| Scoring and replay | `stockalert/apps/grpc/price_service/signal_score.go` (entry, returns, group), `signal_report.go` (`PriceService.GetSignalFires`), `signal_backfill.go` (names the old triggers, once, at start) |
| The tables | `shared/signalNames.ts`, `shared/signalStats.ts` (edge, t, the verdict rule), `server/stockAlerts/signals/` (`compute.ts`, `source.ts`, `reads.ts`, `trend.ts`), `vizActions/signal-actions.ts` |
| Signal Performance, Dashboard | `app/alerts/performance/page.tsx`, `viz/signals/`, the `components/dashboard-*` cards |
| Direction Ranks | `client/src/lib/directionRank.ts` (scoring), `directionLoad.ts`, `directionRecord.ts`, `directionRun.ts`; `server/directionRanks/` (schedule, queue, worker); `viz/direction/` (the page, `#/stock-alerts/direction`); `vizActions/direction-actions.ts` |
| Tests | `scripts/signals.test.ts`, `scripts/direction-ranks.test.ts`, Go tests beside each file, and the checker's own block |

### 12.2 What differs from the plan

- **No `signal_fire_returns` table and no nightly scoring job.** `GetSignalFires` scores every fire when asked, keeps the
  report in memory, and refreshes it in the background. viz's server turns the fires into tables. The call is named
  `GetSignalFires`, not `GetSignalReport`.
- **The group comparison has two extra rules.** One stock counts for at most ±50%, on both sides, and a group needs at
  least 5 others. Without the cap a single takeover moved the averages. Checked on random days: 0.000%.
- **A verdict uses the whole record** and every name, whatever the page is filtered to. Otherwise you could pick the period
  that looks best.
- **The default period is Everything.** The alert record is only months long.
- **Direction Ranks stores its own runs** in `direction_groups` (newest lists and record) and `direction_runs`. A stock's
  past scores aren't stored: the page works them out from prices when you open one.
- **"Change" is since the last close before today**, not since the run before.
- **A pair's row opens viz's Pairs page**, not Pair Rank, which is about a whole group.
- **A group is followed for 14 days** after it was last opened, at most 12 groups at once. The names with alerts always are.
- **Step 7 shows inside a signal**, as "Which way the stock was pointing when it fired": 1H signals by 1D and 1W, the
  others by 1W. It uses Direction Ranks' score from the closes known at the time.

### 12.3 What the checks found

- **Direction predicts nothing here either.** Over 117 weekly lists of the 71 names with alerts (September 2024 to December
  2026), no chart's order and no pair result reaches t 2. "Up on all three" beat the group by 0.31% the next week (t 1.7).
  On half as many lists it had read +1.69%, which was a few small stocks.
- **The split by direction finds nothing for 1D RSI.** On 187 US real estate names, May 2021 to June 2026, none of the six
  parts passes the verdict rules. RSI under 30 while 1W was up: +0.23% after 10 days, t 0.4, 152 fires.
- **A split passes by luck about 1 time in 16** (15 of 240 parts, with directions borrowed from other stocks). The page
  says so beside the table.
- Speed on this machine: 71 names take 2 to 17 seconds and the whole workbook (174 names, 15,051 pairs) 23 the first time.
  Their records take 7 and 14.

### 12.4 Checked on prod (2026-12-11, after pull request 7's deploy)

- The live checker passed 152 of 152, and no saved setting changed.
- The backfill named about 28,800 triggers of deleted trendline alerts, back to the June snapshot's.
- Direction Ranks' first run on FMP's hourly prices: 69 names, 2,346 pairs, 27 seconds. JAN is left out: too little weekly
  history.
- A minute after the restart price_service held about 1 GB, most of it Breadth's panel.

### 12.5 The comparison was unfair, and how it was fixed (2026-12-11)

The first look at prod, an hour after the deploy, had two signals "Working" (1H and 1D RSI under 30) and one "Backwards"
(1W HARSI turned down). But every signal's names beat their group, the overbought ones too. The cause: **the names with alerts
beat US real estate on any day at all.** On the June prices, May 2021 to June 2026, 58 of 187 names:

| After | 5 days | 10 | 20 | 60 |
|---|---|---|---|---|
| Their lead on an ordinary day | +0.08% | +0.17% | +0.38% | +1.21% |

That flattered every signal read up and counted against every one read down. The random-day check in 12.2 missed it: it ran over
the whole group, where leads and lags cancel.

The fix: each stock's **usual lead** (its score averaged over every bar it could have been bought on) is taken off before
anything is judged, as was already done for pairs. The rule itself (30 fires, 12 weeks, 0.2%, t 2, both halves) hasn't moved.
- `signalScorer.usual` works it out, from a year before the group's first fire; under 120 sessions it's unknown and the
  stock isn't judged. Bars are loaded a group at a time, which also holds less in memory.
- `GetSignalFires` sends it per stock (`usual`, `usual_hourly`); `beyondUsual` in `shared/signalStats.ts` takes it off.
- The lists of triggers still show the plain "vs group" difference, and say so.

With the lead taken off, on the June prices: 1D RSI under 30 +0.34% after 10 days (t 1.3), 1W HARSI turned down +0.28% after
20 (t 1.2), 1W HARSI turned up +0.05% (t 0.2). None passes. 1H RSI under 30 couldn't be redone here: the hourly prices are
only on prod.

### 12.6 Found on the way, not fixed

Add Alert's Pivot S/R choices **"Near Any Level"** and **"Any Crossover"** write `abs(pivot_sr(...))`. The alert engine can't
run that, so an alert made with either can never fire. No live alert uses them.
