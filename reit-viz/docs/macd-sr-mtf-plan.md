# "MACD Support and Resistance MTF" (ChartPrime) — app-wide integration plan

_Drafted 2026-10-29 (HEAD 54e8aea). Status: **EXECUTED 2026-10-29 — P0 + P1 + P2 built** (see §6)._
_Source indicator: `reit-viz/This Pine Script™ code is subject.txt` (ChartPrime, Pine v6, MPL-2.0; copy in `docs/chartprime-macd-sr-mtf.pine`)._
_Precedent: the Trendlines v2 port (`docs/tv-trendlines-plan.md`) — same shape: pure engine → registry indicator → screens → alerts → as-of._

## 0. Ask (user's words)

> "can you add this as an indicator throughout the app? build a plan to integrate this"

"Throughout the app" is read the way the Trendlines v2 work defined it: every chart surface that
has the canonical Indicators panel, the technical screeners that scan for breaks, the chart
walls, the nightly alerts, and the as-of replay — not a new page.

---

## 1. What the script does (reference semantics)

Inputs: `fast 12`, `slow 26`, `signal 9`, source `close`, oscillator MA type `EMA|SMA`,
signal MA type `EMA|SMA`, two colours, timeframes `tf1` (chart), `tf2` (60 m, off), `tf3`
(240 m, off), `maxLevels 20` per timeframe, `showTfText`.

Per timeframe (`macdCalc`, computed inside the requested TF; higher TFs use `[1]` = the last
**closed** bar only, so nothing repaints):

1. `m = MA_osc(src, fast) − MA_osc(src, slow)`, `s = MA_sig(m, signal)`.
2. `up = crossover(m, s)`, `dn = crossunder(m, s)`.
3. `hi = highest(high, 6)`, `lo = lowest(low, 6)`, with the **bar time of that extreme**
   (`hiT`, `loT`).

Per chart bar (`processTF`), once per new TF bar (`isNew`):

4. On `dn` → add a **resistance** level at `hi`, anchored at `hiT`.
   On `up` → add a **support** level at `lo`, anchored at `loT`.
5. Keep at most `maxLevels` per TF (oldest dropped).
6. A level is **removed the bar price trades through it** — `low < lvl` for support,
   `high > lvl` for resistance, only for bars after the anchor (`time > startTime`). Wick-based,
   not close-based. Surviving levels extend to the current bar.

Drawing: line from the anchor to now (solid 1 px for TF1, dashed 2 px TF2, dotted 2 px TF3),
a diamond at the anchor, a right-edge label `price  [tf]`. Support = blue `#2962FF`,
resistance = orange `#FF6D00`.

MACD pane: signal line (2 px, coloured by `m > s`), MACD line hidden, fill between the two,
diamond at each TF1 cross, zero line, and a dotted 100-bar `highest/lowest(macd)` envelope.

**No alertcondition.** The only "event" the script has is a level being added (a cross) or
removed (a break); both are what we expose as signals.

---

## 2. What the app has today (inventory)

