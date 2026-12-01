// REIT × Treasury yield correlation (Macro → Yield Corr) — backend, folded into
// reit-viz from the former standalone app (/opt/reit-yc-backend, pm2 on :8091).
// The analytics are a straight port of its server.js; the UI is a native React
// page (client/src/pages/YieldCorrelation.tsx + pages/yieldcorr/).
//
// Data: data/yield-corr/data.json — { tickers, timeSeries: [{date, yield2y,
// yield5y, yield10y, realYield10y, breakeven10y, <TICKER>: adjClose, …}],
// startDate, endDate, dataPoints, lastUpdated }. Rebuilt daily in-process
// (buildYieldCorrData) from FRED yields + adjusted closes (FMP when FMP_API_KEY
// is set, else Yahoo). The dataset is re-read whenever the file changes.
//
// Endpoints (all GET unless noted):
//   /api/yc/dashboard?window=W&ticker=T   /api/yc/sector-heatmap   /api/yc/curve-ranking
//   /api/yc/data-freshness   /api/yc/spread-ta?spread=10y2y|5y2y|10y5y
//   /api/yc/health   POST /api/yc/refresh (rebuild data.json now)

import type { Express } from "express";
import fs from "fs";
import path from "path";
import https from "https";
import { execFileSync } from "child_process";
import { fetchYahooPrices } from "./yahooPrices";
import { DATA_MODES, modeDataDir, getActiveMode, onDataModeChanged, type DataMode } from "./dataMode";
import { classOverrideFor, classOverridesMtime, loadClassOverrides } from "./classificationOverrides";
import { barKey, barsFor, DAYS_PER_BAR, type BarMode } from "@shared/barMode";

// One dataset per data mode (data/modes/<mode>/yield-corr/) — the universe is
// that mode's workbook tickers.
const ycDir = (mode?: DataMode) => path.join(modeDataDir(mode), "yield-corr");
const dataPath = (mode?: DataMode) => path.join(ycDir(mode), "data.json");
const START_DATE = "2010-01-01";

export const YC_TICKERS = [
  // AVB + EQR merged into VMRK on 2026-08-17 (Yahoo carries VMRK's history back to 2010).
  "ADC", "AHR", "AKR", "AMH", "AMT", "APLE", "ARE", "BNL", "BRX", "BXP", "CCI", "CDP", "COLD", "CPT",
  "CTRE", "CUBE", "CUZ", "DEI", "DLR", "DOC", "DRH", "EGP", "ELS", "EPR", "EPRT", "EQIX", "ESRT", "ESS",
  "EXR", "FCPT", "FR", "FRT", "GLPI", "HIW", "HR", "HST", "INVH", "IRM", "IRT", "KIM", "KRC", "KRG", "LAMR",
  "LINE", "LXP", "MAA", "MAC", "MPT", "NHI", "NNN", "NSA", "NTST", "O", "OHI", "OUT", "PEB", "PECO", "PK",
  "PLD", "PSA", "REG", "REXR", "RHP", "RYN", "SBAC", "SBRA", "SKT", "SLG", "SMA", "SPG", "STAG", "SUI",
  "TRNO", "UDR", "VICI", "VMRK", "VNO", "VNQ", "VTR", "WELL", "WPC", "WY",
];

// ---------- Sector classifications (from the S&P REIT subindustry mapping) ----------
const SECTOR_MAP: Record<string, string> = {
  VMRK: "Residential", CPT: "Residential", ESS: "Residential",
  MAA: "Residential", UDR: "Residential", AMH: "Residential", INVH: "Residential",
  IRT: "Residential", ELS: "Residential", SUI: "Residential",
  BXP: "Office", CDP: "Office", CUZ: "Office", HIW: "Office", KRC: "Office",
  SLG: "Office", VNO: "Office", DEI: "Office", ESRT: "Office",
  ADC: "Retail", AKR: "Retail", BRX: "Retail", FRT: "Retail", KIM: "Retail",
  KRG: "Retail", MAC: "Retail", NNN: "Retail", O: "Retail", PECO: "Retail",
  REG: "Retail", SKT: "Retail", SPG: "Retail", EPRT: "Retail", FCPT: "Retail",
  NTST: "Retail",
  EGP: "Industrial", FR: "Industrial", PLD: "Industrial", REXR: "Industrial",
  STAG: "Industrial", TRNO: "Industrial", COLD: "Industrial",
  ARE: "Healthcare", DOC: "Healthcare", HR: "Healthcare", MPT: "Healthcare",
  NHI: "Healthcare", OHI: "Healthcare", SBRA: "Healthcare", VTR: "Healthcare",
  WELL: "Healthcare", CTRE: "Healthcare", AHR: "Healthcare",
  APLE: "Hotel", DRH: "Hotel", HST: "Hotel", PEB: "Hotel", PK: "Hotel",
  RHP: "Hotel", SMA: "Hotel",
  CUBE: "Self Storage", EXR: "Self Storage", PSA: "Self Storage", NSA: "Self Storage",
  AMT: "Towers", CCI: "Towers", SBAC: "Towers", DLR: "Data Center", EQIX: "Data Center",
  IRM: "Specialty", LAMR: "Specialty", OUT: "Specialty", VICI: "Specialty",
  GLPI: "Specialty", EPR: "Specialty", LXP: "Specialty", WPC: "Diversified",
  BNL: "Diversified", LINE: "Diversified",
  RYN: "Timber", WY: "Timber",
  VNQ: "Index",
};

type Num = number | null;
type Row = { date: string; yield2y: Num; yield5y: Num; yield10y: Num; realYield10y: Num; breakeven10y: Num; [t: string]: any };
interface Dataset { tickers: string[]; sectors?: Record<string, string>; timeSeries: Row[]; startDate: string; endDate: string; dataPoints: number; lastUpdated: string }

