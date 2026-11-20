// N×N correlation for a group run (docs/group-scope-plan.md §2.6). Differs from
// computeMatrixFromSeries in the ways a global group needs:
//   - pairwise overlap, not one common date set: a single recent listing or a
//     market holiday would otherwise shrink every cell;
//   - typed arrays and flat output, because 1,500 names as DataPoint objects
//     exhaust a tab;
//   - nothing is trimmed. A pair without enough overlap is NaN and reported.
// Workbook-only runs keep the old kernel, so their numbers can't move.
import { normalCDF } from "@/lib/corrMatrixMath";

export interface GroupSeries {
  label: string;
  dates: string[];
  values: ArrayLike<number>;
}

export interface GroupMatrixOpts {
  mode: string;
  window: number;
  lagBars: number;
  /** Weekly lines every market up on Fridays, which daily bars can't do. */
  freq?: "daily" | "weekly" | "monthly";
  /** Yields to the event loop and reports progress between row blocks. */
  onRow?: (done: number, total: number) => Promise<void> | void;
}

export interface TopPair { a: number; b: number; rho: number; n: number }

export interface GroupMatrixResult {
  labels: string[];
  /** Row-major, N×N. NaN = too little overlap. */
  flat: Float32Array;
  /** Row-major, N×N, autocorrelation-adjusted p-values. Empty past P_VALUE_NAMES. */
  pFlat: Float32Array;
  /** Overlapping observations per cell, row-major. */
  nFlat: Uint16Array;
  /** Per name: mean ρ against the rest. */
  avg: Float32Array;
  avgAll: number;
  topPositive: TopPair[];
  topNegative: TopPair[];
  /** Names with too little data in the window to correlate. */
  tooShort: string[];
  observations: number;
  dateRange: { from: string; to: string };
  mode: string;
}

const MIN_OVERLAP = 10;
const TOP = 200;
/** Only the table view shows p-values, and it stops here. Past it they'd cost 4 bytes a cell for nothing. */
export const P_VALUE_NAMES = 80;

function keepTop(list: TopPair[], p: TopPair, better: (x: TopPair, y: TopPair) => boolean): void {
  if (list.length === TOP && !better(p, list[TOP - 1])) return;
  let i = list.length;
  while (i > 0 && better(p, list[i - 1])) i--;
  list.splice(i, 0, p);
  if (list.length > TOP) list.pop();
}

/** Lag-1 autocorrelation over a series' valid points. */
function lag1(x: Float64Array): number {
  let n = 0, s = 0;
  for (let i = 0; i < x.length; i++) if (x[i] === x[i]) { s += x[i]; n++; }
  if (n < 3) return 0;
  const m = s / n;
  let num = 0, den = 0, prev = NaN;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    if (v !== v) { prev = NaN; continue; }
    den += (v - m) * (v - m);
    if (prev === prev) num += (v - m) * (prev - m);
    prev = v;
  }
  return den === 0 ? 0 : num / den;
}

function pValue(rho: number, n: number, rhoA: number, rhoB: number): number {
  const denom = 1 + rhoA * rhoB;
  const nEff = denom === 0 ? n : Math.max(3, Math.round((n * (1 - rhoA * rhoB)) / denom));
  const r2 = rho * rho;
  const t = r2 >= 1 ? 0 : rho * Math.sqrt((nEff - 2) / (1 - r2));
  return 2 * (1 - normalCDF(Math.abs(t)));
}

/** Friday of a date's week; a weekend bar folds back to the Friday before. */
export function weekEnding(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const day = d.getUTCDay();
  const shift = day === 6 ? -1 : day === 0 ? -2 : 5 - day;
  return new Date(d.getTime() + shift * 86400000).toISOString().slice(0, 10);
}

