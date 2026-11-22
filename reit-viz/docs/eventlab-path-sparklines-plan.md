# Event Lab › Performance: path sparklines that always draw, bigger, click to open (plan)

_Drafted 2026-11-21. Status: **S1–S5 SHIPPED 723f969e 2026-11-21, prod-verified** (user approved: "build all of it, use the pop-up"); build notes in §7. Builds on docs/perf-path-charts-plan.md (the sparklines shipped 2026-11-11)._

## 0. Ask (user's words)

> "go through the events lab, the pages within the events lab tab, and make sure that the mini charts are all
> showing? a lot of times they don't show up, like under path for all of these. the sparkline charts, they're not
> showing up. sometimes they don't load and if there's a way to click on them, right now they're just a little
> narrow. they're hard to kind of see when they expand"

## 1. Where the mini charts are

All "Path" sparklines live in the **Performance** family (`pages/eventlab/PerfFamily.tsx` and the sections it hosts).
Sigma, Event Study, Earnings, Guidance, Drivers and Earnings Calendar have full-size Recharts charts and no Path column.

| Table | Hook that builds the sparks | Cap today | Hover | Click |
|---|---|---|---|---|
| Periods / Quarterly / Monthly / Event Returns | `usePerfSparks` (lib/perfPathsData.ts) | first **400** rows of `displayRows` | one-line text tip | opens the inline `PathPanel` under the row |
| Seasonal Patterns (bull / bear) | `useSeasonalSparksLive` | first **600** windows | 260 × 96 zoom popover inside the cell | row click → inline `SeasonalPathPanel` |
| Upcoming Windows | `useSeasonalSparksLive` | first **400** windows | same zoom | row click → inline panel |
| Seasonal Rank › Windows | `useSeasonalSparksLive` | first **200** per side | same zoom | row click → inline panel |

Sparklines are 84 × 18 px everywhere (`components/perf/Sparkline.tsx`).

## 2. What's wrong (found 2026-11-21: code read + headless runs on prod, all writes blocked)

**Clean session (default universe, 72 names, no pairs):** every view draws all of its sparklines. Periods takes about
5–10 s (65 of 72 still loading at 3 s); Event Returns needs about 40 s before its table appears. So the drawing code
is fine. The failures come from the conditions below, and the user's saved setup triggers several of them.

**The user's saved setup:** a pair set with **72 legs**, which `usePairSet` resolves uncapped into
**2,556 pair rows**, on top of the 72 names, grouped by Sub-industry.

**With that setup restored (prod, writes blocked), Path cells 2 minutes after opening each view:**

| View | Drawn | Stuck on the loading shimmer for good |
|---|---|---|
| Quarterly | 2 | 70 of the 72 names on screen |
| Monthly | 33 | 39 |
| Event Returns | 4 | 69 (after the pair rows land) |
| Seasonal Patterns | 631 | 3,305 |
| Seasonal Rank | 400 | 758 |

**Root cause (confirmed with an instrumented dev build proxied to prod):** about 52 s after load the pair rows land,
and the table grows to 2,628 rows. `usePerfSparks` then computes exactly the **first 400 rows in sorted order**
(it reported 400 of 400 done), and almost all of those are pairs. The table renders **grouped by Sub-industry**, so
the 70 names at the top of the screen sit past that cutoff and are never computed. Nothing retries them, and the page
goes idle. Before the pair rows land, the same view had all 72 drawn, which is the user's "sometimes they show,
sometimes they don't".

### 2.1 Rows past the cap never get a sparkline (they shimmer forever): **the main cause**
`sparkRows = displayRows.slice(0, 400)` (PerfFamily ~1831). Any row past 400 renders `sp === undefined`, which is a
permanent grey shimmer. The same applies to the Seasonal (600), Upcoming (400) and Seasonal Rank (200) caps. With
**Group by** on, rows render group by group, while the cap counts in sorted order, so rows that are never computed
appear **near the top of the screen**, mixed in with drawn ones. Rows inside **collapsed** groups are still
computed, which wastes the budget.

