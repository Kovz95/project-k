# TradingView "Trend Lines v2" engine + trendline-break alerts — plan

_Drafted 2026-10-27 (HEAD dee69c3). Status: **EXECUTED 2026-10-27 — P0 + P1 + P2 built** (see §6)._
_Source indicator: `reit-viz/trendline from tradingview.txt` (LonesomeTheBlue, Pine v4, MPL-2.0)._

## 0. Ask (user's words, condensed)

1. Compare the app's built-in trendline engine with the TradingView indicator; are they very different?
2. Change the app so it uses the TradingView logic.
3. Confirm whether an alert exists for "trendlines broken, either direction" for a group of
   tickers / a sub-sector / a basket; if not, implement it.

---

## 1. What the TradingView script does (reference semantics)

Inputs: `prd` pivot period (default **20**, 10–50), `PPnum` pivots to check (default **3**, 2–6),
start date (compute-from, a perf knob only). Hard-coded `maxline = 3` per side.

Per bar:
1. `pivothigh(prd, prd)` / `pivotlow(prd, prd)` — a bar is a pivot if its high (low) is the
   extreme of the `prd` bars on each side. A pivot is **confirmed `prd` bars after it prints**.
2. Keep only the **last `PPnum` pivot highs** and the **last `PPnum` pivot lows** (rolling arrays,
   newest first; stored position = confirmation bar, drawn at `pos − prd` = the real pivot bar).
3. For every newer anchor `p1` (newest → older) and every older anchor `p2` (oldest → `p1+1`):
   - **Support (up) line** only if `low[p1] > low[p2]` → the line must **rise**.
   - **Resistance (down) line** only if `high[p1] < high[p2]` → the line must **fall**.
   - **Validity**: walk every bar from the older pivot + 1 to the current bar; the line is valid
     only if **no close** is below a support line (above a resistance line). **No tolerance.**
   - The **first valid `p2` wins** (= the longest valid span for that newer anchor), then `break`.
4. Draw up to 3 lines per side, from the older pivot to the **current bar** (no forward
   projection). All lines are deleted and recomputed every bar, so a line **disappears the bar a
   close crosses it**. With the defaults (`PPnum = 3`) at most **2 lines per side** exist.
5. **No alertcondition, no break event, no touch count, no scoring.**

## 2. What the app has today (inventory)

| Engine | File | Used by | How it picks lines |
|---|---|---|---|
| **Auto Trendlines** (the main one) | `lib/trendlines.ts` `detectTrendlines` | Charts "Auto Trendlines", `lib/keyTechnicals` (Main lines + break events + walk-forward), `/levels` screener + its nightly alert, Universal `tech.trendline_break`, Wall scan (`tl-break/intact/near`), Pairs, `lib/bandIndicators` (every other LWC surface) | swing pivots **5/5** (or fractals 2/2, or RANSAC); **all** pivot pairs 20–250 bars apart; **≥ 3 touches** at 0.5 % tolerance; any slope; `broken` = first close **1.5 %** beyond the line after the 2nd anchor; composite score (touches .3, r² .25, longevity .2, recency .25); dedupe; top-N. `keyTechnicals` then keeps **top 3 by score** (unbroken, or broken within the lookback) and derives breaks with a **0.5 % hysteresis** band |
| Fractal Lines (DojiEmoji) | `lib/fractalTrendlines.ts` | Charts "Fractal Lines" toggle, Pairs, bandIndicators | n-bar fractal pivots; connects the **last 2** pivot highs / lows; no validity check; no slope rule |
| Auto-TL backtest | `lib/computeAutoTrendlines.ts` → `lib/autoTrendlineEngine.ts` | `/auto-trendline-backtest` + its alert | walk-forward last-2-pivot lines (pivots confirmed n bars later, like Pine), raw close crosses, 4 cross kinds |

## 3. Comparison — yes, materially different

