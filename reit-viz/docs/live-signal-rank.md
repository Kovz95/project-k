# Live Signal Rank (Universal Screener › Live Signal Rank)

Shipped 2026-11-11. "Optimizers" item (#2, single stocks) from the ranking-ideas list:
rank stocks with a live signal today from a strategy that held up walk-forward.

## Method (lib/signalRank.ts)
- Candidates: every enabled technical/event catalog signal × preset × direction
  (lib/universalSignalCatalog). All 44 price/volume detectors are causal —
  `npx tsx scripts/audit-signal-causality.ts` (events ≤ T identical with/without
  later bars). Valuation/fundamental signals are NOT audited and are excluded.
- At each month-end m (and today): live = fired within `liveBars` bars; training
  stats from trades finished by m (i + h ≤ m); settings firing > `maxPerYear`
  (event rate up to m) skipped; pick = best training t (≥ minT, ≥ minOcc).
- Outcome = direction-signed log return from m over h bars. Walk-forward record at t
  = outcomes of past picks finished by t. Score = record (expected = mean·n/(n+3)).
- Validate (no recompute): month-end cross-sectional IC of score vs outcome, NW t;
  controls: act on every pick; rank by in-sample training t.

## Files
lib/signalRank.ts (kernel) · lib/signalRankRun.ts (detection + walk-forward per stock) ·
workers/signalRank.worker.ts · components/SignalRankPanel.tsx · UniversalScreener view
"rank" (testid uhs-view-rank) · hints sr-* in lib/hints/universalScreener.ts ·
tests scripts/test-signal-rank.ts (no look-ahead, planted edge IC t 4.6, noise 0.9).

## Result (local, 97 workbook names, h 21, 60 month-ends)
Record IC t −1.14; act on every pick −0.23% (t −0.63); in-sample t IC −0.33. No edge.
