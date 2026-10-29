# Ranking → Validate tab — consolidating Factor Backtest, Relative Strength and Ridge Ranker — plan

_Drafted 2026-10-29. Status: **SHIPPED 9da2738, prod-verified 2026-10-29** (§6)._
Companion to `docs/pair-rank-custom-composite-plan.md` (the Pair Rank Validate tab this mirrors).

## 0. Ask (user's words)

> "so what now is the difference between the pair rank page, the weekly ranks page, and the
> ranking page? … is the factor backtest, the relative strength page, really necessary still?"
> → "do the larger build now. … build a plan for this, and execute it? the bigger consolidation"

## 1. What exists today and what overlaps

| Page | Scores | Validates | Unique bits |
|---|---|---|---|
| `/ranking` | any metrics; XS z (universe + per class level), hist z/percentile, weighted composite with signs; templates; filters; pairs mode | **No** rolling validation (only a single-period "Cohort Backtest" of the top-N via `/api/cohort-backtest`) | templates, filters, grouping, hand-offs, nightly alert |
| `/relative-strength` | fixed 16 metrics + custom; XS percentile (universe / peer / blend) blended with a rolling TS z by `alpha`; weights + directions | quintile/decile buckets, Q1−Qn, IC per horizon, equity curve | TS blend, peer scope, single-name / pair "conviction" views, driver scan |
| `/factor-backtest` | exactly two metrics (multiple Y, growth X): PEG ratio or z(Y) − z(X) | same bucket/IC/equity machinery + the **quadrant** (median split on both axes, BR − rest) + sector-relative returns | quadrant, sector-relative |
| `/ranker` | five hard-coded features (12-1M mom, 3M mom, 63d vol, valuation richness, SI Δ 3M) | walk-forward **ridge** fit, OOS IC, t-stat, hit rate; latest cross-section | learned weights |

The three validation pages are the same loop (score the cross-section at each rebalance → forward
returns → IC / buckets) with three different scorers. Ranking already owns the best scorer (any
metric, signs, weights, class-level z) and the only place a composite is actually used (table,
hand-offs, alert). What it lacks is the loop.

## 2. Target state

One page, two tabs:

- **Ranking › Table** — unchanged.
- **Ranking › Validate** — walks the CURRENT composite (the Table's metrics, weights and signs
  over the CURRENT scope) forward through time, exactly as Pair Rank › Validate does for a judge:
  - scorer = the Weights contract: `s_m = dir_m · (α · xsZ_m + (1−α) · tsZ_m)`, composite
    `Σ w·s / Σ w`; `α = 1` reproduces the Table's composite Z byte-for-byte at a date (XS z over
    the names in scope); `α < 1` is Relative Strength's time-series blend (rolling window, expanding
    when 0). Higher composite = better (same convention as the nightly alert's "top").
  - **scope** = universe, or within a classification level (z within the group and returns
    demeaned by the group — Factor Backtest's "relative" mode and Relative Strength's "peer" scope,
    done the way Pair Rank's within-pairing does it).
  - rebalance every 1 / 3 / 6 / 12 month-ends, N years back; horizons 1M / 3M / 6M / 12M.
  - outputs: per-horizon IC (mean, Newey–West t, hit), Q1−Qn spread (mean, t, hit), bucket table
    (mean / median / hit per bucket per horizon), 1-period long / short / L−S equity curve, the
    per-date table.
  - **By member**: each metric validated alone (the same loop on `s_m`) — which metric carries
    the signal (Ridge Ranker's per-feature view, Relative Strength's per-metric edge).
  - **Fitted weights**: walk-forward ridge of 1M forward (group-demeaned) returns on the members'
    as-of scores → proposed weights (|β| / max|β|) and sign flips, OOS IC / t, the same noise
    flag as Pair Rank. **Apply** writes them into the Table's Weights (the proposal becomes the
    composite) — this is Ridge Ranker, on any metrics instead of five hard-coded ones.
  - **Quadrant** (shown when exactly two metrics are selected): per-date median split on each
    member score, four cells' forward returns, "both good − rest" — Factor Backtest's view.
  - kernel in a Web Worker (`workers/rankValidate.worker.ts`) with the usual inline fallback;
    page never computes on the main thread.

Retired, with alias routes so bookmarks / palette / saved workspace tabs keep landing somewhere
sensible: `/factor-backtest`, `/relative-strength`, `/ranker` → Ranking with the Validate tab open.
Two new Ranking templates carry the retired defaults: **Relative Strength** (RSE's six default
metrics) and **Ridge Ranker** (1Y / 3M price change, P/FFO FY2 −, SI Δ 3M −; its 63-day vol has
no workbook metric — documented drop).

Deliberately dropped (and why):
- Factor Backtest's raw **PEG ratio** ranking (`mult ÷ growth`): non-linear, undefined for
  growth ≤ 0; its z-score mode is a two-metric composite with signs (−, +), which is the supported
  replacement. The quadrant view is kept.
- Relative Strength's **single-name / pair conviction panels** and driver scan: the single-name
  profile is the Table row (sparklines, hist z, group z); the pair view is Pair Rank.
- Ridge Ranker's **63-day realised vol** feature: no workbook metric; Pair Rank has a vol judge.
- Ranking's "Metric Avg" window is not applied in Validate (as-of values only).

## 3. Phases

| Phase | Scope | Files |
|---|---|---|
| **V0** kernel | `lib/rankValidate.ts` (pure): `buildRankPanel`, forward fill, XS z (universe / group), rolling TS z, member + composite scores, `runRankValidate` (rebalance loop, forward returns, IC, buckets, equity, by-member, ridge fit via Pair Rank's `fitMemberWeights`, quadrant); worker; golden tests `scripts/test-rank-validate.ts` | new |
| **V1** page | Ranking tab strip (Table / Validate), `components/ranking/RankingValidate.tsx` (config, run/cancel/progress, result blocks, Apply), two templates, Cohort Backtest footnote → Validate | `pages/Ranking.tsx`, new component |
| **V2** retire | alias routes → `<Ranking initialTab="validate" />`; nav + palette entries removed; delete `pages/FactorBacktest.tsx`, `pages/RelativeStrength.tsx`, `pages/RidgeRanker.tsx`, `lib/ridgeRanker.ts` (`lib/driverScan.ts` stays — Correlation / Fib / Oscillators use it) | `App.tsx` |
| **V3** verify | tsc, golden tests, vite build; read-only proxy probe (`verify-ranking-validate.mjs`): tab, run, result blocks, by-member, fit → Apply reflected in Weights, quadrant with two metrics, within-level scope, alias routes; then prod after push | scratchpad |

## 4. Invariants the golden tests pin

1. `α = 1`, universe scope: the kernel's composite at a date equals `compositeZAt` over the same
   rows (Table parity).
2. Flipping every sign negates every IC and swaps Q1 ↔ Qn exactly.
3. Scaling all weights by a constant changes nothing.
4. Synthetic panel where one metric is a noisy predictor of next-month return and another is
   noise: by-member IC separates them, the fit zeroes the noise, a sign-flipped twin is proposed
   flipped, OOS IC is significant; a pure-noise panel is flagged.
5. Within-group scope on a panel with a strong group drift: universe IC is driven by the drift,
   within-group IC is not.
6. Quadrant: "both good" cell outperforms when both metrics are predictive.

## 5. Risks / decisions

- **Sign convention.** The Table sorts composite Z ascending by default (cheap multiples first
  under + signs); Validate follows the Weights contract and the alert (higher composite = better).
  A composite with multiples on + will show a NEGATIVE IC — that is the information, and the fit
  proposes the flips.
- **Lookahead.** Values are as-of (workbook series are point-in-time estimates / prices);
  forward fill is capped (21 bars market metrics, 378 parsed fundamentals). Returns are close-to-close.
- **Learned weights are shown, never silently applied** — same rule as Pair Rank.
- Saved workspaces that contain a `factor-backtest` / `relative-strength` / `ranker` tab keep
  that state in the cache; nothing reads it; harmless.

## 6. Build + verification record

**Built 2026-10-29.** `lib/rankValidate.ts` (kernel), `workers/rankValidate.worker.ts`,
`components/ranking/RankingValidate.tsx`, Ranking tab strip (`rk-tab-table` / `rk-tab-validate`),
templates **Relative Strength** and **Ridge Ranker** (templates may now seed signs via
`metricDirections`), metric chips carry `rank-metric-chip-<m>` / `rank-metric-remove-<m>`, alias
routes in `App.tsx`; `pages/FactorBacktest.tsx`, `pages/RelativeStrength.tsx`, `pages/RidgeRanker.tsx`
and `lib/ridgeRanker.ts` deleted (nav + palette entries removed). tsc, `vite build` (the worker is
its own chunk) and both golden suites clean.

**Golden tests** (`npx tsx scripts/test-rank-validate.ts`, 12 sections, 34 checks): forward-fill cap;
rolling / expanding TS z vs brute force (1e-12); within-group z; off-axis stamps land on the next
axis date; rebalance picking; **Table parity** (α = 1 composite = `compositeZAt`, 0.0 Δ); planted
signal — by-member IC 0.53 / 0.02 / −0.53, fit weights 1.00 / 0.02 / 1.00 with the twin flipped,
OOS IC 0.53 (t 41), applied composite IC 0.53, L−S equity 44×; sign flip negates every IC and
spread exactly, weight scaling is a no-op; a planted group drift gives universe IC 0.74 and
within-group IC −0.003; quadrant "both good − rest" t 27; TS blend warms up; pure noise t 0.7 /
fit t 0.5; bucket assignment.

**Verified** (read-only Vite proxy on 5210 → prod FactSet data; `verify-ranking-validate.mjs`,
45/45): tab strip; Relative Strength template → 6 metrics with signs −−++++; Validate empty state;
run over 72 names, 36 monthly rebalances 2023-10 → 2026-09 in 12–18 s (loading dominates; the
kernel is ~1 s); four summary cards; by-member table (6 + composite) with signs; fitted weights
block — OOS IC 0.02 (t 0.46, 30 periods) → flagged as noise, 6 proposals in [0, 1] with the
strongest at 1; bucket table 5 × 4 horizons; L−S equity 1.18×; latest chips; 36 per-date rows
newest first; **Apply** writes the proposal into the Table's Weights (sliders = round(w·50), signs =
template signs with the proposed flips) and flags the result stale; two metrics + within
Subindustry (15 groups) → quadrant + both-minus-rest rows, 3 member rows; pairs mode defers to
Pair Rank with Run disabled; `/factor-backtest`, `/relative-strength`, `/ranker` open Ranking on
the Validate tab with no nav link left. Zero page / console errors.

**Honest findings on the 72 REITs (3y, monthly):** the Relative Strength framework's composite
reads IC 0.06 at 1M (t 1.8) rising to 0.23 at 12M (overlapping windows — optimistic t); the two
multiples carry it (P/AFFO FY2 IC 0.08 t 2.4, P/FFO FY2 0.09 t 2.3), growth / momentum / 52-wk
members are ≈ 0; the fitted blend does not beat noise OOS. The cheap-multiple edge is largely
**between** subindustries: the two-metric "both cheap" quadrant beats the rest by +0.8 % / 1M
(t 2.0) on the universe but −0.1 % (t −0.4) within Subindustry.

**Probe gotchas:** Run must wait for the Table's data (its scope defines the names) — the page
now disables Run and shows `rk-val-loading` while the metric query is in flight; poll the DOM every
5 s during a run; Radix Select options are picked by `[role="option"]` text; the Weights dropdown's
slider value is `round(w · 50)`.

**Prod (9da2738, deploy run 40954767796):** the same probe read-only against `https://45.63.20.126`
(`PROD=1`: prefs / alerts / workspaces / kv / custom-charts / classification-overrides blocked at the
network level, `?kiosk=1`) — 45/45 with identical numbers (36 rebalances, 1M IC 0.06 t 1.81, fit OOS
IC 0.02 t 0.46 over 30 periods, flagged as noise; within Subindustry 15 groups; all three alias
routes). Zero page / console errors.