| Aspect | TradingView Trend Lines v2 | App `detectTrendlines` (+ keyTechnicals) |
|---|---|---|
| Pivot period | 20 each side (10–50) | 5 each side (fractals 2) → far more, smaller swings |
| Candidate anchors | only the **last 3** pivots per side | **every** pivot pair in history (span 20–250 bars) |
| Slope rule | support must **rise**, resistance must **fall** | any slope either kind |
| Line validity | **no close** has crossed the line since the older pivot (strict, 0 tolerance), checked **between the anchors too** | needs ≥ 3 touches; closes **between** the two anchors are never checked; break = 1.5 % beyond after the 2nd anchor |
| Selection | longest valid span per newest anchor, ≤ 3/side (≤ 2/side at defaults) | top 3 overall by composite score (touches, r², longevity, recency) |
| Broken lines | vanish on the bar of the first crossing close | kept, dashed, with ▲/▼ markers for `lookbackBars`; drives screens/alerts |
| Break event | none in the script | shared rule: close ≥ 0.5 % beyond + hysteresis (`bandCrosses`) |
| Projection | to the current bar | to the last bar |

Closest existing relative: **Fractal Lines** / the Auto-TL backtest (last-pivot lines with
Pine-style confirmation), but they use only the last 2 pivots and never validate against closes.
In practice the TV engine draws fewer, bigger, "clean" lines (price entirely on one side since
the older pivot) that are always anchored on the most recent swings; the app's engine draws
smaller, more numerous lines ranked by fit quality that may be stale or pierced between anchors.

---

## 4. Target design

### 4.1 New engine `lib/tvTrendlines.ts` (pure, worker-safe; no React/DOM)
A faithful port as an **incremental state machine** (O(n) per series) rather than Pine's
per-bar recompute:

```
state: pivotHighs[≤PPnum], pivotLows[≤PPnum]  (newest first, real pivot index + price)
       liveLines: Set<Line>  (kind, i1=older pivot, i2=newer pivot, slope, validSince)
per bar t:
  1. confirm pivot at t−prd (highs/lows strict-extreme over [t−2prd, t]); push to arrays (pop oldest)
  2. for every live line: v = value(t); if close[t] crosses it (support: close < v·(1−tol); resistance:
     close > v·(1+tol)) → emit BreakEvent{idx:t, dir, line}; remove line.
     (Pine: a crossing close removes the line on the same bar; tol = 0 reproduces that.)
  3. if a pivot confirmed at this bar: rebuild the candidate set exactly as the script does
     (p1 newest→older, p2 oldest→p1+1, rising-support / falling-resistance, first valid p2 wins,
     validity walked from p2+1..t with the same tol, ≤ maxLines per side); liveLines := that set.
     Lines whose older pivot aged out of the last-PPnum window drop (faithful).
output: { lines (live as of the last bar), breaks[] (every break with its line), pivots }
```
Config: `pivotPeriod` 20, `pivotCount` 3, `maxLines` 3, `tolPct` **0** (faithful; the Levels
"Break ≥ %" input can raise it — then both validity and the break event use the same band, so
there is still one rule). Adapter `toTrendlineResults()` maps lines + breaks to the existing
`TrendlineResult` shape (`kind, i1, i2, date1/2, price1/2, slope, broken, brokenAtIndex,
currentProjection, touches = the two anchors, compositeScore = span-based rank`) so every
consumer keeps its types.

Decisions baked in (flag if you disagree):
- Pivot ties: strict on both sides (the app's existing swing rule). Verify once against a
  TradingView chart with an equal-high case.
- Same `prd` on every timeframe (as the indicator); user-adjustable in the panel.
- A line is watched for breaks only while the indicator would draw it (faithful). A "keep
  watching aged-out valid lines" option is a possible later toggle.

### 4.2 Make it THE trendline engine (one switch, all surfaces)
- `lib/trendlines.ts`: add method `"tv-pivots"`, make it the **default** in `TrendlinesPanel`
  (`method: "tv-pivots", tvPivotPeriod: 20, tvPivotCount: 3, tvMaxLines: 3`). `pivot-pairs`,
  `fractals`, `ransac` stay selectable (Levels "Method" dropdown) for comparison.
- `lib/keyTechnicals.ts`: `selectKeyDiagonals` budget becomes **per side** (`maxDiagonals` =
  3 per side, matching `maxline`); break events for TV lines come from the engine's `breaks[]`
  (bar-exact, no lookahead), still filtered by `lookbackBars`; `walkForwardBreaks("trendline")`
  uses the engine's event stream directly instead of re-detecting every 20 bars.
- Consumers that switch automatically through the default: Charts Auto Trendlines
  (`ChartPane.tsx:2417`), `lib/bandIndicators.ts:770` (walls + all other LWC hosts),
  `pages/Pairs.tsx:2881`, `lib/wallScan.ts:168`, `lib/levelsScreenEngine.ts:325` (+ the
  `levels-breakouts` nightly alert by construction), Universal `tech.trendline_break`.
- Charts panel copy: "Auto Trendlines — TradingView Trend Lines v2 (pivot period 20, last 3
  pivots)"; controls: Pivot Period (10–50), Pivots to check (2–6). Main-lines text updates to
  "up to 3 support + 3 resistance". Broken lines keep today's dashed stub + ▲/▼ marker so a
  break is visible after the indicator would have erased it.
