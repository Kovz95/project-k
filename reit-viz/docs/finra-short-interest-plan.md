# FINRA short interest feed — plan

Status: BUILT 2026-11-18 with the recommended answers to §7 (separate series +
Source switch; % of shares outstanding; workbook names only, US listings —
`-GB` style tickers are skipped; days to cover under the FINRA source only).

Build notes:
- `server/finraShortInterest.ts` (store, refresh, `buildFinraSeries`, projection,
  hooks); `/api/finra-si`, `/api/finra-si/refresh {force, project}`; `finraShortInterest`
  in `/api/source-health` + a Series Health row.
- Tab: `si-source-workbook|finra` switch; FINRA-only `dtc` / `sharesShort` columns.
  The engine, backtest modal (`metric` prop), Charts hand-off, CSV, page / workspace
  state and the alert spec (`source`, missing = workbook) all carry the source.
- Verified locally on a copy of the 5001 data (HEAD vs working tree on the same data):
  - `verify-si-parity.mjs`: Workbook source identical to HEAD (99 engine rows, Overview + Top Movers text).
  - `scripts/test-finra-si.ts`: 21 checks.
  - O hand-checked: shares, DTC, % and Δ exact.
  - Survives a price-extension run (re-stamped to 2026-11-12) and a simulated
    Replace + remove-date (keys and catalog restored 15 s after the write).
  - `verify-finra-si.mjs`: all checks, including FINRA and workbook alerts.
- Locally only names with cached FMP caps get the % series (no FMP key here);
  prod has the caps cache warm for the active mode.

## 1. Why

Short interest today comes only from the workbook: one series, `Short Interest%`
(Bloomberg `SI_PERCENT_EQUITY_FLOAT` / FactSet "short interest", workbook col 70).
It only changes when a new workbook is uploaded; between uploads the price
extension holds it flat at the last workbook value. There is no days-to-cover,
no share count, and no update between uploads. FMP has no short-interest
endpoint (checked 2026-11-18).

FINRA publishes consolidated short interest for every US-listed stock twice a
month, free, through a public API that needs no key.

## 2. What FINRA gives (probed 2026-11-18)

- Endpoint: `POST https://api.finra.org/data/group/otcMarket/name/consolidatedShortInterest`, no auth.
- Per symbol per settlement date: `currentShortPositionQuantity` (shares short),
  `previousShortPositionQuantity`, `averageDailyVolumeQuantity`,
  `daysToCoverQuantity`, `changePercent`, `revisionFlag`, `settlementDate`.
- History starts at settlement 2017-12-29 (213 reports for O through 2026-10-30).
- One request covers the whole universe:
  `domainFilters:[{fieldName:"symbolCode",values:[…]}]` + `dateRangeFilters` on
  `settlementDate`. 5 names × full history = 1,061 rows in one 200 response.
  Max 5,000 rows per page; the `record-total` header drives paging. An empty
  result is HTTP 204.
- Sorting needs an EQUAL filter on `settlementDate`. We don't sort; we sort locally.
- Share classes have no separator (`BRKB`), so the FINRA symbol = ticker with non-alphanumerics removed.
- Publication lag: the 2026-10-30 settlement was the latest on 2026-11-18. The
  2026-11-14 settlement was not yet out. FINRA publishes about 7–9 business
  days after settlement.

## 3. The rule that matters: lose nothing

The user's requirement: **none of the Short Interest tab's functionality or
analysis may be lost.** So the feed is **additive**:

- `Short Interest%` (workbook) is not touched. Every consumer keeps reading it
  exactly as today. That covers the tab, the SI Δ metrics, the SI backtest, the
  nightly short-interest alert, Heatmap, Ranking, Scatter, Z-Score, PCA, Pair
  Rank, Screener, Evaluator, Dashboard and rerate pickers.
- FINRA arrives as **new, separately named series**. Nothing gets spliced into
  the workbook series: vendors never mix (the same rule as the data modes), and
  FINRA's denominator differs from Bloomberg's float.
- The tab gets a **Source** switch (`Workbook` | `FINRA`), defaulting to
  `Workbook`. With the default, the page computes exactly what it does today.
  Phase F4 checks this by snapshot comparison.

### Tab feature inventory (each must work under BOTH sources)

