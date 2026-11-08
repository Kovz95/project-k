# Walls: sync mode, grid lines, replay, open in Charts, expand, resizable scan

**Asks (2026-11-07):**
1. Apply indicators to **every page** of a wall, not just the current page.
2. A **Sync** mode: when on, every change made on one tile (indicators, Log,
   Raw / Z / % / SymLog, weekly / monthly, chart frequency) goes to every tile on
   every page. Removing something removes it everywhere too.
3. **Grid lines** per wall: major horizontal, minor horizontal and vertical lines,
   each off / normal / bold. Charts has a single global Off / Normal / Bold today.
4. The **as-of replay** (Fractal Trendlines + Trendlines v2 as of a clicked bar)
   is confusing. It isn't clear how to get rid of a replay.
5. **Open a tile in Charts** with everything on it: metric, indicators, trend
   lines, replay date and toggles.
6. **Enlarge one tile** to the whole page. Double-click already does this, but
   the user didn't know.
7. **Resizable Scan panel.**

---

## 0. What the code does today (WallPage.tsx, lib/walls.ts)

| Feature | Today |
|---|---|
| Indicators "All" button | `applyIndicatorsToAll` writes `wall.template.indicators` and clears every tile's indicator override, so it **already covers all pages**. But it's a one-time copy. The next edit on one tile writes only that tile's override again. |
| Per-indicator "Copy to → All others" | `copyIndicatorToPane` loops over `panelPanes`, which are **this page's tiles only**. This is the page-only behaviour the user hit. |
| Single-tile indicator edit | Writes `tileOverrides[ticker].indicators`, that tile only. |
| Log / Raw / Z / % / SymLog / C·W·M on a tile | **ChartPane-local state.** Not saved in the wall at all, so lost on reload or page flip, and no way to apply it to other tiles. |
| Grid | `chartConfig.gridProminence` = the global Charts preference (one colour for both horizontal and vertical lines). No minor lines. |
| As-of anchor | One button cycles off → "click a bar · this tile" → "click a bar · all tiles" → off. A click writes `anchorDate` into `fractalLines` / `autoTrendlineCfg`. Going back to live means clearing the date inside the Indicators panel per tile, or for the wall default. Nothing on the wall shows that a tile is replaying or offers a one-click way back to live. |
| Expand | Double-click a tile toggles `expandedPane`; Esc restores. Not shown anywhere in the UI. |
| Scan panel | `WallScanPanel` is a fixed `w-80`. |

---

## W1. Sync mode (asks 1 + 2)

- **Sync toggle** in the wall toolbar (chain-link icon + "Sync"), saved on the wall
  (`template.syncEdits: boolean`), default **off** so existing walls behave as
  today.
- **Sync on:** any edit on any tile is written to the **wall template**, and the
  same field is cleared from every tile override. Every tile on every page then
  renders it.
  - Indicators: add, remove, change params, show/hide, sub-pane order, sub-pane
    transform: all of the IndicatorsPanel and ChartPane badge callbacks.
  - Tile view toggles: Log, Raw / Z / % / SymLog, the pane's C / W / M frequency.
- **Sync off:** edits go to that tile only (an override), as today.
- **Make the tile toggles real settings.** Move Log / transform / frequency out of
  ChartPane-local state into the wall: `template.view = { log, transform, freq }`
  plus per-ticker `tileOverrides[tk].view`. ChartPane already takes `transform` /
  `onTransform`-style props in places. Add controlled props for log and frequency
  where they're missing, and keep ChartPane uncontrolled for every other host
  (Charts, Pairs…). Side benefit: toggles now survive reload and page flips even
  with Sync off.
- **Fix "Copy to → All others"** to cover every tile on the wall, not just this
  page. Label it "All tiles on this wall" so it's clear.
- **Rename the "All" button's tooltip** to "Apply this set to every tile on every
  page". It already does that.
- **Visual cue:** when Sync is on, the toolbar shows "Sync · 72 tiles" and tile
  toggles get a small link badge, so it's obvious a click affects everything.
- **Turning Sync on when tiles already differ:** ask once, "Make every tile match
  this one?", using the focused tile (or the wall default) as the source. Cancel
  leaves Sync off.

## W2. Grid lines per wall (ask 3)

