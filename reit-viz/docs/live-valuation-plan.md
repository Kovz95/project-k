
# Price ÷ earnings multiples on the latest close — plan

**Date:** 2026-12-08 · **Status:** decisions D1–D6 taken as recommended (user, 2026-12-08); P0 done 2026-12-09 (§9); P1 deployed and verified on prod 2026-12-09 (§10); P2 deployed and verified on prod 2026-12-09 (§11); P3 deployed and verified on prod 2026-12-09 (§12); P4 deployed and verified on prod 2026-12-09 (§13); P5, the last phase, deployed and verified on prod 2026-12-09 (§14). No name has rolled on prod yet: the first Q4 report is PLD, 2027-01-20 · **Depends on:** the price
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

Decision D5. Roll the held estimates at each name's Q4 report date. **Built as §14 says, which
differs from this section on FY2 and FY0.**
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
- Round tail values to 10 significant figures, not 6 decimals (P0: up to 5e-4
  relative error on small yields; carried estimates like −0.0518513 → −0.051851).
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

All six were taken as recommended on 2026-12-08 (user: "go ahead with the
recommended decisions").

| # | Question | Decision |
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

Measured on prod on 2026-12-09 at 01:08 UTC, read-only.
- Two GET-only probes ran through `verify-prod.yml` on a throwaway branch,
  since deleted: runs 48202219091 and 48202555491.
- `/api/kv` and `/api/workspaces` were the same before and after both.

**Prod's state.**
- Mode FactSet, 72 names, from workbook `D_D_D_D_D_REITS.xlsm`: uploaded
  2026-11-30, data to 2026-11-27.
- Prices are extended to 2026-12-08 for all 72 names.
- Skipped: none. Auto-excluded: none. Overlay rows: none.
- `tickers.json` lists 717 series names. About 164 come from the market workbook;
  553 are uploaded company fundamentals (`DLR · …`, `WY · …`, ADC, EQIX, RYN).
- No series name looks price-based without matching a rule.

**Price ÷ earnings: already right on every extended day.**
- There are 831 series: P/E, P/FFO and P/AFFO for LTM, FY0, FY1 and FY2, plus
  P / EPRA Earnings FY1/FY2 on one name.
- 817 of them reach 2026-12-08 at exactly v₀ × Pₜ / P₀, with error under 1e-5 and
  no mismatches.
- On workbook days every stored multiple equals close ÷ the stored estimate (none
  more than 0.5 % off). So v₀ × Pₜ / P₀ and "today's close ÷ the held estimate" are
  the same number.
- **14 series end early because the workbook stopped them,** not the extension,
  so there's no estimate to hold. The as-of display shows their end date (§4.4,
  "older denominator").
  - ARE, MPT, RHP, SUI and WELL P/AFFO LTM and FY0 (2012–2024);
  - DOC P/AFFO LTM (2026-03-30);
  - HR P/E LTM (2026-09-29: EPS LTM went negative, then empty);
  - EQIX P / EPRA Earnings FY1/FY2 (2009).
- **Estimates stay flat on extended days.** The two apparent changes (COLD and HR
  EPS FY2) are the extension's 6-decimal rounding (−0.0518513 → −0.051851).

**Other P/x and yields** (unchanged by this plan).
- No rule mismatches on the other P/x.
- 59 series end early inside the workbook:
  - P/TBV ends 2009-12-31 for 51 names;
  - BNL and VNO P / NAV end in 2020;
  - PLD and CDP P/B FY2;
  - BXP and HR P/FCF LTM end 2026-09-29.
- Yields drift from the rule by up to 5e-4 relative. That's the 6-decimal
  rounding on small fractions (WY FCF/P), not the rule.

**PEG ratio** (72 names) is empty after 2026-11-27, as expected.
- Its definition is exactly P/E FY2 ÷ (FY2 EPS Growth × 100): median ratio
  1.0000 on the last workbook day.
- On days EPS FY1 doesn't change, it moves in step with price (median 99 % of days;
  the rest are FY2 revisions).
- With the estimates held, PEG ∝ price exactly, which confirms D4.

**EV series** all end 2026-11-27 (a few end earlier in the workbook) and stay held,
as scoped.

