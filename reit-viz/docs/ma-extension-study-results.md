# MA extension & HARSI-flip study — results (2026-11-18, rev. 9)

Plan and method: `docs/ma-extension-study-plan.md`. Scripts (all use the app's
`maEngine` 12 MA types, `harsi` defaults and `completedWeeks`):
- `scripts/study-ma-extension.ts <prices> <out> D|W|DW`: each name vs the universe.
- `scripts/study-ma-pairs.ts <prices> <out> D|W|DW`: every pair, long one leg, short the other.
- `scripts/study-ratio-vs-legs.ts <prices>`: the leg rules read off the ratio chart (rev. 9).

**Universe**: 75 workbook names (74 REITs + 1 utility, prod FactSet mode),
dividend-adjusted prices 2010-01-04 → 2026-11-18. Single-name returns are
measured relative to the equal-weight universe. Pair returns are long-leg
minus short-leg.

| | D: daily on daily | W: weekly on weekly | DW: daily on weekly |
|---|---|---|---|
| Bars / sampling | daily, **every trading day** (3,930 days, 2011-01 → 2026-08) | completed ISO weeks, every week (815) | daily, every trading day (3,930) |
| MA | daily MA, 10 / 20 / 50 / 100 / 200 d | weekly MA on weekly bars, 10 / 20 / 30 / 40 / 50 w | **weekly MA of the last completed week**, projected onto each day (`projectCompletedWeeks`, no look-ahead; checked by hand on O), 10 / 20 / 30 / 40 / 50 w |
| Horizons | 5 / 21 / 63 d | 1 / 4 / 13 w | 5 / 21 / 63 d |
| Entry | next day's close | close of the signal week | next day's close |
| HARSI | daily candles | weekly candles | daily candles, MA side from the weekly MA |

t-stats: Newey-West with lag = horizon, so overlapping samples are allowed for.
In the pairs study, each day's pair spreads are averaged first, and the t-stat
is taken over that daily series.

## Bottom line for a long/short book

The three setups agree on every point below. Where they differ, the difference is noted.

1. **Short horizon: extension mean-reverts.** The more stretched name lags over
   the next week.
   - Single-name rank IC at 5 d / 1 w, cells significantly negative (no
     significant positive cell anywhere):

     | D | W | DW |
     |---|---|---|
     | 19 / 60 | 13 / 60 | 7 / 60 |

   - It sits mostly in fast or lag-reduced MAs (HMA, DEMA, TEMA, LSMA). It is
     strongest against **daily** MAs. Daily price vs a weekly MA shows less of
     it, because the weekly MA moves slowly.
   - **Fresh cross vs old cross at 1 week: fresh wins** (D: 20-bar SMA,
     single-name t −2.3; all-pairs long-old −26 bp, t −2.3).
2. **About 3 months: when both names are above the MA, long the more extended
   one.**
   - All-pairs rule *"both above the MA → long the more extended leg"*, about
     900 qualifying pairs a day:
     - D: SMA 50 +46 bp / 63 d (t 2.4), EMA 50 +48 bp (t 2.7).
     - W: EMA 20 w +41 bp / 13 w (t 2.4).
     - DW: SMA / EMA 10 w +44 / +45 bp (t 2.3 / 2.5), 20 w +37 to +39 bp (t 2.3).
     - **Two thirds of all pairs (65–67 %) win more often than not** under this
       rule. Per-day win rate is ~51 %; the edge is in the size of the wins.
     - It held up post-2019, e.g. D SMA 50 early / late +45 / +46 bp. Pure
       momentum (long the stronger trailing 3-month return) did not:
       +60 / −7 bp.
   - **Your exact pair, ≥ 10 % above vs 2–4 % above, long the extended leg**
     (40–75 such pairs a day):

     | Setup | 3-month spread | Win rate |
     |---|---|---|
     | W, EMA 20 w | +144 bp (t 2.7) | 55.5 % |
     | W, EMA 40 w | +111 bp (t 2.6) | 54 % |
     | DW, EMA 20 w | +107 bp (t 2.3) | 54 % |
     | D, EMA 50 | +275 bp (t 1.9) | 54 % |

     - Same sub-industry only: W EMA 20 w +118 bp (t 2.0), DW EMA 20 w
       +104 bp (t 2.0).
     - Per pair, 61–71 % of pairs win more often than not.
   - Single-name confirmation, top vs bottom third of above-MA names over
     3 months:
     - D: SMA 50 +103 bp (t 2.9).
     - W: SMA 20 w +87 bp (t 2.5).
     - DW: SMA / EMA 10 w +97 / +93 bp (t 2.65 / 2.64).
     - DW is already positive at 1 month (20–30 w: +28 to +31 bp, t ≈ 2.0),
       earlier than either D or W.
3. **About 1 month: same trailing return → long the one nearer its MA.**
   - All-pairs rule *"both above the MA with trailing 3-month returns within
     2 pp → long the leg nearer its MA"*:
     - D: EMA 50 +14 bp / 21 d (t 2.2).
     - W: EMA 10 w +24 bp / 4 w (t 3.3; same sub-industry t 2.5).
     - DW: EMA 10 w +15 bp / 21 d (t 2.4).
   - The single-name regression agrees. With trailing return controlled,
     distance from the MA is negative at 1 month (D t −2.3 to −3.2, W t −2.5
     to −3.3, DW t −2.0 to −2.9), and trailing return carries the positive
     sign (t +2.5 to +3.0).
   - **This fades by 3 months.** The rule is slightly negative there and not
     significant, and in the regression neither direction is significant.
   - Correction to rev. 2: there I said the extension edge "is momentum, not
     distance". That holds out to about a month. At 3 months, extension pays
     on top of what trailing return explains (point 2).
