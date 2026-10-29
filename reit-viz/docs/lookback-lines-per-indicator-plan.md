# Lookback-window hover lines — per-indicator toggles (Charts tab) — plan

_Drafted 2026-10-29 (HEAD da90471). Status: **EXECUTED 2026-10-29 — P0 + P1 + P2 + P3 built**. See §5._

## 0. Ask (user's words)

> "build a plan to make the indicators' lookback window lines appear on hover on the charts tab?
> can you have it so it toggles on and off for every indicator being applied?"

## 1. What exists today (so the plan builds on it, not beside it)

The feature shipped on 2026-07-25 (014e45c) and is ON by default:

| Piece | Where | Behaviour |
|---|---|---|
| Primitive | `lib/lookbackWindowPrimitive.ts` (`LookbackEntry {bars,color,label}`) | On crosshair hover: one dashed vertical line **N bars behind the crosshair** per entry, in the indicator's colour, labelled at the top (`RSI −14`), plus a faint band across the longest window |
| Master switch | `ActiveIndicators.showLookbackWindow` (per pane; `undefined` = on, `false` = off); panel `toggle-lookback-window` ("Lookback window lines on hover") | All-or-nothing per pane |
| Main-chart entries | `ChartPane.tsx` ~4445–4505 | MA lines (`getMaLines`, each period × freq), built-in instances RSI / Bollinger / ATR / ROC / Stochastic (`kPeriod`), rolling Mean, every registry instance whose resolved params have a `period` or `window` key; spans scaled by compute-freq (W/M) and by the pane's display frequency |
| Sub-chart routing | `subLookback` (~5746) → `SubIndicatorChart lookbackEntries` | Autocorr-on-RSI and derived overlay panes (`ovl:` RSI/ROC/MACD/autocorr/zscore/pctrank) draw their window on the SOURCE sub-chart |
| Pairs parity | `pages/Pairs.tsx` ~2985 | Same master switch, same families |
| Per-instance override-off model | `IndicatorInstance.labelsOff` / `priceLineOff`, `MaLine.labelsOff` / `priceLineOff`; panel buttons **L** / **P** per MA line (`MaRow` ~449) and per instance (`InstanceRows` ~665, testids `inst-labels-<key>-<i>` / `inst-pxline-<key>-<i>`) | The exact pattern a per-indicator lookback toggle should copy |

So "appear on hover" already works whenever the master switch is on and the indicator has a
`period`/`window`. What is missing:

