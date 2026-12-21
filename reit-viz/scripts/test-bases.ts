// Bases (lib/bases, docs/bases-indicator.md). Run from reit-viz/:
//   npx tsx --tsconfig tsconfig.json --test scripts/test-bases.ts
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { computeBasesMtf, mergeSameBase, type TfBase } from "../client/src/lib/bases";
import { chartsEngine, computeBases } from "../client/src/lib/engine/charts";
import { engineOnNode } from "../server/engine";

// The walk is the engine's (bases, one-indicator-library step 8 part 2), which computes where it is on.
before(async () => {
  assert.ok(await engineOnNode(), "the engine started");
  chartsEngine(true);
});

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const weekdays = (n: number) => {
  const out: string[] = []; const d = new Date(Date.UTC(2018, 0, 1));
  while (out.length < n) { if (d.getUTCDay() % 6 !== 0) out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
};
const walk = (n: number, seed: number, vol = 0.015) => { const r = rng(seed); let p = 100; return Array.from({ length: n }, () => (p *= Math.exp((r() - 0.5) * 2 * vol))); };
/** Multiplies `len` bars of step `drift` ± noise onto the last price. */
const leg = (from: number, len: number, drift: number, r: () => number, vol = 0.01) => { let p = from; return Array.from({ length: len }, () => (p *= Math.exp(drift + (r() - 0.5) * 2 * vol))); };
/** A box: swings between `lo` and `hi`, with enough bar-to-bar movement to look like trading. */
const box = (len: number, lo: number, hi: number, r: () => number) => Array.from({ length: len }, (_, i) => (lo + hi) / 2 + ((hi - lo) / 2) * Math.max(-1, Math.min(1, 0.8 * Math.sin(i / 8) + (r() - 0.5) * 0.4)));

test("a rally, a long flat stretch and a breakout give one base that breaks up", () => {
  const r = rng(3);
  const closes = [...leg(60, 200, 0.0027, r), ...box(260, 100, 110, r), ...leg(112, 120, 0.004, r)];
  const { bases } = computeBases(closes, { minBars: 126 });
  assert.equal(bases.length, 1);
  const b = bases[0];
  assert.equal(b.status, "up");
  assert.ok(Math.abs(b.breakIdx! - 460) <= 6, `broke at ${b.breakIdx}`);
  assert.ok(b.startIdx >= 180 && b.startIdx <= 240, `started at ${b.startIdx}`);
  assert.ok(b.bottom > 97 && b.top < 113, `${b.bottom}–${b.top}`);
});

test("a steady climb and a V are not bases", () => {
  const r = rng(5);
  assert.equal(computeBases(leg(50, 600, 0.0015, r, 0.004), { minBars: 126 }).bases.length, 0);
  assert.equal(computeBases([...leg(100, 200, -0.004, r), ...leg(45, 200, 0.004, r)], { minBars: 126 }).bases.length, 0);
});

test("still inside the box at the last bar = open, with no break", () => {
  const r = rng(9);
  const b = computeBases([...leg(60, 200, 0.0027, r), ...box(200, 100, 110, r)], { minBars: 126 }).bases.at(-1)!;
  assert.equal(b.status, "open");
  assert.equal(b.endIdx, 399);
  assert.equal(b.breakIdx, null);
});

test("a break that comes straight back is a failed break, and the base goes on", () => {
  const r = rng(9);
  const closes = [...leg(60, 200, 0.0027, r), ...box(220, 100, 110, r), 113, 113.5, 113, 109, ...box(60, 100, 110, r)];
  const { bases, events } = computeBases(closes, { minBars: 126 });
  const b = bases.at(-1)!;
  assert.equal(b.status, "open");
  assert.equal(b.failedBreaks, 1);
  assert.ok(b.top < 111, "taking in the excursion would make the box too tall, so it keeps its edges");
  assert.deepEqual(events.map((e) => e.kind), ["confirmed", "up", "failed"]);
});

test("a run well clear of the box is a real breakout even if price comes back", () => {
  const r = rng(9);
  const closes = [...leg(60, 200, 0.0027, r), ...box(220, 100, 110, r), 113, 117, 118, 112, ...box(40, 100, 110, r)];
  const { bases } = computeBases(closes, { minBars: 126 });
  assert.equal(bases[0].status, "up");
  assert.equal(bases[0].breakIdx, 420);
});

test("repeated trips outside add up: a box price keeps leaving doesn't stay open", () => {
  const r = rng(9);
  const trip = [113, 113.5, 113, 113.2, 112.8, 109];
  const closes = [...leg(60, 200, 0.0027, r), ...box(220, 100, 110, r), ...Array.from({ length: 8 }, () => trip).flat(), ...box(40, 100, 110, r)];
  const b = computeBases(closes, { minBars: 126 }).bases[0];
  assert.equal(b.status, "up");
  assert.ok(b.failedBreaks >= 2 && b.failedBreaks <= 5, `${b.failedBreaks} failed breaks first`);
});

test("nothing is decided with later bars: truncated history gives the same events", () => {
  let events = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const closes = walk(900, seed);
    const cfg = { minBars: 60, maxTightness: 0.6 };
    const full = computeBases(closes, cfg).events;
    events += full.length;
    for (let t = 60; t <= 900; t += 37) {
      assert.deepEqual(computeBases(closes.slice(0, t), cfg).events, full.filter((e) => e.idx < t), `seed ${seed}, first ${t} bars`);
    }
  }
  assert.ok(events > 10, `${events} events checked`);
});

