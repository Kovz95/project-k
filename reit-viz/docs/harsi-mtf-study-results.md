# HARSI multi-timeframe study — results (2026-11-19)

Question (owner): is the weekly HARSI colour flip a good signal, is the HARSI
RSI percentile better, and which daily / weekly / monthly combinations work best?

Script: `scripts/study-harsi-mtf.ts <prices.json> <market.json> <out.txt>`
(`RSI=7` env for the optimizer / MTF Deciles default; default 14 = Charts).

## Method

- **Universe**: the 75 workbook names (prod FactSet mode), dividend-adjusted
  Yahoo OHLC 2010-01-04 → 2026-11-18; VNQ for the sector-timing section.
- **HARSI**: `lib/harsi.harsiCompute` with the Charts settings
  (`indicatorRegistry.harsiOptsFromParams`: candle length = RSI length, no
  candle smoothing, Wilder RSI, stoch 14/3/3, scale ±80).
- **Colour** = the Charts candle colour: Heikin-Ashi candles of the HARSI RSI
  line (`haCandlesOfLine`). The optimizer's "HA flip" (price Heikin-Ashi) is
  tested alongside as "price-HA colour". The earlier MA-extension Study 2
  tested only the price-HA flip.
- **Timeframes**: D daily; W ISO weeks; M calendar months, built from the
  dailies. A W / M bar counts from the close of its last trading day; the
  unfinished last week / month is dropped.
- **Readings per timeframe**:
  - colour state;
  - fresh flip;
  - own-history percentile quintile, expanding window (`ownHistoryDeciles`,
    burn-in 252 D / 52 W / 24 M bars);
  - own-history percentile, rolling window (252 D / 104 W / 60 M);
  - peer percentile (rank among the 75 names that day);
  - fixed RSI bands.
- **Sampling and returns**: every trading day from 2011. Entry is the next
  day's close. Horizons 5 / 21 / 63 / 126 days. Returns are excess vs the
  equal-weight universe. Group means are measured against names that carry
  the same reading that day, so recent listings still in warm-up don't bias
  them. Timing sections use absolute returns.
- **Statistics**: each cell is the mean of a daily series. t is cluster-robust
  over calendar blocks two horizons long (`harsiDeciles.blockOf`). "~" marks
  cells with fewer than 15 blocks; post-2021 cells at 63 d and longer are
  all "~".
- **Periods**: PRE = 2011–2020, POST = 2021 → (the regime break found in
  `docs/pair-setups-v2-results.md`).

## Answers

### 1. The weekly colour flip alone has no edge

| Weekly reading (RSI 14) | 21 d | 63 d | PRE 63 d | POST 63 d |
|---|---|---|---|---|
| Green flip vs peers | −21 bp (t −1.5) | −3 | −16 | +21 ~ |
| Fresh green flip − already green | −20 (−1.3) | −32 (−0.9) | −66 | +29 ~ |
| Colour green − red (state) | +9 | +49 (1.8) | +88 (2.6) | −19 ~ |
| Own %ile (expanding) Q5 − Q1 | **+76 (2.2)** | **+191 (2.7)** | **+303 (3.8)** | −8 ~ |
| Own %ile (rolling 2 y) Q5 − Q1 | +43 | +107 | +300 (3.3) | −208 ~ |
| Peer %ile Q5 − Q1 | +30 | +74 (1.0) | +97 | +31 ~ |
| Fixed RSI ≥ 60 − < 40 | +28 | +56 (0.5) | +152 | −82 ~ |

- RSI 7 gives the same ordering. Weekly own-%ile Q5 − Q1 is +167 bp / 63 d
  (t 2.3), PRE +324 (t 3.8). The green flip is +25 (t 1.0).
- The price-HA flip (optimizer definition) behaves the same as the HARSI flip.
- **Timing single names (absolute returns)** shows nothing either. In the 21
  days after a weekly green flip, a name returned 21 bp *less* than an average
  name-day (t −0.6). No colour, flip or percentile reading on any timeframe
  reaches |t| 1.5 for absolute single-name timing.
- Flip frequency: about 23 daily, 4.7 weekly and 1.0 monthly green flips per
  name per year.

### 2. Percentile beats colour, but as momentum, and only before 2021

- The strongest single reading for ranking names was the **own-history
  percentile on the weekly or monthly**. **High = bullish**: hot names kept
  beating cold ones. It is not an overbought signal.
  - Monthly own %ile Q5 − Q1: RSI 14 +70 bp / 21 d (t 1.9); RSI 7 +80 (t 2.0)
    and +221 / 63 d (t 2.3).
