// Pair Rank's statistics and aggregation, moved out of lib/pairRank.ts (which re-exports them) so that a thread that only
// aggregates verdicts, fits weights or validates a ranking (the derive worker, Rank Validate, the dislocation, PCA,
// seasonal and attribution screens) doesn't load the indicator library: the judges in pairRank.ts read the alert
// engine (docs/one-indicator-library-plan.md step 4 part 3), and nothing here does.

/** Client-derived event series (lib/eventSeries.ts): the latest earnings reaction
 *  (prior close → reaction close, %) decayed by bars since, per name. */
export const EARNINGS_DRIFT_METRIC = "Earnings drift (decayed)";

/** Decayed event series: at each bar, the most recent event's value × exp(−bars since / tau);
 *  NaN before the first event. Pure — the golden test covers it. */
export function decayedEventSeries(n: number, events: Array<{ idx: number; value: number }>, tau: number): Float64Array {
  const out = new Float64Array(n).fill(NaN);
  const ev = events.filter((e) => Number.isFinite(e.value) && e.idx >= 0 && e.idx < n).sort((a, b) => a.idx - b.idx);
  let k = -1;
  for (let t = 0; t < n; t++) {
    while (k + 1 < ev.length && ev[k + 1].idx <= t) k++;
    if (k >= 0) out[t] = ev[k].value * Math.exp(-(t - ev[k].idx) / Math.max(1e-9, tau));
  }
  return out;
}

/** Antisymmetric verdict matrix, row-major n×n. */
export interface VerdictMatrix {
  n: number;
  s: Float32Array;
  conf: Float32Array;
}

export type Aggregation = "mean" | "copeland" | "bt";

export interface NameStats {
  idx: number;
  score: number;
  wins: number;
  losses: number;
  neutral: number;
  /** Mean signed margin over decided pairs. */
  avgMargin: number;
  /** Share of decided pairs whose verdict sign matches the final order. */
  agreement: number;
  decided: number;
  bestPair: number | null;
  worstPair: number | null;
}

export interface Triangle {
  /** a▸b, b▸c, c▸a (indices). */
  a: number; b: number; c: number;
  sab: number; sbc: number; sca: number;
  /** min |s| — how confidently contradictory the triangle is. */
  strength: number;
}

export interface TriangleCensus {
  triples: number;
  decided: number;
  cyclic: number;
  /** 1 − cyclic/decided (Kendall's coefficient of consistency); 1 when nothing decided. */
  consistency: number;
  top: Triangle[];
}

export interface Conflict {
  /** Chart says i▸j but the order puts j above i. */
  i: number; j: number; s: number;
}

export const sgn = (v: number) => (v > 0 ? 1 : v < 0 ? -1 : 0);

export function mean(a: ArrayLike<number>, from = 0, to = a.length): number {
  let s = 0; let c = 0;
  for (let i = from; i < to; i++) { s += a[i]; c++; }
  return c ? s / c : NaN;
}

/** Sample std (n−1) of a[from..to). */
export function std(a: ArrayLike<number>, from = 0, to = a.length): number {
  const n = to - from;
  if (n < 2) return NaN;
  const m = mean(a, from, to);
  let ss = 0;
  for (let i = from; i < to; i++) { const d = a[i] - m; ss += d * d; }
  return Math.sqrt(ss / (n - 1));
}

// ── Fitted weights (composite plan C4, second half) ───────────────────────────
//
// Walk-forward ridge of forward returns on the members' as-of scores. Each
// rebalance date contributes one row per name: x = the member scores
// (cross-sectionally standardised that date), y = the forward log return
// (cross-sectionally demeaned — within its group in within mode). The OOS IC
// is the Spearman of the ridge prediction (fitted on EARLIER dates only) with
// the realised return, date by date; the proposal is the fit on every date.
// It is a suggestion the user applies, never something the page applies.
export interface FitRow { d: number; x: number[]; y: number }

