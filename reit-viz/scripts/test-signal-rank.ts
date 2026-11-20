// Golden tests for Live Signal Rank (lib/signalRank). Run: npx tsx scripts/test-signal-rank.ts
import { walkForward, validateSignalRank, srScore, SR_DEFAULTS, type SRCand, type SRTicker } from "../client/src/lib/signalRank";
import { computeTicker, srSignalIds } from "../client/src/lib/signalRankRun";
import { resampleBundle } from "../client/src/lib/universalSweep";

let failures = 0;
const check = (c: boolean, m: string) => { console.log(`${c ? "  ok  " : "  FAIL"} ${m}`); if (!c) failures++; };
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const g = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r());
const DATES: string[] = []; for (let t = Date.parse("2014-01-01T00:00:00Z"); DATES.length < 2600; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) DATES.push(d.toISOString().slice(0, 10)); }

/** A stock whose signal "A" (long) is followed by `mu` % spread over h bars; "B" is noise. */
function stock(seed: number, mu: number) {
  const r = rng(seed), n = DATES.length, h = SR_DEFAULTS.h;
  const A: number[] = [], B: number[] = [];
  for (let i = 30; i < n; i++) { if (r() < 1 / 12) A.push(i); if (r() < 1 / 12) B.push(i); }
  const drift = new Float64Array(n); for (const i of A) for (let k = 1; k <= h && i + k < n; k++) drift[i + k] += mu / 100 / h;
  const closes = new Float64Array(n); let p = 40;
  for (let i = 0; i < n; i++) { p *= Math.exp(drift[i] + 0.012 * g(r)); closes[i] = p; }
  const cands: SRCand[] = [
    { key: "A|p|long", label: "A", signalId: "A", dir: 1, idx: A },
    { key: "B|p|long", label: "B", signalId: "B", dir: 1, idx: B },
    { key: "B|p|short", label: "B short", signalId: "B", dir: -1, idx: B },
  ];
  return { closes, cands };
}
const cfg = { ...SR_DEFAULTS, minT: 0.5 };

console.log("1. no look-ahead: decisions before a cut don't change when the future is removed");
{
  const { closes, cands } = stock(7, 2);
  const full = walkForward("X", DATES, closes, cands, cfg);
  const cut = 1800;
  const part = walkForward("X", DATES.slice(0, cut), closes.slice(0, cut), cands.map((c) => ({ ...c, idx: c.idx.filter((i) => i < cut) })), cfg);
  const fm = new Map(full.months.map((x) => [x.ym, x]));
  let same = 0, diff = 0;
  for (const x of part.months.slice(0, -1)) { // the cut month's month-end differs
    const y = fm.get(x.ym)!;
    if ((x.pick?.key ?? "") === (y.pick?.key ?? "") && x.rec.n === y.rec.n && Math.abs((x.rec.mean ?? 0) - (y.rec.mean ?? 0)) < 1e-9 && (x.fwd == null || Math.abs(x.fwd - (y.fwd ?? NaN)) < 1e-9)) same++; else diff++;
  }
  check(diff === 0 && same > 50, `${same} month-end decisions identical, ${diff} differ`);
}

console.log("2. a stock-specific edge is found: the record ranks stocks by it");
{
  const rows: SRTicker[] = []; const mus: number[] = [];
  for (let s = 0; s < 30; s++) { const mu = -1 + (s % 10) * 0.35; mus.push(mu); const { closes, cands } = stock(100 + s, mu); rows.push(walkForward(`S${s}`, DATES, closes, cands, cfg)); }
  const v = validateSignalRank(rows, { by: "expected", minRec: 6, years: 5, h: cfg.h });
  check((v.ic.t ?? 0) > 2, `walk-forward record IC t ${v.ic.t?.toFixed(2)} (mean ${v.ic.mean?.toFixed(3)}) over ${v.months.length} months`);
  const strong = rows.filter((_, i) => mus[i] > 1.5).map((r) => r.now.rec.mean ?? 0), weak = rows.filter((_, i) => mus[i] < 0).map((r) => r.now.rec.mean ?? 0);
  const avg = (v: number[]) => v.reduce((a, x) => a + x, 0) / v.length;
  check(avg(strong) > avg(weak) + 0.5, `strong-edge stocks' record ${avg(strong).toFixed(2)}% > weak ${avg(weak).toFixed(2)}%`);
  check(rows.every((r) => r.now.rec.n === 0 || srScore(r.now.rec, r.now.pick, "expected", 6) == null || r.now.pick != null), "scores only for stocks with a live pick");
}

console.log("3. pure noise: no ranking power");
{
  const rows: SRTicker[] = [];
  for (let s = 0; s < 30; s++) { const { closes, cands } = stock(500 + s, 0); rows.push(walkForward(`N${s}`, DATES, closes, cands, cfg)); }
  const v = validateSignalRank(rows, { by: "expected", minRec: 6, years: 5, h: cfg.h });
  check(Math.abs(v.ic.t ?? 0) < 2.2, `record IC t ${v.ic.t?.toFixed(2)}, act-on-every-pick ${v.all.mean?.toFixed(2)}% (t ${v.all.t?.toFixed(2)})`);
  check(Math.abs(v.all.t ?? 0) < 2.2, "acting on every pick doesn't pay on noise");
}

console.log("weekly bars (frequency plan F3 #11)");
{
  // ~10 years of daily OHLCV → completed weekly bars (the panel's resample) → the rank.
  let s = 9; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
  const dates: string[] = [], closes: number[] = [], opens: number[] = [], highs: number[] = [], lows: number[] = [], volumes: number[] = [];
  let p = 50;
  for (let d = new Date("2015-01-05T00:00:00Z"); dates.length < 2600; d = new Date(d.getTime() + 864e5)) {
    if (d.getUTCDay() % 6 === 0) continue;
    const o = p; p *= Math.exp(0.02 * rnd());
    dates.push(d.toISOString().slice(0, 10)); opens.push(o); closes.push(p); highs.push(Math.max(o, p) * 1.005); lows.push(Math.min(o, p) * 0.995); volumes.push(1e6 * (1 + rnd()));
  }
  const daily = { subject: "WK", dates, closes, opens, highs, lows, volumes };
  const wk = resampleBundle(daily as any, "weekly");
  check(wk.barMode === "weekly" && wk.dates.length > 500 && wk.dates.length < 530, `weekly bundle: ${wk.dates.length} completed weeks`);
  const ids = srSignalIds(false);
  const r = computeTicker(wk, { ...SR_DEFAULTS, bars: "weekly" }, ids);
  check(r.asOf === wk.dates[wk.dates.length - 1] && r.months.every((m) => m.m >= 52 && m.m < wk.dates.length), `walk-forward on weekly bars from week 52 (${r.months.length} month-ends, ${r.cands} candidates)`);
  const picked = r.months.filter((m) => m.pick && m.fwd != null);
  check(picked.length > 0 && picked.every((m) => Math.abs(m.fwd! - m.pick!.dir * Math.log(wk.closes[m.m + 4] / wk.closes[m.m]) * 100) < 1e-9), `a 1-month horizon reads 4 weekly bars (${picked.length} picks)`);
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
