// The optimizers' forward returns and date presets (client/src/lib/forwardReturns.ts), on hand numbers.
// Two faults fixed on 2026-12-25 are held here:
//  - "Relative to peers" changed nothing in Optimize: computeForwardProfile took the benchmark and never read it;
//  - a date preset stepped its trading-day count back in calendar days, so "10y" read about 6.9 years.
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json --test scripts/forward-returns.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { DATE_PRESETS, FORWARD_HORIZONS, computeForwardProfile, createDateRangeFromPreset, summarizeSignals } from "@/lib/forwardReturns";
import { buildSignalProfile } from "@/lib/signalUtils";
import { benchmarkOnBars } from "@/lib/peerBenchmark";

const near = (a: number | null | undefined, b: number, what: string) => assert.ok(typeof a === "number" && Math.abs(a - b) < 1e-12, `${what}: ${a} is not ${b}`);
/** 200 bars: the price climbs 1% a bar, the benchmark half that. */
const price = Array.from({ length: 200 }, (_, i) => 100 * 1.01 ** i);
const bench = Array.from({ length: 200 }, (_, i) => 50 * 1.005 ** i);

test("a forward return on the absolute basis is the price's own", () => {
  for (const b of [undefined, null] as const) {
    const p = computeForwardProfile(price, 10, 0.05, "buy", null, 0, b);
    for (const { days, label } of FORWARD_HORIZONS) near(p.returns[label], 1.01 ** days - 1, label);
    assert.equal(p.hitTarget["1W"], true, "5% is reached within five 1% bars");
  }
});

test("on the relative basis it is less the benchmark's return over the same bars; the path stays the price's own", () => {
  const abs = computeForwardProfile(price, 10, 0.05, "buy", null, 0, null);
  const rel = computeForwardProfile(price, 10, 0.05, "buy", null, 0, bench);
  for (const { days, label } of FORWARD_HORIZONS) {
    near(rel.returns[label], 1.01 ** days - 1 - (1.005 ** days - 1), label);
    assert.ok(rel.returns[label]! < abs.returns[label]!, "the benchmark rose, so less than the price's own");
  }
  assert.deepEqual([rel.peakReturn, rel.troughReturn, rel.hitTarget, rel.hitBand], [abs.peakReturn, abs.troughReturn, abs.hitTarget, abs.hitBand]);
  // A name read against itself has no relative return, and a sell signal's is signed the same way.
  const self = computeForwardProfile(price, 10, 0.05, "sell", null, 0, price);
  for (const { label } of FORWARD_HORIZONS) near(self.returns[label], 0, label);
  // Too near the end for a horizon: no return, as before.
  const late = computeForwardProfile(price, 190, 0.05, "buy", null, 0, bench);
  assert.deepEqual([late.returns["1W"] != null, late.returns["2W"], late.returns["6M"]], [true, null, null]);
});

test("without a benchmark value at the signal, or at the horizon's end, the return stays the price's own", () => {
  const gap = bench.slice();
  gap[10] = NaN;
  const p = computeForwardProfile(price, 10, 0.05, "buy", null, 0, gap);
  near(p.returns["1M"], 1.01 ** 21 - 1, "no value at the signal");
  const hole = bench.slice();
  hole[10 + 21] = NaN;
  const q = computeForwardProfile(price, 10, 0.05, "buy", null, 0, hole);
  near(q.returns["1M"], 1.01 ** 21 - 1, "no value at the 1M end");
  near(q.returns["2M"], 1.01 ** 42 - 1 - (1.005 ** 42 - 1), "the other horizons are relative");
});

test("Optimize's relative return is Evaluate's (lib/signalUtils), horizon for horizon", () => {
  let seed = 3;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let a = 100, b = 40;
  const px = Array.from({ length: 400 }, () => (a *= 1 + (rnd() - 0.5) * 0.04));
  const bm = Array.from({ length: 400 }, () => (b *= 1 + (rnd() - 0.5) * 0.02));
  for (const side of ["buy", "sell"] as const) {
    for (const at of [0, 57, 200]) {
      const opt = computeForwardProfile(px, at, 0.05, side, null, 0, bm);
      const ev = buildSignalProfile(px, at, 0.05, side, null, null, bm);
      // The two share four horizons (Evaluate's are percent, with 1Y for 2M).
      for (const h of ["1W", "2W", "1M", "3M", "6M"]) {
        assert.ok(Math.abs(opt.returns[h as "1W"]! * 100 - (ev.returns[h] as number)) < 1e-9, `${side} at ${at}, ${h}`);
      }
    }
  }
});

