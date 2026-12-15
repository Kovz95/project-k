// Reconstructed from the production index chunk (functions U8e/V8e/W8e/q8e/H8e/
// Y8e/XU/G8e/GP/jF) on 2026-06-17. The full 10-type moving-average engine used by
// the "Find Best MA" optimizer and chart MA overlays. Source's movingAverages.ts
// stub only covered 6 types; this is the faithful superset.

export type MaType =
  | "SMA" | "EMA" | "WMA" | "HMA" | "DEMA" | "TEMA" | "KAMA"
  | "FRAMA" | "T3" | "ALMA" | "LSMA" | "SLSMA";

export const MA_TYPES: MaType[] =
  ["SMA", "EMA", "WMA", "HMA", "DEMA", "TEMA", "KAMA", "FRAMA", "T3", "ALMA", "LSMA", "SLSMA"];

export interface MaOptions {
  highs?: number[];
  lows?: number[];
  t3VolumeFactor?: number;
  t3Source?: string;
  almaOffset?: number;
  almaSigma?: number;
  lsmaOffset?: number;
  framaFC?: number;
  framaSC?: number;
}

type Series = (number | null)[];

// U8e — SMA
export function smaSeries(values: number[], period: number): Series {
  const r: Series = new Array(values.length).fill(null);
  if (period < 1) return r;
  let n = 0;
  for (let i = 0; i < values.length; i++) {
    n += values[i];
    if (i >= period) n -= values[i - period];
    if (i >= period - 1) r[i] = n / period;
  }
  return r;
}

// V8e — EMA (seeded with the SMA of the first `period` values)
export function emaSeries(values: number[], period: number): Series {
  const r: Series = new Array(values.length).fill(null);
  if (period < 1 || values.length < period) return r;
  const k = 2 / (period + 1);
  let seed = 0;
  for (let a = 0; a < period; a++) seed += values[a];
  let s = seed / period;
  r[period - 1] = s;
  for (let a = period; a < values.length; a++) {
    s = values[a] * k + s * (1 - k);
    r[a] = s;
  }
  return r;
}

// W8e / KU — WMA
export function wmaSeries(values: number[], period: number): Series {
  const r: Series = new Array(values.length).fill(null);
  if (period < 1 || values.length < period) return r;
  const denom = (period * (period + 1)) / 2;
  for (let i = period - 1; i < values.length; i++) {
    let s = 0;
    for (let a = 0; a < period; a++) s += values[i - a] * (period - a);
    r[i] = s / denom;
  }
  return r;
}

// q8e — HMA = WMA(2*WMA(n/2) - WMA(n), sqrt(n))
export function hmaSeries(values: number[], period: number): Series {
  const half = Math.max(1, Math.floor(period / 2));
  const sqrtN = Math.max(1, Math.floor(Math.sqrt(period)));
  const wHalf = wmaSeries(values, half);
  const wFull = wmaSeries(values, period);
  const diff: Series = new Array(values.length).fill(null);
  for (let c = 0; c < values.length; c++) {
    if (wHalf[c] !== null && wFull[c] !== null) {
      diff[c] = 2 * (wHalf[c] as number) - (wFull[c] as number);
    }
  }
  const out: Series = new Array(values.length).fill(null);
  const denom = (sqrtN * (sqrtN + 1)) / 2;
  for (let c = sqrtN - 1; c < values.length; c++) {
    let u = 0;
    let hole = false;
    for (let p = 0; p < sqrtN; p++) {
      const d = diff[c - p];
      if (d === null) { hole = true; break; }
      u += d * (sqrtN - p);
    }
    if (!hole) out[c] = u / denom;
  }
  return out;
}

// H8e — KAMA (Kaufman adaptive; fast=2, slow=30 baked into the .666/.0645 consts)
export function kamaSeries(values: number[], period: number): Series {
  const r: Series = new Array(values.length).fill(null);
  if (values.length <= period || period < 1) return r;
  const fast = 0.666;
  const slow = 0.0645;
  let s = values[period];
  r[period] = s;
  for (let a = period + 1; a < values.length; a++) {
    const change = Math.abs(values[a] - values[a - period]);
    let volatility = 0;
    for (let h = 0; h < period; h++) volatility += Math.abs(values[a - h] - values[a - h - 1]);
    const er = volatility !== 0 ? change / volatility : 0;
    const sc = Math.pow(er * (fast - slow) + slow, 2);
    s = s + sc * (values[a] - s);
    r[a] = s;
  }
  return r;
}

