// Adaptive / regime models for chart indicators:
//  - Kalman local-linear-trend filter (adaptive trend + slope, no fixed lookback)
//  - CUSUM change-point detection (mean AND volatility breaks in the returns)
//  - Gaussian hidden Markov model regimes (EM-fitted, 2–3 states)
//
// All operate on closes only (log returns), so they work on ratio/derived
// panes as well as real price series. Pure functions — no chart deps.

export interface TimePoint { time: string; value: number }

// ─────────────────────────────────────────────────────────────────────────
// Kalman local linear trend
// ─────────────────────────────────────────────────────────────────────────
//
// State [level, slope] on ln(price):  level' = level + slope.
// Process noise is tied to the observation noise R (variance of daily log
// returns) through an EFFECTIVE WINDOW W:  q_level = R/W², q_slope = R/W⁴ —
// the classic smoothing-bandwidth parameterization, so W behaves like an
// adaptive moving-average length (small W = fast, large W = smooth) and the
// filter is scale-invariant across assets.
//
// R is the sample variance of the log returns up to each bar (2026-12-21,
// indicator-gaps-plan.md step 6): it was the variance of every return in the
// series, so each bar's line depended on later bars. At the last bar the two
// are the same returns. The filter starts on the 10th close, the fewest it
// ever read. The alert engine's kalman_trend* (stockalert/indicator/
// kalman_trend.go) give these numbers.

export interface KalmanTrendResult {
  trend: TimePoint[];
  upper: TimePoint[];
  lower: TimePoint[];
  /** Smoothed slope, in % per bar (annualizing is the caller's business). */
  slopePct: TimePoint[];
}

/** The close the filter starts on (the 10th): fewer returns make no variance worth the name. */
export const KALMAN_FIRST = 10;

