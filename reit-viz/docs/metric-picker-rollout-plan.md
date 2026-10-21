# Metric Picker Rollout Plan

**Goal:** every place in the app where the user chooses a *metric* opens the same searchable picker the Charts tab's Pick Series list got in `2d45735`: a popover with a search box, an **All | Market | Fundamentals (| Other)** family scope above it, and the same category grouping (Price, Valuation, Yields, Estimates …, then the parsed-fundamental `TICKER › Category › Sub` groups). Today only the Charts sidebar has the family tabs, and 46 of the 52 picker sites are plain dropdowns with no search at all — e.g. Pairs → Metric A is one unbroken list of several hundred rows.

**Date:** 2026-10-20 · **Status:** ✅ COMPLETE 2026-10-21 (all 4 phases) — every site in the inventory below mounts the shared picker directly (the Charts Pick Series list and the Data Explorer Columns picker mount the shared family tabs). Commits: `d4c8c0b` (Phase 0+1), `e445a5e` (Phase 2+3), `2652b46` + the Phase 4 commit (cleanup). Prod-verified read-only after each push (`verify-metric-pickers.mjs --app`): all 32 sites pass. `verify-fundamentals-ui.mjs` 89/89 throughout.
>
> **Phase 4 outcome:** no local `MetricPicker` / `MetricSelect` wrapper remains (Pairs, Screener, Correlation, CorrelationPickerPanel, Scatter, Walls, Sidebar, DefaultEpsPanel all call `components/MetricPicker` directly; per-page trigger classes are constants). Picker-only curated lists deleted: Pairs, Ranking, Screener engine (`METRIC_OPTIONS` / `ALL_METRICS`), Scatter, Valuation, FactorBacktest, BasketMetricInspector, CorrelationPickerPanel, PairRatios (kept only as `METRIC_LABELS`), Correlation (`STOCK_METRICS_BASE`), Distributions — all folded into `lib/metricUniverse.ts`; the Charts Pick Series list now uses the same universe. Lists that stay are engine inputs or pinned "Common" groups: Signal Engine probe candidates, Z-Score / Pair Optimizer multiples, PCA fundamentals, Pair Rank basis, Premium/Discount + PD Screener + P/D subplots curated entries, Screener RV commons, Momentum / Ranking revision defaults.

> **Implementation notes (what differs from the plan below):**
> - `MetricPicker` also grew `triggerStyle`, `renderTrigger` (Charts pane icon buttons), `frontCategories` (Re-rate: Default / Valuation / Yields first), `extraMetrics` (plotted / probed names unioned into the universe), and `frontGroups` metrics are de-duplicated from the category list and availability-filtered like everything else.
> - Category-subset pickers (Screener RV, Premium/Discount ×2, PD Screener ×2, P/D subplots ×2, Momentum / Ranking revisions, Pair Rank basis, Evaluator "Add fundamental") keep their subset; the family tabs auto-hide when only one family is present, so they gain search + grouping but no tabs.
> - Z-Score / Pair Optimizer open to the whole universe with their curated multiples pinned under "Common"; PCA keeps its curated list (gains a multi-select picker beside the chips); Pair Rank basis stays at its 5 options (search only).
> - Screener's seven `select-metric` ids: the first condition's left metric keeps `select-metric`; `select-metric-2`, `select-metric-right`, `select-metric-pair-a/b`, `select-metric-relmult` are new.
> - New ids where a picker had none: `fb-metric-x/y`, `pds-val-metric`, `pds-growth-metric`, `pd-val-metric`, `pd-growth-metric`, `corrpick-metric-a/b`, `mom-eval-rev-metric`, `mom-rev-metric`, `pair-opt-metric`, `pca-metrics`, `basket-inspect-<id>`.
> - `DefaultEpsPanel`'s inline `SlotEditor` / `MetricSelect` components were hoisted to module level (an inline component remounted — and closed the open picker — whenever the panel re-rendered).
> - Suite extras: `--app=<url>` read-only prod mode (non-GET `/api` requests aborted at the network level, probe row taken from the live catalog), `--ids=a,b`, prefix-resolved triggers (`metric-swap-*`, `colorby-pane-*`, `wall-metric-*`).

**Reference implementation:** `components/Sidebar.tsx:1288–1430` (Pick Series) + `lib/metricCategories.ts` (`groupMetricsByCategory`, `categoryFamily`, `METRIC_FAMILIES`). Verify section B4 in `verify-fundamentals-ui.mjs` covers it.

