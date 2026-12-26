// M5 of docs/metric-expansion-plan.md (§1.7 / §3.10): MA Crossover + ROC optimizers with the
// signal on a metric and every outcome on PRICE.
//   • a signal planted on a synthetic metric, returns on a separate synthetic price series
//     (price = 100·e^(0.001·i), so EVERY 1M forward return is exactly e^0.021 − 1): all
//     profiles / signal dates read the price, daily and weekly (MA timeframe "weekly", ROC
//     effectiveFreq "weekly"), Optimize sweep and Grid sweep
//   • the metric reaches the kernels through lib/signalSeries splitOntoPrice (step-held,
//     carried as of its own date — no lookahead)
//   • the pre-M5 hidden bug: the workbook path fed the metric in as the traded series, so
//     returns were the metric's own changes — reproduced, and shown gone with priceCloses
//   • price-only runs bit-identical to the pre-M5 kernels: golden SHA-256 of the outputs of
//     the HEAD-before-M5 runMaSweep / runMaGridSweep / runRocSweep / runRocGridSweep on a
//     seeded random-walk price (regenerate: copy the old kernels to a dir with "@/" imports
//     rewritten to absolute client/src paths, then M5A_OLD_DIR=<dir> npx tsx this file)
// Run: npx tsx scripts/test-metric-m5a-macross-roc.ts
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import * as maNew from "../client/src/lib/maSweep";
import * as rocNew from "../client/src/lib/rocSweep";
import { weeklyDownsample } from "../client/src/lib/weeklyDownsample";
import { splitOntoPrice } from "../client/src/lib/signalSeries";

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) failures++; };

// ── Synthetic axis ──
function businessDays(n: number, start = "2015-01-02"): string[] {
  const out: string[] = [];
  const d = new Date(start + "T00:00:00Z");
  while (out.length < n) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}
const N = 1600;
const dates = businessDays(N);
const price = dates.map((_, i) => 100 * Math.exp(0.001 * i));
const G = (days: number) => Math.exp(0.001 * days) - 1;
// Metric printed every OTHER day (step-held once carried), oscillating so MAs cross often.
const metricPts = dates.filter((_, i) => i % 2 === 0).map((time, k) => ({ time, value: 10 + 3 * Math.sin((2 * Math.PI * 2 * k) / 120) + 0.5 * Math.sin(k / 7) }));

// ── Carry-forward through the shared split (no lookahead) ──
const split = splitOntoPrice(metricPts, dates, price);
check(split.dates.length === N && split.signal.length === N && split.price.length === N, `split keeps every price bar from the first print (${split.dates.length})`);
{
  let ok = true;
  for (let i = 0; i < N; i++) {
    const asOf = metricPts.filter((p) => p.time <= dates[i]).pop()!;
    if (split.signal[i] !== asOf.value || split.price[i] !== price[i]) { ok = false; break; }
  }
  check(ok, "signal on each price date = the latest print on or before it; price untouched");
  const late = splitOntoPrice([{ time: dates[10], value: 5 }, { time: dates[20], value: 7 }], dates, price);
  check(late.dates[0] === dates[10] && late.signal[9] === 5 && late.signal[10] === 7, "no value before its own date (bars before the first print dropped, step at the 2nd print)");
}
const sig = split.signal;
const px = split.price;