4. **The return profile around the MA is a U.** Over 3 months:

   | | Just below / at the MA (−4 % … 0 %) | > 10 % above | > 10 % below |
   |---|---|---|---|
   | D, 50-day SMA | −79 to −89 bp (t −3.1 to −3.6) | +147 bp (t 1.6) | +382 bp (t 1.5, few names) |
   | W, 10-week SMA | −81 to −91 bp (t −2.7 to −3.2) | +214 bp (t 1.6) | |
   | DW, 10-week SMA | −75 to −87 bp (t −3.0 to −3.5) | +155 bp (t 1.6) | |

   - With no condition on which side of the MA each leg is, the all-pairs
     rule "long the more extended leg" shows **nothing**. The two arms of the
     U cancel, so condition on both legs being above.
5. **Time since cross: depends on horizon.**
   - Fresh wins at 1 week (point 1).
   - An established trend wins later:
     - D: ≥ 40 days above the 20-SMA vs ≤ 5 days, all-pairs +114 bp / 63 d (t 2.4).
     - W: ≥ 8 weeks above the 20 w EMA, +48 bp / 4 w (t 2.0).
   - Daily price vs a weekly MA shows no reliable age effect.
6. **MA type matters less than length.** SMA / EMA / WMA / T3 / ALMA agree.
   The lag-reduced types (HMA, DEMA, TEMA, LSMA) carry more of the short-term
   reversal and less of the 3-month extension edge.
7. **Single-name ICs are weaker since 2019 in all setups.** The all-pairs
   extension rule held up better (point 2).

## Distance × trailing return, several lookbacks (rev. 4)

Run: `npx tsx scripts/study-ma-pairs.ts <prices> <out> D|W|DW returns`.

The test takes pairs with **both legs above the MA** and a distance gap of at
least 3 pp, and goes **long the more extended leg**. Pairs are bucketed by
Δret = trailing return of the extended leg minus the other's. Lookbacks:
1 / 3 / 6 / 12 months and 12-1 (12 months, skipping the latest month).
MAs: D SMA 50 / EMA 50 / SMA 200; W EMA 10 / 20 / 40 w; DW SMA 10 / EMA 10 / EMA 20 w.

**3-month lookback.** Most qualifying pairs (~75 %) have the extended leg
ahead on 3-month return.

| Extended leg's 3-month return vs the other's (share of pairs) | 1-month hold | 3-month hold |
|---|---|---|
| ≥ 10 pp better (~40 %) | **+28 to +48 bp** (t 1.6–2.3) | **+80 to +126 bp** (t 1.9–2.6), win 53–54 % |
| 2–10 pp better (~30 %) | ≈ 0 | +35 to +53 bp (t 1.3–2.1) |
| Within ±2 pp (~10 %) | **−20 to −44 bp** (t −1.3 to −2.7) on 50-day / 10–20 w MAs; ≈ 0 on 200-day / 40 w | ≈ 0 |
| ≥ 2 pp worse (~15 %) | −12 to −51 bp (t −0.6 to −2.0); much worse up to −190 bp, few pairs | no reliable edge |

- When the extended leg is also ≥ 10 pp ahead, the bucket beats plain
  momentum on the same pairs (long the better 3-month return, ignoring
  distance): D EMA 50 +99 vs +62 bp, W EMA 10 w +126 vs +78 bp per quarter.
- Read: extra distance from the MA is good news **when the extra 3-month
  return backs it up**. When it doesn't (the distance comes from a recent
  spike), the next month goes against it.

**Other lookbacks**
- **The 1-month "spike gives back" effect is specific to the 3-month window.**
  With 6M / 12M / 12-1M returns as the control, 1-month results are flat.
  For example, D SMA 50, distance given return at 21 d: 3M −47 bp/sd (t −2.8);
  6M / 12M / 12-1M −11 / −11 / −5 (t −1.0 / −1.1 / −0.6). W EMA 10 w at 4 w:
  t −3.3 with 3M vs −1.4 to −1.9 with the others. The comparison that matters
  is the last few weeks against the last ~3 months.
- **1-month return: short-term reversal, then follow-through.**
  - On weekly bars, last month's winners lag over the next week (t −2.6 to −2.7)
    and over the next 4 weeks once distance is controlled (t −2.1 to −2.3).
  - Within the both-above pairs, the leg with the better 1-month return wins
    over 3 months: +51 to +81 bp (t 2.0–2.7).
- **Classic 12-month momentum** (with or without skipping the latest month)
  has no reliable edge on its own in this universe at any horizon (t ≤ 1.7).
  Single-name, at 63 d: +3 to +4 bp/sd (t 0.1).
- **A lead, 6-month lookback, 3-month hold.** The more extended leg also won
  when its 6-month return was **worse**: D SMA 200 +110 bp (t 2.5), W EMA 40 w
  +109 bp (t 2.6), DW EMA 20 w +93 bp (t 2.6). The other MAs are positive but
  not significant. That is a turnaround: a name that lagged over six months
  but now sits further above its MA beat the six-month leader sitting
  closer to its MA.

## Market regime (ADX) and HARSI RSI quantiles (rev. 5)

Run: `REGIME=market.json REGIME_SYM=VNQ|SPY npx tsx scripts/study-ma-pairs.ts <prices> <out> D|W|DW [returns]`.
`market.json` holds VNQ and SPY from `/api/yahoo-prices`.

