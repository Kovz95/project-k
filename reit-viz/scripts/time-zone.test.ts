// The app's times in the chosen zone and clock (docs/time-zone-plan.md,
// docs/clock-format-plan.md): the formatters, the stored New York job lines,
// Market Hours from any zone, the zone search, the settings themselves, and a
// scan of the client's source for times formatted elsewhere.
// Run: npx tsx --test scripts/time-zone.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  formatBar,
  formatBarDay,
  formatCalendarDay,
  dayInZone,
  formatClock,
  formatClockSeconds,
  formatDate,
  formatDateTime,
  formatDayClock,
  formatEventTime,
  formatFull,
  formatHourMark,
  formatHourlyBar,
  formatHourlyCrosshair,
  formatHourlyTick,
  formatMatchDate,
  formatMoment,
  formatResearchBar,
  formatRunAt,
  formatRunCell,
  formatStamp,
  formatWallClock,
  formatWallClockText,
  formatWeekday,
  formatWeekdayDate,
  localizeJobLine,
  localizeHelpTimes,
  sessionTime,
  wallClockText,
  zoneCity,
  zoneLabel,
  pickZoneLabel,
  zoneName,
  type Clock,
  type TimeView,
} from "@/lib/timeFormat";
import { alertPlainText } from "@/stock-alerts/lib/inbox-format";
import type { InboxNotificationData } from "@/stock-alerts/actions/inbox-actions";
import { usClockGaps } from "@shared/marketHours";
import { allZones, COMMON_ZONES, searchZones } from "@/lib/timeZoneList";

const LON = "Europe/London";
const NY = "America/New_York";
const TOK = "Asia/Tokyo";
const SYD = "Australia/Sydney";
/** A zone and a clock, as useTimeView() gives them. */
const v = (zone: string, clock: Clock = "12h"): TimeView => ({ zone, clock });
/** Intl writes a narrow space before AM/PM. */
const plain = (s: string) => s.replace(/\s+/g, " ");
const eq = (got: string, want: string) => assert.equal(plain(got), want);

test("NYSE's daily run (4:40 PM in New York) in London: winter, the weeks the clocks disagree, summer", () => {
  eq(formatClock("2026-12-10T21:40:00Z", v(NY)), "4:40 PM EST");
  eq(formatClock("2026-12-10T21:40:00Z", v(LON)), "9:40 PM GMT");
  eq(formatClock("2027-03-16T20:40:00Z", v(NY)), "4:40 PM EDT");
  eq(formatClock("2027-03-16T20:40:00Z", v(LON)), "8:40 PM GMT");
  eq(formatClock("2027-07-01T20:40:00Z", v(NY)), "4:40 PM EDT");
  eq(formatClock("2027-07-01T20:40:00Z", v(LON)), "9:40 PM BST");
});

test("zone labels and places", () => {
  const winter = "2026-12-10T12:00:00Z", summer = "2027-07-10T12:00:00Z";
  assert.deepEqual([zoneLabel(LON, winter), zoneLabel(LON, summer)], ["GMT", "BST"]);
  assert.deepEqual([zoneLabel(NY, winter), zoneLabel(NY, summer)], ["EST", "EDT"]);
  assert.deepEqual([zoneLabel("Europe/Paris", winter), zoneLabel("Europe/Paris", summer)], ["CET", "CEST"]);
  assert.deepEqual([zoneLabel(SYD, winter), zoneLabel(SYD, summer)], ["AEDT", "AEST"]);
  assert.equal(zoneLabel(TOK, winter), "JST");
  assert.equal(zoneLabel("UTC"), "UTC");
  assert.equal(zoneLabel("America/Sao_Paulo", winter), "GMT-3");
  // What each browser's locales call a zone (en-US, en-GB, en-AU, en-NZ). Chrome on GitHub's ubuntu26/20261214
  // runner image names London's winter "GMT+0" in all four, and Lisbon's "GMT+0" except in British English.
  assert.equal(pickZoneLabel(["GMT+0", "GMT+0", "GMT+0", "GMT+0"]), "GMT");
  assert.equal(pickZoneLabel(["GMT+00:00", undefined, "UTC+0", "GMT+0"]), "GMT");
  assert.equal(pickZoneLabel(["GMT+1", "BST", "GMT+1", "GMT+1"]), "BST");
  assert.equal(pickZoneLabel(["GMT+0", "WET", "GMT+0", "GMT+0"]), "WET");
  assert.equal(pickZoneLabel(["GMT-3", "GMT-3", "GMT-3", "GMT-3"]), "GMT-3");
  assert.equal(pickZoneLabel(["GMT+10", "GMT+10", "AEST", "AEST"]), "AEST");
  assert.equal(pickZoneLabel([undefined, undefined, undefined, undefined]), "");
  assert.deepEqual([LON, NY, "Asia/Calcutta", "America/Argentina/Buenos_Aires", "UTC"].map(zoneCity), ["London", "New York", "Kolkata", "Buenos Aires", "UTC"]);
});

