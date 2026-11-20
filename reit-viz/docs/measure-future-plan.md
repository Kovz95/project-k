# Measure tool → drag into the future (blank space past the last bar)

**Status (2026-11-20): M0–M6 all built.** Tests: `scripts/test-future-bars.ts` (33 checks) and
`verify-measure-future.mjs` (17 checks: local + prod). Changes from the plan made while building:
- Points within 4 px of the last bar snap to it. Zoomed out, bars are sub-pixel, so a click on
  the last close otherwise landed a bar off.
- Edge auto-extend ramps linearly (1 → 8 bars per frame) instead of growing by a % of the span.
  The % version compounded to the 2,000-bar cap in about a second.
- Also fixed: measure x ignored the left price scale (panes with a left-axis overlay).

**Ask (2026-11-20):** on Charts, click the last data point with Measure, drag right into
the empty space past the last bar, and read off "300 bars ahead → +X% at this price,
on date D". Today the tool only works where there is data.

## Why it doesn't work today (root cause)

Two separate clamps, both in `client/src/components/ChartPane.tsx` and
`client/src/lib/measurePrimitive.ts`:

1. **Point resolution clamps to the last date.** In the measure effect's `resolvePoint`
   (`ChartPane.tsx` ~3794), `ts.coordinateToLogical(x)` *does* return a logical index
   in the blank area, but `ts.coordinateToTime(x)` returns `null` there. The fallback
   then does `axisDates[min(len-1, round(logical))]`, so every point past the end becomes
   the **last date**. The drag looks frozen at the edge, and bars/days stop counting.
2. **The overlay can only place dates that exist on the axis.** `MeasureRenderer.draw`
   uses `ts.timeToCoordinate(time)`, which returns `null` for any date not on the axis,
   and in that case it draws nothing. So even a correctly projected future date
   wouldn't render.

**Bug found along the way (W/M modes):** that same fallback indexes `fullDates` (the
*daily* axis). On Weekly/Monthly the logical space comes from `spacerTimes`, which is
weekly or monthly. A logical index of about 900 weekly bars therefore lands on daily
date #900, years in the past. Today, dragging past the last bar on W/M can put the
endpoint at a random historical date. The fix is to read the spacer's own axis
(`spacerAxisRef.current`), which M1 does anyway.

**What already works for us:** lightweight-charts (5.1.0) lets the time scale scroll
past the last bar. The limit is `maxRightOffset = width/barSpacing − 2`, so up to
nearly a full pane of blank space. All Charts panes share one spacer axis and sync
by **logical** range, so blank space past the end syncs between panes, sub-indicator
charts and P/D subplots (`syncChartsByTime.mapLogical` already extrapolates bar for
bar after the data). We don't need to touch the axis, only the measure tool.

## Design

**Future point model.** A point is "ahead" when `round(logical) > lastIdx`, where
`lastIdx = spacerAxis.length − 1`. It is stored as:

- `ahead = round(logical) − lastIdx`: the number of whole bars past the last bar.
  Snapping to whole bars means "300 bars" is exact.
- `anchorTime = spacerAxis[lastIdx]`: the last real axis time when the point was drawn.
- `time = projectAxisTime(spacerAxis, ahead)`: the projected calendar date, used for
  the readout and for days.
- `price` = the cursor price. Magnet does nothing here because there is no data to
  snap to. The start point still snaps when it's on a real bar, so "click the last
  close" works with Magnet on.

The renderer places future x positions with `logicalToCoordinate(anchorLogical + ahead)`,
where `anchorLogical` comes from `anchorTime`. If the axis gains a bar while the chart
is live (Yahoo price extension appends), the endpoint stays on the same projected
date.

**Projection calendar.** A new pure lib reads the cadence from the axis itself, so it
works for D, W and M axes and the per-pane C/W/M chips without being told the mode:

