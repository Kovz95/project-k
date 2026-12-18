// PCA Residual Rank — the Avellaneda–Lee statistical-arbitrage s-score, point-in-time.
// At a date t, using only returns up to t:
//   1. factors = the top-k PCA eigenportfolios of the trailing W-day correlation
//      matrix (weights = loading / σ, applied to raw returns);
//   2. each stock's last L daily returns are regressed on the k factor returns;
//      the residuals summed give the idiosyncratic level X;
//   3. X is fitted as an OU process (AR(1) on X): speed κ, half-life, mean m,
//      equilibrium σ; s = (X_now − m) / σ_eq — how stretched the stock is vs its
//      factor-predicted path, in equilibrium σ.
// Mean reversion says: s high → underperform the factors next, s low → outperform.
// Validate checks that with forward RAW returns and forward RESIDUAL returns (the
// same factor weights and betas held fixed), against plain short-term reversal.
import { jacobiEigen, sortAndSignFix, solveOLS } from "@/lib/pcaMath";
import { spearman, neweyWestT } from "@/lib/pairRankStats";
import { monthEndIdx } from "@/lib/signalRank";

export interface PRCfg {
  /** PCA window (days). */ W: number;
  /** Residual / OU window (days). */ L: number;
  /** Factors. */ k: number;
  /** Validate horizon (days). */ h: number;
  /** |s| at which a stock is a signal. */ sEntry: number;
  /** Only stocks reverting at least this fast (half-life, days) get a score. */ maxHalfLife: number;
  years: number;
  /** Force the eigen path (default: exact up to EXACT_EIGEN_MAX names, subspace iteration above). */ eigen?: "exact" | "fast";
}
export const PR_DEFAULTS: PRCfg = { W: 252, L: 60, k: 3, h: 10, sEntry: 1.25, maxHalfLife: 30, years: 5 };

/** Daily log returns, rets[t][j] (NaN when missing); dates[t] = the return's end date. */
export interface PRInput { dates: string[]; tickers: string[]; rets: Float64Array[] }

export interface PRRow {
  ticker: string;
  /** null when the residual doesn't mean-revert (AR coefficient outside (0, 1)). */
  s: number | null;
  halfLife: number | null;
  /** Share of the stock's daily variance the factors explain (L window). */
  r2: number;
  /** Return the factors don't explain over the L window, % (Σ return − β·factor, drift included).
   *  The OLS residuals themselves sum to ~0 by construction — s reads the stretch via the OU mean. */
  resid: number;
  /** Raw return over the L window, % (the reversal control). */
  ret: number;
  betas: number[];
  /** Forward raw / residual return over h days, %. */
  fwd: number | null; fwdRes: number | null;
}
export interface PRDate { ym: string; date: string; t: number; rows: PRRow[]; explained: number }

/** Up to this many names the full Jacobi decomposition runs (exact; the shipped path). */
export const EXACT_EIGEN_MAX = 120;

function exactTopK(inp: PRInput, cols: number[], t: number, W: number, mu: Float64Array, sd: Float64Array) {
  const n = cols.length;
  const C: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let a = 0; a < n; a++) for (let b = a; b < n; b++) {
    let s = 0; const ja = cols[a], jb = cols[b];
    for (let i = t - W + 1; i <= t; i++) s += ((inp.rets[i][ja] - mu[a]) / sd[a]) * ((inp.rets[i][jb] - mu[b]) / sd[b]);
    C[a][b] = C[b][a] = s / (W - 1);
  }
  return sortAndSignFix(jacobiEigen(C, 60, 1e-9));
}

/** Top-k eigenpairs of the window's correlation matrix by block subspace iteration,
 *  never forming the n×n matrix: C·V = Zᵀ(Z·V)/(W−1) with Z the standardized window.
 *  A Rayleigh–Ritz step (Jacobi on the small p×p projection) orders and refines them. */