test("a summary's averages and win rate follow the basis; its target rate doesn't", () => {
  const at = [5, 20, 40];
  const sum = (b: number[] | null) => summarizeSignals(at.map((i) => computeForwardProfile(price, i, 0.05, "buy", null, 0, b)), "buy");
  const [abs, rel] = [sum(null), sum(bench)];
  near(rel.avgReturn["1M"], abs.avgReturn["1M"] - (1.005 ** 21 - 1), "average");
  assert.deepEqual(rel.hitRate, abs.hitRate);
  // Against a benchmark that rises faster, every signal lost: the win rate says so.
  const fast = Array.from({ length: 200 }, (_, i) => 50 * 1.02 ** i);
  assert.deepEqual([abs.winRate["1M"], sum(fast).winRate["1M"]], [1, 0]);
});

test("benchmarkOnBars: the peers' series on a name's own days, a missing day carried", () => {
  const peers = [10, 11, NaN, 13, 14, NaN, NaN, 17];
  assert.deepEqual(benchmarkOnBars(peers, [0, 1, 2, 3, 7]), [10, 11, 11, 13, 17]);
  assert.deepEqual(benchmarkOnBars(peers, [5, 6, 7]), [NaN, NaN, 17], "nothing to carry before the first value");
  assert.deepEqual(benchmarkOnBars(peers, [1, -1, 4]), [11, 11, 14], "a day off the date axis");
  assert.deepEqual(benchmarkOnBars(new Float64Array(peers), [3, 4]), [13, 14], "a typed array too");
});

test("a date preset is calendar time: 10Y is ten years to the day", () => {
  const now = new Date("2026-12-25T19:30:00Z");
  const r = (p: Parameters<typeof createDateRangeFromPreset>[0]) => createDateRangeFromPreset(p, now);
  assert.deepEqual(r("10y"), { start: "2016-12-25", end: "2026-12-25" });
  assert.deepEqual(r("1y"), { start: "2025-12-25", end: "2026-12-25" });
  assert.deepEqual(r("3y"), { start: "2023-12-25", end: "2026-12-25" });
  assert.deepEqual(r("5y"), { start: "2021-12-25", end: "2026-12-25" });
  assert.deepEqual(r("20y"), { start: "2006-12-25", end: "2026-12-25" });
  assert.deepEqual(r("ytd"), { start: "2026-01-01", end: "2026-12-25" });
  assert.deepEqual([r("all"), r(null), r("nope")], [{ start: null, end: null }, { start: null, end: null }, { start: null, end: null }]);
  // Every button the pages draw, by its own trading-day count: whole years step the calendar year.
  for (const p of DATE_PRESETS) {
    if (p.days <= 0) continue;
    assert.deepEqual(r({ days: p.days }), r(p.value), p.value);
    assert.equal(r(p.value).start, `${2026 - p.days / 252}-12-25`, p.label);
  }
  // A count that isn't whole years: the same share of a calendar year (126 trading days = half a year).
  assert.deepEqual(r({ days: 126 }), { start: "2026-06-25", end: "2026-12-25" });
  // The day is UTC's at any hour, and a leap day steps back to a real day.
  assert.deepEqual(createDateRangeFromPreset("1y", new Date("2026-03-01T00:30:00Z")), { start: "2025-03-01", end: "2026-03-01" });
  assert.deepEqual(createDateRangeFromPreset("ytd", new Date("2026-01-01T00:10:00Z")), { start: "2026-01-01", end: "2026-01-01" });
  assert.deepEqual(createDateRangeFromPreset("1y", new Date("2028-02-29T12:00:00Z")), { start: "2027-03-01", end: "2028-02-29" });
});
