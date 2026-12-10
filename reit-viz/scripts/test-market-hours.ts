// Market Hours engine tests (docs/market-hours-plan.md). Run: npx tsx scripts/test-market-hours.ts
// Re-run with TZ=Asia/Tokyo: results must not depend on the machine's timezone.
import {
  EXCHANGES, LONDON, addDays, buildHolidayMap, clockChanges, dateInZone, dayDelta, dayPlan, isUsDst, liveTradingDate,
  normaliseFmpHolidays, offsetLabel, statusAt, summarise, timeInZone, to12h, to12hText, upcomingChanges, usClockGaps, zonedToUtc, type HolidayMap,
} from "../shared/marketHours";

let failures = 0;
function eq(got: unknown, want: unknown, msg: string) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) console.log("  ok   " + msg);
  else { failures++; console.log(`  FAIL ${msg}\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`); }
}
const ex = (id: string) => EXCHANGES.find((e) => e.id === id)!;
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const lon = (ms: number | null | undefined) => {
  if (ms == null) return null;
  return `${DOW[new Date(`${dateInZone(ms, LONDON)}T12:00:00Z`).getUTCDay()]} ${timeInZone(ms, LONDON)}`;
};
const open = (id: string, date: string, h?: HolidayMap) => lon(summarise(dayPlan(ex(id), date, h)).open);
const close = (id: string, date: string, h?: HolidayMap) => lon(summarise(dayPlan(ex(id), date, h)).close);

console.log(`TZ=${process.env.TZ ?? "(system)"}`);

// Golden DST table.
const GOLDEN: Array<[string, string, string, string]> = [
  ["2026-11-06", "Fri 14:30", "Fri 00:00", "Thu 23:00"],
  ["2027-03-16", "Tue 13:30", "Tue 00:00", "Mon 23:00"],
  ["2027-03-30", "Tue 14:30", "Tue 01:00", "Tue 00:00"],
  ["2027-04-06", "Tue 14:30", "Tue 01:00", "Tue 01:00"],
  ["2027-10-05", "Tue 14:30", "Tue 01:00", "Tue 00:00"],
  ["2027-11-02", "Tue 13:30", "Tue 00:00", "Mon 23:00"],
];
for (const [d, us, tk, asx] of GOLDEN) {
  eq(open("us", d), us, `${d} NYSE open`);
  eq(open("jpx", d), tk, `${d} Tokyo open`);
  eq(open("asx", d), asx, `${d} ASX open`);
}
eq(dayDelta(summarise(dayPlan(ex("asx"), "2026-11-10")).open!, "2026-11-10", LONDON), -1, "ASX winter open lands on the prior London date");
eq(dayDelta(summarise(dayPlan(ex("jpx"), "2027-06-15")).open!, "2027-06-15", LONDON), 0, "Tokyo summer open stays on the same London date");

// London and the EU move together; the gap never changes.
eq(open("xetra", "2026-11-06"), "Fri 08:00", "Xetra winter open");
eq(open("xetra", "2027-06-15"), "Tue 08:00", "Xetra summer open");
eq(open("lse", "2027-06-15"), "Tue 08:00", "LSE summer open is local");
eq(open("lse", "2026-11-06"), "Fri 08:00", "LSE winter open is local");

// Clock-change edges, on the first trading days either side.
eq(open("us", "2027-03-12"), "Fri 14:30", "Friday before the US change");
eq(open("us", "2027-03-15"), "Mon 13:30", "Monday after the US change");
eq(open("us", "2027-03-26"), "Fri 13:30", "last Friday of the spring gap");
eq(open("us", "2027-03-29"), "Mon 14:30", "first Monday after the UK change");
eq(open("us", "2027-10-29"), "Fri 14:30", "Friday before the autumn UK change");
eq(open("us", "2027-11-01"), "Mon 13:30", "Monday of the autumn gap");
eq(open("us", "2027-11-08"), "Mon 14:30", "Monday after the autumn US change");

// B3 tracks US clocks even though Brazil has no DST.
eq(isUsDst("2026-11-06"), false, "US on standard time");
eq(isUsDst("2027-03-15"), true, "US on daylight time");
eq(close("b3", "2026-11-06"), "Fri 20:55", "B3 winter close 17:55 local");
eq(close("b3", "2027-03-12"), "Fri 20:55", "B3 before the US change");
eq(close("b3", "2027-03-15"), "Mon 19:55", "B3 close moves with the US change");
eq(close("b3", "2027-06-15"), "Tue 20:55", "B3 summer: 16:55 local in BST");
eq(open("b3", "2027-06-15"), "Tue 14:00", "B3 summer open: 10:00 local in BST");

