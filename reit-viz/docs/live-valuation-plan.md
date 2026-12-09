
# Price ÷ earnings multiples on the latest close — plan

**Date:** 2026-12-08 · **Status:** plan only, nothing built · **Depends on:** the price
extension (`server/priceExtension.ts`, `server/priceOverlay.ts`), the alert price
database (`PriceService` over `server/stockAlerts/channel.ts`)

## 1. Goal and scope

Every multiple of price over an earnings figure moves with the latest daily close
on every page: P/E, P/FFO, P/AFFO and P / EPRA Earnings, for LTM, FY0, FY1 and FY2.
- The earnings figure is the market workbook's estimate (the REITS / Bloomberg
  workbook), held at its last value until the next upload.
- Every page that shows a valuation says which day its price is from and which day
  its estimates are from.

Scope, as the user set it on 2026-12-08:

| | What | Why |
|---|---|---|
| **In** | Price ÷ a market-workbook earnings estimate, on the latest close | the request |
| **In** | Names the daily price update skips | their multiples stay at the workbook date today |
| **In** | An as-of date on every page that shows a valuation | the request |
| **Out** | EV multiples (EV/EBITDA, EV/S, EV/FCF, FCF/EV) and Enterprise Value | The FactSet market workbook has no share count, so EV can't follow price. They stay at the workbook value and are marked as such. |
| **Out** | The Global Universe's numbers (price, market cap, P/E FY2) | Its P/E isn't built on a market-workbook estimate. It stays the screen export's value, marked with the export's date. |
| **Out** | Live intraday prices | The target is the last close. |
| **Unchanged** | P/S, P/B, P/TBV, P / NAV, P/FCF and the yields | The extension already moves them with price (§2). This plan doesn't touch them. |

## 2. What exists today

**The earnings multiples are already updated for most names.**
- The price extension (`server/priceExtension.ts`, shipped 21e41aef, 2026-10-08)
  appends Yahoo's daily bars after the workbook's last date for each workbook
  ticker.
- It sets every series whose name starts `P/` to v₀ × Pₜ / P₀ on each new day.
  For P/E, P/FFO, P/AFFO and P / EPRA Earnings that is exactly Pₜ ÷ the last
  workbook estimate, i.e. this plan's rule.
- The estimates themselves are carried flat on the new days.
- `FFO/AFFO Yield FY1/LTM/FY2` are built on read as estimate ÷ close
  (`shared/derivedMetrics.ts` `RATIO_METRICS`).

**How the extension runs:**
- **Schedule:** 22:15 and 06:30 UTC, 3 min after boot, and 45 s after any data
  write. The nightly run covers both data modes.
- **Price check:** k = workbook close ÷ Yahoo close over the last ~20 shared days,
  and it must hold steady within 1.5 %.
- **Reversible:** every other data write strips the extension first. Its state is
  in `price-extension.json`. `/api/data/status` reports `workbookLastDate`,
  `pricesExtendedThrough` and `pricesExtendedNames`.

What it does to each kind of series on a new day:

| Series (decided by the name) | New days |
|---|---|
| `^P\s*/` (every P/x) | v₀ × Pₜ / P₀ |
| Dividend / FFO / AFFO / Earnings / FCF Yield, FCF/P | v₀ × P₀ / Pₜ |
| N-month Price Chg%, 52wk High/Low, % off 52wk | rebuilt from the bars |
| `EV/…`, `FCF/EV`, Enterprise Value, PEG, volumes, HV | left empty |
| every other daily series (estimates, guidance, ratings…) | carried flat at v₀ |

**The bad-row overlay** (`server/priceOverlay.ts`) gives workbook rows that
weren't closing prices Yahoo's bar, and rescales their P/x and yields the same way
(`rescaleOnRow`).

**The server reads the extended axis everywhere.** No endpoint pins "latest" to the
workbook date. The batch, trailing, latest, scatter, peer-relative and
pairs-screen endpoints, basket metric series and the screen-alert adapters all
serve the extended values.

