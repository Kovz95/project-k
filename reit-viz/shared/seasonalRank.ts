// Seasonal Rank — a point-in-time seasonal forecast per name (docs/seasonal-rank-plan.md S0).
//
// The Seasonal Patterns tables use every year and pick each name's best window
// out of many, so they can't rank honestly. This engine scores a FIXED span:
// "from date D's MM-DD for H calendar days", averaged over prior years only.
//
// A span's return depends only on its start day-of-year and its year, so each
// name gets ONE table R[day-of-year][year] (366 × years). The forecast as of a
// date t reads that day's row over years strictly before year(t) — causal by
// construction (a span starting at t's MM-DD in year(t) − 1 ends ≤ t for H ≤ 365).
//
// Pricing = the Seasonal Patterns client pricing (PerfFamily.barsSeasonalPricing):
// first bar on/after the start and end dates, the located start within 7 days,
// and the end must have a bar (finished span). % returns.
//
// Pure — shared by the page worker, the derived metrics and the alert runner.
import type { BarMode } from "./barMode";
import { isoAddDays, scanSeasonalWindows, type SeasonalScanOpts } from "./seasonalScan";

export interface SRBar { date: string; close: number }

/** How a span's "return" is measured (docs/metric-expansion-plan.md §3.3): pct = the
 *  price rule ((b / a − 1) × 100, closes > 0); level = (b − a) × scale (bp of a yield,
 *  a spread's own units). Omitted = pct, so every price caller is unchanged. */
export interface SRChange { mode: "pct" | "level"; scale: number }
const isLevel = (c?: SRChange | null): c is SRChange => !!c && c.mode === "level";
/** A {time, value} series → SRBar[] (client seasonalBars): price keeps only closes > 0
 *  (unchanged); a metric keeps every finite value (spreads can be ≤ 0); sorted by date. */
export function toSeasonalBars(pts: ReadonlyArray<{ time: string; value: number }>, metric = "close"): SRBar[] {
  const isPrice = metric === "close";
  return pts.filter((q) => Number.isFinite(q.value) && (!isPrice || q.value > 0)).map((q) => ({ date: q.time.slice(0, 10), close: q.value })).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** One span's change from a to b under `c` (null when not priceable). */
export function srChange(a: number, b: number, c?: SRChange | null): number | null {
  if (isLevel(c)) return Number.isFinite(a) && Number.isFinite(b) ? (b - a) * c.scale : null;
  return a > 0 && b > 0 ? (b / a - 1) * 100 : null;
}

export const SR_HORIZONS = [
  { key: "2W", days: 14, bars: 10 },
  { key: "1M", days: 30, bars: 21 },
  { key: "2M", days: 61, bars: 42 },
  { key: "3M", days: 91, bars: 63 },
] as const;
export type SRHorizonKey = (typeof SR_HORIZONS)[number]["key"];
export const srHorizon = (key: string) => SR_HORIZONS.find((h) => h.key === key) ?? SR_HORIZONS[1];

export interface SROpts {
  horizonDays: number;
  /** Bars the closes are on (shared/barMode): weekly / monthly price each span from the bar
   *  on or before its start to the bar on or before its end. Absent = daily (unchanged). */
  bar?: BarMode;
  /** Fewer finished prior years than this → no score. */
  minYears: number;
  /** Use only the last N prior years (0 = all). */
  lookback: number;
  /** Shrinkage: score = t · √(n / (n + k)). */
  shrinkK: number;
}
export const SR_DEFAULTS: SROpts = { horizonDays: 30, minYears: 5, lookback: 0, shrinkK: 5 };

// ── Calendar ────────────────────────────────────────────────────────────────
// Day-of-year on a leap calendar (Feb 29 = 59), so every MM-DD has one index.
const CUM = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];
export function doyIndex(iso: string): number {
  const m = parseInt(iso.slice(5, 7), 10), d = parseInt(iso.slice(8, 10), 10);
  return CUM[m - 1] + d - 1;
}
export function mmddOfDoy(doy: number): string {
  let m = 11; while (m > 0 && CUM[m] > doy) m--;
  return `${String(m + 1).padStart(2, "0")}-${String(doy - CUM[m] + 1).padStart(2, "0")}`;
}
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
/** The span's start in year y (Feb 29 → Feb 28 in common years). */
export function spanStart(y: number, doy: number): string {
  const mmdd = mmddOfDoy(doy);
  return mmdd === "02-29" && !isLeap(y) ? `${y}-02-28` : `${y}-${mmdd}`;
}

