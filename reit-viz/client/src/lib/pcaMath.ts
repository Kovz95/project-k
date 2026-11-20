// Principal Component Analysis for the REIT cross-section.
//
// Zero external dependencies — a hand-rolled symmetric-Jacobi eigensolver plus a
// small linear-algebra kit (OLS via normal equations, replicated from the block
// inlined inside `adfTest` in correlationEngine.ts). This matches the codebase's
// no-math-dependency convention: an 82×82 symmetric eigendecomposition converges
// in a handful of Jacobi sweeps (<50ms), so a dependency buys nothing.
//
// Powers four page modes (see pages/PCA.tsx):
//   1. Factor decomposition of the daily-return cross-section (PC1 ≈ market).
//   2. Ticker similarity / clustering in loading space.
//   3. Risk / residual analysis (factor model → idiosyncratic residuals).
//   4. Fundamentals PCA (PCA over a snapshot of fundamental metrics).

export type PcaStandardizeMode = "correlation" | "covariance";

export interface PcaInput {
  rowLabels: string[]; // observations (dates for modes 1-3; tickers for mode 4)
  colLabels: string[]; // variables (tickers for modes 1-3; metrics for mode 4)
  matrix: number[][]; // observations × variables
}

export interface PcaResult {
  variables: string[];
  observations: string[];
  eigenvalues: number[]; // sorted descending
  varianceExplained: number[]; // eigenvalue / Σ eigenvalues
  cumulativeVariance: number[];
  loadings: number[][]; // variables × components (eigenvectors as columns)
  scores: number[][]; // observations × components (X_centered · V)
  means: number[];
  stds: number[];
  mode: PcaStandardizeMode;
}

// ────────────────────────────────────────────────────────────────────────────
// 1. Data assembly — every metric array is index-aligned to getDates(), so
//    cross-ticker alignment is a direct array-index placement (no date joins).
// ────────────────────────────────────────────────────────────────────────────

export interface PriceMatrix {
  dates: string[];
  tickers: string[];
  prices: (number | null)[][]; // dates × tickers
}

export interface CleanedMatrix {
  dates: string[];
  tickers: string[];
  prices: number[][]; // dates(window) × tickers, no nulls
  dropped: string[];
}

/**
 * Forward-fill each ticker within its own coverage (never across its listing
 * boundary), drop tickers with too little history, then trim to the common
 * [first,last] window shared by the survivors.
 */
export function alignAndClean(pm: PriceMatrix, minObs: number): CleanedMatrix {
  const { dates, tickers, prices } = pm;
  const nT = tickers.length;
  const T = dates.length;

  // Per-ticker coverage bounds + forward-filled column copies.
  const firstValid = new Array(nT).fill(-1);
  const lastValid = new Array(nT).fill(-1);
  const validCount = new Array(nT).fill(0);
  const filled: (number | null)[][] = Array.from({ length: T }, () =>
    new Array<number | null>(nT).fill(null),
  );

  for (let c = 0; c < nT; c++) {
    let last: number | null = null;
    let fv = -1;
    let lv = -1;
    let cnt = 0;
    for (let r = 0; r < T; r++) {
      const v = prices[r][c];
      if (v !== null) {
        if (fv < 0) fv = r;
        lv = r;
        cnt++;
        last = v;
      }
      // Carry last value forward only after coverage has begun.
      filled[r][c] = fv >= 0 ? last : null;
    }
    firstValid[c] = fv;
    lastValid[c] = lv;
    validCount[c] = cnt;
  }

  // Pass 1: keep tickers with enough of their own history.
  let keep = new Set<number>();
  const dropped: string[] = [];
  for (let c = 0; c < nT; c++) {
    if (validCount[c] >= minObs && firstValid[c] >= 0) keep.add(c);
    else dropped.push(tickers[c]);
  }

  // Pass 2: shrink to the common window; if it is shorter than minObs, drop the
  // ticker imposing the binding constraint and retry (capped iterations).
  let start = 0;
  let end = T - 1;
  const keptArr = () => [...keep];
  for (let iter = 0; iter < nT + 1; iter++) {
    const ks = keptArr();
    if (ks.length < 2) break;
    start = Math.max(...ks.map((c) => firstValid[c]));
    end = Math.min(...ks.map((c) => lastValid[c]));
    if (end - start + 1 >= minObs) break;
    // Drop whichever endpoint constraint is binding.
    const latestStart = ks.reduce((a, c) => (firstValid[c] > firstValid[a] ? c : a), ks[0]);
    const earliestEnd = ks.reduce((a, c) => (lastValid[c] < lastValid[a] ? c : a), ks[0]);
    // Removing the late starter usually recovers the most history.
    const victim = firstValid[latestStart] - start >= end - lastValid[earliestEnd] ? latestStart : earliestEnd;
    keep.delete(victim);
    dropped.push(tickers[victim]);
  }

  const keptCols = keptArr();
  const outTickers = keptCols.map((c) => tickers[c]);
  const outDates = dates.slice(start, end + 1);
  const out: number[][] = [];
  for (let r = start; r <= end; r++) {
    const row = new Array<number>(keptCols.length);
    for (let k = 0; k < keptCols.length; k++) {
      const v = filled[r][keptCols[k]];
      row[k] = v === null ? 0 : v; // window ⊆ coverage, so nulls shouldn't occur
    }
    out.push(row);
  }

  return { dates: outDates, tickers: outTickers, prices: out, dropped };
}

