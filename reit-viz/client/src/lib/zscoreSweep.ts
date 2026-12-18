// Z-Score optimizer engine — extracted from ZScoreOptimizer.tsx so the
// window sweep can run in a Web Worker (workers/zscoreSweep.worker.ts)
// with the same kernel doubling as the main-thread fallback. Pure compute.
import {
  computeForwardProfile,
  summarizeSignals,
  computeCompositeScore,
} from "@/lib/forwardReturns";
import type { ForwardReturnProfile, SignalSummary, CompositeScore, ReturnBand } from "@/lib/forwardReturns";
import { yieldMain } from "@/lib/yieldMain";
import {
  computeFracDiff, computeIqrPosition, computeMinMaxNorm, computePctBandPosition, computePctileDispersion, computeRankRoc,
  computeRegResidual, computeRobustZScore, computeRollingPercentile, computeWinsorizedZScore, onSeries,
} from "@/lib/engine/charts";

const nulls = (n: number): (number | null)[] => new Array<number | null>(n).fill(null);
const asNaN = (v: (number | null)[]): number[] => v.map((x) => x ?? NaN);
const scaled = (v: (number | null)[], f: (x: number) => number): (number | null)[] => v.map((x) => (x == null ? null : f(x)));

export const CANDIDATE_WINDOWS = [21, 42, 63, 126, 189, 252, 378, 504, 756, 1260];
/** Fractional-differencing orders co-swept when the FracDiff pre-transform is
 *  on. Small d retains long memory; d→1 approaches a first difference. */
export const CANDIDATE_D = [0.2, 0.3, 0.4, 0.5, 0.6];

export interface WindowResult {
  window: number;
  /** Winning frac-diff order for this window when the FracDiff transform is on. */
  d?: number;
  buySummary: SignalSummary;
  sellSummary: SignalSummary;
  buyComposite: CompositeScore;
  sellComposite: CompositeScore;
  compositeScore: number;
  buyRevSummary?: SignalSummary;
  sellRevSummary?: SignalSummary;
  buyRevComposite?: CompositeScore;
  sellRevComposite?: CompositeScore;
  buyProfiles?: ForwardReturnProfile[];
  sellProfiles?: ForwardReturnProfile[];
  buyRevProfiles?: ForwardReturnProfile[];
  sellRevProfiles?: ForwardReturnProfile[];
}

// ── Engine ──

export function computeRollingZScores(values: number[], window: number): (number | null)[] {
  const result: (number | null)[] = new Array(values.length).fill(null);
  for (let i = 1; i < values.length; i++) {
    const start = Math.max(0, i - window);
    const slice = values.slice(start, i);
    const n = slice.length;
    if (n < 2) continue;
    let sum = 0;
    let sumSq = 0;
    for (let j = 0; j < n; j++) {
      sum += slice[j];
      sumSq += slice[j] * slice[j];
    }
    const mean = sum / n;
    const variance = sumSq / n - mean * mean;
    const std = Math.sqrt(Math.max(0, variance));
    if (std > 0) result[i] = (values[i] - mean) / std;
  }
  return result;
}

/** Fractional differencing (López de Prado, fixed-width, weights down to 1e-4) of a series, kept INDEX-ALIGNED to the
 *  input: NaN in the warm-up, so it drops straight into computeRollingZScores (a NaN-in-window yields a null z there)
 *  without shifting the forward-return indexing against priceValues. Charts' Fractional Difference (the engine's
 *  frac_diff, lib/engine/charts): on ln(x) when the series is strictly positive. */
export function fracDiffAligned(values: number[], d: number): number[] {
  if (values.length < 20 || d <= 0) return new Array<number>(values.length).fill(NaN);
  return asNaN(onSeries(values, (bars) => computeFracDiff(bars, d)));
}

export type TransformKind = "none" | "fracdiff" | "robustz" | "detrend" | "minmax" | "pctile" | "pctspread" | "winsorz" | "iqrpos" | "rankroc" | "pctldisp";

/** Rolling WINSORIZED z-score (clip window to [clipPct,100−clipPct] then raw value vs clipped mean/σ) — robust
 *  standardizer, ±σ crossings. Charts' Winsorized Z-Score (the engine's winsor_zscore). */
