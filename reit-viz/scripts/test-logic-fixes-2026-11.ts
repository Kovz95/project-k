// Regression checks for the three calculation fixes of 2026-11-16:
//   1. P/D verdict is direction-aware on yield metrics (lib/rvVerdict).
//   2. Setups Screener composite keeps the median's sign (lib/setupsScreenEngine).
//   3. Pairs signal buckets count REVERSION as a hit (lib/pairSignalAnalyzer).
// Run: npx tsx scripts/test-logic-fixes-2026-11.ts
import { premiumScore, pdVerdict, valuationHighIsCheap, computePairDelta } from "../client/src/lib/rvVerdict";
import { compositeScore } from "../client/src/lib/setupsScreenEngine";
import { analyzePairSignals } from "../client/src/lib/pairSignalAnalyzer";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };

// ── 1. P/D orientation ──
check("P/FFO is a multiple (low = cheap)", valuationHighIsCheap("P/FFO FY2") === false);
check("Dividend Yield is high = cheap", valuationHighIsCheap("Dividend Yield") === true);
check("Implied cap rate is high = cheap", valuationHighIsCheap("Implied Cap Rate") === true);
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

console.log(fails ? `\n${fails} failure(s)` : "\nall logic-fix checks passed");
process.exit(fails ? 1 : 0);