- Levels screener: "TradingView pivots" is the default Method with its two params; the
  `Trendline (support|resistance)` rows, Score (= span rank) and Charts hand-off unchanged.
- Auto-TL backtest: add "TV lines" as a line source (optional; its own last-2-pivot engine stays).
- Fractal Lines toggle: unchanged (different indicator, kept).

### 4.3 Trendline-break alerts (scope: tickers / sub-sector / basket, either direction)
**Exists today:** `/levels` → "Alert me" (`screenId levels-breakouts`). Scope = Universe with
classification filters (sub-sector = BICS level chips), Basket, Single, Pair. Runs nightly,
reports NEW breaks within the lookback, ▲ and ▼, into the in-app Alerts inbox (bell, `/alerts`).
Gaps: (a) uses the current engine; (b) the name list is **frozen** at creation
(`spec.items = tickerList`, no `universe`), so a basket or sub-sector that changes later is not
followed; (c) you must untick the other detectors by hand to get trendlines only; (d) delivery is
in-app only (no email / push — by earlier decision).

Plan:
1. **Engine**: inherited from 4.2 (the alert runs `scanLevelsItem`).
2. **"Watch trendlines" one-click preset** on `/levels` (and a Charts link next to "Scan all
   stocks for breaks"): detectors = trendlines only, Method = TV pivots, lookback = 1 (last
   candle) by default, both directions, default alert name `Trendline breaks · <scope>`.
3. **Live scope**: when source = basket, store `universe: { kind: "basket", id }` and resolve
   membership nightly with the existing `resolveTargets`; when source = universe + class
   filters, add `universe: { kind: "class", filters, search, geo }` resolved nightly in the worker
   via `lib/classFilterCore` over `/api/tickers` metas (worker-safe already). Single / pair /
   manual lists stay frozen.
4. **Hit text**: `▲ Resistance trendline break · 2025-03-04 → 2025-09-12 · line 41.20 · close 42.05`
   (direction, pivot dates, line value, close). Identity key unchanged
   (`ticker|trendline|subtype|direction|crossDate`), so cooldown/new-only semantics hold.
5. **Direction semantics (document in the panel):** a rising support line can only break
   **down**, a falling resistance line only **up**; "either direction" = both line kinds watched.
6. Inbox: screen filter already exists; add a subtype quick-filter chip "trendline" (uses `q`).
7. Delivery beyond the inbox (email/push) — **not planned**; add as a separate phase only on request.

---

## 5. Phases

| Phase | Work | Verify | Ships |
|---|---|---|---|
| **P0 Engine** | `lib/tvTrendlines.ts` + adapter; unit tests: synthetic rising-support break, falling-resistance break, between-anchor violation rejected, pivot confirmation lag (no lookahead), `PPnum` aging, `tol` 0 vs 0.5 %; hand-check 2–3 real tickers against TradingView screenshots (user supplies) | `tsc` from `reit-viz/`; unit script in scratchpad | lib only |
| **P1 Switch** | default method + keyTechnicals per-side budget + event stream; Levels Method dropdown + params; Charts panel controls/copy; walls/Pairs/bandIndicators inherit | `verify-keylines.mjs` (Charts census), `verify-detect-*` suites, `verify-universal.mjs`, wall scan probe; `/levels` run on a basket | deploy, prod-verify |
| **P2 Alerts** | "Watch trendlines" preset; live basket + live class universe; hit text; inbox chip | parity page = server = browser on a throwaway "TEST trendlines" alert (scratchpad `parity-page.mjs` recipe); prod run then delete; confirm 0 alerts left | deploy, prod-verify |
| P3 (optional) | Auto-TL backtest "TV lines" source; email/push delivery | — | on request |

