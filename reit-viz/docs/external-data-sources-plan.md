# External data sources: inventory & health plan

Goal: list every piece of data that reaches the app from somewhere other than
the uploaded Excel workbooks (REITS.xlsm / Bloomberg / fundamentals /
cap-rate uploads), show where each is used, and verify that each source is
working, current and correct. A source that's down fails silently: the app
falls back to a stale cache or an empty chart, so each check below confirms
the data itself is current, not just that the endpoint returns 200.

## Inventory (from a code sweep of server/, client/src, scripts/)

Only the **server** calls outside services. The client reaches them through
`/api/*` routes and server-written statics.

| # | Source | Server code | Routes / jobs | Used by (pages / libs) |
|---|---|---|---|---|
| 1 | **FRED** public CSV (`fred.stlouisfed.org/graph/fredgraph.csv`) | routes.ts `fetchFredCSV` / `getMacroSeries` (cache in data/macro), refresh job every 3h | `/api/macro/catalog`, `/api/macro/series`, `/api/macro/refresh`, `/api/macro/status`, `/data/macro/*.json` | lib/macroStatic → Macro, Macro Regime, Macro Sensitivity, Rates Forward, Dividend Spread (Treasury), Correlation (macro legs), Charts macro overlays (Sidebar), Evaluator macro features (signalUtils) |
| 2 | **FRED** (yield-corr build) | yieldCorr.ts (DGS2/5/10, DFII10, T10YIE) | daily in-process build → `/api/yc/*` | Yield Correlation page (pages/yieldcorr/*) |
| 3 | **FMP** stable earnings calendar | routes.ts `/api/earnings-calendar` (cache data/earnings-calendar.json) | `/api/earnings-calendar` | Earnings Calendar page, earnings chips (lib/earningsNow → Correlation, Global Universe Explorer, Universal Screener), App |
| 4 | **FMP** intraday (+ Yahoo fallback) | intradayPrices.ts (store per ticker/interval) | `/api/intraday/:ticker` | Charts 1H frequency (ChartArea), chartFrequency, MA Slope, MTF Setups |
| 5 | **FMP** v3 historical prices (+ Yahoo fallback) | yieldCorr.ts | daily yield-corr build | Yield Correlation |
| 6 | **Yahoo** daily chart (`query1 …/v8/finance/chart`) | yahooPrices.ts `fetchYahooPrices` (7-day file cache) | `/api/yahoo-prices/:ticker` | Off-universe symbols everywhere (lib/yahooFallback in dataService/tickerData), pair legs (lib/yahooPairsRatio → ~19 optimizer/screener pages), Charts Yahoo search box, Distributions, Event Lab, Similar Setups, TVA, Signal Engine, Liquidity Capacity |
| 7 | **Yahoo** search (`v1/finance/search`) | routes.ts | `/api/yahoo-search` | Charts sidebar "Search Yahoo ticker" |
| 8 | **Yahoo** live quotes (chart endpoint) | routes.ts | `/api/quotes/live` | Event Lab σ family (live move) |
| 9 | **Yahoo** prices for ADV + FX (`XXXUSD=X`) | adv.ts, advNightly.ts (nightly for ~9.4k global names) | `/api/liquidity/adv`, `/api/liquidity/adv-bulk`, `/api/liquidity/adv-nightly` | Liquidity Capacity, workbook ADV (lib/workbookAdv) |
| 10 | **Yahoo** name lookup (`query2`) | scripts/parse-workbook.py (upload time) | workbook upload | ticker names for symbols the workbook doesn't name |
| 11 | **Code-shipped calendars** | server/macro-events.json (official BLS/Fed/BEA dates) | `/api/events` `__macro__` | Charts macro event markers, Event Lab calendar studies |
| 12 | **Static reference file** | client/public/data/global-universe.json (built from scripts/GLOBAL-UNIVERSE.xlsx) | `/api/global-universe` + static | Global universe explorer, geo filters, auto-baskets, ADV nightly symbol list |

(#12 is built from a spreadsheet, but it's a separate reference file rather than one of your uploads, so it's checked here too.)

## Checks per source

For each source:
1. **Reachable from prod:** the server's own fetch path works (FMP key present, FRED/Yahoo not blocked).
2. **Current:** the data's last date matches what the source should have now, allowing for publication lag (daily series ≤ 1 trading day; monthly/quarterly by release schedule).
3. **Correct:** values match the source for a sample (e.g. DGS10 last value vs FRED, a Yahoo close vs the workbook close for a universe ticker, an earnings date vs FMP).
4. **Fails safely:** what the user sees when the source is down (silent stale cache? empty chart? error?). Note anything that would hide a problem.
5. **Wired correctly in the UI:** the consuming page loads with real values and no errors (prod, store writes blocked).

Specific checks:
- **FRED macro (118 series):** every series' last observation vs its cadence; the 3 retired IDs now mapped (switch-over pending on the 24h cache); refresh job running (`/api/macro/status`); computed spreads (10Y-2Y etc.) current.
- **Yield-corr build:** `/api/yc/health` and `/api/yc/data-freshness`; whether FMP v3 still answers or the build silently falls back to Yahoo.
- **Earnings calendar:** upcoming dates for universe names; cache age; sample vs FMP.
- **Intraday:** a 1H fetch for a universe ticker reaches the last session; FMP vs Yahoo path actually used.
- **Yahoo daily:** an off-universe symbol (SPY, AAPL, ^TNX) returns data through the last session; a universe ticker's Yahoo close vs the workbook close.
- **Yahoo search / live quotes:** return results; quote timestamp is today's session.
- **ADV / FX:** nightly job ran recently (asOf = last session); FX rates current; Liquidity page renders.
- **Name lookup:** query2 endpoint still answers (an upload with an unnamed symbol would otherwise get its bare ticker).
- **Macro events:** served through today; next releases scheduled (Series Health flags GDP).
- **Global universe file:** build date and row count; ADV nightly uses it.

## Output

A findings table per source (working / current / correct / failure mode),
fixes for anything broken or stale (asking before deploying), and additions
to Series Health so outside-source failures stop being silent.

## Findings — 2026-10-05 (prod)

| # | Source | Working | Current | Correct | Issue → fix |
|---|---|---|---|---|---|
| 1 | FRED macro (118 → 122 series) | yes | 115/118 (17 more flagged by age are normal publication lag) | DGS10 5.24, VIX 16.39, 10Y-2Y 46bp = FRED | LA/Boston payroll + Boston unemployment IDs retired (2014/2024) → mapped to current MSA series (6def388; switch-over on the 24h cache). **FEDFUNDS, GDPNOW, BAMLH0A0HYM2 (HY OAS), BAMLC0A0CM (IG OAS) requested by Macro Regime + Evaluator but missing from the catalog → always empty** → added. |
| 2 | FRED (yield-corr) | yes | through 10/02, nightly 23:30 UTC | — | — |
| 3 | FMP earnings calendar | yes | 121 upcoming (PLD 10/15 …) | — | stores estimates only (by design) |
| 4 | FMP intraday | yes (provider fmp) | through Fri last hour | — | — |
| 5 | FMP v3 (yield-corr prices) | unknown — fallback to Yahoo is silent | data current | — | build now records FMP vs Yahoo counts (health + panel) |
| 6 | Yahoo daily | yes | through 10/02 | UDR 33.27 = workbook | — |
| 7 | Yahoo search | yes | — | "realty income" → O | — |
| 8 | Yahoo live quotes | yes | last session | — | — |
| 9 | Yahoo ADV + FX (nightly) | yes, 9,056/9,400 | 8,975 current | — | **81 names that stopped trading (last bar Jul 2025–Sep 2026) still shown as current liquidity, falling back to the July snapshot** → flagged stale server-side, Liquidity page shows no ADV for them |
| 10 | Yahoo name lookup (upload) | yes | — | — | — |
| 11 | Macro event calendar | fixed in 6def388 | through today | official BLS/Fed/BEA | GDP schedule runs out 10/29 (BEA hasn't published the next date) |
| 12 | Global universe file | static | built 2026-07-01 | — | reference list; refresh when membership changes |

Silent-failure guard: Series Health (Data Management) now has an
"Outside data sources" section backed by `GET /api/source-health` (FRED
series overdue for their cadence, yield-curve build + provider split,
nightly ADV run + stale names, earnings cache age).
