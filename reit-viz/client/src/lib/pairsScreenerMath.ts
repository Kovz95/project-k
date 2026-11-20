// Pair Screener — cointegration / ADF / backtest maths and the per-pair row. No
// fetching, so workers/pairsCoint.worker.ts, the page and its nightly alert
// (server/alerts/adapters.ts, through lib/pairsScreenerEngine.ts) run the same code.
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

// Per-column header filters (lib/columnFilters). Keys = sort keys. Labels match
// the table headers (lib/columns/pairStats wording; the page swaps the z label per
// model via pairScreenerColumns). CSV headers are separate and unchanged.
export function pairScreenerColumns(zLabel = "z now (regression residual)"): FilterColumn<PairResult>[] {
  return [
    { key: "ticker", type: "text", label: "Pair", get: (r) => `${r.tickerA}/${r.tickerB}` },
    { key: "pValue", type: "num", label: "Cointegration p", get: (r) => r.pValue },
    { key: "adfStat", type: "num", label: "ADF stat", get: (r) => r.adfStat },
    { key: "halfLife", type: "num", label: "Half-life (days)", get: (r) => r.halfLife },
    { key: "hedgeRatio", type: "num", label: "Hedge ratio (β)", get: (r) => r.hedgeRatio },
    // Shown signed; the column SORTS by |Z| — filter is on the signed value displayed.
    { key: "absZ", type: "num", label: zLabel, get: (r) => r.currentZ },
    { key: "backtestWinRate", type: "num", label: "Backtest win %", get: (r) => (r.backtestN > 0 && Number.isFinite(r.backtestWinRate) ? r.backtestWinRate * 100 : null) },
    { key: "pValueRecent", type: "num", label: "Recent cointegration p", get: (r) => r.pValueRecent },
  ];
}
export const PAIR_SCREENER_COLUMNS: FilterColumn<PairResult>[] = pairScreenerColumns();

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
/** Past this a run keeps only the rows that pass the screen. Measured on real bars:
 *  1,282,401 rows held 833 MB of heap, about 650 B each. */
export const KEEP_ALL_PAIRS = 1_500_000;
/** Rows a saved workspace carries. Past this a re-run brings them back. */
export const SAVE_ROWS = 20_000;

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
  priceA: ArrayLike<number>,
  priceB: ArrayLike<number>,
  lookback: number
): number[] | null {
  const n = Math.min(priceA.length, priceB.length);
  if (n < lookback + 30 || lookback < 30) return null;
  const result: number[] = new Array(n).fill(NaN);
  const logA: number[] = new Array(n), logB: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    if (!(priceA[i] > 0) || !(priceB[i] > 0)) return null;
    logA[i] = Math.log(priceA[i]); logB[i] = Math.log(priceB[i]);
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
  priceA: ArrayLike<number>,
  priceB: ArrayLike<number>,
  lookback: number
): number[] | null {
  const n = Math.min(priceA.length, priceB.length);
  if (n < MIN_HISTORY) return null;
  const start = Math.max(0, n - lookback);
  if (n - start < MIN_HISTORY) return null;
  const result: number[] = [];
  for (let i = start; i < n; i++) {
    if (!(priceA[i] > 0) || !(priceB[i] > 0)) return null;
    result.push(Math.log(priceA[i]) - Math.log(priceB[i]));
  }
  return result;
}

// Single-window OLS residuals over the most-recent `lookback` window (bundle `lt`).
export function computeOlsResidualsSingle(
  priceA: ArrayLike<number>,
  priceB: ArrayLike<number>,
  lookback: number
): number[] | null {
  const a = Math.min(priceA.length, priceB.length);
  if (a < MIN_HISTORY) return null;
  const start = Math.max(0, a - lookback);
  const len = a - start;
  if (len < MIN_HISTORY) return null;
  let sumB = 0, sumA = 0, sumAB = 0, sumBB = 0;
  for (let i = start; i < a; i++) {
    const lb = Math.log(priceB[i]), la = Math.log(priceA[i]);
    sumB += lb; sumA += la; sumAB += lb * la; sumBB += lb * lb;
  }
  const bMean = sumB / len, aMean = sumA / len;
  const sbb = sumBB - len * bMean * bMean;
  const sab = sumAB - len * bMean * aMean;
  if (sbb === 0) return null;
  const beta = sab / sbb, alpha = aMean - beta * bMean;
  const out: number[] = [];
  for (let i = start; i < a; i++) out.push(Math.log(priceA[i]) - (alpha + beta * Math.log(priceB[i])));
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
  /** Bar size (frequency plan F3 low): weekly scores each pair on its last joint close of every
   *  COMPLETED week; the day settings (OLS window, recent window, backtest window) convert to weeks
   *  and half-lives come back in trading days, so every filter keeps its meaning. Absent = daily. */
  bars?: "daily" | "weekly";
}