test("a coming run names its day unless that's today, in the chosen zone", () => {
  const now = new Date("2026-12-10T21:00:00Z"); // Thursday; already Friday in Tokyo
  eq(formatRunAt("2026-12-10T21:40:00Z", v(LON), now), "9:40 PM GMT");
  eq(formatRunAt("2026-12-11T07:10:00Z", v(LON), now), "Fri, Dec 11, 7:10 AM GMT");
  eq(formatRunAt("2026-12-11T07:10:00Z", v(NY), now), "Fri, Dec 11, 2:10 AM EST");
  eq(formatRunAt("2026-12-11T07:10:00Z", v(TOK), now), "4:10 PM JST");
  assert.equal(formatRunAt(null, v(LON), now), "—");
});

test("a run in the Scheduler's table: the heading names the zone, the cell says which day", () => {
  const now = new Date("2026-12-10T21:00:00Z"); // Thursday; already Friday in Tokyo
  eq(formatRunCell("2026-12-10T21:40:00Z", v(LON), now), "9:40 PM");
  eq(formatRunCell("2026-12-11T07:10:00Z", v(LON), now), "Fri 7:10 AM");
  eq(formatRunCell("2026-12-11T07:10:00Z", v(TOK), now), "4:10 PM");
  eq(formatRunCell("2026-12-16T21:40:00Z", v(LON), now), "Wed 9:40 PM");
  eq(formatRunCell("2026-12-17T21:40:00Z", v(LON), now), "Dec 17, 9:40 PM"); // a week on: "Thu" would read as today
  eq(formatRunCell("2026-12-31T21:40:00Z", v(LON), now), "Dec 31, 9:40 PM");
  eq(formatRunCell("2026-12-09T21:40:00Z", v(LON), now), "Dec 9, 9:40 PM"); // not refreshed yet
  assert.equal(formatRunCell(0 || null, v(LON), now), "—");
  eq(formatDayClock("2026-12-11T14:30:00Z", v(NY)), "Fri 9:30 AM");
  assert.deepEqual([zoneName("UTC"), zoneName(TOK)], ["UTC", "Tokyo (JST)"]);
});

test("an exchange's hours in the chosen zone, with the day when it isn't the exchange's own", () => {
  const at = (day: string, hhmm: string, ex: string, tz: string) => {
    const t = sessionTime(day, hhmm, ex, v(tz))!;
    return plain(`${t.text} ${t.dayTag}`).trim();
  };
  // NYSE in London: five hours behind, four in the weeks the clocks disagree.
  assert.equal(at("2026-12-10", "09:30", NY, LON), "2:30 PM");
  assert.equal(at("2026-12-10", "16:00", NY, LON), "9:00 PM");
  assert.equal(at("2027-03-16", "09:30", NY, LON), "1:30 PM");
  assert.equal(at("2027-03-29", "09:30", NY, LON), "2:30 PM");
  // Sydney opens the evening before in London; Tokyo at midnight, on the day.
  assert.equal(at("2026-12-10", "10:00", SYD, LON), "11:00 PM −1 day");
  assert.equal(at("2026-12-10", "16:00", SYD, LON), "5:00 AM");
  assert.equal(at("2026-12-10", "09:00", TOK, LON), "12:00 AM");
  // NYSE closes the next morning in Sydney.
  assert.equal(at("2026-12-10", "16:00", NY, SYD), "8:00 AM +1 day");
  assert.equal(at("2026-12-10", "16:00", NY, NY), "4:00 PM");
  // Sorted, the evening before comes first.
  const min = (hhmm: string, ex: string) => sessionTime("2026-12-10", hhmm, ex, v(LON))!.minutes;
  assert.deepEqual([min("10:00", SYD), min("09:00", TOK), min("08:00", LON)], [-60, 0, 480]);
  assert.equal(sessionTime("2026-12-10", "", NY, v(LON)), null);
  assert.equal(sessionTime("2026-12-10", "09:30", "", v(LON)), null);
  assert.deepEqual(["16:00", "00:05", "12:00", ""].map((t) => formatWallClock(t, "12h")), ["4:00 PM", "12:05 AM", "12:00 PM", "—"]);
});

