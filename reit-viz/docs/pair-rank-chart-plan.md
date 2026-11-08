# Pair Rank pair chart: make it pan and zoom like Charts

**Ask (2026-11-08):** on Pair Rank (Single or Ladder), clicking a ranked name and then one of its pairs opens
the pair chart. Click-drag to the left zooms in instead of panning, and the chart is hard to use. It should
scroll, pan and zoom exactly like the Charts tab.

The chart is the shared pairs chart: `PairDetailCharts` → `MiniChart` (`components/pairs/`), synced by
`usePairChartSync`. The same chart is used on about 12 pages (Pairs, Oscillators, RS Engine, …).

**Status (2026-11-08): P1–P4 SHIPPED** in one commit. Probe (`verify-prk-chart.mjs`): Ladder 23/23,
Single 22/22, Pairs (Compare) 5/5.

Notes from building it:
- The date mapping must use the chart's whole time axis. `series.data()` leaves out whitespace bars,
  and the z chart's main series starts after its warm-up, so MiniChart records the full axis
  (`chartAxisTimes`, debug hook `window.__pairChartAxis`).
- Past the last bar, a bar is extrapolated by its MEAN calendar length (about 1.45 days for daily),
  not the median (1 day). Otherwise daily and monthly disagree in the empty space on the right.
- A follower's own range change (refit, restore, D/W/M switch) snaps back to the driver's dates.
- The range fingerprint includes values, because an A/B swap keeps the same dates and length.
- The range buttons live in `PairDetailCharts`, so every page that uses it gets them. Only Pair Rank
  remembers the choice (`rangeStorageKey`).

---

## 0. What's wrong (measured with a headless drag, local build against prod data)

| Mode | Drag left 250 px | Drag right 250 px | Wheel |
|---|---|---|---|
| **Ladder** (M / W / D rungs stacked) | Window shrinks **71 → 30 bars** (monthly), 1,469 → 611 (daily). Right edge stays pinned on the last bar. **Pan turns into zoom-in.** | Partly zooms back out instead of panning | Zooms, but every later drag zooms again |
| **Single** | Pans correctly: same 1,491-bar window, shifted | Pans back | Zooms around the cursor |

Two causes:

1. **Ladder sync clips the pan.** Ladder rungs have different bar counts (monthly vs weekly vs daily), so
   `usePairChartSync(…, "time")` syncs by **date range**: it reads `getVisibleRange()` on the dragged chart
   and calls `setVisibleRange()` on the others. A date range can't include the empty space to the right
   of the last bar, so the library clamps it to the data. That clamped range is then echoed back to the
   chart being dragged. The left edge moves, the right edge can't, and the window shrinks: a pan becomes
   a zoom.
2. **It can't zoom out to the whole history (Single and Ladder).** `MiniChart` sets `minBarSpacing: 1`
   (Charts uses 0.05). At one pixel per bar, a 1,500 px chart shows about 1,500 days. The detail opened on
   the last 1,491 of 4,243 days and could not zoom out any further. `fitContent()` silently stops at that
   limit. This hits every page that uses the pairs chart, not just Pair Rank.

Also missing compared with Charts: there are no **1M … Max** range buttons, and no one-click way back to
the full view.

---

## P1. Ladder: pan stays a pan

- Rewrite the `"time"` mode of `usePairChartSync`. Instead of `getVisibleRange` / `setVisibleRange`:
  - take the dragged chart's **logical** range, including the empty space past the last bar;
  - convert each edge to a date using that chart's bar dates, extrapolating past either end by its bar
    length (1 month, 1 week or 1 day);
  - convert those dates to each other rung's bar index the same way, and call
    `setVisibleLogicalRange`.

  Every rung then shows the same dates, with the same padding, and nothing gets clamped.
- **Only the chart the user is moving drives the others** (pointer-down / wheel on that chart), the same
  rule as the Charts crosshair sync. A follower's own range-change event can't echo back and fight the drag.
- `"logical"` mode (Single and every other page) is unchanged.

## P2. Zoom out to the whole history, everywhere the pairs chart is used

- `MiniChart` `minBarSpacing` 1 → **0.05**, the same as Charts, so `fitContent()` really fits and the wheel
  can zoom out to the full history.
- Opening the Pair Rank detail shows the full history: the right padding is kept and nothing is cut off on
  the left.
- This shared change improves Pairs, Oscillators, RS Engine and the rest. Each one gets a drag-and-zoom
  check (below).

## P3. Range buttons like Charts

- Add the Charts set (1M 3M 6M YTD 1Y 2Y 3Y 5Y 10Y Max) to the detail header. It drives every stacked
  chart through the P1 sync.
- Pair Rank remembers the chosen range, so the next pair opens on the same window.
- Clicking the active range again resets the zoom (same as the wall range buttons).

## P4. Parity check against Charts

Compare it with a Charts pane, side by side:
- wheel zooms around the cursor;
- drag pans, including into the empty space on the right;
- drag on the price axis stretches it, and double-click on the price axis auto-fits;
- crosshair stays in sync across the rungs and the Z chart;
- pan and zoom survive indicator toggles and the A/B swap;
- the Labels / Px line chrome follows the app setting.

Fix any difference found. Run `verify-fit.mjs` on the detail overlay at 1024×640 so the new header
buttons wrap instead of clipping.

---

## Verify, ship

- Extend the reproduction probe (`repro-prk-drag.mjs`, a headless drag reading each chart's visible
  logical range). Checks:
  - **Ladder:** drag left/right keeps every rung's span within 2%, and all rungs show the same dates.
  - **Single:** the same.
  - The wheel zooms around the cursor.
  - Max shows the first bar.
  - Each range button shows the right number of days.
- The same drag check on Pairs (Compare) and one more pairs-chart page, so the shared change doesn't
  break them.
- One commit per phase (P1 + P2 can go together). Push, then a read-only prod check with writes blocked.
