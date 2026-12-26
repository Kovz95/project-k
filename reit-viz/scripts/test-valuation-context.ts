// Golden tests for lib/valuationContext — the ONE own-history convention
// (docs/valuation-pairs-consolidation-plan.md, phase X0). Pins:
//   1. the convention on a hand-computed fixture (sample σ, strictly-below / (n−1));
//   2. identity with what Re-Rate (buildRerateRow) and Ranking (Hist % / Hist Z)
//      computed before X0 — those pages' numbers do not move;
//   3. the documented deltas vs the retired conventions (Valuation: population σ;
//      Distributions / Attribution strip: population σ + "≤ now / n"; Premium /
//      Discount: population σ + midpoint-ties / n) on a realistic 5-year fixture;
//   4. tail stats (moved verbatim from Distributions) and the edge cases.
// Run: npx tsx scripts/test-valuation-context.ts
import { quantile, distStats, percentileRank, zScore, historyContext, computeTailStats, degenerateStd } from "../client/src/lib/valuationContext";

let failures = 0;
const check = (c: boolean, m: string) => { if (c) console.log("  ok   " + m); else { failures++; console.log("  FAIL " + m); } };
const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol;
const f = (x: number, d = 4) => (Number.isFinite(x) ? x.toFixed(d) : String(x));

// ── 1. Hand-computed fixture ─────────────────────────────────────────────────
console.log("1. hand-computed fixture [1,2,3,4,5], now = 4");
{
  const v = [1, 2, 3, 4, 5];
  const h = historyContext(v, 4)!;
  check(h !== null && h.n === 5, "5 points");
  check(near(h.mean, 3), "mean 3");
  check(near(h.std, Math.sqrt(10 / 4)), `sample σ √(10/4) = ${f(h.std)}`);
  check(near(h.z, 1 / Math.sqrt(2.5)), `z = 1/σ = ${f(h.z)}`);
  check(near(h.pct, 75), `pct = 3 below / 4 = ${f(h.pct, 1)}`);
  check(near(h.premiumPct, 100 / 3), `premium = +33.33% (${f(h.premiumPct, 2)})`);
  check(near(h.median, 3) && near(h.p25, 2) && near(h.p75, 4) && near(h.p10, 1.4) && near(h.p90, 4.6), "quantiles (linear): p10 1.4 · p25 2 · p50 3 · p75 4 · p90 4.6");
  check(h.min === 1 && h.max === 5, "min / max");
  check(near(historyContext(v)!.now, 5) && near(historyContext(v)!.pct, 100), "now defaults to the last point → 100th pct at the max");
  check(near(historyContext(v, 1)!.pct, 0), "the minimum sits at the 0th pct");
  check(near(historyContext(v, 2.5)!.pct, 50), "a value not in the sample ranks by strict count (2 below / 4 = 50)");
}

// ── 2. Identity with the pre-X0 Re-Rate and Ranking formulas ─────────────────
console.log("2. identity with Re-Rate (buildRerateRow) and Ranking (Hist % / Hist Z) as they were");
function lcg(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function gauss(r: () => number) { const u = Math.max(1e-12, r()), w = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * w); }
// 5 trading years of a mean-reverting multiple around 15× (AR(1), σ ≈ 2)
const rnd = lcg(20261029);
const multiple: number[] = [];
let x = 15;
for (let i = 0; i < 1260; i++) { x = 15 + 0.98 * (x - 15) + 0.4 * gauss(rnd); multiple.push(x); }
const now = multiple[multiple.length - 1];
{
  // Re-Rate: distStats + percentileRank + zScore (verbatim wiring)
  const s = distStats(multiple)!;
  const rrPct = percentileRank(now, multiple);
  const rrZ = zScore(now, s.mean, s.std);
  // Ranking (pages/Ranking.tsx before X0): histPercentile + inline sample σ
  const rkPct = (multiple.filter((v) => v < now).length / (multiple.length - 1)) * 100;
  const hMean = multiple.reduce((a, v) => a + v, 0) / multiple.length;
  const hStd = Math.sqrt(multiple.reduce((a, v) => a + (v - hMean) ** 2, 0) / (multiple.length - 1));
  const rkZ = hStd > 0 ? (now - hMean) / hStd : 0;
  const h = historyContext(multiple, now)!;
  check(h.pct === rrPct && h.pct === rkPct, `pct identical: ${f(h.pct, 6)}`);
  check(h.z === rrZ && near(h.z, rkZ, 1e-12), `z identical: ${f(h.z, 6)}`);
  check(h.mean === s.mean && h.std === s.std && h.p10 === s.p10 && h.p90 === s.p90, "moments / quantiles identical to distStats");
}

