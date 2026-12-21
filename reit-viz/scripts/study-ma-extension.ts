// MA extension & HARSI-flip relative-performance study (docs/ma-extension-study-plan.md).
// Uses the app's own engines: lib/maEngine (12 MA types) and lib/harsi (app defaults).
//
// Run: npx tsx scripts/study-ma-extension.ts <prices.json> <out.json> [D|W]
//   D = daily bars, sampled EVERY trading day; horizons 5 / 21 / 63 days.
//   W = completed ISO-week bars (lib/completedWeeks conventions: close = last
//       close, high = max, low = min), sampled every week; horizons 1 / 4 / 13
//       weeks; MAs and HARSI computed on the weekly candles.
// prices.json = { TICKER: { meta:{subindustry…}, dates[], o[], h[], l[], c[], a[] } }
// (Yahoo OHLC + adjusted close, as served by /api/yahoo-prices/:t).
import fs from "fs";
import { MA_TYPES, type MaType } from "../client/src/lib/maEngine";
import { computeMaByType, harsiCompute } from "../client/src/lib/engine/charts";
import { isoWeekOf, weeklyBarsFromDaily, projectCompletedWeeks } from "../client/src/lib/completedWeeks";
import { engineOnNode } from "../server/engine";

// Indicators are the alert engine's (client/src/lib/engine/charts): they compute only where it is on.
await engineOnNode();

const [, , PRICES = "prices.json", OUT = "study-out.json", FREQ_ARG = "D"] = process.argv;
// D = daily bars + daily MAs; W = weekly bars + weekly MAs;
// DW = daily bars (sampled every day, daily horizons, daily HARSI) against a WEEKLY MA —
//      the last COMPLETED week's MA, projected onto each day (lib/completedWeeks, no look-ahead).
const FREQ: "D" | "W" | "DW" = (["D", "W", "DW"] as const).find((f) => f === FREQ_ARG.toUpperCase()) ?? "D";
const raw: Record<string, any> = JSON.parse(fs.readFileSync(PRICES, "utf8"));

// Per-frequency settings. Weekly lengths/horizons are the daily ones ÷ 5 where
// that is meaningful (40-week ≈ 200-day MA, 13 weeks ≈ 63 days).
const CFG = FREQ === "D"
  ? { HS: [5, 21, 63], LENS: [10, 20, 50, 100, 200], S2_HS: [5, 10, 21], S2_LENS: [20, 50, 200], BASE_LEN: 50, FRESH: 5, OLD: 40, PAIR_WIN: 5, MIN_HIST: 0, unit: "d" }
  : FREQ === "DW"
  ? { HS: [5, 21, 63], LENS: [10, 20, 30, 40, 50], S2_HS: [5, 10, 21], S2_LENS: [10, 20, 40], BASE_LEN: 10, FRESH: 5, OLD: 40, PAIR_WIN: 5, MIN_HIST: 0, unit: "d" }
  : { HS: [1, 4, 13], LENS: [10, 20, 30, 40, 50], S2_HS: [1, 2, 4], S2_LENS: [10, 20, 40], BASE_LEN: 10, FRESH: 1, OLD: 8, PAIR_WIN: 1, MIN_HIST: 0, unit: "w" };

