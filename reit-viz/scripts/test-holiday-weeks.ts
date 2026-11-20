// Holiday-aware period completeness (docs/frequency-coverage-plan.md "Left from F1"): a week / month
// whose last weekday is an NYSE holiday completes on its last trading day — only for series that
// are entirely US-listed; everything else keeps the late-never-early rule.
//   npx tsx --tsconfig tsconfig.json scripts/test-holiday-weeks.ts
import { isPeriodComplete } from "../shared/barMode";
import { isNyseHoliday, isUsListedSymbol, holidayCalendarFor, nyseHolidays } from "../shared/usMarketCalendar";
import { weeklyScanSeries } from "../client/src/lib/wallScan";
import { seriesOnBars } from "../client/src/lib/stockScreenerEngine";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`); };

// ── NYSE calendar (the existing Setups-log rules) ──
check("2026: Good Friday 04-03, Juneteenth Fri 06-19, July 4 → Fri 07-03, Thanksgiving 11-26, Christmas Fri 12-25",
  ["2026-04-03", "2026-06-19", "2026-07-03", "2026-11-26", "2026-12-25"].every(isNyseHoliday), [...nyseHolidays(2026)].sort());
check("New Year 2028 is a Saturday and is NOT made up on Fri 2027-12-31", !isNyseHoliday("2027-12-31") && !isNyseHoliday("2028-01-01"));
check("ordinary days are not holidays", !isNyseHoliday("2026-04-02") && !isNyseHoliday("2026-11-27"));

// ── isPeriodComplete with and without the calendar ──
check("no calendar: Thu before Good Friday waits a session (unchanged)", !isPeriodComplete("2026-04-02", "weekly"));
check("NYSE calendar: Thu before Good Friday closes the week", isPeriodComplete("2026-04-02", "weekly", isNyseHoliday));
check("NYSE calendar: Thu 2026-06-18 (Juneteenth Friday) and Thu 2026-12-24 (Christmas Friday) close their weeks",
  isPeriodComplete("2026-06-18", "weekly", isNyseHoliday) && isPeriodComplete("2026-12-24", "weekly", isNyseHoliday));
check("NYSE calendar: an ordinary Thursday still does NOT close the week", !isPeriodComplete("2026-11-19", "weekly", isNyseHoliday));
check("NYSE calendar: Wed before Thanksgiving does NOT close the week (Friday trades)", !isPeriodComplete("2026-11-25", "weekly", isNyseHoliday));
check("monthly: Fri 2027-05-28 closes May only with the calendar (Mon 05-31 = Memorial Day)",
  !isPeriodComplete("2027-05-28", "monthly") && isPeriodComplete("2027-05-28", "monthly", isNyseHoliday));
check("daily is always complete", isPeriodComplete("2026-04-02", "daily", isNyseHoliday));

// ── Which series get the calendar ──
const us = ["AAPL", "O", "PLD", "BRK.B", "BRK-B", "spg"];
const notUs = ["RY.TO", "VOD.L", "7203.T", "SAP.DE", "XYZ.V", "054052", "*RY", "^GSPC", "EURUSD=X", "BTC-USD", "BASKET:Self-Storage", "__PAIR__", "", "AB.CDEFG"];
check("US-listed symbols", us.every(isUsListedSymbol), us.filter((s) => !isUsListedSymbol(s)));
check("not US (foreign suffix, row id, index, FX, crypto, basket, unknown)", notUs.every((s) => !isUsListedSymbol(s)), notUs.filter(isUsListedSymbol));
check("holidayCalendarFor: all legs US → NYSE; a foreign leg → none; \"A/B\" splits", holidayCalendarFor("O", "PLD") === isNyseHoliday && holidayCalendarFor("O", "RY.TO") === undefined && holidayCalendarFor("O/PLD") === isNyseHoliday && holidayCalendarFor("O/VOD.L") === undefined && holidayCalendarFor() === undefined);

// ── Engines: the forming-week drop honours the calendar ──
const days: string[] = [];
for (let t = Date.UTC(2026, 0, 5); t <= Date.UTC(2026, 3, 2); t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6 && !isNyseHoliday(d.toISOString().slice(0, 10))) days.push(d.toISOString().slice(0, 10)); }
const pts = days.map((time, i) => ({ time, value: 100 + i }));
const wNo = weeklyScanSeries(pts), wUs = weeklyScanSeries(pts, holidayCalendarFor("O"));
check("Wall scan weekly: Good Friday week kept for a US name, dropped without a calendar", wUs.length === wNo.length + 1 && wUs[wUs.length - 1].time === "2026-04-02", [wNo.at(-1)?.time, wUs.at(-1)?.time]);
const sNo = seriesOnBars(pts, "weekly"), sFx = seriesOnBars(pts, "weekly", holidayCalendarFor("RY.TO"));
check("Stock Screener weekly: a foreign name keeps the conservative drop", sNo.length === sFx.length && sNo.at(-1)?.time !== "2026-04-02");

console.log(fails ? `${fails} FAILED` : "all passed");
process.exit(fails ? 1 : 0);
