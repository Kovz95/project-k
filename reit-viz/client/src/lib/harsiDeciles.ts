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
import { harsiCompute, harsiCandleColors } from "@/lib/harsi";
import { weeklyBarsFromDaily, monthlyBarsFromDaily, projectCompletedWeeks, type WeeklyFromDaily } from "@/lib/completedWeeks";

export const HARSI_DECILE_DEFAULTS = {
  candleLength: 14, candleSmoothing: 1, rsiLength: 7, rsiSmoothed: true,
  stochLength: 14, smoothK: 3, smoothD: 3, stochFit: 80,
};

export const DECILE_HORIZONS = [
  { label: "1W", days: 5 }, { label: "2W", days: 10 }, { label: "1M", days: 21 },
  { label: "2M", days: 42 }, { label: "3M", days: 63 }, { label: "6M", days: 126 },
] as const;

/** own = the name's own history · fixed = RSI levels · xs = cross-sectional
 *  (rank among all names of the run on that date, P4). */
export type DecileMode = "own" | "fixed" | "xs";
export const DECILE_MODES: DecileMode[] = ["own", "fixed", "xs"];
export type DecileEvents = "all" | "entries";
/** Cross-sectional deciles need at least this many names on a date. */
export const XS_MIN_NAMES = 10;
/** A cell entry counts only if the name wasn't in that cell during the
 *  previous ENTRY_COOLDOWN bars (one month). */
export const ENTRY_COOLDOWN = 21;
/** The two timeframes a grid crosses, rows × columns (frequency plan F3 #9): weekly × daily (the
 *  original study), monthly × daily, monthly × weekly. Coarse values are the last COMPLETED period;
 *  the 2026-11-19 study found monthly-percentile combos significant. Internally rows stay "w" and
 *  columns "d" whatever the axes. */
export type DecileAxes = "wd" | "md" | "mw";
export const DECILE_AXES: DecileAxes[] = ["wd", "md", "mw"];
export const AXES_NAMES: Record<DecileAxes, { row: string; col: string; r: string; c: string; label: string }> = {
  wd: { row: "weekly", col: "daily", r: "W", c: "D", label: "W×D" },
  md: { row: "monthly", col: "daily", r: "M", c: "D", label: "M×D" },
  mw: { row: "monthly", col: "weekly", r: "M", c: "W", label: "M×W" },
};
export const parseDecileAxes = (v: unknown): DecileAxes => (v === "md" || v === "mw" ? v : "wd");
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
  /** Metric runs (docs/metric-expansion-partial-plan.md P6): closes / highs / lows hold the
   *  METRIC (carried onto price dates, no lookahead) the HARSI RSIs are computed on; this is the
   *  traded price on the same days — every forward return reads it. Absent = price run. */
  priceCloses?: number[];
}

/** The traded price of a decile input: the price array on a metric run, else the closes. */
export const decileTradePrices = (inp: DecileTickerInput): number[] => inp.priceCloses ?? inp.closes;

export interface DecileParams {
  harsi?: Partial<typeof HARSI_DECILE_DEFAULTS>;
  /** Bars of history before own-history deciles count (default 252). */
  minHistory?: number;
  /** Only days inside [startDate, endDate] become observations (indicators use all history). */
  startDate?: string;
  endDate?: string;
  /** First date of the TEST period; default = 60% of the observation date span. */
  testStart?: string;
  /** Weekly value on day t: the last COMPLETED week (default), or the LIVE
   *  in-progress week through t (P4; default HARSI settings only). */
  weeklyMode?: "completed" | "live";
  /** Rows × columns timeframes (default weekly × daily). Live mode applies to W×D only. */
  axes?: DecileAxes;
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
  xs: { w: number; d: number } | null;
  /** Charts HARSI candle colours on the last bar at the Charts settings
   *  (RSI PULLBACK_RSI_LENGTH = 14, not the run's; 1 green / 0 red; weekly =
   *  last completed week). */
  dCol?: 0 | 1 | null;
  wCol?: 0 | 1 | null;
  /** The most recent pullback setup (PULLBACK_RULES on own-history deciles at
   *  RSI 14 — the Universal Screener "HARSI pullback" RSI 14 rule) that fired
   *  within the last PULLBACK_FRESH_BARS bars; barsAgo 0 = last bar. */
  pullback?: { variant: PullbackVariant; barsAgo: number } | null;
}

