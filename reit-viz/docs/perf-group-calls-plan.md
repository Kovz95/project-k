# Group calls on every Performance view (plan)

_Drafted 2026-11-13. Status: **COMPLETE: P0–P5 SHIPPED 2026-11-13** (3cbd8a0, c7b122e, 38d6262, cd9318a, c7debbc, 7de8c42; all prod-verified; notes §5). **Finding: no view's group calls have an out-of-sample edge.** Extends the Seasonal Patterns "Group calls" panel
(docs/seasonal-group-calls-plan.md: `lib/seasonalGroupCalls.ts`, `components/seasonal/SeasonalGroupCalls.tsx`,
`lib/excessBars.ts`, `lib/seasonalGroupValidate.ts`) to the other Event Lab › Performance views. It reuses the
point-in-time seasonal machinery in `shared/seasonalRank.ts` (`buildReturnTable`, `forecastAt`,
`calendarPlacebo`) and the event loaders behind the Event Returns view._

## 0. Ask (user's words)

> "can you also apply this to the other tabs with the performance tab?" → which views: **"all of them"**;
> Validate on each: **"Yes, each with Validate"**.

Every Performance view gets a panel that says which classification groups (FactSet's 6 levels or BICS's 4, by
data mode) stand out, with the same breadth and significance discipline as Seasonal Patterns. Each panel also
gets a walk-forward check of whether its calls came true.

## 1. What each view measures, and what its "group call" means

| View | Per-name signal today | Group call means | Outcome for Validate |
|---|---|---|---|
| **Monthly** | Month-of-year avg / win % / vs-Subind per name | "These groups have historically beaten the rest of scope in **this month** (and next)" | The group's excess return in that calendar month in year Y, with the signal from years < Y only |
| **Seasonal Rank** | Point-in-time seasonal score per name (next 1M / 3M) | "These groups rank highest / lowest for the next 1M / 3M" | The group's forward 1M / 3M excess return from each check date |
| **Periods / Quarterly** | Trailing returns (1W … YTD, quarters) | "These groups have led / lagged over the trailing period": a **momentum** read, not a seasonal one | The forward same-length excess return: does leadership persist? |
| **Event Returns** | Average return around the selected event type | "These groups react best / worst to <event>" | The group's excess reaction at the **next** event, with the signal from prior events only |
| _Regimes_ | Returns by macro regime | "These groups do best / worst in the **current** regime" | The group's excess return over the next regime span. Included because the user said "all"; it needs the regime engine's point-in-time state |

## 2. Design

### 2.1 One engine for continuous scores

Seasonal Patterns votes with windows. The other views give **one signed score per name**: an excess return, a
seasonal score, an event reaction. New in `lib/seasonalGroupCalls.ts` (renamed in place to a general
group-calls module, keeping its exports):

- `groupScoreCalls(scores: Map<name, number>, metas, scope, { levels, minNames, minShare, permutations })` →
  the same `SGGroupRow`-shaped output (`share` becomes "share of members on the call's side", plus
  `mean` / `poolMean`).
- **Statistic:** the group's mean score (winsorised at the 5th / 95th percentile of the scope) minus the pool
  mean.
  - Permutation test: shuffle which group each name belongs to, keeping group sizes. Benjamini–Hochberg across
    levels × directions.
  - Breadth gate: ≥ 3 names with a score, and ≥ 60% of them on the call's side.
  - Leave-one-name-out: the call must survive dropping its single most extreme name. This is the score
    analogue of leave-one-group-out.
- **Scores are always relative to the scope** (each name's value minus the scope median, or a vs-rest series),
  so a market-wide move is never a call. This is the lesson from Seasonal Patterns, where every price window was
  bullish.

### 2.2 Per view

- **Monthly:** score = the name's month-of-year **excess** average (vs the equal-weight rest of scope, from
  the vs-scope bars) for the current month. A toggle shows next month. The existing Avg / Win / vs-Subind
  columns stay as they are.
- **Seasonal Rank:** score = the view's point-in-time seasonal score at the selected horizon (already relative
  when "vs peers" is on; otherwise de-meaned).
- **Periods / Quarterly:** score = the trailing return over the selected period minus the scope median. The
  label makes clear it is momentum.