Method:
- **ADX regime**: Wilder ADX(14) (`lib/indicators.computeADX`, the Charts ADX)
  on the market's adjusted OHLC, at the study's bar frequency.
  - Rising = trending: ADX above its value 5 days (or 1 week) earlier.
  - Falling = mean-reverting.
  - Level: strong ≥ 25, weak < 20.
  - Rising ~47 % / falling ~53 % of days.
- **HARSI RSI quintile**: the app's HARSI defaults, ranked against the
  series' own history (`lib/harsiDeciles.ownHistoryDeciles`: expanding window,
  burn-in 252 daily / 52 weekly bars). Used two ways:
  - (a) the **market's** (VNQ) quintile as a regime;
  - (b) each pair's **long leg's** own quintile, plus the long leg's quintile
    minus the short leg's.
- Splitting doesn't change the unconditioned numbers: 639/639 cells match
  rev. 3–4 exactly.

### ADX: weekly broad-market direction is the only clear split

- **SPY weekly ADX rising vs falling, weekly bars, next 1–4 weeks:**

  | Rule | ADX rising | ADX falling | Difference |
  |---|---|---|---|
  | Both above, long the more extended, EMA 20 w, 4 w | +30 bp (t 2.4) | −13 bp | t 2.9 (EMA 40 w: t 2.8) |
  | ≥ 10 % vs 2–4 %, EMA 40 w, 4 w | +83 bp (t 3.3) | −12 bp | t 2.8 |
  | Momentum, 4 w | +32 bp (t 2.2) | −13 bp | t 2.2 |
  | Old vs fresh cross, 4 w | +92 bp (t 2.9) | +12 bp | t 1.9 |

  - With ADX falling, the extended leg gives back in the first week:
    −11 bp (t −3.0); momentum −13 bp (t −2.5).
  - **At 13 weeks the regimes don't differ**: both-above rule +52 vs +31 bp,
    difference t 0.7.
- VNQ weekly ADX points the same way but weaker. Example: ≥ 10 % vs 2–4 % at
  4 w, difference +88 bp (t 2.1); at 13 w, +219 bp (t 3.3) rising vs +73 bp
  (t 1.1) falling.
- **Daily ADX direction (VNQ or SPY): no meaningful difference** for any
  rule (|t| ≤ 1.4 apart from one isolated cell).
- **The ADX level split is not robust.**
  - Daily: rules are stronger in strong-trend periods.
  - Weekly: they are weaker in strong-trend periods, which are mostly selloffs.
  - ADX doesn't tell an uptrend from a downtrend. Don't use it.
- The core rules hold in **both** ADX regimes: daily both-above +45 / +46 bp
  per 63 d; same-return → nearer leg +14 / +14 bp per 21 d.

### HARSI quintile of the market (VNQ): the strongest regime split at 3 months

Rules that go long the extended or stronger leg pay when the REIT market's
HARSI RSI is in its **top two quintiles** and fail in the **bottom quintile**.

| Rule (63 d unless noted) | Bottom quintile (Q1) | Top quintiles (Q4 / Q5) | Q5 − Q1 |
|---|---|---|---|
| Both above, long the more extended, D SMA 50 | −21 bp | +70 (t 3.1) / +90 (t 2.9) | +110 bp (t 2.4) |
| Same rule, other setups | | | EMA 50 t 1.9; DW 10 w / 20 w t 2.1; W EMA 20 / 40 w at 13 w t 1.7 / 1.8 |
| Momentum, D | −38 bp | Q5 +89 bp (t 2.5) | +127 bp (t 2.4); weekly 13 w t 2.4–2.6 |
| HARSI green flips, long the above-MA leg | −84 to −111 bp (t up to −2.1) | Q5 +119 to +185 bp | t 2.3–2.7 |

- In Q1 the green-flip rule flips: the below-MA leg wins.
- Q1 periods occur in every year 2011–2026 (70 episodes of ≥ 5 days); Q5 has 54.
- Same-return → long the nearer leg (1 month) works in market Q1–Q4 but **not
  in Q5** (≈ 0). In a hot market the more extended leg wins even with equal
  returns (Q5 at 63 d: −35 to −40 bp for "nearer", t −1.8 to −2.0).
- Read:
  - Sector momentum high: the leaders keep leading for the next quarter.
  - Sector washed out: the laggards and below-MA names rebound.

### HARSI quintile of each stock (daily HARSI): favour the leg that has cooled

Both above the MA, long the more extended leg (D EMA 50, ~900 pairs a day),
split by the **extended leg's own** HARSI RSI quintile:

| Extended leg's quintile | Q1 | Q2 | Q3 | Q4 | Q5 |
|---|---|---|---|---|---|
| 1 month | +25 | +25 (t 2.2) | +13 | +2 | −17 (t −1.6) |
| 3 months | +70 | +52 (t 2.2) | +44 (t 2.4) | +35 (t 2.0) | +11 (t 0.6) |

The gradient is monotonic and holds in both halves.

**Relative HARSI (long leg's quintile minus short leg's):**

| | 1 week | 1 month | 3 months |
|---|---|---|---|
| Extended leg ≥ 2 quintiles cooler | +10 to +13 bp (t 1.6–2.3) | +38 to +45 bp (t 2.1–2.4) | +78 to +94 bp (t 2.3–2.6) |
| Extended leg ≥ 2 quintiles hotter | −6 to −10 bp | −21 to −26 bp (t −1.9 to −2.3) | ≈ 0 |

