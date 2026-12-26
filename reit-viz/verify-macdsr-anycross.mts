// MACD S/R either-direction cross (tech.macdsr_cross_any) — catalog + chart hand-off probe.
//   npx tsx --tsconfig tsconfig.json verify-macdsr-anycross.mts
import { getCatalogSignal, type SeriesBundle } from "@/lib/universalSignalCatalog";
import { universalChartConfig } from "@/lib/universalChartHandoff";
let pass = 0, fail = 0;
const check = (ok: boolean, label: string, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? "  — " + extra : ""}`); };
function dates(n: number): string[] { const out: string[] = []; const d = new Date(Date.UTC(2019, 0, 2)); while (out.length < n) { const w = d.getUTCDay(); if (w !== 0 && w !== 6) out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); } return out; }
function lcg(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function walk(n: number, vol = 0.01, seed = 7, start = 100): number[] { const r = lcg(seed); const o = [start]; for (let i = 1; i < n; i++) o.push(o[i - 1] * (1 + (r() - 0.5) * 2 * vol)); return o; }
for (const seed of [13, 21, 34]) {
  const n = 600; const closes = walk(n, 0.02, seed);
  const b: SeriesBundle = { subject: "X", dates: dates(n), closes };
  const one = getCatalogSignal("tech.macdsr_cross")!, any = getCatalogSignal("tech.macdsr_cross_any")!;
  for (const p of any.paramPresets.map((x) => x.params)) {
    const up = one.detect(b, p, "long"), dn = one.detect(b, p, "short");
    const both = [...new Set([...up, ...dn])].sort((x, y) => x - y);
    const aL = any.detect(b, p, "long"), aS = any.detect(b, p, "short");
    check(aL.join() === both.join() && aS.join() === both.join() && up.length > 0 && dn.length > 0, `seed ${seed} ${JSON.stringify(p)}: any == up ∪ down`, `${up.length}+${dn.length}=${aL.length}`);
    check(aL.every((i, k) => k === 0 || i > aL[k - 1]), `seed ${seed}: strictly increasing`);
  }
}
{
  const cfg = universalChartConfig("tech.macdsr_cross_any", "ema12269", "AVB", "single");
  const ids = cfg.indicators.map((i: any) => i.id ?? i.kind);
  check(ids.includes("macdsr") && ids.includes("macdsrosc"), "chart hand-off for the any-cross signal = macdsr overlay + macdsrosc pane", ids.join());
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
