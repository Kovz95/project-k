# MA extension & HARSI-flip study — results (2026-11-18, rev. 5)

Plan and method: `docs/ma-extension-study-plan.md`. Scripts (all use the app's
`maEngine` 12 MA types, `harsi` defaults and `completedWeeks`):
- `scripts/study-ma-extension.ts <prices> <out> D|W|DW`: each name vs the universe.
- `scripts/study-ma-pairs.ts <prices> <out> D|W|DW`: every pair, long one leg, short the other.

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