- Expanding-window percentile beat the rolling window, peer percentile and
  fixed RSI levels.
- Fixed levels are thin at the tails, especially on weekly and monthly bars.
- The peer percentile is weak on every timeframe.
- **Since 2021 none of it works for stock selection.** POST point estimates
  are near zero or negative on every timeframe. This matches the Pair Setups
  finding that weekly HARSI heat flipped sign after the 2021–22 rate shock.
- **The daily reading is the opposite**: a small short-term reversal.
  - Daily green − red: −7 bp / 5 d (t −1.7) at RSI 14; −12 (t −2.1) at RSI 7.
  - Daily peer %ile Q5 − Q1: −14 (t −2.0) / −16 (t −2.3).

### 3. Combinations: the useful ones are filters (what to skip)

| Setup (RSI 14, excess vs peers) | 21 d | 63 d | PRE 21 d | POST 21 d | RSI 7, 21 d |
|---|---|---|---|---|---|
| Weekly green flip, **monthly red** | **−55 (−2.4)** | −28 | −74 (−2.6) | −26 (−0.7) | −36 (−1.8) |
| Weekly green flip, monthly green | −9 | −14 | +18 | −50 (−1.7) | −5 |
| Weekly green flip from a **cold weekly %ile** (Q1–2) | **−50 (−2.0)** | −59 | −72 (−2.2) | −14 | −40 (−1.8) |
| Weekly red flip, monthly green | +24 (1.2) | +35 | +6 | +52 | +17 |
| **Weekly cold %ile (Q1–2) + daily hot %ile (Q4–5)** | −38 (−1.9) | **−80 (−1.9)** | −75 (−3.2) | +23 | −26 (−1.8) |
| Weekly hot %ile (Q4–5) + daily cooled (Q1–2) | +21 (1.2) | +4 | +15 | +31 | +18 |
| Daily green flip, weekly red | −12 | −44 (−2.1) | −3 | −27 | — |
| All three green − all three red | +52 | +136 (1.9) | +98 | −9 | +35 |
| — the same at 63 d, PRE / POST | | | +318 (4.2) | −113 ~ | +311 / −152 |

- **A weekly green flip against a red monthly, or out of a cold weekly, is a
  bear-market rally in that name.** It lagged peers. The pattern repeats across
  both RSI settings, but it is a PRE-2021 effect; POST is the same sign and
  insignificant.
- **Weekly cold + daily hot** (a short-term bounce inside a weak weekly) is
  the mirror case and lagged too.
- Weekly hot + daily cooled (a pullback inside a strong weekly) was positive
  in both periods. Significant only in one cell: W Q5 × D Q1, +70 bp / 21 d
  (t 2.6) at RSI 14, but only +21 (t 0.9) at RSI 7. Not a robust finding.
- Full D/W/M colour alignment was a strong momentum split before 2021 and
  reversed after it. Regime-dependent; don't rely on it.

### 4. Timing the sector (HARSI on VNQ): contrarian, and it held after 2021

| VNQ reading → VNQ return vs an average day | 21 d | PRE | POST | RSI 7 |
|---|---|---|---|---|
| Weekly own %ile **Q1 (coldest fifth)** | **+180 bp (3.7)** | +200 (3.4) | +145 (1.6) | +182 (3.4) |
| Weekly own %ile Q5 | −83 (−1.2) | −139 | +4 | −61 |
| Weekly **and** monthly red | **+155 (2.5)** | +160 (2.1) | +144 (1.4) | +128 (1.9) |
| Weekly green (state) | −42 (−1.1) | −39 | −48 | −42 |
| Weekly green flip | +52 (1.1) | +49 | +57 | +49 |

- For the REIT sector as a whole, cold weekly HARSI readings were followed by
  above-average months. Weekly green was a slightly below-average time to own
  VNQ. The weekly green flip was not significant.
- 21-day baseline: VNQ averaged +75 bp per 21 days.

### 5. When is a flip worth taking? (flip × percentile at the flip, section 8)

> Correction: the daily green-flip row below doesn't survive the app's
> weekly timing. See §6 before relying on it.

All figures are excess vs peers, 21 d unless noted. Event counts are for RSI 14.

