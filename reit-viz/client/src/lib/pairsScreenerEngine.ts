// Pair Screener — cointegration / ADF / backtest maths and the per-pair row,
// moved verbatim out of pages/PairsScreener.tsx so the page and its nightly
// alert (server/alerts/adapters.ts) run the same code.
import { getPairsData } from "@/lib/dataService";
import type { FilterColumn } from "@/lib/columnFilters";


// ── Types ─────────────────────────────────────────────────────────────────────

export interface PairResult {
  tickerA: string;
  tickerB: string;
  pValue: number;
  adfStat: number;
  halfLife: number;
  hedgeRatio: number;
  currentZ: number;
  pValueRecent: number;
  adfStatRecent: number;
  halfLifeRecent: number;
  backtestN: number;
  backtestWinRate: number;
  backtestAvgPnL: number;
}

// Per-column header filters (lib/columnFilters). Keys = sort keys.
export const PAIR_SCREENER_COLUMNS: FilterColumn<PairResult>[] = [
  { key: "ticker", type: "text", label: "Pair", get: (r) => `${r.tickerA}/${r.tickerB}` },
  { key: "pValue", type: "num", label: "Coint p", get: (r) => r.pValue },
  { key: "adfStat", type: "num", label: "ADF", get: (r) => r.adfStat },
  { key: "halfLife", type: "num", label: "Half-Life (d)", get: (r) => r.halfLife },
  { key: "hedgeRatio", type: "num", label: "Hedge β", get: (r) => r.hedgeRatio },
  // Shown signed; the column SORTS by |Z| — filter is on the signed value displayed.
  { key: "absZ", type: "num", label: "Current Z (signed)", get: (r) => r.currentZ },
  { key: "backtestWinRate", type: "num", label: "BT Win %", get: (r) => (r.backtestN > 0 && Number.isFinite(r.backtestWinRate) ? r.backtestWinRate * 100 : null) },
  { key: "pValueRecent", type: "num", label: "Stability (recent p)", get: (r) => r.pValueRecent },
];

export interface ClassFilters {
  economy: Set<string>;
  sector: Set<string>;
  subsector: Set<string>;
  industryGroup: Set<string>;
  industry: Set<string>;
  subindustry: Set<string>;
}

export function emptyClassFiltersLocal(): ClassFilters {
  return { economy: new Set(), sector: new Set(), subsector: new Set(), industryGroup: new Set(), industry: new Set(), subindustry: new Set() };
}

// ── Constants ─────────────────────────────────────────────────────────────────

export const MIN_HISTORY = 60;
export const MIN_WEEKLY = 52;
export const BATCH_SIZE = 8;
// Rolling window for getPairsData's spread-z (was accidentally passed BATCH_SIZE).
export const SPREAD_Z_WINDOW = 8;
/** Pairs a nightly alert tests. The page itself has no limit. */
export const ALERT_MAX_PAIRS = 2000;
/** Past this a run keeps only the rows that pass the screen, to bound memory. */
export const KEEP_ALL_PAIRS = 2000;

// ── Math helpers ──────────────────────────────────────────────────────────────

export function adfTest(residuals: number[]): { adfStat: number; pValue: number; halfLife: number } | null {
  if (residuals.length < MIN_HISTORY) return null;
  let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
  const n = residuals.length - 1;
  for (let i = 1; i < residuals.length; i++) {
    const x = residuals[i - 1], y = residuals[i] - residuals[i - 1];
    sumX += x; sumY += y; sumXY += x * y; sumXX += x * x;
  }
  if (n < 30) return null;
  const xMean = sumX / n, yMean = sumY / n;
  const sxx = sumXX - n * xMean * xMean;
  const sxy = sumXY - n * xMean * yMean;
  if (sxx === 0) return null;
  const beta = sxy / sxx;
  let sse = 0;
  for (let i = 1; i < residuals.length; i++) {
    const y = residuals[i] - residuals[i - 1] - beta * residuals[i - 1];
    sse += y * y;
  }
  const se = Math.sqrt(sse / Math.max(1, n - 1)) / Math.sqrt(sxx);
  const tStat = se === 0 ? 0 : beta / se;
  let pValue: number;
  if (tStat < -3.96) pValue = 0.01;
  else if (tStat < -3.37) pValue = 0.05;
  else if (tStat < -3.07) pValue = 0.1;
  else if (tStat < -2.57) pValue = 0.25;
  else pValue = 0.5;
  const phi = 1 + beta;
  const halfLife = phi >= 1 || phi <= 0 ? Infinity : -Math.log(2) / Math.log(phi);
  return { adfStat: Math.round(tStat * 100) / 100, pValue, halfLife: Math.round(halfLife * 10) / 10 };
}

