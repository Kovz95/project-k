// Pairs page compute frequency (docs/frequency-coverage-plan.md F3 #5): getPairsData on weekly /
// monthly bars collapses the joint daily rows to each period's last joint row and runs every
// statistic on those bars, windows counting them.
//   npx tsx --tsconfig tsconfig.json scripts/test-pairs-freq.ts
import { getPairsData, injectDates } from "../client/src/lib/dataService";
import { barKey } from "../shared/barMode";

let failed = 0;
const check = (name: string, ok: boolean, extra?: unknown) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra !== undefined ? " " + JSON.stringify(extra) : ""}`);
};

// ~3 years of weekdays.
const dates: string[] = [];
for (let d = new Date("2023-01-02T00:00:00Z"); dates.length < 780; d = new Date(d.getTime() + 86400000)) {
  const wd = d.getUTCDay();
  if (wd !== 0 && wd !== 6) dates.push(d.toISOString().slice(0, 10));
}
injectDates(dates);
// B a random walk, A = B^1.2 × a mean-reverting wiggle; A misses one day (a holiday on its calendar).
let rnd = 7;
const r = () => { rnd = (rnd * 16807) % 2147483647; return rnd / 2147483647 - 0.5; };
const bv: number[] = [], av: number[] = [];
let lb = Math.log(50), w = 0;
for (let i = 0; i < dates.length; i++) { lb += 0.01 * r(); w = 0.9 * w + 0.01 * r(); bv.push(Math.exp(lb)); av.push(Math.exp(1.2 * lb + w)); }
const holiday = dates.length - 3; // A has no row 3 days before the end
const aLeg = { dates: dates.filter((_, i) => i !== holiday), values: av.filter((_, i) => i !== holiday) };
const bLeg = { dates, values: bv };

const daily = await getPairsData("A", "B", "close", "close", 20, 26, 8, 26, { a: aLeg, b: bLeg }, null);
const weekly = await getPairsData("A", "B", "close", "close", 20, 26, 8, 26, { a: aLeg, b: bLeg }, null, "weekly");
const monthly = await getPairsData("A", "B", "close", "close", 6, 12, 4, 12, { a: aLeg, b: bLeg }, null, "monthly");

const weeks = new Set(dates.map((d) => barKey(d, "weekly"))).size;
const months = new Set(dates.map((d) => barKey(d, "monthly"))).size;
check("daily: one row per joint day", daily.priceA.length === dates.length - 1, daily.priceA.length);
check("weekly: one row per week", weekly.priceA.length === weeks, [weekly.priceA.length, weeks]);
check("monthly: one row per month", monthly.priceA.length === months, [monthly.priceA.length, months]);
check("each period's bar is its LAST joint day (the current one is today)",
  weekly.priceA[weekly.priceA.length - 1].time === dates[dates.length - 1]
  && weekly.priceA.every((p, i) => i === weekly.priceA.length - 1 || barKey(weekly.priceA[i + 1].time, "weekly") !== barKey(p.time, "weekly")));
const dailyAt = new Map(daily.ratio.map((p) => [p.time, p.value] as const));
check("weekly ratio = the daily ratio on those days", weekly.ratio.every((p) => dailyAt.get(p.time) === p.value));
check("windows count weekly bars (z from bar 20, OLS-z from bar 26)", weekly.zScore.length === weeks - 19 && weekly.olsResidZ.length === weeks - 25, [weekly.zScore.length, weekly.olsResidZ.length]);
check("correlation / beta on weekly returns", weekly.correlation.length === weeks - 1 - 19 && weekly.rollingBeta.length === weekly.correlation.length);
const lastZ = (d: typeof daily) => d.zScore[d.zScore.length - 1].value;
check("weekly z differs from daily z", Math.abs(lastZ(weekly) - lastZ(daily)) > 1e-6, [lastZ(daily), lastZ(weekly)]);
check("monthly has spread-z and cointegration", monthly.spreadZ.length > 0 && !!monthly.cointStats, monthly.spreadZ.length);
check("half-life is in bars of the run (weekly < daily)",
  !!daily.cointStats && !!weekly.cointStats && weekly.cointStats.halfLife < daily.cointStats.halfLife,
  [daily.cointStats?.halfLife, weekly.cointStats?.halfLife]);

console.log(failed ? `${failed} FAILED` : "all passed");
if (failed) process.exit(1);