/** Default for Seasonal Rank's "starting within N days" (the Windows tab's soonDays). */
export const SR_SOON_DAYS_DEFAULT = 14;
export interface SRScanWindowLite { startMMDD: string; calendarDays?: number; avgReturn: number; tStat: number; startLabel?: string; endLabel?: string }
/** Seasonal Rank › Forecast "Live windows (net)" / "Starting ≤N d (net)": per scan row, windows
 *  open on asOf (+1 bullish, −1 bearish) and windows starting within `soonDays` calendar days
 *  (same netting). `soonDays` is the Windows tab's "within N days" setting (default 14). */
export function liveAndUpcomingNet(
  windows: SRScanWindowLite[], asOf: string, soonDays: number = SR_SOON_DAYS_DEFAULT,
): { live: number; liveT: number; liveLabel: string; next: number } {
  const asDoy = doyIndex(asOf);
  const N = Number.isFinite(soonDays) && soonDays >= 0 ? soonDays : SR_SOON_DAYS_DEFAULT;
  let live = 0, liveT = 0, liveLabel = "", next = 0;
  for (const w of windows) {
    const sd = doyIndex(`2000-${w.startMMDD}`);
    const into = (asDoy - sd + 366) % 366;
    const len = w.calendarDays ?? 30;
    if (into < len) { live += Math.sign(w.avgReturn); if (Math.abs(w.tStat) > Math.abs(liveT)) { liveT = w.tStat; liveLabel = `${w.startLabel} → ${w.endLabel}`; } }
    else if ((sd - asDoy + 366) % 366 <= N) next += Math.sign(w.avgReturn);
  }
  return { live, liveT, liveLabel, next };
}

function lastAtOrBefore(dates: string[], iso: string): number {
  let lo = 0, hi = dates.length - 1, best = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (dates[mid] <= iso) { best = mid; lo = mid + 1; } else hi = mid - 1; }
  return best;
}
function firstAtOrAfter(dates: string[], iso: string): number {
  let lo = 0, hi = dates.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (dates[mid] < iso) lo = mid + 1; else hi = mid; }
  return lo;
}

// ── The return table ────────────────────────────────────────────────────────
export interface ReturnTable {
  firstYear: number;
  /** Years on the axis. */
  Y: number;
  /** R[doy * Y + (year − firstYear)] = % return of that span, NaN when not priceable. */
  R: Float64Array;
  horizonDays: number;
}

/** Year axis covering every name's bars. */
export function yearAxis(barsList: SRBar[][]): { firstYear: number; lastYear: number } {
  let a = Infinity, b = -Infinity;
  for (const bars of barsList) if (bars.length) { a = Math.min(a, +bars[0].date.slice(0, 4)); b = Math.max(b, +bars[bars.length - 1].date.slice(0, 4)); }
  return Number.isFinite(a) ? { firstYear: a, lastYear: b } : { firstYear: 2000, lastYear: 1999 };
}

/** Every span's return for one name (bars sorted by date, closes > 0). `change`
 *  (default pct) measures a metric's span in level mode: (b − a) × scale. */
export function buildReturnTable(bars: SRBar[], horizonDays: number, axis?: { firstYear: number; lastYear: number }, change?: SRChange | null, bar: BarMode = "daily"): ReturnTable {
  const coarse = bar !== "daily";
  const slack = bar === "monthly" ? 35 : 10;
  const lvl = isLevel(change);
  const ax = axis ?? yearAxis([bars]);
  const Y = Math.max(0, ax.lastYear - ax.firstYear + 1);
  const R = new Float64Array(366 * Y).fill(NaN);
  const n = bars.length;
  if (!n || !Y) return { firstYear: ax.firstYear, Y, R, horizonDays };
  const dates = bars.map((b) => b.date);
  const y0 = Math.max(ax.firstYear, +dates[0].slice(0, 4)), y1 = Math.min(ax.lastYear, +dates[n - 1].slice(0, 4));
  for (let y = y0; y <= y1; y++) {
    const yi = y - ax.firstYear;
    for (let d = 0; d < 366; d++) {
      const s = spanStart(y, d);
      let si: number, ei: number;
      if (coarse) {
        // Weekly / monthly bars: the bar on or before each end; the span must have finished.
        const e = isoAddDays(s, horizonDays);
        if (e > dates[n - 1]) continue;
        si = lastAtOrBefore(dates, s);
        if (si < 0 || dates[si] < isoAddDays(s, -slack)) continue;
        ei = lastAtOrBefore(dates, e);
        if (ei <= si) continue;
      } else {
        si = firstAtOrAfter(dates, s);
        if (si >= n || dates[si] > isoAddDays(s, 7)) continue;
        ei = firstAtOrAfter(dates, isoAddDays(s, horizonDays));
        if (ei >= n || ei <= si) continue;
      }
      const a = bars[si].close, b = bars[ei].close;
      if (lvl) { if (Number.isFinite(a) && Number.isFinite(b)) R[d * Y + yi] = (b - a) * change.scale; }
      else if (a > 0 && b > 0) R[d * Y + yi] = (b / a - 1) * 100;
    }
  }
  return { firstYear: ax.firstYear, Y, R, horizonDays };
}

