// shared/seasonalScan isoAddDays fast path == the Date implementation it replaced, exhaustively:
// every valid date 1960-01-01 … 2060-12-31 × offsets −400 … +400, plus invalid days of month,
// fractional offsets, odd formats and far years (all must match, including throwing).
// Run: npx tsx scripts/test-iso-add-days.ts
import { isoAddDays } from "../shared/seasonalScan";

function oldIsoAddDays(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
const run = (f: (a: string, b: number) => string, a: string, b: number) => { try { return f(a, b); } catch (e) { return `THROW:${(e as Error).name}`; } };

let n = 0, bad = 0;
const fail = (iso: string, k: number, want: string, got: string) => { if (bad++ < 10) console.log(`  FAIL ${iso} ${k >= 0 ? "+" : ""}${k}: want ${want} got ${got}`); };
const t0 = Date.now();
for (let t = Date.UTC(1960, 0, 1); t <= Date.UTC(2060, 11, 31); t += 864e5) {
  const iso = new Date(t).toISOString().slice(0, 10);
  for (let k = -400; k <= 400; k++) {
    const want = oldIsoAddDays(iso, k), got = isoAddDays(iso, k);
    n++;
    if (want !== got) fail(iso, k, want, got);
  }
}
console.log(`1. valid dates × offsets: ${n.toLocaleString()} checked, ${bad} mismatches (${((Date.now() - t0) / 1000).toFixed(1)} s)`);

const edge: Array<[string, number]> = [];
for (const y of [2019, 2020, 2021, 2024, 1900, 2000, 2100])
  for (let m = 1; m <= 12; m++) for (const d of [28, 29, 30, 31, 32, 0]) for (const k of [-366, -1, 0, 1, 30, 365]) edge.push([`${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`, k]);
for (const k of [0.5, 1.5, -0.5, 2.999, NaN, Infinity]) edge.push(["2021-03-14", k]);
for (const s of ["2021-3-14", "20210314", "2021/03/14", "abcd-ef-gh", "", "0999-12-31", "9999-12-31", "1000-01-01"]) for (const k of [0, 1, -1]) edge.push([s, k]);
let eb = 0;
for (const [iso, k] of edge) {
  const want = run(oldIsoAddDays, iso, k), got = run(isoAddDays, iso, k);
  if (want !== got) { eb++; if (eb <= 10) console.log(`  FAIL edge ${JSON.stringify(iso)} ${k}: want ${want} got ${got}`); }
}
console.log(`2. edge cases (invalid days, fractions, formats, year limits): ${edge.length} checked, ${eb} mismatches`);

// Speed.
const s0 = performance.now(); for (let i = 0; i < 2e6; i++) oldIsoAddDays("2018-11-21", i % 400); const s1 = performance.now();
for (let i = 0; i < 2e6; i++) isoAddDays("2018-11-21", i % 400); const s2 = performance.now();
console.log(`3. speed, 2M calls: Date ${Math.round(s1 - s0)} ms → fast ${Math.round(s2 - s1)} ms`);

const failures = bad + eb;
console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