**P / EPRA NTA** isn't in the current workbook (no EPRA NTA names among the 72).
P1 keeps today's rule. The P5 check flags the series if it comes back, so its
units can be read then.

**FY roll (G4).**
- Roll months detected heuristically from FY1/FY2 (last 4 rolls per name):
  Feb 134, Jan 30, Nov 12, May 11, Aug 11, Mar 8, the rest ≤ 5.
- Next report dates from FMP: 6 in Jan 2027, 64 in Feb, 2 in Mar. Every name has
  its Q4 print within 90 days.
- After its print, a name runs on its pre-roll FY1 until the next upload. D5
  covers that window.

**What this changes in the plan:**
- **G1 / P2 (skipped names):** none are skipped today. P2 stays, as cover for a
  Yahoo outage or a symbol stub like EQR's in November. It's the lowest-priority
  phase.
- **P1 gains one item:** the tail is rounded to 10 significant figures instead of
  6 decimals, so small yields and estimates keep their precision.
- **D4 is confirmed.**
- **No `P / EPRA NTA` change** for now.

## 10. Phase 1 results

Built 2026-12-09 in commit `0cbb0044`. Deployed 2026-12-09 at 01:39 UTC (deploy run 48206117797).

**What changed.**
- `shared/valuationRules.ts` is now the one rule list. `classifyPriceSeries` sorts
  every series into a kind: `ohlc`, `price-earnings`, `price-other`, `yield`,
  `price-stat`, `held-ev`, `volume` or `carry`. Its users:
  - the price extension, through `server/priceTail.ts` `tailFor`, a pure function;
  - the overlay's rescale (`rescaleWithClose`);
  - the client's vendor-lag fill (`priceEarningsEstimate`, which
    `parseMultipleMetric` now re-exports);
  - Series Health's guard.
- Among stored series, only `PEG ratio` changes behaviour: it moves with price
  (D4). Three derived-on-read names also change kind, but derived names are never
  stored, so the extension doesn't touch them.
- New-day values are stored at 10 significant figures. Carried estimates are
  copied exactly.
- `RULES` is now `anchor-v2+overlay-v1+valuation-v1`, so the first run after the
  deploy rebuilds every tail.
- The screen alerts (nightly and post-upload) and vsModels wait for
  `priceExtensionSettled()`. That means the nightly pass over both modes, any run
  in flight, and the re-run due after a write. They give up after 20 minutes.
- The prewarm keeps up to 6 single-metric valuation scans (price multiples and
  yields) apart from the 20 price scans. It replays them after data writes, not at
  server start.
- Series Health: a "Price-based names with no update rule" line, which counts as
  an issue.
- Tests:
  - `scripts/test-valuation-rules.ts`: 818 known names pinned to their kind in
    `scripts/fixtures/valuation-metric-names.json`, the rule math, and a replay.
  - `test-price-overlay.ts` now uses the real rescale.
  - All three price tests run in `deploy-stack.yml`.

**Checked on prod data** (read-only probe run 48205535388; the throwaway branch is
deleted; `/api/kv` and `/api/workspaces` were unchanged):
- **Replay:** for each of the 72 names, the workbook was ended 20 days early and the
  new code predicted the multiples for those 20 days.
  - Every P/E, P/FFO, P/AFFO and PEG value on a day its estimates hadn't changed
    matched the stored value within 1e-4.
  - That's 8,976 values.
- **Old vs new code** on 10 names' full records:
  - 5,672 new-day values identical;
  - 1,098 differ only by rounding;
  - 50 PEG values now filled;
  - no other differences.

**Verified on prod after the deploy:** 15/15 checks passed (read-only run
48207530615; the throwaway branch is deleted).
- The tail was rebuilt at 01:43 UTC: 72 names extended 11-30 → 12-08, none skipped.
- 6,945 new-day price multiples equal the last workbook value × the close ratio
  (max relative error 7.6e-10). Yields are within 6.7e-10; before, they were off by
  up to 5e-4.
- `PEG ratio` is filled on every new day each name has a close (72/72).
- EV stays empty on the new days, and estimates are carried exactly.
- Series Health shows an empty unclassified list. The prewarm re-warmed after the
  rebuild (20/20).
- `#/valuation` and `#/heatmap` render with no page errors and no failed reads.
- The stores are unchanged.
- Still to see: the nightly alerts log line "waited Ns for the price extension"
  (22:45 UTC, `server-p8-viz.yml` inspect).

