// Sigma › math on any metric (docs/metric-expansion-plan.md §3.6, M3).
//
// The σ helpers the Sigma tab (pages/eventlab/SigmaFamily.tsx) runs on, moved here so
// the tests can check them. One optional argument, `lvl`, picks the change rule:
//   lvl undefined → log return ln(b / a), both sides > 0 (price, and any metric in % mode)
//   lvl = scale   → level change (b − a) × scale in the metric's unit (bp for a yield)
// Price never passes `lvl`, so every price number is exactly what the page computed before.
//
// `lvl` is the CLIENT spec's scale (metricView().spec.scale): getMetricSeries hands decimal-
// percent metrics over ×100 (Dividend Yield 4.5, not 0.045), so their bp scale is 100.
import { densityGate, sigmaMinChanges, type GateResult } from "@shared/metricDensity";

export const EWMA_LAMBDA = 0.94;

/** One step's move: log return (lvl undefined) or level change × lvl. null when undefined. */
export function sigmaStep(prev: number | null | undefined, curr: number | null | undefined, lvl?: number): number | null {
  if (prev == null || curr == null || !Number.isFinite(prev) || !Number.isFinite(curr)) return null;
  if (lvl == null) return prev > 0 && curr > 0 ? Math.log(curr / prev) : null;
  return (curr - prev) * lvl;
}

/** A move as the tables show it: log → simple fraction (exp − 1); level → unchanged (in the unit). */
export function moveShown(move: number | null | undefined, lvl?: number): number | null {
  if (move == null || !Number.isFinite(move)) return null;
  return lvl == null ? Math.exp(move) - 1 : move;
}

export function sampleStd(arr: number[]): number | null {
  if (arr.length < 2) return null;
  const mean = arr.reduce((acc, v) => acc + v, 0) / arr.length;
  const sumSq = arr.reduce((acc, v) => acc + (v - mean) * (v - mean), 0);
  return Math.sqrt(sumSq / (arr.length - 1));
}

/** Step moves over a close series (log returns on price; see sigmaStep). */
export function logReturns(closes: number[], lvl?: number): number[] {
  const rets: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const r = sigmaStep(closes[i - 1], closes[i], lvl);
    if (r != null) rets.push(r);
  }
  return rets;
}

export function rollingSum(arr: number[], windowSize: number): number[] {
  if (windowSize <= 1) return arr.slice();
  if (arr.length < windowSize) return [];
  const result = new Array(arr.length - windowSize + 1);
  let sum = 0;
  for (let i = 0; i < windowSize; i++) sum += arr[i];
  result[0] = sum;
  for (let i = windowSize; i < arr.length; i++) {
    sum += arr[i] - arr[i - windowSize];
    result[i - windowSize + 1] = sum;
  }
  return result;
}

export function ewmaVol(returns: number[], lambda: number = EWMA_LAMBDA): number | null {
  if (returns.length < 5) return null;
  const warmupLen = Math.max(5, Math.min(20, Math.floor(returns.length / 4)));
  const warmup = returns.slice(0, warmupLen);
  const warmupMean = warmup.reduce((acc, v) => acc + v, 0) / warmupLen;
  let variance = warmup.reduce((acc, v) => acc + (v - warmupMean) * (v - warmupMean), 0) / warmupLen;
  for (let i = warmupLen; i < returns.length; i++) {
    const r = returns[i - 1];
    variance = lambda * variance + (1 - lambda) * r * r;
  }
  return !Number.isFinite(variance) || variance <= 0 ? null : Math.sqrt(variance);
}

export function empiricalPercentile(distribution: number[], value: number): number | null {
  if (!Number.isFinite(value) || distribution.length === 0) return null;
  let below = 0;
  let equal = 0;
  for (const v of distribution) {
    if (Number.isFinite(v)) {
      if (v < value) below++;
      else if (v === value) equal++;
    }
  }
  return (below + 0.5 * equal) / distribution.length * 100;
}

export interface VolAndDistribution {
  sigmaDaily: number | null;
  sigmaEwmaDaily: number | null;
  hvWindow: number;
  nDayReturnDistribution: number[];
}

export function computeVolAndDistribution(
  closes: number[],
  endIdx: number,
  lookbackDays: number,
  horizonN: number,
  lvl?: number,
): VolAndDistribution {
  if (endIdx < 1) {
    return { sigmaDaily: null, sigmaEwmaDaily: null, hvWindow: 0, nDayReturnDistribution: [] };
  }
  const startIdx = Math.max(1, endIdx - lookbackDays + 1);
  const window = closes.slice(Math.max(0, startIdx - 1), endIdx + 1);
  const rets = logReturns(window, lvl);
  if (rets.length < 5) {
    return { sigmaDaily: null, sigmaEwmaDaily: null, hvWindow: rets.length, nDayReturnDistribution: [] };
  }
  const sigmaDaily = sampleStd(rets);
  const sigmaEwmaDaily = ewmaVol(rets);
  const nDayDist = rollingSum(rets, Math.max(1, horizonN));
  return {
    sigmaDaily,
    sigmaEwmaDaily,
    hvWindow: rets.length,
    nDayReturnDistribution: nDayDist,
  };
}

