// Path charts for Event Lab › Performance (docs/perf-path-charts-plan.md P0).
//
// Every Performance table is end-point numbers. This module builds the PATH
// behind each number, priced EXACTLY like the table, so a path's last point
// equals the cell:
//   Periods / Quarterly / Monthly / Seasonal — the server's rules
//     (server/routes.ts perfFindDateIdx: last date ≤ target; perfReturn: start
//     close searched forward ≤ 20 bars, end close backward ≤ 20 bars).
//   Event Returns — the client's fillEventStats rules (event on/after the
//     date, ≤ 3-bar searches, post windows k bars after the event close).
//
// Index-based: closes live on a date axis as a Float64Array (NaN = no close),
// the shape both the server's closeMap and the client's index maps reduce to.
import { periodStartDate } from "./periodStart";
import { seasonalWindowPaths, isoAddDays } from "./seasonalScan";

// Metric runs (docs/metric-expansion-plan.md M2): every builder takes an optional change
// rule. Absent / pct = price (the exact old arithmetic); level = (b − a) × scale in the
// metric's unit, values ≤ 0 allowed, and calendar sparklines chain by ADDING segments.
export interface PathChange { mode: "pct" | "level"; scale: number }
const lvlOf = (ch?: PathChange | null): number | null => (ch && ch.mode === "level" ? ch.scale : null);

export interface PathInstance {
  /** "2019", "2024-07-30", … */
  label: string;
  points: number[];
  final: number;
  /** In progress (this year's open quarter / month / window). */
  live?: boolean;
}
export interface PathSet {
  title: string;
  /** Label per point index (same length as every instance's points). */
  xLabels: string[];
  /** Index of the reference point (event day 0); undefined = the first point. */
  zeroIndex?: number;
  instances: PathInstance[];
  /** Point-wise mean of the finished instances (its last point = the table's average). */
  mean: number[];
  /** Vertical markers (period starts, max / min touch). */
  marks?: Array<{ index: number; label: string }>;
}

// ── Pricing primitives (server rules) ───────────────────────────────────────
/** Last index whose date ≤ target, −1 if none (server perfFindDateIdx). */
export function findIdx(dates: readonly string[], target: string): number {
  let lo = 0, hi = dates.length - 1, best = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (dates[mid] <= target) { best = mid; lo = mid + 1; } else hi = mid - 1; }
  return best;
}
const fwd = (c: Float64Array, i: number, n = 20) => { for (let k = Math.max(0, i); k <= Math.min(c.length - 1, i + n); k++) if (Number.isFinite(c[k])) return k; return -1; };
const back = (c: Float64Array, i: number, n = 20) => { for (let k = Math.min(c.length - 1, i); k >= Math.max(0, i - n); k--) if (Number.isFinite(c[k])) return k; return -1; };

/** Server perfReturn(fromIdx, toIdx) in %, or null. */
export function perfReturnIdx(c: Float64Array, fromIdx: number, toIdx: number, ch?: PathChange | null): number | null {
  const s = fwd(c, fromIdx), e = back(c, toIdx);
  const lv = lvlOf(ch);
  if (lv !== null) return s < 0 || e < 0 ? null : (c[e] - c[s]) * lv;
  if (s < 0 || e < 0 || c[s] === 0) return null;
  return ((c[e] - c[s]) / c[s]) * 100;
}

/** Cumulative % from the perfReturn start close through toIdx (one point per
 *  bar, last close carried over gaps). Last point = perfReturnIdx(from, to). */
export function cumPath(c: Float64Array, fromIdx: number, toIdx: number, ch?: PathChange | null): number[] | null {
  const s = fwd(c, fromIdx), fin = perfReturnIdx(c, fromIdx, toIdx, ch);
  if (s < 0 || fin === null || toIdx < s) return null;
  const out: number[] = []; let last = c[s];
  const lv = lvlOf(ch);
  if (lv !== null) for (let i = s; i <= toIdx; i++) { if (Number.isFinite(c[i])) last = c[i]; out.push((last - c[s]) * lv); }
  else for (let i = s; i <= toIdx; i++) { if (Number.isFinite(c[i])) last = c[i]; out.push(((last - c[s]) / c[s]) * 100); }
  out[out.length - 1] = fin;
  return out;
}

