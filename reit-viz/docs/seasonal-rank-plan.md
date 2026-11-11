# Seasonal Rank: rank stocks from their seasonal patterns (plan)

_Drafted 2026-11-11. Status: **S0–S5 BUILT 2026-11-11** (build notes and findings §6). Builds on the Seasonal Patterns suite (Event Lab ›
Performance › Seasonal Patterns, `shared/seasonalScan.ts`, `lib/seasonalWindows.ts`, `SeasonalPathPanel`),
Ranking › Validate (`lib/rankValidate.ts`) and the derived-metric pattern of `lib/eventSeries.ts`._

## 0. Ask (user's words)

> "from the seasonal patterns page create a plan to implement a stock ranking based on this page."

## 1. What exists and why it can't rank as-is

| Today | Good for | Why it's not a ranking |
|---|---|---|
| Seasonal Patterns scan: per name, the top bullish / bearish windows over a start grid × lengths, with avg, median, side-aware win %, t and the in-progress `current` | Finding a name's strongest calendar windows | Each name has its own windows on its own dates, so there is no common "now" score. |
| Upcoming windows panel + `seasonalNow` S-chips (active / upcoming, \|t\| ≥ 2) | Spotting live windows | Binary chip, no magnitude, not comparable across names. |
| Monthly view (Avg / Win / vs Subind / Hit ≥ %) | Month-of-year table | Fixed calendar months only, and it uses every year including the current one. |

The two problems a ranking has to solve:

1. **Look-ahead.** Every number on the page uses all years, including the ones a backtest would be "predicting".
   A seasonal rank is only honest if each date's score uses **years strictly before that date**.
2. **Data-mining.** The scan picks the best of ~24 starts × N lengths per name and side. With that many
   candidates, |t| ≥ 2 windows show up on random walks too, so a ranking on "best window t" overstates itself.
   The core score therefore uses a **fixed, calendar-anchored horizon from the as-of date** (no window search).
   The mined windows stay as context, and they get an out-of-sample check (§2.4).

## 2. Design

### 2.1 The core: a point-in-time seasonal forecast

For a name, an as-of date D and a horizon H calendar days, look at the same MMDD → MMDD + H span in each
prior year y (y < year(D), or y ≤ year(D) − 1 when the span would overlap D). Price each year with the SAME
pricing function the scan uses (`seasonalPricing` / `barsSeasonalPricing`), so the numbers reconcile with the page.

```
r_y      = return over [y-MMDD(D), y-MMDD(D) + H]           for prior years with data
mean, median, win% (side-aware), t = mean / (sd / √n), n
excess_y = r_y − peer mean of the same span that year      (peers = scope / subindustry, self-excluded, ≥ 3)
score    = shrunk t of excess:  t_ex · √(n / (n + k))       (k = 5 by default: few years count for less)
```

- **Excess vs peers is the default.** Cross-sectional ranking only cares about who beats whom. REIT-wide
  seasonality (everyone up in November) cancels, so the excess t is what can rank. Raw is a toggle.
- **Lookback**: all available years (≥ minYears = 5) or the last N (recency). Default all.
- **Horizons**: 2W / 1M / 2M / 3M / custom (calendar days), matching the Validate horizons (1M ≈ 30d ↔ 21 bars).
- Engine: `shared/seasonalRank.ts` (pure, shared by server, client, worker and alert), next to seasonalScan.

### 2.2 As derived metrics, so everything downstream works

Register point-in-time daily series per name, client-derived like `Earnings drift (decayed)` (`DERIVED_METRICS`
+ `derivedSeriesSources`, served by `getMetricSeries` through a dynamic import):

| Metric | Value on date t |
|---|---|
| `Seasonal edge 1M (t, vs peers)` | shrunk excess t for [t, t+30d] from years before t (also 2W / 2M / 3M) |
| `Seasonal avg return 1M` | mean prior-years return of that span, % |
| `Seasonal win % 1M` | side-aware hit rate of that span |

That buys, with no new validation code:
- **Ranking › Table / Validate** (IC, Q1−Q5, hit, within-subindustry, fitted weights, nightly alert)
- Data Explorer, Charts and walls
- **Pair Rank**: as a per-judge series, or in the new Judge Builder as a per-leg source (`Seasonal edge A − B`)

Cost: daily series ≈ days × years per name and horizon (≈ 6k × 20), cheap. It's cached per name and horizon,
computed on a worker for big scopes, and the peer mean is computed once per scope and date.

### 2.3 The Seasonal Rank view (on the Seasonal Patterns page)

