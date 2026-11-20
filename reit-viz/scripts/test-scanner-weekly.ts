// Scanner singles on weekly bars (docs/frequency-coverage-plan.md F3 low): completed weeks,
// z 12 / MA 40 / RSI 14 on weekly bars, forward 1 / 2 / 4 / 12 weeks in the 5d..60d slots.
//   npx tsx --tsconfig tsconfig.json scripts/test-scanner-weekly.ts
import { analyzeTicker, weeklyScannerInput, computeBuckets, scannerHorizonLabel } from "../client/src/lib/scannerSingle";
import { barKey, isPeriodComplete } from "../shared/barMode";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`); };

const pts: { time: string; value: number }[] = [];
let v = 50, s = 17; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
for (let d = new Date("2012-01-02T00:00:00Z"); pts.length < 3200; d = new Date(d.getTime() + 864e5)) {
  if (d.getUTCDay() % 6 === 0) continue;
  v *= Math.exp(0.015 * r()); pts.push({ time: d.toISOString().slice(0, 10), value: v });
}
const w = weeklyScannerInput(pts).prices;
const weeks = new Set(pts.map((p) => barKey(p.time, "weekly"))).size - (isPeriodComplete(pts[pts.length - 1].time, "weekly") ? 0 : 1);
check("weekly input: one point per completed week, its last day", w.length === weeks && w.every((p, i) => i === w.length - 1 || barKey(w[i + 1].time, "weekly") !== barKey(p.time, "weekly")), [w.length, weeks]);

const a = analyzeTicker(pts, "SYN", undefined, "weekly")!;
check("weekly analysis runs on weekly bars", !!a && a.n === w.length && a.lastDate === w[w.length - 1].time, a?.n);
// The 20d slot holds 4-week returns: recompute one bucket's average directly.
const b = a.buckets.rsi14.find((x) => x.n >= 20 && x.avg_20d != null)!;
const vals = w.map((p) => p.value);
const series = a.series.rsi14.values;
let sum = 0, cnt = 0;
for (let i = 0; i < vals.length; i++) { const x = series[i]; if (x == null || !(x >= b.low && x < b.high) || i + 4 >= vals.length) continue; sum += (vals[i + 4] - vals[i]) / vals[i] * 100; cnt++; }
check("the 20d slot = forward 4 weeks on weekly bars", Math.abs(sum / cnt - (b.avg_20d as number)) < 1e-9, [sum / cnt, b.avg_20d]);
const d = analyzeTicker(pts, "SYN")!;
check("daily analysis unchanged (daily bars)", d.n === pts.length);
check("weekly half-life is reported in trading days", a.halfLifeDays == null || a.halfLifeDays >= 5, a.halfLifeDays);
check("horizon labels", scannerHorizonLabel(20, "weekly") === "4w" && scannerHorizonLabel(60, "weekly") === "12w" && scannerHorizonLabel(20) === "20d");
const short = analyzeTicker(pts.slice(-400), "SYN", undefined, "weekly");
check("under 120 weeks of history = no analysis", short === null);
void computeBuckets;
console.log(fails ? `${fails} FAILED` : "all passed");
if (fails) process.exit(1);
