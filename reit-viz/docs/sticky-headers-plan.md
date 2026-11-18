# Frozen column headers on every long table

**Goal.** On every long scrolling list in the app, the column names stay visible while you scroll, as they already do on Universe, Ranking and Seasonal Rank's forecast mode. The 2026-11-17 audit read all 226 `<table>` sites plus the one div-grid list. About 60 already work. This plan fixes the rest that matter.

**What "done" means for a table:**
1. Scroll the list and the header row stays pinned at the top of the box it scrolls in.
2. The header is **opaque**: no rows show through it.
3. If the first column is frozen too (optimizers, matrices), the corner cell stays on top of both, and scrolling sideways keeps the ticker column pinned.
4. Sorting, column filters, row expansion and windowed rendering behave exactly as before.

---

## 1. Why headers fail today (the four causes)

| Cause | What happens | Where |
|---|---|---|
| **A horizontal-scroll wrapper takes over.** `overflow-x-auto`, `overflow-auto` or `overflow-hidden` on any element between the `<thead>` and the real scroller turns that element into the sticky container. It has no height cap, so it never scrolls vertically, and the header scrolls away with the page. | Header marked `sticky` but does nothing | Liquidity, Macro Sensitivity, Trend Template, Attribution Screen, Regimes, the optimizer tables, Correlation, Earnings, Yield Corr, Weekly Ranks movers |
| **`TableWindow` below its 200-row threshold.** Above 200 rows it caps the height and scrolls (correct). Below that it renders a plain div, and the `className="overflow-x-auto"` callers pass makes it an unbounded scroller, so sticky breaks. The default 72-name universe is under 200 rows. | Works on Global, broken on the default universe | Fib, Gap Fill, MA Slope › Scan, Gap Analysis › Log + Names |
| **See-through header backgrounds.** `bg-card/40`, `bg-card/60`, `bg-muted/30`, `bg-muted/50`, `bg-background/80`, or a background on the `<tr>` (which doesn't paint behind sticky cells under `border-collapse`; see `DataExplorer.tsx:174-182`). | Frozen, but rows show through it | Fib, Gap Fill, Gap Analysis, Liquidity, Macro Sensitivity, Attribution Screener, Attribution Lens, Drivers, Response legs, Pattern Screener, every optimizer results table |
| **Layering with a frozen first column.** Optimizers put `z-10` on both the ticker column and the header, so body cells paint over a frozen header. Several frozen headers have no z-index at all. | Ticker cells slide over the header | DualMA, Momentum, Oscillators, RSI Regime, Z heatmap, Pair Opt, Correlation matrix, PCA loadings; no z on Scanner, PCA, Analogs, Fib, Gap Fill |

There is **no shared table wrapper**: every page builds its own, which is why the same bug keeps coming back. Phase S0 adds one.

---

## 2. The rules (S0 writes these into code and this doc)

- **The table box is the scroller.** Wrapper = `overflow-auto` on **both** axes with a height cap, so vertical and horizontal scrolling share one container. Never put `overflow-x-auto` on a separate inner element.
- **Height cap:** `max-h-[70vh]` by default (the same as `TableWindow`). A table that *is* the page's main content may instead fill the page (`flex-1 min-h-0`), but only when every parent down from the shell is `h-full` / `flex-col` / `min-h-0` (see the page-root scroll contract).
- **`sticky top-0` goes on the `<thead>`,** never on individual `<th>`. Multi-row headers (Ranking ×3, Regimes ×2) then move together with no per-row offsets.
- **Opaque background on every header cell** (`bg-card` or the table's own solid surface). Not on the `<tr>`, not translucent.
- **Z-order:** body sticky column `z-10` · header `z-20` · corner cell (`sticky left-0`, inside the sticky thead) `z-30`. Toolbars sticky inside the same scroller go above `z-30` and the thead gets `top-[toolbar height]`.
- **Rounded or clipped wrappers use `overflow-clip`,** not `overflow-hidden` (`overflow-clip` doesn't create a scroll container; available in Tailwind 3.4).
- **Windowed tables keep the `<thead>` inside the `TableWindow` box.**
- **Column-filter popovers are portaled,** so the capped scroller doesn't clip them (confirmed in `ui/popover.tsx`).
- `SortHeader`, `ColHead` and `ColumnFilterButton` render cells only. Nothing changes in them.

---

## 3. Phases

### S0 — Shared foundation + checker (no visible page changes except the TableWindow fix)

> **SHIPPED 36b9952 (2026-11-17), prod-verified.** `ScrollTable` + class constants, `TableWindow` always capped (both axes), `ui/table.tsx` warning, `scripts/verify-sticky.mjs`. Pulled forward from S1: Fib, Gap Fill, MA Slope scan and Gap Analysis log/names lost their `overflow-x-auto` className and got opaque `z-20` headers. Checker on prod: Universe, Ranking, Fib, Gap Fill, Gap log, By name PASS; MA Slope scan short (3 rows under default filter). Side effect, by design: Performance, Scanner, Pair Rank, MTF Setups and Analogs now show short lists in the 70vh box too. Checker gotchas: ranking/ma-slope open on saved tabs (click Table / Universe Scan first); click the LAST matching button (nav has "Universe"); per-`<th>` sticky pages are measured on the first th.

1. **`components/ScrollTable.tsx`**, a wrapper that applies the rules above:
   ```tsx
   <ScrollTable maxHeight="70vh" | fill testId="…">
     <table>…<thead className={STICKY_HEAD}>…</thead>…</table>
   </ScrollTable>
   ```
   Exports class constants so pages don't hand-roll them: `STICKY_HEAD` (`sticky top-0 z-20`), `HEAD_CELL` (opaque `bg-card`), `STICKY_COL` (`sticky left-0 z-10 bg-card`), `STICKY_CORNER` (`sticky left-0 z-30 bg-card`).
2. **Fix `TableWindow`:** apply `maxHeight` + `overflow: auto` (both axes) **always**, not only above the threshold. Rows still render in full below 200; windowing logic is unchanged. Short tables look the same because they never reach the cap. That fixes Fib, Gap Fill, MA Slope › Scan and Gap Analysis on the default universe in one place. Callers drop `className="overflow-x-auto"`.
3. **Mark `components/ui/table.tsx` (unused)** with a comment, or change its built-in `overflow-auto` wrapper to `ScrollTable`, so nobody adopts a broken wrapper later.
4. **Checker `scripts/verify-sticky.mjs`** (headless Chrome, runs against the verify server or prod). For each registered target: open the route, wait for rows, find the thead's real scroll container, scroll it 600px, then assert:
   - the thead's top is within 1px of the scroller's top;
   - `elementFromPoint` at the centre of each visible header cell lands inside the `<thead>` (nothing paints over it);
   - every header cell's computed background alpha is 1;
   - for frozen-column tables: scroll sideways 400px and the corner and first column stay at the scroller's left edge;
   - no page errors.
   The target list lives in the script (route, view click, table testid). Each phase adds its tables.

### S1 — Broken "sticky" headers (quick: wrapper + background fixes)

> **SHIPPED fb11e85 (2026-11-17), prod-verified 14/14.** Wrapper div → `overflow-auto max-h-[70vh]` (+`data-scroll-table`) on Liquidity names/pairs, Macro Sensitivity, Trend Template, Attribution Screen, Regimes, Attribution Lens (also removes its toolbar collision). Header pattern everywhere: `sticky top-0 z-20 bg-card [&_th]:bg-card` (cell backgrounds, safe under border-collapse). Opaque + z-20 also on Drivers, Response legs, Pattern Screener, Scanner ×2, PCA, Analogs ×2, AnalogPeers, AnalogRank. Levels detector needed no change: its header sits above the now-capped `TableWindow`. Once the wrapper itself is the capped scroller, `overflow-hidden` ancestors above it are harmless, so no `overflow-clip` edits were needed. Not exercised by the checker (short under defaults): Liquidity pairs (4 rows), Scanner (needs a run).

| Table | File | Fix |
|---|---|---|
| Liquidity Capacity › names | `pages/LiquidityCapacity.tsx:1042-1043` | wrapper → `ScrollTable`; opaque header |
| Liquidity Capacity › pairs | `pages/LiquidityCapacity.tsx:1109-1110` | same |
| Macro › Sensitivity | `pages/MacroSensitivity.tsx:792-794` | same |
| Trend Template | `pages/TrendTemplate.tsx:347,354-355` | `:347` → `overflow-clip`; `:354` → `ScrollTable` |
| Valuation › Attribution › Screen | `components/valuation/AttributionScreenerTab.tsx:711,771-773` | `:711` → `overflow-clip`; `:771` → `ScrollTable`; opaque header |
| Regimes › rank + grid (2 header rows) | `pages/eventlab/RegimesSection.tsx:594-629` | wrapper → `ScrollTable` (thead already sticky) |
| Fib / Gap Fill / MA Slope › Scan / Gap Analysis › Log + Names | `FibScreener.tsx:700`, `GapFillScreener.tsx:464`, `MaSlope.tsx:1406`, `GapViews.tsx:380,448` | drop the `overflow-x-auto` className (S0 TableWindow fix); opaque header; add `z-20` |
| Levels & Trendlines › Detector list (div grid) | `pages/LevelsAndTrendlines.tsx:1568-1580` | move the header div inside the `TableWindow` box, `sticky top-0 z-20 bg-card` |

Also make every see-through header from the audit opaque: Attribution Lens (`bg-muted/30`; check its sticky toolbar at `AttributionLens.tsx:1305` doesn't collide), Drivers (`bg-card/60`), Response legs (`bg-background/80`), Pattern Screener (`bg-muted/50`). Add `z-20` to Scanner, PCA and Analogs theads.

### S2 — High-value lists with no frozen header

> **SHIPPED 5e9a995 (2026-11-17), prod-verified 20/20.** All tables below converted (same wrapper + header pattern as S1). Correlation matrix: corner `z-30`, body column now opaque `bg-card` (was `/50`, see-through on sideways scroll). Checked by scrolling on prod: Seasonal Rank windows bull (519 rows) + bear (589), Yield Corr ranking (73), Correlation dislocation pairs (50). Short under defaults: Earnings Screen (3 recent prints), Dislocation by-name (3). Not exercised by the checker (need long runs or two saved lists): driver scan, matrix, Matched prints, HARSI Deciles, Weekly movers. Checker gotchas: Yield Corr tabs are Radix (use a real click on `yc-tab-ranking`); Earnings Screen needs `earnings-run`.

| Table | File | Notes |
|---|---|---|
| **Seasonal Rank › windows mode** bull + bear (your example) | `pages/eventlab/SeasonalRankSection.tsx:333-336` | Each table gets its own `ScrollTable`, so side by side (≥1680px) both headers freeze; stacked, each freezes while on screen |
| Correlation › Dislocation by-name + pairs | `pages/Correlation.tsx:1638-1639,1693-1694` | pairs run to thousands |
| Correlation › Driver scan | `pages/Correlation.tsx:507-509` | |
| Correlation › matrix (N×N) | `pages/Correlation.tsx:2195-2196` | frozen header row + first column + corner |
| Earnings › Screen | `pages/eventlab/EarningsFamily.tsx:948-949` | opaque header (now `bg-card/60`) |
| Earnings › Matched prints | `EarningsFamily.tsx:853` | hundreds of prints |
| HARSI › MTF Deciles today + drill-downs | `components/harsi/HarsiDecilesView.tsx:502,516,545` | scroller already right; add `STICKY_HEAD` only |
| Yield Corr › Ranking | `pages/yieldcorr/views.tsx:358-359` | |
| Weekly Ranks › Compare movers | `pages/WeeklyRanks.tsx:1055-1057` | `:1055` → `overflow-clip` |

### S3 — Optimizer main results (frozen header + frozen ticker column)

> **SHIPPED 226d529 (2026-11-17), prod-verified.** All six converted; Combo, MA Crossover, ROC, HARSI and Slow Stoch got opaque header cells (their z-order was already right). Prod at 1100px: Pair Optimizer PASS incl. frozen column on sideways scroll; DualMA short (13 rows); Fib + Universe regression PASS. Oscillators and RSI ran single-ticker (saved scope) and the Z heatmap is in another view, so the checker didn't scroll them; same edit as Pair Opt.

DualMA `DualMAOptimizer.tsx:1074`, Momentum `MomentumOptimizer.tsx:1892`, Oscillators `Oscillators.tsx:~2275`, RSI Regime `RSIRegimeOptimizer.tsx:1962`, Z heatmap `ZScoreOptimizer.tsx:1592`, Pair Opt `PairOptimizer.tsx:907` (≈2.5k pair rows).

Each: the `overflow-x-auto` wrapper becomes a `ScrollTable` (both axes, so the ticker column and header share one scroller); thead `STICKY_HEAD`; ticker header `STICKY_CORNER`; body ticker cells `STICKY_COL`; move the background from `<tr>` to each header cell. Also check the already-sticky optimizer tables (Combo, MA Crossover, ROC, HARSI, Slow Stoch, TVA) use the same z-order.

### S4 — Medium tables

- **Shared, one fix covers many pages:** `MaPairRankingPanel.tsx:111` (every optimizer; grows by "show 50 more"); `PerfGroupCalls.tsx:232` and `SeasonalGroupCalls.tsx:378` (every Performance and Seasonal tab); `EvaluatorPanel.tsx:2101`.
- **Optimizer screen tables:** Combo `:1852`, DualMA `:1591`, MA Crossover `:2844`, Momentum `:1528`, Z `:1316`.
- **Top-config grids:** ROC long/short `ROCOptimizer.tsx:2841,2957`; MA Crossover long/short `MACrossoverOptimizer.tsx:2644,2694` (`overflow-hidden` parents → `overflow-clip`).
- **DualMA trades + top-K** `DualMAOptimizer.tsx:1466,1181`; **Range bands** `RangeOptimizer.tsx:927`.
- **Levels & Trendlines cross-section** `LevelsAndTrendlines.tsx:1850`: add `STICKY_HEAD`, opaque.
- **Baskets:** `BasketWeightsPanel.tsx:222`, `BasketMetricInspector.tsx:561` (dialog).
- **One-liners (scroller already right):** HRP `Correlation.tsx:5699`, Pair Rank movers `PairRank.tsx:2775`, Data Manager sources `DataManager.tsx:1679`, PCA loadings `PCA.tsx:429` (frozen column; header `z-20`, corner `z-30`).
- **Others:** Signal Engine `SignalEngineAnalyzer.tsx:1614`, Guidance Walk `GuidanceFamily.tsx:170`, P/D analog matches `PremiumDiscountLens.tsx:2732`, Similar Setups consensus `SimilarSetups.tsx:1240`, Sigma analog events `SigmaAnalogPanel.tsx:118`, Alerts run history `Alerts.tsx:224`.

> **SHIPPED 809811d (2026-11-17), prod regression clean.** All 29 tables above converted (wrapper `overflow-auto max-h-[70vh]` + `data-scroll-table`, header `sticky top-0 z-20 bg-card [&_th]:bg-card`). MA Crossover grids share one capped wrapper and ROC grids one capped container, so no `overflow-clip` edits were needed. PCA loadings kept its fill scroller (`absolute inset-0`); its corner is now `z-30` and the body column opaque. HRP, Pair Rank movers and Data Manager already had capped wrappers, so only their headers changed; Sigma analogs and Alerts got the header only. Full checker on prod after deploy: the 25 S0–S3 targets show no regressions (one FAIL, opt-zscore "missing", was already failing: that target opens on a view without the table). None of the S4 tables were scroll-tested, because they need optimizer runs, saved lists or dialogs.

### S5 — Full sweep

Run `verify-sticky.mjs` across **every** target from S1–S4 plus the ~60 tables already frozen (to catch regressions and any see-through header the audit missed). Fix stragglers. Add a short "Tables" section to the page-root scroll contract memory so new tables use `ScrollTable`.

> **SHIPPED 2d59ffc + 983ba0e (2026-11-18), prod-verified. PLAN COMPLETE.** Code sweep of all 137 sticky headers: 63 in 48 files normalized (5 were see-through: Attribution Screener ×2, Bull/Bear, P/D Screener, Auto Trendline Backtest; 28 had no z-index) to opaque cells + `z-20`. `[&_th]:bg-*` was skipped where header cells carry their own colors (DataExplorer stat rows, VRR section bands, Performance separator), because it would override them. The new `verify-sticky.mjs --crawl` mode (every route, every visible table, default state) caught Valuation Rerate on prod: header `z-10` tied with frozen body columns `z-10`, so rows covered the first two header cells. All 31 remaining `z-10` sticky headers were raised to `z-20`. Optimizer targets now run in Universe scope (Z-Score opens on Evaluate), so all five optimizers scroll-test PASS (Oscillators, RSI and Pair also pass the frozen column). Final prod: targets 25/25 pass or short; crawl 67 routes, 0 FAIL, 0 tall-but-unfrozen. The "Tables" rule was added to the page-root scroll contract memory.

### Skipped on purpose

Short tables that fit on screen: backtest and validate popups, per-horizon stat tables, nested row-expansion tables, small grids and matrices, 10–20-row bucket tables, Market Hours (13 rows). Pages with no data tables: Dashboard, Walls, Scatter, Macro, Rates Forward, Earnings Calendar.

---

## 4. Verification per phase

1. `tsc` clean from `reit-viz/`.
2. `verify-sticky.mjs` passes on the verify server (5210, proxied to prod API) for that phase's targets **and** the previously fixed ones.
3. Spot screenshots mid-scroll for the headline tables (Seasonal Rank windows, Liquidity pairs, one optimizer).
4. Push → wait for the deploy run matching the commit SHA → rerun `verify-sticky.mjs` **against prod**.
5. Layout-only change: no data or calculation code is touched, so no price snapshot guard is needed. If a phase touches anything else, the `/api/performance` snapshot check comes back.

## 5. Decisions (defaults in bold)

1. **Height cap for boxed tables:** **70vh box** (robust with wide tables; a box inside the page scroll) · or fill the page where the layout allows (no nested scroll, but needs the full flex chain on each page). Default: 70vh everywhere, fill only where the table is the whole page and the chain is already right.
2. **Seasonal Rank windows side by side:** **two boxes, each with its own scroll** · or one shared scroll for both tables (they'd scroll together, but row counts differ).
3. **TableWindow cap on short lists:** **always cap** (needed for sticky) · or only when the caller opts in.
4. **Scope:** **S0–S4 + S5 sweep** · or stop after S3 (high value only).