A **Rank** sub-view next to the existing tables (`SeasonalSections.tsx`):

- **Controls**: scope (BasketScopeSelect / group scope, same as the page), horizon, as-of (today / a date /
  "next month start"), vs peers on/off + peer level (scope / subindustry / BICS level), lookback, min years,
  shrink k. Presets via the page's PresetBar.
- **Table**, one row per name, every column sortable and filterable (app conventions, nulls sink):
  rank, ticker, **score**, exp. return (raw and excess), median, win %, t, years, peer rank within group,
  live scan windows (bull / bear count, strongest with its t and days left, using `current`), next window
  within 14d, and the **shape** of the forward span (steady / front / back / choppy from `summarizeSeasonalPaths`).
- **Row click** → `SeasonalPathPanel` for that name's forward span: each prior year's path, the average path,
  and the in-progress year.
- **Hand-offs**: send top / bottom N to Weekly Ranks, a wall, Charts, or a Ranking template "Seasonal".
  CSV export of every column.
- **Distribution strip**: score histogram for the scope, so a "top" name with score 0.4 doesn't look like a signal.

### 2.4 Honesty: validation and controls

- **Validate** button (also Ranking › Validate with the metric): month-end rebalances, forward 1M / 3M,
  IC / t (Newey-West) / hit / Q1−Q5, all-names and within-subindustry. Everything is point-in-time by construction.
- **Placebo controls** on the result card:
  1. **Shuffled years**: assign each prior year's return to a random year and recompute. IC should collapse.
  2. **Random walks**: the same pipeline on simulated prices with each name's volatility (the HARSI-deciles
     random-walk control recipe). This is the null distribution for |t|.
- **Mined-window score, out of sample.** Optional second score from the scan's live windows (Σ ± t ×
  days-left share). It is validated only walk-forward: at each date, the scan runs on prior years only, and the
  next occurrence is the test. The card shows the in-sample vs out-of-sample gap, the price of mining.
- Findings go on the card with their date (house rule). If seasonal edge doesn't rank REITs, the page says so.

### 2.5 Integration

- **Ranking template** "Seasonal": the edge metric (+) with optional momentum / value companions.
- **Universal Screener signal** "Seasonal edge extreme" (score ≥ +2 / ≤ −2) with crossing semantics.
- **Nightly alert**: top / bottom N by seasonal score in a scope, through the alert worker (shared engine).
- **S-chip upgrade**: the chip tooltip shows the name's score and percentile in its scope.
- **Pair Rank starter judge** "Seasonal edge A − B (per leg)" in the Judge Builder.

## 3. Phases

| Phase | Deliverable | Files |
|---|---|---|
| **S0: engine** | `shared/seasonalRank.ts`: `seasonalForecastAt`, `seasonalForecastSeries`, peer-excess, shrink; golden tests: no look-ahead (changing future bars never changes a past value), reconciles with the page (full-sample call = Seasonal Patterns avg / win / t for the same span), a planted seasonality is found, random walks give \|IC\| ≈ 0 | new `shared/seasonalRank.ts`, `scripts/test-seasonal-rank.ts` |
| **S1: derived metrics** | 3 metric families × 4 horizons registered; peer-excess per scope; worker for big scopes | `lib/seasonalRankSeries.ts`, `shared/derivedMetrics`, `lib/dataService` hook |
| **S2: Rank view** | sub-view, table, controls, path panel, hand-offs, CSV, presets, hints | `pages/eventlab/SeasonalRankSection.tsx`, `SeasonalSections.tsx`, `lib/hints/*` |
| **S3: validation + placebos** | Validate card (reuses `rankValidate` + worker), shuffled-years and random-walk controls, mined-window OOS check | `components/seasonal/SeasonalValidate.tsx`, `shared/seasonalRank.ts` |
| **S4: integration** | Ranking template, Universal signal, nightly alert adapter, chip tooltip, Pair Rank starter | `rankingTemplates`, `universalSignalCatalog`, `server/alerts/adapters.ts`, `seasonalNow.tsx`, `pairRankPipe.ts` |
| **S5: verify + prod** | headless probe: rank table populates for a scope, sort / filter, row → path panel, Validate runs with placebos, metric appears in Ranking / Data Explorer; prod after deploy | scratchpad `verify-seasonal-rank.mjs` |

S0 + S2 are the visible answer. S1 + S3 make it trustworthy and reusable.

## 4. Decisions (recommendations; say if you want any changed)