Risks / notes: pivot period 20 needs ≥ ~60 bars (short series return no lines — expected);
`PPnum = 3` yields ≤ 2 lines per side, so screens will list fewer trendline rows than today
(intended); the Levels screener's per-ticker cost drops (O(n) incremental vs all-pairs).
Follow the trendlines memory's file-editing gotchas (CRLF files, exact casing, no `.tsx` in workers).

---

## 6. Build log (2026-10-27)

**P0 Engine** — `client/src/lib/tvTrendlines.ts` (`computeTvTrendlines`, incremental O(n), pure).
`verify-tv-trendlines.mts` (23 checks): bar-for-bar parity of the drawn set and the break
stream against a naive per-bar translation of the Pine script on three 500-bar random walks
(prd 10/5/8, PPnum 3/4/6, tol 0/0/0.5 %), plus the synthetic cases (rising-support break down,
falling-resistance break up, between-anchor violation rejected, confirmation lag, PPnum aging
without a break, tolerance band) and the adapter / keyTechnicals wiring.

**P1 Switch** — `lib/trendlines.ts`: method `"tv-pivots"` is the default in `TrendlinesPanel`
(`tvPivotPeriod 20, tvPivotCount 3, tvMaxLines 3, tvTolPct 0, tvKeepBrokenBars 250`); lines
carry `breakDir` + `engine`. `lib/keyTechnicals.ts`: `lineBreak()` (engine break is
authoritative; hysteresis cross only for the old methods), `selectKeyDiagonals` caps PER SIDE,
`walkForwardBreaks("trendline")` = the engine's break stream. Consumers switched: Charts
(`ChartPane` + `IndicatorsPanel` "Pivot period" / "Pivots" controls, `autoTrendlineCfg`),
`bandIndicators`, `Pairs`, `wallScan`, `levelsScreenEngine` (+ the nightly alert), Universal
`tech.trendline_break` (label updated). Levels page: Method "TradingView pivots" default with
Pivot Period / Pivots / TV Tol % inputs (testids `tl-tv-period`, `tl-tv-count`, `tl-tv-tol`);
the old knobs show only for the old methods. `verify-detect-engines.mts` P0-6 pinned to
pivot-pairs + a tv-pivots assertion.

**P2 Alerts** — Levels page: "Watch trendlines" button (`levels-watch-trendlines`: trendlines
only, TV method, lookback 1, both directions); alert name `Trendline breaks · <scope>`; the
spec now carries `universe` — `{kind:"basket"}` for a basket source, `{kind:"class", filters,
search, manualTickers, basketId}` for a Universe source without geo / liquidity narrowing
(those stay frozen lists). `shared/alerts.ts` `AlertUniverse` gained the "class" kind.
`server/alerts/adapters.ts` `resolveLevelsItems()` re-resolves membership nightly
(`applyClassFilters` over `/api/tickers`, minus `/api/excluded-tickers/workbook`); hit detail
now reads `line 41.20 · close 42.05 · pivots 2025-03-04 → 2025-09-12 · …`.
Not built: an inbox "trendline" chip (the inbox `q` filter is subject-only server-side; the
screen dropdown already isolates Levels alerts) and email/push delivery.

**Real-data note:** at the indicator's defaults (pivot period 20) lines are sparse on daily
REIT data — see the universe counts in the session summary; the panel / Levels knobs lower the
pivot period when more lines are wanted.

## 7. Engine consolidation (2026-10-27, follow-up)

User ask: keep only TradingView Trend Lines v2 and the Charts "Fractal Lines" indicator; remove
every other trendline engine and re-point its users onto those two.