- **≥ 10 % vs 2–4 % (DW EMA 20 w), by the extended leg's quintile, 3 months:**
  Q2 +187 bp (t 2.3), Q3 +115, Q4 +106 (t 2.1), Q5 +50 (t 1.2).
  - Q1 is +428 bp, but on only 117 days. Treat that cell as too thin.
  - At 1 month: Q2 +134 bp (t 2.5), Q5 −14 bp.
  - The extended leg ≥ 2 quintiles cooler: +189 bp / 3 months (t 2.1).
- Same return → long the nearer leg works best when the nearer leg is also
  cooler: +34 to +36 bp / 21 d (t 2.8–3.1; DW t 3.0). When the nearer leg is
  in Q5 it loses over 3 months (−51 to −62 bp, t −2.0 to −2.3).
- **Weekly HARSI behaves like momentum, not like an overbought gauge.** On
  weekly bars at 13 weeks, the leg with the **hotter** weekly HARSI wins:
  both-above rule +75 / +87 bp (t 2.2 / 2.4) when the long leg is hotter, vs
  −63 / −75 bp when cooler.
- Read:
  - The daily HARSI is a short-term overbought/oversold gauge. Buy the
    extended name after its daily HARSI has cooled, not at the top quintile.
  - The weekly HARSI measures trend strength. A hot weekly HARSI is a plus.

## The pair's own ADX and rate of change (rev. 6)

Each pair's regime comes from **its own ratio**, not from the market.

- **Ratio bars:** `lib/mtfData.ratioOhlc`, copied verbatim: open = A/B opens,
  close = A/B closes, high/low = A/B highs/lows widened to the open and close.
- **ADX:** `lib/indicators.computeADX(14)` on those bars.
- **ROC:** 14-bar rate of change of the ratio.
- **Bars:** daily for D / DW, weekly (14 weeks) for W.
- **Read from the long leg's side** (long / short ratio):

  | | ROC > 0 | ROC < 0 |
  |---|---|---|
  | **ADX higher than 14 bars ago** | trending up | trending down |
  | **ADX lower than 14 bars ago** | reversing up | reversing down |

- Shares: trending up 24 %, trending down 23 %, reversing up 26 %, reversing down 27 %.
- **Both orientations are computed.** A/B and B/A mirror each other on 88 %
  of days; the rest are ADX turns that land on a slightly different bar on the
  inverted ratio.
- Unconditioned results are unchanged: 504/504 cells match rev. 3.

**Rule R6 (benchmark, no MA):** long the leg winning the ratio's 14-bar move.
- On daily bars the move doesn't persist: −6 bp / 1 w when trending, −5 bp
  (t −2.4) when reversing.
- At 3 months: +28 bp (t 1.1) when trending, +1 bp when reversing.
- On weekly bars: positive but not significant.
- The pair's ADX + ROC on its own is **not** a tradeable signal.

**Conditioning the MA rules.** The **sign of the ratio's 14-bar move (ROC)**
matters much more than whether ADX is rising or falling. Daily and weekly
bars point in **opposite** directions.

### Daily bars (14-day window): enter after the pair has pulled back against the long leg

**Both above, long the more extended** (D EMA 50; DW EMA 10 w agrees):

