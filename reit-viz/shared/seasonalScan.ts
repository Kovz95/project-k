// Seasonal Patterns window scan — ONE engine for the server scan
// (/api/performance/seasonal-patterns + /api/performance/group), the client's
// basket / pair composite rows, and so the nightly "seasonal-upcoming" alert.
//
// A candidate window = a calendar start date (MM-DD) × a length in calendar
// days. For every year of history the caller returns that year's window return
// (`returnFor`); a window needs ≥ minYears returns to count. Windows with a
// positive mean are bullish, negative mean bearish, each side ranked by t-stat
// (bullish highest first, bearish most negative first).
//
// Win % follows the side: bullish = % of years up, bearish = % of years down
// (the short's hit rate). Exact-0% years count for neither side.

export type SeasonalGrid = "month" | "semimonth" | "week" | "3day";

export interface SeasonalScanOpts {
  minYears: number;
  minDays: number;
  maxDays: number;
  /** Number of window lengths, evenly spaced from minDays to maxDays. */
  steps: number;
  grid: SeasonalGrid;
  /** Windows kept per side. */
  top: number;
  /** Drop a window that overlaps a stronger kept one by more than half the shorter length. */
  distinct: boolean;
}

export interface SeasonalScanWindow {
  startLabel: string;
  endLabel: string;
  startMMDD: string;
  endMMDD: string;
  calendarDays: number;
  avgReturn: number;
  medianReturn: number;
  winRate: number;
  years: number;
  tStat: number;
  /** Set when the window is open on the last data date: this occurrence's
   *  return so far (start → asOf close). */
  current?: SeasonalCurrent;
  /** Live windows: what past years that stood like this one on the same day went
   *  on to do (docs/live-window-course-plan.md C1). */
  course?: SeasonalCourse;
}

/** "Does it stay the course?" for a live window on day `day`, from its finished
 *  past years' paths. Against = return so far the wrong way (any amount). */
export interface SeasonalCourse {
  day: number;
  days: number;
  /** This year's return so far (%). */
  soFar: number;
  against: boolean;
  /** Finished years with a path. */
  n: number;
  /** Years that were against the pattern on the same day, and of those, how many
   *  still finished the pattern's way. */
  nAgainst: number;
  recovered: number;
  /** Years on the pattern's side (or flat) on that day, and how many finished the pattern's way. */
  nOnTrack: number;
  held: number;
  /** Rest of window (day → end, %) for the comparable years — the against years when
   *  this year is against, the on-track years otherwise. Raw sign. */
  restMean: number | null;
  restMedian: number | null;
  /** Stricter comparison: years at least as far the same way as this year on that day. */
  nDeep: number;
  deepFinished: number;
  deepRestMean: number | null;
}

export interface SeasonalCurrent {
  /** This occurrence's start / end (ISO). */
  start: string;
  end: string;
  /** Last data date the return runs to. */
  asOf: string;
  /** % return from the start to asOf; null when not priceable yet (e.g. day 1). */
  ret: number | null;
  daysIn: number;
}

/** Old behaviour (1st & 15th starts, 3 lengths, top 5, overlaps kept), so
 *  callers that pass nothing — saved alerts included — get the same answer. */
export const SEASONAL_SCAN_DEFAULTS: SeasonalScanOpts = {
  minYears: 5, minDays: 30, maxDays: 180, steps: 3, grid: "semimonth", top: 5, distinct: false,
};

export const SEASONAL_GRIDS: { key: SeasonalGrid; label: string; title: string }[] = [
  { key: "month", label: "1st", title: "Windows start on the 1st of each month (12 start dates)" },
  { key: "semimonth", label: "1st & 15th", title: "Windows start on the 1st and 15th of each month (24 start dates)" },
  { key: "week", label: "Weekly", title: "Windows start every 7 days from Jan 1 (53 start dates)" },
  { key: "3day", label: "Every 3d", title: "Windows start every 3 days from Jan 1 (122 start dates)" },
];

export const SEASONAL_LIMITS = { minDays: 3, maxDays: 365, maxSteps: 12, maxTop: 50, minYears: 3, maxYears: 40 };

const clampInt = (v: unknown, lo: number, hi: number, dflt: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && v !== "" && v !== null && v !== undefined ? Math.min(hi, Math.max(lo, n)) : dflt;
};

/** Read scan options from a query string / JSON body; anything missing or bad
 *  falls back to `base` (SEASONAL_SCAN_DEFAULTS unless the caller overrides). */