| Removed | Replaced by | Surfaces |
|---|---|---|
| `lib/trendlines.ts` pivot-pairs / fractals (5-bar) / RANSAC methods (+ ATR tolerance, touch scoring, dedupe, `method` switch) | TradingView (`detectTrendlines` is now only the TV adapter; `TrendlineConfig` = `tvPivotPeriod / tvPivotCount / tvMaxLines / tvTolPct / tvKeepBrokenBars / topN / filterBrokenLines`) | Levels page (Method select + the old knobs removed; `tl-tv-period`, `tl-tv-count`, `tl-tv-tol`, `tl-filter-broken` always shown), nightly Levels alert, Charts Auto Trendlines, walls, Pairs, Universal |
| `lib/computeAutoTrendlines.ts` `computeAutoTrendlines` (walk-forward two-pivot cross detector; non-strict pivots) | `lib/fractalTrendlines.ts` `computeFractalCrosses(bars, n)` — the Fractal Lines indicator replayed bar by bar (strict n-bar pivots, confirmed at i+n), same four cross kinds, no lookahead | `/auto-trendline-backtest` (`lib/autoTrendlineEngine.ts`) + its nightly alert; `computeAutoTrendlines.ts` keeps only `detectPatterns` / `detectChannels` for the Pattern Screener |
| `SeededOverlaysManager` private `findPivots` / `scoreLine` (single: last-2 pivots; multi: pair scoring over the last 10 pivots + pivot-price clustering) | single = `computeFractalTrendlines` (identical lines to the Charts indicator); multi = `computeTvTrendlines` (pivot period = n, up to N lines/side) + `detectSRLevels` (horizontals, top N/side by touches) | Charts Seeds popover "Draw", Auto-Trendline backtest "overlay on Charts" handoff |

`keyTechnicals.lineBreak()` is engine-only now (no hysteresis fallback); `walkForwardBreaks("trendline")`
is the TV break stream unconditionally. Suites: `verify-tv-trendlines.mts` 23/23,
`verify-detect-engines.mts` 104/104 (P0-6 = TV lines/breaks/filter, P0-7 = `computeFractalCrosses`);
`verify-detect-pages.mjs` L-5 no longer loops methods. Old saved alert specs / workspace state that
still carry `method` or the legacy knobs are ignored (unknown keys).

## 8. User-facing names (2026-10-27)

User ask: "rename them throughout the app — fractal trendlines and trendlines v2". Display names only;
state keys (`fractalLines`, `autoTrendlines`, `autoTrendlineCfg`), test ids (`toggle-fractal-lines`,
`toggle-auto-trendlines`, `auto-tl-*`), routes (`/auto-trendline-backtest`) and alert kinds
(`auto-trendline`) are unchanged so saved workspaces, alerts and suites keep working.

| Engine | Old label(s) | New label |
|---|---|---|
| `lib/fractalTrendlines` | Charts "Fractal Lines", chip "Fractals", "Auto Trendline Backtest" page / nav / research tab "Auto Trendline BT", inbox kind "Auto-Trendline", alert default name "Auto-TL · …" | **Fractal Trendlines** (chip "Fractal TL"; page "Fractal Trendline Backtest", tab "Fractal Trendline BT", inbox "Fractal Trendline BT", alert "Fractal TL · …") |
| `lib/tvTrendlines` via `lib/trendlines` | Charts "Auto Trendlines — TradingView Trend Lines v2", Levels "TradingView Trend Lines v2" span, Universal "Trendline break (TradingView Trend Lines v2)", wall "auto trendlines" | **Trendlines v2** (tooltips still say "port of TradingView 'Trend Lines v2'") |

Seeds popover header "Auto Trendline Indicator" → "Trendline seeds" (single = Fractal Trendlines, multi = Trendlines v2 + S/R).
Chart series titles stay `Fractal R/S (n…)` (suite C-4 matches `/^Fractal/`).

## 9. Live auto-pairs alert scope (2026-10-27)

User ask: "make the auto pairs alert scope live too". `AlertUniverse` gained
`{ kind: "pairCombo", filters, search, manualTickers, source: "workbook" | "global", maxPairs }`.
The Levels page emits it for Pair-combo scope whenever the legs are not geo-narrowed (geo stays a
frozen list, as for universes); the server's `resolveLevelsItems` re-runs the page's own leg
filter (`lib/filterTickersByClassification` over the workbook tickers minus hidden names, or the
global universe file of the active data mode minus Global-explorer exclusions) and regenerates the
unordered A/B pairs in pool order, capped like the page (500). Alert summary says
"legs re-filtered nightly, N today". Side fix: `filterTickersByClassification` with manual names
and no chips/search now returns just those names (it returned the whole list, so a 3-leg manual
pair combo was every pair in the universe). Harness: scratchpad `paircombo-adapter.mts` runs the
adapter in-process against prod (8 checks: sub-industry legs → 10 pairs, cap, global + manual,
1-leg error, frozen-vs-live parity).