export interface FitWeightsResult {
  /** Raw ridge coefficients per voter. */
  raw: number[];
  /** |raw| ÷ max |raw| (0..1) — the proposed weight magnitudes. */
  weights: number[];
  /** sign(raw): −1 means "flip this member". */
  signs: Array<1 | -1>;
  oosIc: number | null; oosT: number | null; oosPeriods: number;
  inIc: number | null;
  rows: number; dates: number; lambda: number;
}

/** Ridge via the normal equations (K is tiny). */
export function ridgeSolve(rows: FitRow[], K: number, lambda: number): number[] {
  const A = Array.from({ length: K }, () => new Array<number>(K).fill(0)), b = new Array<number>(K).fill(0);
  for (const r of rows) for (let i = 0; i < K; i++) { b[i] += r.x[i] * r.y; for (let j = 0; j < K; j++) A[i][j] += r.x[i] * r.x[j]; }
  const scale = Math.max(1, rows.length);
  for (let i = 0; i < K; i++) A[i][i] += lambda * scale;
  // Gaussian elimination with partial pivoting.
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < K; c++) {
    let p = c; for (let r = c + 1; r < K; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if (Math.abs(M[c][c]) < 1e-12) continue;
    for (let r = 0; r < K; r++) { if (r === c) continue; const f = M[r][c] / M[c][c]; for (let j = c; j <= K; j++) M[r][j] -= f * M[c][j]; }
  }
  return M.map((row, i) => (Math.abs(row[i]) < 1e-12 ? 0 : row[K] / row[i]));
}

/** Walk-forward ridge: OOS IC per date from fits on earlier dates, proposal from the full fit. */
export function fitMemberWeights(rows: FitRow[], K: number, lambda = 0.1, minTrainDates = 6): FitWeightsResult | null {
  const dates = [...new Set(rows.map((r) => r.d))].sort((a, b) => a - b);
  if (rows.length < 10 || dates.length < minTrainDates + 2) return null;
  const ics: number[] = [];
  for (let di = minTrainDates; di < dates.length; di++) {
    const d = dates[di];
    const w = ridgeSolve(rows.filter((r) => r.d < d), K, lambda);
    const test = rows.filter((r) => r.d === d);
    const pred = test.map((r) => r.x.reduce((acc, v, k) => acc + v * w[k], 0));
    const ic = spearman(pred, test.map((r) => r.y));
    if (ic !== null) ics.push(ic);
  }
  const raw = ridgeSolve(rows, K, lambda);
  const inPred = rows.map((r) => r.x.reduce((acc, v, k) => acc + v * raw[k], 0));
  const inIc = spearman(inPred, rows.map((r) => r.y));
  const mIc = ics.length ? mean(ics) : null;
  const sdIc = ics.length > 2 ? std(ics) : NaN;
  const maxAbs = Math.max(...raw.map((v) => Math.abs(v)), 1e-12);
  return {
    raw, weights: raw.map((v) => Math.abs(v) / maxAbs), signs: raw.map((v) => (v < 0 ? -1 : 1)),
    oosIc: mIc, oosT: mIc !== null && sdIc > 0 ? mIc / (sdIc / Math.sqrt(ics.length)) : null, oosPeriods: ics.length,
    inIc, rows: rows.length, dates: dates.length, lambda,
  };
}

export function pairCount(n: number): number { return n >= 2 ? (n * (n - 1)) / 2 : 0; }

// ─── Aggregation ────────────────────────────────────────────────────────────

export function isDecided(m: VerdictMatrix, i: number, j: number, tau: number, confMin: number): boolean {
  const k = i * m.n + j;
  return m.conf[k] >= confMin && Math.abs(m.s[k]) >= tau;
}