export function parseSeasonalOpts(src: Record<string, unknown> | undefined, base: Partial<SeasonalScanOpts> = {}): SeasonalScanOpts {
  const b = { ...SEASONAL_SCAN_DEFAULTS, ...base };
  const s = src ?? {};
  const L = SEASONAL_LIMITS;
  let minDays = clampInt(s.minDays, L.minDays, L.maxDays, b.minDays);
  let maxDays = clampInt(s.maxDays, L.minDays, L.maxDays, b.maxDays);
  if (maxDays < minDays) [minDays, maxDays] = [maxDays, minDays];
  const grid = SEASONAL_GRIDS.some((g) => g.key === s.grid) ? (s.grid as SeasonalGrid) : b.grid;
  const distinct = s.distinct === undefined ? b.distinct : s.distinct === true || s.distinct === "1" || s.distinct === "true";
  return {
    minYears: clampInt(s.minYears, L.minYears, L.maxYears, b.minYears),
    minDays, maxDays,
    steps: clampInt(s.steps, 1, L.maxSteps, b.steps),
    grid,
    top: clampInt(s.top, 1, L.maxTop, b.top),
    distinct,
  };
}

/** Query-string form of the options (only what the server reads). */
export function seasonalOptsQuery(o: SeasonalScanOpts): Record<string, string> {
  return {
    minYears: String(o.minYears), minDays: String(o.minDays), maxDays: String(o.maxDays),
    steps: String(o.steps), grid: o.grid, top: String(o.top), distinct: o.distinct ? "1" : "0",
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** Start dates (MM-DD) for a grid. Week / 3-day grids step from Jan 1 of a
 *  non-leap year, so Feb 29 never appears. */
export function seasonalStarts(grid: SeasonalGrid): string[] {
  if (grid === "month") return MONTHS.map((_, i) => `${pad(i + 1)}-01`);
  if (grid === "semimonth") return MONTHS.flatMap((_, i) => [`${pad(i + 1)}-01`, `${pad(i + 1)}-15`]);
  const step = grid === "week" ? 7 : 3;
  const out: string[] = [];
  for (let doy = 0; doy < 365; doy += step) {
    const d = new Date(Date.UTC(2021, 0, 1 + doy));
    out.push(`${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`);
  }
  return out;
}

/** Window lengths: `steps` values evenly spaced over [minDays, maxDays], deduped.
 *  steps = 3 reproduces the old [min, mid, max]. */
export function seasonalDurations(minDays: number, maxDays: number, steps: number): number[] {
  if (steps <= 1 || maxDays === minDays) return [minDays];
  const out: number[] = [];
  for (let i = 0; i < steps; i++) out.push(Math.round(minDays + ((maxDays - minDays) * i) / (steps - 1)));
  return out.filter((v, i, a) => a.indexOf(v) === i);
}

export function seasonalCandidateCount(o: Pick<SeasonalScanOpts, "grid" | "minDays" | "maxDays" | "steps">): number {
  return seasonalStarts(o.grid).length * seasonalDurations(o.minDays, o.maxDays, o.steps).length;
}

/** Days since 1970-01-01 of a valid proleptic-Gregorian date (H. Hinnant's days_from_civil). */
function daysFromCivil(y: number, m: number, d: number): number {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m > 2 ? m - 3 : m + 9) + 2) / 5) + d - 1;
  return era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy - 719468;
}
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n));

