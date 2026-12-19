// The one rule for weekly and monthly bars (docs/one-price-source-plan.md step 7): a copy of the alert database's,
// `calendar.WeeklyBars` / `MonthlyBars` (stockalert/calendar/period_bars.go), which every writer of its weekly and
// monthly tables uses. stockalert/calendar/testdata/period_bars.json holds the two to the same bars
// (scripts/period-bars.test.ts), and `verify-prod.yml what=bars action=periods` compares this rule on the copy's
// daily bars with the store's own weekly and monthly ones. Every viz resampler groups and aggregates through it.
// Pure: no DOM, no fs.
//
// - A week runs Monday to Sunday: a real weekend session (India, crypto) joins the week it ends. The store stamps it
//   with its Friday (`end`).
// - A month is the calendar month, stamped with its last daily bar.
// - A period's bar: its first open above 0, its highest high, its lowest low above 0, its last close, its volumes
//   summed. FMP writes 0 for a value it lacks and the store's writers read a NULL as 0 (the copy holds it as NaN): the
//   open and the low skip such a day, and a missing high never wins. With no day that has one, the first day's.
//
// viz draws a period at its last daily bar (`last`), so a weekly candle lands on a day the chart already has; the
// store's stamp is `end`. The values are the same.

export type PeriodFreq = "weekly" | "monthly";

const DAY_MS = 86_400_000;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Days since 1970-01-01 of a date's first ten characters ("YYYY-MM-DD"); NaN for anything else (a day that doesn't
 *  exist, 2026-02-30, included). Called per bar in Pair Rank's loops: no allocation. */
export function dayNumber(iso: string): number {
  if (typeof iso !== "string" || iso.length < 10 || iso.charCodeAt(4) !== 45 || iso.charCodeAt(7) !== 45) return NaN;
  const y = num(iso, 0, 4), m = num(iso, 5, 7), d = num(iso, 8, 10);
  if (!(m >= 1 && m <= 12 && d >= 1)) return NaN;
  const leap = m === 2 && ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0);
  if (d > MONTH_DAYS[m - 1] + (leap ? 1 : 0)) return NaN;
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
}

/** The decimal number in iso[from, to), NaN when any character isn't a digit. */
function num(s: string, from: number, to: number): number {
  let n = 0;
  for (let i = from; i < to; i++) {
    const c = s.charCodeAt(i) - 48;
    if (c < 0 || c > 9) return NaN;
    n = n * 10 + c;
  }
  return n;
}

const isoOfDay = (d: number): string => new Date(d * DAY_MS).toISOString().slice(0, 10);

/** The Monday-to-Sunday week a date is in, numbered so that 1970-01-05 (a Monday) starts week 1. */
export function weekNumber(iso: string): number {
  return Math.floor((dayNumber(iso) + 3) / 7);
}

/** The calendar month a date is in: year × 12 + month − 1. */
export function monthNumber(iso: string): number {
  return Number.isFinite(dayNumber(iso)) ? num(iso, 0, 4) * 12 + num(iso, 5, 7) - 1 : NaN;
}

/** The week or month a date is in (NaN for no date: such a bar is a period of its own). */
export function periodNumber(iso: string, freq: PeriodFreq): number {
  return freq === "weekly" ? weekNumber(iso) : monthNumber(iso);
}

/** The same numbers from a day number (days since 1970-01-01), for a caller that holds days, not dates. */
export function weekOfDay(day: number): number {
  return Math.floor((day + 3) / 7);
}
export function monthOfDay(day: number): number {
  if (!Number.isFinite(day)) return NaN;
  // Days → civil year and month, without a Date (H. Hinnant's civil_from_days).
  const z = day + 719468, era = Math.floor(z / 146097), doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100)), mp = Math.floor((5 * doy + 2) / 153);
  const m = mp < 10 ? mp + 3 : mp - 9, y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  return y * 12 + m - 1;
}
export function periodOfDay(day: number, freq: PeriodFreq): number {
  return freq === "weekly" ? weekOfDay(day) : monthOfDay(day);
}

/** The day number of the Friday of a day's Monday-to-Sunday week (calendar.WeekEndingFriday). */
export function fridayOfDay(day: number): number {
  const isoDow = (((day + 3) % 7) + 7) % 7 + 1; // 1970-01-01 was a Thursday (4)
  return day - (isoDow - 5);
}

/** calendar.WeekEndingFriday: the Friday of a date's Monday-to-Sunday week. */
export function weekEndingFriday(iso: string): string {
  return isoOfDay(fridayOfDay(dayNumber(iso)));
}