export function subspaceTopK(inp: PRInput, cols: number[], t: number, W: number, mu: Float64Array, sd: Float64Array, k: number, iters = 300, tol = 1e-10) {
  const n = cols.length, p = Math.min(n, k + 6);
  const Z = Array.from({ length: W }, (_, q) => { const row = new Float64Array(n), r = inp.rets[t - W + 1 + q]; for (let c = 0; c < n; c++) row[c] = (r[cols[c]] - mu[c]) / sd[c]; return row; });
  const mul = (V: Float64Array[]): Float64Array[] => {
    const out = Array.from({ length: p }, () => new Float64Array(n));
    for (let q = 0; q < W; q++) {
      const z = Z[q];
      for (let f = 0; f < p; f++) { let s = 0; const v = V[f]; for (let c = 0; c < n; c++) s += z[c] * v[c]; s /= W - 1; const o = out[f]; for (let c = 0; c < n; c++) o[c] += s * z[c]; }
    }
    return out;
  };
  const orth = (V: Float64Array[]) => { for (let f = 0; f < p; f++) { const v = V[f]; for (let g = 0; g < f; g++) { const u = V[g]; let d = 0; for (let c = 0; c < n; c++) d += u[c] * v[c]; for (let c = 0; c < n; c++) v[c] -= d * u[c]; } let nr = 0; for (let c = 0; c < n; c++) nr += v[c] * v[c]; nr = Math.sqrt(nr) || 1; for (let c = 0; c < n; c++) v[c] /= nr; } return V; };
  // Deterministic start: the equal-weight vector plus fixed pseudo-random ones.
  let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
  let V = orth(Array.from({ length: p }, (_, f) => Float64Array.from({ length: n }, () => (f === 0 ? 1 : rnd()))));
  let prev = new Float64Array(k);
  for (let it = 0; it < iters; it++) {
    const AV = mul(V);
    // Rayleigh quotients of the leading k as the convergence read.
    const rq = new Float64Array(k); for (let f = 0; f < k; f++) { let s = 0; for (let c = 0; c < n; c++) s += V[f][c] * AV[f][c]; rq[f] = s; }
    V = orth(AV);
    let delta = 0; for (let f = 0; f < k; f++) delta = Math.max(delta, Math.abs(rq[f] - prev[f]) / Math.max(1e-12, Math.abs(rq[f])));
    prev = rq; if (it > 5 && delta < tol) break;
  }
  const AV = mul(V);
  const H: number[][] = Array.from({ length: p }, (_, a) => Array.from({ length: p }, (_, b) => { let s = 0; for (let c = 0; c < n; c++) s += V[a][c] * AV[b][c]; return s; }));
  const small = sortAndSignFix(jacobiEigen(H, 60, 1e-12));
  const loadings: number[][] = Array.from({ length: n }, (_, c) => Array.from({ length: k }, (_, f) => { let s = 0; for (let a = 0; a < p; a++) s += V[a][c] * small.loadings[a][f]; return s; }));
  // Sign: largest-magnitude loading positive (as sortAndSignFix does).
  for (let f = 0; f < k; f++) { let mi = 0; for (let c = 1; c < n; c++) if (Math.abs(loadings[c][f]) > Math.abs(loadings[mi][f])) mi = c; if (loadings[mi][f] < 0) for (let c = 0; c < n; c++) loadings[c][f] = -loadings[c][f]; }
  return { eigenvalues: small.eigenvalues.slice(0, k), loadings };
}