---

## 1. Current landscape (code audit, 2026-10-20)

52 metric-picker sites across 30 files. Only 6 are searchable; only 1 (the Sidebar) has family tabs.

| Widget today | Sites | Where |
|---|---|---|
| shadcn `Select`, grouped by category, **no search** | 24 | Pairs A/B (+ extra OLS rows), PairRatios, Valuation, Screener (7 sites), Ranking ×2, Scatter ×4, Heatmap, FactorBacktest ×2, BasketMetricInspector, CorrelationPickerPanel A/B, DefaultEpsPanel ×2, Sidebar Pairs & Formula A/B, PD Screener ×2 |
| native `<select>` (optgroup or flat), **no search** | 16 | Distributions, PremiumDiscount ×2, ChartsPdSubplots ×2, SignalEngineAnalyzer, EvaluatorPanel, IndicatorsPanel Autocorr, FindBestMA, Momentum ×2, ZScoreOptimizer, PairOptimizer, Walls ×3, WallPage, RelativeStrength, DataExplorer require-col, PairRank basis |
| cmdk `Command` popover, searchable, **no family tabs** | 5 | Charts Compare metric, ChartArea metric-swap, ChartArea color-by, Correlation `MetricSelect` (Series A/B, Matrix add, universe metric) |
| custom popover list, searchable, **no family tabs** | 2 | `RerateMetricPicker` (multi), DataExplorer Columns (multi) |
| chip toggles | 1 | PCA fundamentals metrics |
| inline list with search + family tabs (reference) | 1 | Sidebar Pick Series |

Other facts that shape the design:

- **No shared "all metrics" helper exists.** Every picker builds its own union of `t.metrics` over `getTickers()` plus `DERIVED_METRICS` plus a page-local curated list — ten different curated lists (`METRIC_OPTIONS` ×3, `METRIC_GROUPS_BASE` ×3, `METRIC_OPTIONS_BASE` ×3, `STOCK_METRICS_BASE`, `ALL_METRICS_BASE`, …). Five pickers forget `DERIVED_METRICS` entirely (Walls, WallPage, Heatmap, RelativeStrength, DefaultEpsPanel).
- **Per-name coverage** (`lib/useMetricCoverage.ts` + `filterGroupsByCoverage`) is applied by Pairs, Correlation, CorrelationPickerPanel, Charts Compare and SignalEngineAnalyzer; the Sidebar uses `getSeriesCoverage` directly. Everything else offers metrics the chosen name may not have.
- **Four different local components are all named `MetricPicker` / `MetricSelect`** (Pairs `:4917`, Scatter `:2622`, Screener `:271`, Correlation `:2816`, CorrelationPickerPanel `:374`, Walls `:129`, Sidebar `:2672`, DefaultEpsPanel `:64`). None are shared.
- **Screener reuses one hard-coded `data-testid="select-metric"`** on all 7 instances.
- **Only `verify-fundamentals-ui.mjs`** drives metric pickers by test id, so the test-update burden is small — but it must be kept green at every phase.
- Sidebar legacy Formula A/B selects (`Sidebar.tsx:1964/2054`) are dead code under `{false && …}`.

### Full site inventory

IDs are referenced by the phases below. "cov" = already coverage-filtered per name.

