# Daily Ranks: every pair and every stock, ranked each night, with sizes — plan

**Date:** 2026-12-09 · **Status:** §11 decided 2026-12-09 (all
as recommended). P0 done 2026-12-09 (§3.1): no way of judging passed. Default judging chosen
2026-12-09: **Ride relative strength, averaged over five days**. P1–P4 built and checked locally
2026-12-10 (§14), and P5 the same day except the phone summary (off, §11). Deployed 2026-12-10 (`992231a1`) and checked on prod.

## 1. The ask

> "A big part of my long short equity portfolio construction is force ranking my book or
> universe/basket daily to see how much capital I should put in each. A logical way to do this is
> through comparing all the pairs where order does not matter. Then I also want an absolute ranking
> for each stock, up or down and to what degree. I want a way in the app to auto rank daily on both:
> all the pairs distilled into a 1...N list, and then on an absolute basis by itself. I want the
> feature to be able to select any group of stocks and save it."

That is five things:

1. **Pair rank:** every pair in the group compared once, distilled into one 1..N list.
2. **Absolute rank:** each stock on its own, up or down, and by how much.
3. **Automatic:** both lists are ready every trading day without pressing anything.
4. **Any group, saved:** the Book, a basket, a sector, a filter, or names you type.
5. **The purpose:** how much capital each name should get.

## 2. What exists, and what is missing

| Piece | Today | Gap |
|---|---|---|
| **Pair Rank** (`/pair-rank`) | Scores every pair once and distills 1..N. A/B and B/A give the same answer by construction. | Runs only when you press Run. A daily history exists only for days you ran it. Nothing says how much to own. |
| **Pair Rank alert** | Runs nightly on the server (`lib/pairRankAlert.ts`) | Keeps only the names at the top and bottom edge, not the list |
| **"Chart says"** | Nightly up/down reading per stock on about 20 tables | Whole numbers from −5 to +5, so dozens of names tie. It's a trend state with no size of move. |
| **Weekly Ranks** | Your own hand-made order, per basket or Book | Manual by design |
| **Vs models** (in Weekly Ranks) | Runs eight models nightly on your rankings | Doesn't include the pair comparison. The readings are only for checking your order. |
| **Rank Matrix** | Eight rankings side by side | Runs on demand, relative only |
| **Liquidity Capacity** | The largest position each name's volume supports, with your tiers (5 / 2.5 / 1.5% of $3B) | Not connected to any ranking |
| **Long/Short Book** | Longs and shorts with a size in % | Nothing suggests a size |

So the comparison engine, the nightly machinery, the group picker, the liquidity limits and the
Book are already there. **New work:** saved setups that run themselves, a graded absolute
reading, the sizing step, a stored daily history, and one page that shows it all.

## 3. What I measured before writing this

I ran Pair Rank's own code over locally cached prices: 227 US names, 112 of them real estate, 119
month-ends over the past 10 years. These are today's names only, before costs, and price judges only.

**1. With trend judging, "against each other" and "on its own" give nearly the same order.** Average
rank correlation between the two lists is 0.95, where 1.00 is identical. So a second list built the
same way mostly repeats the first. What the absolute side really adds is **where zero falls** (is #3
of 74 rising, or only falling slower?) and **how far** from zero each name is. The page is designed
around that. With "Fade the extreme" the two lists do differ (0.58).

**2. No price method ranked stocks reliably.** A t-statistic needs to be about 2 or more to mean much:

| Judging (real estate, 112 names) | Ranks vs next month: t | Ranks vs next 3 months: t | Sized by rank, per 3 months |
|---|---|---|---|
| Ride relative strength | 1.04 | 1.32 | +0.61% (t 1.36) |
| Catch the break | 0.26 | 0.98 | +0.26% (t 0.83) |
| Fade the extreme | −0.79 | −1.24 | −0.34% (t −0.97) |

Riding strength was best and fading was worst. That matches the 10-year Pair Rank test on your workbook
REITs, where the top 10 relative-strength pairs made 8.6% a year (t 1.7) and the faded pairs lost 9.6%
(t −3.1).

**3. The absolute up/down call did no better.** Real estate names called Up rose the next month 51.8% of
the time, names called Down 56.1%, and all names 52.4%. Up beat Down by 0.11% a month (t 0.16).

**What this means for the plan**
- The nightly ranking is worth having as a consistent, dated discipline. **On this evidence it isn't yet
  a reason to move capital by itself.**
