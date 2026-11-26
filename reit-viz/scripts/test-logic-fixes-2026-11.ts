// Regression checks for the three calculation fixes of 2026-11-16:
//   1. P/D verdict is direction-aware on yield metrics (lib/rvVerdict).
//   2. Setups Screener composite keeps the median's sign (lib/setupsScreenEngine).
//   3. Pairs signal buckets count REVERSION as a hit (lib/pairSignalAnalyzer).
// Run: npx tsx scripts/test-logic-fixes-2026-11.ts
import { premiumScore, pdVerdict, valuationHighIsCheap, computePairDelta } from "../client/src/lib/rvVerdict";
import { compositeScore } from "../client/src/lib/setupsScreenEngine";
import { analyzePairSignals } from "../client/src/lib/pairSignalAnalyzer";
import { factorModelResiduals } from "../client/src/lib/pcaMath";
import { computeRevisionMomentum } from "../shared/revisionMomentum";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };

// ── 1. P/D orientation ──
check("P/FFO is a multiple (low = cheap)", valuationHighIsCheap("P/FFO FY2") === false);
check("Dividend Yield is high = cheap", valuationHighIsCheap("Dividend Yield") === true);
check("a cap rate is high = cheap", valuationHighIsCheap("ADC · Acquisition cap rate (Q)") === true);
check("low premium on a multiple = cheap (+1)", premiumScore(10, false) === 1);
check("low premium on a yield = rich (−1)", premiumScore(10, true) === -1);
check("high premium on a yield = cheap (+1)", premiumScore(90, true) === 1);
check("yield verdict wording", pdVerdict(1, 0, true).rationale.startsWith("yield premium above"));
{
  // Synthetic: premium independent of growth; today's premium at the very top.
  const mk = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ time: `2020-01-${String(i).padStart(4, "0")}`, value: f(i) }));
  const prem = mk(300, (i) => Math.sin(i * 0.37) * 10);
  prem[prem.length - 1] = { ...prem[prem.length - 1], value: 50 };
  const growth = mk(300, (i) => Math.cos(i * 0.11) * 2);
  const asMultiple = computePairDelta(prem, growth, 0.3);
  const asYield = computePairDelta(prem, growth, 0.3, { highIsCheap: true });
  check("top premium on a multiple → Expensive", asMultiple.label === "Expensive", asMultiple.label);
  check("top premium on a yield → Attractive", asYield.label === "Attractive", asYield.label);
}

// ── 2. Setups composite sign ──
const row = (med: number, hL: number, bL: number, hS: number, bS: number) =>
  ({ status: "ok", matchN: 25, median3M: med, hitLong3M: hL, baseLong3M: bL, hitShort3M: hS, baseShort3M: bS } as any);
const bear = compositeScore(row(-5, 30, 50, 70, 50), "3M", false);
const bull = compositeScore(row(5, 70, 50, 30, 50), "3M", false);
const mixed = compositeScore(row(5, 40, 50, 60, 50), "3M", false);
check("bearish setup scores negative", bear < 0, String(bear));
check("bullish setup scores positive", bull > 0, String(bull));
check("mixed evidence scores 0", mixed === 0, String(mixed));