export function computeOlsResiduals(
  priceA: Array<{ value: number }>,
  priceB: Array<{ value: number }>,
  lookback: number
): number[] | null {
  const n = Math.min(priceA.length, priceB.length);
  if (n < lookback + 30 || lookback < 30) return null;
  const result: number[] = new Array(n).fill(NaN);
  const logA: number[] = new Array(n), logB: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    if (!(priceA[i].value > 0) || !(priceB[i].value > 0)) return null;
    logA[i] = Math.log(priceA[i].value); logB[i] = Math.log(priceB[i].value);
  }
  const sumLogB: number[] = new Array(n + 1).fill(0);
  const sumLogA: number[] = new Array(n + 1).fill(0);
  const sumLogB2: number[] = new Array(n + 1).fill(0);
  const sumLogAB: number[] = new Array(n + 1).fill(0);
  for (let i = 0; i < n; i++) {
    sumLogB[i + 1] = sumLogB[i] + logB[i];
    sumLogA[i + 1] = sumLogA[i] + logA[i];
    sumLogB2[i + 1] = sumLogB2[i] + logB[i] * logB[i];
    sumLogAB[i + 1] = sumLogAB[i] + logB[i] * logA[i];
  }
  for (let i = lookback; i < n; i++) {
    const s = i - lookback, e = i, N = e - s;
    const bSum = sumLogB[e] - sumLogB[s];
    const aSum = sumLogA[e] - sumLogA[s];
    const b2Sum = sumLogB2[e] - sumLogB2[s];
    const abSum = sumLogAB[e] - sumLogAB[s];
    const bMean = bSum / N, aMean = aSum / N;
    const sbb = b2Sum - N * bMean * bMean;
    const sab = abSum - N * bMean * aMean;
    if (sbb <= 0) continue;
    const beta = sab / sbb, alpha = aMean - beta * bMean;
    result[i] = logA[i] - (alpha + beta * logB[i]);
  }
  return result;
}

export function computeRatioResiduals(
  priceA: Array<{ value: number }>,
  priceB: Array<{ value: number }>,
  lookback: number
): number[] | null {
  const n = Math.min(priceA.length, priceB.length);
  if (n < MIN_HISTORY) return null;
  const start = Math.max(0, n - lookback);
  if (n - start < MIN_HISTORY) return null;
  const result: number[] = [];
  for (let i = start; i < n; i++) {
    if (!(priceA[i].value > 0) || !(priceB[i].value > 0)) return null;
    result.push(Math.log(priceA[i].value) - Math.log(priceB[i].value));
  }
  return result;
}

// Single-window OLS residuals over the most-recent `lookback` window (bundle `lt`).
export function computeOlsResidualsSingle(
  priceA: Array<{ value: number }>,
  priceB: Array<{ value: number }>,
  lookback: number
): number[] | null {
  const a = Math.min(priceA.length, priceB.length);
  if (a < MIN_HISTORY) return null;
  const start = Math.max(0, a - lookback);
  const len = a - start;
  if (len < MIN_HISTORY) return null;
  let sumB = 0, sumA = 0, sumAB = 0, sumBB = 0;
  for (let i = start; i < a; i++) {
    const lb = Math.log(priceB[i].value), la = Math.log(priceA[i].value);
    sumB += lb; sumA += la; sumAB += lb * la; sumBB += lb * lb;
  }
  const bMean = sumB / len, aMean = sumA / len;
  const sbb = sumBB - len * bMean * bMean;
  const sab = sumAB - len * bMean * aMean;
  if (sbb === 0) return null;
  const beta = sab / sbb, alpha = aMean - beta * bMean;
  const out: number[] = [];
  for (let i = start; i < a; i++) out.push(Math.log(priceA[i].value) - (alpha + beta * Math.log(priceB[i].value)));
  return out;
}

