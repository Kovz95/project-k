# Indicator Response (price-response-vs-own-history) — Plan for reit-viz

**Goal:** bring the "Indicator Response" family from the Stock-market-alert-app into
reit-viz as (1) a chart indicator that plots the response percentile / ratio under
price, (2) an on-chart view of the **past comparable legs** the current reading is
being compared against, and (3) a screener column so the universe can be ranked by it.

**Date:** 2026-10-22 · **Status:** 🚧 Phases 0–3 built on branch `feat/indicator-response` (2026-10-22): `lib/responseAnalog.ts` engine + input resolver, `indresp` pane indicator + `indresplegs` price overlay (registry, category "Transforms"), `components/ResponseLegsPanel.tsx` mounted in the Charts bottom strip (toggle "Response Legs"; follows the active pane's `indresp` instance, else its own header controls; row click focuses the chart on that leg), catalog signal `tech.ind_response` (4 presets) + chart hand-off. `verify-response-analog-engine.mts` 30/30 PASS; `tsc` clean; production build OK. Phase 4 built 2026-10-22 on `feat/indicator-response-hover`: the panel follows the chart crosshair (toggle "Follow cursor", default on), a bar can be pinned, and "Show on chart" writes `barsAgo` into the `indresplegs` overlay (new param "As of (bars ago)", adds the overlay if absent) so the A1…An markers re-point to that bar with an "as of pN" square marker. The ★ row gets forward returns when evaluated at a past bar. Probe P-8 (past-bar detail = series at that bar) PASS; 32/32 total. **Review fixes 2026-10-22** (`fix/indicator-response-review`): auto reversal is now a trailing-`history`-bar std-dev (causal, no repaint, surface-independent) in BOTH engines; the panel computes on the pane's own bars + the driving instance's compute frequency (weekly/monthly resample) and `barsAgo` is only compared when frequencies match; "Show on chart" takes params/freq from the `indresp` instance; hourly hover works; catalog detect treats a missing percentile as out-of-zone (first qualifying bar fires) and presets pin an explicit reversal; probes 37/37.

**Reference implementation (already live in the alert app):**
`Stock-market-alert-app/indicator/response_analog.go` (engine, 300 lines, Go) and
`apps/grpc/price_service/response_analogs.go` + `apps/ui/web/app/scanner/_components/ResponseAnalogPanel.tsx`
(the analog table UI). Port the engine line-for-line to TypeScript; the maths is
small and fully specified in the Go file's package comment.

---

## What it is (one paragraph, so the plan is self-contained)

Run a causal zigzag over an input indicator (HARSI RSI, RSI, Stoch %K, …) to split it
into **legs** between confirmed pivots (a pivot confirms once the series retraces
`reversal` from its extreme; `reversal` = 0 means auto = 1 × std-dev of the input).
At bar *i* the leg in progress has moved `M` indicator units from its pivot and price
has moved `cur` % (signed in the leg's direction: positive = price followed the
indicator). The **analogs** are completed legs in the same direction within the last
`history` bars whose total size reached ≥ (1−`tol`) × `M`; for each, price's move is
sampled at the **first bar where that leg had covered `M`** (like-for-like). Outputs:
`pctile` = rank of `cur` among the analog responses (0 = price responded less than
ever, 100 = more than ever), `ratio` = `cur` / median analog response, plus
`legMove`, `legBars`, `legDir`, `pricePct`, `analogs` (count). Non-repainting: only
pivots confirmed on or before bar *i* are used.

---

## Current landscape (from code audit of reit-viz, 2026-10-22)

| Concern | Where it lives today | Implication |
|---|---|---|
| Chart indicators | `client/src/lib/indicatorRegistry.ts` — one `IndicatorDef` per indicator (`params: IndicatorParam[]` numeric-only, `renderTarget: "pane"|"overlay"`, `renderPane(ctx, bars, p)` / `renderOverlay`), compute fns in `lib/indicators.ts` / `lib/quantIndicators.ts`, colors in `lib/chartColors.ts` | New indicator = registry entry + compute fn + color keys. **No ChartPane edits needed** (header comment of the registry). |
| Markers on price | `CUSUM_CP` entry (`indicatorRegistry.ts` ≈ L863) draws an invisible carrier line at closes and `createSeriesMarkers(carrier, …)` | Exact pattern to reuse for marking analog legs on the price chart. |
| Multi-instance + frequency | `lib/indicatorInstances.ts` (`IndicatorInstance.params`, `freq: chart|weekly|monthly`), `resampleIndicatorBars` | Comes free: registry indicators get D/W/M resampling and per-instance params automatically. |
| HARSI | `lib/harsi.ts` (`computeHarsi` → `rsi`, `stochK`, `stochD`, centred ±stochFit) — used by `HarsiOptimizer`, `EvaluatorPanel`, `harsiSignals`. **Not a chart-pane indicator today** (no `harsi` in the registry / ChartPane). | The input selector must call `computeHarsi` directly; nothing to reuse on the chart side. |
| Indicator-on-indicator | `IndicatorOverlay` (`ChartPane.tsx` L297) only supports a fixed set of overlay types (`PANE_OVERLAY_TYPES`: rsi/roc/macd/autocorr/zscore/pctrank) on a `source` pane | Too narrow for a transform whose *input* is another oscillator; use a numeric `options` param on the def instead (see Phase 1). |
| Similar-setups precedent | `components/ChartsSimilarSetupsPanel.tsx` — a collapsible in-Charts panel with a matched-dates table + forward returns | Closest existing UX for "show me the comparable history"; mirror its layout for the analog table. |
| Screeners | `pages/UniversalScreener.tsx` (+ `lib/screenFiring.ts` firing helpers, `verify-screeners-engines.mts`) | A ranked column per ticker is the natural fit; firing-style "signals" (percentile crossed below 20) can reuse `buildFiringInfo`. |
| Docs style | `docs/*-plan.md` (Goal / Date / Status / landscape / phases / verify) | This file follows it. |

---

## Phase 0 — Engine port (pure TS, no UI)

*New file: `client/src/lib/responseAnalog.ts`.*

1. Port `runResponseAnalog` from Go. Signature:
   ```ts
   export type ResponseAnalogParams = { history: number; reversal: number; reversalMult: number; tol: number; minAnalogs: number };
   export type ResponseAnalogOut = { pctile; ratio; pricePct; legMove; legBars; legDir; analogs: (number|null)[] };
   export function computeResponseAnalog(input: (number|null)[], closes: number[], p: ResponseAnalogParams): ResponseAnalogOut;
   ```
   NaN → `null` in outputs (house convention, see `HarsiOutput`).
2. Port the detail snapshot too (`ResponseAnalogDetailAt`): returns the current leg
   (`legStart`, `bar`, `dir`, `move`, `bars`, `pricePct`, `pctile`, `ratio`, `median`)
   and `analogs: { start, end, sample, indMove, respPct, fullPct }[]` for one bar.
   Both share one engine function with a `detailAt` argument, exactly as in Go.
3. **Input resolver** `resolveResponseInput(bars, source, period)`:
   `close` → closes; `rsi` → `wilderRSI` (`lib/rsi.ts`); `harsi_rsi` / `harsi_k` →
   `computeHarsi(...).rsi` / `.stochK`; `stoch_k` → `computeSlowStochastic`;
   `willr` → `computeWilliamsR`; `cci` → `computeCCI`; `cmo` if present (else skip).
   Keep the list small and explicit; it is the only place that knows about sources.
4. **Tests** (vitest is not set up in this repo; follow the `verify-*-engines.mts`
   precedent): `verify-response-analog-engine.mts` builds the same triangle-wave
   synthetic the Go test uses (`synthLegs(4, 10, 20, [4,5,6,7], 0.5)`) and asserts
   pctile 0, ratio 0.5/2.75, 4 analogs, plus a causality check (truncate the series,
   values must not change). Cross-check one real ticker against the alert app's
   scanner value for the same date (O on 2026-10-21: HARSI RSI leg +33, price +3.6 %,
   median 7.9 %, pctile 12, ratio 0.46) — the two engines must agree to rounding.

## Phase 1 — Chart indicator (registry entry)

*Files: `lib/indicatorRegistry.ts`, `lib/chartColors.ts`.*

1. Add `RESPONSE_ANALOG: IndicatorDef` with `id: "indresp"`, `category: "Transforms"`,
   `renderTarget: "pane"`, `worksOnCloseOnly: true`, params:
   - `source` — `options` param: `{0: "HARSI RSI", 1: "RSI", 2: "HARSI %K", 3: "Slow Stoch %K", 4: "Williams %R", 5: "CCI", 6: "Close"}` (numeric values, per `IndicatorParam.options`),
   - `period` (default 14), `history` (default 500; `defaultByFrequency`: weekly 250, monthly 60),
   - `reversal` (default 0 = auto, step 0.5), `tol` (0.2, step 0.05), `minAnalogs` (3),
   - `show` — `options`: `{0: "Percentile", 1: "Ratio", 2: "Price move %", 3: "Indicator move"}` (which output line the pane plots).
2. `renderPane`: one `LineSeries` for the chosen output (pctile pane gets `refLine(20)` /
   `refLine(80)`; ratio pane gets `refLine(1)`), plus a faint second line for
   `analogs` count on the same pane? **No** — keep one line per pane; a second
   instance with `show = Indicator move` covers it (multi-instance is free).
3. Colors: `indresp_line`, `indresp_ref`, `indresp_leg`, `indresp_analog`, `indresp_current` in `chartColors.ts`.
4. `multiInstanceParam: "history"` so one pane can show 500- vs 1250-bar history as shaded copies, mirroring the autocorr precedent.
5. Because the registry drives the panel, **no edits** to `IndicatorsPanel.tsx`; verify the `options` dropdowns render for `source`/`show`.

## Phase 2 — "Past comparable legs" on the price chart

Two deliverables, both driven by the detail snapshot at the **last visible bar**
(or the crosshair bar when the user hovers — stretch, see Phase 4).

1. **Overlay markers** — a sibling `IndicatorDef` `id: "indresplegs"`, `renderTarget: "overlay"`,
   same `source/period/history/reversal/tol` params (the panel's copy-params affordance
   keeps them in sync; alternatively read the pane instance's params via `getInstances`).
   `renderOverlay`: invisible carrier line at closes (CUSUM pattern), then markers:
   - each analog's **start pivot** `A1…An` (arrowUp below bar for up-legs, arrowDown above for down-legs, `indresp_analog`),
   - each analog's **sample bar** (small circle, same colour) so the "price at match" point is visible,
   - the **current leg start** (`indresp_current`, text "leg"),
   - optional: a `LineSeries` segment from each analog's start→sample close (dashed) to show the price path that was measured. Use `LineStyle.Dashed`, `lastValueVisible:false`.
2. **Analog table panel** — `components/ResponseAnalogPanel.tsx`, modelled on
   `ChartsSimilarSetupsPanel.tsx` (collapsible, `useTableSort`, column filters):
   plain-English summary line (direction, leg size, bars, price %, median, percentile,
   ratio, n), then rows sorted weakest response first with the current leg (★) slotted
   at its rank; columns: #, leg start, leg end, full indicator move, bars to match,
   price at match, price over full leg, **and forward returns 1M/3M/6M from the sample
   bar** (reit-viz has the forward-return helpers in SimilarSetups — that is the one
   thing the alert app's panel lacks and the thing a viz app should add).
   Mount it in the Charts tab under the pane (same slot as Similar Setups) and gate it
   on an `indresp` instance being active on that pane. Clicking a row sets the chart's
   visible range to that analog's leg (`timeScale().setVisibleRange`).

## Phase 3 — Screener column

*Files: `pages/UniversalScreener.tsx` (+ its engine file), `lib/screenFiring.ts`.*

1. Add a **Response** metric family: `indresp_pctile`, `indresp_ratio`, `indresp_leg_move`,
   `indresp_analogs`, `indresp_leg_dir`, computed per ticker at the last bar with the
   screener's params (source, period, history, reversal) — expose the same `options`
   as the chart def so the two agree.
2. Firing semantics for alerts/"Screen this config": a signal fires on the bar where
   `pctile` first crosses below `lowThreshold` (default 20) with `legMove ≥ minMove`
   and `analogs ≥ minAnalogs`; direction = `legDir`. Feed `buildFiringInfo` so the
   Today / Recent filters and nightly alerts work unchanged.
3. Hand-off: row click → Charts with an `indresp` instance + the legs overlay enabled
   (use the existing `chartIndicatorHandoff.ts` mechanism).
4. Cost control: `history` 1250 on daily bars per ticker across the universe is the
   expensive case; the engine is O(bars × legs) and fine in a worker — run it in the
   existing screener worker path, not on the main thread.

## Phase 4 — Polish (optional, after 0–3 are verified)

- **Crosshair-driven detail**: when the user hovers a bar on the `indresp` pane, recompute
  the detail snapshot at that bar and re-point the markers/table ("what were the analogs
  *then*"). The engine is causal, so this is just `detailAt = hoveredIndex`.
- **Weekly/monthly**: nothing extra — instances resample via `resampleIndicatorBars`; just
  confirm `history` defaults per frequency feel right.
- **Pairs / ratio series**: `worksOnCloseOnly: true` already lets ratio panes feed
  synthesized bars; `source` should fall back to `close`-based inputs there.

---

## Verify

- `verify-response-analog-engine.mts`: synthetic tests + the O / 2026-10-21 cross-check against the alert app (values above).
- Headless drive (`verify-charts-qol.mjs` style): add `indresp` to a pane, assert the pane
  exists with ref lines, toggle `show`, enable `indresplegs`, assert ≥1 `A1` marker, open
  the panel and assert the ★ row and that row-click changes the visible range.
- Screener: add the Response family, assert the column sorts numerically and that the
  Today/Recent firing filters narrow the table.
- Prod: client-only deploy ("Deploy reit-viz to Vultr") suffices for Phases 0–2; Phase 3
  is also client-side unless the nightly alert runner (`server/alerts`) is given the new
  firing rule, in which case use the FULL deploy.

## Out of scope

- No server-side storage of legs; everything recomputes from bars client-side (same as every other registry indicator).
- No change to the alert app; it already has the feature and the two implementations are kept in sync by the cross-check test above.