export function aggregate(m: VerdictMatrix, method: Aggregation, tau: number, confMin: number): number[] {
  const { n, s, conf } = m;
  const score = new Array<number>(n).fill(0);
  if (method === "mean") {
    for (let i = 0; i < n; i++) {
      let num = 0, den = 0;
      for (let j = 0; j < n; j++) { if (i === j) continue; const k = i * n + j; if (conf[k] >= confMin) { num += conf[k] * s[k]; den += conf[k]; } }
      score[i] = den > 0 ? num / den : 0;
    }
    return score;
  }
  if (method === "copeland") {
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let j = 0; j < n; j++) { if (i === j) continue; if (isDecided(m, i, j, tau, confMin)) acc += sgn(s[i * n + j]); }
      score[i] = n > 1 ? acc / (n - 1) : 0;
    }
    return score;
  }
  // Bradley–Terry via MM iterations on soft win probabilities p_ij = (1+s)/2, weighted by conf.
  const pi = new Float64Array(n).fill(1);
  const w = new Float64Array(n * n), pw = new Float64Array(n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (i === j) continue;
    const k = i * n + j;
    if (conf[k] < confMin) continue;
    w[k] = conf[k];
    pw[i] += conf[k] * (1 + s[k]) / 2;
  }
  for (let it = 0; it < 200; it++) {
    let maxDelta = 0;
    const next = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let den = 0;
      for (let j = 0; j < n; j++) { if (i === j) continue; const k = i * n + j; if (w[k] > 0) den += w[k] / (pi[i] + pi[j]); }
      next[i] = den > 0 ? Math.max(pw[i] / den, 1e-6) : pi[i];
    }
    // Normalise to geometric mean 1.
    let lg = 0; for (let i = 0; i < n; i++) lg += Math.log(next[i]);
    const g = Math.exp(lg / n);
    for (let i = 0; i < n; i++) { next[i] /= g; maxDelta = Math.max(maxDelta, Math.abs(next[i] - pi[i])); pi[i] = next[i]; }
    if (maxDelta < 1e-7) break;
  }
  for (let i = 0; i < n; i++) score[i] = Math.log(pi[i]);
  return score;
}

/** Rank order (indices) by score desc; ties broken by label for determinism. */
export function orderByScore(score: number[], labels: string[]): number[] {
  return score.map((_, i) => i).sort((a, b) => (score[b] - score[a]) || labels[a].localeCompare(labels[b]));
}

export function nameStats(m: VerdictMatrix, order: number[], tau: number, confMin: number, score: number[]): NameStats[] {
  const { n, s } = m;
  const rank = new Array<number>(n); order.forEach((idx, r) => { rank[idx] = r; });
  const out: NameStats[] = [];
  for (let i = 0; i < n; i++) {
    let wins = 0, losses = 0, neutral = 0, agree = 0, decided = 0, margin = 0;
    let best: number | null = null, worst: number | null = null, bestS = -Infinity, worstS = Infinity;
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const v = s[i * n + j];
      if (!isDecided(m, i, j, tau, confMin)) { neutral++; continue; }
      decided++; margin += v;
      if (v > 0) wins++; else losses++;
      if (sgn(v) === (rank[i] < rank[j] ? 1 : -1)) agree++;
      if (v > bestS) { bestS = v; best = j; }
      if (v < worstS) { worstS = v; worst = j; }
    }
    out.push({ idx: i, score: score[i], wins, losses, neutral, avgMargin: decided ? margin / decided : 0, agreement: decided ? agree / decided : 1, decided, bestPair: best, worstPair: worst });
  }
  return out;
}

/** The `cap` largest by s, in the order a stable sort would give, without
 *  holding every pair: a large run has millions. */