/** n points along a path by fractional position (first and last exact). */
export function resample(v: readonly number[], n: number): number[] {
  if (!v.length) return [];
  if (v.length === 1) return new Array(n).fill(v[0]);
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const pos = (k * (v.length - 1)) / (n - 1), lo = Math.floor(pos), hi = Math.min(v.length - 1, lo + 1);
    out.push(v[lo] + (v[hi] - v[lo]) * (pos - lo));
  }
  out[n - 1] = v[v.length - 1];
  return out;
}

/** Point-wise mean over equal-length arrays (NaN skipped). */
export function meanPath(paths: readonly number[][]): number[] {
  if (!paths.length) return [];
  const L = Math.max(...paths.map((p) => p.length));
  const out: number[] = [];
  for (let k = 0; k < L; k++) { let s = 0, n = 0; for (const p of paths) { const v = p[k]; if (Number.isFinite(v)) { s += v; n++; } } out.push(n ? s / n : NaN); }
  return out;
}

const lastCloseIdx = (c: Float64Array) => { for (let i = c.length - 1; i >= 0; i--) if (Number.isFinite(c[i])) return i; return -1; };

// ── Periods ─────────────────────────────────────────────────────────────────
export const PERIOD_KEYS = ["1W", "1M", "3M", "6M", "12M"] as const;
export interface PeriodsSpark {
  /** 12M (or custom) path, resampled. */
  path: number[];
  /** Where each shorter period starts along it (0..1). */
  ticks: Array<{ key: string; frac: number }>;
  /** Each period's return (= the table's cells). */
  finals: Record<string, number | null>;
}

/** Start index of a period, the server way. */
function periodStartIdx(dates: readonly string[], lastIdx: number, key: string): number {
  return Math.max(0, findIdx(dates, periodStartDate(dates[lastIdx], key)));
}

export function periodsSpark(dates: readonly string[], c: Float64Array, n = 64, custom?: { from: string; to: string }, ch?: PathChange | null): PeriodsSpark | null {
  const last = lastCloseIdx(c); if (last < 0) return null;
  const finals: Record<string, number | null> = {};
  for (const k of PERIOD_KEYS) finals[k] = perfReturnIdx(c, periodStartIdx(dates, last, k), last, ch);
  let from = periodStartIdx(dates, last, "12M"), to = last;
  if (custom) { const fi = findIdx(dates, custom.from), ti = findIdx(dates, custom.to); if (fi >= 0 && ti > fi) { from = fi; to = ti; finals.custom = perfReturnIdx(c, fi, ti, ch); } }
  const p = cumPath(c, from, to, ch); if (!p) return null;
  const s = fwd(c, from);
  const ticks = custom ? [] : PERIOD_KEYS.slice(0, 4).map((k) => ({ key: k, frac: Math.max(0, (fwd(c, periodStartIdx(dates, last, k)) - s) / Math.max(1, to - s)) }));
  return { path: resample(p, n), ticks, finals };
}

/** One period's daily path (the cell's detail): its max / min touch marked. */
export function periodDetail(dates: readonly string[], c: Float64Array, key: string, custom?: { from: string; to: string }, ch?: PathChange | null): PathSet | null {
  const last = lastCloseIdx(c); if (last < 0) return null;
  let from: number, to = last;
  if (key === "custom" && custom) { from = findIdx(dates, custom.from); to = findIdx(dates, custom.to); if (from < 0 || to <= from) return null; }
  else from = periodStartIdx(dates, last, key);
  const p = cumPath(c, from, to, ch); if (!p) return null;
  const s = fwd(c, from);
  const xLabels = p.map((_, i) => dates[s + i]);
  let iMax = 0, iMin = 0; for (let i = 1; i < p.length; i++) { if (p[i] > p[iMax]) iMax = i; if (p[i] < p[iMin]) iMin = i; }
  return { title: key === "custom" ? "Custom range" : `Last ${key}`, xLabels, instances: [{ label: key, points: p, final: p[p.length - 1] }], mean: p, marks: [{ index: iMax, label: "max" }, { index: iMin, label: "min" }] };
}