/** Row-differenced natural-log returns: (T-1) × N. */
export function toLogReturns(prices: number[][]): number[][] {
  const out: number[][] = [];
  for (let r = 1; r < prices.length; r++) {
    const prev = prices[r - 1];
    const cur = prices[r];
    const row = new Array<number>(cur.length);
    for (let c = 0; c < cur.length; c++) {
      row[c] = prev[c] > 0 && cur[c] > 0 ? Math.log(cur[c] / prev[c]) : 0;
    }
    out.push(row);
  }
  return out;
}

/** Per-step changes of an aligned matrix for PCA on a METRIC (docs/metric-expansion-partial-plan.md
 *  P3). "pct" is the price path itself (log changes, toLogReturns); "level" is (cur − prev) × scale
 *  (bp for a yield, the metric's own units for a series that can go ≤ 0). */
export function toMetricChanges(prices: number[][], spec: { mode: "pct" | "level"; scale: number }): number[][] {
  if (spec.mode === "pct") return toLogReturns(prices);
  const out: number[][] = [];
  for (let r = 1; r < prices.length; r++) {
    const prev = prices[r - 1];
    const cur = prices[r];
    const row = new Array<number>(cur.length);
    for (let c = 0; c < cur.length; c++) {
      const d = (cur[c] - prev[c]) * spec.scale;
      row[c] = Number.isFinite(d) ? d : 0;
    }
    out.push(row);
  }
  return out;
}

/** Names whose OWN observations (before forward-fill) cover less than `minShare` of the common
 *  window [first, last] of `window` dates. A metric that only reports now and then is carried flat
 *  by alignAndClean, which would make it look like a quiet name rather than a missing one. */
export function thinCoverage(pm: PriceMatrix, window: string[], tickers: string[], minShare: number): string[] {
  if (!window.length) return [];
  const lo = window[0], hi = window[window.length - 1];
  const rows: number[] = [];
  for (let r = 0; r < pm.dates.length; r++) if (pm.dates[r] >= lo && pm.dates[r] <= hi) rows.push(r);
  const col = new Map(pm.tickers.map((t, i) => [t, i] as const));
  const thin: string[] = [];
  for (const t of tickers) {
    const c = col.get(t);
    if (c === undefined) continue;
    let have = 0;
    for (const r of rows) if (pm.prices[r][c] !== null) have++;
    if (rows.length && have / rows.length < minShare) thin.push(t);
  }
  return thin;
}

// ────────────────────────────────────────────────────────────────────────────
// 2. Core PCA
// ────────────────────────────────────────────────────────────────────────────

