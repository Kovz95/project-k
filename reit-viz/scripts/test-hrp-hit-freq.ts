// Frequency plan "Left from F1" leftovers: HRP vols on the matrix's own bars (Correlation › matrix
// clusters) and the Performance › Monthly "Hit" wording on each bar size.
//   npx tsx --tsconfig tsconfig.json scripts/test-hrp-hit-freq.ts
import { closeVolOnBars } from "../client/src/lib/hrp";
import { monthlyHitWording } from "../client/src/lib/metricView";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`); };

// Weekdays from 2021-01-04 to Thu 2026-11-19 (the current week is still forming on a Thursday).
const days: string[] = [];
for (let t = Date.UTC(2021, 0, 4); t <= Date.UTC(2026, 10, 19); t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) days.push(d.toISOString().slice(0, 10)); }
// Price: seeded random daily log returns (σ ≈ 1.2%), so weekly / monthly returns genuinely vary.
let seed = 42, p = 100;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
const pts = days.map((time) => { p *= Math.exp(0.04 * rnd()); return { time, value: p }; });

const vd = closeVolOnBars(pts, "daily")!;
const vw = closeVolOnBars(pts, "weekly")!;
const vm = closeVolOnBars(pts, "monthly")!;
check("daily vol: unchanged default path (no bar arg = daily)", closeVolOnBars(pts) === vd && vd > 0, vd.toFixed(5));
{
  // The pre-change inline daily vol (Correlation.tsx HrpPanel): σ of the last 253 daily log returns.
  const vals = pts.map((q) => q.value);
  const r: number[] = [];
  for (let j = Math.max(1, vals.length - 253); j < vals.length; j++) r.push(Math.log(vals[j] / vals[j - 1]));
  const m = r.reduce((a, b) => a + b, 0) / Math.max(1, r.length);
  const old = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, r.length - 1));
  check("daily vol bit-identical to the old inline HRP vol", vd === old, [vd, old]);
}
check("weekly and monthly vols are measured on their own bars (all differ)", vw > 0 && vm > 0 && vw !== vd && vm !== vw, [vd, vw, vm].map((v) => v.toFixed(5)));

// Weekly: the last 52 COMPLETED weeks' close-to-close log returns, by hand.
const wkEnd = new Map<string, number>();
for (const q of pts) { const t = Date.UTC(+q.time.slice(0, 4), +q.time.slice(5, 7) - 1, +q.time.slice(8, 10)); const dow = new Date(t).getUTCDay(); const fri = new Date(t + (5 - dow) * 864e5).toISOString().slice(0, 10); wkEnd.set(fri, q.value); }
const weeks = [...wkEnd.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
const done = weeks.filter(([fri]) => fri <= "2026-11-13"); // the week of Thu 2026-11-19 is still forming
const closes = done.map(([, v]) => v).slice(-53);
const rets = closes.slice(1).map((v, i) => Math.log(v / closes[i]));
const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1));
check("weekly vol = σ of the last 52 completed weeks (forming week dropped)", Math.abs(vw - sd) < 1e-12, [vw, sd]);
check("a forming last week is dropped: adding Fri 2026-11-20 changes nothing until it closes the week", (() => {
  const withFri = [...pts, { time: "2026-11-20", value: pts[pts.length - 1].value * 1.3 }];
  const v2 = closeVolOnBars(withFri, "weekly")!;
  return v2 !== vw; // the week of 11-20 is now complete → it enters the window
})());
check("too little history → null", closeVolOnBars(pts.slice(0, 3), "monthly") === null && closeVolOnBars([], "weekly") === null);

// Monthly "Hit" wording.
const price = (bar?: string) => monthlyHitWording({ bar, isPrice: true }, "%");
check("daily: \"Hit\", any daily close, vs the prior month-end close", price("daily").word === "Hit" && /ANY daily close/.test(price("daily").title) && /prior month-end close/.test(price("daily").title));
check("absent bar = daily wording", price(undefined).title === price("daily").title);
check("weekly: \"Hit\" on weekly closes", price("weekly").word === "Hit" && /weekly close/.test(price("weekly").title));
check("monthly: \"Closed\" — no intra-month path", price("monthly").word === "Closed" && /no intra-month path/.test(price("monthly").title) && /CLOSED/.test(price("monthly").title));
const met = monthlyHitWording({ bar: "monthly", isPrice: false, metric: "P/FFO FY1" }, "x");
check("metric wording names the metric and unit", /P\/FFO FY1/.test(met.title) && /\(in x\)/.test(met.title) && /P\/FFO FY1 \(x\)/.test(met.inputTitle));

console.log(fails ? `${fails} FAILED` : "all passed");
process.exit(fails ? 1 : 0);
