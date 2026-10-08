# Research tab debug + "Plot on Charts" focus plan (2026-10-07)

User asks (verbatim intent):
1. Go through the Research tab and make sure nothing is missing.
2. **Plot** must open **one** chart showing **exactly what was researched**: the
   same series (price, P/FFO or another multiple, a pair ratio, an estimate
   metric) with only that config's indicators and signals. Today it opens a
   pile of charts that is hard to read.

## 1. Root cause of the "ton of charts"

`sendConfigToCharts` (lib/chartIndicatorHandoff.ts:104) stores
`{ticker, label, source, indicators, signals}` and does a full reload to
Charts via `navigateToTicker`. On arrival:

- Dashboard's `loadViewForTicker` (pages/Dashboard.tsx:1137) builds the
  **current preset view**: price plus the multiple panes, plus every extra
  metric the user added. The research config is not considered.
- ChartArea (components/ChartArea.tsx:1121) then **adds** the indicators to
  the ticker's **close pane**, merged with whatever indicators that pane
  already had. The handoff has **no series field**, so it cannot target
  anything else.

Net effect: Plot shows the user's whole layout plus the research indicators on
price. That is wrong for metric research (Z on P/FFO, Momentum revision,
Universal valuation families, Pair Opt). It is noisy even for price research.

## 2. Target behaviour: the "Research view"

When Plot is clicked, Charts opens a temporary **Research view**:

- **Main pane:** exactly the researched series.
  - price: close, or the HL2/OHLC4/Heikin/Log input variant
  - metric: a P/FFO LTM pane, an FFO FY2 pane, …
  - ratio: A/B on close or on a metric
- **Indicators:** only the config's indicators, computed on that series.
  Oscillator-type indicators get their usual sub-pane under it.
- **Signals:** the config's entry markers on that same pane.
- **Header chip:** "Research view: <label>", with **← Back to Research** and
  **Restore my layout**.
- **Saved layout:** never silently lost. Before the research view replaces the
  layout, the current layout is pushed to layout history, which is already
  undoable via `pushLayoutHistory`. "Restore my layout" pops it.
  - Decision for the user: whether the research view should also be written to
    the autosave. Recommended: **no**. Restoring brings back the pre-plot
    layout even after a reload.

## 3. Protocol change (one helper, all pages)

Extend `ChartIndicatorHandoff` with a required **`series`** field:

```ts
series:
  | { kind: "price"; variant?: "close" | "hl2" | "ohlc4" | "heikin" | "log" }
  | { kind: "metric"; metric: string }                 // workbook/derived metric key
  | { kind: "ratio"; a: string; b: string; metric?: string } // metric defaults to close
focus: true   // = build the Research view instead of merging into the layout
```

- `sendConfigToCharts` stops refusing pairs/baskets. A ratio routes through the
  existing `reit-viz:pair-to-charts` loader (Dashboard.tsx:1968 →
  `loadPairRatio(A, B, metric)`, which already supports metric ratios).
  Baskets go through the basket ticker path.
- Dashboard gets one `loadResearchView(handoff)`. It builds one pane for
  `series`, using the existing `getMetricSeries` and `loadPairRatio` paths and
  the `rerate-to-charts` metric-pane path. It then lets ChartArea apply the
  indicators to **that pane** (target = pane whose series matches, not "the
  close pane").
- Old payloads without `series` default to `{kind:"price"}` + focus.
- **Check early:** that every indicator kind the handoff can send (MA lines,
  built-ins, registry zscore/slowstoch/maslope/madist/…) computes on a
  **metric** pane, not just on close. Any that only work on close are fixed in
  the renderer, not worked around per page.

## 4. Per-page fixes (from the 29-entry inventory)

| # | Page | Today | Fix |
|---|---|---|---|
| P-1 | **Z Optimizer** | Runs on `selectedMetric` (default P/FFO LTM) but plots zscore on close ("(Charts: on close)") | `series:{metric}`; zscore/fracdiff on the metric pane |
| P-2 | **Momentum**, revision mode | Sends `indicators: []`; the revision metric is never sent; the row plot sends ROC on price | `series:{metric: revMetric}`, plus the ROC/revision indicator on it |
| P-3 | **Universal**, valuation families (P/FFO FY2, EV/EBITDA FY2, FFO yield, Div yield z) | Signals drawn on price | `series:{metric}` + zscore indicator matching the family's window |
| P-4 | **Pair Optimizer** | No Plot button at all | Add Plot: `series:{ratio, metric}` + spread z + entries |
| P-5 | **Attribution Screener** | Trigger dates on price | Multiple pane (`series:{metric: basis multiple}`) + triggers |
| P-6 | **Stock Screener** | Ticker only; pairs go to /pairs on close | Plot the condition's metric (first condition's left series) + its indicator; pairs → ratio on `pairsMetricA/B` |
| P-7 | **Pattern Screener**, pair hits | Opens leg A's price chart, no geometry | Ratio Research view + geometry seeds keyed on the pair |
| P-8 | **Levels & Trendlines**, pairs | "→ Charts" actually goes to /pairs; seeds keyed under leg A; levels lack `metric` | Ratio Research view (Fib already does this right) |
| P-9 | **All price optimizers** with the Input Series picker (MA Cross, Dual MA, RSI, SlowStoch, HARSI, TVA, ROC, Combo, Range, AutoTL) | HL2/OHLC4/Heikin/Log runs plot on Close | `series:{price, variant}` |
| P-10 | **MA Cross**, indicator×MA mode | MA-of-indicator not sent; "momentum" source sends nothing | Send the source indicator and its MA (registry MA-of-indicator) |
| P-11 | **MA Cross / Dual MA / RSI / Osc / others**, pair & basket rows | Plot silently does nothing (`sendConfigToCharts` refuses "/" and BASKET:) | Ratio / basket series |
| P-12 | **Macro Sensitivity** "Chart →" | Ticker only | Price pane + factor overlay (or relabel the button "Price chart") |
| P-13 | **Pairs page** "Open in Charts", Correlation | Plain "A/B" string; metric lost | Carry metricA/metricB |
| P-14 | **HARSI / TVA / EWO** | Signals only (no chart renderer) | Keep signals-only, but in the focused view (single price pane); note it in the toast |

