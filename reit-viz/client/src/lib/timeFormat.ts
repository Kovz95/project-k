// How the app writes times (docs/time-zone-plan.md §4): the only place that
// turns a moment into text. Plain functions that take the zone, because the
// server uses some of them (push notifications); components get the zone from
// useTimeZone() (lib/timeZone.ts).
//
// A moment (a run, a save, a trigger, an hourly bar) is shown in the chosen
// zone. A calendar day (a daily, weekly or monthly bar) is a date and never
// converts: formatBarDay, formatBar with intraday false, and formatCalendarDay.
import { dayDelta, zonedToUtc } from "@shared/marketHours";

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

/** "London (GMT)", or just "UTC" when the two are the same. */
export function zoneName(tz: string): string {
  const city = zoneCity(tz);
  const label = zoneLabel(tz);
  return city === label ? city : `${city} (${label})`;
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

/** "Fri 2:30 PM". */
export function formatDayClock(v: Instant, tz: string): string {
  const d = toDate(v);
  return d ? formatter("en-US", tz, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(d) : NONE;
}

/**
 * A coming run in a table whose heading names the zone: "9:40 PM" today,
 * "Fri 2:10 AM" within the week, "Dec 31, 9:40 PM" after that.
 */
export function formatRunCell(v: Instant, tz: string, now: Date = new Date()): string {
  const d = toDate(v);
  if (!d) return NONE;
  const days = dayDelta(d.getTime(), dayKey(now, tz), tz);
  if (days > 0 && days < 7) return formatDayClock(d, tz);
  const time = formatter("en-US", tz, { hour: "numeric", minute: "2-digit" }).format(d);
  return days === 0 ? time : `${formatter("en-US", tz, { month: "short", day: "numeric" }).format(d)}, ${time}`;
}

/** A past event: "9:41 PM GMT" today, "Dec 2, 9:41 PM GMT" before that. */
export function formatEventTime(v: Instant, tz: string, now: Date = new Date()): string {
  const d = toDate(v);
  if (!d) return NONE;
  const time = formatClock(d, tz);
  return dayKey(d, tz) === dayKey(now, tz) ? time : `${formatter("en-US", tz, { month: "short", day: "numeric" }).format(d)}, ${time}`;
}

/** A save, an upload or a run: "Dec 10, 9:40 PM GMT", with the year when it isn't this one. */
export function formatMoment(v: Instant, tz: string, now: Date = new Date()): string {
  const d = toDate(v);
  if (!d) return NONE;
  const sameYear = dayKey(d, tz).slice(0, 4) === dayKey(now, tz).slice(0, 4);
  const f = formatter("en-US", tz, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), hour: "numeric", minute: "2-digit" });
  return `${f.format(d)} ${zoneLabel(tz, d)}`;
}

/** "Dec 10, 2026". */
export function formatDate(v: Instant, tz: string): string {
  const d = toDate(v);
  return d ? formatter("en-US", tz, { dateStyle: "medium" }).format(d) : NONE;
}

