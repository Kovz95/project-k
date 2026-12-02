// Basket Performance math (client/src/lib/basketPerf.ts, docs/basket-performance-plan.md).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-basket-perf.ts
import {
  barAtOrBefore, dayToIso, isoToDay, moveZ, percentileOf, periodBars, periodReturn, periodStartDay, summarize, zScores,
  type Series,
} from "../client/src/lib/basketPerf";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail === "" ? "" : JSON.stringify(detail)}`);
};
const near = (a: number, b: number, eps = 1e-12) => Number.isFinite(a) && Math.abs(a - b) < eps;

// Weekday series 2024-01-01 → 2026-12-01, price = 100 + day index (so returns are exact).
const days: number[] = [], vals: number[] = [];
for (let d = isoToDay("2024-01-01"); d <= isoToDay("2026-12-01"); d++) {
  const dow = new Date(d * 86400000).getUTCDay();
  if (dow === 0 || dow === 6) continue;
  days.push(d); vals.push(100 + days.length);
}
const s: Series = { days, values: vals };
const asOf = isoToDay("2026-12-01"); // a Tuesday
const at = (iso: string) => vals[barAtOrBefore(s, isoToDay(iso))];

// ── period starts ──
check("1W starts 7 days back", dayToIso(periodStartDay("1W", asOf)) === "2026-11-24");
check("1M starts a calendar month back", dayToIso(periodStartDay("1M", asOf)) === "2026-11-01");
check("3M", dayToIso(periodStartDay("3M", asOf)) === "2026-09-01");
check("12M", dayToIso(periodStartDay("12M", asOf)) === "2025-12-01");
check("YTD starts at the previous year-end", dayToIso(periodStartDay("YTD", asOf)) === "2025-12-31");
check("month-end clamps (Mar 31 − 1M = Feb 28)", dayToIso(periodStartDay("1M", isoToDay("2026-03-31"))) === "2026-02-28");

// ── returns ──
const r1d = periodReturn(s, "1D", asOf)!;
check("1D = last / previous bar", near(r1d.ret, at("2026-12-01") / at("2026-11-30") - 1) && dayToIso(r1d.startDay) === "2026-11-30");
const r1m = periodReturn(s, "1M", asOf)!;
check("1M start = last bar on/before 11-01 (Fri 10-30)", dayToIso(r1m.startDay) === "2026-10-30" && near(r1m.ret, at("2026-12-01") / at("2026-10-30") - 1), dayToIso(r1m.startDay));
const ytd = periodReturn(s, "YTD", asOf)!;
check("YTD from the 2025-12-31 close", dayToIso(ytd.startDay) === "2025-12-31" && near(ytd.ret, at("2026-12-01") / at("2025-12-31") - 1));
const cust = periodReturn(s, "custom", asOf, isoToDay("2026-06-15"))!;
check("custom range start", dayToIso(cust.startDay) === "2026-06-15");
check("as-of on a weekend uses the Friday close", dayToIso(periodReturn(s, "1W", isoToDay("2026-11-29"))!.endDay) === "2026-11-27");
check("stale series (last bar > 7 days before as-of) → null", periodReturn({ days: days.slice(0, -10), values: vals.slice(0, -10) }, "1M", asOf) === null);
check("not enough history → null", periodReturn({ days: days.slice(-30), values: vals.slice(-30) }, "3M", asOf) === null);
// A gap: no bars for 20 days before the start date → start bar too far → null
const gapDays = days.filter((d) => d < isoToDay("2026-10-12") || d > isoToDay("2026-11-02"));
const gap: Series = { days: gapDays, values: gapDays.map((d) => vals[days.indexOf(d)]) };
check("start bar too far before the start date → null", periodReturn(gap, "1M", asOf) === null);
// Bad values are skipped
const holes: Series = { days, values: vals.map((v, i) => (i === vals.length - 1 ? NaN : v)) };
check("a NaN last bar falls back to the previous close", dayToIso(periodReturn(holes, "1D", asOf)!.endDay) === "2026-11-30");
check("periodBars 1W ≈ 5, 1M ≈ 21", periodBars(s, "1W", asOf) === 5 && Math.abs(periodBars(s, "1M", asOf) - 21) <= 1, [periodBars(s, "1W", asOf), periodBars(s, "1M", asOf)]);

// ── basket summary ──
const sum = summarize([
  { t: "A", ret: 0.10 }, { t: "B", ret: 0.05 }, { t: "C", ret: -0.02 }, { t: "D", ret: 0.20 }, { t: "E", ret: -0.08 },
  { t: "F", ret: 0.01 }, { t: "G", ret: 0.03 }, { t: "H", ret: -0.01 }, { t: "I", ret: 0.07 }, { t: "J", ret: 0.00 }, { t: "K", ret: NaN },
]);
check("priced excludes NaN", sum.priced === 10);
check("equal-weight return = mean", near(sum.equalRet, (0.10 + 0.05 - 0.02 + 0.20 - 0.08 + 0.01 + 0.03 - 0.01 + 0.07 + 0) / 10));
check("breadth = share up (0 is not up)", near(sum.breadth, 6 / 10));
check("spread = best − worst", near(sum.spread, 0.28));
check("top 5 best first", sum.top.map((m) => m.t).join() === "D,A,I,B,G");
check("worst 5 worst first", sum.worst.map((m) => m.t).join() === "E,C,H,J,F");
const zD = sum.z.get("D")!;
const rets = [0.10, 0.05, -0.02, 0.20, -0.08, 0.01, 0.03, -0.01, 0.07, 0];
const m = rets.reduce((a, b) => a + b) / 10, sd = Math.sqrt(rets.reduce((a, b) => a + (b - m) ** 2, 0) / 9);
check("z within basket", near(zD, (0.20 - m) / sd));
const small = summarize([{ t: "A", ret: 0.1 }, { t: "B", ret: 0.2 }, { t: "C", ret: -0.1 }, { t: "D", ret: 0 }]);
check("4 names: 2 best, 2 worst, no overlap", small.top.map((x) => x.t).join() === "B,A" && small.worst.map((x) => x.t).join() === "C,D");
const one = summarize([{ t: "A", ret: 0.1 }]);
check("1 name: listed as top, no worst, no z", one.top.length === 1 && one.worst.length === 0 && one.z.size === 0);

// ── move z ──
// Steady drift then a jump: the last 5-bar return is far above the usual.
const mz: number[] = [];
let p = 100;
for (let i = 0; i < 600; i++) { p *= 1 + 0.0005 + Math.sin(i * 1.3) * 0.004; mz.push(p); }
for (let i = 0; i < 5; i++) { p *= 1.02; mz.push(p); }
const mzDays = days.slice(-mz.length);
const z5 = moveZ({ days: mzDays, values: mz }, 5, mzDays[mzDays.length - 1]);
check("a sharp 5-bar run → large positive move z", z5 > 3, z5);
// Hand check: same thing computed directly
const e = mz.length - 1, latest = mz[e] / mz[e - 5] - 1;
const past: number[] = [];
for (let i = Math.max(5, e - 1260); i < e; i++) past.push(mz[i] / mz[i - 5] - 1);
const pm = past.reduce((a, b) => a + b) / past.length, psd = Math.sqrt(past.reduce((a, b) => a + (b - pm) ** 2, 0) / (past.length - 1));
check("move z = (latest − mean) / sd of past windows", near(z5, (latest - pm) / psd, 1e-9));
check("too little history → NaN", Number.isNaN(moveZ({ days: mzDays.slice(-20), values: mz.slice(-20) }, 5, mzDays[mzDays.length - 1])));

// ── percentile / z helpers ──
const hist = Array.from({ length: 100 }, (_, i) => i);
check("percentileOf", near(percentileOf(49, hist), 0.5) && Number.isNaN(percentileOf(1, [1, 2, 3])));
const zs = zScores([1, 2, 3, NaN, 4]);
check("zScores skips NaN", Number.isNaN(zs[3]) && near(zs[0] + zs[1] + zs[2] + zs[4], 0, 1e-12));

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
