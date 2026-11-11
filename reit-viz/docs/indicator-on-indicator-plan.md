# Indicator-on-indicator plan

**Goal:** apply any indicator to any other indicator's output line on Charts.
Examples: RSI on ADX, HARSI on ADX, Z-score on CCI, MACD on +DI, RSI on a
Z-score of ADX.

Status: **P0 DONE** 1b305d9, **P1 DONE** fb29340, **P2 + P3 DONE** 2026-11-11
(verify-ind-on-ind.mjs 56/56 local). P2: registry def `harsi` (lib/harsi
engine, parity-checked), lines HARSI RSI / %K / %D + HA candles of the RSI
line. P3: overlay type `reg:<defId>` for every sub-pane registry def except
indresp / trendtemplate / harsimtf (need price); params editor; tagged
"(1-line input)" unless worksOnCloseOnly. Band hosts (lib/bandIndicators):
fixed a self-recursive `register` that broke every registry band after its
first series, added sourceLine + zscore/pctrank + reg: overlays there.
**P4 DONE** 2026-11-11 (verify-ind-on-ind.mjs 74/74 local): overlay panes
publish their lines and are offered as sources ("↳ Z 63 on ADX / DMI · ADX"),
labels chain, depth cap 3 (MAX_OVERLAY_DEPTH; no Apply button / no source
entry at the cap), removing an overlay removes its chained dependents
(withoutOverlay at all 4 removal sites), chained panes slot under their
source pane (Charts + MiniChart), band hosts process overlays in chain order.
New overlays can't form cycles (a source must already exist); a malformed
cycle renders nothing (overlayDepth = Infinity). P1 shipped: Line dropdown in the overlay
form, editable line on overlay chips, sub-pane header "Apply indicator" button
(Charts; walls/MiniChart have no button yet). Per-row "Apply" entries in the
panel's indicator rows were skipped: the header button covers it. Decisions: HARSI on a 1-line input allowed; chaining (P4) included;
legacy overlays keep their first line + a "use <main>" chip button; OHLC
indicators on a 1-line input are tagged, not hidden.

---

## What exists today

Charts › Indicators panel › **Indicator Overlays** already does part of this
(`IndicatorOverlay` in `client/src/components/ChartPane.tsx:299`, UI in
`client/src/components/IndicatorsPanel.tsx:2266`).

- **Sources:** every active sub-pane indicator, including the instance panes
  (`rsi#i2`) and all registry sub-pane indicators (ADX, CCI, Williams %R, ...).
- **Types (14 MAs plus 9 others):** all 12 MAs, Bollinger, Mean ± σ and
  Stochastic draw ON the source pane. RSI, ROC, MACD, Autocorr, Z-Score and
  Percentile Rank each get their own pane (`PANE_OVERLAY_TYPES`, `ovl:<id>`
  sub-chart keys).
- **How the source series is picked:** each sub-pane publishes its *first
  registered series* through `onPrimaryData` (`ChartPane.tsx:2030`). Overlay
  panes read it from `subPrimaryRef` (`ChartPane.tsx:6401`).

### Gaps

1. **Wrong line on multi-line indicators.** The ADX def registers +DI, then
   −DI, then ADX (`indicatorRegistry.ts:289-291`). So **"RSI on ADX" today
   actually computes RSI on +DI**, and the title says "on ADX / DMI". The same
   problem hits every multi-line source: MACD (line vs signal), Stoch (%K
   only), Aroon, Vortex, TTM Squeeze and others. The user can't choose a line.
2. **Few target types.** Only the 6 own-pane types above. You can't run CCI,
   Williams %R, Slow Stoch, HARSI, Hurst, Efficiency Ratio, Robust Z, etc. on an
   indicator.
3. **HARSI isn't a Charts indicator.** Only "HARSI MTF deciles" (`harsimtf`) is
   in the registry. Plain HARSI (`lib/harsi.ts` `harsiCompute`) appears only on
   the Oscillators page and in screeners. So it can be neither source nor target.