**Already current by construction** (built from the stored close and a workbook
estimate):
- Attribution's computed multiples;
- Bull/Bear's NTM P/FFO;
- the growth-adjusted metrics (`shared/growthAdjusted.ts`);
- `P / Reported FFO/AFFO/EPS (TTM)` from uploaded fundamentals.

**Client vendor-lag fill** (`client/src/lib/tickerData.ts` `extendStaleMultiple`,
`dataService.extendStaleMultiplePairs`).
- It appends close ÷ the forward-filled estimate when a stored P/FFO, P/AFFO or P/E
  stops before the close.
- It only runs on `getDenseSeries` and `metricSeriesFromRaw`, not on
  `getMetricTrailing`, the batch branch of `getMetricSeriesForTickers`,
  `getPairsData` or the server endpoints.
- Now that the server rescales P/x, it mainly fires for names the server skipped.

**What stays outside the rule today:**
- **EV series** are empty on new days. The freshness rule (63 trading days,
  `shared/derivedMetrics` `isFreshAt`) means pages show the workbook-day value as
  current for about three months, then nothing.
- **The Global Universe** (`client/public/data/global-universe{,.factset}.json`)
  holds one snapshot of price, market cap and `peFy2`:
  - FactSet: the screen export `scripts/GLOBAL-UNIVERSE.xlsx` of 2026-06-16; the
    JSON was last rebuilt 2026-07-01, to add one name.
  - Bloomberg: rebuilt 2026-10-07 from `GLOBAL UNIVERSE - BBG all 9413 names
    (needs refresh).xlsx`.

## 3. Gaps

Metric names are from a dump of prod's FactSet `/api/tickers` (2026-12-04, 99 names,
172 series) and the Bloomberg parser's `BQL_MAP`.

**G1. Skipped names keep workbook-day multiples.**
- `runOnce` skips a name for any of these reasons: Yahoo has no data or calls it
  delisted; the workbook's own closes stop more than 10 bars before the axis end;
  fewer than 5 days are shared with Yahoo; the workbook/Yahoo ratio isn't steady
  (FRMI drifts ~2 %); or Yahoo has no bars after the workbook date.
- That's 3–4 names on a normal day. Some are delisted or merged away (AVB, LXP)
  and are right to skip; others still trade.
- Nothing on the pages marks them.

**G2. The rule is a name regex with no tests.**
- `/^P\s*\//` decides it, and nothing tests the new-day rules in `runOnce`.
  `test-price-overlay.ts` uses its own `startsWith("P/")` lambda instead of
  `rescaleOnRow`.
- An earnings multiple spelled differently ("Price to Earnings", "Price/FFO")
  would be carried flat without anyone noticing. FactSet's parser keeps unknown
  rows under their raw label.
- The client fill has its own regex, covering P/FFO, P/AFFO and P/E only.

**G3. `PEG ratio` (99 names) is left empty on new days.** PEG is P/E ÷ a workbook
growth figure, so it moves with price exactly as P/E does (decision D4).

**G4. Fiscal-year roll while estimates are held.**
- FY1/FY2 consensus rolls at the Q4 report, mostly in February
  (`shared/fyRoll.ts`).
- If no workbook is uploaded across a name's Q4 report, the held "FY1" is the year
  just reported. P/E (FY1) is then mislabelled, and the NTM blends see no roll.

**G5. Page and timing faults that misstate a multiple's date:**
- Heatmap's as-of offset counts bars per metric (`heatmapEngine.ts` :282-286).
  Series of different lengths land on different calendar dates.
- Ranking sparklines aren't date-aligned.
- Basket Performance's valuation panel always shows the latest value, not the
  page's as-of day (`BasketPerformance.tsx` :579-580).
- A tab open across the 22:15 run keeps yesterday's values: `batchSeriesMemo`
  (`dataService.ts` :1307), the dividend-spread and Bull/Bear caches, the
  IndexedDB price cache (4 h).
