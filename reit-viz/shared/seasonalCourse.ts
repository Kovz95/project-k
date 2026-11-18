// "Does a live window that starts badly stay the course?" — the pooled out-of-sample
// study (docs/live-window-course-plan.md C4). Pure; shared by the server route (stocks)
// and the page's worker (pairs / baskets).
//
// For each test year Y: pick each name's top windows from years BEFORE Y only (the
// same scan the page runs), then in year Y check every picked window at 25 / 50 / 75 %
// of its length: was it against the pattern so far, did it still finish the pattern's
// way, and what did the rest of the window return in the pattern's direction.
// Placebo: for every picked window, a window of the same length and side with a
// random start — what a "window" with no seasonal history does in the same spot.
import { scanSeasonalWindows, seasonalStarts, isoAddDays, type SeasonalScanOpts } from "./seasonalScan";
import type { BarMode } from "./barMode";

export const COURSE_CHECKPOINTS = [0.25, 0.5, 0.75] as const;

/** n, finished-the-pattern's-way count, rest-of-window sum / sum of squares (pattern direction, %). */
export interface CourseAcc { n: number; fin: number; rest: number; restSq: number }
/** Keyed `${side}|${checkpointIdx}|${against ? 1 : 0}|${placebo ? 1 : 0}`. */
export type CourseStudyRaw = { cells: Record<string, CourseAcc>; names: number; windows: number; testYears: number[] };

export interface CourseStudyCfg {
  /** Most recent years to test (each picks its windows from the years before it). */
  testYears: number;
  /** Last data date; windows ending after it are skipped. */
  asOf: string;
  seed?: number;
}

const key = (side: "bull" | "bear", k: number, against: boolean, placebo: boolean) => `${side}|${k}|${against ? 1 : 0}|${placebo ? 1 : 0}`;

export function courseStudy(
  years: number[],
  returnFor: (startISO: string, endISO: string) => number | null,
  opts: SeasonalScanOpts,
  cfg: CourseStudyCfg,
): CourseStudyRaw {
  const out: CourseStudyRaw = { cells: {}, names: 1, windows: 0, testYears: [] };
  const add = (side: "bull" | "bear", k: number, against: boolean, placebo: boolean, fin: boolean, rest: number) => {
    const kk = key(side, k, against, placebo);
    const a = out.cells[kk] ?? (out.cells[kk] = { n: 0, fin: 0, rest: 0, restSq: 0 });
    a.n++; if (fin) a.fin++; a.rest += rest; a.restSq += rest * rest;
  };
  let seed = (cfg.seed ?? 7) >>> 0;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const starts = seasonalStarts(opts.grid);
  const sorted = [...years].sort((a, b) => a - b);
  const testYs = sorted.slice(-cfg.testYears);
  const check = (Y: number, startMMDD: string, D: number, side: "bull" | "bear", placebo: boolean): boolean => {
    const start = `${Y}-${startMMDD}`;
    const end = isoAddDays(start, D);
    if (end > cfg.asOf) return false;
    const fin = returnFor(start, end);
    if (fin === null || !Number.isFinite(fin)) return false;
    const sgn = side === "bull" ? 1 : -1;
    COURSE_CHECKPOINTS.forEach((at, k) => {
      const d = Math.max(1, Math.round(at * D));
      const s = returnFor(start, isoAddDays(start, d));
      if (s === null || !Number.isFinite(s)) return;
      const rest = sgn * ((1 + fin / 100) / (1 + s / 100) - 1) * 100;
      add(side, k, sgn * s < 0, placebo, sgn * fin > 0, rest);
    });
    return true;
  };
  for (const Y of testYs) {
    const prior = sorted.filter((y) => y < Y);
    if (prior.length < opts.minYears) continue;
    const picks = scanSeasonalWindows(prior, returnFor, opts);
    let used = false;
    for (const [side, list] of [["bull", picks.bullish], ["bear", picks.bearish]] as const) {
      for (const w of list) {
        if (!check(Y, w.startMMDD, w.calendarDays, side, false)) continue;
        used = true;
        out.windows++;
        // Placebo twin: same length and side, random start on the same grid.
        for (let tries = 0; tries < 5; tries++) if (check(Y, starts[Math.floor(rnd() * starts.length)], w.calendarDays, side, true)) break;
      }
    }
    if (used) out.testYears.push(Y);
  }
  return out;
}

export function mergeCourseStudies(list: CourseStudyRaw[]): CourseStudyRaw {
  const out: CourseStudyRaw = { cells: {}, names: 0, windows: 0, testYears: [] };
  const ys = new Set<number>();
  for (const r of list) {
    out.names += r.names; out.windows += r.windows; r.testYears.forEach((y) => ys.add(y));
    for (const [k, a] of Object.entries(r.cells)) {
      const b = out.cells[k] ?? (out.cells[k] = { n: 0, fin: 0, rest: 0, restSq: 0 });
      b.n += a.n; b.fin += a.fin; b.rest += a.rest; b.restSq += a.restSq;
    }
  }
  out.testYears = [...ys].sort((a, b) => a - b);
  return out;
}

