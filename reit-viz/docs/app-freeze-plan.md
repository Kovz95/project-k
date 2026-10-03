# App freeze ("Page Unresponsive") — triple-check plan

**Symptom (user, 2026-10-03):** while using the app, a click freezes the *entire*
tab — no clicks, no tab switching — until Chrome shows **"Page Unresponsive — Wait /
Exit page"**. Intermittent ("a lot of times"), on the user's machine.

**What that means technically:** Chrome only shows that dialog when the page's main
thread has not returned to the event loop for several seconds. A slow server, a
slow network, or a Web Worker can never cause it — the cause is JavaScript (or
layout/paint/GC triggered by JavaScript) running synchronously on the main thread.

**Prior work:** the 2026-08 freeze effort (e36060a→99bf435) fixed every *known*
heavy main-thread path (Correlation matrix cap, all optimizers → Web Workers,
results-persistence stalls, bounded caches, LiqCap caps) and stress-verified prod.
Since then a lot shipped (walls + scan, keyTechnicals, Levels status table, Yield
Corr, Macro Sensitivity, fundamentals, stale banner, …) — none of it re-audited for
main-thread cost.

The plan attacks the problem from **four independent directions**, so a cause
that slips past one is caught by another:

| # | Direction | Catches | Weakness covered by |
|---|---|---|---|
| 1 | **Field capture** on the user's machine | the *real* freeze, whatever triggers it | — (ground truth) |
| 2 | **Synthetic sweeps** (routes, journeys, 1× and 4× CPU) | anything reproducible from a clean state | 1 (user-specific state/usage) |
| 3 | **Long-session soak** | leaks / GC pressure / accumulated state | 2 (short runs) |
| 4 | **Static code audit** | pathological inputs no probe happens to hit | 2 + 3 (coverage gaps) |

---

## 1 · Hypothesis inventory (what *can* lock the main thread here)

| ID | Class | Concrete shapes in this codebase |
|---|---|---|
| H1 | **Synchronous compute on click** | detectors (patterns/trendlines/S-R/fib/keyTechnicals walk-forward) on long/hourly series; screener runs not on workers (Levels, Pattern Screener, Universal, MTF, Macro Sensitivity, Yield Corr, PCA, Factor backtest); O(n²) pair loops |
| H2 | **Render storms** | huge un-virtualised tables (Global universe 9.4k rows, Data Explorer), N×N grids, effect loops / unstable deps re-running heavy effects per frame (the class fixed today in 695ac10), setState cascades across Dashboard |
| H3 | **Unbounded loops on bad input** | `while` loops in detectors / fib / Schmitt triggers / date-axis builders that never terminate on NaN, flat or degenerate series (a true infinite loop = permanent freeze, "Wait" never helps) |
| H4 | **Synchronous storage I/O** | `JSON.stringify` + `localStorage.setItem` of large state (workspace autosave, persisted results, seeds, IDB price-cache serialisation), `JSON.parse` of multi-MB payloads (global-universe 4.5 MB, custom-charts list 455 KB with state blobs) |
| H5 | **Memory pressure / GC** | leaked LWC charts or canvases, module caches, listeners stacking on re-run (the sub-chart leak fixed today), long sessions → multi-second major GCs or the tab near its heap limit |
| H6 | **Layout thrash** | ResizeObserver ↔ chart resize feedback loops, forced reflow in loops (measure-then-write per row), banner appearing/disappearing re-flowing every chart |
| H7 | **Environment** | browser extensions injecting into the page, GPU/canvas driver stalls, low free RAM on the machine, many heavy tabs in one renderer process |

## 2 · Phase 1 — Field capture (ground truth from the user's machine)

The freeze is intermittent and user-specific, so the strongest single step is a
**flight recorder** that reports what the page was doing when it froze — even if
the user then clicks "Exit page".

1. **Breadcrumbs (main thread, cheap):** ring buffer of the last ~50 events —
   route changes, clicks (testid / text of target), key toggles, ticker/frequency
   switches — mirrored to the watchdog worker.
2. **Long Animation Frames (LoAF, Chrome 123+):** `PerformanceObserver({type:
   "long-animation-frame"})` gives every frame >50 ms with **script attribution**
   (`sourceURL`, `sourceFunctionName`, `invoker`) — i.e. *which function* blocked.
   Keep the top entries per session.
