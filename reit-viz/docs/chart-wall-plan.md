# Chart Wall — many charts across many windows (build plan)

Show **all 60 covered names as Price/FFO-multiple charts at the same time**
across a bank of monitors, Bloomberg-Launchpad style: 8 charts per window,
~8 windows, every window either a browser tab or a chrome-less pop-out placed
on a specific monitor, all driven from one definition that can be edited live.

Status: ALL PHASES DEPLOYED 2026-09-28 (Phase 4 = 818764a, prod-verified 11/11; §14 — the plan is fully
built; Phase 3 deployed as e4d59e7 prod-verified 14/14 §13; Phase 2 as
c428bd1 19/19 §12; Phase 1 as 49abf1d 16/16 §11).
Routes `/walls` (index/mini-builder) and `/wall/:wallId/:page` (+ `?kiosk=1`
in the real query string). Files: `lib/walls.ts`, `lib/wallData.ts`,
`lib/kiosk.ts`, `pages/WallPage.tsx`, `pages/Walls.tsx`; edits in `App.tsx`,
`GridLayoutPicker.tsx` (4x2/2x4), `ChartPane.tsx` (observer leak).
**Multi-monitor placement confirmed by the user on their desk (2026-09-28):**
one click on "Open all" opened all 8 windows and each landed on the intended
monitor — nothing in the plan is unverified.

