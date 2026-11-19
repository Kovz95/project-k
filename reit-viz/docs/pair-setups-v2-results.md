# Pair Setups v2 — experiment results (Part A)

Protocol: `docs/pair-setups-v2-plan.md` (pre-registered, 2026-11-19). Script:
`scripts/exp-pair-setups.ts`. 71 names, 2,485 pairs, 203 month-ends (2010-01 →
2026-11), the same engine and data as the app.

## Development window (out-of-sample month-ends 2012 → 2020-12, 106 dates)

The ranking's top fifth minus bottom fifth (bp over the horizon), with Newey-West
t. "Avg t" is the primary metric. Calls = realized spread of |z| ≥ 1 pair calls in
the called direction. Hit = percentage points above 50 %.

| # | Variant | 1M | 2M | 3M | **Avg t** | Calls bp (t) 1M / 2M / 3M | Hit pp 1M / 2M / 3M |
|---|---|---|---|---|---|---|---|
| E0 | Baseline v1 | +53 (1.94) | +101 (2.19) | +158 (2.65) | **2.26** | +37 (2.3) / +57 (2.0) / +82 (2.3) | +2.4 / +1.2 / +2.1 |
| E1 | Sparse, 10 criteria | +50 (1.77) | +109 (2.17) | +152 (2.46) | 2.13 | +38 (2.4) / +72 (2.8) / +113 (3.1) | +2.5 / +2.7 / +3.7 |
| E2 | + 4 study-cell interactions | +47 (1.75) | +105 (2.24) | +128 (2.15) | 2.05 | +31 (2.0) / +65 (2.3) / +77 (2.0) | +1.9 / +1.7 / +2.5 |
| E3 | Same sub-industry pairs only (218 of 2,485 pairs) | +6 (0.24) | +15 (0.57) | +13 (0.42) | 0.41 | −32 (−1.6) / −42 (−0.7) / −2 (0.0) | −1.4 / −0.4 / −0.5 |
| E4 | Regime-switched weights (72 dates) | +14 (0.35) | +65 (0.91) | +173 (1.82) | 1.03 | +17 (0.8) / +62 (1.5) / +120 (2.0) | +1.5 / +1.1 / +3.2 |
| E5 | Rolling 60-month window | +37 (0.87) | +100 (2.01) | +133 (1.97) | 1.61 | +18 (0.8) / +72 (1.9) / +110 (2.4) | +1.6 / +1.8 / +2.8 |
| E6a | No shrinkage | +57 (1.86) | +107 (2.26) | +164 (2.57) | 2.23 | +31 (2.1) / +60 (2.2) / +87 (2.2) | +2.0 / +1.9 / +2.2 |
| E6b | Stronger shrinkage t² / (t² + 4) | +50 (1.83) | +91 (1.94) | +144 (2.68) | 2.15 | +33 (1.9) / +35 (0.6) / +192 (2.5) | +2.2 / −2.2 / +5.6 |
| E7 | Vol-scaled target | +46 (1.57) | +104 (1.98) | +149 (2.29) | 1.94 | +33 (2.0) / +73 (2.4) / +91 (2.1) | +2.4 / +2.5 / +2.5 |
| E8 | Ranking score = mean edge | +49 (1.81) | +90 (2.02) | +144 (2.36) | 2.06 | (= E0) | (= E0) |

### Decision (recorded before the holdout was looked at)

- **No variant passes.** The rule needs avg t ≥ 2.26 + 0.5 = 2.76; the best is
  E6a at 2.23. **v1 stays.** No combinations were run, because those required two
  variants to pass.
- The protocol limits the holdout to the baseline plus any chosen variant, so only
  **E0** is evaluated there.
