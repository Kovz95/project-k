# Longs ÷ shorts: check the Book, and find a new long or short — plan

_Drafted 2026-12-21. Status: **F1 built** (§11); F2 and F3 next. The §9 questions are decided: the recommended answers,
"go with your defaults and build the charts grid first" (2026-12-21). This replaces the first draft (a valuation-led
candidate list). That draft's one reading with evidence, "cheap for its growth", is kept as an optional filter (§3.4)._

## 0. Ask (user's words)

> "what i like to do is compare each one of my longs to all my shorts: number 1 long compared to all my shorts,
> number 2 long compared to all my shorts. i want to make sure that the relative graph of a over b is good-looking and
> upwards meaning my long will outperform my shorts. i want one leg of the book to outperform the others."

> "let's say i'm looking for a new long or a new short. i want to have a feature: if i want a new short, it goes and
> finds me one. given my long book it finds a stock whose charts for the majority of them (i don't know what that
> threshold is, maybe 9 out of 10 or 8 out of 10) are going to outperform the longs and vice versa. if i'm looking for
> a new long, it's going to outperform all the shorts, something like that."

## 1. What it does

Every chart here is a ratio: **long ÷ short**, so a chart going up means the long is beating the short.

**Part A: check the Book.** A grid with your longs down the side and your shorts across the top. Each cell is the
long ÷ short chart in miniature, coloured by whether it is going up. The margins answer the question directly:

- **Each long:** "O beats 9 of 11 shorts."
- **Each short:** "NNN is beaten by 5 of 12 longs." A short the longs don't beat is outperforming your book, and
  is the one to look at.
- **The corner:** the whole long leg ÷ the whole short leg as one chart. This is the line you want going up.

**Part B: find a new short or a new long.** Pick a side and a scope to search (the workbook by default):

- **New short.** For every name in the scope that isn't in the Book, it draws each of your longs ÷ that name. The name
  passes when at least **80%** of those charts are going up (your "8 out of 10"), meaning your longs are beating it.
- **New long.** For every name, it draws that name ÷ each of your shorts. The name passes when it beats at least 80% of
  your shorts.
- **The results:**
  - passing names first, ranked by how many charts pass, then by how strongly;
  - each row shows its small charts against the other leg, so you can see the 8 or 9 that pass and the 1 or 2 that
    don't;
  - Add to Book puts the name on that side, and Part A updates.

## 2. What "the chart is going up" means

One rule, used for every cell. It is **Pair Rank's "Ride relative strength" judge** (`JUDGE_PRESETS` → `trend` in
`lib/pairRank.ts`), so the answer matches what Pair Rank and Daily Ranks say about the same pair. It reads the log of
long ÷ short and combines four things:

| Part | What it reads | Weight |
|---|---|---|
| Ratio momentum | The ratio's return over 3, 6 and 12 months, in units of its own volatility | 1 |
| MA trend | The ratio against its 50- and 200-day averages, and the 200-day's slope | 1 |
| Higher highs / lows | The share of the last six monthly windows making higher highs and higher lows | ½ |
| Range breakout | A fresh 6-month high or low of the ratio, fading with time | ½ |

`scoreSeries` returns a score (its sign says which leg is winning), a confidence, and a sentence saying why:

- **Up**: the score favours the long, and the confidence is at least the preset's minimum (0.5).
- **Down**: the score favours the short, at the same confidence.
- **Unclear**: anything else, including too little history. Unclear counts as **not passing**.

**Settings** (saved with the Book):

- **Judge**: any Pair Rank preset or saved composite.
- **Threshold**: 80% by default.
- **Timeframe**: daily, or "up on daily and weekly".
- **Basis**: price ratio or total-return ratio (§9 Q2).

**"Good-looking".** Two readings are shown in each tile's tooltip and as sortable columns. They are not part of the
pass rule:

- **Smoothness**: R² of the log ratio's straight-line trend over 6 months, from the engine's `reg_r2` through the door.
- **Worst setback**: the ratio's largest fall from a high over the same window.

## 3. The screens

### 3.1 Part A in the Book's matrix tab

- The Long × short matrix tab gets a switch, **Correlation | Charts**. Charts fills each cell with:
  - the ratio's sparkline over the judge's window;
  - a background for Up, Down or Unclear, with a text mark as well so colour is never the only signal.
- The margins and corner are listed in §1. The corner chart is built from `legReturns` (`lib/bookCorr.ts`), which is
  already size-weighted with a switch.
- **Hover**: "O ÷ NNN: up. 6-month +7.4%, above its rising 200-day, R² 0.81."
- **Click** opens the pair in Charts as a ratio. This is the existing `openRatioInChartsWindow` hand-off.
- **Sort**: by how many charts pass, so your weakest long and your shorts the longs don't beat come to the top or
  bottom.

### 3.2 Part B: a "Find" tab in the Book

A fifth tab, beside Lookup, Pairs, Top pairs and Matrix:

- **Controls:**
  - Side (**New short** | **New long**);
  - scope (the Book's "Compare against" scope control);
  - threshold, judge and timeframe;
  - hide names in the Book (on);
  - same sub-industry only (off).
- **Each row:**
  - name and sub-industry;
  - **"beats 9 of 11 shorts"** (or "8 of 10 longs beat it");
  - a strip of small charts, one per name on the other leg, passing ones first;
  - average strength;
  - **correlation with the other leg**: a new short that moves with your longs hedges them better. This is the
    Book's ρ, already computed for the compare pool;
  - $ ADV, short interest and days to cover (for a short), and the next earnings date, each only where the data
    exists.
- **A row click** opens all of its charts as a grid of small multiples, in the order of the other leg. From there it
  can open as a pairs wall (`WallSource { kind: "pairs" }`).
- **Add to Book** as the chosen side, through `setBook`.

### 3.3 Compute

- **The load is the Book's.** The Book already loads every name in its compare scope, and the long ÷ short charts need
  the same closes. Part B scores candidates × the other leg: about 75 × 12 ≈ 900 charts on the workbook, or 15,000 on
  a 1,000-name group. That runs in the Book's worker in well under a second; the load is the slow part, and the Book
  already does it.
- **Rebuilding ratios.** The Book's kernel works on returns, so the worker rebuilds aligned closes and calls
  `buildPanel` and `scoreSeries` from `lib/pairRank.ts`. These are the same functions Pair Rank uses, with the same
  engine lines for its MA judges.
- **As of a past date.** The Book's as-of view (a snapshot or any date) cuts every series at that day, so "what would
  the finder have said on 1 October" works with no extra code.

### 3.4 Optional filter: cheap or rich for its growth

For workbook names, a checkbox keeps only new longs that are cheap for their growth, or new shorts that are rich for
theirs. It uses "FFO yield + growth (NTM)" and "PEG (P/FFO, NTM)" as a percentile across the scope. This is the one
reading in the app with a record across names (IC +0.07, t 4.4 at 3 months, `docs/growth-adjusted-study-results.md`).
Off by default. The page carries `<ValuationAsOfChip>` when it is on.

## 4. What the record says, and the test this feature carries

The feature is built as asked. Two earlier results should be known before relying on it:

- **Pair Rank's Validate.** On the ~75 workbook REITs, no judge preset, "Ride relative strength" included, predicted
  the next month's ratio move (every |IC t| under 1.3).
- **The REIT research series.** Across REITs, buying relative strength and shorting relative weakness lost 6–8% a
  year: REITs have tended to swap places rather than keep trending.

So a long ÷ short chart that is going up says the long **has been** beating the short. On this universe, that hasn't
yet told us it **will**. The test below answers the exact question this feature asks.

**F3. The finder's own test.** The rule is fixed here, before it runs:

- **Sets.** Your current longs and current shorts, held fixed, plus 200 random sets of the same sizes from the scope,
  so the answer doesn't hang on one book.
- **Dates and data.** Month-ends over the prices the copy of the store holds, point in time (bars up to that day
  only), using the same judge and threshold as the page.
- **Question.** At each month-end, did names that passed (beat at least 80% of the other leg) beat that leg over the
  next 1 and 3 months, by more than names that failed?
- **Outcome.** The name's return minus the other leg's equal-weight return. Reported as a mean and a hit rate, with a
  Newey-West t on non-overlapping blocks, and separately for the first and second half of the dates.
- **Repeated with "Fade the extreme".** That judge favours the leg that has lagged. If passing on trend works
  *backwards*, the page should say so plainly.
- **Verdict wording, fixed now:**
  - "has worked" if t ≥ 2 in both halves;
  - "worked backwards" if t ≤ −2 in both;
  - otherwise "no record either way".

**The rule in detail** (fixed 2026-12-21, before the first run; `scripts/study-book-finder.ts`):

- **Universe:** prod's workbook names less the hidden ones (the Find tab's default pool), on their daily closes as
  the Book draws them. Price returns: the page judges the price ratio, so dividends are left out.
- **Dates:** every month-end (the last session of each calendar month on the workbook's axis) where at least 10 names
  have 126 bars, up to the last one with the horizon's sessions after it.
- **Calls:** every pair's call on the price ratio from bars up to the month-end only, scored by Pair Rank's
  walk-forward (`scorePairsAtDates`) with the page's judge, neutral band and confidence floor. Fewer than 126 shared
  bars is unclear. Daily only. All three of the page's judges are run (Ride relative strength, Fade the extreme,
  Catch the break), so the page can speak for whichever is picked; a test holds these calls to the page's own.
- **Sets:** your current book (its names in the universe), and 200 random books of the same sizes, drawn from the
  universe once (seed 20261221) and held fixed. At a date a set's leg is its names with 126 bars; a set whose leg is
  empty skips the date.
- **Candidates:** every universe name outside the set with 126 bars at the date and closes at entry and exit.
- **Pass:** the page's: at least ⌈80% × the leg⌉ charts up (each long ÷ the name for a new short, the name ÷ each
  short for a new long). Unclear counts against.
- **Outcome** over 21 and 63 sessions, from the close of the session after the month-end (each name's last close
  within 5 sessions at or before entry and exit): for a new short, the longs' equal-weight price return minus the
  name's; for a new long, the name's minus the shorts'. A leg name with no return is left out of its leg's average.
- **Spread:** at each date, each set's mean outcome of passing names minus failing names (when it has both), averaged
  over the 200 random books. Your book's own spread is reported beside it.
- **Statistic:** the spread's mean over dates and its Newey-West t (lag 1 at 21 sessions, 3 at 63), on all dates
  and on each half. Hit rates: the share of passing and of failing outcomes above 0.
- **Verdict** (random books, 63 sessions, for each judge and side): "has worked" if t ≥ 2 in both halves, "worked
  backwards" if t ≤ −2 in both, otherwise "no record either way".

The results go into §10 of this doc. The Find tab shows them as one line beside the threshold, e.g. "In the test,
names that passed beat the other leg by X% over 3 months (t …)". The page never calls a pass a prediction.

**Live record.** The Book already records when each position was added and its P&L since. F2 adds "vs the other leg
since added" to each position, so names found here can be judged by how they actually did.

## 5. Phases

| Phase | Scope | Size |
|---|---|---|
| **F1** | Part A: the Charts switch on the matrix tab (cells, margins, corner leg chart, hover, click, sort) and the judge settings | ~1 day |
| **F1b** _(built 2026-12-21, §12)_ | The whole book against itself in the Charts view, in rank order, with what is out of line with your sides and sizes | ~0.5 day |
| **F2** _(built 2026-12-21, §13)_ | Part B: the Find tab (both sides, threshold, chart strips, small-multiples view, Add to Book, practical columns, "vs other leg since added") | ~1.5 days |
| **F3** _(run 2026-12-22, §10: no record either way)_ | The test (§4), its results in §10, and the line on the Find tab | ~1 day |
| **F4** _(§14)_ | The cheap or rich for growth filter (§3.4), and your HARSI pullback as a judge (grid, whole book, Find) and as a Find column, with its own test (run 2026-12-22, §14.7: no record either way for the judge; names too rare to test) | ~2 days |
| **F4b** _(§14.4)_ | Your HARSI pullback as a way of judging on Daily Ranks. Checked on prod's data: equals the Book's judge, 10-year test t 1.03 / 0.24 (§14.7) | ~1 day |
| **F4c** _(§14.5)_ | Your HARSI pullback as a model on Weekly Ranks › Vs models and a Rank Matrix column, shown and never counted in the consensus or Agreement | ~1 day |

F3 can run before F1 if you'd rather see the answer first; it changes nothing on the site.

Each phase ships with:

- tests in `scripts/test-book-corr.ts`, which the deploy already runs, covering:
  - ratio direction: long ÷ short going up is Up, and swapping the legs flips it, since the judge is antisymmetric;
  - Unclear counts as a fail;
  - pass counts and the threshold at its edges (8 of 10 passes at 80%, 7 of 10 doesn't);
  - the corner leg chart against an independent calculation;
  - the as-of view cutting every chart at that day;
  - no look-ahead in F3;
- `tsc` from `reit-viz/`, test-hints, and a local check on the 5210 verify server with a seeded book;
- after the deploy, a prod probe through `verify-prod.yml` on a throwaway branch, with the book seeded in
  localStorage and every write to `/api/prefs`, `/api/kv` and `/api/book` refused. **The probe never clicks Add to
  Book.**

## 6. Files (planned)

- `client/src/lib/bookRatios.ts` (pure):
  - long ÷ short panels from the Book's series;
  - cell verdicts through `scoreSeries`;
  - margins, the finder's pass counts and ranking.
- `workers/bookCorr.worker.ts`: a `ratios` message, so the scoring runs off the main thread.
- `client/src/components/book/BookMatrix.tsx`: the Charts switch.
- `client/src/components/book/BookFind.tsx`: the Find tab.
- `client/src/components/book/RatioStrip.tsx`: the small charts.
- `lib/hints/book.ts`: hints `book-find-*` and `book-matrix-charts-*`.
- `scripts/study-book-finder.ts`: F3.

## 7. What it won't do

- Change Pair Rank, Daily Ranks or the Book's correlation numbers.
- Write anything to the server except what Add to Book already writes.
- Call a passing name a forecast.

## 8. How it fits with what exists

- **Pair Rank** ranks every pair in a scope. This feature asks it one narrower question: this name against that leg
  of my book.
- **The Book's correlation matrix** says whether a short hedges a long. The Charts view says whether the long is
  winning. You want both: a short that moves with your longs, and lags them.
- **Pair walls** show ratio charts. The Find tab's small-multiples view can open as one.

## 9. Questions (decided 2026-12-21: the recommended answers)

1. **Threshold.** 80% (8 of 10) by default? And should an unclear chart count as a fail (recommended), or be left out
   of the count?
2. **Basis.** The price ratio, which is what Charts draws (recommended)? Or total return, where dividends count, so a
   high-yield short costs you its dividend?
3. **Timeframe.** Daily charts (the judge reads 3 to 12 months), or also require the weekly chart to be up?
4. **Weighting.** Count each name on the other leg once (recommended), or weight by position size, as in "beats
   shorts worth 80% of the short book"?
5. **Search scope.** The workbook by default, with any Global group allowed?
6. **Order.** Build F1 → F2 → F3, or run the test (F3) first?

Decided: 80% with an unclear chart counting as a fail; the price ratio; daily, with weekly and "daily + weekly" as
settings; each name on the other leg counted once; the workbook as the default scope; F1 → F2 → F3.

## 10. F3 results

**Run 2026-12-22** (`verify-prod.yml what=finder`, `scripts/study-book-finder.ts`; the rule as §4 fixed it before the
first run). Prod's FactSet workbook: 71 names with closes (5 hidden ones left out), 2009-12-31 to 2026-12-21. 197
month-ends from 2010-07-30 to 2026-11-30. Your book of 3 longs and 1 short (all four in the workbook), and 200 random
books of the same size. Read-only: saved data was the same before and after.

**All six verdicts: no record either way.** For every judge and side, names the Find tab would have passed went on
to do no better against the other leg than names it failed. No t reaches 1.5 on any half, and passing and failing
names beat the leg about as often (48–53%).

The 200 random books, over the next 3 months (the verdict's horizon):

| Judge | Side | Horizon | Pass − fail | t | 1st half (t) | 2nd half (t) | Passing: mean, beat the leg | Failing: mean, beat the leg | Passing a date | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| Ride relative strength | new short | 3 months | +0.21% | 0.28 | +0.34% (0.41) | +0.09% (0.07) | +0.31%, 53% | -0.10%, 50% | 12.7 | no record either way |
| Ride relative strength | new long | 3 months | +0.40% | 0.81 | +0.54% (0.87) | +0.26% (0.34) | +0.02%, 51% | -0.39%, 48% | 25.1 | no record either way |
| Fade the extreme | new short | 3 months | -0.31% | -0.84 | -0.42% (-0.90) | -0.21% (-0.35) | -0.34%, 48% | +0.02%, 51% | 5.4 | no record either way |
| Fade the extreme | new long | 3 months | -0.28% | -1.03 | -0.45% (-1.46) | -0.11% (-0.24) | -0.42%, 48% | -0.13%, 50% | 18.2 | no record either way |
| Catch the break | new short | 3 months | -0.21% | -0.49 | +0.09% (0.19) | -0.51% (-0.74) | +0.16%, 51% | -0.04%, 50% | 9.0 | no record either way |
| Catch the break | new long | 3 months | +0.24% | 0.83 | +0.11% (0.32) | +0.37% (0.80) | -0.00%, 50% | -0.33%, 49% | 20.5 | no record either way |

Over the next month:

| Judge | Side | Horizon | Pass − fail | t | 1st half (t) | 2nd half (t) | Passing: mean, beat the leg | Failing: mean, beat the leg | Passing a date |
|---|---|---|---|---|---|---|---|---|---|
| Ride relative strength | new short | 1 month | +0.06% | 0.20 | +0.08% (0.26) | +0.04% (0.08) | +0.08%, 51% | -0.02%, 50% | 12.7 |
| Ride relative strength | new long | 1 month | +0.08% | 0.36 | +0.14% (0.54) | +0.03% (0.08) | +0.00%, 50% | -0.12%, 49% | 25.1 |
| Fade the extreme | new short | 1 month | +0.02% | 0.14 | +0.03% (0.17) | +0.01% (0.04) | -0.07%, 49% | +0.01%, 50% | 5.4 |
| Fade the extreme | new long | 1 month | -0.05% | -0.43 | -0.12% (-0.91) | +0.02% (0.11) | -0.10%, 49% | -0.05%, 50% | 18.2 |
| Catch the break | new short | 1 month | -0.20% | -0.84 | -0.31% (-1.33) | -0.09% (-0.22) | -0.01%, 49% | +0.00%, 50% | 9.0 |
| Catch the break | new long | 1 month | +0.01% | 0.04 | -0.25% (-1.36) | +0.26% (0.83) | -0.03%, 49% | -0.09%, 50% | 20.5 |

Your own book over 3 months (one book, so noisy, and not the verdict):

| Judge | Side | Horizon | Pass − fail | t | 1st half (t) | 2nd half (t) | Passing: mean, beat the leg | Failing: mean, beat the leg | Passing a date |
|---|---|---|---|---|---|---|---|---|---|
| Ride relative strength | new short | 3 months | +0.61% | 0.93 | +1.32% (1.50) | -0.10% (-0.11) | +0.69%, 54% | -0.17%, 50% | 17.0 |
| Ride relative strength | new long | 3 months | +0.08% | 0.14 | +0.43% (0.63) | -0.26% (-0.30) | +0.58%, 51% | -0.11%, 49% | 25.8 |
| Fade the extreme | new short | 3 months | +0.20% | 0.37 | +0.28% (0.36) | +0.13% (0.17) | -0.96%, 44% | +0.22%, 52% | 7.0 |
| Fade the extreme | new long | 3 months | -0.45% | -1.03 | -0.89% (-1.63) | -0.01% (-0.02) | -0.40%, 49% | +0.46%, 51% | 18.6 |
| Catch the break | new short | 3 months | -0.19% | -0.48 | -0.05% (-0.10) | -0.33% (-0.56) | +0.58%, 52% | -0.02%, 50% | 10.2 |
| Catch the break | new long | 3 months | +0.47% | 1.26 | +0.47% (1.00) | +0.47% (0.82) | +0.17%, 49% | +0.20%, 51% | 19.8 |

- **What the test could have caught.** Each half's t needed about twice the standard errors these show. That would
  take a gap of roughly 1% (Fade the extreme, new long) to 2% (Ride relative strength, new short) over 3 months,
  sustained in both halves of the 16 years. A smaller edge could be there unseen.
- **The method works.** On made-up data with no persistence, all six verdicts were "no record either way". With
  trends that persist (each name's drift keeps 97% of itself month to month), Ride relative strength and Catch the
  break read "has worked" (t 11 to 19) and Fade the extreme "worked backwards" (t −7.6 and −12.8).
- **The calls are the page's.** The Book loads a workbook name's whole close history, so the Find tab judges two
  workbook names on every bar up to the day. `scripts/book-finder-study.test.ts` holds every call of the study's
  walk-forward to the page's own tile, for all three judges at three month-ends. It also holds them to no
  look-ahead, and the counts to a hand count. Names from outside the workbook (a Global pool) load 780 sessions;
  there Fade the extreme can read differently, and the record doesn't cover them.
- **Limits:** today's workbook names only (survivors); price returns (dividends left out, as the page judges the
  price ratio); REITs; an 80% pass on daily charts only.
- **It agrees with the record so far:** Pair Rank's Validate found no judge that predicted the next month's ratio
  move, and Daily Ranks' P0 found no way of judging that ranked the workbook.

**On the page:** the Find tab shows the line for the judge and side picked (`lib/bookFinderRecord.ts`, written from
this run; a test holds each verdict to its halves' t), and says when the settings differ from the test's.
`verify-prod.yml what=finder` runs the test again on the book saved then.

## 11. As built

**F1 (2026-12-21): the Charts view of the Book's Long × short matrix.**

- **Where:** Book › Long × short matrix › **Charts | Correlation** (`book-matrix-metric`; Charts is the default and the
  choice is kept in `reit-viz:book:matrix-view` with the judge, timeframe, pass share and order).
  `components/book/BookRatioGrid.tsx`; the Correlation view is unchanged.
- **Cells:** each long ÷ short over the last 126 bars (6 months), rebased to 1, as a sparkline with a dotted line at its
  start. Background and a ▲ / ▼ / – mark for up, down, unclear (`data-call`). Hover: the call, the 6-month move, R² of
  the log ratio (the engine's `reg_r2`), how far below its high (the engine's `drawdown`), and the judge's own why.
  Click opens the ratio in Charts in a new window (`openRatioInChartsWindow`).
- **The judge** is Pair Rank's, on the price ratio: the close-based presets (Ride relative strength by default, Fade
  the extreme, Catch the break), "decided" as Pair Rank decides it (confidence ≥ its floor and |score| ≥ its neutral
  band). Fewer than 126 shared bars (25 weekly) is unclear (`thin`). Daily, weekly, or both (up only when both are).
- **Margins:** each long's "beats n of m" with ✓ / ✗ at the pass share (60 to 100%, default 80%: `ceil(share × m)`
  charts up); each short's "beaten by" count; the corner, all charts up. Three tiles: longs passing, shorts the longs
  beat, charts going up. "Most wins first" sorts both ways by those counts.
- **Leg chart:** the long side ÷ the short side over the last year (252 bars, 100 = a year ago), each side the
  weighted average of its names' daily price returns (each name's from its own previous bar; a bar with under half the
  side's weight priced carries the level), equal or by size with the matrix's existing switch, judged like a cell.
- **Compute:** `lib/bookRatios.ts` (pure but for the engine) builds one panel of log closes for the book's names and
  scores the longs × shorts as one Pair Rank tile (`scorePairChunk` with `crossAt`) in Pair Rank's worker
  (`lib/bookRatiosRun.ts`; the page scores it itself if the worker can't start). Closes come from the Book's own load,
  which now asks for 780 trading days for book names (`RATIO_HISTORY_DAYS`: the 200-day average and the 12-month
  term need about three years). The as-of view cuts every series at its day.
- **Caveat on the page:** a rising chart shows the long has been winning, not that it will; Pair Rank's Validate found
  no judge that predicted the next month's ratio move on the workbook REITs.
- **Tests:** `scripts/book-ratios.test.ts` (in the deploy): up and down mirror with opposite scores, the tile's pair
  order, thin history unclear, the pass share at its edges (8 of 10 passes at 80%, 7 doesn't; 9 of 11 needed), daily +
  weekly, the leg index against a hand calculation with a missing bar, the sparkline, R² and drawdown from the engine,
  and the as-of cut equal to scoring cut prices.
- **Checked locally** (5210 verify client, a seeded book of 3 longs and 3 shorts with synthetic prices, 24 checks): the
  calls, tallies and tiles, the sparkline's move against the closes, weekly and both, the order, the Correlation view,
  the remembered view, no console errors.

## 12. The whole book against itself, ranked (F1b, built 2026-12-21)

The ask: "a grid that looks at my long and my short book and then makes all the comparisons and then ranks them … or
maybe daily ranks or weekly ranks already do this?"

**What already does it:**
- **Daily Ranks with the group "My Book"** (the setup editor's one-click button; longs and shorts together). Every night it
  compares every pair of the book with Pair Rank's judge and turns that into a list 1…N: each name's won–lost, its own
  reading against cash, suggested sizes and a record. The Book then shows each name's place in its "Daily rank" column,
  marked "against you" when the list argues with your side (`lib/dailyPlaces.sidesWith`). It is a table, made only for a
  saved setup, once a night.
- **Pair Rank** does the same on demand for any scope.
- **Weekly Ranks** is different: your own order (drag and pins), compared with the models. It doesn't compare charts.

**What's missing** is seeing the comparisons themselves, live, as one grid in rank order.

**The proposal:** the Charts view gets the shape switch the Correlation view already has: **Longs × shorts | Whole book**.
- **Whole book** puts every name against every other, with rows and columns in rank order. The rank is Daily Ranks' own:
  the mean pair score through `rankGroup`'s aggregation (`lib/dailyRank.ts`). For the same judging, it gives the order the
  nightly list would give from today's close (without its five-day average).
- **Four blocks**, as in the Correlation view:
  - long ÷ short: what F1 shows;
  - long ÷ long: which of your longs is strongest;
  - short ÷ short: which of your shorts is weakest;
  - short ÷ long: F1's charts upside down, drawn lighter.
- **Each row** shows its place, its wins out of N − 1, and "against you" by Daily Ranks' rule (`sidesWith`): a long that
  loses to the rest of the book on balance, or a short that beats it.
- **Daily Ranks' newest place** sits beside each name when a My Book list exists, so the live grid and the nightly list
  can be compared.
- **Compute:** n(n − 1)/2 charts, one Pair Rank tile (a 40-name book is 780 charts, well under a second).
- **Caveat on the page:** Daily Ranks' P0 found no way of judging that predicted returns, and the page says so.

**Questions** (decided 2026-12-21: "go with your defaults"):
1. The rank is Daily Ranks' own, so the order is the nightly list's (not plain wins).
2. The mirrored short ÷ long block is shown lighter.
3. It is built before F2.

**Added the same day:** "can it also filter on the side or highlight given my book and weights discrepancies to what the
daily rank page/grid is outputting?"
- **Rows:** All | Longs | Shorts | Out of line. The columns stay the whole book.
- **Out of line** (highlighted amber) means any of:
  - the live order is against your side (`sidesWith`);
  - the nightly Daily Ranks list is against your side, read by the same rule on its margin;
  - the size Daily Ranks' rule gives the name's place differs from yours by more than its 0.25% band (add, trim, close).
- **Size by rank:** `planSizes` (`lib/dailySizing.ts`) on the Book's own long and short totals, so only the split within
  each side moves. Conviction is the place toward the side: a long near the top, a short near the bottom.
  - It leaves out what the Book doesn't hold: Daily Ranks' own-reading, volatility and volume limits. The page says so
    and points to Daily Ranks' Sizes tab.
  - Shown only when every ranked name has a Size %; otherwise the page asks for them.

### 12.1 As built

- **Kernel** (`lib/bookRatios.ts`):
  - `wholePayload`: every pair of the book in one Pair Rank tile.
  - `wholeCells`: the n × n grid. Below the diagonal a cell is its mirror turned round (call flipped, score negated) and
    keeps which way the judge read it.
  - `wholeRank`: Daily Ranks' `rankGroup`, with no own reading, no volatility and no cash line, so the order is the pair
    scores' alone. Names too short for the minimum bars are left unranked.
  - `wholeSizes`, `outOfLine`.
- **Run** (`lib/bookRatiosRun.ts` `runWholeBook`): scored in Pair Rank's worker pool, like F1.
  - Daily + weekly calls a cell up only when both are, and orders on the daily charts.
  - The leg chart is F1's (`legRatio`, factored out).
- **Page:**
  - `components/book/BookWholeGrid.tsx`: the table and tiles.
  - `ratioParts.tsx`: what both grids share (marks, spark, leg chart).
  - `BookRatioGrid` switches on the shape; BookMatrix now shows its shape switch in the Charts view too.
  - Book passes its Daily Ranks list (`daily`; none on a past date).
- **Order:** Rank order, or Longs, then shorts (each side in rank order, the four blocks apart).
- **Each row:**
  - place;
  - wins out of n − 1 (hover: Daily Ranks' won, lost and too close, and the average margin);
  - "Order says" with you, against you or too close;
  - the nightly list's place with "against";
  - your size → the size by rank, with add, trim, close or hold.
- **Tiles:** longs against you, shorts against you, sizes the ranking would change.
- **Tests:** `scripts/book-ratios.test.ts` (16), which covers:
  - each cell against its pair scored alone;
  - the order and margins against a hand-computed confidence-weighted mean;
  - the against calls;
  - an unranked short history;
  - sizes against the conviction formula;
  - the run end-to-end.
- **Local check** (synthetic book of 3 longs and 3 shorts, with a made-up nightly list): 30 of 30.

## 13. Find a new long or short (F2, built 2026-12-21)

The Book's fifth tab, **Find a long or short** (`book-tab-find`, `components/book/BookFind.tsx`), as §3.2 planned it.

- **Settings**, kept in `reit-viz:book:find-view`:
  - New short (the default) or New long;
  - the judge, the timeframe (daily, weekly, or both) and the pass share (60 to 100%, default 80%), as in F1;
  - hide names in the Book (on);
  - same sub-industry as a name on the other leg only (off). It reads the narrowest classification level, so with
    no classification nothing is searched, and the tab says so.
- **Pool:** the Book's own, the "Compare against" names and the book's.
  - Once the tab has been opened, the Book's one load asks for the ratio charts' history (`RATIO_HISTORY_DAYS`) for
    pool names too, not only the correlation window (`findOn` in its run key).
  - A big pool still waits for Run, and the tab says so.
- **Scoring** (`lib/bookRatios.ts`: `findPayload`, `findRows`, `rankFind`, `cellsUpFirst`; `lib/bookRatiosRun.ts`:
  `runFind`, `findSparks`):
  - A new short is each long ÷ the name; a new long is the name ÷ each short. Up is always good for the side sought.
  - Each cell is F1's: the same tiles, so a cell equals the matrix's for the same pair.
  - Candidates are scored in blocks of 48 across up to three of Pair Rank's workers. A newer run cancels between
    blocks, and the tab shows progress.
  - Strength is the judge's average score over the charts with enough history. A name with too little history is
    unclear on every chart, fails, and has no strength.
  - The ranking is passing names first, then the most charts up, then strength, then the name.
  - Names on the other leg are never their own candidates. Names without prices are counted as left out, and so are
    names on the other leg without prices.
- **Each row:**
  - place (sortable, which takes the table back to the finder's order);
  - name, company and sub-industry, with "in book · long/short" when book names are shown;
  - "n of m longs beat it" or "beats n of m shorts", with ✓ / ✗;
  - the strip: one 6-month chart per name on the other leg, going up first, each with its judge's reasons on hover;
  - strength;
  - ρ with the other leg: the mean of the Book's own correlations with each name on it (`candidateRho`, now kept by
    `computeBookCorr`; `candidateLegRho`);
  - $ ADV (90 sessions, `useWorkbookAdv`);
  - for a short, short interest (the workbook's, else FINRA's, marked ᶠ) and FINRA's days to cover;
  - the next earnings date and the days to it (FMP's calendar, amber within a week);
  - Add, which puts the name on the side searched, dated today. It is hidden on a past date.
  - Every data column sorts. 40 rows show, with "Show more".
- **A row click** opens its charts against every name on the other leg in book order, larger, with their 6-month
  move, R² and distance from the high. Each opens its ratio in Charts. "Open as a pairs wall" makes a Chart Wall of
  those ratios (price), and is off unless every name is a workbook name, since walls read workbook files.
- **The positions' new column**, "vs shorts" on longs and "vs longs" on shorts (`book-col-vsleg`):
  - the position's price return since it was added, minus the other leg's equal-weight average over the same days
    (each name from its own close at the entry to its last close by the position's last close);
  - signed for the side, cut at the as-of day in a past view (`vsOtherLegSince` in `lib/bookCorr.ts`).
- **Caveat on the tab:** a pass says the name has been on the right side of the other leg, not that it will stay
  there. Whether passing names go on to beat it is F3's test; Pair Rank's Validate found no judge that predicted the
  next month's ratio move on the workbook REITs.
- **Tests:** `scripts/book-ratios.test.ts` (21; 5 new):
  - both sides' cells equal F1's tiles read the other way;
  - the strong name passes as a long and the falling one as a short, while a short history fails with no strength;
  - the pass share at its edges, the ranking and the strip's order;
  - the run in blocks equals one block;
  - daily + weekly, a new long's run, cancel and an empty other leg;
  - the candidate ρ against the focus matrix and the neighbour lists, each name counted once;
  - `vsOtherLegSince` against a hand calculation with a missing bar.
- **Local check** (5210 verify client, 3 longs and 2 shorts, a manual pool of 8 with one unpriced and one 60 bars long,
  synthetic prices, ADV and earnings): 39 of 39. It checked both sides, the tallies, ranking, strips, thin history, ρ,
  ADV, earnings, the short interest columns, the detail charts' order and direction, sorting, 60%, Add, showing book
  names, same sub-industry empty, daily + weekly, the vs-leg column against a hand calculation, and no console errors.

## 14. F4: value for growth, and your HARSI pullback (planned 2026-12-22)

You asked for F4 with the defaults, and added your own way of picking a name (2026-12-22):

> "looking at the weekly HARSI … when it dips down to zero … goes from high to low and pulls back to zero but it still
> holds above a moving average or the moving average lines are up … corresponding that with a daily … the daily
> Heikin-Ashi is oversold, so maybe −20 or −40 or somewhere between 0 and −20. That weekly Heikin-Ashi maybe is
> starting to turn from red to green and it's kind of holding around 0."

Both go on the Find tab as a column and a filter each. Both are off as filters by default, and both columns show.
Then you asked (2026-12-22) for the HARSI to be one of the judges, for ranking the book in the grid and for finding a
long or short, and on Daily Ranks and Weekly Ranks too (§14.4, §14.5).

### 14.1 Value for growth (§3.4)

- **The reading:** "FFO yield + growth (NTM)" (higher is cheaper) and "PEG (P/FFO, NTM)" (lower is cheaper), each
  name's value on the day (the as-of day in a past view), from `POST /api/batch-metrics` in one request.
- **The column, "Value for growth":** the mean of the two percentile ranks across the workbook names in the pool and
  the Book (100 = cheapest for its growth), or the one that exists. "—" for a name outside the workbook.
- **The filter:** "Cheap for growth only" for a new long keeps the cheapest third; "Rich for growth only" for a new
  short keeps the richest third. `<ValuationAsOfChip>` shows the metrics' dates when the column has values.
- **Its record** is the growth-adjusted study's (`docs/growth-adjusted-study-results.md`): rank IC +0.072 (t 4.4) at
  3 months for yield + growth, +0.067 (t 3.2) for PEG, in both halves. The page says so, and says it is a record on
  the workbook REITs, not a promise.

### 14.2 Your HARSI pullback

Revised 2026-12-22, before any run, on your TradingView script ("Heikin Ashi RSI Oscillator", saved to your desktop):
the first version of this section read Charts' plain HARSI (the RSI of the Heikin-Ashi close, on a ±80 scale), which
is a different indicator. Yours is the alert engine's, Charts' "HARSI (alert version)":

- **The HARSI:** the RSI (14, Wilder) of the close, of the high and of the low, each less 50, made into Heikin-Ashi
  candles: close = (last bar's close-RSI + the higher of the high- and low-RSI + the lower + this close-RSI) ÷ 4, open
  = the mean of the last open and close (open smoothing 1), green when the close is above the open. Its scale is ±50,
  its overbought and oversold lines ±20, extremes ±30. "The HARSI" below is the candle's close.
  `scripts/harsi-setup.test.ts` holds the engine's candles to a line-for-line copy of the script's `calc_harsi`
  (equal to 1e-9 once its first 60 bars have passed; before that the engine's RSI warm-up differs from Pine's `na`).
- **Weekly** is the finished weeks by the one period rule (the week still forming is left out, as the script's
  "wait for the timeframe to close" does). **A pair** is the engine's ratio candles (high ÷ high, low ÷ low, each
  leg's own weeks divided), as Charts draws a pair.

**The setup, for a new long (a chart going up):**

1. **Pulled back to 0:** the last finished week's HARSI is between −10 and +10, and at least one of the 13 weeks
   before it closed at or above +20.
2. **Turning green:** that week's candle is green, and at least one of the 2 weeks before it was red.
3. **The trend holds:** that week's close is above its 20-week EMA, or the 10-week and 20-week EMAs are both higher
   than 4 weeks earlier.
4. **The daily is oversold:** the last daily candle's HARSI is at or below 0 (−20 is the script's oversold line).

**For a new short (a chart going down), the mirror:** the weekly HARSI between −10 and +10 after a week at or below
−20 in the 13 before; the candle red after a green one in the 2 before; the close below its 20-week EMA, or both EMAs
lower than 4 weeks earlier; the daily HARSI at or above 0.

**As a judge** ("Your HARSI pullback", in "What counts as going up"), on the Book's grid (long ÷ short), the whole
book (each pair, lower ÷ higher, the other way round turned over as for every judge) and Find:
- A chart is **up** when all four parts of the long setup hold on it, **down** when all four of the short one do,
  else **unclear**. Its score is the side with more parts, in quarters (+1 = the whole long setup), which orders the
  whole book's ranking and the finder's ties.
- It reads weekly and daily together, so the timeframe switch gives way to "Weekly + daily HARSI".
- The long leg ÷ short leg chart is an index of closes with no highs or lows: it is drawn, not judged, and says why.
- A cell opens the chart on Charts with the alert-version HARSI daily and weekly and the 10- and 20-week EMAs.

**On Find,** whatever the judge:
- An "Own HARSI" column for the side picked: "Setup" when all four parts hold on the name's own chart, else how
  many, with each part's numbers on hover; a click opens the name on Charts as above.
- A filter, "In your HARSI setup only".

**The server computes it** (`POST /api/harsi-setup`, `server/harsiSetup.ts`): each chart asked for, a name's own or
a pair's, on the bars `/api/chart-bars` answers with (the workbook's own for a name held on its prices), the last ten
years of them (the test holds the trim to the whole history's reading), cut at the as-of day. The rule is
`client/src/lib/harsiSetup.ts`, which the server, the test and the study share.

### 14.3 The HARSI test (fixed 2026-12-22, before the first run)

`scripts/study-harsi-setup.ts`, `verify-prod.yml what=harsisetup`. Read-only, counts and statistics only.

- **Universe:** prod's workbook names less the hidden ones, each on its own daily bars as Charts draws them
  (`/api/chart-bars`, else the workbook's OHLC).
- **Dates:** the last session of every week on the workbook's date axis, from the first where 10 names have a
  reading to the last with 63 sessions after it. Each chart is read at its last bar on or before that day (within 5
  sessions); its week is finished when its next bar is in another week.
- **Charts:** every name on its own; and every ordered pair of names (A ÷ B and B ÷ A are both read: neither is the
  other turned over exactly).
- **Outcome**, over 21 and 63 sessions from the next session's close (each chart's own bars):
  - a name in the long setup: its return minus the equal-weight mean return of every name with one that date; the
    short setup, that mean minus its return;
  - a pair in the long setup: the log change of its ratio; the short setup, minus that.
- **Statistic:** on each date with a chart in the setup, their mean outcome. The mean of those, and its Newey-West t
  (lag 4 at 21 sessions, 13 at 63), on all dates and on each half of them; the setups counted, and the share that
  beat 0.
- **Also shown, not judged:** the weekly parts alone (1 to 3), and the score's rank correlation with the names'
  outcomes on each date (how well ranking by parts did), with its t.
- **Verdict**, per chart kind (names, pairs) and side, at 63 sessions: "has worked" if t ≥ 2 in both halves, "worked
  backwards" if t ≤ −2 in both, "too rare to test" with fewer than 40 dates in the setup, else "no record either
  way". The pairs' verdict is the judge's record (beside "What counts as going up"); the names' is the Own HARSI
  column's (beside its filter).
- **What came before:** the November HARSI study (`docs/harsi-mtf-study-results.md`, Charts' plain HARSI) found the
  weekly green flip alone had no edge, and a weekly red flip while the weekly was in its top fifth (a dip in a hot
  name) +42 to +73 bp a month. Your setup is a different rule on a different HARSI; this test answers for it alone.

### 14.4 Daily Ranks (F4b, after F4 is live)

You asked for the judge on Daily Ranks too (2026-12-22). It becomes a ninth way of judging the pairs, "Your HARSI
pullback" (`lib/dailyHarsi.ts`, as built):
- Each pair's verdict on a day is the judge's score on its ratio chart. The chart is always the alphabetically
  first name ÷ the other, and the verdict is turned over where the list has them the other way: the HARSI of B ÷ A
  is near the mirror of A ÷ B's but not exactly, so this way the order a group's names come in changes nothing. Each
  name's reading against cash is its own chart's score (× 100, in quarters).
- Every day of the history and of the 10-year test is read as of that day: the candles up to it, its week counted
  once the market's calendar has no session left in it. That is what the Book's judge says when asked about that day
  (`scripts/harsi-setup.test.ts` holds the two equal).
- A pair counts as won (Daily Ranks' "beats") when its chart leans that way, with more of one side's parts than the
  other's (τ 0.1, as for the other eight). The list is ordered by the average score, so a full setup counts four times
  a single part. The Book's judge calls a chart up or down only on the full setup.
- The nightly worker loads each name's candles as Charts draws them, the bars the Book's judge reads
  (`loadHarsiCandles`, the one reader of Charts' bars outside Charts), from 2,520 sessions before the first day it
  needs, and computes in its own thread, about 7 to 11 ms a pair. At most 200 names (`maxNames`): 19,900 pairs take
  2 to 4 minutes.
- Its setup hash carries the rule (`harsiRecipeKey`), so it starts its own history. The other eight keep their hashes,
  and a test pins them.
- The method list shows this one's test (§14.3) where the others show their t. The editor's line under the methods
  keeps saying none has been shown to predict returns, and the setup's own 10-year test runs on its first night, as
  for any setup.
- Checked on prod with `verify-prod.yml what=dailyharsi` (`scripts/daily-harsi-check.ts`): the nightly code on the
  workbook's names, its newest list held to the Book's judge on the same day. Counts only; it saves nothing.

### 14.5 Weekly Ranks › Vs models and the Rank Matrix (F4c, as built)

Weekly Ranks is your own order; a judge can't rank it, but its Vs models view sets the app's rankings beside yours.
"Your HARSI pullback" joins them as a model, and as a Rank Matrix column (`RM_COLUMNS` key `harsi`, header "HARSI
pullback†"): names ordered by their own chart's score, + a quarter for each part of the long setup, − a quarter for each
of the short's.

- **Shown, never counted** (`NOT_COUNTED` in `lib/rankMatrix.ts`): Agreement and Split, the models' consensus
  (`consensusCols`) and Vs models' disagreements leave it out, so none of them, and none of their saved history, moves.
  The pages say "(not counted)" beside it, and why.
- **Today's cells are the Book's judge's** (`colHarsi` in `lib/rankMatrixRun.ts` asks `POST /api/harsi-setup` for each
  name's own chart, the candles Charts draws), so a cell is Find's Own HARSI.
- **Its month-end history** (`lib/harsiColumn.ts`'s `histHarsi`) reads each name on the last day of each finished month,
  on the research bars every other model reads, as Daily Ranks reads a day (`scoresOn`). Ten years of it go into Vs
  models' runs (button and nightly), so its line, its agreement with your order and its scorecard row are there from
  the first run. The Rank Matrix builds five years of it when you Validate, as for Seasonal and Analogs, and Validate's
  line for each ranking alone includes it.
- **No backtest t**: the column has no walk-forward record of its own; its header names its own test's verdict on names
  (§14.7: too rarely in a setup to test).

### 14.6 Checks

`scripts/harsi-setup.test.ts`: the candles against the script's `calc_harsi`; the weekly bars and the finished week;
each part at its edges on hand-made series, both sides; no look-ahead, for names and pairs; the server's trim; the
server's bars (a price answer's columns, the workbook's run-length series), its cut and its errors; the judge's tiles
in the Book's pair orders; the value percentile and its thirds; Daily Ranks' readings, pair order and ninth method
(F4b); the column shown and never counted, its cells and its month-end history (F4c). Then tsc, the deploy's tests on
an LF checkout, the local check, a prod probe, and the study on prod (`what=harsisetup`, `dailyharsi`, `rankharsi`).


### 14.7 The HARSI test's results (run 50942763529, 2026-12-22)

On prod's data, read-only (39 saved entries before and after, none changed): 71 workbook names (60 on the store's
bars, 11 on the workbook's), 4,970 ordered pairs, 873 week-ends from 2009-12-31 to 2026-09-18; 49 s.

| Charts | Side | Parts | Horizon | Mean outcome | t | 1st half (t) | 2nd half (t) | Weeks in setup | Setups | Beat 0 | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|
| names (vs the mean) | long | all four | 1 month | +0.20% | 0.27 | +0.41% (0.74) | +0.00% (0.00) | 37 | 51 | 47% | |
| names (vs the mean) | long | all four | 3 months | −0.74% | −1.13 | −1.51% (−2.00) | −0.01% (−0.02) | 37 | 51 | 39% | too rare to test |
| names (vs the mean) | long | weekly three | 1 month | −0.13% | −0.46 | −0.62% (−1.53) | +0.36% (0.94) | 228 | 509 | 48% | |
| names (vs the mean) | long | weekly three | 3 months | −0.37% | −0.52 | −1.27% (−1.73) | +0.54% (0.48) | 228 | 509 | 44% | |
| names (vs the mean) | short | all four | 1 month | +1.64% | 1.68 | −0.37% (−0.29) | +3.48% (5.52) | 21 | 30 | 67% | |
| names (vs the mean) | short | all four | 3 months | +3.89% | 2.81 | +1.24% (1.55) | +6.31% (6.74) | 21 | 30 | 63% | too rare to test |
| names (vs the mean) | short | weekly three | 1 month | +1.19% | 2.25 | +1.75% (2.23) | +0.63% (0.91) | 115 | 275 | 59% | |
| names (vs the mean) | short | weekly three | 3 months | +2.71% | 3.13 | +3.44% (2.55) | +2.00% (2.04) | 115 | 275 | 58% | |
| pairs (ratio) | long | all four | 1 month | +0.63% | 2.19 | +0.84% (2.28) | +0.41% (0.95) | 659 | 2,781 | 52% | |
| pairs (ratio) | long | all four | 3 months | +1.06% | 1.95 | +0.90% (1.38) | +1.23% (1.40) | 659 | 2,781 | 52% | no record either way |
| pairs (ratio) | long | weekly three | 1 month | +0.01% | 0.04 | +0.08% (0.26) | −0.06% (−0.16) | 861 | 26,262 | 52% | |
| pairs (ratio) | long | weekly three | 3 months | +0.59% | 1.06 | +0.15% (0.24) | +1.03% (1.13) | 861 | 26,262 | 52% | |
| pairs (ratio) | short | all four | 1 month | +0.30% | 0.93 | +0.65% (1.72) | −0.05% (−0.11) | 555 | 1,976 | 52% | |
| pairs (ratio) | short | all four | 3 months | +0.65% | 1.18 | +0.87% (1.27) | +0.42% (0.50) | 555 | 1,976 | 53% | no record either way |
| pairs (ratio) | short | weekly three | 1 month | +0.09% | 0.40 | +0.23% (0.76) | −0.04% (−0.11) | 840 | 18,322 | 52% | |
| pairs (ratio) | short | weekly three | 3 months | +0.85% | 1.48 | +0.46% (0.72) | +1.25% (1.31) | 840 | 18,322 | 53% | |

The score's rank correlation with the names' outcomes: −0.003 at 1 month (t −0.34) and −0.002 at 3 months (t −0.21),
on all 873 weeks: ranking names by how many parts hold has said nothing.

**Read:**
- **The judge (pairs): no record either way, on both sides.** Charts in the long setup went on up 1.06% over 3
  months on average (t 1.95), and the halves agree in sign (t 1.38, 1.40), but neither reaches 2. The page says so.
- **The Own HARSI column (names): too rare to test.** In 17 years the 71 names were in the long setup in 37 weeks and
  the short in 21. The short's +3.89% (t 2.81) rests on 30 setups, with one half at 1.55.
- **Shown, not judged:** on single names, the short side's three weekly parts alone (back to 0 from below −20, turning
  red, under a falling trend) were followed by the name trailing the mean by 2.71% over 3 months, t 2.55 and 2.04 in
  the halves. It is one of the 16 rows, and the rule judged only the full setup, so this is not a result; it is a rule
  that could be fixed and tested on its own, forward, before anything leans on it.
- What came before agrees: the November HARSI study found no edge in the weekly turn alone.

**On Daily Ranks (F4b, `verify-prod.yml what=dailyharsi`, run 50948662403, 2026-12-22).** The nightly code ranked the
71 workbook names with it in 35 s (61 lists, a new setup's first night; about 11 ms a pair, so 200 names in about
4 minutes). Its newest list (2026-12-21) equals the Book's judge on that day: all 71 own readings, and all 71 margins
(largest gap 0.00). The judge read all 2,485 pair charts; 2 were in a full setup. Read-only: 39 saved entries before
and after.

A setup's own 10-year test, the one the other eight took in daily-ranks-plan §3.1 (120 month-ends, Dec 2016 to Nov
2026): the list against the next month t 1.03, the next three months t 0.24; top fifth − bottom fifth +0.26% a month
(t 0.81); own chart up − down +0.27% a month (t 1.07); sized by rank, +0.15% a year after costs (t 0.10). None near 2,
like the eight (best 0.77). The method list shows 1.03 beside the others' t.