- Hourly Charts and the hourly Evaluator draw the daily multiple flat beside
  intraday prices.
- The screen alerts (22:45 UTC) and vsModels (23:15) don't wait for the 22:15
  extension. The Yahoo fetch runs before the write lock, so a slow run means the
  alerts read yesterday's tail.
- The scan prewarm doesn't re-warm single-metric valuation scans after the
  nightly rewrite.

**G6. No page says how old a valuation is.**
- The `StaleDataBanner` warns only after 7 days or when fewer than 80 % of names
  were extended, and can be dismissed for 3 days.
- **EV shown as current.** The same tables show EV multiples at the workbook-day
  value beside P/x at today's price. That includes Heatmap Conviction and Ranking,
  on the page and in the nightly alerts.
- **Global Universe:** the P/E FY2 shows no date.
- **Series Health** calls the EV series "stale" after 63 bars. That's by design
  now, not a fault.

## 4. Design

### 4.1 One rule list: `shared/valuationRules.ts`

`classifyPriceSeries(name)` returns how a series moves when only the price moves.
- One list used by the extension's tail, the overlay's `rescaleOnRow`, the client
  fill, and the as-of display.
- The rules for every kind other than `price-earnings` stay as they are today. The
  point is one tested list.

| Kind | Names (case-insensitive) | New day | As-of label |
|---|---|---|---|
| `price-earnings` | `^P\s*/\s*(E\b\|FFO\|AFFO\|EPRA Earnings)`, `^Price\s*(to\|/)\s*(Earnings\|FFO\|AFFO)`, `PEG` if D4 | v₀ × Pₜ / P₀ = Pₜ ÷ held estimate | price D · estimate W |
| `price-other` | every other `^P\s*/` (P/S, P/B, P/TBV, P / NAV, P/FCF, P / EPRA NTA) | v₀ × Pₜ / P₀ (unchanged) | price D · figure W |
| `yield` | the yield list, `FCF/P` | v₀ × P₀ / Pₜ (unchanged) | price D · figure W |
| `held-ev` | `^EV\s*/`, `/\s*EV\b`, `Enterprise Value` | empty (unchanged) | held as of W |
| `price-stat`, `volume`, `carry` | as today | as today | — / estimate as of W |

D = the name's price date, W = the workbook date the figure is from.

**Guard against new names.** Series Health lists any `carry` series whose name
looks like price ÷ earnings (`/\bP\s*\/|price\s*(to|\/)|\/\s*P\b|PEG/i`) but matched
no rule.

**Tests** pin every known name: the prod dump, `BQL_MAP` and `RATIO_DEFS`.

**Bump the fingerprint.** A change to the rules bumps the `RULES` tag in the
extension's fingerprint (`yahooSig`), so the next run rebuilds the tail.

**`P / EPRA NTA (prem/disc to NAV)`** (20 names) isn't an earnings multiple, but
today's rule multiplies it by Pₜ/P₀. That's wrong if it's stored as a premium
(−0.15) rather than a ratio (0.85), so Phase 0 reads its values. If it's a premium:
(1 + v₀) × Pₜ/P₀ − 1.

### 4.2 Names the update skips (G1)

1. **A second price source: the alert price database.** viz already reads daily
   bars from it through `PriceService.LoadPriceData`, as `universeSync.ts` does.
   - Workbook ticker → `resolvePriceSymbol` → `toAlertTicker`.
   - The same anchor test as for Yahoo.
   - Order: Yahoo, then the alert database. A name Yahoo serves keeps Yahoo, so
     today's results don't change.
   - The state records `sources: { T: "yahoo" | "alert-db" }`.
   - The alert scheduler has the daily bars by close + 40 min, before the 22:15
     UTC run.
2. **A drift-tolerant anchor** (decision D1). A ratio that drifts slowly (FRMI
   ~2 %) may anchor on its last 5 shared days if they agree within 0.5 %. A wrong
   symbol or a pence/pound gap still fails that test.
