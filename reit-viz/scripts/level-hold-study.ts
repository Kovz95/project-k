// Do major levels (lib/majorLevels) hold price better than a random line the same distance
// away? Point-in-time: levels as known every 42 bars, outcome from later bars only.
//   touched = price gets within 0.25 ATR of the line in the next 63 bars
//   held    = then closes 2 ATR back away before closing 1 ATR beyond (within 42 bars)
// The random lines are drawn from other stocks in the same month, ten times over: one
// draw alone once showed +3.5 points (t 2.6) for 3+ turns that ten draws cut to +1.8 (t 1).
// Re-run after any change to the rules: npx tsx --tsconfig tsconfig.json scripts/level-hold-study.ts
// Reads data/yahoo-cache (today's names, so past failures are missing).
import fs from "node:fs";
import { MAJOR_DEFAULTS, type MajorSide } from "@/lib/majorLevels";
import { majorLevelsAt, majorReadsAt, majorSeries, type MajorSeries } from "@/lib/engine/charts";
import { engineOnNode } from "../server/engine";

// The levels are the engine's (one-indicator-library step 8 part 2).
await engineOnNode();

const DIR = "data/yahoo-cache/";
let seed = 7;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

function outcome({ bars: b }: MajorSeries, m: number, p: number, a: number, support: boolean): number | null {
  const n = b.closes.length;
  let at = -1;
  for (let i = m + 1; i <= Math.min(n - 1, m + 63); i++) if (support ? b.lows[i] <= p + 0.25 * a : b.highs[i] >= p - 0.25 * a) { at = i; break; }
  if (at < 0) return null;
  for (let i = at; i <= Math.min(n - 1, at + 42); i++) {
    const beyond = support ? p - b.closes[i] : b.closes[i] - p;
    if (beyond >= a) return 0;
    if (beyond <= -2 * a) return 1;
  }
  return null;
}

interface Obs { ym: string; held: number | null }
const GROUPS: [string, (s: MajorSide) => boolean][] = [
  ["any major level", () => true],
  ["2+ turns", (s) => s.turns.length >= 2],
  ["3+ turns", (s) => s.turns.length >= 3],
  ["1-year high / low", (s) => s.sources.includes("yearHigh") || s.sources.includes("yearLow")],
  ["record high / low", (s) => s.sources.includes("recordHigh") || s.sources.includes("recordLow")],
  ["edge of an open base", (s) => s.sources.includes("baseTop") || s.sources.includes("baseBottom")],
];
const DRAWS = 10;
const real = GROUPS.map(() => [] as Obs[]), dist = GROUPS.map(() => [] as number[]);
const pool = new Map<string, { s: MajorSeries; m: number }[]>(), todo: { g: number[]; ym: string; atrs: number; support: boolean }[] = [];
let decisions = 0, missing = 0, names = 0;
for (const f of fs.readdirSync(DIR)) {
  const d = JSON.parse(fs.readFileSync(DIR + f, "utf8"));
  if (!d.closes || d.closes.length < 1800) continue;
  const ok = (d.closes as number[]).map((_, i) => i).filter((i) => [d.highs[i], d.lows[i], d.closes[i]].every((x) => Number.isFinite(x) && x > 0));
  const pick = <T,>(a: T[]) => ok.map((i) => a[i]);
  const s = majorSeries({ times: pick<string>(d.dates), highs: pick<number>(d.highs), lows: pick<number>(d.lows), closes: pick<number>(d.closes) });
  const n = ok.length;
  names++;
  const ms: number[] = [];
  for (let m = n - 110; m >= Math.max(1300, n - 2310); m -= 42) ms.push(m);
  majorReadsAt(s, ms); // every bar read in one engine call
  for (const m of ms) {
    const q = majorLevelsAt(s, m);
    if (!q) continue;
    decisions++;
    const ym = String(s.bars.times[m]).slice(0, 7);
    (pool.get(ym) ?? pool.set(ym, []).get(ym)!).push({ s, m });
    for (const support of [true, false]) {
      const x = support ? q.support : q.resistance;
      if (!x) { missing++; continue; }
      const g = GROUPS.map(([, is], i) => (is(x) ? i : -1)).filter((i) => i >= 0);
      for (const i of g) dist[i].push(x.distPct);
      if (x.distAtr < 0.5 || x.distAtr > 8) continue; // start away from it, so a touch is a real visit
      const held = outcome(s, m, x.price, q.atr, support);
      for (const i of g) real[i].push({ ym, held });
      todo.push({ g, ym, atrs: x.distAtr, support });
    }
  }
}
const drawn = Array.from({ length: DRAWS }, () => {
  const random = GROUPS.map(() => [] as Obs[]);
  for (const x of todo) {
    const same = pool.get(x.ym)!, { s, m } = same[Math.floor(rnd() * same.length)], c = s.bars.closes[m], a = majorLevelsAt(s, m)!.atr; // read already
    const held = outcome(s, m, x.support ? c - x.atrs * a : c + x.atrs * a, a, x.support);
    for (const i of x.g) random[i].push({ ym: x.ym, held });
  }
  return random;
});
const mean = (v: number[]) => v.reduce((a, x) => a + x, 0) / v.length;
const heldOf = (o: Obs[]) => o.filter((x) => x.held != null).map((x) => x.held!);
const byMonth = (o: Obs[]) => { const m = new Map<string, number[]>(); for (const x of o) if (x.held != null) (m.get(x.ym) ?? m.set(x.ym, []).get(x.ym)!).push(x.held); return m; };
console.log(`${names} names, ${decisions} dates, rules ${JSON.stringify(MAJOR_DEFAULTS)}; no level on ${((missing / (2 * decisions)) * 100).toFixed(1)}% of sides`);
console.log("nearest level is".padEnd(24), "share  typical %  touched   held  random    diff  t (by month, average draw)");
GROUPS.forEach(([name], i) => {
  const mine = heldOf(real[i]), months = byMonth(real[i]), rates: number[] = [], ts: number[] = [];
  for (const random of drawn) {
    rates.push(mean(heldOf(random[i])));
    const other = byMonth(random[i]);
    const ds = [...months].filter(([ym, v]) => v.length >= 5 && (other.get(ym)?.length ?? 0) >= 5).map(([ym, v]) => mean(v) - mean(other.get(ym)!));
    const mu = mean(ds);
    ts.push(mu / (Math.sqrt(mean(ds.map((d) => (d - mu) ** 2)) / (ds.length - 1))));
  }
  const med = [...dist[i]].sort((x, y) => x - y)[dist[i].length >> 1];
  console.log(name.padEnd(24), `${((dist[i].length / (2 * decisions)) * 100).toFixed(0)}%`.padStart(5), `${med.toFixed(1)}%`.padStart(10), String(mine.length).padStart(8), `${(mean(mine) * 100).toFixed(1)}%`.padStart(6), `${(mean(rates) * 100).toFixed(1)}%`.padStart(7), ((mean(mine) - mean(rates)) * 100).toFixed(1).padStart(7), mean(ts).toFixed(1).padStart(6));
});