// ── Quarterly ───────────────────────────────────────────────────────────────
const Q_RANGES: Array<[number, string, string]> = [[1, "01-01", "03-31"], [2, "04-01", "06-30"], [3, "07-01", "09-30"], [4, "10-01", "12-31"]];
export const QUARTER_POINTS = 32;

/** Every year's path through quarter q (server ranges: last bar ≤ the quarter's
 *  first day → last bar ≤ its last day), resampled to a common length. */
export function quarterDetail(dates: readonly string[], c: Float64Array, q: number, n = QUARTER_POINTS, ch?: PathChange | null): PathSet | null {
  if (!dates.length) return null;
  const [, a, b] = Q_RANGES[q - 1];
  const y0 = +dates[0].slice(0, 4), y1 = +dates[dates.length - 1].slice(0, 4);
  const inst: PathInstance[] = [];
  for (let y = y0; y <= y1; y++) {
    const fi = findIdx(dates, `${y}-${a}`), ti = findIdx(dates, `${y}-${b}`);
    if (fi < 0 || ti <= fi) continue;
    const p = cumPath(c, fi, ti, ch); if (!p) continue;
    inst.push({ label: String(y), points: resample(p, n), final: p[p.length - 1], live: dates[dates.length - 1] < `${y}-${b}` });
  }
  if (!inst.length) return null;
  // The table (server qRanges) averages the open quarter too — so does the mean.
  return { title: `Q${q}`, xLabels: Array.from({ length: n }, (_, k) => `${Math.round((k / (n - 1)) * 100)}% of Q${q}`), instances: inst, mean: meanPath(inst.map((i) => i.points)) };
}

// ── Monthly ─────────────────────────────────────────────────────────────────
export const MONTH_POINTS = 22;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Month-end bar per YYYY-MM (server perfMonthStats: last bar with a close). */
function monthEnds(dates: readonly string[], c: Float64Array): Array<{ ym: string; idx: number }> {
  const out: Array<{ ym: string; idx: number }> = [];
  for (let i = 0; i < c.length && i < dates.length; i++) {
    if (!Number.isFinite(c[i])) continue;
    const ym = dates[i].slice(0, 7);
    if (out.length && out[out.length - 1].ym === ym) out[out.length - 1].idx = i; else out.push({ ym, idx: i });
  }
  return out;
}

/** Every year's path through month m (previous month-end close → this month-end
 *  close, the server's monthly return), resampled. */
export function monthDetail(dates: readonly string[], c: Float64Array, m: number, n = MONTH_POINTS, ch?: PathChange | null): PathSet | null {
  const ends = monthEnds(dates, c);
  const inst: PathInstance[] = [];
  const lastYm = dates[lastCloseIdx(c)]?.slice(0, 7);
  for (let i = 1; i < ends.length; i++) {
    if (+ends[i].ym.slice(5, 7) !== m) continue;
    const p = cumPath(c, ends[i - 1].idx, ends[i].idx, ch); if (!p) continue;
    inst.push({ label: ends[i].ym.slice(0, 4), points: resample(p, n), final: p[p.length - 1], live: ends[i].ym === lastYm });
  }
  if (!inst.length) return null;
  // The table averages every month return the scan has, including the open month (server perfMonthStats).
  return { title: MONTHS[m - 1], xLabels: Array.from({ length: n }, (_, k) => `${Math.round((k / (n - 1)) * 100)}% of ${MONTHS[m - 1]}`), instances: inst, mean: meanPath(inst.map((i) => i.points)) };
}

