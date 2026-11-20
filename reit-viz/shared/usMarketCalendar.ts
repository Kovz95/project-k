// NYSE full-day closures, computed from the exchange's standing rules — no feed needed.
// Used by the Setups monthly log (server/setupsLog) to tell whether today is the last
// trading day of the month, so the month-end entry is written that evening, before the
// next session's close (the model's entry price).
//
// Rules (NYSE, Juneteenth from 2022): New Year's Day (Sunday → Monday; a Saturday New
// Year is NOT observed on the Friday before), MLK Day (3rd Mon Jan), Presidents' Day
// (3rd Mon Feb), Good Friday, Memorial Day (last Mon May), Juneteenth (Jun 19), Independence
// Day (Jul 4), Labor Day (1st Mon Sep), Thanksgiving (4th Thu Nov), Christmas (Dec 25).
// Saturday holidays move to Friday, Sunday ones to Monday. One-off closures (national days
// of mourning, weather) can't be predicted — the log's late path covers those.

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const dow = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** n-th given weekday (0 = Sun) of a month; n = -1 → the last one. */
function nthWeekday(y: number, m: number, weekday: number, n: number): number {
  if (n > 0) { const first = dow(y, m, 1); return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7; }
  const last = daysIn(y, m), ld = dow(y, m, last);
  return last - ((ld - weekday + 7) % 7);
}

/** Western (Gregorian) Easter Sunday — the anonymous Gregorian algorithm. */
export function easterSunday(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return ymd(y, month, day);
}

/** A fixed-date holiday moved off the weekend (Sat → Fri, Sun → Mon); null when not observed. */
function observed(y: number, m: number, d: number, satToFri = true): string | null {
  const w = dow(y, m, d);
  if (w === 6) {
    if (!satToFri) return null;
    const t = new Date(Date.UTC(y, m - 1, d - 1));
    return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  if (w === 0) { const t = new Date(Date.UTC(y, m - 1, d + 1)); return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); }
  return ymd(y, m, d);
}

const cache = new Map<number, Set<string>>();
/** NYSE full-day closures in a calendar year (YYYY-MM-DD). */
export function nyseHolidays(y: number): Set<string> {
  const hit = cache.get(y);
  if (hit) return hit;
  const out = new Set<string>();
  const add = (s: string | null) => { if (s && s.startsWith(String(y))) out.add(s); };
  add(observed(y, 1, 1, false));
  add(ymd(y, 1, nthWeekday(y, 1, 1, 3)));
  add(ymd(y, 2, nthWeekday(y, 2, 1, 3)));
  const easter = new Date(`${easterSunday(y)}T12:00:00Z`);
  easter.setUTCDate(easter.getUTCDate() - 2);
  add(easter.toISOString().slice(0, 10));
  add(ymd(y, 5, nthWeekday(y, 5, 1, -1)));
  if (y >= 2022) add(observed(y, 6, 19));
  add(observed(y, 7, 4));
  add(ymd(y, 9, nthWeekday(y, 9, 1, 1)));
  add(ymd(y, 11, nthWeekday(y, 11, 4, 4)));
  add(observed(y, 12, 25));
  cache.set(y, out);
  return out;
}

/** Weekday and not an NYSE holiday. */
export function isNyseTradingDay(date: string): boolean {
  const [y, m, d] = date.split("-").map(Number);
  const w = dow(y, m, d);
  return w !== 0 && w !== 6 && !nyseHolidays(y).has(date);
}

/** The last NYSE trading day of the month `date` falls in. */
export function lastNyseTradingDayOfMonth(date: string): string {
  const [y, m] = date.split("-").map(Number);
  for (let d = daysIn(y, m); d >= 1; d--) { const s = ymd(y, m, d); if (isNyseTradingDay(s)) return s; }
  return ymd(y, m, 1);
}

/** The first NYSE trading day after `date`. */
export function nextNyseTradingDay(date: string): string {
  const t = new Date(`${date}T12:00:00Z`);
  for (let k = 0; k < 15; k++) {
    t.setUTCDate(t.getUTCDate() + 1);
    const s = t.toISOString().slice(0, 10);
    if (isNyseTradingDay(s)) return s;
  }
  return t.toISOString().slice(0, 10);
}

/** The next month-end on or after `date` (that month's last trading day, or the next month's once it has passed). */
export function nextNyseMonthEnd(date: string): string {
  const me = lastNyseTradingDayOfMonth(date);
  if (me >= date) return me;
  const [y, m] = date.split("-").map(Number);
  return lastNyseTradingDayOfMonth(m === 12 ? ymd(y + 1, 1, 1) : ymd(y, m + 1, 1));
}

/** A weekday NYSE full-day closure (by the standing rules above). */
export const isNyseHoliday = (date: string): boolean => nyseHolidays(+date.slice(0, 4)).has(date.slice(0, 10));

// ── Period completeness for US-listed series (shared/barMode isPeriodComplete) ──
// A week / month whose last weekday is an NYSE holiday completes on its last TRADING day
// instead of a session late — but only for series that are entirely US-listed: a non-US name
// trades on some US holidays (Juneteenth, July 4), so it keeps the late-never-early rule.

// Single-letter share-class suffixes that stay US (BRK.B / BRK-B). Any other suffix, including
// the single-letter foreign ones (.L London, .T Tokyo, .V TSX Venture, .F Frankfurt), is foreign.
const US_CLASS_LETTERS = new Set(["A", "B", "C", "D", "E", "K"]);
/** True only for a plain US-listed price symbol (AAPL, BRK.B, BRK-B). Pairs, baskets, indices,
 *  global row ids (054052, *RY), crypto / FX and suffixed foreign listings are NOT — unknown is
 *  treated as not US, which keeps the conservative rule. */
export function isUsListedSymbol(sym: string | null | undefined): boolean {
  const s = String(sym ?? "").trim().toUpperCase();
  if (!s || s.includes("/") || s.includes(":") || s.startsWith("^") || s.includes("=") || /^[0-9*]/.test(s)) return false;
  const m = /^([A-Z]{1,6})(?:[.-]([A-Z0-9]{1,4}))?$/.exec(s);
  return !!m && (m[2] === undefined || US_CLASS_LETTERS.has(m[2]));
}

export type HolidayFn = (date: string) => boolean;
/** The holiday calendar a period-completeness check may use for a series built from `symbols`
 *  ("A/B" pairs split into their legs): NYSE when EVERY leg is US-listed, else undefined (no
 *  holidays assumed, so a period never completes early). */
export function holidayCalendarFor(...symbols: (string | null | undefined)[]): HolidayFn | undefined {
  const legs = symbols.flatMap((s) => String(s ?? "").split("/")).map((s) => s.trim()).filter(Boolean);
  return legs.length && legs.every(isUsListedSymbol) ? isNyseHoliday : undefined;
}

/** New York calendar date and minutes after midnight for a UTC instant. */
export function nyClock(utcMs: number = Date.now()): { date: string; mins: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, mins: (Number(parts.hour) % 24) * 60 + Number(parts.minute) };
}