export function rollingWinsorZ(values: number[], window: number, clipPct = 5): (number | null)[] {
  if (window < 5) return nulls(values.length);
  return onSeries(values, (bars) => computeWinsorizedZScore(bars, window, clipPct));
}

/** Rolling IQR position centered so the Tukey fences (Q±1.5·IQR) land at ±2: (IQR position − 50)/100, on Charts'
 *  IQR Position (the engine's iqr_position). ±2 crossing = a Tukey-fence outlier. */
export function rollingIqrCentered(values: number[], window: number): (number | null)[] {
  if (window < 5) return nulls(values.length);
  return scaled(onSeries(values, (bars) => computeIqrPosition(bars, window)), (v) => (v - 50) / 100);
}

/** Rolling rate-of-change of percentile rank, scaled /25 so a 50-point rank move ≈ a ±2 crossing: Charts' Rank Rate
 *  of Change (the engine's rank_roc). Momentum of the rank itself. */
export function rollingRankRocSignal(values: number[], window: number, lookback = 10): (number | null)[] {
  if (window < 5) return nulls(values.length);
  return scaled(onSeries(values, (bars) => computeRankRoc(bars, window, lookback)), (v) => v / 25);
}

/** Rolling ROBUST z-score (median/MAD, ×1.4826 → σ-equivalent), INDEX-ALIGNED with null warm-up — a drop-in
 *  standardizer swap for computeRollingZScores that keeps the same ±σ crossing thresholds but resists outliers.
 *  Charts' Robust Z-Score (the engine's robust_zscore): 0 where the MAD is 0, where this file's copy had none. */
export function rollingRobustZ(values: number[], window: number): (number | null)[] {
  if (window < 3) return nulls(values.length);
  return onSeries(values, (bars) => computeRobustZScore(bars, window));
}

/** Rolling regression RESIDUAL (detrend), INDEX-ALIGNED with NaN warm-up: value minus its local log-linear fit at
 *  the current bar, as % deviation when the series is strictly positive (else raw residual). Feeds the rolling
 *  z-score exactly like fracDiffAligned. Charts' Regression Residual (the engine's reg_residual). */
export function regResidAligned(values: number[], window: number): number[] {
  if (window < 10) return new Array<number>(values.length).fill(NaN);
  return asNaN(onSeries(values, (bars) => computeRegResidual(bars, window)));
}

/** Rolling MIN-MAX position within the window, CENTERED and rescaled to a ±σ-like axis: 0..100 → −2..+2
 *  ((mm−50)/25), on Charts' Min-Max Position (the engine's minmax_norm). Lets the bounded range oscillator reuse the
 *  optimizer's ±threshold crossing logic — ±2 = range extremes, ±1 = 25/75. */
export function rollingMinMaxCentered(values: number[], window: number): (number | null)[] {
  if (window < 2) return nulls(values.length);
  return scaled(onSeries(values, (bars) => computeMinMaxNorm(bars, window)), (v) => (v - 50) / 25);
}

/** Rolling PERCENTILE rank (0–100) of the current value within its window, CENTERED to a ±σ-like axis ((pct−50)/25),
 *  on Charts' Percent Rank (the engine's percent_rank). The RANK-position cousin of min-max's linear position. */
export function rollingPercentileCentered(values: number[], window: number): (number | null)[] {
  if (window < 5) return nulls(values.length);
  return scaled(onSeries(values, (bars) => computeRollingPercentile(bars, window)), (v) => (v - 50) / 25);
}

/** Rolling PERCENTILE-BAND position (winsorized min-max): position of the value within its [loPct, hiPct] band,
 *  CENTERED to a ±σ-like axis ((pos−50)/25), on the engine's percentile lines (lib/engine/charts
 *  computePctBandPosition). Outlier-robust vs min-max — a single spike can't stretch the band. */
export function rollingPctBandCentered(values: number[], window: number, hiPct = 80, loPct = 20): (number | null)[] {
  if (window < 5) return nulls(values.length);
  return scaled(onSeries(values, (bars) => computePctBandPosition(bars, window, hiPct, loPct)), (v) => (v - 50) / 25);
}

