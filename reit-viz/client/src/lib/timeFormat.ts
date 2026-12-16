// How the app writes times (docs/time-zone-plan.md §4, docs/clock-format-plan.md):
// the only place that turns a moment into text. Plain functions that take the
// zone, or the zone and the clock (a TimeView) when they write a time of day,
// because the server uses some of them (push notifications); components get
// them from useTimeView() or useTimeZone() (lib/timeZone.ts).
//
// A moment (a run, a save, a trigger, an hourly bar) is shown in the chosen
// zone. A calendar day (a daily, weekly or monthly bar) is a date and never
// converts: formatBarDay, formatBar with intraday false, and formatCalendarDay.
import { dayDelta, zonedToUtc } from "@shared/marketHours";
import type { Clock } from "@shared/timeZonePref";

type Instant = Date | string | number | null | undefined;

/** Where and how to write a time of day: the zone, and 12-hour ("9:40 PM") or 24-hour ("21:40"). */
export interface TimeView {
  readonly zone: string;
  readonly clock: Clock;
}
export type { Clock };

/**
 * Intl's option for the clock. "h23", not `hour12: false`, which some browsers
 * print as "24:05" just after midnight. 24-hour times get two-digit hours.
 */
const cycle = (clock: Clock) => ({ hourCycle: clock === "24h" ? "h23" : "h12" }) as const;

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

const LABEL_LOCALES = ["en-US", "en-GB", "en-AU", "en-NZ"] as const;

/**
 * The zone's short name at that moment: "GMT" or "BST", "EST" or "EDT", else
 * "GMT+3". Each English locale abbreviates only its own zones (US English calls
 * London's summer time "GMT+1"), so this asks them in turn.
 */
export function zoneLabel(tz: string, at: Instant = new Date()): string {
  if (FIXED_LABELS[tz]) return FIXED_LABELS[tz];
  const d = toDate(at) ?? new Date();
  const names = LABEL_LOCALES.map((locale) =>
    formatter(locale, tz, { timeZoneName: "short" })
      .formatToParts(d)
      .find((p) => p.type === "timeZoneName")?.value,
  );
  return pickZoneLabel(names) || tz;
}

/**
 * The first real abbreviation among each locale's name for the zone, else the
 * first offset ("GMT-3"). An offset of zero is "GMT": Chrome on GitHub's
 * ubuntu26/20261214 runner image names London's winter "GMT+0" in every locale
 * (2026-12-16; the same Chrome on the image before says "GMT").
 */
export function pickZoneLabel(names: readonly (string | undefined)[]): string {
  let first = "";
  for (const name of names) {
    if (!name) continue;
    if (!/^(GMT|UTC)[+\-−]/.test(name)) return name;
    first ||= name;
  }
  return /^(GMT|UTC)[+\-−]0{1,2}(:00)?$/.test(first) ? "GMT" : first;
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

/** The time of day alone: "9:40 PM" or "21:40". */
const timeOfDay = (d: Date, t: TimeView, seconds = false): string =>
  formatter("en-US", t.zone, { hour: "numeric", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}), ...cycle(t.clock) }).format(d);

/** "9:40:03 PM" or "21:40:03". The column or card says which zone. */
export function formatClockSeconds(v: Instant, t: TimeView): string {
  const d = toDate(v);
  return d ? timeOfDay(d, t, true) : NONE;
}

/** "9:40 PM GMT" or "21:40 GMT". */
export function formatClock(v: Instant, t: TimeView): string {
  const d = toDate(v);
  return d ? `${timeOfDay(d, t)} ${zoneLabel(t.zone, d)}` : NONE;
}

/** "Thursday". */
export function formatWeekday(v: Instant, tz: string): string {
  const d = toDate(v);
  return d ? formatter("en-US", tz, { weekday: "long" }).format(d) : NONE;
}

/** A coming run: "9:40 PM GMT" today, "Fri, Dec 11, 2:10 AM GMT" on another day. */
export function formatRunAt(v: Instant, t: TimeView, now: Date = new Date()): string {
  const d = toDate(v);
  if (!d) return NONE;
  if (dayKey(d, t.zone) === dayKey(now, t.zone)) return formatClock(d, t);
  const f = formatter("en-US", t.zone, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...cycle(t.clock) });
  return `${f.format(d)} ${zoneLabel(t.zone, d)}`;
}

/** "Fri 2:30 PM" or "Fri 14:30". */
export function formatDayClock(v: Instant, t: TimeView): string {
  const d = toDate(v);
  return d ? formatter("en-US", t.zone, { weekday: "short", hour: "numeric", minute: "2-digit", ...cycle(t.clock) }).format(d) : NONE;
}

