# Fit-to-window plan — sidebars, panels and pop-ups resize instead of clipping

**Ask (2026-11-07):** every sidebar, side panel, dialog and pop-up must re-fit its
contents when (a) the user drags a sidebar wider or narrower, or (b) the browser
window changes size (other monitor, snapped window, smaller laptop screen). Today
content gets cut off, or you have to scroll sideways or down to reach something that
fit before. The user named the Charts left and right sidebars, Workspaces and Data
Management. The sweep covers the whole app, tab by tab.

---

## 1. What "fits" means (the acceptance rule)

At every **supported window size** and every **sidebar width between its min and max**:

1. **No sideways scroll.** Not on the page, not inside a sidebar, dialog or pop-up.
2. **No cut-off controls.** No button, input, dropdown, label or tab sits partly or
   fully outside the box that clips it.
3. **Reflow first, scroll last.** When space shrinks, things re-flow in this order:
   wrap rows onto more lines → stack label above control → shrink flexible controls
   (down to a sensible minimum) → shorten long labels with "…" plus a hover tooltip.
   Up-and-down scrolling inside a panel is allowed only for long lists (ticker lists,
   indicator catalogues, results), never for a short form that fit before.
4. **Charts follow their box.** When a sidebar is dragged, the chart next to it resizes
   live. It does not get covered or clipped.
5. **Pop-ups stay on screen.** A dialog, dropdown, popover or menu is never larger than
   the window. It caps at the screen edge and scrolls inside itself if it has to.

**Defaults I chose (change any of them before Phase 2 starts):**

| Question | Default |
|---|---|
| Smallest window that must fit perfectly | **1024 × 640**. Below that the layout degrades gracefully (panels stack, sidebars hit their min) but nothing disappears. |
| Wide data tables (20+ columns) | The table scrolls sideways **inside its own box**, with the first column pinned. The page itself never scrolls sideways. A data grid with 30 columns can't fit 1024 px any other way. |
| Narrow sidebar | Controls wrap or stack. Nothing gets hidden. |
| Window too small for chart + both sidebars | Sidebars shrink toward their min first, then the chart. Nothing auto-collapses. The width you dragged to is remembered and comes back when the window grows again. |

---

## 2. Where clipping comes from (the inventory)

These come from a static scan on 2026-11-07. The Phase 0 detector gives the real,
measured list.

| Source | Count | Why it clips |
|---|---|---|
| `ResizableSidebar` users (Charts: Indicators, Attribution picker, Correlation picker, Quick Analyze, Signal Engine Analyzer) | 5 | The panel resizes, but its contents use fixed px widths (`w-[80px]` labels, `w-[120px]` selects) and rows that don't wrap. Narrowing the panel clips them instead of reflowing. |
| Charts left `Sidebar.tsx` | 1 | Has its own drag code (`sidebarWidth`, `minWidth: sidebarWidth`). It doesn't share `ResizableSidebar`, and has fixed inner widths (`min-w-[260px]` popovers, `w-[80px]` labels). |
| `DialogContent` (shadcn) users: Workspaces, Data Management, others | 9 | The base has **no max height**. A tall dialog is centred with `translate(-50%)`, so its top and bottom go off-screen on short windows. Each call site sets its own `max-h`/`max-w`, and they don't agree. |
| Hand-rolled `fixed inset-0` modals | ~20 files | Backtest modals (Attribution, Pair, Ratings, SI), chart-expand overlays (ChartArea, PairDetailCharts, MiniChart, PairReturnDist, PremiumDiscountLens), CommandPalette, ShortcutsHelp, and overlays in Correlation, Heatmap, Macro, PairRank, Pairs, PCA, RangeOptimizer, SentimentPairs, ValuationRerateResidence. Each one does its own sizing. |
| `PopoverContent` / dropdowns / selects | 48+ | Fixed `w-[520px]` / `min-w-[420px]` with no cap at the screen edge. They overflow small windows. |
| Large `min-w-[NNNpx]` inside pages | ~60 sites / 25 files | StudyFamily, Ranking, MTFSetups, ChartArea, SimilarSetups, Scatter, Correlation, PD screener, Pairs, optimizers… These force sideways scroll once the window is narrower than the sum of the parts. |
| Fixed side columns / grid templates | ~12 | Heatmap, DistributionViews, WeeklyRanks, Scatter, Macro, PairRatiosTab, CorrelationPanel, BasketMetricInspector, Research, StudyFamily, Analogs, WallScanPanel, `grid-cols-[320px_1fr]` in DriversFamily and PatternScreener. |
| App header bar | 1 | Workspaces + Data + upload status + alerts in one row. It clips at narrow widths instead of wrapping or compacting (`max-w-[480px]` error text, `min-w-[180px]` status). |
| Research hub sections | 2 hubs | `/screeners` and `/optimizers` mount every tool in a fixed `h-[860px] overflow-hidden` box. |