export function sScoresAt(inp: PRInput, t: number, cfg: PRCfg): PRDate | null {
  const { W, L, h } = cfg;
  const T = inp.rets.length;
  if (t < W - 1) return null;
  const N = inp.tickers.length;
  const cols: number[] = [];
  for (let j = 0; j < N; j++) { let ok = true; for (let i = t - W + 1; i <= t; i++) if (!Number.isFinite(inp.rets[i][j])) { ok = false; break; } if (ok) cols.push(j); }
  const n = cols.length;
  const k = Math.min(cfg.k, n - 2);
  if (n < Math.max(8, cfg.k + 4) || k < 1) return null;
  // Standardize the window, then the top-k eigenvectors of its correlation matrix.
  const mu = new Float64Array(n), sd = new Float64Array(n);
  cols.forEach((j, c) => { let s = 0; for (let i = t - W + 1; i <= t; i++) s += inp.rets[i][j]; mu[c] = s / W; let v = 0; for (let i = t - W + 1; i <= t; i++) v += (inp.rets[i][j] - mu[c]) ** 2; sd[c] = Math.sqrt(v / (W - 1)) || 1e-9; });
  const { eigenvalues, loadings } = (cfg.eigen ?? (n <= EXACT_EIGEN_MAX ? "exact" : "fast")) === "exact" ? exactTopK(inp, cols, t, W, mu, sd) : subspaceTopK(inp, cols, t, W, mu, sd, k);
  // Correlation matrix trace = n, so explained = Σ top-k eigenvalues / n.
  const explained = eigenvalues.slice(0, k).reduce((x, v) => x + v, 0) / n;
  const w = Array.from({ length: k }, (_, f) => cols.map((_, c) => loadings[c][f] / sd[c]));
  const factorAt = (i: number): number[] | null => {
    const out = new Array(k).fill(0);
    for (let c = 0; c < n; c++) { const r = inp.rets[i][cols[c]]; if (!Number.isFinite(r)) return null; for (let f = 0; f < k; f++) out[f] += w[f][c] * r; }
    return out;
  };
  const F: number[][] = []; for (let i = t - L + 1; i <= t; i++) F.push(factorAt(i)!);
  const Ffwd: (number[] | null)[] = []; for (let i = t + 1; i <= t + h; i++) Ffwd.push(i < T ? factorAt(i) : null);
  const design = F.map((f) => [1, ...f]);
  const rows: PRRow[] = cols.map((j) => {
    const y = F.map((_, q) => inp.rets[t - L + 1 + q][j]);
    const beta = solveOLS(design, y);
    const eps = y.map((v, q) => v - beta[0] - F[q].reduce((a, fv, f) => a + beta[f + 1] * fv, 0));
    const vy = y.reduce((a, v) => a + v * v, 0) - (y.reduce((a, v) => a + v, 0) ** 2) / L;
    const ve = eps.reduce((a, v) => a + v * v, 0) - (eps.reduce((a, v) => a + v, 0) ** 2) / L;
    const X: number[] = []; let acc = 0; for (const e of eps) { acc += e; X.push(acc); }
    // OU via AR(1) on X: X_{i+1} = a + b X_i + ζ.
    let sx = 0, sy = 0, sxx = 0, sxy = 0; const m = L - 1;
    for (let q = 1; q < L; q++) { sx += X[q - 1]; sy += X[q]; sxx += X[q - 1] ** 2; sxy += X[q - 1] * X[q]; }
    const den = m * sxx - sx * sx, b = den !== 0 ? (m * sxy - sx * sy) / den : 0, a = (sy - b * sx) / m;
    let s: number | null = null, halfLife: number | null = null;
    if (b > 0 && b < 1) {
      let vz = 0; for (let q = 1; q < L; q++) vz += (X[q] - a - b * X[q - 1]) ** 2; vz /= Math.max(1, m - 2);
      const sigEq = Math.sqrt(vz / (1 - b * b)), mean = a / (1 - b);
      halfLife = Math.LN2 / -Math.log(b);
      s = sigEq > 0 ? (X[L - 1] - mean) / sigEq : null;
    }
    let fwd: number | null = 0, fwdRes: number | null = 0;
    for (let q = 0; q < h; q++) {
      const i = t + 1 + q; const r = i < T ? inp.rets[i][j] : NaN;
      if (!Number.isFinite(r)) { fwd = null; fwdRes = null; break; }
      fwd! += r;
      const f = Ffwd[q];
      if (f && fwdRes != null) fwdRes += r - f.reduce((acc2, fv, z) => acc2 + beta[z + 1] * fv, 0); else fwdRes = null;
    }
    return {
      ticker: inp.tickers[j], s, halfLife, r2: vy > 0 ? 1 - ve / vy : 0, resid: (eps.reduce((x, v) => x + v, 0) + beta[0] * L) * 100, ret: y.reduce((x, v) => x + v, 0) * 100,
      betas: beta.slice(1), fwd: fwd == null ? null : fwd * 100, fwdRes: fwdRes == null ? null : fwdRes * 100,
    };
  });
  return { ym: inp.dates[t].slice(0, 7), date: inp.dates[t], t, rows, explained };
}

export function computePcaResid(inp: PRInput, cfg: PRCfg, onProgress?: (d: number, n: number) => void): { now: PRDate | null; months: PRDate[] } {
  const T = inp.rets.length;
  const since = T - 1 - Math.round(cfg.years * 252) - cfg.h;
  const ends = monthEndIdx(inp.dates).filter((t) => t >= Math.max(cfg.W - 1, since) && t < T - 1);
  const months: PRDate[] = [];
  ends.forEach((t, i) => { const d = sScoresAt(inp, t, cfg); if (d) months.push(d); onProgress?.(i + 1, ends.length + 1); });
  const now = sScoresAt(inp, T - 1, cfg);
  onProgress?.(ends.length + 1, ends.length + 1);
  return { now, months };
}