| Axis cadence (median gap of last ~60 bars) | Next bar |
|---|---|
| ≤ 4 days → daily | `nextNyseTradingDay` (weekends + NYSE holidays skipped; prod axis has no holiday rows) |
| 5–10 days → weekly | last NYSE trading day of the next week (matches how `downsampleSeries` dates W bars) |
| 25–35 days → monthly | `nextNyseMonthEnd` |
| 80–100 days → quarterly | last trading day of the next quarter |
| anything else | + median gap in calendar days |

`shared/usMarketCalendar.ts` already provides `nextNyseTradingDay`,
`nextNyseMonthEnd`, `lastNyseTradingDayOfMonth` and `isNyseHoliday`, so no new holiday
rules are needed. 300 daily bars ≈ 1 year 2 months, and with holidays skipped the date
matches what the axis will actually print.

**"Bars" means axis bars.** This is the same as today. On a daily axis with a pane
showing its W chip, bars still count daily axis bars. Days are always calendar days
from start to the projected end.

**Getting blank space on screen with Measure armed.** Any armed draw tool turns off
click-drag pan (`pressedMouseMove: false`). The default `rightOffset` is only 5 bars,
so the user needs a way to get room ahead without disarming the tool. Two mechanisms:

- **Room-ahead chips** in the Measure toolbar: `Room: 0 · 100 · 250 · 500`. Each chip
  calls `setVisibleLogicalRange({ from: current.from, to: lastIdx + N })`. The left
  edge stays fixed and LWC zooms out to fit. The pane's logical-range sync carries the
  change to the other panes.
- **Edge auto-extend while dragging:** if the cursor is in the right ~24 px of the plot
  area during a measure drag, a rAF loop keeps extending `to` (left edge fixed, so the
  start point stays visible). It is capped at 2,000 bars ahead and stays above the
  `minBarSpacing` limit. In practice you grab the last bar, drag right and keep going.

Range presets (1Y/5Y/Max…) already clamp `to` to the last real date, so picking one
removes the room. Nothing is persisted; a saved workspace restores whatever logical
range it was saved with, and blank space in that range is harmless.

**Rejected alternative: append future whitespace dates to the spacer series.** That
gives axis labels in the future for free, but it changes the behavior of everything
that reads "the last axis date" or calls `fitContent()`. That includes range presets,
Max, the view preserver, `syncChartsByTime`, sub-chart spacers, the date-keyed extras
and the data table. All of that risk would be taken on for one tool, so the change
stays inside the measure tool.

## Phases

### M0 · `client/src/lib/futureBars.ts` (pure, tested)
- `inferAxisCadence(axis: (string|number)[]) → "D"|"W"|"M"|"Q"|{gapDays}`
- `projectAxisTime(axis, ahead) → "YYYY-MM-DD"`: steps `ahead` bars past `axis.at(-1)`
  using the cadence table. Generated once per drag start and memoized per (axis tail,
  cadence), so a 2,000-bar drag doesn't recompute the calendar on every mousemove.
- `scripts/test-future-bars.ts`:
  - Daily: 1 bar past Wed 2026-11-25 = Fri 11-27 (skips Thanksgiving); 300 bars past
    2026-11-20 lands on the expected date with Good Friday, Juneteenth, July 4,
    Labor Day and Christmas skipped.
  - Weekly: the Good-Friday week ends on the Thursday.
  - Monthly: the next month-end that falls on a weekend rolls back.
  - Odd axes: an irregular axis falls back to the median gap; empty or length-1 axes
    return null.

### M1 · Future-aware point resolution (`ChartPane.tsx` measure effect)
- Axis = `spacerAxisRef.current` (falls back to `fullDates`). **Fixes the W/M
  wrong-date bug.**
- `resolvePoint`:
  - `L = round(logical)`. If `L > lastIdx`, return
    `{ ahead: L − lastIdx, anchorTime, time: projectAxisTime(…), price: raw }` with
    magnet skipped.
  - `L < 0` (left of the first bar) still clamps.
- Bars = `|L_end − L_start|`, the same as now but no longer frozen at the edge.
  Days = from the projected date.
- Angle uses `logicalToCoordinate` for ahead points, so it matches the drawn line.

