// The Pair optimizer's run outside its component (pages/PairOptimizer.tsx): one pair's analysis (the legs' metric and
// price maps, then lib/pairSweep) and the pairs a scan reads. Moved out of the page as they stood so that a run made
// off the page (the connector's `research_optimize`, through server/alerts/research.ts) is the page's own.
import { fetchWorkbookData } from "@/lib/fetchWorkbookData";
import { getMetricScalar, getMetricInverseFlag } from "@/lib/metricHelpers";
import { isBasketTicker, extractBasketId } from "@/lib/basketUtils";
import { getCapWeightedBasketSeries, getCapWeightedPriceSeries } from "@/lib/basketAggregation";
import type { PairResult, PairSweepPayload } from "@/lib/pairSweep";

/** One pair's analysis, or null where the page has none (a leg without the metric or prices, too little history
 *  both legs have, a failed load). It was the page's `runAnalysis`: only its exits changed (the sweep and the saved
 *  baskets are handed in). */
export async function runPairAnalysis(
  ctx: { baskets: any[]; sweep: (payload: PairSweepPayload) => Promise<PairResult | null | undefined> },
  tA: string, tB: string, metric: string, dates: string[],
  tgtReturn: number, buyZ: number, sellZ: number,
  bandParam: { minReturn: number; maxReturn: number } | null,
  spread: string, sig: string, freq: string
): Promise<PairResult | null> {
  const { baskets } = ctx;
  try {
    const scalar = getMetricScalar(metric);
    const inverse = getMetricInverseFlag(metric) ? -1 : 1;
    // Leg resolver: workbook tuples for plain tickers; BASKET:<id> legs use
    // the size-weighted aggregate of the metric + a rebased price index,
    // re-keyed from dates onto the global index axis.
    const resolveLeg = async (tk: string): Promise<{ metricMap: Map<number, number>; closeMap: Map<number, number> } | null> => {
      if (isBasketTicker(tk)) {
        const id = extractBasketId(tk);
        const b = (baskets as any[]).find((x) => x.id === id) ?? (baskets as any[]).find((x) => x.name === id);
        if (!b || !b.tickers?.length) return null;
        const [metricAgg, priceAgg] = await Promise.all([
          getCapWeightedBasketSeries(b, metric),
          getCapWeightedPriceSeries(b),
        ]);
        if (!metricAgg.series.length || !Array.isArray(priceAgg) || !priceAgg.length) return null;
        const dateIdx = new Map<string, number>(dates.map((d, i) => [d, i]));
        const metricMap = new Map<number, number>();
        for (const p of metricAgg.series as { time: string; value: number }[]) {
          const i = dateIdx.get(p.time);
          if (i !== undefined && Number.isFinite(p.value)) metricMap.set(i, p.value * scalar * inverse);
        }
        const closeMap = new Map<number, number>();
        for (const p of priceAgg as { time: string; value: number }[]) {
          const i = dateIdx.get(p.time);
          if (i !== undefined && Number.isFinite(p.value)) closeMap.set(i, p.value);
        }
        return metricMap.size && closeMap.size ? { metricMap, closeMap } : null;
      }
      const data = await fetchWorkbookData(tk);
      if (!data) return null;
      const series = data[metric] || [];
      const closes = data.close || [];
      if (!series.length || !closes.length) return null;
      const metricMap = new Map<number, number>();
      for (const [idx, val] of series) metricMap.set(idx, val * scalar * inverse);
      const closeMap = new Map<number, number>();
      for (const [idx, val] of closes) closeMap.set(idx, val);
      return { metricMap, closeMap };
    };
    const [legA, legB] = await Promise.all([resolveLeg(tA), resolveLeg(tB)]);
    if (!legA || !legB) return null;

    // Post-fetch compute runs in a worker (Maps survive structured clone);
    // the inline fallback is the same lib kernel.
    const payload: PairSweepPayload = {
      tA, tB, metric, dates, inverse,
      mapA: legA.metricMap, mapB: legB.metricMap,
      mapCA: legA.closeMap, mapCB: legB.closeMap,
      tgtReturn, buyZ, sellZ, bandParam, spread, sig, freq,
    };
    return (await ctx.sweep(payload)) ?? null;
  } catch {
    return null;
  }
}

/** The pairs a scan reads: every two names that share a value of `groupBy` (a name without one is in "Other"), in
 *  the order the page builds them. It was inline in the page's handleRun. */
export function scanPairsOf(effectiveTickers: any[], groupBy: string): [string, string][] {
  const groupMap = new Map<string, any[]>();
  for (const t of effectiveTickers) {
    const group = t[groupBy] || "Other";
    if (!groupMap.has(group)) groupMap.set(group, []);
    groupMap.get(group)!.push(t);
  }
  const pairs: [string, string][] = [];
  for (const [, members] of groupMap) {
    if (members.length < 2) continue;
    for (let a = 0; a < members.length; a++) {
      for (let b = a + 1; b < members.length; b++) {
        pairs.push([members[a].ticker, members[b].ticker]);
      }
    }
  }
  return pairs;
}
