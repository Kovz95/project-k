# Dividend Spread → a metric inside Ranking — plan

_Drafted 2026-10-29. Status: **SHIPPED 27a274c, prod-verified 2026-10-29** (§5)._
Companion to `docs/ranking-validate-consolidation-plan.md` (same move: a standalone page folded into Ranking).

## 0. Ask (user's words)

> "look at the dividend spread tab and let me know if the dividend spread tab can be embedded in
> another tab? or if it's really an unnecessary tab given it's elsewhere in the app, or maybe it's
> worth just getting rid of it" → "Okay plan and build it please"

## 1. What the page is, and what is unique about it

`/spread` (`pages/DividendSpread.tsx`, 972 lines): one table over the universe of **Dividend
Yield − Treasury tenor** (DGS2 / DGS5 / DGS10 / DGS30 from the macro pipeline), with the rolling
mean, z-score and history percentile over a 3–10 y lookback, a wide / tight flag, a trail sparkline
and a detail chart (`PairDetailCharts` with mean / ±σ guides). Plus an **A vs B** mode: the
dividend-yield differential of two names through the same math.

- The A vs B mode is already covered: Pair Rank's spread basis on Dividend Yield, and the Pairs page.
- The **treasury-relative spread exists nowhere else**: Yield Corr is returns vs yield *changes*,
  Macro Sensitivity is a beta, Ranking's Dividend Yield history z is against the name's own history,
  Charts cannot take a macro series as a leg, no alert reads it.

## 2. Target state

Two client-derived metrics, served through `getMetricSeries` like `Earnings drift (decayed)`:

| Metric | Definition |
|---|---|
| `Dividend Yield − 10Y Treasury` | Dividend Yield (%) − DGS10 (%), the rate forward-filled onto the name's dates |
| `Dividend Yield − 2Y Treasury` | same with DGS2 |

Both are **percent-stored** (already in points — must bypass the `\byield\b` ×100 rule). Series
come from `lib/divSpreadSeries.ts` (Dividend Yield via `getMetricSeries`, the rate via
`lib/macroStatic.fetchStaticSeries`, cached per ticker × tenor).

Because the Ranking table and its history columns do not go through `getMetricSeries` (server
batch values / batch trailing), `dataService` gets a small **client-series metric** path used by
both the drift metric and the spreads: `getMultiMetricForAllTickers` (value at the as-of date, Metric
Avg honoured), `getMetricTrailing` / `getMetricTrailingForTickers` (history columns + sparklines) and
`getMetricSeriesForTickers` (Validate's panel loader). The picker lists them because
`derivedSeriesSources` names their source rows.

Then the page's table IS Ranking with one metric: Value = Spread, Hist Z = Z-Score, Hist % = Hist%,
sparkline = Trail, and the Charts hand-off is the detail. A **Dividend Spread** template seeds the
metric, turns the Hist Z / Hist % columns on, sorts by Hist Z and sets a 3 y history window
(templates gain optional `colVis`, `sortCol`, `sortDir`, `sparklineLookback`). `/spread` becomes
an alias route onto `<Ranking initialTemplate="Dividend Spread" />`; nav + palette entries go;
`pages/DividendSpread.tsx` is deleted.

What the metric reaches for free: Ranking (incl. group z per level, Validate, nightly alert via the
Ranking adapter — the alert worker's fetch shim already resolves `data/macro/…`), Heatmap, Universal
Screener, Pair Rank's spread basis, Charts.

Deliberately dropped: the 5Y / 30Y tenors (two metrics cover the use), the page's own lookback
dropdown (Ranking's history window), the A vs B mode (Pair Rank / Pairs).

## 3. Phases

| Phase | Scope |
|---|---|
| **D0** | `lib/divSpreadSeries.ts`; dataService client-series path (series, value, trailing, panel loader, percent-stored); `metricCategories` + `derivedSeriesSources`; golden test of the spread math on fixtures |
| **D1** | Ranking template "Dividend Spread" (+ template `colVis` / sort / lookback), `initialTemplate` prop; `/spread` alias; nav + palette; delete the page |
| **D2** | verify: tsc, build, read-only proxy probe (template → values ≈ Dividend Yield − DGS10 for a sampled name, Hist Z column, sparkline, Validate on the metric, alias route, picker lists both metrics), then prod after push |

## 4. Risks / decisions

- **Units.** Dividend Yield is stored as a decimal and shown ×100; the spread is built from the
  displayed (percent) series minus the rate in percent, and registered percent-stored so nothing
  rescales it again.
- **Dates.** FRED rates skip holidays and lag a day; the rate is forward-filled onto the name's
  dates (last known ≤ date), never looked ahead.
- **The alert worker** has no DOM; the spread series uses only `fetch` (shimmed) — same as the
  macro pages the alerts already evaluate.

## 5. Build + verification record

**Built 2026-10-29.** `lib/divSpreadMath.ts` (pure, tested), `lib/divSpreadSeries.ts` (loader, cached
per name × tenor), dataService client-series path (`isClientSeriesMetric`, `DIV_SPREAD_METRIC_NAMES`,
percent-stored; `getMetricSeries`, `getMultiMetricForAllTickers`, `getMetricTrailing`,
`getMetricTrailingForTickers`, `getMetricSeriesForTickers`), `metricCategories` + `derivedSeriesSources`,
Ranking template **Dividend Spread** (templates may now set `colVis` / `sortCol` / `sortDir` /
`sparklineLookback`; `applyTemplate`), `initialTemplate` prop + `/spread` alias; nav + palette entries
removed; `pages/DividendSpread.tsx` deleted. tsc, `vite build`, golden tests (`scripts/test-div-spread.ts`,
7 checks: forward fill, unsorted rates, no look-ahead, NaN / empty handling) clean.

**Verified** (read-only Vite proxy → prod FactSet data; `verify-div-spread.mjs`, 15/15): template listed
and applied (both metrics, Hist Z / Hist % on, sorted by the 10Y spread's Hist Z desc, 5 y window); 70
of 72 names (two have no Dividend Yield); values in points; **ground truth exact** — MPT Dividend Yield
14.754 % (2026-10-29) − DGS10 5.05 % (2026-10-28, forward-filled) = 9.704 = the series' last point =
the table cell; Weights lists both; Validate runs on the spreads (70 names, 24 rebalances, quadrant);
`/spread` opens Ranking on the template; no nav link. Zero page / console errors. **Nightly alert:** the real
alert worker (`server/alerts/workerDev.mjs`, scratchpad `run-alert-ranking-spread.mjs`) evaluated a Ranking
spec on the 10Y spread through the proxy — 10 hits (top 5 / bottom 5) in 7 s, every top spread above every
bottom spread (MPT #1 at 9.70, bottom at −4.87), so the macro fetch shim + dynamic import work off the DOM.

**Observation:** cross-sectionally the 10Y and 2Y spreads are the same ranking (the rate is a common
shift), so their XS z / IC columns are identical by construction; they differ only through history
(Hist Z / Hist %, the TS blend in Validate) — which is the point of the metric.

**Prod (27a274c, deploy run 40957893366):** the same probe read-only against `https://45.63.20.126`
(`PROD=1`, stores blocked at the network level, `?kiosk=1`) — 14/14 with the same first row (MPT 9.70 %,
Hist Z 1.51), 70 rows, both metrics in Weights, Validate on the spreads, `/spread` alias, no nav link;
prod serves DGS10 (4,208 points). The Ranking › Validate probe re-ran on prod as a regression: 45/45.
Zero page / console errors.
