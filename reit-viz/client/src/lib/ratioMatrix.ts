// N×N price-ratio dislocation for a group run (docs/group-scope-plan.md §2.6).
// Cell (A,B) is where close A / close B sits against that ratio's own trailing
// window: the same numbers the Heatmap's table shows, in flat typed arrays so a
// group of any size fits. Pure, so a worker can run it.

export const MIN_RATIO_BARS = 20;

// ── Historical percentile for a value against trailing values ──
export function historicalPercentile(current: number, trailing: number[]): number | null {
  if (trailing.length < 5) return null;
  const below = trailing.filter(v => v < current).length;
  return (below / trailing.length) * 100;
}

// ── Mean-reversion half-life of a (positive) ratio series ──
// AR(1) on log(ratio): logr_t = a + φ·logr_{t-1}. Half-life = -ln2/ln(φ) when
// 0 < φ < 1 (mean-reverting). Returns null when φ ≥ 1 (trending / random-walk /
// structurally broken — the pairs you do NOT want to fade). Units = bars (days).
export function meanReversionHalfLife(series: number[]): number | null {
  if (series.length < 30) return null;
  const l: number[] = [];
  for (const v of series) { if (v > 0 && Number.isFinite(v)) l.push(Math.log(v)); }
  if (l.length < 30) return null;
  const x = l.slice(0, -1), y = l.slice(1), m = x.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < m; i++) { sx += x[i]; sy += y[i]; sxx += x[i] * x[i]; sxy += x[i] * y[i]; }
  const denom = m * sxx - sx * sx;
  if (Math.abs(denom) < 1e-12) return null;
  const phi = (m * sxy - sx * sy) / denom;
  if (!(phi > 0 && phi < 1)) return null;
  return -Math.LN2 / Math.log(phi);
}

// ── Historical z-score ──
export function historicalZScore(current: number, trailing: number[]): number | null {
  if (trailing.length < 20) return null;
  const mean = trailing.reduce((a, b) => a + b, 0) / trailing.length;
  const std = Math.sqrt(trailing.reduce((a, b) => a + (b - mean) ** 2, 0) / trailing.length);
  if (std < 1e-9) return null;
  return (current - mean) / std;
}

export interface RatioSeries {
  label: string;
  times: string[];
  closes: ArrayLike<number>;
  /** Trading calendar, for flagging cross-calendar pairs. */
  market: string;
}

export interface RatioTopPair {
  a: number;
  b: number;
  z: number;
  pct: number | null;
  hl: number | null;
  cross: boolean;
}

export interface RatioMatrixResult {
  labels: string[];
  /** Row-major N×N, row = A, column = B. NaN = too little overlap. */
  z: Float32Array;
  pct: Float32Array;
  ratio: Float32Array;
  /** Bars in each cell's window. */
  n: Uint16Array;
  /** Last date both legs trade, as days since epoch. */
  last: Int32Array;
  top: RatioTopPair[];
  /** Names with no pair that has enough overlap. */
  noOverlap: string[];
}

const TOP = 500;

interface Leg { t: Int32Array; c: Float64Array }

function toLeg(s: RatioSeries): Leg {
  const t: number[] = [], c: number[] = [];
  for (let i = 0; i < s.times.length; i++) {
    const v = s.closes[i];
    if (!Number.isFinite(v)) continue;
    t.push(Math.round(Date.parse(`${s.times[i].slice(0, 10)}T00:00:00Z`) / 86400000));
    c.push(v);
  }
  return { t: Int32Array.from(t), c: Float64Array.from(c) };
}

function zOf(r: Float64Array, n: number): number {
  let sum = 0;
  for (let i = 0; i < n; i++) sum += r[i];
  const mean = sum / n;
  let ss = 0;
  for (let i = 0; i < n; i++) ss += (r[i] - mean) ** 2;
  const std = Math.sqrt(ss / n);
  return std < 1e-9 ? NaN : (r[n - 1] - mean) / std;
}

function pctOf(r: Float64Array, n: number): number {
  const cur = r[n - 1];
  let below = 0;
  for (let i = 0; i < n; i++) if (r[i] < cur) below++;
  return (below / n) * 100;
}