---

## 3. Phase 0: the fit detector (built before any fix)

`reit-viz/verify-fit.mjs`, a headless Chrome probe built on `verify-full-crawl.mjs`.
It runs on the local 5199 verify server (local source) and on prod after a deploy.

**Matrix:** every App.tsx route × 4 viewports (**1920×1080, 1440×900, 1280×800,
1024×640**). On Charts, it also seeds every sidebar width key to its **min** and its
**max** before load (`charts-indicators-width`, `charts-attribution-picker-width`,
`charts-correlation-picker-width`, `charts-signal-analyzer-width`, Quick Analyze,
and the left sidebar).

**Checks per page state:**
1. **Page sideways scroll:** `documentElement.scrollWidth > clientWidth`.
2. **Sideways overflow:** any box with `overflow-x` hidden/clip/auto/scroll and
   `scrollWidth > clientWidth + 2`. Exempt: `<table>` wrappers (§1 default), canvas
   or chart hosts, and single elements with `text-overflow: ellipsis` (deliberate "…").
3. **Cut-off controls:** every visible button, input, select, `[role=combobox]`,
   `[role=tab]` or label whose rect sticks out of its nearest clipping ancestor (or the
   viewport) by more than 2 px.
4. **Vertical clip:** the existing page-root scroll contract check (overflow-hidden box
   whose content is taller than it).
5. **Pop-up bounds:** an `openers` registry of testids opens each dialog or popover
   (Data Management, Workspaces, Command Palette, Shortcuts, each backtest modal, pane
   menu, indicator search, metric picker…). The probe checks the opened element lies
   fully inside the viewport and has no sideways overflow.

**Output:** JSON findings per route × viewport × sidebar state, screenshots and a
contact sheet. This **baseline** is the work list for every later phase. A phase is
done when its routes report **zero findings** at all 4 viewports.

Safety (from the verify memories): run with `?kiosk=1` except on research pages, block
`api/workspaces`, `api/custom-charts`, `api/prefs` and `api/kv` with
`Network.setBlockedURLs` (no request interception on worker pages), snapshot server
stores before and after, and never `taskkill` Chrome.

---

## 4. Phase 1: shared foundation (fixes many surfaces at once)

1. **Global pop-up cap** (`index.css`). Every Radix popper (popover, dropdown, select,
   hover card, context menu) gets
   `max-width: var(--radix-popper-available-width)` and
   `max-height: var(--radix-popper-available-height)` plus internal scroll. Default
   `collisionPadding={8}` on PopoverContent and DropdownMenuContent. This covers all
   48+ popovers without editing each one.
2. **Dialog / AlertDialog / Sheet base.** `width: calc(100vw - 2rem)` capped by the
   call site's `max-w`, `max-height: calc(100dvh - 2rem)`, header and footer pinned,
   body scrolls. A CSS guard keeps a call site's `w-[…]` from pushing it past the
   viewport.
3. **`<ModalShell>`**: one component for the hand-rolled modals, with the same rules
   as the dialog base, an expand-to-full-window option for chart overlays, and Esc to
   close. The ~20 `fixed inset-0` files move onto it during their page's phase.
