// Pair Setups — leg-aware pair features + walk-forward model (docs/pair-setups-plan.md).
//
// The research behind every feature is docs/ma-extension-study-results.md (rev. 1–8):
// each pair {A, B} is described by both legs' own MA / percentile / HARSI state and by
// the pair ratio's daily and weekly ADX + ROC state; a per-horizon model learned
// walk-forward (past data only) turns those features into an expected pair spread.
//
// Pure (no DOM, no fetch): runs in a Web Worker, inline, and under tsx for the golden
// tests (scripts/test-pair-setups.ts). Uses the app's own indicator code so the numbers
// match the Charts: maEngine (MAs), indicators.computeADX (Wilder ADX), harsi (HARSI),
// completedWeeks (weekly bars + last-completed-week projection, no look-ahead).
//
// Antisymmetry: every feature is signed toward leg A and flips sign when the legs are
// swapped (f(B,A) = −f(A,B)); the model has no intercept, so the predicted edge does too.
import { type MaType } from "./maEngine";
import { computeMaByType, computeADX, harsiCompute } from "@/lib/engine/charts";
import { type OhlcBar } from "./indicators";
import { isoWeekOf, weeklyBarsFromDaily, projectCompletedWeeks } from "./completedWeeks";

// ─── Config ─────────────────────────────────────────────────────────────────

export interface SetupsCfg {
  /** Daily MA for "% from MA" (default EMA 50). */
  maDaily: { type: MaType; len: number };
  /** Weekly MA for daily-on-weekly "% from MA" (last COMPLETED week's MA; default EMA 20 w). */
  maWeekly: { type: MaType; len: number };
  /** ADX / ROC length for the pair states, in bars (daily) and weeks (weekly). */
  stateLen: number;
  /** Trailing return window for the momentum features (bars). */
  retLen: number;
  /** Own-history percentile burn-in (bars) for distance and daily HARSI quintiles. */
  pctBurnIn: number;
  /** Weekly HARSI quintile burn-in (weeks). */
  weeklyBurnIn: number;
  /** "One is way more above": distance gap (pp) for the extension × momentum features. */
  gapPp: number;
}
export const SETUPS_DEFAULTS: SetupsCfg = {
  maDaily: { type: "EMA", len: 50 },
  maWeekly: { type: "EMA", len: 20 },
  stateLen: 14,
  retLen: 63,
  pctBurnIn: 252,
  weeklyBurnIn: 52,
  gapPp: 3,
};

/** Horizons (trading days) the model is fit for: 1, 2 and 3 months. */
export const SETUPS_HORIZONS = [21, 42, 63] as const;
export const SETUPS_HORIZON_LABEL: Record<number, string> = { 21: "1M", 42: "2M", 63: "3M" };

// ─── Inputs ─────────────────────────────────────────────────────────────────

/** One name's dividend-adjusted daily bars on the run's date axis (NaN = no bar). */
export interface LegBars { o: Float64Array; h: Float64Array; l: Float64Array; c: Float64Array }

/** ISO-week index of every axis day (shared by every leg of a run). */
export interface WeekAxis { wkIdx: Int32Array; keys: string[] }
export function buildWeekAxis(dates: string[]): WeekAxis {
  const wkIdx = new Int32Array(dates.length), keys: string[] = [];
  for (let i = 0; i < dates.length; i++) {
    const k = isoWeekOf(dates[i]);
    if (!keys.length || keys[keys.length - 1] !== k) keys.push(k);
    wkIdx[i] = keys.length - 1;
  }
  return { wkIdx, keys };
}

// ─── Small helpers ──────────────────────────────────────────────────────────

const ok = (v: number) => Number.isFinite(v) && v > 0;

/** Indices where the leg has a full bar. */
function presentIdx(L: LegBars): number[] {
  const idx: number[] = [];
  for (let i = 0; i < L.c.length; i++) if (ok(L.c[i])) idx.push(i);
  return idx;
}

/** Expanding-window own-history percentile (midrank, 0..1) — the method of
 *  lib/harsiDeciles.ownHistoryDeciles, unbinned. NaN until `minHistory` values. */
