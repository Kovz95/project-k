# Macro Regimes on the Performance tab (plan)

_Drafted 2026-11-12. Status: **R0–R5 BUILT 2026-11-12** (build notes §5–§7). Builds on `lib/analogRegime.ts` (causal regime labels +
sliding luck test), `lib/analogMeasures.ts` (`publicationLagDays`, `carryOnto`), the FRED catalog in
`server/routes.ts` (`FRED_SERIES`, served by `/api/macro/series` + `/data/macro`), `server/macro-events.json`
(CPI / NFP / FOMC / GDP release dates 2010→2026-27), the Performance views in
`client/src/pages/eventlab/PerfFamily.tsx`, and Ranking › Validate (`lib/rankValidate.ts`)._

## 0. Ask (user's words)

> "add to the performance tab regimes - CPI regimes, interest rate regimes, when 10 yr moves up and down etc so
> it's not only arbitrary seasonal patterns"

The goal: each name's (and basket's / pair's) returns broken out by **macro state** — rates rising vs falling,
inflation hot vs cooling, curve steepening vs flattening, Fed hiking vs cutting — instead of by calendar date.

## 1. What exists

| Today | Where | Gap |
|---|---|---|
| Periods / Quarterly / Monthly / Event Returns / Seasonal Patterns / Seasonal Rank | Event Lab › Performance | All calendar- or event-anchored. Nothing conditions on macro state. |
| Event Returns: CPI / NFP / FOMC / GDP | same page | Short windows around a **release day**, not the **state** the economy is in. |
| Causal regime labels: direction over N bars, above/below a level, high/low for its own history (causal percentile) + sliding-shift luck test | `lib/analogRegime.ts` (Analogs › regime split) | Only used to split one setup's episodes. Not available per name across a universe. |
| Publication lag carry (`D`+1d, `W`+7d, `M`+45d, `Q`+100d) | `lib/analogMeasures.ts` | Reusable as is. CPI can do better with real release dates (below). |
| Growth × inflation quadrants (Goldilocks / Reflation / Stagflation / Deflation) | `/macro-regime` page | Classifies the macro tape only. Does not say which REITs did well in each quadrant. |
| β to a macro factor, plus rising/falling-regime betas | `/macro-sensitivity` | A beta (sensitivity per 100bp), not "what return did I get while in the regime". Complementary: the Regimes view links to it. |
| FRED series ready to use | `FRED_SERIES` | DGS10, DGS2, DGS5, SPREAD_10Y_2Y, T10YIE (breakevens), CPIAUCSL, CPILFESL (core), FEDFUNDS, UNRATE, BAMLH0A0HYM2 (HY OAS), mortgage rates… |

## 2. Design

### 2.1 A new Performance view: **Regimes**

A seventh view tab next to Seasonal Rank. One regime picked at a time (preset or custom). The table has one row
per name (plus basket and pair rows, same as the other views) and one column group per regime state:

```
Ticker | Name | Now (state · days in) | Rising: Ann. % | Med 1M % | Win % | N | Falling: Ann. % | … | Spread (Rising − Falling) | t / luck
```

Statistic toggle, same pattern as Quarterly / Monthly: **Avg % / Median % / Win % / vs Subind / Med vs Subind**.
Every column sorts and filters (shared `useColumnFilters`). CSV exports all statistics. Group-by, basket scope,
group scope, universe pin, templates and workspaces work like the other views. Paths sparkline column = the
average path through an episode of the selected state.

A **regime strip** sits above the table: the regime series itself, colored by state, with today's state, how long
it has lasted, and the share of history spent in each state. That shows at a glance how few independent episodes
there are (see §2.5).

### 2.2 Preset regimes

