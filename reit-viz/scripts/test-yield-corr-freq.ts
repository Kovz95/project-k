// Yield Corr on weekly / monthly returns (docs/frequency-coverage-plan.md F3 #1).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-yield-corr-freq.ts
import { buildDashboard } from "../server/yieldCorr";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
};

// 12 years of weekdays. The 10Y moves daily; the REIT reacts to half of each yield move the SAME
// day and half the NEXT day (non-synchronous closes), plus noise. Daily correlation sees only the
// same-day half; week-end to week-end returns catch both halves, so weekly |r| should be higher.
let seed = 3;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5;
const rows: any[] = [];
let y10 = 3, px = 100, prevDy = 0;
for (const d = new Date("2014-01-06T00:00:00Z"); rows.length < 252 * 12; d.setUTCDate(d.getUTCDate() + 1)) {
  if (!(d.getUTCDay() % 6)) continue;
  const dy = rnd() * 0.12; // % points
  y10 += dy;
  const ret = -4 * (0.5 * dy + 0.5 * prevDy) + rnd() * 1.6; // % return
  prevDy = dy;
  px *= 1 + ret / 100;
  rows.push({ date: d.toISOString().slice(0, 10), yield2y: y10 - 1, yield5y: y10 - 0.4, yield10y: y10, realYield10y: y10 - 2, breakeven10y: 2, REIT: px });
}
const ds: any = { tickers: ["REIT"], timeSeries: rows, startDate: rows[0].date, endDate: rows[rows.length - 1].date, dataPoints: rows.length, lastUpdated: "test" };

const D = buildDashboard(ds, "REIT", 252, "daily")!;
const W = buildDashboard(ds, "REIT", 252, "weekly")!;
const M = buildDashboard(ds, "REIT", 252, "monthly")!;
check("daily unchanged shape (window 252 bars)", D.metadata.window === 252 && (D.metadata as any).windowBars === 252 && (D.metadata as any).bars === rows.length, D.metadata);
check("weekly: 252 days = 50 weekly bars, ~1 bar a week", (W.metadata as any).windowBars === 50 && Math.abs((W.metadata as any).bars - rows.length / 5) < 5, W.metadata);
check("monthly: 252 days = 12 monthly bars, ~1 bar a month", (M.metadata as any).windowBars === 12 && (M.metadata as any).bars === new Set(rows.map((r) => r.date.slice(0, 7))).size, M.metadata);
const rD = D.correlationMatrix.reit_vs_10y!, rW = W.correlationMatrix.reit_vs_10y!;
check("weekly returns catch the next-day half of the rate move (|r| weekly > daily)", Math.abs(rW) > Math.abs(rD) + 0.05 && rW < 0, { daily: +rD.toFixed(3), weekly: +rW.toFixed(3) });
const lastW = W.rollingCorrelations.filter((r: any) => r.reit_vs_10y != null).length, lastM = M.rollingCorrelations.filter((r: any) => r.reit_vs_10y != null).length;
check("rolling correlations fill on weekly and monthly bars", lastW > 400 && lastM > 100, { weekly: lastW, monthly: lastM });
const regW = W.regimeCorrelations.timeSeries.filter((r: any) => r.regime != null).length;
check("regime timeline runs on weekly bars (126 days = 25 weeks)", regW > 500, regW);
const betaW = W.rollingBeta.filter((r: any) => r.beta_10y != null).map((r: any) => r.beta_10y);
check("weekly rolling beta ≈ the true −4%/pp (−0.04 per bp)", betaW.length > 0 && Math.abs(betaW.reduce((s: number, v: number) => s + v, 0) / betaW.length + 0.04) < 0.012, betaW.length ? +(betaW.reduce((s: number, v: number) => s + v, 0) / betaW.length).toFixed(4) : null);

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