export function isoAddDays(iso: string, days: number): string {
  // Fast path for a valid "YYYY-MM-DD" and whole days: plain day arithmetic, no Date objects —
  // the seasonal scans and path charts call this millions of times. Identical to the Date
  // version below (exhaustively checked: scripts/test-iso-add-days.ts); anything else goes there.
  if (iso.length === 10 && iso.charCodeAt(4) === 45 && iso.charCodeAt(7) === 45 && Number.isInteger(days)) {
    const y = +iso.slice(0, 4), m = +iso.slice(5, 7), d = +iso.slice(8, 10);
    if (Number.isInteger(y) && Number.isInteger(m) && Number.isInteger(d) && y >= 1000 && m >= 1 && m <= 12 && d >= 1
      && d <= (m === 2 && isLeap(y) ? 29 : DAYS_IN_MONTH[m - 1])) {
      const z = daysFromCivil(y, m, d) + days + 719468;
      const era = Math.floor(z / 146097);
      const doe = z - era * 146097;
      const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
      const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
      const mp = Math.floor((5 * doy + 2) / 153);
      const dd = doy - Math.floor((153 * mp + 2) / 5) + 1;
      const mm = mp < 10 ? mp + 3 : mp - 9;
      const yy = yoe + era * 400 + (mm <= 2 ? 1 : 0);
      if (yy >= 1000 && yy <= 9999) return `${yy}-${pad2(mm)}-${pad2(dd)}`;
      // out of the 4-digit range: the Date path below formats it
    }
  }
  const dt = new Date(iso + "T00:00:00Z");
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

const labelOf = (iso: string) => `${MONTHS[parseInt(iso.slice(5, 7)) - 1]} ${parseInt(iso.slice(8, 10))}`;
const doyOf = (mmdd: string) => {
  const d = Date.UTC(2021, parseInt(mmdd.slice(0, 2)) - 1, parseInt(mmdd.slice(3, 5)));
  return Math.round((d - Date.UTC(2021, 0, 1)) / 86400000);
};
const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length;
  return m % 2 ? s[(m - 1) / 2] : (s[m / 2 - 1] + s[m / 2]) / 2;
};

/** Days two windows share on the 365-day calendar circle. */
function overlapDays(a: SeasonalScanWindow, b: SeasonalScanWindow): number {
  const as = doyOf(a.startMMDD), bs = doyOf(b.startMMDD);
  let total = 0;
  for (const k of [-365, 0, 365]) {
    total += Math.max(0, Math.min(as + a.calendarDays, bs + k + b.calendarDays) - Math.max(as, bs + k));
  }
  return total;
}

function pickTop(sorted: SeasonalScanWindow[], top: number, distinct: boolean): SeasonalScanWindow[] {
  if (!distinct) return sorted.slice(0, top);
  const kept: SeasonalScanWindow[] = [];
  for (const w of sorted) {
    if (kept.length >= top) break;
    if (kept.some((k) => overlapDays(k, w) > Math.min(k.calendarDays, w.calendarDays) / 2)) continue;
    kept.push(w);
  }
  return kept;
}

/**
 * Scan every candidate window. `years` = the calendar years with data;
 * `returnFor(startISO, endISO)` = that year's % return over the window, or
 * null when the data can't price it.
 */
export function scanSeasonalWindows(
  years: number[],
  returnFor: (startISO: string, endISO: string) => number | null,
  opts: SeasonalScanOpts,
  /** Last data date (ISO). Windows open on it get `current`. */
  asOf?: string,
): { bullish: SeasonalScanWindow[]; bearish: SeasonalScanWindow[] } {
  const windows: SeasonalScanWindow[] = [];
  const durations = seasonalDurations(opts.minDays, opts.maxDays, opts.steps);
  for (const sMMDD of seasonalStarts(opts.grid)) {
    for (const dur of durations) {
      const rets: number[] = [];
      let startD = "", endD = "";
      for (const y of years) {
        const sDate = `${y}-${sMMDD}`;
        const eDate = isoAddDays(sDate, dur);
        const r = returnFor(sDate, eDate);
        if (r === null || !Number.isFinite(r)) continue;
        rets.push(r);
        if (!startD) { startD = sDate; endD = eDate; }
      }
      if (rets.length < opts.minYears) continue;
      const mean = rets.reduce((s, v) => s + v, 0) / rets.length;
      const variance = rets.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, rets.length - 1);
      const std = Math.sqrt(variance);
      windows.push({
        startLabel: labelOf(startD), endLabel: labelOf(endD),
        startMMDD: startD.slice(5), endMMDD: endD.slice(5),
        calendarDays: dur, avgReturn: mean, medianReturn: median(rets),
        winRate: (rets.filter((v) => (mean < 0 ? v < 0 : v > 0)).length / rets.length) * 100,
        years: rets.length,
        tStat: std === 0 ? 0 : mean / (std / Math.sqrt(rets.length)),
      });
    }
  }
  const bull = windows.filter((w) => w.avgReturn > 0).sort((a, b) => b.tStat - a.tStat);
  const bear = windows.filter((w) => w.avgReturn < 0).sort((a, b) => a.tStat - b.tStat);
  const out = { bullish: pickTop(bull, opts.top, opts.distinct), bearish: pickTop(bear, opts.top, opts.distinct) };
  if (asOf) for (const w of [...out.bullish, ...out.bearish]) {
    const c = currentOccurrence(w, asOf, returnFor);
    if (c) {
      w.current = c;
      // Live with a return so far: what did past years in the same spot go on to do?
      if (c.ret !== null && Number.isFinite(c.ret)) {
        const paths = seasonalWindowPaths(years, returnFor, w.startMMDD, w.calendarDays, asOf);
        const course = courseStats(paths, w.avgReturn >= 0 ? "bull" : "bear");
        if (course) w.course = course;
      }
    }
  }
  return out;
}

