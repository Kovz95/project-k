// The research pages on the alert engine (docs/one-indicator-library-plan.md step 4 part 1): research code computes
// every indicator Charts or the engine has through lib/engine/charts, never with a copy of its own or Charts'
// TypeScript; each worker that reaches it turns the engine on (lib/engine/worker onEngine), and so does each server job
// (server/engine.ts engineOnNode), so a page, its workers and its nightly run compute alike. The exceptions are named
// with why. Part 2's batch A put the research-only indicators the rest read into Go: TVA, HARSI's price candles and live
// weekly RSI, MA Slope's whole reading and the Trend Template's grade, each held below to its TypeScript, which stays the
// door's fallback; batch B Similar Setups' features. Part 3 put Pair Rank's kernel and pipes on the door (R1): its RSI,
// MACD and moving-average judges read the engine's lines (kernelLines), and its workers and Daily and Direction Ranks'
// jobs start the engine like the rest.
//   node scripts/build-engine.mjs && npx tsx --tsconfig tsconfig.json --test scripts/engine-research.test.ts
import { before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { engineReadyNode } from "../server/engine";
import * as C from "@/lib/engine/charts";
import { engineSeries } from "@/lib/engine";
import { wilderRSI as tsWilderRSI } from "@/lib/rsi";
import * as harsiTs from "@/lib/harsi";
import * as tvaTs from "@/lib/tva";
import * as maSlopeTs from "@/lib/maSlope";
import * as trendTs from "@/lib/trendTemplate";
import * as setupsTs from "@/lib/similarSetupsAlgorithms";
import { weeklyBarsFromDaily } from "@/lib/completedWeeks";
import { JUDGE_PRESETS, alignedLogRatio, getJudge, monthEndIndices, pairCount, scorePairChunk, scorePairsAtDates, scoreSeries, type JudgeSpec } from "@/lib/pairRank";
import { DIRECTION_SPECS } from "@/lib/directionRank";
import { bridgeSeries, tickSeries } from "./indicator-parity-fixture";

const ROOT = path.resolve(import.meta.dirname, "..");
const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join("/");
const read = (f: string) => fs.readFileSync(path.resolve(ROOT, f), "utf8");
const walk = (d: string): string[] =>
  fs.readdirSync(path.resolve(ROOT, d), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(`${d}/${e.name}`) : /\.(ts|tsx)$/.test(e.name) ? [`${d}/${e.name}`] : []);
const CLIENT = walk("client/src");

/** Charts' TypeScript and the research pages' own (Similar Setups' features), which the door falls back to: it may hold
 *  the formulas and import itself. */
const CHARTS_TS = /^client\/src\/lib\/(?:indicators|quantIndicators|candleIndicators|maEngine|macdSrLevels|maSlope|harsi|harsiAlert|responseAnalog|trendTemplate|rsi|tva|similarSetupsAlgorithms)\.ts$|^client\/src\/lib\/engine\//;
/** The same, as a module a research file imports. */
const TS_MODULES = /^(?:\.\/|\.\.\/lib\/|@\/lib\/)(?:indicators|quantIndicators|candleIndicators|maEngine|macdSrLevels|maSlope|harsi|harsiAlert|responseAnalog|trendTemplate|rsi|tva|similarSetupsAlgorithms)$/;

// ── Imports ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Files that still take one of the door's functions from Charts' TypeScript, each with why. */
const STILL_TS: Record<string, { names: string[]; why: string }> = {
  "client/src/components/ResponseLegsPanel.tsx": {
    names: ["responseAnalogDetailAt"],
    why: "the comparison on the engine's input, which is the engine's legs exactly (charts-engine-cases FROM_INPUT) and " +
      "carries the reversal, median and ratio the engine's records don't",
  },
};

test("research code takes the door's functions from the door, not from Charts' TypeScript", () => {
  const offered = new Set(Object.keys(C).filter((k) => typeof (C as Record<string, unknown>)[k] === "function" && !/^charts|^maExpression$/.test(k)));
  for (const k of ["computeResponseAnalogOnBars", "responseAnalogDetailAt"]) offered.add(k);
  const tsModules = TS_MODULES;
  const found: Record<string, string[]> = {};
  for (const f of CLIENT) {
    if (CHARTS_TS.test(f)) continue;
    for (const m of read(f).matchAll(/import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
      if (!tsModules.test(m[2])) continue;
      for (const name of m[1].split(",").map((x) => x.trim().split(/\s+as\s+/)[0]).filter((x) => x && !x.startsWith("type "))) {
        if (offered.has(name)) (found[f] ??= []).push(name);
      }
    }
  }
  const bad = Object.entries(found).flatMap(([f, names]) => names.filter((n) => !STILL_TS[f]?.names.includes(n)).map((n) => `${f}: ${n}`));
  assert.deepEqual(bad, [], "take these from @/lib/engine/charts");
  // The list is kept honest: an exception nothing needs any more is taken off.
  const stale = Object.keys(STILL_TS).filter((f) => !found[f]?.length);
  assert.deepEqual(stale, [], "no longer import Charts' TypeScript: remove them from STILL_TS");
});

// A module loaded on demand is loaded whole: a research file that does it computes with whatever it calls there.
test("no research file loads Charts' TypeScript on demand", () => {
  const bad: string[] = [];
  for (const f of CLIENT) {
    if (CHARTS_TS.test(f)) continue;
    for (const m of read(f).matchAll(/import\(\s*["']([^"']+)["']/g)) if (TS_MODULES.test(m[1])) bad.push(`${f}: import("${m[1]}")`);
  }
  assert.deepEqual(bad, [], "import the door (@/lib/engine/charts) instead");
});

// ── Private copies ──────────────────────────────────────────────────────────────────────────────────────────────────

/** An indicator's arithmetic, as the copies wrote it. */
const FORMULAS: { what: string; re: RegExp }[] = [
  { what: "Wilder's RSI averages", re: /\bavg(?:Gain|Loss)\b/ },
  { what: "an EMA's smoothing factor", re: /\b2\s*\/\s*\(\s*[\w.]+\s*\+\s*1\s*\)/ },
  { what: "a true range", re: /Math\.max\(\s*[\w.[\]]+\s*-\s*[\w.[\]]+\s*,\s*Math\.abs\([^()]*-[^()]*\)\s*,\s*Math\.abs\(/ },
];
/** Files that hold one, each with why. */
const FORMULA_OK: Record<string, string> = {
  "client/src/lib/eventStudy.ts": "avgLoss is a study's average losing return, not an RSI",
  "client/src/lib/hints/maCrossover.ts": "help text: says how an EMA weighs its bars",
};

test("no research file computes an indicator with a copy of its own", () => {
  const bad: string[] = [];
  const used = new Set<string>();
  for (const f of CLIENT) {
    if (CHARTS_TS.test(f)) continue;
    const src = read(f);
    for (const { what, re } of FORMULAS) {
      if (!re.test(src)) continue;
      if (FORMULA_OK[f]) used.add(f);
      else bad.push(`${f}: ${what}`);
    }
  }
  assert.deepEqual(bad, [], "compute these through @/lib/engine/charts");
  assert.deepEqual(Object.keys(FORMULA_OK).filter((f) => !used.has(f)), [], "no longer hold a formula: remove them from FORMULA_OK");
});

// ── Threads ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The files a file imports (static and dynamic, type-only imports aside), resolved. */
const depCache = new Map<string, string[]>();
function deps(f: string): string[] {
  const hit = depCache.get(f);
  if (hit) return hit;
  const out: string[] = [];
  const src = read(f);
  for (const m of src.matchAll(/(?:import|export)\s[^"'`;]*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
    if (/^\s*(?:import|export)\s+type\s/.test(m[0])) continue;
    const spec = m[1] ?? m[2];
    let base: string | null = null;
    if (spec.startsWith("@/")) base = `client/src/${spec.slice(2)}`;
    else if (spec.startsWith("@shared/")) base = `shared/${spec.slice(8)}`;
    else if (spec.startsWith(".")) base = rel(path.resolve(ROOT, path.dirname(f), spec));
    if (!base) continue;
    for (const ext of ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]) {
      const p = base.replace(/\?.*$/, "") + ext;
      if (fs.existsSync(path.resolve(ROOT, p)) && fs.statSync(path.resolve(ROOT, p)).isFile()) {
        out.push(p);
        break;
      }
    }
  }
  depCache.set(f, out);
  return out;
}
const DOOR = "client/src/lib/engine/charts.ts";
function reachesDoor(entry: string): boolean {
  const seen = new Set<string>([entry]);
  const stack = [entry];
  while (stack.length) {
    const f = stack.pop()!;
    if (f === DOOR) return true;
    for (const d of deps(f)) if (!seen.has(d)) (seen.add(d), stack.push(d));
  }
  return false;
}

/** Threads that reach the door and stay on Charts' TypeScript, each with why. */
const OFF: Record<string, string> = {};

test("every research worker that reaches the door turns the engine on before its first job", () => {
  const workers = CLIENT.filter((f) => f.startsWith("client/src/workers/") && f.endsWith(".worker.ts"));
  const reach = workers.filter((w) => reachesDoor(w));
  assert.ok(reach.length >= 15, `only ${reach.length} workers reach the door: is the graph reading imports?`);
  const bad = reach.filter((w) => !OFF[w] && !/self\.onmessage\s*=\s*onEngine\(/.test(read(w)));
  assert.deepEqual(bad, [], "wrap self.onmessage in onEngine(...) from @/lib/engine/worker");
  const wrongly = workers.filter((w) => OFF[w] && /onEngine\(/.test(read(w)));
  assert.deepEqual(wrongly, [], "these are listed in OFF: they stay on the TypeScript");
});

test("every server job that reaches the door turns the engine on", () => {
  const entries = [...read("script/build.ts").matchAll(/entryPoints:\s*\["([^"]+)"\]/g)].map((m) => m[1]).filter((e) => e !== "server/index.ts");
  assert.ok(entries.length >= 6, "script/build.ts's worker entries");
  const bad = entries.filter((e) => reachesDoor(e) && !OFF[e] && !/await engineOnNode\(\)|engineOnNode\(\)\.then\(/.test(read(e)));
  assert.deepEqual(bad, [], "call engineOnNode() (server/engine.ts) before the job computes");
  for (const e of Object.keys(OFF).filter((k) => k.startsWith("server/"))) assert.doesNotMatch(read(e), /engineOnNode\(/, `${e} is listed in OFF: it stays on the TypeScript`);
  // The server's own thread computes Chart says on demand (absDirection/index.ts readingFor), as its nightly worker does.
  assert.match(read("server/absDirection/index.ts"), /await engineOnNode\(\);[^\n]*\n\s*r = directionNow\(/);
});

// ── The door's research arrays ──────────────────────────────────────────────────────────────────────────────────────

before(async () => {
  await engineReadyNode();
});

/** A walk with a few missing values: lib/rsi reads a change into or out of one as none. */
function walkWithGaps(gaps: number[], n = 260): number[] {
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const v: number[] = [];
  let x = 50;
  for (let i = 0; i < n; i++) v.push((x *= Math.exp((rnd() - 0.5) * 0.05)));
  for (const g of gaps) v[g] = NaN;
  return v;
}

// The same but where lib/rsi's changes have been none for `period` bars running (a gap's two, at period 2), where the
// engine has no reading: E1, as wherever a price stops.
test("the door's RSI reads missing values as lib/rsi does", () => {
  const on = C.chartsOnEngine();
  try {
    C.chartsEngine(true);
    for (const gaps of [[], [60], [60, 61, 150], [259], [5]]) {
      const v = walkWithGaps(gaps);
      for (const p of [14, 2]) {
        const ts = tsWilderRSI(v, p), en = C.wilderRSI(v, p);
        const still = (i: number) => {
          for (let j = i - p + 1; j <= i; j++) if (j < 1 || (Number.isFinite(v[j] - v[j - 1]) && v[j] !== v[j - 1])) return false;
          return true;
        };
        for (let i = 0; i < v.length; i++) {
          const a = ts[i], b = en[i];
          if (still(i) && (b == null || !Number.isFinite(b))) continue;
          const fa = a != null && Number.isFinite(a), fb = b != null && Number.isFinite(b);
          assert.equal(fb, fa, `gaps ${gaps}, rsi(${p}), bar ${i}: ${a} vs ${b}`);
          if (fa && fb) assert.ok(Math.abs((a as number) - (b as number)) < 1e-9, `gaps ${gaps}, rsi(${p}), bar ${i}: ${a} vs ${b}`);
        }
      }
    }
  } finally {
    C.chartsEngine(on);
  }
});

test("a moving average averages the values a series has; ATR and the Stochastic read a missing close as Charts' TypeScript does", () => {
  const on = C.chartsOnEngine();
  try {
    const v = walkWithGaps([100]);
    const h = v.map((x) => x * 1.01), l = v.map((x) => x * 0.99);
    // An RSI's warm-up, then a hole such as E1 leaves (a price that didn't move for 14 bars): Charts averages the line's points.
    const rsi = C.wilderRSI(walkWithGaps([]), 14).map((x, i) => (x == null || (i >= 120 && i < 140) ? NaN : x));
    const defined = rsi.map((x, i) => [x, i] as const).filter(([x]) => Number.isFinite(x));
    for (const on of [false, true]) {
      C.chartsEngine(on);
      for (const [name, f] of [["smaSeries", C.smaSeries], ["emaSeries", C.emaSeries], ["hmaSeries", C.hmaSeries], ["wmaSeries", C.wmaSeries], ["lsmaSeries", C.lsmaSeries]] as const) {
        const got = f(rsi, 10);
        const own = f(defined.map(([x]) => x), 10);
        defined.forEach(([, i], j) => assert.equal(got[i], own[j], `${name} (engine ${on}) at bar ${i}`));
        for (let i = 120; i < 140; i++) assert.equal(got[i], null, `${name} (engine ${on}) in the hole`);
        assert.ok(Number.isFinite(got[200] as number), `${name} (engine ${on}) reads on after the hole`);
      }
    }
    // ATR and the Stochastic read price bars: around a missing close the engine reads as Charts' TypeScript does.
    const read = (x: number | null | undefined) => x != null && Number.isFinite(x);
    const both = (f: () => (number | null)[]) => { C.chartsEngine(false); const a = f(); C.chartsEngine(true); return [a, f()] as const; };
    for (const [name, f] of [["atrSeries", () => C.atrSeries(h, l, v, 14)], ["stochSeries", () => C.stochSeries(h, l, v, 14, 3, 1).k]] as const) {
      const [ts, en] = both(f);
      for (let i = 100; i < v.length; i++) assert.equal(read(en[i]), read(ts[i]), `${name} bar ${i}`);
    }
  } finally {
    C.chartsEngine(on);
  }
});

test("a series that starts with missing values is read from its first value, both ways", () => {
  const on = C.chartsOnEngine();
  try {
    const v = walkWithGaps([]);
    const lead = [...Array(7).fill(NaN), ...v.slice(7)];
    for (const on of [false, true]) {
      C.chartsEngine(on);
      const rsi = C.wilderRSI(lead, 14), own = C.wilderRSI(v.slice(7), 14);
      own.forEach((x, j) => assert.equal(rsi[j + 7], x, `rsi (engine ${on}) bar ${j + 7}`));
      for (const f of [C.smaSeries, C.hmaSeries, C.kamaSeries]) {
        const got = f(lead, 10), mine = f(v.slice(7), 10);
        mine.forEach((x, j) => assert.equal(got[j + 7], x));
        assert.ok(got.slice(0, 7).every((x) => x == null));
      }
    }
  } finally {
    C.chartsEngine(on);
  }
});

// The door skips the engine for a series shorter than the period (no window is full): the engine must agree, by having
// no reading or refusing, for every type, with and without highs and lows.
test("a series shorter than an MA's period has no reading, as the engine says", () => {
  const v = walkWithGaps([]);
  for (const type of ["SMA", "EMA", "WMA", "HMA", "DEMA", "TEMA", "KAMA", "T3", "ALMA", "LSMA", "SLSMA", "FRAMA"] as const) {
    for (const p of [2, 3, 10, 21, 50, 200]) {
      for (const hl of [false, true]) {
        const n = p - 1, c = v.slice(0, n);
        const opts = hl ? { highs: c.map((x) => x * 1.01), lows: c.map((x) => x * 0.99), t3Source: "hlc2_close" as const, lsmaOffset: 2 } : undefined;
        const expr = C.maExpression(type, p, opts);
        let line: Float64Array | null = null;
        try {
          line = engineSeries(expr, hl ? { open: c, high: opts!.highs, low: opts!.lows, close: c, volume: c.map(() => 0) } : Float64Array.from(c));
        } catch {
          line = null; // refused: no reading either
        }
        if (line) assert.ok(line.every((x) => !Number.isFinite(x)), `${expr} on ${n} bars has a reading`);
        const on = C.chartsOnEngine();
        try {
          C.chartsEngine(true);
          assert.deepEqual(C.computeMaByType(c, p, type, opts), Array(n).fill(null), `${expr} on ${n} bars`);
        } finally {
          C.chartsEngine(on);
        }
      }
    }
  }
});

test("onSeries reads a plain series through a bar function, aligned with it", () => {
  const on = C.chartsOnEngine();
  try {
    C.chartsEngine(true);
    const v = walkWithGaps([]);
    const mm = C.onSeries(v, (bars) => C.computeMinMaxNorm(bars, 20));
    assert.equal(mm.length, v.length);
    assert.equal(mm[18], null);
    for (let i = 19; i < v.length; i++) {
      const w = v.slice(i - 19, i + 1), lo = Math.min(...w), hi = Math.max(...w);
      assert.ok(Math.abs((mm[i] as number) - ((v[i] - lo) / (hi - lo)) * 100) < 1e-9, `bar ${i}`);
    }
  } finally {
    C.chartsEngine(on);
  }
});

// ── The research pages' own indicators (part 2, batch A) ────────────────────────────────────────────────────────────

type Fx = { name: string; dates: string[]; bars: number[][] };
/** A walk with frozen stretches (a halted name), weekdays only, with volume. */
function frozenFx(): Fx {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const s: Fx = { name: "FROZEN", dates: [], bars: [] };
  let c = 20, day = Date.UTC(2020, 0, 1);
  for (let i = 0; i < 900; i++) {
    const frozen = (i >= 200 && i < 240) || (i >= 500 && i < 600) || (i >= 700 && i < 760);
    const o = c;
    if (!frozen) c = Math.max(1, c * Math.exp((rnd() - 0.5) * 0.04));
    const h = frozen ? c : Math.max(o, c) * (1 + rnd() * 0.01), l = frozen ? c : Math.min(o, c) * (1 - rnd() * 0.01);
    while ([0, 6].includes(new Date(day).getUTCDay())) day += 86400000;
    s.dates.push(new Date(day).toISOString().slice(0, 10));
    day += 86400000;
    s.bars.push([frozen ? c : o, h, l, c, frozen ? 0 : 1000 + 500 * rnd()]);
  }
  return s;
}
const FX: Fx[] = [...(bridgeSeries() as Fx[]), tickSeries() as Fx, frozenFx()];
const colsOf = (s: Fx) => ({ h: s.bars.map((b) => b[1]), l: s.bars.map((b) => b[2]), c: s.bars.map((b) => b[3]), v: s.bars.map((b) => b[4]) });

/** The door's answer with the engine off (the TypeScript) and on. */
function bothWays<T>(f: () => T): [T, T] {
  const was = C.chartsOnEngine();
  try {
    C.chartsEngine(false);
    const ts = f();
    C.chartsEngine(true);
    return [ts, f()];
  } finally {
    C.chartsEngine(was);
  }
}
/** Two lines bar for bar: the same reading to 1e-9 of the value (or of the line's largest, with `ofLine`), or neither
 *  has one. `skip` names bars E1 may blank. */
function sameLine(what: string, ts: readonly (number | null | undefined)[], en: readonly (number | null | undefined)[], skip?: (i: number) => boolean, ofLine = false) {
  assert.equal(en.length, ts.length, `${what}: length`);
  let top = 1;
  if (ofLine) for (const a of ts) if (a != null && Number.isFinite(a)) top = Math.max(top, Math.abs(a));
  for (let i = 0; i < ts.length; i++) {
    const a = ts[i], b = en[i];
    const fa = a != null && Number.isFinite(a), fb = b != null && Number.isFinite(b);
    if (skip?.(i) && !fb) continue;
    assert.equal(fb, fa, `${what}, bar ${i}: ${a} vs ${b}`);
    if (fa && fb) assert.ok(Math.abs((a as number) - (b as number)) <= 1e-9 * Math.max(top, Math.abs(a as number)), `${what}, bar ${i}: ${a} vs ${b}`);
  }
}

test("HARSI's price candles, %K, %D and RSI are the TypeScript's, through the door", () => {
  for (const s of FX) {
    const { h, l, c } = colsOf(s);
    for (const opts of [{}, { candleSmoothing: 3, rsiLength: 14, stochLength: 10 }, { rsiSmoothed: false, candleLength: 7 }]) {
      const [ts, en] = bothWays(() => C.harsiCompute(c, h, l, opts));
      for (const k of ["haOpen", "haHigh", "haLow", "haClose", "values"] as const) sameLine(`${s.name} ${JSON.stringify(opts)} ${k}`, ts[k], en[k]);
      // The RSI, %K and %D: E1 blanks a frozen price's.
      for (const k of ["rsi", "stochK", "stochD"] as const) sameLine(`${s.name} ${JSON.stringify(opts)} ${k}`, ts[k], en[k], () => s.name === "FROZEN");
    }
  }
});

test("HARSI's candle colours of a line are the TypeScript's", () => {
  for (const s of FX) {
    const { h, l, c } = colsOf(s);
    const rsi = harsiTs.harsiCompute(c, h, l, { rsiLength: 14 }).rsi;
    for (const line of [rsi, rsi.map((x) => (x == null ? null : x * 0.625 + 50)), c]) {
      const [ts, en] = bothWays(() => C.harsiCandleColors(line));
      assert.deepEqual(en, ts, s.name);
    }
  }
});

test("HARSI's live weekly RSI is the TypeScript's, but where the price is frozen (E1)", () => {
  for (const s of FX) {
    const { h, l, c } = colsOf(s);
    const wk = weeklyBarsFromDaily(s.dates, c, h, l);
    for (const p of [7, 14]) {
      const [ts, en] = bothWays(() => C.harsiLiveRsi(c, h, l, wk.weekOfBar, p));
      sameLine(`${s.name} live(${p})`, ts, en, () => s.name === "FROZEN");
    }
  }
  // E1 blanks only where the week so far and the 14 before it are alike: 100 frozen days hold 20 weeks.
  const s = frozenFx(), { h, l, c } = colsOf(s);
  const wk = weeklyBarsFromDaily(s.dates, c, h, l);
  const [ts, en] = bothWays(() => C.harsiLiveRsi(c, h, l, wk.weekOfBar, 14));
  const blank = en.filter((x, i) => x == null && ts[i] != null).length;
  assert.ok(blank > 0 && blank < 40, `${blank} days blanked`);
});

test("TVA is the TypeScript's, through the door", () => {
  for (const s of FX) {
    const { c, v } = colsOf(s);
    for (const [len, smo, mult] of [[15, 3, 5], [5, 1, 2], [30, 8, 1.5]] as const) {
      const [ts, en] = bothWays(() => C.tvaCompute(c, v, len, smo, mult));
      for (const k of ["os_raw", "os", "a", "b", "bullPressure", "bearPressure", "values", "signal"] as const) sameLine(`${s.name} tva(${len}, ${smo}, ${mult}) ${k}`, ts[k] ?? [], en[k] ?? []);
    }
    const [ts, en] = bothWays(() => C.tvaCompute({ closes: c, volumes: v, period: 12, smo: 2, mult: 3 }));
    sameLine(`${s.name} tva as an object`, ts.os, en.os);
  }
  // Too short, or no volume a bar: nothing, as the TypeScript.
  const [ts, en] = bothWays(() => C.tvaCompute([1, 2, 3], [1, 1, 1], 15));
  assert.deepEqual(en, ts);
  assert.deepEqual(bothWays(() => C.tvaCompute([1, 2, 3, 4], [1], 2))[1].os, []);
  assert.equal(typeof tvaTs.tvaCompute, "function");
});

// DEMA, TEMA and KAMA are seeded as TA-Lib seeds them, so their slopes differ early (charts-engine-cases' CHARTS_KNOWN):
// not here. A slope is in bps or % of ATR a bar, and an ATR that a frozen price has worn down to nothing magnifies the
// last digit of an average, so it is held to 1e-9 of the line's largest.
test("MA Slope's whole reading is the TypeScript's, through the door", () => {
  const variants: Partial<maSlopeTs.MaSlopeParams>[] = [
    {},
    { maType: "SMA", period: 20, slopeLookback: 5, trendFilter: "counter" },
    { maType: "HMA", period: 30, measure: "regress", thresholdMode: "tstat", normalization: "atr" },
    { maType: "EMA", period: 10, measure: "kalman", confirmBars: 2, minBarsBetween: 0, trendFilter: "with" },
    { period: 100, detectCurvature: false, thresholdK: 0 },
    { maType: "WMA", period: 21, thresholdK: 0.6 },
    { maType: "LSMA", period: 25, measure: "regress", thresholdMode: "tstat" },
    { maType: "SLSMA", period: 12, thresholdMode: "tstat", normalization: "atr" },
    { maType: "ALMA", period: 20 },
    { maType: "T3", period: 10, measure: "kalman" },
  ];
  for (const s of FX) {
    const { h, l, c } = colsOf(s);
    for (const v of variants) {
      const params = { ...maSlopeTs.defaultMaSlopeParams(), ...v };
      for (const opts of [undefined, { highs: h, lows: l }]) {
        const what = `${s.name} ${JSON.stringify(v)}${opts ? " with highs" : ""}`;
        const [ts, en] = bothWays(() => C.computeMaSlopeSeries(c, params, opts));
        for (const k of ["ma", "slope", "curvature"] as const) sameLine(`${what} ${k}`, ts[k], en[k], undefined, k !== "ma");
        assert.equal(en.warmupIdx, ts.warmupIdx, `${what} warm-up`);
        assert.deepEqual(en.events.map((e) => [e.idx, e.kind, e.direction]), ts.events.map((e) => [e.idx, e.kind, e.direction]), `${what} events`);
        en.events.forEach((e, k) => {
          const t = ts.events[k];
          assert.ok(Math.abs(e.slope - t.slope) <= 1e-7 * Math.max(1, Math.abs(e.slope)) && Math.abs(e.maValue - t.maValue) <= 1e-9 * Math.max(1, Math.abs(e.maValue)), `${what} event ${k}`);
        });
      }
    }
  }
});

test("the Trend Template's grade is the TypeScript's, through the door", () => {
  for (const s of FX) {
    const { h, l, c } = colsOf(s);
    const daily: trendTs.TrendBar[] = s.dates.map((time, i) => ({ time, close: c[i], high: h[i], low: l[i] }));
    const closesOnly: trendTs.TrendBar[] = daily.map(({ time, close }) => ({ time, close }));
    for (const frame of ["daily", "weekly", "monthly"] as const) {
      for (const bars of [daily, closesOnly]) {
        const fb = trendTs.toFrameBars(bars, frame);
        for (const end of [fb.length, Math.floor(fb.length * 0.6), 30]) {
          const part = fb.slice(0, end);
          for (const rs of [null, 85]) {
            const [ts, en] = bothWays(() => C.gradeTrendTemplate(part, frame, { ...trendTs.TREND_TEMPLATE_DEFAULTS, slopeMonths: 2 }, rs));
            assert.deepEqual(en, ts, `${s.name} ${frame} ${bars === daily ? "" : "closes "}to ${end}, rs ${rs}`);
          }
        }
      }
    }
  }
});

// ── Similar Setups' features (part 2, batch B) ──────────────────────────────────────────────────────────────────────

/** Features whose engine indicator is seeded as TA-Lib seeds it (charts-engine-cases' CHARTS_KNOWN): they start
 *  elsewhere and agree once the seed has faded. */
const SETUP_SEEDED = new Set(["kamaDist50", "t3Dist50", "macd_line", "macd_signal", "macd_hist", "adx14", "plusDI14", "minusDI14", "stoch_k14"]);
/** Features whose readings next to a frozen price (E1) differ, each with why and how many bars after one. */
const SETUP_E1_EDGE: Record<string, { why: string; bars: number }> = {
  stoch_k14: { why: "the Stochastic's smoothing still holds frozen bars for a few bars after one", bars: 15 },
  stoch_d14: { why: "the same, smoothed again", bars: 15 },
  stochRsi14: { why: "the window of a frozen price's RSI is flat", bars: 15 },
  linreg_r2_60: { why: "a window nearly all one price: the engine's centred sums keep digits the TypeScript's lose (1e-8)", bars: 15 },
  bbPctB20: { why: "a window nearly all one price: TA-Lib's running variance is good to about 1e-8 of the price, the deviation is that small", bars: 21 },
  bbWidth20: { why: "the same", bars: 21 },
};
/** A walk to be the benchmark. */
function benchWalk(n: number): number[] {
  let seed = 99, c = 100;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  return Array.from({ length: n }, () => (c *= Math.exp((rnd() - 0.5) * 0.02)));
}

test("Similar Setups' features are the TypeScript's, through the door", () => {
  const keys = setupsTs.featureKeys;
  assert.equal(keys.length, 95);
  let compared = 0;
  for (const s of FX) {
    const { h, l, c, v } = colsOf(s);
    const o = s.bars.map((b) => b[0]);
    const n = c.length;
    // A frozen price near the bar: one of the last w closes repeats the one before.
    const frozenNear = (i: number, w: number) => { for (let j = Math.max(1, i - w + 1); j <= i; j++) if (c[j] === c[j - 1]) return true; return false; };
    const modes: [string, setupsTs.FeatureComputeInput][] = [
      ["every price, a benchmark", { closes: c, highs: h, lows: l, opens: o, volumes: v, benchCloses: benchWalk(n) }],
      ["no opens", { closes: c, highs: h, lows: l, volumes: v }],
      ["closes only", { closes: c }],
      ["closes and volume", { closes: c, volumes: v }],
    ];
    for (const [mode, ctx] of modes) {
      const [ts, en] = bothWays(() => C.computeFeatures(keys, ctx));
      assert.deepEqual(Object.keys(en), Object.keys(ts), `${s.name} ${mode}: the features`);
      for (const k of keys) {
        const what = `${s.name} ${mode} ${k}`;
        if (k === "framaDist50") continue; // below
        if (SETUP_SEEDED.has(k)) {
          // The last 100 bars agree to 1e-5 of the line's largest (KAMA's slow seed fades slowest).
          let top = 1;
          for (const a of ts[k]) if (Number.isFinite(a)) top = Math.max(top, Math.abs(a));
          for (let i = n - 100; i < n; i++) {
            if (s.name === "FROZEN" && !Number.isFinite(en[k][i])) continue;
            assert.ok(Number.isFinite(ts[k][i]) && Number.isFinite(en[k][i]) && Math.abs(ts[k][i] - en[k][i]) <= 1e-5 * top, `${what}, bar ${i}: ${ts[k][i]} vs ${en[k][i]}`);
          }
          continue;
        }
        const edge = s.name === "FROZEN" ? SETUP_E1_EDGE[k]?.bars : undefined;
        const near = (i: number) => edge !== undefined && frozenNear(i, edge);
        sameLine(what, ts[k].map((x, i) => (near(i) ? NaN : x)), en[k].map((x, i) => (near(i) ? NaN : x)),
          () => s.name === "FROZEN", true);
        compared++;
      }
      // FRAMA is the engine's (Charts' framaSeries): Similar Setups' copy measured its second half-window over the whole
      // window, and started 24 bars late.
      const fr = engineSeries("frama(length=50)", { open: Float64Array.from(c), high: Float64Array.from(ctx.highs ?? c), low: Float64Array.from(ctx.lows ?? c), close: Float64Array.from(c), volume: new Float64Array(n) });
      sameLine(`${s.name} ${mode} framaDist50`, Array.from(fr, (m, i) => (Number.isFinite(m) && m > 0 ? c[i] / m - 1 : NaN)), en.framaDist50, () => s.name === "FROZEN", true);
    }
  }
  // Every feature but the seeded ones and FRAMA, bar for bar, in each series and mode.
  assert.equal(compared, FX.length * 4 * (keys.length - SETUP_SEEDED.size - 1));
});

test("Similar Setups' features: what the TypeScript does with odd input, the door does", () => {
  const { h, l, c, v } = colsOf(FX[0]);
  const ctx = { closes: c, highs: h, lows: l, volumes: v };
  for (const [what, f] of [
    ["unknown and repeated features are left out", () => C.computeFeatures(["rsi14", "nope", "rsi14", "ret20"], ctx)],
    ["the old argument order", () => C.computeFeatures(ctx as never, ["vol30", "cmf20"])],
    ["every feature when none are named", () => C.computeFeatures(ctx)],
    ["no closes", () => C.computeFeatures(["rsi14"], { closes: [] })],
    ["a short series", () => C.computeFeatures(["rsi14", "smaDist200", "hurst100"], { closes: c.slice(0, 30) })],
    ["a short benchmark", () => C.computeFeatures(["relStr20", "rollBeta60Bench", "ratioVsBench"], { closes: c, benchCloses: c.slice(0, 300).map((x) => x * 1.1) })],
  ] as const) {
    const [ts, en] = bothWays(f as () => Record<string, number[]>);
    assert.deepEqual(Object.keys(en), Object.keys(ts), what);
    for (const k of Object.keys(ts)) if (!SETUP_SEEDED.has(k) && k !== "framaDist50") sameLine(`${what}: ${k}`, ts[k], en[k], undefined, true);
  }
});

// ── Pair Rank's kernel (part 3, R1) ─────────────────────────────────────────────────────────────────────────────────

/** Two arrays the same to the bit (a NaN is a NaN). */
function sameBits(what: string, a: ArrayLike<number>, b: ArrayLike<number>) {
  assert.equal(a.length, b.length, `${what}: length`);
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i]) && !(Number.isNaN(a[i]) && Number.isNaN(b[i]))) assert.fail(`${what}: bar ${i}: ${a[i]} against ${b[i]}`);
}

test("Pair Rank's readings are the engine's lines, one series or many at a time", () => {
  const was = C.chartsOnEngine();
  try {
    C.chartsEngine(true);
    const c = colsOf(FX[0]).c.map(Math.log), d = colsOf(FX[1]).c.map(Math.log);
    const x = Float64Array.from(c, (v, i) => v - d[i]);
    const long = Float64Array.from({ length: 40_000 }, (_, i) => Math.sin(i / 50) * 0.2 + i * 1e-5); // past the memory path's room
    const many = [x, x.subarray(0, 5), long, x.subarray(300), Float64Array.from(x, (v, i) => (i < 30 ? NaN : v)), x.subarray(0, 0)];
    for (const r of [{ kind: "rsi", len: 14 }, { kind: "rsi", len: 2 }, { kind: "sma", len: 50 }, { kind: "sma", len: 200 }, { kind: "macdHist", fast: 12, slow: 26, signal: 9 }] as C.KernelRead[]) {
      const expr = C.kernelExpr(r);
      const batch = C.kernelLines(r, many);
      many.forEach((m, k) => {
        let alone: Float64Array;
        try { alone = engineSeries(expr, m); } catch { alone = new Float64Array(m.length).fill(NaN); } // too short: no reading
        sameBits(`${expr}, series ${k}`, batch[k], alone);
      });
    }
  } finally {
    C.chartsEngine(was);
  }
});

/** Legs for a Pair Rank run: the fixture's closes as logs, on one axis, with a leg listed twice (a ratio frozen for good:
 *  E1, no RSI) and one that starts late. */
function pairLegs(): { dates: string[]; series: Float64Array[] } {
  const n = Math.min(...FX.map((s) => s.bars.length));
  const logs = FX.map((s) => Float64Array.from(colsOf(s).c.slice(0, n), Math.log));
  const dates = FX[FX.length - 1].dates.slice(0, n);
  return { dates, series: [...logs, Float64Array.from(logs[0]), Float64Array.from(logs[1], (v, i) => (i < 120 ? NaN : v))] };
}
const PAIR_SPECS: Array<[string, JudgeSpec[]]> = [
  ...JUDGE_PRESETS.filter((p) => p.basis === "close").map((p) => [p.id, p.specs] as [string, JudgeSpec[]]),
  ["direction", DIRECTION_SPECS],
  ["settings", [{ id: "rsi", weight: 1, sign: -1, params: { len: 5 } }, { id: "macdH", weight: 1, sign: 1, params: { fast: 5, slow: 35, sig: 5 } }, { id: "maTrend", weight: 1, sign: 1, params: { fast: 10, slow: 30, slopeBars: 5 } }]],
];

test("Pair Rank scores a pair the same alone, in a chunk of pairs, and in the walk-forward's fast and per-date paths", () => {
  const was = C.chartsOnEngine();
  try {
    C.chartsEngine(true);
    const { dates, series } = pairLegs();
    const n = series.length, P = pairCount(n);
    for (const [what, specs] of PAIR_SPECS) {
      const chunk = scorePairChunk({ dates, series, specs, start: 0, end: P, n, minBars: 60, freq: "daily", keepParts: true });
      let p = 0;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++, p++) {
        const x = alignedLogRatio(series[i], series[j], null);
        const one = scoreSeries(x, specs);
        assert.equal(chunk.s[p], Math.fround(one.s), `${what} ${i}/${j}: s`);
        assert.equal(chunk.conf[p], Math.fround(one.conf), `${what} ${i}/${j}: conf`);
        specs.forEach((_, k) => assert.equal(chunk.parts![p * specs.length + k], Math.fround(one.parts[k]), `${what} ${i}/${j}: part ${k}`));
      }
      const endIdxs = monthEndIndices(dates).filter((e) => e > 250).map((e) => e + 1);
      const base = { dates, series, specs, n, minBars: 60, freq: "daily" as const, endIdxs, keepParts: true };
      const fast = scorePairsAtDates(base), slow = scorePairsAtDates({ ...base, noFastPath: true });
      for (let d = 0; d < endIdxs.length; d++) {
        sameBits(`${what} date ${d}: s`, fast.s[d], slow.s[d]);
        sameBits(`${what} date ${d}: conf`, fast.conf[d], slow.conf[d]);
        sameBits(`${what} date ${d}: parts`, fast.parts![d], slow.parts![d]);
      }
    }
  } finally {
    C.chartsEngine(was);
  }
});

test("Pair Rank's RSI judge is the engine's RSI, and has no reading where the ratio is frozen (E1)", () => {
  const was = C.chartsOnEngine();
  try {
    C.chartsEngine(true);
    const { series } = pairLegs();
    const rsi = getJudge("rsi")!;
    const x = alignedLogRatio(series[0], series[1], null);
    const line = engineSeries("rsi(timeperiod=14)", x);
    const got = rsi.score(x, rsi.defaults);
    assert.equal(got.conf, 1);
    assert.equal(got.s, (line[line.length - 1] - 50) / 50);
    const frozen = alignedLogRatio(series[0], series[FX.length], null); // a leg and the same leg listed again
    assert.ok(frozen.every((v) => v === 0));
    assert.deepEqual(Array.from(engineSeries("rsi(timeperiod=14)", frozen), Number.isNaN), new Array(frozen.length).fill(true), "E1");
    assert.deepEqual([rsi.score(frozen, rsi.defaults).s, rsi.score(frozen, rsi.defaults).conf], [0, 0], "a frozen ratio: no reading, not 50");
  } finally {
    C.chartsEngine(was);
  }
});