## 10. Trendlines v2 as-of replay (2026-10-27)

User ask: "can you do the same [as-of date] for trendlines v2". `lib/trendlines.ts detectTrendlinesAsOf(ohlc, cfg, anchorDate)`
= `detectTrendlines` on the bars up to the last bar <= the date (anchor-day `broken` state), each line's
`currentProjection` moved to the chart's last bar, plus `postBreakIdx` = the first later close across a line that
was live on the anchor day (tol applied). Charts: `activeIndicators.autoTrendlineCfg.anchorDate` (panel "As of"
DateInput `auto-tl-anchor-date` + "Latest" `auto-tl-anchor-latest`); the draw tool is now "As-of Anchor" and a
candle click anchors Fractal Trendlines AND Trendlines v2 (when on). Rendering (ChartPane, bandIndicators, Pairs):
broken-at-anchor lines keep the dashed stub (Main-lines stub measured from the anchor bar); live lines are solid
to `postBreakIdx` then dashed to the end; series title "S v2 @ date" / "R v2 @ date"; Main-lines markers use the
anchor-relative window and add "(after as-of)" markers at post-anchor crosses. Suite: verify-detect-engines P0-11.

## 11. As-of anchor on Pairs and chart walls (2026-10-27)

Pairs (e1b8a97): toolbar toggle `pairs-asof-anchor` arms a bar pick on any Pairs chart (MiniChart
`anchorPickActive` / `onAnchorPick`, chart.subscribeClick read through a ref); the pick anchors that chart's
Fractal Trendlines (auto-enabled n 10 daily) and Trendlines v2 when on. Walls (6bf427d): `wall-asof-anchor`
cycles off → this tile (tile override) → all tiles (wall template + every override carrying indicators) → off;
tiles pass `activeTool="fractal-anchor"` + `onFractalAnchorPick` to ChartPane. ChartPane now draws Fractal
Trendlines on close-only hosts (wall tiles, value-metric panes) from the pane's primary series (high = low =
close), as the band renderer does. A tile whose history starts after the anchor date draws nothing (nothing
existed as of then). Prod probes: scratchpad `pairs-asof-prod.mjs` (11/11), `wall-asof-prod.mjs` (13/13;
uses `window.__wallCharts`, seeded "coverage" wall with prefs blocked).

## 12. Fractal Trendline Backtest "Overlay as of" (2026-10-27, 6af045d)

