// One Scanner pair row. Its own file so the pairs worker can import it without
// scannerEngine's app imports.
import { analyzePairSignals } from "@/lib/pairSignalAnalyzer";
import { tradeHitOf } from "@/lib/tradeEdge";
import { SCANNER_PAIR_ALERT, type ScannerPairAlertRule } from "@/lib/scannerDefaults";

export { tradeHitOf };

export type ScannerPoint = { time: string; value: number };

// The pair alert's rule lives with the page's other settings (lib/scannerDefaults), which the connector reads too.
export { SCANNER_PAIR_ALERT };
export type { ScannerPairAlertRule };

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
