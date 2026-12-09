# Plan: % to the nearest meaningful support and resistance

Status 2026-12-09: checked, plan written, **nothing built yet**.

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