/** C1: from finished years' paths, years against (or on track) on this year's day-in and how
 *  they finished. `day` / `soFar` default to the live occurrence (`paths.current`). */
export function courseStats(paths: SeasonalPaths, side: "bull" | "bear", day?: number, soFar?: number): SeasonalCourse | null {
  const D = paths.days;
  const d = Math.min(D - 1, day ?? (paths.current ? paths.current.points.length - 1 : -1));
  const s = soFar ?? (paths.current ? paths.current.points[Math.min(d, paths.current.points.length - 1)] : NaN);
  if (d < 1 || !Number.isFinite(s) || !paths.years.length) return null;
  const sgn = side === "bull" ? 1 : -1;
  const against = sgn * s < 0;
  const restOf = (y: SeasonalPathYear) => ((1 + y.final / 100) / (1 + y.points[d] / 100) - 1) * 100;
  const finishedWay = (y: SeasonalPathYear) => sgn * y.final > 0;
  const ag = paths.years.filter((y) => sgn * y.points[d] < 0);
  const on = paths.years.filter((y) => sgn * y.points[d] >= 0);
  const comp = against ? ag : on;
  // As far the same way as this year (against: at least as deep; on track: at least as far ahead).
  const deep = paths.years.filter((y) => (against ? sgn * y.points[d] <= sgn * s : sgn * y.points[d] >= sgn * s));
  const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
  const rest = comp.map(restOf);
  return {
    day: d, days: D, soFar: s, against, n: paths.years.length,
    nAgainst: ag.length, recovered: ag.filter(finishedWay).length,
    nOnTrack: on.length, held: on.filter(finishedWay).length,
    restMean: mean(rest), restMedian: median(rest),
    nDeep: deep.length, deepFinished: deep.filter(finishedWay).length, deepRestMean: mean(deep.map(restOf)),
  };
}

/** The occurrence of `w` open on `asOf` (this year's, or last year's when it
 *  wraps into January), with its return so far. */
export function currentOccurrence(
  w: Pick<SeasonalScanWindow, "startMMDD" | "calendarDays">,
  asOf: string,
  returnFor: (startISO: string, endISO: string) => number | null,
): SeasonalCurrent | null {
  const y = parseInt(asOf.slice(0, 4));
  for (const yr of [y, y - 1]) {
    const start = `${yr}-${w.startMMDD}`;
    const end = isoAddDays(start, w.calendarDays);
    if (start <= asOf && asOf <= end) {
      const r = asOf > start ? returnFor(start, asOf) : null;
      const daysIn = Math.round((Date.parse(asOf + "T00:00:00Z") - Date.parse(start + "T00:00:00Z")) / 86400000);
      return { start, end, asOf, ret: r !== null && Number.isFinite(r) ? r : null, daysIn };
    }
  }
  return null;
}

// ─── In-window path ───────────────────────────────────────────────────────────
//
// How a window's move unfolds day by day. For each finished year the path is
// the cumulative % return from the window start to start + d calendar days,
// d = 0..days, priced with the SAME returnFor as the scan, so a year's last
// point equals the return the tables use. Days with no new close repeat the
// previous value (weekends / holidays).

export interface SeasonalPathYear {
  year: number;
  start: string;
  end: string;
  /** Cumulative % return at calendar day d (index = d, length days + 1). */
  points: number[];
  /** Last point (the window return). */
  final: number;
}

export interface SeasonalPaths {
  startMMDD: string;
  days: number;
  asOf?: string;
  /** Finished occurrences (end on or before asOf), oldest first. */
  years: SeasonalPathYear[];
  /** This year's occurrence while it is open, up to asOf (points shorter). */
  current: SeasonalPathYear | null;
}

function pathFor(start: string, days: number, upTo: number, returnFor: (s: string, e: string) => number | null): number[] {
  const pts: number[] = [0];
  let last = 0;
  for (let d = 1; d <= upTo; d++) {
    const r = returnFor(start, isoAddDays(start, d));
    if (r !== null && Number.isFinite(r)) last = r;
    pts.push(last);
  }
  return pts;
}