Working name: **"Chart Wall"**, routes `/walls` (index/builder) and
`/wall/:wallId/:page` (one window's worth of tiles). Nav group: **Charts**
(next to Charts / Custom Charts) in the `links` array (`App.tsx` ~L252).

---

## 0 · The recommendation — one core, two ways to open it

The user asked: (a) 8–9 tabs each showing 8 Charts panes, or (b) one tab with
8 charts plus pop-out windows for the rest?

**Both are the same architecture.** A browser cannot paint onto a second
monitor from one document; a "pop-out" is necessarily a second top-level
window running its own copy of the app. So the design is:

1. **A wall is a definition**, not a page: `{tickers[60], tileTemplate,
   layout, pageSize}` stored server-side. Pages are derived: page *k* =
   tickers `[k·8, (k+1)·8)`.
2. **A window is a URL**: `#/wall/<wallId>/<k>` renders exactly one page as
   a fixed grid of chart tiles, with the app's nav/status chrome hidden.
   Open it as a tab, a dragged-out Chrome window, or a programmatic pop-out —
   the page does not care.
3. **The launcher is sugar on top**: one button opens every page as a
   positioned pop-out on the right monitor and remembers the positions.
   Edits to the wall propagate to open windows without reload.

Tabs are therefore available the moment Phase 1 lands (bookmark 8 URLs);
pop-outs arrive in Phase 3. **Do not** try to render 60 LWC charts in one
document (§1, §6) — the monitor is the natural partition, and 8 charts per
window is a load the app already handles (3x3 Charts layouts work today).

---

## 1 · What exists and why none of it is this

| Existing surface | What it does | Gap vs Chart Wall |
|---|---|---|
| **Charts** = `pages/Dashboard.tsx` (route `/`) → `ChartArea` → N×`ChartPane` | Panes `PaneInfo[]` (`Dashboard.tsx:77-84`), series `PlottedSeries.paneIndex` = pane id (`:35-59`). `GridLayout` `"1x1"…"4x4"` (`components/GridLayoutPicker.tsx:10`); rows grow past the layout (`ChartArea.tsx:1176-1180`) inside an `overflow-hidden`, `height:100%` grid (`:1193-1206`, `:2779`) → 60 panes = 15 unusable rows. Visible-pane picker caps at 6 (`:2145-2148`). | Pane model is **one ticker × N metrics** (`loadViewForTicker`, `Dashboard.tsx:1173-1208`, resets `nextPaneId=1`). A wall is the **transpose**: N tickers × 1 tile template. No scroll, no per-window notion, no 4x2. |
| `/api/custom-charts` (`server/routes.ts:3041-3134`; client `Dashboard.tsx:298-304, 1632-1737`) | Named, individually-autosaving Charts canvases ("persistent blank canvases"). | Closest existing thing to a "named chart window". Single-instance; still one-ticker-centric; not derived from a ticker list. Reuse the *pattern* (debounced per-entity autosave), not the store. |
| Workspaces (`/api/workspaces`, `AutoSaveManager.tsx`, `lib/workspaceContext.tsx`) | One global `__autosave__` row polled every **3 s** (`AutoSaveManager.tsx:117-157`), skipped only when `isDeployed` — which is **false on prod too** (status bar reads LOCAL; the `__PORT_5000__` marker was for the old Replit proxy, §10.4). | Two tabs anywhere = last-writer-wins clobber. Wall/kiosk windows must **not** mount `AutoSaveManager` at all (its mount-time `restoreAll` + any later `cacheVersion` bump would POST that window's stale snapshot over the row) and must not register `useWorkspaceTab`. |
| `pages/Correlation.tsx` | The only other host of `ChartPane` (`:20`, wrapper `:1739-1799`) with its own `GridLayoutPicker` (`:5121`). | Proves `ChartPane` works outside `Dashboard`. Wall tiles reuse that hosting pattern. |
| Baskets (`useBaskets`, `BasketScopeSelect`) | Named ticker lists, server-persisted; virtual auto-baskets. | The 60-name coverage list should *be* a basket; a wall references it (live) or freezes it (§3). |
| `lib/serverPrefs.ts` + `/api/prefs` | KV store for all named-template stores. | Where wall definitions live (§3). |
| Cross-window plumbing | **None.** 0 hits for `window.open`, `BroadcastChannel`, `getScreenDetails` in `client/src`. `storage` events exist only for preference fan-out (`lib/gridPref.ts:44,108` etc.). | Entire Phase 3 is new. |
| App chrome | `NavBar` + `StatusBar` unconditional (`App.tsx:707-791`); `AppShell` is `h-screen` + `overflow-hidden` child. | Need a **kiosk** flag that hides both (~60 px per monitor). |
| Deep links | Charts reads only `?ticker=` and deletes it (`Dashboard.tsx:1951-1962`); hash router (`useHashLocation`, `App.tsx:809`). `navigateToTicker` does a full reload (`lib/navigateToTicker.ts:18`). | Wall route params must be in the **hash path**, never the real query string. |
| Metric vocabulary | Human-readable strings: `"P/FFO FY2"`, `"P/FFO FY1"` (computed client-side, `lib/dataService.ts:1636-1643`), `"close"`. Categorized by regex (`lib/metricCategories.ts:78-79`). | Tile template = metric list; picker = existing `groupMetricsByCategory()`. Nothing new. |

**Verdict: the feature does not exist.** The tile renderer, grid math,
metric pickers, ticker lists and persistence KV all exist. New work is
(a) the wall definition + transposed page renderer, (b) kiosk chrome,
(c) the multi-window launcher + live sync, (d) perf hardening of `ChartPane`
for 8-at-once × many windows.

---

## 2 · Mental model — definition → pages → windows

```
Wall  { id, name, source: basket|list, tickers[], tileTemplate, layout, pageSize, sort? }
  └─ page k  = tickers.slice(k*pageSize, (k+1)*pageSize)        (derived, never stored)
       └─ window  = any browser realm at  #/wall/<id>/<k>?kiosk=1  (tab, or pop-out)
            └─ tile = one ChartPane: ticker_i × tileTemplate      (8 per window)
```

- **Definition is the single source of truth**, server-side. Windows are
  stateless views of `(wallId, page)`; nothing a window renders is persisted
  by the window itself (no autosave from wall windows).
- **Page assignment is arithmetic**, so reordering/sorting the ticker list
  re-flows every window. Manual "pin ticker to page 3 slot 2" is an
  override map, not a different model (§4).
- **Cross-window state is ephemeral**: crosshair date, highlighted ticker,
  "definition changed → refetch". `BroadcastChannel("reit-viz:wall")`
  (same origin, all windows/tabs). No server round-trip for sync.
- **Window placement is per machine** → `localStorage`, keyed by wallId +
  a screen fingerprint; never in the server definition.

---

## 3 · Scope & data

- **Tickers**: `source: {kind:"basket", id}` (live — wall follows basket
  membership) or `{kind:"list", tickers[]}` (frozen). Default for the
  user's 60 names: create a "Coverage" basket once, reference it live.
  Accept the transitional case of 60 tickers / 8 per page = 7.5 → 8 pages,
  last page half-empty (or `pageSize: 7` → 9 pages for 9 monitors — user's
  choice per wall).
- **Tile template** `{ series: [{metric, seriesType?, color?}], freq:
  "daily"|"weekly"|"monthly", indicators?: ActiveIndicators, label:
  "ticker"|"ticker+name", overlayClose?: boolean }`. Default:
  `series:[{metric:"P/FFO FY2"}]`, daily. Optional `overlayClose` puts
  `close` on the right axis so the tile reads like the "Price vs P/FFO FY2"
  preset (`Dashboard.tsx:87`) in **one** pane (presets make one pane per
  metric; a tile is always one pane).
- **Layouts**: extend `GridLayout` with `"4x2" | "2x4"` (8 tiles;
  landscape/portrait monitor). `pageSize` derives from layout
  (`cols·rows`) unless overridden.
- **Data**: per window 8 tickers. **Use the existing slim route
  `GET /api/ticker/:sym/metric/:metric`** (`server/routes.ts:153`, ~150 KB,
  currently unused by the client) — NOT `getMetricSeries` → `getTickerRaw`,
  which pulls the full 3.7 MB ticker record and costs ~18 MB heap per tile
  (§10.2). The slim route lacks the client-side computed FY1 ratios
  (`COMPUTED_RATIO_METRICS`) and "(Default)" pseudo-metrics — resolve those
  client-side by fetching the two component metrics slim, or fall back to
  the full loader for that tile only. Daily data → no live tick; refetch on
  `focus` and on a BroadcastChannel `refresh` message. Off-universe Yahoo
  names fall back (`yahooFallback.ts`) via the full path.
- **Persistence**: wall definitions via `serverPrefs` key `walls:v1`
  (`{ walls: Wall[] }`), same shape/versioning discipline as the other
  named-template stores. Window positions: `localStorage
  reit-viz:wall-windows:<wallId>`.

---

## 4 · The wall page — `/wall/:wallId/:page`

`pages/WallPage.tsx`, hosting `ChartPane` the way `Correlation.tsx` does.

- Reads `wallId`/`page` from the hash path (wouter `useParams`), loads the
  definition (react-query on the prefs key; refetch on channel message).
- Builds `PaneInfo[]` + `PlottedSeries[]` **transposed**: pane *i* =
  `{id: i+1, ticker: tickers[i], label: tickers[i]}`, one series per
  template entry with `paneIndex: i+1`. Own module state — **do not**
  touch `Dashboard.tsx`'s module-level counters (`nextPaneId`,
  `paneGeneration`, `seriesStyleOverrides`, `:308-315`); a wall window is a
  separate realm anyway, but the wall page must also be mountable in the
  main tab alongside nothing else that owns those globals.
- Grid: `gridContainerStyle(layout)` from `GridLayoutPicker` with
  `height:100%`; tiles are fixed-size, **no scroll** by design (a page is
  exactly one monitor). Sub-panes (RSI etc.) allowed via template
  indicators but discouraged in the default (each visible sub-pane is its
  own `createChart`, `ChartPane.tsx:688`).
- Tile chrome: ticker + name + last value chip; click → `navigateToCharts`
  **routed to the controller window** via the channel when one exists
  (§5), else in-place. Right-click: swap metric (reuse the metric popover,
  `ChartArea.tsx:2929-2963`), remove from wall, pin to slot.
- Cross-pane sync: keep `ChartArea`'s time-axis + crosshair sync **within a
  window** (N=8, cheap) so all 8 charts share the date axis; opt-out toggle
  in the template.
- Kiosk: `?kiosk=1` (hash query, parsed by `useHashLocation`-safe helper)
  → `AppShell` hides `NavBar`/`StatusBar`; a thin 24 px wall header
  remains (wall name · page k/n · ◂ ▸ · ⛶ · ⚙). Keyboard: `←/→` page,
  `F` fullscreen (`requestFullscreen`), `Esc` exits kiosk.
- Manual overrides: `slots?: Record<page, (ticker|null)[]>` in the
  definition; when present for a page it wins over arithmetic. Sorting
  (`sort?: {metric, dir}` e.g. by P/FFO FY2 z-score) re-flows all pages
  and clears overrides with a confirm.

---

## 5 · Windows — launcher, placement, live sync (the Launchpad part)

`lib/wallWindows.ts` + `components/wall/WallLauncher.tsx`.

- **Open**: for each page `window.open(
  "#/wall/<id>/<k>?kiosk=1", "reit-viz-wall-<id>-<k>",
  "popup=1,noopener,left=…,top=…,width=…,height=…")`. The **window name**
  makes re-launch focus/reuse instead of duplicating. `popup=1` drops tab
  strip + URL bar → chrome-less like Launchpad. **`noopener` is mandatory**
  (§10.3): without it every pop-up shares the opener's renderer process —
  one main thread for all 8 windows; with it each window gets its own
  process. `noopener` means `window.open` returns null, so close/focus go
  over the BroadcastChannel, never via a window handle.
- **Placement across monitors** — Window Management API (Chromium only:
  Chrome/Edge): `await window.getScreenDetails()` → `screens[]` with
  `left/top/width/height/isPrimary/label`. Map page *k* → screen (default:
  round-robin in screen order, user can drag-assign in the launcher).
  Requires the `window-management` permission (one prompt). With it
  granted, Chromium also permits **multiple `window.open` from a single
  click**, which is what makes one-button launch possible (Phase 0 spike
  confirms on the user's machine; fallback = one click per window, or the
  browser's per-site "allow pop-ups").
- **Remember**: on `resize`/`move` (poll `screenX/Y/outerWidth/Height`
  1 Hz in the wall window, post to channel) the controller writes
  `localStorage reit-viz:wall-windows:<id>` = `{fingerprint, pages:{k:
  {screenLabel, left, top, w, h}}}`. Re-launch restores exactly. Screen
  fingerprint = sorted `screens.map(s=>[left,top,w,h])`; mismatch → fall
  back to round-robin.
- **Channel protocol** (`BroadcastChannel("reit-viz:wall")`, JSON):
  `hello{win,wallId,page}` / `bye`, `defChanged{wallId}` (windows refetch
  and re-flow), `crosshair{wallId,time}` (optional cross-window date
  sync, rAF-coalesced, off by default), `focusTicker{ticker}` (highlight
  tile border everywhere), `openCharts{ticker}` (controller navigates its
  own Charts tab), `refresh`, `closeAll{wallId}`. Controller = the tab
  showing `/walls`; if none is open, windows act locally.
- **Close all / re-tile**: launcher buttons; `closeAll` makes each window
  `window.close()` (allowed because script opened them).
- **Tabs still work**: same URLs without `popup=1`; kiosk header shows
  when chrome is hidden either way. Users on Firefox/Safari get tabs +
  manual dragging (no `getScreenDetails`); feature-detect and say so.

---

## 6 · Perf plan — 8 per window, 8 windows

Each window is a full app bundle + 8 `ChartPane`s (+ sub-panes). Budget:
first paint of all 8 tiles < 1.5 s on warm IDB cache, idle main thread
after mount, zero rAF gaps > 100 ms while panning (reuse the rAF-gap probe
from the freeze investigation).

Known costs to fix in `ChartPane`/`ChartArea` (they help Charts too):

1. `ChartPane` is not `React.memo` (`ChartPane.tsx:5377`) → every host
   render re-renders all tiles. Memo + stable callbacks.
2. Main-pane `ResizeObserver` never disconnected (`ChartPane.tsx:2268-2286`)
   → leaks one observer per tile per remount. Fix.
3. Sub-chart rebuilds on a 21-dep effect (`:1521`) — irrelevant if the
   default template has no sub-panes; note for templates that do.
4. Cross-pane sync fan-out (`ChartArea.tsx:777-825`) is O(N) per event; at
   N=8 acceptable, but coalesce crosshair into one rAF per frame since the
   wall may also forward it across windows.
5. **Stagger mounts**: create charts in 2 batches of 4 with `yieldMain()`
   between (`lib/yieldMain.ts`, currently used only by optimizers) so the
   first row paints before the second is built.
6. Spacer series spanning the global date axis per chart
   (`ChartPane.tsx:2290`) — keep (needed for alignment), but the wall
   passes a shared `dates` array reference so it isn't re-derived 8×.
7. Memory: measure one wall window in Chrome task manager. If > ~250 MB,
   Phase 5 offers a **lean tile** (bare LWC via `lib/chartView.ts`
   `PANE_HANDLERS`/`makeViewPreserver`, no IndicatorsPanel) as the
   template option `tile: "full" | "lean"`. `Ranking.tsx`'s inline-SVG
   `Sparkline` (`:431`) is the proven 100+-chart path if a "60 on one
   screen" overview page is ever wanted — that would be a *different*
   surface (thumbnail wall), not this one.

Nothing here needs a worker; the wall does no compute.

---

## 7 · UI sketch

**`/walls` (index + builder)**
```
Walls                                             [+ New wall]
┌ Coverage P/FFO ───────────────────────────────────────────────┐
│ source: basket "Coverage" (60)  tile: P/FFO FY2 · daily        │
│ layout 4x2 · 8/page · 8 pages   sort: none                     │
│ [Open all ▸] [Close all] [Edit] [Duplicate] [Delete]           │
│ pages: [1][2][3][4][5][6][7][8]   (click = open one; ● = open) │
│ screens: ▭▭▭▭ / ▭▭▭▭   drag page chips onto screens           │
└───────────────────────────────────────────────────────────────┘
```
Editor drawer: source picker (basket / paste list / from Weekly Ranks or
Ranking selection), tile template (metric picker via
`groupMetricsByCategory`, overlay close, freq, indicators preset), layout
(`GridLayoutPicker` incl. 4x2/2x4), sort, per-page slot grid for manual
pins (drag ticker chips between pages).

**`/wall/:id/:k?kiosk=1`**
```
Coverage P/FFO · 3/8   ◂ ▸                          ⛶  ⚙  ✕
┌────────┬────────┬────────┬────────┐
│ PLD    │ EQIX   │ AMT    │ WELL   │   4x2 ChartPane tiles,
├────────┼────────┼────────┼────────┤   shared date axis, ticker chip
│ O      │ SPG    │ PSA    │ DLR    │   top-left, last-value chip
└────────┴────────┴────────┴────────┘
```

**Hand-offs**: Charts → "Add to wall…" in the pane menu; Weekly Ranks /
Ranking / Pair Rank → "Open as wall" (current order becomes the list, so a
ranked wall reads 1..60 across monitors); Baskets page → "Wall" button.

---

## 8 · Phases

**Phase 0 — spikes (½ day, throwaway in scratchpad)**
- Window Management API on the user's Chrome + monitor bank: permission
  prompt, `getScreenDetails()` output, does one click open 8 positioned
  popups, do positions survive re-open. Decide fallback.
- Perf: mount a throwaway route with 8 `ChartPane`s × P/FFO FY2 (reuse
  Correlation hosting), open it in 8 windows, measure memory + rAF gaps.
- Confirm `serverPrefs` and baskets behave in deployed mode (autosave is
  off there; prefs are not).

**Phase 1 — wall route + definition (tabs workflow usable)**
- `lib/walls.ts` types + `serverPrefs` store + page arithmetic + slot
  overrides; `pages/WallPage.tsx`; `GridLayout` + `"4x2"|"2x4"`; kiosk
  flag in `AppShell`; route + lazy import in `App.tsx`. Hard-coded
  "Coverage / P/FFO FY2 / 4x2" seed so the user can bookmark 8 URLs.
- Perf items §6 1, 2, 5.

**Phase 2 — builder**
- `pages/Walls.tsx` index + editor drawer; source from basket / list /
  ranking hand-off; template editor; sort; manual slots; duplicate/delete.
- Charts pane-menu "Add to wall…".

**Phase 3 — launcher + live sync**
- `lib/wallWindows.ts`: open/reuse by window name, `getScreenDetails`
  placement, position memory, close-all. `BroadcastChannel` protocol:
  `defChanged`, `hello/bye` (● indicators), `openCharts` to controller,
  `refresh`. Screen-assignment UI in the launcher card.

**Phase 4 — Launchpad polish**
- Cross-window crosshair + `focusTicker` highlight; keyboard paging;
  fullscreen; sort-by-metric re-flow; Weekly Ranks / Pair Rank / Baskets
  "Open as wall".

**Phase 5 — hardening**
- `tile: "lean"` fallback if Phase 0 memory numbers demand it; sync
  coalescing (§6 4); regression check on Charts itself after the
  `ChartPane` memo/observer fixes.

**Verification (per `reit-viz:verify` recipe)**: standalone Vite proxy +
headless Chrome; open `#/wall/<id>/<k>?kiosk=1` for all k, assert 8
`createChart` containers with non-zero canvas per page, no NavBar in DOM,
rAF-gap probe while dispatching wheel events, and a two-page
`BroadcastChannel` round-trip (edit definition in one page → other page's
tile tickers change without reload). Multi-monitor placement can only be
verified by hand on the user's machine (Phase 0 spike doubles as that).

---

## 9 · Decisions for the user (defaults chosen; none block Phase 0)

1. **Pages as windows or tabs by default?** Default: launcher opens
   pop-ups; tabs always available via the page chips.
2. **Live basket or frozen list?** Default: live "Coverage" basket.
3. **Tile = full `ChartPane` (indicators, drawings, click-through) or lean
   LWC?** Default: full; lean only if Phase 0 memory says so.
4. **Default tile**: `P/FFO FY2` alone, or `P/FFO FY2` + `close` overlay
   (the "Price vs P/FFO FY2" look in one pane)? Default: multiple alone,
   overlay one toggle away.
5. **8 or 9 windows for 60 names**: `4x2` → 8 pages (last has 4), or
   `pageSize 7` → 9 pages. Default: 4x2 / 8.
6. **Cross-window crosshair sync** on by default? Default: off (visual
   noise across monitors); one toggle.
7. Browser: Chromium required for placement; confirm the trading desk
   browser is Chrome/Edge.

---

## 10 · Phase 0 results (2026-09-28)

Spike route `/wall-spike` (`pages/WallSpike.tsx`, params in the REAL query
string: `/?n=8&cols=4&slim=1&tickers=…#/wall-spike`) hosts `ChartPane`
exactly as Correlation does; instrumentation on `window.__wallSpike`
(data/ready timings, rAF-gap counter). Probe: scratchpad
`wall-spike/probe.mjs` (puppeteer-core, headless, autosave POSTs blocked via
`Network.setBlockedURLs`), Vite verify server on 5199 → 5001 data. Chrome
memory via `mem.ps1` (working set of the probe's own Chrome by user-data-dir
tag). All numbers are the **dev build** (unminified, HMR) — production will
be somewhat lower on the fixed cost.

### 10.1 Window Management — CONFIRMED on the user's desk (2026-09-28)
Outcome: with the `window-management` permission granted, a single click on
the launcher's "Open all" opened all 8 pop-ups and each landed on the right
monitor (round-robin placement + per-page screen select). The standalone
spike page below was therefore not needed; kept for future diagnosis.
Standalone page: scratchpad `wall-spike/window-mgmt.html`, served at
`http://localhost:5175/` (`node serve.mjs`). Steps on the page: (1) request
`window-management` permission + list screens; (2) one click → N pop-ups
placed round-robin across screens (with/without position), N tabs, re-open
from saved positions, close all; (3) live geometry table + BroadcastChannel
RTT. Log is copyable. Outcomes to record: permission prompt seen? how many
pop-ups open from ONE click with permission granted vs denied? do
`left/top` land on the intended monitor? do positions restore?

### 10.2 Memory + mount (headless, fresh page per reading, GC forced)

| Tiles | Loader | JS heap | Renderer WS | all-charts-ready | mount max rAF gap |
|---|---|---|---|---|---|
| 0 (Baskets page) | — | 22 MB | 321 MB | — | — |
| 1 | full (`getMetricSeries`) | 40 MB | 348 MB | 0.27 s | 78 ms |
| 4 | full | 87 MB | 402 MB | 0.53 s | 110 ms |
| 8 | full | 168 MB | 501 MB | 0.97 s (1.55 s cold) | 148–212 ms |
| 1 | **slim** (`/metric/:metric`) | 23 MB | 312 MB | 0.04 s | 25 ms |
| 8 | **slim** | 42 MB | 356 MB | 0.22 s | 65 ms |
| 16 | **slim** | 62 MB | 395 MB | 0.35 s | 88 ms |

- **The cost was the ticker record, not the chart.** `getMetricSeries` →
  `getTickerRaw` parses the full 3.7 MB `/api/ticker/:sym` (≈100 metrics ×
  4,280 dates as tuples) per ticker: ~18 MB heap/tile. The slim per-metric
  route (150 KB) makes a `ChartPane` tile ~2.5 MB. **Decision 3 resolved:
  full `ChartPane` tiles, slim loader; no lean-tile track needed.**
- **Interaction is fine at 8 and 16 tiles**: zoom + crosshair sweep + drag
  → max rAF gap 11–26 ms, zero gaps > 50 ms, with or without intra-window
  axis sync. Mount is the only jank (one-off 65–212 ms); staggering rows
  cut it ~30% (212 → 145 ms) — keep, but low priority with slim data.
- **8 tabs (full loader)**: 8 renderer processes, +4.3 GB Chrome total
  (~530 MB/window). With slim data expect ~360 MB/window → ~2.9 GB for the
  whole 8-window wall in dev; lower in prod. Acceptable on a desk machine.
- Measurement gotcha: in-page `page.goto` to a new query string retained the
  old document (Documents 1→5, bfcache/leak) and inflated the first slope
  run; always use a fresh page per reading.

### 10.3 Pop-up process model (headless, `--disable-popup-blocking`)
- 7 pop-ups via `window.open(url, name, "popup=1,…")` from one page: **0 new
  renderer processes** — all 8 windows in the opener's process (+2.6 GB in
  one process, one main thread).
- 3 pop-ups with `noopener` added: **3 new renderer processes**. →
  `noopener` is mandatory (§5). Named targets still de-duplicate on
  re-launch; `window.open` returns null so control goes over the channel.

### 10.4 Prod (read-only, https://45.63.20.126, headless Chrome)
- `/api/kv/walls:v1` and `/api/prefs/walls:v1` → 200 JSON
  `{key, value:null}` (both aliases live). `/api/baskets` → JSON with the
  user's baskets ("Healthcare REITS", …). `/api/custom-charts` → real
  autoincrement ids (28 …) → persisted. Server prefs are the right home.
- Status bar reads **LOCAL** on prod → `isDeployed` is false →
  `AutoSaveManager` IS running on prod (corrects §1). Kiosk windows must not
  mount it.

## 11 · Phase 1 build notes (2026-09-28)

Built as planned (§8 Phase 1) plus a minimal `/walls` index so pages are
reachable without hand-typing URLs. Verified headless on the 5199 verify
server (`scratchpad/wall-spike/verify-wall.mjs`, 16/16): seed wall,
kiosk page with 8 live tiles and no NavBar/StatusBar, slim route only (0 full
ticker fetches), 8-tile heap ≈ 52–58 MB, next/prev + ←/→ paging, partial last
page, unknown-id message, tile label → Charts in a separate named window.

- **Squeezed-range bug found + fixed**: with axis sync ON and the slim loader
  the range ended 130 bars past the last date (data a sliver at the left).
  Cause: slim data arrives before `getDates()` resolves, so a pane fits its
  data before ChartPane's spacer axis exists and the sync echoes that range
  around. Fix: `WallPage` awaits `getDates()` before mounting any tile, and
  runs a 100 ms coordinated re-align to pane 1 (`ChartArea` pattern).
  Debug overrides in the real query string: `?nosync=1`, `?full=1`;
  `window.__wallCharts` exposes the pane → `IChartApi` map for probes.
- ChartPane paints its own label/toolbar at the top-left, so the tile's
  ticker/name/last-value strip sits ABOVE the pane (18 px), not overlaid.
- Skipped `React.memo(ChartPane)` (§6.1): interaction was already ≤26 ms
  gaps, and a memo on the shared Charts component risks stale renders there
  for no measured gain. Observer leak + rAF retry loop fix (§6.2) done.
- Seed wall source `universe` = every workbook ticker whose metric list
  contains the tile metric — 98 names / 13 pages on the local workbook,
  which includes the `-GB` names. The user's 60 should be a basket.
- "Open all" on the index opens plain tabs; browsers may allow only one per
  click — the positioned pop-out launcher is Phase 3.

## 12 · Phase 2 build notes (2026-09-28)

Builder + hand-offs (§8 Phase 2, plus the Baskets / Weekly Ranks hand-offs
that §8 had in Phase 4 because they were cheap). Verified headless
(`scratchpad/wall-spike/verify-wall2.mjs`, 18 checks) with the Phase 1 suite
still 16/16.

- `lib/walls.ts`: `sort` (`source` | `ticker` | `metric` ↑/↓, metric defaults
  to the tile metric; latest values via the existing
  `GET /api/metric/:metric/latest`, cached 5 min in `lib/wallData.ts`),
  explicit `slots` via `materializeSlots` / `swapSlots` (any drag makes ALL
  pages explicit so cross-page moves stay consistent; any source / sort /
  layout / page-size change asks before clearing them), `pageSize`,
  `duplicateWall`, `createWallFromTickers` (hand-offs), `add/removeTickerFromWall`
  (a `universe` wall becomes a frozen `list` on first edit; basket walls edit
  the basket instead), and the shared `useWallTickers` hook (source → sort).
- `pages/Walls.tsx`: grouped metric `<select>` (`groupMetricsByCategory`,
  unknown metric kept + amber border), sort + sort-metric, `/page`, Arrange
  toggle → every page as a cols×rows grid of draggable chips (HTML5 DnD;
  drag source in a ref — state alone misses a drop that lands before the
  dragstart re-render commits), Reset to automatic, Duplicate.
- `pages/WallPage.tsx`: uses `useWallTickers`; tile ⋯ / right-click menu
  (Open in Charts, Clear this slot when manual, Remove from wall with
  confirm); header ⚙ opens `#/walls` in a named non-kiosk window.
- "Add to wall…": Charts pane right-click menu item (`ChartPane`) dispatches
  `reit-viz:add-to-wall {ticker}`; `components/AddToWallDialog.tsx` (mounted
  in App, never in kiosk) lists walls (already-on-wall disabled) + "New".
  No ChartArea/Dashboard threading needed.
- Hand-offs: Weekly Ranks toolbar `Wall` (frozen list in the current order,
  `wr-open-wall`); Baskets row `Wall` icon (live basket source,
  `basket-wall-<id>`). Both land on `#/walls`.
- Local 5001 has zero baskets, so the Baskets hand-off is only exercisable
  on prod (verify marks it skipped locally).

## 13 · Phase 3 build notes (2026-09-28)

Launcher + live cross-window sync (§5, §8 Phase 3) plus the cheap Phase 4
items (focus-ticker highlight, kiosk ✕). Verified headless
(`scratchpad/wall-spike/verify-wall3.mjs`, 14 checks; Phase 1/2 suites still
16/16 and 18/18). Headless Chrome has no Window Management, so placement
across monitors is exercised only through `computePlacement` and the
user's real Chrome (§10.1 spike still pending).

- `lib/wallChannel.ts`: `BroadcastChannel("reit-viz:wall")`, `WIN_ID`,
  typed messages: `ping`, `hello{wallId,page,win,geom,t}` (1 s heartbeat +
  on resize), `bye`, `walls{walls}`, `closeAll`, `refresh`, `focusTicker`,
  `goto`. No window handles anywhere (`noopener`).
- `lib/wallWindows.ts`: `getScreens()` (Window Management API, prompts from
  a click), `screensFingerprint`, `computePlacement` (assignment or
  round-robin over screens, tiled within a screen), `openWallPage`
  (`popup=1,noopener,left,top,width,height`), `openWall` (skips pages that
  are live; remembered geometry for the same monitor fingerprint beats
  computed placement), `closeWall`, per-machine memory in localStorage
  (`reit-viz:wall-windows:<id>`, `reit-viz:wall-screens:<id>`), and
  `useWallWindows` (presence map from hellos, 4 s staleness, saves geometry).
- `lib/walls.ts`: `saveWalls` also broadcasts the new definitions (payload
  rides along because the server POST is debounced); `useWalls` adopts peer
  definitions via `applyWallsFromPeer` — so an edit in the index re-flows
  every open window without a reload (verified: `window.__marker` survived).
- `components/wall/WallLauncher.tsx`: Open all / Close all / Refresh / Copy
  URLs, `n/m open`, per-page chip with live dot (click focuses a live window
  via `goto`, otherwise opens a tab), per-page pop-up button, per-page screen
  select when > 1 screen, "N positions remembered" (click forgets). Because
  `noopener` makes `window.open` return null, pop-up blocking is detected by
  absence of `hello` after 2.5 s and reported with the fix (allow pop-ups).
- `pages/WallPage.tsx`: heartbeat + ping reply, obeys `closeAll` /
  `refresh` (clears the series cache, re-fetches) / `goto` / `focusTicker`
  (amber ring on the tile), `bye` on pagehide; kiosk ✕ button.
- Dedupe is by presence, not window name: a second "Open all" opens only
  pages that are not live.

## 14 · Phase 4 build notes (2026-09-28) — plan complete

Crosshair sync + the last hand-offs (§8 Phase 4). Verified headless
(`scratchpad/wall-spike/verify-wall4.mjs`, 11 checks; suites 1–3 still
16/16, 18/18, 14/14).

- **Crosshair** (`template.crosshair`: `window` default | `all` | `off`,
  select on the wall card): `WallPage` mirrors ChartArea's rules — only the
  hovered tile propagates (`hoveredPaneRef` via tile mouseenter/leave), only
  from a real pointer event (`param.sourceEvent`), one `setCrosshairPosition`
  fan-out per animation frame (rAF-coalesced). `all` additionally posts
  `{type:"crosshair", time}` on the channel; receivers apply it only while
  nothing is hovered locally. Leaving a tile clears everywhere.
- **Hand-offs**: Ranking toolbar `Wall` (ranked order, hidden in pairs mode,
  `ranking-open-wall`); Pair Rank results panel `Wall` next to "Send to
  Weekly Ranks" (`prk-open-wall`).
- Verification gotchas learned (kept in the suite): LWC 5.1
  `setCrosshairPosition` draws WITHOUT firing `subscribeCrosshairMove`, so
  event spies see nothing — probe the top (crosshair) canvas pixels as a
  before/after delta per tile; puppeteer mouse events only reach the
  frontmost page (`bringToFront` before hovering); a background tab has no
  rAF so LWC never repaints there (bring it forward before reading);
  ChartPane's own programmatic echoes produce ~270 crosshair events per
  300 ms on the hovered pane — the rAF coalescing absorbs them.

## 15 · Thumbnail overview (2026-09-28, post-plan enhancement)

The "60 on one screen" surface §6.7 set aside: `pages/WallOverview.tsx` at
`#/wall/<id>/overview` (registered BEFORE the numeric page route; `?kiosk=1`
works the same way). Every name of the wall as an inline-SVG sparkline of
the tile metric — no lightweight-charts — so 98 names render in ~2.5 s at
45 MB heap. Verified headless (`scratchpad/wall-spike/verify-wall5.mjs`, 14
checks).

- Thumb = ticker · name · last value · % change over the lookback (green /
  rose) · page badge `pN` (honors manual slots; click → `goto` focuses that
  window) · sparkline (≤300 sampled points, `preserveAspectRatio="none"`,
  `vector-effect: non-scaling-stroke`) with min/max labels.
- Header: lookback (3M/6M/1Y/2Y/All) and columns (auto = fit N to the
  window at ~1.6 thumb aspect, or 4–15), both remembered in localStorage;
  link to page 1; ⚙; fullscreen (F); kiosk ✕.
- Cross-window: hovering a thumb posts `focusTicker` (amber ring on that
  tile in every open wall window); obeys `closeAll` / `refresh` /
  `focusTicker`; definitions arrive via `useWalls`. Click → Charts in the
  named window. Does NOT heartbeat (it is not a page, so the launcher's
  n/m count stays honest).
- Entry points: launcher "Overview" button (noopener pop-up, 1600×900),
  wall page header grid icon, `wallOverviewUrl()`.
- Data loads 6 tickers at a time through the slim route cache.

## 16 · Per-tile metric overrides (2026-09-28, post-plan enhancement)

A wall stays on its template metric, but any single name can show another
(a name without FFO → P/AFFO FY2, EV/EBITDA, …) and/or its own close
overlay. Verified headless (`scratchpad/wall-spike/verify-wall6.mjs`, 13
checks; editor + overview suites still 18/18, 14/14).

- `Wall.tileOverrides?: Record<ticker, { metrics?, overlayClose? }>` —
  keyed by TICKER so it follows the name across pages, sorts and slot
  moves. `effectiveTileTemplate(wall, tk)` merges it over `template`;
  `setTileOverride(wall, tk, o | null)` normalizes (empty → removed).
- Wall page: tile menu → "Metric for this tile…" opens a picker (grouped
  select, "+ close overlay", "Use wall default"); the tile header shows an
  amber metric badge while overridden. The data effect keys on the page's
  overrides, so a change re-loads only that page and only the changed
  tile hits the network (the rest are cache hits).
- Wall card: "tile overrides" row — chips (ticker · metric · ± close · ×)
  plus a ticker + metric form to add one.
- Overview: thumbs use the effective metric and carry the same badge.
- Live: it is part of the definition, so `saveWalls` broadcasts it and
  open windows re-render without a reload (verified with a marker).
- Note: the wall-level `universe` source still selects names by the
  TEMPLATE metric; an override does not change membership.

## 17 · Indicator presets on tiles (2026-09-28, post-plan enhancement)

Tiles render the same `ActiveIndicators` object Charts' panes do, edited
with the ONE canonical `IndicatorsPanel` hosted on the wall page. Verified
headless (`scratchpad/wall-spike/verify-wall7.mjs`, 12 checks; editor,
overrides, crosshair and wall-page suites still green).

- Model: `template.indicators?` (wall default) and
  `TileOverride.indicators?` (per ticker, replaces — not merges);
  `effectiveTileTemplate` returns `indicators` + `indicatorsOverridden`;
  `summarizeIndicators()` renders "BOLLINGER, RSI, SMA×2" for chips.
- Wall page: header ⌇ button (and tile menu "Indicators for this tile…")
  opens `IndicatorsPanel` beside the grid with the page's tiles as panes.
  `onChangeIndicators` → that ticker's override (sky "own" badge on the
  tile); `onApplyToAllPanes` → `template.indicators` and clears every
  per-tile indicator override; `onCopyIndicatorToPane` mirrors ChartArea's
  atomic instance merge. ChartPane's sub-pane ✕ / eye / reorder write back
  through the same path. The panel's built-in Indicator Sets section works
  as-is (save/apply named sets, server-synced like everywhere else).
