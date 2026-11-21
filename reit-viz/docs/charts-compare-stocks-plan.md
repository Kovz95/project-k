# Charts: a second (third, …) stock on the page (plan)

_Drafted 2026-11-21. Status: **C1–C7 BUILT 2026-11-21** (user: "go ahead build the charts plan, start plain, keep them"); build notes in §6._

## 0. Ask (user's words)

> "on the charts tab, i know there's a yahoo ticker section where i can load prices for stocks that haven't been uploaded
> via excel. there's the pick series but there's no way to say let's say i want to plot the price chart of nvidia and
> then the price chart of another stock below that … the pick series has a global mode but when i search for names,
> nothing comes up … can you build a plan to implement that where i can have the stock charts of two different stocks
> up at once on the charts page?"

## 1. What exists today (checked on prod 2026-11-21, read-only)

- **The engine already supports it.** A pane is bound to its series' ticker, and candles come from that ticker
  (`ChartArea` passes `paneTicker` to each `ChartPane`; Dashboard fetches OHLC for every pane ticker).
  - Probe: on KIM, Pick Series → ticker PLD → `close` added a **PLD candlestick pane below KIM**.
  - Carousel → KRG: the PLD pane **stayed PLD** (`remapLayoutToTicker` only swaps series of the old main ticker).
- **Pick Series has its own ticker picker** (independent of the carousel): the workbook list plus a **Global** switch
  (the 9,414-name Global Universe file).
- **Sidebar "Search Yahoo ticker"** (Yahoo group) and the header dropdown's "add daily price data from Yahoo" both
  **switch the main chart** to that symbol; neither adds it below.
- **Off-universe data works:** `getTickerRaw` / `getOhlcData` fall back to `/api/yahoo-prices`
  (docs: reit-viz-yahoo-offuniverse), on the global date axis, which the price extension keeps current.

## 2. What's broken or missing

1. **Global search returns nothing.**
   - What happens: the box reads "Search 0 names", and NVDA, PLD and "Prologis" all show "No names match", though NVDA
     is the first record in the file.
   - Cause: `GlobalTickerList` searches `scope.members`, and since the Global blank-start change (2026-11-09) that's
     empty until a classification filter is picked. The picker was listed as out of scope there, but it shares
     `useGroupScope`.
2. **No Yahoo search in Pick Series**, so anything outside the Global Universe (ETFs like SPY, indices like ^TNX,
   crypto, other listings) can't be picked there, although `/api/yahoo-search` works (NVDA found).
3. **Not discoverable.** Adding a second stock takes four steps: open Pick Series, change its ticker, scroll to
   `close`, click. Nothing on the page says "add a stock".
4. **A second stock disappears** when you pick a preset view, or click a name in the sidebar universe list or the
   Yahoo group. Both go through `loadViewForTicker`, which rebuilds every pane from the main ticker. Only the carousel
   arrows and the header dropdown keep it.
5. **Pane identity is unclear.** The pane title reads "PLD — close", and nothing shows that the pane is pinned to
   another stock and won't follow the carousel.
6. **For a Yahoo-only symbol, the metric list still offers every workbook metric**, though only price and volume
   exist. Those would add empty panes.

## 3. Plan

### C1. Fix Global search (small, ships first)
- With no filter picked, the Global list **searches the whole file**. Filters still narrow it.
- "Search 9,414 names" placeholder.
- Shared fix: it also repairs the Global switch everywhere `GlobalPickerSwitch` is used.

### C2. One "any symbol" picker for Pick Series
- Replace the bare workbook list with `UnifiedTickerPicker` (workbook search + "use as Yahoo symbol"), with the Global
  switch kept.
- Typing shows, in order:
  1. workbook matches;
  2. Global Universe matches (top by market cap, "price only" badge);
  3. Yahoo results from `/api/yahoo-search` (name + exchange);
  4. "Use NVDA as typed".
- Price-only symbols show **only price / volume metrics**, with a one-line note.