export function computeZScore(series: number[], window: number): number {
  if (series.length < 5) return NaN;
  const lookback = Math.min(window, series.length);
  const start = series.length - lookback;
  let sum = 0, sum2 = 0;
  for (let i = start; i < series.length; i++) { sum += series[i]; sum2 += series[i] * series[i]; }
  const mean = sum / lookback;
  const variance = sum2 / lookback - mean * mean;
  if (variance <= 0) return NaN;
  return (series[series.length - 1] - mean) / Math.sqrt(variance);
}

export function runBacktest(
  residuals: number[] | null,
  window: number,
  entryZ: number,
  maxHold: number,
  stopZ: number,
  costBps: number
): { n: number; winRate: number; avgPnL: number } | null {
  if (!residuals || residuals.length < window + 30 || !(entryZ > 0)) return null;
  const zScores: number[] = new Array(residuals.length).fill(NaN);
  let runSum = 0, runSum2 = 0, lastNan = -1;
  for (let i = 0; i < residuals.length; i++) {
    const v = residuals[i];
    if (Number.isFinite(v)) { runSum += v; runSum2 += v * v; }
    else { lastNan = i; }
    if (i >= window) {
      const old = residuals[i - window];
      if (Number.isFinite(old)) { runSum -= old; runSum2 -= old * old; }
    }
    if (i >= window - 1 && Number.isFinite(v) && lastNan < i - window + 1) {
      const n = window, mean = runSum / n, variance = runSum2 / n - mean * mean;
      if (variance > 1e-12) zScores[i] = (v - mean) / Math.sqrt(variance);
    }
  }
  const trades: number[] = [];
  let inTrade = false, entryIdx = -1, direction = 0;
  for (let i = window; i < residuals.length; i++) {
    const z = zScores[i - 1];
    if (inTrade) {
      const curZ = zScores[i];
      const bars = i - entryIdx;
      let exit = false;
      if (Number.isFinite(curZ) && ((direction === -1 && curZ <= 0) || (direction === 1 && curZ >= 0) || Math.abs(curZ) >= stopZ)) exit = true;
      if (!exit && bars >= maxHold) exit = true;
      if (!exit && i === residuals.length - 1) exit = true;
      if (exit) {
        const pnl = direction * (residuals[i] - residuals[entryIdx]) - costBps / 1e4;
        trades.push(pnl); inTrade = false; entryIdx = -1; direction = 0;
      }
    } else {
      if (!Number.isFinite(z)) continue;
      if (z >= entryZ) { inTrade = true; direction = -1; entryIdx = i; }
      else if (z <= -entryZ) { inTrade = true; direction = 1; entryIdx = i; }
    }
  }
  const n = trades.length;
  if (n === 0) return { n: 0, winRate: NaN, avgPnL: NaN };
  let wins = 0, totalPnl = 0;
  for (const t of trades) { if (t > 0) wins++; totalPnl += t; }
  return { n, winRate: wins / n, avgPnL: totalPnl / n };
}

// ── Component ─────────────────────────────────────────────────────────────────

// Rows rendered at once (a workbook scan yields ~2.8k pairs).

export interface PairScreenSettings {
  betaLookback: number; olsResidWindow: number; verifyDays: number; model: string;
  absZMin: number; btResidMode: string; btRollingWindow: number;
  /** As-of replay (YYYY-MM-DD): screen on the bars up to this date. */
  asOf?: string;
}

