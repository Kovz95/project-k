import { isPrintSeriesMetric } from "@shared/derivedMetrics";
// ONE own-history convention for "where does this value sit vs its own
// history" (docs/valuation-pairs-consolidation-plan.md §3 move 6, phase X0).
// Before X0 the same question was answered five ways (Valuation, Re-Rate,
// Distributions, Attribution's valuation strip, Premium/Discount's stat card,
// Ranking's Hist columns) with four conventions. Now:
//
//   • σ is the SAMPLE standard deviation (n − 1);
//   • percentile = (count strictly below) / (n − 1) × 100 — 0 at the minimum,
//     100 at the maximum, the Bloomberg / FactSet PERCENTRANK convention;
//   • the history sample INCLUDES the current observation (it is its last
//     point) and is sliced by the caller in trading days / bars;
//   • a near-constant history has no meaningful z (NaN), not an explosion.
//
// Pure — no DOM, no dataService — so the nightly alert worker and the golden
// tests (scripts/test-valuation-context.ts) share it. lib/valuationRerate
// re-exports the primitives, so Re-Rate / Residence keep their numbers to the
// bit; Ranking's Hist % / Hist Z already used this convention. The pages whose
// numbers moved (third decimal) are listed in the plan's §5 X0 record.

export interface DistStats {
  n: number;
  mean: number;
  std: number;
  median: number;
  p10: number;
  p25: number;
  p75: number;
  p90: number;
  min: number;
  max: number;
}

/** Linear-interpolated quantile of a sorted-ascending array, q in [0,1]. */
export function quantile(sortedAsc: number[], q: number): number {
  const n = sortedAsc.length;
  if (n === 0) return NaN;
  if (n === 1) return sortedAsc[0];
  const pos = (n - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sortedAsc[lo];
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (pos - lo);
}

/** Sample moments + quantiles of the finite values; null below 2 points. */
export function distStats(values: number[]): DistStats | null {
  const v = values.filter((x) => Number.isFinite(x));
  if (v.length < 2) return null;
  const sorted = [...v].sort((a, b) => a - b);
  const mean = v.reduce((s, x) => s + x, 0) / v.length;
  const std = Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / (v.length - 1));
  return {
    n: v.length,
    mean,
    std,
    median: quantile(sorted, 0.5),
    p10: quantile(sorted, 0.1),
    p25: quantile(sorted, 0.25),
    p75: quantile(sorted, 0.75),
    p90: quantile(sorted, 0.9),
    min: sorted[0],
    max: sorted[sorted.length - 1],
  };
}

/** Percentile rank (0–100) of `value` within `values` — count strictly below / (n−1); 50 when n ≤ 1. */
export function percentileRank(value: number, values: number[]): number {
  const v = values.filter((x) => Number.isFinite(x));
  if (v.length <= 1) return 50;
  const below = v.reduce((acc, x) => acc + (x < value ? 1 : 0), 0);
  return (below / (v.length - 1)) * 100;
}

/** (value − mean) / std, 0 when std is not positive. */
export function zScore(value: number, mean: number, std: number): number {
  return std > 0 ? (value - mean) / std : 0;
}

/** True when σ is float noise on a (near-)constant history — z is meaningless. */
export function degenerateStd(mean: number, std: number): boolean {
  return !(std > Math.max(Math.abs(mean), 1e-6) * 1e-9);
}

export interface HistoryContext extends DistStats {
  /** The observation being placed (defaults to the last finite value). */
  now: number;
  /** (now − mean) / sample σ; NaN on a degenerate history. */
  z: number;
  /** Percentile rank 0–100, strictly-below / (n−1). */
  pct: number;
  /** (now − mean) / mean × 100; NaN when the mean is 0. */
  premiumPct: number;
}

/**
 * Where `now` sits versus `values` (its own history, which normally includes
 * `now` as the last point). Null below 2 finite points or when `now` is not
 * finite.
 */
export function historyContext(values: number[], now?: number): HistoryContext | null {
  const v = values.filter((x) => Number.isFinite(x));
  const cur = now ?? v[v.length - 1];
  if (!Number.isFinite(cur)) return null;
  const s = distStats(v);
  if (!s) return null;
  return {
    ...s,
    now: cur,
    z: degenerateStd(s.mean, s.std) ? NaN : (cur - s.mean) / s.std,
    pct: percentileRank(cur, v),
    premiumPct: s.mean !== 0 ? ((cur - s.mean) / s.mean) * 100 : NaN,
  };
}