// Effective-dated schedules.
eq(summarise(dayPlan(ex("us"), "2026-12-04")).overnight, null, "no US overnight before the target date");
const on = summarise(dayPlan(ex("us"), "2026-12-07")).overnight!;
eq([lon(on.startUtc), lon(on.endUtc)], ["Mon 02:00", "Mon 09:00"], "Monday's overnight session starts Sun 21:00 ET");
eq(close("nse", "2026-12-04"), "Fri 09:45", "NSE continuous ends 15:15 before the change");
eq(close("nse", "2026-12-07"), "Mon 10:00", "NSE continuous ends 15:30 after the change");

// Holidays and early closes, through the same parsing as the server.
const fmp = {
  NYSE: normaliseFmpHolidays([
    { exchange: "NYSE", date: "2026-11-26", name: "Thanksgiving Day", isClosed: true, adjCloseTime: null },
    { exchange: "NYSE", date: "2026-12-24", name: "Christmas Eve (early close)", isClosed: null, adjCloseTime: "13:00" },
    { exchange: "NYSE", date: "2027-12-24", name: "Christmas", isClosed: true, adjCloseTime: null },
  ]),
  LSE: normaliseFmpHolidays([{ date: "2026-12-24", name: "Christmas", isClosed: null, adjCloseTime: "12:30" }]),
  PAR: normaliseFmpHolidays([{ date: "2026-12-24", name: "Christmas", isClosed: null, adjCloseTime: "14:05" }]),
  ASX: normaliseFmpHolidays([{ date: "2026-12-24", name: "Christmas", isClosed: null, adjCloseTime: "14:10" }]),
  HKSE: normaliseFmpHolidays([{ date: "2026-12-24", name: "Christmas Eve (half day)", isClosed: null, adjCloseTime: "12:00" }]),
};
const H = buildHolidayMap(fmp);
eq(dayPlan(ex("us"), "2026-11-26", H).state, "holiday", "Thanksgiving closed");
eq(dayPlan(ex("us"), "2026-11-26", H).sessions.length, 0, "a holiday has no sessions");
const nyEve = dayPlan(ex("us"), "2026-12-24", H);
eq(nyEve.state, "early", "NYSE early close flagged");
eq(lon(summarise(nyEve).close), "Thu 18:00", "NYSE early close 13:00 ET");
eq(lon(summarise(nyEve).post!.endUtc), "Thu 22:00", "US post ends 17:00 ET on an early close");
eq(lon(summarise(dayPlan(ex("lse"), "2026-12-24", H)).close), "Thu 12:30", "LSE half day");
eq(lon(summarise(dayPlan(ex("lse"), "2026-12-24", H)).post!.endUtc), "Thu 12:35", "LSE auction moves up");
eq(lon(summarise(dayPlan(ex("euronext"), "2026-12-24", H)).close), "Thu 13:00", "Euronext FMP 14:05 is the auction end: trading stops 14:00 CET");
eq(lon(summarise(dayPlan(ex("asx"), "2026-12-24", H)).close), "Thu 03:00", "ASX FMP 14:10 is the auction start: trading stops 14:00 AEDT");
const hkEve = summarise(dayPlan(ex("hkex"), "2026-12-24", H));
eq([lon(hkEve.close), hkEve.lunch, lon(hkEve.post!.endUtc)], ["Thu 04:00", null, "Thu 04:10"], "HKEX half day has no lunch or afternoon");

// Coverage: a date past the calendar reads unconfirmed, and never closed.
eq(H.china.coveredThrough, null, "no holiday data means no coverage");
eq(dayPlan(ex("china"), "2026-11-09", H).unconfirmed, true, "uncovered market is unconfirmed");
eq(dayPlan(ex("lse"), "2027-03-26", H).state, "holiday", "manual list fills Good Friday");
eq(H.lse.coveredThrough, "2027-12-31", "manual list extends coverage");
eq(dayPlan(ex("us"), "2027-12-28", H).unconfirmed, true, "past the last known US row");
eq(dayPlan(ex("us"), "2027-06-15", H).unconfirmed, false, "inside US coverage");
eq(dayPlan(ex("us"), "2026-11-07", H).state, "weekend", "Saturday");
eq(dayPlan(ex("us"), "2026-11-07", H).unconfirmed, false, "a weekend is certain");
eq(normaliseFmpHolidays("nope"), [], "bad payload is empty");

// Live status.
const at = (d: string, t: string) => zonedToUtc(d, t, LONDON);
const st = (id: string, d: string, t: string) => statusAt(ex(id), at(d, t), H);
eq(st("lse", "2026-11-06", "12:00").state, "open", "LSE midday open");
eq(st("lse", "2026-11-06", "07:55").state, "auction", "LSE opening auction");
eq(st("lse", "2026-11-06", "18:00").state, "closed", "LSE evening closed");
eq(st("us", "2026-11-06", "12:00").state, "pre", "US pre-market at London noon");
eq(st("us", "2026-11-06", "23:00").state, "post", "US post-market at London 23:00");
eq(st("jpx", "2026-11-06", "03:00").state, "lunch", "Tokyo lunch");
eq(st("asx", "2026-11-08", "23:30").state, "open", "ASX Monday session open on Sunday night London");
eq(st("lse", "2026-11-06", "12:00").next, { label: "Closes", atUtc: at("2026-11-06", "16:30") }, "next event wins the tie over the auction start");
eq(st("jpx", "2026-11-06", "03:00").next?.label, "Opens", "lunch ends into the afternoon open");
eq(st("lse", "2026-11-06", "18:00").next, { label: "Opening auction", atUtc: at("2026-11-09", "07:50") }, "next event skips the weekend");
eq(st("us", "2026-11-26", "12:00").next?.atUtc, at("2026-11-27", "09:00"), "next event skips Thanksgiving");