test("bases never overlap, meet the length and height limits, and don't depend on the price level", () => {
  for (const seed of [11, 12, 13, 14]) {
    const closes = walk(2000, seed);
    const { bases } = computeBases(closes, { minBars: 60, maxTightness: 0.6, maxHeightPct: 25 });
    bases.forEach((b, i) => {
      assert.ok(b.bars >= 60 && b.heightPct <= 25.0001);
      if (i) assert.ok(b.startIdx > bases[i - 1].endIdx);
      if (b.breakIdx != null) assert.equal(b.breakIdx, b.endIdx + 1);
    });
    const scaled = computeBases(closes.map((c) => c * 37), { minBars: 60, maxTightness: 0.6, maxHeightPct: 25 }).bases;
    assert.deepEqual(scaled.map((b) => [b.startIdx, b.endIdx, b.status]), bases.map((b) => [b.startIdx, b.endIdx, b.status]));
  }
});

test("a series around zero has no bases", () => {
  const r = rng(21);
  assert.equal(computeBases(Array.from({ length: 400 }, () => (r() - 0.5) * 2), { minBars: 60 }).bases.length, 0);
});

test("weekly bases come from closed weeks, mapped onto the daily bars", () => {
  const r = rng(31);
  const closes = [...leg(60, 200, 0.0027, r), ...box(400, 100, 110, r)];
  const dates = weekdays(closes.length);
  const find = (c: number[]) => computeBasesMtf(dates.slice(0, c.length), c, ["hourly", "daily", "weekly", "monthly"]);
  const weekly = find(closes).filter((b) => b.tf === "weekly");
  assert.equal(weekly.length, 1);
  assert.equal(weekly[0].status, "open");
  assert.equal(weekly[0].endIdx, closes.length - 1);
  assert.ok(!find(closes).some((b) => b.tf === "hourly"), "a daily chart has no hourly bases");
  // 600 weekdays from a Monday end on a Friday; a jump in the following week only counts once that week is over.
  const jump = Array.from({ length: 5 }, () => 125);
  const mid = computeBasesMtf(weekdays(603), [...closes, ...jump.slice(0, 3)], ["weekly"]);
  assert.equal(mid.at(-1)!.status, "open", "a week in progress can't break a weekly base");
  const after = computeBasesMtf(weekdays(606), [...closes, ...jump, 126], ["weekly"]);
  assert.equal(after.at(-1)!.status, "up");
  assert.equal(after.at(-1)!.breakIdx, 604, "stamped on that week's last day");
});

test("the same stretch on two time frames is one box", () => {
  const b = (tf: TfBase["tf"], startIdx: number, endIdx: number): TfBase => ({ tf, startIdx, endIdx, confirmedIdx: endIdx, top: 110, bottom: 100, bars: 1, heightPct: 10, tightness: 0.4, status: "open", breakIdx: null, failedBreaks: 0 });
  const out = mergeSameBase([b("monthly", 95, 400), b("daily", 110, 400), b("weekly", 0, 400), b("daily", 0, 90)]);
  assert.deepEqual(out.map((x) => [x.tf, x.startIdx, x.also ?? []]), [["daily", 110, ["monthly"]], ["daily", 0, []], ["weekly", 0, []]]);
});