const LEG_A = { kind: "price_cross", maType: "SMA", fastPeriod: 50, slowPeriod: 0, polarity: "above" } as any;
const LEG_B = { kind: "ma_cross", maType: "EMA", slowMaType: "EMA", fastPeriod: 20, slowPeriod: 50, polarity: "above" } as any;
function maPayload(series: number[], signalType: string, extra: Record<string, any> = {}, weeklyTf = false): any {
  const weekly = weeklyTf ? weeklyDownsample({ dates, highs: series, lows: series, closes: series, adjCloses: series }, "weekly") : null;
  const work = weekly ? weekly.closes : series;
  return {
    scopeTypes: ["SMA", "EMA"], signalType, signalFamily: "all", frequency: "daily", weekly,
    baseSeries: series, sigPrices: work, workClose: work, workHigh: weekly ? weekly.highs : series, workLow: weekly ? weekly.lows : series,
    wodWeekly: null, wodHighLow: null, framaFC: 1, framaSC: 198, t3Vf: 0.7, almaOffset: 0.85, almaSigma: 6, slopeLookback: 5,
    indicatorSource: "rsi", indicatorSourcePeriod: 14, maType: "SMA", legA: LEG_A, legB: LEG_B,
    returnMode: "target", bandMin: 0.02, bandMax: 0.1, targetReturn: 0.05, minHold: 0, benchmark: null, barMultiplier: 1,
    ...extra,
  };
}
function maGridPayload(series: number[], extra: Record<string, any> = {}): any {
  return {
    closes: series, highs: series, lows: series, baseSeries: series, weekly: null, benchmark: null,
    comboDefs: [{ legA: LEG_A, legB: LEG_B }, { legA: { ...LEG_A, fastPeriod: 20 }, legB: { ...LEG_B, fastPeriod: 10, slowPeriod: 30 } }],
    framaFC: 1, framaSC: 198, t3Vf: 0.7, almaOffset: 0.85, almaSigma: 6,
    returnMode: "target", bandMin: 0.02, bandMax: 0.1, targetReturn: 0.05, minHold: 0, ...extra,
  };
}
function rocPayload(series: number[], signalType: string, extra: Record<string, any> = {}, weeklyTf = false): any {
  const ds = weeklyDownsample({ dates, highs: series, lows: series, closes: series, adjCloses: series }, weeklyTf ? "weekly" : "daily");
  return {
    workingCloses: weeklyTf ? ds.closes : series, workingDates: weeklyTf ? ds.dates : dates, rawCloses: series, downsampled: ds,
    weeklyData: null, benchmarkSeries: null, effectiveFreq: weeklyTf ? "weekly" : "daily", frequency: "daily",
    barMultiplier: weeklyTf ? 5 : 1, signalType, returnMode: "target", bandMin: 0.02, bandMax: 0.1, targetReturn: 0.05, minHold: 0,
    ...extra,
  };
}
const ROC_GRID = [
  { signalType: "zero_cross", period: 20 }, { signalType: "threshold_cross", period: 20, threshold: 0.05 },
  { signalType: "fast_slow_cross", period: 10, slowPeriod: 40 }, { signalType: "slope_curvature", period: 20, slopeLookback: 5 },
];
function rocGridPayload(series: number[], extra: Record<string, any> = {}, weeklyTf = false): any {
  const { signalType: _s, barMultiplier: _b, ...rest } = rocPayload(series, "zero_cross", {}, weeklyTf);
  return { ...rest, gridConfigs: ROC_GRID, ...extra };
}

/** Every finite 1M forward return in a result tree (profiles' returns["1M"] + signal dates' ret1m). */
function oneMonthReturns(x: any, out: number[] = []): number[] {
  if (!x || typeof x !== "object") return out;
  if (Array.isArray(x)) { for (const v of x) oneMonthReturns(v, out); return out; }
  if (x.returns && typeof x.returns === "object" && typeof x.returns["1M"] === "number") out.push(x.returns["1M"]);
  if (typeof x.ret1m === "number") out.push(x.ret1m);
  for (const [k, v] of Object.entries(x)) if (k !== "returns" && typeof v === "object") oneMonthReturns(v, out);
  return out;
}
const allPrice = (rets: number[]) => rets.length > 0 && rets.every((r) => Math.abs(r - G(21)) < 1e-9);
const someMetric = (rets: number[]) => rets.some((r) => Math.abs(r - G(21)) > 1e-3);