export interface PRValidate {
  icRes: { mean: number | null; t: number | null }; icRaw: { mean: number | null; t: number | null };
  icRev: { mean: number | null; t: number | null };
  signals: { mean: number | null; t: number | null; hit: number | null; perMonth: number };
  months: number; decisions: number;
}
/** Month-end tests on stocks with a score (half-life ≤ maxHalfLife). Score = −s (stretched up → expect underperformance). */
export function validatePcaResid(months: PRDate[], cfg: PRCfg): PRValidate {
  const lag = Math.max(0, Math.ceil(cfg.h / 21) - 1);
  const icRes: number[] = [], icRaw: number[] = [], icRev: number[] = [], sig: number[] = []; let decisions = 0, nSig = 0;
  for (const d of months) {
    const c = d.rows.filter((r) => r.s != null && r.halfLife != null && r.halfLife <= cfg.maxHalfLife && r.fwd != null);
    decisions += c.length;
    if (c.length >= 8) {
      const a = spearman(c.map((r) => -r.s!), c.filter(() => true).map((r) => r.fwdRes ?? r.fwd!)); if (a != null) icRes.push(a);
      const b = spearman(c.map((r) => -r.s!), c.map((r) => r.fwd!)); if (b != null) icRaw.push(b);
      const v = spearman(c.map((r) => -r.ret), c.map((r) => r.fwd!)); if (v != null) icRev.push(v);
    }
    const sg = c.filter((r) => Math.abs(r.s!) >= cfg.sEntry && r.fwdRes != null);
    if (sg.length) { sig.push(sg.reduce((x, r) => x - Math.sign(r.s!) * r.fwdRes!, 0) / sg.length); nSig += sg.length; }
  }
  const st = (v: number[]) => ({ mean: v.length ? v.reduce((a, x) => a + x, 0) / v.length : null, t: v.length >= 3 ? neweyWestT(v, lag) : null });
  return {
    icRes: st(icRes), icRaw: st(icRaw), icRev: st(icRev),
    signals: { ...st(sig), hit: sig.length ? (sig.filter((x) => x > 0).length / sig.length) * 100 : null, perMonth: sig.length ? nSig / sig.length : 0 },
    months: months.length, decisions,
  };
}

/** Up to this many consecutive calendar rows a name's last price is carried (its own holiday
 *  on another exchange's trading day → a 0% return), so mixed-region scopes don't drop every name. */
export const PR_MAX_FILL = 5;
/** Align adjusted-close series onto one calendar of daily log returns. A short gap (≤ PR_MAX_FILL
 *  rows, after the name's first price) carries the last price; a longer gap stays NaN. */
export function buildPRInput(series: Array<{ ticker: string; dates: string[]; closes: ArrayLike<number> }>, bars: number): PRInput {
  const count = new Map<string, number>();
  for (const s of series) for (const d of s.dates) count.set(d, (count.get(d) ?? 0) + 1);
  // Trading days: dates at least a third of the names printed (drops stray holiday rows).
  const need = Math.max(1, Math.floor(series.length / 3));
  const cal = [...count.entries()].filter(([, c]) => c >= need).map(([d]) => d).sort().slice(-(bars + 1));
  const at = new Map(cal.map((d, i) => [d, i] as [string, number]));
  const px = series.map((s) => {
    const col = new Float64Array(cal.length).fill(NaN);
    for (let i = 0; i < s.dates.length; i++) { const r = at.get(s.dates[i]); const v = s.closes[i]; if (r !== undefined && v > 0) col[r] = v; }
    // Carry the last price across short gaps only (a name's own holiday), never before its first price.
    for (let r = 1, run = 0; r < col.length; r++) {
      if (Number.isFinite(col[r])) { run = 0; continue; }
      if (Number.isFinite(col[r - 1]) && run < PR_MAX_FILL) { col[r] = col[r - 1]; run++; }
    }
    // A carried run that never resumed (a delisting) is not a flat price: drop it back to NaN.
    let last = -1; for (let r = 0; r < col.length; r++) if (at.size && Number.isFinite(col[r]) && s.dates.length && cal[r] <= s.dates[s.dates.length - 1]) last = r;
    for (let r = last + 1; r < col.length; r++) col[r] = NaN;
    return col;
  });
  const rets: Float64Array[] = [];
  for (let t = 1; t < cal.length; t++) { const row = new Float64Array(series.length); for (let j = 0; j < series.length; j++) row[j] = Math.log(px[j][t] / px[j][t - 1]); rets.push(row); }
  return { dates: cal.slice(1), tickers: series.map((s) => s.ticker), rets };
}
