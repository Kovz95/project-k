# Trendlines, S/R levels & chart patterns — audit + build plan

_Drafted 2026-10-01 (HEAD c5f2ad0). Status: **PLAN ONLY — nothing executed.**_

## 0. Goal (user's words, condensed)

1. The app should **auto-detect trend lines** — diagonal trendlines and horizontal
   support/resistance — and **chart patterns**.
2. Show **only the main, big lines that matter** — no clutter.
3. Be able to **screen all stocks** for names that **recently crossed a trendline or
   S/R level, or broke a pattern shape** — from the screeners, the Charts page, and the
   watchlist page.

**The one rule:** every surface (Charts, screeners, walls, watchlist) must use the
*same* engine, the *same* "key lines" selection and the *same* event definition, so a
break listed on a screener is the same line, drawn at the same place, on Charts.

---

## 1. What exists today (inventory)

### 1.1 Engines (all client-side)
| Engine | File | Detects | Notes |
|---|---|---|---|
| Diagonal trendlines | `components/Trendlines.tsx` `detectTrendlines` | pivot-pairs / fractals / RANSAC lines, touches, r², `broken`, `brokenAtIndex`, `currentProjection` | score = touches .3 + r² .25 + longevity .2 + recency .25 (×0.7 if broken); recency measured vs wall clock, not last bar |
| Horizontal S/R | `lib/srLevels.ts` `detectSRLevels` | clustered pivot levels, MA-as-level, fib | **no broken / flipped state** |
| Chart patterns | `lib/detectChartPatterns.ts` | 18 patterns, each with `neckline` (trigger) + `target`, `rankRelevance` | **no breakout / confirmed flag**; `endIdx` = last pivot for reversals/triangles/wedges (not the break) |
| Channels + fractal crosses | `lib/computeAutoTrendlines.ts`, `lib/fractalTrendlines.ts` | OLS channels; last-2-pivot lines | used by Pattern Screener + Auto-Trendline Backtest |
| Breakouts | inline in `pages/LevelsAndTrendlines.tsx` + `universalSignalCatalog` | Donchian N-bar break, squeeze→expansion | duplicated |
| Duplicates | `SeededOverlaysManager` (own line scorer + own horizontal clustering), several pivot finders | — | 3 horizontal and 3 diagonal implementations |

### 1.2 Surfaces
| Surface | Trendlines / S/R / patterns today | Gaps |
|---|---|---|
| **Charts** (`/`) | Toggles in IndicatorsPanel: Auto Trendlines (top 6), S/R (top 6, horizontal), Fib (10 lines), Fractal lines, Patterns (default **12**, all history) | No "near price" / count control; broken lines still extended to today with no break marker; no S vs R colouring; **no break/crossing markers**; ~40–70 series if all on |
| **/levels** Crossing Screener | rows: kind, direction, candles ago, Vol×, score; universe/basket/pair scope | **BUG: crossing detection is wrong** (see D1) |
| **/pattern-screener** | pattern present + age in bars | reports *presence*, not *breakout*; close-only; sensitivity forced to max (D2) |
| **/auto-trendline-backtest** | historical hit rates of fractal-line crosses | different engine from Charts |
| **/universal-screener** | Donchian, 52-wk break, regression-channel break, Supertrend … | **no trendline / S/R / pattern signals** |
| **Chart Walls** scan | pattern recent / trendline broken recently / near line | scans the tile metric (P/FFO) by default, close-only, no volume, "pattern hit" = pattern finished, not broken |
| **Watchlist** | **does not exist** (no route, no component). Closest: Chart Walls, Baskets, Charts carousel | needs a decision (§4) |
| Alerts | none | out of scope unless requested |

---

## 2. Defect ledger (found during inventory — verify first)

