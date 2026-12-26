// Golden tests for the earnings-marker date rule (lib/reportedEarnings
// reportedPrintDates). Run: npx tsx scripts/test-reported-earnings.ts
import { reportedPrintDates, type EarningsHistoryRow } from "../client/src/lib/reportedEarnings";

let failures = 0;
const check = (c: boolean, m: string, got?: unknown) => {
  console.log(`${c ? "  ok  " : "  FAIL"} ${m}${c || got === undefined ? "" : ` — got ${JSON.stringify(got)}`}`);
  if (!c) failures++;
};
const row = (date: string, o: Partial<EarningsHistoryRow> = {}): EarningsHistoryRow =>
  ({ date, time: null, epsActual: 1, epsEstimated: 1, revenueActual: 100, revenueEstimated: 100, ...o });
const TODAY = "2026-11-30";
const eq = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

console.log("1. workbook and FMP agree");
{
  const wb = ["2025-10-23", "2026-02-05", "2026-04-23"];
  const got = reportedPrintDates(wb, [row("2025-10-23"), row("2026-02-06"), row("2026-04-23")], TODAY);
  check(eq(got, wb), "a match within ±5 days draws ONE marker, on the workbook's date", got);
}

console.log("2. junk in the workbook list (2026-11 FactSet spill)");
{
  const daily: string[] = [];
  for (let t = Date.parse("2026-06-30T00:00:00Z"); t <= Date.parse("2026-11-19T00:00:00Z"); t += 864e5) {
    const d = new Date(t); if (d.getUTCDay() % 6) daily.push(d.toISOString().slice(0, 10));
  }
  const wb = ["2026-02-05", "2026-04-23", ...daily, "1900-08-08", "1899-12-31", "2027-12-31", "2434-12-31", "12/31/2027"];
  const fmp = [row("2026-02-05"), row("2026-04-23"), row("2026-07-23"), row("2026-10-29"), row("2027-02-11", { epsActual: null, revenueActual: null })];
  const got = reportedPrintDates(wb, fmp, TODAY);
  check(eq(got, ["2026-02-05", "2026-04-23", "2026-07-23", "2026-10-29"]), "daily run, 1900 prices, period ends and the future print all dropped; the real prints stay", got);
  const holey = wb.filter((d) => d !== "2026-07-23" && d !== "2026-10-29");
  const got2 = reportedPrintDates(holey, fmp, TODAY);
  check(eq(got2, ["2026-02-05", "2026-04-23", "2026-07-23", "2026-10-29"]), "a junk run never confirms: the print lands on FMP's date, not a junk day next to it", got2);
  const tail = reportedPrintDates(["2025-10-23", "2026-02-05", "2026-04-23", "2025-12-31", "2026-09-30"], [row("2025-10-23"), row("2026-02-05"), row("2026-04-23")], TODAY);
  check(eq(tail, ["2025-10-23", "2026-02-05", "2026-04-23"]), "the stored list ends at its first step back in time (spilled period ends after it never count)", tail);
  const scattered = reportedPrintDates(["2026-04-23", "2026-07-06", "2026-07-09", "2026-07-16", "2026-09-01"], [row("2026-04-23"), row("2026-07-23"), row("2026-10-29")], TODAY);
  check(eq(scattered, ["2026-04-23", "2026-07-23", "2026-10-29"]), "scattered junk (3 dates chained < 21 days apart) is a run; a lone unconfirmed date between quarterly FMP prints is dropped", scattered);
}

console.log("3. stale workbook list — FMP fills the prints after it");
{
  const got = reportedPrintDates(["2025-10-27", "2026-02-10", "2026-04-28"], [row("2025-10-27"), row("2026-02-10"), row("2026-04-28"), row("2026-07-27"), row("2026-10-26")], TODAY);
  check(eq(got, ["2025-10-27", "2026-02-10", "2026-04-28", "2026-07-27", "2026-10-26"]), "the two prints the workbook doesn't have yet are drawn on FMP's dates", got);
}