class TopConflicts {
  private heap: Array<Conflict & { seq: number }> = [];
  private seq = 0;
  constructor(private cap: number) {}
  /** True when a sits below b: lower s, or the same s and later. */
  private below(a: { s: number; seq: number }, b: { s: number; seq: number }) { return a.s < b.s || (a.s === b.s && a.seq > b.seq); }
  push(c: Conflict) {
    const e = { ...c, seq: this.seq++ };
    const h = this.heap;
    if (h.length < this.cap) {
      h.push(e);
      for (let k = h.length - 1; k > 0;) {
        const up = (k - 1) >> 1;
        if (!this.below(h[k], h[up])) break;
        [h[k], h[up]] = [h[up], h[k]]; k = up;
      }
    } else if (this.cap > 0 && this.below(h[0], e)) {
      h[0] = e;
      for (let k = 0; ;) {
        let low = k; const l = 2 * k + 1, r = l + 1;
        if (l < h.length && this.below(h[l], h[low])) low = l;
        if (r < h.length && this.below(h[r], h[low])) low = r;
        if (low === k) break;
        [h[k], h[low]] = [h[low], h[k]]; k = low;
      }
    }
  }
  result(): Conflict[] {
    return this.heap.sort((a, b) => b.s - a.s || a.seq - b.seq).map(({ i, j, s }) => ({ i, j, s }));
  }
}

/** Decided pairs whose verdict the final order overrules, strongest first. */
export function orderConflicts(m: VerdictMatrix, order: number[], tau: number, confMin: number, cap = 500): Conflict[] {
  const { n, s } = m;
  const rank = new Array<number>(n); order.forEach((idx, r) => { rank[idx] = r; });
  const out = new TopConflicts(cap);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (!isDecided(m, i, j, tau, confMin)) continue;
    const v = s[i * n + j];
    const chartSaysIAbove = v > 0;
    const orderHasIAbove = rank[i] < rank[j];
    if (chartSaysIAbove !== orderHasIAbove) out.push(chartSaysIAbove ? { i, j, s: v } : { i: j, j: i, s: -v });
  }
  return out.result();
}

/** Strongest calls (i ▸ j) for hand-off, strongest first. */
export function strongestCalls(m: VerdictMatrix, tau: number, confMin: number, cap = 200): Conflict[] {
  const { n, s } = m;
  const out = new TopConflicts(cap);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (!isDecided(m, i, j, tau, confMin)) continue;
    const v = s[i * n + j];
    out.push(v > 0 ? { i, j, s: v } : { i: j, j: i, s: -v });
  }
  return out.result();
}

function popcount32(x: number): number {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return Math.imul(x, 0x01010101) >>> 24;
}

/** Beats-bitsets for a set of edges, row i has bit j when i beats j. `inb` is its transpose. */
function edgeBits(n: number, W: number) {
  return { out: new Uint32Array(n * W), inb: new Uint32Array(n * W) };
}

const setBit = (b: Uint32Array, W: number, r: number, c: number) => { b[r * W + (c >>> 5)] |= 1 << (c & 31); };

/** Cycles a▸b▸c▸a. Each is counted once, from its smallest index. */
function countCycles(n: number, W: number, out: Uint32Array, inb: Uint32Array, onRow?: (i: number) => void): number {
  let cyclic = 0;
  for (let i = 0; i < n; i++) {
    const iw = i >>> 5, keep = i & 31; // only names after i
    for (let w = iw; w < W; w++) {
      let bits = out[i * W + w];
      if (w === iw) bits &= keep === 31 ? 0 : (-1 << (keep + 1));
      while (bits !== 0) {
        const j = w * 32 + (31 - Math.clz32(bits & -bits));
        bits &= bits - 1;
        for (let v = iw; v < W; v++) {
          let x = out[j * W + v] & inb[i * W + v];
          if (v === iw) x &= keep === 31 ? 0 : (-1 << (keep + 1));
          if (x !== 0) cyclic += popcount32(x);
        }
      }
    }
    onRow?.(i);
  }
  return cyclic;
}

/** Same counts as triangleCensus, with bitsets, so a large run takes seconds rather
 *  than hours: Decided pairs become rows of bits and a row AND answers 32 names at
 *  once. `top` holds the strongest cycles, found by growing the set of strongest
 *  edges until it holds at least topN of them; equal strengths may swap places. */
