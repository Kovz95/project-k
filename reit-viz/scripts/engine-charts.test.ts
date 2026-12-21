// Charts on the alert engine (docs/one-indicator-library-plan.md steps 3 and 8): every function Charts draws with goes
// through lib/engine/charts, which computes with the engine and has no TypeScript of its own since step 8 (2026-12-21).
// Each call's lines on the parity fixture's six series are held to the numbers it gave then, when they matched Charts'
// TypeScript but for E1 and the differences that were listed with why (scripts/door-golden.ts).
//   node scripts/build-engine.mjs && npx tsx --tsconfig tsconfig.json --test scripts/engine-charts.test.ts
import { before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { engineReadyNode } from "../server/engine";
import * as C from "@/lib/engine/charts";
import type { OhlcBar } from "@/lib/indicators";
import { CHARTS_CASES } from "./charts-engine-cases";
import { bridgeSeries, ratioOf, tickSeries, weeklyOf } from "./indicator-parity-fixture";
import { golden } from "./door-golden";
import { responseAnalogDetailAt, type ResponseAnalogParams } from "@/lib/responseAnalog";

type Series = { name: string; dates: string[]; bars: number[][] };
const base = bridgeSeries();
const SERIES: Series[] = [...base, ratioOf(base[0], base[1]), tickSeries(), weeklyOf(base[0])];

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

// The legs panel (components/ResponseLegsPanel) reads Indicator Response's legs at a bar with lib/responseAnalog on the
// engine's input: the engine's records (ind_response_legs) don't carry the reversal, median and ratio it shows. On every
// series, input and bar here its legs are the engine's, so the panel lists the legs the pane's line was read from.
test("the legs panel's legs are the engine's", () => {
  C.chartsEngine(true);
  const near = (a: number | null, b: number | null) =>
    a === b || (a != null && b != null && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));
  let compared = 0, withAnalogs = 0;
  try {
    for (const s of SERIES) {
      const bars = barsOf(s);
      const closes = bars.map((b) => b.close);
      for (const [source, period] of [[0, 14], [1, 20], [5, 14], [6, 9]] as const) {
        const input = C.resolveResponseInput(bars, source, period);
        for (const p of [{ history: 500, reversal: 0, tol: 0.2, minAnalogs: 3 }, { history: 250, reversal: 0, tol: 0.3, minAnalogs: 5 }] as ResponseAnalogParams[]) {
          for (const ago of [0, 7, 40, 160]) {
            const at = bars.length - 1 - ago;
            const ts = responseAnalogDetailAt(input, closes, p, at);
            const en = C.responseAnalogDetailOnBars(bars, source, period, p, at);
            const what = `${s.name} source ${source}(${period}) ${JSON.stringify(p)} at ${at}`;
            if (!ts || !en) { assert.equal(!!ts && ts.dir !== 0, !!en && en.dir !== 0, `${what}: one side has a leg`); continue; }
            compared++;
            for (const k of ["bar", "dir", "legStart"] as const) assert.equal(ts[k], en[k], `${what}: ${k}`);
            if (ts.dir === 0) continue;
            for (const k of ["move", "pricePct", "pctile"] as const) assert.ok(near(ts[k], en[k]), `${what}: ${k} ${ts[k]} vs ${en[k]}`);
            assert.equal(ts.analogs.length, en.analogs.length, `${what}: analogs`);
            if (ts.analogs.length) withAnalogs++;
            ts.analogs.forEach((a, i) => {
              const b = en.analogs[i];
              for (const k of ["start", "end", "sample"] as const) assert.equal(a[k], b[k], `${what}: analog ${i} ${k}`);
              for (const k of ["indMove", "respPct", "fullPct"] as const) assert.ok(near(a[k], b[k]), `${what}: analog ${i} ${k} ${a[k]} vs ${b[k]}`);
            });
          }
        }
      }
    }
  } finally {
    C.chartsEngine(false);
  }
  assert.ok(compared >= 150 && withAnalogs >= 50, `compared ${compared}, with analogs ${withAnalogs}`);
});

test("each case names an entry of the list", () => {
  const ids = new Set((JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../shared/indicatorCatalog.json"), "utf8")) as { entries: { id: string }[] }).entries.map((e) => e.id));
  for (const c of CHARTS_CASES) assert.ok(ids.has(c.entry), `${c.name}: no entry ${c.entry}`);
});

test("a thread without the engine draws no line; with it, the engine's (a price that hasn't moved has no RSI, E1)", () => {
  const closes = [...Array(10).fill(15), 15.5, 15, 16, 15.5, 16.5, 17, 16, 16.5];
  const pts = closes.map((value, i) => ({ time: `2026-01-${String(i + 1).padStart(2, "0")}`, value }));
  C.chartsEngine(false);
  assert.equal(C.chartsOnEngine(), false);
  assert.deepEqual(C.computeRSI(pts, 5), [], "no TypeScript to fall back on: Charts draws again when the engine starts");
  assert.deepEqual(C.computeMACD(pts, 3, 6, 2), { macdLine: [], signalLine: [], histogram: [] });
  assert.throws(() => C.kernelLines({ kind: "rsi", len: 5 }, [Float64Array.from(closes)]), /isn't on in this thread/);
  C.chartsEngine(true);
  assert.equal(C.chartsOnEngine(), true);
  const after = C.computeRSI(pts, 5);
  C.chartsEngine(false);
  assert.equal(after[0]?.time, pts[10].time, "the engine's first reading is the first bar its window moved");
  assert.equal(after.at(-1)?.time, pts.at(-1)!.time);
});

// The files that draw Charts' indicators take every function lib/engine/charts offers from it: the modules it replaced
// keep only types, settings and labels, so a function of the same name from there would be something else.
test("Charts' drawing code imports the engine's functions from the door", () => {
  const offered = new Set(Object.keys(C).filter((k) => typeof (C as Record<string, unknown>)[k] === "function" && !/^charts|^maExpression$/.test(k)));
  const files = ["client/src/components/ChartPane.tsx", "client/src/lib/indicatorRegistry.ts", "client/src/components/pairs/MiniChart.tsx", "client/src/lib/bandIndicators.ts",
    "client/src/components/SeededOverlaysManager.tsx", "client/src/lib/trendlines.ts"];
  const tsModules = /^(?:\.\/|@\/lib\/)(?:indicators|quantIndicators|candleIndicators|maEngine|macdSrLevels|maSlope|harsi|harsiAlert|responseAnalog|trendTemplate|adaptiveModels|harsiDeciles|fibAnalysis|bases|majorLevels|fractalTrendlines|tvTrendlines)$/;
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