test("hourly charts: labels in the chosen zone, date marks that match the bar's own date there", () => {
  const s = (iso: string) => Date.parse(iso) / 1000;
  const open = s("2026-12-10T14:30:00Z"); // NYSE's first bar
  assert.equal(formatHourlyBar(open, v(LON, "24h")), "2026-12-10 14:30 GMT");
  assert.equal(formatHourlyBar(open, v(NY, "24h")), "2026-12-10 09:30 EST");
  assert.equal(formatHourlyBar(s("2027-07-01T13:30:00Z"), v(LON, "24h")), "2027-07-01 14:30 BST");
  assert.equal(formatHourlyCrosshair(open, v(LON, "24h")), "10 Dec '26   14:30 GMT");
  assert.equal(formatHourlyCrosshair(open, v(SYD, "24h")), "11 Dec '26   01:30 AEDT");

  assert.equal(formatHourlyTick(open, "time", v(LON, "24h")), "14:30");
  assert.equal(formatHourlyTick(s("2026-12-11T00:00:00Z"), "time", v(LON, "24h")), "00:00"); // never "24:00"
  // The same date here as in UTC: the library's own label ("10", "Dec", "2027").
  for (const mark of ["day", "month", "year"] as const) assert.equal(formatHourlyTick(open, mark, v(LON, "24h")), null);
  // Tokyo's first bar (00:00 UTC) is the evening before in New York.
  assert.equal(formatHourlyTick(s("2026-12-10T00:00:00Z"), "day", v(NY, "24h")), "9");
  assert.equal(formatHourlyTick(s("2026-12-01T00:00:00Z"), "month", v(NY, "24h")), "Nov 30"); // not "Dec"
  assert.equal(formatHourlyTick(s("2027-01-04T00:00:00Z"), "year", v(NY, "24h")), null); // Jan 3, still 2027
  assert.equal(formatHourlyTick(s("2027-01-01T00:00:00Z"), "year", v(NY, "24h")), "Dec 31");
  // New York's first bar is the next day in Sydney.
  assert.equal(formatHourlyTick(open, "day", v(SYD, "24h")), "11");
  assert.equal(formatHourlyTick(s("2026-11-30T14:30:00Z"), "day", v(SYD, "24h")), "Dec 1");
  assert.equal(formatHourlyTick(s("2026-12-01T14:30:00Z"), "month", v(SYD, "24h")), null); // Dec 2
});

test("an inbox card: the time today, the date before it; midnight belongs to the chosen zone", () => {
  const now = new Date("2026-12-11T00:30:00Z"); // 12:30 AM in London, still the 10th in New York
  eq(formatEventTime("2026-12-10T21:41:00Z", v(LON), now), "Dec 10, 9:41 PM GMT");
  eq(formatEventTime("2026-12-10T21:41:00Z", v(NY), now), "4:41 PM EST");
  eq(formatFull("2026-12-10T21:41:03Z", v(LON)), "Dec 10, 2026, 9:41:03 PM GMT");
});

test("stamps, dates and weekdays", () => {
  const at = "2026-12-11T00:05:09Z";
  assert.equal(formatStamp(at, v(LON, "24h")), "2026-12-11, 00:05:09"); // never "24:05"
  assert.equal(formatStamp(at, v(NY, "24h")), "2026-12-10, 19:05:09");
  assert.equal(formatStamp(new Date(at), v(LON, "24h"), { seconds: false }), "2026-12-11, 00:05");
  assert.equal(formatStamp(undefined, v(LON, "24h")), "—");
  assert.equal(formatDate(at, NY), "Dec 10, 2026");
  eq(formatDateTime(at, v(LON)), "Dec 11, 2026, 12:05 AM");
  eq(formatClockSeconds(at, v(NY)), "7:05:09 PM");
  assert.equal(formatWeekday(at, NY), "Thursday");
  assert.equal(formatWeekday(at, LON), "Friday");
  assert.equal(formatDate("not a date", LON), "—");
});

test("a daily, weekly or monthly bar is the same date in every zone; an hourly bar converts", () => {
  for (const tz of [LON, NY, TOK, SYD, "America/Los_Angeles", "Pacific/Auckland"]) {
    assert.equal(formatBar("2026-12-09T00:00:00.000Z", false, v(tz)), "Dec 9, 2026");
    assert.equal(formatBar("2026-07-09T00:00:00.000Z", false, v(tz)), "Jul 9, 2026");
  }
  eq(formatBar("2026-12-09T20:30:00.000Z", true, v(NY)), "Dec 9, 2026, 3:30 PM");
  eq(formatBar("2026-12-09T20:30:00.000Z", true, v(LON)), "Dec 9, 2026, 8:30 PM");
  assert.equal(formatBarDay(null), "—");
  assert.equal(formatCalendarDay("2026-12-09"), "Dec 9, 2026");
  assert.equal(formatCalendarDay("2026-12-09", "monthDay"), "Dec 9");
  assert.equal(formatCalendarDay("2026-12-09", "monthYear"), "Dec 26");
});