// ---------- Universe: the app's workbook names ----------
// The tracked names follow the app: every workbook ticker except the ones the
// user hid (excluded-tickers.json, "workbook"), plus VNQ as the REIT
// benchmark/anchor. Groups are each name's classification sub-industry (BICS
// L4 for Bloomberg uploads), after the user's reclassifications
// (server/classificationOverrides.ts). YC_TICKERS / SECTOR_MAP above are only the
// fallback when the workbook list can't be read.
function ycUniverse(mode?: DataMode): { tickers: string[]; sectors: Record<string, string> } {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(modeDataDir(mode), "tickers.json"), "utf8"));
    const list: any[] = Array.isArray(raw) ? raw : raw?.tickers ?? [];
    let hidden: string[] = [];
    try {
      hidden = JSON.parse(fs.readFileSync(path.join(modeDataDir(mode), "excluded-tickers.json"), "utf8"))?.workbook ?? [];
    } catch { /* no exclusions file */ }
    const ex = new Set(hidden.map((s) => String(s).toUpperCase()));
    const sectors: Record<string, string> = { VNQ: "Index" };
    const tickers: string[] = [];
    const overrides = loadClassOverrides();
    for (const t of list) {
      const sym = String(t?.ticker ?? "").toUpperCase();
      if (!sym || sym === "VNQ" || ex.has(sym)) continue;
      tickers.push(sym);
      const sub = String(classOverrideFor(sym, overrides)?.subindustry ?? t?.subindustry ?? "").trim();
      sectors[sym] = sub && sub !== "Other" ? sub : SECTOR_MAP[sym] ?? "Other";
    }
    if (tickers.length >= 10) return { tickers: [...tickers.sort(), "VNQ"], sectors };
  } catch { /* fall back */ }
  return { tickers: YC_TICKERS, sectors: SECTOR_MAP };
}
// A reclassification made after the nightly build applies at once (read time), not
// only from the next rebuild.
const sectorOf = (ds: Dataset, t: string) => classOverrideFor(t)?.subindustry || (ds.sectors?.[t] ?? SECTOR_MAP[t] ?? "Other");
function currentSectors(ds: Dataset): Record<string, string> | null {
  if (!ds.sectors) return null;
  const out = { ...ds.sectors };
  for (const t of ds.tickers) {
    const sub = classOverrideFor(t)?.subindustry;
    if (sub) out[t] = sub;
  }
  return out;
}

// ---------- Math helpers ----------
function pearson(x: number[], y: number[]): Num {
  const n = x.length;
  if (n < 3) return null;
  let mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mx += x[i]; my += y[i]; }
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx, dy = y[i] - my;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  if (sxx === 0 || syy === 0) return null;
  return sxy / Math.sqrt(sxx * syy);
}
function olsBetaR2(x: number[], y: number[]): { beta: Num; r2: Num } {
  const n = x.length;
  if (n < 3) return { beta: null, r2: null };
  let mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mx += x[i]; my += y[i]; }
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx, dy = y[i] - my;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  if (sxx === 0) return { beta: null, r2: null };
  return { beta: sxy / sxx, r2: syy === 0 ? null : (sxy * sxy) / (sxx * syy) };
}
function autocorr(a: number[], k: number): number {
  if (a.length <= k + 2) return 0;
  const n = a.length;
  let m = 0;
  for (let i = 0; i < n; i++) m += a[i];
  m /= n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) {
    const d = a[i] - m;
    den += d * d;
    if (i + k < n) num += d * (a[i + k] - m);
  }
  return den === 0 ? 0 : num / den;
}
/** Bartlett-style effective N: n · (1 − r1x·r1y) / (1 + r1x·r1y). */
function effectiveN(n: number, r1x: number, r1y: number): number {
  const num = 1 - r1x * r1y;
  const den = 1 + r1x * r1y;
  if (den <= 0) return Math.max(3, Math.floor(n * 0.5));
  return Math.max(3, Math.floor(n * (num / den)));
}
/** Standard normal CDF (Abramowitz & Stegun 26.2.17). */
function normCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}
const ok = (v: Num | undefined): v is number => v != null && Number.isFinite(v);
/** Sliding-window Pearson (min obs max(20, 70% of w); `minObs` overrides for coarse bars). */
function rollingPearson(x: Num[], y: Num[], w: number, minObs?: number): Num[] {
  const out: Num[] = new Array(x.length).fill(null);
  if (x.length < w) return out;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, count = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i], yi = y[i];
    if (ok(xi) && ok(yi)) { sx += xi; sy += yi; sxx += xi * xi; syy += yi * yi; sxy += xi * yi; count++; }
    if (i >= w) {
      const xo = x[i - w], yo = y[i - w];
      if (ok(xo) && ok(yo)) { sx -= xo; sy -= yo; sxx -= xo * xo; syy -= yo * yo; sxy -= xo * yo; count--; }
    }
    if (count >= (minObs ?? Math.max(20, Math.floor(w * 0.7)))) {
      const num = sxy - (sx * sy) / count;
      const dx = sxx - (sx * sx) / count;
      const dy = syy - (sy * sy) / count;
      out[i] = dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : null;
    }
  }
  return out;
}
function rollingBetaR2(x: Num[], y: Num[], w: number, minObs?: number): { beta: Num[]; r2: Num[] } {
  const beta: Num[] = new Array(x.length).fill(null);
  const r2: Num[] = new Array(x.length).fill(null);
  if (x.length < w) return { beta, r2 };
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, count = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i], yi = y[i];
    if (ok(xi) && ok(yi)) { sx += xi; sy += yi; sxx += xi * xi; syy += yi * yi; sxy += xi * yi; count++; }
    if (i >= w) {
      const xo = x[i - w], yo = y[i - w];
      if (ok(xo) && ok(yo)) { sx -= xo; sy -= yo; sxx -= xo * xo; syy -= yo * yo; sxy -= xo * yo; count--; }
    }
    if (count >= (minObs ?? Math.max(20, Math.floor(w * 0.7)))) {
      const num = sxy - (sx * sy) / count;
      const dx = sxx - (sx * sx) / count;
      const dy = syy - (sy * sy) / count;
      if (dx > 0) {
        beta[i] = num / dx;
        r2[i] = dy > 0 ? (num * num) / (dx * dy) : null;
      }
    }
  }
  return { beta, r2 };
}