/** Trading days per bar of a run (1 daily, 5 weekly). */
export const barDays = (st: Pick<PairScreenSettings, "bars">): number => (st.bars === "weekly" ? 5 : 1);
/** A day setting in bars of the run (weekly ÷5, at least 2). */
export const daysToBars = (days: number, st: Pick<PairScreenSettings, "bars">): number => (st.bars === "weekly" ? Math.max(2, Math.round(days / 5)) : days);

/** One pair's row as handleRun builds it (null = no result). */
/** Full-sample OLS of log A on log B and a simplified Engle-Granger ADF on the
 *  residuals (getPairsData reports the same numbers). */
export function engleGrangerStats(priceA: ArrayLike<number>, priceB: ArrayLike<number>): {
  hedgeRatio: number; residuals: number[];
  cointStats: { adfStat: number; pValue: number; halfLife: number; hedgeRatio: number } | null;
} {
  // Full-sample OLS: log(A) = alpha + hedgeRatio * log(B)
  let fullSumX2 = 0, fullSumY2 = 0, fullSumXY2 = 0, fullSumXX2 = 0;
  for (let i = 0; i < priceA.length; i++) {
    const x = Math.log(priceB[i]);
    const y = Math.log(priceA[i]);
    fullSumX2 += x; fullSumY2 += y;
    fullSumXY2 += x * y; fullSumXX2 += x * x;
  }
  const fullN = priceA.length;
  const fullMeanX = fullSumX2 / fullN;
  const fullMeanY = fullSumY2 / fullN;
  const fullSSXX = fullSumXX2 - fullN * fullMeanX * fullMeanX;
  const fullSSXY = fullSumXY2 - fullN * fullMeanX * fullMeanY;
  const hedgeRatio = fullSSXX === 0 ? 1 : fullSSXY / fullSSXX;
  const fullAlpha = fullMeanY - hedgeRatio * fullMeanX;

  // Compute residual (beta-adjusted spread)
  const residuals: number[] = [];
  for (let i = 0; i < priceA.length; i++) {
    residuals.push(Math.log(priceA[i]) - hedgeRatio * Math.log(priceB[i]) - fullAlpha);
  }

  // Engle-Granger cointegration: ADF test on residuals
  // Simplified ADF: fit resid[t] = rho * resid[t-1] + eps, test H0: rho=1
  let cointStats: { adfStat: number; pValue: number; halfLife: number; hedgeRatio: number } | null = null;
  if (residuals.length > 30) {
    // OLS: delta_resid = (rho-1) * resid_lag
    let sumXr = 0, sumYr = 0, sumXYr = 0, sumXXr = 0;
    for (let i = 1; i < residuals.length; i++) {
      const x = residuals[i - 1];
      const y = residuals[i] - residuals[i - 1];
      sumXr += x; sumYr += y;
      sumXYr += x * y; sumXXr += x * x;
    }
    const nr = residuals.length - 1;
    const mXr = sumXr / nr;
    const mYr = sumYr / nr;
    const ssXXr = sumXXr - nr * mXr * mXr;
    const ssXYr = sumXYr - nr * mXr * mYr;
    const gamma = ssXXr === 0 ? 0 : ssXYr / ssXXr; // gamma = rho - 1

    // Standard error of gamma
    let sse = 0;
    for (let i = 1; i < residuals.length; i++) {
      const predicted = gamma * residuals[i - 1];
      const actual = residuals[i] - residuals[i - 1];
      sse += (actual - predicted) ** 2;
    }
    const sigmaHat = Math.sqrt(sse / (nr - 1));
    const seGamma = ssXXr === 0 ? Infinity : sigmaHat / Math.sqrt(ssXXr);
    const adfStat = seGamma === 0 ? 0 : gamma / seGamma;

    // Approximate p-value using MacKinnon critical values for n=2
    // CV: 1%=-3.96, 5%=-3.37, 10%=-3.07
    let pValue: number;
    if (adfStat < -3.96) pValue = 0.01;
    else if (adfStat < -3.37) pValue = 0.05;
    else if (adfStat < -3.07) pValue = 0.10;
    else if (adfStat < -2.57) pValue = 0.25;
    else pValue = 0.50;

    // Half-life of mean reversion: -ln(2) / ln(1 + gamma)
    const rho = 1 + gamma;
    const halfLife = rho >= 1 || rho <= 0 ? Infinity : -Math.log(2) / Math.log(Math.abs(rho));

    cointStats = {
      adfStat: Math.round(adfStat * 100) / 100,
      pValue,
      halfLife: Math.round(halfLife * 10) / 10,
      hedgeRatio: Math.round(hedgeRatio * 1000) / 1000,
    };
  }
  return { hedgeRatio, residuals, cointStats };
}

