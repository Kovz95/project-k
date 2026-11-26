# Pair Gaps: make it useful (plan)

Status: **Phase 1 run and Phase 2b shipped (bd9ca0c7), 2026-11-26** (see "Phase 1 results" at the end). The Ranking revisions fix found along the way shipped separately. The tests are `scripts/study-pair-gaps.py` and `scripts/study-revision-gap.py`.

## What it does today

Sentiment › Pair Gaps. You type pairs (A/B); each card shows two gaps, A − B, in percentage points:
- **Short interest gap:** % of shares sold short.
- **Analyst Buy% gap:** buys ÷ (buys + holds + sells).

For each gap the card shows:
- today's value, its change over 1 and 3 months, and a 1-year sparkline;
- where today's gap sits in its own ~3-year history (0–100), in amber at 90 or above and 10 or below;
- a one-line note ("A more shorted · B more loved").

Clicking a gap opens its history with a rolling 1-year z-score. A nightly alert can report gaps that reach the top or bottom 10%.

Pairs live in the browser and the workspace. Today that's one pair (WELL/VTR) and no alert.

## What the test found

**Question:** does a reading predict the pair's return over the next 1 or 3 months?

**Setup:**
- 239 same-subindustry pairs (and all 2,850 pairs as a check), FactSet data, Oct 2010 to Nov 2026.
- Each gap is built exactly as the page builds it.
- Return: the pair's log return plus the dividend-yield difference (the closes are price-only).
- The signal is delayed 0 or 10 trading days, because short interest may be dated at settlement, before it's published.
- Weekly samples, with t-stats corrected for overlapping windows.

| Reading | Next 1M | Next 3M | Same sign 2010–17 and 2018–26? | Verdict |
|---|---|---|---|---|
| Short interest gap at an extreme (the amber flag and the alert) | +0.0% | +0.0% | No, it flips | Nothing |
| Buy% gap at an extreme | +0.0% | +0.1 to +0.2% | No | Nothing |
| "More shorted / more loved" today, and the 1M/3M gap changes | correlation ≈ 0.01 to 0.02 | same | — | Nothing (t < 2) |
| **FFO FY2 estimate-revision gap at an extreme** (not on the page) | **+0.45%** | **+0.94%** | Yes | **A lead, not proven** |
| FFO FY1 estimate-revision gap | ≈ 0 | ≈ 0 | — | Nothing |

"Next 1M / 3M" is the return of being long the leg whose gap is at a high extreme and short the other.

**Risk check.** After an extreme short-interest gap, pairs do move about 16% more. Scaled by each pair's own recent volatility, that falls to 4–5% for same-subindustry pairs, and only over 1 month, and to 1–2% across all pairs. So it's mostly volatility the pair already showed. That makes it too small for a crowding warning.

**Why the revision lead isn't proven:**
- With the 10-day delay it drops to +0.34% (1M) and +0.68% (3M), at t ≈ 1.9.
- The 2018–26 half is weaker on its own.
- Across all pairs the extremes fall to t < 2. The raw gap's 1-month correlation holds (t 3.1 with the delay).
- FY1 revisions show nothing.
- About 40 combinations were tested, so a t of 2 on its own isn't convincing.
- Only today's 76 names are covered, so names that left the universe are missing.

**Conclusion:** Pair Gaps' two gaps have no record of predicting a pair, in either direction, at either horizon. The page's emphasis on "extreme" readings, both the amber flag and the alert, suggests a signal the data doesn't support.

## Recommendation

Test the revision lead properly first. Then either rebuild the page around it or fold the page away.

### Phase 1: check the revision lead (no app change)

1. **Bloomberg data as a second sample.** It's the same names but a different vendor's consensus. This needs a copy of the Bloomberg data folder.
2. **Is it just single-name revision momentum?** Rank names by their own FY2 revisions and test that. If pairs add nothing beyond the names, its home is Ranking, which already has an "Estimate Revisions" preset, not a pair page.
3. **Delay** of 1, 5, 10 and 21 days, to see how fast it fades and rule out a dating artefact.
4. **Fiscal-year roll** handled the way the app already does (`lib/useRollAdjust.ts`), instead of dropping the windows that contain one.
5. **Why FY2 shows something and FY1 doesn't.**

**Pass bar (fixed now, before looking):** positive in both halves and in both data sources, t ≥ 2 with a 5-day delay, on same-subindustry pairs.

### Phase 2a, if it passes: turn Pair Gaps into a pair scan

- **Scan by default:** every same-subindustry pair (239) plus your own pairs, instead of typing them one at a time.
- **Columns:**
  - the revision gap (FY2, 3M) and its percentile;
  - the short interest gap and the Buy% gap, as context;
  - the pair's 1M and 3M return.
