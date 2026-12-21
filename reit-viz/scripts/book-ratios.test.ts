// The Book's long ÷ short charts (lib/bookRatios, docs/long-short-candidates-plan.md §3.1). Run from reit-viz/:
//   npx tsx --tsconfig tsconfig.json --test scripts/book-ratios.test.ts
import test, { before } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PASS, LEG_BARS, RATIO_MIN_BARS, SPARK_BARS, bothCall, callOf, cellsOf, legLogIndex, passes, ratioJudge, ratioPanel, scoreTile, shapeReads, sparkOf,
  tallies, tilePayload, type RatioCell, type RatioLegInput,
} from "../client/src/lib/bookRatios";
import { runRatioGrid } from "../client/src/lib/bookRatiosRun";
import { engineOnNode } from "../server/engine";

// The judges' moving averages are the engine's (one indicator library): they compute only where it is on.
before(async () => {
  await engineOnNode();
});

const DAY = 86_400_000;
const isoToDay = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY);
/** n business days from a Monday. */
function businessDays(n: number, from = "2023-01-02"): number[] {
  const out: number[] = [];
  for (let d = isoToDay(from); out.length < n; d++) {
    const dow = (((d + 4) % 7) + 7) % 7;
    if (dow !== 0 && dow !== 6) out.push(d);
  }
  return out;
}
/** Seeded noise, so a failure repeats. */
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
function prices(n: number, drift: number, seed: number, vol = 0.008, start = 50): number[] {
  const r = rng(seed);
  const out: number[] = [];
  let x = Math.log(start);
  for (let i = 0; i < n; i++) { out.push(Math.exp(x)); x += drift + vol * (r() + r() + r() + r() - 2) * 1.2; }
  return out;
}
const N = 700;
const DAYS = businessDays(N);
const leg = (label: string, drift: number, seed: number): RatioLegInput => ({ label, days: DAYS, closes: prices(N, drift, seed) });
const TODAY = "2026-12-21";

test("the panel is the union of the names' days, in log closes, cut at the as-of day", () => {
  const a: RatioLegInput = { label: "A", days: [10, 11, 12, 14], closes: [1, 2, NaN, 4] };
  const b: RatioLegInput = { label: "B", days: [11, 13, 14], closes: [5, 0, 7] };
  const dup: RatioLegInput = { label: "A", days: [99], closes: [9] };
  const p = ratioPanel([a, b, dup]);
  assert.deepEqual(p.labels, ["A", "B"]);
  assert.equal(p.dates.length, 3, "day 12 (NaN) and day 13 (0) are no bars; day 99 came from a duplicate label");
  assert.ok(Math.abs(p.series[0][1] - Math.log(2)) < 1e-12);
  assert.ok(Number.isNaN(p.series[1][0]));
  const cut = ratioPanel([a, b], 11);
  assert.equal(cut.dates.length, 2);
});

test("a call is Pair Rank's decided: the neutral band and the confidence floor", () => {
  assert.equal(callOf(0.3, 0.9, 0.1, 0.5), "up");
  assert.equal(callOf(-0.3, 0.9, 0.1, 0.5), "down");
  assert.equal(callOf(0.05, 0.9, 0.1, 0.5), "unclear");
  assert.equal(callOf(0.9, 0.4, 0.1, 0.5), "unclear");
  assert.equal(callOf(NaN, NaN, 0.1, 0.5), "unclear");
  assert.equal(bothCall("up", "up"), "up");
  assert.equal(bothCall("up", "down"), "unclear");
  assert.equal(bothCall("down", "down"), "down");
});

test("a long beating a short is up, the mirror is down, and the scores are opposite", () => {
  const judge = ratioJudge("trend");
  const panel = ratioPanel([leg("WIN", 0.0015, 1), leg("FLAT", 0, 2)]);
  const up = scoreTile(tilePayload(panel, ["WIN"], ["FLAT"], judge, "daily", TODAY)!);
  const down = scoreTile(tilePayload(panel, ["FLAT"], ["WIN"], judge, "daily", TODAY)!);
  const [cu] = cellsOf(["WIN"], ["FLAT"], judge, "daily", up, null);
  const [cd] = cellsOf(["FLAT"], ["WIN"], judge, "daily", down, null);
  assert.equal(cu.call, "up", `s ${cu.s} conf ${cu.conf}`);
  assert.equal(cd.call, "down");
  assert.ok(Math.abs(cu.s + cd.s) < 1e-6, `${cu.s} vs ${cd.s}`);
  assert.ok(cu.why.length > 0, "the judge says why");
});