export function ownHistoryPct(v: ArrayLike<number>, minHistory: number): Float64Array {
  const n = v.length, out = new Float64Array(n).fill(NaN);
  const vals: number[] = [];
  for (let i = 0; i < n; i++) if (Number.isFinite(v[i])) vals.push(v[i]);
  const sorted = Array.from(new Set(vals)).sort((a, b) => a - b);
  const m = sorted.length, tree = new Int32Array(m + 1);
  const rankOf = (x: number) => { let lo = 0, hi = m - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < x) lo = mid + 1; else hi = mid; } return lo + 1; };
  let count = 0;
  for (let i = 0; i < n; i++) {
    const x = v[i];
    if (!Number.isFinite(x)) continue;
    const r = rankOf(x);
    for (let k = r; k <= m; k += k & -k) tree[k]++;
    count++;
    if (count < minHistory) continue;
    let below = 0, atOrBelow = 0;
    for (let k = r - 1; k > 0; k -= k & -k) below += tree[k];
    for (let k = r; k > 0; k -= k & -k) atOrBelow += tree[k];
    out[i] = (below + (atOrBelow - below) / 2) / count;
  }
  return out;
}
const quintileOf = (p: number) => (Number.isFinite(p) ? Math.min(4, Math.floor(p * 5)) : -1);

/** The app's ratio bar (lib/mtfData.ratioOhlc, copied: mtfData imports browser-only modules). */
export function ratioOhlc(ao: number, ah: number, al: number, ac: number, bo: number, bh: number, bl: number, bc: number): { o: number; h: number; l: number; c: number } | null {
  if (!(ao > 0) || !(ah > 0) || !(al > 0) || !(ac > 0)) return null;
  if (!(bo > 0) || !(bh > 0) || !(bl > 0) || !(bc > 0)) return null;
  const o = ao / bo, c = ac / bc;
  return { o, h: Math.max(o, c, ah / bh), l: Math.min(o, c, al / bl), c };
}

/** 1 trending up · 2 trending down · 3 reversing up · 4 reversing down · 0 unknown —
 *  ADX(len) now vs `len` bars earlier × ROC(len) sign, over the given ratio bars. */
function stateSeries(bars: OhlcBar[], ix: number[], outLen: number, len: number): Int8Array {
  const out = new Int8Array(outLen);
  const adx = computeADX(bars, len).adx;
  if (!adx.length) return out;
  const off = bars.findIndex((b) => b.time === adx[0].time); // adx[j] ↔ bars[j + off]
  for (let j = len; j < adx.length; j++) {
    const k = j + off;
    if (k - len < 0) continue;
    const dA = adx[j].value - adx[j - len].value, roc = bars[k].close / bars[k - len].close - 1;
    if (dA === 0 || roc === 0 || !Number.isFinite(dA) || !Number.isFinite(roc)) continue;
    out[ix[k]] = dA > 0 ? (roc > 0 ? 1 : 2) : roc > 0 ? 3 : 4;
  }
  return out;
}

// ─── Per-leg preparation ────────────────────────────────────────────────────

/** Everything the features need about one leg, aligned to the run's axis. */
export interface LegPrep {
  /** % distance of the close from the daily MA. */
  distD: Float64Array;
  /** % distance of the daily close from the last completed week's weekly MA. */
  distW: Float64Array;
  /** Own-history percentile (0..1) of distD. */
  pctD: Float64Array;
  /** Trailing `retLen`-bar return, %. */
  ret: Float64Array;
  /** Daily HARSI RSI own-history quintile 0..4 (−1 = none). */
  hqD: Int8Array;
  /** Weekly HARSI RSI quintile of the last completed week (−1 = none). */
  hqW: Int8Array;
  /** Weekly OHLC on the week axis (for the pair's weekly ratio bars). */
  wk: { o: Float64Array; h: Float64Array; l: Float64Array; c: Float64Array };
}

