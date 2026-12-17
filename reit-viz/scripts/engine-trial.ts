// The one-library trial (docs/one-indicator-library-plan.md step 1), in Node: the alert engine compiled to
// WebAssembly against today's TypeScript, on the cached prices in data/yahoo-cache.
//   1. how long the engine takes to load, and its memory;
//   2. the RSI Regime optimizer's sweep, as the page runs it by default, with today's RSI and with the engine's:
//      the same results? how long end to end?
//   3. RSI 7/14/21 bar by bar on every name: where the two differ, and why;
//   4. every list entry on one 2,500-bar pane: the engine's expressions against Charts' indicators.
// Counts only. Usage (from reit-viz/, after node scripts/build-engine.mjs):
//   npx tsx --tsconfig tsconfig.json scripts/engine-trial.ts [--json out.json] [--payloads out.json]
import fs from "node:fs";
import path from "node:path";
import { startEngine, engineLine, engineSeries, engineBatchCloses, engineMemoryBytes } from "@/lib/engine";
import { runRsiRegimeSweep, setRsiForTrial, RSI_PERIODS, type RsiSweepPayload, type RsiSweepResult } from "@/lib/rsiRegimeSweep";
import { wilderRSI } from "@/lib/rsi";
import { weeklyDownsample } from "@/lib/weeklyDownsample";
import { computeCatalog, computeLines, type OhlcBar } from "@/lib/indicatorCompute";

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const report: Record<string, unknown> = {};
const ms = (t: number) => Math.round(t * 10) / 10;

// ── 1. Load ──
const wasmFile = path.join("client/src/lib/engine/engine.wasm");
let t = performance.now();
const bytes = fs.readFileSync(wasmFile);
const read = performance.now() - t;
t = performance.now();
const module = await WebAssembly.compile(bytes);
const compile = performance.now() - t;
t = performance.now();
await startEngine(module);
const start = performance.now() - t;
report.load = { mb: +(bytes.length / 2 ** 20).toFixed(2), readMs: ms(read), compileMs: ms(compile), startMs: ms(start), memoryMbAfterStart: +(engineMemoryBytes() / 2 ** 20).toFixed(1) };
console.log("load", report.load);

// ── Prices: the page's default price run (ten years of daily adjusted closes) ──
const FROM = "2016-12-17";
const cacheDir = "data/yahoo-cache";
type Name = { closes: number[]; dates: string[]; ohlcv: { open: number[]; high: number[]; low: number[]; close: number[]; volume: number[] } };
const names: Name[] = [];
let gappy = 0, short = 0;
for (const f of fs.readdirSync(cacheDir).filter((f) => f.endsWith(".json")).sort()) {
  const j = JSON.parse(fs.readFileSync(path.join(cacheDir, f), "utf8"));
  const i0 = (j.dates as string[]).findIndex((d) => d >= FROM);
  if (i0 < 0) { short++; continue; }
  const closes = (j.adjCloses as (number | null)[]).slice(i0);
  if (closes.some((v) => v == null || !Number.isFinite(v))) { gappy++; continue; }
  if (closes.length < 252) { short++; continue; }
  const pick = (k: string) => (j[k] as number[]).slice(i0);
  names.push({ closes: closes as number[], dates: j.dates.slice(i0), ohlcv: { open: pick("opens"), high: pick("highs"), low: pick("lows"), close: pick("closes"), volume: pick("volumes") } });
}
report.names = { used: names.length, skippedWithGaps: gappy, skippedShort: short, bars: { min: Math.min(...names.map((n) => n.closes.length)), max: Math.max(...names.map((n) => n.closes.length)) } };
console.log("names", report.names);

const payloads: RsiSweepPayload[] = names.map((n) => {
  const weekly = weeklyDownsample({ dates: n.dates, closes: n.closes, adjCloses: n.closes }, "daily") as any;
  return {
    prices: n.closes, computePrices: weekly.closes as number[], weeklyExpanded: null, weekly,
    freqForCalc: "daily", freqForResample: "daily", signalMode: "zone", returnMode: "threshold",
    bandMin: 0.05, bandMax: 0.1, targetReturn: 0.05,
  };
});
const out = arg("--payloads");
if (out) fs.writeFileSync(out, JSON.stringify(payloads));

// ── 2. The sweep ──
const engineRsi = (prices: number[], period: number) => engineLine(`rsi(${period})`, prices);
async function sweepAll(): Promise<{ ms: number; results: (RsiSweepResult | null)[] }> {
  const t0 = performance.now();
  const results: (RsiSweepResult | null)[] = [];
  for (const p of payloads) results.push(await runRsiRegimeSweep(p));
  return { ms: performance.now() - t0, results };
}
const runs: Record<string, number[]> = { ts: [], engine: [] };
let tsRes: (RsiSweepResult | null)[] = [], enRes: (RsiSweepResult | null)[] = [];
for (let round = 0; round < 3; round++) {
  setRsiForTrial(null);
  const a = await sweepAll(); runs.ts.push(a.ms); tsRes = a.results;
  setRsiForTrial(engineRsi);
  const b = await sweepAll(); runs.engine.push(b.ms); enRes = b.results;
}
setRsiForTrial(null);
const best = (xs: number[]) => Math.min(...xs.slice(1));
let identical = 0, sameBest = 0, sameSignal = 0, maxNum = 0;
const diffs: { name: number; why: string }[] = [];
function maxDiff(a: any, b: any): number {
  if (typeof a === "number" && typeof b === "number") return Number.isNaN(a) && Number.isNaN(b) ? 0 : Math.abs(a - b);
  if (a && b && typeof a === "object") { let m = 0; for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) m = Math.max(m, maxDiff(a[k], b[k])); return m; }
  return a === b ? 0 : Infinity;
}
tsRes.forEach((r, i) => {
  const e = enRes[i];
  if (JSON.stringify(r) === JSON.stringify(e)) { identical++; sameBest++; sameSignal++; return; }
  if (r?.bestConfig.configLabel === e?.bestConfig.configLabel) sameBest++;
  if (r?.currentSignal === e?.currentSignal) sameSignal++;
  const d = maxDiff(r, e);
  if (Number.isFinite(d)) maxNum = Math.max(maxNum, d);
  diffs.push({ name: i, why: Number.isFinite(d) ? `numbers differ by up to ${d.toExponential(2)}` : "a result's shape differs" });
});
report.sweep = {
  names: payloads.length, configsPerName: RSI_PERIODS.length * 16,
  tsMs: ms(best(runs.ts)), engineMs: ms(best(runs.engine)), slower: +(best(runs.engine) / best(runs.ts) - 1).toFixed(3),
  identical, sameBestConfig: sameBest, sameCurrentSignal: sameSignal, differing: diffs.length,
  maxNumberDifference: maxNum, rounds: runs,
};
console.log("sweep", report.sweep);

