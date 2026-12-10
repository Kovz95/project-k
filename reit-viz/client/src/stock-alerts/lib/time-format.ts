// How the Stock Alerts section writes times (docs/time-zone-plan.md §4): the
// only place in it that formats a clock time or a date. Plain functions that
// take the zone, because the server uses some of them (push notifications);
// components get the zone from useTimeZone() (client/src/lib/timeZone.ts).
//
// A moment (a run, a trigger, an hourly bar) is shown in the chosen zone. A
// calendar day (a daily, weekly or monthly bar) is a date and never converts:
// formatBarDay, formatBar with intraday false, and formatCalendarDay.
import { zonedToUtc } from "@shared/marketHours";

type Instant = Date | string | number | null | undefined;

const NEW_YORK = "America/New_York";
const NONE = "—";

function toDate(v: Instant): Date | null {
  if (v == null || v === "") return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Making an Intl formatter is slow; a table of 500 rows uses the same few.
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(locale: string, timeZone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${timeZone}|${JSON.stringify(options)}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { ...options, timeZone });
    formatters.set(key, f);
  }
  return f;
}

// ── the zone's own name ──

// Zones that keep one clock all year and that no English locale abbreviates.
const FIXED_LABELS: Record<string, string> = {
  UTC: "UTC",
  "Asia/Tokyo": "JST",
  "Asia/Seoul": "KST",
  "Asia/Hong_Kong": "HKT",
  "Asia/Singapore": "SGT",
  "Asia/Kolkata": "IST",
  "Asia/Calcutta": "IST",
  "Africa/Johannesburg": "SAST",
};

/**
 * The zone's short name at that moment: "GMT" or "BST", "EST" or "EDT", else
 * "GMT+3". Each English locale abbreviates only its own zones (US English calls
 * London's summer time "GMT+1"), so this asks them in turn.
 */
export function zoneLabel(tz: string, at: Instant = new Date()): string {
  if (FIXED_LABELS[tz]) return FIXED_LABELS[tz];
  const d = toDate(at) ?? new Date();
  let first = "";
  for (const locale of ["en-US", "en-GB", "en-AU", "en-NZ"]) {
    const name = formatter(locale, tz, { timeZoneName: "short" })
      .formatToParts(d)
      .find((p) => p.type === "timeZoneName")?.value;
    if (!name) continue;
    if (!/^(GMT|UTC)[+\-−]/.test(name)) return name;
    first ||= name;
  }
  return first || tz;
}

// Browsers still list some zones by an old spelling.
const CITY_NAMES: Record<string, string> = {
  "Asia/Calcutta": "Kolkata",
  "Asia/Saigon": "Ho Chi Minh",
  "Asia/Katmandu": "Kathmandu",
  "Asia/Rangoon": "Yangon",
  "Europe/Kiev": "Kyiv",
  "America/Buenos_Aires": "Buenos Aires",
};

/** The zone's place, for a column heading: "London", "New York". */
export function zoneCity(tz: string): string {
  return CITY_NAMES[tz] ?? (tz.split("/").pop() || tz).replace(/_/g, " ");
}

// ── moments, in the chosen zone ──