// Weekly: collapse each ticker's daily bars into ISO weeks; drop the running (unfinished) week.
if (FREQ === "W") {
  let lastDate = "";
  for (const t of Object.values(raw)) { const d = t.dates[t.dates.length - 1]; if (d > lastDate) lastDate = d; }
  const lastDay = new Date(lastDate + "T00:00:00Z").getUTCDay(); // 5 = Friday
  const runningWeek = lastDay >= 1 && lastDay <= 4 ? isoWeekOf(lastDate) : ""; // Mon–Thu: week not finished
  for (const t of Object.values(raw)) {
    const W = { dates: [] as string[], o: [] as number[], h: [] as number[], l: [] as number[], c: [] as number[], a: [] as number[], keys: [] as string[] };
    for (let k = 0; k < t.dates.length; k++) {
      const c = t.c[k], a = t.a[k];
      if (!(c > 0) || !(a > 0)) continue;
      const key = isoWeekOf(t.dates[k]);
      if (key === runningWeek) continue;
      const j = W.keys.length - 1;
      if (j < 0 || W.keys[j] !== key) {
        W.keys.push(key); W.dates.push(key); W.o.push(t.o[k]); W.h.push(t.h[k]); W.l.push(t.l[k]); W.c.push(c); W.a.push(a);
      } else {
        // adjusted high/low use each day's own factor, so keep them in adjusted terms
        const fNow = a / c, fW = W.a[j] / W.c[j];
        const hiAdj = Math.max(W.h[j] * fW, t.h[k] * fNow), loAdj = Math.min(W.l[j] * fW, t.l[k] * fNow);
        W.c[j] = c; W.a[j] = a;
        W.h[j] = hiAdj / fNow; W.l[j] = loAdj / fNow; // stored unadjusted against the new close
      }
    }
    t.dates = W.dates; t.o = W.o; t.h = W.h; t.l = W.l; t.c = W.c; t.a = W.a;
  }
}

// ── Axis + dividend-adjusted OHLC per ticker ──
const axisSet = new Set<string>();
for (const t of Object.values(raw)) for (const d of t.dates) axisSet.add(d);
const axis = [...axisSet].sort();
const N = axis.length;
const idxOf = new Map(axis.map((d, i) => [d, i]));

interface Tk { ticker: string; group: string; close: (number | null)[]; high: (number | null)[]; low: (number | null)[] }
const tks: Tk[] = [];
for (const [ticker, t] of Object.entries(raw)) {
  const close = new Array<number | null>(N).fill(null), high = new Array<number | null>(N).fill(null), low = new Array<number | null>(N).fill(null);
  for (let k = 0; k < t.dates.length; k++) {
    const c = t.c[k], a = t.a[k];
    if (!(c > 0) || !(a > 0)) continue;
    const f = a / c, i = idxOf.get(t.dates[k])!;
    close[i] = a;
    high[i] = t.h[k] > 0 ? t.h[k] * f : a;
    low[i] = t.l[k] > 0 ? t.l[k] * f : a;
  }
  tks.push({ ticker, group: t.meta?.subindustry || "?", close, high, low });
}
const T = tks.length;
console.log(`${T} names · ${N} days ${axis[0]} → ${axis[N - 1]}`);

/** Run a per-series function on a ticker's present bars and map back to the axis. */
function onPresent(tk: Tk, fn: (c: number[], h: number[], l: number[]) => (number | null)[]): (number | null)[] {
  const idx: number[] = [];
  for (let i = 0; i < N; i++) if (tk.close[i] != null) idx.push(i);
  const c = idx.map((i) => tk.close[i] as number), h = idx.map((i) => tk.high[i] as number), l = idx.map((i) => tk.low[i] as number);
  const r = fn(c, h, l);
  const out = new Array<number | null>(N).fill(null);
  idx.forEach((i, k) => { const v = r[k]; out[i] = v == null || !Number.isFinite(v) ? null : v; });
  return out;
}

/** The MA a bar is compared with: same-timeframe MA (D, W), or for DW the MA of
 *  the weekly bars built from the dailies, each day seeing the last completed week. */
function maSeries(tk: Tk, type: MaType, len: number): (number | null)[] {
  if (FREQ !== "DW") return onPresent(tk, (c, h, l) => computeMaByType(c, len, type, { highs: h, lows: l }));
  const idx: number[] = [];
  for (let i = 0; i < N; i++) if (tk.close[i] != null) idx.push(i);
  const c = idx.map((i) => tk.close[i] as number), h = idx.map((i) => tk.high[i] as number), l = idx.map((i) => tk.low[i] as number);
  const wk = weeklyBarsFromDaily(idx.map((i) => axis[i]), c, h, l);
  const proj = projectCompletedWeeks(computeMaByType(wk.closes, len, type, { highs: wk.highs, lows: wk.lows }), wk);
  const out = new Array<number | null>(N).fill(null);
  idx.forEach((i, k) => { out[i] = proj[k]; });
  return out;
}