export function standardize(
  matrix: number[][],
  mode: PcaStandardizeMode,
): { X: number[][]; means: number[]; stds: number[] } {
  const n = matrix.length;
  const p = n > 0 ? matrix[0].length : 0;
  const means = new Array(p).fill(0);
  const stds = new Array(p).fill(1);
  if (n === 0) return { X: [], means, stds };

  for (let j = 0; j < p; j++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += matrix[i][j];
    means[j] = sum / n;
  }
  if (mode === "correlation") {
    for (let j = 0; j < p; j++) {
      let ss = 0;
      for (let i = 0; i < n; i++) {
        const d = matrix[i][j] - means[j];
        ss += d * d;
      }
      const sd = Math.sqrt(ss / Math.max(1, n - 1));
      stds[j] = sd > 1e-12 ? sd : 1;
    }
  }
  const X: number[][] = [];
  for (let i = 0; i < n; i++) {
    const row = new Array<number>(p);
    for (let j = 0; j < p; j++) row[j] = (matrix[i][j] - means[j]) / stds[j];
    X.push(row);
  }
  return { X, means, stds };
}

/** Gram (variable×variable) matrix XᵀX/(n-1). Covariance if X is demeaned only,
 *  correlation if X is z-scored. */
export function gramMatrix(X: number[][]): number[][] {
  const n = X.length;
  const p = n > 0 ? X[0].length : 0;
  const C: number[][] = Array.from({ length: p }, () => new Array(p).fill(0));
  const denom = Math.max(1, n - 1);
  for (let i = 0; i < n; i++) {
    const row = X[i];
    for (let a = 0; a < p; a++) {
      const xa = row[a];
      if (xa === 0) continue;
      for (let b = a; b < p; b++) C[a][b] += xa * row[b];
    }
  }
  for (let a = 0; a < p; a++) {
    for (let b = a; b < p; b++) {
      const v = C[a][b] / denom;
      C[a][b] = v;
      C[b][a] = v;
    }
  }
  return C;
}

/** Symmetric-Jacobi eigendecomposition. Returns eigenvalues (unordered) and V
 *  such that A = V·diag(values)·Vᵀ (columns of V are eigenvectors). */
export function jacobiEigen(
  Ain: number[][],
  maxSweeps = 100,
  tol = 1e-10,
): { values: number[]; vectors: number[][] } {
  const n = Ain.length;
  const A = Ain.map((r) => r.slice());
  const V: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  );

  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += A[p][q] * A[p][q];
    if (off < tol) break;

    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = A[p][q];
        if (Math.abs(apq) < 1e-300) continue;
        const app = A[p][p];
        const aqq = A[q][q];
        // Givens rotation RᵀAR zeros the (p,q) entry when tan(2θ) = 2·a_pq/(a_qq − a_pp).
        const theta = 0.5 * Math.atan2(2 * apq, aqq - app);
        const c = Math.cos(theta);
        const s = Math.sin(theta);
        // A := Rᵀ A R  (R rotates the (p,q) plane). Columns first, then rows.
        for (let i = 0; i < n; i++) {
          const aip = A[i][p];
          const aiq = A[i][q];
          A[i][p] = c * aip - s * aiq;
          A[i][q] = s * aip + c * aiq;
        }
        for (let i = 0; i < n; i++) {
          const api = A[p][i];
          const aqi = A[q][i];
          A[p][i] = c * api - s * aqi;
          A[q][i] = s * api + c * aqi;
        }
        for (let i = 0; i < n; i++) {
          const vip = V[i][p];
          const viq = V[i][q];
          V[i][p] = c * vip - s * viq;
          V[i][q] = s * vip + c * viq;
        }
      }
    }
  }

  const values = A.map((row, i) => row[i]);
  return { values, vectors: V };
}

/** Sort eigenpairs descending and apply a deterministic sign convention (each
 *  eigenvector's largest-magnitude entry is made positive) for reproducibility. */