/** Last calendar day of a date's month (every exchange's month-end bar lands on one date). */
export function monthEnding(iso: string): string {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Last bar of each month, dated that month's last calendar day. */
export function toMonthly(s: GroupSeries): GroupSeries {
  const dates: string[] = [];
  const values: number[] = [];
  for (let i = 0; i < s.dates.length; i++) {
    const v = s.values[i];
    if (!(v === v)) continue;
    const m = monthEnding(s.dates[i]);
    if (dates[dates.length - 1] === m) values[values.length - 1] = v;
    else { dates.push(m); values.push(v); }
  }
  return { label: s.label, dates, values };
}

/** Last bar of each week, dated that week's Friday. */
export function toWeekly(s: GroupSeries): GroupSeries {
  const dates: string[] = [];
  const values: number[] = [];
  for (let i = 0; i < s.dates.length; i++) {
    const v = s.values[i];
    if (!(v === v)) continue;
    const w = weekEnding(s.dates[i]);
    if (dates[dates.length - 1] === w) values[values.length - 1] = v;
    else { dates.push(w); values.push(v); }
  }
  return { label: s.label, dates, values };
}

export async function computeGroupMatrix(seriesIn: GroupSeries[], opts: GroupMatrixOpts): Promise<GroupMatrixResult> {
  const { mode, window, lagBars, onRow, freq = "daily" } = opts;
  const series = freq === "weekly" ? seriesIn.map(toWeekly) : freq === "monthly" ? seriesIn.map(toMonthly) : seriesIn;
  const lag = Math.round(lagBars) || 0;
  const lagAbs = Math.abs(lag);
  const N = series.length;

  // One axis: the union of every name's dates, cut to the window.
  const seen = new Set<string>();
  for (const s of series) for (const d of s.dates) seen.add(d);
  const axis = [...seen].sort().slice(-(window + lagAbs));
  const T = axis.length;
  const at = new Map(axis.map((d, i) => [d, i] as const));

  // Per name, on the axis. A return runs from the name's own previous bar, so a
  // local holiday doesn't lose the next day's move. Axis position 0 has none,
  // matching the old kernel's window − 1 observations.
  const rows: Float64Array[] = new Array(N);
  const tooShort: string[] = [];
  for (let i = 0; i < N; i++) {
    const row = new Float64Array(T).fill(NaN);
    const { dates, values } = series[i];
    let prev = NaN, valid = 0;
    for (let k = 0; k < dates.length; k++) {
      const v = values[k];
      if (!(v === v)) continue;
      const t = at.get(dates[k]);
      if (t !== undefined) {
        let out = NaN;
        if (mode === "levels") out = v;
        else if (t > 0 && prev === prev) {
          if (mode === "returns") out = v > 0 && prev > 0 ? Math.log(v / prev) : NaN;
          else out = v - prev;
        }
        if (out === out) { row[t] = out; valid++; }
      }
      prev = v;
    }
    rows[i] = row;
    if (valid < MIN_OVERLAP) tooShort.push(series[i].label);
  }
  const rho1 = rows.map(lag1);

  const flat = new Float32Array(N * N).fill(NaN);
  const keepP = N <= P_VALUE_NAMES;
  const pFlat = new Float32Array(keepP ? N * N : 0).fill(1);
  const nFlat = new Uint16Array(N * N);
  const positive: TopPair[] = [];
  const negative: TopPair[] = [];

  const cell = (x: Float64Array, y: Float64Array): { rho: number; n: number } => {
    // Row series at t, column series at t − lag.
    const from = lag > 0 ? lag : 0;
    const to = lag < 0 ? T + lag : T;
    let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    for (let t = from; t < to; t++) {
      const a = x[t], b = y[t - lag];
      if (a !== a || b !== b) continue;
      n++; sx += a; sy += b; sxx += a * a; syy += b * b; sxy += a * b;
    }
    if (n < MIN_OVERLAP) return { rho: NaN, n };
    const vx = sxx - (sx * sx) / n, vy = syy - (sy * sy) / n;
    const den = Math.sqrt(vx * vy);
    return { rho: den > 0 ? (sxy - (sx * sy) / n) / den : NaN, n };
  };

  for (let i = 0; i < N; i++) {
    const js = lag === 0 ? i : 0; // a lagged matrix isn't symmetric
    for (let j = js; j < N; j++) {
      if (i === j && lag === 0) {
        flat[i * N + i] = 1;
        if (keepP) pFlat[i * N + i] = 0;
        continue;
      }
      const { rho, n } = cell(rows[i], rows[j]);
      flat[i * N + j] = rho;
      nFlat[i * N + j] = Math.min(n, 65535);
      if (lag === 0) {
        flat[j * N + i] = rho;
        nFlat[j * N + i] = nFlat[i * N + j];
      }
      if (keepP) {
        const p = rho === rho ? pValue(rho, n, rho1[i], rho1[j]) : 1;
        pFlat[i * N + j] = p;
        if (lag === 0) pFlat[j * N + i] = p;
      }
      if (rho === rho && i !== j && (lag !== 0 || i < j)) {
        const pair = { a: i, b: j, rho, n };
        keepTop(positive, pair, (x, y) => x.rho > y.rho);
        keepTop(negative, pair, (x, y) => x.rho < y.rho);
      }
    }
    if (onRow && i % 16 === 15) await onRow(i + 1, N);
  }

  const avg = new Float32Array(N);
  let total = 0, counted = 0;
  for (let i = 0; i < N; i++) {
    let s = 0, c = 0;
    for (let j = 0; j < N; j++) {
      const v = flat[i * N + j];
      if (i !== j && v === v) { s += v; c++; }
    }
    avg[i] = c ? s / c : NaN;
    if (c) { total += s / c; counted++; }
  }

  return {
    labels: series.map((s) => s.label),
    flat, pFlat, nFlat, avg,
    avgAll: counted ? total / counted : NaN,
    topPositive: positive,
    topNegative: negative,
    tooShort,
    observations: Math.max(0, (mode === "levels" ? T : T - 1) - lagAbs),
    dateRange: { from: axis[0] ?? "", to: axis[T - 1] ?? "" },
    mode,
  };
}