test("pair p of the tile is long ⌊p ÷ S⌋ over short p mod S", () => {
  const judge = ratioJudge("trend");
  // Longs: one rising, one falling. Shorts: flat, flat, rising faster than the first long.
  const legs = [leg("L1", 0.0015, 11), leg("L2", -0.0015, 12), leg("S1", 0, 13), leg("S2", 0, 14), leg("S3", 0.003, 15)];
  const panel = ratioPanel(legs);
  const L = ["L1", "L2"], S = ["S1", "S2", "S3"];
  const cells = cellsOf(L, S, judge, "daily", scoreTile(tilePayload(panel, L, S, judge, "daily", TODAY)!), null);
  const at = (l: string, s: string) => cells.find((c) => c.long === l && c.short === s)!;
  assert.deepEqual(cells.map((c) => `${c.long}/${c.short}`), ["L1/S1", "L1/S2", "L1/S3", "L2/S1", "L2/S2", "L2/S3"]);
  assert.equal(at("L1", "S1").call, "up");
  assert.equal(at("L1", "S2").call, "up");
  assert.equal(at("L1", "S3").call, "down");
  assert.equal(at("L2", "S1").call, "down");
  assert.equal(at("L2", "S3").call, "down");
  const t = tallies(cells, L, S);
  assert.deepEqual(t.rows.map((r) => r.up), [2, 0]);
  assert.deepEqual(t.cols.map((c) => c.up), [1, 1, 0]);
  assert.equal(t.all.n, 6);
});

test("too little shared history is unclear, however it moves", () => {
  const judge = ratioJudge("trend");
  const short = RATIO_MIN_BARS - 20;
  const late: RatioLegInput = { label: "NEW", days: DAYS.slice(N - short), closes: prices(short, 0.01, 3) };
  const panel = ratioPanel([late, leg("FLAT", 0, 4)]);
  const [c] = cellsOf(["NEW"], ["FLAT"], judge, "daily", scoreTile(tilePayload(panel, ["NEW"], ["FLAT"], judge, "daily", TODAY)!), null);
  assert.equal(c.call, "unclear");
  assert.equal(c.thin, true);
});

test("the pass share: 8 of 10 passes at 80%, 7 doesn't; 9 of 11 passes, 8 doesn't; unclear counts against", () => {
  const cells = (up: number, unclear: number, down: number): RatioCell[] =>
    [...Array(up).fill("up"), ...Array(unclear).fill("unclear"), ...Array(down).fill("down")].map((call, j) => ({ long: "A", short: `S${j}`, call, s: 0, conf: 0, why: "", bars: 0, thin: false }));
  const row = (c: RatioCell[]) => tallies(c, ["A"], c.map((x) => x.short)).rows[0];
  assert.equal(passes(row(cells(8, 1, 1)), DEFAULT_PASS), true);
  assert.equal(passes(row(cells(7, 3, 0)), DEFAULT_PASS), false);
  assert.equal(passes(row(cells(9, 2, 0)), DEFAULT_PASS), true);
  assert.equal(passes(row(cells(8, 3, 0)), DEFAULT_PASS), false);
  assert.equal(passes(row(cells(10, 0, 0)), 1), true);
  assert.equal(passes({ up: 0, down: 0, n: 0 }, DEFAULT_PASS), false, "nothing judged never passes");
});

test("daily and weekly: up only when both are up", () => {
  const judge = ratioJudge("trend");
  const panel = ratioPanel([leg("WIN", 0.0015, 5), leg("FLAT", 0, 6)]);
  const d = scoreTile(tilePayload(panel, ["WIN"], ["FLAT"], judge, "daily", TODAY)!);
  const w = scoreTile(tilePayload(panel, ["WIN"], ["FLAT"], judge, "weekly", TODAY)!);
  const [both] = cellsOf(["WIN"], ["FLAT"], judge, "both", d, w);
  assert.equal(both.daily, "up");
  assert.equal(both.weekly, "up");
  assert.equal(both.call, "up");
  const flipped = { ...w, s: w.s.map((x) => -x) as Float32Array };
  const [mixed] = cellsOf(["WIN"], ["FLAT"], judge, "both", d, flipped);
  assert.equal(mixed.weekly, "down");
  assert.equal(mixed.call, "unclear");
});

test("a leg is its names' weighted average daily return, compounded, carrying over a thin bar", () => {
  // Two names, equal weight; B misses a day (a holiday in its market).
  const days = [1, 2, 3, 4, 5];
  const a = [100, 110, 99, 108.9, 108.9];
  const b = [50, 50, NaN, 55, 60.5];
  const panel = ratioPanel([{ label: "A", days, closes: a }, { label: "B", days, closes: b }]);
  const idx = legLogIndex(panel, [{ label: "A", weight: 1 }, { label: "B", weight: 1 }]);
  // Day 2: (+10% + 0%)/2. Day 3: only A has a return, half the weight: kept (minCover 0.5), A −10%.
  // Day 4: A +10%, B +10% from its own previous bar (day 2). Day 5: (0% + 10%)/2.
  let level = 0;
  const expect = [0];
  for (const r of [0.05, -0.1, 0.1, 0.05]) { level += Math.log1p(r); expect.push(level); }
  idx.forEach((v, t) => assert.ok(Math.abs(v - expect[t]) < 1e-12, `day ${t}: ${v} vs ${expect[t]}`));
  // By size: A three times B.
  const sized = legLogIndex(panel, [{ label: "A", weight: 3 }, { label: "B", weight: 1 }]);
  assert.ok(Math.abs(sized[1] - Math.log1p(0.075)) < 1e-12);
  // A thin bar (under the cover) carries the index and reads NaN.
  const thin = legLogIndex(panel, [{ label: "A", weight: 1 }, { label: "B", weight: 3 }]);
  assert.ok(Number.isNaN(thin[2]));
  assert.ok(Math.abs(thin[3] - (thin[1] + Math.log1p((3 * 0.1 + 1 * 0.1) / 4))) < 1e-12);
});