// ---------- Dataset (re-read when the file changes) ----------
let DS: Dataset | null = null;
let dsMtime = 0;
let dsPath = "";
const dashboardCache = new Map<string, any>(); // LRU, key `${ticker}|${win}` (~5 MB each)
const DASHBOARD_CACHE_MAX = 12;
let staticCaches: Record<string, any> = {};
let overridesMtimeSeen = -1;

function dataset(): Dataset | null {
  const file = dataPath();
  if (file !== dsPath) { DS = null; dsPath = file; dashboardCache.clear(); staticCaches = {}; } // data mode switched
  // Built responses carry each name's group (sectorOf) — a reclassification drops them.
  const ovM = classOverridesMtime();
  if (ovM !== overridesMtimeSeen) { overridesMtimeSeen = ovM; dashboardCache.clear(); staticCaches = {}; }
  let mtime = 0;
  try { mtime = fs.statSync(file).mtimeMs; } catch { return DS; }
  if (!DS || mtime !== dsMtime) {
    try {
      DS = JSON.parse(fs.readFileSync(file, "utf8"));
      dsMtime = mtime;
      dashboardCache.clear();
      staticCaches = {};
      console.log(`[yc] loaded ${DS!.timeSeries.length} rows, ${DS!.tickers.length} tickers, ${DS!.startDate} → ${DS!.endDate}`);
    } catch (e: any) {
      console.error(`[yc] failed to load ${file}: ${e.message}`);
    }
  }
  return DS;
}

// REIT % returns and Δyield (bps) per tenor — only on dates where the REIT has data. Weekly /
// monthly: the last row of each Mon–Sun week / calendar month (yields carried over FRED
// holidays), so returns and yield changes are week- / month-end to week- / month-end. Daily REIT
// closes and FRED constant-maturity yields aren't snapshotted at the same moment, which makes
// daily rate betas noisy; weekly is the usual remedy.
function buildAligned(ds: Dataset, ticker: string, freq: BarMode = "daily") {
  let dates: string[] = [], reitPx: number[] = [];
  let y2: Num[] = [], y5: Num[] = [], y10: Num[] = [], rY: Num[] = [], be: Num[] = [];
  for (const r of ds.timeSeries) {
    const p = r[ticker];
    if (p == null) continue;
    dates.push(r.date); reitPx.push(p);
    y2.push(r.yield2y); y5.push(r.yield5y); y10.push(r.yield10y); rY.push(r.realYield10y); be.push(r.breakeven10y);
  }
  if (freq !== "daily") {
    const carry = (a: Num[]): Num[] => { let last: Num = null; return a.map((v) => (v != null ? (last = v) : last)); };
    [y2, y5, y10, rY, be] = [y2, y5, y10, rY, be].map(carry);
    const keep: number[] = [];
    let prevKey = Number.NaN;
    for (let i = 0; i < dates.length; i++) {
      const k = barKey(dates[i], freq);
      if (k !== prevKey) { keep.push(i); prevKey = k; } else keep[keep.length - 1] = i;
    }
    const pick = <T,>(a: T[]): T[] => keep.map((i) => a[i]);
    dates = pick(dates); reitPx = pick(reitPx);
    y2 = pick(y2); y5 = pick(y5); y10 = pick(y10); rY = pick(rY); be = pick(be);
  }
  const n = reitPx.length;
  const ret: Num[] = new Array(n).fill(null), dy2: Num[] = new Array(n).fill(null), dy5: Num[] = new Array(n).fill(null);
  const dy10: Num[] = new Array(n).fill(null), drY: Num[] = new Array(n).fill(null), dbe: Num[] = new Array(n).fill(null);
  const d = (a: Num[], i: number) => (a[i] != null && a[i - 1] != null ? (a[i]! - a[i - 1]!) * 100 : null);
  for (let i = 1; i < n; i++) {
    if (reitPx[i] != null && reitPx[i - 1] != null && reitPx[i - 1] > 0) ret[i] = (reitPx[i] / reitPx[i - 1] - 1) * 100;
    dy2[i] = d(y2, i); dy5[i] = d(y5, i); dy10[i] = d(y10, i); drY[i] = d(rY, i); dbe[i] = d(be, i);
  }
  return { dates, reitPx, y2, y5, y10, rY, be, ret, dy2, dy5, dy10, drY, dbe };
}