3. **Names whose workbook closes stop early** (a failed sheet refresh) while Yahoo
   or the alert database still trades them.
   - Fill the missing days inside the workbook range through the overlay. It
     already writes inside the range and records every cell, so the strip puts the
     originals back.
   - The multiples on those days follow §4.1 from the name's last workbook value.
   - Delisted names keep today's auto-exclusion.
4. **What's still skipped** gets the row marker (§4.4), a Series Health line with
   its reason and "valuation as of D", and a count in the `StaleDataBanner`.

### 4.3 Fiscal-year roll while estimates are held (G4)

Decision D5. Roll the held estimates at each name's Q4 report date.
- The date comes from the FMP earnings calendar, which stays current without an
  upload. Bloomberg `fy_roll` events give the roll season as a check.
- From that day:
  - the FY1 multiples use the workbook's old FY2 estimate;
  - FY0 uses the old FY1 estimate as a stand-in for the actual;
  - FY2 goes empty (the workbook has no FY3);
  - LTM stays held.
- These are still only market-workbook estimates, re-labelled for the new fiscal
  year.
- The tooltip says "FY1 = workbook FY2 estimate (rolled 02-18)".

Without D5, the multiples stay on the old labels and the tooltip warns "FY1 is
FY2026 until the next upload".

### 4.4 As-of dates on every page

**Server: `GET /api/valuation-asof`**, for the active mode, cached until the next
data write or extension run:
```
{ mode, workbookLastDate, extendedThrough,
  tickers: { T: { priceThrough, priceSource: "workbook"|"yahoo"|"alert-db"|"none",
                  estimatesThrough, skipped?: reason, fyRolled?: date } },
  globalUniverse: { exportDate, builtAt } }
```
- `estimatesThrough` is the last workbook day the name has estimates.
- Reported ratios take their denominator date from the last print
  (`periodLabelFor` already resolves it).