- Wall card: "indicators" row — summary, ×, "apply saved set…" select
  (reads the same `reit-viz:indicator-sets` pref; `loadIndicatorSets` and
  the key are now exported from IndicatorsPanel), count of tiles with own
  indicators, link to edit on the wall. Override chips show "· BOLLINGER".
- Indicators do not touch data loading (ChartPane derives them from the
  tile's series), so edits re-render without refetching.
- Verify gotcha: panel sections start EXPANDED — clicking a header
  collapses it; only click when the switch is missing (`toggle-<id>`).
- **Probe-safety incident (2026-09-28):** despite the suites aborting
  non-GET prefs requests via request interception, ONE write (the editor
  suite's duplicated wall + `sort: ticker`) landed in prod's `walls:v1` —
  attributed by matching the suite's screenshot mtime to the row's
  `updatedAt` to the second, reverted by POSTing the corrected value. The
  "paused POST released at page close" theory did not reproduce in an
  isolated test. All suites now block `*api/prefs*` and `*api/kv*` at the
  network level (`Network.setBlockedURLs`, GETs included — stores degrade
  to the in-page seed, which isolates better) and settle 1.5 s before
  closing; all seven pass on prod that way with the prod row unchanged.

### 10.5 Carry into Phase 1
1. `WallPage` = `WallSpike` + wall definition + kiosk; slim loader with
   full-loader fallback for computed/default metrics.
2. Kiosk flag (`?kiosk=1`, real query string — hash-router foot-gun) hides
   `NavBar`/`StatusBar` **and** skips `AutoSaveManager`.
3. Launcher opens with `popup=1,noopener`; close/focus via channel.
4. Keep the row-stagger; keep intra-window axis sync default on.

## 15. Wall scan + source / legend (2026-09-29)
- **Scan** (header 🔍, `components/wall/WallScanPanel.tsx`): runs the tiles' own
  detectors — `detectChartPatterns` (Pattern Recognition) and `detectTrendlines`
  (auto trendlines) — over EVERY name of the wall (all pages) in
  `workers/wallScan.worker.ts` (kernel `lib/wallScan.ts`, inline fallback via
  `createSweepPool`). Hit kinds: *Pattern* (confidence ≥ 60%, completed within
  N bars), *At trendline* (last value within near % of one of the chart's 3
  strongest unbroken lines with ≥ 4 touches), *Trendline break* (broken within
  N bars). Series = tile metric (default) or price. Results: click → page +
  highlight; kind/direction filters; "Wall = matches only" is a temporary
  paged view (definition untouched); tile headers get a hit chip. Session-only
  state — nothing persisted.
- **Draw on tiles**: trendlines = `template.indicators.autoTrendlines` (server,
  every window); patterns = `wall:<slot>` Pattern Recognition settings (this
  browser) with maxPatterns 3 / lookback 504 on enable.
- **ⓘ / source chip** (`components/wall/WallInfoPopover.tsx`): where the names
  come from (universe = `/api/tickers` names carrying the metric — the Universe
  tab's unfiltered list; its filters don't apply), the ticker list, and a
  legend for the title strip, pane toolbar and right-axis last-value tags.
- Verify: scratchpad `verify-scan.mjs` (14 checks; prefs writes aborted).
