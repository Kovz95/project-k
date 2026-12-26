// Hourly on the oscillator optimizers (docs/frequency-coverage-plan.md "Hourly", round 2):
// the shared lib/hourlyBars data path, calendar horizons in hourly bars on Evaluate
// (buildSignalProfile "hourly"), and the Slow Stoch / ROC / EWO sweeps counting forward horizons
// in 7-bar sessions — with daily output unchanged when barsPerDay is absent.
//   npx tsx --tsconfig tsconfig.json scripts/test-hourly-optimizers.ts
import { adjustHourlyOhlc, hourlyLabelOf, rangeBounds, HOURLY_BARS_PER_DAY, isHourlyFrequency } from "../client/src/lib/hourlyBars";
import { buildSignalProfile, HORIZONS } from "../client/src/lib/signalUtils";
import { buildBacktestResult } from "../client/src/lib/backtestResult";
import { runStochOptimizer, STOCH_GRIDS } from "../client/src/lib/slowStochSweep";
import { runRocSweep, type RocSweepPayload } from "../client/src/lib/rocSweep";
import { runEwoDailyScan } from "../client/src/lib/workerPool";
import { downsampleWeekly } from "../client/src/lib/weeklyDownsample";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`); };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ── lib/hourlyBars: adjustment, labels, range ─────────────────────────────────────────────────
// 300 sessions × 7 bars (14:30 … 20:30 UTC in January = 9:30 … 15:30 New York).
let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
const bars: { time: number; open: number; high: number; low: number; close: number; volume: number }[] = [];
const dDates: string[] = [], dCloses: number[] = [], dAdj: number[] = [];
let p = 40, day = Date.UTC(2024, 0, 2);
while (dDates.length < 300) {
  const wd = new Date(day).getUTCDay();
  if (wd !== 0 && wd !== 6) {
    for (let h = 0; h < 7; h++) {
      const o = p; p *= Math.exp(0.006 * rnd() + 0.0004 * Math.sin(bars.length / 40));
      bars.push({ time: day / 1000 + 14 * 3600 + 30 * 60 + h * 3600, open: o, high: Math.max(o, p) * 1.002, low: Math.min(o, p) * 0.998, close: p, volume: 100 + h });
    }
    dDates.push(new Date(day).toISOString().slice(0, 10)); dCloses.push(p);
    dAdj.push(dDates.length <= 150 ? p * 0.97 : p); // a 3% dividend after session 150
  }
  day += 864e5;
}
const h = adjustHourlyOhlc(bars, { dates: dDates, closes: dCloses, adjCloses: dAdj })!;
check("every bar kept", h.closes.length === bars.length, `${h.closes.length}`);
check("labels are unique", new Set(h.labels).size === h.labels.length);
check("label = New York session date + time", h.labels[0] === "2024-01-02 09:30" && h.labels[6] === "2024-01-02 15:30", `${h.labels[0]} … ${h.labels[6]}`);
check("sessionDates = the label's date", h.sessionDates.every((d, i) => h.labels[i].startsWith(d)));
check("pre-dividend bars scale by 0.97 (O / H / L / C)", Math.abs(h.closes[0] / bars[0].close - 0.97) < 1e-12 && Math.abs(h.highs[3] / bars[3].high - 0.97) < 1e-12 && Math.abs(h.opens[5] / bars[5].open - 0.97) < 1e-12 && Math.abs(h.lows[2] / bars[2].low - 0.97) < 1e-12);
check("post-dividend bars unscaled", h.closes[h.closes.length - 1] === bars[bars.length - 1].close);
check("volumes carried", h.volumes[1] === 101);
const cut = adjustHourlyOhlc(bars, { dates: dDates, closes: dCloses, adjCloses: dAdj }, rangeBounds({ start: new Date(Date.UTC(2024, 1, 1)), end: "2024-02-29" }))!;
check("range cuts on session dates", cut.sessionDates[0] >= "2024-02-01" && cut.sessionDates[cut.sessionDates.length - 1] <= "2024-02-29" && cut.closes.length % 7 === 0, `${cut.sessionDates[0]} … ${cut.sessionDates[cut.sessionDates.length - 1]}`);
check("rangeBounds reads startDate / endDate too", same(rangeBounds({ startDate: "2023-05-01", endDate: "2024-01-31" }), { start: "2023-05-01", end: "2024-01-31" }));
// A session with no daily factor carries the last one; bars before any factor are dropped.
const holes = adjustHourlyOhlc(bars.slice(0, 21), { dates: [dDates[1], dDates[2]], closes: [1, 1], adjCloses: [0.5, 0.25] })!;
check("no factor yet → dropped; missing session → last factor", holes.closes.length === 14 && holes.closes[0] === bars[7].close * 0.5 && holes.closes[13] === bars[20].close * 0.25, `${holes.closes.length}`);
check("hourlyLabelOf across DST (July 13:30 UTC = 09:30 New York)", hourlyLabelOf(Date.UTC(2024, 6, 1, 13, 30) / 1000) === "2024-07-01 09:30");
check("isHourlyFrequency", isHourlyFrequency("hourly") && !isHourlyFrequency("daily_on_hourly") && !isHourlyFrequency("daily"));

// ── Evaluate: calendar horizons in hourly bars ──────────────────────────────────────────────
const px = h.closes;
const idx = 700;
const prof = buildSignalProfile(px, idx, 0.05, "buy", null, 0, null, "hourly");
for (const { label, days } of HORIZONS.slice(0, 4)) {
  const want = (px[idx + days * HOURLY_BARS_PER_DAY] / px[idx] - 1) * 100;
  check(`Evaluate ${label} = ${days * HOURLY_BARS_PER_DAY} hourly bars ahead`, Math.abs((prof.returns[label] ?? NaN) - want) < 1e-9);
}
const daily = buildSignalProfile(px, idx, 0.05, "buy", null, 0, null, null);
check("Evaluate daily unchanged (1W = 5 bars)", Math.abs((daily.returns["1W"] ?? NaN) - (px[idx + 5] / px[idx] - 1) * 100) < 1e-9);
const bt = buildBacktestResult(px, h.labels, [300, 700, 1100], "long", 0.05, 0, undefined, "3M", "hourly");
check("backtest rows on hourly bars keep every horizon row", bt.rows.length === HORIZONS.length && bt.signals[0].date === h.labels[300], `${bt.rows.length} rows · ${bt.signals[0]?.date}`);

// ── Sweeps: barsPerDay reaches the forward profiles; absent = daily, unchanged ──────────────
const highs = h.highs, lows = h.lows;
const stochOpts = { kind: "kd_cross" as const, grid: STOCH_GRIDS.standard, targetReturn: 0.03, returnMode: "target" as const, bandMin: 0, bandMax: 0, minHold: 1 };
const sD = await runStochOptimizer("T", "T", px, highs, lows, stochOpts as any);
const sD1 = await runStochOptimizer("T", "T", px, highs, lows, { ...stochOpts, barsPerDay: 1 } as any);
const sH = await runStochOptimizer("T", "T", px, highs, lows, { ...stochOpts, barsPerDay: HOURLY_BARS_PER_DAY } as any);
check("Slow Stoch: barsPerDay 1 = absent (daily unchanged)", same(sD, sD1) && !!sD?.configs.length, `${sD?.configs.length} configs`);
check("Slow Stoch: hourly horizons change the scores", !same(sD?.configs.map((c: any) => c.bestScore), sH?.configs.map((c: any) => c.bestScore)));

const ds = downsampleWeekly({ dates: h.labels, closes: px, adjCloses: px, volumes: undefined }, "daily");
check("daily downsample passes hourly bars through", ds.closes.length === px.length && ds.dates[5] === h.labels[5]);
const rocBase: RocSweepPayload = {
  workingCloses: px, workingDates: h.labels, rawCloses: px, downsampled: ds, weeklyData: null, benchmarkSeries: null,
  effectiveFreq: "daily", frequency: "hourly", barMultiplier: 1, signalType: "zero_cross",
  returnMode: "target", bandMin: 0, bandMax: 0, targetReturn: 0.03, minHold: 1,
};
const rD = await runRocSweep(rocBase);
const rD1 = await runRocSweep({ ...rocBase, barsPerDay: 1 });
const rH = await runRocSweep({ ...rocBase, barsPerDay: HOURLY_BARS_PER_DAY });
check("ROC: barsPerDay 1 = absent (daily unchanged)", same(rD, rD1) && !!rD?.configs.length, `${rD?.configs.length} configs`);
check("ROC: hourly horizons change the scores", !same(rD?.configs.map((c: any) => c.bestScore), rH?.configs.map((c: any) => c.bestScore)));
check("ROC: signal dates carry the hourly label", JSON.stringify(rH).includes(":30\""));

const ewoBase = { type: "run", ticker: "T", closes: px, highs, lows, params: { ewoFast: [5, 8], ewoSlow: [34, 55], ewoThresholdPct: [0, 0.5], targetReturn: 0.03, returnMode: "target", bandMin: 0, bandMax: 0, minHold: 1 } };
const eD = await runEwoDailyScan(ewoBase as any, () => false);
const eD1 = await runEwoDailyScan({ ...ewoBase, params: { ...ewoBase.params, barsPerDay: 1 } } as any, () => false);
const eH = await runEwoDailyScan({ ...ewoBase, params: { ...ewoBase.params, barsPerDay: HOURLY_BARS_PER_DAY } } as any, () => false);
check("EWO: barsPerDay 1 = absent (daily unchanged)", same(eD, eD1) && !!eD?.configs?.length, `${eD?.configs?.length} configs`);
check("EWO: hourly horizons change the scores", !same(eD?.configs?.map((c: any) => c.bestScore), eH?.configs?.map((c: any) => c.bestScore)));

console.log(fails ? `${fails} FAILED` : "all passed");
process.exit(fails ? 1 : 0);