Toolbar "Overlay as of" (`atl-asof-mode`: Last cross / Date… (`atl-asof-date`) / Latest). A row's "→ Charts"
carries the anchor two ways: (1) the seeds hand-off (`sendAutoTrendlineToCharts` payload `anchorDate` →
SeededOverlaysManager `computeSingle` → `computeFractalTrendlines(bars, n, anchorDate)`), so the seeded pair is
the one the indicator drew on that day (ChartPane then moves them to the persistent store — "Applied N trendline
seed(s) … persistent retained"); (2) the research hand-off (`chartIndicatorHandoff` new `HandoffIndicator`
kinds `fractalLines` {n, timeframe, anchorDate} and `autoTrendlines` {pivotPeriod, pivotCount, anchorDate},
applied in ChartArea's consumer with the usual toast), so the pane's own Fractal Trendlines indicator is on
and anchored ("Fractal R (n10) @ date"). Prod probe: scratchpad `atl-asof-prod.mjs` (FR row, last cross
2026-09-01 → toast "Fractal TL n10 @ 2026-09-01", 2 titled series, panel As-of = date, 2 persisted seeds).

## 13. Levels page "As of" (2026-10-27, ab0bcfd + aab5bc0)

Toolbar "As of" (`cs-asof`, Latest = `cs-asof-clear`): the scan runs on `scanDateRange` = the preset's span
ending on that date, so the breakouts screen and the detector results show what they showed that day
(breaks within the lookback are measured from it). Saved with the workspace (`asOfDate`). The nightly-alert
button refuses while set ("Clear the as-of date first…") because alerts run on each night's data. The expanded
row's merged chart (CombinedChart) gets a bar pick: `levels-asof-anchor` arms it, the click anchors the row's
Fractal Trendlines (auto-enabled) and Trendlines v2 when on — the panel's "As of" fields already applied.
A row's "→ Charts" with an as-of date also turns on Trendlines v2 on Charts anchored to that day with the page's
pivot knobs (HandoffIndicator `autoTrendlines`). Gotcha fixed in aab5bc0: the three send callbacks are
`useCallback([futureBars])` and captured a stale `openLevelsView` — it is now a useCallback they depend on.
Prod probe: scratchpad `levels-asof-prod.mjs` (15/15; ASOF env = 2025-10-27 → 61 rows all ≤ the date).

## 14. Pairs Screener "As of" (2026-10-27, f197dda)

`dataService.getPairsData(…, overrides?, endDate?)`: bars after `endDate` are ignored, so the ratio / z-scores /
cointegration / OLS residual backtest are what they were that day. `pairsScreenerEngine.screenPair` passes
`settings.asOf`. /pair-screener toolbar "As of" (`screener-asof`, Latest = `screener-asof-clear`), saved with
the workspace; the nightly-alert button refuses while set. "View" → `navigateToPairs(A, B, "close",
{ anchorDate })` (`PairsHandoff.anchorDate`), and /pairs anchors the ratio chart's Fractal Trendlines
(auto-enabled) + Trendlines v2 when on at that date on arrival. Prod probe: scratchpad
`pairscreener-asof-prod.mjs` (9/9; Office pair combo, 10 pairs: every statistic differs between the latest and
the 2025-10-27 run; View → CDP/CUZ with "Fractal R/S (n10) @ 2025-10-27").

## 15. Universal Screener "As of" (2026-10-27, b7c6040)

`SweepSettings.asOf`: `universalSweep.truncateBundle` cuts every subject's bundle (dates, closes, OHLC,
volumes, bench, valuation series, pair legs) after the date BEFORE detection (both `runUniversalSweep` and
`refreshFiringStatus`), so hit rates / occurrences / "firing now" are what they were that day. Page: "As of"
next to Lookback (`uhs-asof`, Latest = `uhs-asof-clear`); it lives in `settings` so it is saved with the
screen settings / libraries; the nightly-alert button refuses while set. Charts hand-off:
`universalChartHandoff` now maps `tech.trendline_break` → `{ kind: "autoTrendlines" }` and `openOnChart` adds
`anchorDate` (label "@ date") when an as-of is set; other signals' overlays have no anchor. Prod probe:
scratchpad `universal-asof-prod.mjs` (as-of 2025-10-27: 440–500 setups in ~35 s, every row's latest date ≤
the as-of; no trendline-break row qualified in that run, so the hand-off was checked locally with
`universal-handoff-check.mts` + the ChartArea consumer proven by the Levels probe).

## 16. "As of" on the remaining technical screeners (2026-10-27, 21b5adc)

