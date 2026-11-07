// Scanner replay. Run from reit-viz/:
// npx tsx --tsconfig tsconfig.json scripts/test-scanner-replay.ts
import { replayDate, replayDates, summarizeReplay, tailP, REPLAY_WARMUP, type ReplayDay } from "../client/src/lib/scannerReplay";
import { analyzeTicker } from "../client/src/lib/scannerSingle";
import { SCANNER_PAIR_ALERT, tradeHitOf } from "../client/src/lib/scannerPairRow";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`);
};
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
const day = (i: number) => new Date(Date.UTC(2005, 0, 1) + i * 86400000).toISOString().slice(0, 10);
const walk = (seed: number, n = 1300) => {
  const r = rng(seed);
  let v = 100;
  return Array.from({ length: n }, (_, i) => { v *= Math.exp(0.012 * gauss(r)); return { time: day(i), value: v }; });
};

// Dates: past warmup, spaced, with 20 bars after.
const w = walk(1);
const ds = replayDates([w], 21);
const pos = (d: string) => w.findIndex((p) => p.time === d);
check("first date after warmup", ds[0] === w[REPLAY_WARMUP].time);
check("dates leave 20 bars", pos(ds[ds.length - 1]) + 20 < w.length);
check("spaced past the horizon", ds.length > 1 && pos(ds[1]) - pos(ds[0]) === 21);

// No look-ahead: bars after the date reach only the forward move.
const names = ["A", "B", "C", "D", "E", "F"];
const series = names.map((_, i) => walk(i + 10));
const date = ds[3];
const at = pos(date);
const base = replayDate("singles", names, series, date).rows;
const later = series.map((p) => p.map((x, i) => (i > at + 20 ? { ...x, value: x.value * (1 + (i % 7) / 3) } : x)));
check("bars past the horizon change nothing", base.join() === replayDate("singles", names, later, date).rows.join());
const bumped = series.map((p) => p.map((x, i) => (i > at ? { ...x, value: x.value * 2 } : x)));
const b2 = replayDate("singles", names, bumped, date).rows;
let sameSignal = base.length === b2.length && base.length > 0;
for (let i = 0; i < base.length; i += 5) for (const k of [0, 2, 3, 4]) if (!Object.is(base[i + k], b2[i + k])) sameSignal = false;
check("the signal side never sees past the date", sameSignal);

// Same answer as the page's analysis on that date.
const best = analyzeTicker(series[0].slice(0, at + 1), "A")!.bestNow!;
check("row matches analyzeTicker", Math.abs(base[2] - tradeHitOf(best.bucket)!) < 1e-3 && base[3] === best.bucket.n, `${base[2]} ${tradeHitOf(best.bucket)}`);

// Pairs: same no-look-ahead rule, ratio move from the legs.
const pairDay = replayDate("pairs", names, series, date).rows;
const pairLater = replayDate("pairs", names, later, date).rows;
check("pairs ignore bars past the horizon", pairDay.join() === pairLater.join());

// Summary by hand: singles against the group, direction applied.
const flat = [0, 0, NaN, 0, 0];
const hand: ReplayDay[] = [
  { date: "d1", rows: Float32Array.from([1, 10, 80, 200, 5, -1, -10, 80, 200, 5, ...flat, ...flat, ...flat]) },
  { date: "d2", rows: Float32Array.from([1, 5, 80, 200, 5, 1, 0, 40, 200, 5, 0, 5, NaN, 0, 0, ...flat, ...flat]) },
];
const hs = summarizeReplay(hand, "singles", SCANNER_PAIR_ALERT);
// d1: group 0, returns 10 and 10. d2: group 2, return 3 (the 40% row misses the rule).
check("rule mean by date", Math.abs(hs.rule.mean - 6.5) < 1e-6 && hs.rule.trades === 3 && hs.rule.dates === 2, hs.rule.mean);
check("all rows include the rule's misses", hs.all.trades === 4);
check("too few dates can't pass", hs.verdict === "few");
const two = { date: "d", rows: Float32Array.from([1, 1, 90, 200, 9, 1, 2, 76, 200, 3]) };
check("top keeps the strongest", summarizeReplay([two], "pairs", { ...SCANNER_PAIR_ALERT, top: 1 }).rule.mean === 1);
const none = summarizeReplay([two], "pairs", { ...SCANNER_PAIR_ALERT, top: 0 });
check("a rule that keeps nothing reads empty", none.rule.dates === 0 && none.rule.mean === 0 && none.verdict === "few");
check("tail p",Math.abs(tailP(1.96, 1000) - 0.025) < 0.001 && Math.abs(tailP(0, 50) - 0.5) < 1e-9 && tailP(-3, 100) > 0.99);

// Verdicts on planted rows, 60 dates of 40 trades.
const fake = (r: () => number, edge: number): ReplayDay[] => Array.from({ length: 60 }, (_, d) => {
  const rows: number[] = [];
  for (let i = 0; i < 40; i++) { const dir = r() < 0.5 ? 1 : -1; rows.push(dir, dir * edge + 6 * gauss(r), 80, 200, 5); }
  return { date: `d${d}`, rows: Float32Array.from(rows) };
});
const r = rng(99);
let alarms = 0, tried = 0, caught = 0;
for (let i = 0; i < 2000; i++) if (summarizeReplay(fake(r, 0), "pairs", SCANNER_PAIR_ALERT).verdict === "pass") alarms++;
check("no-edge passes stay at or under 5%", alarms / 2000 <= 0.055, `${(alarms / 20).toFixed(1)}%`);
for (let i = 0; i < 2000; i++) if (summarizeReplay(fake(r, 0), "pairs", SCANNER_PAIR_ALERT, 10).verdict === "pass") tried++;
check("ten tries tighten the bar", tried / 2000 <= 0.01, `${(tried / 20).toFixed(1)}%`);
for (let i = 0; i < 200; i++) if (summarizeReplay(fake(r, 0.6), "pairs", SCANNER_PAIR_ALERT).verdict === "pass") caught++;
check("a real edge passes", caught / 200 > 0.8, `${(caught / 2).toFixed(0)}%`);
const swing = fake(r, 0.8).map((d, i) => (i < 30 ? d : { ...d, rows: d.rows.map((v, k) => (k % 5 === 1 ? -v : v)) }));
check("an edge in one half only fails", summarizeReplay(swing, "pairs", SCANNER_PAIR_ALERT).verdict !== "pass");

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