| Setup | RSI 14 | RSI 7 | POST (14 / 7) | n |
|---|---|---|---|---|
| Weekly green flip, weekly %ile top fifth | +28 (1.2); 63 d +66 (1.2) | +9 (0.4) | +58 / −22 | 766 |
| Weekly green flip, weekly top decile | +34 (1.2); 63 d +91 (1.6) | +35 (1.2) | +62 / −24 | 331 |
| — does the flip add? (top-two-fifths flips − all top-two-fifths names) | −17 (−1.2) | −9 (−0.6) | | |
| Weekly green flip, **monthly** %ile top fifth | +33 (1.2); 63 d **+109 (2.0)** | +34 (1.2); 63 d +85 (1.6) | +66 / +58 | 557 |
| Daily green flip, daily %ile top fifth | −10 (−0.6) | −15 (−0.9) | −51 / −37 | 3,987 |
| **Daily green flip, daily cooled (Q1–2), weekly hot (Q4–5)** | **+50 (2.3)**; 5 d +27 (2.7) | **+34 (2.1)** | +47 / +36 | 899 |
| **Weekly RED flip, weekly %ile top fifth** | **+53 (2.0)**; 63 d +133 (2.7) | **+73 (2.3)** | +100 / +85 | 748 |
| Weekly red flip, weekly and monthly hot (Q4–5) | **+62 (2.8)**; 63 d +101 (2.2) | +45 (1.7) | +94 (2.4) / +69 | 959 |
| Daily green flip, daily and weekly cold (Q1–2) | 63 d **−65 (−2.3)** | 63 d −62 (−2.4) | −16 / −11 | |
| Weekly green flip, weekly bottom fifth | −60 (−1.9) | −29 (−0.9) | −13 / +23 | |

- **A green flip with a top-quintile or top-decile percentile is only mildly
  positive.** It isn't significant, and the flip adds nothing over simply being
  in the top fifth.
- **Flips that time a dip inside a hot name work better.** Examples: a daily
  green flip out of a cooled daily while the weekly is hot, or a weekly red flip
  while the weekly or monthly is hot.
  - These are among the few setups with the same sign after 2021. That matches
    Pair Setups v2, where momentum-confirmed extension was the only criterion
    that kept its sign.
- **Absolute timing**: none of the flip × percentile cells reach |t| 2 vs the
  average name-day. These setups choose names relative to other REITs; they
  don't time the market.

### 6. Timing check: when does a week count? (correction to §5)

- **The two conventions:**
  - The study shows a W / M bar from the close of the week's LAST trading day.
    On a Friday, the daily and weekly candles complete together.
  - The app (`lib/completedWeeks.projectCompletedWeeks`) shows it from the
    NEXT trading day. No day of a week sees that week, so a live, partial
    Friday can't leak in.
- **Re-run with `WLAG=1`** (the app's convention), and checked against the
  shipped code on the same yardstick:

| Setup, 21 d vs peers | Study timing | App timing (WLAG=1) | App timing, since 2021 | Shipped code (same yardstick) |
|---|---|---|---|---|
| Daily green flip, D Q1–2 & W Q4–5, RSI 14 | +50 (2.3) | +34 (1.6); 5 d +22 (2.2) | +11 | +34 |
| — same, RSI 7 | +34 (2.1) | **+11 (0.7)** | 0 | +8 |
| Weekly red flip, W top fifth, RSI 14 | +53 (2.0) | +42 (1.7); 63 d +123 (2.5) | +94 (1.9) | +41 |
| — same, RSI 7 | +73 (2.3) | +70 (2.3) | +77 (1.9) | +67 |
| Weekly red flip, W & M hot, RSI 14 | +62 (2.8) | +64 (2.9) | +89 (2.3) | |

- **The weekly red flip in a top-fifth name is robust.** It barely moves with
  the timing and holds at both RSI settings and since 2021.
- **The daily green-flip pullback is fragile.**
  - Its edge leaned on flips at a week's last close, seen together with that
    same week's weekly reading.
  - Under the app's timing it weakens to t 1.6 at RSI 14 and disappears at
    RSI 7.
  - Treat it as weak evidence.
- **What shipped** (Universal Screener `tech.harsi_pullback`, MTF Deciles
  Today):
  - presets wred14, wred7 and dflip14, with no RSI 7 daily flip;
  - the app's conservative timing;
  - Today's candles and setups at RSI 14, matching the Charts candles.
- **Parity check**: on the study's yardstick (per-day mean vs eligible names),
  the shipped `lib/harsiDeciles.pullbackEvents` matches the study run with
  `WLAG=1` (table above).

## Caveats

- **Survivorship**: today's 75 names only. No transaction costs.
- **Multiple testing**: several hundred cells. Only patterns that repeat across
  horizons, both RSI settings and both periods are called findings.
- **Short POST window**: about 5 years. Cells at 63 d and longer have fewer
  than 15 blocks, so "no edge since 2021" partly means "can't tell". The sign
  flips in the selection signals are more than low power, though.
- **VNQ is one series**: the cold-weekly result rests on a limited number of
  sector washouts rather than thousands of independent trades.
