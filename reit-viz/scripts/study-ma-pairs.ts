// All-pairs MA / HARSI study (docs/ma-extension-study-plan.md §6): every
// unordered pair in the universe, every bar, long one leg / short the other by
// rule, spread return over h bars. Uses the app's maEngine, harsi and
// completedWeeks.isoWeekOf, same data prep as scripts/study-ma-extension.ts.
//
// Run: npx tsx scripts/study-ma-pairs.ts <prices.json> <out.json> [D|W]
import fs from "fs";
import type { MaType } from "../client/src/lib/maEngine";
import { computeADX, computeMaByType, harsiCompute } from "../client/src/lib/engine/charts";
import type { OhlcBar } from "../client/src/lib/indicators";
import { ownHistoryDeciles } from "../client/src/lib/harsiDeciles";
import { isoWeekOf, weeklyBarsFromDaily, projectCompletedWeeks } from "../client/src/lib/completedWeeks";
import { engineOnNode } from "../server/engine";

// Indicators are the alert engine's (client/src/lib/engine/charts): they compute only where it is on.
await engineOnNode();

const [, , PRICES = "prices.json", OUT = "pairs-out.json", FREQ_ARG = "D"] = process.argv;
// D = daily bars + daily MAs; W = weekly bars + weekly MAs; DW = daily bars vs the last
// COMPLETED week's MA (lib/completedWeeks projection, no look-ahead).
const FREQ: "D" | "W" | "DW" = (["D", "W", "DW"] as const).find((f) => f === FREQ_ARG.toUpperCase()) ?? "D";
const raw: Record<string, any> = JSON.parse(fs.readFileSync(PRICES, "utf8"));
const WEEKLY_MAS = [["SMA", 10], ["SMA", 20], ["SMA", 40], ["EMA", 10], ["EMA", 20], ["EMA", 40], ["HMA", 10], ["KAMA", 10]] as [MaType, number][];
const CFG = FREQ === "D"
  ? { HS: [5, 21, 63], MAS: [["SMA", 20], ["SMA", 50], ["SMA", 200], ["EMA", 20], ["EMA", 50], ["EMA", 200], ["HMA", 50], ["KAMA", 50]] as [MaType, number][],
      FRESH: 5, OLD: 40, FLIP_WIN: 5, PAST: 63, EL: 1, MOM_TOL: 2, unit: "d" }
  : FREQ === "DW"
  ? { HS: [5, 21, 63], MAS: WEEKLY_MAS, FRESH: 5, OLD: 40, FLIP_WIN: 5, PAST: 63, EL: 1, MOM_TOL: 2, unit: "d" }
  : { HS: [1, 4, 13], MAS: WEEKLY_MAS, FRESH: 1, OLD: 8, FLIP_WIN: 1, PAST: 13, EL: 0, MOM_TOL: 2, unit: "w" };

// ── weekly bars (completed ISO weeks), as in study-ma-extension.ts ──
if (FREQ === "W") {
  let lastDate = "";
  for (const t of Object.values(raw)) { const d = t.dates[t.dates.length - 1]; if (d > lastDate) lastDate = d; }
  const wd = new Date(lastDate + "T00:00:00Z").getUTCDay();
  const running = wd >= 1 && wd <= 4 ? isoWeekOf(lastDate) : "";
  for (const t of Object.values(raw)) {
    const W = { dates: [] as string[], o: [] as number[], h: [] as number[], l: [] as number[], c: [] as number[], a: [] as number[] };
    for (let k = 0; k < t.dates.length; k++) {
      const c = t.c[k], a = t.a[k];
      if (!(c > 0) || !(a > 0)) continue;
      const key = isoWeekOf(t.dates[k]);
      if (key === running) continue;
      const j = W.dates.length - 1;
      if (j < 0 || W.dates[j] !== key) { W.dates.push(key); W.o.push(t.o?.[k] > 0 ? t.o[k] : c); W.h.push(t.h[k]); W.l.push(t.l[k]); W.c.push(c); W.a.push(a); }
      else {
        // o / h / l are stored unadjusted against the bar's CURRENT close (adjusted later by a / c)
        const fNow = a / c, fW = W.a[j] / W.c[j];
        const hi = Math.max(W.h[j] * fW, t.h[k] * fNow), lo = Math.min(W.l[j] * fW, t.l[k] * fNow), op = W.o[j] * fW;
        W.c[j] = c; W.a[j] = a; W.h[j] = hi / fNow; W.l[j] = lo / fNow; W.o[j] = op / fNow;
      }
    }
    t.dates = W.dates; t.o = W.o; t.h = W.h; t.l = W.l; t.c = W.c; t.a = W.a;
  }
}

// ── adjusted bars on a shared axis ──
const axis = [...new Set(Object.values(raw).flatMap((t: any) => t.dates as string[]))].sort();
const N = axis.length, idxOf = new Map(axis.map((d, i) => [d, i]));
interface Tk { ticker: string; group: string; close: (number | null)[]; high: (number | null)[]; low: (number | null)[]; open: (number | null)[] }
const tks: Tk[] = Object.entries(raw).map(([ticker, t]) => {
  const close = new Array<number | null>(N).fill(null), high = new Array<number | null>(N).fill(null), low = new Array<number | null>(N).fill(null), open = new Array<number | null>(N).fill(null);
  for (let k = 0; k < t.dates.length; k++) {
    const c = t.c[k], a = t.a[k];
    if (!(c > 0) || !(a > 0)) continue;
    const f = a / c, i = idxOf.get(t.dates[k])!;
    close[i] = a; high[i] = t.h[k] > 0 ? t.h[k] * f : a; low[i] = t.l[k] > 0 ? t.l[k] * f : a; open[i] = t.o?.[k] > 0 ? t.o[k] * f : a;
  }
  return { ticker, group: t.meta?.subindustry || "?", close, high, low, open };
});
const T = tks.length, NP = (T * (T - 1)) / 2;
const pairIdx = (a: number, b: number) => (a < b ? a * T - (a * (a + 1)) / 2 + (b - a - 1) : pairIdx(b, a));
console.log(`${FREQ}: ${T} names → ${NP} pairs · ${N} bars ${axis[0]} → ${axis[N - 1]}`);

