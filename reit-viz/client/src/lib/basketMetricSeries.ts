// Any metric for a basket, as one dated series — the same numbers the Charts
// tab plots for a BASKET:<id> ticker.
//  - Price family (close/open/high/low/Volume): the weighted basket index from
//    the basket OHLC pipeline (/api/basket/ohlc).
//  - Everything else (P/FFO FY2, growth, yields, …): a per-date weighted
//    average of the members using the price index's OWN holdings on that date
//    (server weight schedule: weights as of each rebalance/entry, so no
//    look-ahead), on dates where at least half the members with any data have
//    a value. Weights renormalize over the members present at each date so
//    gaps don't deflate the average. Falls back to one static weight set
//    (computeBasketWeights) when the schedule is unavailable.
import { getMetricSeries } from "@/lib/dataService";
import { buildBasketOhlc, getBasketOhlc, type BasketOhlcResult } from "@/lib/basketOhlc";
import { computeBasketWeights, fetchBasketWeights } from "@/lib/basketWeights";
import type { Basket } from "@/lib/useBaskets";
import { isPrintSeriesMetric } from "@shared/derivedMetrics";
import { onDataCleared } from "@/lib/dataCaches";

/** Reported (print) series are sparse — one point per print, on each company's
 *  own report dates — so a date-matched average of members would almost never
 *  find two members on the same day. Each leg is carried forward onto the
 *  union of the legs' dates, at most `maxCarryDays` calendar days past its last
 *  print (≈ the 378-bar freshness window), before the weighted average. */
export const PRINT_CARRY_DAYS = 548;
export function carryLegsForward(legs: TimeValue[][], maxCarryDays = PRINT_CARRY_DAYS): TimeValue[][] {
  const grid = [...new Set(legs.flatMap((l) => l.map((p) => p.time)))].sort();
  const dayOf = (iso: string) => Date.parse(iso.slice(0, 10) + "T00:00:00Z") / 86_400_000;
  return legs.map((leg) => {
    if (leg.length === 0) return leg;
    const sorted = [...leg].filter((p) => Number.isFinite(p.value)).sort((a, b) => a.time.localeCompare(b.time));
    const out: TimeValue[] = [];
    let p = 0, last: TimeValue | null = null;
    for (const t of grid) {
      while (p < sorted.length && sorted[p].time <= t) last = sorted[p++];
      if (last && dayOf(t) - dayOf(last.time) <= maxCarryDays) out.push({ time: t, value: last.value });
    }
    return out;
  });
}

export interface BasketMetricCoverage { covered: string[]; missing: string[] }
const coverageMemo = new Map<string, BasketMetricCoverage>();
onDataCleared(() => coverageMemo.clear());
/** Which members of a basket backed `metric` in its last weighted-average build (null before one ran). */
export const basketMetricCoverage = (basketId: string, metric: string): BasketMetricCoverage | null => coverageMemo.get(`${basketId}|${metric}`) ?? null;

export type TimeValue = { time: string; value: number };

export const BASKET_PRICE_METRICS = ["close", "open", "high", "low", "Volume"];

/** Basket OHLC (price index) for a basket — null when it can't be built. */
export async function fetchBasketOhlcFor(basket: Basket): Promise<BasketOhlcResult | null> {
  if (!basket?.tickers?.length) return null;
  const def = buildBasketOhlc(basket.tickers, basket, {
    weighting: basket.weighting,
    rebalance: basket.rebalance,
    customWeights: basket.customWeights,
    volLookback: basket.volLookback,
  });
  (def as any).name = basket.name ?? def.name;
  return getBasketOhlc(def);
}

/** One price-family field (close/open/high/low/Volume) of a basket OHLC result. */
export function basketOhlcField(res: BasketOhlcResult, metric: string): TimeValue[] {
  const arr =
    metric === "close" ? res.closes
    : metric === "open" ? res.opens
    : metric === "high" ? res.highs
    : metric === "low" ? res.lows
    : metric === "Volume" ? res.volumes
    : undefined;
  if (!arr) return [];
  const dates = res.priceDates?.length ? res.priceDates : res.dates;
  const out: TimeValue[] = [];
  const n = Math.min(dates.length, arr.length);
  for (let i = 0; i < n; i++) {
    const v = arr[i];
    if (v != null && Number.isFinite(v)) out.push({ time: dates[i], value: v });
  }
  return out;
}