export function buildDashboard(ds: Dataset, ticker: string, win: number, freq: BarMode = "daily") {
  const a = buildAligned(ds, ticker, freq);
  const coarse = freq !== "daily";
  if (a.dates.length < (coarse ? 24 : 30)) return null;
  // The window is chosen in trading days and counted in this run's bars (252 days = 50 weekly /
  // 12 monthly returns), with a floor so a coarse correlation has enough points.
  const w = coarse ? Math.max(freq === "weekly" ? 8 : 12, barsFor(win, freq)) : win;
  const minObs = coarse ? Math.max(8, Math.floor(w * 0.7)) : undefined;
  const minSig = coarse ? 8 : 30;
  const timeSeries = ds.timeSeries.map((r) => ({
    date: r.date, yield2y: r.yield2y, yield5y: r.yield5y, yield10y: r.yield10y,
    realYield10y: r.realYield10y, breakeven10y: r.breakeven10y, reit: r[ticker] ?? null,
  }));

  const rc2 = rollingPearson(a.ret, a.dy2, w, minObs);
  const rc5 = rollingPearson(a.ret, a.dy5, w, minObs);
  const rc10 = rollingPearson(a.ret, a.dy10, w, minObs);
  const rollingCorrelations = a.dates.map((date, i) => ({ date, reit_vs_2y: rc2[i], reit_vs_5y: rc5[i], reit_vs_10y: rc10[i] }));

  // ±1.96/√n_eff significance band (Bartlett-adjusted, vs Δ10y)
  const sig: Num[] = a.dates.map((_, i) => {
    if (i < w) return null;
    const xs = (a.ret.slice(i - w + 1, i + 1) as number[]).filter(Number.isFinite);
    const ys = (a.dy10.slice(i - w + 1, i + 1) as number[]).filter(Number.isFinite);
    if (xs.length < minSig || ys.length < minSig) return null;
    const nEff = effectiveN(Math.min(xs.length, ys.length), autocorr(xs, 1), autocorr(ys, 1));
    return 1.96 / Math.sqrt(nEff);
  });
  const band = (i: number) => ({ sig_upper: sig[i], sig_lower: sig[i] != null ? -sig[i]! : null });
  const adjustedRollingCorrelations = a.dates.map((date, i) => ({
    date, adj_r_2y: rc2[i], adj_r_5y: rc5[i], adj_r_10y: rc10[i], ...band(i),
  }));

  const diff = (p: Num[], q: Num[]) => a.dates.map((_, i) => (p[i] != null && q[i] != null ? p[i]! - q[i]! : null));
  const dSpread10_2 = diff(a.dy10, a.dy2), dSpread5_2 = diff(a.dy5, a.dy2), dSpread10_5 = diff(a.dy10, a.dy5);
  const cc10_2 = rollingPearson(a.ret, dSpread10_2, w, minObs);
  const cc5_2 = rollingPearson(a.ret, dSpread5_2, w, minObs);
  const cc10_5 = rollingPearson(a.ret, dSpread10_5, w, minObs);
  const rollingCurveCorr = a.dates.map((date, i) => ({ date, corr_10y2y: cc10_2[i], corr_5y2y: cc5_2[i], corr_10y5y: cc10_5[i], ...band(i) }));

  const b2 = rollingBetaR2(a.dy2, a.ret, w, minObs), b5 = rollingBetaR2(a.dy5, a.ret, w, minObs), b10 = rollingBetaR2(a.dy10, a.ret, w, minObs);
  const rollingBeta = a.dates.map((date, i) => ({
    date, beta_2y: b2.beta[i], beta_5y: b5.beta[i], beta_10y: b10.beta[i], r2_2y: b2.r2[i], r2_5y: b5.r2[i], r2_10y: b10.r2[i],
  }));

  const spreadSensitivity = a.dates.map((date, i) => ({
    date, corr_vs_spread: cc10_2[i],
    spread: a.y10[i] != null && a.y2[i] != null ? +(a.y10[i]! - a.y2[i]!).toFixed(4) : null,
  }));

  const cReal = rollingPearson(a.ret, a.drY, w, minObs), cBreak = rollingPearson(a.ret, a.dbe, w, minObs);
  const realRateSensitivity = a.dates.map((date, i) => ({
    date, corr_vs_real: cReal[i], corr_vs_breakeven: cBreak[i], realYield: a.rY[i], breakeven: a.be[i],
  }));

  // Cumulative REIT return vs a 10y Treasury total-return proxy (carry − duration·Δy, duration 9).
  const DUR = 9.0;
  const reitCum: number[] = [], trCum: number[] = [];
  let cR = 0, cT = 0;
  for (let i = 0; i < a.dates.length; i++) {
    if (a.ret[i] != null) cR += a.ret[i]!;
    reitCum.push(cR);
    // Carry accrues per trading day (the original convention), so a weekly / monthly bar carries 5 / 21 days.
    if (a.y10[i] != null && a.dy10[i] != null) cT += (a.y10[i]! / 365.25) * DAYS_PER_BAR[freq] - DUR * (a.dy10[i]! / 100);
    trCum.push(cT);
  }
  const earningsYieldSpread = a.dates.map((date, i) => ({
    date, reitCumReturn: +reitCum[i].toFixed(2), treasuryCumReturn: +trCum[i].toFixed(2),
    spread: +(reitCum[i] - trCum[i]).toFixed(2), yield10y: a.y10[i],
  }));

  // Regimes by trailing-126d Δ10y: rising > +50bp, falling < −50bp, else flat.
  const REGIME_WIN = coarse ? barsFor(126, freq) : 126, REGIME_THRESH = 0.5; // 126 trading days in bars
  const regimes: (string | null)[] = a.dates.map((_, i) => {
    if (i < REGIME_WIN || a.y10[i] == null || a.y10[i - REGIME_WIN] == null) return null;
    const delta = a.y10[i]! - a.y10[i - REGIME_WIN]!;
    return delta > REGIME_THRESH ? "rising" : delta < -REGIME_THRESH ? "falling" : "flat";
  });
  const regimeCorr = (filter: string | null) => {
    const ret: number[] = [], y2x: number[] = [], y5x: number[] = [], y10x: number[] = [];
    for (let i = 0; i < a.dates.length; i++) {
      if (filter != null && regimes[i] !== filter) continue;
      if (a.ret[i] != null && a.dy2[i] != null && a.dy5[i] != null && a.dy10[i] != null) {
        ret.push(a.ret[i]!); y2x.push(a.dy2[i]!); y5x.push(a.dy5[i]!); y10x.push(a.dy10[i]!);
      }
    }
    return { regime: filter ?? "all", count: ret.length, r_vs_2y: pearson(ret, y2x), r_vs_5y: pearson(ret, y5x), r_vs_10y: pearson(ret, y10x) };
  };
  const regimeCorrelations = {
    correlations: [regimeCorr(null), regimeCorr("rising"), regimeCorr("falling"), regimeCorr("flat")],
    // yieldChange = trailing-126d Δ10y in % points (the timeline bars; the
    // original server omitted it, leaving that chart empty).
    timeSeries: a.dates.map((date, i) => ({
      date, regime: regimes[i],
      yieldChange: regimes[i] != null ? +(a.y10[i]! - a.y10[i - REGIME_WIN]!).toFixed(4) : null,
    })),
  };

  const cmRet: number[] = [], cmY2: number[] = [], cmY5: number[] = [], cmY10: number[] = [];
  for (let i = 0; i < a.dates.length; i++) {
    if (a.ret[i] != null && a.dy2[i] != null && a.dy5[i] != null && a.dy10[i] != null) {
      cmRet.push(a.ret[i]!); cmY2.push(a.dy2[i]!); cmY5.push(a.dy5[i]!); cmY10.push(a.dy10[i]!);
    }
  }
  const correlationMatrix = {
    reit_vs_2y: pearson(cmRet, cmY2), reit_vs_5y: pearson(cmRet, cmY5), reit_vs_10y: pearson(cmRet, cmY10),
    yield2y_vs_5y: pearson(cmY2, cmY5), yield2y_vs_10y: pearson(cmY2, cmY10), yield5y_vs_10y: pearson(cmY5, cmY10),
  };

  // Stat Tests: Bartlett-effective N, t-stat, two-sided p, 95% CI on r.
  const statRow = (pair: string, X: number[], Y: number[]) => {
    const r = pearson(X, Y) as number;
    const nEff = Math.max(3, effectiveN(X.length, autocorr(X, 1), autocorr(Y, 1)));
    const se = Math.sqrt(Math.max(1e-10, (1 - r * r) / Math.max(1, nEff - 2)));
    const t = r / se;
    const p = 2 * (1 - normCdf(Math.abs(t)));
    return {
      pair, raw_correlation: r, raw_n: X.length, effective_n: Math.round(nEff), adjusted_se: se,
      t_stat: t, p_value: p, ci_lower: r - 1.96 * se, ci_upper: r + 1.96 * se, significant: p < 0.05,
    };
  };
  const autocorrelationAdjusted = [
    statRow(`${ticker} vs Δ2Y`, cmRet, cmY2), statRow(`${ticker} vs Δ5Y`, cmRet, cmY5), statRow(`${ticker} vs Δ10Y`, cmRet, cmY10),
  ];

  return {
    metadata: { startDate: ds.startDate, endDate: ds.endDate, dataPoints: ds.dataPoints, lastUpdated: ds.lastUpdated, window: win, ticker, freq, windowBars: w, bars: a.dates.length },
    tickers: ds.tickers,
    sectors: currentSectors(ds),
    timeSeries, correlationMatrix, autocorrelationAdjusted, rollingCorrelations, adjustedRollingCorrelations,
    rollingCurveCorr, rollingBeta, spreadSensitivity, realRateSensitivity, earningsYieldSpread, regimeCorrelations,
  };
}

