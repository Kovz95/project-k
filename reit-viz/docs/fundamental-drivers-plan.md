# Fundamental drivers plan — "which reported KPI moves this stock, and which way?"

Status: SHIPPED 2026-10-31 — commit c0b10c6, deploy run 41210148693 success, prod verified read-only
(scratchpad `prod-drivers-probe.mjs` 12/12: DLR ΔQoQ series via the API, EQIX Drivers table with FFO/share YoY
on top at t 4.35, group view pools the 5 covered names, Ranking "Reported acceleration" present, no workspace
row leaked). §9 records what was built and how it was verified. Companion to `docs/fundamentals-integration-plan.md`
(phases A–F, all shipped): this plan adds a second-derivative transform to the fundamentals grammar
(Phase 0) and a new Event Lab family that ranks a company's reported KPIs by how much of the print
reaction they explain (Phases 1–3).

The two questions that prompted it (2026-10-31):

1. *Can I screen for acceleration / deceleration — any second-derivative read on fundamentals?*
   Today only as an event: Universal `fund.yoy_accel` fires on the print bar when YoY moves ≥ k pts
   print-to-print (`lib/fundamentalSignals.detectAcceleration`). There is no ΔYoY **series**, so no
   cross-section table, column filter, Ranking template or Scatter axis can sort the universe by it.
2. *Which of these fundamental metrics is moving the stock the most, in either direction?* Nothing
   answers it directly. Attribution splits a move into multiple vs estimate; the Earnings tab shows
   one surprise metric at a time; Ranking › Validate measures cross-sectional IC across the universe,
   not within one name's history; Macro Sensitivity's factor can't be a reported KPI.

## 0. TL;DR

- **Phase 0 — acceleration transform.** Extend the name grammar with a second-order token:
  `"<base> (Q) YoY % ΔQoQ"` = this print's YoY % minus the prior quarter's, in pts (FY cadence:
  `… (FY) YoY % ΔYoY`). Computed on request like every transform (`shared/derivedMetrics
  derivedPairs`), so it lights up in every MetricPicker, column filter, Heatmap/Ranking/Universe/
  Scatter, Pair Rank basis, alerts — with no per-page code. Add a Ranking template "Reported
  acceleration" and a `FundMeasure "yoy_accel"` so the Universal / Event Lab signal reads the series.
- **Phase 1 — drivers kernel.** `client/src/lib/fundamentalDrivers.ts` (pure, worker-safe): one
  observation per (ticker, print) = reaction return on the correctly-timed reaction bar (reuse
  `lib/earningsReaction.loadPrintEvents`) × every reported concept's value / QoQ / YoY / ΔYoY / vs-Street
  at that print. Per (KPI, measure, horizon): n, slope per 1σ, r, R², t, Spearman ρ, hit rate,
  partial r beyond the headline surprise, latest print's reading and implied reaction. Pooled version
  z-scores each KPI within its own ticker before pooling across a group.
- **Phase 2 — Event Lab › Drivers (ticker view).** Ranked KPI table (sortable, column filters),
  click → scatter with the OLS line and period labels, print list. Alias route `/fundamental-drivers`.
- **Phase 3 — group view + market excess.** Pool across a classification / basket scope (only
  covered names), excess-vs-benchmark reaction (same market control as Macro Sensitivity), per-ticker
  breakdown under each pooled row.

Honesty up front: prod holds **5 companies** (ADC 31 quarters, WY 30, DLR 20, EQIX 15, RYN 14 — from
`/api/fundamentals/health` 2026-10-31). A per-name regression on 14–31 prints across ~15–20 KPIs × 4
measures will produce a few |t| ≥ 2 rows by chance. The surface must say so (n column, hit rate, a
"≈ k rows expected by chance" note) and the pooled view is the one to trust as coverage grows
(`scripts/fundamentals-batch/`).

## 1. What exists today (verified against code 2026-10-31)

