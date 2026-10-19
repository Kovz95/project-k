// Sentiment Pairs — SI% and Buy% gap series between two names (A − B) and
// their stats, moved out of pages/SentimentPairs.tsx (PairCard's loader) so
// the cards and their nightly alert (server/alerts/adapters.ts) share them.
import { getMetricSeries, getDates, type TimeValue } from "@/lib/dataService";
import { isFreshTime } from "@/lib/freshness";

/** Midrank percentile of the LAST value within `vals` (ties at half weight —
 *  SI and ratings are step-held, so a flat history reads 50, not 100). */
export function midrankPctile(vals: number[]): number | null {
  const v = vals.filter((x) => Number.isFinite(x));
  if (v.length < 60) return null;
  const cur = v[v.length - 1];
  let below = 0, equal = 0;
  for (const x of v) { if (x < cur) below++; else if (x === cur) equal++; }
  return ((below + 0.5 * equal) / v.length) * 100;
}

export function finiteOnly(s: TimeValue[]): TimeValue[] {
  return s.filter((p) => p && Number.isFinite(p.value));
}

/** Inner join by date: gap = A − B on dates where BOTH legs have a value. */
export function joinGap(a: TimeValue[], b: TimeValue[]): TimeValue[] {
  const bm = new Map(finiteOnly(b).map((p) => [p.time, p.value]));
  const out: TimeValue[] = [];
  for (const p of finiteOnly(a)) {
    const bv = bm.get(p.time);
    if (bv == null) continue;
    out.push({ time: p.time, value: p.value - bv });
  }
  return out;
}

/** Buy% = buy/(buy+hold+sell)*100, inner-joined across the three count series. */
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

export interface GapStats {
  cur: number;
  d1m: number | null;
  d3m: number | null;
  spark: number[];
  curA: number | null;
  curB: number | null;
  /** Full dated gap series — feeds the in-page detail charts. */
  series: TimeValue[];
  /** Midrank percentile (0–100) of the current gap within its trailing ~3Y (756 obs); null under 60 obs. */
  pctile3Y: number | null;
}

/** Current / Δ1M(21 obs) / Δ3M(63 obs) / ~1Y sparkline from the gap series. */
export function gapStats(gap: TimeValue[], legA: TimeValue[], legB: TimeValue[]): GapStats | null {
  if (gap.length === 0) return null;
  const cur = gap[gap.length - 1].value;
  const at = (n: number): number | null =>
    gap.length > n ? gap[gap.length - 1 - n].value : null;
  const v1m = at(21);
  const v3m = at(63);
  const spark: number[] = [];
  const start = Math.max(0, gap.length - 252);
  for (let i = start; i < gap.length; i += 5) spark.push(gap[i].value);
  const last = (s: TimeValue[]): number | null => {
    const f = finiteOnly(s);
    return f.length ? f[f.length - 1].value : null;
  };
  return {
    cur,
    d1m: v1m != null ? cur - v1m : null,
    d3m: v3m != null ? cur - v3m : null,
    spark,
    curA: last(legA),
    curB: last(legB),
    series: gap,
    pctile3Y: midrankPctile(gap.slice(Math.max(0, gap.length - 756)).map((p) => p.value)),
  };
}

export interface PairData {
  si: GapStats | null;
  buy: GapStats | null;
  siMissing: string[]; // legs with no SI data
  buyMissing: string[]; // legs with no ratings data
}

/** Both gaps for a pair, exactly as a pair card loads them. */
export async function loadPairGaps(a: string, b: string): Promise<PairData> {
  const safe = (t: string, m: string) =>
    getMetricSeries(t, m, { slim: true }).catch(() => [] as TimeValue[]);
  const [siA, siB, buyA, holdA, sellA, buyB, holdB, sellB] = await Promise.all([
    safe(a, "Short Interest%"),
    safe(b, "Short Interest%"),
    safe(a, "Buy Ratings"),
    safe(a, "Hold Ratings"),
    safe(a, "Sell Ratings"),
    safe(b, "Buy Ratings"),
    safe(b, "Hold Ratings"),
    safe(b, "Sell Ratings"),
  ]);
  // A leg whose series stopped printing has no CURRENT reading (shared
  // freshness rule) — it counts as missing rather than feeding a stale gap.
  const axis = await getDates().catch(() => [] as string[]);
  const noCurrent = (s: TimeValue[], metric: string) =>
    s.length === 0 || !isFreshTime(metric, s[s.length - 1].time, axis);
  const siAf = finiteOnly(siA);
  const siBf = finiteOnly(siB);
  const siMissing: string[] = [];
  if (noCurrent(siAf, "Short Interest%")) siMissing.push(a);
  if (noCurrent(siBf, "Short Interest%")) siMissing.push(b);
  const si = siMissing.length === 0 ? gapStats(joinGap(siAf, siBf), siAf, siBf) : null;

  const buyPctA = buyPctSeries(buyA, holdA, sellA);
  const buyPctB = buyPctSeries(buyB, holdB, sellB);
  const buyMissing: string[] = [];
  if (noCurrent(buyPctA, "Buy Ratings")) buyMissing.push(a);
  if (noCurrent(buyPctB, "Buy Ratings")) buyMissing.push(b);
  const buy = buyMissing.length === 0
    ? gapStats(joinGap(buyPctA, buyPctB), buyPctA, buyPctB)
    : null;

  return { si, buy, siMissing, buyMissing };
}
