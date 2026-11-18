# MA extension & HARSI-flip study — results (2026-11-18)

Plan and method: `docs/ma-extension-study-plan.md`. Script:
`scripts/study-ma-extension.ts`, which uses the app's `maEngine` (12 MA types)
and `harsi` (app defaults).

**Setup**
- 75 workbook names: 74 REITs + 1 utility (prod, FactSet mode).
- Dividend-adjusted daily prices, 2010-01-04 → 2026-11-18.
- 786 weekly samples, 2011-01-03 → 2026-08-13.
- Returns are relative to the equal-weight universe, measured from the next
  day's close.
- t-stats are Newey-West (Study 1) or calendar-block cluster-robust (Study 2).
- bp figures are per holding period: 5d ≈ 1 week, 21d ≈ 1 month, 63d ≈ 3 months.

## Bottom line for a long/short book

1. **1-week horizon: extension mean-reverts.** The more stretched name lags the
   next week. Rank IC is negative in 18 of 60 MA cells (|t| > 2, every one
   negative; ~3 expected by chance), mostly fast MAs (10–50 bars). A fresh cross
   (≤ 5 bars) beats an old one at 1 week (20-bar SMA/EMA/KAMA: t −2.4 to −3.1).
2. **1–3 month horizon on slow MAs (50–200): extension wins.** Among names
   already above the MA, the top third by distance beats the bottom third by
   +66 to +114 bp per 63 days (SMA 50 t 2.9, SMA 100 t 2.4, EMA 50 t 2.5,
   EMA 100 t 2.2, SMA 200 t 2.0).
   - Your exact pair (≥ 10 % above vs 2–4 % above) leans the same way:
     SMA 50 +147 bp/63d (t 1.5), EMA 50 +270 bp (t 2.0), EMA 100 +112 bp (t 2.1).
   - **Win rates are only 52–55 %.** It is a magnitude edge (the extended
     names' winners run), not a hit-rate edge.
3. **That edge is momentum, not distance.** Put trailing 63-day return into
   the same weekly regression and distance from the MA turns **negative**:
   about −45 to −74 bp per 1 sd at 21d for 50/100-bar MAs (t −2.2 to −2.4),
   while trailing return carries the positive edge (t +2.5 to +2.9).
   - Read: **between two names with the same trailing return, the one closer
     to its MA does better** ("more room to run"). Between two names with the
     same distance, the stronger trailing return does better.
   - In practice: rank on momentum, then use distance from the MA as a
     tiebreaker or entry filter that favours the less stretched name.
4. **The return profile is a U, not a line.** On the 50-bar SMA at 63d:
   - Names more than 10 % below: +382 bp (t 1.5, ~3 names a week).
   - Names more than 10 % above: +130 bp (t 1.7).
   - The crowded middle (−7 % … +2 %): −53 to −94 bp (t −2.1 to −3.6). This
     part is solid.
   - Being near the MA in either direction is the weakest place to be.
5. **Time since cross: depends on horizon.** Fresh beats old at 1 week (see 1).
   At 3 months an established trend (≥ 40 bars above the 20-bar SMA) beats a
   fresh cross by +128 bp (t 2.4). On slower MAs the gap isn't significant.
6. **MA type matters less than length.** SMA / EMA / WMA / T3 / ALMA behave
   alike. The lag-reduced types (HMA, TEMA, DEMA, LSMA, SLSMA) show more of the
   1-week reversal and less of the 3-month momentum. KAMA / FRAMA sit in between.
7. **It is weaker lately.** Signs agree in both halves, but the 63d IC on slow
   MAs fell from ~0.05–0.07 (2011–18) to ~0.01–0.02 (2019–26). Size positions
   with that in mind.

## Study 2 — HARSI green flip, above vs below the MA

**No usable edge.**
- Across 12 MAs × 3 horizons, above-MA flips minus below-MA flips are within
  ±17 bp, and nearly every t is under 1.5.
- In the same-week pair test (one name flips green above its MA, another below),
  the above-MA name wins 49–51 % of pairs.
- Peer-relative (vs sub-industry) cells clearing |t| > 2: 3 of 66 (HMA 50,
  LSMA 50, SLSMA 50 at 5 days, +8 to +10 bp). That's chance level.
- HARSI flips green very often (~30 k flips across 75 names in 15 years), so
  the flip alone carries little information.
- The only hint repeats Study 1's U-shape: green flips more than 5 % **below**
  the 50/200-bar MA did best at 21d (+23 to +49 bp, t 1.1 to 1.8). Flips just
  below or just above the MA did worst. Not significant.
- Red-flip mirror: when both names flip red the same week, the one **below**
  its 50-SMA beat the one above by 22 bp over 5 days (t −2.75 for above − below;
  10d t −1.8). Single cell, treat as a lead only.

## Caveats

- **Survivorship**: today's names only. Names that failed and dropped out would
  most likely have hurt the "far below the MA" bucket.
- **Universe**: ~74 REITs. Results may not carry over to other sectors.
- **Multiple testing**: 180 Study-1 cells and 66 Study-2 cells. Only patterns
  that repeat across neighbouring MAs and horizons, and in both halves, are
  called findings above.
- **No transaction costs.** The 1-week reversal (5–35 bp/week) is the most
  cost-sensitive.

## Ideas worth a follow-up run

- Momentum-ranked pairs with a distance tiebreaker, tested as an actual
  long/short book (monthly rebalance, costs).
- HARSI as **level/regime** (the app's MTF Deciles) instead of flips,
  crossed with MA distance.
- Distance normalised by volatility (distance ÷ ATR %), so 10 % on a calm name
  and 10 % on a volatile one aren't treated alike.