| Surface | What it does | Why it doesn't answer "what moves the stock" |
|---|---|---|
| Universal Screener `fundamental` family (`lib/universalSignalCatalog.ts` ~L1380–1440, kernel `lib/fundamentalSignals.ts`) | 8 `fund.*` print signals: `yoy_sign_flip`, `yoy_accel` (±k pts print-to-print), `margin_inflection`, `kpi_extreme`, `dividend_change`, `leverage_cross`, `vs_guidance_mid`, `print_today`; hit rate per signal | Event detector, one signal per row; no explanatory ranking across KPIs; no ΔYoY series for cross-section |
| Event Lab › Earnings (`pages/eventlab/EarningsFamily.tsx`, `lib/earningsReaction.ts`) | Reaction-bar rule (BMO/AMC/inferred), reaction / gap / run-up / forward paths per print, surprise on revision / FMP / **reported** basis (`loadReportedSurprise`: NQ consensus → FY vs FY1/FY0 → YoY stand-in) | One surprise metric at a time; verdict is about the reaction size, not about which KPI drove it |
| Event Lab › Study (`StudyFamily.tsx`, condition `fundKind: "Concept"`, `fundMeasure` level/qoq/yoy) | Forward returns after a fundamental condition | One condition per run; no ranking |
| Ranking › Validate (`lib/rankValidate.ts`) | IC per member metric at 1/3/6/12M across the universe; reported metrics eligible | Cross-sectional across names, monthly rebalance; not "within this name, which KPI explains the print day" |
| Attribution (`lib/attribution.ts`, basis `ACT` = reported TTM) | Δln P = Δln M + Δln E | Says multiple vs estimate, not which KPI |
| Macro Sensitivity (`lib/macroSensitivity.ts`) | OLS β to a factor with market control | Factor = FRED series or ticker only |
| Scatter (`pages/Scatter.tsx computeRegression`) | Cross-sectional OLS with R² | Cross-sectional at one date |
| Correlation › driver scan (`lib/driverScan.ts`) | Best window/lag Pearson of macro factors vs a target series | Macro factors, daily series; not print events |

Transforms (`shared/fundamentalTransforms.ts`): grammar `"<base> (Q|FY)[ TTM] <QoQ|YoY|2Y> <%|Δpts|Δbps>"`,
one comparator only. `TRANSFORM_RE` rejects a second comparator. Computed on request in
`shared/derivedMetrics.derivedPairs` (server `routes.ts encodedMetric` and client `dataService` lazyRaw)
from the stored base + the `__fiscal_period_end (Q|FY)` companion — nothing is pre-projected, so a
grammar extension costs no storage.

## 2. Data per observation

One observation = one (ticker, print). Everything below already exists as a loader or a series.

**y — the reaction** (from `loadPrintEvents(ticker, { surprise: { basis: "reported", metric: "auto" } })`,
which returns `PrintEvent[]` with `reactionIdx`, `reactionRet` (prior close → reaction close, adjusted),
`gapRet`, `runUp[5|10|20]`, `fwd[h]` for `EARNINGS_HORIZONS`, `surprisePct` + `surpriseKind`):

| Horizon key | Value | Note |
|---|---|---|
| `react` (default) | `reactionRet` | the print day, timing-correct |
| `gap` | `gapRet` | open gap only |
| `d5` / `d20` / `d60` | `reactionRet` chained with `fwd[5|20|60]` → total move from the prior close | drift included |
| excess (Phase 3) | y − benchmark's same-bar return | benchmark daily from `fetchDailyAnySymbol` (SPY default, XLRE / custom) |

**x — the KPI at that print.** For every concept the company maps (`metricCatalog.conceptRowFor(t, id)`,
kind `level` / `growth`, guidance concepts excluded — the Guidance family owns those), the quarterly
virtual series `Reported · <label> (Q)` and its transforms via `getMetricSeries(t, name)`:

| Measure | Series name | Unit |
|---|---|---|
| `level` | `Reported · <label> (Q)` | concept unit |
| `qoq` | `… (Q) QoQ %` (pct-unit concepts: `QoQ Δpts`) | % / pts |
| `yoy` | `… (Q) YoY %` (pct-unit: `YoY Δpts`) | % / pts |
| `accel` (Phase 0) | `… (Q) YoY % ΔQoQ` (pct-unit: `YoY Δpts ΔQoQ`) | pts |
| `street` | `loadReportedSurprise(t, def, dates, rolls).lookup(reportDate, r).pct` for the headline defs (FFO, AFFO, EPS, Sales, EBITDA, DPS) | % |
| `revision` | the Street's FY1 revision across the print (`surpriseKey rev|<metric>|3`) — the "what the Street did" control | % |

