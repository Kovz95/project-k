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
  const files = ["client/src/components/ChartPane.tsx", "client/src/lib/indicatorRegistry.ts", "client/src/components/pairs/MiniChart.tsx", "client/src/lib/bandIndicators.ts"];
  const tsModules = /^(?:\.\/|@\/lib\/)(?:indicators|quantIndicators|candleIndicators|maEngine|macdSrLevels|maSlope|harsi|harsiAlert|responseAnalog|trendTemplate|adaptiveModels|harsiDeciles)$/;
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

// TEMPORARY (step 8 part 2 batch B, commit 1): the door's Fibonacci, Bases and Major Levels against their TypeScript,
// still in place; commit 2 deletes both. Fibonacci and Major Levels at every bar, the bases and the walk's events whole.
import * as fibOld from "@/lib/fibAnalysis";
import * as basesOld from "@/lib/bases";
import * as majorOld from "@/lib/majorLevels";

test("batch B: the door's Fibonacci, Bases and Major Levels are their TypeScript's", () => {
  C.chartsEngine(true);
  let worst = 0;
  const near = (a: number, b: number, what: string) => {
    const d = Math.abs(a - b) / Math.max(1, Math.abs(a), Math.abs(b));
    worst = Math.max(worst, a === b ? 0 : d);
    assert.ok(a === b || d <= 1e-12, `${what}: ${a} vs ${b}`);
  };
  const count = { fib: 0, fibLevels: 0, bases: 0, events: 0, major: 0, majorLevels: 0, turns: 0, named: 0 };
  try {
    for (const s of SERIES) {
      const bars = barsOf(s);
      const n = bars.length;
      const highs = bars.map((b) => b.high), lows = bars.map((b) => b.low), closes = bars.map((b) => b.close), dates = s.dates;
      const holes = (v: number[]) => v.map((x, i) => (i % 53 === 11 ? NaN : x));
      const all = bars.map((_, i) => i);
      // Fibonacci at every bar.
      for (const look of [252, 60, 5]) {
        for (const [hh, ll, tag] of [[highs, lows, ""], [holes(highs), holes(lows), " holes"]] as const) {
          const reads = C.fibLevelsAt({ highs: hh, lows: ll, closes, dates }, look, all);
          for (let m = 0; m < n; m++) {
            const what = `${s.name} fib ${look}${tag} at ${m}`;
            const fs = Math.max(0, m - look + 1);
            const sw = fibOld.computeFibSwing(hh.slice(fs, m + 1), ll.slice(fs, m + 1), dates.slice(fs, m + 1), look);
            const en = reads.get(m);
            assert.equal(!!en, !!sw, `${what}: a swing`);
            if (!sw || !en) continue;
            count.fib++;
            assert.equal(en.swing.highIdx, sw.highIdx + fs, `${what}: high bar`);
            assert.equal(en.swing.lowIdx, sw.lowIdx + fs, `${what}: low bar`);
            assert.equal(en.swing.direction, sw.direction, `${what}: direction`);
            assert.equal(en.swing.swingHigh, sw.swingHigh, `${what}: high`);
            assert.equal(en.swing.swingLow, sw.swingLow, `${what}: low`);
            assert.equal(en.swing.highDate, dates[sw.highIdx + fs], `${what}: high date`);
            const lv = fibOld.fibLevelPrices(sw);
            assert.equal(en.levels.length, lv.length, `${what}: levels`);
            lv.forEach((x, i) => {
              count.fibLevels++;
              assert.equal(en.levels[i].ratio, x.ratio, `${what}: ratio ${i}`);
              assert.equal(en.levels[i].kind, x.kind, `${what}: kind ${i}`);
              near(en.levels[i].price, x.price, `${what}: level ${x.ratio}`);
            });
            const want = closes[m] > 0 ? lv.indexOf(fibOld.nearestFibLevel(lv, closes[m])!) : -1;
            assert.equal(en.nearest, want, `${what}: nearest`);
          }
        }
      }
      // Bases, on the closes and on closes with a long flat stretch spliced in (so every series has bases to compare).
      const flat = closes.map((c, i) => (i > n / 3 && i < n / 3 + 300 ? closes[Math.floor(n / 3)] * (1 + 0.01 * Math.sin(i / 3)) : c));
      for (const cl of [closes, flat]) {
        for (const cfg of [{ minBars: 126 }, { minBars: 52 }, { minBars: 24, maxTightness: 0.6, maxHeightPct: 25 }, { minBars: 10, maxTightness: 0.37 }]) {
          const what = `${s.name} bases ${JSON.stringify(cfg)}${cl === flat ? " flat" : ""}`;
          const ts = basesOld.computeBases(cl, cfg), en = C.computeBases(cl, cfg);
          assert.equal(en.bases.length, ts.bases.length, `${what}: bases`);
          assert.equal(en.events.length, ts.events.length, `${what}: events`);
          ts.bases.forEach((b, i) => {
            count.bases++;
            const e = en.bases[i];
            for (const k of ["startIdx", "endIdx", "confirmedIdx", "bars", "status", "breakIdx", "failedBreaks"] as const) assert.equal(e[k], b[k], `${what}: base ${i} ${k}`);
            for (const k of ["top", "bottom", "heightPct", "tightness"] as const) near(e[k], b[k], `${what}: base ${i} ${k}`);
          });
          ts.events.forEach((x, i) => {
            count.events++;
            const e = en.events[i];
            for (const k of ["idx", "kind", "startIdx"] as const) assert.equal(e[k], x[k], `${what}: event ${i} ${k}`);
            near(e.top, x.top, `${what}: event ${i} top`);
            near(e.bottom, x.bottom, `${what}: event ${i} bottom`);
          });
        }
      }
      // Major Levels at every bar: the candles, closes alone, and closes alone for the first 300 bars.
      const plain = (k: number) => ({ times: dates, highs: highs.map((h, i) => (i < k ? closes[i] : h)), lows: lows.map((l, i) => (i < k ? closes[i] : l)), closes });
      for (const input of [plain(0), plain(n), plain(300)]) {
        for (const cfg of [{}, { minTurns: 1 }, { minTurns: 3, years: 2 }, { swingAtr: 3 }]) {
          const what = `${s.name} major ${JSON.stringify(cfg)}`;
          const so = majorOld.majorSeries(input, cfg), sn = C.majorSeries(input, cfg);
          const reads = C.majorReadsAt(sn, all);
          for (let m = 0; m < n; m++) {
            const a = majorOld.majorLevelsAt(so, m), b = reads[m];
            assert.equal(!!b, !!a, `${what} at ${m}: a reading`);
            if (!a || !b) continue;
            count.major++;
            assert.equal(b.close, a.close, `${what} at ${m}: close`);
            near(b.atr, a.atr, `${what} at ${m}: atr`);
            assert.equal(b.levels.length, a.levels.length, `${what} at ${m}: levels`);
            a.levels.forEach((l, i) => {
              count.majorLevels++;
              count.turns += l.turns.length;
              if (l.sources.some((x) => x !== "turns")) count.named++;
              near(b.levels[i].price, l.price, `${what} at ${m}: level ${i}`);
              assert.deepEqual(b.levels[i].turns, l.turns, `${what} at ${m}: level ${i} turns`);
              assert.deepEqual(b.levels[i].sources, l.sources, `${what} at ${m}: level ${i} sources`);
            });
            for (const side of ["support", "resistance"] as const) {
              assert.equal(!!b[side], !!a[side], `${what} at ${m}: ${side}`);
              if (a[side] && b[side]) {
                near(b[side]!.price, a[side]!.price, `${what} at ${m}: ${side}`);
                near(b[side]!.distPct, a[side]!.distPct, `${what} at ${m}: ${side} %`);
                near(b[side]!.distAtr, a[side]!.distAtr, `${what} at ${m}: ${side} ATRs`);
              }
            }
            assert.equal(b.upDown == null, a.upDown == null, `${what} at ${m}: up/down`);
            if (a.upDown != null && b.upDown != null) near(b.upDown, a.upDown, `${what} at ${m}: up/down`);
          }
        }
      }
    }
  } finally {
    C.chartsEngine(false);
  }
  console.log(`batch B compared: ${JSON.stringify(count)}; worst relative difference ${worst.toExponential(1)}`);
  for (const [k, v] of Object.entries(count)) assert.ok(v > 0, `nothing compared: ${k}`);
});
