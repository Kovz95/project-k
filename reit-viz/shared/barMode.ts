// Daily / Weekly / Monthly bars for Event Lab › Performance (every view).
// A weekly or monthly bar is the LAST close of its calendar week (Mon–Sun) or month,
// stamped on that close's date; the forming period's bar is the latest close. Engines
// then run unchanged on the coarse series: dates resolve to the bar on or before
// (so a window starting 1 Mar on monthly bars prices from the February close), and
// bar-count constants (event windows, regime horizons, rank horizons) scale by
// barsFor().
export type BarMode = "daily" | "weekly" | "monthly";
export const BAR_MODES: readonly BarMode[] = ["daily", "weekly", "monthly"];

export const parseBarMode = (v: unknown): BarMode => (v === "weekly" || v === "monthly" ? v : "daily");

/** Trading days per bar (scaling daily bar counts) and bars per year (annualising). */
export const DAYS_PER_BAR: Record<BarMode, number> = { daily: 1, weekly: 5, monthly: 21 };
export const BARS_PER_YEAR: Record<BarMode, number> = { daily: 252, weekly: 52, monthly: 12 };
/** Short unit for labels ("5d", "4w", "3mo"). */
export const BAR_UNIT: Record<BarMode, string> = { daily: "d", weekly: "w", monthly: "mo" };

/** A daily bar count in this mode's bars (≥ 1). 21 → 4 weekly / 1 monthly. */
export const barsFor = (dailyBars: number, mode: BarMode): number =>
  mode === "daily" ? dailyBars : Math.max(1, Math.round(dailyBars / DAYS_PER_BAR[mode]));

/** A daily-denominated HORIZON (5 = 1W, 21 = 1M …) in bars: 0 when it is shorter than half
 *  a bar (1W on monthly bars), which callers treat as "no value". */
export const horizonBars = (dailyH: number, mode: BarMode): number =>
  mode === "daily" ? dailyH : (Math.abs(dailyH) / DAYS_PER_BAR[mode] < 0.5 ? 0 : Math.sign(dailyH) * Math.round(Math.abs(dailyH) / DAYS_PER_BAR[mode]));

/** Is the calendar week (Mon–Sun) or month holding `date` over once `date` closes? True when
 *  no weekday is left in it after `date`. Without `isHoliday`, a holiday on the period's last
 *  weekday counts as left, so that period completes one session late — never early (no
 *  look-ahead). With a market calendar (shared/usMarketCalendar holidayCalendarFor, for series
 *  that are entirely US-listed) its holidays are skipped, so e.g. the Thursday before Good
 *  Friday closes the week. Daily bars are always complete. */
export function isPeriodComplete(date: string, mode: BarMode, isHoliday?: (iso: string) => boolean): boolean {
  if (mode === "daily") return true;
  const t0 = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
  if (!Number.isFinite(t0)) return false;
  const k0 = barKey(date, mode);
  for (let t = t0 + 86400000; ; t += 86400000) {
    const d = new Date(t);
    const iso = d.toISOString().slice(0, 10);
    if (barKey(iso, mode) !== k0) return true;
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6 && !isHoliday?.(iso)) return false;
  }
}

/** One shared date per bucket, so series on different calendars land on the same bar: weekly →
 *  that week's Friday (Monday-based weeks; Saturday / Sunday stamps fold back to it), monthly →
 *  the month's 1st (FRED's monthly stamp). Daily returns the date. */
export function periodStamp(date: string, mode: BarMode): string {
  if (mode === "daily") return date;
  if (mode === "monthly") return `${date.slice(0, 7)}-01`;
  const t = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
  const dow = new Date(t).getUTCDay(); // 0 Sun … 6 Sat
  const toFri = dow === 0 ? -2 : 5 - dow; // Sunday belongs to the Monday-based week before
  return new Date(t + toFri * 86400000).toISOString().slice(0, 10);
}

/** Last finite value of each bucket, dated periodStamp (points sorted by time). Daily returns the input. */
export function resampleStamped<T extends { time: string; value: number }>(points: readonly T[], mode: BarMode): T[] {
  if (mode === "daily") return points as T[];
  const out: T[] = [];
  for (const p of points) {
    if (!Number.isFinite(p.value)) continue;
    const time = periodStamp(p.time, mode);
    const q = { ...p, time };
    if (out.length && out[out.length - 1].time === time) out[out.length - 1] = q;
    else out.push(q);
  }
  return out;
}

/** Bucket key of an ISO date: Monday-based week number, or year·12 + month. */
export function barKey(date: string, mode: BarMode): number {
  if (mode === "monthly") return +date.slice(0, 4) * 12 + (+date.slice(5, 7) - 1);
  const days = Math.floor(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / 86400000);
  // 1970-01-01 was a Thursday: +3 puts each Monday at the start of a bucket.
  return Math.floor((days + 3) / 7);
}

export interface CoarseAxis {
  mode: BarMode;
  /** One date per bar: the last daily date in its bucket. */
  dates: string[];
  /** Daily index → bar index. */
  bucketOf: Int32Array;
}

/** Coarse axis over a sorted daily date axis. */
export function coarseAxis(dates: readonly string[], mode: BarMode): CoarseAxis {
  const bucketOf = new Int32Array(dates.length);
  const out: string[] = [];
  let prevKey = Number.NaN;
  for (let i = 0; i < dates.length; i++) {
    const k = barKey(dates[i], mode);
    if (k !== prevKey) { out.push(dates[i]); prevKey = k; } else out[out.length - 1] = dates[i];
    bucketOf[i] = out.length - 1;
  }
  return { mode, dates: out, bucketOf };
}

/** {daily idx → value} onto the coarse axis: each bar keeps its bucket's latest value. */
export function coarseIdxMap(map: Map<number, number>, axis: CoarseAxis): Map<number, number> {
  const best = new Map<number, number>(); // bar → daily idx kept
  for (const k of map.keys()) {
    if (k < 0 || k >= axis.bucketOf.length) continue;
    const b = axis.bucketOf[k];
    const cur = best.get(b);
    if (cur === undefined || k > cur) best.set(b, k);
  }
  const out = new Map<number, number>();
  for (const b of [...best.keys()].sort((x, y) => x - y)) out.set(b, map.get(best.get(b)!)!);
  return out;
}

/** Last bar of each bucket (bars sorted by date). Daily returns the input. */
export function resampleBars<T extends { date: string }>(bars: readonly T[], mode: BarMode): T[] {
  if (mode === "daily") return bars as T[];
  const out: T[] = [];
  let prevKey = Number.NaN;
  for (const b of bars) {
    const k = barKey(b.date, mode);
    if (k !== prevKey) { out.push(b); prevKey = k; } else out[out.length - 1] = b;
  }
  return out;
}

/** Parallel dates/values arrays → last finite value of each bucket. */
export function resampleSeries(dates: readonly string[], values: readonly (number | null)[], mode: BarMode): { dates: string[]; values: (number | null)[] } {
  if (mode === "daily") return { dates: dates as string[], values: values as (number | null)[] };
  const od: string[] = [], ov: (number | null)[] = [];
  let prevKey = Number.NaN;
  for (let i = 0; i < dates.length; i++) {
    const k = barKey(dates[i], mode);
    const v = values[i];
    if (k !== prevKey) { od.push(dates[i]); ov.push(v ?? null); prevKey = k; continue; }
    od[od.length - 1] = dates[i];
    if (v != null && Number.isFinite(v)) ov[ov.length - 1] = v;
  }
  return { dates: od, values: ov };
}