| ID | File:line | Surface | Mode | Notes |
|---|---|---|---|---|
| A1 | `components/Sidebar.tsx:1288` | Charts · Pick Series | add | **reference** — already done |
| A2–A3 | `Sidebar.tsx:2730 / 2778` | Charts · Pairs & Formula leg A/B metric | single | `pf-metric-a/b` |
| A4 | `Sidebar.tsx:1964 / 2054` | legacy formula A/B | — | dead code → delete |
| A5 | `components/ChartArea.tsx:3334` | Charts · pane metric swap | single | cmdk, no tabs, no cov |
| A6 | `ChartArea.tsx:3369` | Charts · pane color-by | single + clear | cmdk, no tabs |
| A7 | `components/ChartsComparePanel.tsx:362` | Charts · Compare metric | single | cmdk, cov(any), no tabs — `compare-metric` |
| A8 | `components/BasketMetricInspector.tsx:541` | Basket metric math (modal) | single | harmonic/sum badges per item — `basket-math-metric` |
| A9–A10 | `components/CorrelationPickerPanel.tsx:204 / 220` | Charts · Correlation picker A/B | single | front group "Attribution (computed)", cov |
| A11–A12 | `components/ChartsPdSubplots.tsx:933 / 947` | Charts · P/D subplots Val / Growth | single | native; category subsets (Valuation+Yields / Growth) |
| A13–A14 | `components/DefaultEpsPanel.tsx:139 / 170` | Universe · Default EPS rules + fallback | single | one per rule row |
| A15 | `components/EvaluatorPanel.tsx:2064` | Hit Conditions · Add fundamental | add | parsed fundamentals of ONE ticker only |
| A16 | `components/SignalEngineAnalyzer.tsx:1570` | Charts · Signal Engine workbook metric | single + none | Valuation/Yields/fundamentals subset, cov |
| A17 | `components/IndicatorsPanel.tsx:1012` | Indicators · Autocorr best lag series | single | flat per-ticker raw list |
| A18 | `components/FindBestMAPanel.tsx:158` | Indicators · Find Best MA metric | single | value `close` or `wb:<metric>` |
| A19 | `components/RerateMetricPicker.tsx:89` | /val-rerate, /val-residence | multi | searchable popover, labels ≠ keys, Default/Valuation/Yields first |
| A20–A23 | `pages/Correlation.tsx:3096 / 4071 / 4344 / 4524` | /correlation Series A/B, Matrix add, universe metric | single / add | cmdk via local `MetricSelect`, cov |
| A24–A26 | `pages/Pairs.tsx:4002 / 4005 / 4156 / 4165` | **/pairs Metric A / B + extra OLS rows** | single | shadcn, cov — `pairs-metric-a/b` |
| A27–A29, A32–A33 | `pages/Screener.tsx:506 / 522 / 608 / 2239 / 2243 / 2359` | /screener condition rows, pairs mode A/B, Rel Multiple | single | all `select-metric` |
| A30–A31 | `Screener.tsx:1701 / 1721` | /screener Relative Value val / growth | single | hard-coded 10 / 7 items |
| A34 | `pages/DataExplorer.tsx:1446` | /data Columns | multi | searchable, per-ticker, no tabs |
| A36 | `DataExplorer.tsx:1740` | /data require-col | single | flat visible columns |
| A37 | `pages/Distributions.tsx:1361` | **/distributions metric (cross-sectional peer view + per-name)** | single | native optgroup — `dist-metric` |
| A38 | `pages/FactorBacktest.tsx:773 / 787` | /factor-backtest Y multiple / X growth | single | |
| A39 | `pages/Heatmap.tsx:868` | /heatmap Add column | add | no DERIVED |
| A40 | `pages/MomentumOptimizer.tsx:1221 / 1433` | /momentum revision metric (Evaluate + Optimizer) | single | Estimates subset |
| A41 | `pages/PairRatios.tsx:1161` | **/pair-ratios Ratio Metric** | single | labels via `METRIC_LABELS` — `ratio-metric` |
| A42 | `pages/PremiumDiscount.tsx:2281 / 2289` | /premium-discount Valuation / Growth | single | hard-coded lists — `select-val-metric`, `select-growth-metric` |
| A43 | `pages/PremiumDiscountScreener.tsx:378 / 385` | PD Screener Valuation / Growth | single | hard-coded lists |
| A44 | `pages/Ranking.tsx:1517` | /ranking Add metric | add | `add-metric-select` + `add-metric-btn` |
| A45 | `Ranking.tsx:1663` | /ranking revision metric | single | Estimates subset — `rev-metric-select` |
| A46a | `pages/RelativeStrength.tsx:1184` | /relative-strength Add metric | add | native, no DERIVED — `rse-add-metric` |
| A46b | `pages/Scatter.tsx:1994 / 1996 / 1998 / 2035` | /scatter X / Y / Size / Color | single (+none for Size) | `scatter-x/y/z/color-metric` |
| A46c | `pages/Valuation.tsx:621` | **/valuation Metric** | single | `val-metric-select` |
| A46d | `pages/WallPage.tsx:980`, `pages/Walls.tsx:211 / 410 / 451` | wall tile metric, override, card tile, sort-by | single (+empty) | native; unknown-value guard; no DERIVED |
| A47 | `pages/ZScoreOptimizer.tsx:1307` | /z-optimizer metric | single | hard-coded + Default pseudos — `optimizer-metric` |
| A48 | `pages/PairOptimizer.tsx:492` | /pair-optimizer metric | single | hard-coded + Default pseudos |
| A49 | `pages/PCA.tsx:1058` | /pca fundamentals metrics | multi | chip toggles over curated list |
| A50 | `pages/PairRank.tsx:658` | /pair-rank basis | single | 5 hard-coded — `prk-basis` |

