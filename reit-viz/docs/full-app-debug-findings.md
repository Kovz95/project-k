# Full-app debug — findings log

Plan: `docs/full-app-debug-plan.md`. Severity: **S1** wrong number / crash / data loss ·
**S2** broken control, misleading label, slow · **S3** cosmetic / polish.

## Phase 0 — baseline crawl (2026-10-07, prod, `verify-full-crawl.mjs`)

71 routes (73 in App.tsx minus 2 parameterised wall routes; `/walls` covers them).

| Check | Result |
|---|---|
| Page errors (uncaught exceptions) | **0** on every page |
| Console errors / warnings | **0** |
| Failed requests | 0 (except the store writes the harness blocks on purpose) |
| `/api` answered with HTML | 0 |
| `NaN` / `undefined` / `null` / `Infinity` / `[object Object]` / `Invalid Date` on screen | **0** |
| `-0.00` on screen | 4 pages (F-3) |
| Clipped page roots | 0 |
| Client stall reports during the crawl | 0 |
| Load (warm, settled) | 65 pages < 3 s; Ranking 26 s, Pair Ratios 26 s, Scatter 9.5 s, Event Lab 8.8 s, Valuation 7 s, Sigma 6.5 s |

Harness fixes during the run: settle ignores other hosts (Google Fonts woff2 stay pending in
headless Chrome and held Charts / Universe / Scatter "unsettled").

### Findings

| # | Sev | Page | Finding | Status |
|---|---|---|---|---|
| F-1 | S2 | server (Heatmap, Ranking, every scan) | Scan cache signature included every top-level `data/` file — 3-hourly earnings refresh, ADV cache and basket saves wiped every warm scan (Heatmap back to ~30 s). | **Fixed** f885f27 (signature = files scans read); `/api/prewarm-status` added |
| F-2 | S3 | Re-Rate + Residence | Two columns both headed "Rich%" (current and pro-forma). | **Fixed** — "PF Rich%" / "Rich% @ind" |
| F-3 | S3 | Regime, Correlation, Premium/Discount, Attribution | Negative zero shown ("-0.00", "Residual -0.00%"). | Phase 2 (number formatting) |
| F-4 | S3 | Weekly Ranks, Pair Rank | Opening the page re-POSTs the just-loaded prefs (echo write; hydration-gated, same data, no loss). | Phase 2 (skip unchanged writes in serverPrefs) |
| F-5 | S2 | Pair Ratios | Downloads all 73 full ticker records (`/api/ticker/*`, 3–6 s each) on load; 26 s. | Phase 3.4 (batch-series) |
| F-6 | S2 | Ranking | 26 s warm load. | Phase 3.3 (profile) |
| F-7 | S2 | Scatter | `/api/scatter` 8.6 s; `POST /api/liquidity/adv` fired twice. | Phase 3.3 |
| F-8 | S3 | Sigma Snapshot | `/api/dates` requested 6× on load. | Phase 3.7 |
| F-9 | S1 | Earnings Calendar (+ Global Universe "Next Earn") | 28 names listed twice: the refresh carried every cached row the new FMP fetch lacked forward, so a rescheduled print kept its OLD date too. AVB / NSA / FRMI (excluded) shown. | **Fixed** Phase 1 (carry-forward only today/yesterday + symbol absent; cache v2 forces refetch; calendar honours workbook exclusions) |
| F-10 | S3 | Scatter, Charts, Pattern Screener, Factor Backtest, Relative Strength, P/D Screener, Ratings | Icon-only buttons without a label/tooltip (1–4 per page). | Phase 3 per page |
| F-11 | — | Regime | Duplicate "Ann Ret / Hit % / Sharpe" headers — two-row grouped header (per regime); not a bug. | Dismissed |
| F-12 | — | Scanner, MA Slope | Empty tables before a run; Scanner explains ("No scan run yet…"). MA Slope shows headers only. | Phase 3.8 (MA Slope empty-state text) |

Note: most research / optimizer pages render a "pick + Run" state on load, so the crawl only
covers their initial state; their run paths are exercised in Phase 3.8–3.9 (existing
`verify-research-*`, `verify-op-*`, `verify-screeners-*` suites).

