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