/**
 * A coming run in a table whose heading names the zone: "9:40 PM" today,
 * "Fri 2:10 AM" within the week, "Dec 31, 9:40 PM" after that.
 */
export function formatRunCell(v: Instant, t: TimeView, now: Date = new Date()): string {
  const d = toDate(v);
  if (!d) return NONE;
  const days = dayDelta(d.getTime(), dayKey(now, t.zone), t.zone);
  if (days > 0 && days < 7) return formatDayClock(d, t);
  const time = timeOfDay(d, t);
  return days === 0 ? time : `${formatter("en-US", t.zone, { month: "short", day: "numeric" }).format(d)}, ${time}`;
}

/** A past event: "9:41 PM GMT" today, "Dec 2, 9:41 PM GMT" before that. */
export function formatEventTime(v: Instant, t: TimeView, now: Date = new Date()): string {
  const d = toDate(v);
  if (!d) return NONE;
  const time = formatClock(d, t);
  return dayKey(d, t.zone) === dayKey(now, t.zone) ? time : `${formatter("en-US", t.zone, { month: "short", day: "numeric" }).format(d)}, ${time}`;
}

/** A save, an upload or a run: "Dec 10, 9:40 PM GMT", with the year when it isn't this one. */
export function formatMoment(v: Instant, t: TimeView, now: Date = new Date()): string {
  const d = toDate(v);
  if (!d) return NONE;
  const sameYear = dayKey(d, t.zone).slice(0, 4) === dayKey(now, t.zone).slice(0, 4);
  const f = formatter("en-US", t.zone, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), hour: "numeric", minute: "2-digit", ...cycle(t.clock) });
  return `${f.format(d)} ${zoneLabel(t.zone, d)}`;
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
export function formatDateTime(v: Instant, t: TimeView): string {
  const d = toDate(v);
  return d ? formatter("en-US", t.zone, { dateStyle: "medium", timeStyle: "short", ...cycle(t.clock) }).format(d) : NONE;
}

/** "Dec 10, 2026, 9:40:03 PM GMT". */
export function formatFull(v: Instant, t: TimeView): string {
  const d = toDate(v);
  return d ? `${formatter("en-US", t.zone, { dateStyle: "medium", timeStyle: "medium", ...cycle(t.clock) }).format(d)} ${zoneLabel(t.zone, d)}` : NONE;
}

/**
 * Alert Monitoring's stamp: "2026-12-10, 21:40:03", or "2026-12-10, 9:40:03 PM"
 * in 12-hour (or to the minute). The column says which zone. A file passes
 * clock "24h" whatever the setting, so a spreadsheet reads it as a time.
 */