// ── Pair regime from each pair's OWN ratio: ADX(14) direction × ROC(14) sign ──
// Ratio bars = lib/mtfData.ratioOhlc (copied verbatim below — mtfData.ts imports
// browser-only fetch modules). For the ratio LONG / SHORT, at bar k of the pair's
// common bars (daily, or weekly on W):
//   ADX up = ADX(14)[k] > ADX(14)[k − 14]   (lib/indicators.computeADX, the Charts ADX)
//   ROC    = close[k] / close[k − 14] − 1
//   1 trending up (ADX up, ROC > 0)      2 trending down (ADX up, ROC < 0)
//   3 reversing up (ADX down, ROC > 0)   4 reversing down (ADX down, ROC < 0)   0 = unknown / tie
// Both orientations are computed: ADX on B/A is close to, but not exactly, ADX on A/B.
// Known at bar k's close (entry is the next bar, or the signal week's close on W).
function ratioOhlc(ao: number, ah: number, al: number, ac: number, bo: number, bh: number, bl: number, bc: number): { o: number; h: number; l: number; c: number } | null {
  if (!(ao > 0) || !(ah > 0) || !(al > 0) || !(ac > 0)) return null;
  if (!(bo > 0) || !(bh > 0) || !(bl > 0) || !(bc > 0)) return null;
  const o = ao / bo;
  const c = ac / bc;
  const h = Math.max(o, c, ah / bh);
  const l = Math.min(o, c, al / bl);
  return { o, h, l, c };
}
const PS_LEN = 14;
const PAIR_STATES = ["trending up", "trending down", "reversing up", "reversing down"];
function pairStateSeries(x: number, y: number): Int8Array {
  const out = new Int8Array(N), X = tks[x], Y = tks[y];
  const bars: OhlcBar[] = [], ix: number[] = [];
  for (let i = 0; i < N; i++) {
    const r = ratioOhlc(X.open[i] ?? NaN, X.high[i] ?? NaN, X.low[i] ?? NaN, X.close[i] ?? NaN, Y.open[i] ?? NaN, Y.high[i] ?? NaN, Y.low[i] ?? NaN, Y.close[i] ?? NaN);
    if (!r) continue;
    bars.push({ time: axis[i], open: r.o, high: r.h, low: r.l, close: r.c });
    ix.push(i);
  }
  const adx = computeADX(bars, PS_LEN).adx;
  if (!adx.length) return out;
  const off = bars.findIndex((b) => b.time === adx[0].time); // adx[j] ↔ bars[j + off]
  for (let j = PS_LEN; j < adx.length; j++) {
    const k = j + off;
    if (k - PS_LEN < 0) continue;
    const dA = adx[j].value - adx[j - PS_LEN].value, roc = bars[k].close / bars[k - PS_LEN].close - 1;
    if (dA === 0 || roc === 0 || !Number.isFinite(dA) || !Number.isFinite(roc)) continue;
    out[ix[k]] = dA > 0 ? (roc > 0 ? 1 : 2) : roc > 0 ? 3 : 4;
  }
  return out;
}
const pairStateAB: Int8Array[] = new Array(NP), pairStateBA: Int8Array[] = new Array(NP);
{
  const t0 = Date.now();
  for (let a = 0; a < T; a++) for (let b = a + 1; b < T; b++) {
    const p = pairIdx(a, b);
    pairStateAB[p] = pairStateSeries(a, b); // ratio a/b
    pairStateBA[p] = pairStateSeries(b, a); // ratio b/a
  }
  // Self-check: A/B and B/A should mirror (1↔2, 3↔4): ROC flips sign exactly; ADX on the
  // inverted ratio can differ a little. Plus how often each state occurs.
  const mirror = [0, 2, 1, 4, 3];
  let both = 0, agree = 0;
  const cnt = [0, 0, 0, 0, 0];
  for (let p = 0; p < NP; p++) for (let i = 0; i < N; i++) {
    const x = pairStateAB[p][i], y = pairStateBA[p][i];
    cnt[x]++;
    if (x && y) { both++; if (mirror[x] === y) agree++; }
  }
  const known = cnt[1] + cnt[2] + cnt[3] + cnt[4];
  console.log(`pair ADX/ROC states: ${NP} pairs × 2 orientations in ${((Date.now() - t0) / 1000).toFixed(1)} s · A/B vs B/A mirror agreement ${(agree / both * 100).toFixed(1)}% · share ${PAIR_STATES.map((n, i) => `${n} ${(cnt[i + 1] / known * 100).toFixed(1)}%`).join(", ")}`);
}
/** State of the ratio LONG / SHORT at bar t (0 = unknown). */
const stateOf = (L: number, S: number, t: number) => (L < S ? pairStateAB[pairIdx(L, S)][t] : pairStateBA[pairIdx(L, S)][t]);

