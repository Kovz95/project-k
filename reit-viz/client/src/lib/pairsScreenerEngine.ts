// Pair Screener entry for one pair by name: fetches, then scores with the shared
// maths in lib/pairsScreenerMath.ts. The nightly alert (server/alerts/adapters.ts)
// comes through here; the page scores on workers/pairsCoint.worker.ts.
import { getPairsData } from "@/lib/dataService";
import { MIN_HISTORY, SPREAD_Z_WINDOW, scoreAlignedPair, type PairResult, type PairScreenSettings } from "@/lib/pairsScreenerMath";

export * from "@/lib/pairsScreenerMath";

export async function screenPair(A: string, B: string, st: PairScreenSettings): Promise<PairResult | null> {
  const { betaLookback, olsResidWindow, asOf } = st;
  const data = await (getPairsData as any)(A, B, "close", "close", MIN_HISTORY, betaLookback, SPREAD_Z_WINDOW, olsResidWindow, undefined, asOf || null);
  const last = data.olsResidZ.length ? data.olsResidZ[data.olsResidZ.length - 1].value : NaN;
  return scoreAlignedPair(A, B, data.priceA.map((p: { value: number }) => p.value), data.priceB.map((p: { value: number }) => p.value), data.cointStats, last, st);
}