**SHIPPED 9b7a4a6 (2026-11-08), on Charts too.** Built as `template.grid` / `chartConfig.gridLines` +
`components/GridLinesRows` + `lib/minorGridPrimitive` (re-derives the library's tick marks, normal and log).

- New wall setting `template.grid = { horz, horzMinor, vert }`, each
  `"off" | "normal" | "bold"`. When absent it follows the global Charts grid
  preference, as today.
- A **Grid** popover in the wall toolbar with three rows (Horizontal major,
  Horizontal minor, Vertical), each Off / Normal / Bold.
- Major horizontal and vertical lines map straight onto lightweight-charts
  `grid.horzLines` / `grid.vertLines`, which have separate colour and visibility.
- **Minor horizontal lines are not native to lightweight-charts** (it only draws
  at the price-scale ticks). They need a small series primitive that reads the
  visible tick marks and draws one fainter line halfway between each pair.
  ChartPane already hosts primitives (lookback lines, levels), so it plugs in
  there. Same for minor vertical lines if wanted later.
- The setting goes through `chartConfig` into ChartPane, so the same control can
  be put on Charts afterwards with one toolbar change. Worth doing in the same
  pass if the user wants it.

## W3. As-of replay that's obvious to start and stop (ask 4)

Replace the cycling button with an explicit control and a visible state:

- **Replay** button opens a small menu: "Pick a bar on one tile" / "Pick a bar for
  all tiles". While picking, a banner says "Click a bar to replay … · Esc to
  cancel".
- **While any tile is replaying,** a bar under the toolbar reads: "Replaying as
  of 2026-03-14 · 9 tiles" (or "· all tiles") with a **Go live** button.
  Go live clears `anchorDate` from the wall template and from every tile override
  in one write, so everything returns to the latest bar.
- **Per-tile badge:** a replaying tile shows "as of 2026-03-14 ✕" in its header.
  ✕ clears just that tile.
- With W1 Sync on, "Pick a bar" always means all tiles.

## W4. Open a tile in Charts (ask 5)

- Tile menu → **Open in Charts** (and Shift+double-click as a shortcut).
- It hands Charts the tile's full state: ticker, metrics (+ the close overlay),
  indicators exactly as rendered (including Fractal / Trendlines v2 config and any
  replay date), Log / transform / frequency, and range.
- Charts opens it as a **temporary one-pane view**, the same mechanism Research's
  "Plot" uses (the user's own layout is parked and comes back with one click, and
  autosave isn't overwritten). Carried in sessionStorage like
  `lib/chartIndicatorHandoff`, but with the whole `ActiveIndicators` object, so
  nothing has to be re-described.
- In a kiosk wall window it opens Charts in the main app window (or a new tab if
  that window isn't open).

## W5. Enlarge a tile (ask 6)

- Double-click already enlarges a tile to fill the page, and Esc or double-click
  restores it. Make that visible:
  - an **Expand** icon on each tile header (hover), plus "Expand" in the tile menu;
  - the "expanded" chip in the toolbar already exists. Add ← / → to step to the
    neighbouring tile while expanded.
- On the **Overview** page (thumbnails), double-click a thumbnail to open it large
  in an overlay. Esc closes it.

## W6. Resizable Scan panel (ask 7)

- `WallScanPanel` moves from fixed `w-80` onto `ResizableSidebar`
  (`storageKey: "wall-scan-width"`, default 320, min 240). That's the shared
  component from the fit-to-window work, so it shrinks on small windows too. The
  wall's Indicators panel already uses it.

---

## Order, verify, ship

1. **W1 Sync** (biggest; touches ChartPane controlled props) → **W3 Replay** (reuses
   W1's "write to template + clear overrides" helper) → **W6** and **W5** (small) →
   **W4 Open in Charts** → **W2 Grid** (the minor-lines primitive is the only new
   drawing code).
2. Verify on a throwaway wall made through the API (create → drive → delete; see
   memory reit-viz-baskets-prod-verify / chart-wall verify recipes):
   - Sync on: toggling Z on page 1 shows Z on a tile on page 3 (flip and read the
     transform button state); adding RSI on one tile appears on all; removing it
     removes it everywhere; Sync off: the edit stays on one tile.
   - Replay: pick a bar for all tiles → banner shows the date → Go live clears
     every `anchorDate` in the saved wall.
   - Open in Charts: Charts shows the same metric, indicators and replay date;
     the user's layout comes back.
   - Grid: the three settings change the lightweight-charts grid options;
     minor lines verified by a canvas pixel probe.
   - `verify-fit.mjs --popups` on `/walls` and a wall page stays clean.
3. One commit per item, push, prod check after each deploy.
