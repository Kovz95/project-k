# Full-app debug plan — every page, every control, every number

Goal: go through the whole app step by step and make sure everything works **and makes sense** —
no errors, no wrong or stale numbers, no labels that mislead, no control that does nothing, no
page that disagrees with another page about the same fact.

Scope: 73 routes (≈60 distinct pages + aliases), ~140 server endpoints, the Python workbook
parsers, and the background jobs (macro refresh, nightly ADV, Yield Corr build, earnings,
scan prewarm). Earlier focused audits (screeners, oscillators/pairs, technical detection,
research hub, series/stale check, workspaces) are reused as regression suites, not redone.

Work runs against prod (https://45.63.20.126) read-only, with store writes blocked at the
network level (workspaces / custom-charts / prefs / kv), plus local node checks for engines.
Every fix: commit → deploy → re-verify on prod.

---

## Phase 0 — Harness + baseline (once, ~half a day)

Build `verify-full-crawl.mjs` (headless Chrome, `?kiosk=1`, stores blocked):

- Visit every route in the nav; wait for the page to settle (network idle + no spinner).
- Record per page: page errors, console errors/warnings, failed or slow requests (> 3 s),
  requests answered with HTML instead of JSON (unmatched `/api`), load time, `/api/stalls` entries.
- DOM sweep: text containing `NaN`, `undefined`, `null`, `Infinity`, `[object Object]`, `-0.00`,
  `Invalid Date`, empty tables with no empty-state message, clipped/overflowing content (page-root
  scroll contract), duplicated column headers, controls without labels.
- Screenshot every page (dark theme, 1600×1000).

Output: `baseline.json` + a contact sheet of screenshots. This becomes the regression gate run
after every batch of fixes ("no new errors anywhere").

## Phase 1 — Data layer (the numbers every page stands on)

1. **Workbook → server.** Re-run `scripts/audit-series.ts` and `/api/series-audit`: every series
   in the picker exists, is current, has the right unit/scale, and matches the workbook on sampled
   dates. Confirm parsers (FactSet + Bloomberg) on today's files.
2. **Endpoint contract test** (`verify-api-contract.mjs`): call every `/api/*` endpoint with
   realistic params; check status, JSON shape, no NaN/null where a number is promised, units match
   `metricDisplayMult`, freshness rule (`isFreshAt`) applied, cache invalidates after data changes.
3. **External sources** (`/api/source-health`): FRED, FMP earnings, Yahoo ADV/off-universe,
   Yield Corr build — each fresh, each failure visible rather than silent.
4. **Cross-checks:** recompute a handful of headline figures independently in node (P/FFO,
   dividend yield, returns, z-scores, correlations, attribution splits) and compare to what the
   endpoints return.

## Phase 2 — Shared building blocks (fix once, fixes everywhere)

Each gets a focused probe, because one bug here shows up on 20 pages:

| Block | Checks |
|---|---|
| Ticker picker + classification chips | search, baskets, pairs `A/B`, off-universe Yahoo, excluded names hidden |
| Metric pickers | only names with current data (per-name rule), headings sensible, "(Default)" resolves |
| ClassificationFilters / BasketScopeSelect | BICS 4 levels everywhere, counts right, clear/reset |
| Column filters + sorting | every column sorts, nulls last, filters in displayed units |
| ChartPane / LWC charts | ranges, frequency, crosshair sync, pan/zoom kept, no "Value is null" |
| IndicatorsPanel + registry | every indicator draws, multi-instance, presets |
| Presets + workspaces | save → reload restores the page exactly; no autosave leak |
| Hand-offs | Plot on Charts, Screen-this-config, Back to Research, Correlation handoff |
| Number formatting | %, x multiples, $M/$B, bp, decimals consistent; negative/zero/missing shown as "—" |
| Workers | heavy runs off the main thread, cancel works, no freeze |

## Phase 3 — Page by page (the main pass)

Same checklist for every page, recorded in a findings table (page · item · severity · status):

1. **Loads clean** — no errors, sensible default ticker/metric/date, loads in < 5 s warm.
2. **Every control does something** — click each button, dropdown, toggle, tab, input; the result
   changes as expected and nothing else breaks. Edge values: empty selection, one name, all names,
   very short / very long lookbacks.
3. **Numbers are right** — spot-check 2–3 values per table/chart against an independent calc or
   another page; totals add up; percent vs fraction; signs; dates are trading days.
4. **Makes sense** — titles, column names, tooltips and legends say what is actually shown; units
   stated; no leftover FactSet wording; no duplicated/meaningless columns; defaults a PM would pick.
5. **States** — loading, empty ("no results because…"), error, stale-data message.
6. **Persistence** — reload / workspace round-trip keeps choices; switching tabs doesn't reset.
7. **Hand-offs** — links to Charts/other pages land on the right name/metric/date.
8. **Performance** — no long tasks > 200 ms on interaction, cold load acceptable.

Order (groups as in the nav; each group ends with fixes + deploy + re-verify):

| # | Group | Pages |
|---|---|---|
| 3.1 | Core | Charts, Walls (+ overview, tiles), Universe, Global Universe, Baskets, Earnings Calendar, Data |
| 3.2 | Valuation | Valuation, Premium/Discount, P/D Screener, Distributions, Re-Rate + Residence, Attribution, Attribution Screener, Div Spread |
| 3.3 | Cross-section | Ranking, Weekly Ranks, Heatmap, XY Scatter, Correlation, PCA, Ridge Ranker, Factor Backtest, Relative Strength |
| 3.4 | Pairs | Compare (Pairs), Pair Ratios, Pair Screener, Pair Rank |
| 3.5 | Macro | Dashboard, Rates Forward, Yield Corr, Macro Sensitivity, Regime |
| 3.6 | Events + sentiment | Event Lab, Performance, Sentiment, Short Interest, Ratings |
| 3.7 | Setups + technicals | Setups, Similar Setups, MTF Setups, Levels & Trendlines, Auto Trendline Backtest, Price Action, Sigma Snapshot |
| 3.8 | Research — screeners | Hub, Universal, Scanner, Gap Fill, Fibonacci, Liquidity Capacity, Screener, Setups Screener, Pattern Screener, MA Slope |
| 3.9 | Research — optimizers | Z, Pair, Momentum, MA Crossover, RSI Regime, Combo, ROC, Oscillators, Range, HARSI, Slow Stoch, Dual MA, TVA |

## Phase 4 — Consistency across pages

The same fact must read the same everywhere. Probe pulls one value from every page that shows it:

- Current P/FFO, dividend yield, 1M/3M/YTD return, market cap, ADV for ~5 names across Ranking,
  Heatmap, Valuation, Screener, Charts, Universe, Liquidity Capacity.
- Sector/sub-industry membership + counts across filters, baskets, auto-baskets, Universe.
- Latest date shown on each page = latest data date.
- Pair ratio / spread for one pair across Compare, Ratios, Pair Screener, Pair Rank.

## Phase 5 — Uploads, jobs, server health

- Upload paths (Replace / Merge, FactSet + Bloomberg) on a throwaway copy via the merge-preview
  route; error messages shown instead of "Upload failed".
- After upload: caches invalidate, prewarm runs (`[prewarm]` log), pages reflect new data.
- Background jobs ran on schedule; failures surface in `/api/source-health`.
- Server: memory, response times, `/api/stalls`, backups intact.

## Severity + reporting

- **S1** wrong number / crash / data loss · **S2** control broken or misleading label ·
  **S3** cosmetic / wording / polish.
- S1 fixed immediately; S2/S3 batched per group.
- After each group: a short report (what was checked, what was found, what was fixed, commits),
  and the Phase 0 crawl re-run as the regression gate.

## Effort

Roughly: Phase 0 half a day · Phase 1 one day · Phase 2 one to two days · Phase 3 about half a day
per group (≈5 days) · Phase 4–5 one day. Can be done group by group, in any order.
