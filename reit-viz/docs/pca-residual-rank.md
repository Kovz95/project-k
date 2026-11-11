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