/** Where each period runs in `dates` (oldest first): the first and last index of each, inclusive. Consecutive dates
 *  of one week or month make one period. */
export function periodRanges(dates: ArrayLike<string>, freq: PeriodFreq, from = 0, to = dates.length): { start: number[]; end: number[] } {
  return rangesOf((i) => periodNumber(dates[i], freq), from, to);
}

/** periodRanges for day numbers. */
export function periodRangesOfDays(days: ArrayLike<number>, freq: PeriodFreq, from = 0, to = days.length): { start: number[]; end: number[] } {
  return rangesOf((i) => periodOfDay(days[i], freq), from, to);
}

function rangesOf(periodAt: (i: number) => number, from: number, to: number): { start: number[]; end: number[] } {
  const start: number[] = [], end: number[] = [];
  let cur = NaN;
  for (let i = from; i < to; i++) {
    const p = periodAt(i);
    if (start.length && p === cur) end[end.length - 1] = i;
    else { start.push(i); end.push(i); cur = p; }
  }
  return { start, end };
}

/** A daily series' columns; a missing open, high or low is the close. */
export interface DailyColumns {
  opens?: ArrayLike<number>;
  highs?: ArrayLike<number>;
  lows?: ArrayLike<number>;
  closes: ArrayLike<number>;
  volumes?: ArrayLike<number | undefined>;
}

export interface PeriodValues {
  open: number;
  high: number;
  low: number;
  close: number;
  /** The volumes summed; none when the last day has none (a period running past the stored volume). */
  volume: number | undefined;
}

/** One period's bar from the days [start, end] (calendar.periodOf). */
export function periodValues(c: DailyColumns, start: number, end: number): PeriodValues {
  const opens = c.opens ?? c.closes, highs = c.highs ?? c.closes, lows = c.lows ?? c.closes, vols = c.volumes;
  let open = opens[start];
  for (let i = start; i <= end; i++) {
    if (opens[i] > 0) {
      open = opens[i];
      break;
    }
  }
  let high = highs[start], low = lows[start], lowAbove0 = NaN, volume = 0;
  for (let i = start; i <= end; i++) {
    if (highs[i] > high || Number.isNaN(high)) high = highs[i];
    if (lows[i] < low) low = lows[i];
    if (lows[i] > 0 && (Number.isNaN(lowAbove0) || lows[i] < lowAbove0)) lowAbove0 = lows[i];
    const v = vols?.[i];
    if (Number.isFinite(v)) volume += v as number;
  }
  const lastVolume = vols?.[end];
  return {
    open,
    high,
    low: lowAbove0 > 0 ? lowAbove0 : low,
    close: c.closes[end],
    volume: Number.isFinite(lastVolume) ? volume : undefined,
  };
}

export interface PeriodBar extends PeriodValues {
  /** The store's stamp: a week's Friday, a month's last daily bar. */
  end: string;
  /** The period's last daily bar, where viz draws it. */
  last: string;
  /** The period's days in the input: [first, lastIndex]. */
  first: number;
  lastIndex: number;
}

/** The weekly or monthly bars of a daily series (dates ascending), by the one rule. */
export function periodBars(days: DailyColumns & { dates: ArrayLike<string> }, freq: PeriodFreq): PeriodBar[] {
  const { start, end } = periodRanges(days.dates, freq);
  return start.map((s, k) => {
    const e = end[k], last = days.dates[e];
    return { ...periodValues(days, s, e), end: freq === "weekly" ? weekEndingFriday(last) : last, last, first: s, lastIndex: e };
  });
}

/** calendar.WeeklyBars / MonthlyBars as the store applies them: days in any order (sorted by date first), a day whose
 *  date doesn't parse left out. */
export function storePeriodBars(
  rows: ReadonlyArray<{ date: string; open: number; high: number; low: number; close: number; volume: number }>,
  freq: PeriodFreq,
): PeriodBar[] {
  const ok = rows.filter((r) => Number.isFinite(dayNumber(r.date)) && r.date.length === 10);
  const sorted = ok.map((r, i) => [r, i] as const).sort((a, b) => (a[0].date < b[0].date ? -1 : a[0].date > b[0].date ? 1 : a[1] - b[1])).map(([r]) => r);
  return periodBars({
    dates: sorted.map((r) => r.date),
    opens: sorted.map((r) => r.open),
    highs: sorted.map((r) => r.high),
    lows: sorted.map((r) => r.low),
    closes: sorted.map((r) => r.close),
    volumes: sorted.map((r) => r.volume),
  }, freq);
}
