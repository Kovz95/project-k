// The app's times in the chosen zone (docs/time-zone-plan.md): the formatters,
// the stored New York job lines, Market Hours from any zone, the zone search, the
// setting itself, and a scan of the client's source for times formatted elsewhere.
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
  formatWeekday,
  formatWeekdayDate,
  localizeJobLine,
  localizeUtcTimes,
  sessionTime,
  zoneCity,
  zoneLabel,
  zoneName,
} from "@/lib/timeFormat";
import { alertPlainText } from "@/stock-alerts/lib/inbox-format";
import type { InboxNotificationData } from "@/stock-alerts/actions/inbox-actions";
import { usClockGaps } from "@shared/marketHours";
import { allZones, COMMON_ZONES, searchZones } from "@/lib/timeZoneList";

const LON = "Europe/London";
const NY = "America/New_York";
const TOK = "Asia/Tokyo";
const SYD = "Australia/Sydney";
/** Intl writes a narrow space before AM/PM. */
const plain = (s: string) => s.replace(/\s+/g, " ");
const eq = (got: string, want: string) => assert.equal(plain(got), want);

test("NYSE's daily run (4:40 PM in New York) in London: winter, the weeks the clocks disagree, summer", () => {
  eq(formatClock("2026-12-10T21:40:00Z", NY), "4:40 PM EST");
  eq(formatClock("2026-12-10T21:40:00Z", LON), "9:40 PM GMT");
  eq(formatClock("2027-03-16T20:40:00Z", NY), "4:40 PM EDT");
  eq(formatClock("2027-03-16T20:40:00Z", LON), "8:40 PM GMT");
  eq(formatClock("2027-07-01T20:40:00Z", NY), "4:40 PM EDT");
  eq(formatClock("2027-07-01T20:40:00Z", LON), "9:40 PM BST");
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
  assert.deepEqual([LON, NY, "Asia/Calcutta", "America/Argentina/Buenos_Aires", "UTC"].map(zoneCity), ["London", "New York", "Kolkata", "Buenos Aires", "UTC"]);
});

test("a coming run names its day unless that's today, in the chosen zone", () => {
  const now = new Date("2026-12-10T21:00:00Z"); // Thursday; already Friday in Tokyo
  eq(formatRunAt("2026-12-10T21:40:00Z", LON, now), "9:40 PM GMT");
  eq(formatRunAt("2026-12-11T07:10:00Z", LON, now), "Fri, Dec 11, 7:10 AM GMT");
  eq(formatRunAt("2026-12-11T07:10:00Z", NY, now), "Fri, Dec 11, 2:10 AM EST");
  eq(formatRunAt("2026-12-11T07:10:00Z", TOK, now), "4:10 PM JST");
  assert.equal(formatRunAt(null, LON, now), "—");
});

test("a run in the Scheduler's table: the heading names the zone, the cell says which day", () => {
  const now = new Date("2026-12-10T21:00:00Z"); // Thursday; already Friday in Tokyo
  eq(formatRunCell("2026-12-10T21:40:00Z", LON, now), "9:40 PM");
  eq(formatRunCell("2026-12-11T07:10:00Z", LON, now), "Fri 7:10 AM");
  eq(formatRunCell("2026-12-11T07:10:00Z", TOK, now), "4:10 PM");
  eq(formatRunCell("2026-12-16T21:40:00Z", LON, now), "Wed 9:40 PM");
  eq(formatRunCell("2026-12-17T21:40:00Z", LON, now), "Dec 17, 9:40 PM"); // a week on: "Thu" would read as today
  eq(formatRunCell("2026-12-31T21:40:00Z", LON, now), "Dec 31, 9:40 PM");
  eq(formatRunCell("2026-12-09T21:40:00Z", LON, now), "Dec 9, 9:40 PM"); // not refreshed yet
  assert.equal(formatRunCell(0 || null, LON, now), "—");
  eq(formatDayClock("2026-12-11T14:30:00Z", NY), "Fri 9:30 AM");
  assert.deepEqual([zoneName("UTC"), zoneName(TOK)], ["UTC", "Tokyo (JST)"]);
});