| State (long leg's side) | Pairs / day | 1 week | 1 month | 3 months |
|---|---|---|---|---|
| Trending up | ~330 | −6 bp (t −1.7) | ≈ 0 | +52 bp (t 2.1) |
| Trending down | ~47 | +11 bp (t 2.7) | **+32 bp (t 3.0)** | **+80 bp (t 3.6)** |
| Reversing up | ~355 | −4 bp | ≈ 0 | +26 bp (t 1.8), weakest |
| Reversing down | ~185 | +7 bp (t 1.7) | **+30 bp (t 2.4)** | +60 bp (t 2.4) |

- **Same 3-month return, long the nearer leg:** works only when the nearer
  leg has been losing for 14 days: +19 bp / 21 d in both down states
  (t 2.1 / 2.6). When it has been winning: ≈ 0 at 1 month and −40 to −44 bp at
  3 months in "reversing up" (t −2.3 to −2.5).
- **Momentum (long the stronger 3-month return):** works over the next month
  only after a 14-day pullback in the ratio: trending down +29 bp (t 2.8),
  reversing down +28 bp (t 2.1). Trending up: 0.
- **≥ 10 % vs 2–4 % (DW EMA 20 w), reversing down** (~10 pairs a day):
  +33 bp / 1 w (t 3.3), +80 bp / 1 month (t 2.7), +189 bp / 3 months (t 2.6).
  Trending up: +101 bp / 3 months (t 2.4).

### Weekly bars (14-week window): only with the pair's weekly trend in your favour

**Both above, long the more extended:**

| State | EMA 20 w, 4 w | EMA 40 w, 4 w | 13 w |
|---|---|---|---|
| Trending up | +27 bp (t 2.3) | +34 bp (t 3.0) | +55 / +66 bp (t 1.8 / 2.3) |
| Reversing up | +11 bp | +8 bp | +35 / +38 bp (t 1.8 / 1.9) |
| Trending down | −40 bp (t −3.0) | −14 bp | negative |
| Reversing down | −39 bp (t −2.5) | −26 bp (t −1.9) | ≈ 0 |

- Down states also lose in the first week: −13 / −14 bp (t −2.6 / −2.8).
- ≥ 10 % vs 2–4 % at 13 w: trending up +124 / +136 bp (t 2.2 / 2.9),
  reversing up +118 / +124 bp (t 2.0 / 2.9).
- Weekly momentum loses in the first week after a 14-week move against it:
  trending down −10 bp (t −2.2), reversing down −16 bp (t −3.4).
- Same 3-month return → long the nearer leg works when the nearer leg's
  **weekly** ratio is rising: trending up +32 bp, reversing up +26 bp per 4 w
  (t 2.5 each).

### Read

The ADX direction (trending vs reversing) adds little. The direction of the
pair's last 14 bars does the work, and it flips with the timeframe. This is
the same pattern as the HARSI result (rev. 5: daily HARSI cooled is good,
weekly HARSI hot is good).

- **Daily:** buy the extended / stronger leg **after the pair ratio has
  pulled back against it** over the last 14 days.
- **Weekly:** only while the **14-week pair trend is in its favour**.

That is the classic "uptrend on the weekly, pullback on the daily" setup.
Testing both together as one condition is the obvious next run.

## Distance percentiles × which side of the MA each leg is on (rev. 7)

Run: `npx tsx scripts/study-ma-pairs.ts <prices> <out> D|W|DW pct`.

Setup:
- **MAs:** SMA, EMA, WMA, DEMA × 10/20/50/100/200 days (D), or
  10/20/30/40/50 weeks (W and DW). That's 20 MAs per setup.
- **Percentiles:** each leg's % distance from its MA, ranked against **its own
  history** (expanding window, midrank; the `ownHistoryDeciles` method;
  252 daily / 52 weekly bars of burn-in). Quintile Q1 = unusually far below its
  norm, Q5 = unusually stretched above.
- **Rule P:** long the leg with the higher distance percentile, short the other.
  **Rule D:** the same with raw % distance.
- **Splits:** by side of the MA (both above / both below / one above, one
  below) and by the legs' quintiles (long leg's quintile ≥ short leg's).
- **Sample difference:** percentiles need a year of each name's history, so
  this sample drops early 2011 and each new listing's first year. Rule D
  "both above" on W EMA 20 w at 13 w gives +28 bp here vs +41 bp on the full
  sample.
- **Pairs per day:** both above ~840–910, both below ~450–540, split ~670.
  Every quintile cell has 80+ pairs a day.

Below, "median" = median across the 20 MAs, and [n] = how many of the 20 MAs
have |t| > 2.

### By side of the MA

| Side | 1 week | 1 month | 3 months |
|---|---|---|---|
| **Both above**, long the more extended | ≈ 0 to −3 bp | ≈ 0 | +16 to +30 bp median |
| **Both below**, long the less-below leg (raw) | negative | **−15 to −18 bp median** [2–4 MAs] | −18 to −22 bp, n.s. |
| **One above, one below**, long the above leg | **−6 to −9 bp median** [7 of 20 daily MAs] | ≈ 0 | +10 to +14 bp, n.s. |

- **Both above, best MAs at 3 months:** D SMA / EMA 50 +32 / +33 bp
  (t 2.0 / 2.2); W WMA 20 w +37 bp (t 2.1); DW SMA / EMA / WMA 10 w +30 to
  +32 bp (t 1.9–2.1). Percentile ranking adds nothing here (median P +16 to
  +25 bp vs raw +23 to +30 bp). **Use raw distance.**
- **Both below, raw:** the deeper name wins over the next month, −5 to −43 bp
  for long the shallower one. Examples: D SMA / EMA 50 −23 / −26 bp (t −2.0);
  W SMA 10 w −38 bp (t −2.9), WMA 20 w −43 bp (t −2.6).
- **Both below, by percentile, on slow MAs:** the leg less depressed versus its
  own norm edges ahead over 3 months: +43 to +77 bp (t 1.5–1.9) on D EMA
  100 / 200 and W / DW EMA 40–50 w. The raw "deeper wins" effect is partly
  volatile names bouncing harder.
- **One above, one below:** the below-MA name bounces over the next week. On
  fast MAs: D −9 to −11 bp for long the above leg; W 10 w −14 to −18 bp
  (t −2.0 to −2.6). At 3 months it's slightly in favour of the above leg, not
  significant.

### By percentile quintile of each leg

Consistent across D, W and DW:

1. **Both legs in Q1** (both unusually far below their own norm). Long the
   *less* depressed leg loses over 3 months: median −27 to −40 bp,
   significant on 3–8 of the 20 MAs.
   - Per MA, on 10–100-day and 10–20-week MAs: −37 to −84 bp (t −2.0 to −2.8).
     Examples: D SMA 50 −69 bp (t −2.8), D WMA 100 −73 bp, W WMA 20 w −84 bp
     (t −2.6), DW SMA 10 w −59 bp (t −2.6).
   - **When both are washed out, long the more washed-out one.**
2. **Stretched (Q5) vs washed out (Q1), next week:** the washed-out leg
   bounces. Long the Q5 leg: −19 to −29 bp per week (t −2.1 to −3.3) on
   10–50-day and 10-week MAs; median −14 bp, significant on 7 of 20 daily MAs.
3. **Stretched (Q5) vs depressed (Q1 / Q2), 3 months:** the stretched leg wins.
   Q5 vs Q2: +53 to +81 bp on 20–50-day and 10-week MAs (t 1.3–1.9); median
   +35 to +42 bp. Positive on almost every MA but rarely individually
   significant.
4. **Elsewhere in the grid** (both mid, both high) cells are small and mixed.

### MAs

- 20–50-day (D) and 10–20-week (W / DW) MAs carry most of the effects.
- 10-day and DEMA are noisier.
- 200-day / 40–50-week MAs are weaker for the short-term effects, but fine for
  "both above" at 3 months.
- SMA, EMA and WMA agree closely. Daily-on-weekly ≈ daily.

### How to use it

| Configuration | Hold | Long |
|---|---|---|
| Both above | ~3 months | the more extended (raw %) |
| Both below, both extreme vs their own history (Q1) | 1–3 months | the more depressed |
| Both below, otherwise | | the deeper one tends to win over a month; no reliable edge after that |
| One above (especially stretched, Q5), one below (especially washed out, Q1) | next week | the below one |
| Same | 3 months | the above one |

Caveats:
- Grid cells are subsets, so per-MA significance is limited.
- The 20 MAs are correlated, so their agreement is not 20 independent tests.
- REITs only, no costs, today's names.

## Combined: weekly pair trend in your favour + daily pullback (rev. 8)

Run: `npx tsx scripts/study-ma-pairs.ts <prices> <out> D|DW` (default mode;
the weekly state is built for D and DW).

Each rule is split by **two states of the long / short ratio**:
- **Weekly**, from completed ISO-week ratio bars: ADX(14) vs 14 weeks earlier ×
  ROC(14 weeks). Each day sees the last completed week.
- **Daily**: the rev. 6 state, ADX(14) × ROC(14 days).

"Weekly WITH" = weekly ROC > 0 (trending or reversing up). "Daily PULLBACK" =
daily ROC < 0. "Strict" = weekly *trending* up (ADX rising too) plus a daily
pullback.

**Exact definitions**

- **Ratio:** long leg ÷ short leg, dividend-adjusted.
- **Weekly bars per name:** from its daily bars over ISO weeks — open = first
  open, high = max, low = min, close = last close. Weekly ratio bar =
  `ratioOhlc`.
- **Weekly ROC:** close(this week) ÷ close(14 weeks earlier) − 1, on the last
  completed week (the week before the current day's week, Friday included).
  **With** = ROC > 0; **against** = ROC < 0.
- **Daily ROC:** close(today) ÷ close(14 trading days earlier) − 1, on daily
  ratio bars. **Pullback** = ROC < 0. "Running" and "bounced" are the SAME daily
  condition, ROC > 0. The label just reflects the weekly context.
- **ADX** (Wilder 14, now vs 14 bars earlier) is used only for the strict cell
  and the 4 × 4 grid. The 2 × 2 uses the ROC signs alone.
- **Entry and return:** entry at the next day's close; spread = long-leg return
  minus short-leg return over 5 / 21 / 63 trading days, averaged across a
  cell's pairs each day, then Newey-West over days.
- **What the MA does:** it only decides which pairs qualify (both above) and
  which leg is long (further above). The weekly and daily states are MA-free,
  so the MA-free rules (R5, R7) are identical in the D and DW runs.

**All MAs tested.** The tables below quote D SMA 50 / EMA 50 / SMA 200. The
run covered 8 daily and 8 weekly MAs. Both above → long the more extended,
weekly with + daily pullback, 1 month:

| Setup | Works | Weak / fails |
|---|---|---|
| D | SMA 50 / 200 +27 / +38 bp (t 2.0 / 3.2); EMA 50 / 200 +32 / +39 bp (t 2.4 / 3.4) | EMA 20 +12 bp (1 w +10 bp, t 2.1); SMA 20 +4 bp; KAMA 50 +8 bp; **HMA 50 −5 bp** |
| DW | SMA 10 / 20 / 40 w +23 / +33 / +38 bp (t 1.8 / 2.7 / 3.2); EMA 10 / 20 / 40 w +32 / +32 / +38 bp (t 2.4 / 2.6 / 3.3); KAMA 10 w +23 bp (t 1.8) | **HMA 10 w −7 bp** |

The opposite cell (weekly against + daily up) is −28 to −36 bp on the working
MAs. The combo holds on SMA / EMA at 50-day and longer, or 10–40 weeks. It
is weak on 20-day MAs and fails with **short and medium Hull lengths** (next
section).

**Hull MA sweep.** `MAS="HMA:10,HMA:20,…"` overrides the MA list. Lengths:
D 10 / 20 / 50 / 100 / 200 days; DW 10 / 20 / 30 / 40 / 50 weeks. HMA = the
app's `hmaSeries`, WMA(2 · WMA(n/2) − WMA(n), ⌊√n⌋). HMA 50 d and HMA 10 w
match the main run exactly (27 / 27 cells each).

- **Both above → long the more extended, short and medium Hull lengths: the
  combo doesn't work.**
  - 1 month: HMA 10 d +21 bp (t 1.8), 20 d +15 bp, 50 d −5 bp, 100 d +8 bp,
    10 w −7 bp.
  - The cell is also thin: ~40–50 pairs a day at 50 / 100 d and 10 w, vs
    170–280 on SMA / EMA.
  - Why: the Hull hugs price, so "furthest above the Hull" ≈ "up the most in
    the last few days". That contradicts a 14-day pullback.
- **Long Hull lengths behave like SMA / EMA.**
  - HMA 200 d: combo +12 bp / 1 w (t 2.4), +29 bp / 1 month (t 1.8); strict
    +69 bp / 3 months (t 1.9).
  - HMA 40 / 50 w: combo +32 / +30 bp / 1 month (t 2.1 / 2.0); strict +38 /
    +45 bp (t 2.4 / 2.9).
  - HMA 20–50 w strict, 3 months: +68 to +74 bp (t 2.0–2.1).
- **Same 3-month return → long the nearer leg works with every Hull length:**
  combo +7 to +14 bp / 1 w (t 2.1–4.2), +16 to +34 bp / 1 month (t 1.6–3.1).
  The rule picks the leg NEARER the MA, so hugging price doesn't hurt.
- **Opposite cell** (weekly against + daily up): negative at every Hull length
  (−4 to −26 bp / 1 month), but weaker than on SMA / EMA.
- **To use the Hull for the extension rule,** use 200-day or 40–50-week lengths.

Checks:
- Weekly states built from daily bars match rev. 6's weekly-bar states exactly
  (33,832 / 33,832).
- Unconditioned results are unchanged (336 / 336).
- **R7** (new, no MA): long the leg winning the ratio's 14-week move.

### Both above, long the more extended (D SMA 50 / EMA 50 / SMA 200)

| Cell | Pairs / day | 1 week | 1 month | 3 months |
|---|---|---|---|---|
| Unconditioned | ~900 | ≈ 0 | +4 to +8 bp | +30 to +48 bp |
| Weekly with, any daily | | | +16 to +24 bp (t 1.4–2.7) | |
| Daily pullback, any weekly | | | +13 to +23 bp (t 1.2–2.0) | |
| **Weekly with + daily pullback** | 170–280 | **+7 to +14 bp (t 1.7–4.1)** | **+27 to +38 bp (t 2.0–3.2)** | +29 to +51 bp |
| **Strict** | 90–155 | +7 to +19 bp (t 1.5–4.8) | +32 to +46 bp (t 2.1–3.3) | +36 to +75 bp (t 1.1–2.2) |
| Weekly with + daily running | | ≈ 0 | +9 to +13 bp, n.s. | |
| Weekly against + daily pullback | | | −18 to −20 bp, n.s. | |
| **Weekly against + daily running** | | **−9 to −14 bp (t −2.2 to −3.5)** | **−28 to −36 bp (t −2.2 to −2.9)** | |

- The two conditions roughly **add up**. At 1 month the combo is about twice
  either condition alone and 5–8 × the unconditioned rule.
- The opposite cell is reliably the worst: the extended leg bounced over the
  last 14 days, but its weekly pair trend is down.
- Daily price on **weekly MAs** (DW EMA 10 w / 20 w) gives the same picture:
  - combo +9 / +11 bp per week (t 2.2 / 3.0), +32 / +32 bp per month (t 2.4 / 2.6);
  - strict EMA 20 w +14 bp / 1 w (t 3.4), +40 bp / 1 month (t 2.7);
  - weekly against + daily running −13 / −17 bp per week (t −3.4 / −4.5),
    −35 / −36 bp per month (t −2.9 / −2.8).
- **At 3 months the combo adds little.** The unconditioned rule already works
  there; only the strict combo improves it (+70 to +75 bp, t 2.0–2.2).

### Other rules, same pattern

| Rule | Unconditioned | Weekly with + daily pullback | Weekly against + daily running |
|---|---|---|---|
| **R7** long the 14-week ratio winner (no MA) | +3 / +13 / +18 bp (1 w / 1 m / 3 m), n.s. | +10 bp / 1 w (t 2.6), +21 bp / 1 m (t 1.8); ~770 pairs / day | n/a (R7's long leg always has weekly ROC > 0) |
| **R2** same 3-month return, long the nearer leg | +3–4 bp / 1 w; +13–16 bp / 1 m | **+11 to +14 bp / 1 w (t 3.4–4.2), +28 to +32 bp / 1 m (t 2.7–3.5)**; ~65 pairs / day | −9 to −13 bp / 1 w (t −2.5 to −3.5) |
| **R5** momentum | 0 / +13 bp | +9 bp / 1 w (t 2.4), +25 bp / 1 m (t 1.9) | −14 bp / 1 w (t −3.3) |
| **≥ 10 % vs 2–4 %** (DW EMA 20 w) | | +32 bp / 1 w (t 3.4), +71 bp / 1 m (t 2.5), +168 bp / 3 m (t 2.4); ~11 pairs / day | |

- R7 when the daily is still running: −4 / +6 / +27 bp.
- ≥ 10 % vs 2–4 %, strict combo: +83 bp / 1 month (t 3.0), +181 bp / 3 months
  (t 2.5). On D SMA 200: +18 bp / 1 w (t 3.0), +41 bp / 1 month (t 2.1).

### Robustness (2011–18 / 2019–26)

- **The combo cell is positive in both halves for every rule.**
  - Early half t 2.1–4.3; late half t 0.3–3.1.
  - At 1 month the late half is roughly half the size (R1 EMA 50: +43 → +20 bp).
  - The 1-week edge held up better (D SMA 200 +13 / +15 bp; R2 +9 / +18 bp).
- The opposite cell is negative in both halves.

### Read

A pair-trading checklist for the extended / stronger leg:

| Weekly pair trend (14 w) | Daily (14 d) | Action |
|---|---|---|
| With you | Pullback | **Enter / add.** ~+0.3 % per month, ~+0.1 % per week |
| With you | Running | Hold. Don't add |
| Against you | Pullback | Avoid |
| Against you | Running (a bounce into a weekly downtrend) | **Fade it: long the other leg.** ~+0.3 % per month |

Over a quarter the base rule (both above → long the more extended) works on
its own, and the strict combo adds a bit.

## Reading it off the ratio chart (rev. 9, 2026-11-19)

Question: can "both above the MA → long the more extended, short the one nearer
its MA" be read from the A/B ratio chart alone? Script
`scripts/study-ratio-vs-legs.ts`; EMA 50 daily / EMA 20-week; 71 names; every
pair-day for the agreement test, month-ends (entry next close) for returns.

**Mostly yes.** The ratio's distance from its own MA ≈ A's distance − B's,
because the ratio's MA ≈ A's MA ÷ B's MA:

| Test | Result |
|---|---|
| sign(dist A − dist B) = sign(A/B vs its own EMA 50), all 8.4 M pair-days | **99.0 %** agree (corr 0.98, median gap 0.1 pp) |
| … both legs above / both below / split | 98.6 % / 98.4 % / 99.9 % |
| Weekly: legs vs EMA 20-week vs the ratio vs its EMA 20-week | 98.6 % |
| 3-month return gap vs the ratio's own 63-day change | same sign by identity: (1 + rA) ÷ (1 + rB) − 1 |
| **Both legs above → ratio (either way round) above its MA?** | **48 %**: a coin flip |

The 14-week trend and the 14-day pullback are already ratio measures. So the
setup reads off one chart: long leg ÷ short leg above its EMA 50 and up over 14
weeks.

**What the ratio can't show is the side**: both legs above, both below, or one
each side. A +5 % / B −3 % and A −3 % / B −11 % look the same on the ratio.
"Long the leg the ratio favours", mean signed spread per month-end, bp
(Newey-West t):

| Rule | 1M ≤ 2020 | 1M 2021 → | 3M ≤ 2020 | 3M 2021 → |
|---|---|---|---|---|
| Ratio above EMA 50, both legs above | −12 (−1.2) | +35 (1.9) | +29 (1.2) | +33 (1.1) |
| Ratio above EMA 50, both legs below | +8 (0.3) | 0 (0.0) | +37 (0.8) | −47 (−1.1) |
| Ratio above EMA 50, one above / one below | +2 (0.1) | +6 (0.1) | +116 (1.6) | −52 (−0.8) |
| Leg rule: both above, long the more extended | −10 (−1.0) | +31 (1.8) | +26 (1.2) | +38 (1.3) |
| Both above + more extended + 14-week ratio trend its way | +12 (0.9) | +47 (1.7) | +36 (1.1) | +41 (1.1) |
| Ratio above EMA 50 + up over 14 weeks (any side) | +19 (0.8) | +24 (0.9) | +86 (2.2) | −24 (−0.5) |

- The ratio rule limited to both-above matches the leg rule: it is the same signal.
- Since 2021, "ratio above its MA" kept working only with both legs above.
  Before 2021 the split case did best at 3M.
- No t above 2 since 2021. The 2021 → today window was already used as the
  Setups v2 holdout, and this compares ~10 rule variants: description, not
  proof.

**In the app:** Pairs (Compare) and the Pair Rank pair detail show a "legs vs
MA" strip: each leg and the ratio vs their own MA (any type and length, default
EMA 50), each one's distance percentile and quintile vs its own history, the
side (both above / both below / split) and the ratio's 14-week change
(`lib/pairMaState.ts`, `components/pairs/PairMaStrip.tsx`).

## Study 2 — HARSI green flip, above vs below the MA

**No edge in any of the three setups.**
- Single name, above-MA flips minus below-MA flips:
  - D: −17 … +16 bp.
  - W: −33 … +14 bp.
  - DW: −18 … +12 bp.
  - No raw difference clears |t| > 2.
- All-pairs rule *"both flip green in the same window → long the above-MA
  leg"*: nothing at any horizon (D t ≤ 1.5, W ≤ 1.3, DW ≤ 1.4). Pair win
  rates are 47–53 %.
- Peer-relative cells clearing |t| > 2 are at chance level (D 3/60, W 0/60,
  DW 3/60). The ones that clear are the same HMA/LSMA short-horizon cells,
  +8 to +15 bp.
- The only hint is the U again: green flips more than 5 % below the MA did
  best at the longest horizon, but never significantly.
- **Red-flip mirror, a modest lead that replicates.** When both names flip
  red in the same week, the leg **below** its MA beats the one above over
  5 days:
  - D, 50-day SMA: +22 bp (t 2.7).
  - DW, 10 w SMA / EMA: +18 / +20 bp (t 2.45 / 2.2).
  - It doesn't show on weekly candles. For a short book: when two names both
    turn red, the one still above its MA is the better short over the next week.

## Caveats

- **Survivorship**: today's names only.
- **Universe**: ~74 REITs; results may not carry over to other sectors.
- **No transaction costs.** The 1-week effects (10–35 bp) are the most
  cost-sensitive.
- **Multiple testing**: about 180 single-name and 168 all-pairs cells per
  setup. Only patterns that repeat across neighbouring MAs, horizons and
  setups are called findings.
- **Don't use a per-pair leaderboard.** The "most consistent pairs" are
  dominated by AHR, which listed in 2024 and has a short history in a
  straight-line run. Daily samples overlap, so 100 observations is only
  about 5 months.

## Ideas worth a follow-up run

- Turn points 2 + 3 into a costed long/short pair book, weekly rebalance:
  among pairs with both legs above the MA, long the more extended leg for a
  3-month hold, but prefer the nearer leg when trailing returns are close and
  the hold is 1 month.
- HARSI as a **level/regime** (the app's MTF Deciles) crossed with MA distance.
- Distance normalised by volatility (distance ÷ ATR %).
