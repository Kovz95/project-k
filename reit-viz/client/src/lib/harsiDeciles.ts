// HARSI RSI weekly × daily decile study (docs/harsi-decile-plan.md P1 + P3).
//
// For every name and day t: daily HARSI RSI D(t), weekly HARSI RSI W(t) of the
// last COMPLETED week (lib/completedWeeks — no lookahead), each bucketed into
// deciles two ways, side by side:
//   own   — the name's own history up to t (expanding window, Fenwick-tree
//           percentile; no future values in the edges; minHistory bars of burn-in)
//   fixed — raw RSI levels 0–10, 10–20, …, 90–100
// then forward returns from the close at t (1W…6M) aggregated into 10 × 10
// grids per horizon, with row / column marginals and the unconditional
// baseline. Pure and worker-safe (workers/harsiDeciles.worker.ts).
//
// P3 statistics (per cell, per horizon, per split):
//   - clustered t of (cell mean − baseline mean): observations are grouped
//     into calendar blocks two horizons long, pooled across names, and the
//     standard error is cluster-robust over those blocks — this absorbs both
//     the overlap of consecutive days' forward windows and the cross-name
//     correlation on the same dates. `blocks` is the effective sample size.
//   - Benjamini-Hochberg q-values across the grid's 100 cells.
//   - empirical-Bayes shrinkage of each cell's excess toward the baseline.
//   - train / test split by date (default 60% of the span): every grid is
//     computed on all, train and test observations.
import { harsiCompute } from "@/lib/harsi";
import { weeklyBarsFromDaily, projectCompletedWeeks } from "@/lib/completedWeeks";

export const HARSI_DECILE_DEFAULTS = {
  candleLength: 14, candleSmoothing: 1, rsiLength: 7, rsiSmoothed: true,
  stochLength: 14, smoothK: 3, smoothD: 3, stochFit: 80,
};

export const DECILE_HORIZONS = [
  { label: "1W", days: 5 }, { label: "2W", days: 10 }, { label: "1M", days: 21 },
  { label: "2M", days: 42 }, { label: "3M", days: 63 }, { label: "6M", days: 126 },
] as const;

export type DecileMode = "own" | "fixed";
export const DECILE_MODES: DecileMode[] = ["own", "fixed"];
export type DecileSplit = "all" | "train" | "test";
export const DECILE_SPLITS: DecileSplit[] = ["all", "train", "test"];

/** Cells need at least this many blocks for a clustered t / q / shrinkage
 *  (cluster-robust errors are biased low with few clusters; the random-walk
 *  control over-flagged thin cells with 11–24 blocks under 8). */
export const MIN_BLOCKS = 15;

export interface DecileTickerInput {
  ticker: string;
  dates: string[];
  closes: number[];
  highs: number[];
  lows: number[];
}

export interface DecileParams {
  harsi?: Partial<typeof HARSI_DECILE_DEFAULTS>;
  /** Bars of history before own-history deciles count (default 252). */
  minHistory?: number;
  /** Only days inside [startDate, endDate] become observations (indicators use all history). */
  startDate?: string;
  endDate?: string;
  /** First date of the TEST period; default = 60% of the observation date span. */
  testStart?: string;
}

export interface CellStat {
  n: number;
  mean: number;
  median: number;
  hit: number;
  std: number;
  /** Naive t of the mean vs 0 (ignores overlap — kept for comparison). */
  t: number;
  /** Clustered t of (mean − baseline mean); NaN below MIN_BLOCKS. */
  tc: number;
  /** Distinct calendar blocks (effective sample size). */
  blocks: number;
  /** Two-sided p of tc (Student t, blocks − 1 df). */
  p: number;
  /** Benjamini-Hochberg q across the grid's cells (cells only). */
  q: number;
  /** Excess (mean − baseline) shrunk toward 0 by its noise (cells only). */
  shrunk: number;
  /** Cluster-robust standard error of the mean. */
  se: number;
}

export interface DecileGrid {
  /** [horizon][weeklyDecile][dailyDecile] */
  cells: CellStat[][][];
  /** [horizon][weeklyDecile] (weekly decile alone) */
  rows: CellStat[][];
  /** [horizon][dailyDecile] (daily decile alone) */
  cols: CellStat[][];
  /** [horizon] unconditional (all observations with both deciles defined) */
  baseline: CellStat[];
}