test("scanner matches: hourly moments convert, dates don't", () => {
  eq(formatMatchDate("2026-12-10T14:30:00Z", v(LON)), "2026-12-10 2:30 PM GMT");
  eq(formatMatchDate("2026-12-10T14:30:00Z", v(NY)), "2026-12-10 9:30 AM EST");
  assert.equal(formatMatchDate("2026-12-10", v(NY)), "2026-12-10");
  assert.equal(formatMatchDate("", v(NY)), "");
  assert.equal(formatMatchDate(undefined, v(NY)), "");
});

test("stored job lines: the worker's New York time is rewritten, the rest is left alone", () => {
  // Exactly what stockalert/inbox/system_test.go pins.
  const line = "Started 2026-12-03 04:40:03 PM ET, took 1m 12s";
  eq(localizeJobLine(line, v(LON)), "Started Dec 3, 2026, 9:40:03 PM GMT, took 1m 12s");
  eq(localizeJobLine(line, v(NY)), "Started Dec 3, 2026, 4:40:03 PM EST, took 1m 12s");
  eq(localizeJobLine("Started 2027-07-01 12:05:09 AM ET", v(LON)), "Started Jul 1, 2027, 5:05:09 AM BST"); // midnight
  eq(localizeJobLine("Started 2027-07-01 12:05:09 PM ET", v(LON)), "Started Jul 1, 2027, 5:05:09 PM BST"); // noon
  const other = "Prices: 512 of 520 updated · 3 failed · 5 skipped";
  assert.equal(localizeJobLine(other, v(LON)), other);
});

test("a copied card carries the chosen zone", () => {
  const base = { id: 1, ticker: "AAPL", pair: "", stockName: "Apple Inc.", alertName: "", conditions: [], timeframe: "daily", exchange: "NASDAQ", economy: "", isin: "", createdAt: "2026-12-10T21:41:03Z", channelIds: [], starred: false };
  const alert = plain(alertPlainText(base as unknown as InboxNotificationData, v(LON)));
  assert.match(alert, /Triggered Dec 10, 2026, 9:41:03 PM GMT$/);
  const job = { ...base, system: { kind: "job_complete", level: "info", title: "NYSE daily check complete", lines: ["Started 2026-12-10 04:40:03 PM ET, took 1m 12s"] } };
  const text = plain(alertPlainText(job as unknown as InboxNotificationData, v(LON)));
  assert.match(text, /Started Dec 10, 2026, 9:40:03 PM GMT, took 1m 12s/);
  assert.match(text, /Logged Dec 10, 2026, 9:41:03 PM GMT$/);
  assert.doesNotMatch(text, /\bET\b/);
});

test("a moment on any page: date, time and zone, with the year only when it isn't this one", () => {
  const now = new Date("2026-12-10T21:45:00Z");
  eq(formatMoment("2026-12-10T21:40:00Z", v(LON), now), "Dec 10, 9:40 PM GMT");
  eq(formatMoment("2026-12-10T21:40:00Z", v(TOK), now), "Dec 11, 6:40 AM JST");
  eq(formatMoment("2025-07-01T12:00:00Z", v(LON), now), "Jul 1, 2025, 1:00 PM BST");
  // New Year's Eve in New York is already 2027 in London.
  eq(formatMoment("2027-01-01T03:00:00Z", v(NY), new Date("2027-01-01T03:30:00Z")), "Dec 31, 10:00 PM EST");
  assert.equal(formatMoment(null, v(LON), now), "—");
  eq(formatWeekdayDate("2026-12-10T21:40:00Z", TOK), "Fri, Dec 11, 2026");
  assert.equal(dayInZone("2026-12-10T21:40:00Z", TOK), "2026-12-11");
  assert.equal(dayInZone("2027-06-30T23:30:00Z", LON), "2027-07-01"); // summer: already the 1st
});