3. **Watchdog worker (the key piece):** a dedicated Worker pings the main thread
   every 500 ms. If no reply for ≥3 s it declares a freeze and — because workers
   keep running while the main thread is blocked — **POSTs a report itself**
   (`/api/freeze-reports`: route, breadcrumbs, last LoAFs, heap size, uptime,
   UA, viewport). When the main thread recovers it posts the stall duration +
   the LoAF entry for the frozen frame (now complete, with attribution).
4. **Server:** tiny append-only table + `GET /api/freeze-reports` (admin view or
   just JSON) so reports can be pulled without asking the user for anything.
5. **User-side, zero-code:** when it freezes, before clicking "Exit": Chrome ⋮ →
   More tools → **Task Manager** — note the tab's CPU % and memory. Pegged CPU =
   H1–H4/H6; memory near limit = H5. Also try the app once in a **Guest window**
   (no extensions) to rule out H7.

**Exit criterion:** ≥1 captured report pointing at a function/route, or a week
of normal use with the recorder silent (then the fixes from 2–4 are presumed to
have covered it).

## 3 · Phase 2 — Synthetic sweeps (reproducible triggers)

1. **Route sweep** (`freeze-sweep.mjs`): every route (72) on prod, load + click +
   hover, long tasks + rAF gaps + ping latency. Run at **1×** and **4× CPU
   throttle** (4× ≈ a busy/slow laptop; turns 300 ms stalls into 1.2 s ones).
2. **Journey sweep:** scripted "real use" per heavy page — Charts (ticker carousel
   ×20, D/W/M/1H switches, indicators on/off, patterns + trendlines + S/R on,
   duplicate panes, layout 2×2), Walls (page flips, scan, expand), Levels (run,
   sort, filters, status), screeners (run, sort, filter, hand-off to Charts),
   Correlation / Yield Corr / Macro Sensitivity (run + tab switches), Global
   universe (scroll, filter). Same metrics, 1× and 4×.
3. **Pathological inputs:** off-universe Yahoo symbols, tickers with short or
   gappy history, flat series, pair ratios, baskets, hourly mode on every
   detector — the H3 hunting ground.
4. **Visibility cycling:** background the tab 5–30 min (throttled timers pile up),
   foreground + click — mirrors "I come back and click on it".

**Bar:** no main-thread block > 500 ms on any route or journey at 4×; any > 1 s
is a defect.

## 4 · Phase 3 — Long-session soak (H5)

2-hour loop of the journeys on one tab; every 10 min record `performance.memory`
/ CDP heap usage, LWC chart instance count, listener counts, detached DOM nodes
(heap snapshot diff at 0 / 60 / 120 min), and the GC pause histogram from a
trace. **Bar:** heap and chart count flat after warm-up; no major GC > 500 ms.

## 5 · Phase 4 — Static code audit (H1–H6, coverage gaps)

Parallel code sweeps, each producing file:line findings ranked by worst-case cost:

- **A. Unbounded loops:** every `while` / `for(;;)` / recursion in `lib/` and
  detectors — prove termination for NaN / flat / length-0/1 / huge inputs.
- **B. Click-path compute:** every onClick / onChange → what runs synchronously
  before the next paint; flag anything O(n²) or touching full history × universe.
- **C. Effect hazards:** effects whose deps are minted per render (literal
  `[]`/`{}`, inline `.map`, inline closures) and that do heavy work or create
  charts; setState-in-effect loops.
- **D. Render size:** lists/tables rendered without a cap or virtualisation where
  `n` can reach thousands.
- **E. Storage I/O:** every `localStorage.setItem` / `JSON.stringify` /
  `JSON.parse` on a hot path and its worst-case payload size.
- **F. Leaks:** subscriptions / listeners / LWC charts / ResizeObservers without
  symmetric cleanup.

Each finding → probe that reproduces it → fix → probe passes.

## 6 · Fix + verify gates

Every fix ships with: the probe that showed the stall (before/after numbers),
the relevant existing suites green (charts/detect/walls/QoL), deploy, prod
re-run of the route + journey sweep at 4×, prod stores snapshot-identical.

## 7 · Status

| Phase | Status | Notes |
|---|---|---|
| 2.1 route sweep 1× | running | first 11 routes clean (max block 270 ms, `/data`) |
| 2.1 route sweep 4× | queued | after 1× finishes |
| 1 field capture | proposed | needs a small server endpoint (append-only) |
| 2.2–2.4, 3, 4 | not started | |