/** OLS residual z at bar i: rolling OLS with intercept over `window` bars ending at i. */
export function olsResidZAt(logA: ArrayLike<number>, logB: ArrayLike<number>, i: number, window: number): number {
  let sX = 0, sY = 0, sXY = 0, sXX = 0;
  for (let j = i - window + 1; j <= i; j++) {
    sX += logB[j]; sY += logA[j];
    sXY += logB[j] * logA[j]; sXX += logB[j] * logB[j];
  }
  const n = window;
  const mX = sX / n;
  const mY = sY / n;
  const dXX = sXX - n * mX * mX;
  const dXY = sXY - n * mX * mY;
  const beta = dXX === 0 ? 1 : dXY / dXX;
  const alpha = mY - beta * mX;

  // Compute residuals within the window to get StdDev
  let sumResidSq = 0;
  for (let j = i - window + 1; j <= i; j++) {
    const resid = logA[j] - (alpha + beta * logB[j]);
    sumResidSq += resid * resid;
  }
  const residStd = Math.sqrt(sumResidSq / n);

  // Current residual
  const currentResid = logA[i] - (alpha + beta * logB[i]);
  const z = residStd === 0 ? 0 : currentResid / residStd;
  return Math.round(z * 10000) / 10000;
}

/** One pair's row from its two aligned close series. */
export function scoreAlignedPair(
  A: string, B: string, priceA: ArrayLike<number>, priceB: ArrayLike<number>,
  coint: { adfStat: number; pValue: number; halfLife: number; hedgeRatio: number } | null, lastOlsZ: number, st: PairScreenSettings,
): PairResult | null {
  const { model, absZMin, btResidMode } = st;
  // Windows in bars of the run; half-lives (bars) reported in trading days.
  const k = barDays(st);
  const olsResidWindow = daysToBars(st.olsResidWindow, st), verifyDays = daysToBars(st.verifyDays, st), btRollingWindow = daysToBars(st.btRollingWindow, st);
  const holdLo = daysToBars(10, st), holdHi = daysToBars(60, st);
  const inDays = (hl: number) => (Number.isFinite(hl) ? Math.round(hl * k * 10) / 10 : hl);
    const entryZ = absZMin > 0 ? absZMin : 1.5;
    const stopZ = 3, exitZ = 0;

    if (model === "ols") {
      if (!coint) return null;
      const currentZ = lastOlsZ;
      const recentResid = computeOlsResidualsSingle(priceA, priceB, verifyDays);
      const recentAdf = recentResid ? adfTest(recentResid) : null;
      const residSeries = btResidMode === "rolling"
        ? computeOlsResiduals(priceA, priceB, btRollingWindow)
        : (() => {
          const len = Math.min(priceA.length, priceB.length);
          return len < MIN_HISTORY ? null : computeOlsResidualsSingle(priceA, priceB, len);
        })();
      const hl = coint.halfLife;
      const maxHold = Math.max(holdLo, Math.min(holdHi, Number.isFinite(hl) && hl > 0 ? Math.round(hl * 4) : holdHi));
      const bt = residSeries ? runBacktest(residSeries, olsResidWindow, entryZ, maxHold, stopZ, 0) : null;
      return {
        tickerA: A, tickerB: B,
        pValue: coint.pValue, adfStat: coint.adfStat,
        halfLife: inDays(coint.halfLife), hedgeRatio: coint.hedgeRatio,
        currentZ: Number.isFinite(currentZ) ? currentZ : NaN,
        pValueRecent: recentAdf ? recentAdf.pValue : 0.5,
        adfStatRecent: recentAdf ? recentAdf.adfStat : NaN,
        halfLifeRecent: recentAdf ? inDays(recentAdf.halfLife) : Infinity,
        backtestN: bt ? bt.n : 0,
        backtestWinRate: bt ? bt.winRate : NaN,
        backtestAvgPnL: bt ? bt.avgPnL : NaN,
      } as PairResult;
    } else {
      const ratioResid = computeRatioResiduals(priceA, priceB, Math.min(priceA.length, priceB.length));
      if (!ratioResid) return null;
      const fullAdf = adfTest(ratioResid);
      if (!fullAdf) return null;
      const recentRatioResid = computeRatioResiduals(priceA, priceB, verifyDays);
      const recentAdf = recentRatioResid ? adfTest(recentRatioResid) : null;
      const fullRatioForZ = computeRatioResiduals(priceA, priceB, Math.min(priceA.length, priceB.length));
      const currentZRatio = fullRatioForZ ? computeZScore(fullRatioForZ, olsResidWindow) : NaN;
      const hl = fullAdf.halfLife;
      const maxHold = Math.max(holdLo, Math.min(holdHi, Number.isFinite(hl) && hl > 0 ? Math.round(hl * 4) : holdHi));
      const fullResidForBt = fullRatioForZ;
      const bt = fullResidForBt ? runBacktest(fullResidForBt, olsResidWindow, entryZ, maxHold, stopZ, 0) : null;
      return {
        tickerA: A, tickerB: B,
        pValue: fullAdf.pValue, adfStat: fullAdf.adfStat,
        halfLife: inDays(fullAdf.halfLife), hedgeRatio: 1,
        currentZ: Number.isFinite(currentZRatio) ? currentZRatio : NaN,
        pValueRecent: recentAdf ? recentAdf.pValue : 0.5,
        adfStatRecent: recentAdf ? recentAdf.adfStat : NaN,
        halfLifeRecent: recentAdf ? inDays(recentAdf.halfLife) : Infinity,
        backtestN: bt ? bt.n : 0,
        backtestWinRate: bt ? bt.winRate : NaN,
        backtestAvgPnL: bt ? bt.avgPnL : NaN,
      } as PairResult;
    }
}


