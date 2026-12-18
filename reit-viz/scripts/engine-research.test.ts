// The research pages on the alert engine (docs/one-indicator-library-plan.md step 4 part 1): research code computes
// every indicator Charts or the engine has through lib/engine/charts, never with a copy of its own or Charts'
// TypeScript; each worker that reaches it turns the engine on (lib/engine/worker onEngine), and so does each server job
// (server/engine.ts engineOnNode), so a page, its workers and its nightly run compute alike. The exceptions are named
// with why: the Pair Rank family until part 3 (R1), and what part 2 moves into Go.
//   node scripts/build-engine.mjs && npx tsx --tsconfig tsconfig.json --test scripts/engine-research.test.ts
import { before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { engineReadyNode } from "../server/engine";
import * as C from "@/lib/engine/charts";
import { engineSeries } from "@/lib/engine";
import { wilderRSI as tsWilderRSI } from "@/lib/rsi";

const ROOT = path.resolve(import.meta.dirname, "..");
const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join("/");
const read = (f: string) => fs.readFileSync(path.resolve(ROOT, f), "utf8");
const walk = (d: string): string[] =>
  fs.readdirSync(path.resolve(ROOT, d), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(`${d}/${e.name}`) : /\.(ts|tsx)$/.test(e.name) ? [`${d}/${e.name}`] : []);
const CLIENT = walk("client/src");

/** Charts' TypeScript, which the door falls back to: it may hold the formulas and import itself. */
const CHARTS_TS = /^client\/src\/lib\/(?:indicators|quantIndicators|candleIndicators|maEngine|macdSrLevels|maSlope|harsi|harsiAlert|responseAnalog|trendTemplate|rsi)\.ts$|^client\/src\/lib\/engine\//;

// ── Imports ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Files that still take one of the door's functions from Charts' TypeScript, each with why. */
const STILL_TS: Record<string, { names: string[]; why: string }> = {
  "client/src/lib/indicatorCompute.ts": {
    names: ["computeRSI", "computeMACD", "computeStochastic", "computeROC", "computeATRFromOHLC", "computeBollingerBands", "computeMaByType"],
    why: "Pair Rank's pipes: Charts' TypeScript in every thread until part 3 raises Pair Rank's recipe (R1)",
  },
  "client/src/components/EvaluatorPanel.tsx": { names: ["harsiCompute"], why: "reads HARSI's Heikin-Ashi candles, which the door gives in part 2" },
  "client/src/lib/rangeEngine.ts": { names: ["harsiCompute"], why: "reads HARSI's Heikin-Ashi candles (part 2)" },
  "client/src/workers/harsiOptimizer.worker.ts": { names: ["harsiCompute"], why: "reads HARSI's Heikin-Ashi candles (part 2)" },
  "client/src/lib/harsiDeciles.ts": { names: ["harsiCompute"], why: "HARSI MTF's deciles, research-only, move into Go in part 2" },
  "client/src/components/ResponseLegsPanel.tsx": {
    names: ["responseAnalogDetailAt"],
    why: "the comparison on the engine's input, which is the engine's legs exactly (charts-engine-cases FROM_INPUT) and " +
      "carries the reversal, median and ratio the engine's records don't",
  },
};

test("research code takes the door's functions from the door, not from Charts' TypeScript", () => {
  const offered = new Set(Object.keys(C).filter((k) => typeof (C as Record<string, unknown>)[k] === "function" && !/^charts|^maExpression$/.test(k)));
  for (const k of ["computeResponseAnalogOnBars", "responseAnalogDetailAt"]) offered.add(k);
  const tsModules = /^(?:\.\/|\.\.\/lib\/|@\/lib\/)(?:indicators|quantIndicators|candleIndicators|maEngine|macdSrLevels|maSlope|harsi|harsiAlert|responseAnalog|trendTemplate|rsi)$/;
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
  "client/src/lib/pairRank.ts": "Pair Rank's kernel (smaAt / ema / rsiLast): onto the engine in part 3 (R1)",
  "client/src/lib/tva.ts": "TVA, research-only: into Go in part 2",
  "client/src/lib/similarSetupsAlgorithms.ts": "Similar Setups' features: into Go in part 2",
  "client/src/lib/harsiDeciles.ts": "HARSI MTF's deciles: into Go in part 2",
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
const OFF: Record<string, string> = {
  "client/src/workers/pairRank.worker.ts": "Pair Rank: part 3 (R1) puts its kernel and pipes on the engine with a new recipe",
  "server/dailyRanks/worker.ts": "Daily Ranks runs Pair Rank's kernel and pipes: part 3 (R1), with a new history",
  "server/directionRanks/worker.ts": "Direction Ranks scores with Pair Rank's kernel: part 3 (R1), with a new history",
};

test("every research worker that reaches the door turns the engine on before its first job", () => {
  const workers = CLIENT.filter((f) => f.startsWith("client/src/workers/") && f.endsWith(".worker.ts"));
  const reach = workers.filter((w) => reachesDoor(w));
  assert.ok(reach.length >= 15, `only ${reach.length} workers reach the door: is the graph reading imports?`);
  const bad = reach.filter((w) => !OFF[w] && !/self\.onmessage\s*=\s*onEngine\(/.test(read(w)));
  assert.deepEqual(bad, [], "wrap self.onmessage in onEngine(...) from @/lib/engine/worker");
  const wrongly = workers.filter((w) => OFF[w] && /onEngine\(/.test(read(w)));
  assert.deepEqual(wrongly, [], "these stay on the TypeScript until part 3");
});

test("every server job that reaches the door turns the engine on", () => {
  const entries = [...read("script/build.ts").matchAll(/entryPoints:\s*\["([^"]+)"\]/g)].map((m) => m[1]).filter((e) => e !== "server/index.ts");
  assert.ok(entries.length >= 6, "script/build.ts's worker entries");
  const bad = entries.filter((e) => reachesDoor(e) && !OFF[e] && !/await engineOnNode\(\)|engineOnNode\(\)\.then\(/.test(read(e)));
  assert.deepEqual(bad, [], "call engineOnNode() (server/engine.ts) before the job computes");
  for (const e of Object.keys(OFF).filter((k) => k.startsWith("server/"))) assert.doesNotMatch(read(e), /engineOnNode\(/, `${e} stays on the TypeScript until part 3`);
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
