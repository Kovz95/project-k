// Fundamentals report-date stamping (server/fundamentals/project.ts rule 2)
// reads the checked print list, never the raw workbook list.
// Run: npx tsx scripts/test-fundamentals-stamping.ts
import { stampedPeriods } from "../server/fundamentals/project";
import { reportedPrintDates, type EarningsHistoryRow } from "../shared/reportedPrints";

let failures = 0;
const check = (c: boolean, m: string, got?: unknown) => {
  console.log(`${c ? "  ok  " : "  FAIL"} ${m}${c || got === undefined ? "" : ` — got ${JSON.stringify(got)}`}`);
  if (!c) failures++;
};
const TODAY = "2026-11-30";
const dates: string[] = [];
for (let t = Date.parse("2025-06-02T00:00:00Z"); t <= Date.parse(TODAY + "T00:00:00Z"); t += 864e5) {
  const d = new Date(t); if (d.getUTCDay() % 6) dates.push(d.toISOString().slice(0, 10));
}
const P = (label: string, end: string, reported: string | null = null) => ({ label, fiscalYear: +end.slice(0, 4), fiscalQuarter: 1, end, reported, stamp: reported ? "row" as const : null });
const table: any = { ticker: "DLR", periods: { Q: [P("4Q25", "2025-12-31"), P("1Q26", "2026-03-31"), P("2Q26", "2026-06-30"), P("3Q26", "2026-09-30"), P("3Q26r", "2026-09-30", "2026-10-29")], FY: [] } };
const row = (date: string, est = true): EarningsHistoryRow => ({ date, time: "amc", epsActual: 1, epsEstimated: est ? 1 : null, revenueActual: 1, revenueEstimated: 1 });

// DLR as prod stored it before the parser fix: the real list (stale after
// 2026-04-23), then the spill — a daily date row from 2026-06-30, prices read as 1900 dates.
const spill: string[] = [];
for (let t = Date.parse("2026-06-30T00:00:00Z"); t <= Date.parse("2026-11-19T00:00:00Z"); t += 864e5) {
  const d = new Date(t); if (d.getUTCDay() % 6) spill.push(d.toISOString().slice(0, 10));
}
const raw = ["2025-07-24", "2025-10-23", "2026-02-05", "2026-04-23", ...spill, "1900-08-08", "2027-12-31"];
const fmp = [row("2025-07-24"), row("2025-10-23"), row("2026-02-05"), row("2026-04-23"), row("2026-07-23"), row("2026-10-29"), row("2027-02-11")];
const printOf = (st: ReturnType<typeof stampedPeriods>, label: string) => st.Q.find((p) => p.label === label)?.print;

console.log("1. the raw list stamps early (what the fix removes)");
{
  const st = stampedPeriods(table, dates, raw);
  check(printOf(st, "2Q26") === "2026-06-30", "raw spill: 2Q26 lands on its own period end — 23 days before DLR reported", printOf(st, "2Q26"));
}

console.log("2. the checked list");
{
  const st = stampedPeriods(table, dates, reportedPrintDates(raw, fmp, TODAY));
  check(printOf(st, "4Q25") === "2026-02-05", "4Q25 on the 2026-02-05 print", printOf(st, "4Q25"));
  check(printOf(st, "1Q26") === "2026-04-23", "1Q26 on the 2026-04-23 print", printOf(st, "1Q26"));
  check(printOf(st, "2Q26") === "2026-07-23", "2Q26 on the 2026-07-23 print (FMP fills the stale list; the spill is gone)", printOf(st, "2Q26"));
  check(printOf(st, "3Q26") === "2026-10-29", "3Q26 on the 2026-10-29 print", printOf(st, "3Q26"));
  check(printOf(st, "3Q26r") === "2026-10-29", "a sheet report date still wins (row)", printOf(st, "3Q26r"));
}

console.log("3. no FMP rows (no key / FMP down): never earlier than the market knew");
{
  const st = stampedPeriods(table, dates, reportedPrintDates(raw, [], TODAY));
  check(printOf(st, "1Q26") === "2026-04-23", "1Q26 still on its workbook print", printOf(st, "1Q26"));
  check(printOf(st, "2Q26") === "2026-08-31", "2Q26: the daily spill is a junk run → no print → period end + 60 days (Aug 29 → next bar)", printOf(st, "2Q26"));
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