| Preset | Series | States (defaults, all editable) |
|---|---|---|
| **10Y direction** | DGS10 | Rising / Falling / Flat: 63-day change > +25bp, < −25bp, else Flat (deadband) |
| **10Y level** | DGS10 | High / Low for its own history (causal 5-yr percentile, top / bottom third) |
| **Curve** | 10Y − 2Y | Steepening / Flattening (63-day change ±15bp); toggle: Inverted vs Normal (level 0) |
| **Fed policy** | FEDFUNDS (+ FOMC dates) | Hiking / Cutting / Hold (3-month change ±12.5bp, switching on FOMC decision days) |
| **CPI trend** | CPIAUCSL YoY (core toggle: CPILFESL) | Accelerating / Decelerating (YoY change vs 3 months earlier), switching on **CPI release dates** |
| **CPI level** | CPI YoY | Hot (> 3%) / Normal (2–3%) / Cool (< 2%) |
| **Breakevens** | T10YIE | Rising / Falling (63-day change ±15bp) |
| **Credit** | HY OAS | Widening / Tightening (63-day change ±50bp) |
| **Real-rate proxy** | DGS10 − T10YIE | Rising / Falling |
| **Growth × Inflation** | the `/macro-regime` classifier | 4 quadrants |

**Two-factor grid** (R2): any two presets crossed, e.g. *10Y direction × CPI trend* → a 2×2 (or 3×3) grid of
cells per name. This answers "rates up **and** inflation cooling" questions directly.

**Custom builder** (R2): any FRED catalog series **or any ticker** (TLT, VNQ, DXY proxy, oil ETF…) ×
mode {direction over N days | level vs a value | high/low vs own history} × deadband × smoothing. Reuses
`RegimeSpec` / `regimeLabels` from `lib/analogRegime.ts`, extended to 3 states (deadband → Flat).

### 2.3 Two ways to measure "how did it do in the regime"

1. **While in regime** (default). Each trading day takes the state known **at the prior close**. A day's return
   is credited to that state. Per state: annualized compound return, mean / median of non-overlapping 21-day
   blocks, win % of those blocks, days in state. Uses all of history, and every day counts exactly once.
2. **After the regime starts** (R3, an event view). Entry = the first day of each new episode of a state.
   Forward +1W / +1M / +3M / +6M returns (mean, median, win %), with the same PathPanel as Event Returns
   (instances = episodes). This answers "what happens in the 3 months after the 10Y starts rising".

Both modes have **vs Subind** (minus the self-excluded subindustry peer mean of the same days / episode, ≥ 2
peers, the same rule as Monthly / Quarterly) and **vs universe**. The relative versions are the default for
ranking, because REITs as a group are rate-sensitive: almost every REIT does worse when the 10Y rises. The
useful cross-sectional information is **who does better or worse than peers** in that regime.

### 2.4 No look-ahead

- **Known-when.** A macro value counts only once it was public. Daily FRED +1 day. CPI switches on the actual
  **release date** from `macro-events.json` (falling back to the +45-day lag before 2010 or when a date is
  missing). FEDFUNDS switches on FOMC decision days. Weekly series +7 days. A shared `knownOn(series, date)`
  helper does this.
- **Causal thresholds.** "High for its history" uses a percentile of **past** values only (expanding or rolling
  5 years). Never a full-sample percentile.
- **Causal state for a day's return.** The state is taken at close t−1 and applied to the return t−1 → t.

### 2.5 Honesty about the statistics

Rate regimes are long and few. 2010–2026 has roughly 3–4 hiking / cutting cycles, and 2022 alone dominates
"rising rates". Daily observations inside one episode are not independent. So:

- Show **episodes** (independent spells) next to days for every state. Grey out cells with < 3 episodes.
- Significance = the **sliding-shift luck test** already in `analogRegime.ts`. The regime series is shifted
  circularly against the returns, which keeps both the regime run lengths and the return autocorrelation.
  Report the share of shifts with a spread at least this wide, plus a BH-adjusted q across the names on screen.
- **Placebo control** in the golden tests: a random-walk "macro" series must produce ≈ 5% of names with luck < 0.05.
- One caveat line on the view, like Seasonal Rank's: _"N rising-rate episodes since 2010; one cycle (2022)
  carries most of the weight. Treat the spread as a description, not a forecast, until Validate says otherwise."_

### 2.6 Regime Rank + Validate (R4)

**Regime Rank** = rank names by how they did, relative to peers, in **today's** state, using only past episodes.
**Validate** walks it forward: at each month-end, label the state, score every name on episodes that **ended
before** that date, then measure forward 1M / 3M returns. Report IC (Spearman), Newey-West t and Q1−Q5 through
the existing `lib/rankValidate.ts`. This tells you whether "REITs that beat peers last time rates rose" beat
again the next time. That is the test that separates a regime story from a tradable signal.

