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

export function isoAddDays(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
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
    if (c) w.current = c;
  }
  return out;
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
