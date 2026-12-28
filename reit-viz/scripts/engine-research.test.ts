// The research pages on the alert engine (docs/one-indicator-library-plan.md step 4 part 1): research code computes
// every indicator Charts or the engine has through lib/engine/charts, never with a copy of its own or Charts'
// TypeScript; each worker that reaches it turns the engine on (lib/engine/worker onEngine), and so does each server job
// (server/engine.ts engineOnNode), so a page, its workers and its nightly run compute alike. The exceptions are named
// with why. Part 2's batch A put the research-only indicators the rest read into Go: TVA, HARSI's price candles and live
// weekly RSI, MA Slope's whole reading and the Trend Template's grade; batch B Similar Setups' features. Each was held
// here to the TypeScript it replaced until step 8 deleted it, and now to the numbers it gave then
// (fixtures/engine-research.golden.json, ./door-golden). Part 3 put Pair Rank's kernel and pipes on the door (R1): its RSI,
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
import { defaultMaSlopeParams, type MaSlopeParams } from "@/lib/maSlope";
import { toFrameBars, TREND_TEMPLATE_DEFAULTS, type TrendBar } from "@/lib/trendTemplate";
import { featureKeys, type FeatureComputeInput } from "@/lib/similarSetupsAlgorithms";
import { weeklyBarsFromDaily } from "@/lib/completedWeeks";
import { JUDGE_PRESETS, alignedLogRatio, getJudge, monthEndIndices, pairCount, scorePairChunk, scorePairsAtDates, scoreSeries, type JudgeSpec } from "@/lib/pairRank";
import { DIRECTION_SPECS } from "@/lib/directionRank";
import { bridgeSeries, tickSeries } from "./indicator-parity-fixture";
import { golden } from "./door-golden";

const stored = golden("engine-research.golden.json");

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
    why: "the comparison on the engine's input, which is the engine's legs exactly (engine-charts: \"the legs panel's " +
      "legs are the engine's\") and carries the reversal, median and ratio the engine's records don't",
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
// No file of the app's (research or not) computes an indicator with a copy of its own: scripts/one-library.test.ts.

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

// The server's own thread: with no TypeScript behind the door (step 8 part 1), a route that reads an indicator there
// gets nothing until the engine is on. server/index.ts starts it at boot, and each server module whose imports reach the
// door is listed here with the thread it runs on and where that thread turns the engine on: a new one fails until it is.
const SERVER_PATHS: Record<string, string> = {
  "server/engine.ts": "the switch itself",
  "server/absDirection/index.ts": "Chart says on demand: awaits engineOnNode() before directionNow (asserted above)",
  "server/absDirection/worker.ts": "a worker entry (checked above)",
  "server/alerts/adapters.ts": "only server/alerts/worker.ts imports it: a worker entry",
  "server/alerts/research.ts": "only server/alerts/worker.ts imports it: a worker entry",
  "server/alerts/pageRuns.ts": "only server/alerts/worker.ts imports it: a worker entry",
  "server/alerts/pageScreenSpecs.ts": "only server/alerts/worker.ts imports it: a worker entry",
  "server/dailyRanks/index.ts": "the schedule and routes: setupHash and the list's shape; the lists are made in its worker",
  "server/mcp/siteTools.ts": "daily_ranks' Sizes view: aloneRanks (lib/dailyRank, through lib/dailySizesView) orders the list's stored own readings, and Pair Rank's composites (lib/pairRankComposites) name and check judges by the judges' table; the judge builder's tools (judgeBuilder) await engineOnNode() before reading the builder's indicators (lib/indicatorCompute's catalog, whose undeclared lines are read off synthetic bars, as the builder reads them; asserted above). No tool reads an indicator on a name's bars",
  "server/dailyRanks/worker.ts": "a worker entry",
  "server/directionRanks/index.ts": "the schedule and routes: the specs and keys; the runs are made in its worker",
  "server/directionRanks/worker.ts": "a worker entry",
  "server/setupsLog/index.ts": "the schedule and routes; the log is made in its worker",
  "server/setupsLog/worker.ts": "a worker entry",
  "server/vsModels/worker.ts": "a worker entry",
  "server/pairsScreenExtras.ts": "the pairs screen's MA state: server/routes.ts awaits engineOnNode() before screenPairMaps",
  "server/stockAlerts/signals/trend.ts": "Signal Performance's direction: trendAtFire (signals/source.ts) awaits engineOnNode()",
  "server/harsiSetup.ts": "POST /api/harsi-setup on the server's own thread: harsiReadings awaits engineOnNode() first (asserted above)",
};