/** Per-date weighted average of member series: Σ w·v / Σ w over the members that
 *  print that date, kept only where at least half the members-with-data print
 *  (weights renormalize over the members present, so gaps don't deflate the
 *  average). `weightAt(ticker, i, time)` is the member's weight on that date;
 *  ≤ 0 / NaN means "not held". Legs are ascending by date. The ONE aggregation
 *  behind basket fundamentals here and the attribution basket legs
 *  (lib/attribution) — same numbers either way. */
export function weightedMemberAverage(
  tickers: string[],
  legs: TimeValue[][],
  weightAt: (ticker: string, i: number, time: string) => number,
): TimeValue[] {
  const withData = legs.filter((l) => l.length > 0).length;
  if (withData === 0) return [];
  const minCount = Math.max(1, Math.ceil(withData / 2));
  const byDate = new Map<string, { v: number; w: number; n: number }>();
  tickers.forEach((t, i) => {
    for (const p of legs[i]) {
      if (!Number.isFinite(p.value)) continue;
      const w = weightAt(t, i, p.time);
      if (!(w > 0)) continue;
      const e = byDate.get(p.time) ?? { v: 0, w: 0, n: 0 };
      e.v += w * p.value;
      e.w += w;
      e.n += 1;
      byDate.set(p.time, e);
    }
  });
  return [...byDate.entries()]
    .filter(([, e]) => e.n >= minCount && e.w > 0)
    .map(([time, e]) => ({ time, value: e.v / e.w }))
    .sort((a, b) => a.time.localeCompare(b.time));
}

/** Weighted-average fundamental series for a basket (non-price metrics). */
export async function basketWeightedMetricSeries(basket: Basket, metric: string): Promise<TimeValue[]> {
  if (!basket?.tickers?.length) return [];
  // Weight schedule in parallel with the legs (slim: only this metric's series).
  const schedP = fetchBasketWeights({ ...basket });
  let legs = await Promise.all(
    basket.tickers.map((t) => getMetricSeries(t, metric, { slim: true }).catch(() => [] as TimeValue[]))
  );
  coverageMemo.set(`${basket.id}|${metric}`, {
    covered: basket.tickers.filter((_, i) => legs[i].length > 0),
    missing: basket.tickers.filter((_, i) => legs[i].length === 0),
  });
  const withData = legs.filter((l) => l.length > 0).length;
  if (withData === 0) return [];
  if (isPrintSeriesMetric(metric)) legs = carryLegsForward(legs);
  // Weights per date: the index's holdings from the last schedule point on or
  // before that date (ascending walk), else one static set for every date.
  const sched = await schedP;
  const points = sched?.schedule?.length ? sched.schedule : null;
  let staticW: Record<string, number> = {};
  if (!points) {
    try {
      const needCloses = basket.weighting === "price" || basket.weighting === "inverse_vol";
      const closesByTicker: Record<string, TimeValue[]> = {};
      if (needCloses) {
        const closes = await Promise.all(
          basket.tickers.map((t) => getMetricSeries(t, "close", { slim: true }).catch(() => [] as TimeValue[]))
        );
        basket.tickers.forEach((t, i) => { closesByTicker[t] = closes[i]; });
      }
      staticW = (await computeBasketWeights({ ...basket }, closesByTicker, (t, m) => getMetricSeries(t, m, { slim: true }))).weights;
    } catch { /* fall back to equal below */ }
  }
  const wStatic = (t: string) => {
    const w = staticW[t];
    return Number.isFinite(w) && w! > 0 ? w! : 1 / basket.tickers.length;
  };
  // Schedule mode: a per-member cursor walks the ascending schedule alongside the
  // member's ascending leg (same walk as before, now inside the shared average).
  const cursors = new Int32Array(basket.tickers.length);
  const weightAt = points
    ? (t: string, i: number, time: string) => {
        let k = cursors[i];
        while (k + 1 < points.length && points[k + 1].date <= time) k++;
        cursors[i] = k;
        return points[k].weights[t.toUpperCase()] ?? 0;
      }
    : (t: string) => wStatic(t);
  return weightedMemberAverage(basket.tickers, legs, weightAt);
}

/** Any metric for a basket (price index or weighted fundamental average). */
export async function getBasketMetricSeries(basket: Basket, metric: string): Promise<TimeValue[]> {
  if (BASKET_PRICE_METRICS.includes(metric)) {
    const res = await fetchBasketOhlcFor(basket);
    return res ? basketOhlcField(res, metric) : [];
  }
  return basketWeightedMetricSeries(basket, metric);
}