### M2 · Primitive renders ahead points (`measurePrimitive.ts`)
- `MeasureSpec` gains `startAhead?`, `endAhead?` and `anchorTime?` (all optional, so
  current callers are unchanged).
- `xOf(time, ahead)`:
  - not ahead → `timeToCoordinate(time)`;
  - ahead → `logicalToCoordinate(round(coordinateToLogical(timeToCoordinate(anchorTime))) + ahead)`.
- "Projected" look:
  - the part of the diagonal past the last bar is dashed (`setLineDash([6,4])`);
  - a faint dashed vertical line marks the last bar;
  - the fill is unchanged.
- `timeAxisViews()` adds a time-axis label for the in-progress measurement's future
  endpoint, showing the projected date at the bottom (LWC prints no labels in blank
  space).

### M3 · Room ahead + edge auto-extend
- `ChartArea.tsx` Measure toolbar: `measure-room-{0,100,250,500}` chips. Clicking one
  fires a `reit-viz-measure-room` event (same pattern as `reit-viz-measure-clear`).
  The focused pane applies it, and the logical sync handles the rest.
- `ChartPane.tsx`: rAF edge-scroll inside the measure effect while `isMeasuring`.
  Every frame it re-resolves the end point at the last cursor position, so the readout
  keeps counting while the mouse is still. It stops on mouseup, on cleanup and on
  leaving the edge zone.

### M4 · Readout
When either endpoint is ahead, `measure-box-<paneId>` adds:
- `→ 2028-01-24 (projected) · 240 ahead of last bar`
- `Target 123.45` (cursor price; start price shown as `from 114.07`)
- `≈ +6.8%/yr` when days ≥ 30, so "+8% over 300 bars" can be compared at a glance.

For non-future measurements the box stays as it is (optional: show %/yr everywhere).
Add `data-ahead` / `data-target` attributes for tests, because measurements themselves
are canvas-only.

### M5 · All-panes mode (`measureAll`)
- Extend the `reit-viz-measure-span` detail with `startAhead`, `endAhead` and
  `anchorTime`.
- Followers have no price at a future time, so they must not invent one. They draw:
  - their own real start → their own last real value as a solid segment (when the
    start is on data);
  - a shaded vertical time band from the last bar to the future end, labelled
    `N bars → date`.
- Today `drawSpanMeasure` returns early when `valueAtTime(endTime)` is null; that's
  the branch to replace.

### M6 · Verify
- `npx tsx --tsconfig tsconfig.json scripts/test-future-bars.ts`, plus `tsc` from
  `reit-viz/` (see the typecheck gotcha).
- `verify-measure-future.mjs`: local Vite proxy against the 5001 build, headless
  Chrome (see `reit-viz:verify`). Use a ticker with data (UDR, **not** MAA/GLPI,
  which render blank). Steps:
  1. Arm Measure via the `draw-menu` Radix option.
  2. Click `measure-room-250`, then assert the visible logical `to` ≈ lastIdx + 250
     (`window.__chartsPanes`).
  3. Drag from the last bar's x to the right edge.
  4. Assert `measure-box` has `data-ahead` > 0 and a projected date later than the
     last axis date.
  5. Pixel-probe teal/red **to the right of the last bar's x** (canvas-only, see the
     measure-tool verify memory).
  6. Hold at the edge for 1 s and assert the ahead count grew (edge auto-extend).
  7. Repeat on **W** and **M**, asserting the projected date steps by week or month
     and, for the bug fix, is never earlier than the last bar.
  8. All-panes run with two panes: the follower draws a time band and no fake price.
- After deploy, run it on prod (sslip host). Known noise: "Object is disposed"
  after leaving the page with Measure armed is pre-existing teardown, not this change.

## Out of scope / notes
- **1H**: Measure is disabled in hourly mode by design (`activeTool` is forced to
  `"none"`), so it stays that way. Projecting hourly bars would need session-hours
  logic.
- No forecasting: the end price is wherever the cursor is. This tool is a ruler, not
  a model.
- Measurements stay transient (not saved), as today.
- Points left of the first bar still clamp; nobody has asked for measuring into the
  past.