test("a research bar: hourly keys are New York time and convert, dates don't", () => {
  assert.equal(formatResearchBar("2026-12-10 10:30", v(LON, "24h")), "2026-12-10 15:30 GMT");
  assert.equal(formatResearchBar("2026-12-10 10:30", v(NY, "24h")), "2026-12-10 10:30 EST");
  assert.equal(formatResearchBar("2027-03-16 10:30", v(LON, "24h")), "2027-03-16 14:30 GMT"); // the clocks disagree
  assert.equal(formatResearchBar("2026-12-10 10:30", v(SYD, "24h")), "2026-12-11 02:30 AEDT");
  for (const tz of [LON, NY, SYD]) assert.equal(formatResearchBar("2026-12-10", v(tz, "24h")), "2026-12-10");
});

test("help text: a job's UTC time reads in the chosen zone and clock, a wall clock in the clock", () => {
  const winter = new Date("2026-12-10T12:00:00Z"), summer = new Date("2027-07-01T12:00:00Z");
  eq(localizeHelpTimes("Ranked nightly at 23:05 UTC.", v(LON), winter), "Ranked nightly at 11:05 PM GMT.");
  eq(localizeHelpTimes("Ranked nightly at 23:05 UTC.", v(LON), summer), "Ranked nightly at 12:05 AM BST.");
  eq(localizeHelpTimes("Runs at 07:20 UTC and 09:30 UTC", v(NY), winter), "Runs at 2:20 AM EST and 4:30 AM EST");
  assert.equal(localizeHelpTimes("Days are counted in UTC", v(LON), winter), "Days are counted in UTC");
  eq(localizeHelpTimes("Ranked nightly at 23:05 UTC.", v(LON, "24h"), winter), "Ranked nightly at 23:05 GMT.");
  eq(localizeHelpTimes("Runs at 07:20 UTC", v(NY, "24h"), winter), "Runs at 02:20 EST");
  // A converted time isn't read a second time ("10:45 PM" isn't a wall clock to convert again).
  eq(localizeHelpTimes("at 22:45 UTC", v(LON), winter), "at 10:45 PM GMT");
  eq(localizeHelpTimes("NYSE opens 13:30 in London, not 14:30.", v(LON), winter), "NYSE opens 1:30 PM in London, not 2:30 PM.");
  eq(localizeHelpTimes("NYSE opens 13:30 in London, not 14:30.", v(LON, "24h"), winter), "NYSE opens 13:30 in London, not 14:30.");
});

// ── 12-hour or 24-hour (docs/clock-format-plan.md) ──

test("24-hour: every moment formatter, with two-digit hours and midnight as 00", () => {
  const now = new Date("2026-12-10T21:00:00Z"); // Thursday in London
  const L = v(LON, "24h"), N = v(NY, "24h"), T = v(TOK, "24h");
  eq(formatClock("2026-12-10T21:40:00Z", L), "21:40 GMT");
  eq(formatClock("2026-12-10T09:05:00Z", L), "09:05 GMT");
  eq(formatClock("2026-12-11T00:05:00Z", L), "00:05 GMT"); // never "24:05"
  eq(formatClock("2026-12-10T12:05:00Z", L), "12:05 GMT");
  eq(formatClockSeconds("2026-12-11T00:05:09Z", L), "00:05:09");
  eq(formatRunAt("2026-12-10T21:40:00Z", L, now), "21:40 GMT");
  eq(formatRunAt("2026-12-11T07:10:00Z", N, now), "Fri, Dec 11, 02:10 EST");
  eq(formatDayClock("2026-12-11T14:30:00Z", N), "Fri 09:30");
  eq(formatRunCell("2026-12-11T07:10:00Z", L, now), "Fri 07:10");
  eq(formatRunCell("2026-12-31T21:40:00Z", L, now), "Dec 31, 21:40");
  eq(formatEventTime("2026-12-10T21:41:00Z", L, now), "21:41 GMT");
  eq(formatEventTime("2026-12-02T21:41:00Z", L, now), "Dec 2, 21:41 GMT");
  eq(formatMoment("2026-12-10T21:40:00Z", T, now), "Dec 11, 06:40 JST");
  eq(formatMoment("2025-07-01T12:00:00Z", L, now), "Jul 1, 2025, 13:00 BST");
  eq(formatDateTime("2026-12-11T00:05:09Z", L), "Dec 11, 2026, 00:05");
  eq(formatFull("2026-12-10T21:41:03Z", L), "Dec 10, 2026, 21:41:03 GMT");
  eq(formatMatchDate("2026-12-10T14:30:00Z", N), "2026-12-10 09:30 EST");
  eq(formatBar("2026-12-09T20:30:00.000Z", true, N), "Dec 9, 2026, 15:30");
  assert.equal(formatBar("2026-12-09T00:00:00.000Z", false, N), "Dec 9, 2026"); // a date is a date
  eq(localizeJobLine("Started 2026-12-03 04:40:03 PM ET, took 1m 12s", L), "Started Dec 3, 2026, 21:40:03 GMT, took 1m 12s");
  eq(localizeJobLine("Started 2027-07-01 12:05:09 AM ET", L), "Started Jul 1, 2027, 05:05:09 BST");
});