export function triangleCensusBits(m: VerdictMatrix, tau: number, confMin: number, topN = 300, onProgress?: (fraction: number) => void): TriangleCensus {
  const { n, s } = m;
  const W = (n + 31) >>> 5;
  const und = new Uint32Array(n * W);
  const { out, inb } = edgeBits(n, W);
  const strengths = new Float32Array(pairCount(n));
  let E = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (!isDecided(m, i, j, tau, confMin)) continue;
    setBit(und, W, i, j); setBit(und, W, j, i);
    const v = s[i * n + j];
    if (v > 0) { setBit(out, W, i, j); setBit(inb, W, j, i); }
    else if (v < 0) { setBit(out, W, j, i); setBit(inb, W, i, j); }
    if (v !== 0) strengths[E++] = Math.abs(v);
  }
  // All three pairs decided: for each decided i<j, the k>j decided with both.
  let decided = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (!((und[i * W + (j >>> 5)] >>> (j & 31)) & 1)) continue;
      const jw = j >>> 5, keep = j & 31;
      for (let v = jw; v < W; v++) {
        let x = und[i * W + v] & und[j * W + v];
        if (v === jw) x &= keep === 31 ? 0 : (-1 << (keep + 1));
        if (x !== 0) decided += popcount32(x);
      }
    }
    if ((i & 15) === 0) onProgress?.((i / n) * 0.4);
  }
  const cyclic = countCycles(n, W, out, inb, (i) => { if ((i & 15) === 0) onProgress?.(0.4 + (i / n) * 0.4); });
  const triples = (n * (n - 1) * (n - 2)) / 6;

  // Strongest cycles: any cycle at strength >= t uses only edges >= t, so a graph of
  // the strongest edges holding >= topN cycles holds the true top topN.
  const top: Triangle[] = [];
  if (cyclic > 0 && topN > 0) {
    const sorted = strengths.subarray(0, E).sort(); // ascending
    let take = Math.min(E, Math.max(4096, topN * 8));
    let floor = 0, a: ReturnType<typeof edgeBits>;
    for (;;) {
      floor = take >= E ? 0 : sorted[E - take];
      a = edgeBits(n, W);
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        if (!isDecided(m, i, j, tau, confMin)) continue;
        const v = s[i * n + j];
        if (v === 0 || Math.abs(v) < floor) continue;
        if (v > 0) { setBit(a.out, W, i, j); setBit(a.inb, W, j, i); }
        else { setBit(a.out, W, j, i); setBit(a.inb, W, i, j); }
      }
      if (take >= E || countCycles(n, W, a.out, a.inb) >= topN) break;
      take = Math.min(E, take * 2);
    }
    for (let i = 0; i < n; i++) {
      const iw = i >>> 5, keep = i & 31;
      for (let w = iw; w < W; w++) {
        let bits = a.out[i * W + w];
        if (w === iw) bits &= keep === 31 ? 0 : (-1 << (keep + 1));
        while (bits !== 0) {
          const j = w * 32 + (31 - Math.clz32(bits & -bits));
          bits &= bits - 1;
          for (let v = iw; v < W; v++) {
            let x = a.out[j * W + v] & a.inb[i * W + v];
            if (v === iw) x &= keep === 31 ? 0 : (-1 << (keep + 1));
            while (x !== 0) {
              const k = v * 32 + (31 - Math.clz32(x & -x));
              x &= x - 1;
              const sab = s[i * n + j], sbc = s[j * n + k], sca = s[k * n + i];
              top.push({ a: i, b: j, c: k, sab, sbc, sca, strength: Math.min(Math.abs(sab), Math.abs(sbc), Math.abs(sca)) });
            }
          }
        }
      }
      // A dense top set can run long: trim as it grows.
      if (top.length > topN * 64) { top.sort((p, q) => q.strength - p.strength); top.length = topN; }
    }
    top.sort((p, q) => q.strength - p.strength);
    top.length = Math.min(top.length, topN);
  }
  onProgress?.(1);
  return { triples, decided, cyclic, consistency: decided ? 1 - cyclic / decided : 1, top };
}