/** "Thu, Dec 10, 2026": a day's heading over the things that happened in it. */
export function formatWeekdayDate(v: Instant, tz: string): string {
  const d = toDate(v);
  return d ? formatter("en-US", tz, { weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(d) : NONE;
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

// Hourly research runs key their bars by the New York clock (lib/hourlyBars, lib/gapBars).
const NEW_YORK_BAR = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/;

/** A research bar's key as text: "2026-12-10 10:30" (New York) is "2026-12-10 15:30 GMT" in London; a date stays a date. */
export function formatResearchBar(key: string, tz: string): string {
  const m = NEW_YORK_BAR.exec(key);
  return m ? formatHourlyBar(zonedToUtc(m[1], m[2], NEW_YORK) / 1000, tz) : key;
}

/** Help text naming a nightly job's hour: "runs at 22:45 UTC" reads "runs at 10:45 PM GMT" in London. */
export function localizeUtcTimes(text: string, tz: string, now: Date = new Date()): string {
  return text.replace(/\b(\d{2}:\d{2}) UTC\b/g, (_m, hhmm: string) => formatClock(`${dayKey(now, "UTC")}T${hhmm}:00Z`, tz));
}

// ── an exchange's own hours, in the chosen zone ──

/** "16:00" -> "4:00 PM"; anything else as it is. */
export function formatWallClock(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return hhmm || NONE;
  const hour = Number(m[1]);
  return `${hour % 12 || 12}:${m[2]} ${hour >= 12 ? "PM" : "AM"}`;
}

export interface SessionTime {
  /** The moment, for <time dateTime>. */
  at: Date;
  /** "11:00 PM" */
  text: string;
  /** "−1 day" when the chosen zone is still on the day before the exchange's trading day, "+1 day" after it, else "". */
  dayTag: string;
  /** Minutes since the trading day's midnight in the chosen zone, to sort by. */
  minutes: number;
}

/** An exchange's wall-clock time on one of its trading days ("10:00", Sydney), as the chosen zone reads it. */
export function sessionTime(tradingDay: string, hhmm: string, exchangeTz: string, tz: string): SessionTime | null {
  if (!/^\d{2}:\d{2}$/.test(hhmm) || !exchangeTz) return null;
  const at = new Date(zonedToUtc(tradingDay, hhmm, exchangeTz));
  if (Number.isNaN(at.getTime())) return null;
  const days = dayDelta(at.getTime(), tradingDay, tz);
  const [h, m] = formatter("en-GB", tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at).split(":").map(Number);
  return {
    at,
    text: formatWallClock(`${h}:${String(m).padStart(2, "0")}`),
    dayTag: days === 0 ? "" : `${days < 0 ? "−" : "+"}${Math.abs(days)} day`,
    minutes: days * 1440 + h * 60 + m,
  };
}

/** The date it is in a zone: "2026-12-10". */
export function dayInZone(v: Instant, tz: string): string {
  const d = toDate(v);
  return d ? dayKey(d, tz) : "";
}

// ── hourly bars on a chart (client/src/lib/chartTimeAxis.ts) ──

const clock24 = (d: Date, tz: string) => formatter("en-GB", tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);

/** The hovered hourly bar, next to the values: "2026-12-10 14:30 GMT". */
export function formatHourlyBar(epochSeconds: number, tz: string): string {
  const d = new Date(epochSeconds * 1000);
  return `${dayKey(d, tz)} ${clock24(d, tz)} ${zoneLabel(tz, d)}`;
}

/** The crosshair's label under an hourly chart, in the chart library's style: "10 Dec '26   14:30 GMT". */
export function formatHourlyCrosshair(epochSeconds: number, tz: string): string {
  const d = new Date(epochSeconds * 1000);
  const [y, , day] = dayKey(d, tz).split("-");
  return `${day} ${formatter("en-US", tz, { month: "short" }).format(d)} '${y.slice(2)}   ${clock24(d, tz)} ${zoneLabel(tz, d)}`;
}

/**
 * A mark on an hourly chart's time axis, or null for the library's own. It puts
 * a year, month or day mark on the first bar of each UTC day; where that bar is
 * on another date in the chosen zone, the mark must say that date.
 */
export function formatHourlyTick(epochSeconds: number, mark: "year" | "month" | "day" | "time", tz: string): string | null {
  const d = new Date(epochSeconds * 1000);
  if (mark === "time") return clock24(d, tz);
  const here = dayKey(d, tz);
  const utc = d.toISOString().slice(0, 10);
  if (here === utc) return null;
  const same = mark === "year" ? 4 : 7; // "2026", "2026-12"
  if (here.slice(0, same) === utc.slice(0, same)) return mark === "day" ? String(Number(here.slice(8))) : null;
  return formatter("en-US", tz, { month: "short", day: "numeric" }).format(d);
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
