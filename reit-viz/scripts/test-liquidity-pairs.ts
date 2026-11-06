// Liquidity pairs: stopping early at the ADV floor must find exactly the pairs a
// full scan does, with no name or group limit.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-liquidity-pairs.ts
import { buildLiquidityPairs, type PairLeg } from "../client/src/lib/liquidityPairs";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`);
};
let seed = 9;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const legs: PairLeg[] = Array.from({ length: 400 }, (_, i) => {
  const adv = Math.exp(rnd() * 8);
  return { ticker: `T${i}`, display: `T${i}`, name: `T${i}`, group: `G${i % 90}`, bucket: Math.floor(rnd() * 4), effAdvMM: adv, maxPosPct: adv / 100, maxPosMM: adv, exitDays: 100 / adv };
});

function brute(minAdvRatio: number, sameBucketOnly: boolean): string[] {
  const out: string[] = [];
  for (let g = 0; g < 90; g++) {
    const m = legs.filter((l) => l.group === `G${g}` && l.bucket <= 3).sort((a, b) => b.effAdvMM! - a.effAdvMM!);
    for (let i = 0; i < m.length; i++) for (let j = i + 1; j < m.length; j++) {
      if (sameBucketOnly && m[i].bucket !== m[j].bucket) continue;
      if (m[j].effAdvMM! / m[i].effAdvMM! >= minAdvRatio) out.push(`${m[i].ticker}|${m[j].ticker}`);
    }
  }
  return out.sort();
}

for (const [ratio, same] of [[0.5, true], [0.5, false], [0.1, false], [0.9, true]] as const) {
  const r = buildLiquidityPairs(legs, { sameBucketOnly: same, minAdvRatio: ratio, maxTier: 3 });
  const got = r.groups.flatMap((g) => g.pairs.map((p) => p.key)).sort();
  const want = brute(ratio, same);
  check(`ratio ${ratio}, same bucket ${same}`, got.length === want.length && got.every((k, i) => k === want[i]), got.length);
}
const one = buildLiquidityPairs(legs.map((l) => ({ ...l, group: "ALL" })), { sameBucketOnly: false, minAdvRatio: 0, maxTier: 3 });
check("no name limit in a group", one.totalPairs === (400 * 399) / 2 && one.cappedNames === 0, one.totalPairs);
process.exit(fails ? 1 : 0);