/** Rolling z-score of the inter-percentile DISPERSION (P90−P10 as % of median):
 *  a robust volatility measure standardized against its own recent history, so
 *  ±threshold crossings flag unusually WIDE (expansion) or NARROW (compression)
 *  ranges. Two-stage: dispersion over `window`, then z over a trailing `window`
 *  of dispersions (≈2·window warm-up). */
export function rollingDispersionZ(values: number[], window: number): (number | null)[] {
  const n = values.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (window < 5) return out;
  // The dispersion is Charts' Percentile Dispersion (the engine's pctl_dispersion); its z-score is this optimizer's.
  const disp = asNaN(onSeries(values, (bars) => computePctileDispersion(bars, window, 90, 10)));
  for (let i = 2 * (window - 1); i < n; i++) {
    let sum = 0, cnt = 0;
    for (let j = i - window + 1; j <= i; j++) if (Number.isFinite(disp[j])) { sum += disp[j]; cnt++; }
    if (cnt < 3) continue;
    const mean = sum / cnt;
    let ss = 0;
    for (let j = i - window + 1; j <= i; j++) if (Number.isFinite(disp[j])) ss += (disp[j] - mean) ** 2;
    const sd = Math.sqrt(ss / cnt);
    if (sd > 0) out[i] = (disp[i] - mean) / sd;
  }
  return out;
}

/** Build the standardized signal series (crossed at ±threshold) for a given
 *  source pre-transform. Robust-Z / Min-Max / Percentile / Percentile-Spread
 *  replace the z-score outright with their own bounded/robust standardizer;
 *  Frac-Diff and Detrend pre-transform the series and then z-score it. */
export function standardizedSignal(values: number[], window: number, transform: TransformKind, fracDiffD: number): (number | null)[] {
  if (transform === "robustz") return rollingRobustZ(values, window);
  if (transform === "minmax") return rollingMinMaxCentered(values, window);
  if (transform === "pctile") return rollingPercentileCentered(values, window);
  if (transform === "pctspread") return rollingPctBandCentered(values, window);
  if (transform === "winsorz") return rollingWinsorZ(values, window);
  if (transform === "iqrpos") return rollingIqrCentered(values, window);
  if (transform === "rankroc") return rollingRankRocSignal(values, window);
  if (transform === "pctldisp") return rollingDispersionZ(values, window);
  const src = transform === "fracdiff" ? fracDiffAligned(values, fracDiffD)
    : transform === "detrend" ? regResidAligned(values, window)
      : values;
  return computeRollingZScores(src, window);
}