export function prepareLeg(dates: string[], L: LegBars, weeks: WeekAxis, cfg: SetupsCfg = SETUPS_DEFAULTS): LegPrep {
  const N = dates.length, NW = weeks.keys.length;
  const idx = presentIdx(L);
  const c = idx.map((i) => L.c[i]);
  const h = idx.map((i) => (ok(L.h[i]) ? L.h[i] : L.c[i]));
  const l = idx.map((i) => (ok(L.l[i]) ? L.l[i] : L.c[i]));
  const back = (vals: ArrayLike<number | null>, fill = NaN) => { const out = new Float64Array(N).fill(fill); idx.forEach((i, k) => { const v = vals[k]; out[i] = v == null || !Number.isFinite(v) ? NaN : v; }); return out; };

  // daily MA distance
  const maD = computeMaByType(c, cfg.maDaily.len, cfg.maDaily.type, { highs: h, lows: l });
  const distD = new Float64Array(N).fill(NaN);
  idx.forEach((i, k) => { const m = maD[k]; if (m != null && m > 0) distD[i] = (c[k] / m - 1) * 100; });
  // weekly MA (last completed week) distance — same projection rule as the Charts
  const wkd = weeklyBarsFromDaily(idx.map((i) => dates[i]), c, h, l);
  const maW = projectCompletedWeeks(computeMaByType(wkd.closes, cfg.maWeekly.len, cfg.maWeekly.type, { highs: wkd.highs, lows: wkd.lows }), wkd);
  const distW = new Float64Array(N).fill(NaN);
  idx.forEach((i, k) => { const m = maW[k]; if (m != null && m > 0) distW[i] = (c[k] / m - 1) * 100; });
  // own-history distance percentile
  const pctD = ownHistoryPct(distD, cfg.pctBurnIn);
  // trailing return
  const ret = new Float64Array(N).fill(NaN);
  for (let k = cfg.retLen; k < idx.length; k++) ret[idx[k]] = (c[k] / c[k - cfg.retLen] - 1) * 100;
  // daily HARSI quintile (own history)
  const hd = harsiCompute(c, h, l);
  const hpD = ownHistoryPct(back(hd.rsi), cfg.pctBurnIn);
  const hqD = new Int8Array(N).fill(-1);
  for (let i = 0; i < N; i++) hqD[i] = quintileOf(hpD[i]);
  // weekly HARSI quintile, projected to the days of the FOLLOWING week
  const hw = harsiCompute(wkd.closes, wkd.highs, wkd.lows);
  const hpW = ownHistoryPct(hw.rsi.map((v) => (v == null ? NaN : v)), cfg.weeklyBurnIn);
  const projW = projectCompletedWeeks(Array.from(hpW), wkd);
  const hqW = new Int8Array(N).fill(-1);
  idx.forEach((i, k) => { const v = projW[k]; hqW[i] = v == null ? -1 : quintileOf(v); });
  // weekly OHLC on the global week axis (pair weekly ratio bars)
  const wo = new Float64Array(NW).fill(NaN), wh = new Float64Array(NW).fill(NaN), wl = new Float64Array(NW).fill(NaN), wc = new Float64Array(NW).fill(NaN);
  for (const i of idx) {
    const w = weeks.wkIdx[i];
    if (!Number.isFinite(wo[w])) { wo[w] = ok(L.o[i]) ? L.o[i] : L.c[i]; wh[w] = ok(L.h[i]) ? L.h[i] : L.c[i]; wl[w] = ok(L.l[i]) ? L.l[i] : L.c[i]; }
    else { wh[w] = Math.max(wh[w], ok(L.h[i]) ? L.h[i] : L.c[i]); wl[w] = Math.min(wl[w], ok(L.l[i]) ? L.l[i] : L.c[i]); }
    wc[w] = L.c[i];
  }
  return { distD, distW, pctD, ret, hqD, hqW, wk: { o: wo, h: wh, l: wl, c: wc } };
}

/** Market HARSI RSI own-history quintile per axis day (daily bars; −1 = none). */
export function marketHarsiQuintile(L: LegBars, cfg: SetupsCfg = SETUPS_DEFAULTS): Int8Array {
  const N = L.c.length, idx = presentIdx(L);
  const c = idx.map((i) => L.c[i]), h = idx.map((i) => (ok(L.h[i]) ? L.h[i] : L.c[i])), l = idx.map((i) => (ok(L.l[i]) ? L.l[i] : L.c[i]));
  const r = harsiCompute(c, h, l);
  const p = ownHistoryPct(r.rsi.map((v) => (v == null ? NaN : v)), cfg.pctBurnIn);
  const out = new Int8Array(N).fill(-1);
  idx.forEach((i, k) => { out[i] = quintileOf(p[k]); });
  return out;
}

// ─── Pair states ────────────────────────────────────────────────────────────

/** Daily state of A/B and B/A per axis day; weekly state of the last completed week. */
export interface PairState { dAB: Int8Array; dBA: Int8Array; wAB: Int8Array; wBA: Int8Array }