| ID | Severity | Where | Problem |
|---|---|---|---|
| **D1** | **High** | `pages/LevelsAndTrendlines.tsx:172` `detectCrossDirection` | Compares *direction of price move* vs *slope of line*; never tests a sign change of (close − line). Flat levels (S/R, fib) can **never** produce a row; any falling line "crosses up" on any up-day far below it; real crosses of rising lines are missed. Trendline/MA crossing rows are mostly false positives. |
| **D2** | High | `lib/computeAutoTrendlines.ts:180` + `pages/PatternScreener.tsx:162` | `minR2 → sensitivity = (1−minR2)·333` → default 0.6 ⇒ 133 → clamped 100 (loosest). Charts uses 60, Walls 50. Screener floods with weak patterns. |
| D3 | Med | `detectChartPatterns` | No breakout event: neckline/boundary close-through never evaluated; `endIdx` ≠ break bar for reversals & triangles. |
| D4 | Med | `srLevels` | Horizontal levels have no broken / role-flip (S→R) state. |
| D5 | Med | Charts | Broken diagonals drawn to today (dashed) with no break marker; S/R top-6 may sit far from price; Fib always 10 lines; patterns 12 over all history → clutter. |
| D6 | Med | all surfaces | Same ticker → different lines: Charts top 6 OHLC, /levels top 10, Walls top 8/top 3 close-only, Seeded multi-mode different engine; pattern sensitivity 60/50/100. |
| D7 | Low | Pattern Screener adapter | patterns run on closes only; `patternPivotLookback`, `patternMinTouches` ignored. |
| D8 | Low | `Trendlines.tsx` | recency decays from wall-clock date, not last bar (stale tickers score low). |
| D9 | Low | IndicatorsPanel copy | says "pivot-pair RANSAC"; default method is pivot-pairs. |

---

## 3. Target design

### 3.1 One shared "key technicals" module (new `lib/keyTechnicals.ts`)
Input: OHLCV + timeframe. Output, per ticker:
- **keyDiagonals**: ≤ **3** lines (default), ranked by score, unbroken *or* broken within the
  recent window; each with touches, r², slope/day, current value, distance %, `brokenAt`.
- **keyLevels**: ≤ **2 support + 2 resistance** (default) **nearest to price** (within
  N×ATR or X %), labelled S or R relative to last close, with touches, last touch, `brokenAt`
  / `flippedAt`.
- **keyPatterns**: ≤ **2** patterns (default) whose end is within the lookback, confidence ≥
  threshold, each with neckline/boundary, target, **status** = forming / triggered
  (broke out) / failed, `breakoutAt`, direction.
- **events[]**: a single event list — `tl-break`, `level-break`, `level-retest`,
  `pattern-breakout`, (`donchian-break`, `squeeze-break` kept) — each with bar index, date,
  direction, close-beyond %, **Vol×** (bar volume ÷ 20-bar avg), confirmed flag.

**Event definition (shared, fixes D1/D3; as built: close ≥ 0.5% beyond the line, hysteresis — see KEY_DEFAULTS.breakPct):** a cross happens at bar *t* when
`sign(close[t−1] − line[t−1]) ≠ sign(close[t] − line[t])`, with **confirmation** = close
beyond the line by ≥ `breakPct` (default 0.5–1 % or 0.25 ATR) and optionally holding K bars
(default 1). Pattern breakout = confirmed cross of the pattern's neckline/boundary in the
pattern's breakout direction after `endIdx`. "Recent" = within `lookbackBars` (default **20**,
user-set; 1 = last candle). No volume requirement (Vol× reported only).

All existing engines stay as the *detectors*; the module only does selection + events, so
risk is contained. SeededOverlaysManager multi-mode and the Walls scan should call it
instead of their own scorers.

### 3.2 Clutter policy (Charts default)
- New **"Key levels" mode** (default ON): draws only keyDiagonals (3) + keyLevels (2S/2R)
  + keyPatterns (2). Controls: max lines per kind, "near price ±%", show broken lines
  (off by default; when on, the line stops ~5 bars after the break with a ✕ marker).