test("the server's own thread turns the engine on, and each of its paths to the door is listed", () => {
  assert.match(read("server/index.ts"), /engineOnNode\(\)/, "server/index.ts starts the engine at boot");
  assert.match(read("server/routes.ts"), /await engineOnNode\(\);\s*\n\s*const results = await screenPairMaps\(/);
  assert.match(read("server/stockAlerts/signals/source.ts"), /await engineOnNode\(\)/);
  assert.match(read("server/harsiSetup.ts"), /await engineOnNode\(\)/);
  assert.match(read("server/mcp/siteTools.ts"), /if \(!\(await engineOnNode\(\)\)\) throw new Error\("the indicator engine didn't start on the server: the judge builder's indicators can't be read"\);\s*\n\s*return \{ catalog: IC\.computeCatalog\(\)/);
  const server: string[] = [];
  (function walkServer(d: string) {
    for (const e of fs.readdirSync(path.resolve(ROOT, d), { withFileTypes: true })) {
      const f = `${d}/${e.name}`;
      if (e.isDirectory()) walkServer(f);
      else if (/\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name)) server.push(f);
    }
  })("server");
  const reaching = server.filter((f) => deps(f).some((d) => !d.startsWith("server/") && reachesDoor(d)));
  assert.ok(reaching.length >= 8, `only ${reaching.length} server files reach the door: is the graph reading imports?`);
  assert.deepEqual(reaching.filter((f) => !SERVER_PATHS[f]), [], "list it in SERVER_PATHS with where its thread turns the engine on");
  assert.deepEqual(Object.keys(SERVER_PATHS).filter((f) => !reaching.includes(f)), [], "no longer reaches the door: take it off SERVER_PATHS");
});

// ── The door's research arrays ──────────────────────────────────────────────────────────────────────────────────────

before(async () => {
  await engineReadyNode();
  C.chartsEngine(true);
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

// Each read on walks with missing values, held to the numbers it gave when it last matched lib/rsi's and Charts' ATR and
// Stochastic TypeScript (2026-12-21): a change into or out of a missing value is none, and a price whose changes have
// been none for `period` bars running has no reading (E1).
test("the door's RSI, ATR and Stochastic read missing values as they did", () => {
  for (const gaps of [[], [60], [60, 61, 150], [259], [5]]) {
    const v = walkWithGaps(gaps);
    for (const p of [14, 2]) stored.hold(`research wilderRSI gaps [${gaps}] (${p})`, C.wilderRSI(v, p));
  }
  const v = walkWithGaps([100]);
  const h = v.map((x) => x * 1.01), l = v.map((x) => x * 0.99);
  stored.hold("research atrSeries gap 100", C.atrSeries(h, l, v, 14));
  stored.hold("research stochSeries gap 100", C.stochSeries(h, l, v, 14, 3, 1).k);
  stored.done("research wilderRSI ");
  stored.done("research atrSeries ");
  stored.done("research stochSeries ");
});

test("a moving average averages the values a series has", () => {
  // An RSI's warm-up, then a hole such as E1 leaves (a price that didn't move for 14 bars): Charts averages the line's points.
  const rsi = C.wilderRSI(walkWithGaps([]), 14).map((x, i) => (x == null || (i >= 120 && i < 140) ? NaN : x));
  const defined = rsi.map((x, i) => [x, i] as const).filter(([x]) => Number.isFinite(x));
  for (const [name, f] of [["smaSeries", C.smaSeries], ["emaSeries", C.emaSeries], ["hmaSeries", C.hmaSeries], ["wmaSeries", C.wmaSeries], ["lsmaSeries", C.lsmaSeries]] as const) {
    const got = f(rsi, 10);
    const own = f(defined.map(([x]) => x), 10);
    defined.forEach(([, i], j) => assert.equal(got[i], own[j], `${name} at bar ${i}`));
    for (let i = 120; i < 140; i++) assert.equal(got[i], null, `${name} in the hole`);
    assert.ok(Number.isFinite(got[200] as number), `${name} reads on after the hole`);
  }
});

test("a series that starts with missing values is read from its first value", () => {
  const v = walkWithGaps([]);
  const lead = [...Array(7).fill(NaN), ...v.slice(7)];
  const rsi = C.wilderRSI(lead, 14), own = C.wilderRSI(v.slice(7), 14);
  own.forEach((x, j) => assert.equal(rsi[j + 7], x, `rsi bar ${j + 7}`));
  for (const f of [C.smaSeries, C.hmaSeries, C.kamaSeries]) {
    const got = f(lead, 10), mine = f(v.slice(7), 10);
    mine.forEach((x, j) => assert.equal(got[j + 7], x));
    assert.ok(got.slice(0, 7).every((x) => x == null));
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

/** Two lines bar for bar: the same reading to 1e-9 of the value (or of the line's largest, with `ofLine`), or neither
 *  has one. `skip` names bars E1 may blank. */
function sameLine(what: string, a: readonly (number | null | undefined)[], b: readonly (number | null | undefined)[], skip?: (i: number) => boolean, ofLine = false) {
  assert.equal(b.length, a.length, `${what}: length`);
  let top = 1;
  if (ofLine) for (const x of a) if (x != null && Number.isFinite(x)) top = Math.max(top, Math.abs(x));
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    const fx = x != null && Number.isFinite(x), fy = y != null && Number.isFinite(y);
    if (skip?.(i) && !fy) continue;
    assert.equal(fy, fx, `${what}, bar ${i}: ${x} vs ${y}`);
    if (fx && fy) assert.ok(Math.abs((x as number) - (y as number)) <= 1e-9 * Math.max(top, Math.abs(x as number)), `${what}, bar ${i}: ${x} vs ${y}`);
  }
}

// Batch A's research-only indicators (TVA, HARSI's price candles, their colours and live weekly RSI, MA Slope's whole
// reading, the Trend Template's grade) and batch B's Similar Setups features are record functions in Go. Each was held
// here to the TypeScript it replaced, E1 and TA-Lib's seeds aside, until step 8 deleted it: now to the numbers it gave
// then (2026-12-21).
test("HARSI's price candles, %K, %D, RSI and candle colours are what they were", () => {
  for (const s of FX) {
    const { h, l, c } = colsOf(s);
    for (const opts of [{}, { candleSmoothing: 3, rsiLength: 14, stochLength: 10 }, { rsiSmoothed: false, candleLength: 7 }]) {
      stored.hold(`research harsiCompute ${s.name} ${JSON.stringify(opts)}`, C.harsiCompute(c, h, l, opts));
    }
    const rsi = C.harsiCompute(c, h, l, { rsiLength: 14 }).rsi;
    [rsi, rsi.map((x) => (x == null ? null : x * 0.625 + 50)), c].forEach((line, k) => stored.hold(`research harsiCandleColors ${s.name} ${k}`, C.harsiCandleColors(line)));
  }
  stored.done("research harsiCompute ");
  stored.done("research harsiCandleColors ");
});

test("HARSI's live weekly RSI is what it was, and a frozen price has none (E1)", () => {
  for (const s of FX) {
    const { h, l, c } = colsOf(s);
    const wk = weeklyBarsFromDaily(s.dates, c, h, l);
    for (const p of [7, 14]) stored.hold(`research harsiLiveRsi ${s.name} (${p})`, C.harsiLiveRsi(c, h, l, wk.weekOfBar, p));
  }
  stored.done("research harsiLiveRsi ");
  // E1 blanks only where the week so far and the 14 before it are alike: 100 frozen days hold 20 weeks.
  const s = frozenFx(), { h, l, c } = colsOf(s);
  const wk = weeklyBarsFromDaily(s.dates, c, h, l);
  const live = C.harsiLiveRsi(c, h, l, wk.weekOfBar, 14);
  const blank = live.filter((x, i) => x == null && i >= 500 && i < 600).length;
  assert.ok(blank > 0, "no day of the long freeze is blank");
});

test("TVA is what it was", () => {
  for (const s of FX) {
    const { c, v } = colsOf(s);
    for (const [len, smo, mult] of [[15, 3, 5], [5, 1, 2], [30, 8, 1.5]] as const) stored.hold(`research tvaCompute ${s.name} (${len}, ${smo}, ${mult})`, C.tvaCompute(c, v, len, smo, mult));
    stored.hold(`research tvaCompute ${s.name} as an object`, C.tvaCompute({ closes: c, volumes: v, period: 12, smo: 2, mult: 3 }));
  }
  // Too short, or no volume a bar: nothing.
  stored.hold("research tvaCompute too short", C.tvaCompute([1, 2, 3], [1, 1, 1], 15));
  assert.deepEqual(C.tvaCompute([1, 2, 3, 4], [1], 2).os, []);
  stored.done("research tvaCompute ");
});

test("MA Slope's whole reading is what it was", () => {
  const variants: Partial<MaSlopeParams>[] = [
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
      const params = { ...defaultMaSlopeParams(), ...v };
      for (const opts of [undefined, { highs: h, lows: l }]) {
        const r = C.computeMaSlopeSeries(c, params, opts);
        stored.hold(`research computeMaSlopeSeries ${s.name} ${JSON.stringify(v)}${opts ? " with highs" : ""}`, { ...r, events: r.events.map((e) => [e.idx, e.kind, e.direction, e.slope, e.maValue]) });
      }
    }
  }
  stored.done("research computeMaSlopeSeries ");
});

test("the Trend Template's grade is what it was", () => {
  for (const s of FX) {
    const { h, l, c } = colsOf(s);
    const daily: TrendBar[] = s.dates.map((time, i) => ({ time, close: c[i], high: h[i], low: l[i] }));
    const closesOnly: TrendBar[] = daily.map(({ time, close }) => ({ time, close }));
    for (const frame of ["daily", "weekly", "monthly"] as const) {
      for (const bars of [daily, closesOnly]) {
        const fb = toFrameBars(bars, frame);
        for (const end of [fb.length, Math.floor(fb.length * 0.6), 30]) {
          const part = fb.slice(0, end);
          for (const rs of [null, 85]) {
            stored.hold(`research gradeTrendTemplate ${s.name} ${frame} ${bars === daily ? "" : "closes "}to ${end}, rs ${rs}`, C.gradeTrendTemplate(part, frame, { ...TREND_TEMPLATE_DEFAULTS, slopeMonths: 2 }, rs));
          }
        }
      }
    }
  }
  stored.done("research gradeTrendTemplate ");
});

// ── Similar Setups' features (part 2, batch B) ──────────────────────────────────────────────────────────────────────

/** A walk to be the benchmark. */
function benchWalk(n: number): number[] {
  let seed = 99, c = 100;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  return Array.from({ length: n }, () => (c *= Math.exp((rnd() - 0.5) * 0.02)));
}

test("Similar Setups' features are what they were", () => {
  const keys = featureKeys;
  assert.equal(keys.length, 95);
  for (const s of FX) {
    const { h, l, c, v } = colsOf(s);
    const o = s.bars.map((b) => b[0]);
    const n = c.length;
    const modes: [string, FeatureComputeInput][] = [
      ["every price, a benchmark", { closes: c, highs: h, lows: l, opens: o, volumes: v, benchCloses: benchWalk(n) }],
      ["no opens", { closes: c, highs: h, lows: l, volumes: v }],
      ["closes only", { closes: c }],
      ["closes and volume", { closes: c, volumes: v }],
    ];
    for (const [mode, ctx] of modes) {
      const en = C.computeFeatures(keys, ctx);
      assert.deepEqual(Object.keys(en), keys, `${s.name} ${mode}: the features`);
      stored.hold(`research computeFeatures ${s.name} ${mode}`, en);
      // FRAMA is the engine's (Charts' framaSeries): Similar Setups' copy measured its second half-window over the whole
      // window, and started 24 bars late.
      const fr = engineSeries("frama(length=50)", { open: Float64Array.from(c), high: Float64Array.from(ctx.highs ?? c), low: Float64Array.from(ctx.lows ?? c), close: Float64Array.from(c), volume: new Float64Array(n) });
      sameLine(`${s.name} ${mode} framaDist50`, Array.from(fr, (m, i) => (Number.isFinite(m) && m > 0 ? c[i] / m - 1 : NaN)), en.framaDist50, () => s.name === "FROZEN", true);
    }
  }
  stored.done("research computeFeatures ");
});

test("Similar Setups' features: odd input reads as it did", () => {
  const { h, l, c, v } = colsOf(FX[0]);
  const ctx = { closes: c, highs: h, lows: l, volumes: v };
  for (const [what, f] of [
    ["unknown and repeated features are left out", () => C.computeFeatures(["rsi14", "nope", "rsi14", "ret20"], ctx)],
    ["the old argument order", () => C.computeFeatures(ctx as never, ["vol30", "cmf20"])],
    ["every feature when none are named", () => C.computeFeatures(ctx)],
    ["no closes", () => C.computeFeatures(["rsi14"], { closes: [] })],
    ["a short series", () => C.computeFeatures(["rsi14", "smaDist200", "hurst100"], { closes: c.slice(0, 30) })],
    ["a short benchmark", () => C.computeFeatures(["relStr20", "rollBeta60Bench", "ratioVsBench"], { closes: c, benchCloses: c.slice(0, 300).map((x) => x * 1.1) })],
  ] as const) stored.hold(`research oddFeatures ${what}`, (f as () => Record<string, number[]>)());
  stored.done("research oddFeatures ");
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

// Step 8 part 3: the breakout judge and the trend gate read the engine's Aroon and efficiency ratio. Each reads what the
// judge's own scan read, to the bit, so Daily and Direction Ranks keep their recipes (and their histories). The scans
// below are the judges' old code, the reference.
test("Pair Rank's breakout and trend gate read the engine's Aroon and efficiency ratio, to the bit", () => {
  const scanDonch = (x: Float64Array, p: Record<string, number>) => {
    const n = x.length; const L = p.win | 0;
    if (n < L + 5) return { s: 0, conf: 0, why: "short history" };
    let hi = -Infinity, lo = Infinity, iHi = -1, iLo = -1;
    for (let i = n - L; i < n; i++) { if (x[i] >= hi) { hi = x[i]; iHi = i; } if (x[i] <= lo) { lo = x[i]; iLo = i; } }
    const sinceHi = n - 1 - iHi, sinceLo = n - 1 - iLo;
    return { s: Math.exp(-sinceHi / p.tau) - Math.exp(-sinceLo / p.tau), conf: 1, why: `${L}-bar high ${sinceHi}b ago · low ${sinceLo}b ago` };
  };
  const scanGate = (x: Float64Array, p: Record<string, number>) => {
    const n = x.length, w = Math.max(p.bpd > 0 && p.bpd < 1 ? 4 : 10, p.win | 0);
    if (n < w + 1) return { s: 0, conf: 0, why: "short history" };
    let path = 0; for (let i = n - w; i < n; i++) path += Math.abs(x[i] - x[i - 1]);
    const er = path > 0 ? Math.abs(x[n - 1] - x[n - 1 - w]) / path : 0;
    let g = Math.min(1, Math.max(0, (er - p.lo) / Math.max(1e-9, p.hi - p.lo)));
    if (p.invert) g = 1 - g;
    return { s: 0, conf: g, why: `ER ${Math.round(er * 100) / 100}${p.invert ? " (chop)" : ""}` };
  };
  const was = C.chartsOnEngine();
  try {
    C.chartsEngine(true);
    const { series } = pairLegs();
    const xs = [alignedLogRatio(series[0], series[1], null), alignedLogRatio(series[1], series[2], null), alignedLogRatio(series[0], series[FX.length], null)];
    const donch = getJudge("donch")!, gate = getJudge("gateTrend")!;
    let frozen = 0;
    for (const x0 of xs) for (let end = 30; end <= x0.length; end += 23) {
      const x = x0.subarray(0, end);
      for (const win of [1, 2, 3, 21, 126]) {
        const p = { ...donch.defaults, win };
        const want = scanDonch(x, p);
        assert.deepEqual(donch.score(x, p), want, `breakout, ${end} bars, win ${win}`);
        if (x0 === xs[2] && /high 0b ago · low 0b ago/.test(want.why)) frozen++;
      }
      for (const win of [4, 21, 126]) for (const bpd of [0, 0.2]) {
        const p = { ...gate.defaults, win, bpd };
        assert.deepEqual(gate.score(x, p), scanGate(x, p), `trend gate, ${end} bars, win ${win}, bpd ${bpd}`);
      }
    }
    assert.ok(frozen > 10, "a frozen ratio (E1: Aroon has no reading) reads its high and low as the last bar");
  } finally {
    C.chartsEngine(was);
  }
});
