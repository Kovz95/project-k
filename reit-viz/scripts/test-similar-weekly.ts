// Charts Similar Setups panel on the chart's weekly / monthly bars (frequency plan, optional):
// completed periods, day windows in bars, forward 1M..1Y in bars; daily unchanged.
//   npx tsx --tsconfig tsconfig.json scripts/test-similar-weekly.ts
import { computeSimilarSetups } from "../client/src/components/ChartsSimilarSetupsPanel";
import { barKey, isPeriodComplete } from "../shared/barMode";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`); };

const ohlc: { time: string; close: number }[] = [];
let p = 30, s = 41; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
for (let d = new Date("2008-01-02T00:00:00Z"); ohlc.length < 4500; d = new Date(d.getTime() + 864e5)) {
  if (d.getUTCDay() % 6 === 0) continue;
  p *= Math.exp(0.014 * r()); ohlc.push({ time: d.toISOString().slice(0, 10), close: p });
}
const enabledSignals = new Set(["smaDist50", "smaDist200", "ret20", "ret63", "vol30", "rsi14"] as const) as Set<any>;
const base = { ticker: "SYN", ohlc, topN: 20, excludeLast: 252, enabledSignals };
const d = computeSimilarSetups({ ...base, simBars: "daily" })!;
const w = computeSimilarSetups({ ...base, simBars: "weekly" })!;
const m = computeSimilarSetups({ ...base, simBars: "monthly" })!;
check("daily, weekly and monthly all match", !!d && !!w && !!m && d.matches.length === 20 && w.matches.length === 20 && m.matches.length === 20);
const weekEnds = new Set<string>();
{ let key = Number.NaN, last = ""; for (const b of ohlc) { const k = barKey(b.time, "weekly"); if (k !== key && last) weekEnds.add(last); key = k; last = b.time; } if (isPeriodComplete(last, "weekly")) weekEnds.add(last); }
check("weekly matches are completed week-ends", w.matches.every((x) => weekEnds.has(x.date)), w.matches.slice(0, 2).map((x) => x.date));
check("candidate pools shrink with the bar size (daily > weekly > monthly)", d.total > 4 * w.total && w.total > 3 * m.total, [d.total, w.total, m.total]);
// Weekly 1M forward = 4 weekly bars on: recompute for the top match.
const wkBars = ohlc.filter((b) => weekEnds.has(b.time));
const top = w.matches[0];
const i = wkBars.findIndex((b) => b.time === top.date);
if (i >= 0 && i + 4 < wkBars.length) check("weekly 1M forward = 4 weeks on", Math.abs(top.fwd1M - (wkBars[i + 4].close / wkBars[i].close - 1) * 100) < 1e-9, top.fwd1M);
check("exclusion 252 days → 50 weeks: no weekly match in the last 50 weeks", w.matches.every((x) => wkBars.findIndex((b) => b.time === x.date) <= wkBars.length - 1 - 50));
check("too little monthly history = no result", computeSimilarSetups({ ...base, ohlc: ohlc.slice(-700), simBars: "monthly" }) === null);
console.log(fails ? `${fails} FAILED` : "all passed");
if (fails) process.exit(1);
