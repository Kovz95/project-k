// The Premium / Discount lens's loaders (components/valuation/PremiumDiscountLens.tsx), one per compare mode: the
// premium and growth-gap series (the subject's valuation and growth against its peers' median, another name, a basket
// or another group) and the two close series the relative returns read. Moved out of the lens's effects as they
// stood, each `set…` now a return value, so the connector's run (server/alerts/pageRuns.ts) loads what the lens loads.
import { computePremiumSeries, computePremiumDiff, computePremiumDiffAbs } from "@/lib/premiumDiscount";
import { getMetricSeries, getCloseSeries, filterTickersByDimension, getGroupMedianSeries } from "@/lib/dataService";
import { getCapWeightedBasketSeries, getCapWeightedPriceSeries } from "@/lib/basketAggregation";

const slimMetricSeries = (ticker: string, metric: string) => getMetricSeries(ticker, metric, { slim: true });

/** A basket's series of a metric: cap-weighted (a name without the metric falls back to its close), or the median. */
export async function pdFetchBasketMetric(basket: any, metric: string, basketAggregation: "capWeighted" | "median") {
  if (basketAggregation === "capWeighted") {
    const getVal = async (ticker: string, m: string) => {
      try {
        return await getMetricSeries(ticker, m, { slim: true });
      } catch {
        return await getCloseSeries(ticker, "close");
      }
    };
    const { series } = await getCapWeightedBasketSeries(basket, metric, getVal);
    const peerCount = new Array(series.length).fill(basket.tickers.length);
    return { groupSeries: series, peerTickers: basket.tickers, peerCount };
  }
  return getGroupMedianSeries(basket.tickers, metric, slimMetricSeries);
}

export interface PdSeriesState {
  compareMode: "peer" | "ticker" | "group" | "basket"; target: string; dimension: string; peerLabel: string;
  valMetric: string; growthMetric: string; peerOpts: { only: Set<string> } | undefined; peerTicker: string;
  basketSelected: any; groupAKind: "classification" | "basket"; groupBKind: "classification" | "basket";
  basketGroupA: any; basketGroupB: any; groupADim: string; groupAValue: string; groupBDim: string; groupBValue: string;
  fetchBasketMetric: (basket: any, metric: string) => Promise<{ groupSeries: any[]; peerTickers: string[] }>;
}

/** The premium series ("pct") and the growth gap ("abs") of the compare mode, and how many names the comparison holds. */
export async function loadPdSeries(st: PdSeriesState): Promise<{ premiumSeries: any[]; growthSeries: any[]; peerCount: number; peerCountA?: number; peerCountB?: number }> {
  const { compareMode, target, dimension, peerLabel, valMetric, growthMetric, peerOpts, peerTicker, basketSelected,
    groupAKind, groupBKind, basketGroupA, basketGroupB, groupADim, groupAValue, groupBDim, groupBValue, fetchBasketMetric } = st;
  if (compareMode === "peer") {
    const resVal = await computePremiumSeries(target, dimension, peerLabel, valMetric, "median", peerOpts, slimMetricSeries);
    const premDiff = computePremiumDiff(resVal.targetSeries, resVal.groupSeries, "pct");
    const resGrowth = await computePremiumSeries(target, dimension, peerLabel, growthMetric, "median", peerOpts, slimMetricSeries);
    const growthDiff = computePremiumDiff(resGrowth.targetSeries, resGrowth.groupSeries, "abs");
    return { premiumSeries: premDiff, growthSeries: growthDiff, peerCount: resVal.peerTickers.length };
  } else if (compareMode === "ticker") {
    const [aVal, bVal, aGrowth, bGrowth] = await Promise.all([
      getMetricSeries(target, valMetric, { slim: true }).catch(() => []),
      getMetricSeries(peerTicker, valMetric, { slim: true }).catch(() => []),
      getMetricSeries(target, growthMetric, { slim: true }).catch(() => []),
      getMetricSeries(peerTicker, growthMetric, { slim: true }).catch(() => []),
    ]);
    const premDiff = computePremiumDiff(aVal, bVal, "pct");
    const growthDiff = computePremiumDiff(aGrowth, bGrowth, "abs");
    return { premiumSeries: premDiff, growthSeries: growthDiff, peerCount: 1 };
  } else if (compareMode === "basket") {
    const basket = basketSelected!;
    const [aVal, aGrowth, bValRes, bGrowthRes] = await Promise.all([
      getMetricSeries(target, valMetric, { slim: true }).catch(() => []),
      getMetricSeries(target, growthMetric, { slim: true }).catch(() => []),
      fetchBasketMetric(basket, valMetric),
      fetchBasketMetric(basket, growthMetric),
    ]);
    const premDiff = computePremiumDiff(aVal, bValRes.groupSeries, "pct");
    const growthDiff = computePremiumDiff(aGrowth, bGrowthRes.groupSeries, "abs");
    return { premiumSeries: premDiff, growthSeries: growthDiff, peerCount: basket.tickers.length };
  } else {
    // group mode
    const aValPromise = groupAKind === "basket" && basketGroupA
      ? [fetchBasketMetric(basketGroupA, valMetric), fetchBasketMetric(basketGroupA, growthMetric)]
      : [computePremiumDiffAbs(groupADim, groupAValue, valMetric, "median", slimMetricSeries), computePremiumDiffAbs(groupADim, groupAValue, growthMetric, "median", slimMetricSeries)];
    const bValPromise = groupBKind === "basket" && basketGroupB
      ? [fetchBasketMetric(basketGroupB, valMetric), fetchBasketMetric(basketGroupB, growthMetric)]
      : [computePremiumDiffAbs(groupBDim, groupBValue, valMetric, "median", slimMetricSeries), computePremiumDiffAbs(groupBDim, groupBValue, growthMetric, "median", slimMetricSeries)];
    const [aValRes, aGrowthRes, bValRes, bGrowthRes] = await Promise.all([...aValPromise, ...bValPromise]);
    const premDiff = computePremiumDiff(aValRes.groupSeries, bValRes.groupSeries, "pct");
    const growthDiff = computePremiumDiff(aGrowthRes.groupSeries, bGrowthRes.groupSeries, "abs");
    return { premiumSeries: premDiff, growthSeries: growthDiff, peerCount: aValRes.peerTickers.length, peerCountA: aValRes.peerTickers.length, peerCountB: bValRes.peerTickers.length };
  }
}

  export const medianFromSeries = (allSeries: any[][]): any[] => {
    const times = new Set<string>();
    const maps: Map<string, number>[] = [];
    for (const s of allSeries) {
      const m = new Map<string, number>();
      let base: number | null = null;
      for (const pt of s) {
        if (!Number.isFinite(pt.value) || pt.value <= 0) continue;
        if (base === null) base = pt.value;
        m.set(pt.time, pt.value / base!);
        times.add(pt.time);
      }
      maps.push(m);
    }
    const sorted = Array.from(times).sort();
    const result: any[] = [];
    // require ≥3 contributors for large groups, but let 1-2 name groups through
    const nonEmpty = maps.filter((m) => m.size > 0).length;
    const minVals = Math.max(1, Math.min(3, nonEmpty));
    for (const t of sorted) {
      const vals: number[] = [];
      for (const m of maps) {
        const v = m.get(t);
        if (v != null && Number.isFinite(v)) vals.push(v);
      }
      if (vals.length < minVals) continue;
      vals.sort((a, b) => a - b);
      const mid = Math.floor(vals.length / 2);
      const median = vals.length % 2 === 0 ? (vals[mid - 1] + vals[mid]) / 2 : vals[mid];
      result.push({ time: t, value: median });
    }
    return result;
  };