export interface DecileCurrent {
  ticker: string;
  date: string;
  /** Raw 0–100 RSIs on the last bar (weekly = last completed week). */
  wRsi: number | null;
  dRsi: number | null;
  own: { w: number; d: number } | null;
  fixed: { w: number; d: number } | null;
}

export interface DecileResult {
  horizons: string[];
  grids: Record<DecileMode, Record<DecileSplit, DecileGrid>>;
  /** cell index (w*10+d) → observations as flat [tickerIdx, dateIdx, …] pairs (all split). */
  obs: Record<DecileMode, number[][]>;
  testStart: string;
  nTickers: number;
  nObs: number;
  current: DecileCurrent[];
}

/** Centred ±stochFit HARSI RSI → raw 0–100. */
export const rawRsi = (centred: number | null | undefined, stochFit: number): number | null =>
  centred == null || !Number.isFinite(centred) ? null : centred * (50 / stochFit) + 50;

export const fixedDecile = (rsi: number | null): number | null =>
  rsi == null ? null : Math.max(0, Math.min(9, Math.floor(rsi / 10)));

/** Expanding-window own-history deciles: decile of v[i] among v[0..i]
 *  (non-null values), null until `minHistory` values have been seen.
 *  Fenwick tree over the discretised values: O(n log n), no lookahead
 *  (the discretisation only fixes an ORDER; counts are of past values). */
export function ownHistoryDeciles(v: (number | null)[], minHistory: number): (number | null)[] {
  const vals = v.filter((x): x is number => x != null && Number.isFinite(x));
  const sorted = Array.from(new Set(vals)).sort((a, b) => a - b);
  const m = sorted.length;
  const tree = new Int32Array(m + 1);
  const rankOf = (x: number) => {
    let lo = 0, hi = m - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < x) lo = mid + 1; else hi = mid; }
    return lo + 1; // 1-based
  };
  const add = (r: number) => { for (; r <= m; r += r & -r) tree[r]++; };
  const prefix = (r: number) => { let s = 0; for (; r > 0; r -= r & -r) s += tree[r]; return s; };
  const out: (number | null)[] = new Array(v.length).fill(null);
  let count = 0;
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (x == null || !Number.isFinite(x)) continue;
    const r = rankOf(x);
    add(r);
    count++;
    if (count < minHistory) continue;
    const below = prefix(r - 1);          // strictly lower past values
    const atOrBelow = prefix(r);          // ties counted half
    const pct = (below + (atOrBelow - below) / 2) / count;
    out[i] = Math.max(0, Math.min(9, Math.floor(pct * 10)));
  }
  return out;
}

// ── statistics ──────────────────────────────────────────────────────────────

/** Standard normal CDF (Abramowitz–Stegun 7.1.26 via erf). */
function normCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** Regularized incomplete beta I_x(a, b) (Numerical Recipes continued fraction). */
function betaInc(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const lnBeta = lgamma(a + b) - lgamma(a) - lgamma(b);
  const front = Math.exp(Math.log(x) * a + Math.log(1 - x) * b + lnBeta);
  const cf = (xx: number, aa: number, bb: number) => {
    const TINY = 1e-30;
    let c = 1, d = 1 - ((aa + bb) * xx) / (aa + 1);
    if (Math.abs(d) < TINY) d = TINY;
    d = 1 / d;
    let h = d;
    for (let m = 1; m <= 200; m++) {
      const m2 = 2 * m;
      let num = (m * (bb - m) * xx) / ((aa + m2 - 1) * (aa + m2));
      d = 1 + num * d; if (Math.abs(d) < TINY) d = TINY; c = 1 + num / c; if (Math.abs(c) < TINY) c = TINY; d = 1 / d; h *= d * c;
      num = (-(aa + m) * (aa + bb + m) * xx) / ((aa + m2) * (aa + m2 + 1));
      d = 1 + num * d; if (Math.abs(d) < TINY) d = TINY; c = 1 + num / c; if (Math.abs(c) < TINY) c = TINY; d = 1 / d;
      const del = d * c;
      h *= del;
      if (Math.abs(del - 1) < 1e-10) break;
    }
    return h;
  };
  return x < (a + 1) / (a + b + 2) ? (front * cf(x, a, b)) / a : 1 - (front * cf(1 - x, b, a)) / b;
}

