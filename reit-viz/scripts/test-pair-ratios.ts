// lib/pairRatios matches the loop it replaced in PairRatiosTab, kept here as the reference.
//   npx tsx --tsconfig tsconfig.json scripts/test-pair-ratios.ts
import { screenRatios, legToDense, ratioZSeries, RATIO_FIELDS } from "../client/src/lib/pairRatios";
import { isFreshAt } from "../shared/derivedMetrics";

let failed = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name} ${extra}`); if (!ok) failed++; };

function reference(tickers: string[], data: Map<string, [number, number][]>, datesLen: number, metric: string, lookback: string, mustInclude?: Set<string>) {
  const results: any[] = [];
  const cleanMap = new Map<string, Map<number, number>>();
  for (const ticker of tickers) {
    const series = data.get(ticker) ?? [];
    if (series.length === 0) continue;
    const valueMap = new Map<number, number>();
    for (const [idx, val] of series) if (val != null && isFinite(val) && val !== 0) valueMap.set(idx, val);
    if (valueMap.size > 0) cleanMap.set(ticker, valueMap);
  }
  const validTickers = tickers.filter((t) => cleanMap.has(t));
  for (let i = 0; i < validTickers.length; i++) {
    for (let j = i + 1; j < validTickers.length; j++) {
      const tickerA = validTickers[i], tickerB = validTickers[j];
      if (mustInclude && !mustInclude.has(tickerA) && !mustInclude.has(tickerB)) continue;
      const mapA = cleanMap.get(tickerA)!, mapB = cleanMap.get(tickerB)!;
      const sharedIndices: number[] = [];
      for (const [idx] of mapA) if (mapB.has(idx)) sharedIndices.push(idx);
      sharedIndices.sort((a, b) => a - b);
      if (sharedIndices.length < 30) continue;
      if (!isFreshAt(metric, sharedIndices[sharedIndices.length - 1], datesLen - 1)) continue;
      let indices = sharedIndices;
      if (lookback !== "all") { const n = parseInt(lookback); if (indices.length > n) indices = indices.slice(-n); }
      const values: number[] = [];
      for (const idx of indices) {
        if (idx >= datesLen) continue;
        const a = mapA.get(idx)!, b = mapB.get(idx)!;
        if (!(a > 0) || !(b > 0)) continue;
        const ratio = a / b;
        if (isFinite(ratio) && !isNaN(ratio)) values.push(ratio);
      }
      if (values.length < 20) continue;
      const logValues = values.map((v) => Math.log(v));
      const logMean = logValues.reduce((s, v) => s + v, 0) / logValues.length;
      const logVar = logValues.reduce((s, v) => s + (v - logMean) ** 2, 0) / logValues.length;
      const logStd = Math.sqrt(logVar);
      const mean = values.reduce((s, v) => s + v, 0) / values.length;
      const std = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length);
      const last = values[values.length - 1];
      const zScore = logStd === 0 ? 0 : (Math.log(last) - logMean) / logStd;
      // 30/90-bar changes use the pair's whole history, not the lookback, and are
      // blank (NaN; JSON null) without enough of it (§4b #13; was 0 and lookback-capped).
      const hist: number[] = [];
      for (const idx of sharedIndices) {
        if (idx >= datesLen) continue;
        const a = mapA.get(idx)!, b = mapB.get(idx)!;
        if (!(a > 0) || !(b > 0)) continue;
        const ratio = a / b;
        if (isFinite(ratio)) hist.push(ratio);
      }
      const n = hist.length;
      results.push({
        tickerA, tickerB, currentRatio: last, zScore, mean, std,
        pctChange30d: n > 30 ? (last / hist[n - 31] - 1) * 100 : NaN,
        pctChange90d: n > 90 ? (last / hist[n - 91] - 1) * 100 : NaN,
      });
    }
  }
  return results;
}

let seed = 99;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const T = 500;
const names = Array.from({ length: 30 }, (_, i) => `N${i}`);
const data = new Map<string, [number, number][]>();
names.forEach((t, i) => {
  const pts: [number, number][] = [];
  let v = 10 + i;
  const start = i % 7 === 0 ? 440 : i % 5 === 0 ? 300 : 0;
  const stop = i === 4 ? 200 : T; // dead leg: fails the freshness rule
  for (let k = start; k < stop; k++) {
    v *= 1 + (rnd() - 0.5) * 0.04;
    if (i % 3 === 0 && k % 13 === 0) continue;
    pts.push([k, i === 6 && k % 50 === 0 ? -v : i === 9 && k % 40 === 0 ? 0 : v]);
  }
  data.set(t, pts);
});
data.set("EMPTY", []);
const all = [...names, "EMPTY"];

for (const [metric, lookback, must] of [["close", "252", undefined], ["close", "all", undefined], ["close", "63", undefined], ["close", "60", undefined], ["close", "252", ["N1", "N2"]]] as const) {
  const ref = reference(all, data, T, metric, lookback, must ? new Set(must) : undefined);
  const legs = all.filter((t) => (data.get(t) ?? []).length);
  const series = legs.map((t) => legToDense(data.get(t)!, T));
  const c = screenRatios({ legs, series, datesLen: T, metric, lookback, mustInclude: must ? [...must] : undefined });
  const rows = Array.from({ length: c.count }, (_, k) => ({
    tickerA: legs[c.a[k]], tickerB: legs[c.b[k]], currentRatio: c.vals[k * RATIO_FIELDS], zScore: c.vals[k * RATIO_FIELDS + 1], mean: c.vals[k * RATIO_FIELDS + 2],
    std: c.vals[k * RATIO_FIELDS + 3], pctChange30d: c.vals[k * RATIO_FIELDS + 4], pctChange90d: c.vals[k * RATIO_FIELDS + 5],
  }));
  check(`rows identical, ${lookback}${must ? " basket" : ""}`, JSON.stringify(rows) === JSON.stringify(ref), `${rows.length} rows`);
  const z = ratioZSeries(series[1], series[2], T, lookback);
  const r = rows.find((x) => x.tickerA === legs[1] && x.tickerB === legs[2]);
  if (r) check(`spark ends on the row's z, ${lookback}`, Math.abs(z[z.length - 1] - r.zScore) < 1e-9);
}
console.log(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