export async function computeRatioMatrix(
  series: RatioSeries[],
  opts: { trailingDays: number; asOf: number; onRow?: (done: number, total: number) => void | Promise<void> },
): Promise<RatioMatrixResult> {
  const { trailingDays, asOf, onRow } = opts;
  const N = series.length;
  const legs = series.map(toLeg);
  const z = new Float32Array(N * N).fill(NaN);
  const pct = new Float32Array(N * N).fill(NaN);
  const ratio = new Float32Array(N * N).fill(NaN);
  const n = new Uint16Array(N * N);
  const last = new Int32Array(N * N);
  const longest = legs.reduce((m, l) => Math.max(m, l.t.length), 0);
  const ab = new Float64Array(longest), ba = new Float64Array(longest);
  const paired = new Uint8Array(N);
  const top: RatioTopPair[] = [];

  /** Joins a pair from the newest bar back, filling ab/ba oldest-first. */
  const window = (A: Leg, B: Leg): { n: number; last: number } => {
    const want = trailingDays > 0 ? trailingDays + asOf : Infinity;
    let i = A.t.length - 1, j = B.t.length - 1, got = 0, end = 0;
    const cap = Math.min(A.t.length, B.t.length);
    const start = cap;
    while (i >= 0 && j >= 0 && got < want) {
      const d = A.t[i] - B.t[j];
      if (d > 0) { i--; continue; }
      if (d < 0) { j--; continue; }
      const ca = A.c[i], cb = B.c[j];
      if (ca !== 0 && cb !== 0) {
        got++;
        ab[start - got] = ca / cb;
        ba[start - got] = cb / ca;
        if (got === asOf + 1) end = A.t[i];
      }
      i--; j--;
    }
    // Drop the as-of bars at the new end, then slide to the start of the buffer.
    const size = Math.max(0, got - asOf);
    ab.copyWithin(0, start - got, start - got + size);
    ba.copyWithin(0, start - got, start - got + size);
    return { n: size, last: end };
  };

  for (let i = 0; i < N; i++) {
    for (let j = i + 1; j < N; j++) {
      const w = window(legs[i], legs[j]);
      const ij = i * N + j, ji = j * N + i;
      n[ij] = n[ji] = Math.min(w.n, 65535);
      if (w.n < MIN_RATIO_BARS) continue;
      paired[i] = paired[j] = 1;
      last[ij] = last[ji] = w.last;
      ratio[ij] = ab[w.n - 1];
      ratio[ji] = ba[w.n - 1];
      z[ij] = zOf(ab, w.n);
      z[ji] = zOf(ba, w.n);
      pct[ij] = pctOf(ab, w.n);
      pct[ji] = pctOf(ba, w.n);
      const flip = Math.abs(z[ji]) > Math.abs(z[ij]);
      const best = flip ? z[ji] : z[ij];
      if (best === best && (top.length < TOP || Math.abs(best) > Math.abs(top[top.length - 1].z))) {
        const pair: RatioTopPair = { a: flip ? j : i, b: flip ? i : j, z: best, pct: flip ? pct[ji] : pct[ij], hl: null, cross: series[i].market !== series[j].market };
        let at = top.length;
        while (at > 0 && Math.abs(best) > Math.abs(top[at - 1].z)) at--;
        top.splice(at, 0, pair);
        if (top.length > TOP) top.pop();
      }
    }
    if (onRow && i % 16 === 15) await onRow(i + 1, N);
  }

  // Half-life only for what's shown; a cross-calendar one would be meaningless.
  for (const p of top) {
    if (p.cross) continue;
    const w = window(legs[p.a], legs[p.b]);
    p.hl = meanReversionHalfLife(Array.from(ab.subarray(0, w.n)));
  }

  return { labels: series.map((s) => s.label), z, pct, ratio, n, last, top, noOverlap: series.filter((_, i) => !paired[i]).map((s) => s.label) };
}

/** First date worth asking for: the window, the as-of offset and some slack. */
export function ratioSince(trailingDays: number, asOf: number, now = Date.now()): string | undefined {
  if (!(trailingDays > 0)) return undefined;
  const days = Math.ceil((trailingDays + asOf + 10) * 1.6) + 10;
  return new Date(now - days * 86400000).toISOString().slice(0, 10);
}