export interface PdClosesState {
  compareMode: "peer" | "ticker" | "group" | "basket"; target: string; peerTicker: string; peerTickers: any[]; tickers: any[];
  basketSelected: any; basketAggregation: "capWeighted" | "median"; groupAKind: "classification" | "basket"; groupBKind: "classification" | "basket";
  basketGroupA: any; basketGroupB: any; groupADim: string; groupAValue: string; groupBDim: string; groupBValue: string;
}

/** The subject's closes and the comparison's (a median of the names' closes, each from its first, or the basket's
 *  cap-weighted price), for the relative returns. */
export async function loadPdCloses(st: PdClosesState): Promise<{ closesA: any[]; closesB: any[] }> {
  const { compareMode, target, peerTicker, peerTickers, tickers, basketSelected, basketAggregation,
    groupAKind, groupBKind, basketGroupA, basketGroupB, groupADim, groupAValue, groupBDim, groupBValue } = st;
  if (compareMode === "group") {
    const tickersA = groupAKind === "basket" && basketGroupA
      ? basketGroupA.tickers
      : filterTickersByDimension(tickers, groupADim, groupAValue).map((t: any) => t.ticker);
    const tickersB = groupBKind === "basket" && basketGroupB
      ? basketGroupB.tickers
      : filterTickersByDimension(tickers, groupBDim, groupBValue).map((t: any) => t.ticker);
    const [seriesA, seriesB] = await Promise.all([
      Promise.all(tickersA.map((t: string) => getCloseSeries(t, "close").catch(() => []))),
      Promise.all(tickersB.map((t: string) => getCloseSeries(t, "close").catch(() => []))),
    ]);
    return { closesA: medianFromSeries(seriesA), closesB: medianFromSeries(seriesB) };
  }
  if (compareMode === "basket") {
    const basket = basketSelected!;
    const targetClose = await getCloseSeries(target, "close").catch(() => []);
    if (basketAggregation === "capWeighted") {
      const basketWithoutTarget = {
        ...basket,
        tickers: basket.tickers.filter((t: string) => t !== target),
      };
      const basketClose = await getCapWeightedPriceSeries(
        basketWithoutTarget.tickers.length === basket.tickers.length ? basket : basketWithoutTarget,
        getCloseSeries
      );
      return { closesA: targetClose, closesB: basketClose as any };
    } else {
      const peers = await Promise.all(
        basket.tickers.filter((t: string) => t !== target).map((t: string) => getCloseSeries(t, "close").catch(() => []))
      );
      return { closesA: targetClose, closesB: medianFromSeries(peers) };
    }
  }
  const targetClose = await getCloseSeries(target, "close").catch(() => []);
  if (compareMode === "ticker") {
    const peerClose = await getCloseSeries(peerTicker, "close").catch(() => []);
    return { closesA: targetClose, closesB: peerClose };
  } else {
    const peerList = peerTickers.filter((t: any) => t.ticker !== target).map((t: any) => t.ticker);
    const peerCloses = await Promise.all(peerList.map((t: string) => getCloseSeries(t, "close").catch(() => [])));
    return { closesA: targetClose, closesB: medianFromSeries(peerCloses) };
  }
}