**Finding for P2: a missing latest bar.**
- At 01:43 UTC, 18 names had no 12-08 bar: AHR, AMH, APLE, BNL, BRX, COLD, CTRE,
  EPRT, GLPI, HR, INVH, IRT, LINE, OUT, PECO, PK, REXR, VICI.
- So their multiples stop at 12-07 until a later run.
- The cause: Yahoo serves the day's bar with a volume but no close, hours after the
  close. `yahooPrices.ts` skips a bar with no close.
- The forced 06:30 UTC run catches up once Yahoo fills it. This predates P1.
- P2 should also fill a name's missing latest bar from the alert price database,
  not only names that are skipped outright.

## 11. Phase 2 results

Built 2026-12-09 in commits `1630f371` and `576e92ff`. Deployed 2026-12-09 at 17:31 UTC (deploy run 48361913987).

**What changed.**
- `server/priceSources.ts` (pure) picks each name's new bars, already at the
  workbook's scale. `anchorK` moved here from `priceExtension.ts`.
  - Yahoo first. The alert price database adds the days Yahoo lacks, or supplies
    every bar when Yahoo fails or its ratio isn't steady.
  - Beside Yahoo's bars, an alert bar is used only if it has volume and the two
    sources agree within 2 % on the nearest earlier shared day.
  - Drift: a 20-day ratio spread of 1.5–5 % is accepted when every step is at most
    0.3 % and the newest 5 days agree within 0.5 %.
- `server/alertPriceBars.ts` reads the bars over gRPC (three tries, 15 s apart).
  Symbols come from `alertSymbolCandidates`, the same rule Breadth uses. If the
  read fails, the run goes on with Yahoo alone and the state says so.
  `PRICE_EXTENSION_ALERT_DB=0` turns it off.
- `fillStoppedDays` (`server/priceTail.ts`): closes that stop 1–63 trading days
  before the workbook's end are filled inside the workbook range. The cells are
  recorded in the overlay file, so the strip puts them back.
- Auto-hiding a delisted name works as before. It now waits when the alert
  database couldn't be read.
- `price-extension.json` gains `sources`, `filled`, `drift`, `skippedAsOf` and
  `alertDb`. `RULES` gains `+sources-v1`, so the first run after the deploy rebuilds.
- Series Health has a "Daily price update" section: sources, filled and drifting
  names, and the names not updated with "valuation as of D" and the reason. Names not
  updated count as an issue. The stale-data banner counts them
  (`/api/data/status` `pricesSkippedNames`).
- Tests: `test-price-anchor.ts` (drift, source choice, fill) and the new
  `test-price-extension-run.ts`, which drives the whole run (extend, nothing new,
  alert database away, strip) on a temp folder with a fake price service. Both run in
  `deploy-stack.yml`.

**Checked on prod data** (read-only run 48360212752; the throwaway branch is deleted;
the stores were unchanged), FactSet mode, 72 names:
- 71 names anchor on the alert database alone. UDR has no listing there (retired on
  purpose), so Yahoo is its only source.
- 497 new-day closes from the alert database match prod's Yahoo-based closes
  (max difference 0.000 %).
- With the last 10 workbook days removed and filled from the alert database: 710
  closes within 0.19 % of the workbook (99th percentile 0.022 %), and 132 P/FFO FY2
  values within 0.001 % where the estimate didn't change.
- The 06:30 UTC run had already filled the 18 names' missing 12-08 bars (§10), so
  the alert database would add no days today.

**Verified on prod after the deploy:** 19/19 checks passed (read-only run 48362838395;
the stores were unchanged):
- All 72 names are updated, each with its source recorded (Yahoo for all 72). The alert
  database answered for 71.
- 8,232 new-day multiples equal last workbook value × close ratio (max relative error
  7.6e-10). EV is empty and the estimates are carried exactly.
- Series Health shows the "Daily price update" section.

**Found by that check, fixed in P3:** the run after the deploy was at 17:35 UTC, with the
US market open, and stored that moment's price as the 12-09 close. Any run during the
session (a deploy, a restart, a workbook upload) always did this, until the 22:15 UTC run
replaced it.

## 12. Phase 3 results