**Out of scope (borderline, not metric pickers):** `InputSeriesPicker` (OHLCV source only — no metrics are ever listed today; adding workbook metrics there is a separate feature), attribution basis-family selects (FFO/EPRA/EPS), Charts Preset Views, QuickAnalyze series A/B (already-plotted series), WallScan series, `TransformPicker`.

---

## 2. Design

### 2.1 One shared component: `components/MetricPicker.tsx`

Popover trigger → panel: **family tabs → search → grouped list**. Built on shadcn `Popover` + cmdk `Command` (keyboard nav, `role=option` items) with `shouldFilter={false}` so *our* search drives both the list and the tab counts, exactly like the Sidebar (search runs across every family; a Market-scoped query that only hits fundamentals shows the "no market series match — show all" hint).

```ts
type MetricPickerProps = {
  // list
  metrics?: string[];                       // flat → grouped internally via groupMetricsByCategory
  groups?: { category: string; metrics: string[] }[]; // or pre-grouped (callers with custom front groups)
  frontGroups?: { category: string; metrics: string[] }[]; // e.g. "Attribution (computed)", kept ahead of tabs/categories
  include?: (m: string, category: string) => boolean;  // page subsets (Estimates only, Valuation+Yields, fundamentals only)
  symbols?: (string | null)[]; coverageMode?: "all" | "any"; // apply useMetricCoverage internally
  labelOf?: (m: string) => string;          // PairRatios METRIC_LABELS, Rerate labels
  renderItem?: (m: string) => ReactNode;    // BasketMetricInspector badges
  // selection
  mode: "single" | "multi" | "add";
  value?: string | null; onChange?: (m: string) => void;          // single
  selected?: string[]; onChangeMany?: (ms: string[]) => void;      // multi (checkbox rows, stays open)
  onAdd?: (m: string) => void; exclude?: string[];                 // add (closes on pick)
  allowEmpty?: string | false;              // "— none —", "= tile (close)", "None (uniform)"
  // chrome
  testId: string; placeholder?; disabled?; triggerClassName?; panelWidth?; align?;
  families?: boolean;                        // default true; off for tiny curated lists (PairRank basis)
};
```