- **Track record on the page:** each column shows its tested record on the current data. It's computed in the app (Web Worker) and refreshed after uploads. The short interest and Buy% columns say "no record of predicting the pair".
- **No amber flag** on the short interest and Buy% extremes. The nightly alert watches the revision gap instead.
- **Detail view** as today, plus the pair's price ratio. "Open in Pair Rank" opens with the revisions score set to FFO FY2.
- **Pair Rank (separate decision):** its "Estimate revisions A − B" score defaults to FFO FY1, the version that shows nothing here. Check it with Pair Rank's own Validate tab before changing the default to FY2.

### Phase 2b, if it fails: fold it away

- Remove the Pair Gaps tab, leaving Sentiment with Short Interest and Ratings.
- Remove the `sentiment-pairs` alert type (`server/alerts/adapters.ts`). No saved alert uses it.
- Show both legs' short interest and Buy% as plain context lines in the shared pair detail view (`PairDetailCharts`), with no flags.

### Optional now, either way (small)

The page's help text says what the test found, and the amber "extreme" highlight goes. That stops it implying a signal while Phase 1 runs.

## Decisions

1. **Test first or remove now?**
   - Run Phase 1 first (recommended).
   - Or skip it and remove the page now (Phase 2b).
2. **Bloomberg sample for Phase 1:** the copy can be downloaded from the server, or read through the app while it's in Bloomberg mode. The second way needs another mode switch.
3. **The small honesty fix now:** yes or no.

The user chose the recommendations (2026-11-26): Phase 1 first, then the path its result points to.

## Phase 1 results (2026-11-26, FactSet)

`scripts/study-revision-gap.py`. FFO revisions are chain-linked across the fiscal-year roll exactly as `lib/attribution.ts` `detectFyRolls` does. It finds about 15 rolls per name, one a year.

**FY2 revision gap, same-subindustry pairs, extremes:**

| Delay | Next 1M | t | Next 3M | t |
|---|---|---|---|---|
| 0 days | +0.41% | 2.7 | +0.69% | 2.1 |
| 5 days | +0.32% | 2.1 | +0.60% | 1.8 |
| 10 days | +0.24% | 1.6 | +0.45% | 1.3 |
| 21 days | +0.19% | 1.2 | +0.24% | 0.7 |

- **Pass bar (FactSet half):** 1M passes narrowly (t 2.1 at a 5-day delay, positive in both halves). 3M fails (t 1.8). The effect fades within weeks.
- **FY1 revisions:** nothing, for pairs or single names. A likely reason, not tested: FY1 revisions mostly follow reported quarters that are already priced, while FY2 revisions are outlook changes.
- **Single names vs their subindustry:** the same FY2 effect is at least as strong. Extremes return +0.26% over 1M (t 3.4 at a 5-day delay, both halves significant) and +0.55% over 3M (t 2.6).
- **Does the pair add anything?**
  - Pair extremes where neither name is at its own extreme: +0.17% over 1M (t 1.0) and +0.16% over 3M (t 0.6).
  - Where a name is at its own extreme in the same direction: +0.41% (t 2.2) and +0.80% (t 2.0).
  - So the effect is single-name revision momentum. The pair reading adds little.

**Decision.** By the plan's rule ("if pairs add nothing beyond the names, its home is Ranking"), the revision lead doesn't justify rebuilding Pair Gaps (2a). So **Phase 2b** was built. A Bloomberg sample wasn't needed: it couldn't change this outcome. It was skipped to avoid another prod mode switch.

**Built (Phase 2b):**
- `pages/SentimentPairs.tsx` and `lib/sentimentPairsEngine.ts` deleted. Sentiment has two families; a saved "pairs" family falls back to Short Interest.
- The `sentiment-pairs` alert adapter and its label removed. No saved alert used it; an unknown type reports "no adapter".
- New `lib/legSentiment.ts` and `components/pairs/PairLegSentiment.tsx`. `PairDetailCharts` takes an optional `legs` prop and shows "Short interest A x% · B y% | Buy% A x% · B y%" in its toolbar. The hint says it's context, not a signal. Each reading shows only when both legs have it.
- Wired on Pair Ratios, Pair Rank, Correlation's Disloc detail, the Heatmap pair matrix and Re-Rate (pair rows). Premium/Discount isn't a two-name pair, so it has no line.
- `verify-pairs-pages.mjs` R-13 now checks that Sentiment has only Short Interest and Ratings.

**Found along the way, fixed 2026-11-26:** Ranking's "Estimate Revisions" preset used `shared/revisionMomentum.ts`, a raw 30/60/90-day % change in FFO FY2, without removing the fiscal-year roll. So for up to 90 days after each name's Q4 report (mostly Feb–May), its "revision" included the step to the next year's estimate, which is the growth spread rather than a revision.