export interface DecileResult {
  horizons: string[];
  /** Every observation day. */
  grids: Record<DecileMode, Record<DecileSplit, DecileGrid>>;
  /** Only the day a name ENTERS a cell (it was in a different cell the bar before). */
  entryGrids: Record<DecileMode, Record<DecileSplit, DecileGrid>>;
  /** cell index (w*10+d) → observations as flat [tickerIdx, dateIdx, originCell, …]
   *  triples (all split); originCell = the previous cell for an entry, else -1. */
  obs: Record<DecileMode, number[][]>;
  weeklyMode: "completed" | "live";
  /** Rows × columns timeframes of this run. */
  axes: DecileAxes;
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

/** Per cell & horizon: forward returns, calendar block, test flag, entry flag. */
interface Acc { xs: number[]; blk: number[]; test: number[]; ent: number[] }
const newAccGrid = () => DECILE_HORIZONS.map(() => Array.from({ length: 100 }, (): Acc => ({ xs: [], blk: [], test: [], ent: [] })));

const EMPTY: CellStat = { n: 0, mean: NaN, median: NaN, hit: NaN, std: NaN, t: NaN, tc: NaN, blocks: 0, p: NaN, q: NaN, shrunk: NaN, se: NaN };

/** Stats of the observations in `parts` (concatenated) that belong to `split`
 *  (and, with `entriesOnly`, are cell entries); the clustered t tests
 *  mean − `ref` (pass NaN for no test). */
function statOf(parts: Acc[], split: DecileSplit, ref: number, entriesOnly = false): CellStat {
  const xs: number[] = [], blk: number[] = [];
  for (const a of parts)
    for (let i = 0; i < a.xs.length; i++) {
      if (split === "train" && a.test[i]) continue;
      if (split === "test" && !a.test[i]) continue;
      if (entriesOnly && !a.ent[i]) continue;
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

/** Wilder RSI state after every index of `values` (same seeding as lib/harsi
 *  rsiWilder): avgGain / avgLoss, NaN before the seed. */
function wilderState(values: number[], period: number): { ag: number[]; al: number[] } {
  const n = values.length;
  const ag = new Array<number>(n).fill(NaN), al = new Array<number>(n).fill(NaN);
  if (n < period + 1) return { ag, al };
  let sg = 0, sl = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (!Number.isFinite(d)) return { ag, al };
    sg += d > 0 ? d : 0; sl += d < 0 ? -d : 0;
  }
  let g = sg / period, l = sl / period;
  ag[period] = g; al[period] = l;
  for (let i = period + 1; i < n; i++) {
    const d = values[i] - values[i - 1];
    if (!Number.isFinite(d)) break;
    g = (g * (period - 1) + (d > 0 ? d : 0)) / period;
    l = (l * (period - 1) + (d < 0 ? -d : 0)) / period;
    ag[i] = g; al[i] = l;
  }
  return { ag, al };
}

const rsiOf = (g: number, l: number) => (l === 0 ? 100 : 100 - 100 / (1 + g / l));

/** LIVE weekly HARSI RSI on each day (raw 0–100): the in-progress week's
 *  Heikin-Ashi close through day i — (previous week's close + week-so-far
 *  high + low + close) / 4, as lib/harsi builds HA candles with open = prior
 *  close — one Wilder step on top of the last completed week's state. On a
 *  week's last day it equals that week's completed RSI. Default HARSI only
 *  (candleSmoothing 1, smoothed RSI); otherwise null (callers fall back). */
export function liveWeeklyRsi(inp: DecileTickerInput, opts: typeof HARSI_DECILE_DEFAULTS): (number | null)[] | null {
  if ((opts.candleSmoothing ?? 1) > 1 || opts.rsiSmoothed === false) return null;
  const wk = weeklyBarsFromDaily(inp.dates, inp.closes, inp.highs, inp.lows);
  const W = wk.closes.length;
  // Completed weekly HA closes (open = previous week's close; the first bar uses its own close).
  const ha = new Array<number>(W);
  for (let k = 0; k < W; k++) {
    const open = k > 0 ? wk.closes[k - 1] : wk.closes[0];
    ha[k] = (open + wk.highs[k] + wk.lows[k] + wk.closes[k]) / 4;
  }
  const p = opts.rsiLength;
  const st = wilderState(ha, p);
  const n = inp.closes.length;
  const out: (number | null)[] = new Array(n).fill(null);
  let k = -1, hiSoFar = -Infinity, loSoFar = Infinity;
  for (let i = 0; i < n; i++) {
    if (wk.weekOfBar[i] !== k) { k = wk.weekOfBar[i]; hiSoFar = -Infinity; loSoFar = Infinity; }
    if (inp.highs[i] > hiSoFar) hiSoFar = inp.highs[i];
    if (inp.lows[i] < loSoFar) loSoFar = inp.lows[i];
    if (k < 1) continue;
    const g0 = st.ag[k - 1], l0 = st.al[k - 1];
    if (!Number.isFinite(g0) || !Number.isFinite(l0)) continue;
    const haLive = (wk.closes[k - 1] + hiSoFar + loSoFar + inp.closes[i]) / 4;
    const d = haLive - ha[k - 1];
    const g = (g0 * (p - 1) + (d > 0 ? d : 0)) / p;
    const l = (l0 * (p - 1) + (d < 0 ? -d : 0)) / p;
    out[i] = rsiOf(g, l);
  }
  return out;
}

/** Per-name HARSI RSI series: daily, and weekly (last completed week, or the
 *  live in-progress week), raw 0–100. */
export function harsiDailyWeekly(
  inp: DecileTickerInput, opts: typeof HARSI_DECILE_DEFAULTS, weeklyMode: "completed" | "live" = "completed",
): { d: (number | null)[]; w: (number | null)[]; weeklyMode: "completed" | "live" } {
  const dOut = harsiCompute(inp.closes, inp.highs, inp.lows, opts);
  const d = (dOut.rsi ?? []).map((x: number | null) => rawRsi(x, opts.stochFit));
  if (weeklyMode === "live") {
    const live = liveWeeklyRsi(inp, opts);
    if (live) return { d, w: live, weeklyMode: "live" };
  }
  const wk = weeklyBarsFromDaily(inp.dates, inp.closes, inp.highs, inp.lows);
  const wOut = harsiCompute(wk.closes, wk.highs, wk.lows, opts);
  const w = projectCompletedWeeks((wOut.rsi ?? []).map((x: number | null) => rawRsi(x, opts.stochFit)), wk);
  return { d, w, weeklyMode: "completed" };
}

/** Per-name rows / columns RSI series on the daily index for any axes: "w" = the rows' timeframe,
 *  "d" = the columns'. Monthly and weekly-as-columns are the last COMPLETED month / week. */
export function harsiAxesSeries(
  inp: DecileTickerInput, opts: typeof HARSI_DECILE_DEFAULTS, axes: DecileAxes = "wd", weeklyMode: "completed" | "live" = "completed",
): { d: (number | null)[]; w: (number | null)[]; weeklyMode: "completed" | "live" } {
  if (axes === "wd") return harsiDailyWeekly(inp, opts, weeklyMode);
  const completed = (bars: WeeklyFromDaily) =>
    projectCompletedWeeks((harsiCompute(bars.closes, bars.highs, bars.lows, opts).rsi ?? []).map((x: number | null) => rawRsi(x, opts.stochFit)), bars);
  const w = completed(monthlyBarsFromDaily(inp.dates, inp.closes, inp.highs, inp.lows));
  const d = axes === "md"
    ? (harsiCompute(inp.closes, inp.highs, inp.lows, opts).rsi ?? []).map((x: number | null) => rawRsi(x, opts.stochFit))
    : completed(weeklyBarsFromDaily(inp.dates, inp.closes, inp.highs, inp.lows));
  return { d, w, weeklyMode: "completed" };
}

export interface HarsiCellSeries {
  dates: string[];
  /** Raw 0–100 RSIs per day. */
  wRsi: (number | null)[];
  dRsi: (number | null)[];
  /** Deciles 0–9 per day (null before enough history / no value). */
  own: { w: (number | null)[]; d: (number | null)[] };
  fixed: { w: (number | null)[]; d: (number | null)[] };
}

/** One name's weekly / daily HARSI RSI and its own-history + fixed deciles per
 *  day — the shared per-name building block for the nightly alert, the
 *  Universal Screener signal and the Charts indicator (cross-sectional
 *  deciles need the whole universe, so they're not here). */
export function harsiCellSeries(
  inp: DecileTickerInput,
  o: { harsi?: Partial<typeof HARSI_DECILE_DEFAULTS>; minHistory?: number; weeklyMode?: "completed" | "live"; axes?: DecileAxes } = {},
): HarsiCellSeries {
  const opts = { ...HARSI_DECILE_DEFAULTS, ...(o.harsi ?? {}) };
  const { d, w } = harsiAxesSeries(inp, opts, o.axes ?? "wd", o.weeklyMode ?? "completed");
  const minHistory = o.minHistory ?? 252;
  return {
    dates: inp.dates, wRsi: w, dRsi: d,
    own: { w: ownHistoryDeciles(w, minHistory), d: ownHistoryDeciles(d, minHistory) },
    fixed: { w: w.map(fixedDecile), d: d.map(fixedDecile) },
  };
}

// ── HARSI candle colour + pullback setups (docs/harsi-mtf-study-results.md §5) ──

/** The Charts HARSI settings for an RSI length (indicatorRegistry
 *  harsiOptsFromParams with its defaults: candle length = RSI length). */
export const chartsHarsiOpts = (rsiLength: number): typeof HARSI_DECILE_DEFAULTS =>
  ({ ...HARSI_DECILE_DEFAULTS, rsiLength, candleLength: rsiLength });

export interface HarsiCandleSeries {
  /** Charts candle colour per day (1 green / 0 red / null): the daily candle,
   *  and the last COMPLETED week's candle (each day of a week sees the
   *  previous week, as projectCompletedWeeks — no lookahead). */
  dCol: (0 | 1 | null)[];
  wCol: (0 | 1 | null)[];
  /** +1 green / −1 red flip, else 0: daily on the bar the candle flips;
   *  weekly on the FIRST day the flipped week is visible (the next week's
   *  first bar). */
  dFlip: Int8Array;
  wFlip: Int8Array;
}

/** Daily + weekly HARSI candle colours and flips for one name. `dRaw` = the
 *  daily HARSI RSI if already computed (raw or centred — colour is scale-free). */
export function harsiCandleSeries(inp: DecileTickerInput, opts: typeof HARSI_DECILE_DEFAULTS, dRaw?: (number | null)[]): HarsiCandleSeries {
  const n = inp.closes.length;
  const dCol = harsiCandleColors(dRaw ?? harsiCompute(inp.closes, inp.highs, inp.lows, opts).rsi ?? []);
  const wk = weeklyBarsFromDaily(inp.dates, inp.closes, inp.highs, inp.lows);
  const wColBars = harsiCandleColors(harsiCompute(wk.closes, wk.highs, wk.lows, opts).rsi ?? []);
  const wCol = projectCompletedWeeks(wColBars, wk) as (0 | 1 | null)[];
  const dFlip = new Int8Array(n), wFlip = new Int8Array(n);
  for (let i = 1; i < n; i++) {
    const a = dCol[i - 1], b = dCol[i];
    if (a === 0 && b === 1) dFlip[i] = 1; else if (a === 1 && b === 0) dFlip[i] = -1;
  }
  for (let i = 0; i < n; i++) {
    // Week visible on day i (the completed one); a flip shows on its first day.
    const k = wk.oneBarPerWeek ? i : wk.weekOfBar[i] - 1;
    const firstDay = wk.oneBarPerWeek || i === 0 || wk.weekOfBar[i - 1] !== wk.weekOfBar[i];
    if (!firstDay || k < 1) continue;
    const a = wColBars[k - 1], b = wColBars[k];
    if (a === 0 && b === 1) wFlip[i] = 1; else if (a === 1 && b === 0) wFlip[i] = -1;
  }
  return { dCol, wCol, dFlip, wFlip };
}

/** The two pullback setups from the 2026-11-19 study (long, vs peers;
 *  docs/harsi-mtf-study-results.md §5–6, numbers under this app's timing):
 *  - wred:  weekly candle turns RED while the weekly HARSI RSI is in its top
 *    fifth (own-history decile D9–D10) — a pause in a hot name. Robust:
 *    +42 bp / 1M at RSI 14, +70 at RSI 7, positive since 2021.
 *  - dflip: daily candle turns GREEN while the daily is cooled (D1–D4) and
 *    the weekly is hot (D7–D10). Weaker: +34 bp (t 1.6) at RSI 14, none at 7.
 *  Deciles are 0-based (0 = D1). */
export type PullbackVariant = "dflip" | "wred";
export interface PullbackRule { variant: PullbackVariant; dLo: number; dHi: number; wLo: number; wHi: number }
export const PULLBACK_RULES: Record<PullbackVariant, PullbackRule> = {
  dflip: { variant: "dflip", dLo: 0, dHi: 3, wLo: 6, wHi: 9 },
  wred: { variant: "wred", dLo: 0, dHi: 9, wLo: 8, wHi: 9 },
};
export const PULLBACK_LABEL: Record<PullbackVariant, string> = {
  dflip: "Daily green flip · daily cooled D1–D4 · weekly hot D7–D10",
  wred: "Weekly red flip · weekly top fifth D9–D10",
};

/** Bar indices where a pullback setup fires (flip bar, deciles read on that bar). */
export function pullbackEvents(c: HarsiCandleSeries, own: { w: (number | null)[]; d: (number | null)[] }, rule: PullbackRule): number[] {
  const out: number[] = [];
  const inR = (v: number | null | undefined, lo: number, hi: number) => v != null && v >= lo && v <= hi;
  if (rule.variant === "wred") {
    for (let i = 0; i < c.wFlip.length; i++) if (c.wFlip[i] === -1 && inR(own.w[i], rule.wLo, rule.wHi)) out.push(i);
  } else {
    for (let i = 0; i < c.dFlip.length; i++) if (c.dFlip[i] === 1 && inR(own.d[i], rule.dLo, rule.dHi) && inR(own.w[i], rule.wLo, rule.wHi)) out.push(i);
  }
  return out;
}

export interface HarsiPullbackSeries extends HarsiCellSeries, HarsiCandleSeries {}

/** One name's deciles + candles at the Charts HARSI settings for `rsiLength`
 *  — the Universal Screener "HARSI pullback" signal's per-name series. */
export function harsiPullbackSeries(inp: DecileTickerInput, rsiLength = 14, minHistory = 252): HarsiPullbackSeries {
  const opts = chartsHarsiOpts(rsiLength);
  const cells = harsiCellSeries(inp, { harsi: opts, minHistory, weeklyMode: "completed" });
  return { ...cells, ...harsiCandleSeries(inp, opts, cells.dRsi) };
}

/** How many bars back the Today table still shows a pullback setup as live. */
export const PULLBACK_FRESH_BARS = 5;
/** RSI length of the Today table's candles + pullback setups (the Charts HARSI default). */
export const PULLBACK_RSI_LENGTH = 14;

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

/** Cross-sectional deciles: on each date, each name's value ranked among all
 *  names with a value that date (ties half), ≥ XS_MIN_NAMES names. */
function crossSectionalDeciles(series: { dates: string[]; v: (number | null)[] }[]): (number | null)[][] {
  const byDate = new Map<string, { s: number; i: number; v: number }[]>();
  series.forEach((ser, s) => {
    for (let i = 0; i < ser.v.length; i++) {
      const v = ser.v[i];
      if (v == null || !Number.isFinite(v)) continue;
      const key = ser.dates[i];
      let arr = byDate.get(key);
      if (!arr) { arr = []; byDate.set(key, arr); }
      arr.push({ s, i, v });
    }
  });
  const out = series.map((ser) => new Array<number | null>(ser.v.length).fill(null));
  for (const arr of byDate.values()) {
    const m = arr.length;
    if (m < XS_MIN_NAMES) continue;
    arr.sort((a, b) => a.v - b.v);
    let j = 0;
    while (j < m) {
      let k = j;
      while (k + 1 < m && arr[k + 1].v === arr[j].v) k++;
      const pct = (j + (k - j + 1) / 2) / m; // ties: midpoint rank
      const dec = Math.max(0, Math.min(9, Math.floor(pct * 10)));
      for (let t = j; t <= k; t++) out[arr[t].s][arr[t].i] = dec;
      j = k + 1;
    }
  }
  return out;
}

export function runHarsiDeciles(inputs: DecileTickerInput[], params: DecileParams = {}): DecileResult {
  const opts = { ...HARSI_DECILE_DEFAULTS, ...(params.harsi ?? {}) };
  const minHistory = params.minHistory ?? 252;
  const start = params.startDate ?? "";
  const end = params.endDate ?? "9999";
  const testStart = params.testStart || autoTestStart(inputs, start, end);
  const axes = parseDecileAxes(params.axes);
  const wantLive = params.weeklyMode === "live" && axes === "wd";
  const newObs = () => Array.from({ length: 100 }, () => [] as number[]);
  const acc: Record<DecileMode, Acc[][]> = { own: newAccGrid(), fixed: newAccGrid(), xs: newAccGrid() };
  const obs: Record<DecileMode, number[][]> = { own: newObs(), fixed: newObs(), xs: newObs() };
  const current: DecileCurrent[] = [];
  let nObs = 0;
  let nTickers = 0;
  let usedMode: "completed" | "live" = wantLive ? "live" : "completed";

  // Pass 1: per-name RSIs and per-name deciles.
  const per = inputs.map((inp) => {
    const n = inp.closes.length;
    if (n < 60 || inp.dates.length !== n) return null;
    const r = harsiAxesSeries(inp, opts, axes, wantLive ? "live" : "completed");
    if (wantLive && r.weeklyMode !== "live") usedMode = "completed";
    // Candles + pullback setups at the CHARTS HARSI settings (RSI 14), whatever the
    // run's RSI: the colours then match the Charts candles, and the daily-flip setup
    // has no edge at RSI 7 (docs/harsi-mtf-study-results.md §6). Weekly × daily only —
    // the setups are defined on those two timeframes.
    const pb = axes === "wd" ? harsiPullbackSeries(inp, PULLBACK_RSI_LENGTH, minHistory) : null;
    return {
      d: r.d, w: r.w,
      candles: pb as HarsiCandleSeries | null,
      pbOwn: pb?.own ?? null,
      dec: {
        own: { w: ownHistoryDeciles(r.w, minHistory), d: ownHistoryDeciles(r.d, minHistory) },
        fixed: { w: r.w.map(fixedDecile), d: r.d.map(fixedDecile) },
        xs: { w: [] as (number | null)[], d: [] as (number | null)[] },
      } as Record<DecileMode, { w: (number | null)[]; d: (number | null)[] }>,
    };
  });
  // Pass 2: cross-sectional deciles across the run's names, date by date.
  const live = per.map((p, ti) => (p ? { ti, p } : null)).filter((x): x is { ti: number; p: NonNullable<(typeof per)[number]> } => !!x);
  const xsW = crossSectionalDeciles(live.map(({ ti, p }) => ({ dates: inputs[ti].dates, v: p.w })));
  const xsD = crossSectionalDeciles(live.map(({ ti, p }) => ({ dates: inputs[ti].dates, v: p.d })));
  live.forEach(({ p }, k) => { p.dec.xs = { w: xsW[k], d: xsD[k] }; });

  // Pass 3: observations (with cell entries and their origin cell).
  inputs.forEach((inp, ti) => {
    const p = per[ti];
    if (!p) return;
    const n = inp.closes.length;
    const prevCell: Record<DecileMode, number> = { own: -1, fixed: -1, xs: -1 };
    // Bar index each cell was last occupied (per mode), for fresh entries.
    const lastSeen: Record<DecileMode, Int32Array> = { own: new Int32Array(100).fill(-1e9), fixed: new Int32Array(100).fill(-1e9), xs: new Int32Array(100).fill(-1e9) };
    let used = false;
    // Forward returns on PRICE (a metric run's closes are the metric).
    const px = decileTradePrices(inp);
    for (let i = 0; i < n; i++) {
      const date = inp.dates[i];
      const inRange = date >= start && date <= end;
      const c0 = px[i];
      const isTest = testStart && date >= testStart ? 1 : 0;
      for (const mode of DECILE_MODES) {
        const wd = p.dec[mode].w[i], dd = p.dec[mode].d[i];
        if (wd == null || dd == null) { prevCell[mode] = -1; continue; }
        const cell = wd * 10 + dd;
        const origin = prevCell[mode];
        // FRESH entry: in a different cell the bar before AND not in this cell
        // at any point in the previous ENTRY_COOLDOWN bars (daily RSI 7 flips
        // cells almost daily, so a bare cell change is ~65% of all days).
        const isEntry = origin >= 0 && origin !== cell && i - lastSeen[mode][cell] > ENTRY_COOLDOWN ? 1 : 0;
        prevCell[mode] = cell;
        lastSeen[mode][cell] = i;
        if (!inRange || !(c0 > 0)) continue;
        let any = false;
        DECILE_HORIZONS.forEach((h, hi) => {
          const j = i + h.days;
          if (j >= n) return;
          const c1 = px[j];
          if (!(c1 > 0)) return;
          const a = acc[mode][hi][cell];
          a.xs.push(c1 / c0 - 1);
          a.blk.push(blockOf(date, h.days));
          a.test.push(isTest);
          a.ent.push(isEntry);
          any = true;
        });
        if (any) {
          obs[mode][cell].push(ti, i, isEntry ? origin : -1);
          if (mode === "own") nObs++;
          used = true;
        }
      }
    }
    if (used) nTickers++;
    const last = n - 1;
    const pair = (mode: DecileMode) => {
      const a = p.dec[mode].w[last], b = p.dec[mode].d[last];
      return a == null || b == null ? null : { w: a, d: b };
    };
    // Latest pullback setup still fresh on the last bar — the Universal
    // Screener's RSI 14 rule exactly (completed weeks, own-history deciles).
    let pullback: DecileCurrent["pullback"] = null;
    if (p.candles && p.pbOwn) for (const v of ["dflip", "wred"] as PullbackVariant[]) {
      const ev = pullbackEvents(p.candles, p.pbOwn, PULLBACK_RULES[v]);
      const at = ev.length ? ev[ev.length - 1] : -1;
      if (at >= 0 && last - at <= PULLBACK_FRESH_BARS && (!pullback || last - at < pullback.barsAgo)) pullback = { variant: v, barsAgo: last - at };
    }
    current.push({
      ticker: inp.ticker, date: inp.dates[last], wRsi: p.w[last], dRsi: p.d[last], own: pair("own"), fixed: pair("fixed"), xs: pair("xs"),
      dCol: p.candles ? p.candles.dCol[last] : null, wCol: p.candles ? p.candles.wCol[last] : null, pullback,
    });
  });

  const grid = (mode: DecileMode, split: DecileSplit, entriesOnly: boolean): DecileGrid => {
    const cells: CellStat[][][] = [], rows: CellStat[][] = [], cols: CellStat[][] = [], baseline: CellStat[] = [];
    DECILE_HORIZONS.forEach((_, hi) => {
      const a = acc[mode][hi];
      // The baseline stays "every observation day" so entries are judged
      // against the same unconditional return as the all-days grid.
      const base = statOf(a, split, NaN);
      const g = Array.from({ length: 10 }, (_w, wi) => Array.from({ length: 10 }, (_d, di) => statOf([a[wi * 10 + di]], split, base.mean, entriesOnly)));
      finishGrid(g, base);
      cells.push(g);
      rows.push(Array.from({ length: 10 }, (_w, wi) => statOf(a.slice(wi * 10, wi * 10 + 10), split, base.mean, entriesOnly)));
      cols.push(Array.from({ length: 10 }, (_d, di) => statOf(Array.from({ length: 10 }, (_w, wi) => a[wi * 10 + di]), split, base.mean, entriesOnly)));
      baseline.push(base);
    });
    return { cells, rows, cols, baseline };
  };
  const build = (entriesOnly: boolean) => {
    const out = {} as Record<DecileMode, Record<DecileSplit, DecileGrid>>;
    for (const mode of DECILE_MODES) {
      out[mode] = {} as Record<DecileSplit, DecileGrid>;
      for (const split of DECILE_SPLITS) out[mode][split] = grid(mode, split, entriesOnly);
    }
    return out;
  };

  return {
    horizons: DECILE_HORIZONS.map((h) => h.label),
    grids: build(false),
    entryGrids: build(true),
    obs,
    weeklyMode: usedMode,
    axes,
    testStart,
    nTickers,
    nObs,
    current,
  };
}

/** Out-of-sample check for one mode / horizon: Spearman rank correlation of
 *  cell excess between train and test (cells with ≥ minN in both), and the
 *  train's top / bottom cells (by shrunk excess) with their test excess. */
export function trainTestCheck(res: DecileResult, mode: DecileMode, hi: number, minN: number, k = 5, events: DecileEvents = "all") {
  const G = events === "entries" ? res.entryGrids : res.grids;
  const tr = G[mode].train, te = G[mode].test;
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

/** The Today table: every name's current cell under `mode`, with that cell's history from the
 *  chosen split (All / Train / Test — the page's switch) and excess vs the same split's baseline.
 *  Sorted best excess first; cells under `minN` get excess NaN (sink to the bottom). */
export function todayCells(res: DecileResult, mode: DecileMode, split: DecileSplit, hi: number, minN: number, events: DecileEvents = "all") {
  const g = (events === "entries" ? res.entryGrids : res.grids)[mode][split];
  const base = g.baseline[hi];
  return res.current
    .map((c) => {
      const pos = c[mode];
      const cell = pos ? g.cells[hi][pos.w][pos.d] : null;
      return { ...c, pos, cell, excess: cell && cell.n >= minN ? cell.mean - base.mean : NaN };
    })
    .sort((a, b) => (Number.isFinite(b.excess) ? b.excess : -Infinity) - (Number.isFinite(a.excess) ? a.excess : -Infinity));
}
