// Pair Setups — one run: features → walk-forward model per horizon → today's pair calls,
// 1..N stock ranking (Pair Rank's own aggregate / nameStats) and out-of-sample validation.
// docs/pair-setups-plan.md. Pure (no DOM / fetch): runs in workers/pairSetups.worker.ts,
// inline as a fallback, and under tsx (scripts/test-pair-setups.ts).
//
// No look-ahead:
//  · a feature at bar t uses data up to t (weekly states / MAs: the last COMPLETED week);
//  · the target is the pair's log spread from the NEXT bar's close: ln(A[t+1+h]/A[t+1]) − ln(B[…]);
//  · the model used at date t is fit only on month-ends d whose forward window had closed:
//    d + 1 + h ≤ t (purged — no overlap at 2–3 month horizons).
import {
  buildWeekAxis, prepareLeg, pairState, pairFeatures, marketHarsiQuintile, ridge, monthEnds,
  FEATURES, K, SETUPS_DEFAULTS, type LegBars, type LegPrep, type PairState, type SetupsCfg,
} from "./pairSetups";
import { aggregate, orderByScore, nameStats, type Aggregation, type NameStats, type VerdictMatrix } from "./pairRank";

/** One name's bars as served by /api/yahoo-prices(/bars) (lib/yahooBars BarRow). */
export interface SetupsBarRow { dates: string[]; opens?: number[]; highs?: number[]; lows?: number[]; closes?: number[]; adjCloses?: number[] }

export interface SetupsRunInput {
  legs: string[];
  bars: Record<string, SetupsBarRow>;
  /** Market proxy (VNQ) for the market-HARSI features; null = those features stay 0. */
  market?: SetupsBarRow | null;
  cfg?: SetupsCfg;
  horizons?: number[];
  /** A pair call needs |z| ≥ zMin (z = predicted edge ÷ its standard error). */
  zMin?: number;
  aggregation?: Aggregation;
  /** Month-ends of training required before the model is used (validation + today). */
  minTrainDates?: number;
  /** Score "as of" this date (YYYY-MM-DD): bars after it are never used for targets, the
   *  model or today's calls. Features are still computed on the full data, so a run with
   *  asOf must equal a run on data cut at that date — the look-ahead test. */
  asOf?: string;
}

export interface PairCall {
  /** Leg indices, i < j; edge/z are signed toward leg i (positive = long i / short j). */
  i: number; j: number;
  edgeBp: number;
  z: number;
  /** The 3 largest feature contributions (feature index, bp toward i). */
  top: Array<[number, number]>;
}

export interface ValStat { mean: number | null; t: number | null; pctPos: number | null; dates: number }
/** Track-record split (docs/pair-setups-v2-results.md): the study's effects held 2012–2020
 *  and flipped after the 2021–22 rate shock, so validation and weights are shown both sides. */
export const SETUPS_SPLIT_DATE = "2021-01-01";
export interface PeriodVal { topMinusBottom: ValStat; rankIC: ValStat; callSpread: ValStat; callHit: ValStat }
export interface HorizonResult {
  h: number;
  model: {
    w: number[]; mean: number[]; t: number[]; nDates: number;
    /** Per-criterion monthly coefficient (log spread per unit) and NW t, before / from SETUPS_SPLIT_DATE. */
    pre: { mean: number[]; t: number[]; nDates: number };
    post: { mean: number[]; t: number[]; nDates: number };
  } | null;
  calls: PairCall[];
  /** Per-leg score (mean of tanh(z/2) over its pairs), order (best first), stats. */
  score: number[];
  order: number[];
  stats: NameStats[];
  /** Mean predicted edge (bp) of each leg against all others. */
  avgEdgeBp: number[];
  validation: {
    /** Stock ranking: top-quintile minus bottom-quintile forward return, bp per horizon. */
    topMinusBottom: ValStat;
    /** Spearman IC between leg score and forward return. */
    rankIC: ValStat;
    /** Pair IC: Pearson of predicted edge vs realized spread. */
    pairIC: ValStat;
    /** Pair calls (|z| ≥ zMin): realized spread in the call's direction (bp) and hit rate. */
    callSpread: ValStat;
    /** Hit rate minus 50 %, in percentage points (t vs a coin flip; pctPos = dates above 50 %). */
    callHit: ValStat;
    callsPerDate: number;
    /** Before / from SETUPS_SPLIT_DATE. */
    early: PeriodVal;
    late: PeriodVal;
    firstDate: string | null;
    lastDate: string | null;
  };
}