### 2.2 "Not ready yet" gets cached as "no data" (a permanent "—")
- Basket and pair sparklines read their bars from `barsByName`. If a row reaches the hook before those bars arrive,
  `pathSource` returns `null` and the hooks cache that null under a key that doesn't change when the bars arrive.
  The effect re-runs, sees the key and skips it, so the row stays "—" for good.
- A real case: on **Event Returns**, pair rows come from `pairEventRows` and the pair bars come from `pairRowData`.
  These are two separate queries, and the second builds all 2,556 pair rows (slow), so the event rows usually win
  the race.
- Fetch failures are cached too: `srcCache` (module level) keeps a promise that resolved to `null` after a
  timeout or 5xx, and the hooks cache the `null`. That name shows "—" until a full page reload, which explains
  "sometimes they don't load".

### 2.3 One at a time
Both hooks `await` each row in turn: one slim `/api/ticker/<t>?m=close` request in flight. slimBatch allows 8, and
the server re-parses the ticker file on every request. The page only repaints every 12 rows (seasonal: 10), so the
column fills in jerky batches. When a sort or filter changes the row list, the walk restarts from the top.

### 2.4 The pair-row build starves the main thread (measured)
Two steps, both on the main thread:
- `loadPairBars` turns every pair into ratio bars in **one synchronous pass**: per pair, a `Map` of leg B plus an
  array of about 5,000 `{date, close}` objects. With 2,556 pairs that's roughly 13 million objects in one go, which
  explains the 1–1.7 GB heap below.
- `pairRowData` then builds a Periods row, a Monthly row and a **full seasonal scan** (`scanSeasonalWindows`) for
  every pair, pausing only every 25 pairs. With 2,556 pairs that runs for minutes, and the sparkline loop only gets
  a turn between batches.
- **Measured:** the pair rows took about 48 s to build in the dev run.
- **Freeze recorder (`/api/stalls`):** **47 of the last 50** recorded freezes are on `#/event-lab` (3–5 s each,
  heap 1.1–1.7 GB).

### 2.5 Too small, and the hover zoom gets clipped
- 84 × 18 px is hard to read.
- The seasonal zoom is a 260 × 96 popover drawn **inside the table cell** (`absolute bottom-full`). The table
  scroller is `overflow: auto` (TableWindow), so the popover is cut off at the top of the table and under the
  sticky header. On the first rows you see only part of it.
- Periods / Quarterly / Monthly / Events get no picture on hover, only a one-line text label.
- Clicking opens the detail inline, inside a table capped at 70 % of the window, with a 220 px chart.

## 3. Plan

### S1. Make every sparkline load (data side, `lib/perfPathsData.ts`)
1. **Driven by what's on screen, no fixed caps (fixes the confirmed root cause).** The hook takes the rows the
   table actually renders: the TableWindow slice plus overscan, **in render order** (groups included), with
   collapsed groups skipped. Visible rows go first, then a background prefetch walks on through the rest. No row
   can shimmer forever. Rows that scroll into view jump the queue. This replaces the 400 / 600 / 400 / 200 caps in
   all four tables.
2. **One shared queue hook** (`useSparkQueue`) behind both `usePerfSparks` and `useSeasonalSparksLive`. It keeps the
   same result types, so the call sites barely change. The dead `useSeasonalSparks` gets removed.
3. **Three states, not two**: a value / `none` (truly not enough history: cached) / `pending` (bars not loaded yet,
   or the fetch failed: **not** cached).
   - Composite rows with no bars → `pending`, and they recompute when their bars arrive. The key includes whether
     the bars are present.
   - Fetch errors: drop the rejected or empty promise from `srcCache`, retry once automatically after about 3 s,
     then show a small ↻ that retries on click.