/** Full-sample Pearson of ret vs `other`, over indices where both are present. */
function pairedCorr(ret: Num[], other: Num[]): Num {
  const x: number[] = [], y: number[] = [];
  for (let i = 0; i < ret.length; i++) if (ret[i] != null && other[i] != null) { x.push(ret[i]!); y.push(other[i]!); }
  return pearson(x, y);
}

function buildSectorHeatmap(ds: Dataset) {
  const bySector: Record<string, { tickers: string[]; r_vs_2y: number[]; r_vs_5y: number[]; r_vs_10y: number[]; r_vs_spread: number[] }> = {};
  for (const t of ds.tickers) {
    const sector = sectorOf(ds, t);
    const a = buildAligned(ds, t);
    if (a.dates.length < 252) continue;
    const dSpread = a.dates.map((_, i) => (a.dy10[i] != null && a.dy2[i] != null ? a.dy10[i]! - a.dy2[i]! : null));
    const s = (bySector[sector] ??= { tickers: [], r_vs_2y: [], r_vs_5y: [], r_vs_10y: [], r_vs_spread: [] });
    s.tickers.push(t);
    for (const [key, series] of [["r_vs_2y", a.dy2], ["r_vs_5y", a.dy5], ["r_vs_10y", a.dy10], ["r_vs_spread", dSpread]] as const) {
      const r = pairedCorr(a.ret, series);
      if (r != null) s[key].push(r);
    }
  }
  const avg = (arr: number[]) => (arr.length ? arr.reduce((x, v) => x + v, 0) / arr.length : null);
  const sectors = Object.entries(bySector).map(([sector, o]) => ({
    sector, tickers: o.tickers, r_vs_2y: avg(o.r_vs_2y), r_vs_5y: avg(o.r_vs_5y), r_vs_10y: avg(o.r_vs_10y), r_vs_spread: avg(o.r_vs_spread),
  }));
  sectors.sort((p, q) => Math.abs(q.r_vs_10y ?? 0) - Math.abs(p.r_vs_10y ?? 0));
  return { sectors };
}

function buildCurveRanking(ds: Dataset) {
  const rankings: any[] = [];
  const last = new Date(ds.endDate);
  const oneY = new Date(last); oneY.setFullYear(oneY.getFullYear() - 1);
  const threeY = new Date(last); threeY.setFullYear(threeY.getFullYear() - 3);
  const iso1 = oneY.toISOString().slice(0, 10), iso3 = threeY.toISOString().slice(0, 10);
  for (const t of ds.tickers) {
    const a = buildAligned(ds, t);
    if (a.dates.length < 252) continue;
    const dSpread = a.dates.map((_, i) => (a.dy10[i] != null && a.dy2[i] != null ? a.dy10[i]! - a.dy2[i]! : null));
    const ret: number[] = [], y2x: number[] = [], y5x: number[] = [], y10x: number[] = [], spx: number[] = [];
    for (let i = 0; i < a.dates.length; i++) {
      if (a.ret[i] == null) continue;
      if (a.dy2[i] != null && a.dy5[i] != null && a.dy10[i] != null && dSpread[i] != null) {
        ret.push(a.ret[i]!); y2x.push(a.dy2[i]!); y5x.push(a.dy5[i]!); y10x.push(a.dy10[i]!); spx.push(dSpread[i]!);
      }
    }
    const corr_vs_spread = pearson(ret, spx);
    const { beta: beta_vs_spread, r2: r2_spread } = olsBetaR2(spx, ret);
    let mean = 0; for (const v of ret) mean += v; mean /= Math.max(1, ret.length);
    let varSum = 0; for (const v of ret) varSum += (v - mean) * (v - mean);
    const annualized_vol = Math.sqrt(varSum / Math.max(1, ret.length - 1)) * Math.sqrt(252);
    const nEffSp = Math.max(3, effectiveN(ret.length, autocorr(ret, 1), autocorr(spx, 1)));
    const cs = corr_vs_spread as number;
    const seSp = Math.sqrt(Math.max(1e-10, (1 - cs * cs) / Math.max(1, nEffSp - 2)));
    const pSp = 2 * (1 - normCdf(Math.abs(cs / seSp)));
    const ret1: number[] = [], sp1: number[] = [], ret3: number[] = [], sp3: number[] = [];
    for (let i = 0; i < a.dates.length; i++) {
      if (a.ret[i] == null || dSpread[i] == null) continue;
      if (a.dates[i] >= iso1) { ret1.push(a.ret[i]!); sp1.push(dSpread[i]!); }
      if (a.dates[i] >= iso3) { ret3.push(a.ret[i]!); sp3.push(dSpread[i]!); }
    }
    rankings.push({
      ticker: t, sector: sectorOf(ds, t), n_obs: ret.length,
      corr_vs_2y: pearson(ret, y2x), corr_vs_5y: pearson(ret, y5x), corr_vs_10y: pearson(ret, y10x), corr_vs_spread,
      r_vs_spread: corr_vs_spread, beta_vs_spread, r2_spread, annualized_vol,
      corr_spread_1y: ret1.length >= 60 ? pearson(ret1, sp1) : null,
      corr_spread_3y: ret3.length >= 180 ? pearson(ret3, sp3) : null,
      significant: pSp < 0.05,
    });
  }
  rankings.sort((p, q) => Math.abs(q.corr_vs_spread ?? 0) - Math.abs(p.corr_vs_spread ?? 0));
  rankings.forEach((row, idx) => { row.rank = idx + 1; });
  return { rankings };
}