// ── Distribution shape of a RETURN series ────────────────────────────────────
// Population (method-of-moments) skew / excess kurtosis + historical VaR / CVaR
// + annualised σ. These describe the SHAPE of a return distribution, not where
// a level sits in its history, so they keep their population moments (the
// Distributions page's Returns basis; Re-Rate's Tails family after X2).

export interface TailStats {
  skew: number;      // population skewness, m3 / sd^3
  exKurt: number;    // excess kurtosis (0 = normal)
  var5: number;      // 5% historical VaR (5th-percentile return, typically < 0)
  cvar5: number;     // 5% CVaR / expected shortfall (mean of returns at or below var5)
  annVol: number;    // annualised σ = per-period population sd × √(periods a year: 252 / 52 / 12)
}

// Period-over-period LOG returns of a series. Only defined on a strictly positive
// scale (prices, multiples, yields) — for anything that can cross zero we return []
// so the caller marks it n/a in Returns basis.
export function computeReturns(vals: number[], stride = 1): number[] {
  if (!vals.every((v) => v > 0)) return [];
  // Weekly / monthly: every `stride`-th value counted back from the latest (the series carries
  // no dates; 5 / 21 trading days ≈ a week / month), oldest first.
  if (stride > 1) {
    const s: number[] = [];
    for (let i = vals.length - 1; i >= 0; i -= stride) s.push(vals[i]);
    vals = s.reverse();
  }
  const out: number[] = [];
  for (let i = 1; i < vals.length; i++) {
    const a = vals[i - 1], b = vals[i];
    if (a > 0 && b > 0 && Number.isFinite(a) && Number.isFinite(b)) out.push(Math.log(b / a));
  }
  return out;
}

export function computeTailStats(returns: number[], perYear = 252): TailStats {
  const n = returns.length;
  const mean = returns.reduce((s, v) => s + v, 0) / n;
  let m2 = 0, m3 = 0, m4 = 0;
  for (const v of returns) {
    const d = v - mean;
    const d2 = d * d;
    m2 += d2; m3 += d2 * d; m4 += d2 * d2;
  }
  m2 /= n; m3 /= n; m4 /= n;
  const sd = Math.sqrt(m2);
  const skew = sd > 0 ? m3 / (sd * sd * sd) : 0;
  const exKurt = m2 > 0 ? m4 / (m2 * m2) - 3 : 0;
  const sorted = [...returns].sort((a, b) => a - b);
  const var5 = quantile(sorted, 0.05);
  let sum = 0, cnt = 0;
  for (const v of sorted) {
    if (v <= var5) { sum += v; cnt++; } else break;
  }
  const cvar5 = cnt > 0 ? sum / cnt : var5;
  const annVol = sd * Math.sqrt(perYear);
  return { skew, exKurt, var5, cvar5, annVol };
}

// ── Print series (parsed fundamentals) in own-history stats (plan P11) ──────
// A fundamental prints once a quarter / year: its history is a handful of
// PRINTS, not bars. Every own-history view (Ranking Hist %, Re-rate, the
// Attribution strip, Distributions) samples the prints — a forward-filled
// daily array collapses to its value changes — and needs at least MIN_PRINTS
// of them, instead of the bar-count gates the daily metrics use.
export const MIN_PRINTS = 4;
/** Print-count windows that replace day windows for a print series (short / mid / long ≈ 2 / 3 / 5 years of quarters). */
export const PRINT_WINDOWS = { short: 8, mid: 12, long: 20 } as const;

/** True for parsed fundamentals, their transforms, the reported × market ratios and guidance (shared rule). */
export const isPrintSeries = (metric: string | null | undefined): boolean => !!metric && isPrintSeriesMetric(metric);

/** The distinct prints in a series: consecutive equal values (a forward-filled
 *  step) count once; non-finite values are skipped. `nPrints` keeps the last n. */
export function printSample(values: readonly number[], nPrints?: number): number[] {
  const out: number[] = [];
  let prev: number | null = null;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (prev === null || v !== prev) out.push(v);
    prev = v;
  }
  return nPrints != null && nPrints > 0 && out.length > nPrints ? out.slice(-nPrints) : out;
}

/** The history a metric's own-history stats should run on: the prints for a
 *  print series (gate MIN_PRINTS), the bars as given for a daily series (gate
 *  `minBars`, the caller's own rule). */
export function ownHistorySample(metric: string | null | undefined, values: readonly number[], minBars: number, nPrints?: number): { sample: number[]; enough: boolean; prints: boolean } {
  if (isPrintSeries(metric)) {
    const sample = printSample(values, nPrints);
    return { sample, enough: sample.length >= MIN_PRINTS, prints: true };
  }
  const sample = values.filter((x) => Number.isFinite(x));
  return { sample, enough: sample.length >= minBars, prints: false };
}