function lgamma(z: number): number {
  const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let x = z, y = z;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (const c of g) ser += c / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

/** Two-sided p of a t statistic with `df` degrees of freedom (Student t). */
export function studentP(t: number, df: number): number {
  if (!Number.isFinite(t) || df <= 0) return NaN;
  if (df > 200) return 2 * (1 - normCdf(Math.abs(t)));
  return betaInc(df / (df + t * t), df / 2, 0.5);
}

/** Calendar block id of a date for a horizon of `days` trading days. Blocks
 *  span TWO horizons: a forward window starting late in a block reaches into
 *  the next one, so one-horizon blocks leave neighbours correlated (the
 *  random-walk control over-flagged 3M cells); two-horizon blocks fix that. */
export function blockOf(date: string, days: number): number {
  const ms = Date.parse(date + "T00:00:00Z");
  const calDays = Math.max(1, Math.round(days * 2 * 7 / 5));
  return Math.floor(ms / 864e5 / calDays);
}

interface Acc { xs: number[]; blk: number[]; test: number[] }
const newAccGrid = () => DECILE_HORIZONS.map(() => Array.from({ length: 100 }, (): Acc => ({ xs: [], blk: [], test: [] })));

const EMPTY: CellStat = { n: 0, mean: NaN, median: NaN, hit: NaN, std: NaN, t: NaN, tc: NaN, blocks: 0, p: NaN, q: NaN, shrunk: NaN, se: NaN };

/** Stats of the observations in `parts` (concatenated) that belong to `split`;
 *  the clustered t tests mean − `ref` (pass NaN for no test). */
function statOf(parts: Acc[], split: DecileSplit, ref: number): CellStat {
  const xs: number[] = [], blk: number[] = [];
  for (const a of parts)
    for (let i = 0; i < a.xs.length; i++) {
      if (split === "train" && a.test[i]) continue;
      if (split === "test" && !a.test[i]) continue;
      xs.push(a.xs[i]); blk.push(a.blk[i]);
    }
  const n = xs.length;
  if (!n) return { ...EMPTY };
  let s = 0, hits = 0;
  for (const x of xs) { s += x; if (x > 0) hits++; }
  const mean = s / n;
  let ss = 0;
  const byBlock = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const d = xs[i] - mean;
    ss += d * d;
    byBlock.set(blk[i], (byBlock.get(blk[i]) ?? 0) + d);
  }
  const std = n > 1 ? Math.sqrt(ss / (n - 1)) : 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const median = n % 2 ? sorted[n >> 1] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const G = byBlock.size;
  let se = NaN, tc = NaN, p = NaN;
  if (G >= MIN_BLOCKS) {
    let sc = 0;
    for (const v of byBlock.values()) sc += v * v;
    se = Math.sqrt((G / (G - 1)) * sc) / n;
    if (se > 0 && Number.isFinite(ref)) {
      tc = (mean - ref) / se;
      // Student t with G − 1 degrees of freedom: conservative with few blocks.
      p = studentP(tc, G - 1);
    }
  }
  return { n, mean, median, hit: hits / n, std, t: std > 0 ? mean / (std / Math.sqrt(n)) : NaN, tc, blocks: G, p, q: NaN, shrunk: NaN, se };
}

/** BH q-values + empirical-Bayes shrinkage across one 10 × 10 grid. */
function finishGrid(cells: CellStat[][], base: CellStat): void {
  const flat = cells.flat();
  const tested = flat.filter((c) => Number.isFinite(c.p)).sort((a, b) => a.p - b.p);
  const m = tested.length;
  let prev = 1;
  for (let k = m - 1; k >= 0; k--) {
    const q = Math.min(prev, (tested[k].p * m) / (k + 1));
    tested[k].q = q;
    prev = q;
  }
  // τ² = between-cell variance of excess beyond sampling noise.
  const ok = flat.filter((c) => Number.isFinite(c.se) && c.se > 0 && Number.isFinite(c.mean));
  if (!ok.length || !Number.isFinite(base.mean)) return;
  const ex = ok.map((c) => c.mean - base.mean);
  const meanEx = ex.reduce((a, b) => a + b, 0) / ex.length;
  const varEx = ex.reduce((a, b) => a + (b - meanEx) * (b - meanEx), 0) / Math.max(1, ex.length - 1);
  const meanSe2 = ok.reduce((a, c) => a + c.se * c.se, 0) / ok.length;
  const tau2 = Math.max(0, varEx - meanSe2);
  for (const c of ok) c.shrunk = (c.mean - base.mean) * (tau2 / (tau2 + c.se * c.se));
}