export interface CourseStat { n: number; finished: number | null; rest: number | null; restT: number | null }
export interface CourseCell {
  side: "bull" | "bear";
  at: number;
  against: CourseStat; onTrack: CourseStat; all: CourseStat;
  placeboAgainst: CourseStat; placeboOnTrack: CourseStat; placeboAll: CourseStat;
}

const statOf = (a: CourseAcc | undefined, b?: CourseAcc): CourseStat => {
  const n = (a?.n ?? 0) + (b?.n ?? 0);
  if (!n) return { n: 0, finished: null, rest: null, restT: null };
  const fin = (a?.fin ?? 0) + (b?.fin ?? 0), sum = (a?.rest ?? 0) + (b?.rest ?? 0), sq = (a?.restSq ?? 0) + (b?.restSq ?? 0);
  const mean = sum / n;
  const v = n > 1 ? (sq - n * mean * mean) / (n - 1) : 0;
  return { n, finished: (fin / n) * 100, rest: mean, restT: v > 0 ? mean / Math.sqrt(v / n) : null };
};

/** Merge per-name results and turn them into side × checkpoint cells. */
export function summarizeCourseStudy(list: CourseStudyRaw[]) {
  const m = mergeCourseStudies(list);
  const cells: CourseCell[] = [];
  for (const side of ["bull", "bear"] as const) {
    COURSE_CHECKPOINTS.forEach((at, k) => {
      const c = (ag: boolean, pl: boolean) => m.cells[key(side, k, ag, pl)];
      cells.push({
        side, at,
        against: statOf(c(true, false)), onTrack: statOf(c(false, false)), all: statOf(c(true, false), c(false, false)),
        placeboAgainst: statOf(c(true, true)), placeboOnTrack: statOf(c(false, true)), placeboAll: statOf(c(true, true), c(false, true)),
      });
    });
  }
  return { cells, names: m.names, windows: m.windows, testYears: m.testYears };
}

/** The page's composite pricing (PerfFamily barsSeasonalPricing): dates resolve to the
 *  first bar on or after; a start more than 7 days from its target is not priced.
 *  `change` (docs/metric-expansion-plan.md §3.1): level mode = (b − a) × scale for a
 *  metric's level change; omitted = % change (price, unchanged). */
export function barsPricing(bars: { date: string; close: number }[], change?: { mode: "pct" | "level"; scale: number } | null) {
  const lvl = change?.mode === "level" ? change.scale : null;
  const first = (iso: string) => { let lo = 0, hi = bars.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (bars[m].date >= iso) { ans = m; hi = m - 1; } else lo = m + 1; } return ans; };
  const years = [...new Set(bars.map((b) => parseInt(b.date.slice(0, 4))))].sort((a, b) => a - b);
  const returnFor = (sDate: string, eDate: string): number | null => {
    const si = first(sDate), ei = first(eDate);
    if (si < 0 || ei < 0 || ei <= si) return null;
    if (bars[si].date > isoAddDays(sDate, 7)) return null;
    const a = bars[si].close, b = bars[ei].close;
    if (lvl !== null) return Number.isFinite(a) && Number.isFinite(b) ? (b - a) * lvl : null;
    return a > 0 && b > 0 ? (b / a - 1) * 100 : null;
  };
  return { years, asOf: bars.length ? bars[bars.length - 1].date : "", returnFor };
}

/** barsPricing on weekly / monthly bars (shared/barMode): the bar on or before each date, the
 *  start bar within one bar of it, nothing past the last bar. Daily / absent = barsPricing. */
export function barsPricingOn(bars: { date: string; close: number }[], change?: { mode: "pct" | "level"; scale: number } | null, bar?: BarMode | null) {
  if (!bar || bar === "daily") return barsPricing(bars, change);
  const lvl = change?.mode === "level" ? change.scale : null;
  const slack = bar === "monthly" ? 35 : 10;
  const last = (iso: string) => { let lo = 0, hi = bars.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (bars[m].date <= iso) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; };
  const years = [...new Set(bars.map((b) => parseInt(b.date.slice(0, 4))))].sort((a, b) => a - b);
  const asOf = bars.length ? bars[bars.length - 1].date : "";
  const returnFor = (sDate: string, eDate: string): number | null => {
    if (eDate > asOf) return null;
    const si = last(sDate), ei = last(eDate);
    if (si < 0 || ei <= si || bars[si].date < isoAddDays(sDate, -slack)) return null;
    const a = bars[si].close, b = bars[ei].close;
    if (lvl !== null) return Number.isFinite(a) && Number.isFinite(b) ? (b - a) * lvl : null;
    return a > 0 && b > 0 ? (b / a - 1) * 100 : null;
  };
  return { years, asOf, returnFor };
}