function buildDataFreshness(ds: Dataset) {
  const DAY = 86400000;
  const last = new Date(ds.endDate);
  const ageDays = Math.floor((Date.now() - last.getTime()) / DAY);
  const items = ds.tickers.map((t) => {
    let lastDate: string | null = null;
    for (let i = ds.timeSeries.length - 1; i >= 0; i--) if (ds.timeSeries[i][t] != null) { lastDate = ds.timeSeries[i].date; break; }
    const daysOld = lastDate ? Math.floor((last.getTime() - new Date(lastDate).getTime()) / DAY) : null;
    const status = daysOld == null ? "missing" : daysOld > 7 ? "stale" : daysOld > 1 ? "slightly_stale" : "current";
    return { ticker: t, lastDate, daysOld, status };
  });
  const count = (s: string) => items.filter((i) => i.status === s).length;
  return {
    lastUpdated: ds.lastUpdated, latestDate: ds.endDate, calendarDaysOld: ageDays,
    overallStatus: ageDays > 7 ? "stale" : ageDays > 2 ? "slightly_stale" : "current",
    totalTickers: ds.tickers.length,
    summary: { current: count("current"), slightlyStale: count("slightly_stale"), stale: count("stale"), missing: count("missing") },
    staleTickers: items.filter((i) => i.status === "stale").map((i) => i.ticker),
    slightlyStaleTickers: items.filter((i) => i.status === "slightly_stale").map((i) => i.ticker),
    items,
  };
}

function buildSpreadTA(ds: Dataset, which: string) {
  const getters: Record<string, (r: Row) => Num> = {
    "10y2y": (r) => (r.yield10y != null && r.yield2y != null ? r.yield10y - r.yield2y : null),
    "5y2y": (r) => (r.yield5y != null && r.yield2y != null ? r.yield5y - r.yield2y : null),
    "10y5y": (r) => (r.yield10y != null && r.yield5y != null ? r.yield10y - r.yield5y : null),
  };
  const g = getters[which] || getters["10y2y"];
  const data: { time: string; value: number }[] = [];
  for (const r of ds.timeSeries) {
    const v = g(r);
    if (v != null) data.push({ time: r.date, value: +v.toFixed(4) });
  }
  return { data };
}

function cached<T>(key: string, build: () => T): T {
  if (!(key in staticCaches)) staticCaches[key] = build();
  return staticCaches[key];
}

// ---------- Data build (FRED yields + adjusted closes) ----------
let building: Promise<void> | null = null;
let lastBuild: { at: string; ok: boolean; message: string; providers?: { fmp: number; yahoo: number; fmpTail?: number } } | null = null;
// Which source actually supplied each ticker's closes in the current build —
// FMP's legacy v3 endpoint can stop answering and the Yahoo fallback is
// silent, so the counts make that visible in /api/yc/health.
let providerCounts = { fmp: 0, yahoo: 0, fmpTail: 0 };

function httpsGet(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": "reit-viz-yc" } }, (res) => {
      let buf = "";
      res.on("data", (c) => (buf += c));
      res.on("end", () => (res.statusCode === 200 ? resolve(buf) : reject(new Error(`${res.statusCode}`))));
    });
    req.setTimeout(45000, () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

// Tail refresh: with the previous build's closes for a ticker, ask FMP only for
// the bars from TAIL_OVERLAP_DAYS before its last stored date instead of the
// full history since START_DATE. Adjusted closes shift retroactively on
// distributions, so the overlap is checked first (stored values are rounded to
// cents); any mismatch, or too little overlap, re-downloads the full history.
const TAIL_OVERLAP_DAYS = 14;

async function fmpCloses(ticker: string, fmpKey: string, from: string): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  const raw = JSON.parse(await httpsGet(`https://financialmodelingprep.com/api/v3/historical-price-full/${encodeURIComponent(ticker)}?from=${from}&apikey=${fmpKey}`));
  for (const h of raw?.historical ?? []) if (h?.date && Number.isFinite(h.adjClose)) m.set(h.date, h.adjClose);
  return m;
}