### 2.7 Where the computation runs

- **Engine**: `shared/macroRegimes.ts`, pure and shared by server, client, worker and alerts (the
  `shared/seasonalScan.ts` pattern). Inputs: a closes series, the labelled regime series, and options.
  Outputs: per-state stats.
- **Workbook names**: server route `GET /api/performance/regimes?spec=…` under `cachedScanRoute`. The server
  already has every ticker's closes and the FRED cache in `DATA_DIR/macro`. The subindustry pass reuses the
  Monthly / Quarterly aggregation pattern.
- **Yahoo / global-group names**: `POST /api/performance/group` gains `view: "regimes"`.
- **Baskets and pairs**: client-side with the same engine on composite / ratio bars, in a **Web Worker**
  (heavy client compute never runs on the main thread). No big results in `usePersistedState`.
- **Regime series** are computed once per spec and shared by every row. Each one is a single macro series and
  cheap to compute.

## 3. Phases

| Phase | Deliverable | Verify |
|---|---|---|
| **R0** | `shared/macroRegimes.ts`: 3-state causal labels (direction / level / history-percentile, deadband), `knownOn` with CPI release dates + FOMC days, while-in-regime stats, vs-peers pass, sliding luck test. Golden tests: synthetic stock with injected +X%/yr drift in state A recovers X; random-walk placebo gives ≈ 5% false positives; known-when check (no CPI value used before its release date). | `verify-macro-regimes.mts` |
| **R1** | **Regimes** view: preset picker (§2.2 single-factor presets), regime strip, per-state column groups, Avg / Median / Win / vs Subind / Med vs Subind toggle, sort + filter + CSV, Now column, server route + group rows, baskets + pairs in a worker, templates / workspaces. | headless: every preset renders, states sum to history, sort / filter, prod check |
| **R2** | Two-factor grid (2×2 / 3×3) and the custom builder (any FRED series or ticker, mode, window, deadband, threshold). | grid cells sum to the single-factor totals |
| **R3** | **After the regime starts** mode: episode entries, +1W … +6M forward stats, PathPanel of episodes, shared with Event Returns. | episode counts match the strip |
| **R4** | Regime Rank (today's state, past episodes only) + walk-forward Validate (IC, NW t, Q1−Q5). | placebo regime gives IC t ≈ 0 |
| **R5** | Integrations: regime shading on Charts panes; derived metric `Regime edge (<preset>)` for Ranking / Rank Matrix / Universal; alert on a regime flip ("10Y entered Rising") plus the names that historically led in that state; links to `/macro-sensitivity` (β) and `/macro-regime` (macro tape). | per integration |

R0 + R1 already answer the core ask (10Y up/down, CPI, Fed and curve regimes per name, mean and median, vs
peers). R2–R5 deepen it.

## 4. Decisions to confirm before building

1. **Default 10Y window and deadband**: 63 trading days (~3 months) ±25bp, or 21 days ±10bp (more episodes,
   noisier)?
2. **CPI**: headline or core as the default, and trend (accelerating / decelerating) or level (hot / normal / cool)
   as the default preset?
3. **Default statistic**: absolute return, or vs Subind (recommended for ranking, §2.3)?
4. **Flat state**: show it as its own column group, or hide it and compare only the two directional states?

## 5. Build notes (R0 + R1, 2026-11-12)

Decisions taken (the user said "use your recommendations"): **vs Subind is the default basis**, 10Y direction =
**3-month change ± 25bp**, CPI = **headline YoY, accelerating / decelerating**, the third (flat / middle) state is
**shown** with a "hide" toggle. Every parameter is editable ("sensitize"), plus a sensitivity grid.

- **Engine** `shared/macroRegimes.ts`: 11 drivers (10Y, 2Y, curve 10−2, real 10Y = 10Y − breakeven, daily Fed funds
  `DFF` — added to `FRED_SERIES` + prefetch, 30Y mortgage, CPI / core CPI with YoY / 3M / 6M annualised, breakevens,
  HY OAS, unemployment). Modes: direction (change over N calendar days, flat band), level (two lines; equal = two
  states), vs own history (causal percentile vs weekly past samples, 3/5/10 yrs or all). `confirmDays` hysteresis,
  default **10 for daily / weekly drivers** (without it the 10Y flipped 100+ times in 16 years), 0 for monthly.
  CPI switches on the real release date, unemployment on the jobs-report date (`macro-events.json`), else +45 days.
- **Stats** per state: annualised (abs: compound; vs Subind: mean daily excess × 252), mean / median / win % of
  21-day blocks inside spells, days, spells. Annualised needs **≥ 126 return days** in the state (`MIN_DAYS`); the
  page fades anything with **< 3 spells** (`MIN_EPISODES`). Spread = first − second state. Luck = time-shift test
  (100 deterministic shifts ≥ 1 yr). vs Subind = self-excluded subindustry mean, ≥ 2 other members (same rule as
  Monthly / Quarterly).
- **Golden tests** `verify-macro-regimes.mts` (all pass): CPI Mar-2024 known on 2024-04-10, transforms, labels,
  hysteresis, causality for all three modes, previous-close crediting, injected drift recovered (luck 0.03),
  **placebo 4.2 % of random-walk drivers with luck < 0.05**, peer excess, grid current cell = main stats.
  Note: with confirm 10 the same injected drift gives luck ≈ 0.26 — fewer, longer spells are weaker evidence.
- **Server** `routes.ts`: `GET /api/performance/regimes/known`, `GET /api/performance/regimes?spec=` (cachedScanRoute;
  universe returns + peer excess cached per data version), `POST /api/performance/regimes/sensitivity`.
- **Page** `RegimesSection.tsx` (Event Lab › Performance › Regimes): 12 presets, parameter bar, regime strip
  (spells + driver line, today's state, share and spells per state), per-state column groups, vs Subind / Absolute,
  sort + filter on every column (`perf-regimes`), CSV, sensitivity grid (scope median or one row; click a cell to
  adopt it). Baskets, pairs and names outside the workbook run in `workers/macroRegimes.worker.ts` (absolute only).
  Saved in templates / workspaces as `regimes`.
- **Local verify recipe**: the 5001 container predates the routes. Copy its data (`docker cp reit-viz:/app/data/…`)
  into a scratch dir, run `server/index.ts` there with tsx on a spare port (dev mode), and have the headless
  browser on the 5210 client re-route only `/api/performance/regimes*` to it (request interception). A second
  Vite verify instance on another port breaks React (duplicate dep pre-bundle) — don't.

## 6. Build notes (R2 + R3, 2026-11-12)

- **Engine** (`shared/macroRegimes.ts`): states generalised from 3 to N. `crossTimeline(a, b)` → state = first × 3 +
  second on days both have a reading (9 cells; `valid` drops a two-state regime's unused third state; spread / luck
  are off for crosses). **Custom drivers**: `driver: "CUSTOM"` + `custom {kind: "fred" | "ticker", id}`; the server
  fills label / freq / unit from its catalog (FRED_SERIES or COMPUTED_SERIES spreads), tickers use workbook closes
  else Yahoo. Changes: `%` series in bp (×100), `bps` series in bp (×1), anything else (VIX, oil, prices) in **% change**.
  Quarterly series +100-day lag. **After it starts**: a start = first close in a state after a close in a known,
  different state (`stateStarts`); `afterStats` gives per state × horizon (+1W/+1M/+3M/+6M = 5/21/63/126 closes)
  n / mean / median / win % / **edge** (minus the average forward return from ANY day), abs and vs Subind (sum of
  daily excess). `episodePaths` → PathPanel's PathSet (−21 … +126 closes, live = horizon not finished).
- **Golden tests** (44 pass): cross rows add up to the first regime's days where the second has a reading; starts =
  strip spells minus the first (already running) spell; injected +0.5%/day for 21 days after starts recovered
  (+10.8% vs 11.0% expected, edge +7.9); path at +21 = forward return; custom % change and bp handling.
- **Server**: `?spec2=` crosses; rows carry `a{s}h{H}{Avg,Med,Win,N,Edge}[Rel]`, `a{s}Starts`, `asp{H}[Rel]` for every
  horizon (switching horizon is instant). `/known?spec=` returns the resolved spec. Bad custom ids → 400.
- **Page**: "Cross with…" adds a Regime B parameter bar (own preset picker, ×); cross mode shows one column per
  combination with a "cells show" stat picker and a **matrix** (median of the names shown, or the clicked name; share
  of history + spells per cell; today outlined). **Measure**: While in regime / After it starts + horizon chips; in
  After mode a row click opens the episode **path panel** (one tab per state). Series picker: built-ins + "Other FRED
  series…" (catalog grouped by category) + "A ticker (its price)…". Sensitivity stays single-regime only.
- Local finding (5001 data, 10Y × CPI, vs Subind, median name): Rising · Accelerating is today's cell.

## 7. Build notes (R4 + R5, 2026-11-12)

- **R4 Regime Rank** (`shared/macroRegimes.ts` `blockScoresOverTime` / `rankToday`): a name's score for a state = t-stat
  of its 21-day in-state block returns (vs Subind excess; absolute for composites), shrunk by √(n / (n + 5)), ≥ 3
  blocks. Every regimes row carries `rankScore[Rel]`, `rankAvg[Rel]`, `rankBlocks[Rel]` for **today's** state.
  Page: Measure › **Rank for today** (score / avg block / blocks, sort + filter, CSV).
- **R4 Validate** (`validateRegimeRank`, `POST /api/performance/regimes/validate`): month-end rebalances (last N yrs),
  state at the rebalance, scores from blocks completed by then, forward 21 / 63-close sum; Spearman IC, Newey–West t
  (lag ⌈h/21⌉), IC > 0 share, Q1 − Q5; **placebo** = the same walk with the label series shifted circularly by k·n/6
  (k = 1…5), median |t| reported. ~0.1 s server-side. Golden tests: no-effect IC t 1.77, planted persistent regime
  sensitivity t 9.3 vs placebo median |t| 2.15.
- **Finding (local 5001 data, 83 names with peers, vs Subind, last 10 yrs)**: no edge for 10Y direction (+1M IC t
  −1.18, placebo |t| 0.90), CPI trend (−0.60), Fed (+1.06), 10Y × CPI (−1.02); all within chance. "Who beat peers last
  time in this regime" has not predicted who beats them next time.
- **R5 integrations**:
  - Metrics **Regime edge 10Y / CPI / Fed / Curve / Credit** (`REGIME_METRICS`, `client/src/lib/regimeEdgeSeries.ts`,
    `regimeEdgeSeries`): point-in-time own-return edge in the state known that day vs the name's average so far, %/yr;
    wired like the Seasonal metrics (derivedSeriesSources ["close"], CLIENT_SERIES_METRICS, DERIVED_METRICS, "Price
    Performance" rule) → Ranking, metric pickers, Charts series.
  - **Rank Matrix** 8th column "Macro regime" (`colRegime`, one server call; uses the Regimes view's published
    settings via `usePublishRankSettings("regime")`).
  - **Charts**: toolbar "Regime: off / preset" select (localStorage `reit-viz:charts:regime-shading`) →
    `lib/regimeShading.ts` band primitive (amber = first state, blue = second, flat unfilled), attached in ChartPane
    next to quarter shading.
  - **Alert** `macro-regime-flip` (server/alerts/adapters.ts): one hit per spell keyed `label|state|since`, so a "new"
    alert fires on entering a new state; detail = best / weakest names by Regime Rank. AlertMeButton in the Regimes header.
  - Header links to /macro-sensitivity and /macro-regime.
  - **Universal screener** (a585d76): signal `event.regime_edge` "Macro regime edge" — the Regime edge metric
    crossing ≥ +X / ≤ −X %/yr (6 presets: 10Y ±10/±20, CPI, Fed, Curve, Credit ±10). The series preload through
    `requires.valuation` (the sweep now preloads for enabled signals of ANY enabled family, not only valuation /
    fundamental); `CatalogSignal.freqFloorPerYear` 0.5 (regime signals fire ~1–3×/yr; the 4/yr price floor hid them).
    Prod: PLD shows 4 qualified setups in the Library view (none firing now).