- Valuation, estimate revisions and blends weren't tested here, because that data isn't on this machine.
  P0 tests them on prod before a default is chosen.
- Until something scores better, sizes are suggestions only, and the expected move in §5.2 will mostly
  show the group's average month.

**4. Speed is fine.** About 0.04 ms a pair on this PC: 2,775 pairs in 0.1 seconds, 26,796 in 1.1. Prod has
been about four times slower on a similar job, so 74 names should take under a second of scoring, and
1,000 names a minute or two. Loading prices will take longer than the ranking.

### 3.1 P0, on prod's data (2026-12-09)

71 workbook REITs (FactSet, 5 hidden ones left out), 2,485 pairs, 119 scored month-ends from Dec 2016 to
Oct 2026. Returns include dividends and start at the close after the ranking. The eight methods and the
pass rule were fixed before the run: t ≥ 2 on next month's ranks, the same sign in both halves, and
p ≤ 0.10 after allowing for eight tries. Script: `scripts/daily-ranks-evidence.ts`. It finds a planted
signal in made-up data, finds nothing in noise, and gives the same scores with later data cut off.

| Judging | Next month: t | 1st half / 2nd half | Next 3 months: t | Sized by rank, a year, after costs | Up − Down on its own, a month | Traded a month |
|---|---|---|---|---|---|---|
| Ride relative strength | 0.77 | 1.40 / −0.64 | 0.90 | +0.4% (t 0.16) | +0.25% (t 0.50) | 29% |
| Catch the break | 0.28 | 0.13 / 0.29 | 0.91 | −1.0% (t −0.47) | +0.76% (t 1.67) | 70% |
| Fade the extreme | −0.28 | −1.03 / 1.07 | −0.73 | −0.9% (t −0.45) | +0.16% (t 0.47) | 39% |
| Cheap vs own history | −0.24 | −0.75 / 0.57 | −0.97 | −1.6% (t −0.79) | −0.40% (t −1.27) | 29% |
| Cheaper outright | 0.48 | −1.01 / 1.79 | 0.49 | +1.3% (t 0.47) | none (needs a second stock) | 8% |
| Estimates rising | 0.66 | 1.15 / −0.41 | 0.13 | −2.1% (t −0.90) | −0.28% (t −0.82) | 29% |
| Strength + estimates | 0.72 | 1.38 / −0.68 | 0.53 | −1.4% (t −0.54) | −0.23% (t −0.46) | 30% |
| Strength + value + estimates | 0.76 | 0.40 / 0.65 | 0.65 | −0.8% (t −0.35) | −0.28% (t −0.57) | 34% |

- **None passed.** The best p after eight tries is 0.95. Ranking within property type only: t −0.45 to 1.23.
- **What it can't say.** The test is only fine enough to catch an edge about 2.6 times the best one seen,
  so a small edge could be there unseen. These are also today's names only.
- **Expected move (§5.2):** the amount per point was zero in 82 or 83 of 83 months for every method, so
  every name would show the group's average month.
- **Sizing:** sizing by rank did no better than equal sizes, and neither the absolute check nor
  volatility scaling made a measurable difference.
- **Averaging the score over five days is worth doing.** With the 0.25% band it cuts Ride relative
  strength's trading from 6.5% to 2.7% of the book a day, with the same result (t 0.77 both ways).
- **The Book wasn't tested.** It holds 4 names on prod. The largest saved basket of up to 120 names stood
  in, but 71 of its 74 names are the workbook's, so it's the same test again, not a second one.
- Earnings drift, ratings and short interest weren't among the eight.
- Nothing saved on prod changed (42 settings, workspaces and baskets, before and after).

## 4. The design in one paragraph

A **setup** is a saved group plus how to judge it. Every trading night the server works out who is in
the group, compares every pair, ranks the names 1..N, reads each name on its own, turns both into a
suggested size, and stores the lot. The page opens on last night's result straight away. Nothing is
computed in the browser unless you press Run now.

## 5. How each number is made

### 5.1 Pair rank

- For N names there are N × (N − 1) ÷ 2 pairs: 74 names = 2,701 pairs. Each is scored once, from
  −1 to +1, on the A ÷ B series, by Pair Rank's own code (`scorePairChunk`).
- A name's **pair score** is its average margin over all its pairs. Sorting it gives 1..N. This is
  Pair Rank's default ("mean margin"); its other two ways of counting stay available.