export function analyzeWindow(
  metricValues: number[],
  priceValues: number[],
  window: number,
  buyThreshold: number,
  sellThreshold: number,
  targetReturn: number,
  band: ReturnBand | null,
  signalType: "breakout" | "reversion" | "both",
  weeklyCloses?: number[],
  weeklyResult?: { dailyIndexMap: number[] },
  transform: TransformKind = "none",
  fracDiffD = 0.4,
): WindowResult {
  const zScores = standardizedSignal(metricValues, window, transform, fracDiffD);
  const useBand = band !== null;
  const doBreakout = signalType === "breakout" || signalType === "both";
  const doReversion = signalType === "reversion" || signalType === "both";

  const profileFor = (i: number, direction: "buy" | "sell"): ForwardReturnProfile | null => {
    if (weeklyCloses && weeklyResult) {
      // Map weekly index back to its daily end-of-week index, then profile on weekly closes.
      const dailyIdx = weeklyResult.dailyIndexMap[i] ?? -1;
      if (dailyIdx < 0) return null;
      return computeForwardProfile(weeklyCloses, dailyIdx, targetReturn, direction, band);
    }
    return computeForwardProfile(priceValues, i, targetReturn, direction, band);
  };

  const buyBrk: ForwardReturnProfile[] = [];
  const sellBrk: ForwardReturnProfile[] = [];
  const buyRev: ForwardReturnProfile[] = [];
  const sellRev: ForwardReturnProfile[] = [];

  let prevZ: number | null = null;
  for (let i = 0; i < zScores.length; i++) {
    const z = zScores[i];
    if (z === null) { prevZ = null; continue; }
    if (prevZ !== null) {
      if (doBreakout && prevZ >= buyThreshold && z < buyThreshold) {
        const p = profileFor(i, "buy"); if (p !== null) buyBrk.push(p);
      }
      if (doBreakout && prevZ <= sellThreshold && z > sellThreshold) {
        const p = profileFor(i, "sell"); if (p !== null) sellBrk.push(p);
      }
      if (doReversion && prevZ < buyThreshold && z >= buyThreshold) {
        const p = profileFor(i, "buy"); if (p !== null) buyRev.push(p);
      }
      if (doReversion && prevZ > sellThreshold && z <= sellThreshold) {
        const p = profileFor(i, "sell"); if (p !== null) sellRev.push(p);
      }
    }
    prevZ = z;
  }

  const buySummary = summarizeSignals(doBreakout ? buyBrk : buyRev, "buy");
  const sellSummary = summarizeSignals(doBreakout ? sellBrk : sellRev, "sell");
  const buyComposite = computeCompositeScore(buySummary, "buy", useBand);
  const sellComposite = computeCompositeScore(sellSummary, "sell", useBand);

  let buyRevSummary: SignalSummary | undefined;
  let sellRevSummary: SignalSummary | undefined;
  let buyRevComposite: CompositeScore | undefined;
  let sellRevComposite: CompositeScore | undefined;
  if (signalType === "both") {
    buyRevSummary = summarizeSignals(buyRev, "buy");
    sellRevSummary = summarizeSignals(sellRev, "sell");
    buyRevComposite = computeCompositeScore(buyRevSummary, "buy", useBand);
    sellRevComposite = computeCompositeScore(sellRevSummary, "sell", useBand);
  }

  let directionCount = ((buySummary?.count ?? 0) > 0 ? 1 : 0) + ((sellSummary?.count ?? 0) > 0 ? 1 : 0);
  let scoreSum = buyComposite.score + sellComposite.score;
  if (signalType === "both") {
    if ((buyRevSummary?.count ?? 0) > 0) { directionCount++; scoreSum += buyRevComposite!.score; }
    if ((sellRevSummary?.count ?? 0) > 0) { directionCount++; scoreSum += sellRevComposite!.score; }
  }
  const compositeScore = directionCount > 0 ? scoreSum / directionCount : 0;

  return {
    window,
    buySummary,
    sellSummary,
    buyComposite,
    sellComposite,
    compositeScore: Math.round(compositeScore),
    buyRevSummary,
    sellRevSummary,
    buyRevComposite,
    sellRevComposite,
    buyProfiles: buyBrk,
    sellProfiles: sellBrk,
    buyRevProfiles: buyRev,
    sellRevProfiles: sellRev,
  };
}

// ── Per-ticker sweep (the loop the page used to run inline) ──

export interface ZscoreSweepPayload {
  metricSeries: number[];
  priceSeries: number[];
  buyThreshold: number;
  sellThreshold: number;
  targetReturn: number;
  band: ReturnBand | null;
  signalType: "breakout" | "reversion" | "both";
  weeklyCloses?: number[];
  weeklyResult?: { dailyIndexMap: number[] };
  transform: TransformKind;
}

export async function runZscoreSweep(p: ZscoreSweepPayload): Promise<WindowResult[]> {
  // Frac-diff co-sweeps CANDIDATE_D; other transforms have no extra knob.
  // Keep the best-scoring d per window so the table stays one row/window.
  const dList = p.transform === "fracdiff" ? CANDIDATE_D : [null];
  const windowResults: WindowResult[] = [];
  for (const w of CANDIDATE_WINDOWS) {
    if (w > p.metricSeries.length * 0.8) continue;
    await yieldMain(); // main-thread fallback stays responsive; no-op cost in a worker
    let bestForW: WindowResult | null = null;
    for (const dd of dList) {
      const wr = analyzeWindow(p.metricSeries, p.priceSeries, w, p.buyThreshold, p.sellThreshold, p.targetReturn, p.band, p.signalType, p.weeklyCloses, p.weeklyResult, p.transform, dd ?? 0.4);
      if (dd != null) wr.d = dd;
      if (!bestForW || wr.compositeScore > bestForW.compositeScore) bestForW = wr;
    }
    if (bestForW) windowResults.push(bestForW);
  }
  return windowResults;
}
