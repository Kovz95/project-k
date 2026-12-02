# Basket Performance: what's outperforming in each sector and basket (plan)

_Drafted 2026-12-02. Status: **built 2026-12-02 with D1–D6 as recommended** (local; not shipped yet). See §8._

## 0. Ask (user's words)

> "create a new page … maybe within the universe tab on the baskets page or another page there. it would be something
> that shows the performance of each basket over various periods of time and then the top 5 and the top worst within
> each basket. it would maybe run off the auto baskets … i just want to say what's outperforming within each sector or
> basket and then maybe also include not just the auto-made baskets but also the custom baskets as well and maybe some
> sort of z-score or relative value thing as well"

## 1. What exists to build on

| Piece | Where | Use here |
|---|---|---|
| Auto baskets | `lib/autoBaskets.ts` (virtual, rebuilt from the workbook): one per value of each classification level, Country, Exchange, and each tag column (incl. **Book › Long / Short**) | The default rows |
| Custom baskets | `useBaskets()` (server `/api/baskets`), with their own weighting (cap / equal / custom / vol) | Rows under "My baskets" |
| Basket index | `/api/basket/series` (server, chain-linked, the basket's weighting and rebalance) | Basket returns over each period, and history for the basket's own z-score |
| Name returns | `/api/performance` (workbook: 1W, 1M, 3M, 6M, 12M, quarters, custom range) and `/api/performance/group` (any other name, same math) | Member returns and the top / bottom 5 |
| Valuation | Ranking's metric loaders + `lib/rankingEngine.ts` (`computeZScores`) | Optional "cheap / rich vs basket peers" column |
| Universe hub | `pages/UniverseHub.tsx`: Workbook · Global · Baskets | Where the page goes (D1) |

Nothing today puts every basket side by side with its returns and its best / worst members; the Performance page ranks
names (and classification groups), not baskets, and doesn't cover custom baskets.

## 2. The page

**Universe › Basket Performance** (new tab after Baskets; route `/basket-performance`, palette entry).

```
[Basket sets: ☑ Sector ☑ Subindustry ☐ Industry ☐ Country ☑ My baskets ☑ Tags]  Sort by [3M ▾]  [Cap-wtd | Equal]  vs [REIT universe ▾]  [Search baskets…]

Basket                 Names  1D    1W    1M    3M    6M    YTD   12M   vs univ 3M  Up %  Spread  Move z   Top 5 (3M)                    Worst 5 (3M)
Auto Sub: Data Centers   4   +0.4  +1.2  +6.1  +14.0 …                +6.2       100%  9.8    +2.1    EQIX +18% · DLR +11% …          —
Auto Sub: Office        11   −0.2  −1.0  −3.4  −8.9  …                −16.7      18%   21.4   −1.8    VNO +4% · SLG +1% …             CUZ −19% · BXP −15% …
My: Short book           5   …
 ▸ (click a row: every member, all periods, z within basket, valuation vs peers, sparkline)
```

- **One row per basket**, grouped by kind (Sector, Subindustry, …, My baskets, Tags). Collapsible groups; the existing
  `useCollapsedGroups` pattern.
- **Return columns**: 1D, 1W, 1M, 3M, 6M, YTD, 12M, plus a custom date range. Cells shaded green / red (heatmap
  scale per column). Click a header to sort; "Sort by" also sets which period the Top / Worst 5 use.
- **vs benchmark**: the basket's return minus the benchmark's over the sort period (default benchmark: the whole REIT
  workbook, cap-weighted, D5).
- **Breadth**: % of members up over the sort period. **Spread**: best member minus worst (how much stock-picking
  matters inside the basket).
- **Move z** (D4b): the basket's sort-period return against its own history of returns over the same length (last 5
  years, rolling): +2 = an unusually strong run for this basket.
- **Top 5 / Worst 5**: member chips with their sort-period return. Hover = name and return vs the basket; click =
  chart the member, or its ratio to the basket (`OpenInCharts` with the basket as leg B).
- **Expand a row** → member table:
  - each member's returns for every period;
  - **excess vs basket** (member − basket);
  - **z within basket** (D4a): (member − basket mean) / basket std, the standouts either way;
  - **valuation vs peers** (D4c, workbook names): the chosen multiple (default P/FFO FY2, metric picker), its z vs
    basket peers ("cheap / rich vs its basket"), and its percentile vs its own history (as on Ranking);
  - a 3M sparkline;
  - **Open on Ranking** with this basket as the scope.

### Weighting (D2)

The basket's own weighting by default (auto baskets are market-cap weighted, monthly rebalance; a custom basket uses
its saved scheme), so a basket's numbers here match its BASKET: line on Charts. An **Equal** toggle switches to the
plain average of members' returns (every name counts the same), which often reads more intuitively for "what's working
in this group".

### Which baskets (D6)

- Default sets: Sector, Subindustry, My baskets, Tags. Chips add Economy / Subsector / Industry Group / Industry /
  Country / Exchange.
- Duplicated levels (Bloomberg BICS fills six fields from four levels) are hidden the same way the basket pickers hide
  them (`listedBaskets`).
- Baskets with fewer than 2 priced names are listed but greyed, with no Top / Worst.
- Global names in custom baskets are priced from Yahoo (same as their BASKET: series); names with no price are listed
  as "no data".

## 3. Data and compute

- **Member returns**: one `/api/performance` call (workbook, all periods) + `/api/performance/group` for any non-workbook
  members, then YTD and 1D from a custom-range call (`start` = last year-end / previous close). Cached per session.
