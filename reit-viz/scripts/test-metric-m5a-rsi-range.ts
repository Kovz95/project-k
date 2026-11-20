// M5 of docs/metric-expansion-plan.md (§1.7 / §3.10): RSI Regime, Range and Fractal Trendline
// with the signal on a metric and every outcome on PRICE.
//   • RSI Regime kernel (lib/rsiRegimeSweep): `priceCloses` carries the traded price; a metric
//     run equals the pre-M5 kernel fed price as its outcome series, daily and weekly; it is NOT
//     the old workbook behaviour (metric traded as the price); price runs bit-identical
//   • Range (lib/rangeEngine rangeSplitDataset → lib/rangeSearch): features from the metric,
//     forward returns from price on the same (weekly) index map; price features unchanged
//   • Fractal Trendline (lib/autoTrendlineEngine atlRowsFromBars): crosses on the metric, hit
//     rates / returns on `priceCloses`; price rows bit-identical to the pre-M5 engine
//   • splitOntoPrice: carry-forward as of the metric's own date (no lookahead)
// The pre-M5 engines are read verbatim from commit bbc5bb91 (git show) into a temp dir.
// Run: npx tsx scripts/test-metric-m5a-rsi-range.ts
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runRsiRegimeSweep, computeRSI, type RsiSweepPayload } from "../client/src/lib/rsiRegimeSweep";
import { rangeSplitDataset, createIndicator, computeIndicatorSeries, makeCache, flattenFeatureMatrix } from "../client/src/lib/rangeEngine";
import { runRangeSearch } from "../client/src/lib/rangeSearch";
import { atlRowsFromBars, HORIZONS, ALL_CROSS_KINDS } from "../client/src/lib/autoTrendlineEngine";
import { computeFractalCrosses } from "../client/src/lib/fractalTrendlines";
import { weeklyDownsample } from "../client/src/lib/weeklyDownsample";
import { splitOntoPrice } from "../client/src/lib/signalSeries";
import { TRENDLINE_DIRECTION_MAP } from "../client/src/lib/trendlineDirectionMap";

let failures = 0;
const ok = (cond: boolean, msg: string) => { console.log(`  ${cond ? "ok  " : "FAIL"} ${msg}`); if (!cond) failures++; };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ── pre-M5 engines, verbatim from git ──
const PRE = "bbc5bb91";
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const oldDir = join(tmpdir(), `m5a-rsi-range-${process.pid}`);
mkdirSync(oldDir, { recursive: true });
const oldFile = (rel: string, patch: (src: string) => string = (s) => s) => {
  const src = patch(execSync(`git show ${PRE}:reit-viz/client/src/lib/${rel}`, { cwd: repo, encoding: "utf8", maxBuffer: 1 << 26 }));
  const p = join(oldDir, rel);
  writeFileSync(p, src);
  return pathToFileURL(p).href;
};
// 2026-11-20 (docs/frequency-coverage-plan.md B8): the warm-up is 126 trading DAYS in the bars
// the signals run on (rsiWarmup), not 126 weekly / monthly bars. Applied to the verbatim copy so
// the comparison still pins everything else.
const OLD_RSI = await import(oldFile("rsiRegimeSweep.ts", (s) => {
  const out = s.replace(/const startIdx = period \+ 126;/g,
    "const startIdx = (freqForCalc.endsWith(\"_on_daily\") ? period * (freqForCalc === \"monthly_on_daily\" ? 21 : 5) + 126 : freqForResample === \"monthly\" ? period + Math.ceil(126 / 21) : freqForResample === \"weekly\" ? period + Math.ceil(126 / 5) : period + 126);");
  if (out === s) throw new Error("rsi warm-up patch did not apply");
  return out;
}));
const OLD_ATL = await import(oldFile("autoTrendlineEngine.ts"));