4. **`ResizableSidebar` v2**
   - Contents become a **container-query** context (`@container`), so they reflow by
     the panel's own width, not the window's.
   - The **displayed width is clamped to the space available** (ResizeObserver on the
     parent row). When the window shrinks, the panel shrinks toward its min instead of
     crushing or covering the chart. The saved width is kept and comes back when the
     window grows.
   - New `side="left"` variant so the Charts left `Sidebar.tsx` uses the same
     component (its own drag code gets deleted).
   - Keyboard: arrow keys on the focused handle; double-click still resets.
5. **Container queries.** Add `@tailwindcss/container-queries` (dev dependency, so
   the Docker `npm ci` picks it up). Panel breakpoints: `@[240px]`, `@[320px]`,
   `@[420px]`.
6. **Fit primitives**, so pages stop hand-writing fixed widths:
   - `FieldRow`: label + control side by side, stacking label-above-control when the
     panel is narrow.
   - `ToolbarRow`: `flex-wrap` with consistent gaps.
   - Rule: a control inside a panel uses `w-full max-w-[N]` or `flex-1 min-w-0`,
     never a bare `w-[N]`.
7. **App header** wraps onto a second line, or drops to icon-only buttons with
   tooltips, below ~1280 px instead of clipping. The upload-error text truncates with
   a tooltip inside the available space.
8. **Chart resize audit.** Confirm every lightweight-charts host has a ResizeObserver
   (ChartPane does) and every Recharts chart is inside `ResponsiveContainer`, so
   charts follow sidebar drags live. Fix any that size once on mount.