- Shown next to the rank:
  - **Won–lost:** pairs won, lost and too close to call.
  - **Range:** the best and worst place the name gets when each judge ranks alone, such as "#5
    (3–14)". A wide range means the judges disagree, so the exact place means little.
  - **Change** since yesterday and since a week ago.
- **All pairs, or within a group level.** "Within subindustry" compares offices only with offices.
  Both exist in Pair Rank, and a setup stores which one it uses.
- **The same numbers as Pair Rank.** The run in `lib/pairRankAlert.ts` is split so it returns the full
  result. The page, the alert and this job then share one calculation, and a test holds them equal.

### 5.2 Absolute rank

**Direction and score.** The same judges read each stock against **cash**, a flat line, instead of
against another stock. The result runs from −100 to +100:

| Score | Reading |
|---|---|
| +50 and above | Up |
| +20 to +50 | Lean up |
| −20 to +20 | Flat |
| −50 to −20 | Lean down |
| −50 and below | Down |

The words are the ones "Chart says" already uses. The cut-offs are fixed up front, not fitted.

- Price judges read the stock's own price. Valuation and estimate judges read its own multiple or
  estimate against its own history.
- A few judges mean nothing without a second stock, such as "calmer than the other name". They sit
  out, and the page says how many judges took part.

**Degree.** A score isn't a size of move, so each name also gets:
- **Expected move** over the next month, in percent, with 3 months alongside.
- **Usual range** for that horizon, from the stock's own 60-day volatility.

The expected move comes from what followed similar scores in the past: the average month for the
group, plus an amount per point of score. That amount is estimated only from earlier dates and
pulled toward zero when the evidence is thin. **If scores haven't predicted moves in this group, the
amount is zero.** Every name then shows the group's average month, with "score has not predicted
moves here" beside it. The page never turns a weak signal into a confident percentage.

**The cash line.** In the pair list, a line marks where cash would rank, such as "cash would be #41
of 74". Names above it point up by themselves, and names below point down. It puts both answers in
one list: #3 of 74 but below the cash line means "best of a falling group".

**How this relates to "Chart says".** That column stays as it is everywhere. Here it is an optional
column, off by default, because the two agree closely under trend judging (§3).

### 5.3 Reading the two together

| | Points up on its own | Points down on its own |
|---|---|---|
| **High in the pair list** | Own it: the full size | Best of a weak group: own it against a short, at a smaller size |
| **Low in the pair list** | Weak in a rising group: use as the short side of a pair, at a smaller size | Short it: the full size |

The page draws this as a scatter: pair rank across, absolute score up, one dot per name, coloured by
your Book side. Names in a corner that contradicts your position stand out.

### 5.4 Suggested size

Sizes are percent of the book, long and short counted together, so they add up to your gross target.
Six steps, all shown on hover for each name:

1. **Side.** For the Book, your side stays yours. For any other group, the pair rank picks it: top
   half long, bottom half short, and nothing for names too close to call.
2. **Conviction, 0 to 1.** For a long, its percentile in the pair list. For a short, 100 minus it.
3. **Absolute check.** Agrees × 1, flat × 0.75, disagrees × 0.5.
4. **Volatility.** × the group's median volatility ÷ the name's, held between 0.5 and 2, so a jumpy
   stock doesn't get the same dollars as a calm one.