// ── Forecast ────────────────────────────────────────────────────────────────
export interface SRStats {
  n: number;
  mean: number;
  median: number;
  /** Side-aware hit rate: % of years on the mean's side (same rule as the scan). */
  win: number;
  t: number;
  /** Shrunk t (null when n < minYears). */
  score: number | null;
  /** The years used (oldest first) and their returns — for the path / tooltip. */
  years?: number[];
  rets?: number[];
}

export function statsOf(rets: number[], opts: Pick<SROpts, "minYears" | "shrinkK">): SRStats {
  const n = rets.length;
  if (!n) return { n: 0, mean: NaN, median: NaN, win: NaN, t: NaN, score: null };
  let s = 0; for (const v of rets) s += v;
  const mean = s / n;
  let ss = 0; for (const v of rets) ss += (v - mean) ** 2;
  const sd = n > 1 ? Math.sqrt(ss / (n - 1)) : 0;
  const t = sd > 0 ? mean / (sd / Math.sqrt(n)) : 0;
  const sorted = [...rets].sort((a, b) => a - b);
  const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const win = (rets.filter((v) => (mean < 0 ? v < 0 : v > 0)).length / n) * 100;
  const score = n >= opts.minYears ? t * Math.sqrt(n / (n + Math.max(0, opts.shrinkK))) : null;
  return { n, mean, median, win, t, score };
}

/** The prior-year returns of the span starting on `iso`'s MM-DD (years < year(iso)). */
export function priorReturns(table: ReturnTable, iso: string, lookback = 0): { years: number[]; rets: number[] } {
  const d = doyIndex(iso), cut = +iso.slice(0, 4) - table.firstYear; // year index strictly below
  const years: number[] = [], rets: number[] = [];
  for (let yi = Math.min(cut, table.Y) - 1; yi >= 0; yi--) {
    const v = table.R[d * table.Y + yi];
    if (!Number.isFinite(v)) continue;
    years.push(table.firstYear + yi); rets.push(v);
    if (lookback > 0 && rets.length >= lookback) break;
  }
  return { years: years.reverse(), rets: rets.reverse() };
}

/** The point-in-time forecast as of `iso`. */
export function forecastAt(table: ReturnTable, iso: string, opts: SROpts = SR_DEFAULTS, keepYears = false): SRStats {
  const { years, rets } = priorReturns(table, iso, opts.lookback);
  const st = statsOf(rets, opts);
  return keepYears ? { ...st, years, rets } : st;
}

export type SRField = "score" | "mean" | "median" | "win" | "t" | "n";
/** A forecast field on every date (NaN where there is no forecast) — the daily derived series. */
export function forecastSeries(table: ReturnTable, dates: string[], opts: SROpts = SR_DEFAULTS, field: SRField = "score"): Float64Array {
  const out = new Float64Array(dates.length).fill(NaN);
  // Same (day-of-year, year) → same answer: memoise per key.
  const memo = new Map<number, number>();
  for (let i = 0; i < dates.length; i++) {
    const key = doyIndex(dates[i]) * 4096 + (+dates[i].slice(0, 4));
    let v = memo.get(key);
    if (v === undefined) {
      const st = forecastAt(table, dates[i], opts);
      v = field === "score" ? (st.score ?? NaN) : st.score === null && field !== "n" ? NaN : (st[field] as number);
      memo.set(key, v);
    }
    out[i] = v;
  }
  return out;
}

// ── Peer excess ─────────────────────────────────────────────────────────────
/** R minus the same span's peer mean that year (self excluded; needs ≥ minPeers
 *  other finite peers, else NaN). groups[i] = group id (−1 = no peers). Tables
 *  must share one year axis (buildReturnTable(…, axis)). */