export function pairState(dates: string[], A: LegBars, B: LegBars, pa: LegPrep, pb: LegPrep, weeks: WeekAxis, cfg: SetupsCfg = SETUPS_DEFAULTS): PairState {
  const N = dates.length, NW = weeks.keys.length;
  const daily = (X: LegBars, Y: LegBars) => {
    const bars: OhlcBar[] = [], ix: number[] = [];
    for (let i = 0; i < N; i++) {
      const r = ratioOhlc(X.o[i], X.h[i], X.l[i], X.c[i], Y.o[i], Y.h[i], Y.l[i], Y.c[i]);
      if (!r) continue;
      bars.push({ time: dates[i], open: r.o, high: r.h, low: r.l, close: r.c });
      ix.push(i);
    }
    return stateSeries(bars, ix, N, cfg.stateLen);
  };
  const weekly = (X: LegPrep, Y: LegPrep) => {
    const bars: OhlcBar[] = [], ix: number[] = [];
    for (let w = 0; w < NW; w++) {
      const r = ratioOhlc(X.wk.o[w], X.wk.h[w], X.wk.l[w], X.wk.c[w], Y.wk.o[w], Y.wk.h[w], Y.wk.l[w], Y.wk.c[w]);
      if (!r) continue;
      bars.push({ time: weeks.keys[w], open: r.o, high: r.h, low: r.l, close: r.c });
      ix.push(w);
    }
    const byWeek = stateSeries(bars, ix, NW, cfg.stateLen);
    const out = new Int8Array(N);
    for (let i = 0; i < N; i++) { const w = weeks.wkIdx[i] - 1; if (w >= 0) out[i] = byWeek[w]; }
    return out;
  };
  return { dAB: daily(A, B), dBA: daily(B, A), wAB: weekly(pa, pb), wBA: weekly(pb, pa) };
}

// ─── Features (signed toward leg A) ─────────────────────────────────────────

export const FEATURES = [
  { id: "aboveExt", label: "Both above the daily MA: long the more extended" },
  { id: "belowExt", label: "Both below the daily MA: long the less-below" },
  { id: "splitAbove", label: "One above, one below the daily MA: long the above leg" },
  { id: "dwAboveExt", label: "Both above the weekly MA (daily on weekly): long the more extended" },
  { id: "wTrend", label: "Pair trend over 14 weeks in this leg's favour" },
  { id: "dMove", label: "Pair move over 14 days in this leg's favour" },
  { id: "combo", label: "Weekly trend with this leg + 14-day pullback (opposite: fade the bounce)" },
  { id: "comboStrict", label: "Weekly trending up (ADX rising) + 14-day pullback" },
  { id: "bothQ1", label: "Both in their bottom distance quintile: long the less depressed" },
  { id: "q5VsLow", label: "Stretched (top quintile) vs depressed (bottom two): long the stretched" },
  { id: "extMomStrong", label: "More extended AND ≥ 10 pp better 3-month return" },
  { id: "extMomSimilar", label: "More extended with a similar 3-month return (± 2 pp)" },
  { id: "extMomWorse", label: "More extended with a worse 3-month return (≤ −2 pp)" },
  { id: "momentum", label: "Stronger 3-month return" },
  { id: "harsiDailyCool", label: "Daily HARSI cooler (lower own-history quintile)" },
  { id: "harsiWeeklyHot", label: "Weekly HARSI hotter (higher own-history quintile)" },
  { id: "momMktHot", label: "Stronger 3-month return × market HARSI hot (top two quintiles)" },
  { id: "momMktCold", label: "Stronger 3-month return × market HARSI washed out (bottom quintile)" },
] as const;
export type FeatureId = (typeof FEATURES)[number]["id"];
export const K = FEATURES.length;

const sgn = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0);

/**
 * Fill `out` (length K) with the pair's features at bar t, signed toward A; 0 where a
 * feature doesn't apply or data is missing. Returns how many features are non-zero.
 * `aIsLower` says whether A is the lower-indexed leg of the stored PairState (a/b).
 * `si` indexes the PairState arrays (default t; a run may keep states only at sample bars).
 */