| Feature | Where | FINRA behaviour |
|---|---|---|
| Overview table: SI %, SI vs own 3Y (%ile, midrank), SI z (3Y), SI vs sub-industry (self-excluded median), SI trend sparkline (1Y), SI chg last report / 1M / 3M / 6M (report-counted) | `lib/shortInterestEngine.ts` (`fetchSiMetrics`, `fetchSiHistory`, `buildSiRows`) | same math on the FINRA series; the engine takes a `source` argument that picks the metric names |
| Top Movers view | `pages/ShortInterest.tsx` | unchanged; reads the rows |
| Summary stats (avg SI, count > 5%, rising / falling) | page | unchanged |
| Column filters (`persistKey: "short-interest"`), sort, search, manual tickers | page + `SI_COLUMNS` | filter keys unchanged. New DTC columns get new keys, so saved filters still load |
| Universe / basket scope / classification / geo filters | page | unchanged |
| CSV export | page | adds a Source column and the DTC columns. Existing columns keep their order |
| Row click → Charts (price + SI pane with median/p10/p90 bands) | `sendRerateToCharts(ticker, SI_METRIC, …)` | passes the source's metric |
| SI verdict backtest modal (flask) | `SIBacktestModal` → `getMetricSeries(ticker, "Short Interest%")` | takes the metric as a prop |
| Alert Me + nightly alert | `server/alerts/adapters.ts` `shortInterest` adapter → shared engine | the spec carries `source`. **Missing = workbook**, so existing alerts behave identically |
| Page state / workspaces / presets / `useAlertApply("page:short-interest")` | page | `source` added to saved state; old saves without it restore as Workbook |
| Column hints (`lib/ratingsSiColumns.ts` SI_DEFS) | catalog | wording names the source; new DTC / shares-short defs |

## 4. New series (per ticker, both data modes)

Written into each mode's ticker files, so every picker, Charts, Heatmap,
Ranking, screener and alert sees them like any other metric:

| Series | Value | Units rule it hits |
|---|---|---|
| `Short Interest% (FINRA)` | shares short ÷ shares outstanding × 100 | contains `Interest%` → stored in points everywhere (client `isPercentStoredMetric`, shared `percentStorageByName`) |
| `Days to Cover (FINRA)` | FINRA's `daysToCoverQuantity` | 2 decimals |
| `Shares Short (FINRA)` | `currentShortPositionQuantity` | name contains "shares" → 0 decimals |
| `SI Δ Last Report (FINRA)`, `SI Δ 1M (FINRA)`, `SI Δ 3M (FINRA)`, `SI Δ 6M (FINRA)` | change in `Short Interest% (FINRA)` vs 1 / 2 / 6 / 12 reports back, computed exactly from the report list at projection time | `^SI Δ ` → points on the shared side. The client `isPercentStoredMetric` needs one added rule (`/^SI Δ .*\(FINRA\)$/`) because it keys on `SI_DELTA_METRICS` |

Category: `metricCategories.ts` "Ratings & Sentiment" already matches
`short interest|^si `. Add `days to cover|shares short` to the regex.

**Denominator.** FINRA gives shares short, not a percent. The planned
denominator is shares outstanding on the settlement date = FMP market cap (the
existing `data/market-caps` cache, read cache-only through a new
`readCachedCaps()` export; never a new FMP call) ÷ that day's close. For REITs
free float ≈ outstanding (O: 99.8 %), but this is **% of shares outstanding**,
not Bloomberg's % of float, so the two will differ for names with large insider
holdings. The hint text says so. When no cap history is available (e.g. local
dev without the FMP key), `Short Interest% (FINRA)` and its Δs are omitted;
shares short and DTC still project.

**Dating (no look-ahead).** Each report is stamped on the first axis date on or
after **settlement + 9 business days** (conservative publication date), not on
the settlement date. It is held step-wise until the next report, and goes blank
45 trading days after the last report, so a name FINRA stopped covering reads as
stale instead of holding forever. Reports that land on the same axis day: the
later settlement wins.

**Revisions.** Every refresh re-pulls the last 60 days and overwrites those
reports.

## 5. Server design

New `server/finraShortInterest.ts`, modelled on `marketCaps.ts` +
`fundamentals/project.ts`:

- **Store** (shared across modes, like the fundamentals store):
  `data/finra-short-interest.json` = `{ fetchedAt, latestSettlement, lastError, backfilled: {ticker: iso}, rows: {ticker: [[settlement, shortShares, adv, dtc], …]} }`.
  About 180 names × 213 reports ≈ well under 1 MB.
- **Universe** = union of every mode's `tickers.json`.
- **Refresh**:
  - Backfill names without data, from 2017-01-01, in chunks of 100 symbols.
  - Tail of 60 days for everyone.
  - Atomic write, only when changed.
  - Failure handling is the same as the FMP callers: a failure never overwrites
    or shrinks a good store, the error is recorded, and there is a 1-hour backoff.
  - Names FINRA doesn't know (e.g. non-US listings) are marked backfilled-empty
    and re-probed weekly.