5. **Scale and cap.** Scale each side to its target. No name goes above the smaller of your maximum
   position and what its trading volume supports (Liquidity Capacity's own calculation). Whatever a
   cap cuts off is spread over the rest of that side.
6. **Leave small changes alone.** If the suggestion is within 0.25% of the book from what you hold, it
   says Hold. Otherwise daily noise in the ranks would have you trading every day.

Example with made-up numbers: a long side of 10%, a 5% maximum, and a group median volatility of 22%.

| Name | Percentile | Own direction | Volatility | Raw weight | Scaled | After the 5% cap |
|---|---|---|---|---|---|---|
| A | 95 | agrees (× 1) | 20% (× 1.10) | 1.045 | 6.07% | **5.00%** |
| B | 70 | disagrees (× 0.5) | 20% (× 1.10) | 0.385 | 2.23% | **2.84%** |
| C | 40 | agrees (× 1) | 30% (× 0.73) | 0.293 | 1.70% | **2.16%** |

**Why not jump straight to your 5 / 2.5 / 1.5 tiers?** With tiers, slipping from #10 to #11 can cut a
position in half overnight. Sizes that slide with conviction avoid that. The tier each size falls in is
shown beside it, and "Size by tier" is an option in the setup.

**It never touches the Book.** The page shows current size, suggested size, the change and the reason.
Copying sizes into the Book is a button with a confirmation, and it saves a Book snapshot first.

## 6. Setups: any group, saved

A setup holds a name, a group, how pairs are judged, the sizing settings, and whether it runs daily.

**Groups you can pick:**

| Group | Follows changes? |
|---|---|
| Long/Short Book: all, longs, shorts | Yes, read every night |
| A saved basket | Yes |
| A sector, subindustry, country, exchange or your own tag | Yes, by rule |
| Any mix of filters ("US apartments, top 50 by volume") | Yes, by rule |
| Names you type or paste | Saved as a basket, so there is one copy of the list |

- The picker is the one Weekly Ranks and Breadth use (`UniversePicker`), plus "Build a group…", which
  opens the existing filter control (`GroupScopeControl`).
- Before saving, it shows what you're about to run: "74 names · 2,701 pairs".
- **Limit: 1,000 names** for all-pairs (499,500 pairs). Pairs grow with the square of the names:
  the whole Global Universe would be about 37 million. Above the limit it asks you to narrow the group
  or compare within a level. It never trims the list silently.
- **How pairs are judged:** Pair Rank's four presets, or any composite you've saved there. The setup
  keeps its own copy, so editing a composite later doesn't silently change the history. "Update from
  Pair Rank" refreshes it.
- **First setup made for you:** "My Book", on the whole Book. It starts switched off until you confirm.

## 7. The page

A new page, **Daily Ranks** (`/daily-ranks`), next to Weekly Ranks in the Cross-Section menu.

**Top bar:** setup picker · New · Edit · "Closes of Dec 9 · run 6:05 PM" · Run now · CSV.
Setups that use a multiple also carry the standard price-and-estimate dates (`ValuationAsOfChip`).

| Tab | What it shows |
|---|---|
| **Today** | The table (below), the cash line, and the scatter from §5.3. A switch shows the two lists side by side instead. |
| **Sizes** | Current, suggested, change and reason per name. Totals for long, short, gross and net. Sector tilt. Highly correlated names on the same side. |
| **Over time** | Each name's pair rank or absolute score by day (Weekly Ranks' chart), and what moved most this week |
| **Track record** | Whether the lists have worked (§9) |

**Today's columns:** pair rank · change 1 day / 1 week · range · won–lost · absolute rank · reading and
score · expected move and usual range · Book side and size · suggested size. Group-by, column filters,
sorting and column hints work as on the other ranking pages.

**Click a name** to see why:
- its strongest wins and losses;
- what each judge said;
- what set its size;
- links to the pair's chart, Pair Rank on the same group, Charts, and Create alert.

**Names that couldn't be ranked** are listed with the reason: "too little history", "prices stop Dec 4".
They are never dropped quietly or ranked on old prices.

## 8. How it runs

**When**
- **6:05 PM New York in winter, 7:05 PM in summer** (23:05 UTC), on trading days, after the day's
  closes are added at 22:15 UTC. It waits for that update to finish.
- **Again at 10:00 UTC** for setups holding names that trade outside the US, and for any setup that was
  missing a close the evening before.
- **After a restart,** if the latest trading day's run is missing.

**Where.** A worker thread on the server, as "Vs models" and "Chart says" do, one setup at a time. The box
has 4 CPUs and 8 GB shared with the alert stack, so setups never run side by side.

**Storage.** Two tables in viz's SQLite database, which the deploy already backs up:
- `daily_rank_setups`: the saved setups.
- `daily_rank_runs`: one row per setup, day and data mode, with every name's numbers compressed. A
  74-name run is a few KB, so years of history stay small.

Tables rather than a saved-preferences blob, because the history grows every day and the server is its
only writer. That also means an open tab can't overwrite it.

**Rules the history follows**
- A run is stamped with the date of its closes, not the clock.
- Changing a setup's judging starts a new stretch of history. Ranks from two methods are never compared
  as if a stock had moved.
- A new setup is filled in with the past 60 trading days straight away (weekly points above 200 names,
  to keep it to a few minutes), marked **rebuilt**. Rebuilt days
  use today's members, so they flatter the record, and the track record keeps them apart from live ones.