/** Average path per quarter / month, chained into one "average year" line. */
export interface CalendarSpark {
  /** Chained average year (compounded), resampled. */
  path: number[];
  /** Per segment: its average path's final (= the table cell) and its position along `path`. */
  segments: Array<{ key: string; final: number | null; from: number; to: number }>;
}
function chain(segs: Array<{ key: string; mean: number[] | null }>, n: number, additive = false): CalendarSpark {
  // Each segment's average path is compounded onto the level the previous ones reached
  // (a level-change metric: added to it).
  const path: number[] = [0]; const raw: Array<{ key: string; final: number | null; from: number; to: number }> = [];
  let level = 1;
  for (const s of segs) {
    const from = path.length - 1;
    if (additive) {
      const base = path[path.length - 1];
      if (s.mean) for (let k = 1; k < s.mean.length; k++) path.push(base + s.mean[k]);
      else for (let k = 1; k < n; k++) path.push(base);
    } else if (s.mean) {
      for (let k = 1; k < s.mean.length; k++) path.push((level * (1 + s.mean[k] / 100) - 1) * 100);
      level *= 1 + s.mean[s.mean.length - 1] / 100;
    } else {
      for (let k = 1; k < n; k++) path.push((level - 1) * 100);
    }
    raw.push({ key: s.key, final: s.mean ? s.mean[s.mean.length - 1] : null, from, to: path.length - 1 });
  }
  const L = Math.max(1, path.length - 1);
  return { path, segments: raw.map((g) => ({ ...g, from: g.from / L, to: g.to / L })) };
}
export function quarterSpark(dates: readonly string[], c: Float64Array, ch?: PathChange | null): CalendarSpark {
  return chain([1, 2, 3, 4].map((q) => ({ key: `Q${q}`, mean: quarterDetail(dates, c, q, 12, ch)?.mean ?? null })), 12, lvlOf(ch) !== null);
}
export function monthSpark(dates: readonly string[], c: Float64Array, ch?: PathChange | null): CalendarSpark {
  return chain(MONTHS.map((k, i) => ({ key: k, mean: monthDetail(dates, c, i + 1, 6, ch)?.mean ?? null })), 6, lvlOf(ch) !== null);
}

// ── Event returns (client fillEventStats rules) ─────────────────────────────
export const EVENT_PRE = 21, EVENT_POST = 63;
/** Event index the Event Returns table uses: the date (or next trading day), then the first close within 3 bars. */
function eventIndex(dates: readonly string[], dateToIdx: Map<string, number>, c: Float64Array, ed: string): number {
  let ei = dateToIdx.get(ed);
  if (ei === undefined) {
    const f = findIdx(dates, ed); if (f < 0) return -1;
    ei = f; if (dates[f] < ed && f + 1 < dates.length) ei = f + 1;
  }
  for (let i = ei; i <= Math.min(ei + 3, dates.length - 1); i++) if (Number.isFinite(c[i])) return i;
  return -1;
}
/** Every event's path from −pre to +post bars, rebased at the event close (day 0 = 0%).
 *  Post-event point k = the table's +k window return for that event exactly; a
 *  pre-event point is the move FROM the event back to that day (the table's −k
 *  window, past → event, is 100 / (1 + v/100) − 100 of it). */
export function eventDetail(dates: readonly string[], c: Float64Array, eventDates: readonly string[], pre = EVENT_PRE, post = EVENT_POST, ch?: PathChange | null, unit = "d"): PathSet | null {
  const dateToIdx = new Map(dates.map((d, i) => [d, i] as [string, number]));
  const inst: PathInstance[] = [];
  const lv = lvlOf(ch);
  // Level: (value − event value) × scale on both sides (the table's −k window, past → event, is minus it).
  const at = (i: number, base: number) => (lv !== null ? (c[i] - base) * lv : (c[i] / base - 1) * 100);
  for (const ed of eventDates) {
    const ei = eventIndex(dates, dateToIdx, c, ed); if (ei < 0) continue;
    const base = c[ei]; if (lv === null ? !base : !Number.isFinite(base)) continue;
    const pts: number[] = [];
    for (let k = -pre; k <= post; k++) {
      if (k === 0) { pts.push(0); continue; }
      let v = NaN;
      if (k > 0) {
        const fi = ei + k;
        if (fi < dates.length) for (let i = fi; i >= Math.max(fi - 3, ei + 1); i--) if (Number.isFinite(c[i])) { v = at(i, base); break; }
      } else {
        const pi = ei + k;
        if (pi >= 0) for (let i = pi; i <= Math.min(pi + 3, ei - 1); i++) if (Number.isFinite(c[i])) { v = at(i, base); break; }
      }
      pts.push(v);
    }
    const lastFinite = [...pts].reverse().find((v) => Number.isFinite(v)) ?? 0;
    inst.push({ label: dates[ei], points: pts, final: lastFinite, live: !Number.isFinite(pts[pts.length - 1]) });
  }
  if (!inst.length) return null;
  return { title: "Around the event", xLabels: Array.from({ length: pre + post + 1 }, (_, i) => `${i - pre >= 0 ? "+" : ""}${i - pre}${unit}`), zeroIndex: pre, instances: inst, mean: meanPath(inst.map((i) => i.points)) };
}