export function formatStamp(v: Instant, t: TimeView, { seconds = true } = {}): string {
  const d = toDate(v);
  if (!d) return NONE;
  if (t.clock === "12h") return `${dayKey(d, t.zone)}, ${timeOfDay(d, t, seconds)}`;
  return formatter("en-CA", t.zone, {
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
export function formatMatchDate(v: unknown, t: TimeView): string {
  if (typeof v !== "string" || v === "") return "";
  const d = v.includes("T") ? toDate(v) : null;
  return d ? `${dayKey(d, t.zone)} ${formatClock(d, t)}` : v;
}

// The worker stores a job's start as text, always in New York time
// (stockalert/inbox/system.go etTime; pinned by system_test.go there).
const STORED_ET_TIME = /(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2}):(\d{2}) (AM|PM) ET\b/g;

/** A job-status line with its New York time rewritten in the chosen zone and clock. */
export function localizeJobLine(line: string, t: TimeView): string {
  return line.replace(STORED_ET_TIME, (_m, date: string, hh: string, mm: string, ss: string, half: string) => {
    const hour = (Number(hh) % 12) + (half === "PM" ? 12 : 0);
    return formatFull(zonedToUtc(date, `${String(hour).padStart(2, "0")}:${mm}`, NEW_YORK) + Number(ss) * 1000, t);
  });
}

// Hourly research runs key their bars by the New York clock (lib/hourlyBars, lib/gapBars).
const NEW_YORK_BAR = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/;

/** A research bar's key as text: "2026-12-10 10:30" (New York) is "2026-12-10 15:30 GMT" in London; a date stays a date. */
export function formatResearchBar(key: string, t: TimeView): string {
  const m = NEW_YORK_BAR.exec(key);
  return m ? formatHourlyBar(zonedToUtc(m[1], m[2], NEW_YORK) / 1000, t) : key;
}

/**
 * Help text. A nightly job's hour is a moment: "runs at 22:45 UTC" reads "runs
 * at 10:45 PM GMT" in London. Any other 24-hour reading is a wall clock and
 * only takes the chosen clock: "opens 13:30 in London" reads "opens 1:30 PM in
 * London" in 12-hour. One pass, so a converted time isn't read again.
 */
export function localizeHelpTimes(text: string, t: TimeView, now: Date = new Date()): string {
  return text.replace(/\b(\d{2}:\d{2})\b( UTC\b)?/g, (_m, hhmm: string, utc?: string) =>
    utc ? formatClock(`${dayKey(now, "UTC")}T${hhmm}:00Z`, t) : formatWallClock(hhmm, t.clock));
}

// ── a clock reading with no date: an exchange's own hours, Market Hours ──

/** "16:00" -> "4:00 PM" or "16:00" ("09:30" in 24-hour); with seconds "4:00:05 PM". Anything else as it is. */
export function formatWallClock(hhmm: string, clock: Clock, seconds?: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return hhmm || NONE;
  const hour = Number(m[1]);
  const rest = `${m[2]}${seconds ? `:${seconds}` : ""}`;
  return clock === "24h" ? `${String(hour).padStart(2, "0")}:${rest}` : `${hour % 12 || 12}:${rest} ${hour >= 12 ? "PM" : "AM"}`;
}

/** An hour mark on a timeline or a group's label: "2 PM" or "2:30 PM", "14:00" in 24-hour. */
export function formatHourMark(hhmm: string, clock: Clock): string {
  const text = formatWallClock(hhmm, clock);
  return clock === "12h" ? text.replace(":00 ", " ") : text;
}

/** "2:30 PM" from a 12-hour reading the alert services write ("2:30 PM", "2:30pm"); anything else as it is. */
export function formatWallClockText(text: string, clock: Clock): string {
  const m = /^(\d{1,2}):(\d{2})\s*([AaPp])\.?[Mm]\.?$/.exec(text.trim());
  if (!m) return text || NONE;
  const hour = (Number(m[1]) % 12) + (m[3].toUpperCase() === "P" ? 12 : 0);
  return formatWallClock(`${hour}:${m[2]}`, clock);
}

/** Every 24-hour reading inside a sentence or range ("09:30–16:00"), in the chosen clock. */
export const wallClockText = (text: string, clock: Clock): string =>
  text.replace(/\b\d\d:\d\d\b/g, (m) => formatWallClock(m, clock));

/** "14:30" in the zone, for arithmetic. */
const clock24 = (d: Date, tz: string) => formatter("en-GB", tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);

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
export function sessionTime(tradingDay: string, hhmm: string, exchangeTz: string, t: TimeView): SessionTime | null {
  if (!/^\d{2}:\d{2}$/.test(hhmm) || !exchangeTz) return null;
  const at = new Date(zonedToUtc(tradingDay, hhmm, exchangeTz));
  if (Number.isNaN(at.getTime())) return null;
  const days = dayDelta(at.getTime(), tradingDay, t.zone);
  const [h, m] = clock24(at, t.zone).split(":").map(Number);
  return {
    at,
    text: formatWallClock(`${h}:${String(m).padStart(2, "0")}`, t.clock),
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

/** The hovered hourly bar, next to the values: "2026-12-10 14:30 GMT" (24-hour), "2026-12-10 2:30 PM GMT" (12-hour). */
export function formatHourlyBar(epochSeconds: number, t: TimeView): string {
  const d = new Date(epochSeconds * 1000);
  return `${dayKey(d, t.zone)} ${timeOfDay(d, t)} ${zoneLabel(t.zone, d)}`;
}

/** The crosshair's label under an hourly chart, in the chart library's style: "10 Dec '26   14:30 GMT". */
export function formatHourlyCrosshair(epochSeconds: number, t: TimeView): string {
  const d = new Date(epochSeconds * 1000);
  const [y, , day] = dayKey(d, t.zone).split("-");
  return `${day} ${formatter("en-US", t.zone, { month: "short" }).format(d)} '${y.slice(2)}   ${timeOfDay(d, t)} ${zoneLabel(t.zone, d)}`;
}

/**
 * A mark on an hourly chart's time axis, or null for the library's own. It puts
 * a year, month or day mark on the first bar of each UTC day; where that bar is
 * on another date in the chosen zone, the mark must say that date.
 */
export function formatHourlyTick(epochSeconds: number, mark: "year" | "month" | "day" | "time", t: TimeView): string | null {
  const d = new Date(epochSeconds * 1000);
  if (mark === "time") return timeOfDay(d, t);
  const tz = t.zone;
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
export function formatBar(v: Instant, intraday: boolean, t: TimeView): string {
  return intraday ? formatDateTime(v, t) : formatBarDay(v);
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