- **Schedule**: boot + 4 min (after the price extension's boot run), then
  every 12 h. Runs in production or with `FINRA_SI=1`.
- **Projection** `projectFinraSI(dataDir)`:
  - Strips the keys it wrote last time (manifest
    `data/modes/<mode>/finra-si-projection.json`), then writes the series onto
    the mode's current axis.
  - Updates `tickers.json` `metrics[]` (adds names, retires old ones).
  - Runs for both modes.
- **When projection runs** (it must survive uploads and the price extension's strip/re-extend):
  1. after a refresh that changed the store;
  2. after any other data write. This is an `onDataWritten` listener,
     debounced 15 s, skipping its own label and `price-extension*` labels. It
     writes with `beginDataWrite("finra-si:project", { skipHooks: true })` so it
     does not strip the extension;
  3. inside the price extension's `afterExtend` (next to the fundamentals
     re-projection), when the manifest is older than `appliedAt`. That
     re-stamps reports onto the extended axis;
  4. on boot, when the manifest is missing or older than the store.
  - `priceExtension.ts`'s rerun listener also skips `finra-si*` labels, so a
    projection does not trigger a needless extension rerun.
  - After writing: invalidate `datesCache` / `scanCache` / `catalogCache`.
- **Endpoints**:
  - `GET /api/finra-si` (status: latest settlement, names covered, last run, error).
  - `POST /api/finra-si/refresh` (manual).
  - Both are added to `/api/source-health`, so the Series Health panel's
    "Outside data sources" section shows FINRA.

## 6. Phases

- **F0 — fetch + store.** `finraShortInterest.ts` fetch/refresh/store, status
  endpoints, source-health entry. Done when the store holds 213 reports for O
  that match the API.
- **F1 — projection + metric plumbing.**
  - Projection plus the four hooks above.
  - Units/category rules: client `dataService` (`isPercentStoredMetric`),
    `shared/metricChange.ts` (already covered), server `metricDisplayMult`, and
    `metricCategories.ts`.
  - `seriesAudit` freshness: semi-monthly step series under the normal 63-bar rule.
  - Done when the new series plot on Charts for O and appear in every metric
    picker, in both modes.
- **F2 — Short Interest tab source switch.**
  - `shortInterestEngine` takes `source: "workbook" | "finra"` (default
    workbook), which maps to the metric names.
  - Page Source switch, saved in page state.
  - FINRA-only columns: Days to Cover, Shares Short. They show as "–" under Workbook.
  - Hand-off, backtest modal, CSV and alert spec all carry the source.
  - Hints updated.
- **F3 — docs + memory.** This plan marked shipped; memory updated.
- **F4 — verify** (before and after deploy):
  1. **Parity snapshot.** Before F2, capture the Workbook-source rows (every
     column), Top Movers, summary stats, CSV text and alert adapter output on
     the 5001 data copy. After F2, the Workbook source must match byte for byte.
  2. **Engine tests.** Synthetic reports check stamping (publication lag, no
     look-ahead), the 45-bar staleness cap, revision overwrite, Δ report counting
     and the % denominator.
  3. **Spot-check.** 5 names vs the FINRA API (shares, DTC, % = shares ÷
     (cap ÷ close)).
  4. **Survival.** Run a merge upload, then a price extension run. The FINRA
     keys must still be present and must extend through the latest axis date.
  5. **Browser suite.** New `verify-finra-si.mjs` checks the source switch,
     every column filled, Movers, CSV, row → Charts, backtest modal, and an alert
     created under each source.
  6. **Prod.** Deploy, then repeat 3–5 on prod (standing rule: verify prod after
     every push).

## 7. Open questions for the user

1. **Separate series + Source switch (recommended)** vs replacing the workbook's
   SI with FINRA. Replacing would change every page's numbers and mix vendors.
2. **Denominator**: % of shares outstanding (FMP cap ÷ close, recommended),
   vs current float from FMP `shares-float` applied to all history (wrong for
   names whose share count changed), vs showing only shares short + DTC.
3. **Universe**: workbook names only (recommended), or also the Global Universe
   (~9.4k names, still only a handful of FINRA requests per refresh, but much
   bigger ticker-file writes).
4. Should FINRA also show by default anywhere outside the tab, e.g. a Days to
   Cover column added to the Short Interest table under the Workbook source
   too? (The plan keeps it FINRA-source only.)