// ── Seasonal windows (server seasonal pricing) ──────────────────────────────
/** The server's seasonal returnFor on an index axis (seasonalPricing in routes.ts). */
export function serverSeasonalPricing(dates: readonly string[], c: Float64Array, ch?: PathChange | null): { years: number[]; asOf: string; returnFor: (s: string, e: string) => number | null } {
  const last = lastCloseIdx(c);
  const years = [...new Set(dates.filter((_, i) => Number.isFinite(c[i])).map((d) => +d.slice(0, 4)))].sort((a, b) => a - b);
  const asOf = last >= 0 ? dates[last] : "";
  const returnFor = (s: string, e: string): number | null => {
    if (e > asOf) return null;
    const si = findIdx(dates, s), ei = findIdx(dates, e);
    if (si < 0 || ei <= si) return null;
    return perfReturnIdx(c, si, ei, ch);
  };
  return { years, asOf, returnFor };
}
/** A seasonal window's average path across finished years (its last point = the window's Avg). */
export function seasonalSpark(dates: readonly string[], c: Float64Array, startMMDD: string, days: number, n = 40): number[] | null {
  const { years, asOf, returnFor } = serverSeasonalPricing(dates, c);
  const paths = seasonalWindowPaths(years, returnFor, startMMDD, days, asOf);
  if (!paths.years.length) return null;
  return resample(meanPath(paths.years.map((y) => y.points)), n);
}
export { isoAddDays };

