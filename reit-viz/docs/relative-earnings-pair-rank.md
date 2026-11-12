# Relative Earnings Pair Rank (Event Lab › Earnings › Screen › Relative Earnings Pair Rank)

Shipped 2026-11-12. Ranking-ideas item #4 (pairs) — the last item on the list.

Pairs: the page's pair set (+ Pairs) when it has any; otherwise every unordered pair of the
scope within the same BICS sub-industry (property type — `subsector` is "REITs" for nearly
everything, so it's useless as a peer rule), same industry, or any two names.

At a date (point-in-time) a pair is live when both legs have a latest print (reaction bar ≤
date), the two reaction bars are ≤ 45 calendar days apart (same season) and the later one is
≤ 63 bars old. Lead = the better reactor. Columns: gap = lead − lag reaction (pp), surprises
(only once each window has closed), tag beat/miss (lead beat, lag missed) or against, drift =
lead ÷ lag log move since the later reaction close.

Validate (month-ends, 5y, h 21): outcome = lead − lag forward log return. Tests: symmetric
relative-reaction IC (each pair in both orientations), long lead/short lag mean, widest third
of gaps, long beat/short miss, relative-surprise IC, drift-since IC, and a no-earnings
control (63-bar relative momentum). Pairs share legs, so t is Newey-West on the monthly
series, never on pair count.

Files: lib/pairEarnings.ts (pure), components/PairEarningsPanel.tsx (mounted under the
Earnings Momentum Rank in EarningsFamily; titles only, no hint catalog — same as EM),
scripts/test-pair-earnings.ts (reads, season gap, no look-ahead, planted PEAD IC t 5.4 /
spread t 4.7 vs noise −0.2 / −0.4).

Local result (370 same-sub-industry pairs, 74 names with prints): long lead/short lag
+0.08% per 21 bars (t 0.41), relative-reaction IC t 1.25, beat/miss t 0.43 — no edge.