// Y8e — FRAMA (Ehlers' fractal-adaptive average, FC/SC form), computed as the alert engine computes it
// (stockalert/indicator/advanced.go FRAMA; indicator-set-parity-plan.md step 4). At bar i the two halves are bars
// [i−n, i−⌊n/2⌋) and [i−⌊n/2⌋, i), the bar itself not included, each divided by ⌊n/2⌋, and the whole is [i−n, i). The
// first value, at bar n, is that bar's price; a flat half keeps the last dimension (1 before any). The price is the
// high/low midpoint, so with closes for both it is the close. Until 2026-12-15 Charts' second half was n bars wide,
// its windows included the bar, and it started from the first bar, so its FRAMA was not the alert's.
export function framaSeries(
  highs: number[],
  lows: number[],
  period: number,
  fc = 1,
  sc = 198
): Series {
  const s = highs.length;
  const out: Series = new Array(s).fill(null);
  const n = Math.floor(period);
  const len1 = Math.floor(n / 2);
  if (!(n >= 1) || s <= n) return out;
  const w = Math.log(2 / (sc + 1));
  const minAlpha = 2 / (sc + 1);
  let prevDim = 1;
  let prev = NaN;
  for (let i = n; i < s; i++) {
    let h1 = -Infinity, l1 = Infinity;
    for (let j = i - len1; j < i; j++) { if (highs[j] > h1) h1 = highs[j]; if (lows[j] < l1) l1 = lows[j]; }
    const n1 = len1 > 0 ? (h1 - l1) / len1 : 0;
    let h2 = -Infinity, l2 = Infinity;
    for (let j = i - n; j < i - len1; j++) { if (highs[j] > h2) h2 = highs[j]; if (lows[j] < l2) l2 = lows[j]; }
    const n2 = len1 > 0 ? (h2 - l2) / len1 : 0;
    let h3 = -Infinity, l3 = Infinity;
    for (let j = i - n; j < i; j++) { if (highs[j] > h3) h3 = highs[j]; if (lows[j] < l3) l3 = lows[j]; }
    const n3 = (h3 - l3) / n;
    let dim: number;
    if (n1 > 0 && n2 > 0 && n3 > 0) {
      dim = (Math.log(n1 + n2) - Math.log(n3)) / Math.log(2);
      prevDim = dim;
    } else {
      dim = prevDim;
    }
    const a1 = Math.exp(w * (dim - 1));
    const oldAlpha = a1 > 1 ? 1 : a1 < 0.01 ? 0.01 : a1;
    const oldN = (2 - oldAlpha) / oldAlpha;
    const nVal = ((sc - fc) * (oldN - 1)) / (sc - 1) + fc;
    const a = 2 / (nVal + 1);
    const alpha = a < minAlpha ? minAlpha : a > 1 ? 1 : a;
    const price = (highs[i] + lows[i]) / 2;
    prev = i === n ? price : (1 - alpha) * prev + alpha * price;
    out[i] = prev;
  }
  return out;
}