4. **6 in parallel** (under slimBatch's 8-slot limit), not 1.
5. **Smooth fill**: repaint at most once per animation frame as results land (not every 10–12 rows). Changing the
   sort or filter keeps the cache and only queues the rows that are new.
6. **Heavy work off the main thread** (the repo rule: heavy client compute runs in Web Workers). Move the
   pair / basket composite row builds (`basketPerfRow` / `basketMonthlyRow` / `basketSeasonalRow`) into a worker:
   one `perfComposite.worker.ts`, rows streamed back in chunks with progress. Move the sparkline maths
   (shared/perfPaths) into the same worker, so the page stays responsive however large the pair set is. The
   results stay byte-identical (same shared functions, golden check in scripts/test-perf-paths.ts).
7. **"—" says why** (tooltip): "under 2 finished years", "no earnings dates", "no bars for this pair", "couldn't
   load: click to retry".

### S2. Bigger sparklines
- Default 84 × 18 → **120 × 24**. That fits the existing row height with `py-1`.
- A **Path size** control (S 84×18 · M 120×24 · L 180×34) next to the Paths toggle. It applies to all seven tables
  and is saved with the page state (serializeState), like `showPaths`.

### S3. A hover preview that's never cut off
- Replace the in-cell `zoom` popover with a **portal-rendered** floating preview (Radix HoverCard, which is already
  in `components/ui/hover-card.tsx`). It sits at the top of the page, flips to stay on screen and is never clipped
  by the table.
- **About 440 × 200**, with labelled axes (start / middle / end: day N, period names or ±days around the event), a
  zero line, the value under the cursor, best and worst years faintly, and a legend (average vs this year).
- The **same preview on every Path cell**, including Periods / Quarterly / Monthly / Events (today they only get
  the text tip).
- A short open delay (about 150 ms) so sweeping the mouse down the column doesn't flash popups.

### S4. Click opens a big chart
- **Clicking any sparkline** opens a large dialog (about 92 vw × 80 vh) holding the existing detail panel
  (`PathPanel` / `SeasonalPathPanel`), with the chart **about 460 px tall** instead of 220. It keeps the period
  chips, "Each (last 10)", the per-year table and "Period in Charts".
- **← / →** (keys and buttons) step to the previous / next row in the table's current order without closing. Esc
  closes it.
- The inline panel stays for value-cell clicks (today's behaviour) and gains a **⤢ Expand** button that pops it
  into the dialog.

### S5. Verify
- Headless probe on the verify server, then prod after deploy, with writes blocked and **the user's real saved
  state** (72-leg pair set, grouped):
  - each of the 7 tables: zero permanent shimmers 60 s after load, at the top **and after scrolling to the bottom**;
  - pair rows on Event Returns draw;
  - a forced failure (one ticker request blocked) shows ↻, and clicking it after unblocking draws the chart;
  - the hover preview's box is fully inside the window on the first and last rows;
  - the dialog opens, ← / → step through rows, Esc closes;
  - light and dark screenshots.
- `tsc` from reit-viz/; scripts/test-perf-paths.ts still passes (no maths changes).

## 4. Order and size
S1 items 1–5 and 7 are the fix the user is waiting on. They ship first, alone and small. S1 item 6 (worker) is the
biggest piece and ships as its own commit right after. S2 + S3 ship together (one Sparkline rewrite), then S4. Each
is one commit, verified on prod before the next.

## 5. Not in scope / open
- **Pair set size:** 72 legs → 2,556 rows also makes the pair rows themselves slow to build (`pairRowData`). S1
  makes sparklines load no matter how many rows there are; capping or paging the pair set is a separate decision.
- No changes to the numbers: paths still come from shared/perfPaths (golden-tested), so the last point still equals
  the table cell.

## 6. Probe notes (for whoever builds this)
- Scratchpad probes (2026-11-21): `spark-audit2.mjs` (prod, restored state, per-view census over time + scroll to
  bottom), `spark-dbg.mjs` (dev client on a spare port with `VERIFY_API=https://45-63-20-126.sslip.io`, reads a
  temporary `window.__spk` timeline). Writes blocked by request interception; the prod `__autosave__` workspace
  `updatedAt` was unchanged afterwards.
- Probe gotcha: the seasonal sparkline's amber "this year" `<path>` carries the testid `<id>-live`. A
  `[data-testid^="seasonal-…-spark-"]` selector matches it, and since it has no `<svg>` child it looks like a blank
  cell. Filter to `SPAN` elements and drop `-live` / `-zoom`.
- `?kiosk=1` runs do **not** restore the server workspace, so they never see the user's pair set. That's why a
  kiosk run reports everything drawing fine.

## 7. Build notes (2026-11-21) — where the code differs from the plan

**Files**
- `lib/sparkQueue.ts`: the queue (render order, on-screen first through an IntersectionObserver,
  6 in flight, `SPARK_PENDING`, one auto-retry, then a failure state).
- `lib/perfPathsData.ts`: `usePerfSparks` / `useSeasonalSparksLive` built on the queue (no caps); `pathSourceOrPending`; failed sources
  are no longer cached; composite sources are memoised per bars array.
- `components/perf/SparkCell.tsx` (states via `data-spark-cell` = loading / none / failed / ready); `Sparkline.tsx` (size from
  context + portal preview); `pathSize.tsx`; `PathDialog.tsx`.
- `lib/perfCompositeRows.ts` (the basket / pair builders, moved verbatim out of PerfFamily); `lib/perfCompositeRun.ts` +
  `workers/perfComposite.worker.ts`; `lib/lazyBars.ts`.
- Golden: `scripts/test-perf-composite-rows.ts` (worker kernel == old inline loop; daily / weekly / monthly, custom range, pct /
  level baskets).

**Differences from the plan**
- **Per-cell subscriptions (not in the plan).** In the first build, every landed result re-rendered the whole table (3,936
  rows on Seasonal Patterns): 88 long tasks over 200 ms. Each `SparkCell` now subscribes to its own key
  (`useSyncExternalStore`), so only the cells that changed re-render: 7 over 200 ms.
- **Sparkline maths stays on the main thread** (plan S1.6 said worker). Each spark is a few ms, done on-screen first and
  time-sliced (8 ms budget). Moving it would mean shipping every source series to a worker. The heavy part (2,556 ratio
  series + seasonal scans) IS in the worker.
- **Pair bars are lazy** (`lazyBarsRecord`, LRU 300): the 13M-object up-front build is gone. Event Returns pair rows build
  in chunks of 100 with bars made per chunk.
- **Empty closes for a workbook row now count as a load failure** (the loaders fall back to an empty record), so the cell
  shows ↻ retry instead of a permanent "—".
- **The worker says "ready" on load**; if that doesn't arrive within 8 s (or the worker fails to load), the same kernel
  runs inline, so rows can never sit at "0 / 2556".
- **The hover preview has no best / worst-year lines**: a sparkline only carries the average (+ this year). The pop-up has
  them.

**Verify (scratchpad, dev client on 5212 proxied to prod, the user's restored workspace)**
- `verify-sparks.mjs`: every view resolves every on-screen cell (top and after scrolling to the bottom) after the 2,556 pair
  rows land.
- `verify-sparks-ui.mjs`: size S / M / L widths; the preview is portalled and fully on screen at the top and bottom rows; the
  pop-up opens, ← / → step, Esc closes; Expand from inline panels; a blocked PLD request shows retry and draws once
  unblocked. Passes in dark and light.
- **Probe gotcha:** block writes with CDP `Fetch.enable` patterns limited to `*/api/*`. Puppeteer's
  `setRequestInterception` also intercepts module-worker scripts, and the worker can then never evaluate.
- **Prod (after deploy), the user's saved state:** all six views pass, and stalls over 200 ms went from **103 to 6** (same
  probe flow on the old prod build: 103, 66 of them from the main-thread pair build during load).
- **Remaining stalls:** about 2 s right after switching to Seasonal Patterns, and about 1.2 s for Seasonal Rank. These
  predate this change. An old-vs-new A/B trace on the same dev setup shows the same work: about 490k layout objects and
  layout ~1.4 s vs ~1.6 s, script ~2.4 s vs ~2.6 s. The tables put every row on the page at once (3,936 / 1,158 rows).
  The fix is to show only the rows in view (follow-up). CSS containment on the cells and disabling the
  IntersectionObserver were both tried: neither changed it.
- **Follow-up BUILT 2026-11-21 (user: "build the seasonal patterns table windowing too").**
  - `TableWindow` gained optional per-item `heights` (prefix sums + binary search; the fixed-height path is unchanged
    for its 15 other users).
  - Seasonal Patterns bull / bear tables (`WindowsSection`):
    - items = name groups (ticker layout: rows share rowSpan cells) or single rows (flat);
    - height = measured row height × windows, plus the measured open-panel height;
    - the measurement effect runs only when row height can change.
  - The flat layout's 2,000-row cap is gone (every window is reachable).
  - Both Seasonal Rank tables are windowed the same way.
  - Dev client with the user's state: Seasonal Patterns has 49 rows on the page of 3,905. Rows were on screen at every
    scroll position (both tables, with a panel open, flat layout); the flat layout reaches row 3,905; Seasonal Rank
    reaches rank 556 of 556.
  - Probe: scratchpad verify-window.mjs.
  - **The windowing alone didn't remove the switch pause.** Profiling the Seasonal Rank → Seasonal Patterns switch
    found:
    - (a) the "vs rest of scope / vs own sub-industry" excess rows: ~144 seasonal scans on the main thread in 10-scan
      chunks (~350 ms tasks for ~7 s on prod). Moved to the worker (`buildSeasonalRows` / `runSeasonalRows`); parity
      test section 3. Group calls output is identical (37 / 6 vs-scope, 19 sub-industry lines);
    - (b) the spark queue precomputing all 3,905 off-screen sparks. Background work now stops 150 tasks past the
      furthest on-screen task (`PREFETCH`); scrolled-in rows jump the queue;
    - (c) the row measurement forcing a synchronous layout inside the commit. It now runs one animation frame later.
  - Dev build, user state: Seasonal Patterns switch 2.6 s → 1.4 s; Seasonal Rank 1.75 s → 1.15 s; no chunked stalls
    after; scrolling has no task over 200 ms.

  - **Second pass on the remaining ~1.2 s switch pause (2026-11-22).** Profiles (prod + dev, user state):
    - Seasonal Patterns: the Upcoming windows table drew every window for one frame on mount (before the saved
      search restored): 1,845 rows, ~80k elements → a 300 ms layout + 160 ms style recalc over 127k layout objects.
      The Upcoming table now uses `TableWindow` too (variable heights for the open path panel, `maxHeight` prop for
      its 38vh / 70vh caps, threshold 150, markers `data-urow` / `data-upanel`). Peak DOM during the switch:
      84k → 6.3k elements.
    - Seasonal Rank: `seasonalRankScores` (the Group calls panel's live scores) ran in a render `useMemo`
      (~0.3–0.8 s). Now `runSeasonalRankScores` in `perfGroupValidate.worker.ts` (`view: "sr-scores"`, packed
      dates + Float64Array closes), cached per (bars, settings, day); the panel shows "Scoring…" meanwhile. Calls
      identical to the old build (same-day text diff).
    - `shared/seasonalScan.isoAddDays` (millions of calls from scans and path charts) — a Date-free fast path for
      valid YYYY-MM-DD + whole days, 3.5× faster; identical to the Date version on 29.5M date × offset pairs plus
      edge cases (`scripts/test-iso-add-days.ts`). Anything else falls through to the Date code.
    - Dev build: Seasonal Patterns switch 1.59 s → 0.31 s; Seasonal Rank 0.94 s → 0.21 s.