export function excessTables(tables: ReturnTable[], groups: number[], minPeers = 3): ReturnTable[] {
  const out = tables.map((t) => ({ ...t, R: new Float64Array(t.R.length).fill(NaN) }));
  if (!tables.length) return out;
  const Y = tables[0].Y, L = 366 * Y;
  const byGroup = new Map<number, number[]>();
  groups.forEach((g, i) => { if (g >= 0) { const a = byGroup.get(g) ?? []; a.push(i); byGroup.set(g, a); } });
  for (const members of byGroup.values()) {
    if (members.length < minPeers + 1) continue;
    for (let c = 0; c < L; c++) {
      let sum = 0, cnt = 0;
      for (const i of members) { const v = tables[i].R[c]; if (Number.isFinite(v)) { sum += v; cnt++; } }
      if (cnt < minPeers + 1) continue;
      for (const i of members) {
        const v = tables[i].R[c];
        if (Number.isFinite(v)) out[i].R[c] = v - (sum - v) / (cnt - 1);
      }
    }
  }
  return out;
}

// ── Placebos ────────────────────────────────────────────────────────────────
function prng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** Calendar placebo: every span of year y is replaced by a span of the SAME
 *  year picked by a random rotation of that year's calendar — breaking the
 *  alignment of MM-DD across years (the only thing seasonality is) while
 *  keeping each year's returns. The rotation only draws from spans that finish
 *  inside year y (start doy ≤ 365 − H): drawing a late-December span would let
 *  an early-in-the-year forecast read last month's return, and short-term
 *  reversal then shows up as a fake (negative) "edge". */
export function calendarPlacebo(table: ReturnTable, seed: number): ReturnTable {
  const r = prng(seed);
  const R = new Float64Array(table.R.length).fill(NaN);
  const L = Math.max(1, 366 - table.horizonDays); // starts 0 … 365 − H finish inside the year
  for (let yi = 0; yi < table.Y; yi++) {
    const off = Math.floor(L * 0.15 + r() * L * 0.7);
    for (let d = 0; d < 366; d++) R[d * table.Y + yi] = table.R[((d + off) % L) * table.Y + yi];
  }
  return { ...table, R };
}

/** A random-walk price path on `dates` with a given daily volatility (log-normal).
 *  Level mode (`change.mode === "level"`): an additive walk from 0 whose daily step σ
 *  is `dailyVol` in the series' own units — the null for a level-change metric. */
export function randomWalkBars(dates: string[], dailyVol: number, seed: number, change?: SRChange | null): SRBar[] {
  const r = prng(seed); let px = isLevel(change) ? 0 : 100;
  const lvl = isLevel(change);
  return dates.map((date, i) => {
    if (i) {
      const u = Math.max(r(), 1e-12), v = r();
      // Price: the original expression (left-to-right products), so the null is bit-identical.
      if (lvl) px += dailyVol * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
      else px *= Math.exp(dailyVol * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v));
    }
    return { date, close: px };
  });
}
/** Daily log-return σ of a bar series; level mode: σ of the daily differences (own units). */
export function dailyVol(bars: SRBar[], change?: SRChange | null): number {
  const lvl = isLevel(change);
  let s = 0, s2 = 0, c = 0;
  for (let i = 1; i < bars.length; i++) { const v = lvl ? bars[i].close - bars[i - 1].close : Math.log(bars[i].close / bars[i - 1].close); if (!Number.isFinite(v)) continue; s += v; s2 += v * v; c++; }
  if (c < 2) return lvl ? 0 : 0.015;
  const m = s / c; return Math.sqrt(Math.max(0, s2 / c - m * m));
}

// ── Mined-window score (for the out-of-sample check) ────────────────────────
/** Σ over the scan's top windows open on `iso` of sign · |t| · share of the
 *  window still ahead. `outOfSample`: the scan sees only spans finished before
 *  `iso` (what a trader had); otherwise it sees every year (look-ahead — the
 *  number the Seasonal Patterns tables imply). */
export function minedScoreAt(bars: SRBar[], iso: string, scan: SeasonalScanOpts, outOfSample: boolean, change?: SRChange | null): number | null {
  const dates = bars.map((b) => b.date);
  const lastAllowed = outOfSample ? iso : dates[dates.length - 1];
  const years = [...new Set(dates.filter((d) => d < lastAllowed).map((d) => +d.slice(0, 4)))].sort((a, b) => a - b);
  if (years.length < scan.minYears) return null;
  const returnFor = (s: string, e: string): number | null => {
    if (e >= lastAllowed) return null;
    const si = firstAtOrAfter(dates, s), ei = firstAtOrAfter(dates, e);
    if (si >= dates.length || ei >= dates.length || ei <= si || dates[si] > isoAddDays(s, 7)) return null;
    const a = bars[si].close, b = bars[ei].close;
    if (isLevel(change)) return srChange(a, b, change);
    return a > 0 && b > 0 ? (b / a - 1) * 100 : null;
  };
  const { bullish, bearish } = scanSeasonalWindows(years, returnFor, scan);
  const d = doyIndex(iso);
  let score = 0;
  for (const w of [...bullish, ...bearish]) {
    const ws = doyIndex(`2000-${w.startMMDD}`);
    const into = (d - ws + 366) % 366;
    if (into >= w.calendarDays) continue;
    score += Math.sign(w.avgReturn) * Math.abs(w.tStat) * (1 - into / w.calendarDays);
  }
  return score;
}