- **Event Returns:** score = the average excess reaction to the selected event type (vs the rest of scope on
  the same days).
- **Regimes:** score = the average excess return in the current regime (the view's regime definition).

### 2.3 Panel

One shared component, generalised from `SeasonalGroupCalls`: `components/perf/PerfGroupCalls.tsx`.
- Outperform / underperform cards: group, level, mean vs pool, breadth, q, the members' scores on click.
- The "Every group at <level>" table, CSV and the mode note.
- **Validate** with its result block.

Each view supplies `scores`, a title ("this month", "next 3M", "trailing 6M", "around CPI") and a validate
adapter. Seasonal Patterns keeps its window-vote panel; it stays one family visually.

### 2.4 Validate (walk-forward, per view)

The protocol is the same everywhere: on each check date (month-ends), compute every name's score from data
available **then**, make the calls with the panel's rules, and score the call on the group's realised excess
over the view's horizon, signed by direction. Two placebos:
- **Shuffled group:** a random same-size group on the same date.
- **View-specific:**
  - Monthly and Seasonal Rank: `calendarPlacebo` (each year's calendar rotated).
  - Periods: the same call six months later.
  - Events: a random non-event date.
  - Regimes: a shuffled regime state.

t-stats are taken over check dates. Golden tests run on random walks: calls ≈ 50% hit, |t| < 2.

All of it runs in one worker (`workers/perfGroupValidate.worker.ts`) with per-view adapters in
`lib/perfGroupValidate.ts`. The inputs are the scope names' closes (already loaded for the vs-scope bars) plus
the event dates / regime series where needed.

## 3. Phases

| Phase | Scope | Done when |
|---|---|---|
| **P0** | `groupScoreCalls` engine + golden tests (planted group, uniform pool = no call, leave-one-name-out, BH); `PerfGroupCalls` component; shared vs-scope closes loader lifted out of the Seasonal Patterns query | Tests green |
| **P1** | **Monthly**: panel + Validate (point-in-time month excess, calendar placebo) | Probe local + prod; finding recorded |
| **P2** | **Seasonal Rank**: panel + Validate (point-in-time score, forward excess) | Probe + finding |
| **P3** | **Periods / Quarterly**: momentum panel + Validate | Probe + finding |
| **P4** | **Event Returns**: panel + Validate (next-event reaction) | Probe + finding |
| **P5** | **Regimes**: panel + Validate (needs point-in-time regime state; may reuse `macroRegimes` engine) | Probe + finding |

Order: P0 → P1 → P2 → P3 → P4 → P5, pushing and prod-verifying after each phase.

## 4. Open points (defaults chosen)

- **Minimum breadth:** 3 names, with 60% on the call's side. q ≤ 0.10 for a call, p ≤ 0.10 for a lean (same
  as Seasonal Patterns).
- **Monthly** looks at the current month by default; next month is a toggle.
- **Periods** defaults to the view's selected period column.
- Seasonal REIT signals have shown no out-of-sample edge so far (Seasonal Rank, live-window course, Seasonal
  Patterns group calls). Expect the Validate blocks to say so. The panels are for reading where the evidence
  clusters.

## 5. Build notes / results

### P0: score engine (3cbd8a0)

- `lib/groupScoreCalls.ts`: winsorised group mean vs pool, permutation (sizes kept), **two-sided p**, BH,
  breadth (≥ 3 names, ≥ 60% on side), leave-one-name-out, and leave-one-group-out (vs the rest without any one
  other group, the gap must keep its sign and half its size).
- Tests: `scripts/test-group-score-calls.ts`; 20 noise draws give 1 call.
- The noise test exposed a **one-sided p in the Seasonal Patterns engine**, fixed in both engines (see
  docs/seasonal-group-calls-plan.md, Correction).

### P1: Monthly (c7b122e, prod-verified)

**Files:**
- `lib/perfGroupScores.ts` (`monthTable`, `monthScore`, `monthlyScores`, `validateMonthly`, the generic
  `PGValidateResult`)
- `workers/perfGroupValidate.worker.ts` + `lib/perfGroupRun.ts`
- `components/perf/PerfGroupCalls.tsx` (the shared panel)
- `lib/hints/perfGroupCalls.ts` (prefix `pgc`)
- PerfFamily: the shared `/perf-scope-bars` query (closes + vs-scope bars, used by Seasonal Patterns too); the
  panel mounts on the Monthly view with a this / next month toggle (`pgc-month-*`).

**Golden tests** (`scripts/test-perf-group-validate.ts`):
- A planted Storage December effect: real calls t 3.5, mean +3.1%; the wrong-month placebo gets +0.4% and
  the random group +0.8%.
- Random walks: 7 false calls in 130 checks (within the 10% FDR budget); calls + leans hit 37%, no
  significant edge.

**Prod (2026-11-13, FactSet, 70 names scored; only sub-industry has contrast):**
- **November calls:**
  - Hotels outperform, +3.18% vs pool −0.05%, 6/6 names, q 0.003.
  - **NNN underperform**, −1.59%, 14/14, q 0.003.
  - Multi-Type outperform, +1.99%, q 0.084.
  - Retail outperform, +1.09%, q 0.084.
- **December:** only a Hotels lean (+0.58%, q 0.35).
- These agree with the Seasonal Patterns readings (Retail / Hotels up, NNN down).

**Walk-forward** (142 monthly checks, 2015-01 → 2026-10):

| | Real | Wrong month (+6) | Random group |
|---|---|---|---|
| Calls | 233 · hit 55% · +0.02% (t 0.0) | 231 · 44% · −0.45% | 232 · 53% · −0.03% |
| Leans | 158 · hit 45% · −0.25% | 159 · 50% · −0.18% | 158 · 53% · +0.18% |

**Reading:** Monthly makes many calls (about 1.6 per month), but **they have not come true out of sample**.
The mean excess is zero (t 0.0). Same answer as every seasonal REIT test so far.


### P2: Seasonal Rank (38d6262, prod-verified)

**Implementation:**
- `seasonalRankScores` / `validateSeasonalRank` in `lib/perfGroupScores.ts`, with a worker branch
  `view: "seasonal-rank"`.
- The panel sits above `SeasonalRankSection` and follows the view's horizon, min years, lookback and shrink.
- Score = `forecastAt` (shrunk t) on each name's **excess** span table (vs the equal-weight rest of scope),
  prior years only.
- Validate: 1st and 15th of each month; outcome = the group's mean excess return over the horizon, read from
  the same span table for the realised year.
- Placebos: `calendarPlacebo` tables (MM-DD alignment broken) and a random same-size group.

**Golden test:** a planted March effect gives real calls t 6.9 (+3.7%) against −0.07% for the rotated placebo
and 0.00% for the random group; noise shows no edge.

**Prod (1M horizon, 70 names, 2026-11-13):**

| Group | Call | Mean score vs pool | Names | q |
|---|---|---|---|---|
| Hotels | outperform | +0.73 vs −0.11 | 6/6 | 0.014 |
| NNN | underperform | −0.52 | 14/14 | 0.058 |
| Industrial | outperform | +0.50 | 6/7 | 0.058 |
| Apartments | underperform (lean) | | | 0.10 |

**Walk-forward** (283 checks, 2015-01 → 2026-10):

| | Real | Calendar-rotated | Random group |
|---|---|---|---|
| Calls | 547 · hit 51% · −0.04% (t −0.1) | 138 · 57% · +0.64% (t 1.4) | 546 · 51% · −0.01% |
| Leans | 272 · 50% · −0.12% | | |

**Reading:** no edge. This matches the Seasonal Rank single-name finding (2026-11-11).

### P3: Periods / Quarterly momentum (cd9318a, prod-verified)

**Implementation:**
- `momentumScores` / `validateMomentum`, with a worker branch `view: "momentum"`.
- The panel sits on both the Periods and Quarterly views, with lookback 1M / 3M / 6M / 12M (`pgc-lookback-*`)
  and a "momentum, not seasonality" label.
- Validate: checks one window apart (non-overlapping); outcome = the group's excess over the next window.
- Placebos: the same call +126 bars, and a random group.

**Fix in this phase: overlapping outcomes.**
- With month-end checks and a 3M window, consecutive checks shared about two thirds of their outcome. Pure
  noise gave t 3.0.
- Momentum and Seasonal Rank now use non-overlapping checks; noise shows no edge.
- Seasonal Rank re-measured on prod (1M): **249 calls, hit 53%, +0.05% (t 0.0)**, the same conclusion. Its
  panel text is updated.
- The G3 Seasonal Patterns walk-forward got the same fix later (b255f84): 0 calls; 10 leans, −0.71% (t −1.1).

**Golden tests:**
- Persistent drift: real calls t 25 and the +6M placebo also t 22. That's the honest "always ahead" case;
  both beat the random group.
- Noise: 5 calls, no t.

**Prod (2026-11-13, 72 names):**
- **3M calls:**
  - Hotels outperform: +15.5% excess vs pool +0.7%, 6/6, q 0.006.
  - Towers outperform: +12.7%, 3/3, q 0.03.
  - NNN underperform: −4.3%, 14/14, q 0.03.
  - Apartments lean underperform.
- **12M:** Hotels +36.8% (q 0.008); NNN and Apartments are leans.

**Walk-forward (3M, 62 checks 2011-04 → 2026-07):**

| | Real | +6 months | Random group |
|---|---|---|---|
| Calls | 145 · hit 52% · −0.22% (t −0.2) | 138 · 56% · +0.76% (t 0.7) | 144 · 49% · +0.08% |
| Leans | 50 · 66% · +1.87% (t 1.1) | | |

**Reading:** group momentum has not persisted. Calls identify who led, not who will.

### P4: Event Returns (c7debbc + date fix, prod-verified)

**Implementation:**
- `eventReaction` / `eventScores` / `validateEvents`, with a worker branch `view: "events"`.
- The panel sits on the Event Returns view for the selected event type, with window +1D / +1W / +1M
  (`pgc-ewin-*`). It uses the view's convention: event-day close → +w bars.
- Events come from `getEvents()`: macro releases are shared from `__macro__`; earnings and ex-dividend are per
  ticker.
- Validate:
  - Macro: every release is a check.
  - Company: every quarter is a check, and each member's outcome is its first event inside the quarter.
  - Scores use only earlier events.
  - Placebos: the same call on a non-event date (+15 days), and a random group.
- **Fix:** junk event dates (Excel's 1899 zero date) labelled the check range "1899 → …". Dates are now
  filtered to the price history, and first / last report the checks actually used.

**Golden tests:**
- A planted post-event bump: macro t 74 and company t 50; the non-event placebo is about 0.
- Noise: no edge.

**Prod (2026-11-13, 72 names):**
- **Earnings (+1W):**
  - Office underperform: −0.45% vs pool +0.07%, 5/5, q 0.07.
  - Retail and Towers lean outperform.
- **CPI (+1W):**
  - Retail underperform: −0.31%, 10/10, q 0.007.
  - Industrial outperform: +0.27%, 7/7, q 0.017.

**Walk-forward (earnings, +1W, 62 quarterly checks):**

| | Real | Non-event date | Random group |
|---|---|---|---|
| Calls | 31 · hit **35%** · −1.16% (t −1.6) | 31 · 32% · −0.23% | 31 · 45% · −0.04% |
| Leans | 64 · 56% · +0.36% (t 1.3) | | |

**Reading:** no edge. Calls, if anything, reversed, but not significantly. CPI and the other macro types can
be validated from the panel; only earnings is recorded here.

### P5: Regimes (7de8c42, prod-verified)

**Implementation:**
- `regimeScores` / `validateRegimes` / `stateAt`, with a worker branch `view: "regimes"`.
- The panel renders inside `RegimesSection` from the view's own point-in-time timeline (presets, custom
  drivers, crossed regimes). The page passes the vs-scope bars through the `groupCalls` prop.
- Score = annualised mean daily excess return on past days in today's state (the state known at the prior
  close), with ≥ 126 days in the state.