// ── 3. Documented deltas vs the retired conventions ──────────────────────────
console.log("3. deltas vs the retired conventions on the 1,260-point fixture (now = " + f(now, 3) + ")");
{
  const n = multiple.length;
  const mean = multiple.reduce((a, v) => a + v, 0) / n;
  const popSd = Math.sqrt(multiple.reduce((a, v) => a + (v - mean) ** 2, 0) / n);
  const h = historyContext(multiple, now)!;
  // Valuation: population σ, pct already strictly-below / (n−1)
  const valZ = popSd > 0 ? (now - mean) / popSd : NaN;
  const valPct = (multiple.filter((v) => v < now).length / (n - 1)) * 100;
  // Distributions + Attribution strip: population σ, "≤ now / n"
  const distZ = popSd > 0 ? (now - mean) / popSd : 0;
  const distPct = (multiple.filter((v) => v <= now).length / n) * 100;
  // Premium / Discount: population σ, midpoint-ties / n
  let below = 0, equal = 0;
  for (const v of multiple) { if (v < now) below++; else if (v === now) equal++; }
  const pdPct = ((below + equal / 2) / n) * 100;
  const pdZ = distZ;
  const dz = h.z - valZ;
  // population σ = sample σ · √((n−1)/n) → old z = new z · √(n/(n−1)): |z| shrinks by the factor
  const expectDz = h.z * (1 - Math.sqrt(n / (n - 1)));
  console.log(`     z: new ${f(h.z, 6)} · old (population σ) ${f(valZ, 6)} · Δ ${f(dz, 6)} (= z·(1−√(n/(n−1))) = ${f(expectDz, 6)})`);
  console.log(`     pct: new ${f(h.pct, 4)} · Valuation ${f(valPct, 4)} (Δ 0) · Distributions/Attribution ${f(distPct, 4)} (Δ ${f(h.pct - distPct, 4)}) · P/D ${f(pdPct, 4)} (Δ ${f(h.pct - pdPct, 4)})`);
  check(near(dz, expectDz, 1e-12), "z moves by exactly the σ-denominator factor (Valuation, Distributions, Attribution, P/D)");
  check(Math.abs(dz) < 0.002, `|Δz| < 0.002 on a 5-year window (${f(Math.abs(dz), 6)}) — third decimal`);
  check(h.pct === valPct, "Valuation's percentile is unchanged");
  check(Math.abs(h.pct - distPct) <= 100 / (n - 1) + 1e-9, `Distributions / Attribution percentile moves by ≤ 1/(n−1) (${f(Math.abs(h.pct - distPct), 4)} pts)`);
  check(Math.abs(h.pct - pdPct) <= 100 / (n - 1) + 1e-9, `P/D percentile moves by ≤ 1/(n−1) (${f(Math.abs(h.pct - pdPct), 4)} pts)`);
  check(near(zScore(now, mean, popSd), pdZ), "(sanity) the retired P/D and Distributions z were the same number");
}

// ── 4. Tail stats (verbatim from Distributions) + edge cases ─────────────────
console.log("4. tail stats + edge cases");
{
  const sym = [-3, -1, 0, 1, 3];
  const t = computeTailStats(sym);
  check(near(t.skew, 0), "symmetric sample → skew 0");
  const sd = Math.sqrt(sym.reduce((a, v) => a + v * v, 0) / sym.length);
  check(near(t.annVol, sd * Math.sqrt(252)), `annVol = population sd × √252 (${f(t.annVol)})`);
  check(near(t.var5, quantile([...sym].sort((a, b) => a - b), 0.05)), `var5 = 5th-pct (${f(t.var5)})`);
  check(t.cvar5 <= t.var5 + 1e-12, "cvar5 ≤ var5");
  // one outlier in a pile of zeros is leptokurtic; five evenly spaced points are platykurtic
  const fat = [0, 0, 0, 0, 0, 0, 0, 0, 0, 10];
  check(computeTailStats(fat).exKurt > 0 && computeTailStats([-1, -0.5, 0, 0.5, 1]).exKurt < 0, `excess kurtosis: outlier ${f(computeTailStats(fat).exKurt, 2)} > 0, flat ${f(computeTailStats([-1, -0.5, 0, 0.5, 1]).exKurt, 2)} < 0`);
  const skewed = [0, 0, 0, 0, 10];
  check(computeTailStats(skewed).skew > 1, "right-skewed sample → skew > 1");
  check(historyContext([5], 5) === null, "one point → null");
  check(historyContext([], 1) === null && historyContext([1, 2, 3], NaN) === null, "empty / NaN now → null");
  check(percentileRank(1, [1]) === 50 && percentileRank(1, []) === 50, "percentileRank: n ≤ 1 → 50");
  const flat = historyContext([7, 7, 7, 7], 7)!;
  check(flat !== null && Number.isNaN(flat.z) && flat.pct === 0 && degenerateStd(flat.mean, flat.std), "constant history → z NaN (degenerate σ), pct 0");
  const withNaN = historyContext([1, NaN, 2, 3, Infinity, 4, 5], 4)!;
  check(withNaN.n === 5 && near(withNaN.pct, 75), "non-finite points are ignored");
  check(zScore(3, 1, 0) === 0, "zScore with σ 0 → 0 (kept for Re-Rate's degenerate guard)");
  check(near(quantile([1, 2, 3, 4], 0.5), 2.5) && Number.isNaN(quantile([], 0.5)) && quantile([9], 0.9) === 9, "quantile: linear interpolation, empty → NaN, single → itself");
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
