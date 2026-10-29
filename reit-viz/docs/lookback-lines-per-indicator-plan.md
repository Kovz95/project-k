# Lookback-window hover lines — per-indicator toggles (Charts tab) — plan

_Drafted 2026-10-29 (HEAD da90471). Status: **PLAN — awaiting go**._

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

_(empty)_