export interface GroupStat { label: string; size: number; pairs: number; consistency: number; cyclic: number; decided: number }

/** Everything the page reads off a result except the census (it comes after). */
export interface DerivedCore {
  scores: number[];
  order: number[];
  stats: NameStats[];
  conflicts: Conflict[];
  calls: Conflict[];
  rank: number[];
  groupRank: number[];
  groupOfIdx: string[];
  groupInfo: GroupStat[] | null;
  neutralPairs: number;
  decidedPairs: number;
  pct: number[] | null;
  pooledOrder: number[];
  pooledRank: number[];
}

/** `census` runs per group, so a small result and a worker each pass their own. */
export function deriveResult(
  matrix: VerdictMatrix, groups: PairGroup[] | undefined, legs: string[], aggregation: Aggregation, tau: number, confMin: number,
  census: (m: VerdictMatrix) => TriangleCensus,
): DerivedCore {
  const n = matrix.n;
  // Within-group run: aggregate per group (Copeland's n−1 and the Bradley–Terry
  // fit are per tournament); the display order is groups in label order with
  // names ranked inside each. Cross-group cells carry conf 0 so the census,
  // conflicts and calls below only ever see intra-group pairs.
  const grouped = groups ? aggregateGrouped(matrix, groups, legs, aggregation, tau, confMin) : null;
  const scores = grouped ? grouped.scores : aggregate(matrix, aggregation, tau, confMin);
  const order = grouped ? grouped.order : orderByScore(scores, legs);
  const stats = nameStats(matrix, order, tau, confMin, scores);
  const conflicts = orderConflicts(matrix, order, tau, confMin, 500);
  const calls = strongestCalls(matrix, tau, confMin, 400);
  const rank = new Array<number>(n); order.forEach((idx, r) => { rank[idx] = r + 1; });
  /** Rank shown in the table: within the name's group in within mode, else the global rank. */
  const groupRank = grouped ? grouped.groupRank : rank;
  const groupOfIdx = new Array<string>(n).fill("");
  const groupInfo = groups?.map((g) => {
    g.idx.forEach((i) => { groupOfIdx[i] = g.label; });
    const c = census(subMatrix(matrix, g.idx));
    return { label: g.label, size: g.idx.length, pairs: pairCount(g.idx.length), consistency: c.consistency, cyclic: c.cyclic, decided: c.decided };
  }) ?? null;
  let neutralPairs = 0, decidedPairs = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (groupOfIdx[i] !== groupOfIdx[j]) continue; // not a scored pair
    if (matrix.conf[i * n + j] >= confMin && Math.abs(matrix.s[i * n + j]) >= tau) decidedPairs++; else neutralPairs++;
  }
  return {
    scores, order, stats, conflicts, calls, rank, groupRank, groupOfIdx, groupInfo, neutralPairs, decidedPairs,
    pct: grouped ? grouped.pct : null, pooledOrder: grouped ? grouped.pooledOrder : order, pooledRank: grouped ? grouped.pooledRank : rank,
  };
}

/** Cross-group cells carry conf = 0; the confidence floor must stay above it so
 *  they can never count as decided ties. */
export const WITHIN_CONF_MIN = 0.01;

export interface PairGroup { label: string; /** Ascending indices into the leg list. */ idx: number[] }

/** The sub-matrix on a set of indices (row/col order = idx order). */
export function subMatrix(m: VerdictMatrix, idx: number[]): VerdictMatrix {
  const k = idx.length; const s = new Float32Array(k * k), conf = new Float32Array(k * k);
  for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) { s[a * k + b] = m.s[idx[a] * m.n + idx[b]]; conf[a * k + b] = m.conf[idx[a] * m.n + idx[b]]; }
  return { n: k, s, conf };
}

