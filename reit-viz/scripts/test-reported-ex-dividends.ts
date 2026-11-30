// Golden tests for the ex-dividend marker rule (lib/reportedExDividends
// reportedExDates). Run: npx tsx scripts/test-reported-ex-dividends.ts
import { reportedExDates, type DividendHistoryRow } from "../client/src/lib/reportedExDividends";

let failures = 0;
const check = (c: boolean, m: string, got?: unknown) => {
  console.log(`${c ? "  ok  " : "  FAIL"} ${m}${c || got === undefined ? "" : ` — got ${JSON.stringify(got)}`}`);
  if (!c) failures++;
};
const f = (...dates: string[]): DividendHistoryRow[] => dates.map((date) => ({ date, dividend: 1, frequency: "Quarterly" }));
const TODAY = "2026-11-30";
const eq = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

console.log("1. workbook and FMP agree");
{
  const wb = ["2025-09-15", "2025-12-15", "2026-03-13", "2026-06-15"];
  const got = reportedExDates(wb, f(...wb), TODAY);
  check(eq(got, wb), "same days → one marker each", got);
  const off = reportedExDates(["2013-09-20"], f("2013-09-23"), TODAY);
  check(eq(off, ["2013-09-23"]), "3 days apart → one marker, on FMP's (exchange) date", off);
}

console.log("2. junk and a stale list (2026-11 FactSet spill)");
{
  const daily: string[] = [];
  for (let t = Date.parse("2026-07-01T00:00:00Z"); t <= Date.parse("2026-11-19T00:00:00Z"); t += 864e5) {
    const d = new Date(t); if (d.getUTCDay() % 6) daily.push(d.toISOString().slice(0, 10));
  }
  const wb = ["2025-12-15", "2026-03-16", "2026-06-15", "2026-06-30", ...daily, "1900-08-13", "2027-12-31"];
  const got = reportedExDates(wb, f("2025-12-15", "2026-03-16", "2026-06-15", "2026-09-15", "2026-12-15"), TODAY);
  check(eq(got, ["2025-12-15", "2026-03-16", "2026-06-15", "2026-09-15"]), "stray 06-30 + daily run + 1900/2027 dropped; FMP fills 09-15 after the stale list; declared 12-15 not drawn", got);
  const noFmp = reportedExDates(wb, [], TODAY);
  check(eq(noFmp, ["2025-12-15", "2026-03-16", "2026-06-15"]), "no FMP: the daily run still goes, and the stray 06-30 chained to it with it", noFmp);
  const lone = reportedExDates(["2026-03-16", "2026-06-15", "2026-06-30"], [], TODAY);
  check(eq(lone, ["2026-03-16", "2026-06-15", "2026-06-30"]), "no FMP and a LONE stray date: can't be told apart from a special (known limit)", lone);
}

console.log("3. FMP mixes two dividend series (HR 2017–22)");
{
  const wb = ["2017-06-30", "2017-09-29", "2017-12-29", "2018-04-02"];
  const fmp = f("2017-06-30", "2017-08-09", "2017-09-29", "2017-11-15", "2017-12-29", "2018-02-22", "2018-04-02");
  const got = reportedExDates(wb, fmp, TODAY);
  check(eq(got, wb), "inside the workbook's span only the workbook's series is drawn", got);
}

console.log("4. special dividends");
{
  const wb = ["2022-04-01", "2022-07-05", "2022-07-13", "2022-07-21", "2022-08-12"];
  check(eq(reportedExDates(wb, f(...wb), TODAY), wb), "three ex-dates 8 days apart, all confirmed, all drawn");
  const alone = reportedExDates(wb, [], TODAY);
  check(eq(alone, wb), "8 days apart is not a junk run (only < 7 days chained ×3)", alone);
}

console.log("4b. spin-offs and the stray tail date");
{
  const wb = ["2021-09-30", "2021-10-29", "2021-11-15", "2021-11-30", "2021-12-31"];
  const spin = reportedExDates(wb, f("2021-09-30", "2021-10-29", "2021-11-30", "2021-12-31"), TODAY);
  check(eq(spin, wb), "an unconfirmed date BETWEEN confirmed ones stays (O 2021-11-15 Orion spin-off; FMP lists no dividend)", spin);
  const tail = reportedExDates(["2026-03-16", "2026-06-15", "2026-06-30"], f("2026-03-16", "2026-06-15", "2026-09-15"), TODAY);
  check(eq(tail, ["2026-03-16", "2026-06-15", "2026-09-15"]), "an unconfirmed date AFTER the last confirmed one is the spill: dropped (FMP fills 09-15)", tail);
  const irm = reportedExDates(["2014-06-23", "2014-09-23", "2014-09-26", "2014-11-25"], f("2014-06-23", "2014-09-26", "2014-11-25"), TODAY);
  check(eq(irm, ["2014-06-23", "2014-09-23", "2014-09-26", "2014-11-25"]), "same-day pairs first: 09-26 keeps its exact match, 09-23 stays as an interior date", irm);
}

console.log("5. FMP can't vouch / workbook empty");
{
  const gap = reportedExDates(["2008-03-14", "2008-06-13"], f("2010-03-23", "2010-06-23"), TODAY);
  check(eq(gap, ["2008-03-14", "2008-06-13", "2010-03-23", "2010-06-23"]), "workbook dates before FMP's history stand; FMP fills after", gap);
  const none = reportedExDates([], f("2026-09-30", "2026-10-30", "2026-11-30", "2026-12-31"), TODAY);
  check(eq(none, ["2026-09-30", "2026-10-30", "2026-11-30"]), "no workbook list (off-universe name): FMP's past ex-dates, today included", none);
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
