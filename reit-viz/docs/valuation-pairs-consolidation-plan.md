# Valuation + Pairs dropdowns — consolidation around Attribution — plan

_Drafted 2026-10-29. Status: **X0–X5 COMPLETE 2026-10-30, shipped and prod-verified** (X0 3193111, X1 b91a1a1,
X2 88c87d4, X5 4b69e28, X3 28390d0, X4 d14baae; records in §10–§15); **X6 (Pair Ratios → Pair Rank, added by user
decision) SHIPPED eb89f0a, prod-verified 2026-10-30, §16 — the plan is COMPLETE**. Companions:
`docs/ranking-validate-consolidation-plan.md`, `docs/dividend-spread-embed-plan.md` (the same move,
smaller)._

## 0. Ask (user's words)

> "is there anything in pairs, the pairs dropdown, or the valuation dropdown that would make sense to
> combine with attribution or attribution screener? … is there any way not just to combine them but
> actually totally refactor some of them so that they're combined? … build a plan, go through each
> tab, cross-check with other tabs … i don't want to lose any functionality"

## 1. What is in the two dropdowns today (one line each; full inventories in §9)

| Tab | Route | Lines | Question it answers | Alert |
|---|---|---|---|---|
| Pairs › Compare | `/pairs` | 5,012 | one A/B pair, deep: ratio / spread / 3 z-models / cointegration / β / residence / predictive signals + analogs, 15 charts, full indicator suite | no |
| Pairs › Ratios | `/pair-ratios` | 1,564 | every pair in scope ranked by log-ratio z of one metric; basket legs; detail charts | no |
| Valuation › Valuation | `/valuation` | 830 | one metric × universe: z / percentile / % vs own mean, z-band chips, sparklines | no |
| Valuation › Premium / Discount | `/premium-discount` | 3,187 | one subject vs a comparison (peer median / ticker / group / basket): growth-adjusted premium, 9 synced charts, RV verdict + walk-forward track record, similar setups, scatter | via P/D Screener |
| Valuation › Distributions | `/distributions` | 1,660 | shape of a metric's distribution per name (small multiples / overlay / box), own-history vs peers-now, returns tail stats, breadth strip; pinned pair return-distribution cards | no |
| Valuation › Re-Rate + Residence | `/val-rerate` | 1,297 | per name × metric: richness 0–100, pro-forma (±X% / critical level / MA anchor), implied moves to anchors, band occupancy + tail forward returns; all-pairs ratio mode | yes |
| Valuation › Attribution | `/attribution` | 2,444 | ΔlnP = ΔlnM + ΔlnE for a ticker / pair / basket / universe: single, compare, side-by-side, basket, table; valuation context; verdict backtest | no |
| Valuation › Attribution Screener | `/attribution-screener` | 1,338 | the decomposition across the scope: state, unusualness vs history and peers, per-state forward returns; event Study | yes |
| (Research hub) P/D Screener | `/pd-screener` | — | the P/D verdict across the scope | yes |

## 2. Cross-check: where the same thing lives twice