test("12-hour: the places that were 24-hour before the setting", () => {
  const s = (iso: string) => Date.parse(iso) / 1000;
  const open = s("2026-12-10T14:30:00Z");
  eq(formatHourlyBar(open, v(LON)), "2026-12-10 2:30 PM GMT");
  eq(formatHourlyCrosshair(open, v(SYD)), "11 Dec '26 1:30 AM AEDT"); // eq() reads any run of spaces as one
  eq(formatHourlyTick(open, "time", v(LON))!, "2:30 PM");
  eq(formatHourlyTick(s("2026-12-11T00:00:00Z"), "time", v(LON))!, "12:00 AM");
  assert.equal(formatHourlyTick(open, "day", v(SYD)), "11"); // date marks don't change
  eq(formatResearchBar("2026-12-10 10:30", v(LON)), "2026-12-10 3:30 PM GMT");
  assert.equal(formatResearchBar("2026-12-10", v(LON)), "2026-12-10");
  eq(formatStamp("2026-12-11T00:05:09Z", v(LON)), "2026-12-11, 12:05:09 AM");
  eq(formatStamp("2026-12-10T19:05:09Z", v(LON), { seconds: false }), "2026-12-10, 7:05 PM");
});

test("wall-clock readings (an exchange's hours, Market Hours) in either clock", () => {
  const twelve = ["00:00", "00:05", "09:30", "12:00", "12:30", "13:00", "23:59"].map((t) => formatWallClock(t, "12h"));
  assert.deepEqual(twelve.map(plain), ["12:00 AM", "12:05 AM", "9:30 AM", "12:00 PM", "12:30 PM", "1:00 PM", "11:59 PM"]);
  assert.deepEqual(["0:00", "9:30", "13:00", "23:59"].map((t) => formatWallClock(t, "24h")), ["00:00", "09:30", "13:00", "23:59"]);
  assert.equal(formatWallClock("13:54", "12h", "07"), "1:54:07 PM");
  assert.equal(formatWallClock("13:54", "24h", "07"), "13:54:07");
  assert.deepEqual(["9:00", "14:00", "14:30"].map((t) => formatHourMark(t, "12h")), ["9 AM", "2 PM", "2:30 PM"]);
  assert.deepEqual(["9:00", "14:00"].map((t) => formatHourMark(t, "24h")), ["09:00", "14:00"]);
  assert.equal(wallClockText("14:30–21:00", "12h"), "2:30 PM–9:00 PM");
  assert.equal(wallClockText("14:30–21:00", "24h"), "14:30–21:00");
  assert.equal(wallClockText("The 16:15 to 17:00 session, launched 2026-09-14.", "12h"), "The 4:15 PM to 5:00 PM session, launched 2026-09-14.");
  // The Go scheduler writes Close (local) as "3:04 PM".
  assert.deepEqual(["4:00 PM", "12:30 AM", "9:15 am", ""].map((t) => formatWallClockText(t, "24h")), ["16:00", "00:30", "09:15", "—"]);
  assert.equal(formatWallClockText("4:00 PM", "12h"), "4:00 PM");
  assert.equal(formatWallClockText("closed", "24h"), "closed");
  // Exchange Hours in 24-hour.
  const t = sessionTime("2026-12-10", "10:00", SYD, v(LON, "24h"))!;
  assert.deepEqual([t.text, t.dayTag], ["23:00", "−1 day"]);
});

test("Market Hours: the weeks US hours move by an hour, seen from any zone", () => {
  const year = (home: string) => usClockGaps(Date.UTC(2027, 0, 1), Date.UTC(2027, 11, 31), home);
  // London changes two weeks after New York in March, one week before it in autumn.
  assert.deepEqual(year(LON).map((g) => [g.from, g.to]), [["2027-03-14", "2027-03-27"], ["2027-10-31", "2027-11-06"]]);
  assert.ok(year(LON).every((g) => g.shiftMin === -60), JSON.stringify(year(LON)));
  assert.deepEqual(year(NY), []); // New York moves with itself
});

