# MA extension & HARSI-flip relative-performance study — plan

Status: PLAN + first offline run (2026-11-18). Results: `docs/ma-extension-study-results.md`.

## 1. The questions (long/short framing)

1. **Extension.** Two stocks are both above a moving average, one by 2–4 %, one
   by 10 %+. Which does better from here?
   - "Room to run": the near one outperforms.
   - "Momentum": the extended one outperforms.

   The same question asked in time instead of distance: a stock that **just
   crossed** above its MA vs one that **crossed many bars ago**.
2. **HARSI flip × MA side.** Two stocks both flip to a green HARSI candle; one
   is below its MA, one above. Which outperforms?

Both are *relative* questions. The answer is measured as return versus the rest
of the universe (and versus sub-industry peers), never as raw return, so a
rising market doesn't flatter either side.

## 2. Can the app do this today?

Partly. No existing page answers either question directly.

| Tool | What it can do | Gap |
|---|---|---|
| Ranking › Validate | cross-sectional IC / quintile buckets of a composite, walk-forward | ranks workbook metrics only; "% above MA" and "bars since cross" aren't metrics |
| Pair Rank › judge builder + Validate | per-pair rule judges (source → indicator → rule), walk-forward | judges a *ratio* chart's indicator, not "A's MA state vs B's MA state" |
| HARSI Optimizer › MTF Deciles | HARSI RSI deciles → forward returns, cluster-robust t | no MA-side split, no flip event |
| Event Lab › Event Study | condition → forward returns, single name or pair | conditions are σ / 52-week / gap / calendar. No MA distance, no HARSI, no cross-section |
| MA Slope, MA Crossover Optimizer | per-name MA signals | per-name absolute returns, not relative |

So this first run is an offline script that uses the app's own engines
(`lib/maEngine.ts` for all 12 MA types, `lib/harsi.ts` for HARSI with the
app's defaults), on the app's universe.

## 3. Data

- Universe: the active-mode workbook names, US listings only (the `-GB` London
  names are dropped so one market drives the cross-section).
- Prices: daily OHLC + dividend-adjusted closes from the app's Yahoo endpoint
  (`/api/yahoo-prices/:t`), 2010 → today. Signals and returns both use
  dividend-adjusted prices. Without that, ex-dividend drops would fake
  "below MA" readings, and high yielders would look like losers.
- Caveats:
  - **Survivorship**: today's names only.
  - **Small universe** (~70 names), mostly REITs plus utilities.

## 4. Method

Sampling: every 5th trading day (weekly) from 2011 on, after MA warm-up.
Forward returns are measured from the **next day's close** (no same-bar
look-ahead), over 5 / 21 / 63 trading days.

**Relative return** = the name's return minus the equal-weight universe mean
that week (and a second version minus its sub-industry mean, for groups of ≥ 3).

### Study 1 — extension and time since cross

For every MA type (12) × length (10, 20, 50, 100, 200):
- `dist` = close ÷ MA − 1 (%).
- `age` = bars since close last crossed the MA (signed: + above, − below).

Analyses:
- **A. Rank IC.** Each week, the Spearman correlation of `dist` with the next
  return. Report mean IC, Newey-West t (lag = horizon in weeks), % of weeks
  positive, and early/late halves (2011–2018 vs 2019–now). The full grid is
  12 × 5 × 3.
- **B. Distance buckets.** Above-MA buckets 0–2, 2–4, 4–7, 7–10, > 10 % (and the
  mirror below). Mean weekly relative return per bucket, NW t.
- **C. The pair test, as asked.** Each week, every pair where A is 2–4 % above
  and B is ≥ 10 % above the same MA. Report the share of pairs where B beats A
  and the mean B − A spread (week-averaged, NW t). A same-sub-industry-only
  version mirrors how a pair would actually be put on.
  Because 10 % is extreme for a 20-day MA but routine for a 200-day, there is
  also a **scale-free** version: within each week, the top third vs the bottom
  third of the above-MA names by `dist`.
- **D. Time since cross.** Above-MA names: fresh (≤ 5 bars since the cross) vs
  established (≥ 40 bars). Same spread / win-rate stats.
- **E. Is it just momentum?** A weekly cross-sectional regression (Fama-MacBeth)
  of the next relative return on z(`dist`) and z(past 63-day return). Does
  distance say anything once trailing return is known?

### Study 2 — HARSI flip × MA side

- Event: the HARSI candle turns green (Heikin-Ashi RSI close > open today, not
  yesterday), app defaults (RSI 7, candle 14).
- Split: close above vs below the MA (SMA / EMA / HMA / KAMA × 20 / 50 / 200),
  and by how far.
- Forward relative return from the next close, at 5 / 10 / 21 days.
- Statistics: cluster-robust t over calendar blocks of 2 × horizon pooled across
  names (the HARSI Deciles method).
- Pair version: names that flip green within the same 5-day window, one above
  and one below → share of pairs where the above-MA one wins, and the mean
  spread.
- Mirror: flips to red, for the short side.

### Guarding against fooling ourselves

- Many cells are tested. Each grid reports how many cells clear |t| > 2 vs the
  ~5 % expected by chance, and a cell only counts if both halves agree in sign.
- Overlapping horizons: weekly sampling + Newey-West / block clustering.
- Effect sizes are reported in bp per horizon, next to the t-stats.

## 5. Building it into the app (proposal, after the results are read)

A **Technical Relative Study** tab (home: Research hub, or Ranking › Validate
gains "technical features"):

1. **Feature library.** Add `% from MA(type, length)`, `bars since MA cross`,
   `HARSI state / flip`, `MA slope` as rankable point-in-time features (computed
   from prices in the existing rankValidate worker), so Ranking › Validate can
   score them like any metric: IC, buckets, walk-forward, train/test.
2. **Pair judge.** Add an "A vs B technical state" judge to Pair Rank (e.g.
   "long the leg nearer its 50-SMA when both are above"), so it gets Pair Rank
   Validate and the nightly alert for free.
3. **Event × state.** Add a HARSI-flip event and an MA-side condition to Event
   Lab's condition vocabulary, with a cross-section "relative to universe"
   return option.
4. Each piece gets parity tests against this script's numbers.

Which of these is worth building depends on what the study finds.