export function pairFeatures(pa: LegPrep, pb: LegPrep, st: PairState, aIsLower: boolean, t: number, mktQ: Int8Array | null, cfg: SetupsCfg, out: Float64Array, si: number = t): number {
  out.fill(0);
  const dA = pa.distD[t], dB = pb.distD[t];
  if (Number.isFinite(dA) && Number.isFinite(dB) && dA !== 0 && dB !== 0) {
    const s = sgn(dA - dB);
    if (dA > 0 && dB > 0) out[0] = s;
    else if (dA < 0 && dB < 0) out[1] = s;
    else out[2] = dA > 0 ? 1 : -1;
    // extension × momentum (both above, gap ≥ gapPp)
    if (dA > 0 && dB > 0 && Math.abs(dA - dB) >= cfg.gapPp) {
      const rA = pa.ret[t], rB = pb.ret[t];
      if (Number.isFinite(rA) && Number.isFinite(rB)) {
        const ext = s; // +1 = A is the more extended leg
        const dRet = ext > 0 ? rA - rB : rB - rA; // extended leg's return minus the other's
        if (dRet >= 10) out[10] = ext;
        else if (Math.abs(dRet) < 2) out[11] = ext;
        else if (dRet <= -2) out[12] = ext;
      }
    }
  }
  const wA = pa.distW[t], wB = pb.distW[t];
  if (Number.isFinite(wA) && Number.isFinite(wB) && wA > 0 && wB > 0) out[3] = sgn(wA - wB);
  // Pair-state features, read from EACH leg's side and averaged — f = (g_A − g_B) / 2 —
  // so they are exactly antisymmetric even on the ~12 % of bars where ADX on B/A turns
  // on a different bar than ADX on A/B.
  const sideG = (ws: number, ds: number, g: number[]) => {
    g[0] = ws ? (ws === 1 || ws === 3 ? 1 : -1) : 0;
    g[1] = ds ? (ds === 1 || ds === 3 ? 1 : -1) : 0;
    g[2] = 0; g[3] = 0;
    if (ws && ds) {
      const wUp = ws === 1 || ws === 3, dUp = ds === 1 || ds === 3;
      if (wUp && !dUp) g[2] = 1; else if (!wUp && dUp) g[2] = -1; // combo / fade the bounce
      if (ws === 1 && !dUp) g[3] = 1; else if (ws === 2 && dUp) g[3] = -1; // strict: weekly TRENDING
    }
  };
  const gA = [0, 0, 0, 0], gB = [0, 0, 0, 0];
  sideG(aIsLower ? st.wAB[si] : st.wBA[si], aIsLower ? st.dAB[si] : st.dBA[si], gA);
  sideG(aIsLower ? st.wBA[si] : st.wAB[si], aIsLower ? st.dBA[si] : st.dAB[si], gB);
  for (let k = 0; k < 4; k++) out[4 + k] = (gA[k] - gB[k]) / 2;
  // distance percentile cells
  const pA = pa.pctD[t], pB = pb.pctD[t];
  if (Number.isFinite(pA) && Number.isFinite(pB) && pA !== pB) {
    const qA = quintileOf(pA), qB = quintileOf(pB);
    if (qA === 0 && qB === 0) out[8] = sgn(pA - pB);
    if (qA === 4 && qB <= 1) out[9] = 1;
    else if (qB === 4 && qA <= 1) out[9] = -1;
  }
  // momentum
  const rA = pa.ret[t], rB = pb.ret[t];
  if (Number.isFinite(rA) && Number.isFinite(rB) && rA !== rB) {
    const m = sgn(rA - rB);
    out[13] = m;
    if (mktQ && mktQ[t] >= 0) {
      if (mktQ[t] >= 3) out[16] = m;
      else if (mktQ[t] === 0) out[17] = m;
    }
  }
  // HARSI
  const hA = pa.hqD[t], hB = pb.hqD[t];
  if (hA >= 0 && hB >= 0 && hA !== hB) out[14] = (hB - hA) / 4; // + when A is cooler
  const hwA = pa.hqW[t], hwB = pb.hqW[t];
  if (hwA >= 0 && hwB >= 0 && hwA !== hwB) out[15] = (hwA - hwB) / 4; // + when A is hotter
  let nz = 0;
  for (let k = 0; k < K; k++) if (out[k] !== 0) nz++;
  return nz;
}

// ─── Model: per-date cross-sectional ridge, averaged walk-forward (Fama-MacBeth) ──

/** One rebalance date's pooled sufficient statistics (pairs with a known forward spread). */
export interface DateStats { t: number; n: number; xtx: Float64Array; xty: Float64Array }