export function sortAndSignFix(eig: { values: number[]; vectors: number[][] }): {
  eigenvalues: number[];
  loadings: number[][];
} {
  const p = eig.values.length;
  const order = Array.from({ length: p }, (_, i) => i).sort((a, b) => eig.values[b] - eig.values[a]);
  const eigenvalues = order.map((idx) => eig.values[idx]);
  const loadings: number[][] = Array.from({ length: p }, () => new Array(p).fill(0));
  for (let comp = 0; comp < p; comp++) {
    const src = order[comp];
    // Determine sign from the dominant entry.
    let maxAbs = 0;
    let sign = 1;
    for (let v = 0; v < p; v++) {
      const val = eig.vectors[v][src];
      if (Math.abs(val) > maxAbs) {
        maxAbs = Math.abs(val);
        sign = val < 0 ? -1 : 1;
      }
    }
    for (let v = 0; v < p; v++) loadings[v][comp] = eig.vectors[v][src] * sign;
  }
  return { eigenvalues, loadings };
}

/** Project observations onto components: scores[i][c] = Σ_v X[i][v]·loadings[v][c]. */
export function projectScores(X: number[][], loadings: number[][]): number[][] {
  const n = X.length;
  const p = loadings.length;
  const k = p > 0 ? loadings[0].length : 0;
  const scores: number[][] = [];
  for (let i = 0; i < n; i++) {
    const row = new Array<number>(k).fill(0);
    for (let v = 0; v < p; v++) {
      const xv = X[i][v];
      if (xv === 0) continue;
      const lv = loadings[v];
      for (let c = 0; c < k; c++) row[c] += xv * lv[c];
    }
    scores.push(row);
  }
  return scores;
}

/** Single entry point used by all four page modes. */
export function computePCA(
  input: PcaInput,
  opts: { mode: PcaStandardizeMode; maxComponents?: number },
): PcaResult {
  const { X, means, stds } = standardize(input.matrix, opts.mode);
  const C = gramMatrix(X);
  const { eigenvalues, loadings } = sortAndSignFix(jacobiEigen(C));
  const scores = projectScores(X, loadings);

  const total = eigenvalues.reduce((a, v) => a + Math.max(0, v), 0) || 1;
  const varianceExplained = eigenvalues.map((v) => Math.max(0, v) / total);
  const cumulativeVariance: number[] = [];
  let run = 0;
  for (const ve of varianceExplained) {
    run += ve;
    cumulativeVariance.push(run);
  }

  const k = opts.maxComponents ? Math.min(opts.maxComponents, eigenvalues.length) : eigenvalues.length;
  return {
    variables: input.colLabels,
    observations: input.rowLabels,
    eigenvalues: eigenvalues.slice(0, k),
    varianceExplained: varianceExplained.slice(0, k),
    cumulativeVariance: cumulativeVariance.slice(0, k),
    loadings: loadings.map((row) => row.slice(0, k)),
    scores: scores.map((row) => row.slice(0, k)),
    means,
    stds,
    mode: opts.mode,
  };
}

// ────────────────────────────────────────────────────────────────────────────
// 3. Small linear-algebra kit (replicated from correlationEngine.ts adfTest) —
//    used by the mode-3 factor-model regression.
// ────────────────────────────────────────────────────────────────────────────

/** OLS β for X·β ≈ y via normal equations XᵀX β = Xᵀy (Gaussian elimination
 *  with partial pivoting). X is rows×k (include an intercept column if wanted). */