test("an exchange's hours in the chosen zone, with the day when it isn't the exchange's own", () => {
  const at = (day: string, hhmm: string, ex: string, tz: string) => {
    const t = sessionTime(day, hhmm, ex, tz)!;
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
  const min = (hhmm: string, ex: string) => sessionTime("2026-12-10", hhmm, ex, LON)!.minutes;
  assert.deepEqual([min("10:00", SYD), min("09:00", TOK), min("08:00", LON)], [-60, 0, 480]);
  assert.equal(sessionTime("2026-12-10", "", NY, LON), null);
  assert.equal(sessionTime("2026-12-10", "09:30", "", LON), null);
  assert.deepEqual(["16:00", "00:05", "12:00", ""].map(formatWallClock), ["4:00 PM", "12:05 AM", "12:00 PM", "—"]);
});

test("hourly charts: labels in the chosen zone, date marks that match the bar's own date there", () => {
  const s = (iso: string) => Date.parse(iso) / 1000;
  const open = s("2026-12-10T14:30:00Z"); // NYSE's first bar
  assert.equal(formatHourlyBar(open, LON), "2026-12-10 14:30 GMT");
  assert.equal(formatHourlyBar(open, NY), "2026-12-10 09:30 EST");
  assert.equal(formatHourlyBar(s("2027-07-01T13:30:00Z"), LON), "2027-07-01 14:30 BST");
  assert.equal(formatHourlyCrosshair(open, LON), "10 Dec '26   14:30 GMT");
  assert.equal(formatHourlyCrosshair(open, SYD), "11 Dec '26   01:30 AEDT");

  assert.equal(formatHourlyTick(open, "time", LON), "14:30");
  assert.equal(formatHourlyTick(s("2026-12-11T00:00:00Z"), "time", LON), "00:00"); // never "24:00"
  // The same date here as in UTC: the library's own label ("10", "Dec", "2027").
  for (const mark of ["day", "month", "year"] as const) assert.equal(formatHourlyTick(open, mark, LON), null);
  // Tokyo's first bar (00:00 UTC) is the evening before in New York.
  assert.equal(formatHourlyTick(s("2026-12-10T00:00:00Z"), "day", NY), "9");
  assert.equal(formatHourlyTick(s("2026-12-01T00:00:00Z"), "month", NY), "Nov 30"); // not "Dec"
  assert.equal(formatHourlyTick(s("2027-01-04T00:00:00Z"), "year", NY), null); // Jan 3, still 2027
  assert.equal(formatHourlyTick(s("2027-01-01T00:00:00Z"), "year", NY), "Dec 31");
  // New York's first bar is the next day in Sydney.
  assert.equal(formatHourlyTick(open, "day", SYD), "11");
  assert.equal(formatHourlyTick(s("2026-11-30T14:30:00Z"), "day", SYD), "Dec 1");
  assert.equal(formatHourlyTick(s("2026-12-01T14:30:00Z"), "month", SYD), null); // Dec 2
});

test("an inbox card: the time today, the date before it; midnight belongs to the chosen zone", () => {
  const now = new Date("2026-12-11T00:30:00Z"); // 12:30 AM in London, still the 10th in New York
  eq(formatEventTime("2026-12-10T21:41:00Z", LON, now), "Dec 10, 9:41 PM GMT");
  eq(formatEventTime("2026-12-10T21:41:00Z", NY, now), "4:41 PM EST");
  eq(formatFull("2026-12-10T21:41:03Z", LON), "Dec 10, 2026, 9:41:03 PM GMT");
});

test("stamps, dates and weekdays", () => {
  const at = "2026-12-11T00:05:09Z";
  assert.equal(formatStamp(at, LON), "2026-12-11, 00:05:09"); // never "24:05"
  assert.equal(formatStamp(at, NY), "2026-12-10, 19:05:09");
  assert.equal(formatStamp(new Date(at), LON, { seconds: false }), "2026-12-11, 00:05");
  assert.equal(formatStamp(undefined, LON), "—");
  assert.equal(formatDate(at, NY), "Dec 10, 2026");
  eq(formatDateTime(at, LON), "Dec 11, 2026, 12:05 AM");
  eq(formatClockSeconds(at, NY), "7:05:09 PM");
  assert.equal(formatWeekday(at, NY), "Thursday");
  assert.equal(formatWeekday(at, LON), "Friday");
  assert.equal(formatDate("not a date", LON), "—");
});

test("a daily, weekly or monthly bar is the same date in every zone; an hourly bar converts", () => {
  for (const tz of [LON, NY, TOK, SYD, "America/Los_Angeles", "Pacific/Auckland"]) {
    assert.equal(formatBar("2026-12-09T00:00:00.000Z", false, tz), "Dec 9, 2026");
    assert.equal(formatBar("2026-07-09T00:00:00.000Z", false, tz), "Jul 9, 2026");
  }
  eq(formatBar("2026-12-09T20:30:00.000Z", true, NY), "Dec 9, 2026, 3:30 PM");
  eq(formatBar("2026-12-09T20:30:00.000Z", true, LON), "Dec 9, 2026, 8:30 PM");
  assert.equal(formatBarDay(null), "—");
  assert.equal(formatCalendarDay("2026-12-09"), "Dec 9, 2026");
  assert.equal(formatCalendarDay("2026-12-09", "monthDay"), "Dec 9");
  assert.equal(formatCalendarDay("2026-12-09", "monthYear"), "Dec 26");
});

test("scanner matches: hourly moments convert, dates don't", () => {
  eq(formatMatchDate("2026-12-10T14:30:00Z", LON), "2026-12-10 2:30 PM GMT");
  eq(formatMatchDate("2026-12-10T14:30:00Z", NY), "2026-12-10 9:30 AM EST");
  assert.equal(formatMatchDate("2026-12-10", NY), "2026-12-10");
  assert.equal(formatMatchDate("", NY), "");
  assert.equal(formatMatchDate(undefined, NY), "");
});

test("stored job lines: the worker's New York time is rewritten, the rest is left alone", () => {
  // Exactly what stockalert/inbox/system_test.go pins.
  const line = "Started 2026-12-03 04:40:03 PM ET, took 1m 12s";
  eq(localizeJobLine(line, LON), "Started Dec 3, 2026, 9:40:03 PM GMT, took 1m 12s");
  eq(localizeJobLine(line, NY), "Started Dec 3, 2026, 4:40:03 PM EST, took 1m 12s");
  eq(localizeJobLine("Started 2027-07-01 12:05:09 AM ET", LON), "Started Jul 1, 2027, 5:05:09 AM BST"); // midnight
  eq(localizeJobLine("Started 2027-07-01 12:05:09 PM ET", LON), "Started Jul 1, 2027, 5:05:09 PM BST"); // noon
  const other = "Prices: 512 of 520 updated · 3 failed · 5 skipped";
  assert.equal(localizeJobLine(other, LON), other);
});

test("a copied card carries the chosen zone", () => {
  const base = { id: 1, ticker: "AAPL", pair: "", stockName: "Apple Inc.", alertName: "", conditions: [], timeframe: "daily", exchange: "NASDAQ", economy: "", isin: "", createdAt: "2026-12-10T21:41:03Z", channelIds: [], starred: false };
  const alert = plain(alertPlainText(base as unknown as InboxNotificationData, LON));
  assert.match(alert, /Triggered Dec 10, 2026, 9:41:03 PM GMT$/);
  const job = { ...base, system: { kind: "job_complete", level: "info", title: "NYSE daily check complete", lines: ["Started 2026-12-10 04:40:03 PM ET, took 1m 12s"] } };
  const text = plain(alertPlainText(job as unknown as InboxNotificationData, LON));
  assert.match(text, /Started Dec 10, 2026, 9:40:03 PM GMT, took 1m 12s/);
  assert.match(text, /Logged Dec 10, 2026, 9:41:03 PM GMT$/);
  assert.doesNotMatch(text, /\bET\b/);
});

test("a moment on any page: date, time and zone, with the year only when it isn't this one", () => {
  const now = new Date("2026-12-10T21:45:00Z");
  eq(formatMoment("2026-12-10T21:40:00Z", LON, now), "Dec 10, 9:40 PM GMT");
  eq(formatMoment("2026-12-10T21:40:00Z", TOK, now), "Dec 11, 6:40 AM JST");
  eq(formatMoment("2025-07-01T12:00:00Z", LON, now), "Jul 1, 2025, 1:00 PM BST");
  // New Year's Eve in New York is already 2027 in London.
  eq(formatMoment("2027-01-01T03:00:00Z", NY, new Date("2027-01-01T03:30:00Z")), "Dec 31, 10:00 PM EST");
  assert.equal(formatMoment(null, LON, now), "—");
  eq(formatWeekdayDate("2026-12-10T21:40:00Z", TOK), "Fri, Dec 11, 2026");
  assert.equal(dayInZone("2026-12-10T21:40:00Z", TOK), "2026-12-11");
  assert.equal(dayInZone("2027-06-30T23:30:00Z", LON), "2027-07-01"); // summer: already the 1st
});

test("a research bar: hourly keys are New York time and convert, dates don't", () => {
  assert.equal(formatResearchBar("2026-12-10 10:30", LON), "2026-12-10 15:30 GMT");
  assert.equal(formatResearchBar("2026-12-10 10:30", NY), "2026-12-10 10:30 EST");
  assert.equal(formatResearchBar("2027-03-16 10:30", LON), "2027-03-16 14:30 GMT"); // the clocks disagree
  assert.equal(formatResearchBar("2026-12-10 10:30", SYD), "2026-12-11 02:30 AEDT");
  for (const tz of [LON, NY, SYD]) assert.equal(formatResearchBar("2026-12-10", tz), "2026-12-10");
});

test("help text: a job's UTC time reads in the chosen zone", () => {
  const winter = new Date("2026-12-10T12:00:00Z"), summer = new Date("2027-07-01T12:00:00Z");
  eq(localizeUtcTimes("Ranked nightly at 23:05 UTC.", LON, winter), "Ranked nightly at 11:05 PM GMT.");
  eq(localizeUtcTimes("Ranked nightly at 23:05 UTC.", LON, summer), "Ranked nightly at 12:05 AM BST.");
  eq(localizeUtcTimes("Runs at 07:20 UTC and 09:30 UTC", NY, winter), "Runs at 2:20 AM EST and 4:30 AM EST");
  assert.equal(localizeUtcTimes("Days are counted in UTC", LON, winter), "Days are counted in UTC");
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
  for (const z of zones) assert.doesNotThrow(() => formatClock("2026-12-10T12:00:00Z", z), z);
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
async function openPage(opts: { server: { value: unknown }; local?: Map<string, string>; search?: string }) {
  const local = opts.local ?? new Map<string, string>();
  const on = new Map<string, ((e: unknown) => void)[]>();
  const add = (k: string, f: (e: unknown) => void) => void on.set(k, [...(on.get(k) ?? []), f]);
  const posts: unknown[] = [];
  const g = globalThis as Record<string, unknown>;
  const storage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v), removeItem: (k: string) => void local.delete(k) };
  g.localStorage = storage;
  g.window = { localStorage: storage, location: { search: opts.search ?? "", hostname: "localhost" }, addEventListener: add };
  g.document = { visibilityState: "visible", addEventListener: add };
  g.fetch = async (_url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === "POST") {
      opts.server.value = JSON.parse(init.body!).value;
      posts.push(opts.server.value);
    }
    return { ok: true, headers: { get: () => "application/json" }, json: async () => ({ value: opts.server.value }) };
  };
  // A fresh copy of the module per page (its state is the page's).
  const mod = (await import(`../client/src/lib/timeZone.ts?page=${++pageNo}`)) as typeof import("@/lib/timeZone");
  return { mod, local, posts, fire: (k: string, e: unknown = {}) => (on.get(k) ?? []).forEach((f) => f(e)) };
}
const settle = () => new Promise((r) => setTimeout(r, 600)); // past saveServerPref's debounce
const stored = (p: Page) => JSON.parse(p.local.get("stock-alerts:time-zone:v1") ?? "null");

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

