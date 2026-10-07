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
| F-9 | S2 | Earnings Calendar | ARE appears twice (Mon 26 confirmed + Wed 28 grey); AVB (stale, excluded elsewhere) shown. | Phase 3.1 |
| F-10 | S3 | Scatter, Charts, Pattern Screener, Factor Backtest, Relative Strength, P/D Screener, Ratings | Icon-only buttons without a label/tooltip (1–4 per page). | Phase 3 per page |
| F-11 | — | Regime | Duplicate "Ann Ret / Hit % / Sharpe" headers — two-row grouped header (per regime); not a bug. | Dismissed |
| F-12 | — | Scanner, MA Slope | Empty tables before a run; Scanner explains ("No scan run yet…"). MA Slope shows headers only. | Phase 3.8 (MA Slope empty-state text) |

Note: most research / optimizer pages render a "pick + Run" state on load, so the crawl only
covers their initial state; their run paths are exercised in Phase 3.8–3.9 (existing
`verify-research-*`, `verify-op-*`, `verify-screeners-*` suites).

Re-run: `NODE_TLS_REJECT_UNAUTHORIZED=0 node verify-full-crawl.mjs <outDir> [--only=/a,/b] [--cold]`