export function solveOLS(X: number[][], y: number[]): number[] {
  const rows = X.length;
  const k = rows > 0 ? X[0].length : 0;
  const XtX: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
  const XtY: number[] = new Array(k).fill(0);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < k; j++) {
      XtY[j] += X[i][j] * y[i];
      for (let m = 0; m < k; m++) XtX[j][m] += X[i][j] * X[i][m];
    }
  }
  const aug: number[][] = XtX.map((row, i) => [...row, XtY[i]]);
  for (let col = 0; col < k; col++) {
    let maxRow = col;
    for (let row = col + 1; row < k; row++) {
      if (Math.abs(aug[row][col]) > Math.abs(aug[maxRow][col])) maxRow = row;
    }
    [aug[col], aug[maxRow]] = [aug[maxRow], aug[col]];
    if (Math.abs(aug[col][col]) < 1e-12) return new Array(k).fill(0);
    for (let row = col + 1; row < k; row++) {
      const factor = aug[row][col] / aug[col][col];
      for (let j = col; j <= k; j++) aug[row][j] -= factor * aug[col][j];
    }
  }
  const beta = new Array(k).fill(0);
  for (let i = k - 1; i >= 0; i--) {
    beta[i] = aug[i][k];
    for (let j = i + 1; j < k; j++) beta[i] -= aug[i][j] * beta[j];
    beta[i] /= aug[i][i];
  }
  return beta;
}

export interface ResidualRow {
  ticker: string;
  betas: number[]; // factor loadings (excludes intercept)
  /** Avellaneda–Lee s-score of the CUMULATIVE residual: (X_now − m) ÷ σ_eq from an
   *  OU (AR(1)) fit on X = Σ residuals. + = the name has run ahead of its factors.
   *  NaN when X doesn't mean-revert (AR coefficient outside (0, 1)). */
  residualZ: number;
  /** OU half-life of the cumulative residual, in observations (trading days for
   *  daily data); Infinity when it doesn't mean-revert. */
  halfLife: number;
  residualCum: number[]; // cumulative residual series (for plotting)
}

/**
 * Factor model for mode 3: OLS-regress each ticker's return series on the first
 * `k` principal-component score columns (the factors). Residual = actual − fitted;
 * we surface the current residual z-score and an AR(1) half-life to rank
 * mean-reversion candidates.
 */
export function factorModelResiduals(
  returns: number[][], // obs × N
  scores: number[][], // obs × comps (obs aligned with returns rows)
  k: number,
  tickers: string[],
): ResidualRow[] {
  const obs = returns.length;
  const nT = tickers.length;
  const kf = Math.min(k, scores.length > 0 ? scores[0].length : 0);

  // Design matrix: [1, factor_1..factor_kf].
  const design: number[][] = [];
  for (let i = 0; i < obs; i++) {
    const row = new Array<number>(kf + 1);
    row[0] = 1;
    for (let c = 0; c < kf; c++) row[c + 1] = scores[i][c];
    design.push(row);
  }

  const out: ResidualRow[] = [];
  for (let j = 0; j < nT; j++) {
    const y = new Array<number>(obs);
    for (let i = 0; i < obs; i++) y[i] = returns[i][j];
    const beta = solveOLS(design, y);

    const resid = new Array<number>(obs);
    for (let i = 0; i < obs; i++) {
      let fit = beta[0];
      for (let c = 0; c < kf; c++) fit += beta[c + 1] * scores[i][c];
      resid[i] = y[i] - fit;
    }

    // Cumulative residual X — the idiosyncratic LEVEL (how far the name has drifted
    // from its factor-predicted path). Mean reversion lives in X, not in the daily
    // residual returns (an AR(1) on those is ~0, so its "half-life" was ∞ or < 1 day).
    const residualCum = new Array<number>(obs);
    let acc = 0;
    for (let i = 0; i < obs; i++) {
      acc += resid[i];
      residualCum[i] = acc;
    }

    // OU via AR(1) on X: X_t = a + b·X_{t−1} + ζ (same fit as lib/pcaResidRank).
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    const m = obs - 1;
    for (let i = 1; i < obs; i++) {
      const x = residualCum[i - 1], yy = residualCum[i];
      sx += x; sy += yy; sxx += x * x; sxy += x * yy;
    }
    const denom = m * sxx - sx * sx;
    const bAr = denom !== 0 ? (m * sxy - sx * sy) / denom : 0;
    const aAr = m > 0 ? (sy - bAr * sx) / m : 0;
    let halfLife = Infinity;
    let sScore = NaN;
    if (bAr > 0 && bAr < 1 && m > 2) {
      halfLife = -Math.LN2 / Math.log(bAr);
      let vz = 0;
      for (let i = 1; i < obs; i++) vz += (residualCum[i] - aAr - bAr * residualCum[i - 1]) ** 2;
      vz /= Math.max(1, m - 2);
      const sigEq = Math.sqrt(vz / (1 - bAr * bAr));
      const ouMean = aAr / (1 - bAr);
      if (sigEq > 0) sScore = (residualCum[obs - 1] - ouMean) / sigEq;
    }

    out.push({
      ticker: tickers[j],
      betas: beta.slice(1),
      residualZ: sScore,
      halfLife,
      residualCum,
    });
  }
  return out;
}