1. **Score = shrunk t of the excess-vs-peers return over a fixed horizon from the as-of date** (not the best mined window).
2. **Default horizon 1M**; 2W / 2M / 3M available, custom too.
3. **All prior years** (min 5) by default; "last N years" as an option for recency.
4. **Calendar anchoring by MMDD**, same as the page, so the numbers reconcile.
5. **Prices = the page's pricing** (adjusted closes, Yahoo extension past the workbook).

## 5. Risks

- **Short histories.** Many names have < 10 years, so t is noisy. Shrinkage plus a years column and a min-years
  filter handle it, and the distribution strip shows the scale.
- **Holiday / weekend anchoring.** Use the scan's existing "located start bar within 7d" guard.
- **Overlap in Validate.** 3M horizons on monthly rebalances overlap. Use NW lags as in rankValidate, and
  label the card "optimistic" as Ranking already does.
- **Expectation management.** REIT seasonality may not rank. The placebos exist so a null result reads as an answer, not as a bug.

## 6. Build notes and findings (2026-11-11)

**What shipped**
- **Engine** `shared/seasonalRank.ts`. Each name gets one table `R[day-of-year][year]` on a leap calendar
  (Feb 29 = Feb 28 in common years). Pricing = the Seasonal Patterns client pricing (first bar on/after,
  7-day start guard, span must have finished). The forecast as of t reads that day's row over years < year(t),
  so it is causal by construction.
- **Peers** `excessTables`: own return minus the mean of the other peers in the group that year, needing ≥ 3 other peers.
- **Run module** `lib/seasonalRankRun.ts` + `workers/seasonalRank.worker.ts` (inline fallback).
- **Derived metrics** (`lib/seasonalRankSeries.ts`, category "Seasonality"; `getMetricSeries` / `CLIENT_SERIES_METRICS` /
  `derivedSeriesSources` / `DERIVED_METRICS`, same pattern as Earnings drift): 16 metrics. `Seasonal edge <2W|1M|2M|3M>`
  (calendar only), `… vs peers` (FactSet subindustry, calendar only), `Seasonal avg return <H>` (raw = the page's
  number), `Seasonal win % <H>`.
- **View:** Event Lab › Performance › **Seasonal Rank** tab (`pages/eventlab/SeasonalRankSection.tsx`, `srk-*` hints in
  `lib/hints/seasonalRank.ts`).
  - Controls: horizon, vs peers + level, **calendar only**, as-of, lookback, min years, shrink k, show N.
  - Table: score, adjusted expectation, raw avg, median, win, t, years, live / next scan windows (from the Seasonal
    Patterns scan), and an Open-in-Charts button on each row. Every column sorts and filters; nulls sink.
  - Row → that span's prior-year values + the in-window path panel.
  - Score histogram; Weekly Ranks / wall / CSV hand-offs; settings saved with Templates / workspaces.
  - Validate card: real vs calendar placebo vs random walks, plus optional mined windows in / out of sample.
- **Integration**
  - Ranking template **Seasonal**. The nightly alert works through the Ranking alert, which computes the metrics
    in the alert worker.
  - Universal Screener signal **Seasonal edge extreme** (`tech.seasonal_edge`; flagged `needsRealDates`, so it stays
    off the Pair Rank ratio judges, which run on synthetic dates).
  - S-chip tooltip shows the 1M edge on hover.
  - Pair Rank starter judge **Seasonal edge A − B (1M, vs peers)** (per leg; reads exactly the metric).

**Two design corrections found while validating**
1. **The placebo.** "Shuffle which year a return belongs to" leaves each calendar day's average unchanged, so it
   tests nothing. The placebo instead rotates each year's calendar. The first version rotated over all 366 starts,
   which let an early-in-the-year forecast pick last December's span, i.e. last month's return. Short-term
   reversal then showed up as a fake edge (t −2.6 / −3.2). It now rotates only among spans that finish inside the
   same year (golden-tested), and reads null: t −0.12 / −1.43.
2. **Calendar only (default on).** Without it, the score also carries each name's steady drift vs its peers (a
   name that beat its peers every year scores high on every date). `calendarOnly` subtracts each year's average
   span, using only spans finishing inside that year, so it stays causal (golden test with a 91d span). The raw
   avg / win columns and metrics still reconcile exactly with Seasonal Patterns (golden test 3, worst 0.0).

**Finding (local 5001 data, 98 names, 8 years of month-end rebalances, 1M / 3M; 2026-11-11)**