test("the zone list and its search", () => {
  const zones = allZones();
  assert.ok(zones.length > 300, `${zones.length} zones`);
  assert.equal(new Set(zones).size, zones.length);
  for (const z of zones) assert.doesNotThrow(() => formatClock("2026-12-10T12:00:00Z", v(z)), z);
  assert.deepEqual(searchZones(""), [...COMMON_ZONES]);
  assert.equal(searchZones("lond")[0], LON);
  assert.equal(searchZones("new york")[0], NY);
  assert.equal(searchZones("frankfurt")[0], "Europe/Berlin");
  assert.equal(searchZones("mumbai")[0], "Asia/Kolkata");
  assert.equal(searchZones("bst")[0], LON);
  assert.deepEqual(searchZones("nowhere at all"), []);
});

// ── the setting (client/src/lib/timeZone.ts), with a stand-in browser ──

type Page = Awaited<ReturnType<typeof openPage>>;
let pageNo = 0;
/** The server's two prefs: `value` is the zone (the key the first version used), `clock` the clock. */
type Server = { value: unknown; clock?: unknown };
async function openPage(opts: { server: Server; local?: Map<string, string>; search?: string }) {
  const local = opts.local ?? new Map<string, string>();
  const on = new Map<string, ((e: unknown) => void)[]>();
  const add = (k: string, f: (e: unknown) => void) => void on.set(k, [...(on.get(k) ?? []), f]);
  const posts: unknown[] = [];
  const g = globalThis as Record<string, unknown>;
  const storage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v), removeItem: (k: string) => void local.delete(k) };
  g.localStorage = storage;
  g.window = { localStorage: storage, location: { search: opts.search ?? "", hostname: "localhost" }, addEventListener: add };
  g.document = { visibilityState: "visible", addEventListener: add };
  g.fetch = async (url: string, init?: { method?: string; body?: string }) => {
    const slot = decodeURIComponent(url).includes("reit-viz:clock:v1") ? "clock" : "value";
    if (init?.method === "POST") {
      opts.server[slot] = JSON.parse(init.body!).value;
      posts.push(opts.server[slot]);
    }
    return { ok: true, headers: { get: () => "application/json" }, json: async () => ({ value: opts.server[slot] ?? null }) };
  };
  // A fresh copy of the module per page (its state is the page's).
  const mod = (await import(`../client/src/lib/timeZone.ts?page=${++pageNo}`)) as typeof import("@/lib/timeZone");
  return { mod, local, posts, fire: (k: string, e: unknown = {}) => (on.get(k) ?? []).forEach((f) => f(e)) };
}
const settle = () => new Promise((r) => setTimeout(r, 600)); // past saveServerPref's debounce
const stored = (p: Page) => JSON.parse(p.local.get("stock-alerts:time-zone:v1") ?? "null");
const storedClock = (p: Page) => JSON.parse(p.local.get("reit-viz:clock:v1") ?? "null");

test("the setting: automatic by default, a pick is saved and shared, ?tz= is neither", async () => {
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const server = { value: null as unknown };
  const pc = await openPage({ server });
  assert.equal(pc.mod.currentTimeZone(), device);
  pc.mod.setTimeZonePref(TOK);
  assert.equal(pc.mod.currentTimeZone(), TOK);
  assert.equal(stored(pc), TOK);
  await settle();
  assert.equal(server.value, TOK);

  // The next page on this device starts in it, before asking the server.
  const again = await openPage({ server, local: pc.local });
  assert.equal(again.mod.currentTimeZone(), TOK);

  // A check's override: this page only, nothing written, until a pick replaces it.
  const probe = await openPage({ server, local: pc.local, search: "?tz=Australia/Sydney" });
  assert.equal(probe.mod.currentTimeZone(), SYD);
  await settle();
  assert.deepEqual([probe.posts.length, server.value, stored(probe)], [0, TOK, TOK]);
  probe.mod.setTimeZonePref("auto");
  assert.equal(probe.mod.currentTimeZone(), device);
  await settle();
  assert.equal(server.value, "auto");

  // Nonsense in the address or in storage falls back to the device.
  assert.equal((await openPage({ server, search: "?tz=Mars/Base" })).mod.currentTimeZone(), device);
  const bad = new Map([["stock-alerts:time-zone:v1", '"Mars/Base"']]);
  assert.equal((await openPage({ server, local: bad })).mod.currentTimeZone(), device);
});

