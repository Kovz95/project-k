# Plan: % to the nearest meaningful support and resistance

Status 2026-12-09: **live** (95c2ce80), all four steps done. Checked on prod the same day, read-only: 71
of 71 stocks ranked in 9 s, 8.2% typical distance to support, 6 stocks at a record high or low;
sorting, All levels, Charts (5 of 5 stocks) and Pairs work, with no errors and no stored setting
changed. The extras (Universal Screener columns, an alert condition) are not built.

## What you get

- **Levels & Trendlines › Level Proximity Rank** opens on "Major levels". For each stock:
  upside ÷ downside, then for support and resistance the price, % away, ATRs away, why it
  counts ("3 turns · 1-yr high") and when price last turned there. Click a header to sort,
  the funnel to filter; all of it is in the CSV. Open a row for every major level.
- **Charts › Indicators › Trend › Major levels**: the nearest level each side, labelled
  "Resistance +6.5% · 3 turns", with a dot at each turn. Also in Pairs, Macro and Walls.

## What changed from the plan

- A turn is 5 ATRs on daily bars, 3 on weekly, 2 on monthly. A weekly ATR is a bigger move,
  and at 5 almost no weekly levels were left.
- A level's band is as wide as the stock's typical ATR over the past year, not today's. With
  today's, the nearest level changed on 5.7% of days without price crossing it; now 4.5%.
- A high or low only counts once price has closed 2 ATRs away from it. So a stock making new
  highs reads "none above: near its highest since 2010". (The year is where our history
  starts, so it isn't called an all-time high.)
- Only 3% of sides have no level. At 2 turns, 6 in 10 nearest levels are repeat turns; the
  rest are a 1-year or record high or low, or a base edge. At 3 turns it's a third.
- Not on "All levels": Weekly Ranks and Rank Matrix read that, and don't change.

## Does price turn at these levels?

No more than at random. `scripts/level-hold-study.ts`, 374 names, 18,666 past dates, each
level against random lines the same distance away in the same month:

| Nearest level is | Typical distance | Held | Random | Difference (t) |
|---|---|---|---|---|
| any major level | 8.2% | 43.0% | 43.1% | −0.2 (−0.1) |
| 2+ turns | 7.3% | 43.8% | 43.4% | +0.4 (0.2) |
| 3+ turns | 6.8% | 44.8% | 43.0% | +1.8 (1.1) |
| 1-year high / low | 11.7% | 41.6% | 42.5% | −1.0 (−0.6) |
| record high / low | 11.1% | 38.4% | 41.4% | −3.0 (−2.0) |
| edge of an open base | 4.9% | 43.2% | 43.0% | +0.1 (−0.4) |

Levels with 3+ turns first looked good (+3.5, t 2.6). That was one lucky random draw: over
ten draws it is +1.8 (t 1.1), and negative since mid-2023.

## Files

`client/src/lib/majorLevels.ts` (the rules), `levelRankRun.ts` and `LevelRankPanel.tsx` (the
list), `MAJOR_LEVELS` in `indicatorRegistry.ts` (the chart). Tests:
`npx tsx --tsconfig tsconfig.json --test scripts/test-major-levels.ts` and
`npx tsx scripts/test-level-rank.ts`. Re-run the hold study after any change to the rules.

---

The plan as written before building:

## Does it exist already?

Partly. The distance exists; the "meaningful" part doesn't.

**Levels & Trendlines › Level Proximity Rank** (folded section) lists "% to support" and
"% to resistance" for every stock in scope, with the distance in ATRs (a stock's typical
daily range). Related: the Levels screener's "Price vs level now %", the alert conditions
"Close within % of nearest support / resistance" (MACD S/R levels only), and Re-Rate (a
valuation metric's own levels). Charts draws S/R lines without a distance.

On 398 names in the local price cache, the level it measures to is usually just the
nearest line of any kind:

- Half the time the nearest level is under 1.5% away. 48% are within half a day's typical
  range.
- 39% of the nearest levels are Fibonacci lines, 48% S/R, 11% gaps, 2% trendlines.
- A typical stock has 12 levels within 15% of its price, so something is always near.
- "Touches" count bars, not visits: typically 19 touches from about 6 visits.
- Anything beyond 15% is ignored, so a far level reads the same as no level.
- Single stocks only, daily or weekly.

## What "meaningful" can and can't mean

I tested whether price turns at these levels more often than at a random line the same
distance away (374 names, 18,666 past dates, only information known on each date).

| Level | Held | Random line | Typical distance | No level found |
|---|---|---|---|---|
| Today's panel | 42.8% | 43.2% | 1.5% | – |
| S/R only | 43.3% | 43.6% | – | – |
| Big swings, turned price 2+ times | 43.3% | 44.1% | 8.7% | 26% |
| Big swings, turned price 3+ times | 45.1% | 43.5% | 16.2% | 54% |

None clearly beats a random line. (The 3+ row is the best of 11 definitions tried, t 1.8;
the names are today's list, so past failures are missing.) So this will be an honest map of
**where price has turned before**, useful for sizing upside and downside, stops and targets.
It is not a signal that price will turn there, and the page should say so.

## The new measure: major levels

A **major level** is a price zone where the stock made a big turn at least twice:

- a turn = a swing high or low followed by a move of at least 5 ATR the other way
- turns within about 1 ATR of each other are one level; its price is their middle
- the last 5 years; counted as separate turns, not bars
- the 1-year and all-time high and low always count, and are labelled as that
- the top and bottom of an open base (`docs/bases-indicator.md`) count too

For each stock: **% up to the nearest major resistance**, **% down to the nearest major
support**, each with the price, distance in ATRs, number of turns and last turn date, plus
**upside ÷ downside**. No distance limit. At an all-time high it says "none above" instead
of leaving a blank.

## Steps

1. **The measure** (`client/src/lib/majorLevels.ts`, no UI). Daily, weekly and monthly;
   works on ratios and baskets, not just stocks. Tests: made-up prices with known levels,
   and a rerun on cut-off history to prove it never uses later bars. Keep the
   held-vs-random test as a script so any change to the rules is re-checked.
2. **Level Proximity Rank.** A "Major levels / All levels" switch, opening on Major. New
   columns: turns, last turn, upside ÷ downside; sortable, filterable, in the CSV. Keep
   "All levels" as it is today, since Weekly Ranks and Rank Matrix use it.
   Same step: the panel's Validate scores how recent a level is from today's date, even
   for past dates (`srLevels.ts`, `asOfDate` isn't passed). Pass the date.
3. **Charts.** A "Major levels" indicator through the shared registry, so Pairs, Macro and
   Walls get it too: the nearest level each side, labelled like "Resistance 84.10 · +6.2% ·
   3 turns".
4. **Check on prod**, then decide on the extras below.

Extras, only if wanted: the two % columns in the Universal Screener; a Stock Alerts
condition "within x% of a major level" (needs the same rule rebuilt in the Go backend, the
largest piece here).

## Choices to confirm

- **Turns needed: 2** (recommended). 3 is stricter, but about half the time there is no
  such level, and the typical one is 16% away.
- **Opens on Major levels** in the panel (recommended), with All levels one click away.