- **Basket returns**: cap-weighted (or the custom basket's scheme) from `/api/basket/series` index per basket, period
  return = index(end) / index(start) − 1; equal-weight mode averages member returns instead (no extra calls).
  ~60 auto baskets + custom baskets → batched 6 at a time with progress; results cached by basket id + member list.
- **Move z**: from each basket index series: rolling N-day returns over the last 5 years, z of the latest. Computed in a
  Web Worker (`workers/basketPerf.worker.ts`), per the app rule that heavy client compute stays off the main thread.
- **z within basket / valuation z**: `computeZScores` over the basket's members (main thread, small).
- Pure math in `lib/basketPerf.ts` (period returns from an index, breadth, spread, z's) so it's unit-testable.

## 4. Fits with the rest of the app

- **Workspace / presets**: page state (sets, sort period, weighting, benchmark, expanded rows) saved with
  `useWorkspaceTab`; presets like the other screens.
- **Alerts**: out of scope for v1 (a "basket moved > 2σ" alert is a natural follow-up).
- **Hints**: `lib/hints/basketPerformance.ts` for every control (the hint test requires it).
- **Light mode / contrast**: heatmap colours via the existing palette helpers; `check-text-contrast.mjs` run.
- **Text boxes**: the search box is sized to fit (verify-fit `textfit` at 1024×640).

## 5. Phases

| Phase | Work | Done when |
|---|---|---|
| B1 | `lib/basketPerf.ts` + worker + loaders; unit tests | Golden tests: index period returns, YTD / custom range, equal-weight average, breadth, spread, both z's |
| B2 | Page: tab + route + palette, basket table, period columns, sort, groups, Top / Worst 5 | Every auto basket and custom basket listed with returns; numbers match an independent calculation |
| B3 | Expand rows: member table, excess, z within basket, valuation vs peers, sparkline, Open on Ranking | |
| B4 | Move z, benchmark picker, equal-weight toggle, custom range, workspace / presets, hints | |
| B5 | Verify locally (5210) and on prod (guarded probe, stores unchanged) | All green |

## 6. Decisions (recommendation first)

| # | Question | Recommendation |
|---|---|---|
| D1 | Where | **A new Universe tab, "Basket Performance"**, after Baskets (its own route too). Alternatives: a view inside the Baskets tab (cramped next to the editor), or under Cross-Section with Ranking |
| D2 | Basket return weighting | **The basket's own weighting** (cap-weighted for auto baskets) **with an Equal toggle** |
| D3 | Periods | **1D, 1W, 1M, 3M, 6M, YTD, 12M + custom range**; the sort period drives Top / Worst 5 |
| D4 | z-score / relative value | **All three**: (a) member return z within its basket, (b) the basket's move vs its own history, (c) valuation (P/FFO FY2 default, any metric) cheap / rich vs basket peers + vs own history. (a) and (b) in v1 rows; (c) in the expanded member table |
| D5 | Benchmark for "vs" | **The whole REIT workbook, cap-weighted**; or any basket / ticker (e.g. VNQ) |
| D6 | Default baskets shown | **Sector, Subindustry, My baskets, Tags** on; other levels, Country and Exchange one click away |

## 7. Verification

- **Unit** (`scripts/test-basket-perf.ts`): synthetic index series → exact period returns (incl. a holiday-shifted
  period start), equal-weight average, breadth, spread, z within basket, move z vs a hand-computed rolling window.
- **Local**: every auto basket appears (count matches `getAutoBaskets()` after `listedBaskets`); a custom basket made in
  the probe profile appears; one basket's 3M return equals its Charts BASKET: series over the same dates; Top / Worst 5
  equal an independent sort of `/api/performance` members; equal-weight = mean of member returns; sorting, groups,
  expand, Open on Ranking; workspace restore.
- **Prod**: the guarded probe (stores blocked, workspace GETs answered with `[]`, store snapshots before / after);
  read-only checks on the user's real auto and custom baskets.

## 8. As built

- **Files**: `pages/BasketPerformance.tsx` (Universe hub family `performance`, route `/basket-performance`, palette entry),
  `lib/basketPerf.ts` (pure maths), `lib/hints/basketPerformance.ts`, `scripts/test-basket-perf.ts` (30 checks).
- **Member prices** load through `lib/bookCorrLoad.ensureSeries` (workbook closes, else Yahoo), not `/api/performance`:
  one source gives every period including 1D, YTD and the custom start, computed by the same calendar rules.
- **Basket index**: `fetchBasketOhlcFor` (`/api/basket/ohlc`, the basket's own weighting), cached per basket.
- **Stale names** (prices stopping more than 7 days before the latest close) get no return; they still show in the
  member table. Example: LMP-GB in Auto Sub › NNN (last price 2026-03-09 locally).
- **Move z** runs on the main thread: ~70 baskets × 5 years of bars is well under a frame, so no worker was needed.
- **Open on Ranking** sets Ranking's basket-scope key (`reit-viz:basket-scope:ranking`) and navigates.
- **Presets** not added in v1; the page's settings ride the workspace (`useWorkspaceTab("basket-performance")`).
- **Local verify** `verify-basket-perf.mjs` 23/23: rows = expected auto sets; a basket's 3M equals its index over
  3 calendar months; Top / Worst 5, Up % and the equal-weight mean equal independent calculations; sort, sets, splits,
  benchmark, custom column, search, workspace restore, Open on Ranking. verify-fit clean at 1024×640 and 1440×900.