Print ↔ value match: the print's point is the one stamped within `[reportDate, reportDate + 6 d]`
(the `inWindow` rule in `loadReportedSurprise`); a print without a point for that KPI is simply not an
observation for that row (different KPIs have different n). Reported series carry the point on the
report date, so no forward-fill is involved — these are true print values, not step series.

Coverage (prod 2026-10-31, `/api/fundamentals/health`): ADC 31 Q / 7 y, WY 30 / 7, DLR 20 / 5,
EQIX 15 / 3, RYN 14 / 3. Concepts mapped: EQIX 21, DLR 35, ADC 15, WY 12, RYN 8 (per the Phase A/E
probes). So per-name n is 12–30 after the YoY transform eats the first four prints.

## 3. Kernel design — `client/src/lib/fundamentalDrivers.ts`

Pure functions, no DOM / fetch (the loader lives beside it, `loadDriverInputs`, and is the only async
part). Shape mirrors `lib/rankValidate.ts` / `lib/macroSensitivity.ts`.

```ts
export interface DriverObs { ticker: string; reportDate: string; period: string /* "3Q26" */; x: number; y: number }
export interface DriverRow {
  concept: string; label: string; group: string; measure: DriverMeasure; horizon: DriverHorizon;
  n: number; names: number;              // names = tickers contributing (1 in ticker view)
  slope: number | null;                  // y % per +1σ of x (σ = the ticker's own print σ; pooled = after within-ticker z)
  r: number | null; r2: number | null; t: number | null; rho: number | null;
  hit: number | null;                    // share of prints where sign(x − median x) == sign(y) (zeros skipped)
  partialR: number | null;               // r after residualising x and y on the headline surprise (ticker view only when ≥ 8 obs carry both)
  latest: { reportDate: string; period: string; x: number; z: number; implied: number | null } | null;
  obs: DriverObs[];                      // for the scatter
}
export interface DriverResult { rows: DriverRow[]; expectedFalse: number /* rows × 0.05 at |t|≥2 */; skipped: Array<{ ticker: string; reason: string }> }
export function computeDrivers(inputs: DriverInputs, cfg: DriverCfg): DriverResult
```

Rules:

- **OLS** y = a + b·x over the observations; `t = b / se(b)` with n − 2 df; `r2 = r²`; Spearman from
  `lib/pairRank.spearman`. **Minimum n = 6** for a row to appear; rows with n < 10 are tagged `thin`.
- **Slope per 1σ** so units never matter and rows are comparable: `slope = b · σ_x`. In the pooled view
  x is z-scored **within each ticker** (its own print history, sample σ — the one convention,
  `lib/valuationContext ownHistorySample`) before pooling, so a 2-pt occupancy move at a stabilised
  net-lease REIT and at a data-centre REIT carry the same weight; y stays in %.