export interface SetupsRunResult {
  asOf: string;
  legs: string[];
  /** Legs dropped for lack of bars. */
  dropped: string[];
  cfg: SetupsCfg;
  zMin: number;
  /** Each leg's % distance from the daily MA at asOf (NaN = no MA / no bar) — the side of a pair call. */
  legDist: number[];
  /** Own-history percentile (0..1) of that distance at asOf (NaN until the burn-in is met). */
  legPct: number[];
  features: Array<{ id: string; label: string }>;
  horizons: HorizonResult[];
  marketUsed: boolean;
  ms: number;
}

/** Engine version stamped on every Setups monthly-log entry (lib/setupsLog). Bump it whenever a
 *  change to this file or lib/pairSetups could change a run's calls or ranking, so the forward
 *  record shows which entries came from which engine. */
export const SETUPS_ENGINE_VERSION = "v1 · 2026-11-19";

const MIN_PAIRS_PER_DATE = 30;

/** Dividend-adjusted LegBars on `axis` (o/h/l scaled by adjClose / close). */
function toLegBars(row: SetupsBarRow | undefined, idxOf: Map<string, number>, N: number): LegBars {
  const o = new Float64Array(N).fill(NaN), h = new Float64Array(N).fill(NaN), l = new Float64Array(N).fill(NaN), c = new Float64Array(N).fill(NaN);
  if (!row?.dates) return { o, h, l, c };
  const cl = row.closes ?? [], adj = row.adjCloses ?? cl;
  for (let k = 0; k < row.dates.length; k++) {
    const i = idxOf.get(row.dates[k]);
    if (i == null) continue;
    const raw = cl[k], a = adj[k];
    if (!(raw > 0) || !(a > 0)) continue;
    const f = a / raw;
    c[i] = a;
    h[i] = (row.highs?.[k] ?? 0) > 0 ? row.highs![k] * f : a;
    l[i] = (row.lows?.[k] ?? 0) > 0 ? row.lows![k] * f : a;
    o[i] = (row.opens?.[k] ?? 0) > 0 ? row.opens![k] * f : a;
  }
  return { o, h, l, c };
}

/** Mean ÷ Newey-West standard error (Bartlett weights, `lag` lags); null below 6 observations. */
export function nwT(x: number[], lag: number): number | null {
  const n = x.length;
  if (n < 6) return null;
  const m = x.reduce((a, b) => a + b, 0) / n;
  const d = x.map((v) => v - m);
  const g = (k: number) => { let s = 0; for (let i = k; i < n; i++) s += d[i] * d[i - k]; return s / n; };
  let v = g(0);
  for (let k = 1; k <= lag; k++) v += 2 * (1 - k / (lag + 1)) * g(k);
  return v > 0 ? m / Math.sqrt(v / n) : null;
}
const stat = (x: number[], lag: number, scale = 1): ValStat => x.length
  ? { mean: (x.reduce((a, b) => a + b, 0) / x.length) * scale, t: nwT(x, lag), pctPos: (x.filter((v) => v > 0).length / x.length) * 100, dates: x.length }
  : { mean: null, t: null, pctPos: null, dates: 0 };
function ranks(x: number[]): number[] {
  const o = x.map((v, i) => [v, i] as [number, number]).sort((a, b) => a[0] - b[0]);
  const r = new Array(x.length);
  for (let i = 0; i < o.length;) { let j = i; while (j + 1 < o.length && o[j + 1][0] === o[i][0]) j++; for (let k = i; k <= j; k++) r[o[k][1]] = (i + j) / 2; i = j + 1; }
  return r;
}
function corr(a: number[], b: number[]): number | null {
  const n = a.length;
  if (n < 5) return null;
  const ma = a.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
}

