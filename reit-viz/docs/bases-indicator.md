# Bases (long sideways stretches)

An indicator that boxes every long base on a chart: a long stretch where price went
nowhere, however quiet or volatile the stock is. Turn it on from Indicators › More
indicators › Trend › **Bases**. It is in the shared indicator registry, so Charts, Pairs
(bases in the ratio), Macro and Walls all offer it.

## What you see

- **Amber box**: price is still inside. Its top and bottom prices are on the price axis.
- **Green / red box**: price left through the top / bottom. An arrow marks the bar, with
  the time frame's letter (H, D, W, M).
- The label gives the time frame, how long it lasted and how tall it is, e.g.
  "Weekly + Monthly base · 3.1 yr · 30% tall". Two time frames on one label means both
  found the same stretch (at least 75% overlap), drawn once.

A daily chart shows daily, weekly and monthly bases; an hourly chart adds hourly ones; a
weekly chart shows weekly and monthly. Only the latest two per time frame are drawn.

## What counts as a base

1. **Long.** At least 140 hourly, 126 daily (6 months), 52 weekly or 24 monthly bars.
2. **Tight for this stock.** The box (closing prices) is at most half as tall as the range
   the stock's own volatility would normally cover in that time.
3. **Not too tall.** At most 40% from bottom to top.
4. **Sideways.** A steady climb or slide doesn't count: the drift across it must stay
   under half the box's height.

It ends when a close leaves the box by more than a typical bar's move (at least 0.5%) and
price stays out. A break that comes back in soon, without going further than half the box's
height, is a failed break and the base carries on. All time spent outside can't exceed a
tenth of the base's length.

Every setting is in the indicator panel, and each part can be hidden.

Nothing uses later bars: a base is confirmed, and breaks, on information available that
day. Weekly and monthly bases use finished weeks and months only. The box of an **open**
base can still grow, and a fresh breakout can still turn into a failed one.

## How it does on real prices (2026-12-09, local price cache)

371 names, bases per name per ten years, against the same stocks with their daily moves
shuffled (what chance alone produces):

| Time frame | Real | Shuffled | In a base at the last bar |
|---|---|---|---|
| Daily | 3.27 | 1.92 | 27 names |
| Weekly | 2.01 | 1.50 | 54 |
| Monthly | 0.93 | 0.88 | 60 |

Daily bases are far more common than chance, monthly ones are not. Lowering "Max height
(% of normal range)" from 50 to 40 keeps only the clearest: daily 1.24 against 0.32.
Hourly (109 names, 2.2 years): 1.9 a year.

**Not tested:** whether a breakout from a base predicts the next move.

## Files

`client/src/lib/bases.ts` (the rules, no UI), `client/src/lib/baseBoxPrimitive.ts` (draws
the boxes), `BASES` in `client/src/lib/indicatorRegistry.ts`. Tests:
`npx tsx --tsconfig tsconfig.json --test scripts/test-bases.ts`. It is left out of Pair
Rank's judge builder (`SHAPES_ONLY` in `indicatorCompute.ts`) because it has no line to
rank on.