- "Show all" keeps today's behaviour for power use.
- S green / R red; patterns drawn with neckline + target only (no full polyline unless
  hovered/selected); Fib default off.
- Break **markers** on the price bar (▲/▼ + short label "TL break", "S/R break",
  "H&S breakdown") and an ⓘ legend explaining each line.

### 3.3 Screening
- **One "Breakouts" screener** — upgrade the /levels Crossing Screener (keeps its UI, scope,
  Vol×, CSV, send-to-Charts, column filters) to read `events[]` from the shared module;
  add pattern breakouts. Columns: ticker, event type, subtype (line/level/pattern name),
  direction, bars ago, date, close-beyond %, Vol×, line/level strength, pattern target %.
  Quick presets: "Last 5 days", "Volume-confirmed", "Bullish breaks", "Bearish breaks".
- **Pattern Screener**: add `status` (forming / triggered / failed), breakout bar, neckline
  and target columns; fix D2 sensitivity mapping; use OHLC.
- **Universal Screener**: add 3 signals — `tech.trendline_break`, `tech.sr_break`,
  `tech.pattern_breakout` — so they can be combined, ranked and backtested with the rest.
- **Charts page**: a "Recent breaks" chip/list for the active ticker; optionally a
  "Scan this basket" button that opens the Breakouts screener pre-scoped.

**Core screen (user's requirement):** condition = {trendline break | S/R level break |
pattern breakout | any}, direction = {up | down | either}, **within the last N candles**
(N input, default 20, 1 = last candle), timeframe D/W/M, scope = universe / classification /
basket / single / pair. Result row = the most recent qualifying event per ticker (+ "show
all events"). Same screen reachable from Charts ("Scan…" button pre-scoped to the current
basket/universe).

### 3.4 Watchlist (DEFERRED — §4 Q1: a basket-scoped Breakouts screen covers it)
Recommended: a **Watchlist page** (`/watchlist`) backed by a saved basket/list (server
prefs, so it survives devices). One row per ticker: last, day %, **nearest support /
resistance + distance %**, **nearest key trendline + distance %**, **latest event (type,
bars ago, Vol×)**, **active pattern + status/target**, plus sparkline and click-to-Charts.
Column filters on every column (existing system), sort by "most recent break".
Alternative: extend Chart Walls' scan to price + the shared module (cheaper, but walls
are metric-chart grids, not a list).

---

## 4. Decisions (answered 2026-10-01)
1. **Watchlist:** no separate page needed — the Breakouts screener can be scoped to any
   basket (a basket *is* the watchlist). **Confirmed by user: no watchlist page.**
2. **"Recent" / lookback:** default **20 trading days**, user-adjustable; "1" = last candle only.
3. **Volume confirmation:** **not required**. Vol× stays as an informational, filterable column.
4. **Line budget on Charts:** **3 diagonals + 2 S / 2 R + 2 patterns** — approved.
5. **Patterns:** **all 18**.
6. **No alerts.** The need is a screen: "broke a pattern / S/R level / trendline within the
   last N candles (N = 1 … lookback)".

---

## 5. Phases

| Phase | Work | Ships |
|---|---|---|
| **P0 Verify & fix correctness** | Reproduce D1/D2 with unit tests on synthetic series; fix `detectCrossDirection` (sign-change + confirmation) and the sensitivity mapping; re-run /levels + Pattern Screener checks | bug-fix deploy |
| **P1 Shared module** | `lib/keyTechnicals.ts` (selection + events), unit tests (synthetic up-trend break, flat-level break & retest, H&S neckline break, triangle breakout, false-break rejection); worker-safe | lib only |
| **P2 Charts** | Key-levels mode + clutter controls, S/R colouring, break markers, ⓘ legend, recent-breaks chip; keep "show all" | Charts deploy |
| **P3 Screeners** | Breakouts screener on the shared events; Pattern Screener status/breakout cols; Universal Screener 3 new signals (+ backtest) | screener deploy |
| ~~P4 Watchlist~~ | deferred (§4 Q1) — basket-scoped Breakouts screen instead | — |
| **P5 Consistency** | Walls scan + SeededOverlays + Pairs/Correlation patterns on the shared module; parity checks | cleanup deploy |