Built 2026-12-09. Deployed the same day (18:20 UTC, run 48371409675) and checked on prod:
72 of 72 checks passed (end of this section).

- `GET /api/valuation-asof` (`server/valuationAsOf.ts`, cached on the data signature):
  each name's price day and source, the workbook day its estimates are held from, its EV
  day, the skip reason, and any multiple the workbook stops earlier. The rules and the
  wording are pure functions in `shared/valuationAsOf.ts`; `client/src/lib/valuationAsOf.ts`
  reads it (`useValuationAsOf`).
- `client/src/components/ValuationAsOf.tsx`:
  - `ValuationAsOfChip`: "Valuations · price 12-08 · estimates 11-27 (workbook) · 1 name
    older · EV as of 11-27". It appears only when a metric on show is a valuation. It is
    amber when names are older, and its tooltip names them with the reason. A page set to
    a past day (Heatmap, Ranking, Scatter, Basket Metric Inspector) shows no later date.
  - `EvHeldMark`: "held" beside an EV metric, in every `MetricPicker` and on the Heatmap,
    Ranking and Screener headers.
  - `ValuationRowMark`: a clock on a row whose multiple is older than the rest.
- Where the chip is:
  - Charts' toolbar (one for all panes), the P/D subplots, Compare, the Walls and their
    overview (compact);
  - Heatmap, Ranking, Scatter, PCA;
  - Valuation Workbench and its P/D lens, all three Valuation Screener tabs, Re-Rate;
  - Pairs, Pair Rank, Pair Ratios, the Pair and Z-Score optimizers;
  - Basket Performance, the basket inspector, Stock and Universal Screener;
  - Hit Conditions, Signal Engine, HARSI deciles, Find Best MA, Event Study, Analogs,
    Correlation, Data Explorer;
  - every page that uses `MetricChangeControl` or the input-series picker (MA Slope, Macro
    Sensitivity, Metric Regression, Sigma, the MA / ROC / RSI / range optimizers, Scanner …).
- Cell tooltips on Heatmap, Ranking and Screener: "price 12-08 (Yahoo) · estimate held from
  11-27 (workbook)".
- Charts draw a dashed line at the workbook day on panes with a price multiple, labelled
  "estimates held from here" when the pane is at least 110 px tall. Hourly charts and wall
  tiles don't.
- CSVs gain `price_as_of` and `estimate_as_of` as the last columns, only when the table
  holds a valuation: Heatmap, Ranking, Scatter, Re-Rate, Attribution and Bull-Bear
  screeners, Pair Rank, Pair Ratios, Stock Screener (both modes). The Global Universe CSV
  gains `export_date`.
- Universe › Global says which export its price, market cap and P/E FY2 are from
  (2026-06-16, the FactSet workbook's save date; the Bloomberg file falls back to its
  build date). The build scripts write `exportDate` (`--export-date=`, else the workbook's
  save date).
- The stale-data banner says what moves and what stays, and wraps instead of being cut.
- Series Health lists the EV series as held, and measures them to the workbook's last day,
  so they don't turn "stale" 63 days after it.
- **Only finished sessions** (`lastClosedDay`, `server/priceSources.ts`): the price update
  takes a day's bar from 16:20 New York time on. A workbook that already has the latest
  close no longer lists every name as not updated.
- Tests: `test-valuation-asof.ts` (new, in `deploy-stack.yml`); `test-price-anchor.ts` and
  `test-price-extension-run.ts` cover the finished-session rule.

**Checked in a browser** on a made-up 38-name dataset (the built server in a scratch
folder): the chip on each page above that opens on a valuation, or after picking one on
Pairs, Pair Rank, Pair Ratios, MA Slope and MA Crossover; the marker on Charts; both wall
views; the tooltips; Series Health; five CSVs. No page errors.

**Checked on prod's real series before the deploy** (read-only, throwaway branch, stores
unchanged): all 72 names have prices through 12-09, with estimates and EV from 11-27. The run
also showed multiples the workbook stopped for every name that has them: P/TBV for 51 names
in 2009, P / NAV for 2 in 2020. Their chip now reads "last value 2009-12-31" instead of
today's price date, and names without a multiple no longer count towards its chip.