- **Hit rate** uses x above/below the ticker's own median (not zero) so level measures work too.
- **Partial r beyond the headline** (ticker view): residualise x and y on the `street` surprise of the
  company's default headline concept (FFO/share when mapped, else EPS — same rule as `SurpriseMetricDef
  "auto"`) and correlate the residuals. This is the analyst question: beyond the beat, what did the
  market pay for? Shown as a column, hidden when < 8 prints carry a surprise.
- **Latest + implied**: the most recent print's x, its z against the row's history, and `implied = b · x_latest`
  — "the last print's occupancy reading alone would have implied −1.2 %". Lets the table double as a
  read of the print that just happened.
- **Ranking**: default sort |t| desc, ties by |ρ|. `expectedFalse = rows.length × 0.05` is shown in
  the header ("~3 rows at |t| ≥ 2 expected by chance") — no multiple-comparison correction applied to
  the numbers themselves, the note is the correction.
- **Measure "best"**: for each concept keep the measure with the largest |t| (the table then shows one
  row per KPI with the measure named in a column). Default view is `yoy`; `best`, `level`, `qoq`,
  `accel`, `street` are the other options.
- **Not a worker.** Compute is ≤ 5 names × 35 concepts × 5 measures × 30 prints ≈ 25k scalar ops;
  loading dominates (bounded concurrency 6, same `loadMany` pattern as the Earnings tab, `yieldMain`
  between tickers). If coverage ever reaches the 77-name universe the pooled run is still < 1 M ops —
  revisit only if it shows up in `/api/stalls`. Results live in component state, never
  `usePersistedState` (memory rule `reit-viz-optimizer-sweep-workers`).

Golden test `scripts/test-fundamental-drivers.ts` (run with `npx tsx`): synthetic prints where
y = 0.8·z(x₁) + noise and x₂ is pure noise → x₁ ranks first with t ≫ 2, x₂ has |t| < 2 on average over
seeds, slope recovers 0.8 ± 0.15, hit rate ≈ 0.8, pooled over 3 synthetic tickers with different σ_x
recovers the same slope; a print with no KPI point is skipped (n differs per row); the partial r of a
KPI that is 0.9-collinear with the headline collapses toward 0.

## 4. UI — Event Lab › Drivers (`pages/eventlab/DriversFamily.tsx`)

Sixth family tab in `pages/eventlab/EventLab.tsx` (`id: "drivers"`, icon `Gauge`), alias route
`/fundamental-drivers` added to the `/event-lab` alias list and the NAV alias labels in `App.tsx`
(`initialTicker` from `?ticker=` like `/earnings-reaction`). **Not** a research-registry entry
(Earnings / Guidance aren't either; `verify-research-registry.mts` asserts 29 entries — unchanged).

**Controls row** (left → right):
`View: Ticker | Group` · ticker picker (`UnifiedTickerPicker`, list filtered to covered names, reported
badge) **or** `ClassificationFilters` + `BasketScopeSelect` filtered to covered names (`fundamentalTickers()`),
with a "n covered of m in scope" chip · `Measure: YoY | Level | QoQ | Accel | vs Street | Best` ·
`Horizon: Reaction | Gap | +5d | +20d | +60d` · `Reaction: Raw | Excess vs <SPY|XLRE|custom>` (Phase 3) ·
`Control: none | headline surprise` (partial r column on/off) · `Min prints` (6 default) · Run.

**Table** (sortable via `lib/useTableSort`, header popover filters via `lib/columnFilters` +
`components/ColumnFilter`, persist key `drivers-rows`): KPI · Group · Measure · n (`thin` badge) ·
Sign (▲ higher KPI → up / ▼) · Slope %/σ · r · R² · t · ρ · Hit · Partial r · Latest (value, period) ·
Latest z · Implied %. Row tint by sign, |t| ≥ 2 bold, |t| ≥ 3 stronger. Header note: "n prints
2019-02 → 2026-10 · ~k rows at |t| ≥ 2 expected by chance". Group view adds `Names` and an expand
caret → per-ticker sub-rows (same stats on that ticker alone).

**Detail panel** (right or below, on row click): recharts `ScatterChart` x = KPI measure (unit label),
y = reaction %, points labelled by period (`3Q26`), OLS line, the latest print highlighted; beneath it
the print list for that KPI (date · period · x · y · residual) with column filters. Pooled rows colour
points per ticker.

**Hand-offs**: KPI row → "Open in Data Explorer" (`lib/dataExplorerHandoff.openTearSheet`) · "Plot"
(`reit-viz:rerate-to-charts` sessionStorage hand-off with the virtual metric) · "Study" (opens the
Event Study family preconfigured: `fundKind "Concept"`, this concept + measure, via the existing
`StudyPreset` hand-off in `EventLab.tsx`) · "Earnings" (ticker → Earnings tab, surprise basis reported,
this concept's def where it is a headline). Tear sheet (`components/FundamentalsTearSheet.tsx`) gets a
"Drivers" link next to the existing print-alert button.

**Workspace**: `useWorkspaceTab("event-lab-drivers")` saves the config only (view, ticker, scope,
measure, horizon, excess, control, minN, sort) — never the result.

**Test ids**: `eventlab-family-drivers`, `drivers-view-<ticker|group>`, `drivers-ticker` (picker input),
`drivers-measure`, `drivers-horizon`, `drivers-run`, `drivers-note`, `drivers-table`,
`drivers-row-<concept>-<measure>`, `drivers-expand-<concept>`, `drivers-sub-<concept>-<T>`,
`drivers-scatter`, `drivers-prints`, `drivers-open-dx`, `drivers-open-study`.

## 5. Phase 0 — second-order transform ("acceleration")

**Grammar** (`shared/fundamentalTransforms.ts`): one optional trailing token after the output —
`ΔQoQ` on quarterly series, `ΔYoY` on annual — meaning "this transform minus the same transform at the
print whose period end is one period earlier (3 months for Q, 12 for FY)". Output is always in points of
the first-order output's unit (pts for `%` and `Δpts`, bps for `Δbps`).

```
"<base> (Q)[ TTM] <QoQ|YoY|2Y> <%|Δpts|Δbps>[ ΔQoQ]"      e.g. "Revenue (Q) YoY % ΔQoQ", "Occupancy (Q) YoY Δpts ΔQoQ", "FFO per share (Q) TTM YoY % ΔQoQ"
"<base> (FY) <YoY|2Y> <%|Δpts|Δbps>[ ΔYoY]"                e.g. "FFO per share (FY) YoY % ΔYoY"
```

Why a suffix and not a new comparator: the name is the API (client and server parse it identically),
the first-order token already carries the base/comparator/output, and "YoY % ΔQoQ" reads as the thing
it is — the quarter-over-quarter change of the YoY growth rate.

Changes:

| Where | Change |
|---|---|
| `shared/fundamentalTransforms.ts` | `ParsedTransform.second: "ΔQoQ" \| "ΔYoY" \| null`; `TRANSFORM_RE` gains the optional group (reject `ΔYoY` on Q and `ΔQoQ` on FY, reject on the plain TTM sum); `transformName(base, comp, out, ttm, second?)`; `secondOrderName(name)`; `computeSecondOrder(firstPairs, periodPairs, cadence)` = first-order value minus the value at `shiftPeriodEnd(end, 3 \| 12)` found through the companion (a missing prior print → no value, same discipline as `computeTransform`); `transformVariants` adds the ΔQoQ / ΔYoY variant of every first-order variant that is not `2Y` (2Y acceleration is noise) |
| `shared/derivedMetrics.ts derivedPairs` (~L396) | after `computeTransform`, apply `computeSecondOrder` when `t.second` |
| `shared/fundamentalConcepts.ts` / `lib/fundamentalSignals.ts` | `FundMeasure` gains `"yoy_accel"` (label "YoY acceleration", unit pts); `conceptSignalMetric` emits the ΔQoQ name; `fund.yoy_accel` keeps `detectAcceleration` for the catalog (unchanged semantics) — the series is for Study conditions, Charts, cross-section |
| `components/TransformPicker.tsx` | a third chip row "2nd order: — / ΔQoQ" (disabled on 2Y and the plain TTM sum); picker shows the suffix in the preview |
| `lib/reportedTemplates.ts` | Ranking template "Reported acceleration" (ΔQoQ of TTM YoY FFO/share, AFFO/share, revenue; ΔQoQ of SS NOI growth level; weights 2/2/1/1.5, all higher-is-better); Heatmap "Reported KPIs" gains two ΔQoQ columns (FFO/sh, SS NOI growth); Scatter preset "Reported FFO acceleration vs P/FFO" |
| `lib/metricCatalog.ts fundamentalInfo` | synthetic entry: unit `pts` (or `bps`), step rendering, same 378-bar stale window |
| `lib/metricCategories.ts` / picker labels | the "transforms" group lists second-order names after their first-order parent |
| `server/alerts` | nothing — adapters resolve names through the shared parser |

Gotchas to carry over (from the integration memory): `resolveDefaultMetricFor` must never return a
still-virtual name (the `UNMAPPED_PREFIX` sentinel rule) — the second-order branch goes through the
same `derivedPairs` path so it inherits the fix, but the golden test must include an unmapped-concept
case; `isPrintSeriesMetric` (maxStaleLag ≥ 378) must be true for the new names so Pairs/baskets carry
them forward; bump the hard-coded series counts in `verify-fundamentals.mjs` / `-ui.mjs` /
`check-fundamentals-parser.py` only if the fixture catalog counts transforms (it counts stored series —
check before touching).

Golden: extend `scripts/test-fundamental-signals.ts` or add `scripts/test-fundamental-transforms.ts`:
on a synthetic quarterly series with growth 5, 6, 8, 7 % the ΔQoQ values are +1, +2, −1; a missing
quarter yields no value; FY `ΔYoY`; TTM YoY ΔQoQ; `parseTransformName` round-trips every variant;
`transformVariants` count.

## 6. Phases, effort, verification

| Phase | Scope | Effort | Verify |
|---|---|---|---|
| 0 | second-order transform + templates + picker + Universal measure | small (½ day) | golden script; `node verify-fundamentals.mjs --port=5392` (API suite, +transform parity checks: client `derivedPairs` == server `/metric/` for a ΔQoQ name); Charts / Ranking / Heatmap manual on 5001; prod read-only probe on DLR (`Reported · FFO per share (Q) YoY % ΔQoQ` resolves, equals the hand difference of two YoY prints) |
| 1 | `lib/fundamentalDrivers.ts` kernel + loader + golden | medium (1 day) | `npx tsx scripts/test-fundamental-drivers.ts` (synthetic recovery, pooled, partial, skips) |
| 2 | Drivers family, ticker view, scatter, hand-offs, alias route | medium (1–1.5 days) | UI suite section C7 in `verify-fundamentals-ui.mjs`: the fixture has no earnings dates, so run the kernel in the browser via `import("/src/lib/fundamentalDrivers.ts")` on synthetic inputs (the C4 pattern) and check the table renders rows / sorts / filters / opens the scatter; `verify-full-crawl.mjs` still clean; `verify-research-registry.mts` still 29 |
| 3 | group view (pooled, within-ticker z), excess vs benchmark, per-ticker sub-rows | medium (1 day) | golden pooled cases; UI C7b; prod probe: group = the 5 covered names, FFO/share YoY pooled n ≈ 80, sub-rows sum to the pooled n |
| prod | push → auto deploy (`reit-viz-deploy-pipeline`), then `scratchpad/prod-drivers-probe.mjs` read-only: EQIX ticker view returns ≥ 10 rows, ADC `street` measure has n ≥ 8 (FFO/share YoY stand-in), DLR `accel` rows exist, no `__autosave__` leak (diff `/api/workspaces` before/after — `reit-viz-research-debug-pass`) | — | user wants prod verified after every push (`verify-prod-after-every-deploy`) |

Prod probe gotchas already known: JSON is gzip (curl `--compressed`); `/api/fundamentals/periods`
`print` can be null for the newest quarter until the next extension run; the Earnings prints table
lists MATCHED prints only; DLR and WY sheets end 2Q26 (health "behind") so their newest observation is
the 2Q26 print.

## 7. Decisions needed (defaults in bold)

1. Default horizon: **reaction day (close-to-close on the timing-correct bar)** vs +5d.
2. Default reaction basis: **raw** in Phase 2, with **excess vs SPY** available in Phase 3 (Macro
   Sensitivity's default market); XLRE / custom selectable. Could default to excess once Phase 3 lands.
3. Default measure: **YoY** (QoQ is seasonal for most REIT KPIs; level only makes sense for ratios like
   occupancy); `best` one click away.
4. Minimum prints per row: **6**, `thin` tag below 10.
5. Pooling: **within-ticker z of x** (own print history, sample σ) — the alternative, raw units pooled,
   is wrong across companies with different scales.
6. Phase 0 name token: **`ΔQoQ` / `ΔYoY` suffix** vs a prefix like `Accel`. Suffix keeps the first-order
   name intact for parsing and reads naturally in pickers.
7. Build order: **0 → 1 → 2 → 3** in one branch, one deploy per phase (each phase is independently
   useful; Phase 0 alone answers the first question).

## 9. Status (2026-10-31, built the same day — Phases 0–3 in one pass)

**Phase 0 — second-order transform.** `shared/fundamentalTransforms.ts`: `SecondOrder = "ΔQoQ" | "ΔYoY"`,
`ParsedTransform.second`, `TRANSFORM_RE` takes the optional trailing token (rejected on the plain TTM sum, on a
bare base, and when the token is not the cadence's own: `ΔYoY` on Q / `ΔQoQ` on FY), `transformName(base,
comp, out, ttm, second)`, `secondOrderName(name)`, `computeSecondOrder(firstPairs, periodPairs, months)`
(prior print found through the period companion; a gap yields no value), `transformVariants` appends the
acceleration of every QoQ / YoY variant (quarterly 11 → 18 variants, annual 6 → 9; never 2Y).
`shared/derivedMetrics.derivedPairs` applies it after `computeTransform`, so server (`encodedMetric`) and
client (lazyRaw) agree with no further code; `maxStaleLag` already matched `(Q|FY) ` names → print series.
`metricCatalog.fundamentalInfo` formats second-order names in " pts" / " bps" (never a percentage);
`fundamentalDisplayMult` on the server needed nothing (any comparator → 1). `lib/fundamentalSignals`:
`FundMeasure "yoy_accel"` (label "YoY acceleration", unit pts; `conceptSignalMetric` emits
`Reported · <label> (Q) YoY % ΔQoQ` / `YoY Δpts ΔQoQ` for pct concepts / `(FY) … ΔYoY`) — offered in the Event
Lab Study's measure select; the Universal `fund.yoy_accel` detector is unchanged. `components/TransformPicker`:
"Rate / ΔQoQ accel" chip row (`transform-order-1|2`, disabled on 2Y and the TTM sum). Templates
(`lib/reportedTemplates`): Heatmap "Reported KPIs" + `FFO/sh accel` column (7), Ranking **"Reported
acceleration"** (`REPORTED_ACCEL_RANKING_TEMPLATE`: ΔQoQ of TTM YoY FFO/sh ×2, AFFO/sh ×2, revenue ×1, SS NOI
growth QoQ Δpts ×1.5, plus the FFO TTM YoY and SS NOI levels ×0.5; wired in `pages/Ranking.tsx`), Scatter
preset "Reported FFO acceleration vs P/FFO" (6). Golden `npx tsx scripts/test-fundamental-transforms.ts`
(grammar, compute incl. gaps / pct bases / TTM / Δbps / FY, derivedPairs path, freshness).
`test-fundamental-signals.ts` + `test-reported-templates.ts` extended (counts 6 → 7 / 5 → 6).

**Phase 1 — kernel.** `client/src/lib/fundamentalDrivers.ts` as designed in §3: `DriverMeasure` level / qoq /
yoy / accel / street, `DriverHorizon` react / gap / d5 / d20 / d60 (+h chained onto the reaction), `DriverPrint`
carries `y` and `yExcess` (benchmark close-to-close over the same bars, found on the benchmark's own date axis),
`computeDrivers(inputs, cfg)` → rows sorted by |t| then |ρ| then n, `tickerRowsFor` (the pooled row's per-name
breakdown, minN 3), `ols` (n − 2 df; se 0 → ±∞ / 0), `hitRate` (above / below the row's own median), `partialCorrelation`
(residualise both on the control, ≥ 8 obs; never on the headline's own vs-Street row), pooled = `zWithin` (sample σ,
≥ 3 prints, σ > 0) then OLS on the z. Loader `loadDriverInputs`: `loadPrintEvents(t, { surprise: reported auto })` for
the reactions, every mapped non-guidance concept × 4 measures through `getMetricSeries(t, conceptSignalMetric(...))`
(6-wide), `loadReportedSurprise` per headline def the company maps, print ↔ value match = the point within
[reportDate, +6 d], 3 names in flight. Measured in the real client against prod data: ADC 0.3 s (cached), EQIX 4.6 s,
DLR 3.1 s, WY 2.2 s, RYN 2.2 s. Golden `npx tsx scripts/test-fundamental-drivers.ts` (driver ranks first with t > 4,
slope ≈ β, hit ≥ 70 %, partial r collapses for a KPI collinear with the headline, missing prints skipped per row,
minN / thin, pooled across 25× different scales recovers the slope, sub-rows sum to the pooled n, excess shifts the
intercept only).

**Phases 2–3 — Event Lab › Drivers** (`pages/eventlab/DriversFamily.tsx`, tab `drivers` in `EventLab.tsx`, alias route
`/fundamental-drivers` + NAV alias label in `App.tsx`): controls as in §4 (view, covered-only picker / scope + basket +
"n covered of m" chip, measure incl. Best, horizon, Excess vs SPY|XLRE|RSP|IWM, Beyond headline, Min prints, Run /
Re-run / Cancel); the ticker view auto-runs on pick, the group view waits for Run; the benchmark is always loaded with
the inputs so Excess toggles instantly. Header note (names, prints range, y, rows + "~k expected at |t| ≥ 2 by chance",
skipped, scope-changed). Table with `useTableSort` (default |t| desc) + header column filters; group view adds Names and
an expand caret → per-name sub-rows. Detail: recharts scatter (OLS segment, zero lines, latest print outlined, per-name
colours when pooled) + print list with residuals. Hand-offs: Data Explorer (`openTearSheet` + `#/data-explorer`), Charts
(`reit-viz:rerate-to-charts` with the virtual series name), Earnings tab (`onOpenEarnings` → `EventLab` passes the
ticker as the Earnings family's `initialTicker`). Tear sheet gained a "Drivers" button (`fund-sheet-drivers`) that hands
the ticker over through `sessionStorage["reit-viz:drivers-ticker"]` (the hash router keeps no query string; the hand-off
beats the workspace-restored ticker via a ref, the Data Explorer's own lesson). Workspace key `event-lab-drivers` saves
the config only. The Study hand-off from §4 was NOT built — `StudyPreset` is sigma-shaped; extend it when a second
consumer needs a fundamental-condition preset.

**Verified 2026-10-31** (before the push): `tsc` clean; `npm run build` clean; goldens 4/4 scripts green; headless
probe `scratchpad/probe-drivers.mjs` through the Vite verify client proxied to PROD read-only (`VERIFY_API=
https://45.63.20.126`, store writes aborted by request interception) **32/32**: DLR `Reported · FFO per share (Q) YoY %
ΔQoQ` = 15 prints = YoY − 1 and equals the hand difference; EQIX ticker view 11-print rows sorted by |t| — top row
**FFO per share YoY: +3.12 % per 1σ, t 4.35, hit 80 %**, then FFO YoY, EBITDA margin YoY (t 2.49); Best / vs Street /
+5d / Excess / hand-off buttons; group view pools all 5 names (Diluted shares / Revenue / EBITDA / DPS n = 85–87,
AFFO n 77 t 1.99), expand → 5 sub-rows summing to the pooled n; tab highlight + config survives a tab switch; no page
errors. Suites: `verify-fundamentals.mjs` gained the ΔQoQ / ΔYoY route checks, `verify-fundamentals-ui.mjs` gained the
transform-picker chip checks and section C7 (alias route, skip path on the earnings-less fixture, group scope count,
kernel in the real bundle, Ranking template entry).

Probe gotchas: `UnifiedTickerPicker` is a plain input, not cmdk — type the exact symbol and press Enter (a synthetic
`.click()` on a list row selects nothing and a blur resets the text); the tab auto-runs the first covered name, so
wait for that table before re-picking; `loadMetricCatalog()` without `force` right after boot can hand a probe an
empty catalog — pass `true`; the table's sort persists in sessionStorage (`tblsort:drivers-rows`), so a header click
in one view carries into the other.

## 8. Non-goals

- A multivariate "all KPIs at once" regression: with 12–30 prints and 15–35 KPIs it is unidentifiable.
  One control (the headline surprise) is the ceiling; show it as partial r, never as a fitted model.
- The between-print drift leg (reaction close → next print's prior close regressed on Street revisions
  and macro changes) — Attribution already splits that leg into multiple vs estimate; a "drift drivers"
  extension can reuse this kernel later with the FY1 revision series as x.
- Causal claims. The table says what co-moved with the reaction in this name's history; the UI copy says
  "explains" in the R² sense and nothing stronger.
- Alerts. A Drivers run is a research read; the existing `fundamentals-print` alert already fires on
  the print and the tear sheet shows the numbers.
