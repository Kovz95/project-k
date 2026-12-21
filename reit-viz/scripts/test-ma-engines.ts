// Golden test: the MA Cross / DualMA sweep engine's moving averages (lib/maSweep.computeMA)
// must equal the chart / indicator engine's (lib/maEngine.computeMaByType) for every type,
// period and option set — bit-for-bit. Run: npx tsx scripts/test-ma-engines.ts
// Written 2026-10-30 before merging the two engines (plan §21); kept as the regression guard.
import { computeMA, MA_TYPES as SWEEP_TYPES } from "../client/src/lib/maSweep";
import { MA_TYPES as ENGINE_TYPES, type MaType } from "../client/src/lib/maEngine";
import { computeMaByType } from "../client/src/lib/engine/charts";
import { engineOnNode } from "../server/engine";

// Indicators are the alert engine's (client/src/lib/engine/charts): they compute only where it is on.
await engineOnNode();

// Deterministic pseudo-random walk (LCG) so the fixture never changes.
let seed = 20261030;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const N = 900;
const closes: number[] = []; const highs: number[] = []; const lows: number[] = [];
let p = 100;
for (let i = 0; i < N; i++) {
  p *= Math.exp((rnd() - 0.5) * 0.04);
  const h = p * (1 + rnd() * 0.01), l = p * (1 - rnd() * 0.01);
  closes.push(p); highs.push(h); lows.push(l);
}
// a series with a flat stretch (zero volatility → KAMA/FRAMA guards) and a short one
const flat = closes.map((v, i) => (i > 300 && i < 360 ? closes[300] : v));
const short = closes.slice(0, 25);

const periods = [2, 3, 5, 9, 10, 14, 20, 21, 50, 63, 100, 200];
const optionSets: Array<{ label: string; opts: any }> = [
  { label: "defaults", opts: undefined },
  { label: "hl", opts: { highs, lows } },
  { label: "t3 vf .5", opts: { t3VolumeFactor: 0.5 } },
  { label: "alma .6/4", opts: { almaOffset: 0.6, almaSigma: 4 } },
  { label: "lsma off 2", opts: { lsmaOffset: 2 } },
  { label: "frama fc3 sc100", opts: { highs, lows, framaFC: 3, framaSC: 100 } },
];

let checks = 0, fails = 0;
const same = (a: (number | null)[], b: (number | null)[]) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (x === null || y === null) { if (x !== y) return false; continue; }
    if (Number.isNaN(x) && Number.isNaN(y)) continue;
    if (x !== y) return false;
  }
  return true;
};
// Same SET of types (the sweep lists HMA before WMA for its own dropdown order — that is UI order, not math).
if ([...SWEEP_TYPES].sort().join() !== [...ENGINE_TYPES].sort().join()) { console.log("type sets differ:", SWEEP_TYPES.join(), "vs", ENGINE_TYPES.join()); fails++; }
checks++;
for (const series of [closes, flat, short]) {
  const seriesOpts = series === closes ? optionSets : [optionSets[0], { label: "hl", opts: { highs: highs.slice(0, series.length), lows: lows.slice(0, series.length) } }];
  for (const t of SWEEP_TYPES) for (const per of periods) for (const o of seriesOpts) {
    checks++;
    const a = computeMA(series, per, t, o.opts);
    const b = computeMaByType(series, per, t as MaType, o.opts);
    if (!same(a, b)) { fails++; if (fails < 12) console.log(`DIFF ${t} p=${per} ${o.label} n=${series.length}`); }
  }
}
console.log(`${checks - fails}/${checks} identical${fails ? ` — ${fails} differ` : ""}`);
process.exit(fails ? 1 : 0);