**Checked on prod after the deploy** (run 48372703217, read-only, stores unchanged): rebuilt
to the last finished session (12-08; the 12-09 session was still trading, so its bar was not
stored); 72 names priced to 12-08 with estimates and EV from 11-27; about 60 pages opened
with the right chip and no errors; EV shown as held; the Global Universe named its export.

## 13. Phase 4 results

Built 2026-12-09. Deployed the same day (19:13 UTC, run 48382378981) and checked on prod (end
of this section).

1. **One calendar day for every name.** The server sends each trailing series with the days
   its values are from (`shared/dateRuns.ts`).
   - Heatmap's "N trading days ago" used to count back each name's own values, so a name
     whose data stopped was read on an earlier day than the rest. It now reads one date, and
     the banner names it. The ratio matrix does the same.
   - Ranking's sparklines place points by date, on one span per column.
   - **Fixed on the way:** with a past Date set, Ranking's "%ile vs own history" and its
     z-score used values from after that Date. They now stop at it, so past-date readings
     change.
2. Basket Performance's valuation panel follows the page's as-of day.
3. **Stopped multiples leave comparisons** 63 trading days after their last value (378 for a
   quarterly print): peer groups and medians, signals, Scanner, MA Slope, Sigma, HARSI
   deciles, and, beyond the plan's list, Event Study, Earnings Reaction and Analogs. Before,
   an old value was carried forward for good.
4. Hourly bars: Charts says "daily · as of close 12-08" beside a valuation; Hit Conditions
   says its valuations are daily and used from the next session.
5. **The vendor-lag fill moved to the server** (`fillStoppedMultiples`, `server/priceTail.ts`):
   a P/E, P/FFO or P/AFFO the vendor stopped up to 63 trading days before the closes is
   filled as close ÷ estimate. It is kept with the overlay's cells, so an upload puts the
   workbook back. Every page now reads it; the two client copies, which covered only some
   read paths, are gone. A multiple whose estimate turned negative, or that isn't close ÷
   estimate on its last day, is left alone. Batch reads also compute a multiple a name doesn't
   store, as single reads did.
6. **Open tabs pick up new prices** (`client/src/lib/dataRefresh.ts`). `/api/data/status`
   carries `dataStamp`, which changes when the stored data does. A visible tab reads it every
   5 minutes and when it is shown or focused. When it changed:
   - every cached copy is dropped. Modules register theirs with `onDataCleared`
     (`lib/dataCaches.ts`), which uploads use too;
   - the page on screen refetches: the react-query pages, Charts (panes, zoom and drawings
     stay), Walls, the Workbench, Basket Performance;
   - a message says "Prices updated to the 12-09 close", with a Reload button. Kiosk windows
     refresh without one.

   Nothing reloads by itself. Results of a finished run keep the earlier prices until it is
   run again, though the page's chip already names the new day. The browser's saved copies
   (IndexedDB) carry the stamp, so a page opened after the update no longer reads prices up to
   4 hours old. It also covers the two minutes after an upload, when a tab used to keep the
   workbook without the added days.
7. The compare-only ratio report uses the last workbook's own values: no added days, and the
   workbook's values back on rows the update had changed.

The price update's rules changed (item 5), so the first run after the deploy rebuilds the
added days once.

**Tests:** `test-valuation-pages.ts` (new, in `deploy-stack.yml`); `test-valuation-rules.ts`
and `test-price-extension-run.ts` cover the fill and the compare report. Ten checks in
`test-metric-m5a.ts` and `test-metric-m5a-dualma-momentum.ts` (not in CI) fail with and
without this phase.

**Checked in a browser** on the made-up dataset: a price update landing under open Ranking,
Basket Performance, Heatmap, Workbench, Charts and wall windows reached each of them; tabs
with nothing new refetched no prices; hourly Charts with made-up bars; 36 pages opened without
errors.

**The fill checked on prod's real series before the deploy** (run 48381934182, read-only,
throwaway branch, stores unchanged): 817 of 829 price ÷ earnings series reach the last close,
so it would fill nothing today. The other 12 are left alone: 11 stopped 168 to 3,499 trading
days before the closes, and Healthcare Realty's P/E LTM had negative earnings on its last day.