| Piece | Where | Relevance |
|---|---|---|
| MACD (bespoke sub-pane) | `lib/indicators.ts computeMACD` (EMA only), `ChartPane` `indKey="macd"`, multi-instance, freq-aware | Reuse the math; needs an SMA option for the Pine `sma_source` / `sma_signal` inputs |
| Indicator registry | `lib/indicatorRegistry.ts` (`IndicatorDef`, `renderOverlay` / `renderPane`, `params` incl. `options`, `defaultByFrequency`, `components`, `worksOnCloseOnly`) | One entry = Charts, Pairs, Macro, Correlation, walls, every LWC surface via `lib/bandIndicators` (see [[reit-viz-indicators-panel-parity]]) |
| Horizontal S/R levels | `lib/srLevels.ts detectSRLevels` (pivot clusters, touch scoring) → `lib/keyTechnicals.selectKeyLevels` | A different, *unrelated* level engine (clustered pivots). MACD S/R is a new **kind**, not a replacement |
| Break events shared across surfaces | `lib/keyTechnicals.ts` (`BreakKind = trendline\|level\|pattern`, `computeKeyTechnicals`, `walkForwardBreaks`) | Add a 4th kind `macdsr` here so Charts / Levels / Universal / walls agree on the same events |
| Levels & Trendlines screener | `lib/levelsScreenEngine.ts scanLevelsItem` (`kind: level\|trendline\|breakout\|pattern`, `status: broke\|intact\|forming\|failed`), page `/levels` | Add a "MACD S/R" scan toggle (broke + intact rows) |
| Universal Hit-Rate Screener | `lib/universalSignalCatalog.ts` (`tech.sr_break` = `breakSignal("level")`) | Add `tech.macdsr_break` (walk-forward) + `tech.macd_sr_cross` (level created) |
| Wall scan | `lib/wallScan.ts` (`WallScanKind` sr-break / sr-intact …) | Add `macdsr-break` / `macdsr-intact` with `geom` so tiles draw the level |
| Nightly alerts | `server/alerts/adapters.ts` runs the client engines in a worker thread (Levels, Universal, wall scan adapters already exist) | New rows/signals flow through automatically; no new adapter |
| As-of replay | every detection surface has an as-of (`docs/tv-trendlines-plan.md` §10–19) | The engine is incremental, so "as of" = truncate bars; nothing new |
| Multi-timeframe data | `lib/mtfData.ts` (H/D/W/M bundles, completed-bar maps), `lib/indicatorRegistry.ts resampleIndicatorBars` (daily→W/M, period LAST date as time) | Daily charts get W/M sets for free; hourly charts need an hourly→daily resample (today `resampleIndicatorBars` returns hourly bars untouched) |
| Hand-off to Charts | `lib/chartIndicatorHandoff.ts` `{kind:"registry", id, params}` | Screener rows → Charts with the overlay on, no new hand-off kind |

Nothing in the app currently anchors S/R at MACD crosses, so there is no overlap to retire.

---

## 3. Target design

### 3.1 Engine `lib/macdSrLevels.ts` (pure, worker-safe, no React/DOM)

```ts
export interface MacdSrConfig {
  fast: number; slow: number; signal: number;          // 12 / 26 / 9
  oscMa: "EMA" | "SMA"; sigMa: "EMA" | "SMA";          // Pine sma_source / sma_signal
  swing: number;                                       // 6 (Pine hard-codes highest/lowest(…, 6))
  maxLevels: number;                                   // 20
  breakRule: "wick" | "close";                         // "wick" = faithful (low<lvl / high>lvl)
}
export interface MacdSrLevel {
  side: "support" | "resistance";
  price: number;
  anchorIdx: number;      // bar of the 6-bar extreme (Pine hiT/loT)
  createdIdx: number;     // the cross bar
  brokenIdx: number | null;
  tf: "chart" | "daily" | "weekly" | "monthly";
}
export interface MacdSrOut {
  macd: number[]; signal: number[];            // NaN-padded, chart-TF only
  crosses: { idx: number; dir: "up" | "down" }[];
  live: MacdSrLevel[];                         // surviving at the last bar, oldest first
  history: MacdSrLevel[];                      // every level ever created (for walk-forward / as-of)
  breaks: { idx: number; direction: "up" | "down"; level: MacdSrLevel }[];
}
export function computeMacdSr(bars: {highs,lows,closes}, cfg): MacdSrOut            // single TF, O(n)
export function computeMacdSrMtf(chartBars, cfg, tfs: ("daily"|"weekly"|"monthly")[]): MacdSrOut[]
```

Rules carried over exactly:
- MACD on the chosen MA types; `cross` = sign change of `m − s` between consecutive bars with
  both defined (Pine `crossover`/`crossunder` semantics, incl. the equality edge).
- Level added on the cross bar at `highest(high,6)` / `lowest(low,6)` anchored at the extreme's
  bar; `maxLevels` cap drops the oldest.
- Removal on the first later bar (`idx > anchorIdx`) whose low/high trades through. Break
  direction: support removed → `"down"`, resistance removed → `"up"`. A removed level is **gone**
  (no flip, no dashed ghost) — the chart shows ghosts only within the lookback (see 3.2).
- `history` lets any surface replay the state at bar *t* without recomputing (as-of, walk-forward).

Higher timeframes (`computeMacdSrMtf`):
- Resample chart bars to D/W/M with the period's **last** chart bar as its time
  (`resampleIndicatorBars` for daily→W/M; new `hourlyToDaily` for hourly charts, bucketed by
  `dateOfTimestamp`). Run the single-TF engine on the resampled bars.
