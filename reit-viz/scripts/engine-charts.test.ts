// Charts on the alert engine (docs/one-indicator-library-plan.md step 3): every function Charts draws with through
// lib/engine/charts gives the engine's line when Charts turns the engine on, and that line is Charts' old one on every
// bar of the parity fixture's six series but for E1 and the differences charts-engine-cases.ts lists, each with why.
//   node scripts/build-engine.mjs && npx tsx --tsconfig tsconfig.json --test scripts/engine-charts.test.ts
import { before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { engineReadyNode } from "../server/engine";
import * as C from "@/lib/engine/charts";
import type { OhlcBar } from "@/lib/indicators";
import { CHARTS_CASES, diffCase, explain, FROM_INPUT, runBothWays, type SeriesKind } from "./charts-engine-cases";
import { bridgeSeries, ratioOf, tickSeries, weeklyOf } from "./indicator-parity-fixture";
import { golden } from "./door-golden";

type Series = { name: string; dates: string[]; bars: number[][] };
const base = bridgeSeries();
const SERIES: Series[] = [...base, ratioOf(base[0], base[1]), tickSeries(), weeklyOf(base[0])];
const KIND: SeriesKind[] = [...base.map(() => "daily" as const), "pair", "daily", "weekly"];
const LATE = 150;

const barsOf = (s: Series): OhlcBar[] =>
  s.dates.map((time, i) => ({ time, open: s.bars[i][0], high: s.bars[i][1], low: s.bars[i][2], close: s.bars[i][3], volume: s.bars[i][4] }));

before(async () => {
  await engineReadyNode();
});

const stored = golden("engine-charts.golden.json");

test("each call's lines on each series are its stored ones", () => {
  C.chartsEngine(true);
  try {
    for (const c of CHARTS_CASES) for (const s of SERIES) stored.hold(`charts ${c.name} on ${s.name}`, c.run(barsOf(s)));
  } finally {
    C.chartsEngine(false);
  }
  stored.done("charts ");
});

test("each case names an entry of the list", () => {
  const ids = new Set((JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../shared/indicatorCatalog.json"), "utf8")) as { entries: { id: string }[] }).entries.map((e) => e.id));
  for (const c of CHARTS_CASES) assert.ok(ids.has(c.entry), `${c.name}: no entry ${c.entry}`);
});

test("Charts' lines on the engine are its old ones but for the listed differences", () => {
  const unexplained: string[] = [];
  let identical = 0;
  for (const c of CHARTS_CASES) {
    let same = true;
    for (const [i, s] of SERIES.entries()) {
      const bars = barsOf(s);
      const { ts, engine } = runBothWays(c, bars);
      const count = (l: typeof ts) => Object.values(l).reduce((a, x) => a + x.length, 0);
      if (count(ts) && !count(engine)) unexplained.push(`${c.name} on ${s.name}: the engine drew nothing`);
      const d = diffCase(ts, engine, bars, LATE);
      const why = explain(c, d, KIND[i], { bars, engine });
      if (why === "") continue;
      same = false;
      if (why === null) unexplained.push(`${c.name} on ${s.name}: ${JSON.stringify(d)}`);
    }
    if (same) identical++;
  }
  assert.deepEqual(unexplained, []);
  // Most are the same to 1e-9 on every bar of every series (150 of 180 on 2026-12-17; 173 of 207 with part 2 batch A; 205 of 249 with batch B; 236 of 285 with batch C; 258 of 317 with step 4's research arrays).
  assert.ok(identical >= 150, `only ${identical} of ${CHARTS_CASES.length} identical`);
});

test("the switch: off is Charts' TypeScript, on is the engine (a price that hasn't moved has no RSI, E1)", () => {
  const closes = [...Array(10).fill(15), 15.5, 15, 16, 15.5, 16.5, 17, 16, 16.5];
  const pts = closes.map((value, i) => ({ time: `2026-01-${String(i + 1).padStart(2, "0")}`, value }));
  C.chartsEngine(false);
  assert.equal(C.chartsOnEngine(), false);
  const before = C.computeRSI(pts, 5);
  C.chartsEngine(true);
  assert.equal(C.chartsOnEngine(), true);
  const after = C.computeRSI(pts, 5);
  C.chartsEngine(false);
  assert.deepEqual(before[0], { time: pts[5].time, value: 100 }, "Charts' TypeScript read 100 on the flat start");
  assert.equal(after[0]?.time, pts[10].time, "the engine's first reading is the first bar its window moved");
  assert.equal(after.at(-1)?.time, pts.at(-1)!.time);
});

// Indicator Response's differences are explained only by proof: the engine's input differs only by warm-up, E1 or a
// last bit, and Charts' own code on that input draws exactly the engine's lines. A line the engine got wrong fails it.
test("Indicator Response's differences are proved to be its input's, and a wrong line isn't", () => {
  const c = CHARTS_CASES.find((x) => x.name.startsWith("responseAnalogLine(bars, 0, 14,"))!;
  const s = SERIES.find((x) => x.name === "ADC")!;
  const bars = barsOf(s);
  const { ts, engine } = runBothWays(c, bars);
  const d = diffCase(ts, engine, bars, LATE);
  assert.ok(d.differ > 0, "the fixture's ADC has the tie this proves");
  assert.equal(explain(c, d, "daily", { bars, engine }), FROM_INPUT);
  assert.equal(explain(c, d, "daily"), null, "without the lines to prove it on, nothing explains it");
  const wrong = structuredClone(engine);
  const last = wrong.pctile.at(-1)!;
  last.value += 1;
  assert.equal(explain(c, diffCase(ts, wrong, bars, LATE), "daily", { bars, engine: wrong }), null, "one wrong reading");
});

// The files that draw Charts' indicators take every function lib/engine/charts offers from it, not from the TypeScript
// it wraps: a new import from there would draw the old maths again.
test("Charts' drawing code imports the engine's functions, not the TypeScript ones", () => {
  const offered = new Set(Object.keys(C).filter((k) => typeof (C as Record<string, unknown>)[k] === "function" && !/^charts|^maExpression$/.test(k)));
  // Indicator Response's, offered under names of their own (responseAnalogLine, responseAnalogDetailOnBars).
  for (const k of ["computeResponseAnalogOnBars", "responseAnalogDetailAt"]) offered.add(k);
  const files = ["client/src/components/ChartPane.tsx", "client/src/lib/indicatorRegistry.ts", "client/src/components/pairs/MiniChart.tsx", "client/src/lib/bandIndicators.ts"];
  const tsModules = /^(?:\.\/|@\/lib\/)(?:indicators|quantIndicators|candleIndicators|maEngine|macdSrLevels|maSlope|harsi|harsiAlert|responseAnalog|trendTemplate)$/;
  const bad: string[] = [];
  for (const f of files) {
    const src = fs.readFileSync(path.resolve(import.meta.dirname, "..", f), "utf8");
    for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
      if (!tsModules.test(m[2])) continue;
      for (const name of m[1].split(",").map((x) => x.trim()).filter((x) => x && !x.startsWith("type "))) {
        if (offered.has(name)) bad.push(`${f}: ${name} from ${m[2]}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});