// ── synthetic data ──
const N = 1400;
const dates: string[] = [];
{
  const d = new Date(Date.UTC(2018, 0, 1));
  while (dates.length < N) { const wd = d.getUTCDay(); if (wd !== 0 && wd !== 6) dates.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
}
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
// Metric: a mean-reverting oscillation (RSI zones / trendline crosses fire on it).
const metric = dates.map((_, i) => 15 + 2 * Math.sin(i / 23) + 0.6 * Math.sin(i / 7) + 0.15 * rnd());
// Price: an unrelated series, falling where the metric falls back (so outcomes differ by sign).
const price = dates.map((_, i) => 50 * Math.exp(0.0004 * i - 0.08 * Math.sin(i / 23 + 1.3)) * (1 + 0.004 * rnd()));

const dailyIdentity = { dates, closes: metric, adjCloses: metric, dailyIndexMap: dates.map((_, i) => i) };
const meanRet = (cfgs: any[], h = "1M") => {
  const r: number[] = [];
  for (const c of cfgs) for (const cat of c.categories) for (const p of cat.profiles ?? []) if (p.returns?.[h] != null) r.push(p.returns[h]);
  return r.length ? r.reduce((a, b) => a + b, 0) / r.length : NaN;
};

console.log("RSI Regime kernel (lib/rsiRegimeSweep)");
{
  const base = { weeklyExpanded: null, freqForCalc: "daily", freqForResample: "daily", signalMode: "zone", returnMode: "target", bandMin: 0.05, bandMax: 0.15, targetReturn: 0.05 };
  // New: signal on the metric, outcomes on price.
  const split: RsiSweepPayload = { ...base, prices: metric, computePrices: metric, weekly: dailyIdentity, priceCloses: price };
  const nNew = await runRsiRegimeSweep(split);
  // Reference: the pre-M5 kernel reads profiles off `prices` and RSI off `computePrices`.
  const ref = await OLD_RSI.runRsiRegimeSweep({ ...base, prices: price, computePrices: metric, weekly: dailyIdentity });
  ok(!!nNew && same(nNew, ref), "daily metric run = pre-M5 kernel with RSI on the metric and profiles on price");
  // Old workbook behaviour: the metric was fed in as the traded price.
  const bug = await OLD_RSI.runRsiRegimeSweep({ ...base, prices: metric, computePrices: metric, weekly: dailyIdentity });
  ok(!same(nNew, bug), "metric run no longer trades the metric (old hidden-path bug)");
  ok(Math.sign(meanRet(nNew!.configs)) !== Math.sign(meanRet(bug.configs)) || Math.abs(meanRet(nNew!.configs) - meanRet(bug.configs)) > 1e-3,
    `forward returns come from price (mean 1M ${meanRet(nNew!.configs).toFixed(4)} on price vs ${meanRet(bug.configs).toFixed(4)} on the metric)`);
  ok(nNew!.currentRSI === bug.currentRSI, "current RSI still reads the metric");
  // Weekly: the metric downsampled on the price dates, outcomes on the daily price via the same map.
  const wk = weeklyDownsample({ dates, closes: metric, adjCloses: metric }, "weekly");
  const wbase = { ...base, freqForCalc: "weekly", freqForResample: "weekly" };
  const wNew = await runRsiRegimeSweep({ ...wbase, prices: metric, computePrices: wk.closes, weekly: wk, priceCloses: price });
  const wRef = await OLD_RSI.runRsiRegimeSweep({ ...wbase, prices: price, computePrices: wk.closes, weekly: wk });
  ok(!!wNew && same(wNew, wRef), "weekly metric run = pre-M5 kernel with weekly RSI on the metric, daily outcomes on price");
  // Price runs bit-identical.
  const p = { ...base, prices: price, computePrices: price, weekly: { ...dailyIdentity, closes: price, adjCloses: price } };
  ok(same(await runRsiRegimeSweep(p), await OLD_RSI.runRsiRegimeSweep(p)), "price-only daily run bit-identical to pre-M5");
  const wp = weeklyDownsample({ dates, closes: price, adjCloses: price }, "weekly");
  const pw = { ...wbase, prices: price, computePrices: wp.closes, weekly: wp };
  ok(same(await runRsiRegimeSweep(pw), await OLD_RSI.runRsiRegimeSweep(pw)), "price-only weekly run bit-identical to pre-M5");
  // A planted signal: the RSI on the metric enters oversold at known bars; the first profile's 1M
  // return is the PRICE move from that bar.
  const rsi = computeRSI(metric, 14);
  let first = -1;
  for (let i = 14 + 126; i < N; i++) if (rsi[i] != null && rsi[i - 1] != null && rsi[i]! <= 30 && rsi[i - 1]! > 30) { first = i; break; }
  ok(first > 0, `planted: RSI(14) on the metric enters oversold at bar ${first}`);
}

console.log("Range (lib/rangeEngine rangeSplitDataset → lib/rangeSearch)");
{
  const inds = [createIndicator("rsi", { period: 14 }), createIndicator("roc", { period: 10 })];
  const ss = { dates, signal: metric, price, volumes: new Array(N).fill(0) };
  for (const freq of ["daily", "weekly"] as const) {
    const d = rangeSplitDataset(ss, freq, inds)!;
    const wk = weeklyDownsample({ dates, closes: metric, adjCloses: metric, highs: metric, lows: metric }, freq);
    ok(!!d && same(d.closes, wk.dailyIndexMap.map((i) => price[i])), `${freq}: dataset closes = PRICE on the signal's index map (${d?.closes.length} bars)`);
    const feats = inds.map((ind) => computeIndicatorSeries(ind, wk.adjCloses, wk.highs, wk.lows, makeCache(), wk.dates));
    ok(same(Array.from(d.featureSeriesFlat), Array.from(flattenFeatureMatrix(feats, wk.adjCloses.length))), `${freq}: features computed on the METRIC`);
    const pay = (closes: number[]) => ({ mode: "single" as const, features: inds as any, horizonDays: freq === "weekly" ? 4 : 21, bins: 4, comboSize: 1, minHits: 5, minLift: 0, warmupBars: freq === "weekly" ? 52 : 252,
      single: { closes, dates: d.dates, featureSeriesFlat: d.featureSeriesFlat, featureSeriesLen: d.featureSeriesLen } });
    const onPrice = runRangeSearch(pay(d.closes));
    const onMetric = runRangeSearch(pay(wk.adjCloses));
    const h = freq === "weekly" ? 4 : 21;
    const fwd: number[] = [];
    for (let t = (freq === "weekly" ? 52 : 252); t + h < d.closes.length; t++) fwd.push(d.closes[t + h] / d.closes[t] - 1);
    ok(onPrice.baselineMean !== onMetric.baselineMean, `${freq}: forward returns from price (baseline ${onPrice.baselineMean.toFixed(4)} vs ${onMetric.baselineMean.toFixed(4)} on the metric)`);
    ok(onPrice.baselineN > 0 && Math.abs(onPrice.baselineMean - fwd.reduce((a, b) => a + b, 0) / fwd.length) < 0.02, `${freq}: baseline ≈ mean ${h}-bar price return`);
  }
  // Price: the split dataset of price-as-signal equals the price features (scale-free feature set).
  const pd = rangeSplitDataset({ dates, signal: price, price }, "daily", inds)!;
  const pf = inds.map((ind) => computeIndicatorSeries(ind, price, price, price, makeCache(), dates));
  ok(same(Array.from(pd.featureSeriesFlat), Array.from(flattenFeatureMatrix(pf, N))) && same(pd.closes, price), "price as signal → identical features / closes (rangePoolItem's price path is untouched)");
  // ×100: decimal-percent metrics arrive ×100; every Range feature is a ratio / oscillator.
  const d1 = rangeSplitDataset(ss, "daily", inds)!;
  const d100 = rangeSplitDataset({ ...ss, signal: metric.map((v) => v * 100) }, "daily", inds)!;
  const a = Array.from(d1.featureSeriesFlat), b = Array.from(d100.featureSeriesFlat);
  ok(a.every((v, i) => (Number.isNaN(v) && Number.isNaN(b[i])) || Math.abs(v - b[i]) < 1e-9), "features unchanged by the ×100 metric scale");
}

console.log("Fractal Trendline (lib/autoTrendlineEngine atlRowsFromBars)");
{
  const st = { minBars: 200, nValues: [3, 5], minSignals: 3, enabledKinds: [...ALL_CROSS_KINDS] as any, timeframe: "daily", scopeMode: "single", inputSelection: { kind: "workbook", metric: "P/FFO FY2" } };
  const row = { ticker: "TEST", name: "Test" } as any;
  const bars = { dates, closes: metric, highs: metric.slice(), lows: metric.slice() };
  const split = atlRowsFromBars(row, { ...bars, priceCloses: price }, st) as any;
  const bug = OLD_ATL.atlRowsFromBars(row, bars, st) as any;
  ok("rows" in split && split.rows.length > 0, `crosses detected on the metric (${split.rows?.length} rows)`);
  ok(!same(split, bug), "metric run no longer reads the metric as the traded price (old hidden-path bug)");
  // Expected hit rates straight from price.
  const candles = metric.map((c) => ({ high: c, low: c, close: c }));
  let checked = 0, good = 0;
  for (const r of split.rows) {
    const crosses = computeFractalCrosses(candles, r.n).filter((c: any) => c.kind === r.kind);
    for (const hz of HORIZONS) {
      const rets: number[] = [];
      for (const c of crosses) { const f = c.barIdx + hz.days; if (f < N) rets.push(price[f] / price[c.barIdx] - 1); }
      const dir = TRENDLINE_DIRECTION_MAP[r.kind as keyof typeof TRENDLINE_DIRECTION_MAP];
      const hits = rets.filter((x) => (dir === "long" ? x > 0 : x < 0)).length;
      const exp = rets.length ? hits / rets.length : NaN;
      checked++;
      if ((Number.isNaN(exp) && Number.isNaN(r.hitRate[hz.label])) || Math.abs(exp - r.hitRate[hz.label]) < 1e-12) good++;
    }
  }
  ok(checked > 0 && good === checked, `hit rates recomputed from PRICE match (${good}/${checked} row × horizon)`);
  // Weekly: crosses on the weekly metric, returns on the daily price.
  const wSplit = atlRowsFromBars(row, { ...bars, priceCloses: price }, { ...st, timeframe: "weekly" }) as any;
  const wRef = atlRowsFromBars(row, { dates, closes: metric, highs: metric, lows: metric }, { ...st, timeframe: "weekly" }) as any;
  ok("rows" in wSplit && wSplit.rows.length > 0 && !same(wSplit, wRef), "weekly: crosses on the weekly metric, returns on daily price");
  // Price runs bit-identical.
  const pb = { dates, closes: price, highs: price.map((v) => v * 1.01), lows: price.map((v) => v * 0.99) };
  for (const tf of ["daily", "weekly", "monthly"]) {
    const s2 = { ...st, timeframe: tf, minBars: tf === "monthly" ? 400 : 200 };
    ok(same(atlRowsFromBars(row, pb, s2), OLD_ATL.atlRowsFromBars(row, pb, s2)), `price-only ${tf} rows bit-identical to pre-M5`);
  }
}

console.log("splitOntoPrice (carry-forward, no lookahead)");
{
  const pd = ["2020-01-01", "2020-01-02", "2020-01-03", "2020-01-06", "2020-01-07"];
  const pp = [10, 11, 12, 13, 14];
  const s = splitOntoPrice([{ time: "2020-01-02", value: 5 }, { time: "2020-01-04", value: 6 }], pd, pp);
  ok(same(s.dates, pd.slice(1)) && same(s.signal, [5, 5, 6, 6]) && same(s.price, [11, 12, 13, 14]), "print on a weekend first used on the next price date; bars before the first print dropped");
  const cut = splitOntoPrice([{ time: "2020-01-02", value: 5 }, { time: "2020-01-04", value: 6 }].filter((p) => p.time <= "2020-01-03"), pd.slice(0, 3), pp.slice(0, 3));
  ok(same(cut.signal, s.signal.slice(0, 2)), "truncating the future never changes a past signal");
}

console.log(failures ? `\n${failures} failure(s)` : "\nall M5 RSI / Range / Fractal checks passed");
process.exitCode = failures ? 1 : 0;