// ── Weekly pair state on daily bars (combined weekly-trend + daily-pullback test; D / DW) ──
// Each name's weekly OHLC is built from its daily adjusted bars over ISO weeks (open = first,
// high = max, low = min, close = last); each pair's weekly ratio bar = ratioOhlc; ADX(14)
// vs 14 weeks earlier × ROC(14 weeks) → the same 4 states. A day sees the state of the last
// COMPLETED week — the week before its own (lib/completedWeeks' rule; no look-ahead).
const HAS_WEEKLY = FREQ !== "W";
const prevWeek = new Int32Array(N).fill(-1);
const wStateAB: Int8Array[] = [], wStateBA: Int8Array[] = [];
if (HAS_WEEKLY) {
  const t0 = Date.now();
  const wkIdx = new Int32Array(N), keys: string[] = [];
  for (let i = 0; i < N; i++) { const k = isoWeekOf(axis[i]); if (!keys.length || keys[keys.length - 1] !== k) keys.push(k); wkIdx[i] = keys.length - 1; prevWeek[i] = wkIdx[i] - 1; }
  const NW = keys.length;
  const WB = tks.map((tk) => {
    const o = new Array<number | null>(NW).fill(null), h = new Array<number | null>(NW).fill(null), l = new Array<number | null>(NW).fill(null), c = new Array<number | null>(NW).fill(null);
    for (let i = 0; i < N; i++) {
      const cl = tk.close[i];
      if (cl == null) continue;
      const w = wkIdx[i];
      if (o[w] == null) { o[w] = tk.open[i]; h[w] = tk.high[i]; l[w] = tk.low[i]; }
      else { h[w] = Math.max(h[w] as number, tk.high[i] as number); l[w] = Math.min(l[w] as number, tk.low[i] as number); }
      c[w] = cl;
    }
    return { o, h, l, c };
  });
  const weeklyStates = (x: number, y: number): Int8Array => {
    const out = new Int8Array(NW), X = WB[x], Y = WB[y];
    const bars: OhlcBar[] = [], ix: number[] = [];
    for (let w = 0; w < NW; w++) {
      const r = ratioOhlc(X.o[w] ?? NaN, X.h[w] ?? NaN, X.l[w] ?? NaN, X.c[w] ?? NaN, Y.o[w] ?? NaN, Y.h[w] ?? NaN, Y.l[w] ?? NaN, Y.c[w] ?? NaN);
      if (!r) continue;
      bars.push({ time: keys[w], open: r.o, high: r.h, low: r.l, close: r.c });
      ix.push(w);
    }
    const adx = computeADX(bars, PS_LEN).adx;
    if (!adx.length) return out;
    const off = bars.findIndex((b) => b.time === adx[0].time);
    for (let j = PS_LEN; j < adx.length; j++) {
      const k = j + off;
      if (k - PS_LEN < 0) continue;
      const dA = adx[j].value - adx[j - PS_LEN].value, roc = bars[k].close / bars[k - PS_LEN].close - 1;
      if (dA === 0 || roc === 0 || !Number.isFinite(dA) || !Number.isFinite(roc)) continue;
      out[ix[k]] = dA > 0 ? (roc > 0 ? 1 : 2) : roc > 0 ? 3 : 4;
    }
    return out;
  };
  for (let a = 0; a < T; a++) for (let b = a + 1; b < T; b++) {
    const p = pairIdx(a, b);
    wStateAB[p] = weeklyStates(a, b);
    wStateBA[p] = weeklyStates(b, a);
  }
  console.log(`weekly pair states: ${NP} pairs × 2 orientations over ${NW} weeks in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  // DUMP_WSTATE=<file>: first 50 pairs' weekly states keyed by ISO week (parity check vs W mode).
  if (process.env.DUMP_WSTATE) fs.writeFileSync(process.env.DUMP_WSTATE, JSON.stringify({ keys, ab: wStateAB.slice(0, 50).map((a) => Array.from(a)), ba: wStateBA.slice(0, 50).map((a) => Array.from(a)), dates: axis, dab: pairStateAB.slice(0, 50).map((a) => Array.from(a)), dba: pairStateBA.slice(0, 50).map((a) => Array.from(a)) }));
}
// W mode: the same dump from the weekly-bar pair states (axis = ISO week keys).
if (FREQ === "W" && process.env.DUMP_WSTATE) fs.writeFileSync(process.env.DUMP_WSTATE, JSON.stringify({ keys: axis, ab: pairStateAB.slice(0, 50).map((a) => Array.from(a)), ba: pairStateBA.slice(0, 50).map((a) => Array.from(a)) }));
/** Weekly state of the ratio LONG / SHORT for day t (last completed week; 0 = unknown). */
const wStateOf = (L: number, S: number, t: number) => {
  const w = prevWeek[t];
  if (!HAS_WEEKLY || w < 0) return 0;
  return L < S ? wStateAB[pairIdx(L, S)][w] : wStateBA[pairIdx(L, S)][w];
};
const W2_NAMES = ["weekly WITH + daily running", "weekly WITH + daily PULLBACK (combo)", "weekly AGAINST + daily running", "weekly AGAINST + daily pullback"];
const MK_NAMES = ["weekly with (any daily)", "daily pullback (any weekly)", "weekly TRENDING up + daily pullback (strict combo)"];

function onPresent(tk: Tk, fn: (c: number[], h: number[], l: number[]) => (number | null)[]): (number | null)[] {
  const idx: number[] = [];
  for (let i = 0; i < N; i++) if (tk.close[i] != null) idx.push(i);
  const r = fn(idx.map((i) => tk.close[i] as number), idx.map((i) => tk.high[i] as number), idx.map((i) => tk.low[i] as number));
  const out = new Array<number | null>(N).fill(null);
  idx.forEach((i, k) => { const v = r[k]; out[i] = v == null || !Number.isFinite(v) ? null : v; });
  return out;
}
/** Same-timeframe MA (D, W) or, for DW, the last completed weekly bar's MA projected onto each day. */
function maSeries(tk: Tk, type: MaType, len: number): (number | null)[] {
  if (FREQ !== "DW") return onPresent(tk, (c, h, l) => computeMaByType(c, len, type, { highs: h, lows: l }));
  const idx: number[] = [];
  for (let i = 0; i < N; i++) if (tk.close[i] != null) idx.push(i);
  const wk = weeklyBarsFromDaily(idx.map((i) => axis[i]), idx.map((i) => tk.close[i] as number), idx.map((i) => tk.high[i] as number), idx.map((i) => tk.low[i] as number));
  const proj = projectCompletedWeeks(computeMaByType(wk.closes, len, type, { highs: wk.highs, lows: wk.lows }), wk);
  const out = new Array<number | null>(N).fill(null);
  idx.forEach((i, k) => { out[i] = proj[k]; });
  return out;
}

const HS = CFG.HS, HMAX = Math.max(...HS), EL = CFG.EL;
const fwd: Record<number, (number | null)[][]> = {};
for (const h of HS) fwd[h] = tks.map((tk) => { const r = new Array<number | null>(N).fill(null); for (let i = 0; i + EL + h < N; i++) { const a = tk.close[i + EL], b = tk.close[i + EL + h]; if (a != null && b != null) r[i] = b / a - 1; } return r; });
const past = tks.map((tk) => { const r = new Array<number | null>(N).fill(null); for (let i = CFG.PAST; i < N; i++) { const a = tk.close[i - CFG.PAST], b = tk.close[i]; if (a != null && b != null) r[i] = (b / a - 1) * 100; } return r; });
// HARSI per name (app defaults: RSI 7, candle 14, stochFit 80):
//   lastFlip[k][i] — most recent green-flip bar (≤ i);
//   hq[k][i]       — HARSI RSI quintile 0..4 vs the name's OWN history up to i
//                    (lib/harsiDeciles.ownHistoryDeciles: expanding window, midrank,
//                    burn-in 252 daily / 52 weekly bars; quintile = decile ÷ 2).
const H_MIN = FREQ === "W" ? 52 : 252;
const quintiles = (rsi: (number | null)[]) => ownHistoryDeciles(rsi, H_MIN).map((d) => (d == null ? null : Math.floor(d / 2)));
const lastFlip: number[][] = [], hq: (number | null)[][] = [];
for (const tk of tks) {
  const idx: number[] = [];
  for (let i = 0; i < N; i++) if (tk.close[i] != null) idx.push(i);
  const r = harsiCompute(idx.map((i) => tk.close[i] as number), idx.map((i) => tk.high[i] as number), idx.map((i) => tk.low[i] as number));
  const out = new Array<number>(N).fill(-1e9);
  let prevG: boolean | null = null, last = -1e9;
  idx.forEach((i, k) => {
    const c = r.haClose[k], o = r.haOpen[k];
    const g = c == null || o == null ? null : c > o;
    if (g === true && prevG === false) last = i;
    prevG = g; out[i] = last;
  });
  for (let i = 1; i < N; i++) if (out[i] === -1e9 && out[i - 1] !== -1e9 && tk.close[i] == null) out[i] = out[i - 1];
  lastFlip.push(out);
  const q5 = quintiles(r.rsi), q = new Array<number | null>(N).fill(null);
  idx.forEach((i, k) => { q[i] = q5[k]; });
  hq.push(q);
}

const START = axis.findIndex((d) => d >= "2011-01-01"), HALF = axis.findIndex((d) => d >= "2019-01-01");
const samples: number[] = [];
for (let i = START; i + EL + HMAX < N; i++) samples.push(i);

const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
function nwT(x: number[], lag: number): number {
  const n = x.length; if (n < 20) return NaN;
  const m = mean(x), d = x.map((v) => v - m);
  const g = (k: number) => { let s = 0; for (let i = k; i < n; i++) s += d[i] * d[i - k]; return s / n; };
  let v = g(0); for (let k = 1; k <= lag; k++) v += 2 * (1 - k / (lag + 1)) * g(k);
  return v > 0 ? m / Math.sqrt(v / n) : NaN;
}
const bp = (v: number) => Math.round(v * 1e5) / 10, r2 = (v: number) => Math.round(v * 100) / 100;

/** % distance from the MA per name (shared by both modes). */
function distFor(type: MaType, len: number): (number | null)[][] {
  const ma = tks.map((tk) => maSeries(tk, type, len));
  return tks.map((tk, k) => {
    const d = new Array<number | null>(N).fill(null);
    for (let i = 0; i < N; i++) { const c = tk.close[i], m = ma[k][i]; if (c != null && m != null && m > 0) d[i] = (c / m - 1) * 100; }
    return d;
  });
}

// ── Market regime (optional): REGIME=<market.json> REGIME_SYM=VNQ|SPY ──
// ADX(14) — lib/indicators.computeADX (Wilder, the Charts ADX) — on the market's
// dividend-adjusted OHLC at the study's bar frequency (daily for D / DW, completed
// ISO weeks for W). Known at the signal bar's close, so no look-ahead.
//   slope: rising (trending) when ADX(t) > ADX(t − K), falling (mean-reverting) when lower;
//          K = 5 bars on daily, 1 bar on weekly.
//   level: strong trend ADX ≥ 25, weak / no trend ADX < 20.
const REG_FILE = process.env.REGIME ?? "", REG_SYM = (process.env.REGIME_SYM ?? "VNQ").toUpperCase();
const regSlope = new Int8Array(N), regLevel = new Int8Array(N), regMktQ = new Int8Array(N).fill(-1);
let regimeMeta: any = null;
if (REG_FILE) {
  const m = JSON.parse(fs.readFileSync(REG_FILE, "utf8"))[REG_SYM];
  if (!m) throw new Error(`no ${REG_SYM} in ${REG_FILE}`);
  let bars: OhlcBar[] = [];
  for (let k = 0; k < m.dates.length; k++) {
    const c = m.c[k], a = m.a[k];
    if (!(c > 0) || !(a > 0)) continue;
    const f = a / c;
    bars.push({ time: m.dates[k], open: (m.o[k] > 0 ? m.o[k] : c) * f, high: (m.h[k] > 0 ? m.h[k] : c) * f, low: (m.l[k] > 0 ? m.l[k] : c) * f, close: a });
  }
  if (FREQ === "W") {
    const wk: OhlcBar[] = [];
    for (const b of bars) {
      const key = isoWeekOf(b.time), last = wk[wk.length - 1];
      if (!last || last.time !== key) wk.push({ ...b, time: key });
      else { last.high = Math.max(last.high, b.high); last.low = Math.min(last.low, b.low); last.close = b.close; }
    }
    bars = wk; // a running (unfinished) last week is not on the W axis, so it never labels a sample
  }
  const adxAxis = new Array<number | null>(N).fill(null);
  for (const p of computeADX(bars, 14).adx) { const i = idxOf.get(p.time); if (i != null) adxAxis[i] = p.value; }
  const K = FREQ === "W" ? 1 : 5;
  for (let i = 0; i < N; i++) {
    const a = adxAxis[i];
    if (a == null) continue;
    regLevel[i] = a >= 25 ? 1 : a < 20 ? -1 : 0;
    const b = i >= K ? adxAxis[i - K] : null;
    if (b != null) regSlope[i] = a > b ? 1 : a < b ? -1 : 0;
  }
  // Market HARSI RSI quintile vs its own history (same rule as the names).
  const hr = harsiCompute(bars.map((b) => b.close), bars.map((b) => b.high), bars.map((b) => b.low));
  const mq = quintiles(hr.rsi);
  bars.forEach((b, k) => { const i = idxOf.get(b.time); if (i != null && mq[k] != null) regMktQ[i] = mq[k] as number; });
  regimeMeta = { symbol: REG_SYM, adxPeriod: 14, slopeBars: K, harsiQuintileBurnIn: H_MIN };
}
const REGIMES: [string, (t: number) => boolean][] = [
  ["rising", (t) => regSlope[t] === 1], ["falling", (t) => regSlope[t] === -1],
  ["strong", (t) => regLevel[t] === 1], ["weak", (t) => regLevel[t] === -1],
  ...[0, 1, 2, 3, 4].map((q) => [`mktHarsiQ${q + 1}`, (t: number) => regMktQ[t] === q] as [string, (t: number) => boolean]),
];
/** a − b for two spread summaries, with a t from their Newey-West standard errors. */
function diffOf(a: any, b: any) {
  if (!a || !b || a.spreadBp == null || b.spreadBp == null || !a.t || !b.t) return null;
  const se = Math.sqrt((a.spreadBp / a.t) ** 2 + (b.spreadBp / b.t) ** 2);
  return { bp: r2(a.spreadBp - b.spreadBp), t: se > 0 ? r2((a.spreadBp - b.spreadBp) / se) : null };
}
/** Split a per-bar series by market regime and summarise each part; adds rising − falling and Q5 − Q1. */
function byRegime<P extends { t: number }>(ser: P[], f: (s: P[]) => any): any {
  if (!REG_FILE) return null;
  const out: any = Object.fromEntries(REGIMES.map(([name, ok]) => [name, f(ser.filter((p) => ok(p.t)))]));
  out.risingMinusFalling = diffOf(out.rising, out.falling);
  out.mktHarsiQ5minusQ1 = diffOf(out.mktHarsiQ5, out.mktHarsiQ1);
  return out;
}
if (REG_FILE) {
  const share = (ok: (t: number) => boolean) => r2(samples.filter(ok).length / samples.length * 100);
  regimeMeta.samplePct = Object.fromEntries(REGIMES.map(([n, ok]) => [n, share(ok)]));
  console.log(`regime ${REG_SYM} ADX(14): % of samples ${JSON.stringify(regimeMeta.samplePct)}`);
}

// ── MODE "returns": distance × trailing-return interaction, several lookbacks ──
// Pairs with BOTH legs above the MA and a distance gap ≥ 3 pp ("one is way more
// above"): long the MORE extended leg, bucketed by how its trailing return compares
// with the other leg's (Δret = ret(extended) − ret(other), in pp). Lookbacks 1/3/6/12
// months and 12-1 (12 months skipping the latest month). Plus a per-day
// cross-sectional regression (Fama-MacBeth) of next return on z(dist) + z(ret_L).
// Run: npx tsx scripts/study-ma-pairs.ts <prices> <out> D|W|DW returns
if ((process.argv[5] ?? "").toLowerCase() === "returns") {
  const LBS = FREQ === "W"
    ? [{ name: "1M", L: 4, skip: 0 }, { name: "3M", L: 13, skip: 0 }, { name: "6M", L: 26, skip: 0 }, { name: "12M", L: 52, skip: 0 }, { name: "12-1M", L: 52, skip: 4 }]
    : [{ name: "1M", L: 21, skip: 0 }, { name: "3M", L: 63, skip: 0 }, { name: "6M", L: 126, skip: 0 }, { name: "12M", L: 252, skip: 0 }, { name: "12-1M", L: 252, skip: 21 }];
  const MAS_R: [MaType, number][] = FREQ === "D" ? [["SMA", 50], ["EMA", 50], ["SMA", 200]] : FREQ === "W" ? [["EMA", 10], ["EMA", 20], ["EMA", 40]] : [["SMA", 10], ["EMA", 10], ["EMA", 20]];
  const GAP = 3;
  const BUCKETS = ["ext much worse (Δ≤−10)", "ext worse (−10<Δ≤−2)", "similar (|Δ|<2)", "ext better (2≤Δ<10)", "ext much better (Δ≥10)"];
  const bucketOf = (d: number) => (d <= -10 ? 0 : d <= -2 ? 1 : d < 2 ? 2 : d < 10 ? 3 : 4);
  const ret = LBS.map((lb) => tks.map((tk) => {
    const r = new Array<number | null>(N).fill(null);
    for (let i = lb.L; i < N; i++) { const a = tk.close[i - lb.L], b = tk.close[i - lb.skip]; if (a != null && b != null) r[i] = (b / a - 1) * 100; }
    return r;
  }));
  type Pt = { t: number; s: number; w: number; n: number };
  const summ = (ser: Pt[], h: number) => {
    if (ser.length < 50) return null;
    const s = ser.map((x) => x.s), e = ser.filter((x) => x.t < HALF).map((x) => x.s), l = ser.filter((x) => x.t >= HALF).map((x) => x.s);
    return { spreadBp: bp(mean(s)), t: r2(nwT(s, h)), pairWin: r2(mean(ser.map((x) => x.w)) * 100), pairsPerDay: Math.round(mean(ser.map((x) => x.n))), days: ser.length,
      early: e.length > 20 ? bp(mean(e)) : null, earlyT: e.length > 20 ? r2(nwT(e, h)) : null, late: l.length > 20 ? bp(mean(l)) : null, lateT: l.length > 20 ? r2(nwT(l, h)) : null };
  };
  /** OLS of y on z(x1), z(x2) (+ intercept); coefficients = return per 1 sd. Also y on z(x2) alone. */
  const fm2 = (y: number[], x1: number[], x2: number[]) => {
    const z = (v: number[]) => { const m = mean(v), s = Math.sqrt(mean(v.map((x) => (x - m) ** 2))) || 1; return v.map((x) => (x - m) / s); };
    const a = z(x1), b = z(x2), my = mean(y), yc = y.map((v) => v - my);
    const saa = mean(a.map((v) => v * v)), sbb = mean(b.map((v) => v * v)), sab = mean(a.map((v, i) => v * b[i]));
    const say = mean(a.map((v, i) => v * yc[i])), sby = mean(b.map((v, i) => v * yc[i])), det = saa * sbb - sab * sab;
    if (!(det > 1e-9)) return null;
    return { dist: (sbb * say - sab * sby) / det, ret: (saa * sby - sab * say) / det, retAlone: sby / sbb, distAlone: say / saa };
  };
  const out: any[] = [];
  for (const [type, len] of MAS_R) {
    const dist = distFor(type, len);
    for (const h of HS) {
      const F = fwd[h];
      const ser = LBS.map(() => BUCKETS.map(() => [] as Pt[]));
      const momSer = LBS.map(() => [] as Pt[]);
      const newFm = () => ({ t: [] as number[], d: [] as number[], r: [] as number[], rA: [] as number[], dA: [] as number[] });
      const fmAcc = LBS.map(() => ({ all: newFm(), above: newFm() }));
      for (const t of samples) {
        const live: number[] = [];
        for (let k = 0; k < T; k++) if (dist[k][t] != null && F[k][t] != null) live.push(k);
        if (live.length < 15) continue;
        const day = LBS.map(() => BUCKETS.map(() => ({ s: 0, w: 0, n: 0 })));
        const dayMom = LBS.map(() => ({ s: 0, w: 0, n: 0 }));
        for (let x = 0; x < live.length; x++) {
          const a = live[x], da = dist[a][t] as number;
          if (!(da > 0)) continue;
          for (let y = x + 1; y < live.length; y++) {
            const b = live[y], db = dist[b][t] as number;
            if (!(db > 0) || Math.abs(da - db) < GAP) continue;
            const [hi, lo] = da > db ? [a, b] : [b, a];
            const sp = (F[hi][t] as number) - (F[lo][t] as number);
            for (let li = 0; li < LBS.length; li++) {
              const rh = ret[li][hi][t], rl = ret[li][lo][t];
              if (rh == null || rl == null) continue;
              const dlt = rh - rl, c = day[li][bucketOf(dlt)];
              c.s += sp; c.n++; if (sp > 0) c.w++;
              if (dlt !== 0) { const m = dayMom[li], ms = dlt > 0 ? sp : -sp; m.s += ms; m.n++; if (ms > 0) m.w++; }
            }
          }
        }
        for (let li = 0; li < LBS.length; li++) {
          for (let bi = 0; bi < BUCKETS.length; bi++) { const c = day[li][bi]; if (c.n) ser[li][bi].push({ t, s: c.s / c.n, w: c.w / c.n, n: c.n }); }
          const m = dayMom[li]; if (m.n) momSer[li].push({ t, s: m.s / m.n, w: m.w / m.n, n: m.n });
          for (const which of ["all", "above"] as const) {
            const rows = live.filter((k) => ret[li][k][t] != null && (which === "all" || (dist[k][t] as number) > 0));
            if (rows.length < 15) continue;
            const r = fm2(rows.map((k) => F[k][t] as number), rows.map((k) => dist[k][t] as number), rows.map((k) => ret[li][k][t] as number));
            if (r) { const A = fmAcc[li][which]; A.t.push(t); A.d.push(r.dist); A.r.push(r.ret); A.rA.push(r.retAlone); A.dA.push(r.distAlone); }
          }
        }
      }
      LBS.forEach((lb, li) => {
        const fmS = (A: ReturnType<typeof newFm>, ok: (t: number) => boolean = () => true) => {
          const ix = A.t.map((t, i) => (ok(t) ? i : -1)).filter((i) => i >= 0);
          if (ix.length <= 50) return null;
          const pick = (v: number[]) => ix.map((i) => v[i]);
          const d = pick(A.d), r = pick(A.r), rA = pick(A.rA), dA = pick(A.dA);
          return { distGivenRet: bp(mean(d)), distGivenRetT: r2(nwT(d, h)), retGivenDist: bp(mean(r)), retGivenDistT: r2(nwT(r, h)), retAlone: bp(mean(rA)), retAloneT: r2(nwT(rA, h)), distAlone: bp(mean(dA)), distAloneT: r2(nwT(dA, h)), days: ix.length };
        };
        out.push({ type, len, h, lookback: lb.name,
          buckets: BUCKETS.map((name, bi) => ({ name, ...(summ(ser[li][bi], h) ?? {}), regime: byRegime(ser[li][bi], (x) => summ(x, h)) })),
          momentumBothAbove: summ(momSer[li], h), momentumRegime: byRegime(momSer[li], (x) => summ(x, h)),
          fmAll: fmS(fmAcc[li].all), fmAboveOnly: fmS(fmAcc[li].above),
          fmAllRegime: REG_FILE ? Object.fromEntries(REGIMES.map(([n, ok]) => [n, fmS(fmAcc[li].all, ok)])) : null });
      });
    }
    console.log(`returns mode: done ${type}${len}`);
  }
  fs.writeFileSync(OUT, JSON.stringify({ meta: { mode: "returns", freq: FREQ, unit: CFG.unit, names: T, pairs: NP, samples: samples.length, horizons: HS, gapPp: GAP, lookbacks: LBS, regime: regimeMeta }, results: out }));
  console.log(`wrote ${OUT}: ${out.length} cells`);
  process.exit(0);
}

// ── MODE "pct": distance-from-MA PERCENTILES × which side of the MA each leg is on ──
// For SMA / EMA / WMA / DEMA × 5 lengths: each leg's % distance from its MA, ranked
// against that name's OWN history (expanding window, midrank — the method of
// lib/harsiDeciles.ownHistoryDeciles, unbinned; burn-in 252 daily / 52 weekly bars).
// Rule P: long the leg with the HIGHER distance percentile, short the other.
// Rule D: long the leg with the higher RAW distance (the earlier studies' ranking).
// Split by side — both above / both below / one above one below — and by the
// legs' percentile quintiles (long leg's quintile ≥ short leg's: a 15-cell triangle).
// Run: npx tsx scripts/study-ma-pairs.ts <prices> <out> D|W|DW pct
if ((process.argv[5] ?? "").toLowerCase() === "pct") {
  const TYPES: MaType[] = ["SMA", "EMA", "WMA", "DEMA"];
  const LENS_P = FREQ === "D" ? [10, 20, 50, 100, 200] : [10, 20, 30, 40, 50];
  const MINH = FREQ === "W" ? 52 : 252;
  const SIDES = ["both above", "both below", "one above, one below"];
  const ownPct = (v: (number | null)[], minHistory: number): (number | null)[] => {
    const vals = v.filter((x): x is number => x != null && Number.isFinite(x));
    const sorted = Array.from(new Set(vals)).sort((a, b) => a - b);
    const m = sorted.length, tree = new Int32Array(m + 1);
    const rankOf = (x: number) => { let lo = 0, hi = m - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < x) lo = mid + 1; else hi = mid; } return lo + 1; };
    const add = (r: number) => { for (; r <= m; r += r & -r) tree[r]++; };
    const prefix = (r: number) => { let s = 0; for (; r > 0; r -= r & -r) s += tree[r]; return s; };
    const out: (number | null)[] = new Array(v.length).fill(null);
    let count = 0;
    for (let i = 0; i < v.length; i++) {
      const x = v[i];
      if (x == null || !Number.isFinite(x)) continue;
      const r = rankOf(x); add(r); count++;
      if (count < minHistory) continue;
      const below = prefix(r - 1), atOrBelow = prefix(r);
      out[i] = (below + (atOrBelow - below) / 2) / count;
    }
    return out;
  };
  const qOf = (p: number) => Math.min(4, Math.floor(p * 5));
  const summ = (ser: DayPt[], h: number) => {
    if (ser.length < 50) return null;
    const s = ser.map((x) => x.s), e = ser.filter((x) => x.t < HALF).map((x) => x.s), l = ser.filter((x) => x.t >= HALF).map((x) => x.s);
    return { spreadBp: bp(mean(s)), t: r2(nwT(s, h)), pairWin: r2(mean(ser.map((x) => x.w)) * 100), pairsPerDay: Math.round(mean(ser.map((x) => x.n))), days: ser.length,
      early: e.length > 20 ? bp(mean(e)) : null, earlyT: e.length > 20 ? r2(nwT(e, h)) : null, late: l.length > 20 ? bp(mean(l)) : null, lateT: l.length > 20 ? r2(nwT(l, h)) : null };
  };
  type C = { s: number; w: number; n: number };
  const out: any[] = [];
  for (const type of TYPES) for (const len of LENS_P) {
    const dist = distFor(type, len);
    const pct = dist.map((d) => ownPct(d, MINH));
    const acc = HS.map(() => ({ sideP: SIDES.map(() => [] as DayPt[]), sideD: SIDES.map(() => [] as DayPt[]), allP: [] as DayPt[], allD: [] as DayPt[], grid: Array.from({ length: 25 }, () => [] as DayPt[]) }));
    for (const t of samples) {
      const live: number[] = [];
      for (let k = 0; k < T; k++) if (pct[k][t] != null && dist[k][t] != null && dist[k][t] !== 0) live.push(k);
      if (live.length < 15) continue;
      const day = HS.map(() => ({ sideP: SIDES.map((): C => ({ s: 0, w: 0, n: 0 })), sideD: SIDES.map((): C => ({ s: 0, w: 0, n: 0 })), allP: { s: 0, w: 0, n: 0 } as C, allD: { s: 0, w: 0, n: 0 } as C, grid: Array.from({ length: 25 }, (): C => ({ s: 0, w: 0, n: 0 })) }));
      const put = (c: C, sp: number) => { c.s += sp; c.n++; if (sp > 0) c.w++; };
      for (let x = 0; x < live.length; x++) {
        const a = live[x], da = dist[a][t] as number, pa = pct[a][t] as number;
        for (let y = x + 1; y < live.length; y++) {
          const b = live[y], db = dist[b][t] as number, pb = pct[b][t] as number;
          const side = da > 0 && db > 0 ? 0 : da < 0 && db < 0 ? 1 : 2;
          const longP = pa > pb ? a : pa < pb ? b : -1, longD = da > db ? a : da < db ? b : -1;
          const cell = longP < 0 ? -1 : (longP === a ? qOf(pa) * 5 + qOf(pb) : qOf(pb) * 5 + qOf(pa));
          for (let hi = 0; hi < HS.length; hi++) {
            const F = fwd[HS[hi]], fa = F[a][t], fb = F[b][t];
            if (fa == null || fb == null) continue;
            const D = day[hi];
            if (longP >= 0) { const sp = longP === a ? fa - fb : fb - fa; put(D.sideP[side], sp); put(D.allP, sp); put(D.grid[cell], sp); }
            if (longD >= 0) { const sp = longD === a ? fa - fb : fb - fa; put(D.sideD[side], sp); put(D.allD, sp); }
          }
        }
      }
      for (let hi = 0; hi < HS.length; hi++) {
        const D = day[hi], A = acc[hi], push = (arr: DayPt[], c: C) => { if (c.n) arr.push({ t, s: c.s / c.n, w: c.w / c.n, n: c.n }); };
        D.sideP.forEach((c, i) => push(A.sideP[i], c)); D.sideD.forEach((c, i) => push(A.sideD[i], c));
        push(A.allP, D.allP); push(A.allD, D.allD); D.grid.forEach((c, i) => push(A.grid[i], c));
      }
    }
    HS.forEach((h, hi) => {
      const A = acc[hi];
      out.push({ type, len, h,
        allP: summ(A.allP, h), allD: summ(A.allD, h),
        sideP: SIDES.map((name, i) => ({ name, ...(summ(A.sideP[i], h) ?? {}) })),
        sideD: SIDES.map((name, i) => ({ name, ...(summ(A.sideD[i], h) ?? {}) })),
        grid: A.grid.map((ser, i) => ({ qLong: Math.floor(i / 5) + 1, qShort: (i % 5) + 1, ...(summ(ser, h) ?? {}) })).filter((c) => c.qLong >= c.qShort),
      });
    });
    console.log(`pct mode: done ${type}${len}`);
  }
  fs.writeFileSync(OUT, JSON.stringify({ meta: { mode: "pct", freq: FREQ, unit: CFG.unit, names: T, pairs: NP, samples: samples.length, horizons: HS, types: TYPES, lens: LENS_P, pctBurnIn: MINH, sides: SIDES }, results: out }));
  console.log(`wrote ${OUT}: ${out.length} cells`);
  process.exit(0);
}

const RULES = ["R1_bothAbove_longMoreExtended", "R1b_10plus_vs_2to4_longExtended", "R1c_all_longMoreExtended",
  "R2_sameMomentum_bothAbove_longNearerMA", "R3_bothAbove_longOldCross_vs_fresh", "R4_bothFlipGreen_longAboveMA",
  "R5_all_longStrongerTrailingReturn", "R6_long14dRatioWinner", "R7_long14wRatioWinner"] as const;
type Rule = typeof RULES[number];
type DayPt = { t: number; s: number; w: number; n: number };
// q[0..4]: pairs whose LONG leg's HARSI RSI is in own-history quintile Q1..Q5;
// g[0..2]: long leg's quintile minus short leg's: ≥ +2 (long hotter), −1..+1, ≤ −2 (long cooler).
// ps[0..3]: the pair's own ADX/ROC state seen from the LONG leg (PAIR_STATES order).
// w2[0..3]: weekly state (ROC sign) × daily state (ROC sign), W2_NAMES order; wd[0..15]: full
// weekly × daily 4 × 4 (PAIR_STATES order); mk[0..2]: MK_NAMES (marginals + strict combo).
interface Acc { series: DayPt[]; seriesSame: DayPt[]; q: DayPt[][]; g: DayPt[][]; ps: DayPt[][]; w2: DayPt[][]; wd: DayPt[][]; mk: DayPt[][]; pairSum: Float64Array; pairN: Uint32Array; pairWin: Uint32Array }
const HQ_GAPS = ["long leg hotter (≥ +2 quintiles)", "similar (±1)", "long leg cooler (≤ −2 quintiles)"];
const results: any[] = [];

// MAS="HMA:10,HMA:20,…" overrides the default MA list (type:length, comma-separated).
const MA_LIST: [MaType, number][] = process.env.MAS
  ? process.env.MAS.split(",").map((x) => { const [t, l] = x.split(":"); return [t.trim().toUpperCase() as MaType, Number(l)] as [MaType, number]; })
  : CFG.MAS;
for (const [type, len] of MA_LIST) {
  const ma = tks.map((tk) => maSeries(tk, type, len));
  const dist: (number | null)[][] = [], age: (number | null)[][] = [];
  for (let k = 0; k < T; k++) {
    const d = new Array<number | null>(N).fill(null), a = new Array<number | null>(N).fill(null);
    let run = 0, side = 0;
    for (let i = 0; i < N; i++) {
      const c = tks[k].close[i], m = ma[k][i];
      if (c == null || m == null || !(m > 0)) continue;
      d[i] = (c / m - 1) * 100;
      const s = c > m ? 1 : -1; if (s === side) run++; else { side = s; run = 1; } a[i] = s * run;
    }
    dist.push(d); age.push(a);
  }
  for (const h of HS) {
    const F = fwd[h];
    const acc = {} as Record<Rule, Acc>;
    for (const r of RULES) acc[r] = { series: [], seriesSame: [], q: [[], [], [], [], []], g: [[], [], []], ps: [[], [], [], []], w2: [[], [], [], []], wd: Array.from({ length: 16 }, () => []), mk: [[], [], []], pairSum: new Float64Array(NP), pairN: new Uint32Array(NP), pairWin: new Uint32Array(NP) };
    const cell = () => ({ s: 0, w: 0, n: 0 });
    for (const t of samples) {
      const live: number[] = [];
      for (let k = 0; k < T; k++) if (dist[k][t] != null && F[k][t] != null) live.push(k);
      if (live.length < 15) continue;
      const day = {} as Record<Rule, { s: number; w: number; n: number; ss: number; sw: number; sn: number; q: ReturnType<typeof cell>[]; g: ReturnType<typeof cell>[] }>;
      for (const r of RULES) day[r] = { s: 0, w: 0, n: 0, ss: 0, sw: 0, sn: 0, q: [cell(), cell(), cell(), cell(), cell()], g: [cell(), cell(), cell()], ps: [cell(), cell(), cell(), cell()], w2: [cell(), cell(), cell(), cell()], wd: Array.from({ length: 16 }, cell), mk: [cell(), cell(), cell()] };
      const add = (r: Rule, L: number, S: number, same: boolean) => {
        const sp = (F[L][t] as number) - (F[S][t] as number), d = day[r];
        d.s += sp; d.n++; if (sp > 0) d.w++;
        if (same) { d.ss += sp; d.sn++; if (sp > 0) d.sw++; }
        const qL = hq[L][t], qS = hq[S][t];
        if (qL != null) { const c = d.q[qL]; c.s += sp; c.n++; if (sp > 0) c.w++; }
        if (qL != null && qS != null) { const gap = qL - qS, c = d.g[gap >= 2 ? 0 : gap <= -2 ? 2 : 1]; c.s += sp; c.n++; if (sp > 0) c.w++; }
        const st = stateOf(L, S, t);
        if (st) { const c = d.ps[st - 1]; c.s += sp; c.n++; if (sp > 0) c.w++; }
        const ws = wStateOf(L, S, t);
        if (ws && st) {
          const put = (c: ReturnType<typeof cell>) => { c.s += sp; c.n++; if (sp > 0) c.w++; };
          const wUp = ws === 1 || ws === 3, dUp = st === 1 || st === 3;
          put(d.w2[(wUp ? 0 : 2) + (dUp ? 0 : 1)]);
          put(d.wd[(ws - 1) * 4 + (st - 1)]);
          if (wUp) put(d.mk[0]);
          if (!dUp) put(d.mk[1]);
          if (ws === 1 && !dUp) put(d.mk[2]);
        }
        const p = pairIdx(L, S), A = acc[r];
        A.pairSum[p] += L < S ? sp : -sp; A.pairN[p]++; if (sp > 0) A.pairWin[p]++;
      };
      for (let x = 0; x < live.length; x++) {
        const a = live[x], da = dist[a][t] as number;
        for (let y = x + 1; y < live.length; y++) {
          const b = live[y], db = dist[b][t] as number;
          const same = tks[a].group === tks[b].group;
          if (da !== db) {
            const [hi, lo] = da > db ? [a, b] : [b, a];
            add("R1c_all_longMoreExtended", hi, lo, same);
            if (da > 0 && db > 0) add("R1_bothAbove_longMoreExtended", hi, lo, same);
            const dh = Math.max(da, db), dl = Math.min(da, db);
            if (dh >= 10 && dl > 2 && dl <= 4) add("R1b_10plus_vs_2to4_longExtended", hi, lo, same);
            const pa = past[a][t], pb = past[b][t];
            if (da > 0 && db > 0 && pa != null && pb != null && Math.abs(pa - pb) <= CFG.MOM_TOL) add("R2_sameMomentum_bothAbove_longNearerMA", lo, hi, same);
          }
          const aa = age[a][t], ab = age[b][t];
          if (aa != null && ab != null && aa > 0 && ab > 0) {
            if (aa >= CFG.OLD && ab <= CFG.FRESH) add("R3_bothAbove_longOldCross_vs_fresh", a, b, same);
            else if (ab >= CFG.OLD && aa <= CFG.FRESH) add("R3_bothAbove_longOldCross_vs_fresh", b, a, same);
          }
          if (t - lastFlip[a][t] < CFG.FLIP_WIN && t - lastFlip[b][t] < CFG.FLIP_WIN && (da > 0) !== (db > 0)) {
            add("R4_bothFlipGreen_longAboveMA", da > 0 ? a : b, da > 0 ? b : a, same);
          }
          const pa = past[a][t], pb = past[b][t];
          if (pa != null && pb != null && pa !== pb) add("R5_all_longStrongerTrailingReturn", pa > pb ? a : b, pa > pb ? b : a, same);
          // R6 (no MA): long the leg winning the ratio's 14-bar move; its state is then
          // "trending up" (ADX rising) or "reversing up" (ADX falling) from the long side.
          const sAB = pairStateAB[pairIdx(a, b)][t];
          if (sAB) { const longA = sAB === 1 || sAB === 3; add("R6_long14dRatioWinner", longA ? a : b, longA ? b : a, same); }
          // R7 (no MA): long the leg winning the ratio's 14-WEEK move (last completed week).
          const wAB = HAS_WEEKLY && prevWeek[t] >= 0 ? wStateAB[pairIdx(a, b)][prevWeek[t]] : 0;
          if (wAB) { const longA = wAB === 1 || wAB === 3; add("R7_long14wRatioWinner", longA ? a : b, longA ? b : a, same); }
        }
      }
      for (const r of RULES) {
        const d = day[r];
        if (d.n) acc[r].series.push({ t, s: d.s / d.n, w: d.w / d.n, n: d.n });
        if (d.sn) acc[r].seriesSame.push({ t, s: d.ss / d.sn, w: d.sw / d.sn, n: d.sn });
        d.q.forEach((c, i) => { if (c.n) acc[r].q[i].push({ t, s: c.s / c.n, w: c.w / c.n, n: c.n }); });
        d.g.forEach((c, i) => { if (c.n) acc[r].g[i].push({ t, s: c.s / c.n, w: c.w / c.n, n: c.n }); });
        d.ps.forEach((c, i) => { if (c.n) acc[r].ps[i].push({ t, s: c.s / c.n, w: c.w / c.n, n: c.n }); });
        d.w2.forEach((c, i) => { if (c.n) acc[r].w2[i].push({ t, s: c.s / c.n, w: c.w / c.n, n: c.n }); });
        d.wd.forEach((c, i) => { if (c.n) acc[r].wd[i].push({ t, s: c.s / c.n, w: c.w / c.n, n: c.n }); });
        d.mk.forEach((c, i) => { if (c.n) acc[r].mk[i].push({ t, s: c.s / c.n, w: c.w / c.n, n: c.n }); });
      }
    }
    for (const r of RULES) {
      const A = acc[r];
      const summ = (ser: { t: number; s: number; w: number; n: number }[]) => {
        if (ser.length < 50) return null;
        const s = ser.map((x) => x.s), early = ser.filter((x) => x.t < HALF).map((x) => x.s), late = ser.filter((x) => x.t >= HALF).map((x) => x.s);
        return { spreadBp: bp(mean(s)), t: r2(nwT(s, h)), pairWin: r2(mean(ser.map((x) => x.w)) * 100), barsPos: r2(s.filter((v) => v > 0).length / s.length * 100),
          pairsPerBar: Math.round(mean(ser.map((x) => x.n))), bars: ser.length,
          early: early.length > 20 ? bp(mean(early)) : null, earlyT: early.length > 20 ? r2(nwT(early, h)) : null,
          late: late.length > 20 ? bp(mean(late)) : null, lateT: late.length > 20 ? r2(nwT(late, h)) : null };
      };
      // per-pair distribution (pairs that met the rule on ≥ 30 bars), spread in the rule's direction
      const per: { p: number; m: number; n: number; win: number }[] = [];
      for (let p = 0; p < NP; p++) if (A.pairN[p] >= 30) per.push({ p, m: A.pairSum[p] / A.pairN[p], n: A.pairN[p], win: A.pairWin[p] / A.pairN[p] });
      // pairSum is signed toward the lower index; re-sign to the rule direction via win share
      results.push({
        type, len, h, rule: r, all: summ(A.series), sameGroup: summ(A.seriesSame), regime: byRegime(A.series, summ),
        harsiLongLegQ: A.q.map((s, i) => ({ q: i + 1, ...(summ(s) ?? {}) })),
        harsiLongLegQ5minusQ1: diffOf(summ(A.q[4]), summ(A.q[0])),
        harsiGap: A.g.map((s, i) => ({ name: HQ_GAPS[i], ...(summ(s) ?? {}) })),
        pairState: A.ps.map((s, i) => ({ name: PAIR_STATES[i], ...(summ(s) ?? {}) })),
        combo2x2: HAS_WEEKLY ? A.w2.map((s, i) => ({ name: W2_NAMES[i], ...(summ(s) ?? {}) })) : null,
        comboMarginals: HAS_WEEKLY ? A.mk.map((s, i) => ({ name: MK_NAMES[i], ...(summ(s) ?? {}) })) : null,
        comboGrid: HAS_WEEKLY ? A.wd.map((s, i) => ({ weekly: PAIR_STATES[Math.floor(i / 4)], daily: PAIR_STATES[i % 4], ...(summ(s) ?? {}) })) : null,
        pairs: per.length ? {
          covered: per.length,
          pctPairsWinOver50: r2(per.filter((x) => x.win > 0.5).length / per.length * 100),
          medianPairWin: r2([...per.map((x) => x.win)].sort((a, b) => a - b)[Math.floor(per.length / 2)] * 100),
          pctPairsWin55: r2(per.filter((x) => x.win >= 0.55).length / per.length * 100),
          pctPairsWin45: r2(per.filter((x) => x.win <= 0.45).length / per.length * 100),
        } : null,
        topPairs: per.filter((x) => x.n >= 100).sort((a, b) => b.win - a.win).slice(0, 10).map((x) => ({ pair: pairName(x.p), win: r2(x.win * 100), n: x.n })),
      });
    }
  }
  console.log(`done ${type}${len}`);
}
function pairName(p: number): string {
  for (let a = 0; a < T; a++) { const rowLen = T - a - 1; if (p < rowLen) return `${tks[a].ticker}/${tks[a + 1 + p].ticker}`; p -= rowLen; }
  return "?";
}
fs.writeFileSync(OUT, JSON.stringify({ meta: { freq: FREQ, unit: CFG.unit, names: T, pairs: NP, bars: N, from: axis[0], to: axis[N - 1], samples: samples.length, horizons: HS, regime: regimeMeta, pairState: { adxPeriod: PS_LEN, rocPeriod: PS_LEN, adxSlopeBars: PS_LEN, states: PAIR_STATES } }, results }));
console.log(`wrote ${OUT}: ${results.length} cells`);