**Checked on prod after the deploy** (run 48383355856, read-only, stores unchanged): the added
days rebuilt, prices to 12-08 and estimates to 11-27 for all 72 names, nothing to fill, every
page as before, Ranking on a past Date with that date in its chip, and an update landing under an
open Heatmap, Basket Performance and Workbench (simulated in the browser) refetched each of
them. 79 of 80 checks passed; the other expected the Heatmap slider to stop at 12 days back,
but it moves in steps of 5 (it named the right date for 10).

## 14. Phase 5 results

Built 2026-12-09. Deployed the same day (19:57 UTC, run 48391088800). The added days rebuilt at
20:01 and the permanent check passed 30 of 30 (run 48393091049, stores unchanged). Still to see on
prod: a real roll. Run the check again in late January and February 2027.

**The fiscal-year roll.** When a name reports its Q4 after the last workbook, the daily price
update moves its FY1 rows on from that day:
- FY1 takes the series that was called FY2: the estimate, its growth, and the multiples and
  yields on it (`nextYearSeries`, `shared/fyLabels.ts`). Only the rows the vendor rolls at the
  report: FFO, AFFO, EPS, EPRA earnings, sales, EBITDA, operating income, book value, free cash
  flow. Dividends per share, NAV, net interest income, returns and tangible book don't roll
  there in the vendor's history, so they stay.
- **FY2 keeps the year it had, still on the latest price** (the plan said it would go empty).
  The workbook has no FY3, and `P/FFO FY2` is what Ranking, Charts, Scatter, Walls, Basket
  Performance and the Workbench open on. Until the next upload FY1 and FY2 are the same year.
- **FY0 and LTM stay the workbook's** (the plan had FY0 take the old FY1 estimate). They are
  reported numbers, and the vendor moves FY0 at the year's end, not at the report.
- The day (`server/fyRollDay.ts`): the report's own day when it is before the open, the next
  trading day otherwise. The report must have its results in (`earnings-last.json`, refreshed
  every 6 hours) and fall within 40 days of the name's usual roll date, read from its own history.
  A report the workbook covers is left to the vendor. A name with no usual date isn't rolled.
- The next upload puts everything back first, as with every added day.

**Measured on prod's history** (72 names, 606 Q4 reports from 2018 to 2026; each replayed as if the
workbook had stopped 10 trading days before):

| Five days after the report, distance from the vendor's number (median) | Rolled | Not rolled |
|---|---|---|
| P/FFO (FY1) | 0.9 % | 5.2 % |
| P/AFFO (FY1) | 1.6 % | 5.5 % |
| P/E (FY1) | 6.8 % | 19.0 % |

603 of the 606 rolled, and one of the 1,929 other quarters' reports did (INVH, March 2018). Where the
vendor's own roll could be dated (530), it was the same day for 427 and within a day for 69 more.
Nothing would roll today. The next reports are PLD on 2027-01-20, then the rest to early March.

**What reads it as a roll, not a revision:** the roll adjustment in Attribution, Ranking's
estimate revisions, Metric Regression and Bull/Bear (`sameYearFrom`, `shared/fyRoll.ts`). The
next-twelve-month multiples (growth-adjusted metrics, Bull/Bear) no longer step back a year
after a report, and their growth stays the last known instead of turning zero.

**What the user sees:** the chip adds "FY1 = FY2 for 3 names", and its tooltip names them with the
day. The tooltips on FY1 and FY2 cells say which year they are on. Series Health lists the names.

**The permanent check:** `scripts/valuation-freshness-check.mjs`, run as `verify-prod.yml
what=valuation` (action `server` skips the browser). It recomputes every price ÷ earnings series
of every name on each added day, checks that estimates are held and EV isn't moved, checks the
roll and the as-of endpoint, then opens about 60 pages. Read-only. First run, on prod before this
deploy (run 48389241798): 30 of 30; 889 of 903 series on the 12-08 close, the other 14 stopped
inside the workbook.

**Tests:** `test-fy-roll.ts` (new, in `deploy-stack.yml`) and `test-price-extension-run.ts` (a name
that reports after its workbook: rolled, rebuilt once, put back exactly). On the made-up dataset,
with three rolled names, the check's data part passed 8 of 8 and caught five faults planted in the
data. With the browser it passed 30 of 31: "no failed /api reads" can't pass there, since the test
server has no outside connections and holds only 38 names (on prod that check passed).
