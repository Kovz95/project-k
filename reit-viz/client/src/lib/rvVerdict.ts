// Relative-value ("premium vs growth") verdict math, shared by the P/D
// Screener (hub section) and the Stock Screener RV filter. The peer-relative
// premium series (fraction of the peer median) is paired with the peer-relative
// growth gap (pp) and each side is judged against the conditional band of the
// other: "premium below what history pays for this growth" etc.
//
// The maths is shared/rvVerdict.ts (moved there on 2026-12-25, unchanged), so the
// server's /api/rv-verdict-batch gives the same verdicts; this module fetches
// the two peer-relative series and keeps the pages' own two rules (the growth
// metric's display multiplier, the curated cheap side).
import { fetchPeerRelative } from "@/lib/fetchPeerRelative";
import { fetchGlobalDatesList } from "@/lib/fetchGlobalDatesList";
import { nullRvRow, rvVerdictRow, type RvVerdictRow } from "@shared/rvVerdict";
import { metricMultiplier } from "@/lib/dataService";
import { getRerateMetric } from "@/lib/valuationRerate";

/** True when a HIGHER value of the valuation metric means CHEAPER (yields, cap
 *  rates, FCF/EV…). Same orientation rule as Re-rate + Residence. */
export function valuationHighIsCheap(metric: string): boolean {
  return !getRerateMetric(metric).lowIsCheap;
}

export { premiumScore, growthScore, pdVerdict, computePairDelta, NULL_RESULT } from "@shared/rvVerdict";
export type { RvBandResult, RvPairDeltaResult, PairPoint, RvVerdictRow } from "@shared/rvVerdict";

/**
 * Compute the RV verdict for one ticker exactly the way the P/D Screener does:
 * two peer-relative fetches (valuation + growth), peer deltas, then the
 * conditional-band verdict. `peerClass` is the ticker's value on `dimension`.
 * The maths is shared/rvVerdict.ts (rvVerdictRow), which the server's
 * /api/rv-verdict-batch runs too.
 */
export async function computeRvVerdict(
  ticker: string,
  dimension: string,
  peerClass: string,
  valuationMetric: string,
  growthMetric: string,
  sigmaFactor: number,
  asOf?: string,
): Promise<RvVerdictRow> {
  if (!peerClass) return nullRvRow(ticker, `no ${dimension} classification`);
  const [valData, growthData] = await Promise.all([
    fetchPeerRelative(ticker, dimension, peerClass, valuationMetric, "median", undefined, fetchGlobalDatesList),
    fetchPeerRelative(ticker, dimension, peerClass, growthMetric, "median", undefined, fetchGlobalDatesList),
  ]);
  return rvVerdictRow(ticker, valData, growthData, {
    valuationMetric, growthMetric, sigmaFactor, growthMult: metricMultiplier(growthMetric), highIsCheap: valuationHighIsCheap(valuationMetric), asOf,
  });
}

/** Batch helper with bounded concurrency; failures become "—" rows. */
export async function computeRvVerdictBatch(
  rows: Array<{ ticker: string; peerClass: string }>,
  dimension: string,
  valuationMetric: string,
  growthMetric: string,
  sigmaFactor: number,
  opts: { concurrency?: number; onProgress?: (done: number, total: number) => void; isCancelled?: () => boolean; asOf?: string } = {},
): Promise<RvVerdictRow[]> {
  const out: RvVerdictRow[] = new Array(rows.length);
  const conc = Math.max(1, opts.concurrency ?? 4);
  let next = 0, done = 0;
  const worker = async () => {
    while (next < rows.length) {
      if (opts.isCancelled?.()) return;
      const i = next++;
      const { ticker, peerClass } = rows[i];
      try {
        out[i] = await computeRvVerdict(ticker, dimension, peerClass, valuationMetric, growthMetric, sigmaFactor, opts.asOf);
      } catch (err: any) {
        out[i] = { ticker, label: "—", premPctile: null, growthPctile: null, premGap: null, impliedPrem: null, lastP: null, lastG: null, rationale: err?.message ? `error: ${err.message}` : "computation failed", n: 0 };
      }
      done++; opts.onProgress?.(done, rows.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(conc, rows.length) }, worker));
  return out.filter(Boolean);
}