Each phase: tsc, local browser checks (Vite :5199), commit, push, deploy, **prod verify**
(kiosk + blocked stores + store snapshot diff), per the established workflow.

---

## 6. Checks (pass criteria)

| ID | Check | Pass |
|---|---|---|
| E1 | Synthetic flat level at 100, closes 99→101 | 1 `level-break` up at that bar; none before |
| E2 | Falling line far above price, price rising but below | **no** event (D1 regression) |
| E3 | Rising support, close drops through by ≥ breakPct | 1 `tl-break` down; Vol× computed |
| E4 | Touch-and-reject (close crosses < breakPct, back next bar) | no confirmed event |
| E5 | Synthetic H&S, close through neckline | `pattern-breakout` down at break bar, target = neckline − head height |
| E6 | Same ticker on Charts vs Breakouts screener vs Watchlist | identical line endpoints/values and event dates |
| C1 | Charts key-levels mode on 10 real tickers | ≤ 3 diag + ≤ 4 horizontal + ≤ 2 patterns drawn; S/R within ±near% |
| C2 | Break marker present at event bar; legend lists every drawn line | yes |
| S1 | Breakouts screener over universe, last 10 bars | every row's cross verified by recomputing sign change from raw closes (100 %) |
| S2 | Pattern Screener default run | hit count within sane band vs Charts sensitivity 60 (not flooded) |
| S3 | Universal Screener new signals | fire on the same dates as S1 events; backtest runs |
| W1 | Watchlist row values | match Charts + screener for the same ticker |
| X1 | Performance | universe scan in a worker; UI frame gaps < 100 ms |
| X2 | Prod | all of the above on https://45.63.20.126, store snapshot unchanged |

---

## 7. Gotchas to remember
- Prod stores: probes must use `?kiosk=1` + blocked store URLs + snapshot diff.
- AVB and EQR merged into **VMRK** — Yahoo returns 1 bar for AVB/EQR; don't use them as
  test tickers (use CPT, PLD, O, VMRK).
- Charts single-ticker Levels run auto-expands the detector row (don't click it again).
- Heavy scans must run in Web Workers; never persist result arrays in usePersistedState.

## 8. Status
| Phase | Status |
|---|---|
| P0 | ☑ shipped b44a30b (prod verified: 394/394 crosses on the right side, level rows present) |
| P1 | ☑ lib/keyTechnicals.ts (14 unit tests) |
| P2 | ☑ Charts "Main lines only" (default ON) + S/R side colours + break markers |
| P3 | ☑ Levels screener: chart-pattern breakouts + top-3 default (4e300cb); Universal Screener: tech.trendline_break / tech.sr_break / tech.pattern_breakout, walk-forward (no lookahead, unit-tested); Charts "Scan all stocks for breaks" link |
| P4 | deferred |
| P6 | ☑ One screen for current AND broken: Levels screener Status column (Broke / Intact / Forming / Failed, "Include current" toggle); per-family pattern boundaries (sloped triangle/wedge/flag lines, neckline vs extremes for reversals, rim vs cup low) — neutral patterns break either way, recent consolidation breakouts no longer hidden; all 18 patterns verified (17 in live data + synthetic asc/desc triangle & rectangle); Charts marks failed patterns |
| P5 | ☑ Breaks need a close ≥ 0.5% beyond the line with hysteresis (no whipsaw; Levels screener "Break ≥ %" setting); Chart Walls scan on the shared module (pattern breakouts/forming, key-trendline breaks, new S/R-break kind, 20-bar default) |
