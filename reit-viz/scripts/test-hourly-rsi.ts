// Hourly pilot (docs/frequency-coverage-plan.md "Hourly"): adjusted 60-minute closes, the
// daily → hourly projection map, calendar horizons in hourly bars, the RSI Regime sweep on H and
// D/H, and the W/D current-RSI fix.
//   npx tsx --tsconfig tsconfig.json scripts/test-hourly-rsi.ts
import { adjustHourly, sessionDateOf } from "../client/src/lib/hourlyRsiData";
import { computeForwardProfile, FORWARD_HORIZONS } from "../client/src/lib/forwardReturns";
import { runRsiRegimeSweep, HOURLY_BARS_PER_DAY, rsiWarmup } from "../client/src/lib/rsiRegimeSweep";
import { weeklyDownsamplePrices } from "../client/src/lib/weeklyDownsample";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`); };

// ~400 sessions of 7 hourly bars (14:30 … 20:30 UTC = 9:30 … 15:30 New York in winter-ish).
let s = 7; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
const bars: { time: number; open: number; high: number; low: number; close: number; volume: number }[] = [];
const dDates: string[] = [], dCloses: number[] = [], dAdj: number[] = [];
let p = 50, day = Date.UTC(2024, 0, 2);
while (dDates.length < 400) {
  const wd = new Date(day).getUTCDay();
  if (wd !== 0 && wd !== 6) {
    for (let h = 0; h < 7; h++) { p *= Math.exp(0.004 * r()); bars.push({ time: day / 1000 + (14 * 3600 + 30 * 60) + h * 3600, open: p, high: p, low: p, close: p, volume: 1 }); }
    dDates.push(new Date(day).toISOString().slice(0, 10)); dCloses.push(p);
    // A 2% dividend after session 200: earlier adjusted closes scale down by 0.98.
    dAdj.push(dDates.length <= 200 ? p * 0.98 : p);
  }
  day += 864e5;
}
// Daily history starts 300 sessions earlier than the hourly bars (for the daily RSI's warm-up).
const preDates: string[] = [], preCloses: number[] = [];
let q = 40, d0 = Date.UTC(2022, 9, 3);
while (preDates.length < 300) { const wd = new Date(d0).getUTCDay(); if (wd !== 0 && wd !== 6) { q *= Math.exp(0.01 * r()); preDates.push(new Date(d0).toISOString().slice(0, 10)); preCloses.push(q); } d0 += 864e5; }
const daily = { dates: [...preDates, ...dDates], closes: [...preCloses, ...dCloses], adjCloses: [...preCloses.map((c) => c * 0.98), ...dAdj] };

check("session date of a 14:30 UTC bar is that New York day", sessionDateOf(Date.UTC(2024, 0, 2, 14, 30) / 1000) === "2024-01-02");
const h = adjustHourly(bars, daily)!;
check("every hourly bar kept and dated", h.closes.length === bars.length && h.dates[0] === dDates[0]);
check("hourly closes take the day's adjustment factor (×0.98 before the dividend)", Math.abs(h.closes[0] - bars[0].close * 0.98) < 1e-9 && Math.abs(h.closes[h.closes.length - 1] - bars[bars.length - 1].close) < 1e-9);
check("the last hourly close of a day = the day's adjusted close", h.dailyDates.every((d, i) => d < dDates[0] || Math.abs(h.closes[h.dayIndex[i]] - h.dailyCloses[i]) < 1e-9));
check("day → hourly map: each day visible from its last hourly bar, non-decreasing", h.dayIndex.every((v, i) => i === 0 || v >= h.dayIndex[i - 1]) && h.dayIndex[h.dayIndex.length - 1] === h.closes.length - 1 && h.dailyCloses.length === daily.dates.length);

// Calendar horizons in hourly bars.
const prof = computeForwardProfile(h.closes, 100, 0.02, "buy", null, null, null, HOURLY_BARS_PER_DAY) as any;
const wk = FORWARD_HORIZONS.find((x: any) => x.days === 5)!;
check("1W on hourly bars = 35 bars ahead", Math.abs(prof.returns[wk.label] - (h.closes[135] / h.closes[100] - 1)) < 1e-12, wk.label);
const dprof = computeForwardProfile(h.closes, 100, 0.02, "buy") as any;
check("daily default unchanged (1W = 5 bars)", Math.abs(dprof.returns[wk.label] - (h.closes[105] / h.closes[100] - 1)) < 1e-12);

const base = { signalMode: "transition", returnMode: "target", bandMin: 0, bandMax: 0, targetReturn: 0.02, barsPerDay: HOURLY_BARS_PER_DAY, freqForResample: "daily", weekly: null };
const H = await runRsiRegimeSweep({ ...base, prices: h.closes, computePrices: h.closes, weeklyExpanded: null, freqForCalc: "hourly" } as any);
const signalsH = H?.configs.reduce((a, c) => a + c.categories.reduce((b, k) => b + k.summary.count, 0), 0) ?? 0;
check("H sweep runs on hourly bars with signals", !!H && signalsH > 50 && H.currentRSI != null, signalsH);
const DH = await runRsiRegimeSweep({ ...base, prices: h.closes, computePrices: h.closes, weeklyExpanded: { prices: h.dailyCloses, weekIndex: h.dayIndex }, freqForCalc: "daily_on_hourly" } as any);
const signalsDH = DH?.configs.reduce((a, c) => a + c.categories.reduce((b, k) => b + k.summary.count, 0), 0) ?? 0;
check("D/H sweep: the daily RSI's transitions, fewer than H's", !!DH && signalsDH > 0 && signalsDH < signalsH && DH.currentRSI != null, [signalsDH, signalsH]);
check("D/H warm-up = period × 7 + 126 hourly bars", rsiWarmup(14, "daily_on_hourly", "daily") === 14 * 7 + 126);

// W/D current RSI (was computed on the { prices, weekIndex } object → null / NaN).
const dd = daily.dates, dc = daily.adjCloses;
const wkx = weeklyDownsamplePrices(dc, dd);
const WD = await runRsiRegimeSweep({ ...base, barsPerDay: 1, prices: dc, computePrices: dc, weeklyExpanded: wkx, freqForCalc: "weekly_on_daily" } as any);
check("W/D current RSI is a number again", !!WD && WD.currentRSI != null && Number.isFinite(WD.currentRSI), WD?.currentRSI);

console.log(fails ? `${fails} FAILED` : "all passed");
if (fails) process.exit(1);