function mergeTail(prev: Map<string, number>, tail: Map<string, number>): Map<string, number> | null {
  if (tail.size === 0) return null;
  const prevDates = [...prev.keys()].sort();
  const lastDate = prevDates[prevDates.length - 1];
  const cut = [...tail.keys()].sort()[0];
  let compared = 0;
  for (const [d, v] of tail) {
    if (d >= lastDate) continue; // newest stored bar may have been revised since
    const old = prev.get(d);
    if (old == null) continue;
    if (Math.abs(Math.round(v * 100) / 100 - old) > 0.011) return null;
    compared++;
  }
  if (compared < 2) return null;
  const merged = new Map<string, number>();
  for (const d of prevDates) if (d < cut) merged.set(d, prev.get(d)!);
  for (const [d, v] of tail) merged.set(d, v);
  return merged;
}

async function fetchCloses(ticker: string, fmpKey: string, prev?: Map<string, number>): Promise<Map<string, number>> {
  if (fmpKey) {
    try {
      if (prev && prev.size > 0) {
        const lastDate = [...prev.keys()].sort().pop()!;
        const from = new Date(Date.parse(`${lastDate}T00:00:00Z`) - TAIL_OVERLAP_DAYS * 86400000).toISOString().slice(0, 10);
        const merged = mergeTail(prev, await fmpCloses(ticker, fmpKey, from));
        if (merged) { providerCounts.fmp++; providerCounts.fmpTail++; return merged; }
      }
      const m = await fmpCloses(ticker, fmpKey, START_DATE);
      if (m.size > 0) { providerCounts.fmp++; return m; }
    } catch { /* fall through to Yahoo */ }
  }
  const m = new Map<string, number>();
  providerCounts.yahoo++;
  // Yahoo's own cache refresh is incremental (yahooPrices refreshTail).
  const y = await fetchYahooPrices(ticker, true);
  y.dates.forEach((d, i) => { if (d >= START_DATE && Number.isFinite(y.adjCloses[i])) m.set(d, y.adjCloses[i]); });
  return m;
}

/** Rebuild data.json from fresh closes. Per ticker only the recent tail is
 *  downloaded when the previous build's overlap still matches (fetchCloses);
 *  a distribution re-adjustment triggers a full re-download, so no seams.
 *  Safety gates keep the old file when a rebuild comes back short. */
/** Build a mode's dataset (default: the active mode). */
export function buildYieldCorrData(mode?: DataMode): Promise<void> {
  if (building) return building;
  building = (async () => {
    const t0 = Date.now();
    const outPath = dataPath(mode);
    const fmpKey = process.env.FMP_API_KEY || "";
    providerCounts = { fmp: 0, yahoo: 0, fmpTail: 0 };
    try {
      // FRED blackholes node's HTTPS client but serves curl fine — shell out.
      const csv = execFileSync("curl", ["-s", "--max-time", "90", "--fail",
        "https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS2,DGS5,DGS10,DFII10,T10YIE"], { maxBuffer: 64 * 1024 * 1024 }).toString();
      const num = (s: string | undefined) => (s == null || s === "." || s === "" ? null : parseFloat(s));
      const fred = new Map<string, { yield2y: Num; yield5y: Num; yield10y: Num; realYield10y: Num; breakeven10y: Num }>();
      for (const line of csv.trim().split("\n").slice(1)) {
        const p = line.split(",");
        fred.set(p[0], { yield2y: num(p[1]), yield5y: num(p[2]), yield10y: num(p[3]), realYield10y: num(p[4]), breakeven10y: num(p[5]) });
      }
      if (fred.size < 1000) throw new Error(`FRED returned ${fred.size} rows`);

      const uni = ycUniverse(mode);
      const TICKERS = uni.tickers;
      // Previous build's closes per ticker — the base each tail refresh merges onto
      // (an inactive mode's file is read directly; dataset() caches the active one).
      let prevDs: Dataset | null = null;
      if (mode && mode !== getActiveMode()) { try { prevDs = JSON.parse(fs.readFileSync(outPath, "utf8")); } catch { prevDs = null; } }
      else prevDs = dataset();
      const prevCloses = new Map<string, Map<string, number>>();
      for (const t of prevDs?.tickers ?? []) {
        const m = new Map<string, number>();
        for (const row of prevDs!.timeSeries) if (row[t] != null) m.set(row.date, row[t] as number);
        prevCloses.set(t, m);
      }
      const px = new Map<string, Map<string, number>>();
      for (const t of TICKERS) {
        try { px.set(t, await fetchCloses(t, fmpKey, prevCloses.get(t))); } catch (e: any) { console.error(`[yc] ${t} failed: ${e.message}`); px.set(t, new Map()); }
        await new Promise((r) => setTimeout(r, fmpKey ? 250 : 400));
      }

      // Rows = VNQ trading days (the anchor series); yields forward-filled.
      const anchor = px.get("VNQ")?.size ? px.get("VNQ")! : px.get(TICKERS[0])!;
      const dates = [...anchor.keys()].filter((d) => d >= START_DATE).sort();
      let lastY: any = null;
      const timeSeries: Row[] = [];
      for (const d of dates) {
        const y = fred.get(d);
        if (y && y.yield10y != null) lastY = y;
        if (!lastY) continue;
        const row: Row = { date: d, ...lastY };
        for (const t of TICKERS) {
          const v = px.get(t)?.get(d);
          if (v != null) row[t] = Math.round(v * 100) / 100;
        }
        timeSeries.push(row);
      }

      const old = dataset();
      if (old && timeSeries.length < old.dataPoints - 50) throw new Error(`rebuilt ${timeSeries.length} rows < existing ${old.dataPoints} − 50`);
      const lastRow = timeSeries[timeSeries.length - 1];
      const covered = TICKERS.filter((t) => lastRow?.[t] != null).length;
      if (!lastRow || covered < TICKERS.length * 0.7) throw new Error(`only ${covered}/${TICKERS.length} tickers priced on ${lastRow?.date}`);

      const next: Dataset = {
        tickers: TICKERS, sectors: uni.sectors, timeSeries, startDate: timeSeries[0].date, endDate: lastRow.date,
        dataPoints: timeSeries.length, lastUpdated: new Date().toISOString().slice(0, 19).replace("T", " "),
      };
      // Built for the mode that was active when the build started.
      if (dataPath(mode) !== outPath) throw new Error("data mode switched during the build — discarded");
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      if (fs.existsSync(outPath)) fs.copyFileSync(outPath, outPath + ".bak");
      fs.writeFileSync(outPath + ".tmp", JSON.stringify(next));
      fs.renameSync(outPath + ".tmp", outPath);
      lastBuild = { at: new Date().toISOString(), ok: true, message: `${timeSeries.length} rows → ${next.endDate} — closes via FMP ${providerCounts.fmp} (${providerCounts.fmpTail} tail-only), Yahoo fallback ${providerCounts.yahoo} — in ${Math.round((Date.now() - t0) / 1000)}s`, providers: { ...providerCounts } };
      console.log(`[yc] data rebuilt: ${lastBuild.message}`);
    } catch (e: any) {
      lastBuild = { at: new Date().toISOString(), ok: false, message: e.message };
      console.error(`[yc] data rebuild failed (keeping old file): ${e.message}`);
    } finally {
      building = null;
    }
  })();
  return building;
}