- Validate:
  - Monthly checks, 21 bars apart (non-overlapping), using the state known that day.
  - Scores come from earlier days only, via per-state prefix sums (19 s → under 1 s in the golden test).
  - Outcome = the group's excess return over the next 21 bars.
- Placebos: the scores of a different state, and a random group.

**Golden test:** a state-dependent group gives real calls t 16.7; the other-state placebo is exactly
reversed; noise shows no calls.

**Prod (2026-11-13, default preset: 10Y yield, 91-day change ±25bp; today = Rising):**
- Office underperform: −9.5% annualised excess vs pool +0.4%, 5/5, q 0.03.
- Leans: Self-Storage outperform (+9.0%) and Apartments underperform (−5.5%).

**Walk-forward (166 monthly checks, 2013-01 → 2026-10):**

| | Real | Different state | Random group |
|---|---|---|---|
| Calls | 311 · hit 51% · −0.70% (t −0.6) | 371 · 53% · +0.16% | 309 · 50% · +0.02% |
| Leans | 230 · 52% · +0.88% (t 1.5) | | |

**Reading:** no edge.

## 6. Summary across views (prod, 2026-11-13)

| View | Calls (walk-forward) | Mean outcome (signed) | t |
|---|---|---|---|
| Seasonal Patterns (window votes) | 0 calls · 10 leans | −0.71% | −1.1 |
| Monthly | 233 | +0.02% | 0.0 |
| Seasonal Rank (1M) | 249 | +0.05% | 0.0 |
| Periods / momentum (3M) | 145 | −0.22% | −0.2 |
| Event Returns (earnings +1W) | 31 | −1.16% | −1.6 |
| Regimes (10Y 91d) | 311 | −0.70% | −0.6 |

