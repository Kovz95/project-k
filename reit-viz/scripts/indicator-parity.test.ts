// The number fixture for the indicator list (docs/indicator-set-parity-plan.md §3.2): Charts' side.
//   npx tsx --tsconfig tsconfig.json --test scripts/indicator-parity.test.ts
// stockalert/expr/indicator_parity_test.go holds the engine to the same file. When this fails because Charts' code
// changed on purpose, rewrite the file (scripts/indicator-parity-fixture.ts --write) and run the Go test: it says
// which entries now agree or differ.
import test, { before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import catalog from "../shared/indicatorCatalog.json";
import { FIXTURE, buildFixture, bridgeSeries, ratioOf, readParity, serialise } from "./indicator-parity-fixture";
import type { OhlcBar } from "@/lib/indicators";
import { candlesUnder, indicatorBars, periodVolume, sourceNote, volumesOf } from "@/lib/candleIndicators";
// Charts' indicators are the engine's (one-indicator-library step 8): these pin what Charts makes of its numbers.
import { atrLine, computeATR, computeStochastic, computeTDSequential, framaSeries, obvLine, stochLines, t3Series, vwapLine } from "@/lib/engine/charts";
import { downsampleOhlc } from "@/lib/chartFrequency";
import { resampleIndicatorBars } from "@/lib/indicatorRegistry";
import { engineOnNode } from "../server/engine";

before(async () => {
  await engineOnNode();
});

test("indicator_parity.json is what Charts' code computes today", async () => {
  const want = serialise(buildFixture(bridgeSeries()));
  const have = fs.readFileSync(FIXTURE, "utf8").replace(/\r\n/g, "\n");
  if (have === want) return;
  const a = JSON.parse(have), b = JSON.parse(want);
  const changed = b.cases.filter((c: { expression: string }, i: number) => JSON.stringify(c) !== JSON.stringify(a.cases[i])).map((c: { expression: string }) => c.expression);
  assert.fail(`the fixture is out of date (${changed.slice(0, 8).join("; ") || "its bars or layout"}): rewrite it with scripts/indicator-parity-fixture.ts --write and run the Go test`);
});

test("every entry on both sides has a case", () => {
  const cases = new Set(readParity().cases.map((c) => c.id));
  const both = (catalog as { entries: { id: string; status: string }[] }).entries.filter((e) => e.status === "same" || e.status === "differs" || e.status === "unchecked");
  assert.deepEqual(both.filter((e) => !cases.has(e.id)).map((e) => e.id), []);
  for (const id of cases) assert.ok(both.some((e) => e.id === id), `${id} has cases but isn't an entry on both sides`);
});

test("the pair's candles: high ÷ high, low ÷ low, close ÷ close, no volume (indicator.RatioOHLCV)", () => {
  const r = ratioOf(
    { name: "A", dates: ["d1", "d2", "d3"], bars: [[10, 12, 9, 11, 5], [11, 13, 10, 12, 5], [12, 14, 11, 13, 5]] },
    { name: "B", dates: ["d2", "d3"], bars: [[2, 4, 1, 2, 9], [0, 4, 2, 2, 9]] },
  );
  assert.deepEqual(r, { name: "A/B", dates: ["d2"], bars: [[5.5, 3.25, 10, 6, 0]] });
});

// A halt: 70 bars with range, high = low = 120 on bars 40–51. The fixture's price sets never have a flat half, so this
// series is pinned to the same numbers in stockalert/indicator/ma_parity_test.go, which the engine computes.
function flatHalf(): { highs: number[]; lows: number[] } {
  const highs: number[] = [], lows: number[] = [];
  for (let i = 0; i < 70; i++) {
    if (i >= 40 && i < 52) { highs.push(120); lows.push(120); continue; }
    const c = 100 + ((i * 7) % 11) - 5;
    highs.push(c + 1 + (i % 3)); lows.push(c - 1 - (i % 2));
  }
  return { highs, lows };
}
const near = (got: (number | null)[], want: number[], what: string) =>
  want.forEach((w, k) => assert.ok(got[k] != null && Math.abs(got[k]! - w) <= 1e-9, `${what} ${k}: ${got[k]} ≠ ${w}`));

test("FRAMA: a half with no range keeps the last dimension, as the engine's does", () => {
  const { highs, lows } = flatHalf();
  near(framaSeries(highs, lows, 16).slice(44, 56), [107.06774109653941, 108.66557715189879, 110.06599370932936, 114.03736684235288,
    116.42108197514814, 117.8518460066284, 118.71062551665197, 119.22608594940641, 110.14075174310375,
    110.06443437122427, 109.93727880432301, 109.52881121940119], "bar 44 +");
});

test("T3: TA-Lib's warm-up, empty before bar 6×(length−1), and nothing on a shorter history", () => {
  const { highs, lows } = flatHalf();
  const mid = highs.map((h, i) => (h + lows[i]) / 2);
  const t3 = t3Series(mid, 8);
  assert.ok(t3.slice(0, 42).every((v) => v === null));
  near(t3.slice(42, 46), [105.50308540749779, 108.19069903913248, 110.91359185175332, 113.47175194212292], "bar 42 +");
  assert.ok(t3Series(mid.slice(0, 42), 8).every((v) => v === null));
});

// ATR, Stochastic, OBV and VWAP (lib/candleIndicators): the fixture proves them on candles; these pin the rest.
const day = (i: number) => `2026-11-${String(2 + i).padStart(2, "0")}`;
const closes = [10, 11, 10.5, 12, 11.5, 13, 12, 14, 13.5, 15, 14, 16, 15.5, 17, 16, 18, 17.5, 19, 18, 20].map((value, i) => ({ time: day(i), value }));

test("without candles, ATR and the Stochastic are the close-only lines Charts drew before, marked (close only)", () => {
  const src = indicatorBars(closes, null);
  assert.equal(src.candles, false);
  assert.deepEqual(atrLine(src.bars, 5), computeATR(closes, 5));
  assert.deepEqual(stochLines(src.bars, 5, 3), computeStochastic(closes, 5, 3));
  assert.equal(sourceNote(false, false, false), " (close only)");
});

test("candles count only when they match the line bar for bar", () => {
  const candles: OhlcBar[] = closes.map((p) => ({ time: p.time, open: p.value, high: p.value + 1, low: p.value - 1, close: p.value }));
  assert.equal(indicatorBars(closes, candles).candles, true);
  assert.equal(indicatorBars(closes, candles.slice(1)).candles, false);
  // candlesUnder picks the line's own bars out of a longer set, and gives up on a point with none.
  assert.deepEqual(candlesUnder(closes.slice(2, 5), candles), candles.slice(2, 5));
  assert.equal(candlesUnder([...closes.slice(0, 3), { time: "2026-12-31", value: 1 }], candles), null);
});

test("OBV and VWAP use volume only when it reaches the last bar; a gap before that trades nothing", () => {
  const bar = (time: string, close: number, volume?: number): OhlcBar => ({ time, open: close, high: close + 1, low: close - 1, close, ...(volume === undefined ? {} : { volume }) });
  const full = [bar("a", 10, 100), bar("b", 11, 200), bar("c", 10.5, 50), bar("d", 12, 300)];
  assert.deepEqual(obvLine(full).line.map((p) => p.value), [100, 300, 250, 550]); // TA-Lib starts at the first volume
  const gap = [bar("a", 10, 100), bar("b", 11), bar("c", 10.5, 50), bar("d", 12, 300)];
  assert.deepEqual(volumesOf(gap), [100, 0, 50, 300]);
  // The stored volume stops before the last bar (the days added after the workbook's last day): none of it is used.
  const stale = [bar("a", 10, 100), bar("b", 11, 200), bar("c", 10.5), bar("d", 12)];
  assert.equal(volumesOf(stale), null);
  const o = obvLine(stale);
  assert.equal(o.volume, false);
  assert.deepEqual(o.line.map((p) => p.value), [1, 2, 1, 2]);
  assert.equal(sourceNote(true, true, o.volume), " (no volume)");
  // VWAP: (H+L+C)/3 = C here, weighted by volume over the window; equal weights without volume.
  const v = vwapLine(full, 2);
  assert.equal(v.volume, true);
  assert.deepEqual(v.line.map((p) => p.value), [(10 * 100 + 11 * 200) / 300, (11 * 200 + 10.5 * 50) / 250, (10.5 * 50 + 12 * 300) / 350]);
  assert.deepEqual(vwapLine(stale, 2).line.map((p) => p.value), [10.5, 10.75, 11.25]);
  // A window that traded nothing has no reading, as the engine's is NaN (the pair's ratio candles carry volume 0).
  assert.deepEqual(vwapLine([bar("a", 10, 0), bar("b", 11, 0), bar("c", 12, 5)], 2).line.map((p) => p.time), ["c"]);
});

test("a week's volume is its days' sum, and none once its last day has none", () => {
  assert.equal(periodVolume(undefined, 5), 5);
  assert.equal(periodVolume(5, 7), 12);
  assert.equal(periodVolume(12, undefined), undefined);
  const days: OhlcBar[] = [
    { time: "2026-12-07", open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 },
    { time: "2026-12-08", open: 1.5, high: 3, low: 1, close: 2, volume: 20 },
    { time: "2026-12-14", open: 2, high: 2.5, low: 1.5, close: 2.2, volume: 5 },
    { time: "2026-12-15", open: 2.2, high: 2.4, low: 2, close: 2.3 },
  ];
  // null: the forming week kept (these days are this rule's, not the finishing rule's: scripts/forming-bars.test.ts).
  for (const weeks of [downsampleOhlc(days, "weekly"), resampleIndicatorBars(days, "weekly", null)]) {
    assert.deepEqual(weeks.map((w) => [w.time, w.volume]), [["2026-12-08", 30], ["2026-12-15", undefined]]);
  }
});

// The forms each side took from the other (docs/indicator-gaps-plan.md §3.1) that the fixture's bars barely reach: on
// them the bar-8 rule changes 3 of the standard countdown's 181 marks and none of the aggressive one's, so a rule wrongly
// applied there would pass the fixture.
test("TD Sequential's 13th bar: the bar-8 rule holds the standard countdown only, as the engine's deferral does", () => {
  let seed = 20261216;
  const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 - 0.5; };
  const bars: OhlcBar[] = [];
  let price = 100;
  for (let i = 0; i < 3000; i++) {
    const open = price * (1 + 0.02 * next());
    price = open * (1 + 0.03 * next());
    const time = new Date(Date.UTC(2010, 0, 1) + i * 86400000).toISOString().slice(0, 10);
    bars.push({ time, open, high: Math.max(open, price) * (1 + 0.005 * Math.abs(next())), low: Math.min(open, price) * (1 - 0.005 * Math.abs(next())), close: price });
  }
  const marks = (aggressive: number, combo: number, deferral: number) =>
    JSON.stringify(computeTDSequential(bars, 0, aggressive, combo, deferral).filter((m) => m.phase === "countdown"));
  const standardBar8 = marks(0, 0, 1), standardNext = marks(0, 0, 0);
  assert.notEqual(standardBar8, standardNext, "the bar-8 rule changes the standard countdown");
  const held = (s: string) => (JSON.parse(s) as { count: number }[]).filter((m) => m.count === 13).length;
  assert.ok(held(standardBar8) > 0 && held(standardBar8) <= held(standardNext), "the rule holds 13s back, never adds one");
  assert.equal(marks(1, 0, 1), marks(1, 0, 0), "the aggressive countdown has no bar-8 rule");
  assert.equal(marks(0, 1, 1), marks(0, 1, 0), "nor does TD Combo");
});
