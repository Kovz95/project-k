# Macro Regimes on the Performance tab (plan)

_Drafted 2026-11-12. Status: **PLAN — not built.** Builds on `lib/analogRegime.ts` (causal regime labels +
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