// ── Composite rows (baskets / pairs): the client's composite pricing ────────
// PerfFamily basketPerfRow / basketMonthlyRow / basketSeasonalRow price composite
// bars differently from the server tables:
//   periods  — first bar on/after (last date − 7 / 30 / 91 / 182 / 365 days) → last bar;
//              custom — first bar on/after the start → last bar on/before the end;
//   quarters / months — first bar INSIDE the period → its last bar;
//   seasonal — first bar on/after each date, start within 7 days (shared/seasonalRank.barsReturnFor).
// Bars are dense (every index has a close), so a path is just closes ÷ the start close.
const COMPOSITE_DAYS: Record<string, number> = { "1W": 7, "1M": 30, "3M": 91, "6M": 182, "12M": 365 };
function firstAtOrAfter(dates: readonly string[], iso: string): number {
  let lo = 0, hi = dates.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (dates[mid] >= iso) { ans = mid; hi = mid - 1; } else lo = mid + 1; }
  return ans;
}
const subDays = (iso: string, d: number) => isoAddDays(iso, -d);
function denseCum(c: Float64Array, from: number, to: number, ch?: PathChange | null): number[] | null {
  const lv = lvlOf(ch);
  if (lv !== null) {
    if (from < 0 || to <= from || to >= c.length || !Number.isFinite(c[from]) || !Number.isFinite(c[to])) return null;
    const out: number[] = []; let last = c[from];
    for (let i = from; i <= to; i++) { if (Number.isFinite(c[i])) last = c[i]; out.push((last - c[from]) * lv); }
    return out;
  }
  if (from < 0 || to <= from || to >= c.length || !(c[from] > 0) || !(c[to] > 0)) return null;
  const out: number[] = []; let last = c[from];
  for (let i = from; i <= to; i++) { if (Number.isFinite(c[i]) && c[i] > 0) last = c[i]; out.push((last / c[from] - 1) * 100); }
  out[out.length - 1] = (c[to] / c[from] - 1) * 100;
  return out;
}
function compositeRange(dates: readonly string[], key: string, custom?: { from: string; to: string }): [number, number] | null {
  const last = dates.length - 1; if (last < 1) return null;
  if (key === "custom" && custom) {
    const f = firstAtOrAfter(dates, custom.from); let t = firstAtOrAfter(dates, custom.to);
    if (t < 0) t = last; else if (dates[t] > custom.to) t--;
    return [f, t];
  }
  return [firstAtOrAfter(dates, subDays(dates[last], COMPOSITE_DAYS[key] ?? 365)), last];
}
export function periodsSparkComposite(dates: readonly string[], c: Float64Array, n = 64, custom?: { from: string; to: string }, ch?: PathChange | null): PeriodsSpark | null {
  const finals: Record<string, number | null> = {};
  for (const k of PERIOD_KEYS) { const r = compositeRange(dates, k); const p = r ? denseCum(c, r[0], r[1], ch) : null; finals[k] = p ? p[p.length - 1] : null; }
  const main = custom ? compositeRange(dates, "custom", custom) : compositeRange(dates, "12M");
  if (!main) return null;
  const p = denseCum(c, main[0], main[1], ch); if (!p) return null;
  if (custom) finals.custom = p[p.length - 1];
  const span = Math.max(1, main[1] - main[0]);
  const ticks = custom ? [] : PERIOD_KEYS.slice(0, 4).map((k) => ({ key: k, frac: Math.max(0, ((compositeRange(dates, k)?.[0] ?? main[0]) - main[0]) / span) }));
  return { path: resample(p, n), ticks, finals };
}
export function periodDetailComposite(dates: readonly string[], c: Float64Array, key: string, custom?: { from: string; to: string }, ch?: PathChange | null): PathSet | null {
  const r = compositeRange(dates, key, custom); if (!r) return null;
  const p = denseCum(c, r[0], r[1], ch); if (!p) return null;
  let iMax = 0, iMin = 0; for (let i = 1; i < p.length; i++) { if (p[i] > p[iMax]) iMax = i; if (p[i] < p[iMin]) iMin = i; }
  return { title: key === "custom" ? "Custom range" : `Last ${key}`, xLabels: p.map((_, i) => dates[r[0] + i]), instances: [{ label: key, points: p, final: p[p.length - 1] }], mean: p, marks: [{ index: iMax, label: "max" }, { index: iMin, label: "min" }] };
}
/** Consecutive runs of bars sharing a period key ("2019-Q2" / "2019-05"). */
function runs(dates: readonly string[], keyOf: (d: string) => string): Array<{ key: string; i: number; j: number }> {
  const out: Array<{ key: string; i: number; j: number }> = [];
  for (let i = 0; i < dates.length;) { const k = keyOf(dates[i]); let j = i; while (j + 1 < dates.length && keyOf(dates[j + 1]) === k) j++; out.push({ key: k, i, j }); i = j + 1; }
  return out;
}
const qKey = (d: string) => `${d.slice(0, 4)}-Q${Math.floor((+d.slice(5, 7) - 1) / 3) + 1}`;
export function calendarDetailComposite(dates: readonly string[], c: Float64Array, unit: "quarter" | "month", which: number, n: number, ch?: PathChange | null): PathSet | null {
  const keyOf = unit === "quarter" ? qKey : (d: string) => d.slice(0, 7);
  const want = (k: string) => (unit === "quarter" ? k.endsWith(`Q${which}`) : +k.slice(5, 7) === which);
  const all = runs(dates, keyOf); const lastKey = all[all.length - 1]?.key;
  const inst: PathInstance[] = [];
  for (const r of all) {
    if (!want(r.key)) continue;
    const p = denseCum(c, r.i, r.j, ch); if (!p) continue;
    inst.push({ label: r.key.slice(0, 4), points: resample(p, n), final: p[p.length - 1], live: r.key === lastKey });
  }
  if (!inst.length) return null;
  const label = unit === "quarter" ? `Q${which}` : MONTHS[which - 1];
  return { title: label, xLabels: Array.from({ length: n }, (_, k) => `${Math.round((k / (n - 1)) * 100)}% of ${label}`), instances: inst, mean: meanPath(inst.map((i) => i.points)) };
}
export function quarterSparkComposite(dates: readonly string[], c: Float64Array, ch?: PathChange | null): CalendarSpark {
  return chain([1, 2, 3, 4].map((q) => ({ key: `Q${q}`, mean: calendarDetailComposite(dates, c, "quarter", q, 12, ch)?.mean ?? null })), 12, lvlOf(ch) !== null);
}
export function monthSparkComposite(dates: readonly string[], c: Float64Array, ch?: PathChange | null): CalendarSpark {
  return chain(MONTHS.map((k, i) => ({ key: k, mean: calendarDetailComposite(dates, c, "month", i + 1, 6, ch)?.mean ?? null })), 6, lvlOf(ch) !== null);
}
/** Composite seasonal pricing (PerfFamily barsSeasonalPricing). */
export function compositeSeasonalPricing(dates: readonly string[], c: Float64Array, ch?: PathChange | null): { years: number[]; asOf: string; returnFor: (s: string, e: string) => number | null } {
  const years = [...new Set(dates.map((d) => +d.slice(0, 4)))].sort((a, b) => a - b);
  const lv = lvlOf(ch);
  const returnFor = (s: string, e: string): number | null => {
    const si = firstAtOrAfter(dates, s), ei = firstAtOrAfter(dates, e);
    if (si < 0 || ei < 0 || ei <= si || dates[si] > isoAddDays(s, 7)) return null;
    const a = c[si], b = c[ei];
    if (lv !== null) return Number.isFinite(a) && Number.isFinite(b) ? (b - a) * lv : null;
    return a > 0 && b > 0 ? (b / a - 1) * 100 : null;
  };
  return { years, asOf: dates[dates.length - 1] ?? "", returnFor };
}
export function seasonalSparkComposite(dates: readonly string[], c: Float64Array, startMMDD: string, days: number, n = 40): number[] | null {
  const { years, asOf, returnFor } = compositeSeasonalPricing(dates, c);
  const paths = seasonalWindowPaths(years, returnFor, startMMDD, days, asOf);
  if (!paths.years.length) return null;
  return resample(meanPath(paths.years.map((y) => y.points)), n);
}

