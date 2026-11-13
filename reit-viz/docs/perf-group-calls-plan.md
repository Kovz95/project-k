# Group calls on every Performance view (plan)

_Drafted 2026-11-13. Status: **PLAN, nothing built.** Extends the Seasonal Patterns "Group calls" panel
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

_(empty: fill in per phase.)_