export function seasonalWindowPaths(
  years: number[],
  returnFor: (startISO: string, endISO: string) => number | null,
  startMMDD: string,
  days: number,
  asOf?: string,
): SeasonalPaths {
  const out: SeasonalPaths = { startMMDD, days, asOf, years: [], current: null };
  for (const y of years) {
    const start = `${y}-${startMMDD}`;
    const end = isoAddDays(start, days);
    if (asOf && end > asOf) {
      if (start <= asOf) {
        const upTo = Math.round((Date.parse(asOf + "T00:00:00Z") - Date.parse(start + "T00:00:00Z")) / 86400000);
        const pts = pathFor(start, days, upTo, returnFor);
        out.current = { year: y, start, end, points: pts, final: pts[pts.length - 1] };
      }
      continue;
    }
    // Same inclusion rule as the scan: the window must be priceable end to end.
    const fin = returnFor(start, end);
    if (fin === null || !Number.isFinite(fin)) continue;
    const pts = pathFor(start, days, days, returnFor);
    pts[days] = fin;
    out.years.push({ year: y, start, end, points: pts, final: fin });
  }
  return out;
}

export interface SeasonalPathSummary {
  side: "bull" | "bear";
  n: number;
  /** Per day d: across-year mean / median / 25th / 75th / min / max (%). */
  mean: number[];
  median: number[];
  p25: number[];
  p75: number[];
  min: number[];
  max: number[];
  /** Per day d: % of years on the pattern's side (> 0 bull, < 0 bear). */
  onSide: number[];
  /** Average share of days 1..N each year spent on the pattern's side (%). */
  timeOnSide: number;
  /** Share of the average total move made in each fifth of the window (%), sums to ~100. */
  fifths: number[];
  /** First day the average path reaches half / all of its final value. */
  halfDay: number | null;
  /** Day the average path is most in the pattern's favour, and its value. */
  peakDay: number;
  peakValue: number;
  /** Median (across years) of each year's worst point against the pattern (%; ≤ 0 means against). */
  medianWorst: number;
  /** Years that were ever ≥ 2% against the pattern inside the window. */
  yearsAgainst2: number;
  shape: "steady" | "front" | "back" | "concentrated" | "spread" | "lumpy" | "choppy" | "weak";
  shapeText: string;
}

const quant = (sorted: number[], q: number) => {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};