/** Solve (XtX + λ·I) b = Xty (K×K, Gaussian elimination with partial pivoting). */
export function ridge(xtx: Float64Array, xty: Float64Array, lambda: number): Float64Array {
  const A = new Float64Array(K * (K + 1));
  for (let i = 0; i < K; i++) {
    for (let j = 0; j < K; j++) A[i * (K + 1) + j] = xtx[i * K + j] + (i === j ? lambda : 0);
    A[i * (K + 1) + K] = xty[i];
  }
  for (let col = 0; col < K; col++) {
    let piv = col;
    for (let r = col + 1; r < K; r++) if (Math.abs(A[r * (K + 1) + col]) > Math.abs(A[piv * (K + 1) + col])) piv = r;
    if (piv !== col) for (let j = 0; j <= K; j++) { const tmp = A[col * (K + 1) + j]; A[col * (K + 1) + j] = A[piv * (K + 1) + j]; A[piv * (K + 1) + j] = tmp; }
    const d = A[col * (K + 1) + col];
    if (Math.abs(d) < 1e-12) continue;
    for (let r = 0; r < K; r++) {
      if (r === col) continue;
      const f = A[r * (K + 1) + col] / d;
      if (f === 0) continue;
      for (let j = col; j <= K; j++) A[r * (K + 1) + j] -= f * A[col * (K + 1) + j];
    }
  }
  const b = new Float64Array(K);
  for (let i = 0; i < K; i++) { const d = A[i * (K + 1) + i]; b[i] = Math.abs(d) < 1e-12 ? 0 : A[i * (K + 1) + K] / d; }
  return b;
}

export interface SetupsModel {
  h: number;
  /** Prediction weights (shrunk Fama-MacBeth means), per feature. */
  w: Float64Array;
  /** Unshrunk mean coefficient and its Newey-West t, per feature. */
  mean: Float64Array;
  t: Float64Array;
  /** Rebalance dates the model was fit on, and the last of them. */
  nDates: number;
  lastTrainT: number;
}

/** Newey-West t of a mean over a series of per-date values (lag in dates). */
function nwT(x: number[], lag: number): number {
  const n = x.length;
  if (n < 6) return 0;
  const m = x.reduce((a, b) => a + b, 0) / n;
  const d = x.map((v) => v - m);
  const g = (k: number) => { let s = 0; for (let i = k; i < n; i++) s += d[i] * d[i - k]; return s / n; };
  let v = g(0);
  for (let k = 1; k <= lag; k++) v += 2 * (1 - k / (lag + 1)) * g(k);
  return v > 0 ? m / Math.sqrt(v / n) : 0;
}

/**
 * Fit the per-horizon model from per-date coefficients: each training date's ridge
 * solution b_d (λ per pair-weighted XtX), then the mean over dates with a Newey-West t
 * (lag = horizon in rebalance steps), shrunk toward 0 by t² / (t² + 1). Only dates whose
 * forward window ended on or before `asOf` may be passed in (the caller enforces it).
 */
export function fitModel(dates: DateStats[], h: number, stepBars: number, lambda = 0.05): SetupsModel {
  const coefs: Float64Array[] = [];
  for (const d of dates) {
    if (d.n < 30) continue;
    const xtx = new Float64Array(K * K), xty = new Float64Array(K);
    for (let i = 0; i < K * K; i++) xtx[i] = d.xtx[i] / d.n;
    for (let i = 0; i < K; i++) xty[i] = d.xty[i] / d.n;
    coefs.push(ridge(xtx, xty, lambda));
  }
  const mean = new Float64Array(K), t = new Float64Array(K), w = new Float64Array(K);
  const lag = Math.max(1, Math.ceil(h / stepBars));
  for (let k = 0; k < K; k++) {
    const xs = coefs.map((c) => c[k]);
    mean[k] = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
    t[k] = nwT(xs, lag);
    const t2 = t[k] * t[k];
    w[k] = mean[k] * (t2 / (t2 + 1));
  }
  return { h, w, mean, t, nDates: coefs.length, lastTrainT: dates.length ? dates[dates.length - 1].t : -1 };
}

/** Expected log spread (A over B) and each feature's contribution. */
export function predict(model: SetupsModel, f: Float64Array, contrib?: Float64Array): number {
  let e = 0;
  for (let k = 0; k < K; k++) { const c = model.w[k] * f[k]; e += c; if (contrib) contrib[k] = c; }
  return e;
}

/** Month-end rebalance indices on a daily axis (last bar of each calendar month). */
export function monthEnds(dates: string[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < dates.length; i++) if (i === dates.length - 1 || dates[i + 1].slice(0, 7) !== dates[i].slice(0, 7)) out.push(i);
  return out;
}
