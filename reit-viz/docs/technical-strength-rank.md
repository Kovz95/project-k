# Technical Strength Rank (Trend Template › Technical Strength Rank)

Shipped 2026-11-11. Ranking-ideas item #4 (single stocks): one technical-strength score.

Composite 0–100 (weights): Trend Template C1–C7 daily (25) and weekly (15), relative
strength = rsScore (0.4·3m + 0.2·6/9/12m) percentile across the scope on the date (20),
MA slope state EMA50 daily (10) and EMA10 weekly (10) from lib/maSlope's Schmitt trigger,
timeframes up = of D/W/M how many close above a rising SMA (50 D, 10 W, 10 M) (20).
A score needs ≥ 60% of the enabled weight. Components toggle; the composite re-scores
without a rerun.

Point-in-time: weekly/monthly bars are stamped with their last trading day, so at a past
month-end only bars stamped ≤ that date are used; daily engines are causal. Golden test:
month-end readings identical with later bars removed. Validate = month-end IC of the
composite and each component alone (NW t), top − bottom third.

Files: lib/strengthRank.ts, workers/strengthRank.worker.ts, components/StrengthRankPanel.tsx
(collapsible at the bottom of pages/TrendTemplate.tsx, uses the page's scope targets),
scripts/test-strength-rank.ts. The page has no hint catalog — the panel uses titles.

Local result (98 names, 5y, h 21): composite IC t −0.54; no component |t| ≥ 2.