- `exportDate` is the Global Universe file's price date.
  `build-global-universe{,-factset}.cjs` write it from now on (asked for at build,
  or the source file's date). Until then the label uses `builtAt`.

**Client: `lib/valuationAsOf.ts`** provides:
- `useValuationAsOf()`: refetched on a data-mode change and on the extension's
  `appliedAt`;
- `asOfFor(ticker, metric)` → `{ priceDate, estimateDate, kind, source, rolled }`,
  with the kind from `classifyPriceSeries`.

**Display:** components in `components/ValuationAsOf.tsx`.
- **Page or table chip:** "Valuations · price 12-08 · estimates 11-25 (workbook)".
  - It adds "· 2 names older" when some rows differ.
  - It adds "· EV as of 11-25" when the page shows EV series.
- **Row marker,** only for exceptions: a skipped name, an older denominator. Its
  tooltip gives both dates and the reason.
- **EV cells and columns** carry a "held" mark. Tooltip: "EV as of the workbook
  (11-25); EV isn't moved with price".
- **Cell tooltip** on any valuation number: "price 12-08 (Yahoo) · FFO FY1
  estimate 11-25".
- **Chart marker:** a thin vertical line at the workbook date on panes plotting a
  price-based multiple, labelled "estimates held from here". EV panes simply end
  there.
- **Global Universe Explorer:** price, market cap and P/E FY2 headed "from the
  screen export of 06-16".
- **Kiosk and Walls:** the compact chip only.
- **CSV exports** of valuation tables gain `price_as_of` and `estimate_as_of`.
- **Wording:** the `StaleDataBanner` says what moves (earnings multiples on today's
  close, estimates held), what doesn't (EV), and how many names are skipped.
  Series Health shows the EV series as "held at the workbook value" instead of
  "stale".

Decision D2 holds the alternative, a date beside every value.

## 5. Page inventory

From a read-only sweep of `client/src`, `server`, `shared` and `scripts`
(2026-12-08).

**Where each consumer's numbers come from:**

| Code | Meaning |
|---|---|
| A | A stored series through the normal data paths (inherits the extension). |
| B | Computes price ÷ a workbook estimate itself, from the stored close. |
| C | A static snapshot. |
| D | A daily valuation beside an intraday price. |
| E | Also shows EV series, held at the workbook value. |

**The Changes column:**
- "chip" means the as-of chip only: its earnings multiples are already current.
- "EV held" means EV values get the held mark.
- P-numbers point to §6.

### Charts and Walls
| Page / feature | Key code | Valuations | Src | Changes |
|---|---|---|---|---|
| Charts panes and presets | `pages/Dashboard.tsx` :117-161, 295, 480 | P/x, EV/EBITDA, Enterprise Value, Dividend Yield | A + E | chart marker; EV held |
| Charts hourly mode | `ChartArea.tsx` :1399-1417, `chartFrequency.ts` :110-127 | any valuation line | D | label (P4) |
| Charts P/D subplots | `ChartsPdSubplots.tsx` :318 | any vs peers | A + E | chip; EV held |
| Walls tiles and overview | `WallPage.tsx` :237-245, `WallOverview.tsx` :312 | P/FFO FY2 default | A | compact chip |

### Cross-Section
| Page / feature | Key code | Valuations | Src | Changes |
|---|---|---|---|---|
| Heatmap (and its Conviction alert) | `heatmapEngine.ts` :215, 219, 282-293 | P/FFO, P/AFFO, P/E, EV/EBITDA FY2/LTM, yields | A + E | chip; EV held; as-of offset by date (P4) |
| Ranking (columns, sparklines, attribution columns, alert) | `Ranking.tsx` :851, 879, 914 | P/x, yields, EV, PEG | A + E (+ B) | chip; EV held; sparklines by date (P4) |
| Scatter | `Scatter.tsx` :662 → `/api/scatter` | P/x; EV/EBITDA, Enterprise Value as size | A + E | chip; EV held |
| PCA › Fundamentals | `pca.ts` :89, `PCA.tsx` :105-125 | list incl. EV | A + E | chip |

### Valuation
| Page / feature | Key code | Valuations | Src | Changes |
|---|---|---|---|---|
| Workbench › Attribution / Side-by-side / Basket / Universe table, valuation strip | `ValuationWorkbench.tsx` :335, 389; `AttributionLens.tsx` :1145; `lib/attribution.ts` :237-267, 361-368; `AttributionValuation.tsx` :45 | stored P/FFO, P/AFFO; EPS / EPRA / Default / ACT computed | A / B | chip (FY roll: P5) |
| Workbench › Premium ÷ Discount lens | `PremiumDiscountLens.tsx` :646, 696-711, 812-822; `lib/premiumDiscount.ts` :50-66 | any vs peers | A + E | chip; EV held; skipped-name carry (P4) |
| Workbench / Screener › Bull-Bear | `lib/bullBearData.ts` :45, 60-61; `BullBearLens.tsx` :243; `BullBearScreenerTab.tsx` :26 | P/FFO + NTM P/FFO | A + B | chip (FY roll: P5) |
| Valuation Screener › Attribution | `AttributionScreenerTab.tsx` :398, 503 | as Attribution | A / B | chip |
| Valuation Screener › P/D | `pdScreenEngine.ts` :121-151 → `/api/peer-relative` | incl. EV/EBITDA | A + E | chip; EV held |
| Re-Rate + Residence (alert too) | `ValuationRerateResidence.tsx` :29, 387, 399-400; `rerateEngine.ts` :53, 68-78 | curated + every metric (EV, PEG) | A + E | chip; EV held |

### Pairs
| Page / feature | Key code | Valuations | Src | Changes |
|---|---|---|---|---|
| Compare | `Pairs.tsx` :131-142, 1082, 1382 | P/x, EV/EBITDA, yields | A + E | chip; EV held |
| Pair Rank › Ratios, judges / basis | `PairRatiosTab.tsx` :496; `pairRankSeries.ts` :34; `PairRank.tsx` :131-136 | P/FFO (FY1) … EV/EBITDA (FY1) | A + E (+ B) | chip; EV held |
| Pairs screen relative-multiple z | `routes.ts` :1778, `pairsScreenExtras.ts` :70 | P/FFO, EV/EBITDA | A + E | chip |
| Pair optimizer | `PairOptimizer.tsx` :86 | EV in the list | A + E | chip |

### Universe, baskets
| Page / feature | Key code | Valuations | Src | Changes |
|---|---|---|---|---|
| Global Universe Explorer | `GlobalUniverseExplorer.tsx` :735-824 | price, market cap, P/E FY2 | C | headed with the export date; values unchanged |
| Basket Performance valuation panel | `BasketPerformance.tsx` :579-580 | chosen metric | A + E | chip; follow the page's as-of day (P4) |
| Basket Metric Inspector | `BasketMetricInspector.tsx` :316 | EV/EBITDA, P/B, P / NAV | A + E | chip; EV held |

### Research, screeners, studies
| Page / feature | Key code | Valuations | Src | Changes |
|---|---|---|---|---|
| Stock Screener (+ alert, RV verdict) | `stockScreenerEngine.ts` :423-433, 585-601; `rvVerdict.ts` :201-223 | P/x, EV | A + E | chip; EV held |
| Universal Screener › Valuation family | `universalSignalCatalog.ts` :1636-1687; `universalSweep.ts` :268-274 | P/FFO z, EV/EBITDA z, yields, any-metric z | A + E | chip |
| Hit Conditions / Evaluator | `EvaluatorPanel.tsx` :721-736, 2496-2500, 2713 | P/FFO, FFO Yield, Div Yield, EV/EBITDA FY2 | A + E; D hourly | chip; label (P4) |
| Signal Engine Analyzer | `SignalEngineAnalyzer.tsx` :310-322, 1251 | curated | A | chip |
| Optimizers / Scanner / MA Slope / Similar Setups / Sigma on a metric | `signalSeries.ts` :74, `metricOnPrice.ts` :17, `similarMetricFeatures.ts` :68, `SigmaFamily.tsx` :1086 | any | A + E | chip; skipped-name carry (P4) |
| Macro Sensitivity, Event Study, Analogs, Metric Regression on a metric | `macroSensEngine.ts` :232, `eventSources.ts` :145-158, `analogMeasures.ts` :179, `metricRegressionLoad.ts` :138, 204 | any | A | chip |
| Dividend spreads | `divSpreadSeries.ts` :47-60 | Dividend Yield − 10Y / 2Y | A | chip; session cache (P4) |
| Growth-adjusted (PEG (P/FFO, NTM) …) | `shared/growthAdjusted.ts` :107-195 | as named | B | chip (FY roll: P5) |
| Reported × market ratios | `shared/derivedMetrics.ts` :190-195 | P / Reported FFO/AFFO/EPS (TTM); EV / Reported EBITDA (TTM) | B (+ E) | chip; EV one held |
| Earnings Reaction | `earningsReaction.ts` :517-540 | estimates after the workbook date treated as unknown (right for surprise math) | — | chip only |

### Server-side and data
| Consumer | Key code | Changes |
|---|---|---|
| Screen alerts: ranking, heatmap-conviction, val-rerate, stock-screener RV, attribution, P/D | `server/alerts/adapters.ts` :1634, 1662, 1691, 1046, 237-247, 1346-1350; schedule `index.ts` :302 | wait for the day's extension (P1) |
| vsModels nightly | `vsModels/worker.ts` | same ordering (P1) |
| Scan prewarm | `scanPrewarm.ts` :104 | re-warm single-metric valuation scans after the rewrite (P1) |
| Series Health | `seriesAudit.ts` :76 | "looks like price ÷ earnings, unclassified" line (P1); skipped names with their as-of (P2); EV shown as "held" (P3) |
| StaleDataBanner | `components/StaleDataBanner.tsx` | wording (P3) |
| Compare-only ratio report | `ratioCompare.ts` :54 | compare a new workbook with workbook-axis values, not extended or overlaid ones (P4) |
| `COMPUTED_RATIO_METRICS` fallback | `dataService.ts` :1992-1998 (skipped by the batch path of `getMetricSeriesForTickers`) | batch path (P4) |
| Vendor-lag fill | `tickerData.ts` :445, `dataService.ts` :1138 | shared rules (P1); every read path, or retire once P2 covers the skipped names (P4) |

**Where the "EV held" mark is needed.** These hard-coded metric lists include EV
series:
- `Dashboard.tsx` :122, 125, 144-146, 160-161, 295
- `Ranking.tsx` :154, 157, 181
- `Scatter.tsx` :132, 137
- `Screener.tsx` :14
- `heatmapEngine.ts` :52, 68
- `pdScreenEngine.ts` :19-20, `PremiumDiscountLens.tsx` :92-93, `ChartsPdSubplots.tsx` :53-54
- `valuationRerate.ts` :44-46
- `universalSignalCatalog.ts` :1672-1673
- `EvaluatorPanel.tsx` :721-736, 2500
- `SignalEngineAnalyzer.tsx` :316-317
- `PCA.tsx` :109, 119
- `ZScoreOptimizer.tsx` :109-110
- `PairOptimizer.tsx` :86
- `PairRatiosTab.tsx` :110, 116, 381
- `PairRank.tsx` :135
- `Pairs.tsx` :140
- `BasketMetricInspector.tsx` :99-100
- `forwardReturns.ts` :443
- `metricHelpers.ts` :32-33
- `metricUniverse.ts` :29-30

The mark comes from `classifyPriceSeries`, so these lists need no edits.

**Not in the inventory** (they show no valuation): market-cap ordering in group
scopes, the global picker and the Walls launcher, and basket cap weights. They keep
using the Global Universe snapshot, FMP caps or EV as today.

## 6. Phases

Each phase is its own deploy and is checked on prod afterwards
(`verify-prod.yml`).

**P0 — Measure (read-only, prod via `verify-prod.yml` on a throwaway branch).**
- For every name and every `price-earnings` series, check that:
  - the last point is on the extended date;
  - close ÷ value equals the carried estimate (e.g. `close / P/FFO (FY1)` =
    `FFO FY1`).
- List any name or series where that fails.
- Record today's skip list and reasons (`/api/price-extension`).
- Read the `P / EPRA NTA` values.
- Dump every metric name per mode for the classification test.
- Count how many names report Q4 before a typical upload gap (exposure to G4).
- Write the results into §9 and settle D1–D6.

**P1 — Shared rules and nightly order.**
- `shared/valuationRules.ts`, used by the extension, the overlay and the client
  fill. PEG if D4. The `P / EPRA NTA` fix if P0 calls for it.
- The Series Health "unclassified" line. Bump `RULES`.
- Move the new-day rules out of `runOnce` into a pure function.
- The screen alerts and vsModels wait for the day's extension. The prewarm
  re-warms single-metric valuation scans.
- Tests: `scripts/test-valuation-rules.ts` (every known name's kind, the rule math,
  a replay of the workbook's last 60 days: pretend it ended 20 days earlier and
  compare the predicted multiples with the stored ones on days the estimate didn't
  change); `test-price-overlay.ts` switched to the real `rescaleOnRow`.

**P2 — Skipped names.**
- The alert-database fallback, plus the drift-tolerant anchor and the stopped-name
  fill if D1 is approved.
- `sources` in the state; Series Health and banner counts.
- Tests in `test-price-anchor.ts`.

**P3 — As-of on every page.**
- `/api/valuation-asof`, `lib/valuationAsOf.ts`, the components.
- Then the §5 pages in batches by nav group: Charts and Walls · Cross-Section ·
  Valuation · Pairs · Universe · Research.
- The chart marker, the EV held mark, the Global Universe headings, the CSV
  columns, the banner and Series Health wording.
- The Global Universe build scripts write `exportDate`.

**P4 — Page fixes.**
1. Heatmap's as-of offset by date; Ranking sparklines by date.
2. Basket Performance's valuation panel follows the page's as-of day.
3. **Skipped-name carries.** For a name still skipped, these stop its carry at the
   shared freshness rule and show the row marker, so an old multiple isn't
   compared with peers' current ones:
   - `premiumDiscount.ts` :50;
   - the group medians at `dataService.ts` :3362;
   - `signalSeries.ts` :74 (`maxLag = Infinity`);
   - Sigma's metric mode.
4. Hourly Charts and Evaluator: the valuation pane says "daily, as of close D".
5. The vendor-lag fill on every read path, or retired if P2 leaves nothing for it.
   The `COMPUTED_RATIO_METRICS` batch path too.
6. Open tabs drop their caches when the extension's `appliedAt` changes, like
   `followServerDataMode`:
   - `batchSeriesMemo`;
   - the dividend-spread cache;
   - the Bull/Bear input cache;
   - the IndexedDB price cache.
7. The compare-only ratio report uses workbook-axis values.

**P5 — FY roll (if D5) and the final check.**
- `scripts/valuation-freshness-check.mjs`, run as `verify-prod.yml what=valuation`.
  P0's check becomes permanent: every name and `price-earnings` series is on the
  extended date at Pₜ ÷ held estimate (within 1e-6), or the name is listed with a
  reason.
- A browser sweep: every §5 page shows the chip, and EV cells the held mark.

Notes for every phase:
- The extension's strip-first invariant and the "nothing before the workbook's
  last date changes" rule stay. The only writes inside the range are the
  overlay's recorded cells.
- Prod probes block `/api/kv`, `/api/prefs` and the other stores
  ([[probe-must-block-kv-writes]]).

## 7. Decisions

| # | Question | Recommendation |
|---|---|---|
| D1 | Skipped names: alert-DB fallback, drift-tolerant anchor, filling a stopped name's days through the overlay | Yes to all three. |
| D2 | How the as-of is shown | Page chip + exception row markers + EV held mark + cell tooltips + chart marker (not a date beside every value). |
| D3 | Hourly Charts / Evaluator, which pair intraday prices with a daily multiple | Keep the multiple on the last close and label the pane. |
| D4 | `PEG ratio`: move with price like P/E (it's P/E ÷ a workbook growth figure), or leave it empty on new days like EV | Move it with price. |
| D5 | Roll held estimates at the Q4 report (§4.3) | Yes. |
| D6 | EV legs in composites (Heatmap Conviction, Ranking composite, their alerts) | Keep today's behaviour: the workbook-day EV until the freshness rule drops it after 63 trading days, with the held mark. The alternative is to leave EV out of composites once prices pass the workbook date. |

## 8. Risks and notes

- **Held estimates drift from the street** as revisions come in. The as-of dates
  make that visible; Series Health could also warn when estimates are older than,
  say, 30 days (open question).
- **Composites mix dates by design:** P/x on today's close, EV on the workbook
  date. The held mark says so. After 63 trading days the EV leg drops out, as today
  (D6).
- **Revision momentum shrinks toward zero** the longer estimates are held
  (`/api/batch-revision-momentum`). It isn't a valuation and isn't in this plan.
  The chip on Ranking makes it visible.
- **Bloomberg `Market cap ($m)` is carried flat** on new days today. It isn't an
  earnings multiple and isn't in this plan. It's noted because it's the one
  share-count-based series that is silently wrong rather than empty. A one-line
  fix would leave it empty on new days, like EV.
- **The Global Universe's numbers age** until a new screen export is loaded. The
  FactSet export in the repo is from 2026-06-16, the Bloomberg one from 2026-10-06.
  The heading shows the date; refreshing it is a data task (`docs/universe-sync-plan.md`
  step F).
- **Load:** nothing new. The extension already rewrites every ticker file once a
  night.

## 9. Phase 0 results

(empty until P0 runs)
