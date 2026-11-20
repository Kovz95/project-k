// Measure tool future bars (client/src/lib/futureBars, docs/measure-future-plan.md): cadence
// inference + NYSE-projected dates past an axis's last bar.
//   npx tsx --tsconfig tsconfig.json scripts/test-future-bars.ts
import { annualizedPct, inferAxisCadence, isDateKey, makeFutureCalendar, projectAxisTime } from "../client/src/lib/futureBars";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : " — " + (typeof detail === "string" ? detail : JSON.stringify(detail))}`);
};

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const ms = (s: string) => Date.parse(`${s}T12:00:00Z`);
// Independent holiday list (hand-derived, NOT from usMarketCalendar) for 2026-11 .. 2028-06.
const HOLIDAYS = new Set([
  "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05",
  "2027-09-06", "2027-11-25", "2027-12-24",
  "2028-01-17", "2028-02-21", "2028-04-14", "2028-05-29",
]);
const isTrading = (s: string) => { const d = new Date(ms(s)).getUTCDay(); return d !== 0 && d !== 6 && !HOLIDAYS.has(s); };
const bruteDaily = (from: string, n: number) => { let t = ms(from), k = 0; while (k < n) { t += DAY; if (isTrading(iso(t))) k++; } return iso(t); };
const businessAxis = (end: string, n: number) => { const out: string[] = []; let t = ms(end); while (out.length < n) { const s = iso(t); if (isTrading(s)) out.unshift(s); t -= DAY; } return out; };

// ── cadence ──
const daily = businessAxis("2026-11-20", 120);
check("daily axis → D", inferAxisCadence(daily) === "D", inferAxisCadence(daily));
const weekly = ["2026-09-04", "2026-09-11", "2026-09-18", "2026-09-25", "2026-10-02", "2026-10-09", "2026-10-16", "2026-10-23", "2026-10-30", "2026-11-06", "2026-11-13", "2026-11-20"];
check("weekly axis → W", inferAxisCadence(weekly) === "W");
const monthly = ["2026-01-30", "2026-02-27", "2026-03-31", "2026-04-30", "2026-05-29", "2026-06-30", "2026-07-31", "2026-08-31", "2026-09-30", "2026-10-30", "2026-11-20"];
check("monthly axis (partial last month) → M", inferAxisCadence(monthly) === "M");
check("quarterly axis → Q", inferAxisCadence(["2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"]) === "Q");
const fortnight = ["2026-10-01", "2026-10-15", "2026-10-29", "2026-11-12"];
check("irregular 14-day axis → gapDays 14", JSON.stringify(inferAxisCadence(fortnight)) === JSON.stringify({ gapDays: 14 }));
check("empty / single / epoch axes → null", inferAxisCadence([]) === null && inferAxisCadence(["2026-11-20"]) === null && inferAxisCadence([1700000000, 1700003600]) === null);
check("isDateKey", isDateKey("2026-11-20") && !isDateKey(1700000000) && !isDateKey("nope"));

// ── daily projection ──
check("1 bar past Wed 2026-11-25 skips Thanksgiving → Fri 11-27", projectAxisTime(businessAxis("2026-11-25", 30), 1) === "2026-11-27", projectAxisTime(businessAxis("2026-11-25", 30), 1));
check("1 bar past Fri 2026-11-20 → Mon 11-23", projectAxisTime(daily, 1) === "2026-11-23");
check("0 bars ahead is the last bar", projectAxisTime(daily, 0) === "2026-11-20");
for (const n of [5, 25, 60, 252, 300, 380]) {
  const got = projectAxisTime(daily, n), want = bruteDaily("2026-11-20", n);
  check(`${n} bars past 2026-11-20 (holidays skipped)`, got === want, { got, want });
}
const cal = makeFutureCalendar("2026-11-20", "D");
check("memoized calendar is consistent out of order", cal(300) === bruteDaily("2026-11-20", 300) && cal(10) === bruteDaily("2026-11-20", 10) && cal(10.9) === cal(10));

// ── weekly ──
check("weekly: the Good-Friday week ends Thu 2026-04-02", makeFutureCalendar("2026-03-27", "W")(1) === "2026-04-02");
check("weekly: Thanksgiving week ends Fri 11-27 (half day still trades)", makeFutureCalendar("2026-11-20", "W")(1) === "2026-11-27");
check("weekly: partial-week last bar (Wed) → next week's Friday", makeFutureCalendar("2026-11-18", "W")(1) === "2026-11-27");
check("weekly: 4 bars past 2026-11-20 → 12-18", makeFutureCalendar("2026-11-20", "W")(4) === "2026-12-18");
check("weekly: Christmas week 2027 ends Thu 12-23", makeFutureCalendar("2027-12-17", "W")(1) === "2027-12-23");

// ── monthly ──
check("monthly: May 2026 ends Sun → Fri 05-29", makeFutureCalendar("2026-04-30", "M")(1) === "2026-05-29");
check("monthly: partial Nov → Dec month-end 12-31", makeFutureCalendar("2026-11-20", "M")(1) === "2026-12-31");
check("monthly: year wrap Jan 2027 ends Sun → Fri 01-29", makeFutureCalendar("2026-12-31", "M")(1) === "2027-01-29");
check("monthly: 12 bars past 2026-11-20 → 2027-11-30", makeFutureCalendar("2026-11-20", "M")(12) === "2027-11-30");

// ── quarterly / gap ──
check("quarterly: Q3 end → Q4 end 2026-12-31", makeFutureCalendar("2026-09-30", "Q")(1) === "2026-12-31");
check("quarterly: mid-Q4 → Q1 2027 end 03-31", makeFutureCalendar("2026-11-20", "Q")(1) === "2027-03-31");
check("gap axis: +14 calendar days per bar", projectAxisTime(fortnight, 2) === "2026-12-10");
check("epoch (hourly) axis → null", projectAxisTime([1700000000, 1700003600, 1700007200], 3) === null);

// ── annualized ──
const near = (a: number | null, b: number) => a !== null && Math.abs(a - b) < 1e-9;
check("+10% over a year ≈ 10%/yr", near(annualizedPct(10, 365.25), 10));
check("+21% over two years ≈ 10%/yr", near(annualizedPct(21, 730.5), 10));
check("−100% / 0 days → null", annualizedPct(-100, 300) === null && annualizedPct(5, 0) === null);

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
