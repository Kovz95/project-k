# Level Proximity Rank (Levels & Trendlines › Level Proximity Rank)

Shipped 2026-11-11. Ranking-ideas item #3 (single stocks): "closest to a breakout or support".

- Levels within 15% of the close from four sources the app already draws: key S/R
  (computeKeyTechnicals "level", 3 per side), unbroken key trendlines projected to the
  bar (keyTechnicals "trendline"), Fibonacci retracements of the trailing 252-bar swing
  (fibAnalysis convention), unfilled open gaps ≥ 1% (gapAnalysis fill level, unfilled
  as of the bar). Nearest support (≤ close) / resistance (> close), distance in % and
  ATR(14), confluence = levels within 0.5 ATR of the nearest.
- Detection runs on RAW OHLC (the Universal bundle mixes adjusted closes with raw
  O/H/L); forward returns use adjusted closes.
- Validate: levels re-detected at each month-end from bars ≤ that date (S/R + trendlines
  on the trailing 504). Cross-sectional IC of near-support, near-resistance, range
  position, plus 1-year low/high distance controls; "within 0.5 ATR of support vs rest".
- Files: lib/levelRank.ts (pure), lib/levelRankRun.ts (detection), workers/levelRank.worker.ts,
  components/LevelRankPanel.tsx, collapsible section on pages/LevelsAndTrendlines.tsx,
  hints lr-*, tests scripts/test-level-rank.ts.
- Local result (98 names, 5y, h 21): no level test significant (near support IC t −0.11;
  within-0.5-ATR-of-support minus rest +0.13%, t 0.63); 1-year-low control t 1.30.