// ── Forward returns (entry = next bar's close) and universe / group means ──
const HS = CFG.HS;
// Entry: daily bars (D, DW) = next day's close (signal uses today's close); weekly = the close
// of the week the signal formed on (the standard weekly convention; next-bar would skip a week).
const EL = FREQ === "W" ? 0 : 1;
const fwd: Record<number, (number | null)[][]> = {};
for (const h of HS) {
  fwd[h] = tks.map((tk) => {
    const r = new Array<number | null>(N).fill(null);
    for (let i = 0; i + EL + h < N; i++) {
      const a = tk.close[i + EL], b = tk.close[i + EL + h];
      if (a != null && b != null) r[i] = b / a - 1;
    }
    return r;
  });
}
// excess vs universe, and vs sub-industry (groups with ≥ 3 names that day)
const ex: Record<number, (number | null)[][]> = {}, exG: Record<number, (number | null)[][]> = {};
for (const h of [...new Set([...HS, ...CFG.S2_HS])]) {
  if (!fwd[h]) {
    fwd[h] = tks.map((tk) => { const r = new Array<number | null>(N).fill(null); for (let i = 0; i + EL + h < N; i++) { const a = tk.close[i + EL], b = tk.close[i + EL + h]; if (a != null && b != null) r[i] = b / a - 1; } return r; });
  }
  ex[h] = tks.map(() => new Array<number | null>(N).fill(null));
  exG[h] = tks.map(() => new Array<number | null>(N).fill(null));
  for (let i = 0; i < N; i++) {
    let s = 0, n = 0;
    const gs = new Map<string, { s: number; n: number }>();
    for (let k = 0; k < T; k++) {
      const v = fwd[h][k][i];
      if (v == null) continue;
      s += v; n++;
      const g = gs.get(tks[k].group) ?? { s: 0, n: 0 }; g.s += v; g.n++; gs.set(tks[k].group, g);
    }
    if (n < 15) continue;
    for (let k = 0; k < T; k++) {
      const v = fwd[h][k][i];
      if (v == null) continue;
      ex[h][k][i] = v - s / n;
      const g = gs.get(tks[k].group)!;
      if (g.n >= 3) exG[h][k][i] = v - (g.s - v) / (g.n - 1); // vs peers excluding self
    }
  }
}
// trailing ~3-month return (63 days / 13 weeks) for the momentum control
const PAST = FREQ === "W" ? 13 : 63;
const past63 = tks.map((tk) => { const r = new Array<number | null>(N).fill(null); for (let i = PAST; i < N; i++) { const a = tk.close[i - PAST], b = tk.close[i]; if (a != null && b != null) r[i] = b / a - 1; } return r; });