// Live view rolls past a market's weekend but stays on a holiday.
eq(liveTradingDate(ex("asx"), at("2026-11-06", "20:00")), "2026-11-09", "Friday night London: ASX is on its Saturday, so show Monday");
eq(liveTradingDate(ex("lse"), at("2026-11-06", "20:00")), "2026-11-06", "LSE is still on Friday");
eq(liveTradingDate(ex("lse"), at("2026-11-07", "12:00")), "2026-11-09", "London Saturday shows Monday");
eq(liveTradingDate(ex("us"), at("2026-11-26", "16:00")), "2026-11-26", "a holiday stays visible");

// 12-hour display.
eq(["00:00", "00:05", "09:30", "12:00", "12:30", "13:00", "23:59"].map((t) => to12h(t)), ["12:00am", "12:05am", "9:30am", "12:00pm", "12:30pm", "1:00pm", "11:59pm"], "12-hour edges");
eq(to12h("13:54", "07"), "1:54:07pm", "12-hour with seconds");
eq([540, -300, 330, 0].map(offsetLabel), ["+9h", "−5h", "+5h 30m", "0h"], "offsets read as hours");
eq(to12hText("14:30–21:00"), "2:30pm–9:00pm", "range to 12-hour");
eq(to12hText("The 16:15 to 17:00 session, launched 2026-09-14."), "The 4:15pm to 5:00pm session, launched 2026-09-14.", "sentence to 12-hour, dates untouched");

// Clock changes come from Intl, not a hardcoded list.
const y0 = Date.parse("2026-11-06T12:00:00Z"), y1 = Date.parse("2027-11-30T12:00:00Z");
eq(clockChanges(LONDON, y0, y1).map((c) => c.date), ["2027-03-28", "2027-10-31"], "London changes");
eq(clockChanges("America/New_York", y0, y1).map((c) => c.date), ["2027-03-14", "2027-11-07"], "New York changes");
eq(clockChanges("Australia/Sydney", y0, y1).map((c) => c.date), ["2027-04-04", "2027-10-03"], "Sydney changes");
eq(clockChanges("Asia/Tokyo", y0, y1), [], "Tokyo never changes");
eq(usClockGaps(y0, y1), [
  { from: "2027-03-14", to: "2027-03-27", usOpen: "13:30", shiftMin: -60 },
  { from: "2027-10-31", to: "2027-11-06", usOpen: "13:30", shiftMin: -60 },
], "US/UK gap windows");
const spring = upcomingChanges(y0, y1).find((c) => c.date === "2027-03-14")!;
eq(spring.effects.find((e) => e.exchange.id === "us"), { exchange: ex("us"), before: "14:30–21:00", after: "13:30–20:00" }, "US change shifts NYSE");
eq(spring.effects.find((e) => e.exchange.id === "b3")?.after, "13:00–19:55", "US change moves B3's close only");
eq(spring.effects.find((e) => e.exchange.id === "jpx"), undefined, "US change leaves Tokyo alone");
const ukSpring = upcomingChanges(y0, y1).find((c) => c.date === "2027-03-28")!;
eq(ukSpring.effects.find((e) => e.exchange.id === "lse"), undefined, "UK change leaves the LSE at 08:00");
eq(ukSpring.effects.find((e) => e.exchange.id === "xetra"), undefined, "UK and EU change together");
eq(ukSpring.effects.find((e) => e.exchange.id === "jpx")?.after, "01:00–07:25", "UK change moves Tokyo in London time");

// Table sanity: every session is well-formed, and every day has a core session.
for (const e of EXCHANGES) {
  for (const sc of e.schedules) {
    eq(sc.sessions.some((x) => x.kind === "core"), true, `${e.id} has a core session`);
    eq(sc.sessions.every((x) => /^\d\d:\d\d$/.test(x.start) && /^\d\d:\d\d$/.test(x.end)), true, `${e.id} times are HH:mm`);
  }
  eq(Number.isFinite(zonedToUtc("2026-11-06", "12:00", e.tz)), true, `${e.id} zone resolves`);
}
eq(addDays("2027-03-27", 2), "2027-03-29", "addDays crosses a clock change");

if (failures) { console.log(`\n${failures} FAILED`); process.exit(1); }
console.log("\nAll market-hours tests passed");