**A. "Where does this metric sit vs its own history" (z / percentile / richness) — FIVE places**
Valuation (z, pctile, % vs mean), Re-Rate (Rich%, z, pro-forma), Distributions (z, pct, histogram),
Ranking (Hist Z / Hist %, since today), Attribution's ValuationStrip + Compare › Valuation view
(multiple vs 5Y avg, z, pctile), P/D stat cards (premium's own-history pct / z). With FOUR conventions:
population vs sample σ, "≤ current" vs "strictly below / (n−1)", calendar-year vs trading-day windows,
first year dropped or not. Same question, different numbers.

**B. "A vs B" — THREE single-pair workbenches + FIVE all-pairs scans**
Workbenches: Pairs › Compare (price/metric ratio technicals, cointegration), Attribution pair mode
(ratio ΔlnM / ΔlnE), P/D › Ticker mode (growth-adjusted premium A vs B, rel return, rel strength).
All-pairs scans: Pair Ratios (log-ratio z), Pair Rank (judges incl. the same z-fade, validated,
within-group, alert), Ranking › Pairs mode (Ratio Z + momentum, 25-leg cap), Re-Rate › Pairs mode
(ratio richness + residence, 90-leg cap), Heatmap › Pair Matrix (N×N z).

**C. Single-subject chrome duplicated three times**
Pairs, Attribution and P/D each own: synced lightweight-charts, maximize, earnings markers, an
IndicatorsPanel, a per-series detail overlay (`PairDetailCharts` — which lives in `pages/PairRatios.tsx`
and is imported by 8 pages), templates, CSV, a Charts hand-off.

**D. Two single-subject verdict backtests on the same P = M × E identity**
Attribution: six states on ΔM vs ΔE → forward returns (walk-forward, every 5 bars).
P/D: Attractive / Neutral / Expensive on premium-vs-growth bands → forward relative return (walk-forward,
every 5 bars). Different questions (time-series split vs cross-sectional richness) but the same
machinery, the same subject, the same horizons.

**E. Two screeners of the same shape** — Attribution Screener and P/D Screener both run a
single-subject verdict over the scope, keep results, filter, alert nightly; both are already in the
Research registry's `fundamental` family.

**F. Distributions ≈ Ranking's cross-section + Re-Rate's own-history** — its "Peers now" view is
Ranking with one metric (AllZ / SubI% columns); its own-history z/pct is Re-Rate's Level columns; only
the *shape* views, the Returns-basis tail statistics and the breadth strip are new.

## 3. The answer: what to combine, and what to leave alone

Attribution is the right **centre** of the Valuation dropdown because it is the only page that
works with the full identity P = M × E and already accepts tickers, pairs and baskets as subjects.
Premium / Discount is the cross-sectional view of the same identity (M vs peers, E-growth vs peers).
The history pages (Valuation, Distributions, Re-Rate) are one engine with three skins. Pairs › Compare
is the technical twin of Attribution's pair mode. So:

| # | Move | Why | Risk |
|---|---|---|---|
| 1 | **Valuation → Re-Rate + Residence** (as its default "Level" column set + a template + z-band chips + Prem/Disc % + sparkline) | Valuation is a strict subset of Re-Rate's Level columns on one metric; Re-Rate has the class cascade, grouping, geo, basket, alert and pairs Valuation lacks | low |
| 2 | **Distributions → Re-Rate + Residence** as **view modes** (Table / Small multiples / Overlay / Box / Peers-now) over the same per-name series, with Returns basis + tail stats as a column family and the breadth strip above the table; its pair cards → Pairs › Compare gets a "Return distribution" panel (tail stats) and Re-Rate's pinned pairs get the same stats | the data is already loaded per name × metric; only rendering moves | medium |
| 3 | **Attribution + Premium / Discount → one "Valuation Workbench"** with a shared header (Subject: ticker / A/B / basket · Compare to: none / peer median / ticker / group vs group / basket · Basis · Window · Freq · Earnings · Indicators · Labels · Fit · Templates · CSV · Charts) and lens tabs **Attribution** / **Premium ÷ Discount** / **Compare** / **Side by Side** / **Basket** / **Table**; one valuation-context block; both verdict backtests in one modal with two tabs | the two pages ask the time-series and the cross-sectional question of the same subject; today you re-pick the subject, basis and window to switch lens | high (P/D is 3,187 lines of bespoke chart code; it is hosted as a lens component, not rewritten) |
| 4 | **Attribution Screener + P/D Screener → one "Valuation Screener"** (two tabs; shared scope / basis / period / roll-adjust / horizon; both alerts kept as-is) | same shape, same registry family, same scope controls | medium |
| 5 | **Pairs › Compare** gains two charts from the valuation lens — "Ratio attribution (ΔlnM vs ΔlnE)" and "Premium vs growth diff (A − B)" — from `lib/attribution` and `lib/premiumDiscount`; **Ranking › Pairs mode retired** (its four columns are Pair Ratios' z + 30/90-day change and Pair Rank's judges, on a 25-leg cap) | makes Compare the one A-vs-B workbench without touching the Attribution pair mode (shared lib) | low |
| 6 | **One history-statistics library** (`lib/valuationContext.ts`): own-history mean / σ / z / percentile / richness with ONE convention (sample σ, strictly-below / (n−1), trading-day windows), used by Re-Rate, the Workbench's valuation block, Ranking's Hist columns and the Screener | ends the four-convention problem; numbers will shift by rounding in places — deliberate, golden-tested, noted in the UI | low code / medium "numbers moved" |
| 7 | **Shared chrome extracted**: `MiniChart`, `usePairChartSync`, `PairsHiddenSubPanes` out of `pages/Pairs.tsx`; `PairDetailCharts`, `PairSeriesDetailOverlay`, `TickerSearchSelect` out of page files into `components/` | 8 pages import chart components from page files; any retirement breaks them otherwise | low |

**Leave alone:** Pairs › Ratios (the fast all-pairs scan; Pair Rank is the judged one, Re-Rate's pairs
mode is the richness one — three different questions), Pair Rank, Weekly Ranks, Ranking.

**Nav end state:** Valuation › [**Valuation Workbench**, **Valuation History** (Re-Rate + Residence +
Valuation + Distributions), **Valuation Screener**]; Pairs › [Compare, Ratios]. Eight entries become
five; `/valuation`, `/distributions`, `/premium-discount`, `/attribution`, `/attribution-screener`,
`/pd-screener` stay routable as aliases that open the right tab / view / template.

## 4. Functionality ledger (every feature → where it lives after)

Legend: **kept** = moves verbatim (same component or same lib call); **merged** = re-implemented on
the shared engine with a golden test proving the same numbers; **replaced** = a different surface
answers it (named).

### Valuation (`/valuation`)
| Feature | After |
|---|---|
| metric picker, lookback 1/2/3/5/7/10Y/All + custom days | kept — Re-Rate History (adds 2Y/7Y/10Y + custom days input) |
| Current (+ period chip), Mean, Std, Z, Pctile, Prem/Disc % vs mean, Trail sparkline | kept/merged — Re-Rate "Level" group gains Mean / Std / Prem% / Trail columns (toggle) |
| Cheap / Fair / Rich chips + z-band presets + free min/max | kept — Re-Rate quick-filter row (writes the per-column z filter) |
| group by level, avg z per group, collapse | kept — Re-Rate already has it |
| class / search / manual / geo / basket scope | kept — Re-Rate already has it |
| CSV `valuation_{metric}.csv` | kept — Re-Rate CSV (new) |
| row → Charts | kept |
| "Valuation" template (one metric, Level columns only, sort z asc) | new — alias `/valuation` opens it |

### Distributions (`/distributions`)
| Feature | After |
|---|---|
| Metric mode · Own-hist · Small multiples / Overlay / Box views, bins, sort row | kept — Re-Rate **View** control: Table / Small multiples / Overlay / Box (same SVG renderers moved to `components/valuation/DistributionViews.tsx`) over Re-Rate's loaded series |
| Returns basis + tail stats (ann σ, skew, exKurt, VaR5, CVaR5) | kept — Re-Rate "Basis: Level / Returns" + a Tails column family; `computeTailStats` moves to `lib/valuationContext.ts` |
| Peers-now cross-section histogram + sub-industry z + shortlist | kept — Re-Rate View "Peers now" (same renderer; z from the shared lib) |
| Breadth regime strip | kept — above Re-Rate's table when Level basis |
| LongsShorts shortlist | kept — in Overlay / Peers views |
| Universe All / Basket / Class (own picker, ignores global universe) | replaced — Re-Rate's global universe + basket scope + class cascade (strictly more; the "ignore the universe filter" behaviour is dropped on purpose) |
| window 1/3/5Y/All (calendar) | merged — trading-day lookbacks (1/3/5/Max + custom) |
| CSV (own-history / peers) | kept — Re-Rate CSV gains the view's columns |
| Templates (`reit-viz:distributions:presets`) | kept — Re-Rate gets PagePresets (new) |
| Pair Ratio mode: pinned pairs, return-distribution cards, Yahoo fallback, cross-calendar flag, detail overlay | kept — Pairs › Compare "Return distribution" chart id (`returnDist`: histogram + tail stats of the ratio's daily log returns) + Re-Rate pinned pairs' detail gains tail stats; the Yahoo fallback and calendar rebasing already live in `getYahooPairsRatio` |
| click-to-Charts with rerate overlay | kept |

### Premium / Discount (`/premium-discount`)
| Feature | After |
|---|---|
| target picker; Compare-to peer / ticker / group vs group / basket (+ cap-wtd / median aggregation, basket editor) | kept — Workbench header "Compare to" (the lens component reads it) |
| val metric + growth metric pickers (Common lists) | kept — Workbench header, shown when the P/D lens is active (Attribution's basis family/period and P/D's metric pair are both kept; a "match basis" button fills the P/D val metric from the Attribution basis) |
| 9 charts, chip toggles, maximize, hover, earnings, indicators, detail overlays, labels | kept — the whole chart grid moves into `components/valuation/PremiumDiscountLens.tsx` unchanged |
| 8 stat cards, RV verdict panel (band select, track record, prem-given-growth, growth-given-prem) | kept |
| Similar Setups (N, exclusion, min gap, cards, matched-dates table) | kept |
| Growth × Premium scatter (heatmap / points, pin date, highlight range) | kept |
| CSV, Charts hand-off (`pair-remap-to-charts` / `rerate-to-charts`) | kept |
| Templates (`reit-viz:premium-discount:presets`) | merged — Workbench templates carry both lenses' state; old presets migrate on first load |
| P/D Screener hand-off (`pd-screener-handoff`) | kept — opens the Workbench on the P/D lens |
| Workspace tab `premium-discount` | merged — Workbench tab key with a one-time import of the old snapshot |

### Attribution (`/attribution`)
| Feature | After |
|---|---|
| Single (4 synced charts, stat cards, takeaway, ValuationStrip, earnings, indicators, fit, dividers, labels, backtest modal, CSV) | kept — the **Attribution lens** |
| Compare (overlay / grid / heatmap / scatter / valuation views) | kept — Compare tab (unchanged component) |
| Side by Side (runs A/B/C, comparison table) | kept |
| Basket, Universe Table (+ Run on N, filters, CSV) | kept |
| pair + basket subjects, `A/B` typing, daily/weekly/monthly, FY roll adjust, identity residual | kept |
| Verdict backtest modal | kept — becomes tab 1 of the shared "Verdict backtests" modal (tab 2 = P/D track record) |
| `reit-viz:attr-handoff` from the screener | kept |
| Templates `reit-viz:attribution:presets`, workspace tab `attribution` | merged — Workbench templates / tab key, old snapshot imported |

### Attribution Screener + P/D Screener
| Feature | After |
|---|---|
| Screen tab (quick screens, table, stale toggle, CSV, Attr → / Chart →), Study tab (condition builder, headline, stats, path, histogram, firing now, breakdowns, events), alert `attribution-screener` | kept — Valuation Screener tab "Attribution" |
| P/D screen (universe picker, metrics, σ band, verdict chips, table, open link), alert `pd-screener` | kept — tab "Premium ÷ Discount"; shared scope / basis / period / roll-adjust / horizon controls; its universe picker is replaced by the shared scope (strictly more) |
| Research registry keys `attrscreen`, `pd` | kept — both keys render the same page on the right tab |

### Pairs › Compare / Ratios
| Feature | After |
|---|---|
| everything in both inventories (§9) | kept — the pages stay; Compare gains `attribution`, `premiumGrowth` and `returnDist` chart ids (off by default) |
| Ranking › Pairs mode (Ratio Z, Mom 3M/6M, Ratio %ile, 25 legs, pair detail) | replaced — Pair Ratios (z, 30/90-day change, any scope) + Pair Rank (judged, within-group, validated); the pair detail overlay is the same `PairDetailCharts` |

## 5. Phases (each ends with alias routes, tsc / build / golden tests, a read-only probe, prod verification)

| Phase | Scope | Deletes | Est. |
|---|---|---|---|
| **X0** Shared chrome + library | move `MiniChart` & co, `PairDetailCharts`, `PairSeriesDetailOverlay`, `TickerSearchSelect` into `components/`; `lib/valuationContext.ts` with golden tests pinning the chosen convention against today's Valuation / Re-Rate / Distributions / Attribution numbers (documented deltas) | `lib/percentile.ts` (orphaned) | 1 cycle — **SHIPPED 3193111, prod-verified 2026-10-29 (§10)** |
| **X1** Valuation → Re-Rate | Level columns (Mean / Std / Prem% / Trail), z-band quick chips, custom-day lookback, PagePresets + CSV on Re-Rate, "Valuation" template, `/valuation` alias | `pages/Valuation.tsx` | 1 cycle — **SHIPPED b91a1a1, prod-verified 2026-10-30 (§11)** |
| **X2** Distributions → Re-Rate + Pairs | View control + the four renderers, Returns basis + Tails family, breadth strip, Peers-now view, shortlist; Pairs `returnDist` chart; `/distributions` alias | `pages/Distributions.tsx` | 2 cycles — **SHIPPED 88c87d4, prod-verified 2026-10-30 (§12)** |
| **X3** Valuation Workbench | `pages/ValuationWorkbench.tsx` shell: shared header + subject/comparison state, lens tabs hosting `AttributionLens` (today's Single + modes) and `PremiumDiscountLens` (today's page body), one valuation-context block, combined backtest modal, template + workspace migration; `/attribution` and `/premium-discount` aliases | `pages/Attribution.tsx`, `pages/PremiumDiscount.tsx` (their bodies become the lens components) | 3 cycles — **SHIPPED 28390d0, prod-verified 2026-10-30 (§14)** |
| **X4** Valuation Screener | `pages/ValuationScreener.tsx` with the two existing screener bodies as tabs under shared scope controls; registry keys repointed; `/attribution-screener`, `/pd-screener` aliases | `pages/AttributionScreener.tsx`, `pages/PremiumDiscountScreener.tsx` (bodies become tab components) | 1–2 cycles — **SHIPPED d14baae, prod-verified 2026-10-30 (§15)** |
| **X5** Pairs lens charts + Ranking pairs retirement | `attribution` / `premiumGrowth` chart ids on Compare; remove Ranking's pairs mode (+ its leg cap, pair detail, pairs-note); `rank-mode-pairs` deep links → Pair Ratios | Ranking pairs-mode code || 1 cycle — **SHIPPED 4b69e28, prod-verified 2026-10-30 (§13)** |
| **X6** Pair Ratios → Pair Rank (added 2026-10-30 by user decision; supersedes §3 "leave alone") | Pair Rank gains a **Ratios** tab = the Pair Ratios page body on Pair Rank's scope; `/pair-ratios` alias; nav Pairs › Compare · Pair Rank | `pages/PairRatios.tsx` (body becomes `components/pairRank/PairRatiosTab.tsx`) | 1 cycle — **SHIPPED eb89f0a, prod-verified 2026-10-30 (§16)** |
| **X7** Universe hub (added 2026-10-30 by user decision, nav follow-up) | one **Universe** tab hosting Workbook (Universe) · Global (Global Universe Explorer) · Baskets as families, pages mounted unchanged; `/global-universe`, `/baskets` aliases; nav alias highlighting for every consolidated route | nothing (shell only) | 1 cycle — **SHIPPED 4ab8c23, prod-verified 2026-10-30 (§17)** |
| **X8** Earnings Calendar → Event Lab (added 2026-10-30 by user decision, nav follow-up) | Event Lab gains an **Earnings Calendar** family = `pages/EarningsCalendar.tsx` mounted unchanged; `/earnings-calendar` alias; Event Lab aliases light the nav entry | nothing (shell only) | 1 cycle — **SHIPPED 95954bd, prod-verified 2026-10-30 (§18)** |
| **X9** Yield Corr → Macro Sensitivity (added 2026-10-30 by user decision, nav follow-up) | one **Sensitivity** tab under Macro hosting Sensitivity (Macro Sensitivity) · Yield Corr (YieldCorrelation, 16 views) as families, pages mounted unchanged; `/yield-correlation` alias | nothing (shell only) | 1 cycle — **SHIPPED fe60c45, prod-verified 2026-10-30 (§19)** |

X1, X2 and X5 are independent of X3/X4 and deliver most of the simplification on their own. X3 is the
big refactor the ask names; it can be stopped after X0–X2 + X5 with no loss.

## 6. Risks / decisions

- **Numbers move once (X0).** Unifying the z / percentile convention changes the third decimal on
  some pages (population → sample σ; "≤" → "strictly below / (n−1)"). The golden tests record the
  before/after on fixtures, and the plan doc lists which page changed how. Decide: unify (recommended)
  or keep per-page conventions behind the one library (option flags).
- **Workbench templates / workspaces.** Attribution and P/D each have presets and a workspace tab
  key; the Workbench imports both once (keyed by the old names) so nothing saved disappears. Alerts
  reference `attribution-screener` / `pd-screener` screen ids — unchanged.
- **P/D's "ignore the universe filter" scope and Distributions' own universe picker are dropped** in
  favour of the global universe + basket scope + class cascade. Strictly more scope control, but a
  behaviour change worth stating.
- **Pairs › Compare size.** It is already 5,012 lines; the three new chart ids are small (they call
  existing libs), and X0 shrinks the file by moving `MiniChart` out.
- **Performance.** Re-Rate's view modes render over the series Re-Rate already holds per cell —
  no extra fetch; the Overlay view is capped the way Distributions caps it (top-30 coloured).

## 7. Recommendation

Build **X0 → X1 → X2 → X5 first** (history engine + chrome; four cycles, three page files deleted,
one shared convention). Then decide on **X3** (the Workbench) with the shell in hand — it is the
highest-value and highest-risk step, and the X0 extraction makes it mechanical rather than a rewrite.
**X4** is cheap once X3 exists.

## 8. Verification plan (per phase)

Probe per phase in the scratchpad (read-only on prod: stores blocked, `?kiosk=1`), asserting the
ledger rows for that phase: every retired page's feature reached through its new home, alias routes
landing on the right tab / view / template, and — where numbers moved — the documented delta and
nothing else (golden fixtures through both the old and the new path during the phase).

## 9. Inventories (as read 2026-10-29)

Full per-page inventories (controls, sections, math, hand-offs, alerts, exports other files import)
were produced for all eight pages and the P/D Screener and are summarised in §1–§4; the notable
cross-page imports that any retirement must preserve are:

- `pages/PairRatios.tsx` → `PairDetailCharts` (imported by Correlation, Distributions, Heatmap,
  PairRank, PremiumDiscount, Ranking, SentimentPairs, ValuationRerateResidence) and
  `PairSeriesDetailOverlay` (FibScreener, Oscillators);
- `pages/Pairs.tsx` → `MiniChart`, `PairsHiddenSubPanes`, `usePairChartSync`, `pairPanelFrequency`,
  `PairChartFreq` (PairRankTriangle, PairRatios);
- `pages/Attribution.tsx` → `TickerSearchSelect`, `TickerOption` (AttributionCompare);
- hand-off contracts: `reit-viz:attr-handoff`, `pd-screener-handoff`, `reit-viz:rerate-to-charts`,
  `reit-viz:pair-to-charts`, `reit-viz:pair-remap-to-charts`, `navigateToPairs` (+ `PAIRS_HANDOFF_EVENT`),
  `navigateToTicker`;
- alerts: `attribution-screener`, `pd-screener`, `val-rerate` adapters and their screen ids.

## 10. X0 build + verification record

**Built 2026-10-29. SHIPPED 3193111 (deploy run 40974726179), prod-verified the same day.**

*Shared chrome out of page files* — a dependency-closure extractor (scratchpad `extract-chrome.py`:
top-level declarations + the in-file identifiers they reference, comments / string literals ignored)
moved, with no hand edits to the chart code:

| From | To | What moved | Lines |
|---|---|---|---|
| `pages/Pairs.tsx` (5,012 → 2,605) | `components/pairs/MiniChart.tsx` | `MiniChart`, `PairsHiddenSubPanes`, `usePairChartSync`, `pairPanelFrequency`, `PairChartFreq` + their private helpers (`PairsSubIndicatorChart`, `getActiveSubPanes`, `CHART_OPTIONS`, `DataPoint`, …) | 2,326 |
| `pages/PairRatios.tsx` (1,564 → 1,311) | `components/pairs/PairDetailCharts.tsx` | `PairDetailCharts`, `PairSeriesDetailOverlay`, `PairRatioChartProps`, `Z_REF_LINES` | 245 |
| `pages/Attribution.tsx` (2,444 → 2,318) | `components/TickerSearchSelect.tsx` | `TickerSearchSelect`, `TickerOption` | 99 |

Thirteen importers re-pointed (Correlation, Distributions, Heatmap, PairRank, PremiumDiscount, Ranking,
SentimentPairs, ValuationRerateResidence, FibScreener, Oscillators, PairRankTriangle, AttributionCompare,
PairRatios). No page imports from another page file any more.

*One own-history convention* — `lib/valuationContext.ts` (pure): `quantile`, `distStats` (sample σ),
`percentileRank` (strictly below / (n−1)), `zScore`, `degenerateStd`, `historyContext(values, now)` →
{n, mean, std, quantiles, min, max, now, z, pct, premiumPct}, plus `computeTailStats` (moved verbatim from
Distributions — shape statistics keep population moments). `lib/valuationRerate.ts` now imports the
primitives from it and re-exports them, so Re-Rate / Residence and the `val-rerate` alert adapter compute
to the bit as before. Call sites:

| Page | Before | After | Moved? |
|---|---|---|---|
| Re-Rate + Residence | sample σ, strictly-below / (n−1) | same (re-export) | no |
| Ranking Hist % / Hist Z (+ pairs-mode ratio z) | sample σ, strictly-below / (n−1) (own copy) | `historyContext` | no — probe: identical |
| Valuation | **population σ**, strictly-below / (n−1) | `historyContext` | z only, by √(n/(n−1)): GLPI P/FFO FY2 5Y z −2.6044 → −2.6034 |
| Distributions cards (level + returns basis, incl. the universe card) | **population σ, "≤ current / n"** | `distStats` + `percentileRank` + `zScore` | z third decimal; pct by ≤ 1/(n−1) |
| Attribution valuation strip / Compare › Valuation | **population σ, "≤ now / n"** | `historyContext` | same |
| Premium / Discount stat cards | **population σ, midpoint-ties / n** (`lib/percentile`, deleted) | `historyContext` + `percentileRank` | same |

Distributions keeps its calendar-year window slicing for now (it moves onto Re-Rate's trading-day
windows in X2). Golden tests `scripts/test-valuation-context.ts` (33 checks): hand fixture, identity with
the pre-X0 Re-Rate and Ranking formulas, the deltas vs the three retired conventions on a 1,260-point
fixture (|Δz| 0.00045, |Δpct| ≤ 1/(n−1)), tail stats, edge cases. Existing suites unchanged (div-spread 7/7,
rank-validate 34/34, pair-rank all pass); `tsc` and `vite build` clean.

**Verified locally** (read-only Vite proxy → prod FactSet data, `verify-x0.mjs`, **32/32**, zero page /
console errors): Valuation first row z / pct / mean / premium = `historyContext` on the page's own
trailing rows (exact; the σ delta logged); Ranking Hist % = the legacy formula exactly; Re-Rate 72 rows,
cell → detail modal, pair row PLD/O → Chart + Indicators → the shared `PairDetailCharts` (14 canvases);
Pair Ratios detail (14 canvases) and Pairs › Compare (7) through `components/pairs/MiniChart`;
Distributions cards (pct, z) + pair card PLD/O → shared detail; Attribution strip (z, percentile), the
moved `TickerSearchSelect` (search "PL" → PLD), Compare › Valuation table on the shared convention; P/D
History percentile 33% / Z-score −0.53. `PairSeriesDetailOverlay` (Fib / Oscillators pair rows only) is a
thin wrapper over the verified stack — soft-skipped. Ranking regression `verify-div-spread.mjs` 15/15.
**Prod (3193111):** the same probe read-only against `https://45.63.20.126` (`PROD=1`, stores blocked at the
network level, `?kiosk=1`) — **26/26** (the dev-import ground truths are local-only) with identical numbers:
GLPI z −2.60 / 2% / mean 12.17 / −24.1%; MPT Hist % 0%; APLE Re-Rate rich 99.3; Compare › Valuation APLE
+3.92 100th; P/D 33% / −0.53; all shared-component surfaces rendering 14 / 14 / 7 / 14 canvases. One
probe-side gotcha: Ranking's Hist % / Trail columns land after the value rows (trailing batch), so the probe
waits for the cell. Ranking regression `verify-div-spread.mjs` 14/14 on prod. Zero page / console errors.

## 11. X1 build + verification record

**Built 2026-10-30. SHIPPED b91a1a1 (deploy run 40980225063), prod-verified the same day.** `pages/Valuation.tsx` (830 lines) deleted; Re-Rate + Residence absorbs it:

| Valuation feature | Where it lives now |
|---|---|
| Current / Mean / Std / Z / Pctile / Prem-Disc % / Trail sparkline | Re-Rate **Level** column family (Columns › Level, `vrr-cols-level`, off by default so the page looks as before): Mean · Std · Pctile (raw own-history percentile; Rich% stays the orientation-aware one) · Prem% · Trail (`components/valuation/HistorySparkline.tsx`, the page's canvas sparkline moved verbatim). Sortable + column-filterable like every Re-Rate column. |
| Lookback 1/2/3/5/7/10Y / All + custom days | `LOOKBACKS` gains 2Y (500) / 7Y (1750) / 10Y (2500) + a **Custom…** entry with a days input (`vrr-lookback`, `vrr-lookback-days`); `lookbackLabel()` renders "900d" |
| Cheap / Fair / Rich chips + z-band presets + free min/max | z-band row (`vrr-zband-*`, `vrr-chip-cheap/fair/rich`, `vrr-median-z`) that **writes the sort metric's z column filter** (so it shows in / clears from the filter bar); orientation-aware — for a yield the low-z side is Rich |
| group by level + avg z per group | Re-Rate grouping; group headers now show avg z + avg Rich% of the sort metric (`vrr-group-avg-*`) |
| class / search / manual / geo / basket scope | Re-Rate already had them |
| CSV | `vrr-export` — every visible (column × metric) through the column-filter getters, `rerate_<metrics>.csv` |
| "Valuation" template + `/valuation` | `vrr-template-valuation` button ("Valuation view": one metric, Level only, trailing, sorted by z ascending) + `initialTemplate="valuation"` prop; `/valuation` is an alias route; nav + palette entries removed; PagePresets ("Templates", `reit-viz:vrr:presets`) added for user templates |
| row → Charts | Re-Rate's chart button / modal "Chart" |

Known differences, deliberate: Re-Rate needs 6 finite points per name (Valuation accepted 4 for parsed
fundamentals on a 1Y window); the "Fair" band is inclusive (−1 ≤ z ≤ 1) where Valuation's was strict;
workspaces saved with the old `valuation` tab key open the alias (Re-Rate's own state). `/val-rerate` and
`/val-residence` routes switched to the children form (the page now takes a prop).

`tsc` + `vite build` clean. **Verified locally** (read-only proxy → prod data, `verify-x1.mjs`, **29/29**,
zero page / console errors): Level off by default → toggle adds the five columns after z; APLE P/FFO FY2
5Y Mean 9.09 · Std 1.04 · Pctile 99% · Prem +27.2% = `historyContext` on the trailing 1,260 points
(mean 9.088, σ 1.039, z 2.381, pct 99.3, prem 27.22 — the retired page's numbers) and z = (Now − Mean)/Std
from the displayed cells; lookback list 1/2/3/5/7/10Y/Max/Custom, custom 900 → "900d" and back; Cheap 14 /
Rich 11 chips = rows with z ≤ −1 / ≥ +1, ≤ −1σ band keeps exactly those 14 and appears in the filter bar as
`z: <=-1`, chip click-through + All clear; CSV downloaded with the Level columns and 72 rows; Templates
control; Valuation view = Level only, sorted z ascending (−2.60 ≤ −2.34 ≤ …); group by Subindustry → 15
headers with avg z + rich; `/valuation` → Re-Rate on the Valuation view, no nav link; pair input + Alert me
intact. X0 regression `verify-x0.mjs` (Valuation section re-pointed at the alias) **27/27**.
**Prod (b91a1a1):** `verify-x1.mjs` read-only against `https://45.63.20.126` (`PROD=1`, stores blocked, `?kiosk=1`)
— **27/27** (the two dev-import ground truths are local-only) with identical numbers: APLE Level cells 9.09 /
1.04 / 99% / +27.2%, Cheap 14 / Rich 11, CSV with the Level columns and 72 rows, 15 group headers, `/valuation`
alias on the Valuation view, no nav link. X0 regression `verify-x0.mjs` **25/25** on prod. Zero page / console errors.

## 12. X2 build + verification record

**Built 2026-10-30. SHIPPED 88c87d4 (deploy run 40986852632), prod-verified the same day.** `pages/Distributions.tsx` (1,660 lines) deleted. The renderers and their
stats moved verbatim into `components/valuation/DistributionViews.tsx` (`computeDistStats`, `computeReturns`,
`computeLevelDist` / `computeReturnDist`, `SmallMultiplesView`, `OverlayView`, `BoxView`, `PeerView` + `buildPeerData`,
`LongsShorts`, `RegimeStrip`, `ReturnDistCard`); Re-Rate + Residence hosts them over the series it already loads
per cell, and Pairs › Compare hosts the pair card:

| Distributions feature | Where it lives now |
|---|---|
| Metric mode · Own-hist · Small multiples / Overlay / Box, bins, sort row | Re-Rate **View** control (`vrr-view-table/small/overlay/box/peers`) of the **sort metric** over the rows in scope (filters + column sort apply; Re-Rate's column sort replaces the page's sort row); Bins slider (`vrr-bins`) |
| Returns basis + tail stats | Re-Rate **Dist. basis** Level / Returns (`vrr-dist-basis-*`) for the views + a **Tails** column family (Columns › Tails, `vrr-cols-tails`: Ann.σ / Skew / ExKurt / VaR5 / CVaR5 of each cell's daily log-returns over the lookback — sortable, filterable, in the CSV) + a tails block in the detail modal (`vrr-detail-tails`) |
| Peers-now cross-section + sub-industry z + shortlist | View › Peers now + Peer group All / Sub-ind (`vrr-peer-group-*`); z / percentile on the shared convention (sample σ, strictly-below / (n−1)); peers CSV (`rerate_peers_<metric>.csv`) |
| Breadth regime strip | above the view (Level basis) — own-history or vs-peers (`dist-breadth`); in Table view the X1 Cheap / Fair / Rich chips carry the same counts |
| LongsShorts shortlist | Overlay + Peers views (`dist-shortlist-long/short`) |
| Universe All / Basket / Class (own picker) | **replaced** by Re-Rate's global universe + basket scope + class cascade + geo (the "ignore the universe filter" behaviour is dropped on purpose) |
| window 1/3/5Y/All (calendar) | **merged** into Re-Rate's trading-day lookbacks (1/2/3/5/7/10Y/Max + custom) and Trailing / Expanding basis |
| CSV (own-history / peers) | Re-Rate CSV (table columns incl. Level + Tails; peers export in the Peers view) |
| Templates | Re-Rate PagePresets (X1); the view / bins / basis / peer group are in the workspace + preset state |
| Pair Ratio mode: pinned pairs, return-distribution cards, Yahoo fallback, cross-calendar flag, detail overlay | Pairs › Compare chart **Return Distribution** (`returnDist`, off by default; `components/pairs/PairReturnDist.tsx`): histogram + μ / Ann.σ / z / pct + tails of the A/B close ratio's daily log-returns, 1Y / 3Y / 5Y / All window + bins, maximize; Pairs already resolves off-universe legs (Yahoo) and the tile keeps the cross-calendar flag (`isCrossCalendar`). Re-Rate's pinned pair rows get the Tails columns + modal tails on the ratio they are judged on; their detail overlay (X0) is the same chart stack |
| click-to-Charts with rerate overlay | Re-Rate's `openInCharts` from every card / shortlist / peer tick |

Deliberate differences: the views run over Re-Rate's rows (so names Re-Rate drops — stale prints, < 6 points —
are not plotted); the calendar-year windows became trading-day lookbacks; Distributions' own universe picker is
gone (global scope). **Bug found and fixed on the way:** the alias templates (`/valuation`, `/distributions`)
were declared before `useWorkspaceTab`, so a Re-Rate tab visited earlier in the session restored its own view
after the template ran — the effect now runs last; both probes exercise the alias in a tab that already visited
Re-Rate.

`tsc` + `vite build` clean. **Verified locally** (read-only proxy → prod data, `verify-x2.mjs`, **29/29**, zero page /
console errors): Tails off by default → toggle adds the five columns; APLE P/FFO FY2 5Y Ann.σ 37.66% · skew −6.76
· exKurt 145.56 · VaR5 −2.65% · CVaR5 −4.94% = `computeTailStats(computeReturns(trailing))` exactly; Small
multiples: 72 cards, breadth strip, card z 2.38 = table z, card pct = library percentile, 30 → 50 bins via the
slider; Returns basis cards show Ann.σ / skew / exKurt / VaR5 / CVaR5 with Ann.σ = the Tails column; Overlay 72
density curves + 18 / 18 shortlist; Box 72 rows; Peers now cross-section, Sub-ind grouping marks ·grp, peers CSV
72 rows; Table restores; detail modal tails; `/distributions` → Small-multiples view (after a prior Re-Rate visit
in the same tab); Pairs chart picker lists Return Distribution → tile ESS/MAA n 4,232, 1Y → n 250 =
`computeReturnDist` on the pair's close ratio (Ann.σ equal). Regressions: `verify-x0.mjs` **24/24**,
`verify-x1.mjs` **29/29** (both now exercise the aliases after a prior Re-Rate visit).
**Prod (88c87d4):** `verify-x2.mjs` read-only against `https://45.63.20.126` (`PROD=1`, stores blocked, `?kiosk=1`)
— **26/26** (the three dev-import ground truths are local-only) with identical numbers: APLE Tails 37.66% / −6.76 /
145.56 / −2.65% / −4.94%, 72 cards, returns card Ann.σ = the Tails column, Overlay / Box / Peers + sub-ind, peers CSV,
modal tails, `/distributions` alias after a prior Re-Rate visit, Pairs Return Distribution tile ESS/MAA n 4,232 → 1Y
n 250. Regressions on prod: `verify-x0.mjs` **22/22**, `verify-x1.mjs` **27/27**. Zero page / console errors.

## 13. X5 build + verification record

**Built 2026-10-30. SHIPPED 4b69e28 (deploy run 41026934919), prod-verified the same day.**

*Pairs › Compare — the valuation lens as charts* (both off by default, in a new **Valuation** group of the chart
picker; loaded only while shown):

| Chart id | What it is | Source |
|---|---|---|
| `attribution` "Ratio Attribution" | the Attribution page's pair mode as a trailing-1Y rolling split: multiple contribution (blue) vs estimates contribution (orange) of Δln(A/B), log-%, zero line; title names the auto basis (e.g. FFO FY2) | `lib/attribution` `loadBasisAlignedAny("A/B", "auto", "FY2")` + `buildRollingPath(…, 252)` — basket legs resolve through the page's baskets |
| `premiumGrowth` "Premium vs Growth" | the Premium / Discount ticker mode's A-vs-B premium (%, blue) and growth differential (pp, orange, right scale) on the universe's default valuation / growth metrics | `lib/premiumDiscount` `computePremiumDiff(·, "pct" / "abs")` on `getMetricSeries` (basket legs via `getBasketMetricSeries`) |

*Ranking › Pairs mode retired* (−326 lines): the Tickers / Pairs toggle, `PAIR_METRICS` (Ratio Z / Mom 3M / Mom 6M /
Ratio %ile), the 25-leg cap, the pairs note, the in-page pair detail overlay, the pairs branches of the scope
filter / Validate / Wall / alert / loading states, `RankingValidate`'s `pairsMode` prop + note, and
`lib/rankingEngine`'s `PAIR_METRIC_DIRS` (`resolveDir` is now "explicit −1, else +1"; the nightly Ranking alert
is unaffected — tickers only). Where it went: Pair Ratios (z + 30/90-day change on any scope) and Pair Rank
(judges, within-group, validated). Workspaces saved in pairs mode restore as tickers mode.

`tsc` + `vite build` clean. **Verified locally** (read-only proxy → prod data, `verify-x5.mjs`, **15/15**, zero page /
console errors): Ranking has no mode toggle / pairs note, 72 ticker rows with composite z and no A/B rows, Wall /
Alert me / metric picker intact, Validate › Run enabled with no pairs note; Pairs chart picker lists the two
Valuation charts, toggling them adds two canvases with the expected titles ("… · FFO FY2", "P/FFO FY2 premium % ·
FY2 FFO Growth diff pp"); ground truth: `loadBasisAlignedAny("ESS/MAA")` → basis FFO = the chart's, 3,981 rolling
points, total − (mult + est) = 2.5e-4 log-% (the data's P ≈ M × E rounding), `computePremiumDiff` 4,233 points;
both charts off in a fresh tab; Pair Ratios and Pair Rank load. Regressions: `verify-ranking-validate.mjs` **43/43**
(its pairs-mode section removed), `verify-x0.mjs` 24/24, `verify-x2.mjs` 29/29.

**Prod (4b69e28):** `verify-x5.mjs` read-only against `https://45.63.20.126` (`PROD=1`, stores blocked, `?kiosk=1`)
— **13/13** (the two dev-import ground truths are local-only): Ranking 72 ticker rows / no mode toggle / Validate Run
enabled, picker lists both Valuation charts, both render with the same titles (basis FFO FY2; P/FFO FY2 / FY2 FFO
Growth), both queries hold 3,981 rolling and 4,233 premium points (read off the React Query cache), off by default,
Pair Ratios + Pair Rank load. Regressions on prod: `verify-ranking-validate.mjs` **43/43**, `verify-x0.mjs` **22/22**,
`verify-x2.mjs` **26/26**. Zero page / console errors. Probe gotcha found here (no app bug): MiniChart tile headers
are CSS-uppercased, so `innerText` only carries a mixed-case title inside a tile's *hover readout*, which depends on
where the headless mouse rests after the picker closes — title regexes must read `textContent`.

## 14. X3 build + verification record

**Built 2026-10-30. SHIPPED 28390d0 (deploy run 41033547706), prod-verified the same day.** `pages/Attribution.tsx` and `pages/PremiumDiscount.tsx` are gone (git sees both as
renames); the Valuation Workbench is one page with six lens tabs:

| File | What it is |
|---|---|
| `pages/ValuationWorkbench.tsx` (937 lines) | the shell — the former Attribution page component: one subject (`activeTicker`: ticker, `A/B` pair or basket), lens tabs **Attribution** (Single) / **Premium ÷ Discount** / **Compare** / **Side by Side** / **Basket** / **Universe Table** (`attr-mode-*`, new `attr-mode-pd`), the shared valuation-context strip, the "Match basis" button, the combined backtest modal, alias handling (`initialLens`) |
| `components/valuation/AttributionLens.tsx` (1,472) | the former page body verbatim — Cumulative / Rolling / Share / Multiple-level charts, `SinglePanel`, `RunsPanel`, `TablePanel`, `deriveAttributionView`, heights / autosize events, run + table column defs — now exported |
| `components/valuation/PremiumDiscountLens.tsx` (3,321) | the former Premium / Discount page body as `PremiumDiscountLens` (props `subject`, `onSubjectChange`, `valMetricRequest`, `onTrackRecord`, `handoffSeq`) + `PdTrackRecordPanel` (modal tab); every control, chart, stat card, verdict panel, Similar Setups, scatter, detail overlay, CSV, Charts hand-off, templates store, workspace key, `pd-screener-handoff` and testid unchanged |
| `components/AttributionBacktestModal.tsx` | `extraTabs` / `initialTab` (title "Verdict Backtests" with a tab row `attr-bt-tabs`; `aligned` may be null) |
| `App.tsx` | `/valuation-workbench` (nav "Valuation Workbench" replaces the Premium / Discount and Attribution entries); `/attribution` → `initialLens="attribution"`, `/premium-discount` → `initialLens="pd"`; palette keeps both aliases labelled "(Workbench lens)" |

*One subject.* The P/D lens's target follows the Workbench subject; an `A/B` pair opens it in Ticker mode vs B; a
target picked inside the P/D lens flows back out. Rule: a plain subject stays plain even when P/D compares vs a ticker
(the pair is only reported back while the subject came in as a pair); basket subjects are ignored by P/D. Screener
hand-offs (`reit-viz:attr-handoff`, `pd-screener-handoff`) win over the subject and the workspace restore on that
entrance. *One valuation-context block:* `vwb-valuation-strip` (Attribution's `multipleContext` for the subject) sits in
the header on the P/D lens; Single keeps the full strip in its own header. *Match basis* (`vwb-match-basis`) sets the P/D
valuation metric to `P/<basis> <period>` (first metric the universe has). *One modal:* Backtest opens "Verdict
Backtests" on the current lens's tab — tab 1 the unchanged attribution-state backtest, tab 2 (`pd-bt-*`) the P/D RV
verdict + walk-forward track record reported up by the lens (the same numbers as its inline `rv-backtest` strip).

**Deliberate differences from §3/§4 (nothing saved is lost):** templates are *not* merged — the Attribution lenses keep
`reit-viz:attribution:presets` (button hidden on the P/D lens) and the P/D lens keeps `reit-viz:premium-discount:presets`;
workspace tab keys are unchanged (`attribution` now also carries the lens via `mode`, `premium-discount` the P/D state), so
old snapshots restore as before and no import step exists. The P/D lens keeps its own subject / compare-to / metric row
rather than a fully shared header; the shared header holds the lens tabs, the strip, Match basis and Backtest, and the
Attribution-only Basis / Est / Window / Freq / CSV controls hide on the P/D lens (which has its own CSV / Charts /
Earnings / Indicators). Also fixed on the way: the P/D band select displayed "Ultra Tight" for the default 0.20σ
(`String(0.2)` matched no option value) — now `toFixed(2)`.

**Gotcha (routing):** the Workbench instance survives hash navigation between `/valuation-workbench`, `/attribution` and
`/premium-discount` (wouter's Switch keeps the same component type), so the alias effect and both hand-off readers key
off `initialLens` / a `pdEntrances` counter instead of mount, and the Match-basis request is cleared after one use (a
later lens mount must not re-apply it over a hand-off).

`tsc` + `vite build` clean. **Verified locally** (`verify-x3.mjs`, **37/37**, zero page / console errors): title + six
tabs; Single charts; SPG picked on Attribution → P/D target SPG, P/D templates shown / attribution templates hidden,
attribution-only controls hidden, valuation strip present, RV verdict computed, P/D charts; Match basis FFO FY2 → P/FFO
FY2; P/D compare vs O leaves the subject SPG; pair SPG/O → P/D Ticker mode SPG vs O and back; backtest modal opens on
the P/D tab with the track record equal to the inline strip (n / median / hit), Attribution tab renders for the same
subject; Compare / Side by Side / Basket / Universe Table render; `/attribution` → an Attribution lens (Single when
leaving P/D), `/premium-discount` → P/D; nav dropdown = Valuation Workbench · Re-Rate + Residence · Attribution Screener;
`attr-handoff` → Single on O with rolling 63d; `pd-screener-handoff` → P/D on AMT with the hand-off metric, which then
becomes the Workbench subject. Regressions: `verify-x0.mjs` 24/24, `verify-x2.mjs` 29/29.

**Prod (28390d0):** `verify-x3.mjs` read-only against `https://45.63.20.126` (`PROD=1`, stores blocked, `?kiosk=1`; the nav
check on a non-kiosk tab) — **37/37**, same flow and same numbers as local (SPG/O P/D track record Attractive med +5.4pp ·
hit 62% · n=300 in both the strip and the modal; hand-off metric P/AFFO FY2). Regressions on prod: `verify-x0.mjs`
**22/22**, `verify-x2.mjs` **26/26**, `verify-x5.mjs` **13/13**. Zero page / console errors.

## 15. X4 build + verification record

**Built 2026-10-30. SHIPPED d14baae (deploy run 41038179628), prod-verified the same day.** `pages/AttributionScreener.tsx` and `pages/PremiumDiscountScreener.tsx` are gone (git
sees both as renames); the Valuation Screener is one page with two tabs under **one scope**:

| File | What it is |
|---|---|
| `pages/ValuationScreener.tsx` (129 lines) | the shell: tabs **Attribution** / **Premium ÷ Discount** (`vscr-tab-*`), the one scope row (`vscr-scope`: classification cascade, search, manual names, country / exchange, basket scope `basket-scope-select`, `vscr-count`), tab bodies mounted on first visit and kept mounted (hidden) afterwards so results and in-flight runs survive switches; workspace key `valuation-screener` (tab + scope) |
| `components/valuation/screenerScope.ts` | the `ScreenerScope` contract both tabs read (all / universe-narrowed / filtered pool, filter state + setters, geo, basket scope) |
| `components/valuation/AttributionScreenerTab.tsx` (1,309) | the former Attribution Screener body verbatim minus its scope row; config, Screen / Study, quick screens, event study, templates (`reit-viz:attr-screener:presets`), Alert me (`attribution-screener`), workspace keys, `reit-viz:attr-handoff` and every `ascr-*` testid unchanged |
| `components/valuation/PremiumDiscountScreenerTab.tsx` (519) | the former P/D Screener body minus its Universe picker and classification row; metrics / peers-by / σ band / verdict chips / table / Workbench link / CSV, templates (`reit-viz:pd-screener:presets`), Alert me (`pd-screener`), result persistence and `pd-*` testids unchanged |
| `lib/researchRegistry.ts`, `pages/Research.tsx` | one entry `valscreen` ("Valuation Screener", screen + evaluate) replaces `pd` + `attrscreen`; `RESEARCH_KEY_ALIASES` + `normalizeResearchKeys` map the old keys in saved hub selections and the legacy-hub migration |
| `App.tsx` | `/valuation-screener` (nav "Valuation Screener" replaces "Attribution Screener"); `/attribution-screener` → Attribution tab, `/pd-screener` → P/D tab (it no longer opens the Research hub); palette keeps both aliases |

*One scope.* The Attribution tab's `Load · N names` and the P/D tab's `Universe: N tickers` count the same pool;
narrowing it (filters, search, manual names, geo, basket) narrows both screens and their nightly-alert specs. The P/D
screener's Universe picker (workbook / basket / classification) is replaced — on purpose, as §3/§4 say — by that scope,
which is strictly more (basket scope + the 6-level cascade + geo + search); its empty-scope messages now say so. Snapshot
precedence: each tab still restores its own scope fields from its old workspace key (so an older saved workspace seeds the
scope), then the shell's `valuation-screener` snapshot restores last and wins when it exists.

**Deliberate differences from §3/§4 (nothing lost):** basis / period / horizon stay on the Attribution tab (the P/D tab
has no equivalents — it is a metric pair + σ band), FY roll-adjust is already app-wide; both templates stores and both
alert screen ids are untouched (two Templates / Alert-me buttons, one per tab). The hub mounts the whole page as one
section (`all-scr-section-valscreen`), so a hub user who had only "P/D Screener" open now sees the Valuation Screener on
its Attribution tab and clicks over.

`tsc` + `vite build` clean. **Verified locally** (`verify-x4.mjs`, **25/25**, zero page / console errors): title + two
tabs; Attribution tab default with `attr-screener-page`; one scope row, no per-tab scope rows; Load counts the scope
(72); P/D tab mounts (metrics, Run, templates, Alert me), universe = the same 72, no Universe picker; Attribution stays
mounted while hidden; search "PLD" narrows both to 1; P/D screen → 1 row, Attribution Load → 1 row; both result sets
survive tab switches; "Attr →" opens the Workbench Attribution lens on PLD; P/D results persist across the round trip;
the P/D row link opens the Workbench P/D lens; `/attribution-screener` → Attribution tab, `/pd-screener` → P/D tab;
Research hub lists one `valscreen` entry (pd / attrscreen gone) and mounts the page; nav Valuation dropdown = Valuation
Workbench · Re-Rate + Residence · Valuation Screener. Regression: `verify-x3.mjs` 37/37.

**Prod (d14baae):** `verify-x4.mjs` read-only against `https://45.63.20.126` (`PROD=1`, stores blocked, `?kiosk=1`; nav on
a non-kiosk tab; Alert-me never clicked) — **25/25**, same flow as local (72 in scope → PLD narrows both tabs to 1; both
screens run; results survive tab switches and the Workbench round trip; both hand-offs land on the right lens; aliases;
hub entry `valscreen`; nav). Regressions on prod: `verify-x3.mjs` **37/37**, `verify-x2.mjs` **26/26**, `verify-x5.mjs`
**13/13**. Zero page / console errors.

**Nav end state reached (§3):** Valuation › Valuation Workbench · Re-Rate + Residence · Valuation Screener; Pairs ›
Compare · Ratios. Eight Valuation entries became three; `/valuation`, `/distributions`, `/premium-discount`,
`/attribution`, `/attribution-screener`, `/pd-screener` all stay routable as aliases.

## 16. X6 — Pair Ratios → Pair Rank "Ratios" tab (build + verification record)

**Why (user decision 2026-10-30):** after X0–X5 the Pairs menu held Compare and Ratios while Pair Rank sat under
Cross-Section. Pair Rank moved into the Pairs menu (2fe2200); then the two all-pairs scans were folded: Ratios is the
fast log-ratio-z scan on one metric, Pair Rank the judged scan on the same scope — one page, two tabs. This supersedes
§3's "leave Pair Ratios alone". Nav end state: **Pairs › Compare · Pair Rank** (Ratios lives inside Pair Rank).

**Built 2026-10-30. SHIPPED eb89f0a (deploy run 41044240741), prod-verified the same day.** `pages/PairRatios.tsx` (1,311 lines) → `components/pairRank/PairRatiosTab.tsx`
(git sees a rename, 51-line diff); `pages/PairRank.tsx` gains tab `ratios` (`prk-tab-ratios`, second after Ranking),
`initialTab` prop (alias entrance, declared after the workspace restore); `App.tsx`: `/pair-ratios` → `<PairRank
initialTab="ratios" />`, nav Ratios entry removed, palette alias kept. The tab needs no run — it reads Pair Rank's scope.

**Feature ledger (every Pair Ratios feature → where it is now):**

| Pair Ratios feature | After |
|---|---|
| Ratio metric picker (any metric, curated labels) · lookback 60d / 120d / 1Y / 2Y / All · z threshold ±1…±3σ | kept — Ratios tab sidebar (`ratio-metric`, `ratio-lookback`, `ratio-z-thresh`) |
| Sort by \|z\| / name / \|30d\| / \|90d\| + header click-sort (persisted) | kept (`ratio-sort`, SortHeader) |
| Show All (n) / Extreme (n) · six value filters (z, ratio, 30d, 90d, mean, std) + Reset · Summary (total, above/below) · Export CSV | kept |
| Search ("AMT", "AMT/SBAC", "PLD REXR", basket-by-name) with the `/` hotkey + Esc | kept (`pair-search`) |
| Basket legs popover (filter, "only pairs with a basket leg", clear; name ÷ basket and basket ÷ basket; amber legs) | kept (`ratio-basket-legs*`) |
| Per-column header filters (persist key `pair-ratios`) · 100-row pagination | kept |
| Row: ratio, z (log), mean, std, 30d / 90d change, z sparkline (`pair-spark-i`) | kept |
| Detail view: `PairDetailCharts` (ratio + rolling log-z, ±2σ, indicator suite, selections persisted), stat chips, Back, grid toggle | kept (`pair-detail-btn-i`, `pair-detail-back`) |
| Open in Pairs (router-state hand-off to Compare on the metric) · row click → Charts (`reit-viz:pair-to-charts`) | kept (`open-in-pairs`, row click) |
| Data path: one `/api/batch-series` for the metric (per-ticker fallback), basket legs via `getBasketMetricSeries`, freshness rule (`isFreshAt`), placeholder rows while legs load | kept verbatim |
| Workspace: session slot `pair-ratios` (universe signature, `searchQuery` as a result field) + saved-workspace key `pair-ratios` | kept (the snapshot's `basketId` field is no longer written — the scope is Pair Rank's) |
| Scope: global universe + its own basket-scope control (`reit-viz:basket-scope:pair-ratios`) | **replaced** by Pair Rank's scope — universe ∩ Pair Rank's basket scope ∩ classification chips, + added − removed legs (`legsAll`, uncapped; the 120-leg cap applies only to Pair Rank runs). Strictly more (class chips, leg edits). The one behaviour change: a basket scope chosen on the old Ratios page is not carried over — pick it on Pair Rank's control. Pairing mode is not applied (Ratios always lists every pair of the scope, as before). |
| Sidebar "N tickers (filtered / all)" | now "N legs · Pair Rank scope" (`ratio-scope-count`) |
| Route `/pair-ratios` · nav Pairs › Ratios · palette "Pair Ratios" | alias to the tab · entry removed · "Pair Ratios (Pair Rank tab)" |

Untouched: Pair Rank's own tabs and engine (its rank-columns probe passes unchanged), Pairs › Compare, pair walls
(`lib/wallPairs`), Heatmap's pair matrix, Re-Rate's pinned pairs.

`tsc` + `vite build` clean. **Verified locally** (`verify-x6.mjs`, **22/22**, zero page / console errors): tabs Ranking ·
Ratios · Pair Matrix · Logic Check · Calls · Validate; `/pair-ratios` → Ratios tab; 72 legs → 2,556 pairs = C(72,2) and
the Ratios leg count equals Pair Rank's scope count; sidebar controls, All/Extreme, six value filters, summary, CSV; rows
with sparkline + detail button, default \|z\| sort; no basket-scope control inside the tab; search "PLD" → 71 rows all
with PLD; Extreme → \|z\| ≥ 2 only; detail view (Back, Open in Pairs, indicators) → Compare on CCI/MPT; basket legs
popover lists 39 baskets, one leg adds 72 pairs (2,556 → 2,628), basket-only rows, clear restores; Pair Rank's basket
scope "Healthcare REITS" narrows the tab to 9 legs / 36 pairs; row click opens Charts and consumes the hand-off key; nav
Pairs = Compare · Pair Rank. Regressions: `verify-x5.mjs` 15/15, `verify-pair-rank-rankcols.mjs` 19/19.

**Prod (eb89f0a):** `verify-x6.mjs` read-only against `https://45.63.20.126` (`PROD=1`, stores blocked, `?kiosk=1`; nav on
a non-kiosk tab; Run / Alert-me / send-to-Weekly-Ranks never clicked) — **22/22** with identical numbers (72 legs →
2,556 pairs; one basket leg → 2,628; Healthcare basket scope → 9 legs / 36 pairs). Regressions on prod: `verify-x5.mjs`
**13/13**, `verify-pair-rank-rankcols.mjs` **17/17** (both minus their local-only dev-import checks). Zero page /
console errors.

**Final nav end state:** Valuation › Valuation Workbench · Re-Rate + Residence · Valuation Screener; Pairs › Compare ·
Pair Rank (Ratios inside). Ten entries became five; every old route stays routable as an alias.

## 17. X7 — Universe hub (build + verification record)

**Why (user decision 2026-10-30, nav follow-up after X6):** Universe, Global Universe and Baskets were three top-level
entries answering one question — what is in scope. Global is the Bloomberg-wide list the workbook universe is cut from;
baskets are named subsets of either.

**Built 2026-10-30. SHIPPED 4ab8c23 (deploy run 41051200947), prod-verified the same day.** `pages/UniverseHub.tsx` (new, ~80 lines) is the Sentiment / Setups family shell:
tabs **Workbook · Global · Baskets** (`universe-family-*`) mounting `pages/Universe.tsx`, `pages/GlobalUniverseExplorer.tsx`
and `pages/Baskets.tsx` **unchanged** (no ports, no parity risk — every control, filter, exclusion, export, basket editor
and manager, workspace key and testid is as before). Workspace key `universe-hub` = `{family}`; alias visits are pinned
(the render-time prop sync + `getCachedState` re-push, copied from Setups). Routes: `/universe` → hub (restored family),
`/global-universe` → Global, `/baskets` → Baskets; nav: one **Universe** entry (its special universe-controlled styling
kept — the path is unchanged); palette keeps both aliases labelled "(Universe tab)". The hub's family switch happens
in-page, so the three pages' data (global list ~9,400 rows, basket library) is fetched only when its family is shown.

**Also in this cycle — nav alias highlighting:** `NAV_ALIASES` + `navActive()` in `App.tsx` light up the right entry for
every consolidated route (`/global-universe`, `/baskets` → Universe; `/pair-ratios` → Pair Rank; `/attribution`,
`/premium-discount` → Valuation Workbench; `/valuation`, `/distributions`, `/val-residence` → Re-Rate + Residence;
`/attribution-screener`, `/pd-screener` → Valuation Screener). Before this, an alias entrance left the nav unlit.

`tsc` + `vite build` clean. **Verified locally** (`verify-x7.mjs`, **13/13**, zero page / console errors): tabs Workbook ·
Global · Baskets; Workbook default = the Universe page (basket select, ADV filter); Global = the explorer (export, reset,
200 rows); Baskets = the Baskets page (manager, workbook / global search source, one "Saved baskets (N)" header);
`/global-universe` → Global; hash navigation `/global-universe` → `/baskets` switches family on the same instance;
`/universe` afterwards keeps the current family; top nav shows Universe only and it lights up on `/baskets`; the Pairs group
lights up on `/pair-ratios`. Regression: `verify-x4.mjs` 25/25 (basket scope + nav).

**Prod (4ab8c23):** `verify-x7.mjs` read-only against `https://45.63.20.126` (`PROD=1`, stores blocked, every non-GET
`/api` call aborted except the read-only POST endpoints `batch-series` / `basket/ohlc` / `liquidity/adv` / `batch-metrics`
/ `batch-trailing`; `?kiosk=1`, nav on a non-kiosk tab) — **13/13**, zero page / console errors, no write attempted.
Regressions on prod: `verify-x4.mjs` **25/25**, `verify-x6.mjs` **22/22**.

**Nav end state after X7:** Charts · Walls · **Universe** (Workbook · Global · Baskets) · Earnings Cal · Cross-Section ·
Pairs (Compare · Pair Rank) · Macro · Valuation (Workbench · Re-Rate + Residence · Screener) · Event Lab · Sentiment ·
Research · Setups · Data. Still on the table (assessed 2026-10-30, user call): Earnings Cal → Event Lab; Yield Corr → Macro
Sensitivity; a menu home for Liquidity Capacity.

## 18. X8 — Earnings Calendar → Event Lab (build + verification record)

**Why (user decision 2026-10-30, nav follow-up):** the calendar is the upcoming prints; Event Lab's Earnings family is what
happened after past prints — one subject, and Event Lab is already a family shell.

**Built 2026-10-30. SHIPPED 95954bd (deploy run 41058820963), prod-verified the same day.** `pages/eventlab/EventLab.tsx`: family `calendar` ("Earnings Calendar", fifth tab after
Earnings) lazily mounting `pages/EarningsCalendar.tsx` **unchanged** (month grid, prev / next, the six-level classification
+ country / exchange filters, find-a-company with suggestions and the next-print readout, workspace key `earnings-calendar`,
`earncal-*` testids — nothing ported). `App.tsx`: `/earnings-calendar` → `<EventLab initialFamily="calendar" />`; the top-level
"Earnings Cal" entry is gone; palette alias "Earnings Calendar (Event Lab tab)"; `NAV_ALIASES` gains `/event-lab` →
`/earnings-calendar`, `/performance`, `/price-action`, `/sigma-move`, `/earnings-reaction` (those four Event Lab aliases
never lit the nav before either). Alias semantics are the shell's: the family re-pins when the route prop changes
(`/sigma-move` → `/earnings-calendar`), not on a same-route re-entry.

`tsc` + `vite build` clean. **Verified locally** (`verify-x8.mjs`, **12/12**, zero page / console errors): five families
Performance · Event Study · Sigma · Earnings · Earnings Calendar; `/earnings-calendar` → the calendar family with the month
grid (October 2026 → November 2026 → back), 8 classification / geo filters, find "PLD" → suggestion → Enter → "PLD:
2027-01-20 (pre-market) — in 82d"; the Earnings (reaction) family still mounts; `/sigma-move` → Sigma and then
`/earnings-calendar` → calendar on the same instance; top nav has no Earnings Cal entry and Event Lab lights up on the
alias. Regression: `verify-x7.mjs` 13/13.

**Prod (95954bd):** `verify-x8.mjs` read-only against `https://45.63.20.126` (`PROD=1`, stores blocked, non-GET `/api`
calls aborted except the read-only POSTs — now also `quotes/live`, which the Sigma family uses) — **12/12**, zero page /
console errors, no write attempted; PLD's next print 2027-01-20 (pre-market) matches local. Regression on prod:
`verify-x7.mjs` **13/13**.

**Nav end state after X8:** Charts · Walls · Universe · Cross-Section · Pairs · Macro · Valuation · Event Lab · Sentiment ·
Research · Setups · Data — twelve entries, down from sixteen at the start of the day. Still on the table (user call):
Yield Corr → Macro Sensitivity; a menu home for Liquidity Capacity.

## 19. X9 — Yield Corr → Macro Sensitivity (build + verification record)

**Why (user decision 2026-10-30, nav follow-up):** both pages ask "how do names relate to macro series". Sensitivity ranks
every name by β to any FRED series or ticker; Yield Corr is the same question restricted to Treasury yields, with the
sixteen views of the former standalone app served by `/api/yc/*`.

**Built 2026-10-30. SHIPPED fe60c45 (deploy run 41061943731), prod-verified the same day.** `pages/SensitivityHub.tsx` (new, ~80 lines) is the family shell: tabs **Sensitivity ·
Yield Corr** (`sens-family-*`) mounting `pages/MacroSensitivity.tsx` and `pages/YieldCorrelation.tsx` **unchanged** (nothing
ported: factor / market-control / rolling / regime / lag / CSV / alert `macro-sensitivity` on one side; KPIs, ticker
picker, window, freshness badge and all 15 view tabs — Price Overlay … Spread TA — on the other; both workspace keys and
every testid as before). Workspace key `sensitivity-hub` = `{family}`; alias visits pinned. Routes: `/macro-sensitivity` →
hub (restored family), `/yield-correlation` → Yield Corr; the Macro dropdown's "Yield Corr" entry is gone; palette alias
"Yield Corr (Sensitivity tab)"; `NAV_ALIASES` lights Macro › Sensitivity on the alias. The Research registry entry
`macrosens` still mounts the Macro Sensitivity page directly (unchanged).

`tsc` + `vite build` clean. **Verified locally** (`verify-x9.mjs`, **12/12**, zero page / console errors): families
Sensitivity · Yield Corr; Sensitivity default with its page controls; Yield Corr family shows the native page (KPIs, ticker,
window, freshness), all 15 view tabs, Price Overlay and Rolling Corr draw (Recharts SVG), Sector Map switches;
`/yield-correlation` → Yield Corr; `/macro-sensitivity` afterwards keeps the family; switching back mounts Sensitivity;
Macro dropdown = Dashboard · Rates Forward · Sensitivity · Regime and lights up on `/yield-correlation`. Regression:
`verify-x8.mjs` 12/12.

**Prod (fe60c45):** `verify-x9.mjs` read-only against `https://45.63.20.126` (`PROD=1`, stores blocked, `/api/yc/refresh`
blocked, non-GET `/api` calls aborted except the read-only POSTs) — **12/12**, zero page / console errors, no write
attempted. Regression on prod: `verify-x8.mjs` **12/12**.

**Nav end state after X9:** Charts · Walls · Universe (Workbook · Global · Baskets) · Cross-Section (Ranking · Weekly
Ranks · XY Scatter · Correlation · Heatmap · PCA) · Pairs (Compare · Pair Rank [Ratios inside]) · Macro (Dashboard ·
Rates Forward · Sensitivity [Yield Corr inside] · Regime) · Valuation (Workbench · Re-Rate + Residence · Screener) ·
Event Lab (+ Earnings Calendar) · Sentiment · Research · Setups · Data. Every retired route is an alias that lights its
entry. Left from the nav review (user call): a menu home for Liquidity Capacity (palette-only today).

## 20. C1–C4 — the four code-level consolidations (build + verification record)

**Why (user decision 2026-10-30, after the nav review):** the remaining duplication was in shared code, not in the menu.
Four items, each a behaviour-preserving refactor with no UI loss.

**Built 2026-10-30. SHIPPED 1e0e4c8 (deploy run 41072520718), prod-verified the same day.**

| # | What | Before | After |
|---|---|---|---|
| C1 | One single-ticker picker | four kinds of control: `UnifiedTickerPicker` (21 pages), `TickerSearchSelect` (Attribution lens + Compare: pairs / basket legs), native `<select>`s on Premium ÷ Discount (target + vs-ticker), Z Optimizer and RSI Regime | the three native selects are `UnifiedTickerPicker` (search by ticker / name, classification chips, keyboard); testids kept (`select-target`, `select-peer-ticker`, `optimizer-ticker`; RSI Regime's untagged select is now `rsi-ticker`). New prop `allowYahoo` (default true): `false` on P/D, whose data is workbook-only — no "use as Yahoo symbol" row / badge, Enter takes the exact or first match, an unknown symbol reverts to the current pick. `TickerSearchSelect` stays as the pair / basket-capable picker (a different value contract — "A/B", `BASKET:<id>`); two pickers now, down from four |
| C2 | One classification level list | seven files spelled their own level arrays | `lib/classTaxonomy.ts` exports `PEER_GROUP_KEYS` / `PeerGroupKey` / `isPeerGroupKey` (the Peers / Group / Cohort list: subindustry · industry · industryGroup · sector) next to the existing `ALL_CLASS_KEYS`; Attribution Screener tab, Macro Sensitivity, Universal Hit-Rate (+ `lib/universalSweep` type), Similar Setups and Universe read them. Option order and values unchanged |
| C3 | One basket aggregation | `lib/attribution.ts` carried its own per-date weighted-average loop next to `lib/basketMetricSeries.basketWeightedMetricSeries` | `basketMetricSeries.weightedMemberAverage(tickers, legs, weightAt)` is the one aggregation (Σ w·v / Σ w, renormalized over the members present, kept where ≥ half the members-with-data print); basket fundamentals pass a schedule-walking `weightAt` (same per-member cursor as before), attribution passes its static weights (one set, equal-weight fallback) and keeps its own fetch + roll-adjust transform. **Numbers identical:** dev-import fingerprint before / after on Healthcare REITS (9, fmp_cap_daily) — attribution basket leg basis FFO, 4,233 dates, close Σ 293,270.875386306, est Σ 32,050.9437705036, mult Σ 43,801.5914670783; P/FFO FY2 first 14.312296204861347 / last 25.10991060520882 / Σ 69,508.227301935; FY2 FFO Growth Σ 27,889.6394073924 — byte-for-byte equal |
| C4 | Screener-audit leftovers (E3, D1) | `lib/pairSignalAnalyzer.ts` kept a dead `analyzeTicker` copy (the live one is `lib/scannerEngine.analyzeTicker`), a null-returning async `analyzeSingleTicker` stub and an overloaded `analyzePairSignals` whose async branch returned null; the server still served `/api/ma-optimizer-presets` (GET / POST / DELETE / POST-delete) with its SQLite table and storage methods, and no client called it | the dead copy, the stub and the async overload are gone — `analyzePairSignals(pricesA, pricesB, a, b)` is one plain function over `analyzePairRaw` (Scanner, Pairs and the scanner engine call exactly that); the four routes, the three storage methods, the interface entries and the table creation are removed (an existing table on prod is left alone). `DELETE /api/screener-presets/:id` and `POST /api/cohort-backtest` were listed with D1 but are left: Ranking calls cohort-backtest and the presets routes are a family |

`tsc` clean, `vite build` + server `npm run build` clean. **Verified locally** (`verify-code4.mjs`, **13/13**, zero page / console
errors): Z Optimizer picker selects PLD, RSI Regime picker selects SPG; P/D target rejects an unknown symbol (no Yahoo row,
keeps O) and selects AMT by typing, vs-ticker picker selects CCI and the status line reads AMT vs CCI; Universal cohort options
and Attribution Screener peer-group options unchanged (Macro Sensitivity's select only renders with results — covered by
`verify-x9.mjs`); Universe columns, Similar Setups, Scanner and the Pairs stats strip (pair-signal analysis) render.
Regressions: `verify-x3.mjs` 37/37 (its vs-ticker step now types into the picker), `verify-x4.mjs` 25/25, `verify-x5.mjs`
15/15, `verify-x7.mjs` 13/13, `verify-x9.mjs` 12/12.

**Prod (1e0e4c8):** the full deploy (server + client) succeeded; `/api/source-health` 200 and the removed
`/api/ma-optimizer-presets` answers 404. `verify-code4.mjs` read-only against `https://45.63.20.126` (`PROD=1`, stores
blocked, non-GET `/api` calls aborted except the read-only POSTs) — **13/13**, zero page / console errors, no write
attempted. Regressions on prod: `verify-x3.mjs` **37/37**, `verify-x4.mjs` **25/25**, `verify-x5.mjs` **13/13**,
`verify-x7.mjs` **13/13**, `verify-x9.mjs` **12/12**.

## 21. X10 — Pair Screener → Stock Screener "Cointegration" mode, and ONE moving-average engine

**Why (user decisions 2026-10-30):** the last two items from the post-nav assessment.

**Pair Screener fold — what the inventory showed.** The Pair Screener is *not* a subset of the Stock Screener's pairs
mode: it runs its own client-side cointegration engine (Engle-Granger ADF p-value on OLS residuals or the raw log-ratio,
half-life bounds, |z|, a stability check over a verify window, a walk-forward win-rate backtest with rolling / in-sample
β, an as-of date, universe or pair-combo scope, workbook or global source). The server-side pairs mode has none of that
(it has min-corr, max half-life, rel-multiple z band and MA state instead). So the fold is a *hosting* move, like Ratios
into Pair Rank — the body is kept whole, not re-implemented.

**Built 2026-10-30. SHIPPED ace6f55 + 5d6ff98 (deploy run 41081625722), prod-verified the same day.** `pages/PairsScreener.tsx`
→ `components/screener/PairsCointegrationScreener.tsx` (git rename, body verbatim; title "Pairs Cointegration Screener", templates `reit-viz:pair-screener:presets`, alert
`pair-screener`, workspace key `pair-screener` with its results slot, every `screener-*` testid, Open-in-Pairs — all as
before). `pages/Screener.tsx` gains a fourth mode **Cointegration** (`btn-mode-coint`, body `screener-coint`), an
`initialMode` prop (alias entrance, declared after the workspace restore), and hides its own as-of, basket scope, universe
toggle and run buttons in that mode so nothing is duplicated (the cointegration body carries its own). Routes:
`/pair-screener` → `<Screener initialMode="coint" />`; `/screener` → the same page (children-form route now that it takes a
prop). Research registry: the `pair` entry is gone and `RESEARCH_KEY_ALIASES` maps `pair` → `stock`, so saved hub
selections resolve; the hub lists one Stock Screener entry. Palette alias "Pair Screener (Stock Screener mode)".

**MA engines merged.** `lib/maSweep.ts` (MA Cross / DualMA sweeps, worker, Dashboard) carried its own SMA / EMA / HMA / WMA /
KAMA / FRAMA / T3 / ALMA / LSMA / SLSMA next to `lib/maEngine.ts` (charts, indicators, Find Best MA). The golden test
`scripts/test-ma-engines.ts` (run with `npx tsx`) proved them identical **before** the merge — 1,441 / 1,441 comparisons
bit-for-bit across all 12 types × 12 periods × 6 option sets on a 900-bar walk, a flat stretch and a 25-bar series (the one
difference was the *order* of the type list — HMA before WMA in the sweep's dropdown — which is UI order, kept). maSweep's
functions are now re-exports of maEngine's; `computeMA(prices, period, type, opts)` delegates to `computeMaByType` (unknown
types still fall through to FRAMA). 263 lines of duplicate math gone; the test stays as the regression guard. Note:
`lib/comboSweep.ts` has a further private SMA (one function) — out of scope here.

`tsc` + `vite build` clean. **Verified locally** (`verify-x10.mjs`, **14/14**, zero page / console errors): Stock Screener
modes Single · Pairs · Pair Combo · Cointegration, Single default with its own controls; `/pair-screener` → Cointegration;
the body's model / scope / stable-only / backtest residual mode + window / templates / Alert me / CSV; exactly one as-of and
one basket-scope control in that mode and no host run buttons; a run on the Healthcare REITS basket scans all 36 = C(9,2)
pairs (the default composite filters pass none on that basket; loosened, 36 rows), results survive a Single ↔ Cointegration
round trip, a row's Open-in-Pairs lands on Pairs › Compare; Research hub shows Stock Screener and no Pair Screener entry;
MA Cross lists all 12 MA types and DualMA loads. Regressions: `verify-x6.mjs` 22/22, `verify-x4.mjs` 25/25,
`scripts/test-ma-engines.ts` 1,441/1,441.

**Prod (5d6ff98):** the first push (ace6f55) carried only the git rename — the `git add` list named the old page path, git
rejected the whole add (stderr was suppressed) and App.tsx on HEAD still imported the moved page, so deploy run 41081336064
failed at the client build while prod kept serving the previous build. 5d6ff98 carries the real edits; its deploy
succeeded. `verify-x10.mjs` read-only against `https://45.63.20.126` (`PROD=1`, stores blocked, non-GET `/api` calls
aborted except the read-only POSTs) — **14/14**, zero page / console errors, no write attempted (36 = C(9,2) pairs scanned
on the Healthcare basket). Regressions on prod: `verify-x6.mjs` **22/22**, `verify-x4.mjs` **25/25**.

**Status after X10:** every item from the 2026-10-30 assessment is built except the optimizer-family shell, which was
recommended against. Nav: 12 entries; Research hub: 27 entries.