### C3. "+ Add stock" on the Charts toolbar (the main new thing)
- A button next to the ticker carousel opens the C2 picker. Choosing a symbol adds **its price pane below** (candles,
  same range / frequency / log setting) in one click.
- Option in the picker: **"copy the main price pane's indicators"** (off by default).
- Each compared pane's header shows **"NVDA · NVIDIA Corp"** with a pin chip:
  - **click it** to swap that pane's stock in place (the same picker);
  - **×** removes it.
- Any number of stocks: one pane each, stacked, crosshair and time axis synced as today.

### C4. Compared stocks survive every switch
- Series whose ticker isn't the main ticker are "compared" and get carried over. That covers carousel (already),
  preset picks (appended below the preset's panes), and sidebar universe / Yahoo clicks.
- "Clear compared stocks" in the layout menu for a clean slate.

### C5. Sidebar Yahoo group
- Each row gets **"+ below"** (add as a compared pane) next to today's click (switch the main chart).

### C6. Saved layouts
- Compared panes save and restore with the workspace and My Charts, Yahoo symbols included. This probably works
  already (series carry their ticker); verify, and fix if not.

### C7. Verify
Headless, prod after deploy, writes blocked:
- Global search finds NVDA / PLD / "Prologis".
- + Add stock NVDA → a candlestick pane with NVDA data through the latest date.
- The pane survives carousel ▶, a preset pick and a sidebar click.
- The pin chip swaps NVDA → AAPL in place; × removes it.
- A price-only symbol shows only price / volume metrics.

Save / restore is checked on the local 5001 build (writes allowed there). Light and dark screenshots.

## 4. Questions for the user
1. Should a compared stock **copy the main chart's indicators** by default, or start as plain price? (Recommend plain,
   with the copy option.)
2. Also want an **overlay** mode: both stocks on one pane, rebased to % from the left edge? That's separate from
   stacked panes, and today's "Overlay on pane" add mode plots raw prices on one scale.
3. Should C4 keep compared stocks when you pick a **preset view**, or should a preset pick be a full reset (today's
   behaviour for everything else)? (Recommend keep, with "Clear compared stocks" for a reset.)

## 5. Order
C1 (bug fix) → C2 + C6 → C3 + C4 → C5 → C7. Each verified on prod before the next.

## 6. Build notes (2026-11-21)

**Decisions:**
- Added stocks start as plain price; "Copy the main chart's indicators" is opt-in, off by default.
- Added stocks are kept on preset picks.
- The overlay (% rebased) question wasn't answered: not built.

**Files:**
- `components/charts/StockSymbolPicker.tsx`: workbook list + class chips + Global switch + Yahoo results + "use as
  typed".
- `components/charts/ComparedPaneChip.tsx`
- `lib/useYahooSearch.ts`
- `lib/symbolNames.ts`: remembers names for Yahoo / Global picks, so labels read "AAPL · Apple Inc."
- `lib/comparedStocks.ts`: `isComparedTicker`, and `SYNTHETIC_TICKERS` moved here from Dashboard.
- `GlobalTickerPicker`: a blank scope searches the whole pool.
- Dashboard: `addComparedStock` / `swapPaneTicker` / `clearComparedStocks`; `loadViewForTicker(…, { keepCompared })`.
- ChartArea: the "+ Add stock" button and `paneBadge` → ChartPane.
- Sidebar: Pick Series uses the new picker, and the Yahoo group gets "+ below".

**Rules:**
- **Which series count as compared:** any ticker other than the main one, except `MACRO` and synthetic tickers.
- **What a preset pick or sidebar click carries over:**
  - pure compared panes keep their settings and indicators, under new ids;
  - compared series overlaid on a main pane move to their own pane;
  - a rebuilt pane that reuses a compared-only pane's old id gets its indicators cleared.
- **Clear All** still resets everything (`keepCompared: false`).
- **Carousel:** unchanged (it already kept other-ticker series).
- **Metric carry-over:** `addSeriesWithMode` no longer carries a compared stock's metric to the next company.

**Also fixed:** right after picking a non-workbook symbol, Pick Series briefly offered the whole catalogue until its
coverage arrived. It now offers price only until then.