/** Per-name HARSI RSI series: daily and weekly (completed weeks), raw 0–100. */
export function harsiDailyWeekly(inp: DecileTickerInput, opts: typeof HARSI_DECILE_DEFAULTS): { d: (number | null)[]; w: (number | null)[] } {
  const dOut = harsiCompute(inp.closes, inp.highs, inp.lows, opts);
  const d = (dOut.rsi ?? []).map((x: number | null) => rawRsi(x, opts.stochFit));
  const wk = weeklyBarsFromDaily(inp.dates, inp.closes, inp.highs, inp.lows);
  const wOut = harsiCompute(wk.closes, wk.highs, wk.lows, opts);
  const w = projectCompletedWeeks((wOut.rsi ?? []).map((x: number | null) => rawRsi(x, opts.stochFit)), wk);
  return { d, w };
}

/** Default test start: 60% of the calendar span of the observation dates. */
function autoTestStart(inputs: DecileTickerInput[], start: string, end: string): string {
  let lo = "9999", hi = "";
  for (const inp of inputs)
    for (const d of inp.dates) {
      if (d < start || d > end) continue;
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }
  if (!hi) return "";
  const a = Date.parse(lo + "T00:00:00Z"), b = Date.parse(hi + "T00:00:00Z");
  return new Date(a + (b - a) * 0.6).toISOString().slice(0, 10);
}

export function runHarsiDeciles(inputs: DecileTickerInput[], params: DecileParams = {}): DecileResult {
  const opts = { ...HARSI_DECILE_DEFAULTS, ...(params.harsi ?? {}) };
  const minHistory = params.minHistory ?? 252;
  const start = params.startDate ?? "";
  const end = params.endDate ?? "9999";
  const testStart = params.testStart || autoTestStart(inputs, start, end);
  const acc: Record<DecileMode, Acc[][]> = { own: newAccGrid(), fixed: newAccGrid() };
  const obs: Record<DecileMode, number[][]> = { own: Array.from({ length: 100 }, () => []), fixed: Array.from({ length: 100 }, () => []) };
  const current: DecileCurrent[] = [];
  let nObs = 0;
  let nTickers = 0;

  inputs.forEach((inp, ti) => {
    const n = inp.closes.length;
    if (n < 60 || inp.dates.length !== n) return;
    const { d, w } = harsiDailyWeekly(inp, opts);
    const dec: Record<DecileMode, { w: (number | null)[]; d: (number | null)[] }> = {
      own: { w: ownHistoryDeciles(w, minHistory), d: ownHistoryDeciles(d, minHistory) },
      fixed: { w: w.map(fixedDecile), d: d.map(fixedDecile) },
    };
    let used = false;
    for (let i = 0; i < n; i++) {
      const date = inp.dates[i];
      if (date < start || date > end) continue;
      const c0 = inp.closes[i];
      if (!(c0 > 0)) continue;
      const isTest = testStart && date >= testStart ? 1 : 0;
      for (const mode of DECILE_MODES) {
        const wd = dec[mode].w[i], dd = dec[mode].d[i];
        if (wd == null || dd == null) continue;
        const cell = wd * 10 + dd;
        let any = false;
        DECILE_HORIZONS.forEach((h, hi) => {
          const j = i + h.days;
          if (j >= n) return;
          const c1 = inp.closes[j];
          if (!(c1 > 0)) return;
          const a = acc[mode][hi][cell];
          a.xs.push(c1 / c0 - 1);
          a.blk.push(blockOf(date, h.days));
          a.test.push(isTest);
          any = true;
        });
        if (any) {
          obs[mode][cell].push(ti, i);
          if (mode === "own") nObs++;
          used = true;
        }
      }
    }
    if (used) nTickers++;
    const last = n - 1;
    const pair = (mode: DecileMode) => {
      const a = dec[mode].w[last], b = dec[mode].d[last];
      return a == null || b == null ? null : { w: a, d: b };
    };
    current.push({ ticker: inp.ticker, date: inp.dates[last], wRsi: w[last], dRsi: d[last], own: pair("own"), fixed: pair("fixed") });
  });

  const grid = (mode: DecileMode, split: DecileSplit): DecileGrid => {
    const cells: CellStat[][][] = [], rows: CellStat[][] = [], cols: CellStat[][] = [], baseline: CellStat[] = [];
    DECILE_HORIZONS.forEach((_, hi) => {
      const a = acc[mode][hi];
      const base = statOf(a, split, NaN);
      const g = Array.from({ length: 10 }, (_w, wi) => Array.from({ length: 10 }, (_d, di) => statOf([a[wi * 10 + di]], split, base.mean)));
      finishGrid(g, base);
      cells.push(g);
      rows.push(Array.from({ length: 10 }, (_w, wi) => statOf(a.slice(wi * 10, wi * 10 + 10), split, base.mean)));
      cols.push(Array.from({ length: 10 }, (_d, di) => statOf(Array.from({ length: 10 }, (_w, wi) => a[wi * 10 + di]), split, base.mean)));
      baseline.push(base);
    });
    return { cells, rows, cols, baseline };
  };
  const grids = {} as Record<DecileMode, Record<DecileSplit, DecileGrid>>;
  for (const mode of DECILE_MODES) {
    grids[mode] = {} as Record<DecileSplit, DecileGrid>;
    for (const split of DECILE_SPLITS) grids[mode][split] = grid(mode, split);
  }

  return {
    horizons: DECILE_HORIZONS.map((h) => h.label),
    grids,
    obs,
    testStart,
    nTickers,
    nObs,
    current,
  };
}