/** The move fields a Sigma row carries. */
export interface SigmaMoveFields {
  last: number | null;
  previousClose: number | null;
  dollarChange: number | null;
  pctChange: number | null;
  logReturnToday: number | null;
  logReturnN: number | null;
  pctChangeN: number | null;
  sigmaMove: number | null;
  sigmaMoveEwma: number | null;
  percentile: number | null;
  percentileN: number;
}

/**
 * A row's latest trailing `w`-bar move from its stored closes, in σ units of the row's own
 * σ (Period mode; Live mode on a metric, which has no live quote). On price (`lvl` undefined)
 * this is exactly the Period-mode code the page had: log return, pctChange = exp − 1.
 */
export function periodMoveFields<R extends { closes: number[]; sigmaDaily: number | null; sigmaEwmaDaily: number | null }>(
  row: R, w: number, lookbackDays: number, lvl?: number,
): R & SigmaMoveFields {
  const sqrtW = Math.sqrt(w);
  const closes = row.closes;
  const nlen = closes.length;
  if (nlen <= w) {
    return { ...row, last: null, previousClose: null, dollarChange: null, pctChange: null, logReturnToday: null, logReturnN: null, pctChangeN: null, sigmaMove: null, sigmaMoveEwma: null, percentile: null, percentileN: 0 };
  }
  const lastClose = closes[nlen - 1];
  const prevClose = closes[nlen - 1 - w];
  let logRet: number | null = null;
  let sigmaMove: number | null = null;
  let sigmaMoveEwma: number | null = null;
  let pctChangeN: number | null = null;
  let percentile: number | null = null;
  let percentileN = 0;
  const step = sigmaStep(prevClose, lastClose, lvl);
  if (step != null) {
    logRet = step;
    pctChangeN = moveShown(step, lvl);
    if (row.sigmaDaily != null && row.sigmaDaily > 0) sigmaMove = logRet / (row.sigmaDaily * sqrtW);
    if (row.sigmaEwmaDaily != null && row.sigmaEwmaDaily > 0) sigmaMoveEwma = logRet / (row.sigmaEwmaDaily * sqrtW);
    const dist = computeVolAndDistribution(closes, nlen - 1, lookbackDays, w, lvl).nDayReturnDistribution;
    if (dist.length > 0) {
      percentile = empiricalPercentile(dist, logRet);
      percentileN = dist.length;
    }
  }
  const dollarChange = Number.isFinite(lastClose) && Number.isFinite(prevClose) ? lastClose - prevClose : null;
  return { ...row, last: lastClose, previousClose: prevClose, dollarChange, pctChange: pctChangeN, logReturnToday: null, logReturnN: logRet, pctChangeN, sigmaMove, sigmaMoveEwma, percentile, percentileN };
}

/**
 * Can σ be measured on this metric series over the lookback ending at `endIdx`?
 * densityGate("sigma") on the RAW (daily-stored) points covering the lookback span
 * (`spanDays` stored points ≈ lookback bars × bars-per-day factor): quarterly or sparser
 * series are blocked, and so is a window with too few non-zero changes (sigmaMinChanges:
 * 60% of the window, 15–60).
 * Price never calls this.
 */
export function sigmaGateFor(
  dates: readonly string[],
  values: ReadonlyArray<number | null>,
  spanDays: number,
  endIdx: number = values.length - 1,
): GateResult {
  const from = Math.max(0, endIdx - Math.max(1, Math.floor(spanDays)));
  const pts: Array<{ time: string; value: number }> = [];
  for (let i = from; i <= endIdx && i < values.length; i++) {
    const v = values[i];
    if (v != null && Number.isFinite(v) && dates[i]) pts.push({ time: dates[i], value: v });
  }
  return densityGate("sigma", pts, { minNonZero: sigmaMinChanges(pts.length - 1) });
}

/** Short cell tag for a blocked gate ("quarterly" / "12/60 changes"). */
export function gateTag(g: GateResult): string {
  if (g.info.freq === "quarterly") return "quarterly";
  if (g.info.freq === "monthly") return "monthly";
  const need = sigmaMinChanges(g.info.points - 1);
  if (g.info.nonZeroChanges < need) return `${g.info.nonZeroChanges}/${need} changes`;
  return "sparse";
}