/** The row for a pair straight from two dense close series on one date axis
 *  (NaN = no bar). `limit`: bars after this index don't count (as-of replay). */
export function screenDensePair(A: string, B: string, a: Float64Array, b: Float64Array, limit: number, st: PairScreenSettings, weekKey?: ArrayLike<number> | null): PairResult | null {
  const priceA = new Float64Array(limit), priceB = new Float64Array(limit);
  let n = 0, lastKey = Number.NaN;
  for (let i = 0; i < limit; i++) {
    const x = a[i], y = b[i];
    if (!(x > 0 && y > 0)) continue;
    // Weekly: a later joint close in the same week replaces the earlier one.
    if (weekKey && n > 0 && weekKey[i] === lastKey) { priceA[n - 1] = x; priceB[n - 1] = y; continue; }
    if (weekKey) lastKey = weekKey[i];
    priceA[n] = x; priceB[n] = y; n++;
  }
  const pa = priceA.subarray(0, n), pb = priceB.subarray(0, n);
  let coint = null, lastZ = NaN;
  const zWin = daysToBars(st.olsResidWindow, st);
  if (st.model === "ols") {
    coint = engleGrangerStats(pa, pb).cointStats;
    if (coint && n >= zWin) {
      const logA = pa.map(Math.log), logB = pb.map(Math.log);
      lastZ = olsResidZAt(logA, logB, n - 1, zWin);
    }
  }
  return scoreAlignedPair(A, B, pa, pb, coint, lastZ, st);
}

export interface CointTile {
  /** Legs of the tile, and where the second block starts (0 = a block with itself). */
  labels: string[];
  series: Float64Array[];
  crossAt: number;
  limit: number;
  st: PairScreenSettings;
  /** Set to drop rows that fail the screen here, before they cross to the page. */
  filters?: PairScreenFilters | null;
  /** Weekly runs: a week id per date index (lib/pairsCointRun). */
  weekKey?: Int32Array | null;
}

/** Every pair of a tile. `at`: positions of each row's two legs in `labels`. */
export function screenTile(t: CointTile): { rows: PairResult[]; at: Int32Array; scored: number } {
  const rows: PairResult[] = [], at: number[] = [];
  const { labels, series, crossAt, limit, st, filters } = t;
  const n = labels.length;
  let scored = 0;
  for (let i = 0; i < (crossAt > 0 ? crossAt : n); i++) {
    for (let j = crossAt > 0 ? crossAt : i + 1; j < n; j++) {
      scored++;
      const r = screenDensePair(labels[i], labels[j], series[i], series[j], limit, st, t.weekKey);
      if (r && (!filters || pairPassesFilters(r, filters))) { rows.push(r); at.push(i, j); }
    }
  }
  return { rows, at: Int32Array.from(at), scored };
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