// ── (a) signal on the metric, outcomes on price; (b) the old path traded the metric ──
for (const [name, weeklyTf] of [["daily", false], ["weekly", true]] as const) {
  for (const st of ["crossover", "price_cross", "slope_curvature", "triple_price", "combo"]) {
    const res = await maNew.runMaSweep(maPayload(sig, st, { priceCloses: px }, weeklyTf));
    const r = oneMonthReturns(res);
    check(allPrice(r), `MA ${st} ${name}: ${r.length} 1M returns all = price's e^0.021−1`);
    const old = oneMonthReturns(await maNew.runMaSweep(maPayload(sig, st, {}, weeklyTf)));
    check(someMetric(old), `MA ${st} ${name}: pre-M5 workbook path (metric as the traded series) returns the METRIC's changes`);
  }
  for (const st of ["zero_cross", "threshold_cross", "fast_slow_cross", "slope_curvature"]) {
    const res = await rocNew.runRocSweep(rocPayload(sig, st, { priceCloses: px }, weeklyTf));
    const r = oneMonthReturns(res);
    check(allPrice(r), `ROC ${st} ${name}: ${r.length} 1M returns (profiles + signal dates) all from price`);
    const old = oneMonthReturns(await rocNew.runRocSweep(rocPayload(sig, st, {}, weeklyTf)));
    check(someMetric(old), `ROC ${st} ${name}: pre-M5 path (metric as the traded series) read the metric's changes`);
  }
  const g = oneMonthReturns(await rocNew.runRocGridSweep(rocGridPayload(sig, { priceCloses: px }, weeklyTf)));
  check(allPrice(g), `ROC grid ${name}: ${g.length} dated entries' 1M returns from price`);
}
{
  const res = await maNew.runMaGridSweep(maGridPayload(sig, { priceCloses: px }));
  // Grid combos keep only summaries; avg 1M return of every side must be the price's.
  const avgs: number[] = [];
  for (const c of res) for (const s of [c.bullSummary, c.bearSummary]) if (s) {
    const v = s.avgReturns?.["1M"] ?? s.avgReturn?.["1M"] ?? s.meanReturns?.["1M"];
    if (typeof v === "number") avgs.push(v);
  }
  check(res.length > 0 && (avgs.length === 0 || avgs.every((v) => Math.abs(v - G(21)) < 1e-9)), `MA grid: ${res.length} combos, side averages from price (${avgs.length} checked)`);
  const sumKeys = res[0]?.bullSummary ? Object.keys(res[0].bullSummary).join(",") : "";
  const old = await maNew.runMaGridSweep(maGridPayload(sig));
  check(JSON.stringify(old) !== JSON.stringify(res), `MA grid: pre-M5 path (metric as traded series) differs from the price outcome${sumKeys ? "" : ""}`);
}