export function runPairSetups(input: SetupsRunInput, onProgress?: (phase: string, frac: number) => void): SetupsRunResult {
  const t0 = Date.now();
  const cfg = input.cfg ?? SETUPS_DEFAULTS;
  const horizons = input.horizons ?? [21, 42, 63];
  const zMin = input.zMin ?? 1;
  const aggregation = input.aggregation ?? "mean";
  const minTrain = input.minTrainDates ?? 24;

  // ── axis + legs ──
  const legsAll = input.legs.filter((l) => (input.bars[l]?.dates?.length ?? 0) > cfg.pctBurnIn + 60);
  const dropped = input.legs.filter((l) => !legsAll.includes(l));
  const axisSet = new Set<string>();
  for (const l of legsAll) for (const d of input.bars[l].dates) axisSet.add(d);
  const axis = [...axisSet].sort();
  const N = axis.length, idxOf = new Map(axis.map((d, i) => [d, i]));
  const legs = legsAll;
  const n = legs.length;
  const bars = legs.map((l) => toLegBars(input.bars[l], idxOf, N));
  const weeks = buildWeekAxis(axis);
  onProgress?.("legs", 0);
  const prep: LegPrep[] = bars.map((b, k) => { const p = prepareLeg(axis, b, weeks, cfg); if (k % 10 === 0) onProgress?.("legs", k / n); return p; });
  const mktQ = input.market?.dates?.length ? marketHarsiQuintile(toLegBars(input.market, idxOf, N), cfg) : null;

  // ── sample bars: month-ends + the last bar (today) ──
  let T = N - 1;
  if (input.asOf) { while (T > 0 && axis[T] > input.asOf) T--; }
  const me = monthEnds(axis.slice(0, T + 1));
  const samples = me[me.length - 1] === T ? me : [...me, T];
  const sPos = new Map(samples.map((t, s) => [t, s]));

  // ── pair states, kept only at the sample bars ──
  const P = (n * (n - 1)) / 2;
  const pairIdx = (a: number, b: number) => a * n - (a * (a + 1)) / 2 + (b - a - 1);
  const states: PairState[] = new Array(P);
  let done = 0;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
    const full = pairState(axis, bars[a], bars[b], prep[a], prep[b], weeks, cfg);
    const pick = (arr: Int8Array) => { const o = new Int8Array(samples.length); samples.forEach((t, s) => { o[s] = arr[t]; }); return o; };
    states[pairIdx(a, b)] = { dAB: pick(full.dAB), dBA: pick(full.dBA), wAB: pick(full.wAB), wBA: pick(full.wBA) };
    if (++done % 200 === 0) onProgress?.("pairs", done / P);
  }

  // ── forward log returns from the next close ──
  const lc = bars.map((b) => Float64Array.from(b.c, (v) => (v > 0 ? Math.log(v) : NaN)));
  const fwd = (k: number, t: number, h: number) => (t + 1 + h <= T ? lc[k][t + 1 + h] - lc[k][t + 1] : NaN);

  // ── pass 1: per month-end, per horizon, the cross-sectional ridge coefficients ──
  const f = new Float64Array(K);
  const coef: Array<Array<{ t: number; b: Float64Array }>> = horizons.map(() => []);
  for (let mi = 0; mi < me.length; mi++) {
    const t = me[mi], si = sPos.get(t)!;
    const acc = horizons.map(() => ({ xtx: new Float64Array(K * K), xty: new Float64Array(K), n: 0 }));
    for (let a = 0; a < n; a++) {
      if (!(bars[a].c[t] > 0)) continue;
      for (let b = a + 1; b < n; b++) {
        if (!(bars[b].c[t] > 0)) continue;
        const nz = pairFeatures(prep[a], prep[b], states[pairIdx(a, b)], true, t, mktQ, cfg, f, si);
        if (!nz) continue;
        horizons.forEach((h, hi) => {
          const y = fwd(a, t, h) - fwd(b, t, h);
          if (!Number.isFinite(y)) return;
          const A = acc[hi];
          for (let i = 0; i < K; i++) { if (f[i] === 0) continue; A.xty[i] += f[i] * y; for (let j = 0; j < K; j++) A.xtx[i * K + j] += f[i] * f[j]; }
          A.n++;
        });
      }
    }
    acc.forEach((A, hi) => {
      if (A.n < MIN_PAIRS_PER_DATE) return;
      for (let i = 0; i < K * K; i++) A.xtx[i] /= A.n;
      for (let i = 0; i < K; i++) A.xty[i] /= A.n;
      coef[hi].push({ t, b: ridge(A.xtx, A.xty, 0.05) });
    });
    if (mi % 10 === 0) onProgress?.("fit", mi / me.length);
  }

  /** Shrunk Fama-MacBeth model from the coefficients of dates d with d + 1 + h ≤ asOf. */
  const modelAt = (hi: number, asOf: number) => {
    const h = horizons[hi];
    const use = coef[hi].filter((c) => c.t + 1 + h <= asOf);
    if (use.length < minTrain) return null;
    const lag = Math.max(1, Math.ceil(h / 21));
    const w = new Float64Array(K), mean = new Float64Array(K), tt = new Float64Array(K), se = new Float64Array(K);
    for (let k = 0; k < K; k++) {
      const xs = use.map((c) => c.b[k]);
      mean[k] = xs.reduce((a, b) => a + b, 0) / xs.length;
      tt[k] = nwT(xs, lag) ?? 0;
      se[k] = tt[k] !== 0 ? Math.abs(mean[k] / tt[k]) : Math.abs(mean[k]) + 1e-6;
      const t2 = tt[k] * tt[k];
      w[k] = mean[k] * (t2 / (t2 + 1));
    }
    // the same coefficients split at SETUPS_SPLIT_DATE (display only — the model uses them all)
    const part = (sel: typeof use) => {
      const pm: number[] = [], pt: number[] = [];
      for (let k = 0; k < K; k++) { const xs = sel.map((c) => c.b[k]); pm.push(xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0); pt.push(nwT(xs, lag) ?? 0); }
      return { mean: pm, t: pt, nDates: sel.length };
    };
    const pre = part(use.filter((c) => axis[c.t] < SETUPS_SPLIT_DATE)), post = part(use.filter((c) => axis[c.t] >= SETUPS_SPLIT_DATE));
    return { w, mean, t: tt, se, nDates: use.length, pre, post };
  };
  /** Predicted edge and z for the pair (a < b) at bar t. */
  const scorePair = (m: NonNullable<ReturnType<typeof modelAt>>, a: number, b: number, t: number, contrib?: Float64Array) => {
    const nz = pairFeatures(prep[a], prep[b], states[pairIdx(a, b)], true, t, mktQ, cfg, f, sPos.get(t)!);
    if (!nz) return null;
    let e = 0, v = 0;
    for (let k = 0; k < K; k++) { const c = m.w[k] * f[k]; e += c; if (contrib) contrib[k] = c; v += (f[k] * m.se[k]) ** 2; }
    return { e, z: v > 0 ? e / Math.sqrt(v) : 0 };
  };

  // ── pass 2: out-of-sample validation at each month-end ──
  const halfAt = axis.findIndex((d) => d >= SETUPS_SPLIT_DATE);
  const half = halfAt < 0 ? axis.length : halfAt;
  const horizonsOut: HorizonResult[] = horizons.map((h, hi) => {
    const tmb: number[] = [], ric: number[] = [], pic: number[] = [], cs: number[] = [], ch: number[] = [];
    const tmbE: number[] = [], tmbL: number[] = [], csE: number[] = [], csL: number[] = [];
    const ricE: number[] = [], ricL: number[] = [], chE: number[] = [], chL: number[] = [];
    let callsTot = 0, firstDate: string | null = null, lastDate: string | null = null;
    for (const t of me) {
      if (t + 1 + h > T) break;
      const m = modelAt(hi, t);
      if (!m) continue;
      const score = new Float64Array(n), cnt = new Int32Array(n);
      const eds: number[] = [], ys: number[] = [];
      let sC = 0, hC = 0, nC = 0;
      for (let a = 0; a < n; a++) {
        if (!(bars[a].c[t] > 0)) continue;
        for (let b = a + 1; b < n; b++) {
          if (!(bars[b].c[t] > 0)) continue;
          const r = scorePair(m, a, b, t);
          if (!r) continue;
          const sv = Math.tanh(r.z / 2);
          score[a] += sv; score[b] -= sv; cnt[a]++; cnt[b]++;
          const y = fwd(a, t, h) - fwd(b, t, h);
          if (!Number.isFinite(y)) continue;
          eds.push(r.e); ys.push(y);
          if (Math.abs(r.z) >= zMin) { const sy = r.z > 0 ? y : -y; sC += sy; nC++; if (sy > 0) hC++; }
        }
      }
      // stock ranking vs forward returns (demeaned)
      const live: number[] = [], sc: number[] = [], rr: number[] = [];
      for (let k = 0; k < n; k++) { const r = fwd(k, t, h); if (cnt[k] > 0 && Number.isFinite(r)) { live.push(k); sc.push(score[k] / cnt[k]); rr.push(r); } }
      if (live.length < 10) continue;
      const mr = rr.reduce((s, v) => s + v, 0) / rr.length;
      const ord = live.map((_, i) => i).sort((x, y) => sc[y] - sc[x]);
      const q = Math.max(1, Math.floor(live.length / 5));
      const top = ord.slice(0, q).reduce((s, i) => s + rr[i] - mr, 0) / q, bot = ord.slice(-q).reduce((s, i) => s + rr[i] - mr, 0) / q;
      tmb.push(top - bot); (t < half ? tmbE : tmbL).push(top - bot);
      const ic = corr(ranks(sc), ranks(rr)); if (ic != null) { ric.push(ic); (t < half ? ricE : ricL).push(ic); }
      const pc = corr(eds, ys); if (pc != null) pic.push(pc);
      if (nC) { cs.push(sC / nC); ch.push(hC / nC); callsTot += nC; (t < half ? csE : csL).push(sC / nC); (t < half ? chE : chL).push(hC / nC - 0.5); }
      firstDate ??= axis[t]; lastDate = axis[t];
    }
    const lag = Math.max(1, Math.ceil(h / 21));
    const validation = {
      topMinusBottom: stat(tmb, lag, 1e4), rankIC: stat(ric, lag), pairIC: stat(pic, lag),
      // hit rate measured against a 50 % coin flip: mean = percentage points above 50 %
      callSpread: stat(cs, lag, 1e4), callHit: stat(ch.map((v) => v - 0.5), lag, 100),
      callsPerDate: cs.length ? Math.round(callsTot / cs.length) : 0,
      early: { topMinusBottom: stat(tmbE, lag, 1e4), rankIC: stat(ricE, lag), callSpread: stat(csE, lag, 1e4), callHit: stat(chE, lag, 100) },
      late: { topMinusBottom: stat(tmbL, lag, 1e4), rankIC: stat(ricL, lag), callSpread: stat(csL, lag, 1e4), callHit: stat(chL, lag, 100) },
      firstDate, lastDate,
    };
    onProgress?.("validate", (hi + 1) / horizons.length);

    // ── today ──
    const m = modelAt(hi, T); // every month-end whose forward window has closed by today: d + 1 + h ≤ T
    const calls: PairCall[] = [];
    const vm: VerdictMatrix = { n, s: new Float32Array(n * n), conf: new Float32Array(n * n) };
    const edgeSum = new Float64Array(n), edgeCnt = new Int32Array(n);
    const contrib = new Float64Array(K);
    if (m) {
      for (let a = 0; a < n; a++) {
        if (!(bars[a].c[T] > 0)) continue;
        for (let b = a + 1; b < n; b++) {
          if (!(bars[b].c[T] > 0)) continue;
          const r = scorePair(m, a, b, T, contrib);
          if (!r) continue;
          const sv = Math.tanh(r.z / 2);
          vm.s[a * n + b] = sv; vm.s[b * n + a] = -sv; vm.conf[a * n + b] = 1; vm.conf[b * n + a] = 1;
          edgeSum[a] += r.e; edgeSum[b] -= r.e; edgeCnt[a]++; edgeCnt[b]++;
          const top = Array.from(contrib, (c, k) => [k, c] as [number, number]).filter((x) => x[1] !== 0).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).slice(0, 3).map(([k, c]) => [k, Math.round(c * 1e5) / 10] as [number, number]);
          calls.push({ i: a, j: b, edgeBp: Math.round(r.e * 1e5) / 10, z: Math.round(r.z * 100) / 100, top });
        }
      }
    }
    const tau = Math.tanh(zMin / 2);
    const score = aggregate(vm, aggregation, tau, 0.5);
    const order = orderByScore(score, legs);
    const stats = nameStats(vm, order, tau, 0.5, score);
    return {
      h,
      model: m ? { w: Array.from(m.w), mean: Array.from(m.mean), t: Array.from(m.t), nDates: m.nDates, pre: m.pre, post: m.post } : null,
      calls, score, order, stats,
      avgEdgeBp: Array.from(edgeSum, (s, k) => (edgeCnt[k] ? Math.round((s / edgeCnt[k]) * 1e5) / 10 : 0)),
      validation,
    };
  });

  return {
    asOf: axis[T], legs, dropped, cfg, zMin,
    legDist: prep.map((p) => p.distD[T]), legPct: prep.map((p) => p.pctD[T]),
    features: FEATURES.map((x) => ({ id: x.id, label: x.label })),
    horizons: horizonsOut, marketUsed: !!mktQ, ms: Date.now() - t0,
  };
}