test("the small chart is the ratio rebased to 1 over the bars both legs have", () => {
  const a = Float64Array.from([0, 0.1, NaN, 0.3, 0.4].map((x) => x + 1));
  const b = Float64Array.from([1, 1, 1, NaN, 1.2]);
  const dates = ["d0", "d1", "d2", "d3", "d4"];
  const s = sparkOf(a, b, dates, 3);
  assert.deepEqual(s.dates, ["d0", "d1", "d4"]);
  assert.equal(s.values[0], 1);
  assert.ok(Math.abs(s.values[2] - Math.exp(1.4 - 1.2 - (1 - 1))) < 1e-12);
});

test("shape readings come from the engine: a straight rise has R² 1 and sits at its high", () => {
  const straight = Float64Array.from({ length: SPARK_BARS }, (_, k) => Math.exp(0.002 * k));
  const dipped = Float64Array.from({ length: SPARK_BARS }, (_, k) => (k < SPARK_BARS - 10 ? Math.exp(0.002 * k) : Math.exp(0.002 * (SPARK_BARS - 10)) * 0.95));
  const short = Float64Array.from([1, 1.1]);
  const [s, d, x] = shapeReads([straight, dipped, short], SPARK_BARS);
  assert.ok(Math.abs(s.r2 - 1) < 1e-6, String(s.r2));
  assert.ok(Math.abs(s.offHigh) < 1e-9, String(s.offHigh));
  assert.ok(Math.abs(s.chg - (Math.exp(0.002 * (SPARK_BARS - 1)) - 1)) < 1e-12);
  // The dip is 5% off a level one step above the last high: (e^0.002 × 0.95 − 1) × 100.
  assert.ok(Math.abs(d.offHigh - (Math.exp(0.002) * 0.95 - 1) * 100) < 1e-6, String(d.offHigh));
  assert.ok(Math.abs(x.chg - 0.1) < 1e-12);
  assert.ok(Number.isNaN(x.r2), "a short chart has no R²");
});

test("the whole grid: rows, columns, legs, missing names and the as-of cut", async () => {
  const legs = [leg("L1", 0.0015, 21), leg("L2", 0.0012, 22), leg("S1", 0, 23), leg("S2", -0.0005, 24)];
  const r = await runRatioGrid({
    legs,
    longs: [{ label: "L1", weight: 1 }, { label: "L2", weight: 1 }, { label: "GONE", weight: 1 }],
    shorts: [{ label: "S1", weight: 1 }, { label: "S2", weight: 1 }],
    judgeId: "trend", tf: "daily", today: TODAY,
  });
  assert.deepEqual(r.longs, ["L1", "L2"]);
  assert.deepEqual(r.missing, ["GONE"]);
  assert.equal(r.cells.length, 4);
  assert.ok(r.cells.every((c) => c.call === "up"), r.cells.map((c) => `${c.long}/${c.short} ${c.call} ${c.s.toFixed(2)}`).join(", "));
  assert.equal(r.sparks[0].length, SPARK_BARS);
  assert.ok(r.leg, "the leg chart");
  assert.equal(r.leg!.call, "up");
  assert.equal(r.leg!.values.length, LEG_BARS);
  assert.equal(r.lastDate, new Date(DAYS[N - 1] * DAY).toISOString().slice(0, 10));

  // As of a past day: every series cut there, the same as scoring the cut prices.
  const endDay = DAYS[500];
  const asOf = await runRatioGrid({ legs, longs: [{ label: "L1", weight: 1 }], shorts: [{ label: "S1", weight: 1 }], endDay, judgeId: "trend", tf: "daily", today: "2024-12-01" });
  const cutLegs = legs.map((l) => ({ label: l.label, days: DAYS.slice(0, 501), closes: (l.closes as number[]).slice(0, 501) }));
  const cut = await runRatioGrid({ legs: cutLegs, longs: [{ label: "L1", weight: 1 }], shorts: [{ label: "S1", weight: 1 }], judgeId: "trend", tf: "daily", today: "2024-12-01" });
  assert.equal(asOf.lastDate, new Date(endDay * DAY).toISOString().slice(0, 10));
  assert.equal(asOf.cells[0].s, cut.cells[0].s);
  assert.deepEqual([...asOf.sparks[0]], [...cut.sparks[0]]);
});