| Score | IC t 1M | IC t 3M |
|---|---|---|
| Seasonal score (vs subindustry, calendar only) | 0.47 | 0.44 |
| Calendar placebo | −0.12 | −1.43 |
| Random walks | 1.24 | 0.43 |
| Mined windows, out of sample | 0.72 | 0.19 |
| **Mined windows, in sample** | **5.86** | **4.99** |

**Seasonality doesn't rank this REIT universe.** Out-of-sample, the score is indistinguishable from the placebos.
The Seasonal Patterns tables' apparent edge (t ≈ 5–6) is look-ahead: the same windows chosen on prior years only
are worth t ≈ 0.7. Keep the view for what it is: a point-in-time read of a name's seasonal setup, with its own
honesty check one click away.

**Verified.**
- Golden `scripts/test-seasonal-rank.ts` passes (calendar, no look-ahead, exact reconciliation with the scan,
  planted seasonality found, random walks IC 0.001, peer excess, placebo, shrink / lookback, mined OOS has no
  future, calendar-only drift removal + causality).
- tsc, vite build and hints are clean.
- Headless probe (scratchpad `verify-seasonal-rank.mjs`, local 5210): all pass.
  - 98 names ranked, best first.
  - Table score = the metric on the as-of date (O 1.50 vs 1.4955).
  - Metric category Seasonality; Universal signal fires.
  - 1M / 3M / peers / as-of 2024-03-01 (years through 2023) all behave.
  - Row detail shows 16 prior-year bars.
  - Validate: 2.9 s. Mined windows: 55 s.
  - No page errors.
- `verify-seasonal-legs.mjs`: the per-leg starter loads exactly the metric (PLD −1.6304 both ways).

## 7. Windows mode (2026-11-11, user follow-up)

> "but how is it ranking? i just wanted to take the top windows and then rank them: these are the top stocks
> based on the criteria and the seasonality patterns"

The Seasonal Rank tab now opens in **From Seasonal Patterns windows** mode (`WindowsRank`). The point-in-time
forecast + Validate is the second mode.
- **Which windows:** each stock's windows exactly as Seasonal Patterns shows them (scan settings, per-side window
  filters, min |t|, Show N: `visibleSeasonalRows` with the page's `seasonalView`). Price-only scope names get their
  own seasonal group scan.
- **Timing filter:** any window / live now / live or starting within N days (the Upcoming panel's
  `checkWindowRelevance`).
- **Ranking:** each stock by its BEST qualifying window under the rank-by stat (Seasonal Patterns' setting by default,
  or t / Avg / Median / Win). Bullish and bearish lists side by side.
- **Rows:** window, when (live · Nd left / in Nd), avg, median, win, t, N, now %, # qualifying windows. Row click → the
  window's path chart (same loader as the Seasonal Patterns tables).
- **Hand-offs:** Weekly Ranks (best bullish first, best bearish last), wall, CSV.
- **Caveat line** under the controls: these are in-sample windows; picked on prior years only they ranked at IC t ≈ 0.7.

Local probe: 77 bullish / 29 bearish stocks ranked, ordered by best-window t (top: PECO Nov 1 → Dec 1, t 6.96).
"Live or ≤ 14d" leaves only live / soon windows, rank by Avg reorders, and row click opens the path chart.

Prod (7798b33): the forecast mode passed on current data. The headless profile restored the saved scope
(Subindustry = Retail Equity REITs, 10 names).
- Validate: real IC t 0.19.
- Mined windows: out of sample t −0.78, in sample t 1.16.

## 8. Pairs (2026-11-11)

Seasonal Rank has a **Stocks / Pairs** switch (`srk-subject`). Pairs = the Performance page's pair set (toolbar
**Pairs**: legs, a basket or a group → every A/B pair), whose ratios are already scanned for seasonal windows with
the page's settings (`pairRowData.seasonal`, composite pricing).
- **Windows mode** ranks each pair ratio by its best visible window (bullish = A has tended to beat B over that
  window). Path panels come from the pair's own bars.
- **Forecast mode** scores each pair's ratio bars point-in-time (calendar only; **peers forced off**, since a ratio is
  already relative). Validate runs on the ratios.
- Weekly Ranks / wall hand-offs are stock-only (walls take whole leg sets, not a pair list); CSV and Open-in-Charts
  (A/B) remain.

Local probe (`verify-srk-pairs.mjs`, legs O ADC NNN EPRT SPG KIM → 15 pairs): all pass.
- Windows: 11 bullish / 8 bearish pairs; top O/NNN Jan 1 → Jan 31, t 3.93; the path panel loads.
- Forecast: 15 pairs scored. Validate: IC t 0.66 (no edge).