// ── Stats helpers ──
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
/** Newey-West t of the mean of a time series. */
function nwT(x: number[], lag: number): number {
  const n = x.length;
  if (n < 10) return NaN;
  const m = mean(x);
  const d = x.map((v) => v - m);
  const g = (k: number) => { let s = 0; for (let i = k; i < n; i++) s += d[i] * d[i - k]; return s / n; };
  let v = g(0);
  for (let k = 1; k <= lag; k++) v += 2 * (1 - k / (lag + 1)) * g(k);
  return v > 0 ? m / Math.sqrt(v / n) : NaN;
}
function ranks(x: number[]): number[] {
  const o = x.map((v, i) => [v, i] as [number, number]).sort((a, b) => a[0] - b[0]);
  const r = new Array(x.length);
  for (let i = 0; i < o.length;) { let j = i; while (j + 1 < o.length && o[j + 1][0] === o[i][0]) j++; for (let k = i; k <= j; k++) r[o[k][1]] = (i + j) / 2; i = j + 1; }
  return r;
}
function corr(a: number[], b: number[]): number {
  const ma = mean(a), mb = mean(b);
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : NaN;
}
// every bar is sampled, so h-bar returns overlap for h bars: Newey-West lag = h
const lagFor = (h: number) => Math.max(1, h);
const bp = (v: number) => Math.round(v * 1e4 * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;

// sample weeks: every 5th bar once 210 bars of history exist, leaving room for the longest horizon
const START = axis.findIndex((d) => d >= "2011-01-01");
const weeks: number[] = [];
const HMAX = Math.max(...HS);
for (let i = START; i + EL + HMAX < N; i++) weeks.push(i); // every bar (day or week)
const HALF = axis.findIndex((d) => d >= "2019-01-01");
console.log(`${weeks.length} sample weeks ${axis[weeks[0]]} → ${axis[weeks[weeks.length - 1]]}`);

// ── Study 1 ──
const LENS = CFG.LENS;
interface Cell { type: MaType; len: number; h: number; ic: number; icT: number; icPos: number; icEarly: number; icLate: number;
  buckets: Record<string, { bp: number; t: number; n: number }>;
  pair: { spreadBp: number; t: number; win: number; weeks: number } | null;
  pairSame: { spreadBp: number; t: number; win: number; weeks: number } | null;
  tercile: { spreadBp: number; t: number; win: number; weeks: number } | null;
  age: { spreadBp: number; t: number; win: number; weeks: number; freshN: number; oldN: number } | null;
  fm: { dist: number; distT: number; distAlone: number; distAloneT: number; mom: number; momT: number } | null }
const cells: Cell[] = [];
const BUCKETS: [string, number, number][] = [
  ["<-10", -Infinity, -10], ["-10..-7", -10, -7], ["-7..-4", -7, -4], ["-4..-2", -4, -2], ["-2..0", -2, 0],
  ["0..2", 0, 2], ["2..4", 2, 4], ["4..7", 4, 7], ["7..10", 7, 10], [">10", 10, Infinity],
];

/** Pairwise B − A per week → spread / win stats. */
function pairStats(perWeek: { spread: number; win: number }[], h: number) {
  if (perWeek.length < 30) return null;
  const s = perWeek.map((w) => w.spread);
  return { spreadBp: bp(mean(s)), t: r2(nwT(s, lagFor(h))), win: r2(mean(perWeek.map((w) => w.win)) * 100), weeks: perWeek.length };
}

let done = 0;
for (const type of MA_TYPES) {
  for (const len of LENS) {
    // dist (%) and signed age per ticker
    const dist: (number | null)[][] = [], age: (number | null)[][] = [];
    for (const tk of tks) {
      const ma = maSeries(tk, type, len);
      const d = new Array<number | null>(N).fill(null), a = new Array<number | null>(N).fill(null);
      let run = 0, side = 0;
      for (let i = 0; i < N; i++) {
        const c = tk.close[i], m = ma[i];
        if (c == null || m == null || !(m > 0)) { continue; }
        d[i] = (c / m - 1) * 100;
        const s = c > m ? 1 : -1;
        if (s === side) run++; else { side = s; run = 1; }
        a[i] = s * run;
      }
      dist.push(d); age.push(a);
    }
    for (const h of HS) {
      const E = ex[h], EG = exG[h];
      const ics: number[] = [], icE: number[] = [], icL: number[] = [];
      const bucketSeries: Record<string, number[]> = Object.fromEntries(BUCKETS.map((b) => [b[0], []]));
      const bucketN: Record<string, number> = Object.fromEntries(BUCKETS.map((b) => [b[0], 0]));
      const pw: { spread: number; win: number }[] = [], pwSame: { spread: number; win: number }[] = [], ter: { spread: number; win: number }[] = [], ag: { spread: number; win: number }[] = [];
      let freshN = 0, oldN = 0;
      const fmD: number[] = [], fmM: number[] = [], fmA: number[] = [];
      for (const w of weeks) {
        const xs: number[] = [], ys: number[] = [], ks: number[] = [];
        for (let k = 0; k < T; k++) {
          const dv = dist[k][w], y = E[k][w];
          if (dv == null || y == null) continue;
          xs.push(dv); ys.push(y); ks.push(k);
        }
        if (xs.length < 15) continue;
        const ic = corr(ranks(xs), ranks(ys));
        if (Number.isFinite(ic)) { ics.push(ic); (w < HALF ? icE : icL).push(ic); }
        // buckets
        for (const [name, lo, hi] of BUCKETS) {
          const v = ys.filter((_, j) => xs[j] > lo && xs[j] <= hi);
          if (v.length) { bucketSeries[name].push(mean(v)); bucketN[name] += v.length; }
        }
        // pair test: A 2–4 % above, B ≥ 10 % above
        const A = ks.filter((_, j) => xs[j] > 2 && xs[j] <= 4), B = ks.filter((_, j) => xs[j] >= 10);
        if (A.length && B.length) {
          let wins = 0, tot = 0, s = 0;
          for (const b of B) for (const a of A) { const d = (E[b][w] as number) - (E[a][w] as number); s += d; tot++; if (d > 0) wins++; }
          pw.push({ spread: s / tot, win: wins / tot });
          let ws = 0, wt = 0, ss = 0;
          for (const b of B) for (const a of A) {
            if (tks[a].group !== tks[b].group) continue;
            const d = (E[b][w] as number) - (E[a][w] as number); ss += d; wt++; if (d > 0) ws++;
          }
          if (wt) pwSame.push({ spread: ss / wt, win: ws / wt });
        }
        // scale-free: top vs bottom third of the above-MA names
        const above = ks.map((k, j) => ({ k, d: xs[j] })).filter((o) => o.d > 0).sort((a, b) => a.d - b.d);
        if (above.length >= 9) {
          const third = Math.floor(above.length / 3);
          const lo = above.slice(0, third), hi = above.slice(above.length - third);
          let wins = 0, tot = 0, s = 0;
          for (const b of hi) for (const a of lo) { const d = (E[b.k][w] as number) - (E[a.k][w] as number); s += d; tot++; if (d > 0) wins++; }
          ter.push({ spread: s / tot, win: wins / tot });
        }
        // time since cross: established (≥ 40 bars above) − fresh (≤ 5 bars above)
        const fresh = ks.filter((k) => { const a = age[k][w]; return a != null && a > 0 && a <= CFG.FRESH; });
        const old = ks.filter((k) => { const a = age[k][w]; return a != null && a >= CFG.OLD; });
        if (fresh.length && old.length) {
          let wins = 0, tot = 0, s = 0;
          for (const b of old) for (const a of fresh) { const d = (E[b][w] as number) - (E[a][w] as number); s += d; tot++; if (d > 0) wins++; }
          ag.push({ spread: s / tot, win: wins / tot });
          freshN += fresh.length; oldN += old.length;
        }
        // Fama-MacBeth: y on z(dist) + z(past 63d)
        const rows = ks.map((k, j) => ({ y: ys[j], d: xs[j], m: past63[k][w] })).filter((r) => r.m != null) as { y: number; d: number; m: number }[];
        if (rows.length >= 15) {
          const z = (v: number[]) => { const m = mean(v), s = Math.sqrt(mean(v.map((x) => (x - m) ** 2))) || 1; return v.map((x) => (x - m) / s); };
          const zd = z(rows.map((r) => r.d)), zm = z(rows.map((r) => r.m)), y = rows.map((r) => r.y), my = mean(y), yc = y.map((v) => v - my);
          const sdd = mean(zd.map((v) => v * v)), smm = mean(zm.map((v) => v * v)), sdm = mean(zd.map((v, i) => v * zm[i]));
          const sdy = mean(zd.map((v, i) => v * yc[i])), smy = mean(zm.map((v, i) => v * yc[i]));
          const det = sdd * smm - sdm * sdm;
          if (det > 1e-9) { fmD.push((smm * sdy - sdm * smy) / det); fmM.push((sdd * smy - sdm * sdy) / det); fmA.push(sdy / sdd); }
        }
      }
      const L = lagFor(h);
      cells.push({
        type, len, h,
        ic: r2(mean(ics) * 100) / 100, icT: r2(nwT(ics, L)), icPos: r2(ics.filter((v) => v > 0).length / ics.length * 100),
        icEarly: r2(mean(icE) * 100) / 100, icLate: r2(mean(icL) * 100) / 100,
        buckets: Object.fromEntries(BUCKETS.map(([name]) => [name, { bp: bucketSeries[name].length ? bp(mean(bucketSeries[name])) : NaN, t: r2(nwT(bucketSeries[name], L)), n: Math.round(bucketN[name] / weeks.length * 10) / 10 }])),
        pair: pairStats(pw, h), pairSame: pairStats(pwSame, h), tercile: pairStats(ter, h),
        age: (() => { const p = pairStats(ag, h); return p ? { ...p, freshN: Math.round(freshN / weeks.length * 10) / 10, oldN: Math.round(oldN / weeks.length * 10) / 10 } : null; })(),
        fm: fmD.length > 30 ? { dist: bp(mean(fmD)), distT: r2(nwT(fmD, L)), distAlone: bp(mean(fmA)), distAloneT: r2(nwT(fmA, L)), mom: bp(mean(fmM)), momT: r2(nwT(fmM, L)) } : null,
      });
    }
    done++;
    if (done % 10 === 0) console.log(`study 1: ${done}/${MA_TYPES.length * LENS.length} MAs`);
  }
}

// ── Study 2: HARSI flips × MA side ──
const harsiGreen = tks.map((tk) => {
  const idx: number[] = [];
  for (let i = 0; i < N; i++) if (tk.close[i] != null) idx.push(i);
  const r = harsiCompute(idx.map((i) => tk.close[i] as number), idx.map((i) => tk.high[i] as number), idx.map((i) => tk.low[i] as number));
  const g = new Array<boolean | null>(N).fill(null);
  idx.forEach((i, k) => { const c = r.haClose[k], o = r.haOpen[k]; g[i] = c == null || o == null ? null : c > o; });
  return g;
});
const S2_HS = CFG.S2_HS;
const S2_MAS: [MaType, number][] = [];
for (const t of ["SMA", "EMA", "HMA", "KAMA"] as MaType[]) for (const l of CFG.S2_LENS) S2_MAS.push([t, l]);
for (const t of MA_TYPES) if (!S2_MAS.some(([a, b]) => a === t && b === CFG.BASE_LEN)) S2_MAS.push([t, CFG.BASE_LEN]);

/** Cluster-robust (calendar blocks) mean t and two-group difference t. */
function clusterMeanT(vals: { y: number; blk: number }[]) {
  if (vals.length < 20) return { m: NaN, t: NaN, n: vals.length };
  const m = mean(vals.map((v) => v.y));
  const by = new Map<number, number>();
  for (const v of vals) by.set(v.blk, (by.get(v.blk) ?? 0) + (v.y - m));
  let s = 0; for (const x of by.values()) s += x * x;
  const se = Math.sqrt(s) / vals.length;
  return { m, t: se > 0 ? m / se : NaN, n: vals.length };
}
function clusterDiffT(a: { y: number; blk: number }[], b: { y: number; blk: number }[]) {
  if (a.length < 20 || b.length < 20) return { d: NaN, t: NaN };
  const all = [...a.map((v) => ({ ...v, x: 1 })), ...b.map((v) => ({ ...v, x: 0 }))];
  const ma = mean(a.map((v) => v.y)), mb = mean(b.map((v) => v.y)), xbar = a.length / all.length;
  let sxx = 0; const by = new Map<number, number>();
  for (const v of all) { const xt = v.x - xbar, e = v.y - (v.x ? ma : mb); sxx += xt * xt; by.set(v.blk, (by.get(v.blk) ?? 0) + xt * e); }
  let s = 0; for (const x of by.values()) s += x * x;
  const se = Math.sqrt(s) / sxx;
  return { d: ma - mb, t: se > 0 ? (ma - mb) / se : NaN };
}

interface S2Cell { flip: "green" | "red"; type: MaType; len: number; h: number; above: any; below: any; diff: any; aboveNear: any; aboveFar: any; belowNear: any; belowFar: any; pair: any; abovePeer: any; belowPeer: any; diffPeer: any }
const s2: S2Cell[] = [];
for (const [type, len] of S2_MAS) {
  const ma = tks.map((tk) => maSeries(tk, type, len));
  for (const flip of ["green", "red"] as const) {
    if (flip === "red" && !(len === CFG.BASE_LEN && ["SMA", "EMA"].includes(type))) continue;
    for (const h of S2_HS) {
      const E = ex[h], EG = exG[h];
      const grp: Record<string, { y: number; blk: number }[]> = { above: [], below: [], aboveNear: [], aboveFar: [], belowNear: [], belowFar: [], abovePeer: [], belowPeer: [] };
      const byWindow = new Map<number, { a: number[]; b: number[] }>();
      for (let k = 0; k < T; k++) {
        const g = harsiGreen[k];
        for (let i = START; i < N; i++) {
          const now = g[i], prev = g[i - 1];
          if (now == null || prev == null) continue;
          const isFlip = flip === "green" ? now && !prev : !now && prev;
          if (!isFlip) continue;
          const y = E[k][i], m = ma[k][i], c = tks[k].close[i];
          if (y == null || m == null || c == null) continue;
          const d = (c / m - 1) * 100, blk = Math.floor(i / (2 * h));
          const side = d > 0 ? "above" : "below";
          grp[side].push({ y, blk });
          const far = Math.abs(d) > 5;
          grp[side + (far ? "Far" : "Near")].push({ y, blk });
          const yg = EG[k][i];
          if (yg != null) grp[side + "Peer"].push({ y: yg, blk });
          const wkey = Math.floor(i / CFG.PAIR_WIN);
          const wv = byWindow.get(wkey) ?? { a: [], b: [] };
          (side === "above" ? wv.a : wv.b).push(y);
          byWindow.set(wkey, wv);
        }
      }
      const pw: { spread: number; win: number }[] = [];
      for (const [, v] of [...byWindow.entries()].sort((x, y) => x[0] - y[0])) {
        if (!v.a.length || !v.b.length) continue;
        let wins = 0, tot = 0, s = 0;
        for (const a of v.a) for (const b of v.b) { s += a - b; tot++; if (a > b) wins++; }
        pw.push({ spread: s / tot, win: wins / tot });
      }
      const fmt = (r: { m: number; t: number; n: number }) => ({ bp: bp(r.m), t: r2(r.t), n: r.n });
      const dd = clusterDiffT(grp.above, grp.below), ddp = clusterDiffT(grp.abovePeer, grp.belowPeer);
      s2.push({
        flip, type, len, h,
        above: fmt(clusterMeanT(grp.above)), below: fmt(clusterMeanT(grp.below)), diff: { bp: bp(dd.d), t: r2(dd.t) },
        aboveNear: fmt(clusterMeanT(grp.aboveNear)), aboveFar: fmt(clusterMeanT(grp.aboveFar)),
        belowNear: fmt(clusterMeanT(grp.belowNear)), belowFar: fmt(clusterMeanT(grp.belowFar)),
        abovePeer: fmt(clusterMeanT(grp.abovePeer)), belowPeer: fmt(clusterMeanT(grp.belowPeer)), diffPeer: { bp: bp(ddp.d), t: r2(ddp.t) },
        pair: pairStats(pw, h) ? { ...pairStats(pw, h)!, note: "above − below, same 5-day window" } : null,
      });
    }
  }
}

fs.writeFileSync(OUT, JSON.stringify({ meta: { freq: FREQ, unit: CFG.unit, horizons: HS, lens: LENS, names: T, days: N, from: axis[0], to: axis[N - 1], weeks: weeks.length, firstWeek: axis[weeks[0]], lastWeek: axis[weeks[weeks.length - 1]] }, study1: cells, study2: s2 }));
console.log(`wrote ${OUT}: ${cells.length} study-1 cells, ${s2.length} study-2 cells`);
