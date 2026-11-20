# Growth-Adjusted Valuation: Does It Predict REIT Returns?

Owner question (2026-11-20): "just like we use PEG ratios … can we look at a percentile versus its own history relative
to its growth rate … or a z-score versus its own growth rate?" This is Part B V5 of
`docs/frequency-coverage-plan.md`. The metrics themselves shipped as derived metrics (`shared/growthAdjusted.ts`).

Script: `scripts/study-growth-adjusted.ts <dir>`. Its input is `/api/batch-trailing` dumps from prod: close, FFO FY1, FFO
FY2, FY1 FFO Growth and Dividend Yield, with trailingDays 5000.

## Short answer

**Normalising valuation by growth works across names, not against a name's own history.**

- **Across the universe:**
  - **Lowest PEG** (P/FFO NTM ÷ NTM growth): monthly rank IC +0.067 (t 3.2) at 3 months; top-minus-bottom quintile
    +1.4% per quarter.
  - **Highest FFO yield + growth (NTM):** monthly rank IC +0.072 (t 4.4) at 3 months; +1.9% per quarter.
  - Both held before and after 2021.
  - Growth adjustment adds value: plain cheapness alone scores IC +0.035 (t 1.1), with nothing before 2021; growth
    alone scores +0.050 (t 3.1), mostly before 2021. Combining the two beats either and is the stable one.
- **Against its own history** the picture is the opposite:
  - Names cheap versus their own past kept underperforming (plain own %ile / z: IC −0.04, and −0.08 to −0.10 at
    6 months after 2021).
  - Adjusting for the name's own growth doesn't fix it: the own growth-fit z (V2) and the %ile at similar growth (V3)
    are still negative.
  - A REIT's own growth explains little of its own multiple (R² 0.00–0.05 for O / PLD / EQIX / VICI, 0.20 for ARE).

## Method

- **Universe:** 76 names (the workbook universe today). 75 have a detectable fiscal-year roll and so get NTM readings.
- **Rebalances:** 190 month-ends, Jan 2011 → Oct 2026.
- **Signals:** point-in-time, using only data up to the rebalance day.
- **NTM estimate and growth:** the FY1 / FY2 blend by the share of FY1 still ahead, as in the app.
- **Own-history windows:** 5 years, minimum 2.
- **Outcome:** forward 3-month and 6-month total return (price change plus dividend-yield carry), minus the
  equal-weight average of the names with a reading that day.
- **Statistic:** Spearman rank IC per month between cheapness and excess return. Signals are oriented so that higher
  means cheaper.
  - The t-stat is computed on non-overlapping blocks of h months; "~" marks fewer than 15 blocks.
  - "Top − bottom" is the mean excess return of the cheapest fifth minus the richest fifth, per period.

## Results (3-month horizon; 6-month in the script output)

| Signal | ALL IC (t) | 2011–20 IC (t) | 2021+ IC (t) | Top − bottom / qtr |
|---|---|---|---|---|
| **Yield + growth level (cross-section)** | **+0.072 (+4.43)** | +0.064 (+3.16) | +0.087 (+3.13) | +1.92% |
| **PEG level (cross-section)** | **+0.067 (+3.17)** | +0.067 (+2.30) | +0.068 (+2.37) | +1.41% |
| control: NTM growth level | +0.050 (+3.06) | +0.061 (+2.84) | +0.031 (+1.24) | +1.09% |
| control: P/FFO NTM level (= FFO yield ranks) | +0.035 (+1.08) | +0.012 (+0.29) | +0.075 (+1.58) | +1.44% |
| Yield + growth own %ile | +0.021 (+1.42) | +0.001 (−0.04) | +0.053 (+2.20) | +0.63% |
| PEG own %ile | +0.014 (+0.69) | +0.000 | +0.036 (+1.25) | +0.63% |
| P/FFO NTM own %ile (plain) | −0.036 (−1.13) | −0.025 | −0.053 (−1.37) | −0.86% |
| P/FFO NTM own z (plain) | −0.034 (−1.09) | −0.016 | −0.065 (−1.63) | −0.78% |
| Own growth-fit z (V2) | −0.029 (−0.89) | −0.013 | −0.056 (−1.30) | −0.60% |
| %ile at similar growth (V3) | −0.042 (−1.55) | −0.053 (−1.43) | −0.025 (−0.72) | −0.71% |

At 6 months the pattern is the same:
- Yield + growth level: +0.075 (t 3.05).
- PEG level: +0.068 (t 2.40).
- Own growth-fit z after 2021: −0.10 (t −2.46).

## How to use it in the app

- **Screen and rank across names:**
  - Ranking (Now column) or the Screener, on **"FFO yield + growth (NTM)"** (higher = cheaper) or
    **"PEG (P/FFO, NTM)"** (lower = cheaper).
  - These are the readings with evidence behind them.
  - Ranking › Validate re-runs this test in the app on any universe or window.
- **The own-history columns** (Ranking "%ile vs own history" / "Z vs own history", Re-Rate richness) on these metrics
  answer "is it cheap for its growth versus its own past". That is a context read, not a timing signal: the data says
  own-history cheapness has been a value trap, especially since 2021.
- **"P/FFO vs own growth fit z (NTM)"** and **"P/FFO %ile at similar growth (NTM)"** answer the original question
  literally. They show no edge, so treat them as descriptive.

## Caveats

- **Survivorship:** today's universe only. Names that left the workbook (mergers, delistings) are missing, which tends
  to flatter cheap-name strategies.
- **Approximate total return:** price plus dividend yield × time, not reinvested dividends.
- **Small sample:** 75 names, 15 years, overlapping consensus estimates. A t of 3 to 4 on monthly ICs is meaningful but
  not definitive.
- **Data quality:** estimate series can be odd. EQIX's stored FY1 growth is on a different FFO basis; the metric
  ignores implausible FY0-based growth and uses FY2/FY1 growth instead.
- **No costs:** turnover and trading costs are not modelled.
