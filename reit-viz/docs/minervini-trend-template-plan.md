# Minervini Trend Template — detector, screen, chart indicator

Status (2026-11-09): D1–D5 approved as recommended. **All phases done.** P0 + P1
shipped 07de521; P2–P5 shipped eec143f, plus 113b230 (the alert reads the RS table
from disk). All prod-verified.

P6 verify (prod, 2026-11-09):
- Hand check: an independent script recomputed C1–C8 from raw `/api/ticker` prices for
  APLE (8/8), OUT (7/8, misses C4) and PLD (2/8). All 24 values and marks match the
  page, and the underlying RS scores rank the same way as the published ratings.
- Global run: Start All (9,414) → Top 300 graded 294 in 29s. The 6 skipped are Indian
  listings with no data. All rows used global RS, and the ✓ counts match the badges.
- Sweep: tt-probe 18/18 and verify-research-hub 35/35. The suite's counts were stale
  from X4/X10 and now match the registry: 28 tools, Screen 23, Evaluate 19.
- Alert: an every-mode alert posted APLE 96, PEB 96 and HST 89, read from the global table.

Implementation notes (P2–P5):
- P2 `server/rsNightly.ts`: reads the Yahoo disk cache the ADV job fills (no
  network), scores daily / weekly / monthly RS, drops names whose prices end
  > 10 days before the newest, writes `<modeDataDir>/rs-ratings.json` keyed by row
  id, listing, display symbol and Yahoo symbol. Scheduled 09:00 UTC + a catch-up 8
  min after boot when missing / > 20h old (production gate as ADV). `GET
  /api/rs-ratings?frame=`, `POST /api/rs-ratings/run`. Page: `fetchGlobalRs` →
  `rankScopeRs(rows, params, global)`; C8 = global RS, scope RS as a marked (ˢ)
  fallback; new "RS scope" column; summary says which RS was used.
- P3 registry `trendtpl` (pane): C1–C7 count per bar, frame from bar spacing
  (`frameOfDates`, shared), hourly draws nothing. "Open in Charts" sends the pane +
  the frame's three SMAs (`sendConfigToCharts`, source `research:trendtemplate`).
- P4 catalog `tech.trend_template`: long = count reaches 7, short = drops out of 7;
  presets book / strict (200 up 4 mo) / loose; optimizerRoute `/trend-template`.