// ── nothing else in the client formats a time ──

test("the client formats times only in lib/timeFormat.ts", () => {
  const root = path.resolve(import.meta.dirname, "../client/src");
  const banned = /toLocale(Date|Time)String|dateStyle|timeStyle|timeZone:|DateTimeFormat|America\/New_York|\bnew Date\([^()]*\)\.toLocaleString|\bd\.toLocaleString/;
  // A calendar date ("2026-12-09") put into words is the same in every zone:
  // read at UTC and shown in UTC, or read and shown in the device's zone.
  const calendarDay = /timeZone: "UTC"|T00:00:00`\)|\+ "T00:00:00"\)/;
  // Files that mean a zone of their own, and why.
  const own: Record<string, string> = {
    "lib/timeFormat.ts": "the formatters",
    "lib/timeZone.ts": "the setting",
    "lib/timeZoneList.ts": "the list of zones",
    "lib/gapBars.ts": "bars cut into New York sessions",
    "lib/hourlyBars.ts": "bars cut into New York sessions",
    "lib/hourlyRsiData.ts": "bars cut into New York sessions",
    "workers/pairSetups.worker.ts": "bars cut into New York sessions",
    "lib/universeContext.tsx": "the US trading day",
    "pages/EarningsCalendar.tsx": "the US trading day",
    "pages/GlobalUniverseExplorer.tsx": "the US trading day",
    "pages/eventlab/EarningsFamily.tsx": "the US trading day",
    "pages/eventlab/SigmaFamily.tsx": "the last day a study reads to",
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