Also exported for inline hosts: **`MetricPickerPanel`** (the panel without the popover — the Sidebar can mount it later; WallPage's floating tile menu uses it directly).

Behaviour (parity with the Sidebar):
- Tabs hidden when only one family is present (judged on the unsearched list) — a picker that only offers Estimates shows no tabs.
- Collapsible category headers with counts (persisted, shared key `reit-viz.metricPicker.collapsedCats.v1`); search expands everything.
- Current value always shown even if coverage would drop it (`filterGroupsByCoverage(keep)` rule).
- Parsed fundamentals get the ƒ transform trailer only where the host supports transform series (Charts); elsewhere "Show transforms" (global toggle) simply adds the variants to the list as today.
- Trigger: `role=combobox`, truncated label, chevron; tiny variants for toolbars (`h-6 text-[11px]`).
- Test ids: trigger = the **existing** test id (unchanged so `verify-fundamentals-ui.mjs` keeps finding it); inside the panel `${testId}-search`, `${testId}-family-${key}`, `${testId}-cat-${category}`, `${testId}-opt-${metric}`. Screener's seven duplicate `select-metric` ids become `select-metric-${slot}` (`m1`, `m2`, `right`, `pair-a`, `pair-b`, `relmult`) with the first condition row keeping bare `select-metric` for backward compatibility.

### 2.2 Shared family scope: `lib/useMetricFamilyScope.ts` + `components/MetricFamilyTabs.tsx`

Extracted from `Sidebar.tsx:610–647` (state, localStorage, counts, hidden-tab rule, empty hint). **One global persisted scope** (`reit-viz.metricFamily.v1`, migrating the Sidebar's `reit-viz.sidebarMetricFamily.v1`): choose Fundamentals once and every picker opens there. A picker whose list has nothing in that family falls back to All visually and shows the hint. The Sidebar adopts the hook and tab component (de-dup) and keeps its own list rendering.

### 2.3 Shared metric universe: `lib/metricUniverse.ts`

`useMetricUniverse()` → `DERIVED_METRICS` ∪ **one merged curated base list** (the union of the ten page-local lists; unavailable entries are already hidden by `isMetricUnavailable`) ∪ every loaded ticker's `metrics`, memoised on the tickers cache / catalog version. Every picker that today unions its own list switches to this so all pickers offer the *same* universe; page subsets are expressed with `include` (category predicate) rather than separate lists. Keeps `getWorkbookMetrics()` for FactorBacktest's `{key,label,isPercent}` needs.

### 2.4 What is deliberately NOT changed

- Which metric a page accepts (subsets stay subsets: Momentum/Ranking revisions = Estimates; SignalEngine = Valuation/Yields/fundamentals; EvaluatorPanel = one ticker's parsed fundamentals; P/D val/growth = Valuation+Yields / Growth).
- Value shapes (`wb:<metric>` in FindBestMA, `{metrics:[m]}` tile overrides, `RerateMetric.key`).
- Coverage semantics (same `useMetricCoverage` modes as today; pickers that had no coverage filter gain none unless noted).

---

## 3. Phases

Each phase ends with: `tsc` clean (run from `reit-viz/`), `verify-fundamentals-ui.mjs` green, the new `verify-metric-pickers.mjs` green for the sites touched, commit, push (auto-deploys), **prod functional spot-check** of the touched pages.

### Phase 0 — Foundation (no visible change except Charts de-dup)
1. `lib/metricUniverse.ts` (`useMetricUniverse`, `MERGED_BASE_METRICS`).
2. `lib/useMetricFamilyScope.ts` + `components/MetricFamilyTabs.tsx` extracted from the Sidebar; Sidebar switched to them (key migration). Verify B4 still 10/10.
3. `components/MetricPicker.tsx` + `MetricPickerPanel` (single / multi / add, coverage, labels, renderItem, allowEmpty, collapsible cats).
4. `verify-metric-pickers.mjs`: a generic drive — for each `{route, setup?, testId, expectFamilies, sampleMarket, sampleFundamental}` row: open trigger, assert tabs + counts > 0, type a query, assert the match is visible and tab counts shrink, switch to Fundamentals, pick a parsed-fundamental series, assert the trigger label and the page state (URL/workspace or a visible result) changed; Escape closes. Rows are added phase by phase.
5. Delete dead Sidebar formula selects (A4).

### Phase 1 — The pages the user named
| Site | Change |
|---|---|
| A24–A26 Pairs Metric A/B + extra OLS rows | replace local `MetricPicker` with shared (`symbols=[tickerA]` / `[tickerB]`, cov "all"); rows keep `pairs-extra-olsz-<u>-a/b` |
| A2–A3 Sidebar Pairs & Formula leg metrics | shared, single, universe list |
| A7 Charts Compare metric | shared (gains tabs); cov "any" |
| A41 PairRatios Ratio Metric | shared, `labelOf=METRIC_LABELS` |
| A37 Distributions metric (cross-sectional peer view + per-name view) | shared, replaces native optgroup select |
| A46c Valuation Metric | shared |
| A20–A23 Correlation Series A/B, Matrix add, universe metric | Correlation's local cmdk `MetricSelect` → shared (gains tabs); A22 in `add` mode; keep `corr-series-a/b-metric`, `matrix-add-series-metric`, `uni-corr-metric` |

### Phase 2 — Screening / ranking / cross-section pages
| Site | Change |
|---|---|
| A27–A29, A32–A33 Screener condition + pairs + Rel Multiple | shared; per-slot test ids (first row keeps `select-metric`) |
| A30–A31 Screener RV val / growth | shared with `include` = Valuation+Yields / Growth categories; the previous hard-coded 10 / 7 listed first via `frontGroups` ("Common") |
| A44 Ranking Add metric | shared `add` mode (`exclude=selected`); drop the separate Plus button or keep it as the trigger |
| A45 Ranking revision metric | shared, `include` = Default(non-growth) + Estimates (FY1/FY2); tabs auto-hide |
| A46b Scatter X / Y / Size / Color | shared ×4 (`allowEmpty="None (uniform)"` for Size) |
| A39 Heatmap Add column | shared `add`, now includes DERIVED |
| A38 FactorBacktest Y / X | shared, `include` Valuation(+Bloomberg adj.) / Growth |
| A46a RelativeStrength Add metric | shared `add`, now includes DERIVED |
| A42 PremiumDiscount val / growth, A43 PD Screener val / growth | shared with `include` category subsets; previous curated lists as "Common" front group; growth keeps Default pseudos |
| A8 BasketMetricInspector | shared with `renderItem` badges (inside Dialog — Popover z-index check) |
| A9–A10 CorrelationPickerPanel A/B | shared with `frontGroups=[Attribution (computed)]`, cov |
| A13–A14 DefaultEpsPanel | shared single per rule row |

### Phase 3 — Charts internals, optimizers, walls, data
| Site | Change |
|---|---|
| A5–A6 ChartArea metric swap / color-by | shared (gains tabs; color-by `allowEmpty="Clear color-by"`); add `symbols=[pane ticker]` cov for swap |
| A11–A12 ChartsPdSubplots Val / Growth | shared, `include` subsets |
| A16 SignalEngineAnalyzer workbook metric | shared, `include` Valuation/Yields/fundamentals, cov, `allowEmpty="— none —"`; move the per-render grouping into a memo |
| A15 EvaluatorPanel Add fundamental | shared `add`, `include=fundamentalInfo` on the one ticker's metrics (tabs hide: single family) |
| A17 Autocorr series, A18 Find Best MA metric | shared; lists = `close` + that ticker's metrics (grouped now); FindBestMA maps `wb:` prefix at the boundary |
| A40 Momentum revision metric ×2, A47 ZScore, A48 PairOptimizer | shared; `include` Estimates / curated-first front group; Default pseudos stay first |
| A49 PCA metrics | shared `multi` for selection, existing chips stay as the display/remove row |
| A50 PairRank basis | shared, `families=false` (5 curated options + Valuation multiples the universe backs, curated first) — if the rank engine only supports the 5, keep the list at 5 and just gain search |
| A46d Walls ×3 + WallPage tile picker | shared (WallPage mounts `MetricPickerPanel` inside its floating menu); `allowEmpty` for override / sort-by; unknown current value still shown (amber) |
| A34 DataExplorer Columns | add `MetricFamilyTabs` to the existing multi list (it is per-ticker and renders raw-data keys — reuse the panel in `multi` mode) |
| A36 DataExplorer require-col | shared single over visible columns, `families=false` |
| A19 RerateMetricPicker | re-implement on `MetricPicker` `multi` (keeps labels, Default/Valuation/Yields front via category order override, `rerate-*` ids) |

### Phase 4 — Cleanup + docs
- Delete the eight local `MetricPicker`/`MetricSelect` components and the ten curated lists that became `MERGED_BASE_METRICS`.
- Memory/doc update: `docs/metric-picker-rollout-plan.md` status, CLAUDE-style note "new metric picker → use `components/MetricPicker`".
- Final full-app pass: `verify-metric-pickers.mjs` all rows on 5210, then against prod (read-only rows only; the suites must not use `?kiosk=1` on research pages and must snapshot/diff the `__autosave__` workspace row afterwards — see research-debug memory).

---

## 4. Risks / gotchas

- **cmdk inside shadcn `Dialog`** (BasketMetricInspector, wall tile menu): Popover portal z-index vs Dialog overlay — test early in Phase 0 with a dialog host.
- **List size:** All-scope with transforms on can exceed ~2k rows (393 fundamentals × 5 variants on prod). cmdk renders everything; the Sidebar copes, but the shared panel should render collapsed categories by default past ~400 rows and virtualize only if a drive shows >100 ms open latency.
- **Value not in list:** several hosts (Walls, FindBestMA, Scatter) can hold a value the universe no longer backs. Always render the current value as a disabled-styled row + trigger label, never blank.
- **Hash-router pages** that read `?ticker=`/`?query=`: drives must navigate via the app's own links (memory: hash-router query gotcha).
- **Screener test ids** change for rows 2+; `verify-fundamentals-ui.mjs` and the screen-alert parity probes must be grepped for `select-metric` before Phase 2 lands.
- **Prod data mode:** check `/api/data-mode` first; the Fundamentals tab only exists on names with uploaded workbooks (DLR, WY today), so drives must pick those.
- **Nothing persisted changes shape:** metric values stay plain strings; no workspace / SCOPED_KEYS migration needed, only the family-scope localStorage key rename.

## 5. Estimate

Phase 0 ≈ 1 session; Phase 1 ≈ 1; Phase 2 ≈ 1–2; Phase 3 ≈ 2; Phase 4 ≈ ½. Each phase is independently shippable and prod-verifiable.