- A higher-TF level becomes **active on the first chart bar after its TF bar closes** (Pine's
  `[1]` + `lookahead_on`), and is then tested against **chart-TF** highs/lows every chart bar —
  exactly `processTF`. Map `anchorIdx` to the chart index of that TF bar's last chart bar.
- A TF equal to or finer than the chart TF is skipped (Pine throws `runtime.error`; we hide the
  option instead, see 3.2).

`breakRule: "close"` is an opt-in for parity with the app's other close-based break rules; the
default stays faithful (`"wick"`). Close-only hosts (ratio panes, wall tiles, Macro, Pairs
flat bars) have `high = low = close`, so both rules coincide there.

Golden tests: `verify-macd-sr.mts` (tsx, no browser) — hand-built bar sequences proving:
cross detection incl. equality edge, 6-bar anchor index, support removed by a wick below (close
above), resistance survives when only the close exceeds it under `"wick"`, `maxLevels` eviction,
higher-TF level activates only after the TF bar closes, as-of replay == full run truncated.

### 3.2 Registry indicators (auto-everywhere)

Two `IndicatorDef`s in `lib/indicatorRegistry.ts`, category **"Trend"** (next to TDST):

**`macdsr` — "MACD S/R levels" (overlay)**
- params: `fast 12`, `slow 26`, `signal 9`, `oscMa` (options EMA/SMA), `sigMa` (options EMA/SMA),
  `maxLevels 20 (1–50)`, `breakRule` (options Wick/Close), `tf2` and `tf3` (options
  `Off / Daily / Weekly / Monthly`, default **Off** like the Pine `use2/use3`; the panel hides
  choices ≤ the chart frequency), `ghostBars 20` (how many bars a just-broken level stays drawn
  dashed with its ▲/▼ marker — 0 = faithful, vanish immediately).
- `components`: `levels`, `anchors` (diamonds), `labels` (right-edge price + TF text),
  `tf2`, `tf3` (hide a whole set), `ghosts`.
- render: one two-point `LineSeries` per live level (anchor date → last bar; solid 1 px TF1,
  dashed 2 px TF2, dotted 2 px TF3), `createSeriesMarkers` on an invisible close carrier for the
  diamonds (and ▲/▼ at ghost breaks), `lastValueVisible` + `title` = `price  W` for the label.
  Colours via new `chartColors` keys `macdsr_support` (#2962FF) / `macdsr_resistance` (#FF6D00).
  Follows the `TDST` / `IND_RESPONSE_LEGS` patterns already in the registry.
- `worksOnCloseOnly: true` so it degrades (h=l=c) on ratio / Macro / wall tiles.
- As-of: the chart's as-of anchor is **per indicator** (`fractalLines.anchorDate`,
  `autoTrendlineCfg.anchorDate`) — the registry overlay loop gets the full bar set, nothing is
  truncated for it (checked `ChartPane.tsx` 4373–4427). So `macdsr` gets a numeric
  `asOfBarsAgo` param (default 0) exactly like `indresplegs.barsAgo`: the render replays
  `history` at `last − asOfBarsAgo`, draws the levels live that day projected to the last bar,
  and marks the first later break (`postBreakIdx`, solid→dashed like Trendlines v2 as-of). The
  "As-of Anchor" candle-click tool (`fractal-anchor`) and the Levels / Pairs / wall anchor
  pickers also write this param when the indicator is on, so one click anchors all three
  engines. Research hand-offs that carry `anchorDate` convert it to bars-ago at apply time.

**`macdsrosc` — "MACD S/R oscillator" (sub-pane)**
- same MACD params (shared `MACDSR_PARAMS` const, declared before both defs — TDZ rule from the
  prpctl work), plus `envelope 100`.
- render: signal line 2 px coloured by state (two series split at state changes, like the Pine
  colour switch), MACD line as a thin faint line (Pine hides it; we keep it visible-but-faint so
  the fill reads — `components: macd, signal, fill, crosses, envelope`), fill via two stacked
  `IchimokuCloudPrimitive`s between MACD and signal, diamonds at crosses, zero `refLine`, dotted
  100-bar highest/lowest(macd) envelope.
