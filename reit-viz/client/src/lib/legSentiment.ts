// Each leg's latest short interest and analyst Buy%, shown as plain context in the
// shared pair detail view (components/pairs/PairLegSentiment.tsx). It replaced the
// Sentiment › Pair Gaps page: in a 2010–2026 test, gaps between two names in these
// didn't predict the pair's next 1–3 months (docs/pair-gaps-plan.md), so nothing here
// is flagged or ranked.
import { getMetricSeries, getDates, type TimeValue } from "@/lib/dataService";
import { isFreshTime } from "@/lib/freshness";

export interface LegSentiment {
  /** Short interest, % of float (latest current reading). */
  si: number | null;
  /** Analyst Buy% = buy ÷ (buy + hold + sell) × 100 (latest current reading). */
  buyPct: number | null;
}

const finiteOnly = (s: TimeValue[]) => s.filter((p) => p && Number.isFinite(p.value));

/** Buy% on the dates all three count series have a value. */
export function buyPctSeries(buy: TimeValue[], hold: TimeValue[], sell: TimeValue[]): TimeValue[] {
  const hm = new Map(finiteOnly(hold).map((p) => [p.time, p.value]));
  const sm = new Map(finiteOnly(sell).map((p) => [p.time, p.value]));
  const out: TimeValue[] = [];
  for (const p of finiteOnly(buy)) {
    const hv = hm.get(p.time);
    const sv = sm.get(p.time);
    if (hv == null || sv == null) continue;
    const tot = p.value + hv + sv;
    if (tot > 0) out.push({ time: p.time, value: (p.value / tot) * 100 });
  }
  return out;
}

/** The last value, or null when the series stopped printing (shared freshness rule). */
export function currentValue(s: TimeValue[], metric: string, axis: readonly string[]): number | null {
  const f = finiteOnly(s);
  if (!f.length) return null;
  const last = f[f.length - 1];
  return isFreshTime(metric, last.time, axis) ? last.value : null;
}

/** One leg's context. Names outside the workbook (Yahoo symbols, baskets) come back empty. */
export async function loadLegSentiment(ticker: string, axis?: readonly string[]): Promise<LegSentiment> {
  const safe = (m: string) => getMetricSeries(ticker, m, { slim: true }).catch(() => [] as TimeValue[]);
  const [si, buy, hold, sell, dates] = await Promise.all([
    safe("Short Interest%"), safe("Buy Ratings"), safe("Hold Ratings"), safe("Sell Ratings"),
    axis ? Promise.resolve(axis) : getDates().catch(() => [] as string[]),
  ]);
  return {
    si: currentValue(si, "Short Interest%", dates),
    buyPct: currentValue(buyPctSeries(buy, hold, sell), "Buy Ratings", dates),
  };
}