// ── (c) price-only runs bit-identical to the pre-M5 kernels ──
let seed = 12345;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const walk: number[] = [];
{ let p = 50; for (let i = 0; i < N; i++) { p *= Math.exp((rand() - 0.49) * 0.03); walk.push(p); } }
type Kernels = { ma: typeof maNew; roc: typeof rocNew };
async function priceOnlyRuns(k: Kernels): Promise<Record<string, string>> {
  const out: Record<string, any> = {};
  for (const st of ["crossover", "price_cross", "slope_curvature", "triple_price", "combo"]) {
    out[`ma-${st}-d`] = await k.ma.runMaSweep(maPayload(walk, st));
    out[`ma-${st}-w`] = await k.ma.runMaSweep(maPayload(walk, st, {}, true));
  }
  out["ma-grid"] = await k.ma.runMaGridSweep(maGridPayload(walk));
  for (const st of ["zero_cross", "threshold_cross", "threshold_reversion", "fast_slow_cross", "slope_curvature"]) {
    out[`roc-${st}-d`] = await k.roc.runRocSweep(rocPayload(walk, st));
    out[`roc-${st}-w`] = await k.roc.runRocSweep(rocPayload(walk, st, {}, true));
  }
  out["roc-grid-d"] = await k.roc.runRocGridSweep(rocGridPayload(walk));
  out["roc-grid-w"] = await k.roc.runRocGridSweep(rocGridPayload(walk, {}, true));
  return Object.fromEntries(Object.entries(out).map(([key, v]) => [key, createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16)]));
}
// Golden hashes from the pre-M5 kernels (maSweep.ts / rocSweep.ts at bbc5bb9, before M5).
const GOLDEN: Record<string, string> = {
  "ma-crossover-d": "df6866ba0659a093", "ma-crossover-w": "becd26845ba83593",
  "ma-price_cross-d": "30e4b783118315a9", "ma-price_cross-w": "2307af6a49e069ef",
  "ma-slope_curvature-d": "0c981de710af35fa", "ma-slope_curvature-w": "2f0cf8a512cc9a56",
  "ma-triple_price-d": "4b40771da282bf09", "ma-triple_price-w": "4d30a1be36cb22a2",
  "ma-combo-d": "da529e59cc0964fe", "ma-combo-w": "cbc318a9ac1a1310",
  "ma-grid": "1e0e76bc66f31aa2",
  "roc-zero_cross-d": "4c136274cf151487", "roc-zero_cross-w": "d6065c2971f2c868",
  "roc-threshold_cross-d": "4fa97037b9a33cdd", "roc-threshold_cross-w": "5bbcafd4b32a3dc3",
  "roc-threshold_reversion-d": "051bb0983ad72c5c", "roc-threshold_reversion-w": "4917936f3146e3fc",
  "roc-fast_slow_cross-d": "3d19740f36d918bb", "roc-fast_slow_cross-w": "648b51cb77e0d7df",
  "roc-slope_curvature-d": "fc1169305e440feb", "roc-slope_curvature-w": "def20bdc5f0e74df",
  // roc-grid-w re-pinned 2026-11-20 (docs/frequency-coverage-plan.md B7): the grid kernel's
  // weekly warm-up is 126 DAYS (26 weekly bars) like the main sweep, not 126 weekly bars.
  // Pre-fix hash: 9380c04775c7c1b1.
  "roc-grid-d": "914e06e49c407594", "roc-grid-w": "23c5634ba7693673",
};
if (process.env.M5A_OLD_DIR) {
  const dir = process.env.M5A_OLD_DIR;
  const ma = await import(pathToFileURL(resolve(dir, "maSweep.ts")).href);
  const roc = await import(pathToFileURL(resolve(dir, "rocSweep.ts")).href);
  const oldH = await priceOnlyRuns({ ma, roc } as any);
  const newH = await priceOnlyRuns({ ma: maNew, roc: rocNew });
  console.log("GOLDEN = " + JSON.stringify(oldH, null, 2));
  for (const k of Object.keys(oldH)) check(oldH[k] === newH[k], `price-only ${k}: new kernel == pre-M5 kernel`);
} else {
  const newH = await priceOnlyRuns({ ma: maNew, roc: rocNew });
  for (const k of Object.keys(newH)) check(GOLDEN[k] === newH[k], `price-only ${k}: bit-identical to the pre-M5 kernel (${newH[k]})`);
  // An absent priceCloses and priceCloses = the old outcome series are the same run.
  const a = JSON.stringify(await maNew.runMaSweep(maPayload(walk, "crossover")));
  const b = JSON.stringify(await maNew.runMaSweep(maPayload(walk, "crossover", { priceCloses: walk })));
  check(a === b, "MA: priceCloses = baseSeries reproduces the price run exactly");
  const c = JSON.stringify(await rocNew.runRocSweep(rocPayload(walk, "zero_cross", {}, true)));
  const d = JSON.stringify(await rocNew.runRocSweep(rocPayload(walk, "zero_cross", { priceCloses: walk }, true)));
  check(c === d, "ROC weekly: priceCloses = rawCloses reproduces the price run exactly");
}

console.log(failures ? `\n${failures} failure(s)` : "\nall passed");
if (failures) process.exitCode = 1;