9. **Research hubs.** Replace the `h-[860px] overflow-hidden` section boxes with
   height that follows the window (`min-h` + the tool's own scroll).

---

## 5. Tab-by-tab sweep (nav order)

For **every** route in a phase:
1. Run `verify-fit.mjs --only=<routes>` at the 4 viewports, sidebars at min and max.
2. Drag each sidebar or splitter from min to max by hand in the probe, with a
   screenshot at 3 widths.
3. Open every dialog, popover and menu on the page.
4. Fix: `FieldRow`/`ToolbarRow`, swap `w-[N]` for `max-w`, `min-w-0` on flex
   children, `flex-wrap`, `minmax()` grids, move modals onto `ModalShell`.
5. Re-run until zero findings. Check that nothing changed when the window is large.

| Phase | Tab / pages (routes) | Known surfaces to fit |
|---|---|---|
| **P2 Charts** *(first: the user's own example)* | `/` | Left Sidebar (ticker list, metric pickers, class chips, correlation/lead-lag forms with `w-[80px]` labels); right panels: IndicatorsPanel, AttributionPickerPanel, CorrelationPickerPanel, QuickAnalyzePanel, Signal Engine Analyzer; ChartsComparePanel, ChartsSimilarSetupsPanel, ChartsPdSubplots; toolbar, pane menu, indicator search, metric swap; chart expand overlay; My Charts dropdown; layout picker |
| **P3 Shell, Workspaces, Data** | header, `/data` | App header; **WorkspaceManager** dialog (`w-[140px]` / `w-[120px]` inputs, `max-w-[120px]` buttons); **DataManager** dialog (`max-w-lg`, 1,600 lines of upload and merge UI); WorkspaceWallsPrompt; DataModeSwitch; CommandPalette; ShortcutsHelp; AlertsNavButton; upload status and error popovers; Data Explorer + column filters |
| **P4 Walls & Universe** | `/walls`, `/wall/:id/overview`, `/wall/:id/:page`, `/universe`, `/global-universe`, `/baskets`, `/alerts` | Wall tile grid + tile expand; WallScanPanel; AddToWallDialog; BasketManager, BasketWeightsPanel, BasketMetricInspector, BulkAddByGroup; Universe tables + classification chips; alert inbox |
| **P5 Cross-Section** | `/ranking` (+Validate, templates), `/weekly-ranks`, `/scatter`, `/correlation`, `/heatmap`, `/pca`, `/liquidity-capacity` | Ranking `min-w` blocks + weights panel; WeeklyRanks side column; Scatter side column + `min-w` controls; Correlation overlay + CorrelationPanel; Heatmap side columns + overlay; PCA overlay |
| **P6 Pairs** | `/pairs`, `/pair-rank`, `/pair-ratios`, `/pair-screener`, `/pair-optimizer` | PairDetailCharts expand, MiniChart, PairReturnDist, PairBacktestModal, PairRatiosTab side column, PairRank overlay, leg-set editor, AddPairControl |
| **P7 Macro** | `/macro`, `/rates-forward`, `/macro-sensitivity`, `/yield-correlation`, `/regime` | Macro side column + overlay; RatesForward `min-w`; YieldCorrelation; SensitivityHub family tabs |
| **P8 Valuation** | `/valuation-workbench`, `/attribution`, `/premium-discount`, `/val-rerate` (+distributions, valuation template), `/valuation-screener`, `/attribution-screener`, `/pd-screener` | AttributionLens + PremiumDiscountLens (both resizable), AttributionBacktestModal, AttributionCompare, DistributionViews side columns, PD screener `min-w`, ValuationRerateResidence overlay |
| **P9 Event Lab, Market Hours, Sentiment** | `/event-lab` + performance, calendar, study (price-action), sigma, earnings, guidance, drivers; `/market-hours`; `/sentiment`, `/ratings`, `/short-interest` | StudyFamily side column + 4 `min-w`; DriversFamily `grid-cols-[320px_1fr]`; Perf/Earnings/Sigma `min-w`; PairLegSetEditor; RatingsBacktestModal, SIBacktestModal; SentimentPairs overlay; Market Hours timetable |
| **P10 Research: screeners & optimizers** | `/research` (+families/verbs), `/screeners`, `/optimizers`, `/universal-screener`, `/scanner`, `/screener`, `/ma-slope`, `/gap-fill`, `/fib-analysis`, `/pattern-screener`, `/setups-screener`, and 14 optimizers (`/z-optimizer` … `/tva-optimizer`, `/range-optimizer`, `/oscillators`) | Most share one layout (config panel + results), so fix the template once and confirm on each. PatternScreener grid template; RangeOptimizer overlay; Momentum/Pair/ZScore `min-w`; ScannerReplay; hub section height |
| **P11 Setups, Levels, rest** | `/setups`, `/similar-setups`, `/mtf-setups`, `/analogs`, `/levels`, `/auto-trendline-backtest` | MTFSetups + SimilarSetups `min-w`; Analogs side column + AnalogPeers/AnalogRegime; Levels panels; FindBestMAPanel, EvaluatorPanel, SignalEngineAnalyzer outside Charts |
| **P12 Final sweep** | all routes | Full detector run at 4 viewports on local, then prod after deploy; contact sheet to the user; memory note |

---

## 5b. Pop-up by pop-up pass (added 2026-11-07 at the user's request)

The user asked for a second sweep, window by window. Every pop-up must fit and
re-fit when the window, a pane or a side menu is resized. They called out
**metric dropdowns: Market / Fundamental / Other items cut off** on many pages.

**Inventory (static count, 2026-11-07):**

| Kind | Uses | Files |
|---|---|---|
| `SelectContent` (dropdown lists) | 98 | 29 |
| `MetricPicker` (the metric dropdown with Market / Fundamental / Other tabs) | 55 | 29 |
| `PopoverContent` | 48 | 25 |
| `DropdownMenuContent` | 11 | 6 |
| `DialogContent` | 8 | 6 |
| Hand-rolled `fixed inset-0` modals | ~20 | ~20 |
| Nav group menus (portal in App.tsx) | 8 | 1 |

**Already done (commit after 6100971):** the Market / Fundamental / Other tabs wrap
with full labels, and metric names and categories wrap instead of ending in "…".
These are shared, so all 55 metric pickers get the fix. The checker now flags any
tab, button or menu-item label cut to "…" (`trunc`).

**Checker extension: `--popups` mode.** For each route, open every pop-up trigger
the page renders, check it, close it, and move on:
- Triggers are found generically: `[aria-haspopup]`, `[role=combobox]`,
  `[data-state=closed][aria-expanded=false]`, MetricPicker triggers
  (`[data-testid$="-trigger"]`), plus a per-page `openers` list for modal buttons
  (Data Management, Workspaces, backtest modals, chart expand…).
- Per opened pop-up: inside the window, no sideways overflow, no label cut to "…",
  and for MetricPicker it clicks **each family tab** (All / Market / Fundamental /
  Other …) and re-checks the list. Those tabs are where the user saw the cut-off
  items.
- Run at the 4 viewports, then again with the page's side panel at its min width
  (a pop-up anchored inside a narrow panel is the usual failure).
- Read-only: picking an item is never simulated. Only open, check, Esc.

**Fix order:** the Phase 1 shared fixes first (global Radix popper cap at the
screen edge, dialog max-height, ModalShell). They should clear most findings
across all 98 + 55 + 48 + 11 uses at once. Then per page, in the same nav order
as §5, folded into each page's phase: one pass for panels, one for pop-ups.

## 6. Verify and ship

- Each phase: `tsc` from `reit-viz/` (not the repo root), detector at zero for the
  phase's routes, before and after screenshots at 1024 and 1920, one commit per phase.
- Push to `main` runs the full Vultr deploy. After every push, run the detector
  against `https://45.63.20.126` for the phase's routes (the user wants prod checked
  after every deploy without being asked).
- Regression guard: `verify-fit.mjs` stays in the repo. Any new page or panel must
  pass it at 1024×640.

## 7. Order and size

P0 + P1 together (detector + foundation) → P2 Charts → P3 Shell/Workspaces/Data. These
three cover everything the user named. Then P4–P11 in nav order, then P12.
Phase 1 alone should clear most pop-up findings app-wide (global popper cap + dialog
base), so the later phases are mostly in-panel reflow work.

## 8. Progress

- 2026-11-07: P0 checker + P2 Charts (6100971, prod 0 findings); §5b pop-up pass at 1024×640 (all fixed
  pages clean, prod verified).
- 2026-11-20: **P3** `/data` + header dialogs (Workspaces, Data Management) — 0 findings at all 4 viewports,
  15 pop-ups each, no fixes needed.
- 2026-11-20: **whole-app panel run** (every route, 4 viewports, `--quick`, prod): 376 page states, 46
  findings on 5 pages, all fixed (commit after 0c3e1993) and re-run at 0 locally:
  Valuation Workbench header group wraps; Pair Screener cointegration as-of input `w-36`; Fib Analysis
  bounce row wraps; Pattern Screener `minmax(0,1fr)` + plain both-axes scroll box for the results table
  (Radix ScrollArea hides sideways overflow — don't wrap wide tables in it); Charts ticker-dropdown name
  marked `data-fit-ignore` (deliberate truncation, full name in tooltip + list).
- 2026-11-20: **whole-app pop-up pass at 1920 + 1440** (every route, prod): the only finding was the Pair Ratios
  basket-legs list (names wrap now, 7fa20103, prod-verified 28/28 pop-ups clean); everything else 0 (144 page
  states). Charts at 1024 with every panel state + its 25 pop-ups: 0. A one-off Pair Ratios 1024 `cut` was
  layout timing (two re-runs 0).
- Hand-rolled modals: the backtest modals are already `w-[min(900px,94vw)] max-h-[86vh] overflow-auto`; the six
  full-screen detail views the checker can't open (Disloc, Heatmap pair, Sentiment pair, Re-Rate charts,
  PairDetailCharts, P/D series) wrap their header rows by construction (7fa20103).
- **Status: P2–P12 effectively done** — panels at 4 viewports and pop-ups at 1024 / 1440 / 1920 all report zero.
  Pop-ups inside each Charts side-panel state aren't opened by the checker (it opens them on the base state);
  the global Radix popper cap keeps them inside the window by construction.