- Observations (not adopted, because they don't meet the primary rule):
  - **E1 (sparse)** has the best pair calls at 2M and 3M (t 2.8 / 3.1, hit
    +2.7 / +3.7 pp) with a ranking about the same as v1. A candidate for a
    separately pre-registered "pair calls" test on future data.
  - **Same-sub-industry pairs (E3) lose the edge.** The effect is mostly between
    groups, not a hedged within-group relative-value signal.
  - **Regime switching (E4) and a rolling window (E5)** cost more in estimation
    noise than they gain.
  - The baseline is clearly stronger before 2021 (avg t 2.26 on development)
    than over the full sample (t 1.2–1.6), which already pointed to a weaker
    recent period.

## Holdout (out-of-sample month-ends 2021-01 → today, 69 dates) — E0 only, evaluated once

| | 1M | 2M | 3M | Avg t |
|---|---|---|---|---|
| Ranking top − bottom fifth | −0 bp (t −0.01) | +42 bp (t 0.46) | −65 bp (t −0.61) | **−0.05** |
| Rank IC | −0.004 | +0.003 | −0.005 | |
| Pair calls (bp, t) | −6 (−0.1) | −9 (−0.2) | −42 (−0.6) | |
| Hit rate vs 50 % | +1.0 pp | −0.3 pp | −1.0 pp | |

**The baseline has no edge since 2021.** The development-window edge (avg t 2.26)
came from 2012–2020.

### Why: the criteria flipped sign after 2021

`DUMP_COEF=1 npx tsx scripts/exp-pair-setups.ts …` prints each criterion's average
monthly coefficient before vs after 2021 (E0, bp per unit, Newey-West t).

| Criterion | Before 2021 | 2021 on |
|---|---|---|
| Pair move over 14 days in this leg's favour, 1M | −22.1 (t −2.2): short-term reversal | +18.2 (t +1.2): continuation |
| Pair trend over 14 weeks, 1M | +15.2 (t +2.0): momentum | −14.3 (t −1.1): reversal |
| Weekly HARSI hotter, 2M / 3M | +67.7 (2.3) / +97.0 (2.7) | −33.4 (−0.6) / +1.7 (0.0) |
| Weekly trend + 14-day pullback combo, 2M / 3M | +16.1 (1.6) / +17.4 (1.4) | −2.0 / −0.9 |
| Both above the weekly MA: long the more extended, 3M | −30.2 (−1.5) | +27.0 (+1.0) |
| One above / one below: long the above leg, 2M / 3M | +32.5 (1.0) / +50.8 (1.4) | −4.2 / +4.1 |
| **More extended AND ≥ 10 pp better 3-month return, 1M / 2M / 3M** | +9.0 / +17.5 / +13.9 | +15.3 / +32.1 / +49.0 |

- The study's main pair effects (14-day reversal inside a 14-week trend, weekly
  HARSI heat) were a 2012–2020 regime. Since the 2021–22 rate shock, REIT pair
  dynamics have run the other way: short-term continuation, medium-term reversal.
- The expanding-window model is still dominated by the earlier weights, so today's
  calls lean the wrong way on those criteria.
- **The only criterion with the same sign in both periods** is momentum-confirmed
  extension: the more extended leg that also has a ≥ 10 pp better 3-month return.
  It isn't individually significant in either period (t 0.6–1.5).
- These are post-holdout observations. The holdout is now used, so any model
  re-designed from them can only be validated on data from here on.

## What changed in the app (Part B, honest display + workspaces)

The user chose this after seeing the holdout.
- **Track-record banner** on every Setups view, for the selected horizon:
  - the out-of-sample ranking record since 2021 vs before;
  - tone: t ≥ 2 held / ≥ 1 weak / < 1 "no edge — treat these calls as context,
    not signals";
  - the criteria that flipped sign at that horizon.
- **Model view** (selected horizon):
  - weight used today, all-history t, the coefficient before 2021 and since
    (bp, t);
  - status: *flipped sign* / *held* / *faded* for criteria with |t| ≥ 1.5
    before 2021; *new since 2021* for criteria only significant after;
  - sortable.
- **Validate:** "Before 2021" and "2021 on — the recent record" blocks (ranking
  top − bottom, rank IC, call spread, hit rate). They reproduce this document's
  E0 development and holdout numbers exactly (`test-pair-setups.ts` checks this).
- **Workspaces:** the Setups settings (horizon, MAs, threshold, ranking method,
  market toggle, view) are part of the `pair-rank` workspace tab (`setups` key).
- **Held** until a model shows a recent out-of-sample edge: the nightly alert,
  the Pair Book hookup and the composite judge.