// ── 3. Pairs reversion hit ──
{
  // A/B ratio = exp(AR(1) with phi 0.9): strongly mean-reverting.
  let x = 0, seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const A: { time: string; value: number }[] = [], B: { time: string; value: number }[] = [];
  const d0 = Date.UTC(2010, 0, 4);
  for (let i = 0; i < 2500; i++) {
    x = 0.9 * x + rnd() * 0.04;
    const t = new Date(d0 + i * 86400000).toISOString().slice(0, 10);
    A.push({ time: t, value: 100 * Math.exp(x) }); B.push({ time: t, value: 100 });
  }
  const res = analyzePairSignals(A, B, "A", "B");
  const zb = res?.buckets?.raw_z ?? [];
  const hi = zb.filter((b: any) => b.low >= 1 && b.n >= 30 && b.hit_20d != null);
  const lo = zb.filter((b: any) => b.high <= -1 && b.n >= 30 && b.hit_20d != null);
  const avgHit = (bs: any[]) => bs.reduce((s, b) => s + b.hit_20d, 0) / Math.max(1, bs.length);
  check("rich-z buckets on a reverting ratio: % reverted > 50", hi.length > 0 && avgHit(hi) > 50, hi.map((b: any) => `${b.label}:${b.hit_20d.toFixed(0)}`).join(" "));
  check("cheap-z buckets on a reverting ratio: % reverted > 50", lo.length > 0 && avgHit(lo) > 50, lo.map((b: any) => `${b.label}:${b.hit_20d.toFixed(0)}`).join(" "));
}


// ── 4. PCA residual half-life on the cumulative residual ──
{
  // One factor; name 0's idiosyncratic LEVEL is an OU with φ = 0.95 (true half-life ≈ 13.5 days).
  let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const T = 1500, N = 4; const returns: number[][] = []; const scores: number[][] = [];
  let X = 0, prevX = 0;
  for (let t = 0; t < T; t++) {
    const f = rnd() * 0.02; prevX = X; X = 0.95 * X + rnd() * 0.01;
    scores.push([f]);
    returns.push(Array.from({ length: N }, (_, j) => (0.8 + 0.1 * j) * f + (j === 0 ? X - prevX : rnd() * 0.004)));
  }
  const rows = factorModelResiduals(returns, scores, 1, ["OU", "N1", "N2", "N3"]);
  const ou = rows[0];
  check("PCA half-life on an OU residual is finite and near 13.5d", Number.isFinite(ou.halfLife) && ou.halfLife > 6 && ou.halfLife < 30, ou.halfLife.toFixed(1));
  check("PCA s-score is finite for a reverting name", Number.isFinite(ou.residualZ), ou.residualZ.toFixed(2));
}

// ── 5. Ranking revisions use calendar days and the as-of date ──
{
  // Business-day axis; estimate = day index (so 30 calendar days ≈ 21–22 business days back).
  const dates: string[] = []; const d = new Date(Date.UTC(2024, 0, 1));
  while (dates.length < 400) { const wd = d.getUTCDay(); if (wd !== 0 && wd !== 6) dates.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  const pairs: [number, number][] = dates.map((_, i) => [i, 100 + i]);
  const rm = computeRevisionMomentum(pairs, dates);
  const last = dates.length - 1, target = Date.parse(dates[last]) - 30 * 86400000;
  let k = last; while (Date.parse(dates[k]) > target) k--;
  const expect30 = ((100 + last) - (100 + k)) / (100 + k) * 100;
  check("rev30d steps back 30 CALENDAR days", Math.abs((rm.rev30d ?? NaN) - expect30) < 1e-9, `${rm.rev30d?.toFixed(3)} vs ${expect30.toFixed(3)} (${last - k} business days)`);
  const asOf = dates[200];
  const rmAs = computeRevisionMomentum(pairs, dates, asOf);
  check("as-of date caps the estimate", rmAs.currentEstimate === 300 && rmAs.asOfDate === asOf, String(rmAs.currentEstimate));
  // Sparse (quarterly) prints: 90d revision is the change since the last print ≥ 90 days ago, not 90 prints back.
  const sparse: [number, number][] = [[0, 10], [63, 11], [126, 12], [189, 13], [252, 14]];
  const rs = computeRevisionMomentum(sparse, dates);
  check("sparse series: 90d uses the print ~90 days back", rs.rev90d != null && Math.abs(rs.rev90d - (14 - 12) / 12 * 100) < 1e-9, String(rs.rev90d));
}

console.log(fails ? `\n${fails} failure(s)` : "\nall logic-fix checks passed");
process.exit(fails ? 1 : 0);