**Verify (scratchpad):**
- `verify-compare.mjs`, on a dev client proxied to prod with writes blocked. 21 checks passed in dark and light:
  - Global search finds NVDA / PLD;
  - the Yahoo row in Pick Series;
  - a price-only metric list;
  - "+ Add stock" for AAPL (Yahoo) and PLD (workbook);
  - the duplicate guard;
  - added stocks kept across carousel, preset pick and sidebar click;
  - chip swap AAPL → MSFT and remove;
  - "+ below" for TSLA from the Yahoo group;
  - "Clear added stocks".
- `verify-compare-restore.mjs`, LOCAL 5001 only: AAPL survives save + reload. Automated browsers only autosave with
  localStorage `reit-viz:allow-automated-autosave` = "1".
- Contrast check passes in both themes. The chip uses `bg-sky-500/15 text-sky-800 dark:text-sky-300`, because the
  light theme remaps `bg-sky-100`.


## 7. Overlay mode (Compare %), built 2026-11-21

User: "yes build the overlay mode too".

**What it does:**
- "+ Add stock" has a **Below | Overlay %** switch, remembered per browser in localStorage
  `reit-viz:add-stock-mode`.
- **Overlay** puts the stock's close line on the **main price chart** and turns that pane's **Compare %** on.
  - LWC `PriceScaleMode.Percentage`: each series is drawn against its OWN first visible bar (confirmed in LWC 5.1
    `_internal_firstValue`), so every line starts at 0% at the left edge of the view and re-bases when you pan or zoom.
  - The main stock stays as candles.
- **CMP %** is a header toggle next to LOG.
  - It shows on any pane with 2+ tickers, including Pick Series "Overlay on pane".
  - Off = prices, with the overlays on the left axis (made visible when series move there).
  - LOG while Compare % is on turns Compare % off.
- **Overlay chips:** each overlaid stock gets a chip with a dot in its line colour, `compared-overlay-<pane>-<SYM>`.
  The chip swaps that stock (`swapPaneTicker(pane, sym, fromTicker)`) or removes it (`removeComparedFromPane`).
- **Compare % turns itself off** when fewer than 2 stocks are left in the pane (`dropLoneCompare`).

**Persistence and switches:**
- `PaneInfo.compare` is saved with the workspace, like `log`.
- Carousel keeps pane ids, so overlays and Compare % stay.
- A preset pick or sidebar click re-attaches overlays that were on the old main price pane (or on any Compare % pane)
  to the NEW main price pane, with Compare % on.

**ChartPane changes:**
- `compareProp` / `onCompareChange`.
- The scale-mode effect: compare wins over log.
- The series-sync effect reconciles each existing series' `priceScaleId` (all right while compare is on) and depends on
  `compare`.

**Gotcha:** overlays must NOT set `sharedScale`. With it, turning Compare % off left them on the right axis at raw
prices; compare alone forces one axis.

**Verify:**
- verify-compare.mjs, overlay section (dev client → prod, writes blocked), dark + light:
  - AAPL overlay;
  - Percentage mode with every series on the right, left axis hidden;
  - MSFT as a second overlay;
  - CMP off → left axis visible;
  - CMP back on;
  - carousel and preset pick keep the overlays on the new main chart;
  - chip swap AAPL → NVDA;
  - removing both → Compare % off.
- verify-compare-restore.mjs `MODE=overlay` (local 5001): overlay + Compare % survive reload.
- **Hover readout in % (built 2026-11-21, user: "yes switch the readout to % too"):**
  - In Compare %, each readout value = (value ÷ the line's first visible bar − 1) × 100. The base comes from
    `series.dataByIndex(floor(visibleLogicalRange.from), MismatchDirection.NearestRight)`, the same rule as LWC's
    Percentage mode, so the readout equals the axis.
  - The price stays in the tooltip.
  - Only right-axis series convert. Sub-pane indicator values stay raw.
  - verify-readout.mjs: readout % = an independent computation from `series.data()` (max diff 8.8e-6); near 0% at the
    left edge; prices again with CMP off.