console.log("4. FMP period-end stamps (CDP 2013–18)");
{
  const pe = (d: string) => row(d, { epsEstimated: null, revenueEstimated: null });
  const wb = ["2013-04-26", "2013-07-26", "2013-10-25", "2014-02-07"];
  const got = reportedPrintDates(wb, [pe("2013-03-31"), pe("2013-06-30"), pe("2013-09-30"), pe("2013-12-31")], TODAY);
  check(eq(got, wb), "a quarter-end row without an estimate confirms the report after it and is never drawn itself", got);
  const alone = reportedPrintDates([], [pe("1995-09-30"), pe("1995-12-31"), row("1996-02-14")], TODAY);
  check(eq(alone, ["1996-02-14"]), "with no workbook date to confirm, period-end stamps draw nothing", alone);
  const old = reportedPrintDates(["1987-02-12"], [row("1985-11-05")], TODAY);
  check(eq(old, []), "nothing before 1990 (a 0 / small-number cell read as a date)", old);
  const realQe = reportedPrintDates([], [row("2021-06-30"), row("2021-09-28")], TODAY);
  check(eq(realQe, ["2021-06-30", "2021-09-28"]), "a quarter-end row WITH an estimate is a real report (fiscal-year-offset names)", realQe);
}

console.log("5. workbook dates FMP can't vouch for");
{
  const got = reportedPrintDates(["2010-04-29", "2010-07-23", "2026-06-30"], [row("2016-02-10"), row("2026-07-23")], TODAY);
  check(eq(got, ["2010-04-29", "2010-07-23", "2016-02-10", "2026-07-23"]), "kept before FMP's history starts; dropped when an FMP report is near", got);
  const gap = reportedPrintDates(["2019-10-30", "2020-02-06", "2020-04-30", "2020-07-30", "2020-10-29"], [row("2019-10-30"), row("2020-02-06"), row("2021-05-03")], TODAY);
  check(eq(gap, ["2019-10-30", "2020-02-06", "2020-04-30", "2020-07-30", "2020-10-29", "2021-05-03"]), "kept inside an FMP gap (CDP 2020–21: no FMP rows at all)", gap);
  const noFmp = reportedPrintDates(["2026-04-23", "2026-04-24", "2026-07-23", "2027-02-11"], [], TODAY);
  check(eq(noFmp, ["2026-04-23", "2026-07-23"]), "no FMP at all: workbook stands, one marker per 21 days, nothing after today", noFmp);
}

console.log("6. reported only");
{
  const sched = (d: string) => row(d, { epsActual: null, revenueActual: null });
  const got = reportedPrintDates([], [row("2026-07-22"), sched("2026-10-28"), sched("2026-08-03"), sched("2026-12-10")], TODAY);
  check(eq(got, ["2026-07-22", "2026-10-28"]), "a scheduled row ≤ 45 days old whose actuals haven't landed counts; 119 days old or future doesn't", got);
  const noEst = reportedPrintDates([], [row("2026-11-10", { epsActual: null, revenueActual: null, epsEstimated: null })], TODAY);
  check(eq(noEst, []), "a past row with neither actuals nor an estimate is not a print", noEst);
}

console.log("7. one marker per print");
{
  const got = reportedPrintDates(["2026-02-04", "2026-02-11"], [row("2026-02-04")], TODAY);
  check(eq(got, ["2026-02-04"]), "a second workbook date 7 days after a confirmed print is dropped", got);
  const near = reportedPrintDates(["2026-02-11"], [row("2026-02-04"), row("2026-02-11")], TODAY);
  check(eq(near, ["2026-02-11"]), "two FMP rows a week apart: the one the workbook confirms wins", near);
}

console.log("8. the two sources disagree");
{
  const reg = reportedPrintDates(["2011-02-02", "2011-05-04", "2011-08-03"], [row("2011-02-02"), row("2011-05-12"), row("2011-08-03")], TODAY);
  check(eq(reg, ["2011-02-02", "2011-05-04", "2011-08-03"]), "8 days apart (REG 2011): one print, on the workbook's date", reg);
  const filing = (d: string) => row(d, { epsEstimated: null, revenueEstimated: null });
  const peco = reportedPrintDates(["2018-03-14", "2018-05-09"], [filing("2018-03-29"), filing("2018-05-10")], TODAY);
  check(eq(peco, ["2018-03-14", "2018-05-09"]), "an FMP row with no estimate (filing date, PECO) confirms the release 15 days earlier", peco);
  const lone = reportedPrintDates([], [filing("2005-05-16")], TODAY);
  check(eq(lone, ["2005-05-16"]), "…and with no workbook date near, it stands on its own date", lone);
  const trno = reportedPrintDates(["2016-02-10", "2016-04-12", "2016-07-12"], [row("2016-02-10"), row("2016-05-04"), row("2016-07-27")], TODAY);
  check(eq(trno, ["2016-02-10", "2016-05-04", "2016-07-27"]), "22 / 15 days apart (TRNO 2016): too far to be one print — FMP's report wins, the workbook date goes", trno);
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
