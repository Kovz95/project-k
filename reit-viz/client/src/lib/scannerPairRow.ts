// One Scanner pair row. Its own file so the pairs worker can import it without
// scannerEngine's app imports.
import { analyzePairSignals } from "@/lib/pairSignalAnalyzer";

export type ScannerPoint = { time: string; value: number };

/** How often a bucket's trade worked: the share of its 20-day moves that went
 *  the way its average went. Not `hit_20d`, which counts reversals by bucket
 *  side, and with opposite signs for singles and pairs. */
export function tradeHitOf(b: { avg_20d?: number | null; up_20d?: number | null } | null | undefined): number | null {
  if (!b || b.avg_20d == null || b.up_20d == null) return null;
  return b.avg_20d >= 0 ? b.up_20d : 100 - b.up_20d;
}

/** What a Scanner pair alert needs before it fires. Picked on real groups: a
 *  bucket with a direction and enough samples passes about 97% of pairs. 20-day
 *  windows overlap, so n overstates the evidence and the bar on it is high. The
 *  nightly list is the strongest `top` that clear the bar. */
export const SCANNER_PAIR_ALERT = { minN: 100, minTradeHit: 75, minMovePct: 3, top: 25 };
export type ScannerPairAlertRule = typeof SCANNER_PAIR_ALERT;

/** Strength of a pair row for an alert, or null when it doesn't qualify. */
export function scannerPairAlertScore(
  r: { n: number; tradeHit20d?: number | null; expectedMove20dPct: number | null },
  rule: ScannerPairAlertRule = SCANNER_PAIR_ALERT,
): number | null {
  const hit = r.tradeHit20d;
  const move = Math.abs(r.expectedMove20dPct ?? 0);
  if (hit == null || r.n < rule.minN || hit < rule.minTradeHit || move < rule.minMovePct) return null;
  return (hit - 50) * move * Math.log10(r.n + 1);
}

export interface PairResult {
  tickerA: string;
  tickerB: string;
  classA: string;
  classB: string;
  ratio: number;
  bestSignal: string | null;
  bestSignalValue: number | null;
  bestBucketLabel: string;
  direction: string | null;
  quality: number;
  expectedMove20dPct: number | null;
  expectedRatio20d: number | null;
  expectedAIfBFlat: number | null;
  expectedBIfAFlat: number | null;
  hit20d: number | null;
  /** Share of past 20-day moves that went this row's way. See tradeHitOf. */
  tradeHit20d?: number | null;
  n: number;
}

/** One Pairs row, exactly as runScan builds it. */
export function scannerPairRow(tA: string, tB: string, classA: string, classB: string, pA: ScannerPoint[], pB: ScannerPoint[]): PairResult {
  const pairAnalysis = analyzePairSignals(pA, pB, tA, tB);
  if (pairAnalysis) {
    const best = pairAnalysis.bestNow;
    return { tickerA: tA, tickerB: tB, classA, classB, ratio: pairAnalysis.currentRatio, bestSignal: best?.signal ?? null, bestSignalValue: best?.currentSignalValue ?? null, bestBucketLabel: best?.bucket.label ?? "current buckets too small (n<20)", direction: best?.direction ?? null, quality: best?.bucket.quality ?? 0, expectedMove20dPct: best?.expectedMove20dPct ?? null, expectedRatio20d: best?.expectedRatio20d ?? null, expectedAIfBFlat: best?.expectedAPrice20dIfBHolds ?? null, expectedBIfAFlat: best?.expectedBPrice20dIfAHolds ?? null, hit20d: best?.bucket.hit_20d ?? null, tradeHit20d: tradeHitOf(best?.bucket), n: best?.bucket.n ?? 0 };
  }
  return { tickerA: tA, tickerB: tB, classA, classB, ratio: NaN, bestSignal: null, bestSignalValue: null, bestBucketLabel: "insufficient overlap (<250 bars)", direction: null, quality: 0, expectedMove20dPct: null, expectedRatio20d: null, expectedAIfBFlat: null, expectedBIfAFlat: null, hit20d: null, n: 0 };
}