- P5 adapter `trend-template` (server/alerts/adapters.ts): page's grade + global
  RS; mode all (8/8) or near (≥ 7, from the page's quick filter); key = name + mode.

Implementation notes (P0/P1):
- `lib/trendTemplate.ts`: `gradeTrendTemplate`, `trendTemplateHistory` (C1–C7 count
  per bar), `toFrameBars`, `withRs`, `rsScore`, `rsPercentiles`, `sinceIsFloor`.
  **Per-bar history covers C1–C7 only**: RS is a cross-name percentile known as of
  today, so "passing since" and the chart pass count use the 7 price criteria and
  C8 is reported for today. (The Charts indicator in P3 shows 0–7 + today's RS.)
- `lib/trendTemplateScan.ts`: `loadTrendBars` (adjusted closes; highs / lows only when
  they differ from closes), `gradeName` (bars dropped after grading, so Global runs
  keep only grades), `rankScopeRs` (RS vs the scope until P2).
- Page `pages/TrendTemplate.tsx`, route `/trend-template`, registry key
  `trendtemplate` (MA family, screen). Group scope prefix `tt` — the control owns
  `tt-summary`, so the page's chips are `tt-run-summary`.
- Tests: `scripts/test-trend-template.ts` (25); probe scratchpad `tt-probe.mjs`.
- First run on the workbook (daily): 10 of 72 pass all 8 (hotel REITs lead), 9 at
  7/8; C4 (50-day above 150 / 200) knocks out the most names.

## 1. Goal

Answer "which stocks, on this time frame, match Mark Minervini's Trend Template —
and for each one, which criteria pass and which don't", for any scope the app
already supports (workbook, a Global group, typed names, a basket).

Deliverables:

1. **One pure detector** (`lib/trendTemplate.ts`) that grades a price series against
   the 8 criteria and returns each criterion's pass / fail, the measured value and
   the threshold, plus history (pass count per bar, "passing since").
2. **A screen page** in the Research hub — table of names × criteria with ✓ / ✗,
   pass count, near-misses, and a per-name checklist panel.
3. **A Charts indicator** — pass count 0–8 per bar in a sub-pane, optional
   all-pass shading on the price pane, hover lists each criterion.
4. **A Universal Screener signal** ("enters the template") so the existing
   hit-rate backtest says whether entering the template has paid on these names.
5. **A nightly alert** — names that newly pass all 8 / drop out.

## 2. The criteria (Minervini, *Trade Like a Stock Market Wizard*)

Defaults below are the book's; every threshold is editable on the page.

| # | Criterion | Daily definition (default) | Shown value |
|---|---|---|---|
| C1 | Price above the 150- and 200-day MAs | close > SMA150 and close > SMA200 | % above each |
| C2 | 150-day MA above the 200-day | SMA150 > SMA200 | % gap |
| C3 | 200-day MA trending up ≥ 1 month (ideally 4–5) | SMA200[t] > SMA200[t − 21 bars]; streak = months rising | slope %, months rising |
| C4 | 50-day MA above the 150- and 200-day | SMA50 > SMA150 and SMA50 > SMA200 | % gaps |
| C5 | Price above the 50-day MA | close > SMA50 | % above |
| C6 | Price ≥ 30% above the 52-week low | close ≥ 1.30 × min(low, 252 bars) | % above low |
| C7 | Price within 25% of the 52-week high | close ≥ 0.75 × max(high, 252 bars) | % below high |
| C8 | Relative Strength rating ≥ 70 (ideally 80–90s) | RS rating (§4) ≥ 70 | RS 1–99 |

Notes:
- MAs are simple MAs (Minervini's convention). The app's MA-type picker could
  offer EMA as a variant later; default SMA.
- Names with under ~260 bars of history can't be graded on C1–C4/C6/C7: shown as
  "not enough history", never as a fail.
- Close-only workbook series use closes for the 52-week high / low (labelled); OHLC
  series (Yahoo, price-only names) use highs / lows (D3).

## 3. Time frames

The template is a long-horizon trend filter, so bars scale with the frame:

| Frame | MAs | 52-week window | C3 slope lookback | Status |
|---|---|---|---|---|
| Daily | 50 / 150 / 200 days | 252 bars | 21 bars (≈1 month) | canonical |
| Weekly | 10 / 30 / 40 weeks (Minervini's own weekly form) | 52 bars | 4 bars | supported |
| Monthly | 3 / 7 / 10 months (scaled) | 12 bars | 1 bar | experimental, labelled |
| Hourly | — | — | — | not offered (D1) |

Weekly / monthly bars come from the existing `downsampleOhlc` / `downsampleSeries`
(`lib/chartFrequency.ts`), so they match the Charts weekly / monthly views.

## 4. RS rating (C8) — the one non-local criterion

IBD's RS rating is a percentile (1–99) of a weighted 12-month return across the
whole market: `0.4·r(3m) + 0.2·r(6m) + 0.2·r(9m) + 0.2·r(12m)`, ranked.
A percentile depends on who it's ranked against, so the reference set matters:

- **Global universe (~9,400 names), precomputed nightly** — closest to IBD. The
  nightly ADV job (`server/advNightly.ts`) already pulls every global name through
  `yahooPrices.ts` into its disk cache; an RS pass over the same cache writes
  `rs-ratings.json` (ticker → RS, as-of date). Needs ≥ 1 year of cached history
  per name — check the cached range first.
- **The run's own scope** — always available, but meaningless for a small scope
  (5 names → RS of 1, 25, 50, 75, 99).
- **Workbook (REITs)** — a sector-relative RS, which is a different question.

Plan: default **Global nightly RS**; also show **RS vs scope** as a second column;
if the nightly table is missing or stale, C8 falls back to RS vs scope with a
visible note. On weekly / monthly frames RS uses the same 3/6/9/12-month
windows (13/26/39/52 weeks; 3/6/9/12 months).

Optional later: "RS line at a new high" (price ÷ benchmark at a 52-week high),
another Minervini tell, as a 9th informational check.

## 5. Where it lives

- **Engine:** `lib/trendTemplate.ts` — pure, React-free, so the page, Charts
  indicator, Universal Screener worker and the nightly alert adapter share it.
  Uses `smaSeries` (`lib/maEngine.ts`) and `downsampleOhlc`.
  - `gradeTrendTemplate(bars, frame, params, rs?) → { criteria: [{ id, label, pass,
    value, threshold, detail }], passCount, allPass, since, barsPassing, enoughHistory }`
  - `trendTemplateHistory(bars, frame, params, rsSeries?) → passCount[]` (per bar).
- **Page:** `/trend-template`, registered in `lib/researchRegistry.ts` under the
  MA family (verbs: screen full, evaluate partial) so it shows in the Research hub
  and its search / family filters.
  - Scope: the shared group scope (`useGroupScope` + `GroupScopeControl`: workbook /
    Global groups / typed names / basket, Global starts blank) + frame D / W / (M).
  - Scan: `forEachBounded` + `fetchTickerOHLCV` (workbook) / Yahoo bars
    (price-only), like the Fib screener.
  - Table: Ticker · Name · **Pass x/8** badge · C1…C8 ✓ / ✗ (hover: value vs
    threshold) · RS · % above 52w low · % below 52w high · 200-MA slope · Passing
    since / days. Column filters + sort + CSV (app conventions). Quick filters:
    All 8 · 7 of 8 (near-miss, names the failing criterion) · Any.
  - Summary chips: how many pass all 8, how many at 7/8, which criterion knocks
    out the most names.
  - Row click → checklist panel (each criterion, value, threshold, ✓ / ✗) + mini
    chart (price, 50/150/200 MAs, 52w high / low lines, pass-count strip) +
    "Open in Charts" with the indicator applied.
- **Charts indicator:** registry entry in `lib/indicatorRegistry.ts` — sub-pane
  pass count 0–8 (green at 8, amber 7, grey below), toggle to shade the price pane
  where all 8 pass; hover readout lists the 8 criteria for the hovered bar. Works
  on the chart's D / W / M frequency.
- **Universal Screener:** catalog entry in `lib/universalSignalCatalog.ts`,
  technical family: "Trend Template — enters (all 8)" (cross into all-pass) and
  "drops out". The existing hit-rate kernel then backtests it on any scope.
- **Alerts:** `AlertMeButton` on the page (screenId `trend-template`) + adapter in
  `server/alerts/adapters.ts` reusing the engine: report names that newly pass
  all 8 (and optionally drop out / reach 7 of 8).

## 6. Phases

| Phase | Scope |
|---|---|
| P0 | Engine + unit tests: hand-built series per criterion (each fails alone), weekly / monthly parity with downsampled daily, short-history handling, "passing since". |
| P1 | `/trend-template` page in the Research hub: group scope, D / W / M, table, filters, checklist panel, CSV; RS vs scope. |
| P2 | Nightly global RS (`rs-ratings.json` off the ADV job's cache) + `/api/rs-ratings`; page switches C8 to it with the fallback note. |
| P3 | Charts indicator (registry) + "Open in Charts" hand-off. |
| P4 | Universal Screener signal (enters / drops out) → hit-rate backtest. |
| P5 | Nightly alert adapter + AlertMeButton. |
| P6 | Verify: engine parity in the browser vs a hand check on 3 names (one pass, one near-miss, one fail), Global scope run, prod sweep. |

## 7. Decisions needed

- **D1 — Time frames.** Recommend Daily + Weekly, Monthly as "experimental",
  no Hourly.
- **D2 — RS reference set.** Recommend Global nightly percentile as C8, with
  "RS vs scope" shown alongside; fallback note when nightly data is missing.
- **D3 — 52-week high / low.** Recommend highs / lows where OHLC exists, closes
  otherwise (labelled).
- **D4 — Default thresholds.** Book defaults: ≥ 30% above the low, within 25% of
  the high, RS ≥ 70, 200-MA up ≥ 1 month — all editable, saved with the page.
- **D5 — Placement.** Recommend its own page in the Research hub (`/trend-template`)
  plus the Charts indicator, Universal Screener signal and alert. Alternative: only
  a Universal Screener signal + Charts indicator (no dedicated page) — less to
  build, but no per-criterion checklist across names.

## 8. Risks

- RS is only as good as its reference set; the global nightly job must cover the
  names and have a full year of history, else C8 silently means something else —
  so the page always says which RS it used.
- Global runs over thousands of names need bounded loading (existing helpers) and
  the blank Global start keeps accidental 9,400-name runs from happening.
- REITs rarely pass all 8 in rate-driven markets; expect many 6–7/8 near-misses —
  the near-miss view is the useful part on this universe.