- Bloomberg and FactSet modes keep separate histories, like the rest of the app.

**New files**

| File | Job |
|---|---|
| `client/src/lib/dailyRank.ts` | Pure: matrix → ranks, cash readings, ranges |
| `client/src/lib/dailySizing.ts` | Pure: ranks → sizes, caps, reasons |
| `client/src/lib/dailyRankRecord.ts` | Pure: score → expected move, live and rebuilt record |
| `client/src/lib/pairRankAlert.ts` | Split so the full result is available; the alert's output is unchanged |
| `server/dailyRanks/{index,worker}.ts`, `workerDev.mjs` | Schedule, storage, API; a build entry beside the other workers |
| `client/src/pages/DailyRanks.tsx`, `components/dailyRanks/*` | The page |
| `client/src/lib/hints/dailyRanks.ts` | Column and control hints |

**Two server gaps to close**
- The nightly alert code resolves baskets and classification filters, but not your own tags or the Book.
  Both need adding to the shared resolver.
- Book size, tiers and volume settings live in the browser (Liquidity Capacity). The setup stores its
  own copy so the server can read them.

## 9. Track record: does it work?

This decides how far to trust the sizes, so it's part of the feature and not an extra.

- **Pair list:** did higher-ranked names beat lower-ranked ones over the next week, month and 3 months?
  Rank correlation, and top fifth minus bottom fifth.
- **Absolute list:** of the names called Up, how many rose, against the share of all names that rose?
  Plus expected move against actual move, by score band.
- **Sizes:** a paper book holding the suggested sizes from the next close, after trading costs (10 basis
  points a side by default), against an equal-weight book of the same names and against your Book.

Every figure carries its t-statistic (Newey–West) and the number of months behind it, and live days are
always shown apart from rebuilt ones. Until a setup has six months of live history, the tab says it's too
early to judge.

## 10. Phases

Each phase ships on its own and is checked on prod before the next starts. Nothing deploys without your
go-ahead.

| Phase | What you get | Done when |
|---|---|---|
| **P0 Evidence** | The §3 test repeated on prod's data, over your Book and the workbook REITs, adding valuation, estimates and a blend of judges. **Then I stop and show you the numbers**, and we set the default judging together. | You've picked the default |
| **P1 Engine and nightly job** | Setups, the run, the tables and the schedule, with no page yet | The stored order equals Pair Rank's for the same names; reversing the input order changes nothing; no future data leaks into a past day |
| **P2 Page** | Setup picker and editor, Today tab, name detail, CSV | Every cell equals the stored run; works at three window sizes and in both themes |
| **P3 Sizes** | The Sizes tab and the copy-to-Book button | Sides add up to target, no cap is broken, and the reasons match the arithmetic |
| **P4 History and record** | Over time and Track record tabs, 60-day fill-in | Recomputed independently from raw prices |
| **P5 Connections** | A Daily Ranks line in Weekly Ranks › Vs models, the daily rank as a column on the Book, and an optional phone summary | — |

Prod checks must refuse every write, now including `/api/daily-ranks`, and compare your saved data
before and after.

## 11. Decisions

Taken 2026-12-09: "go with defaults", so the Recommended column is what gets built.

| # | Question | Recommended | Alternative |
|---|---|---|---|
| 1 | Where does it live? | Its own page, Daily Ranks | A tab in Weekly Ranks, which already has eight views and is about your own order |
| 2 | Does the rank pick the side for names in your Book? | No. Your side stays, and a name ranked against you is flagged and sized small | Yes, it can suggest flipping |
| 3 | What are sizes a percent of? | Gross book (long + short = 100%), as in Liquidity Capacity, at $3B | Capital, with gross above 100% |
| 4 | Net exposure target | 0%, dollar neutral | A number you set, or a band |
| 5 | Largest position | 5%, your Core tier | Another number |
| 6 | When the absolute reading disagrees | Half size | Zero, or ignore it |
| 7 | Main horizon | 1 month, 3 months alongside | 1 week |
| 8 | Phone summary each evening | Off until you've used the page for a while | On: new names in the top and bottom five, and any flips |

**Still to check for decision 3:** the Book page labels the sizes you type as percent of capital. If
yours are percent of capital and not of gross, tell me, because current and suggested sizes have to use
the same base to compare.

## 12. Risks

- **A clean list can look more certain than it is.** That is why the range, the t-statistics and the
  zero-evidence rule are on the page from the first version.
