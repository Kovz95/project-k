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
| F-3 | S3 | Regime, Correlation, Premium/Discount, Attribution | Negative zero shown ("-0.00", "Residual -0.00%"). | **Fixed** 15af373 — `lib/noNegativeZero.ts` (app-wide, only rewrites a negative-zero result) |
| F-4 | S3 | Weekly Ranks, Pair Rank | Opening the page re-POSTs the just-loaded prefs (echo write; hydration-gated, same data, no loss). | **Fixed** 15af373 — serverPrefs skips a POST identical to the server's value |
| F-5 | S2 | Pair Ratios | Downloads all 73 full ticker records (`/api/ticker/*`, 3–6 s each) on load; 26 s. | **Fixed** e61fca2 — one /api/batch-series request; 0 ticker downloads, 26 s → 2.3 s warm |
| F-6 | S2 | Ranking | 26 s warm load: sparklines downloaded every ticker's full record (74 × ~0.8 MB). | **Fixed** 32ea448 — `getMetricTrailingForTickers` (one batch request); 0 ticker downloads, 26.7 s → 10 s (batch then prewarmed) |
| F-7 | S2 | Scatter | `/api/scatter` 8.6 s; `POST /api/liquidity/adv` fired twice. | **Fixed** (F-14 cache) — 9.5 s → 1.4 s; the two ADV posts are the 90d + 30d windows (legit) |
| F-8 | S3 | Sigma Snapshot | `/api/dates` requested 6× on load (30× in the --log-api crawl). | **Fixed** c2e996d — getDates shares one in-flight request; fetchGlobalDates delegates (1 request per page) |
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
| F-15 | S2 | data definition (Bloomberg query) | P/E (FY1/FY2/LTM) = Bloomberg `pe_ratio()` (Bloomberg-adjusted EPS) but the EPS series = `is_eps()` — they don't reconcile (PLD P/E FY1 implies EPS 4.40 vs EPS FY1 3.49; ARE P/E LTM 745 with EPS LTM −6.06). Forward EV/EBITDA + EV/S use Bloomberg's own EV, not the stored Enterprise Value (SLG ×1.32). P/FFO is built in the query as px_last / cf_ffo_per_sh, so it matches. | **Resolved** (user: keep Bloomberg's, label them) — briefly rebuilt as price ÷ EPS (d1efebb), then restored from the pre-rebuild deploy backup (migration `2026-10-07-restore-bloomberg-multiples`); the 10 multiples now sit under the picker heading **"Valuation (Bloomberg adj. EPS / EV)"** |
| F-16 | S1 (next upload) | workbook | JAN sheet's BQL query currently fails in the saved REIT comp workbook ("Unable to retrieve data for #ev_ebitda_fy0"); the parser skips no-data sheets, so the next upload would carry no JAN data. | **Fixed** — parser reports errored query sheets (`failed-sheets.json`, warning in the job log); Replace keeps those names' existing data realigned to the new date axis (`carryOverFailedSheets`). JAN's query still needs re-running in Bloomberg to get NEW data |
| F-17 | S3 | server `/api/correlation/*` | Unused by the app (the page computes in the browser, with a real Spearman); the server copy returns a placeholder Spearman 0. | Note — remove or compute in a cleanup pass |

## Phase 2 — shared building blocks (2026-10-07)

Regression: all 17 prod-capable suites (verify-detect-*, verify-op-*, verify-pairs-*, verify-screeners-*,
verify-research-*, verify-wall-expand, verify-charts-qol-prod, verify-multi-instance-prod) — **all PASS**
(~700 checks) after the fixes below and test-data upkeep (AVB / EQR → IRT / INVH; research counts +Attribution
Screener). New `verify-tables.mjs`: header sort both directions + blanks last and header-funnel numeric filter
on 17 table pages — filters 0 violations everywhere; sorts pass where the probe can drive them (Heatmap judged
per group; Ranking upper-row headers / Data covered by the 2026-08 sort sweep). Workspaces: every page except
Baskets (management page) registers state; round-trip verified 2026-10-04, unchanged since.

| # | Sev | Where | Finding | Status |
|---|---|---|---|---|
| F-18 | S2 | Charts Pattern Recognition | "Main lines only" mode: badge counted only drawn patterns — "0 detected" above a most-relevant list of 5. | **Fixed** 6ef2e3a — "N detected · M drawn (main lines)" |
| F-19 | S2 | every ticker / metric picker with the classification chip row (Pairs & Formula legs, Correlation, Compare …) | Opening the picker focused a chip, not the search box — typing a ticker + Enter did nothing. | **Fixed** 224b91a — PopoverContent focuses its cmdk search box on open |
| F-20 | S1 | workspaces (test hygiene) | The suite run left 3 stray `__autosave__` rows (newest one would load on the next real visit): with no known autosave id AutoSaveManager CREATES a row, and store-blocking can miss. | **Fixed** fbf7ef4 — automated browsers (navigator.webdriver) never write the server autosave; stray rows 71–73 deleted, user's row 25 untouched |

## Phase 3.1 — Core (Charts, Walls, Universe, Global Universe, Baskets, Earnings Calendar, Data) — 2026-10-07

Control sweep (`verify-controls.mjs`, every visible control clicked, destructive / persisting ones skipped,
store writes aborted — exclusions / baskets / workspaces diffed unchanged afterwards): 0 errors on all 7 pages.
"Inert" results checked by hand: already-selected states (Today, raw transform, chart freq, workbook source),
hover-only (readout), new-tab (wall Overview), thin overlays (Px line). Numbers spot-checked: Data ESS
% off 52wk high −9.60% = 274.24 / 303.35 − 1, 1M −1.57% vs 2026-09-04, weekly 888 / monthly 205 rows.

| # | Sev | Where | Finding | Status |
|---|---|---|---|---|
| F-21 | S1 | Charts (+ Macro, Regime, Rates Forward, P/D, Levels, PCA charts) | 10Y and Max showed only the last ~5 years: daily minBarSpacing 1 px/bar capped the window at ~chart-width bars. | **Fixed** 9985070 — 0.05 (as walls); verified 10Y → 2016-10, Max → 2009-10 |
| F-22 | S2 | Chart Walls | "Universe" wall source used the unfiltered ticker list — excluded names (AVB, NSA, FRMI) on walls. | **Fixed** 9985070 — Coverage wall 76 → 74 names, overview has no excluded tiles |
| F-23 | S3 | Universe / Global Universe | A failed exclusion save reverts silently (optimistic hide, then server re-read) — no error message. | Note |
| F-10 | S3 | Charts sidebar, page presets | Hover-only eye / remove / delete-preset icons had no tooltip. | **Fixed** — titles + aria-labels |

## Phase 3.2 — Valuation (Valuation, P/D, P/D Screener, Distributions, Re-Rate, Residence, Attribution, Attribution Screener, Div Spread) — 2026-10-07

Control sweep: 0 errors on all 9 pages; "inert" checked by hand (Attribution window / basis buttons all work —
probe had switched mode first; Attribution Screener settings apply on Run; P/D Heatmap already selected).
Numbers: Div Spread PLD 3.32% − 10Y 5.31% (FRED 2026-10-05) = −1.99%; Valuation "Current" = stored P/FFO FY2
(PLD 19.21, O 11.89, WELL 30.26); ⚡ flags on exactly the 8 names with |z| > 2; Attribution FFO basis
residual 0.00%; P/D AMT rel return 342% vs peer median 312% = +29.8pp.

| # | Sev | Where | Finding | Status |
|---|---|---|---|---|
| F-24 | S1 | Premium / Discount, Charts P/D subplots | Charts synced by bar index while their series start on different dates — panels years apart; Rel Return chart stopped ~2025 and read −10.82 vs the header's +29.8pp. | **Fixed** 269a227 — `syncChartsByTime` (date window); verified chart ends at 29.77 |
| F-25 | S2 | Attribution (+ Attribution Screener) EPS basis | Bloomberg P/E (adjusted EPS) × the is_eps series don't multiply to price: O 1Y residual −1.97% (FY2), −16.1% (LTM), −20.8% (LTM 5Y). FFO / AFFO bases are exact. | **Fixed** 3de8493 (user: yes) — EPS-basis multiple derived close ÷ EPS inside Attribution only; residual 0.00% on FY1 / FY2 / LTM, 1Y and 5Y |
| F-26 | — | many pages | Other bar-index chart syncs (Attribution, Macro, Pairs, Correlation, Walls, Charts): safe where charts share a date axis (Charts / Walls spacer) — check the rest in their groups. | Phase 3.3–3.5 |

## Phase 3.3 — Cross-section (Ranking, Weekly Ranks, Heatmap, Scatter, Correlation, PCA, Ridge Ranker, Factor Backtest, Relative Strength) — 2026-10-07

Control sweep: 0 errors on all 9 pages. Correlation's bar-index pane sync checked on prod — all three panes share
dates and stay aligned when panned (safe). Heatmap min-Z works (87 → 35 rows).

| # | Sev | Where | Finding | Status |
|---|---|---|---|---|
| F-27 | S3 | Heatmap | 6M / 1Y / 3Y / 5Y / custom lookback only affects "vs History" and the pair matrix — clickable but inert under "vs Peers". | **Fixed** 32ea448 — disabled + tooltip there |

## Phase 3.4 — Pairs (Compare, Pair Ratios, Pair Screener, Pair Rank) — 2026-10-07

Control sweep: 0 errors on all 4 pages. Compare opens with no legs (band / EG mode buttons have nothing to redraw;
exercised with legs by verify-pairs-* — 85 checks pass). Compare's bar-index chart sync is safe: every MiniChart
is padded to one shared axis (null warm-up bars). Pair Screener Run returns rows. Pair Ratios EXR/WY recomputed:
ratio 7.240, log-z 3.41 = table.

| # | Sev | Where | Finding | Status |
|---|---|---|---|---|
| F-28 | S3 | Pair Ratios | "Z-Score" is the z of ln(ratio) but Mean / Std beside it are the plain ratio's — (7.240 − 5.918) / 0.357 = 3.70 ≠ the shown 3.41, unexplained. | **Fixed** — column "Z (log)" + tooltips, CSV headers say which |

## Phase 3.5 — Macro (Dashboard, Rates Forward, Yield Corr, Macro Sensitivity, Regime) — 2026-10-07

Control sweep: errors only on the Dashboard (F-29). Regime loads in 1.8 s warm (the Phase 0 "74 slow" was a
post-restart load). Macro panes' bar-index sync is safe (shared union spacer axis).

| # | Sev | Where | Finding | Status |
|---|---|---|---|---|
| F-29 | S1 | Macro Dashboard "Starts vs Completions" (+ any COMPU use) | "COMPU" is not a FRED id: FRED's HTML error page was parsed as CSV → 2 rows dated "background-color: rgb(225" → view crashed (ErrorBoundary); source-health counted it OK. The "COMPUTSA" entry ("single-family") actually fetched TOTAL completions. | **Fixed** 1ba7316 — overrides COMPU→COMPUTSA (total), COMPUTSA→COMPU1USA (single-family); FRED CSV + cache + client loader accept only well-formed rows; view verified |
| F-30 | S2 | Charts restore of a saved macro series | Parsed the static file as FRED `{observations}` → always no points (blank series after a workspace load). | **Fixed** 1ba7316 — fetchMacroSeries (incl. computed spreads) |
| F-31 | S3 | Correlation "REITs + Housing" preset | Included EQR / AVB (excluded, no data → "Ticker EQR not found"). | **Fixed** — UDR / ESS |
| F-32 | S3 | Macro Sensitivity | Settings apply on Run; after changing one, the old table stayed with no hint. | **Fixed** — "Settings changed since this run … Press Run" note |

## Phase 3.6 — Events + sentiment (Event Lab, Performance, Sentiment, Short Interest, Ratings) — 2026-10-07

Control sweep: 0 errors on all 5; every Event Lab family (Performance / Study / Sigma) and Sentiment family
(SI / Ratings / Pair Gaps) opens without errors (Pair Gaps = deliberate "add a pair" empty state). Data check:
SI history 2009-2026 (408 distinct prints per name), ratings history complete; Ratings Bull% = Buy ÷ Total
matches the stored series (WELL 86.96%); Performance 1M–12M = Bloomberg price change (Phase 1).

| # | Sev | Where | Finding | Status |
|---|---|---|---|---|
| F-33 | S2 | Short Interest, Ratings | History columns (SI %ile 3Y / z 3Y / trend; Ratings Δ1M / Δ3M / %ile 2Y / ΔAn 3M / trend) stayed blank for a minute+: each ticker's full record downloaded one by one for 1–3 series. | **Fixed** 366c6a3 — `getMetricSeriesForTickers` (one batch request): filled in 1.2–1.9 s warm, 0 ticker downloads |

## Phase 3.7 — Setups + technicals (Setups, Similar Setups, MTF Setups, Levels, Auto Trendline Backtest, Price Action, Sigma) — 2026-10-07

Control sweep: 0 errors on all 7. "Inert" checked: Levels MA type / period buttons are multi-select settings
for the next Run (highlight toggles; nothing runs until Run); MTF / Auto Trendline settings likewise.
Levels / Auto Trendline per-ticker loads are legitimate (each name's full OHLC feeds line detection).

| # | Sev | Where | Finding | Status |
|---|---|---|---|---|
| F-34 | S2 | Sigma Snapshot (shared `fetchMetricSeriesBatch`) | "Batch" helper fetched every ticker's full record for closes — 31 s cold / 6.5 s warm. | **Fixed** 1038ae5 — getMetricSeriesForTickers (off-universe names still per-ticker); 3.9 s, 0 ticker downloads |

## Phase 3.8 — Research screeners (Hub, Universal, Scanner, Gap Fill, Fib, Liquidity Capacity, Screener, Setups Screener, Pattern Screener, MA Slope) — 2026-10-07

Control sweep: 0 errors on all 10 ("inert" = already-selected modes / filters for results that need a Run).
Every screener's Run executed on prod: Scanner 73 rows, Gap Fill 35, Fib 66, Screener 51, Setups Screener 94,
Pattern Screener 27, MA Slope 74 — each < 5 s; Universal 386 setups. Suites from Phase 2 (screeners-pages 87,
screeners-handoffs 28, research-hub / bridge / persistence / debug) still pass.

| # | Sev | Where | Finding | Status |
|---|---|---|---|---|
| F-35 | S2 | Universal Hit-Rate Screener | Sweep ran serially on the main thread — 213 s for 74 names. | **Fixed** cd0b77a — worker pool (`workers/universalSweep.worker.ts`, inline fallback); 45–95 s, same 386 setups |
| F-36 | S2 | app-wide (pages using both raw-ticker loaders) | dataService + tickerData each fetched `/api/ticker/<sym>` with separate caches → every name downloaded twice (Universal 147 for 74); tickerData also tried the absent static file first (SPA-page answer per ticker). | **Fixed** cd0b77a — `lib/tickerApiFetch` shares the request; API first; 74 downloads |

## Phase 3.9 — Optimizers (Z, Pair, Momentum, MA Crossover, RSI Regime, Combo, ROC, Oscillators, Range, HARSI, Slow Stoch, Dual MA, TVA) — 2026-10-07

Control sweep: 0 errors on all 13 ("inert" = settings for the next Run). All 13 already sweep on Web Workers.
verify-op-pages (53, all pass) runs evaluate + optimize on 9 of them; research-bridge / research-debug cover
Plot / Screen hand-offs on all 13.

| # | Sev | Where | Finding | Status |
|---|---|---|---|---|
| F-37 | S2 | TVA optimizer + every consumer of the OHLCV loaders (Universal / Scanner / Setups / Similar Setups volume signals) | The Bloomberg workbook stores daily volume as "Volume (shares)"; `toDenseOHLCV` read only volume / Volume and `fetchOhlcSeries` hard-wired volumes to 0 → TVA "no daily volume" (Yahoo fallback), volume signals gated off. | **Fixed** 9bdec27 — both loaders read the stored series; TVA optimizes off workbook volume (no Yahoo calls). Universal's default library unchanged (386 — volume signals not in its default set) |

## Phase 3 summary

All 71 routes swept (9 groups); 0 page errors outside the Macro COMPU crash (fixed). Fixed in Phase 3: F-21 … F-37
(see each group). Whole-universe pages that downloaded every ticker's full record now use one batch request
(Heatmap, Div Spread, Ranking, Pair Ratios, Short Interest, Ratings, Sigma); Universal runs on workers; one
/api/ticker download per name app-wide.

## Phase 4 — cross-page consistency (2026-10-07)

Same names (PLD, O, WELL, SPG, EQIX, ESS) read from 14 pages and compared with each other and stored data:
P/FFO FY2 identical on Ranking / Valuation / Re-Rate (PLD 19.21, O 11.89); Dividend Yield Div Spread = stored
(3.32%); returns = Bloomberg (Phase 1); SI identical on Short Interest / Sentiment; classification identical on
Universe / Liquidity / Global Universe; sub-industry counts identical on Ranking, Valuation, Universe, Heatmap
(13 groups, 74 names). Regime "as of 2026-07-01" is correct (bound by GDPC1, latest Q2-2026 print = FRED).

| # | Sev | Where | Finding | Status |
|---|---|---|---|---|
| F-38 | S2 | Heatmap | Showed 5-trading-day AVERAGES of every metric with no label — disagreed with every other page (PLD 1M chg −6.90% vs −6.19%). | **Fixed** 8c95f8b (user: latest values) — verified PLD 19.21 / −6.19%, O Buy% 26.92% |
| F-39 | S2 | Ratings | AHR, JAN, OUT, VICI have no Sell Ratings series (no Sell analysts) → Sell% / Bull% / Bear% "—" and all history columns blank. | **Fixed** 4d30089 — absent Sell series = 0 (page + parser) |
| F-40 | S3 | Global Universe | "ADV (sh)" = millions of shares at 0 decimals (PLD 2.63M → "3"). | **Fixed** 4d30089 — "ADV (M sh)", 2 dp |
| F-41 | S3 | most pages | No as-of / data date shown (only Liquidity Capacity). | Suggestion |

## Phase 5 — uploads, background jobs, server health (2026-10-07)

Merge-preview upload (read-only) of "REIT comp sheet - bloomberg - 77 names (needs refresh).xlsx" on prod; server-diag x2; prewarm / migrations / source-health / macro / stalls endpoints; deploy backup step.
Healthy: FRED 122/122 current, Yield Corr to 2026-10-06, ADV 9,055 names (nightly 8,976/9,400), earnings cache 2h, no OOM, prewarm 20/20 scans in 153 s after restart, migrations recorded, pm2 restarts = deploys. Error log = internet scanners (SQLi / path traversal → 400s), harmless.

| # | Sev | Where | Finding | Status |
|---|---|---|---|---|
| F-42 | **S1** | Replace upload | A workbook whose Bloomberg queries failed ("BQL Compute Capacity, request is blocked" ×63) parses to 0 names / 0 dates; the failed-sheet carry-over would realign every name's history onto an empty axis and the swap deletes the old files → whole dataset wiped. | **Fixed** 1c1bdff — `assertReplaceIsUsable` refuses (0 names, 0 dates, or failed > parsed) before anything is touched |
| F-43 | S2 | Uploads | Failed Bloomberg sheets only reached the server log. | **Fixed** 9a96bff — job.result.failedSheets + warning toast naming the tickers; verified (63 reported) |
| F-44 | S2 | deploy-full.yml | If the full backup tar failed, a code-only tar was made silently with the same "Backed up" line, and counted toward the newest-5 retention (pushing out data backups). | **Fixed** bedda04/e22cfa7 — size logged, `-codeonly` name + ::warning::, pruned separately; verified 535M backup, 5 kept |
| F-45 | S3 | deploy-full.yml | Retention = newest 5 regardless of age: 6 deploys in a day left no restore point older than that day. | **Fixed** 9d77363 (user) — newest 5 + one per day for 7 days, also in server-cleanup.yml |
| F-46 | S3 | Data | The "(needs refresh)" REIT comp workbook in the repo folder is the capacity-blocked save — uploading it would now be refused. | User: re-run in Bloomberg before using it |

## Re-crawl — 2026-10-09 (prod, after the alerts / research / RSI / presets work)

`verify-full-crawl.mjs --log-api`, 72 routes: **0** page errors, **0** console errors, **0** failed requests, **0** bad values (NaN / undefined / -0.00 …), **0** clipped roots, **0** unlabeled buttons. Flags: Scanner + MA Slope empty-before-run tables, Regime duplicate headers (F-11, dismissed), slow requests on Regime (below) and on the first route of the run (cold bundle).

| # | Sev | Where | Finding | Status |
|---|---|---|---|---|
| F-12 | S3 | MA Slope | Scan table showed headers only before a run. | **Fixed** — "No scan run yet…", "Scanning…", or "No fresh inflections — untick fresh only" (`ma-slope-scan-empty`) |
| F-17 | S3 | server `/api/correlation/*` | Confirmed dead: `lib/macroStatic.isStaticMode()` is hard-wired `true`, so the client never calls them; the server copy reported Spearman as 0. | **Removed** — both routes + their helper block (≈480 lines); a future caller now fails loudly instead of showing Spearman 0 |
| F-23 | S3 | exclusions (Universe, Global, walls …) | Failed save reverted silently. | **Fixed** — `lib/excludedTickers.mutate` toasts "Exclusion change not saved" when the server didn't keep THIS call's tickers (overlapping changes not misreported) |
| F-26 | — | Attribution, Macro, Correlation, Pairs, Yield Corr spread, Charts, Walls | Bar-index (logical-range) chart syncs. | **Checked, no change** — every one syncs charts on a shared axis: Attribution + Macro + Charts + Walls carry a union-of-dates spacer; Correlation panes share one axis (probe: 3 panes, identical logical ↔ date windows after a pan); Pairs' child chart and Yield Corr's sub-chart reuse the parent's data |
| F-48 | S2 | Regime | 26 s load: a full `/api/ticker/<T>` download per name (74 requests, 3–5 s each) to read one column (close). | **Fixed** — one `getMetricSeriesForTickers(tickers, ["close"])` batch request (per-name fallback for off-universe names) |
| F-49 | S1 | Charts ← Levels / Fib / Pattern Screener | Seeded S/R levels + trendlines are stored under the FIRST leg's ticker, so the S/R reader drew a pair's ratio levels (UDR/IRT ≈ 2.2) on UDR's price chart, UDR's price levels on the ratio chart, and UDR/IRT vs UDR/AVB levels on each other's — for the 24 h they persist. | **Fixed (4b562b5)** — seeds carry `metric` + `pair`; both readers apply only seeds that fit the pane (lib/seedPane); unmatched one-shot seeds stay queued. Prod probe: UDR price chart applied 1 of 2 planted seeds, the UDR/IRT one stayed queued |

**Suite sweep (2026-10-09, prod):** engines (local) detect 101, op 19, screeners 26, registry 31 — all pass. API contract 217 requests: only the removed correlation routes (hand list fixed), cold-cache slow scans after the day's deploys, and the 9 known real one-day moves. Browser suites, 24 on prod: all pass after fixes — the first run's crashes (pairs-pages, pairs-handoffs, detect-parity, research-bridge) were a 4-Chrome resource spike on the test machine (all died within 17 s; prod didn't restart) and passed when re-run one at a time. Stale tests updated: detect-engines (trendlines moved to lib), detect-charts C-6 (dashed neckline only for neckline patterns), pairs-pages R-9 ("Z (log)" column), pairs-handoffs H-3d (Levels pair → Charts ratio research view), screeners-handoffs SH-2a (basket label = name) / SH-2b (pair seeds ratio-tagged). yahoo-offuniverse is dev-only (imports /src). Prod stores byte-identical before/after every run.
