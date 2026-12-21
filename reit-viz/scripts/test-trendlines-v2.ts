// Trendlines v2 read on each bar (client/src/lib/tvTrendlines.ts tvTrendlineReadings). Run from reit-viz/:
//   npx tsx --tsconfig tsconfig.json --test scripts/test-trendlines-v2.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeTvTrendlines, tvLineValueAt, tvTrendlineReadings, type TvBars } from "@/lib/tvTrendlines";

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function walk(seed: number, n: number): Required<TvBars> {
  const r = rng(seed), closes = [50], highs = [50.5], lows = [49.5];
  while (closes.length < n) { const o = closes.at(-1)!, c = o * Math.exp(0.02 * (r() + r() + r() - 1.5) * 1.6); closes.push(c); highs.push(Math.max(o, c) * (1 + 0.006 * r())); lows.push(Math.min(o, c) * (1 - 0.006 * r())); }
  return { closes, highs, lows };
}
const head = (b: Required<TvBars>, n: number): TvBars => ({ closes: b.closes.slice(0, n), highs: b.highs.slice(0, n), lows: b.lows.slice(0, n) });
const same = (a: number, b: number) => (Number.isNaN(a) ? Number.isNaN(b) : a === b);

test("each bar's reading is what Charts draws on the bars up to it: its breaks on that bar and its nearest lines", () => {
  const gaps = walk(8, 500);
  gaps.closes[60] = NaN;
  gaps.highs[200] = NaN;
  let breaks = 0;
  for (const bars of [walk(7, 500), gaps]) {
    for (const cfg of [{}, { pivotPeriod: 5, pivotCount: 6 }, { pivotPeriod: 3, pivotCount: 2 }]) {
      const r = tvTrendlineReadings(bars, cfg);
      breaks += r.breakUp.filter((v) => v === 1).length + r.breakDown.filter((v) => v === 1).length;
      for (let n = 1; n <= bars.closes.length; n += 3) {
        const t = n - 1, at = computeTvTrendlines(head(bars, n), cfg);
        const up = at.breaks.some((b) => b.idx === t && b.direction === "up") ? 1 : 0;
        const down = at.breaks.some((b) => b.idx === t && b.direction === "down") ? 1 : 0;
        const sup = Math.max(-Infinity, ...at.lines.filter((l) => l.kind === "support").map((l) => tvLineValueAt(l, t)));
        const res = Math.min(Infinity, ...at.lines.filter((l) => l.kind === "resistance").map((l) => tvLineValueAt(l, t)));
        const msg = `${JSON.stringify(cfg)} bar ${t}`;
        assert.equal(r.breakUp[t], up, `${msg}: break up`);
        assert.equal(r.breakDown[t], down, `${msg}: break down`);
        assert.ok(same(r.support[t], Number.isFinite(sup) ? sup : NaN), `${msg}: support ${r.support[t]} vs ${sup}`);
        assert.ok(same(r.resistance[t], Number.isFinite(res) ? res : NaN), `${msg}: resistance ${r.resistance[t]} vs ${res}`);
      }
    }
  }
  assert.ok(breaks >= 20, `only ${breaks} breaks: the test reads too few`);
});

test("the drawing is unchanged: computeTvTrendlines gives the same lines and breaks as the readings' walk", () => {
  const bars = walk(9, 800);
  const all = computeTvTrendlines(bars);
  const r = tvTrendlineReadings(bars);
  const t = bars.closes.length - 1;
  assert.deepEqual(r.breakUp.flatMap((v, i) => (v ? [i] : [])), [...new Set(all.breaks.filter((b) => b.direction === "up").map((b) => b.idx))]);
  assert.deepEqual(r.breakDown.flatMap((v, i) => (v ? [i] : [])), [...new Set(all.breaks.filter((b) => b.direction === "down").map((b) => b.idx))]);
  const sup = all.lines.filter((l) => l.kind === "support").map((l) => tvLineValueAt(l, t));
  if (sup.length) assert.equal(r.support[t], Math.max(...sup));
});
