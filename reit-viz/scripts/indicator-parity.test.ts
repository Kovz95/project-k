// The number fixture for the indicator list (docs/indicator-set-parity-plan.md §3.2): Charts' side.
//   npx tsx --tsconfig tsconfig.json --test scripts/indicator-parity.test.ts
// stockalert/expr/indicator_parity_test.go holds the engine to the same file. When this fails because Charts' code
// changed on purpose, rewrite the file (scripts/indicator-parity-fixture.ts --write) and run the Go test: it says
// which entries now agree or differ.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import catalog from "../shared/indicatorCatalog.json";
import { FIXTURE, buildFixture, bridgeSeries, ratioOf, readParity, serialise } from "./indicator-parity-fixture";
import { framaSeries, t3Series } from "@/lib/maEngine";

test("indicator_parity.json is what Charts' code computes today", () => {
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
