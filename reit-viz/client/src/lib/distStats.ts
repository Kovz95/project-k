// A series' distribution (its level, or its log-returns) with a 1–99 %-clipped histogram and, for returns, the tail
// statistics: moved as they stood from components/valuation/DistributionViews (which re-exports them), so code off
// the page (the connector's Pairs run, server/alerts/pageRuns.ts) computes them without the page's components.
import { quantile, distStats, percentileRank, zScore, computeTailStats, computeReturns, type TailStats, ownHistorySample } from "@/lib/valuationContext";

export interface DistResult {
  ticker: string;
  n: number;
  min: number;
  max: number;
  mean: number;
  median: number;
  p25: number;
  p75: number;
  stdev: number;
  current: number;
  /** 0..1 */
  percentile: number;
  z: number;
  values: number[];
  hist: number[];
  binEdges: number[];
  /** present only in Returns basis: skew / excess-kurt / VaR / CVaR / ann σ */
  tail?: TailStats;
  /** true when `current`/values are log-returns shown as % (Returns basis) */
  isReturn?: boolean;
}

// `binRange` clips only the HISTOGRAM domain (all stats still use every value).
// Fat-tailed series otherwise pile ~everything into 2 of `bins` bars; Overlay and
// Box views already clip to the 1–99% quantiles for the same reason.
export function computeDistStats(
  ticker: string,
  values: number[],
  current: number,
  bins: number,
  binRange?: [number, number],
): DistResult {
  const n = values.length;
  const sorted = [...values].sort((a, b) => a - b);
  const min = sorted[0];
  const max = sorted[n - 1];
  const stats = distStats(values);
  const mean = stats ? stats.mean : values.reduce((s, v) => s + v, 0) / n;
  const stdev = stats ? stats.std : 0;
  const med = quantile(sorted, 0.5);
  const p25 = quantile(sorted, 0.25);
  const p75 = quantile(sorted, 0.75);
  const percentile = percentileRank(current, values) / 100;
  const z = zScore(current, mean, stdev);
  const hist = new Array(bins).fill(0);
  const binEdges = new Array(bins + 1);
  const loEdge = binRange ? binRange[0] : min;
  const hiEdge = binRange ? binRange[1] : max;
  if (hiEdge === loEdge) {
    for (let i = 0; i <= bins; i++) binEdges[i] = loEdge + (i - bins / 2) * 1e-9;
    hist[Math.floor(bins / 2)] = n;
  } else {
    const step = (hiEdge - loEdge) / bins;
    for (let i = 0; i <= bins; i++) binEdges[i] = loEdge + i * step;
    for (const v of values) {
      let b = Math.floor((v - loEdge) / step);
      if (binRange && (b < 0 || b >= bins)) continue; // clipped tail: excluded from the plot only
      if (b >= bins) b = bins - 1;
      if (b < 0) b = 0;
      hist[b]++;
    }
  }
  return { ticker, n, min, max, mean, median: med, p25, p75, stdev, current, percentile, z, values, hist, binEdges };
}

/** Distribution of a series' log-returns (daily, or every `stride` trading days: 5 ≈ weekly,
 *  21 ≈ monthly) with the 1–99 % histogram clip + tail stats annualised on `perYear`. */
export function computeReturnDist(label: string, values: number[], bins: number, stride = 1, perYear = 252): DistResult | null {
  const rets = computeReturns(values, stride);
  if (rets.length < 5) return null;
  const sr = [...rets].sort((a, b) => a - b);
  const d = computeDistStats(label, rets, rets[rets.length - 1], bins, [quantile(sr, 0.01), quantile(sr, 0.99)]);
  d.tail = computeTailStats(rets, perYear);
  d.isReturn = true;
  return d;
}

/** Distribution of a series' level with the 1–99 % histogram clip. */
export function computeLevelDist(label: string, values: number[], current: number, bins: number): DistResult | null {
  // A print series is distributed over its prints (≥ 4), not its bars (plan P11).
  const own = ownHistorySample(label, values, 5);
  if (!own.enough || !Number.isFinite(current)) return null;
  values = own.sample;
  const sv = [...values].sort((a, b) => a - b);
  return computeDistStats(label, values, current, bins, [quantile(sv, 0.01), quantile(sv, 0.99)]);
}
