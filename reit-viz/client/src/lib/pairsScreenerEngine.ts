// Pair Screener entry for one pair by name: fetches, then scores with the shared
// maths in lib/pairsScreenerMath.ts. The nightly alert (server/alerts/adapters.ts)
// comes through here; the page scores on workers/pairsCoint.worker.ts.
import { getPairsData } from "@/lib/dataService";
import { MIN_HISTORY, SPREAD_Z_WINDOW, daysToBars, scoreAlignedPair, type PairResult, type PairScreenSettings } from "@/lib/pairsScreenerMath";
import { isPeriodComplete } from "@shared/barMode";
import { holidayCalendarFor } from "@shared/usMarketCalendar";

export * from "@/lib/pairsScreenerMath";

export async function screenPair(A: string, B: string, st: PairScreenSettings): Promise<PairResult | null> {
  const { betaLookback, olsResidWindow, asOf } = st;
  const weekly = st.bars === "weekly";
  const data = await (getPairsData as any)(A, B, "close", "close", MIN_HISTORY, daysToBars(betaLookback, st), SPREAD_Z_WINDOW, daysToBars(olsResidWindow, st), undefined, asOf || null, weekly ? "weekly" : "daily");
  let pa = data.priceA.map((p: { value: number }) => p.value), pb = data.priceB.map((p: { value: number }) => p.value);
  let z = data.olsResidZ as { time: string; value: number }[];
  let coint = data.cointStats;
  // Weekly: the unfinished last week doesn't count (the nightly alert reads completed weeks).
  const lastT = data.priceA.length ? String(data.priceA[data.priceA.length - 1].time).slice(0, 10) : "";
  if (weekly && lastT && !isPeriodComplete(lastT, "weekly", holidayCalendarFor(A, B))) {
    pa = pa.slice(0, -1); pb = pb.slice(0, -1);
    z = z.filter((p) => String(p.time).slice(0, 10) < lastT);
    const { engleGrangerStats } = await import("@/lib/pairsScreenerMath");
    coint = engleGrangerStats(pa, pb).cointStats;
  }
  const last = z.length ? z[z.length - 1].value : NaN;
  return scoreAlignedPair(A, B, pa, pb, coint, last, st);
}