Re-run: `NODE_TLS_REJECT_UNAUTHORIZED=0 node verify-full-crawl.mjs <outDir> [--only=/a,/b] [--cold]`

## Phase 1 — data layer (2026-10-07)

| Step | Result |
|---|---|
| 1. Workbook → server (`scripts/audit-series.ts`, `/api/series-audit`) | Unchanged since the 2026-10-06 audit (no upload since): 2 dead names (hidden), 2 stale tickers (AVB, NSA — excluded), 67 early-stopping series (negative-FCF multiples, discontinued guidance — real; per-name pickers hide them). |
| 2. Endpoint contract (`verify-api-contract.mjs`, 208 requests: every crawl request + 52 hand-written) | 0 HTTP errors from app-made requests, 0 error payloads, 0 "NaN"/"Infinity" strings, metric arrays aligned, OHLC ordered, dates ascending trading days. 11 one-day >40% close moves — all real events (Mar-2020, EQIX 2010-10-06, FRMI listing, CTRE 2014 special distribution). |
| 3. External sources (`/api/source-health`) | FRED 122/122 current; Yield Corr through 2026-10-06 (75 names); nightly ADV 8,981/9,414; earnings cache 8 h. |
| 4. Independent recompute (25 identities × 74 names, last 250 days) | 19/25 exact on every name: P/FFO, P/AFFO (FY1/FY2/LTM), FFO/AFFO yields, dividend yields (3), EV/EBITDA LTM, P/NAV, Net Debt/EBITDA, FFO growth, % off 52wk high, $ volume, Bull%. Performance 1M/12M = Bloomberg exactly. |

| # | Sev | Where | Finding | Status |
|---|---|---|---|---|
| F-13 | S2 | Performance / every 3M & 6M return column | 3M/6M used 91/182 calendar days; Bloomberg (and users) mean calendar months — start 1–2 trading days early, up to ~4pp off (LXP 6M 28.1% vs 32.3%). | **Fixed** — `shared/periodStart.ts` (calendar months) on server + client fallback |
| F-14 | S2 | server `/api/scatter`, `/api/scatter-backtest`, `/api/metric/:m/latest` | Synchronous full scans (~8 s) — blocked the whole server per call; uncached. | **Fixed** — cachedScanRoute (+ path params in the cache key), yield between files, prewarmed |
| F-15 | S2 | data definition (Bloomberg query) | P/E (FY1/FY2/LTM) = Bloomberg `pe_ratio()` (Bloomberg-adjusted EPS) but the EPS series = `is_eps()` — they don't reconcile (PLD P/E FY1 implies EPS 4.40 vs EPS FY1 3.49; ARE P/E LTM 745 with EPS LTM −6.06). Forward EV/EBITDA + EV/S use Bloomberg's own EV, not the stored Enterprise Value (SLG ×1.32). P/FFO is built in the query as px_last / cf_ffo_per_sh, so it matches. | **Fixed** (user: rebuild) — `shared/priceMultiples.ts`: P/E FY0/FY1/FY2/LTM = close ÷ EPS, EV/EBITDA + EV/S FY0/FY1/FY2 = Enterprise Value ÷ estimate, only where the denominator > 0; parser overrides on upload, one-time server migration (`server/dataMigrations.ts`, status `/api/data/migrations`) rebuilt stored data |
| F-16 | S1 (next upload) | workbook | JAN sheet's BQL query currently fails in the saved REIT comp workbook ("Unable to retrieve data for #ev_ebitda_fy0"); the parser skips no-data sheets, so the next upload would carry no JAN data. | **Fixed** — parser reports errored query sheets (`failed-sheets.json`, warning in the job log); Replace keeps those names' existing data realigned to the new date axis (`carryOverFailedSheets`). JAN's query still needs re-running in Bloomberg to get NEW data |
| F-17 | S3 | server `/api/correlation/*` | Unused by the app (the page computes in the browser, with a real Spearman); the server copy returns a placeholder Spearman 0. | Note — remove or compute in a cleanup pass |
