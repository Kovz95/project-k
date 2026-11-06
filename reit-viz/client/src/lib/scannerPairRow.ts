// One Scanner pair row. Its own file so the pairs worker can import it without
// scannerEngine's app imports.
import { analyzePairSignals } from "@/lib/pairSignalAnalyzer";

export type ScannerPoint = { time: string; value: number };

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
  n: number;
}

/** One Pairs row, exactly as runScan builds it. */
export function scannerPairRow(tA: string, tB: string, classA: string, classB: string, pA: ScannerPoint[], pB: ScannerPoint[]): PairResult {
  const pairAnalysis = analyzePairSignals(pA, pB, tA, tB);
  if (pairAnalysis) {
    const best = pairAnalysis.bestNow;
    return { tickerA: tA, tickerB: tB, classA, classB, ratio: pairAnalysis.currentRatio, bestSignal: best?.signal ?? null, bestSignalValue: best?.currentSignalValue ?? null, bestBucketLabel: best?.bucket.label ?? "current buckets too small (n<20)", direction: best?.direction ?? null, quality: best?.bucket.quality ?? 0, expectedMove20dPct: best?.expectedMove20dPct ?? null, expectedRatio20d: best?.expectedRatio20d ?? null, expectedAIfBFlat: best?.expectedAPrice20dIfBHolds ?? null, expectedBIfAFlat: best?.expectedBPrice20dIfAHolds ?? null, hit20d: best?.bucket.hit_20d ?? null, n: best?.bucket.n ?? 0 };
  }
  return { tickerA: tA, tickerB: tB, classA, classB, ratio: NaN, bestSignal: null, bestSignalValue: null, bestBucketLabel: "insufficient overlap (<250 bars)", direction: null, quality: 0, expectedMove20dPct: null, expectedRatio20d: null, expectedAIfBFlat: null, expectedBIfAFlat: null, hit20d: null, n: 0 };
}
