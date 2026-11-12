# PCA Residual s-score Rank (PCA › Residual s-score Rank)

Shipped 2026-11-11. Ranking-ideas item #6 (single stocks): how far each stock has moved
away from its factor-predicted path, as mean-reversion candidates.

Avellaneda–Lee s-score at date t from returns ≤ t only: top-k PCA eigenportfolios of the
trailing W-day correlation matrix (weights = loading / σ on raw returns) → regress each
name's last L returns on the k factor returns → residual level X (cumsum of residuals) →
AR(1)/OU on X: b, half-life = ln2/−ln b, m = a/(1−b), σ_eq = √(var ζ/(1−b²)),
s = (X_L − m)/σ_eq. |s| ≥ 1.25 = signal (long cheap / short rich). Note: OLS residuals
sum to ~0 (intercept), so X_L ≈ 0 and s is driven by the OU mean, as in the paper; the
table's "Idio" column is Σ(return − β·factor) incl. drift. Half-life on 60 obs is
biased short (test: 3.7d vs true 8.4d) — read as fast/slow.

Validate (month-ends): IC of −s vs forward residual return (betas + factor weights held
fixed), vs raw return, the |s| ≥ 1.25 trade (factor-hedged), and a short-term reversal
control (−raw L-day return). Defaults W 252, L 60, k 3, h 10, years 5.

Files: lib/pcaResidRank.ts, workers/pcaResidRank.worker.ts, components/PcaResidRankPanel.tsx
(bottom of pages/PCA.tsx, workbook names in scope), scripts/test-pca-resid-rank.ts (OU
residuals IC t 8.1 vs random walk −0.5; no look-ahead).

Local result (75 names with full windows, 5y, h 10): residual IC t 1.94, |s| trade +0.14%
per 10d (t 0.96), reversal control t 1.51 — borderline at best.

## 2026-11-12 — wider re-test, horizons, fast eigen

Validate horizon now 5/10/21/30/40 days, years up to 10. Above 120 names the kernel uses
`subspaceTopK` (block subspace iteration on Zᵀ(Z·V), never forms the n×n matrix; Rayleigh–Ritz
finish) instead of full Jacobi — matches the exact path to 5e-14 on 90 names (test §4); 500
names ≈ 7 s for 5 years. ≤ 120 names (today's REIT runs) are unchanged.

Offline re-test (prod Yahoo adjusted closes, today's names → survivorship, gross of costs,
~30 configurations tried), residual IC t:

| Universe | 10y h10 / 21 / 30 / 40 | 5y h10 / 21 / 30 / 40 |
|---|---|---|
| 71 workbook REITs | 2.97 / 3.24 / 2.68 / 2.74 | 1.44 / 1.14 / 0.74 / 1.30 |
| 140 US real estate | 3.03 / 3.42 / 3.40 / 2.76 | 0.99 / 0.81 / 1.34 / 1.58 |
| Top 500 US by cap | −0.06 / 0.66 / 1.68 / 0.84 | −0.91 / −0.38 / 0.33 / −0.35 |

REIT-specific and decaying: 10y first half t 2.2–4.2, recent half 0.75–1.7. Trade return barely
grows past 10 days (workbook REITs 10y: +0.38% / 10d, +0.48% / 21d, +0.50% / 30d), so a longer
horizon mainly buys lower turnover. Plain reversal control ≈ 0 throughout.

## Global group scope

The panel ranks the PCA page's whole scope: workbook names on workbook prices, plus every name
outside the workbook (Global group members, basket outsiders) on Yahoo adjusted closes via the
batched `POST /api/yahoo-prices/bars` (the page's own Global path). A name needs a full PCA
window with no gaps on the shared calendar, so names on other exchanges' holiday calendars drop
out — keep a run to one region. Too few usable names now shows an explicit error instead of an
empty panel. Runs above 800 names are flagged as slow, never trimmed. (The local 5001 container
predates the bars route — verify the Global path on prod.)