**Conclusion:**
- Every panel describes where the evidence clusters today. Across views it keeps pointing the same way
  (Hotels / Retail up, NNN down on the seasonal views; Office weak around earnings and in rising-rate
  regimes).
- No view's calls have come true out of sample.
- Two method lessons carried through the build:
  - **two-sided p** when the direction is read off the data;
  - **non-overlapping checks** whenever outcomes span more than the check spacing.

## 7. Ranges + widening on every view (2026-11-13: 275f54b, 51992dd; prod-verified)

**What each row shows:**
- Every group row (cards + table) shows **bear / mid / bull = the 20th / median / 80th percentile of the
  group's own past outcomes** under that view's rule.
- The rules live in `perfGroupScores`: `monthlyGroupRange`, `seasonalRankGroupRange`, `momentumGroupRange`,
  `eventGroupRange`, `regimeGroupRange`:

  | View | Past instances |
  |---|---|
  | Monthly | the same month in earlier years |
  | Seasonal Rank | the same span in earlier years |
  | Periods | earlier non-overlapping windows |
  | Event Returns | earlier events (company: earlier quarters) |
  | Regimes | earlier H-spaced days in the same state |

- Widen bear / bull options are Off / ×1.25 / ×1.5 / ×1.75 / ×2 / ×2.25 (`pgc-bear-widen-*`,
  `pgc-bull-widen-*`), in log space.

