# Series availability & staleness plan

Goal: every series offered in **Charts → Pick Series** (and every other metric
picker) has real, current data for what's being charted. Nothing dead (no
source), nothing silently blank, nothing stale presented as live.

## What counts as a live series

A metric is **backed** only if it comes from one of these sources:

| Source | How it arrives | Examples |
|---|---|---|
| Workbook upload | REITS.xlsm / Bloomberg parse → ticker files → `/api/tickers` `metrics[]` | P/FFO FY2, Short Interest%, close |
| Cap-rate upload | Data page → `/api/data/caprate-upload` | Implied Cap Rate |
| Fundamentals ingest | Data page → `Fund: <name> (Q)` series | Fund: FFO (Q) |
| Derived on read | computed from backed series (`shared/derivedMetrics.ts`, dataService SI Δ / Guidance @Issue / FY1 ratios / Default rules) | HV 180D, SI Δ 1M, P/FFO (FY1), EPS (Default) |
| APIs | Yahoo off-universe prices, macro statics | AAPL close, ^TNX |

Anything else is **dead**: a hardcoded name with no rows and no compute.

## Findings so far (2026-10-05, prod 77 tickers / 159 metrics)

- Dead hardcoded names, already fixed: HV/HVOL (13ea8e9), Volume alias, EBITDA
  Fwd/FY2 Growth%, Sales LTM YoY%, Dividend / AFFO payout, FY2 Sales Growth (449bcc2).
- Dead because the source isn't in the current data: Implied Cap Rate (cap-rate
  file never uploaded), FFO/AFFO Guidance @Issue vs Cons% (workbook has no
  FFO/AFFO guidance rows).
- Per-ticker gaps: the Charts picker lists the union of all tickers' metrics, so a
  ticker is offered series it doesn't have (e.g. Loan loss provision for AVB).
- Stale per ticker: many series ended years ago for specific names (P/FCF LTM
  for ADC since 2011, EPS guidance for IRM since 2013, Total deposits for DLR
  since 2010…).
- Stale whole tickers: NSA (ends 2026-07-21), AVB (2026-08-14). This is a workbook
  issue, not code.

## Phase 1: one availability rule (dataService)

- `derivedSources(metric)`: the stored series a derived metric needs (HV → close,
  SI Δ → Short Interest%, Guidance @Issue → guidance + vs-consensus rows, payout
  → Dividend + AFFO FY1, FY1 ratios → stored OR num+den, Default → per-ticker
  resolution).
- `isMetricBackedInUniverse(metric)`: some loaded ticker stores it, or its derived
  sources exist on some ticker. Synthetic namespaces (`Attr: `, `xl:`) are
  always allowed. Nothing is hidden before the ticker list loads.
- `getSeriesCoverage(symbol)`: metric → last date with data, for the stored and
  derived metrics of one ticker (uses the compact cache, so no tuple builds for
  stored series).

## Phase 2: Charts → Pick Series (per ticker)

- Show a metric only if the Pick Series ticker has data for it (coverage map).
  Pair tickers (A/B) need both legs. Baskets keep the universe rule (aggregated
  across members).
- **Stale** = the last point is behind the ticker's own last close by more than:
  - 63 trading days (~3 months) for daily series;
  - 378 trading days (~18 months) for event series (guidance, `Fund:`
    quarterlies).

  Measuring against the ticker's own close keeps whole-stale tickers (NSA) usable;
  they are flagged instead.
- Stale series are hidden by default. A "Show N stale" toggle reveals them dimmed,
  with their last date.
- A whole-stale ticker (its close is behind the universe's last date by more than
  5 days) shows a "data ends <date>" note in Pick Series.

## Phase 3: every other picker (universe level)

- `groupMetricsByCategory` drops metrics that fail `isMetricBackedInUniverse`.
  That covers Ranking, Screener, Scatter, Correlation, Distributions, Valuation,
  Pairs, Basket Inspector and the correlation picker.
- Direct lists that bypass it are filtered explicitly: Charts view presets,
  Heatmap columns, Scatter/Ranking presets, Z-Score options, Premium/Discount
  growth/valuation lists.

## Phase 4: repeatable audit (`scripts/audit-series.mjs`)

- Input: a base URL (prod or local). Reads `/api/tickers`, `/api/dates` and every
  `/api/ticker/<T>`.
- Reports:
  - hardcoded names in client lists with no data and no derivation (dead);
  - per-metric coverage and last date;
  - stale series per ticker;
  - stale tickers;
  - derived metrics whose sources are missing.
- Run after every workbook upload. Its output feeds "data issues to fix in the
  workbook".

## Phase 5: verify

- Unit: derived values against independent Python (HV, YoY, payout).
- Local (5210 verify server) and prod, with store writes blocked and `?kiosk=1`:
  - for a sample of tickers (UDR, AVB, NSA, a bank-heavy name, a basket, a pair):
    every visible Pick Series entry plots at least 1 point and is not stale;
  - the stale toggle reveals the stale ones;
  - Loan loss provision is absent for AVB;
  - Implied Cap Rate and FFO Guidance @Issue are absent everywhere;
  - Ranking/Scatter/Heatmap show no cap-rate column or preset.
- Run `audit-series.mjs` against prod: zero dead names.

## Data follow-ups (owner: user, not code)

- NSA / AVB rows stopped updating in REITS.xlsm.
- ~~Upload a current cap-rate file if Implied Cap Rate is wanted; it reappears
  automatically.~~ Retired 2026-11-25: uploads drop it and the stored series was
  deleted (docs/implied-cap-rate-removal-plan.md, shared/retiredMetrics.ts).
- Vendor-dropped series (FCF multiples, old guidance) stay hidden as stale unless
  the workbook refreshes them.
