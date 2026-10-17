// Any metric for a basket, as one dated series — the same numbers the Charts
// tab plots for a BASKET:<id> ticker.
//  - Price family (close/open/high/low/Volume): the weighted basket index from
//    the basket OHLC pipeline (/api/basket/ohlc).
//  - Everything else (P/FFO FY2, growth, yields, …): a per-date weighted
//    average of the members using the basket's OWN weighting scheme (the same
//    computeBasketWeights the price index uses), on dates where at least half
//    the members with any data have a value. Weights renormalize over the
//    members present at each date so gaps don't deflate the average.
import { getMetricSeries } from "@/lib/dataService";
import { buildBasketOhlc, getBasketOhlc, type BasketOhlcResult } from "@/lib/basketOhlc";
import { computeBasketWeights } from "@/lib/basketWeights";
import type { Basket } from "@/lib/useBaskets";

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

/** Weighted-average fundamental series for a basket (non-price metrics). */
export async function basketWeightedMetricSeries(basket: Basket, metric: string): Promise<TimeValue[]> {
  if (!basket?.tickers?.length) return [];
  const legs = await Promise.all(
    basket.tickers.map((t) => getMetricSeries(t, metric).catch(() => [] as TimeValue[]))
  );
  const withData = legs.filter((l) => l.length > 0).length;
  if (withData === 0) return [];
  let weights: Record<string, number> = {};
  try {
    const needCloses = basket.weighting === "price" || basket.weighting === "inverse_vol";
    const closesByTicker: Record<string, TimeValue[]> = {};
    if (needCloses) {
      const closes = await Promise.all(
        basket.tickers.map((t) => getMetricSeries(t, "close").catch(() => [] as TimeValue[]))
      );
      basket.tickers.forEach((t, i) => { closesByTicker[t] = closes[i]; });
    }
    weights = (await computeBasketWeights({ ...basket }, closesByTicker, getMetricSeries)).weights;
  } catch { /* fall back to equal below */ }
  const wOf = (t: string) => {
    const w = weights[t];
    return Number.isFinite(w) && w! > 0 ? w! : 1 / basket.tickers.length;
  };
  const minCount = Math.max(1, Math.ceil(withData / 2));
  const byDate = new Map<string, { v: number; w: number; n: number }>();
  basket.tickers.forEach((t, i) => {
    const w = wOf(t);
    for (const p of legs[i]) {
      if (!Number.isFinite(p.value)) continue;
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

/** Any metric for a basket (price index or weighted fundamental average). */
export async function getBasketMetricSeries(basket: Basket, metric: string): Promise<TimeValue[]> {
  if (BASKET_PRICE_METRICS.includes(metric)) {
    const res = await fetchBasketOhlcFor(basket);
    return res ? basketOhlcField(res, metric) : [];
  }
  return basketWeightedMetricSeries(basket, metric);
}
