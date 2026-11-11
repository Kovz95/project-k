# Earnings Momentum Rank (Event Lab › Earnings › Screen › Earnings Momentum Rank)

Shipped 2026-11-11. Ranking-ideas item #5 (single stocks).

Components at a date (point-in-time): the latest print with reaction bar ≤ date and
≤ 95 bars old (lib/earningsReaction.loadPrintEvents) — reaction %, surprise on the page's
basis (default Street FY1 revision across the print, counted only once reactionIdx +
surpriseBars ≤ date), drift = reaction close → date; and the latest "Guidance @Issue vs
Cons%" print (lib/guidanceMetrics) within 365 days. Each is a percentile within the scope
on the date; score = mean of the enabled components the name has (≥ 2).

Files: lib/earningsMomentum.ts (pure), components/EarningsMomentumPanel.tsx (bottom of
the Earnings Screen view; singles only), scripts/test-earnings-momentum.ts (point-in-time
reads, no look-ahead, planted PEAD IC t 4.5 vs 0.4 without). No worker (light compute;
loading is server fetches). EarningsFamily has no hint catalog — titles only.

Local result (75 names with prints, 5y, h 21): composite IC t 1.09; no component |t| ≥ 2.