test("the clock: 12-hour by default, a pick is saved and shared, ?clock= is neither", async () => {
  const server: Server = { value: null };
  const pc = await openPage({ server });
  assert.equal(pc.mod.currentClock(), "12h");
  const before = pc.mod.currentTimeView();
  assert.deepEqual(before, { zone: pc.mod.currentTimeZone(), clock: "12h" });
  pc.mod.setClockPref("24h");
  assert.equal(pc.mod.currentClock(), "24h");
  assert.equal(storedClock(pc), "24h");
  // A new view object, so a memo or effect that depends on it reruns; the same one while nothing changes.
  assert.notEqual(pc.mod.currentTimeView(), before);
  assert.equal(pc.mod.currentTimeView(), pc.mod.currentTimeView());
  assert.equal(pc.mod.currentTimeView().clock, "24h");
  await settle();
  assert.deepEqual([server.clock, server.value], ["24h", null]); // the zone isn't touched

  // The next page on this device starts in it, before asking the server.
  assert.equal((await openPage({ server, local: pc.local })).mod.currentClock(), "24h");

  // A check's override: this page only, nothing written, until a pick replaces it.
  const probe = await openPage({ server, local: pc.local, search: "?clock=12h" });
  assert.equal(probe.mod.currentClock(), "12h");
  await settle();
  assert.deepEqual([probe.posts.length, server.clock, storedClock(probe)], [0, "24h", "24h"]);
  probe.mod.setClockPref("12h");
  await settle();
  assert.equal(server.clock, "12h");

  // Both overrides at once.
  const both = await openPage({ server, local: new Map(), search: "?tz=Asia/Tokyo&clock=24h" });
  assert.deepEqual(both.mod.currentTimeView(), { zone: TOK, clock: "24h" });

  // Nonsense in the address or in storage falls back to 12-hour.
  assert.equal((await openPage({ server: { value: null }, search: "?clock=25h" })).mod.currentClock(), "12h");
  assert.equal((await openPage({ server: { value: null }, local: new Map([["reit-viz:clock:v1", '"hex"']]) })).mod.currentClock(), "12h");
});

// ── nothing else in the client formats a time ──

test("the client formats times only in lib/timeFormat.ts", () => {
  const root = path.resolve(import.meta.dirname, "../client/src");
  // hourCycle / hour12 / an "AM" or "PM" of its own: a clock picked by hand (docs/clock-format-plan.md).
  const banned = /toLocale(Date|Time)String|dateStyle|timeStyle|timeZone:|DateTimeFormat|America\/New_York|\bnew Date\([^()]*\)\.toLocaleString|\bd\.toLocaleString|hourCycle|hour12|["'`] ?(AM|PM|am|pm)["'`]/;
  // A calendar date ("2026-12-09") put into words is the same in every zone:
  // read at UTC and shown in UTC, or read and shown in the device's zone.
  const calendarDay = /timeZone: "UTC"|T00:00:00`\)|\+ "T00:00:00"\)/;
  // Files that mean a zone of their own, and why.
  const own: Record<string, string> = {
    "lib/timeFormat.ts": "the formatters",
    "lib/timeZone.ts": "the setting",
    "lib/timeZoneList.ts": "the list of zones",
    "stock-alerts/app/scheduler/_components/ExchangeScheduleTable.tsx": "reads the scheduler's \"3:04 PM\" text to sort Close (local)",
    "lib/gapBars.ts": "bars cut into New York sessions",
    "lib/hourlyBars.ts": "bars cut into New York sessions",
    "lib/hourlyRsiData.ts": "bars cut into New York sessions",
    "workers/pairSetups.worker.ts": "bars cut into New York sessions",
    "lib/universeContext.tsx": "the US trading day",
    "pages/EarningsCalendar.tsx": "the US trading day",
    "lib/globalUniverseRows.ts": "the US trading day (Universe › Global's Reported filter, moved out of its page)",
    "pages/eventlab/EarningsFamily.tsx": "the US trading day",
    "pages/eventlab/SigmaFamily.tsx": "the last day a study reads to",
    "lib/sigmaRun.ts": "the last day a study reads to (Sigma Snapshot's rows, moved out of its page)",
    "pages/weeklyRanks/rankCharts.tsx": "a calendar date",
    "components/seasonal/SeasonalGroupCalls.tsx": "a day of the year",
  };
  const used = new Set<string>();
  const found: string[] = [];
  for (const f of fs.readdirSync(root, { recursive: true }) as string[]) {
    const rel = f.replace(/\\/g, "/");
    if (!/\.tsx?$/.test(rel)) continue;
    fs.readFileSync(path.join(root, f), "utf8")
      .split("\n")
      .forEach((l, i) => {
        if (!banned.test(l) || calendarDay.test(l)) return;
        if (own[rel]) used.add(rel);
        else found.push(`${rel}:${i + 1} ${l.trim().slice(0, 160)}`);
      });
  }
  assert.deepEqual(found, []);
  assert.deepEqual(Object.keys(own).filter((k) => !used.has(k)), [], "listed, but no longer formats a time");
});