// XU — T3 (Tillson): six chained EMAs, seeded and warmed up as TA-Lib's T3, which the alert engine runs. Each EMA
// starts from the simple average of its first `period` inputs, and the first value is at bar 6×(period−1); with fewer
// bars there is none. Until 2026-12-15 each EMA started from the first input and the line from bar 3×period.
export function t3Series(values: number[], period: number, volumeFactor = 0.7, source?: number[]): Series {
  const input = source ?? values;
  const s = input.length;
  const out: Series = new Array(s).fill(null);
  const p = Math.floor(period);
  const lookback = 6 * (p - 1);
  if (!(p >= 1) || s <= lookback) return out;
  const k = 2 / (p + 1);
  const m = 1 - k;
  let today = 0;
  let sum = 0;
  for (let i = 0; i < p; i++) sum += input[today++];
  let e1 = sum / p;
  sum = e1;
  for (let i = 1; i < p; i++) { e1 = k * input[today++] + m * e1; sum += e1; }
  let e2 = sum / p;
  sum = e2;
  for (let i = 1; i < p; i++) { e1 = k * input[today++] + m * e1; e2 = k * e1 + m * e2; sum += e2; }
  let e3 = sum / p;
  sum = e3;
  for (let i = 1; i < p; i++) {
    e1 = k * input[today++] + m * e1; e2 = k * e1 + m * e2; e3 = k * e2 + m * e3; sum += e3;
  }
  let e4 = sum / p;
  sum = e4;
  for (let i = 1; i < p; i++) {
    e1 = k * input[today++] + m * e1; e2 = k * e1 + m * e2; e3 = k * e2 + m * e3; e4 = k * e3 + m * e4; sum += e4;
  }
  let e5 = sum / p;
  sum = e5;
  for (let i = 1; i < p; i++) {
    e1 = k * input[today++] + m * e1; e2 = k * e1 + m * e2; e3 = k * e2 + m * e3; e4 = k * e3 + m * e4;
    e5 = k * e4 + m * e5; sum += e5;
  }
  let e6 = sum / p;
  const b = volumeFactor;
  const b2 = b * b;
  const c1 = -(b2 * b);
  const c2 = 3 * (b2 - c1);
  const c3 = -6 * b2 - 3 * (b - c1);
  const c4 = 1 + 3 * b - c1 + 3 * b2;
  // today = lookback + 1 here: the six seeds used bars 0…lookback.
  out[lookback] = c1 * e6 + c2 * e5 + c3 * e4 + c4 * e3;
  for (; today < s; today++) {
    e1 = k * input[today] + m * e1; e2 = k * e1 + m * e2; e3 = k * e2 + m * e3;
    e4 = k * e3 + m * e4; e5 = k * e4 + m * e5; e6 = k * e5 + m * e6;
    out[today] = c1 * e6 + c2 * e5 + c3 * e4 + c4 * e3;
  }
  return out;
}

// Recursive EMA seeded at arr[0] — the smoothing chain DEMA/TEMA are built on.
// Kept separate from `emaSeries` (which seeds with an SMA and left-pads nulls) so
// the chained stages stay index-aligned with the input.
function emaChain(arr: number[], k: number): number[] {
  const a = new Array(arr.length);
  a[0] = arr[0];
  for (let j = 1; j < arr.length; j++) a[j] = k * arr[j] + (1 - k) * a[j - 1];
  return a;
}

// DEMA = 2*EMA(n) - EMA(EMA(n))
export function demaSeries(values: number[], period: number): Series {
  const s = values.length;
  const out: Series = new Array(s).fill(null);
  if (s === 0 || period < 1) return out;
  const k = 2 / (period + 1);
  const e1 = emaChain(values, k);
  const e2 = emaChain(e1, k);
  // Blank the warmup: the chain needs ~2 EMA lengths before it means anything.
  for (let i = Math.min(s, 2 * period); i < s; i++) out[i] = 2 * e1[i] - e2[i];
  return out;
}

// TEMA = 3*EMA(n) - 3*EMA(EMA(n)) + EMA(EMA(EMA(n)))
export function temaSeries(values: number[], period: number): Series {
  const s = values.length;
  const out: Series = new Array(s).fill(null);
  if (s === 0 || period < 1) return out;
  const k = 2 / (period + 1);
  const e1 = emaChain(values, k);
  const e2 = emaChain(e1, k);
  const e3 = emaChain(e2, k);
  for (let i = Math.min(s, 3 * period); i < s; i++) out[i] = 3 * e1[i] - 3 * e2[i] + e3[i];
  return out;
}

// G8e — ALMA (Arnaud Legoux)
export function almaSeries(values: number[], period: number, offset = 0.85, sigma = 6): Series {
  const len = values.length;
  const out: Series = new Array(len).fill(null);
  if (len === 0 || period < 2 || len < period) return out;
  const m = offset * (period - 1);
  const s = period / sigma;
  const w = new Array(period);
  let norm = 0;
  for (let i = 0; i < period; i++) {
    const weight = Math.exp(-Math.pow(i - m, 2) / (2 * s * s));
    w[i] = weight;
    norm += weight;
  }
  if (norm === 0) return out;
  for (let i = period - 1; i < len; i++) {
    let acc = 0;
    for (let p = 0; p < period; p++) acc += w[p] * values[i - period + 1 + p];
    out[i] = acc / norm;
  }
  return out;
}