/** Out-of-sample check for one mode / horizon: Spearman rank correlation of
 *  cell excess between train and test (cells with ≥ minN in both), and the
 *  train's top / bottom cells (by shrunk excess) with their test excess. */
export function trainTestCheck(res: DecileResult, mode: DecileMode, hi: number, minN: number, k = 5) {
  const tr = res.grids[mode].train, te = res.grids[mode].test;
  const bTr = tr.baseline[hi].mean, bTe = te.baseline[hi].mean;
  const pairs: { w: number; d: number; train: number; trainShrunk: number; test: number; testN: number; trainN: number }[] = [];
  for (let w = 0; w < 10; w++)
    for (let d = 0; d < 10; d++) {
      const a = tr.cells[hi][w][d], b = te.cells[hi][w][d];
      if (a.n < minN || b.n < minN) continue;
      pairs.push({ w, d, train: a.mean - bTr, trainShrunk: Number.isFinite(a.shrunk) ? a.shrunk : a.mean - bTr, test: b.mean - bTe, testN: b.n, trainN: a.n });
    }
  const rank = (vals: number[]) => {
    const idx = vals.map((v, i) => [v, i] as [number, number]).sort((x, y) => x[0] - y[0]);
    const r = new Array(vals.length);
    idx.forEach(([, i], k2) => (r[i] = k2));
    return r;
  };
  let rho = NaN;
  if (pairs.length >= 5) {
    const ra = rank(pairs.map((p) => p.train)), rb = rank(pairs.map((p) => p.test));
    const n = pairs.length;
    let d2 = 0;
    for (let i = 0; i < n; i++) d2 += (ra[i] - rb[i]) ** 2;
    rho = 1 - (6 * d2) / (n * (n * n - 1));
  }
  const byTrain = [...pairs].sort((a, b) => b.trainShrunk - a.trainShrunk);
  const top = byTrain.slice(0, k), bottom = byTrain.slice(-k).reverse();
  const avg = (xs: { test: number }[]) => (xs.length ? xs.reduce((s, x) => s + x.test, 0) / xs.length : NaN);
  return { rho, nCells: pairs.length, top, bottom, topTestAvg: avg(top), bottomTestAvg: avg(bottom) };
}