- This is deliberately **separate** from the bespoke MACD sub-pane (registry rule: don't touch
  the pre-registry indicators). Users who only want plain MACD keep using the old one.

Because both are registry entries they appear with no further work on: Charts/Dashboard,
Pairs (ratio + legs), Macro (bottom band facade), Correlation, chart walls, Levels / Universal /
Setups / Pattern / Fib / MTF expanded charts, PairDetailCharts, and every `bandIndicators` host
(~22 surfaces), with multi-instance, per-indicator freq, hide/solo chips, sidebar badges,
lookback hover lines (`fast/slow/signal` → longest = slow + signal), and research hand-off
(`{kind:"registry", id:"macdsr"}`) all inherited.

### 3.3 Shared break events — `lib/keyTechnicals.ts`

- `BreakKind` gains `"macdsr"`. `computeKeyTechnicals` gets a `macdsr` branch: run
  `computeMacdSr` on the bars (chart TF only; MTF sets are a chart-display feature — screens run
  at the screen's own timeframe), `levels.macdsr = live`, events = `breaks` within `lookbackBars`
  (`label` "MACD resistance 101.20" / "MACD support 97.40", `strength` = 0.5 + 0.5·min(1, age/60
  bars) so older, longer-held levels rank higher, `ref` = the level).
- `walkForwardBreaks("macdsr")`: like the trendline branch, the engine's own `breaks` stream IS
  the walk-forward history (levels are created from past data only and removed by the bar that
  breaks them) — no 20-bar re-detection loop needed.
- `KEY_DEFAULTS.macdSrConfig` = the Pine defaults.

### 3.4 Screens

**Levels & Trendlines (`/levels`, `lib/levelsScreenEngine.ts`)**
- New scan toggle **"MACD S/R"** (`levels-scan-macdsr`) in the Levels group, default **off**
  (existing alerts keep their row counts); `LevelsParams.scanMacdSr` + `macdSrConfig`
  (fast/slow/signal/MA types/maxLevels/breakRule knobs in the detector settings, testids
  `macdsr-fast` …).
- Rows: `kind: "level"`, `subtype: "MACD support"|"MACD resistance"`, `status: "broke"`
  (within lookback, `direction` from the engine, `levelValueAtCross` = level price,
  `score` = strength above) and `status: "intact"` when Include-current is on
  (`distancePct`, `scoreNote` "intact MACD-cross level (anchored <date>)"). Detector table lists
  live MACD levels next to the pivot-cluster levels, `type: "macdsr"`, and the expanded chart
  draws them (the chart is a ChartPane → the `macdsr` overlay on; hand-off adds
  `{kind:"registry", id:"macdsr", params}`).
- "Watch …" one-click button: **"Watch MACD levels"** (`levels-watch-macdsr`) = this scan only,
  lookback 1 — the sibling of "Watch trendlines".
- Nightly alert: nothing new — the Levels adapter re-runs `scanLevelsItem` with the stored
  params; key `ticker|level|MACD support|down|date` dedupes like today.

**Universal Hit-Rate Screener (`lib/universalSignalCatalog.ts`)**
- `tech.macdsr_break` — "MACD S/R level break" — `breakSignal("macdsr")`, long = resistance
  broken up, short = support broken down. Presets: `default (12/26/9 EMA)`, `sma (SMA/SMA)`,
  `fast (5/13/5)`.
- `tech.macdsr_cross` — "MACD cross (level created)" — the cross bars themselves (long = up
  cross). Cheap; gives the hit-rate of the raw MACD cross on the same kernel for comparison.
- Both hand off to Charts with `macdsr` (+ `macdsrosc` for the cross signal). The research
  registry count (29) is **unchanged** — no new page.

**Wall scan (`lib/wallScan.ts`)**
- `WallScanKind` + `macdsr-break` / `macdsr-intact`; opt-in via the scan options next to
  `levels` (`opts.macdSr`), geom = the level segment anchor→now with `breakTime`/`breakDir`, so
  tiles draw exactly what the overlay draws. Wall templates can also just enable the `macdsr`
  registry indicator on tiles (free).

**MTF Setups (`/mtf-setups`, `lib/mtfConditions.ts`)** — optional, phase 3: conditions
"MACD S/R support held (TF)" / "price above last MACD resistance (TF)" using the completed-bar
maps. Only if the user wants it in the confluence engine; the overlay already shows D/W/M sets.

### 3.5 Alerts

No new adapter. Levels rows, Universal setups and wall-scan hits all carry the new kinds through
the existing adapters (`server/alerts/adapters.ts` Levels / universal-screener / wall). Worker
hygiene rule applies: the engine and everything it imports stay in `lib/` (no `.tsx`).

### 3.6 Naming (user-facing)

"MACD S/R levels" (overlay), "MACD S/R oscillator" (pane), rows "MACD support / MACD
resistance", Universal "MACD S/R level break", chips "MACD S/R". Tooltips credit ChartPrime
"MACD Support and Resistance MTF". Internal ids `macdsr` / `macdsrosc` / `BreakKind "macdsr"`.

---

## 4. Phases

| Phase | Scope | Touches | Verify |
|---|---|---|---|
| **P0 engine** | `lib/macdSrLevels.ts` (+ `computeMACD` SMA option or local MA helpers), `hourlyToDaily` resample, golden suite | 2 new files, `indicators.ts` | `verify-macd-sr.mts` ≥ 12 checks; naive per-bar Pine translation as the oracle (same trick as `verify-tv-trendlines.mts`) |
| **P1 charts** | registry defs `macdsr` + `macdsrosc`, colour keys, panel hides TF options ≤ chart freq | `indicatorRegistry.ts`, `chartColors.ts`, `IndicatorsPanel.tsx` (one small tf-option filter) | Charts/Pairs/Macro/wall tile census via `window.__chartsPanes` series titles (`MACD S 97.40 W`), toggle draws/removes, hourly chart with Daily set, as-of anchor; prod probe `macdsr-prod-ui.mjs` |
| **P2 screens** | `keyTechnicals` kind, Levels toggle + Watch button + detector rows, Universal 2 signals, wall-scan kinds, hand-offs | `keyTechnicals.ts`, `levelsScreenEngine.ts`, `LevelsAndTrendlines.tsx`, `universalSignalCatalog.ts`, `universalChartHandoff.ts`, `wallScan.ts`, `WallPage.tsx` | page = server = browser parity on a throwaway Levels alert and a Universal alert (recipes in [[reit-viz-screen-alerts-plan]]); Universal row → Charts shows the overlay; prod left with 0 alerts |
| **P3 optional** | MTF Setups conditions; `breakRule` "close" exposed on the Levels page | `mtfConditions.ts`, `MtfSetups.tsx` | existing MTF parity probe |
| **Docs** | this file §5 build log, memory `reit-viz-macd-sr-mtf` | | |

Estimated size: P0 ≈ 350 lines, P1 ≈ 300, P2 ≈ 400. Each phase deploys on its own (push to
main = full Vultr deploy; verify prod after each per [[verify-prod-after-every-deploy]]).

## 5. Decisions taken in this plan (flag if you disagree)

1. **Faithful wick-based removal by default**, close-based as an option. The app's other level
   breaks are close-based with 0.5 % hysteresis; MACD S/R stays as ChartPrime wrote it.
2. **TF2/TF3 default Off** (matches the Pine). On a daily chart the choices are Weekly / Monthly;
   on hourly Daily / Weekly / Monthly. Intraday 60 m / 240 m sets exist only on the hourly chart
   as "chart TF" — the app has no 240 m bars.
3. **Separate oscillator pane**, not a change to the bespoke MACD pane (registry rule).
4. **Levels scan toggle default off** so the existing nightly Levels alerts don't change
   counts; Universal signals are additive by nature.
5. **No new page**, no research-registry count change.
6. Broken levels get a configurable short "ghost" (dashed + marker, 20 bars) on charts only;
   screens use the engine's event stream.

## 6. Build log (2026-10-29)

**P0 engine** — `client/src/lib/macdSrLevels.ts`: `computeMacdSr` (chart TF), `computeMacdSrHtf` /
`computeMacdSrMtf` (D/W/M sets on any chart frequency incl. hourly epoch axes via `resampleToTf`),
`macdCrosses`, replay helpers `macdSrLevelsAt` / `macdSrRecentBreaks`, `macdSrLevelStrength`.
Own NaN-padded EMA (SMA-seeded, = Pine `ta.ema`) / SMA so the SMA/SMA option works.
`verify-macd-sr.mts` **43/43**: a naive per-bar Pine `processTF` translation holds the identical
level set on EVERY bar of three random walks (EMA + SMA variants) and the identical deletions;
MACD/signal match the app's `computeEMA`; crossover equality edge; swing anchor (most recent tie);
wick vs close removal; maxLevels eviction ≠ break; weekly levels activate the bar after the week
closes, anchor on the week's first bar, removed by intra-week chart bars; Daily skipped on a daily
chart; as-of replay == truncated run; frequency inference; hourly→daily buckets.

**P1 charts** — registry defs `macdsr` (overlay) + `macdsrosc` (pane), both `category: "Trend"`,
`worksOnCloseOnly`; shared `MACDSR_PARAMS`; `macdSrConfigFromParams` exported for hand-offs;
colour keys `macdsr_*` / `macdsrosc_*` in `chartColors.ts`. `PaneRenderCtx.hiddenParts` added and
ChartPane's pane branch now passes it (component chips work for pane defs too). Deviations from
§3.2: markers use LWC `square` (no diamond shape); the as-of param is `asOfBarsAgo` (numeric) —
the anchor-click tools do NOT yet write it (follow-up).

**P2 screens** — `keyTechnicals` `BreakKind "macdsr"` (+ `KeyTechnicals.macdSrLevels`,
`walkForwardBreaks("macdsr")` = the engine stream, `macdSrConfig` opt); Levels engine
`scanMacdSr` / `macdSrConfig` → rows `kind:"level"`, subtype `MACD support|resistance`, `broke` +
`intact`; Levels page "MACD S/R" method (`cs-scan-macdsr`, config row `cs-macdsr-config`,
`macdsr-fast/-slow/-signal/-osc-ma/-sig-ma/-break-rule`), "Watch MACD levels"
(`levels-watch-macdsr`), workspace + preset state, alert spec params, default alert name, row
hand-off adds the `macdsr` registry overlay; Universal `tech.macdsr_break` + `tech.macdsr_cross`
(3 presets, in `LEVELS_SIGNALS`), Charts hand-off `macdsr` (+ `macdsrosc` for the cross); wall
scan `opts.macdSr` → `macdsr-break` / `macdsr-intact` (+ panel checkbox `wall-scan-opt-macdsr`,
kind filters). Alerts: no new adapter (Levels / Universal / wall adapters carry the rows).

**Verification (editable client on 5210 over the prod API, writes blocked)** —
`verify-macd-sr-ui.mjs` **24/24**: both defs listed under Trend; overlay ON → 14 `MACD S/R`
series on CPT 5Y, no new canvas; TF2 = Weekly → `MACD S W` series, TF2 = Daily skipped on the
daily chart; `asOfBarsAgo` 60 → titles `@2026-08-04`; oscillator ON → sub-pane
`sub-indicator-macdsrosc#i1` (canvas 14→21), OFF removes it; overlay OFF removes the series.
Levels: "Watch MACD levels" leaves only the MACD method on, AVB lookback 250 + include current →
28 rows, all MACD, both Broke and Intact. Module probe on AVB (4193 bars): Universal break
signal == engine stream deduped one-event-per-bar (146 long / 124 short of 320 raw), cross signal
== 171 up-crosses, keyTechnicals 18 events / 16 live, wall scan 11 hits of both kinds. Suites:
tsc clean, verify-detect-engines 110/110, verify-screeners-engines 26/26, research registry 31/31.

**Prod (45.63.20.126, deploy run 40806792823 after da90471):** `verify-macd-sr-ui.mjs
https://45.63.20.126` **18/18** (the 6 module-import checks are dev-server only) — same CPT 5Y
overlay / weekly set / as-of / pane results and the AVB Levels run (28 MACD rows), 0 page errors,
4 write requests blocked (nothing persisted on prod).

**2026-11-04 follow-up** — Universal `tech.macdsr_cross_any` ("MACD cross, either direction
(S/R level created)"): fires on every MACD/signal cross up *or* down (the colour flip), same
3 presets; `dir` only picks the measured trade. Chart hand-off = `macdsr` + `macdsrosc` like the
one-sided cross. `verify-screeners-engines.mts` SE-8b: any-cross == up ∪ down for both directions.