export interface GroupedAggregate {
  /** Per-name score from its own group's tournament (0 for names in no group). */
  scores: number[];
  /** Display order: groups in label order, names ranked within each. */
  order: number[];
  groupOrders: number[][];
  /** 1-based rank within the name's group (0 = in no group). */
  groupRank: number[];
  /** Within-group percentile, 0 = top of its group … 1 = bottom ((rank−1)/(n_g−1)); 1 for names in no group. */
  pct: number[];
  /** Pooled individual ranking across groups: by pct, then score (desc), then label. */
  pooledOrder: number[];
  /** 1-based pooled rank (0 = in no group). */
  pooledRank: number[];
}

/** aggregate() per group on the stitched matrix, plus the POOLED individual
 *  ranking: every name placed by its percentile inside its own group (a name
 *  that wins its group outranks one that loses its own, whatever the groups'
 *  drift), ties broken by score then label. The pooled order preserves each
 *  group's own order, so intra-group pins never contradict it. */
export function aggregateGrouped(m: VerdictMatrix, groups: PairGroup[], labels: string[], method: Aggregation, tau: number, confMin: number): GroupedAggregate {
  const scores = new Array<number>(m.n).fill(0), groupRank = new Array<number>(m.n).fill(0), pct = new Array<number>(m.n).fill(1), pooledRank = new Array<number>(m.n).fill(0);
  const order: number[] = []; const groupOrders: number[][] = [];
  for (const g of groups) {
    const sm = subMatrix(m, g.idx);
    const sc = aggregate(sm, method, tau, Math.max(confMin, WITHIN_CONF_MIN));
    const local = orderByScore(sc, g.idx.map((i) => labels[i]));
    const glob = local.map((k) => g.idx[k]);
    const den = Math.max(1, g.idx.length - 1);
    local.forEach((k, r) => { scores[g.idx[k]] = sc[k]; groupRank[g.idx[k]] = r + 1; pct[g.idx[k]] = r / den; });
    groupOrders.push(glob); order.push(...glob);
  }
  const pooledOrder = order.slice().sort((a, b) => (pct[a] - pct[b]) || (scores[b] - scores[a]) || labels[a].localeCompare(labels[b]));
  pooledOrder.forEach((i, r) => { pooledRank[i] = r + 1; });
  return { scores, order, groupOrders, groupRank, pct, pooledOrder, pooledRank };
}

/** Month-end bar indices of a date axis (last bar of each YYYY-MM). */
export function monthEndIndices(dates: string[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < dates.length; i++) if (i === dates.length - 1 || dates[i].slice(0, 7) !== dates[i + 1].slice(0, 7)) out.push(i);
  return out;
}

export function rankArray(v: number[]): number[] {
  const idx = v.map((_, i) => i).sort((a, b) => v[a] - v[b]);
  const r = new Array<number>(v.length);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && v[idx[j + 1]] === v[idx[i]]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k]] = avg;
    i = j + 1;
  }
  return r;
}

/** Spearman rank correlation; null with < 3 points or zero variance. */
export function spearman(a: number[], b: number[]): number | null {
  const n = a.length;
  if (n < 3 || b.length !== n) return null;
  const ra = rankArray(a), rb = rankArray(b);
  const ma = mean(ra), mb = mean(rb);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { const x = ra[i] - ma, y = rb[i] - mb; num += x * y; da += x * x; db += y * y; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : null;
}

/** t-stat of the mean with a Newey–West (Bartlett) long-run variance; lag 0 = the plain t. */
export function neweyWestT(x: number[], lag: number): number | null {
  const n = x.length;
  if (n < 3) return null;
  const m = mean(x);
  let lrv = 0;
  for (let t = 0; t < n; t++) lrv += (x[t] - m) ** 2;
  for (let l = 1; l <= Math.min(lag, n - 1); l++) {
    let g = 0; for (let t = l; t < n; t++) g += (x[t] - m) * (x[t - l] - m);
    lrv += 2 * (1 - l / (lag + 1)) * g;
  }
  // lrv is n·(long-run variance); divide by n−1 so lag 0 equals the sample-σ t.
  const v = lrv / (n - 1);
  return v > 0 ? m / Math.sqrt(v / n) : null;
}