/** One pair's row as handleRun builds it (null = no result). */
export async function screenPair(A: string, B: string, st: PairScreenSettings): Promise<PairResult | null> {
  const { betaLookback, olsResidWindow, verifyDays, model, absZMin, btResidMode, btRollingWindow, asOf } = st;
    const data = await (getPairsData as any)(A, B, "close", "close", MIN_HISTORY, betaLookback, SPREAD_Z_WINDOW, olsResidWindow, undefined, asOf || null);
    const entryZ = absZMin > 0 ? absZMin : 1.5;
    const stopZ = 3, exitZ = 0;

    if (model === "ols") {
      if (!data.cointStats) return null;
      const currentZ = data.olsResidZ.length ? data.olsResidZ[data.olsResidZ.length - 1].value : NaN;
      const recentResid = computeOlsResidualsSingle(data.priceA, data.priceB, verifyDays);
      const recentAdf = recentResid ? adfTest(recentResid) : null;
      const residSeries = btResidMode === "rolling"
        ? computeOlsResiduals(data.priceA, data.priceB, btRollingWindow)
        : (() => {
          const len = Math.min(data.priceA.length, data.priceB.length);
          return len < MIN_HISTORY ? null : computeOlsResidualsSingle(data.priceA, data.priceB, len);
        })();
      const hl = data.cointStats.halfLife;
      const maxHold = Math.max(10, Math.min(60, Number.isFinite(hl) && hl > 0 ? Math.round(hl * 4) : 60));
      const bt = residSeries ? runBacktest(residSeries, olsResidWindow, entryZ, maxHold, stopZ, 0) : null;
      return {
        tickerA: A, tickerB: B,
        pValue: data.cointStats.pValue, adfStat: data.cointStats.adfStat,
        halfLife: data.cointStats.halfLife, hedgeRatio: data.cointStats.hedgeRatio,
        currentZ: Number.isFinite(currentZ) ? currentZ : NaN,
        pValueRecent: recentAdf ? recentAdf.pValue : 0.5,
        adfStatRecent: recentAdf ? recentAdf.adfStat : NaN,
        halfLifeRecent: recentAdf ? recentAdf.halfLife : Infinity,
        backtestN: bt ? bt.n : 0,
        backtestWinRate: bt ? bt.winRate : NaN,
        backtestAvgPnL: bt ? bt.avgPnL : NaN,
      } as PairResult;
    } else {
      const ratioResid = computeRatioResiduals(data.priceA, data.priceB, Math.min(data.priceA.length, data.priceB.length));
      if (!ratioResid) return null;
      const fullAdf = adfTest(ratioResid);
      if (!fullAdf) return null;
      const recentRatioResid = computeRatioResiduals(data.priceA, data.priceB, verifyDays);
      const recentAdf = recentRatioResid ? adfTest(recentRatioResid) : null;
      const fullRatioForZ = computeRatioResiduals(data.priceA, data.priceB, Math.min(data.priceA.length, data.priceB.length));
      const currentZRatio = fullRatioForZ ? computeZScore(fullRatioForZ, olsResidWindow) : NaN;
      const hl = fullAdf.halfLife;
      const maxHold = Math.max(10, Math.min(60, Number.isFinite(hl) && hl > 0 ? Math.round(hl * 4) : 60));
      const fullResidForBt = fullRatioForZ;
      const bt = fullResidForBt ? runBacktest(fullResidForBt, olsResidWindow, entryZ, maxHold, stopZ, 0) : null;
      return {
        tickerA: A, tickerB: B,
        pValue: fullAdf.pValue, adfStat: fullAdf.adfStat,
        halfLife: fullAdf.halfLife, hedgeRatio: 1,
        currentZ: Number.isFinite(currentZRatio) ? currentZRatio : NaN,
        pValueRecent: recentAdf ? recentAdf.pValue : 0.5,
        adfStatRecent: recentAdf ? recentAdf.adfStat : NaN,
        halfLifeRecent: recentAdf ? recentAdf.halfLife : Infinity,
        backtestN: bt ? bt.n : 0,
        backtestWinRate: bt ? bt.winRate : NaN,
        backtestAvgPnL: bt ? bt.avgPnL : NaN,
      } as PairResult;
    }
}

export interface PairScreenFilters { pMax: number; hlMin: number; hlMax: number; absZMin: number; stableOnly: boolean; minWinRate: number }

/** The page's composite filters (column filters apply on top). */
export function pairPassesFilters(t: PairResult, f: PairScreenFilters): boolean {
  const { pMax, hlMin, hlMax, absZMin, stableOnly, minWinRate } = f;
  if (!Number.isFinite(t.pValue) || t.pValue > pMax) return false;
  if (!Number.isFinite(t.halfLife) || t.halfLife < hlMin || t.halfLife > hlMax) return false;
  if (!Number.isFinite(t.currentZ) || Math.abs(t.currentZ) < absZMin) return false;
  if (stableOnly && (!Number.isFinite(t.pValueRecent) || t.pValueRecent > pMax)) return false;
  if (Number.isFinite(minWinRate) && minWinRate > 0 && (!Number.isFinite(t.backtestWinRate) || t.backtestN < 5 || t.backtestWinRate < minWinRate)) return false;
  return true;
}