Already correct, only needs the focus behaviour: MA Slope (incl. its pair
"Chart" path), Fib Screener, Gap Fill, Range (single), Combo, SlowStoch, ROC.

## 5. "Nothing missing" sweep of the Research tab

Run per registry entry (29), as a checklist recorded in the findings doc:

1. **Loads:** no console errors; the default run completes on PLD (and a pair
   where supported).
2. **Option completeness:**
   - MA pickers list all 12 maEngine types (done in 9ef7818; re-verify).
   - Metric pickers offer every metric the app has. The Z Optimizer's 12-item
     `METRICS` list and Pair Opt's metric list are checked against
     `metricCategories` / `DERIVED_METRICS`.
   - Frequency pickers offer D/W/M wherever the engine supports them.
   - Input Series picker is present on every price optimizer.
3. **Engine sanity:** no all-null features (the class of bug found in Range
   Optimizer `window.__computeAllMAs` and the Dual MA 6-type stub). Grep for
   `(window as any).__` shims and hand-written stubs left over from the
   reconstruction.
4. **Buttons:**
   - Plot present on every row/eval surface where a chart makes sense. Add it
     to Pair Opt and P/D.
   - Screen-this-config works.
   - Back to Research returns with results intact.
5. **Persistence:** results survive a tab switch, a reload and the Charts round
   trip (existing `verify-research-persistence.mjs`).
6. **Labels:** row labels say which series was used (e.g. "Z 63 on P/FFO LTM").

## 6. Verification

- New `verify-research-plot.mjs`: for each Plot-capable page, run a small
  config, click Plot, then assert on Charts:
  - exactly **one** main pane, whose series matches the researched series (the
    pane metric is read from the DOM / `__chartsPanes`)
  - only the expected indicator instances
  - signal markers present
  - Back to Research works
  - Restore my layout brings back the previous pane count
- Existing suites: verify-research-hub / -bridge / -debug / -persistence (do
  NOT add `?kiosk=1` to those; see the memory notes).
- Prod: run after deploy with `Network.setBlockedURLs` on the store endpoints,
  plus a before/after snapshot of `/api/workspaces`. Delete any leaked
  `__autosave__` row immediately.

## 7. Order of work

1. Protocol + Research view on Charts (§3). Prove it on MA Cross (price) and
   Z Optimizer (metric).
2. P-1…P-8 metric/ratio pages.
3. P-9…P-14.
4. §5 sweep; findings ledger appended below as F-n.
5. Verify (§6), deploy, prod verify.

## Status (2026-10-08)

User decision: the Research view is **temporary** (never written over the
user's layout).

| Step | Commit | Notes |
|---|---|---|
| §3 protocol + Research view, Z Optimizer | 555eaf2 | serializer returns the parked layout while the view is up; custom-chart autosave skipped |
| P-2…P-8 + MA Slope "Chart", Fib, Gap Fill, AutoTL, Macro | d3613c9 | `extraSeries` panes; lib/universalChartHandoff |
| P-10, P-11 | e44bc93 | `derived` series kind (RSI/ROC/Momentum of price as the pane series) |
| P-9 (+ F-1) | 54544c2 | lib/priceVariant |

Verified locally (5199 → 5001 container): planted metric / ratio / derived /
extra-pane views; one pane + right series for MA Cross (Price) and Z (P/FFO
LTM) through `verify-research-bridge.mjs` (`researchViewCheck`); autosave
during a research view keeps the user's layout (opt-in automated autosave on
the local sandbox); Restore my layout returns the 2-pane layout; MA Cross
Close vs HL/2 Evaluate results differ and Plot opens the HL/2 pane.

