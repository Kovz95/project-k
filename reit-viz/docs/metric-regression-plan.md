# Correlation > Regression (2026-11-25)

The user asked: "if the consensus estimate moves 1%, how would the multiple react?", then to generalise it to any two
metrics. Built as a fifth tab on Correlation. It answers "if X moves this much, how much does Y move?" with a likely range.

## Pieces
- **Kernel** `client/src/lib/metricRegression.ts` (pure): observations, fits, placebo, slid dates, per-name slopes, the typed move.
- **Loader** `client/src/lib/metricRegressionLoad.ts`: X and Y per name as one value per month, fiscal-year roll removed,
  what a metric is built from, notes.
- **Worker** `client/src/workers/metricRegression.worker.ts`; **page** `client/src/components/RegressionPanel.tsx`.
- **State**: `regression` in Correlation's workspace state (`normalizeRegression`), presets `reit-viz:corr-regression:presets`.
- **Tests**: `scripts/test-metric-regression.ts`.

## Rules
- Changes over 1 / 3 / 6 / 12-month calendar windows that never overlap. The unfinished window is left out.
- Log changes for % metrics; level changes (bp, pp, own units) for yields, rates and anything that can be <= 0, from
  `metricView`. Per-share estimates default to % here (`regDefaultChange`), since the question is "moves x%". A value at or
  below zero has no % change, so that window is left out, never counted as zero.
- "vs peers" = window effects plus name effects (alternating demeaning). Not available when every name faces the same X
  (a macro series or one ticker): window effects would remove X whole.
- Standard errors: two-way leave-one-cluster-out (CR3) by window and by name, never below either alone; t-range on the
  smaller cluster count. One name: HC3. Measured coverage of the 95% range 93-98% across panels (75x200, 75x16, 10x40,
  shared shocks, autocorrelation, unequal noise). False "clear" verdicts 2-7% in the designs where they were counted.
- Outlier, size and direction filters read X only, never Y.
- **Built-in math** (`partsOf`, `builtInMath`): when Y contains X, total = arithmetic + rest exactly. The arithmetic is the
  move in Y if only X moved. Luck, placebo, timing and the halves are judged on the rest. The split is used only when Y
  really equals its parts in the data (10-90% gap under 2% for 80% of names); otherwise a note says it can't be split.
- Metrics that share an ingredient without containing each other (two multiples) get a note, no split.
- Slow (quarterly) metrics need 3-month windows; a slow series uses its last reading in the window.
- Per name: own slope against the other names that window, pulled toward the group (DerSimonian-Laird).

## What it found for the question asked (prod, FactSet, 76 names, 2010-2026, vs peers, biggest 2% of moves dropped)
P/FFO FY2 per +1% FFO FY2: 1M -0.40% (-0.57 to -0.22; price +0.60), 3M -0.21%, 12M -0.08% (-0.36 to +0.21). Price starts
moving up to three months before the revision; nothing consistent after. The result depends on the outlier cutoff: hotel
estimates near zero in 2020-21 swamp an untrimmed fit.

## Also fixed: Correlation > Pair > Sensitivity (beta units)
`sensitivityLeg` used % changes for every stock metric and counted a change to or from a value <= 0 as no change. Now a
stock metric follows `shared/metricChange` (yields, cap rates, growth rates in percentage points; anything that can be
negative in its own units), a ROC or z-score transform is read in its own units, and periods with no % change are left
out with a count on the beta card. Price, multiple, macro and basket legs are unchanged, so Macro Sensitivity's hand-off
still matches its table.

## Follow-up (2026-11-25): two older Pair-tab problems
- **Macro Sensitivity's "Corr ->"** passed neither the lookback, the lag nor the Y metric, so Correlation showed a different
  beta (ADC weekly 5Y: -6.12 in the table, -3.95 on Correlation). The hand-off now carries all three, and the Pair tab has
  a "Statistics use" control (All / 1Y / 3Y / 5Y / 10Y, `corrSample`, saved in workspaces and templates, All when absent).
  It limits the cards, scatter, lag profile, ACF and diagnostics (`PairwiseOpts.startDate`, by leg A's date like the
  table); rolling lines and levels keep all history. Beta and period count match the table for 1Y-10Y, lag 2, and metric
  runs. (Quarterly runs and change modes: see the follow-up below.)
- **Calculated metrics had no data on the Pair tab** (63 of 323 offered for ADC): `resolveSeriesDataStatic` read stored
  columns only. It now falls back to `getMetricSeries` / `metricMultiplier` (stored units). Unit rule and display
  multiplier agree for all 886 metrics.
- Data problem found, not fixed: stored "Implied Cap Rate" is 0 (or junk) in FactSet mode.

## Gotchas
- Never test randomness with the repo's old LCG (`seed * 1103515245` overflows 2^53): it produced 85% coverage in a test
  whose standard errors were right. Use mulberry32.
- `getMetricSeriesForTickers` returns client units (decimal-percent metrics x100); Correlation's pair engine reads stored
  units. The two need `clientSeriesChangeSpec` and `clientChangeSpec` respectively.

## Follow-up: quarterly and change-mode "Corr →" (2026-11-25)
`corrHandoffFor` (lib/macroSensEngine) is the one hand-off from a Macro Sensitivity row to Correlation > Pair. The Pair tab
gives back the row's beta, number of periods and rolling beta:
- **Quarterly bars** on Pair (Q): last value per calendar quarter, the current one included. Charts stays at monthly.
- **Change % / Level per leg** in Sensitivity mode (`corrChange`, stored with the metric it was chosen for; absent = the metric's
  default). The hand-off always sends the run's mode, so "(Default)" metrics match too.
- **Values at or below zero** on a % leg: the period is dropped and the next change runs from the last usable one, the table's rule
  (`usablePeriods`). Pair used to leave out both changes, which flipped the sign for names with negative estimates (DRH, PK, PEB, RHP).
- **Units**: a yield on something that isn't a rate reads "bp per +1%" (it was pp, 100x smaller than the table). In the table, a level
  change in a metric's own units reads per +100bp on a rate factor (`yPer100`; per bp it rounded to 0.00).
- Pair reports from 8 periods (the table's floor) instead of 10.
- RSI / realized vol of a yield is no longer scaled as if it were the yield.

- **Yahoo names** (SPY or TLT as the factor, any name outside the workbook as Y): Pair measures changes on dividend-adjusted closes
  (`adjustedCloseStatic`), as the table, Matrix group runs and Disloc do. Levels mode and the Levels pane keep the price. A leg with
  an indicator, or on hourly bars, reads the price.

Check: `scripts/test-metric-regression.ts` compares the table's row with the Pair engine over 32 set-ups.
