// Setups Screener on weekly bars (docs/frequency-coverage-plan.md F3 low): completed weekly OHLC,
// forward 4 / 13 / 26 / 52 weeks, exclusion in weeks, no day-of-week features.
//   npx tsx --tsconfig tsconfig.json scripts/test-setups-weekly.ts
import { analyzeOneTicker, weeklySetupsOhlc } from "../client/src/lib/setupsScreenEngine";
import { barKey, isPeriodComplete } from "../shared/barMode";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`); };

const times: string[] = [], closes: number[] = [], highs: number[] = [], lows: number[] = [], opens: number[] = [], volumes: number[] = [];
let p = 40, s = 29; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
for (let d = new Date("2010-01-04T00:00:00Z"); times.length < 3500; d = new Date(d.getTime() + 864e5)) {
  if (d.getUTCDay() % 6 === 0) continue;
  const o = p; p *= Math.exp(0.015 * r());
  times.push(d.toISOString().slice(0, 10)); opens.push(o); closes.push(p); highs.push(Math.max(o, p) * 1.004); lows.push(Math.min(o, p) * 0.996); volumes.push(1e6 + 1e5 * r());
}
const ohlc = { times, closes, highs, lows, opens, volumes, hasVolume: true };
const w = weeklySetupsOhlc(ohlc);
const weeks = new Set(times.map((t) => barKey(t, "weekly"))).size - (isPeriodComplete(times[times.length - 1], "weekly") ? 0 : 1);
check("completed weekly OHLC bars", w.times.length === weeks && w.closes.every((c, i) => c === closes[times.indexOf(w.times[i])]), [w.times.length, weeks]);
const k = 30, idx = times.map((t, i) => (barKey(t, "weekly") === barKey(w.times[k], "weekly") ? i : -1)).filter((i) => i >= 0);
check("week = first open, max high, min low, summed volume", w.opens[k] === opens[idx[0]] && w.highs[k] === Math.max(...idx.map((i) => highs[i])) && w.lows[k] === Math.min(...idx.map((i) => lows[i])) && Math.abs(w.volumes[k] - idx.reduce((a, i) => a + volumes[i], 0)) < 1e-6);

const args = { ticker: "SYN", benchDates: [] as string[], benchClosesArr: [] as number[], enabled: new Set(["smaDist50", "smaDist200", "ret20", "ret63", "vol30", "rsi14", "dowSin", "moySin"]), algo: "knn" as any, algoParams: { n: 20, dtwWindow: 60, kernelH: 0, regimeK: 4 }, exclusion: 252, preFetched: ohlc as any };
const d = await analyzeOneTicker(args);
const wk = await analyzeOneTicker({ ...args, bars: "weekly" });
check("daily and weekly both run", d.status === "ok" && wk.status === "ok", [d.status, wk.status, wk.errorMsg]);
// Candidates = weekly bars with every feature defined, up to 50 weeks (252 days) before the last.
check("weekly candidates are weeks, the last 50 excluded", (wk.baseN ?? 0) > 300 && (wk.baseN ?? 0) <= w.times.length - 50 && (d.baseN ?? 0) > 4 * (wk.baseN ?? 0), [d.baseN, wk.baseN, w.times.length]);
check("weekly has 1M / 3M / 6M / 1Y stats", [wk.median1M, wk.median3M, wk.median6M, wk.median1Y].every((v) => Number.isFinite(v as number)), [wk.median1M, wk.median1Y]);
const short = await analyzeOneTicker({ ...args, bars: "weekly", preFetched: { ...ohlc, times: times.slice(-400), closes: closes.slice(-400), highs: highs.slice(-400), lows: lows.slice(-400), opens: opens.slice(-400), volumes: volumes.slice(-400) } as any });
check("under 104 weeks = skipped", short.status === "skipped", short.errorMsg);
console.log(fails ? `${fails} FAILED` : "all passed");
if (fails) process.exit(1);