4. **No chaining.** Overlay panes aren't offered as sources, so "RSI on Z-score
   of ADX" isn't possible.
5. **Discoverability.** The feature sits in a collapsed "Indicator Overlays"
   section. Nothing on an indicator's own row says "apply to this".

---

## Design

### Core idea: named output lines + a generic "run def on series" path

1. **Named outputs.** Each pane indicator declares its output lines:
   `outputs?: { key: string; label: string }[]` on `IndicatorDef`, plus
   `primaryOutput` (ADX → `adx`, MACD → `macd`, Stoch → `k`, Aroon → `osc`, ...).
   Each line's key goes through `ctx.register(series, key)`. Single-line defs
   need no change: their one series becomes `value`.
2. **Publish all lines.** `onPrimaryData(type, data)` becomes
   `onSourceData(type, { [lineKey]: data })`. `subPrimaryRef` becomes
   `Map<paneKey, Record<lineKey, series>>`.
3. **Overlay gains a line and generic params:**
   ```ts
   interface IndicatorOverlay {
     ...existing
     sourceLine?: string;              // absent = legacy first series (unchanged render)
     params?: Record<string, number>;  // for type "reg:<defId>"
   }
   ```
4. **Generic registry target `reg:<defId>`.** Any registry pane def can run on
   the source line by turning it into bars (`o=h=l=c=value`) and calling
   `def.renderPane`. That's the same trick ChartPane already uses for ratio
   panes (`ChartPane.tsx:1644`). This gives about 40 target indicators with no
   per-indicator code.

### Indicators that need high/low data

An indicator line has one value per bar. For indicators that read high/low
(Stoch, CCI, Williams %R, ADX, Aroon, Vortex, Choppiness, HARSI candles), we
pass high = low = close = the line value. TradingView does the same for
"indicator on indicator". Effects:

- **Stochastic / Williams %R / CCI:** fine. They become the close-only form
  (StochRSI-style).
- **ADX / Vortex / Choppiness / Aroon:** they run, but their meaning degrades.
  Each pane title gets an **"(1-line input)"** tag so it isn't mistaken for the
  real thing.
- **HARSI:** HARSI turns RSI into Heikin-Ashi candles. On a 1-line input it
  first takes RSI of the line, then builds HA candles from that RSI. The candle
  bodies are valid. The wicks shrink, because HA high/low fall back to max/min
  of open/close. Visually it's an HA-smoothed RSI of the source, which is the
  useful reading of "HARSI on ADX".

Defs flagged `worksOnCloseOnly` get no tag. The others are tagged.

---

## Phases

### P0: Pick the correct line (bug fix, small)
- Add `outputs` / `primaryOutput` to the multi-line registry defs (ADX, Aroon,
  Vortex, TTM Squeeze, Slow Stoch, DeMarker/TD-REI if multi-line, PRPCTL,
  BB %B/Width, MACD-SR osc) and to the built-ins (MACD, Stoch).
- Extend `register` / `onPrimaryData` to carry the line key. Publish every line.
- **New** overlays default to `primaryOutput`, so RSI on ADX means RSI on the
  ADX line.
- **Existing saved overlays** have no `sourceLine` and keep the first-series
  behaviour, so saved workspaces don't silently change. Their chip shows a
  one-click "switch to ADX line" hint. (Open question 3 below.)
- Pane title names the line: `RSI14 on ADX 14 · ADX` / `· +DI`.

### P1: Line picker in the UI
- Indicator Overlays: when the source has >1 output, a second "Line" dropdown
  appears (ADX ▸ ADX / +DI / −DI; MACD ▸ MACD / Signal / Histogram).
- Each sub-pane indicator row in the panel, and the pane's ⋯ menu, gets an
  **"Apply indicator to this…"** entry that opens the overlay picker
  pre-filled with that source.
- Existing overlay rows can edit their line.

### P2: HARSI as a Charts indicator
- New registry def `harsi` (category Oscillators) wrapping `harsiCompute`.
  Params mirror the Oscillators page (RSI length, smoothing, stoch length/%K/%D).