/** Daily rebuild at 23:30 UTC (after the US close), plus one on boot when the
 *  file is missing. Production-gated like the ADV job; YC_NIGHTLY=1 opts in. */
// Rebuild when the file is missing OR was built for a different ticker list
// (e.g. a universe change like AVB/EQR → VMRK), instead of waiting a day. A mode
// with no workbook yet (no tickers.json) has no universe to build.
function rebuildIfStale(why: string, delayMs: number, mode?: DataMode): void {
  if (!fs.existsSync(path.join(modeDataDir(mode), "tickers.json"))) return;
  const file = dataPath(mode);
  let stale = !fs.existsSync(file);
  if (!stale) {
    try {
      const built: string[] = JSON.parse(fs.readFileSync(file, "utf8"))?.tickers ?? [];
      const want = ycUniverse(mode).tickers;
      stale = built.length !== want.length || want.some((t) => !built.includes(t));
      if (stale) console.log(`[yc] ticker list changed since last build — rebuilding (${why})`);
    } catch { stale = true; }
  }
  if (stale) setTimeout(() => { buildYieldCorrData(mode); }, delayMs);
}

export function scheduleYieldCorrNightly(): void {
  if (process.env.NODE_ENV !== "production" && process.env.YC_NIGHTLY !== "1") return;
  rebuildIfStale("boot", 60 * 1000);
  onDataModeChanged(() => rebuildIfStale("mode switch", 30 * 1000));
  const msUntilNext = () => {
    const now = new Date();
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 30));
    if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
    return next.getTime() - now.getTime();
  };
  // Nightly: every mode with a workbook, active mode last.
  const tick = () => setTimeout(async () => {
    const order = [...DATA_MODES].sort((a) => (a === getActiveMode() ? 1 : -1));
    for (const m of order) {
      if (!fs.existsSync(path.join(modeDataDir(m), "tickers.json"))) continue;
      await buildYieldCorrData(m).catch(() => {});
    }
    tick();
  }, msUntilNext());
  tick();
  console.log("[yc] scheduled: daily data rebuild at 23:30 UTC");
}

// ---------- Routes ----------
/** Snapshot for the source-health endpoint (routes.ts /api/source-health). */
export function yieldCorrStatus() {
  const ds = dataset();
  return { endDate: ds?.endDate ?? null, lastUpdated: ds?.lastUpdated ?? null, tickers: ds?.tickers.length ?? 0, lastBuild };
}

export function registerYieldCorrRoutes(app: Express): void {
  const withData = (res: any): Dataset | null => {
    const ds = dataset();
    if (!ds) {
      buildYieldCorrData(); // kick off a first build in the background
      res.status(503).json({ error: "Yield-correlation data is being built — try again in a minute or two." });
    }
    return ds;
  };
  app.get("/api/yc/health", (_req, res) => {
    const ds = dataset();
    res.json({ ok: !!ds, lastUpdated: ds?.lastUpdated ?? null, endDate: ds?.endDate ?? null, tickers: ds?.tickers.length ?? 0, building: !!building, lastBuild });
  });
  app.get("/api/yc/dashboard", (req, res) => {
    const ds = withData(res);
    if (!ds) return;
    const ticker = String(req.query.ticker || "VNQ").toUpperCase();
    const win = parseInt(String(req.query.window || "252"), 10);
    const freq: BarMode = req.query.freq === "weekly" || req.query.freq === "monthly" ? req.query.freq : "daily";
    if (!ds.tickers.includes(ticker)) return res.status(404).json({ error: "unknown ticker", ticker });
    if (![63, 126, 252, 378, 504, 756].includes(win)) return res.status(400).json({ error: "bad window", win });
    const key = `${ticker}|${win}|${freq}`;
    let data = dashboardCache.get(key);
    if (data) {
      dashboardCache.delete(key); // refresh LRU position
    } else {
      data = buildDashboard(ds, ticker, win, freq);
      if (!data) return res.status(500).json({ error: "compute failed" });
    }
    dashboardCache.set(key, data);
    while (dashboardCache.size > DASHBOARD_CACHE_MAX) dashboardCache.delete(dashboardCache.keys().next().value!);
    res.json(data);
  });
  app.get("/api/yc/sector-heatmap", (_req, res) => { const ds = withData(res); if (ds) res.json(cached("sector", () => buildSectorHeatmap(ds))); });
  app.get("/api/yc/curve-ranking", (_req, res) => { const ds = withData(res); if (ds) res.json(cached("ranking", () => buildCurveRanking(ds))); });
  app.get("/api/yc/data-freshness", (_req, res) => { const ds = withData(res); if (ds) res.json(buildDataFreshness(ds)); });
  app.get("/api/yc/spread-ta", (req, res) => {
    const ds = withData(res);
    if (!ds) return;
    const which = ["10y2y", "5y2y", "10y5y"].includes(String(req.query.spread)) ? String(req.query.spread) : "10y2y";
    res.json(cached(`spread:${which}`, () => buildSpreadTA(ds, which)));
  });
  app.post("/api/yc/refresh", (_req, res) => {
    buildYieldCorrData();
    res.json({ ok: true, building: true });
  });
}