- **Ranks move from day to day.** The 0.25% band and gradual sizes hold trading down. P0 also measures
  turnover, and whether averaging the score over five days cuts it without hurting results.
- **Correlated names.** Ten apartment REITs at the top are one bet, not ten. The Sizes tab shows it but
  doesn't correct for it. Optimizing for correlation would be a later step, once the ranks have a record.
- **Today's members only.** Rebuilt history can't know which names have since disappeared, so it looks
  better than it was. Only live days settle the question.

## 13. Left out on purpose

- Placing trades or changing the Book without a click.
- A new scoring method. Judging stays in Pair Rank, where you can already build your own.
- Intraday ranking. Run now uses the latest stored close.
- Changes to "Chart says", Weekly Ranks' order or Rank Matrix's columns.

## 14. As built (2026-12-10)

**On prod since 2026-12-10** (`992231a1`). Checked signed in, refusing every write: the routes are locked without
a login, the nightly run is armed for 23:05 UTC, the start screen and editor work up to Save, every tab, the Book
column and the Vs models line draw a list handed to the test browser only, and no store changed. No list was saved
on prod, so the first nightly run and its time there are still to be checked. Found: the "whole workbook" button
counted a hidden stock (72, where 71 are ranked); fixed after the deploy, goes out with the next one.

Built on branch `feat/daily-ranks`: the nightly job, the page (Today, Sizes, Over time, Track record), the
record and the 10-year test. From P5, the Vs models line and the Book column are built; the phone summary
stays off until you ask for it (§11).

**On other pages** (`lib/dailyPlaces.ts`, `GET /api/daily-ranks/places` = every list's newest places)
- **Long/Short Book:** a "Daily rank" column on the live book: the place, an arrow for the stock's own
  reading, and "against you" when the list argues with your side. A past date has no column.
- **Weekly Ranks › Vs models:** Daily Ranks next to the models, in today's table, the chart over time and
  "Who was right". It isn't stored with the models' readings and isn't in their consensus. A reading only
  gets a list made on or before its date (up to a week older, since large groups are filled in weekly).
- **Which list:** one of the same group if it holds at least half the names, else the one holding the most,
  then the smallest. You can pick another. With no lists, both pages look as before.

**Different from the plan above**
- **Judging:** a setup offers the eight ways P0 tested, plus your saved Pair Rank composites. Five-day
  averaging is on by default, with "the last close alone" as the other choice.
- **The 10-year test** runs per setup with its first list, then every four weeks, or when the group grows
  or shrinks by a fifth. It uses each month-end's own comparison, without the five-day average. Groups
  past about 570 names get no test (too many pairs).
- **Filled-in days** are capped by work: 60 days up to 200 names, weekly above that, fewer for larger
  groups. They are shown apart and never given a verdict.
- **"My Book"** is a one-click button, not made for you.
- **Pair Rank's manual overrides** aren't applied, and only daily bars are used.
- **Sizes are worked out on the page** from the newest list, the Book and Liquidity Capacity's settings.
  The targets, the limits and the switches are kept with the setup (`spec.sizes`, outside the history hash).
- **Added to Sizes:** "Only names in my Book", a message when every name on a side is at its limit (the
  ranking then decides nothing), and a button that lowers both targets when one side can't fill, so the
  net stays where you asked.
- **Copy to my Book** changes sizes of positions already held. It never adds, removes or switches one.
- **Left out of Sizes:** "Size by tier" (the tier is shown instead), and the live paper book of §9. The
  10-year test has a monthly paper book instead (sized by rank against equal sizes). The live one can be
  computed later from the stored lists, so waiting loses nothing.

**Checked**
- `scripts/daily-ranks.test.ts` (50 tests, in the deploy's test list): the order equals Pair Rank's for all
  eight methods, input order doesn't matter, no later data reaches a past day, sides fill to target and no
  limit is broken, and the §5.4 example comes out as written.
- The record and the paper book give the same figures as `scripts/daily-ranks-evidence.ts` on made-up data.
- The production build ran the nightly job by itself on 124 real REITs and fresh closes, with the login on.
- Time on this PC: 124 names 4 s a night, 26 s with the 10-year test; 395 names 25 s and 4 minutes.
  Not yet timed on prod.

**After deploying**
- `verify-prod.yml` reads, and a read-only look at the page (refuse every non-GET).
- The first nightly run on prod: its time, and that the lists are marked live.