- Outputs: HARSI RSI candles (CandlestickSeries on the RSI scale), HA close
  (`primaryOutput`), %K, %D. Ref lines at ±20/±30 as on the Oscillators page.
- Parity test: series match `harsiCompute` used by the Oscillators page for
  the same ticker and params.
- Needs instances, freq (W/M), hiddenParts, lookback, colorKeys and
  IndicatorChips label, like every other def.

### P3: Any registry indicator as a target
- Overlay type list gains a "Registry indicators" group with every
  `PANE_INDICATORS` def plus `harsi` → type `reg:<id>`, params editor from
  `def.params` (same controls as the main indicator rows).
- Rendering: the `ovl:` branch at `ChartPane.tsx:1259` calls
  `def.renderPane(ctx, barsFromLine(src), resolveParams(def, {params}))`.
  Instance colours, ref lines and register all work through the existing ctx.
- Keep the 6 hand-coded own-pane types (no change for saved state). The
  generic path covers everything else, including RSI/Z/PctRank via registry
  if desired later.
- Lookback lines: reuse `def.lookback` for `reg:` overlays.

### P4: Chaining
- `ovl:<id>` panes publish their lines too, and the Source list includes them
  ("Z 63 on ADX").
- Cycle guard: an overlay can't take as source itself or any of its
  descendants. Max depth 3. Render in dependency order: a source pane
  publishes before its dependents read it. Today that's the same frame via
  `subPrimaryRef` plus a re-render tick. Verify there's no one-frame-stale
  flash.
- Removing a source removes (or orphan-flags) its dependents with a toast.

### P5: Persistence + surfaces
- `indicatorOverlays` already lives in `ActiveIndicators`, so workspaces,
  presets, layout undo, duplicate pane, wall templates and indicator sets carry
  the new fields with no new storage keys. Check `stripForSave`
  (`ChartPane.tsx:683`) keeps `sourceLine` / `params`.
- Surfaces that render `ovl:` panes: Charts (ChartPane), chart walls /
  MiniChart (`components/pairs/MiniChart.tsx`), IndicatorChips. Audit the ~22
  IndicatorsPanel surfaces (see indicators-panel-parity memory) and make sure
  each either renders overlays or hides the section. No dead controls.
- Wall sync (W1–W6): an overlay applied with "Apply to all panes" copies to
  every tile, and source keys are resolved per tile.

### P6: Verify
- Unit (vitest): `RSI on ADX` series == `computeRSI(computeADX(bars).adx)`.
  `+DI` line selection is correct. HARSI parity with the Oscillators page.
  Cycle guard. A legacy overlay with no `sourceLine` renders the same series
  as before.
- Probe `verify-ind-on-ind.mjs` (5001 baked build, then prod): add ADX → apply
  RSI → check the title and the last value vs an API-computed expectation.
  Switch to the +DI line. HARSI on ADX renders candles. Chain Z → RSI. Save a
  workspace, reload, confirm restore. Walls: apply to all tiles.
- Load a saved workspace that has an existing ADX overlay and confirm it's
  unchanged.
- verify-fit + clip detector on Charts with 4+ overlay panes.

---

## Size / order
P0+P1 ≈ small–medium (fixes the misleading behaviour and is useful alone).
P2 ≈ medium. P3 ≈ medium (most leverage). P4 ≈ small–medium. P5/P6 run
alongside each phase. Ship P0+P1 first, then P2+P3 together, then P4.

## Open questions
1. HARSI on a 1-line input = HA-smoothed RSI of that line (no real wicks).
   OK, or should HARSI only accept price as input?
2. Include chaining (P4), or stop at one level?
3. Existing saved "RSI on ADX" overlays are really on +DI. Should we keep
   them as-is with a hint (planned), or switch them silently to the ADX line?
4. Tag ADX/Vortex/etc. on a 1-line input with "(1-line input)", or hide those
   from the target list entirely?
