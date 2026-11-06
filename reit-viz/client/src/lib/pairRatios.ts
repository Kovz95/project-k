// Pair Rank › Ratios: every pair ranked by the log-ratio z of one metric. Pure, so it
// runs on workers/pairRatios.worker.ts. Rows carry numbers only; a chart's series is
// built when a row is on screen, because 1.1M pairs of series won't fit in a tab.
import { isFreshAt } from "@shared/derivedMetrics";

export interface RatioStats {
  tickerA: string;
  tickerB: string;
  currentRatio: number;
  zScore: number;
  mean: number;
  std: number;
  pctChange30d: number;
  pctChange90d: number;
}

export interface RatioScreen {
  legs: string[];
  /** Per leg, on the global axis. NaN = no usable value (missing, not finite or zero). */
  series: Float64Array[];
  datesLen: number;
  metric: string;
  lookback: string;
  /** When set, only pairs with at least one leg in this set (basket-only mode). */
  mustInclude?: string[];
}

/** Columns rather than objects: this crosses from a worker, and rows can run to millions. */
export interface RatioColumns {
  a: Int32Array;
  b: Int32Array;
  /** currentRatio, zScore, mean, std, pctChange30d, pctChange90d per row. */
  vals: Float64Array;
  count: number;
}
export const RATIO_FIELDS = 6;

export function screenRatios(scr: RatioScreen, onRow?: (done: number, total: number) => void): RatioColumns {
  const { legs, series, datesLen, metric, lookback, mustInclude } = scr;
  const n = legs.length;
  const T = series.reduce((m, s) => Math.max(m, s.length), 0);
  const must = mustInclude ? new Set(mustInclude) : null;
  const win = lookback === "all" ? Infinity : parseInt(lookback);
  // Only the newest bars matter: enough for the window, and the 30 a pair must share.
  const need = Math.max(win, 30);
  const shared = new Int32Array(T);
  const values = new Float64Array(T);
  const logs = new Float64Array(T);
  let cap = 1 << 16;
  let a = new Int32Array(cap), b = new Int32Array(cap), vals = new Float64Array(cap * RATIO_FIELDS);
  let count = 0;
  for (let i = 0; i < n; i++) {
    const sa = series[i];
    for (let j = i + 1; j < n; j++) {
      if (must && !must.has(legs[i]) && !must.has(legs[j])) continue;
      const sb = series[j];
      let found = 0;
      for (let t = T - 1; t >= 0 && found < need; t--) {
        if (sa[t] === sa[t] && sb[t] === sb[t]) shared[found++] = t;
      }
      if (found < 30) continue;
      // Ratio whose last joint print is stale has no CURRENT level (shared
      // freshness rule) — skip it rather than rank a years-old ratio/z.
      if (!isFreshAt(metric, shared[0], datesLen - 1)) continue;

      let L = 0;
      for (let k = Math.min(found, win) - 1; k >= 0; k--) {
        const t = shared[k];
        if (t >= datesLen) continue;
        const x = sa[t], y = sb[t];
        if (!(x > 0) || !(y > 0)) continue;
        const ratio = x / y;
        if (isFinite(ratio)) values[L++] = ratio;
      }
      if (L < 20) continue;

      let sum = 0;
      for (let k = 0; k < L; k++) { const v = Math.log(values[k]); logs[k] = v; sum += v; }
      const logMean = sum / L;
      let dev = 0;
      for (let k = 0; k < L; k++) dev += (logs[k] - logMean) ** 2;
      const logStd = Math.sqrt(dev / L);
      let vsum = 0;
      for (let k = 0; k < L; k++) vsum += values[k];
      const mean = vsum / L;
      let vdev = 0;
      for (let k = 0; k < L; k++) vdev += (values[k] - mean) ** 2;
      const std = Math.sqrt(vdev / L);

      const last = values[L - 1];
      if (count === cap) {
        cap *= 2;
        const a2 = new Int32Array(cap), b2 = new Int32Array(cap), v2 = new Float64Array(cap * RATIO_FIELDS);
        a2.set(a); b2.set(b); v2.set(vals);
        a = a2; b = b2; vals = v2;
      }
      a[count] = i; b[count] = j;
      const o = count * RATIO_FIELDS;
      vals[o] = last;
      vals[o + 1] = logStd === 0 ? 0 : (Math.log(last) - logMean) / logStd;
      vals[o + 2] = mean;
      vals[o + 3] = std;
      vals[o + 4] = L > 30 ? (values[L - 1] / values[L - 31] - 1) * 100 : 0;
      vals[o + 5] = L > 90 ? (values[L - 1] / values[L - 91] - 1) * 100 : 0;
      count++;
    }
    if ((i & 15) === 0) onRow?.(i, n);
  }
  return { a: a.subarray(0, count), b: b.subarray(0, count), vals: vals.subarray(0, count * RATIO_FIELDS), count };
}

/** A leg's points, in index order: tuples from the workbook, or typed from a bulk load. */
export type RatioLegData = [number, number][] | { i: Int32Array; v: Float64Array };

export function legToDense(leg: RatioLegData, T: number): Float64Array {
  const out = new Float64Array(T).fill(NaN);
  const put = (idx: number, val: number | null) => { if (idx < T && val != null && isFinite(val) && val !== 0) out[idx] = val; };
  if (Array.isArray(leg)) for (const [idx, val] of leg) put(idx, val);
  else for (let k = 0; k < leg.i.length; k++) put(leg.i[k], leg.v[k]);
  return out;
}

/** The z series of one row, for its sparkline. Same window and rule as screenRatios. */
export function ratioZSeries(a: Float64Array, b: Float64Array, datesLen: number, lookback: string): number[] {
  const win = lookback === "all" ? Infinity : parseInt(lookback);
  const idx: number[] = [];
  for (let t = Math.min(a.length, b.length) - 1; t >= 0 && idx.length < win; t--) if (a[t] === a[t] && b[t] === b[t]) idx.push(t);
  const logs: number[] = [];
  for (let k = idx.length - 1; k >= 0; k--) {
    const t = idx[k];
    if (t >= datesLen || !(a[t] > 0) || !(b[t] > 0)) continue;
    const ratio = a[t] / b[t];
    if (isFinite(ratio)) logs.push(Math.log(ratio));
  }
  if (logs.length < 20) return [];
  const mean = logs.reduce((s, v) => s + v, 0) / logs.length;
  const sd = Math.sqrt(logs.reduce((s, v) => s + (v - mean) ** 2, 0) / logs.length);
  return logs.map((v) => (sd === 0 ? 0 : (v - mean) / sd));
}