Gap Fill (`gapfill-asof`), Fib (`fib-asof`), Pattern (`pattern-asof`), Setups (`setups-asof`), MTF Setups
(`mtf-asof`), each with a "Latest" clear (`…-asof-clear`), saved with the workspace, alert button refusing while
set. Mechanics: Gap Fill / Fib → `lib/datePresets.dateRangeAsOf` (preset span ending on the date; same shape as
Levels' scanDateRange); Pattern → `patternScreenEngine.cutLoadedItemAsOf` before `scanPatternItem`; Setups →
`setupsScreenEngine.cutOhlcAsOf` inside `analyzeOneTicker` / `analyzeConsensus` (param `asOf`); MTF →
`mtfData.buildMtfBundle(ticker, asOf)` / `buildPairMtfBundle(a, b, asOf)` cut the daily + hourly inputs before
weekly/monthly assembly (the page rebuilds the ambient bundle as-of for the run). Prod probe: scratchpad
`screeners-asof-prod.mjs` (27/28 — the one MTF miss was the probe's wait ending while the scan button still read
"Cancel"); `mtf-asof-diag.mjs` shows the as-of scan ranks a different combo set (top row changes); Setups checked
with `setups-asof-check.mts` (IRT: base 3050 → 2799 bars, median/hit stats differ). Not done (different shapes):
/scanner, /screener (main), /ma-slope, and the optimizers (they already take custom date ranges whose end is the
as-of); valuation screeners (P/D, Attribution) have no bar-replay concept. Chart surfaces that use the canonical
IndicatorsPanel (Correlation, Macro, PairRatios, …) already expose both "As of" fields; only Charts, Pairs, walls
and Levels have the bar-click pick.

## 17. Main Screener "As of" (2026-10-28, 21961eb)

`/screener` (single / pairs / pair-combo) gets "As of" (`screener-asof`) + "Latest" (`screener-asof-clear`) next to
the mode toggle, saved with the workspace, with the stale banner firing when the date changes after a run and the
nightly-alert button refusing while it is set. Mechanics: single mode → `stockScreenerEngine.screenTicker(symbol,
conditions, asOf)` → `evaluateCondition(…, asOf)` cuts the left series, the right series and the trading-date axis
after the day (`cutSeriesAsOf` / `cutDatesAsOf`), so "now" is that day's print, lookback windows end there and the
freshness rule is judged against that day; the RV verdict filter passes `asOf` into `rvVerdict.computeRvVerdict`
(points and date axis cut, so the verdict judges that day's last joint print). Pairs / pair-combo → `POST
/api/pairs-screen { …, asOf }`: the server walks the global date axis back to the day (`nDates`) and every stat
(z, spread, OLS, corr, half-life, Engle-Granger, relMult, maState) runs on that prefix; response echoes `asOf` +
`asOfDate`. Hand-offs: single rows' Charts label carries "@ date"; pairs rows' "Open in Pairs" passes
`{ anchorDate }` so /pairs anchors the ratio chart. Engine check `screener-asof-check.mts` (DLR/PLD/O: as-of "now"
value = the close on the day; lookback match dates ≤ the day; RV as-of reads an earlier print, n 808 → 390); prod
probe `screener-asof-prod.mjs`. Still not done: /scanner and /ma-slope (different shapes).

## 18. Signal Scanner "As of" (2026-10-28, c7a59d2)

`/scanner` gets "As of" (`scanner-asof`) + "Latest" (`scanner-asof-clear`) in the toolbar, saved with the
workspace, templates and the alert config; the nightly-alert button refuses while it is set. Mechanics:
`scannerEngine.loadScannerPrices(ticker, asOf)` cuts the close series after the day (`cutScannerPricesAsOf`)
before the ≥250-bar rule, so every signal series, bucket table and "best now" row (singles and pairs) is what it
was that day. The run remembers its date (`lastRunAsOf`, persisted with the results) so the floating
single/pair drill panels cut their own price loads the same way and the pairs table's "Open pair in Pairs"
passes `{ anchorDate }`; the progress line reads "Done — as of <date>". Singles' "Open in Charts" is a plain
ticker navigation (no trendline overlay to anchor). Engine check `scanner-asof-check.mts` (DLR/PLD/O rows take
that day's close and pick different signals/buckets; DLR/PLD pair ratio = that day's ratio); prod probe
`scanner-asof-prod.mjs`. With this, every detection surface except /ma-slope has an as-of.

## 19. MA Slope "As of" (2026-10-28, fe89799)

`/ma-slope` gets "As of" (`ma-slope-asof`) + "Latest" (`ma-slope-asof-clear`) next to Holdout, stored in the
page settings (so it rides the settings localStorage, the workspace tab and templates); the nightly-alert button
refuses while it is set. Mechanics: `maSlopeData.loadSlopeSeries(symbol, freq, asOf)` cuts the daily input
(`cutDailyInputAsOf`) / hourly bars after the day BEFORE the weekly-monthly assembly — so the trailing-partial
rule applies at the as-of (a week or month still forming on the date is dropped) — and before the hourly
minimum. `maSlopeSweep.ScanOpts.asOf` reaches `scanOne`'s load; the page passes `settings.asOf` to the universe
scan, the deep-dive sweep and the shootout; Charts hand-off labels carry "@ date". Engine check
`maslope-asof-check.mts` (DLR daily 4231 → 3980 bars ending 2025-10-27; weekly ends on Friday 2025-10-24; monthly
ends 2025-09-30 with October dropped; the fixed-EMA50 scan's last inflection moves from 2026-09 to 2025-09); prod
probe `maslope-asof-prod.mjs`. With this, every detection screen and chart surface has an as-of; see
`docs/earnings-reaction-plan.md` for the next feature plan.