// ── Derived metric names (client/src/lib/seasonalRankSeries serves them) ────
export type SeasonalMetricKind = "edge" | "edgePeers" | "avg" | "win";
const KIND_PREFIX: Record<SeasonalMetricKind, (h: string) => string> = {
  edge: (h) => `Seasonal edge ${h}`,
  edgePeers: (h) => `Seasonal edge ${h} vs peers`,
  avg: (h) => `Seasonal avg return ${h}`,
  win: (h) => `Seasonal win % ${h}`,
};
export const SEASONAL_METRIC_NAMES: readonly string[] = SR_HORIZONS.flatMap((h) => (Object.keys(KIND_PREFIX) as SeasonalMetricKind[]).map((k) => KIND_PREFIX[k](h.key)));
export function seasonalMetricName(kind: SeasonalMetricKind, h: SRHorizonKey): string { return KIND_PREFIX[kind](h); }
export function parseSeasonalMetric(metric: string): { kind: SeasonalMetricKind; h: (typeof SR_HORIZONS)[number] } | null {
  for (const h of SR_HORIZONS) for (const k of Object.keys(KIND_PREFIX) as SeasonalMetricKind[]) if (KIND_PREFIX[k](h.key) === metric) return { kind: k, h };
  return null;
}
export const isSeasonalMetric = (metric: string): boolean => parseSeasonalMetric(metric) !== null;

/** The Seasonal Patterns client pricing for a bar series (years, last date,
 *  returnFor) — for the in-window path chart of a ranked span. */
export function barsReturnFor(bars: SRBar[], change?: SRChange | null, bar: BarMode = "daily"): { years: number[]; asOf: string; returnFor: (s: string, e: string) => number | null } {
  const dates = bars.map((b) => b.date);
  const years = [...new Set(dates.map((d) => +d.slice(0, 4)))].sort((a, b) => a - b);
  const last = dates[dates.length - 1] ?? "";
  if (bar !== "daily") {
    // Weekly / monthly bars: the bar on or before each date (as buildReturnTable).
    const slack = bar === "monthly" ? 35 : 10;
    const coarseFor = (s: string, e: string): number | null => {
      if (e > last) return null;
      const si = lastAtOrBefore(dates, s), ei = lastAtOrBefore(dates, e);
      if (si < 0 || ei <= si || dates[si] < isoAddDays(s, -slack)) return null;
      return srChange(bars[si].close, bars[ei].close, change);
    };
    return { years, asOf: last, returnFor: coarseFor };
  }
  const returnFor = (s: string, e: string): number | null => {
    const si = firstAtOrAfter(dates, s), ei = firstAtOrAfter(dates, e);
    if (si >= dates.length || ei >= dates.length || ei <= si || dates[si] > isoAddDays(s, 7)) return null;
    const a = bars[si].close, b = bars[ei].close;
    if (isLevel(change)) return srChange(a, b, change);
    return a > 0 && b > 0 ? (b / a - 1) * 100 : null;
  };
  return { years, asOf: dates[dates.length - 1] ?? "", returnFor };
}

/** Calendar-only: subtract each year's average span return, so the score is
 *  "this span vs a typical span of the same year" — seasonality without the
 *  name's (or its excess-vs-peers) drift. The year's average uses only spans
 *  that finish inside that calendar year (start doy ≤ 365 − H), so a year's
 *  mean is known by its Dec 31 and the as-of forecast stays causal. */
export function calendarOnly(table: ReturnTable): ReturnTable {
  const R = new Float64Array(table.R.length).fill(NaN);
  const lastStart = Math.max(0, 365 - table.horizonDays);
  for (let yi = 0; yi < table.Y; yi++) {
    let s = 0, c = 0;
    for (let d = 0; d <= lastStart; d++) { const v = table.R[d * table.Y + yi]; if (Number.isFinite(v)) { s += v; c++; } }
    if (c < 60) continue; // too few spans that year to know its average
    const mu = s / c;
    for (let d = 0; d < 366; d++) { const v = table.R[d * table.Y + yi]; if (Number.isFinite(v)) R[d * table.Y + yi] = v - mu; }
  }
  return { ...table, R };
}