// ────────────────────────────────────────────────────────────────────────────
// 4. Clustering in loading space (mode 2) — k-means++ (replicated; the version
//    in similarSetupsAlgorithms.ts is module-private).
// ────────────────────────────────────────────────────────────────────────────

function dist2(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return s;
}

/**
 * Cluster tickers by their rows in loading space (first `dims` components).
 * Deterministic init (no Math.random — unavailable in this environment and
 * undesirable for reproducibility): seed farthest-point / k-means++ style using
 * a fixed starting index.
 */
export function clusterLoadings(loadings: number[][], dims: number, k: number, iters = 50): number[] {
  const n = loadings.length;
  const d = Math.min(dims, n > 0 ? loadings[0].length : 0);
  const pts = loadings.map((row) => row.slice(0, d));
  if (n === 0 || k <= 1) return new Array(n).fill(0);
  const kk = Math.min(k, n);

  // Deterministic k-means++ seeding: first centroid = point 0, each subsequent
  // = the point with max distance to the nearest chosen centroid.
  const centroids: number[][] = [pts[0].slice()];
  while (centroids.length < kk) {
    let bestIdx = 0;
    let bestD = -1;
    for (let i = 0; i < n; i++) {
      let nearest = Infinity;
      for (const c of centroids) nearest = Math.min(nearest, dist2(pts[i], c));
      if (nearest > bestD) {
        bestD = nearest;
        bestIdx = i;
      }
    }
    centroids.push(pts[bestIdx].slice());
  }

  const assign = new Array(n).fill(0);
  for (let it = 0; it < iters; it++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < kk; c++) {
        const dd = dist2(pts[i], centroids[c]);
        if (dd < bestD) {
          bestD = dd;
          best = c;
        }
      }
      if (assign[i] !== best) {
        assign[i] = best;
        changed = true;
      }
    }
    // Recompute centroids.
    const sums = Array.from({ length: kk }, () => new Array(d).fill(0));
    const counts = new Array(kk).fill(0);
    for (let i = 0; i < n; i++) {
      counts[assign[i]]++;
      for (let j = 0; j < d; j++) sums[assign[i]][j] += pts[i][j];
    }
    for (let c = 0; c < kk; c++) {
      if (counts[c] > 0) for (let j = 0; j < d; j++) centroids[c][j] = sums[c][j] / counts[c];
    }
    if (!changed && it > 0) break;
  }
  return assign;
}

// ────────────────────────────────────────────────────────────────────────────
// 5. Group runs (docs/group-scope-plan.md §2.6). Jacobi is O(n³): fine for 80
//    names, hours for 1,500. Only the top components are ever shown, so a group
//    run finds those by subspace iteration.
// ────────────────────────────────────────────────────────────────────────────