**Validate:** each walk-forward calibrates the ranges on **every group at every check**
(`RangeAcc` / `rangeGroups`; history strictly before the check) and reports fitted bear / bull factors
(`pgc-validate-range`).

**Golden test (noise):** history ranges come out somewhat narrow (Monthly 28 / 43 / 29, momentum 23 / 53 / 24)
because early checks have few past instances.

**Prod fits → defaults (nearest option) → calibration with the defaults:**

| View | Raw below / inside / above | Fit bear / bull | Default | With default |
|---|---|---|---|---|
| Monthly | 29.8 / 42.0 / 28.3 | ×1.68 / ×1.67 | ×1.75 / ×1.75 | **19.2 / 61.6 / 19.2** |
| Seasonal Rank 1M | 27.9 / 44.4 / 27.7 | ×1.57 / ×1.60 | ×1.5 / ×1.5 | **21.3 / 57.3 / 21.4** |
| Periods 3M | 25.1 / 49.8 / 25.1 | ×1.27 / ×1.26 | ×1.25 / ×1.25 | **20.2 / 59.4 / 20.4** |
| Event Returns (earnings +1W) | 26.3 / 49.0 / 24.8 | ×1.39 / ×1.27 | ×1.5 / ×1.25 | **18.9 / 60.6 / 20.5** |
| Regimes (10Y 91d) | 25.4 / 49.5 / 25.1 | ×1.30 / ×1.26 | ×1.25 / ×1.25 | **20.6 / 59.3 / 20.0** |

**Notes:**
- The defaults are fitted at each view's default settings; other settings re-fit via Validate.
- Views built on fewer past instances (Monthly, Seasonal Rank: about 10–16 years) need the most widening.