const dayKey = (d: Date, tz: string) => formatter("en-CA", tz, { year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** "9:40:03 PM". The column or card says which zone. */
export function formatClockSeconds(v: Instant, tz: string): string {
  const d = toDate(v);
  return d ? formatter("en-US", tz, { hour: "numeric", minute: "2-digit", second: "2-digit" }).format(d) : NONE;
}

/** "9:40 PM GMT". */
export function formatClock(v: Instant, tz: string): string {
  const d = toDate(v);
  return d ? `${formatter("en-US", tz, { hour: "numeric", minute: "2-digit" }).format(d)} ${zoneLabel(tz, d)}` : NONE;
}

/** "Thursday". */
export function formatWeekday(v: Instant, tz: string): string {
  const d = toDate(v);
  return d ? formatter("en-US", tz, { weekday: "long" }).format(d) : NONE;
}

/** A coming run: "9:40 PM GMT" today, "Fri, Dec 11, 2:10 AM GMT" on another day. */
export function formatRunAt(v: Instant, tz: string, now: Date = new Date()): string {
  const d = toDate(v);
  if (!d) return NONE;
  if (dayKey(d, tz) === dayKey(now, tz)) return formatClock(d, tz);
  const f = formatter("en-US", tz, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return `${f.format(d)} ${zoneLabel(tz, d)}`;
}

/** A past event: "9:41 PM GMT" today, "Dec 2, 9:41 PM GMT" before that. */
export function formatEventTime(v: Instant, tz: string, now: Date = new Date()): string {
  const d = toDate(v);
  if (!d) return NONE;
  const time = formatClock(d, tz);
  return dayKey(d, tz) === dayKey(now, tz) ? time : `${formatter("en-US", tz, { month: "short", day: "numeric" }).format(d)}, ${time}`;
}

/** "Dec 10, 2026". */
export function formatDate(v: Instant, tz: string): string {
  const d = toDate(v);
  return d ? formatter("en-US", tz, { dateStyle: "medium" }).format(d) : NONE;
}

/** "Dec 10, 2026, 9:40 PM". The column says which zone. */
export function formatDateTime(v: Instant, tz: string): string {
  const d = toDate(v);
  return d ? formatter("en-US", tz, { dateStyle: "medium", timeStyle: "short" }).format(d) : NONE;
}

/** "Dec 10, 2026, 9:40:03 PM GMT". */
export function formatFull(v: Instant, tz: string): string {
  const d = toDate(v);
  return d ? `${formatter("en-US", tz, { dateStyle: "medium", timeStyle: "medium" }).format(d)} ${zoneLabel(tz, d)}` : NONE;
}

/** Alert Monitoring's 24-hour stamp: "2026-12-10, 21:40:03" (or to the minute). The column says which zone. */
export function formatStamp(v: Instant, tz: string, { seconds = true } = {}): string {
  const d = toDate(v);
  if (!d) return NONE;
  return formatter("en-CA", tz, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}),
    hourCycle: "h23",
  }).format(d);
}

/** The scanner's match: "2026-12-10 2:30 PM GMT" for an hourly bar; a daily or weekly one is already a date. */
export function formatMatchDate(v: unknown, tz: string): string {
  if (typeof v !== "string" || v === "") return "";
  const d = v.includes("T") ? toDate(v) : null;
  return d ? `${dayKey(d, tz)} ${formatClock(d, tz)}` : v;
}

// The worker stores a job's start as text, always in New York time
// (stockalert/inbox/system.go etTime; pinned by system_test.go there).
const STORED_ET_TIME = /(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2}):(\d{2}) (AM|PM) ET\b/g;

/** A job-status line with its New York time rewritten in the chosen zone. */
export function localizeJobLine(line: string, tz: string): string {
  return line.replace(STORED_ET_TIME, (_m, date: string, hh: string, mm: string, ss: string, half: string) => {
    const hour = (Number(hh) % 12) + (half === "PM" ? 12 : 0);
    return formatFull(zonedToUtc(date, `${String(hour).padStart(2, "0")}:${mm}`, NEW_YORK) + Number(ss) * 1000, tz);
  });
}

// ── calendar days, the same in every zone ──

/** A daily, weekly or monthly bar's date ("Dec 9, 2026"). These arrive as midnight UTC. */
export function formatBarDay(v: Instant): string {
  return formatDate(v, "UTC");
}

/** A price bar's time: an hourly bar is a moment, any other a calendar day. */
export function formatBar(v: Instant, intraday: boolean, tz: string): string {
  return intraday ? formatDateTime(v, tz) : formatBarDay(v);
}

const DAY_STYLES = {
  full: { month: "short", day: "numeric", year: "numeric" },
  monthDay: { month: "short", day: "numeric" },
  monthYear: { month: "short", year: "2-digit" },
} satisfies Record<string, Intl.DateTimeFormatOptions>;

/** A "YYYY-MM-DD" date: "Dec 9, 2026", "Dec 9" or "Dec 26" (month and year). */
export function formatCalendarDay(day: string, style: keyof typeof DAY_STYLES = "full"): string {
  const d = toDate(`${day.slice(0, 10)}T00:00:00Z`);
  return d ? formatter("en-US", "UTC", DAY_STYLES[style]).format(d) : day;
}