- **Size, on the FactSet data:**
  - As of 2026-03-31, 68 of 76 names changed by more than 0.5pp. The median 90-day change fell from +4.3% to 0.0%; RYN went from +15.4% to −10.0%, and WELL from +18.0% to +5.2%.
  - As of 2026-05-15, 26 names changed.
  - As of 2026-11-19, none did.
- **Fix:**
  - The roll functions moved unchanged into `shared/fyRoll.ts`; `lib/attribution.ts` re-exports them.
  - `computeRevisionMomentum` takes the FY1/FY2 siblings and chain-links across rolls. It uses Bloomberg `fy_roll` dates when recorded and detection otherwise, and detection sees only data up to the Ranking Date. The current estimate is unchanged, and the sparkline uses the same basis.
  - The server route and the client fallback pass the siblings. Ranking follows the app-wide Roll adjust setting (on by default), with the setting in its query key.
  - `scripts/test-revision-roll.ts` (12 checks).
  - Shipped as dd775cca.

**Follow-up, 2026-11-26: Momentum Optimizer's revision signal had the same problem.** It's a raw bar-to-bar % change in the chosen estimate. It's used for the sweep's revision trend (±2% by default), the Evaluate "revision crosses N%" signal, the Evaluate Screen and the nightly `momentum-signal` alert.

- **Size, FactSet data, 2011 to 2026:**
  - The default Evaluate setup (63-day revision crossing +5% on FFO FY2) fired 1,185 times raw. 827 of those came within 63 bars after a roll; adjusted, it fires 481 times.
  - The sweep's 63-day revision trend changes on 18% of all bars, and on 54% of bars from February to May.
  - Sales FY2 and EBITDA FY2 are affected about as much.
- **Fix:**
  - New `lib/revisionSeries.ts` `loadRevisionValues` lays the estimate on the price path's dates and chain-links it with `rollAdjustValues` (shared/revisionMomentum). The default pseudo-metrics resolve per ticker first.
  - Used by the page's Evaluate loader, the sweep and `lib/momentumEngine` (Screen and alert).
  - It follows Roll adjust. `ScreenCfg.rollAdjust` is saved with Screen configs; when it's absent, the app-wide setting applies (on).
  - Evaluate's single run also read the sweep's Rev Metric instead of its own; it now uses its own.
- **Coverage widened (Ranking too):** `fyFamilyOf` now covers every "<estimate> FY1/FY2" level (FFO, AFFO, EPS, Sales, EBITDA), not just FFO, AFFO and EPS. Ranking's picker offers Sales and EBITDA too. On 2026-03-31 those had the same distortion: Sales FY2's median 90-day change fell from 4.3% to 0.5%, and EBITDA FY1's from 4.6% to 0.2%.
- **Left raw:** the "(consensus FYn)" lines. Roll detection on them isn't reliable: the Dividend per share and Net interest income "rolls" all fell between June and November, and Book value had about 40 off-season of 723.
- Shipped as c6c4c96c.
- **Plot hand-off, fixed afterwards:** with Roll adjust on, Momentum's three Plot buttons open Charts on "<estimate> (roll-adjusted)" instead of the raw estimate: Evaluate, Screen rows, and the Optimize rows' revision pane. It's a client-built series (`lib/revisionSeries` `rollAdjustedSeries`, registered in `dataService` `isClientSeriesMetric` / `getMetricSeries`), so the ROC over the lookback equals the signal.
  - Today's value is the real estimate. History before each roll is rescaled to chain onto it, so its old levels aren't real estimates.
  - The series isn't offered in the metric pickers; only the hand-off uses it.
  - Shipped as d68feb5c; all three buttons checked on prod.
- **Leftover signal lines, fixed afterwards:** a research Plot that sent no dates (the Optimize row Plot, among others) kept showing the last Plot's markers for that name for the rest of the tab session, because `sendConfigToCharts` only replaced stored dates when new ones came. It now clears them (`chartBridge.clearChartSignals`, which also tells a chart already on screen).
  - Shipped as 11f75d1f. That push broke "Show on chart" (Event Lab's Price Action study, MTF Setups' single-name rows): `emitChartSignals` stores its dates and then opens Charts via `navigateToTicker` → `sendConfigToCharts` with none, so the new clearing wiped them. Fixed by `sendConfigToCharts(payload, { keepSignals: true })` for plain opens of a name (`navigateToTicker`, the tables' chart icon `OpenInChartsButton`, Ranking's row click, Macro Sensitivity's chart button), which leave stored markers alone as before. Only research Plots of a config clear.
  - The Optimize row Plot now sends the best class's entry dates. The hint promised these, but they were never sent. `lib/momentumSweep` records each class's entry bars (`entries`, every config). Like the forward profiles, they're live-run only: a saved run reloaded from storage keeps none, so Plot opens without markers until you re-run.