// ── Seasonal sparkline + this year's live path (docs/live-window-course-plan.md C3) ──
export interface SparkWithLive {
  /** Average path through the window, resampled to n points. */
  mean: number[];
  /** This year's path so far on the same day scale (NaN after today); null when not live. */
  live: number[] | null;
}
function sparkWithLive(paths: ReturnType<typeof seasonalWindowPaths>, n: number): SparkWithLive | null {
  if (!paths.years.length) return null;
  const mean = resample(meanPath(paths.years.map((y) => y.points)), n);
  let live: number[] | null = null;
  const cur = paths.current?.points;
  if (cur && cur.length > 1) {
    const D = paths.days;
    live = Array.from({ length: n }, (_, i) => {
      const d = (i * D) / (n - 1);
      if (d > cur.length - 1 + 1e-9) return NaN;
      const lo = Math.floor(d), hi = Math.min(cur.length - 1, Math.ceil(d));
      return cur[lo] + (cur[hi] - cur[lo]) * (d - lo);
    });
  }
  return { mean, live };
}
export function seasonalSparkLive(dates: readonly string[], c: Float64Array, startMMDD: string, days: number, n = 40, ch?: PathChange | null): SparkWithLive | null {
  const { years, asOf, returnFor } = serverSeasonalPricing(dates, c, ch);
  return sparkWithLive(seasonalWindowPaths(years, returnFor, startMMDD, days, asOf), n);
}
export function seasonalSparkCompositeLive(dates: readonly string[], c: Float64Array, startMMDD: string, days: number, n = 40, ch?: PathChange | null): SparkWithLive | null {
  const { years, asOf, returnFor } = compositeSeasonalPricing(dates, c, ch);
  return sparkWithLive(seasonalWindowPaths(years, returnFor, startMMDD, days, asOf), n);
}