// ── 3. RSI bar by bar ──
let bars = 0, both = 0, maxAbs = 0, tsOnly = 0, engineOnly = 0, tsOnlyFlat = 0;
for (const n of names) for (const period of RSI_PERIODS) {
  const a = wilderRSI(n.closes, period), b = engineLine(`rsi(${period})`, n.closes);
  for (let i = 0; i < a.length; i++) {
    bars++;
    const x = a[i], y = b[i];
    if (x != null && y != null) { both++; maxAbs = Math.max(maxAbs, Math.abs(x - y)); continue; }
    if (x != null) {
      tsOnly++;
      let flat = i >= period; // no change in the window: today's says 100, the engine has no value
      for (let k = i - period + 1; flat && k <= i; k++) if (n.closes[k] !== n.closes[k - 1]) flat = false;
      if (flat) tsOnlyFlat++;
    } else if (y != null) engineOnly++;
  }
}
report.rsiBars = { bars, bothHaveValue: both, maxDifference: maxAbs, onlyTodaysHasValue: tsOnly, ofWhichFlatWindow: tsOnlyFlat, onlyEngineHasValue: engineOnly };
console.log("rsi bars", report.rsiBars);

// RSI(14) on every name: one call per name, one call for all, today's TypeScript.
const closes = names.map((n) => n.closes);
const timeIt = (f: () => void) => { f(); f(); const t0 = performance.now(); f(); return performance.now() - t0; };
report.rsiAllNames = {
  names: closes.length,
  tsMs: ms(timeIt(() => { for (const c of closes) wilderRSI(c, 14); })),
  enginePerNameMs: ms(timeIt(() => { for (const c of closes) engineSeries("rsi(14)", c); })),
  engineOneBatchMs: ms(timeIt(() => { engineBatchCloses("rsi(14)", closes); })),
};
console.log("rsi all names", report.rsiAllNames);

// ── 4. Every list entry on one pane ──
const fixture = JSON.parse(fs.readFileSync("../stockalert/expr/testdata/indicator_parity.json", "utf8"));
const exprs = [...new Set((fixture.cases as { expression: string }[]).map((c) => c.expression))];
const pane = names.find((n) => n.ohlcv.close.length >= 2500 && n.ohlcv.volume.some((v) => v > 0))!;
const N = 2500;
const ohlcv = { open: pane.ohlcv.open.slice(-N), high: pane.ohlcv.high.slice(-N), low: pane.ohlcv.low.slice(-N), close: pane.ohlcv.close.slice(-N), volume: pane.ohlcv.volume.slice(-N) };
const errors: string[] = [];
const perExpr: { e: string; ms: number }[] = [];
const runEngineAll = (record: boolean) => {
  for (const e of exprs) {
    const t0 = performance.now();
    try { engineSeries(e, ohlcv); } catch (err) { if (record) errors.push(String(err).slice(0, 160)); }
    if (record) perExpr.push({ e, ms: performance.now() - t0 });
  }
};
runEngineAll(false);
t = performance.now(); runEngineAll(true); const engineAll = performance.now() - t;
const ohlcBars: OhlcBar[] = ohlcv.close.map((c, i) => ({ time: pane.dates[pane.dates.length - N + i], open: ohlcv.open[i], high: ohlcv.high[i], low: ohlcv.low[i], close: c, volume: ohlcv.volume[i] }) as any);
const catalog = computeCatalog();
const runChartsAll = () => { for (const c of catalog) computeLines(c.id, ohlcBars); };
runChartsAll();
t = performance.now(); runChartsAll(); const chartsAll = performance.now() - t;
perExpr.sort((a, b) => b.ms - a.ms);
report.onePane = {
  bars: N, engineExpressions: exprs.length, engineMs: ms(engineAll), engineErrors: errors.length, errorSamples: errors.slice(0, 5),
  slowest: perExpr.slice(0, 8).map((x) => `${x.e} ${ms(x.ms)} ms`),
  chartsIndicators: catalog.length, chartsMs: ms(chartsAll),
  memoryMbAfter: +(engineMemoryBytes() / 2 ** 20).toFixed(1),
};
console.log("one pane", report.onePane);

const j = arg("--json");
if (j) fs.writeFileSync(j, JSON.stringify(report, null, 2));
process.exit(0);
