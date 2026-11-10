// HARSI RSI weekly × daily decile study (docs/harsi-decile-plan.md P1).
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
}

export interface CellStat {
  n: number;
  mean: number;
  median: number;
  hit: number;
  std: number;
  /** Naive t of the mean (overlapping windows inflate it — P3 adds an adjusted t). */
  t: number;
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
  /** cell index (w*10+d) → observations as flat [tickerIdx, dateIdx, …] pairs */
  obs: number[][];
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
  grids: Record<DecileMode, DecileGrid>;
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

interface Acc { xs: number[] }
const newAccGrid = () => DECILE_HORIZONS.map(() => Array.from({ length: 100 }, (): Acc => ({ xs: [] })));

function stat(xs: number[]): CellStat {
  const n = xs.length;
  if (!n) return { n: 0, mean: NaN, median: NaN, hit: NaN, std: NaN, t: NaN };
  let s = 0, hits = 0;
  for (const x of xs) { s += x; if (x > 0) hits++; }
  const mean = s / n;
  let ss = 0;
  for (const x of xs) ss += (x - mean) * (x - mean);
  const std = n > 1 ? Math.sqrt(ss / (n - 1)) : 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const median = n % 2 ? sorted[n >> 1] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  return { n, mean, median, hit: hits / n, std, t: std > 0 ? mean / (std / Math.sqrt(n)) : NaN };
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

export function runHarsiDeciles(inputs: DecileTickerInput[], params: DecileParams = {}): DecileResult {
  const opts = { ...HARSI_DECILE_DEFAULTS, ...(params.harsi ?? {}) };
  const minHistory = params.minHistory ?? 252;
  const start = params.startDate ?? "";
  const end = params.endDate ?? "9999";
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
          acc[mode][hi][cell].xs.push(c1 / c0 - 1);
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

  const grid = (mode: DecileMode): DecileGrid => {
    const cells: CellStat[][][] = [], rows: CellStat[][] = [], cols: CellStat[][] = [], baseline: CellStat[] = [];
    DECILE_HORIZONS.forEach((_, hi) => {
      const a = acc[mode][hi];
      cells.push(Array.from({ length: 10 }, (_w, wi) => Array.from({ length: 10 }, (_d, di) => stat(a[wi * 10 + di].xs))));
      rows.push(Array.from({ length: 10 }, (_w, wi) => stat(a.slice(wi * 10, wi * 10 + 10).flatMap((c) => c.xs))));
      cols.push(Array.from({ length: 10 }, (_d, di) => stat(Array.from({ length: 10 }, (_w, wi) => a[wi * 10 + di].xs).flat())));
      baseline.push(stat(a.flatMap((c) => c.xs)));
    });
    return { cells, rows, cols, baseline, obs: obs[mode] };
  };

  return {
    horizons: DECILE_HORIZONS.map((h) => h.label),
    grids: { own: grid("own"), fixed: grid("fixed") },
    nTickers,
    nObs,
    current,
  };
}