1. **No per-indicator control** — one switch per pane only.
2. **Coverage gaps** — indicators whose window isn't named `period`/`window` draw nothing: built-in
   **MACD** (fast/slow/signal), **OBV**/**HA** (no window — correct), registry **MACD S/R**
   (`fast/slow/signal`), **Ichimoku** (`conv/base/spanB`), **Keltner/Donchian** (have `period` ✓),
   **PSAR/Supertrend** (`period` ✓ / none), **Kalman** (`window` ✓), **TD Sequential/TDST**
   (none — correct), **Vortex/Choppiness/VHF** (`period` ✓), **TTM Squeeze** (`length`), **ADX**
   (`period` ✓), **Aroon** (`period` ✓), **Slow Stoch** (`kPeriod`), **Hurst/half-life** (`window` ✓).
3. **Discoverability** — nothing in the panel shows WHICH indicators contribute a line.

## 2. Target design

### 2.1 State (same override-off semantics as labels / price line)

- `IndicatorInstance.lookbackOff?: boolean` (lib/indicatorInstances.ts) — hides THIS instance's
  hover line(s). Absent = shown. Autosaves with `indicatorsMap`; old saves unchanged.
- `MaLine.lookbackOff?: boolean` (ChartPane `MaLine`, carried through `getMaLines`).
- `ActiveIndicators.meanLookbackOff?: boolean` for the rolling-mean band (not an instance).
- Master `showLookbackWindow` stays the pane-wide kill switch. Precedence: master off → nothing;
  master on → every entry except those flagged off.

### 2.2 Panel controls (Charts tab = `IndicatorsPanel`, shared by Pairs/Correlation/Macro)

- A third per-row button **W** next to **L** / **P**, same look (line-through + 40 % opacity when
  off), tooltip "Hide/Show this indicator's hover lookback line (N bars)". Testids
  `inst-lookback-<key>-<i>` (instances, built-in + registry) and `ma-lookback-<type>-<i>` (MA lines).
  Rows whose indicator has no window render the button disabled with tooltip "no lookback window".
- The master row gains two tiny links: **all** / **none** (`lookback-all` / `lookback-none`) that
  clear / set `lookbackOff` on every current instance + MA line + mean in that pane.
- The master label shows the live count: "Lookback window lines on hover · 5 of 7 indicators".
- Sidebar "Current Layout" chips: unchanged (badges already list the indicators).

### 2.3 Coverage: let a registry def declare its window

- `IndicatorDef.lookback?: (p: Record<string, number>) => number | number[] | null` — optional.
  The entry builder calls it when present, else falls back to today's `period`/`window` rule.
  Declare it on: `macdsr` / `macdsrosc` (`[slow, slow + signal]` — two lines, "MACD slow" and
  "signal"), `ichimoku` (`[conv, base, spanB]`), `ttmsqueeze` (`length`), `slowstoch` (`kPeriod`),
  `supertrend` (`period`), `kalman` (`window`, already), `indresp` (`period`), `pctlbands` /
  `prpctl` (`window` ✓). Defs with no window return `null` (TD family, PSAR).
- Built-in MACD: entries `[slow, slow + signal]` in `IC.macd_line` (both main chart, since MACD
  windows over price) — today MACD contributes nothing.
- Entry labels carry the instance label so two RSIs read apart: `RSI 14` / `RSI 21`.

### 2.4 Where the lines draw

Unchanged: windows over PRICE draw on the price pane; windows over another indicator's values
(autocorr-on-RSI, `ovl:` panes) draw on the source sub-chart. Optional (phase 3): a per-pane
"mirror on own sub-pane" switch so an RSI's 14-bar line also shows on the RSI sub-chart — the
`SubIndicatorChart lookbackEntries` prop already exists, so this is routing only.

### 2.5 Builders to update (one flag check each)

`ChartPane.tsx` main loop (MA lines, built-in instances, mean, registry), `subLookback`,
`SubIndicatorChart` (entries passed in), `pages/Pairs.tsx` parity block, `lib/bandIndicators.ts`
(no lookback there today — leave). The hand-off descriptors (`chartIndicatorHandoff`) don't carry
the flag (research rows always arrive with the line on).

## 3. Phases

| Phase | Scope | Verify |
|---|---|---|
| **P0 state + builders** | `lookbackOff` on instances / MA lines / mean; skip in all four builders; `IndicatorDef.lookback` + the declarations in §2.3; built-in MACD entries | pixel-probe (memory 014e45c recipe): hover at logical L, read the column at `logicalToCoordinate(L − period)` for the indicator colour; flag off → colour absent while the other indicator's line stays; MACD line appears at `L − 26` |
| **P1 panel** | W buttons, all/none, live count, disabled state for no-window rows | testids above; toggling W flips the pixel probe; master off hides all; reload keeps flags (autosave) |
| **P2 Pairs/Corr parity** | same W buttons act on Pairs (shared panel) + its builder | Pairs ratio pane probe |
| **P3 optional** | mirror-on-own-pane switch | sub-chart bbox pixel probe |

Size: P0 ≈ 120 lines, P1 ≈ 90, P2 ≈ 20. One deploy; prod-verify after per
[[verify-prod-after-every-deploy]].

## 4. Decisions taken (flag if you disagree)

1. Keep the existing pane-wide master switch as the kill switch; per-indicator flags are
   override-OFF (default on), exactly like the L / P buttons — no new "on" list to maintain.
2. Lines for price-windowed indicators stay on the price pane (that is where the window is);
   mirroring onto the indicator's own sub-pane is optional P3.
3. MACD gets two lines (slow, slow + signal) rather than one, because the signal line's value
   depends on `signal` more MACD values.

## 5. Build log

### 5.1 What was built (2026-10-29)

| Piece | Where |
|---|---|
| State flags | `IndicatorInstance.lookbackOff` (lib/indicatorInstances.ts, kept by `sanitize`), `MaLine.lookbackOff` (getMaLines/setMaLines carry it), `ActiveIndicators.meanLookbackOff`, `IndicatorOverlay.lookbackOff` (ChartPane.tsx). All override-OFF, absent = shown, autosave with the indicators map; old saves unchanged. |
| Shared builder | ChartPane.tsx exports `lookbackWindowsForInstance(indKey, inst, chartFreq)` → `{bars,label}[]`, `buildLookbackEntries(ind, {chartFreq, baseFreq?, paneBarMult?, colors})` → `{entries, total, off}`, `setAllLookbackOff(ind, off)`. ChartPane's main loop, `subLookback` (autocorr now per instance, overlays skip `lookbackOff`) and Pairs' block all call it — the three inline copies are gone. |
| Coverage | `IndicatorDef.lookback?: (p) => LookbackSpec \| LookbackSpec[] \| null` (`LookbackSpec = number \| {bars,label?}`). Declared on `macdsr`/`macdsrosc` ([slow, slow+signal "sig"]), `ichimoku` (conv/base/spanB), `ttmsqueeze` (length), `slowstoch` (%K = kPeriod+slowing−1, %D adds dPeriod−1), `keltner` ([period, atrPeriod "ATR"] when they differ). Built-in MACD contributes [slow, slow+signal] (`MACD`, `MACD sig`). Multi-instance registry params now give one line per value. Weekly/monthly compute-freq instances get a ` W`/` M` label suffix. |
| Panel | **W** button beside L / P in `MaRow` (`ma-lookback-<type>-<i>`) and `InstanceRows` (`inst-lookback-<key>-<i>`, `data-lookback-bars="26,35"`, disabled + "No lookback window" for OBV/PSAR/TD…); `mean-lookback` on the rolling Mean header; `ovl-lookback-<id>` on pane-overlay chips (RSI/ROC/MACD/autocorr/zscore/pctrank on an indicator). Master row (`lookback-window-row`, `data-lookback-shown/-total`) shows "· N of M" (`lookback-count`) and **all** / **none** links (`lookback-all` / `lookback-none`, hidden while the master is off). |

### 5.1b P3 — mirror on own sub-pane (built on the user's follow-up go, same day)

| Piece | Where |
|---|---|
| Flag | `ActiveIndicators.lookbackMirror?: boolean` — **default ON** since the user's follow-up (absent = on, `false` = off, same convention as `showLookbackWindow`; autosaves with the pane). Shipped as default-off first, flipped the same day. |
| Charts | `subLookback` (ChartPane) adds, per base sub-pane desc, `lookbackEntriesForInstance(baseId, inst, {chartFreq, colors})` for every instance in that pane group (per-instance `lookbackOff` honoured, `ovl:` panes skipped) → `SubIndicatorChart lookbackEntries`; the parent crosshair already drives each sub-chart's primitive. |
| Pairs | `PairsSubIndicatorChart` gains a `lookbackEntries` prop + its own `LookbackWindowPrimitive` on the first series, hover from `handleParentCrosshair` (`param.logical`, shared spacer axis) and its own crosshair; `pairsSubLookback` useMemo at page level keyed on the MEMOIZED `subPaneDescs` (not the per-render `subPanes` filter — a fresh array would rebuild every sub-chart each render). |
| Panel | Switch "Also on indicator sub-panes" (`toggle-lookback-mirror`) under the master row, shown while the master is on. |
| Shared | New `lookbackEntriesForInstance` + `lookbackColorFor` / `lookbackSuffix` helpers in ChartPane; `buildLookbackEntries` uses them. |

Probe addition: hover the price pane, read the RSI sub-chart canvas (`window.__subCharts`, which
Pairs sub-charts also register in) at L−14. The RSI series is the same purple and crosses the
sampled column, so the sub-chart has a floor (~14–18 hits); the line is judged relative to it
(on ≥ floor+30, off ≤ floor+6). Local: Charts 18 → 91 → 18 (W off also kills the mirror);
Pairs 14 → 49 → 14. Suite now **34 / 34** locally.

Prod (commit 6290cc3, deploy run 40850202969 success, https://45.63.20.126, every non-GET /api
aborted — 4 blocked, zero writes): **34 / 34**, identical hit counts (Charts sub-chart 18 → 91 → 18,
Pairs 14 → 49 → 14).

Default flipped to ON: probe now asserts the switch is checked on a fresh profile (Charts + Pairs)
and measures the floor with the mirror turned OFF first — **36 / 36** locally and **36 / 36** on prod
(commit ca5b6aa, deploy run 40852066110 success, 4 blocked writes, zero writes).

### 5.2 Verification

`verify-lookback-lines.mjs [BASE]` (prod-safe: every non-GET /api aborted). Pixel probe: hover the
price pane at logical L (via `window.__chartsPanes` / `window.__pairsCharts`), read the pane canvas
column at `logicalToCoordinate(L − bars)` for the indicator colour (dashed 1px line ⇒ ~h/2 hits;
off ⇒ 0).

Local (editable client on 5210 over the prod API, Docker 5001 down): **26 / 26**.
RSI on → W button, bars 14, count 1 of 1, 178 colour hits at L−14; W off → line-through, 0 of 1,
0 hits; SMA 50 line at L−50 (92 hits) while RSI stays off; none → 0 of 2 and SMA gone; all → 2 of 2
and RSI back (171); master off hides all/none + lines; MACD built-in → bars 26,35 with both lines on
the price pane (55 / 50 hits); Ichimoku 9,26,52; MACD S/R 26,35; OBV W disabled; Pairs: same row,
RSI line 317 hits → W off 0 hits. Reload persistence is SKIPPED by the harness (nothing persists
under `?kiosk=1` with writes blocked) — the flag rides the same instance object / `sanitize` path as
the shipped `labelsOff`, so it serializes identically.

Prod (commit 9275492, deploy run 40848054762 success, https://45.63.20.126 with every non-GET /api
aborted — 4 blocked, zero writes): **26 / 26**, identical hit counts to local (RSI 178 → 0, SMA 92,
MACD 55 / 50, Pairs 317 → 0).