export function computeKalmanTrend(
  closes: TimePoint[],
  windowBars: number,
  bandMult: number,
): KalmanTrendResult {
  const pts = closes.filter((p) => Number.isFinite(p.value) && p.value > 0);
  const n = pts.length;
  const out: KalmanTrendResult = { trend: [], upper: [], lower: [], slopePct: [] };
  if (n < KALMAN_FIRST) return out;

  const y = pts.map((p) => Math.log(p.value));
  // The returns' sample variance as known at each close (Welford's running mean and sum of squares).
  const Rs = new Float64Array(n);
  let cnt = 0, mean = 0, m2 = 0;
  for (let i = 1; i < n; i++) {
    const d = y[i] - y[i - 1];
    cnt++;
    const dm = d - mean;
    mean += dm / cnt;
    m2 += dm * (d - mean);
    Rs[i] = Math.max(m2 / Math.max(1, cnt - 1), 1e-12);
  }

  const W = Math.max(2, windowBars);
  const t0 = KALMAN_FIRST - 1;
  let R = Rs[t0];
  let l = y[t0];
  let s = 0;
  let P00 = R * 10, P01 = 0, P11 = R;

  for (let t = t0; t < n; t++) {
    if (t > t0) {
      R = Rs[t];
      const ql = R / (W * W);
      const qs = R / (W * W * W * W);
      // Predict
      const lp = l + s;
      const P00p = P00 + 2 * P01 + P11 + ql;
      const P01p = P01 + P11;
      const P11p = P11 + qs;
      // Update
      const S = P00p + R;
      const K0 = P00p / S;
      const K1 = P01p / S;
      const innov = y[t] - lp;
      l = lp + K0 * innov;
      s = s + K1 * innov;
      P00 = (1 - K0) * P00p;
      P01 = (1 - K0) * P01p;
      P11 = P11p - K1 * P01p;
    }
    const sd = Math.sqrt(Math.max(P00 + R, 0));
    out.trend.push({ time: pts[t].time, value: Math.exp(l) });
    out.upper.push({ time: pts[t].time, value: Math.exp(l + bandMult * sd) });
    out.lower.push({ time: pts[t].time, value: Math.exp(l - bandMult * sd) });
    out.slopePct.push({ time: pts[t].time, value: s * 100 });
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────────
// Kalman time-varying hedge ratio
// ─────────────────────────────────────────────────────────────────────────
//
// Random-walk regression y_t = α_t + β_t·x_t + ε: state [α, β] evolves as a
// random walk with process noise δ·R (δ small keeps β smooth), observation
// noise R estimated from an EWMA of squared innovations. The classic dynamic
// pair-hedge: the spread residual y − (α + βx) replaces the fixed-β spread,
// so a drifting relationship doesn't masquerade as a trading signal.

export interface KalmanHedgeResult {
  alpha: number[];
  beta: number[];
  /** y − (α + β·x) — the dynamically hedged spread. */
  residual: number[];
}

export function computeKalmanHedge(y: number[], x: number[], delta = 1e-4): KalmanHedgeResult {
  const n = Math.min(y.length, x.length);
  const alpha = new Array<number>(n).fill(NaN);
  const beta = new Array<number>(n).fill(NaN);
  const residual = new Array<number>(n).fill(NaN);
  if (n < 10) return { alpha, beta, residual };

  // Init from a small OLS on the first 10 points.
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  const m0 = Math.min(10, n);
  for (let i = 0; i < m0; i++) { sx += x[i]; sy += y[i]; sxx += x[i] * x[i]; sxy += x[i] * y[i]; }
  const den0 = m0 * sxx - sx * sx;
  let b = den0 !== 0 ? (m0 * sxy - sx * sy) / den0 : 1;
  let a = (sy - b * sx) / m0;

  let R = 1e-6; // observation noise (EWMA of squared innovations)
  const lam = 0.99;
  // State covariance
  let P00 = 1, P01 = 0, P11 = 1;

  for (let t = 0; t < n; t++) {
    // Predict: random walk + process noise proportional to R.
    const q = delta * Math.max(R, 1e-10) / (1 - delta);
    P00 += q; P11 += q;
    // Innovation
    const yhat = a + b * x[t];
    const e = y[t] - yhat;
    // Innovation variance: H P Hᵀ + R with H = [1, x]
    const S = P00 + 2 * x[t] * P01 + x[t] * x[t] * P11 + Math.max(R, 1e-10);
    const K0 = (P00 + x[t] * P01) / S;
    const K1 = (P01 + x[t] * P11) / S;
    a += K0 * e;
    b += K1 * e;
    const P00n = (1 - K0) * P00 - K0 * x[t] * P01;
    const P01n = (1 - K0) * P01 - K0 * x[t] * P11;
    const P11n = -K1 * P01 + (1 - K1 * x[t]) * P11;
    P00 = P00n; P01 = P01n; P11 = P11n;
    R = lam * R + (1 - lam) * e * e;
    alpha[t] = a;
    beta[t] = b;
    residual[t] = y[t] - (a + b * x[t]);
  }
  return { alpha, beta, residual };
}

// ─────────────────────────────────────────────────────────────────────────
// CUSUM change-points
// ─────────────────────────────────────────────────────────────────────────
//
// Two-sided Page CUSUM on standardized log returns against a LAGGED EWMA
// baseline (halflife `baselineHl` bars): mean shifts via z, volatility shifts
// via (z²−1)/√2. Alarm at S > h with drift k; alarms reset the statistics and
// start a short refractory window so one break doesn't spray markers. Each bar
// is judged on the bars up to it: the alert engine's cusum_mean / cusum_vol
// (stockalert/indicator/cusum.go) are these alarms, number for number.

export type ChangePointKind = "meanUp" | "meanDown" | "volUp" | "volDown";
export interface ChangePoint { time: string; kind: ChangePointKind }

export function computeCusumChangePoints(
  closes: TimePoint[],
  k: number,
  h: number,
  baselineHl: number,
): ChangePoint[] {
  const pts = closes.filter((p) => Number.isFinite(p.value) && p.value > 0);
  const n = pts.length;
  const cps: ChangePoint[] = [];
  // No gate on the series' length: one (under 40 points, nothing) made a bar's alarm depend on how many bars came after.
  if (n < 2) return cps;

  const alpha = 1 - Math.exp(-Math.LN2 / Math.max(5, baselineHl));
  let mu = 0, va = 0;
  let Sp = 0, Sm = 0, Vp = 0, Vm = 0;
  let refractory = 0;
  const WARMUP = 30;
  const SQRT2 = Math.SQRT2;

  let initialized = false;
  let count = 0;
  for (let i = 1; i < n; i++) {
    const r = Math.log(pts[i].value / pts[i - 1].value);
    if (!Number.isFinite(r)) continue;
    count++;
    if (!initialized) { mu = r; va = r * r + 1e-10; initialized = true; continue; }

    if (count > WARMUP && refractory === 0) {
      const sigma = Math.sqrt(Math.max(va, 1e-12));
      const z = (r - mu) / sigma;
      Sp = Math.max(0, Sp + z - k);
      Sm = Math.max(0, Sm - z - k);
      const v = (z * z - 1) / SQRT2;
      Vp = Math.max(0, Vp + v - k);
      Vm = Math.max(0, Vm - v - k);
      let fired: ChangePointKind | null = null;
      if (Sp > h) fired = "meanUp";
      else if (Sm > h) fired = "meanDown";
      else if (Vp > h) fired = "volUp";
      else if (Vm > h) fired = "volDown";
      if (fired) {
        cps.push({ time: pts[i].time, kind: fired });
        Sp = Sm = Vp = Vm = 0;
        refractory = 5;
      }
    } else if (refractory > 0) {
      refractory--;
    }

    // Baseline update AFTER testing (lagged baseline).
    const d = r - mu;
    mu += alpha * d;
    va = (1 - alpha) * (va + alpha * d * d);
  }
  return cps;
}

// ─────────────────────────────────────────────────────────────────────────
// Gaussian HMM regimes
// ─────────────────────────────────────────────────────────────────────────
//
// K-state HMM with Gaussian emissions on log returns, fitted by Baum-Welch
// (scaled forward–backward, sticky-diagonal init, quantile-split means).
// State identity comes out sorted by mean: 2 states → BEAR/BULL,
// 3 states → BEAR/CHOP/BULL. Output is the smoothed (posterior) state per
// bar plus its probability — the caller shades the chart with it.

export interface HmmRegimesResult {
  /** One entry per return bar (i.e. closes[1..]). `probs` is the full
   *  posterior in ranked-state order (probs[state] === prob). */
  points: { time: string; state: number; prob: number; probs: number[] }[];
  /** Per (sorted) state: mean/vol of daily log return, annualized-ish display strings are the caller's business. */
  stateMeans: number[];
  stateVols: number[];
  /** Label per sorted state index. */
  labels: string[];
  iterations: number;
  logLik: number;
}

export function computeHmmRegimes(
  closes: TimePoint[],
  nStates: number,
  maxIter = 50,
): HmmRegimesResult | null {
  const pts = closes.filter((p) => Number.isFinite(p.value) && p.value > 0);
  const K = Math.max(2, Math.min(3, Math.round(nStates)));
  const times: string[] = [];
  const r: number[] = [];
  for (let i = 1; i < pts.length; i++) {
    const v = Math.log(pts[i].value / pts[i - 1].value);
    if (Number.isFinite(v)) { r.push(v); times.push(pts[i].time); }
  }
  const T = r.length;
  if (T < 80) return null;

  // Init: quantile split by return level → per-group mean/var.
  const sorted = [...r].sort((a, b) => a - b);
  const mu: number[] = [];
  const va: number[] = [];
  for (let j = 0; j < K; j++) {
    const lo = Math.floor((j * T) / K);
    const hi = Math.max(lo + 1, Math.floor(((j + 1) * T) / K));
    const seg = sorted.slice(lo, hi);
    const m = seg.reduce((s, v) => s + v, 0) / seg.length;
    let vv = 0;
    for (const v of seg) vv += (v - m) ** 2;
    mu.push(m);
    va.push(Math.max(vv / seg.length, 1e-10));
  }
  let A: number[][] = Array.from({ length: K }, (_, i) =>
    Array.from({ length: K }, (_, j) => (i === j ? 0.94 : 0.06 / (K - 1))),
  );
  let pi = Array.from({ length: K }, () => 1 / K);

  const B = (j: number, x: number) => {
    const d = x - mu[j];
    const e = Math.exp(-(d * d) / (2 * va[j])) / Math.sqrt(2 * Math.PI * va[j]);
    return e > 1e-300 ? e : 1e-300;
  };

  const alpha = Array.from({ length: T }, () => new Float64Array(K));
  const beta = Array.from({ length: T }, () => new Float64Array(K));
  const gamma = Array.from({ length: T }, () => new Float64Array(K));
  const scale = new Float64Array(T);

  let logLik = -Infinity;
  let iter = 0;
  for (; iter < maxIter; iter++) {
    // Forward (scaled)
    let c = 0;
    for (let j = 0; j < K; j++) { alpha[0][j] = pi[j] * B(j, r[0]); c += alpha[0][j]; }
    scale[0] = c > 0 ? c : 1e-300;
    for (let j = 0; j < K; j++) alpha[0][j] /= scale[0];
    for (let t = 1; t < T; t++) {
      c = 0;
      for (let j = 0; j < K; j++) {
        let s = 0;
        for (let i = 0; i < K; i++) s += alpha[t - 1][i] * A[i][j];
        alpha[t][j] = s * B(j, r[t]);
        c += alpha[t][j];
      }
      scale[t] = c > 0 ? c : 1e-300;
      for (let j = 0; j < K; j++) alpha[t][j] /= scale[t];
    }
    let ll = 0;
    for (let t = 0; t < T; t++) ll += Math.log(scale[t]);

    // Backward (same scaling)
    for (let j = 0; j < K; j++) beta[T - 1][j] = 1;
    for (let t = T - 2; t >= 0; t--) {
      for (let i = 0; i < K; i++) {
        let s = 0;
        for (let j = 0; j < K; j++) s += A[i][j] * B(j, r[t + 1]) * beta[t + 1][j];
        beta[t][i] = s / scale[t + 1];
      }
    }

    // Gamma + re-estimation
    for (let t = 0; t < T; t++) {
      let s = 0;
      for (let j = 0; j < K; j++) { gamma[t][j] = alpha[t][j] * beta[t][j]; s += gamma[t][j]; }
      if (s > 0) for (let j = 0; j < K; j++) gamma[t][j] /= s;
    }
    const Anew = Array.from({ length: K }, () => new Float64Array(K));
    const denom = new Float64Array(K);
    for (let t = 0; t < T - 1; t++) {
      for (let i = 0; i < K; i++) {
        for (let j = 0; j < K; j++) {
          Anew[i][j] += (alpha[t][i] * A[i][j] * B(j, r[t + 1]) * beta[t + 1][j]) / scale[t + 1];
        }
        denom[i] += gamma[t][i];
      }
    }
    for (let i = 0; i < K; i++) {
      const di = denom[i] > 0 ? denom[i] : 1e-300;
      for (let j = 0; j < K; j++) A[i][j] = Math.max(Anew[i][j] / di, 1e-6);
      const rowSum = A[i].reduce((s, v) => s + v, 0);
      for (let j = 0; j < K; j++) A[i][j] /= rowSum;
    }
    pi = Array.from({ length: K }, (_, j) => Math.max(gamma[0][j], 1e-6));
    {
      const s = pi.reduce((a, b) => a + b, 0);
      pi = pi.map((v) => v / s);
    }
    for (let j = 0; j < K; j++) {
      let gs = 0, ms = 0;
      for (let t = 0; t < T; t++) { gs += gamma[t][j]; ms += gamma[t][j] * r[t]; }
      const m = gs > 0 ? ms / gs : mu[j];
      let vs = 0;
      for (let t = 0; t < T; t++) vs += gamma[t][j] * (r[t] - m) ** 2;
      mu[j] = m;
      va[j] = Math.max(gs > 0 ? vs / gs : va[j], 1e-10);
    }

    if (Number.isFinite(logLik) && Math.abs(ll - logLik) < 1e-7 * Math.abs(ll)) { logLik = ll; break; }
    logLik = ll;
  }

  // Sort states by mean return (ascending) and remap.
  const order = mu.map((m, j) => ({ m, j })).sort((a, b) => a.m - b.m).map((x) => x.j);
  const rank = new Array<number>(K);
  order.forEach((origJ, sortedIdx) => { rank[origJ] = sortedIdx; });
  const labels = K === 2 ? ["BEAR", "BULL"] : ["BEAR", "CHOP", "BULL"];

  const points = times.map((time, t) => {
    let best = 0;
    for (let j = 1; j < K; j++) if (gamma[t][j] > gamma[t][best]) best = j;
    // probs = full posterior in RANKED state order, so consumers that
    // re-label a bar (e.g. min-run smoothing) can look up its confidence.
    const probs = new Array<number>(K);
    for (let j = 0; j < K; j++) probs[rank[j]] = gamma[t][j];
    return { time, state: rank[best], prob: gamma[t][best], probs };
  });
  return {
    points,
    stateMeans: order.map((j) => mu[j]),
    stateVols: order.map((j) => Math.sqrt(va[j])),
    labels,
    iterations: iter + 1,
    logLik,
  };
}