## Findings ledger

- **F-1 (fixed 54544c2)** — the Input Series picker on 11 optimizers was
  cosmetic: no loader read `series`, so HL/2 / OHLC/4 / Heikin / Log runs
  were plain-close runs.
- **F-2 (fixed 555eaf2)** — Plot loaded the full preset layout and piled the
  indicators onto price, even for metric research (Z on P/FFO plotted on close,
  label said "(Charts: on close)").
- **F-3 (fixed e44bc93)** — Plot was disabled or silently refused for pair rows
  on 10 optimizers (`sendConfigToCharts` dropped "/" tickers).
- **F-4 (fixed e44bc93)** — MA Cross "Indicator × MA" Plot dropped the MA (and
  sent nothing for the Momentum source).
- **F-5 (fixed d3613c9)** — Pair Optimizer had no Plot at all.
- **F-6 (fixed d3613c9)** — Pattern / Levels pair hits opened leg A's price
  chart or the Pairs page instead of the ratio.
- **F-7 (known, not fixed)** — Z-score of a yield metric: the optimizer inverts
  yields (cheap = low z), the Charts z-score of the raw yield is not inverted.
  Entry dates are the same; only the z sign on the pane is flipped.
- **F-8 (known, not fixed)** — Universal `fund.*` signals run on per-ticker
  resolved fundamental series (pattern keys); the research view shows price +
  the entry markers for them.
- **F-9 (known)** — derived research panes (RSI/ROC/Momentum of price) are
  computed from the chart's close series; the MA Cross engine uses
  dividend-adjusted closes, so values near ex-dividend dates can differ
  slightly. (Price-variant panes use the same adjusted basis as the engines.)

### §5 sweep — static audit findings (2026-10-08) — all fixed in the sweep commit

Fix notes:
- F-10: basket loader → buildBasketOhlc/getBasketOhlc (same path as Levels).
- F-11: lib/universeDefaults growthMetric → "FY2 FFO Growth".
- F-12: /api/peer-relative reads through `encodedMetric` (stored OR derived).
- F-13/F-14: `useFrequency(..., allowed)` — Range D/W/M only; pair modes offer
  only what the engine runs (daily; D/W/M on Slow Stoch / HARSI) and snap to it.
- F-15: lists extended (FY1 multiples, LTM / FY1 yields, cap rate, growth);
  Pair Opt / PCA availability = stored in ANY ticker or derivable
  (`isMetricBacked`); fetchWorkbookData resolves derived metrics lazily.
- F-16: Pattern Screener timeframe picker (daily / weekly / monthly bars).
- **F-17 (new, fixed)** — "FFO/AFFO Yield LTM/FY2" were never stored for ANY
  ticker and "Implied Cap Rate" doesn't exist (the row is "Implied cap rate"):
  Z / Pair Opt / P/D / PCA / Universal "FFO yield cheap" silently loaded
  nothing. Now derived in shared/derivedMetrics (estimate ÷ price on price
  dates; alias for the cap rate), so every loader resolves them.

- **F-18 (fixed)** — Universal pair sweep paired only within a subindustry even
  for a hand-picked basket (UDR/IRT/INVH → 1 pair; verify-screeners SP-6p).
  A basket universe now pairs all members; new "all (no cohort)" option.

Original findings:

- **F-10** Pattern Screener basket scope throws on every basket
  (`computeBasketSeries` returns an object; `filterFiniteValues` calls `.filter`).
- **F-11** Premium/Discount default growth metric is "FFO FY1" (an estimate
  level, not a growth series; lib/universeDefaults stub) → meaningless growth gap.
- **F-12** Premium/Discount growth "Sales LTM YoY%" is a computed-on-read metric;
  /api/peer-relative reads raw[metric] → always empty.
- **F-13** Range Optimizer W/D and M/D silently run daily; Plot sends W/M to Charts.
- **F-14** Pair/pairCombo modes force daily on Dual MA, RSI Regime, Z, Momentum,
  ROC, Slow Stoch (W/D), HARSI (W/D) while the frequency picker stays visible
  (TVA / Combo / Osc / MA Cross / Range hide it).
- **F-15** Metric pickers narrower than the data: Z (no FY1 multiples, estimates,
  growth), Pair Opt (same; availability judged from the FIRST ticker only),
  P/D (no P/AFFO LTM, yields, FY1, cap rate; no FY1 AFFO Growth), PCA (FY2 only).
  FY1 multiples are computed only in getMetricSeries — the raw-tuple loaders
  these pages use need that too.
- **F-16** Pattern Screener has no timeframe picker (always daily).