// GP — Least-squares (linear-regression) MA core; offset projects the fit forward
function lsmaCore(values: number[], period: number, offset = 0): Series {
  const n = values.length;
  const out: Series = new Array(n).fill(null);
  if (n === 0 || period < 2 || n < period) return out;
  const sx = (period * (period - 1)) / 2;
  const sxx = ((period - 1) * period * (2 * period - 1)) / 6;
  const det = period * sxx - sx * sx;
  if (det === 0) return out;
  for (let c = period - 1; c < n; c++) {
    let sy = 0;
    let sxy = 0;
    let ok = true;
    for (let g = 0; g < period; g++) {
      const x = values[c - period + 1 + g];
      if (x === null || !Number.isFinite(x)) { ok = false; break; }
      sy += x;
      sxy += g * x;
    }
    if (!ok) continue;
    const slope = (period * sxy - sx * sy) / det;
    const intercept = (sy - slope * sx) / period;
    out[c] = intercept + slope * (period - 1 - offset);
  }
  return out;
}

// K8e — LSMA
export function lsmaSeries(values: number[], period: number, offset = 0): Series {
  return lsmaCore(values, period, offset);
}

// X8e — SLSMA (smoothed: LSMA applied twice)
export function slsmaSeries(values: number[], period: number, offset = 0): Series {
  const first = lsmaCore(values, period, offset);
  return lsmaCore(first.map((v) => (v == null ? NaN : v)) as number[], period, offset);
}

// J8e — hlc2_close blend used as an alternate T3 source
function hlc2CloseBlend(highs: number[], lows: number[], closes: number[]): number[] {
  const n = closes.length;
  const out = new Array(n);
  for (let s = 0; s < n; s++) out[s] = (highs[s] + lows[s] + 2 * closes[s]) / 4;
  return out;
}

// jF — dispatcher: (values, period, type, opts) → MA series
/** What FRAMA and T3 read from candles, as the alert engine does: FRAMA's dimension and price from the highs and
 *  lows, T3 on (H+L+2C)/4. Pass it wherever an MA is drawn on a stock's own bars; other types ignore it. */
export function candleMaOptions(highs: number[], lows: number[]): MaOptions {
  return { highs, lows, t3Source: "hlc2_close" };
}

export function computeMaByType(
  values: number[],
  period: number,
  type: MaType,
  opts?: MaOptions
): Series {
  switch (type) {
    case "SMA": return smaSeries(values, period);
    case "EMA": return emaSeries(values, period);
    case "WMA": return wmaSeries(values, period);
    case "HMA": return hmaSeries(values, period);
    case "DEMA": return demaSeries(values, period);
    case "TEMA": return temaSeries(values, period);
    case "KAMA": return kamaSeries(values, period);
    case "T3": {
      const vf = opts?.t3VolumeFactor ?? 0.7;
      if (
        opts?.t3Source === "hlc2_close" &&
        opts.highs && opts.lows &&
        opts.highs.length === values.length &&
        opts.lows.length === values.length
      ) {
        const src = hlc2CloseBlend(opts.highs, opts.lows, values);
        return t3Series(values, period, vf, src);
      }
      return t3Series(values, period, vf);
    }
    case "ALMA": return almaSeries(values, period, opts?.almaOffset ?? 0.85, opts?.almaSigma ?? 6);
    case "LSMA": return lsmaSeries(values, period, opts?.lsmaOffset ?? 0);
    case "SLSMA": return slsmaSeries(values, period, opts?.lsmaOffset ?? 0);
    case "FRAMA":
    default: {
      const highs = opts?.highs ?? values;
      const lows = opts?.lows ?? values;
      return framaSeries(highs, lows, period, opts?.framaFC ?? 1, opts?.framaSC ?? 198);
    }
  }
}