/** Summary of finished-year paths, read from the pattern's side (bear: down is good). */
export function summarizeSeasonalPaths(paths: SeasonalPaths, side: "bull" | "bear"): SeasonalPathSummary | null {
  const ys = paths.years;
  const D = paths.days;
  if (!ys.length) return null;
  const sgn = side === "bull" ? 1 : -1;
  const mean: number[] = [], median: number[] = [], p25: number[] = [], p75: number[] = [], min: number[] = [], max: number[] = [], onSide: number[] = [];
  for (let d = 0; d <= D; d++) {
    const col = ys.map((y) => y.points[d]).sort((a, b) => a - b);
    mean.push(col.reduce((s, v) => s + v, 0) / col.length);
    median.push(quant(col, 0.5)); p25.push(quant(col, 0.25)); p75.push(quant(col, 0.75));
    min.push(col[0]); max.push(col[col.length - 1]);
    onSide.push(d === 0 ? 0 : (col.filter((v) => sgn * v > 0).length / col.length) * 100);
  }
  const timeOnSide = D > 0
    ? (ys.reduce((s, y) => s + y.points.slice(1).filter((v) => sgn * v > 0).length / D, 0) / ys.length) * 100
    : 0;
  // Where the move happens: the average path's change over each fifth.
  const total = mean[D];
  const cuts = [0, 1, 2, 3, 4, 5].map((k) => Math.round((D * k) / 5));
  const fifths = [0, 1, 2, 3, 4].map((k) => (Math.abs(total) > 1e-9 ? ((mean[cuts[k + 1]] - mean[cuts[k]]) / total) * 100 : 0));
  let halfDay: number | null = null;
  for (let d = 0; d <= D; d++) if (sgn * mean[d] >= (sgn * total) / 2 && sgn * total > 0) { halfDay = d; break; }
  let peakDay = 0;
  for (let d = 0; d <= D; d++) if (sgn * mean[d] > sgn * mean[peakDay]) peakDay = d;
  const worsts = ys.map((y) => Math.min(...y.points.map((v) => sgn * v))).sort((a, b) => a - b);
  const medianWorst = quant(worsts, 0.5);
  const yearsAgainst2 = worsts.filter((w) => w <= -2).length;

  const maxFifth = Math.max(...fifths);
  const maxIdx = fifths.indexOf(maxFifth);
  const firstTwo = fifths[0] + fifths[1], lastTwo = fifths[3] + fifths[4];
  // Is the end result itself reliable? Below |t| 1 the shape is just noise.
  const finals = ys.map((y) => y.final);
  const fMean = finals.reduce((a, b) => a + b, 0) / finals.length;
  const fSd = Math.sqrt(finals.reduce((a, v) => a + (v - fMean) ** 2, 0) / Math.max(1, finals.length - 1));
  const tFinal = fSd === 0 ? 0 : fMean / (fSd / Math.sqrt(finals.length));
  let shape: SeasonalPathSummary["shape"];
  const minFifth = Math.min(...fifths);
  const minIdx = fifths.indexOf(minFifth);
  if (sgn * total <= 0 || Math.abs(tFinal) < 1) shape = "weak";
  // A fifth that takes back half the move or more: gains AND give-backs.
  else if (minFifth <= -50) shape = "choppy";
  else if (maxFifth >= 60) shape = "lumpy";
  else if (firstTwo >= 70) shape = "front";
  else if (lastTwo >= 70) shape = "back";
  else if (maxFifth <= 40 && timeOnSide >= 60) shape = "steady";
  // One fifth carries 45–60%: leans on one stretch, short of "lumpy".
  else if (maxFifth > 45) shape = "concentrated";
  // No stretch dominates (and it isn't steady enough to call "steady").
  else shape = "spread";
  const FIFTHS = ["first", "second", "middle", "fourth", "last"];
  const fifthName = FIFTHS[maxIdx];
  const shapeText = {
    weak: sgn * total <= 0
      ? "No consistent move: the average path ends on the wrong side."
      : `No reliable move: the average ends at ${total >= 0 ? "+" : ""}${total.toFixed(2)}% with t = ${tFinal.toFixed(1)}, so the shape is mostly noise.`,
    choppy: `Choppy: the biggest gain comes in the ${fifthName} fifth (${maxFifth.toFixed(0)}% of the move) but the ${FIFTHS[minIdx]} fifth gives back ${Math.abs(minFifth).toFixed(0)}% of it.`,
    lumpy: maxFifth > 100
      ? `Lumpy: the whole move comes in the ${fifthName} fifth of the window (${maxFifth.toFixed(0)}% of it); the rest of the window gives some back.`
      : `Lumpy: ${maxFifth.toFixed(0)}% of the move comes in the ${fifthName} fifth of the window.`,
    front: `Front-loaded: ${firstTwo.toFixed(0)}% of the move is made in the first two-fifths.`,
    back: `Back-loaded: ${lastTwo.toFixed(0)}% of the move comes in the last two-fifths.`,
    steady: `Steady: the move builds through the window (no fifth over ${maxFifth.toFixed(0)}%), on the right side ${timeOnSide.toFixed(0)}% of days.`,
    concentrated: `Concentrated: ${maxFifth.toFixed(0)}% of the move comes in the ${fifthName} fifth; the rest is spread across the window.`,
    spread: `Spread out: no stretch dominates (the biggest, the ${fifthName} fifth, carries ${maxFifth.toFixed(0)}%), and the price is on the right side ${timeOnSide.toFixed(0)}% of days.`,
  }[shape];
  return { side, n: ys.length, mean, median, p25, p75, min, max, onSide, timeOnSide, fifths, halfDay, peakDay, peakValue: mean[peakDay], medianWorst, yearsAgainst2, shape, shapeText };
}

/** One year's own stats for the per-year table (pattern's side). */
export function seasonalYearStats(y: SeasonalPathYear, side: "bull" | "bear"): { timeOnSide: number; worst: number; best: number } {
  const sgn = side === "bull" ? 1 : -1;
  const pts = y.points.slice(1);
  return {
    timeOnSide: pts.length ? (pts.filter((v) => sgn * v > 0).length / pts.length) * 100 : 0,
    worst: Math.min(0, ...y.points.map((v) => sgn * v)) * sgn,
    best: Math.max(0, ...y.points.map((v) => sgn * v)) * sgn,
  };
}