/** Top `maxComponents` of what computePCA returns, without the full eigensolve. */
export function computeTopPCA(input: PcaInput, opts: { mode: PcaStandardizeMode; maxComponents: number }): PcaResult {
  const { X, means, stds } = standardize(input.matrix, opts.mode);
  const n = X.length;
  const p = n > 0 ? X[0].length : 0;
  const k = Math.min(opts.maxComponents, p, Math.max(1, n - 1));
  const b = Math.min(p, k + 8);
  const denom = Math.max(1, n - 1);

  let trace = 0;
  const flat = new Float64Array(n * p);
  for (let i = 0; i < n; i++) {
    const row = X[i];
    for (let v = 0; v < p; v++) { flat[i * p + v] = row[v]; trace += row[v] * row[v]; }
  }
  trace /= denom;

  // Q: p×b, column c at Q[c]. A fixed seed keeps a run reproducible.
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5;
  let Q: Float64Array[] = Array.from({ length: b }, () => Float64Array.from({ length: p }, rnd));
  const orthonormalize = (cols: Float64Array[]) => {
    for (let c = 0; c < cols.length; c++) {
      // Twice, because one Gram-Schmidt pass loses orthogonality on close values.
      for (let pass = 0; pass < 2; pass++) {
        for (let d = 0; d < c; d++) {
          let dot = 0;
          for (let v = 0; v < p; v++) dot += cols[c][v] * cols[d][v];
          for (let v = 0; v < p; v++) cols[c][v] -= dot * cols[d][v];
        }
      }
      let norm = 0;
      for (let v = 0; v < p; v++) norm += cols[c][v] * cols[c][v];
      norm = Math.sqrt(norm) || 1;
      for (let v = 0; v < p; v++) cols[c][v] /= norm;
    }
  };
  /** Z = X·Q, as b columns of length n. */
  const project = (cols: Float64Array[]): Float64Array[] => cols.map((q) => {
    const z = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      const off = i * p;
      for (let v = 0; v < p; v++) s += flat[off + v] * q[v];
      z[i] = s;
    }
    return z;
  });
  const ritz = (cols: Float64Array[]) => {
    const Z = project(cols);
    const H = Array.from({ length: b }, (_, c) => Array.from({ length: b }, (_, d) => {
      let s = 0;
      for (let i = 0; i < n; i++) s += Z[c][i] * Z[d][i];
      return s / denom;
    }));
    return jacobiEigen(H);
  };

  orthonormalize(Q);
  let prev: number[] = [];
  for (let iter = 0; iter < 300; iter++) {
    const Z = project(Q);
    Q = Z.map((z) => {
      const y = new Float64Array(p);
      for (let i = 0; i < n; i++) {
        const off = i * p, zi = z[i];
        for (let v = 0; v < p; v++) y[v] += flat[off + v] * zi;
      }
      return y;
    });
    orthonormalize(Q);
    if (iter % 5 === 4) {
      const vals = ritz(Q).values.slice().sort((x, y) => y - x).slice(0, k);
      const moved = vals.some((v, i) => Math.abs(v - (prev[i] ?? Infinity)) > 1e-9 * Math.max(1, Math.abs(v)));
      prev = vals;
      if (!moved) break;
    }
  }

  const eig = ritz(Q);
  const order = eig.values.map((_, i) => i).sort((x, y) => eig.values[y] - eig.values[x]).slice(0, k);
  const eigenvalues = order.map((i) => eig.values[i]);
  const loadings: number[][] = Array.from({ length: p }, () => new Array(k).fill(0));
  order.forEach((src, comp) => {
    const vec = new Float64Array(p);
    for (let c = 0; c < b; c++) {
      const w = eig.vectors[c][src];
      for (let v = 0; v < p; v++) vec[v] += w * Q[c][v];
    }
    // Same sign rule as sortAndSignFix: the largest entry is positive.
    let maxAbs = 0, sign = 1;
    for (let v = 0; v < p; v++) if (Math.abs(vec[v]) > maxAbs) { maxAbs = Math.abs(vec[v]); sign = vec[v] < 0 ? -1 : 1; }
    for (let v = 0; v < p; v++) loadings[v][comp] = vec[v] * sign;
  });

  const scores = projectScores(X, loadings);
  const total = trace || 1;
  const varianceExplained = eigenvalues.map((v) => Math.max(0, v) / total);
  const cumulativeVariance: number[] = [];
  let run = 0;
  for (const ve of varianceExplained) { run += ve; cumulativeVariance.push(run); }
  return { variables: input.colLabels, observations: input.rowLabels, eigenvalues, varianceExplained, cumulativeVariance, loadings, scores, means, stds, mode: opts.mode };
}

