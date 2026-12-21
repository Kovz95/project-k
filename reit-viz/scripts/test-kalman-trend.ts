// Kalman Trend as Charts draws it (lib/engine/charts computeKalmanTrend, the engine's kalman_trend* since one-indicator-
// library step 8 part 2). Run from reit-viz/:
//   npx tsx --tsconfig tsconfig.json --test scripts/test-kalman-trend.ts
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { KALMAN_FIRST, type TimePoint } from "@/lib/adaptiveModels";
import { computeKalmanTrend } from "@/lib/engine/charts";
import { engineOnNode } from "../server/engine";

before(async () => {
  assert.ok(await engineOnNode(), "the engine starts");
});

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function walk(seed: number, n: number): TimePoint[] {
  const r = rng(seed), out: TimePoint[] = [];
  let p = 100;
  for (let i = 0; i < n; i++) { p *= Math.exp(0.015 * (r() + r() + r() - 1.5) * 2); out.push({ time: String(i), value: p }); }
  return out;
}
const LINES = ["trend", "upper", "lower", "slopePct"] as const;

test("each bar reads what the closes up to it give: the noise is known at that bar, not over the whole series", () => {
  const gaps = walk(2, 400).map((p, i) => ([3, 40, 41, 200].includes(i) ? { ...p, value: 0 } : i === 120 ? { ...p, value: NaN } : p));
  for (const closes of [walk(1, 400), gaps]) {
    for (const [w, band] of [[60, 2], [10, 3]]) {
      const whole = computeKalmanTrend(closes, w, band);
      for (const n of [10, 11, 12, 30, 42, 121, 250, 400]) {
        const part = computeKalmanTrend(closes.slice(0, n), w, band);
        for (const line of LINES) {
          const at = new Map(whole[line].map((p) => [p.time, p.value]));
          const last = part[line].at(-1);
          if (!last) continue;
          const a = at.get(last.time)!;
          assert.ok(Math.abs(a - last.value) <= 1e-12 * Math.max(1, Math.abs(a)), `${line} ${w}/${band} at ${last.time}: ${a} on the whole series, ${last.value} on the closes up to it`);
        }
      }
    }
  }
});

test("the filter starts on the 10th close above 0, at that close, with no slope", () => {
  const closes = walk(3, 40).map((p, i) => (i === 4 ? { ...p, value: 0 } : p));
  const r = computeKalmanTrend(closes, 60, 2);
  assert.equal(KALMAN_FIRST, 10);
  assert.equal(r.trend[0].time, "10");
  assert.ok(Math.abs(r.trend[0].value - closes[10].value) < 1e-9 * closes[10].value);
  assert.equal(r.slopePct[0].value, 0);
  assert.equal(computeKalmanTrend(closes.slice(0, 10), 60, 2).trend.length, 0, "nine closes above 0 make no reading");
});