export interface GroupPriceInput { label: string; dates: string[]; values: ArrayLike<number> }

/** Bars a group run spans, about three years. */
export const GROUP_PCA_BARS = 756;
/** A series ending more than this many bars before the newest is dead. */
const STALE_BARS = 10;

export interface GroupMatrixPrep extends CleanedMatrix {
  tooShort: string[];
  stale: string[];
}

/** One common window for a group. alignAndClean trims everyone to the newest
 *  listing, so a recent IPO would shrink the whole run: names that can't cover
 *  the group's usual history are left out first, and reported. */
/** Friday of an ISO date's week (a weekend date folds back to the Friday before), so every
 *  exchange's week-end close lands on one row. */
export function weekEndingFriday(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  const day = d.getUTCDay();
  const shift = day === 6 ? -1 : day === 0 ? -2 : 5 - day;
  return new Date(d.getTime() + shift * 86400000).toISOString().slice(0, 10);
}

/** A series' last value of each week, dated that week's Friday (frequency plan F3 #6). */
export function weeklySeries<T extends { dates: string[]; values: ArrayLike<number> }>(s: T): T {
  const dates: string[] = [], values: number[] = [];
  for (let i = 0; i < s.dates.length; i++) {
    const v = s.values[i];
    if (!Number.isFinite(v)) continue;
    const w = weekEndingFriday(s.dates[i]);
    if (dates[dates.length - 1] === w) values[values.length - 1] = v;
    else { dates.push(w); values.push(v); }
  }
  return { ...s, dates, values } as T;
}

/** A dates × tickers price matrix collapsed to week-end rows (each column's last value in the week). */
export function weeklyPriceMatrix(pm: PriceMatrix): PriceMatrix {
  const dates: string[] = [];
  const prices: (number | null)[][] = [];
  for (let r = 0; r < pm.dates.length; r++) {
    const w = weekEndingFriday(pm.dates[r]);
    if (dates[dates.length - 1] !== w) { dates.push(w); prices.push(new Array(pm.tickers.length).fill(null)); }
    const row = prices[prices.length - 1];
    for (let c = 0; c < pm.tickers.length; c++) { const v = pm.prices[r][c]; if (v !== null && Number.isFinite(v)) row[c] = v; }
  }
  return { dates, tickers: pm.tickers, prices };
}

export function prepGroupPrices(series: GroupPriceInput[], minObs: number, maxBars = GROUP_PCA_BARS): GroupMatrixPrep {
  const seen = new Set<string>();
  for (const s of series) for (const d of s.dates) seen.add(d);
  const dates = [...seen].sort().slice(-maxBars);
  const at = new Map(dates.map((d, i) => [d, i] as const));
  const T = dates.length;

  const cols = series.map((s) => {
    const col = new Float64Array(T).fill(NaN);
    let first = -1, last = -1, count = 0;
    for (let i = 0; i < s.dates.length; i++) {
      const r = at.get(s.dates[i]);
      const v = s.values[i];
      if (r === undefined || !Number.isFinite(v) || v <= 0) continue;
      col[r] = v;
      if (first < 0) first = r;
      last = r;
      count++;
    }
    return { label: s.label, col, first, last, count };
  });
  const span = cols.map((c) => (c.first < 0 ? 0 : T - c.first)).sort((a, b) => a - b);
  const need = Math.max(minObs, span[Math.floor(span.length / 2)] ?? 0);

  const tooShort: string[] = [];
  const stale: string[] = [];
  const kept = cols.filter((c) => {
    if (c.last < T - 1 - STALE_BARS) { stale.push(c.label); return false; }
    if (T - c.first < need) { tooShort.push(c.label); return false; }
    return true;
  });
  const prices: (number | null)[][] = Array.from({ length: T }, (_, r) => kept.map((c) => (c.col[r] === c.col[r] ? c.col[r] : null)));
  const cleaned = alignAndClean({ dates, tickers: kept.map((c) => c.label), prices }, Math.min(minObs, need));
  return { ...cleaned, tooShort, stale };
}
