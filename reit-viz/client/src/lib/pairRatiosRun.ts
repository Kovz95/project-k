// Pair Rank › Ratios' load, screen and table (components/pairRank/PairRatiosTab.tsx), moved as they stood so the
// connector's run (server/alerts/pageRuns.ts, research-pair-ratios) answers what the tab shows. The screen itself is
// lib/pairRatios (screenRatios), which the tab's worker runs.
import { batchGetMetricSeries, getMetricSeries } from "@/lib/dataService";
import { fetchWorkbookData } from "@/lib/fetchWorkbookData";
import { fetchGlobalDates } from "@/lib/fetchGlobalDates";
import { RATIO_FIELDS, legToDense, type RatioColumns, type RatioLegData, type RatioScreen } from "@/lib/pairRatios";
import { loadBars } from "@/lib/yahooBars";
import { getBasketMetricSeries } from "@/lib/basketMetricSeries";
import type { Basket } from "@/lib/useBaskets";

export interface RatioPair {
  /** Leg keys: a ticker or "BASKET:<id>" (what data lookups / hand-offs use). */
  tickerA: string;
  tickerB: string;
  /** Display names (basket legs show the basket's name). */
  labelA?: string;
  labelB?: string;
  currentRatio: number;
  zScore: number;
  mean: number;
  std: number;
  /** null = the pair has 30 / 90 or fewer usable joint prints (shown blank). */
  pctChange30d: number | null;
  pctChange90d: number | null;
}

export const nanToNull = (v: number): number | null => (v === v ? v : null);

export function pairLabel(p: RatioPair): string {
  return `${p.labelA ?? p.tickerA}/${p.labelB ?? p.tickerB}`;
}

export interface ValueFilter {
  min: string;
  max: string;
}

/** Past this many legs the workbook doesn't hold, a price run loads them in bulk. */
export const BULK_LEGS = 50;

/** The tab's legs: Pair Rank's (its scope), test names out, in order. */
export function ratioTickers(legs: string[]): string[] {
  return legs.filter((t) => t !== "TEST" && t !== "TST2").slice().sort();
}

/** The baskets chosen as legs that still exist and hold names (a deleted basket just drops out). */
export function chosenBasketLegs(basketLegIds: string[], baskets: Basket[]): Basket[] {
  return basketLegIds.map((id) => baskets.find((b) => b.id === id)).filter((b): b is NonNullable<typeof b> => !!b && b.tickers.length > 0);
}

/** A basket leg's key in the data and the rows. */
export function basketLegKeys(legBaskets: Basket[]): string[] {
  return legBaskets.map((b) => `BASKET:${b.id}`);
}

/** A leg's name as the table shows it: a basket leg's is the basket's name. */
export function basketLegLabels(legBaskets: Basket[]): (k: string) => string {
  const names = new Map(legBaskets.map((b) => [`BASKET:${b.id}`, b.name]));
  return (k: string) => names.get(k) ?? k;
}

/** The tab's load: the metric for every leg (one /api/batch-series request; legs the workbook doesn't hold by bulk bars
 *  or one by one; each name's whole record only if the batch is unavailable), and each basket leg's series, keyed
 *  "BASKET:<id>". */
export async function loadRatioData(
  tickerList: string[], metric: string, legBaskets: Basket[],
  setLoadProgress: (p: { done: number; total: number } | null) => void,
): Promise<Map<string, any>> {
  // Basket legs: dated series -> the same [dateIndex, value] pairs the
  // batch endpoint returns, keyed "BASKET:<id>".
  const addBasketLegs = async (m: Map<string, any>) => {
    if (!legBaskets.length) return m;
    const dates = await fetchGlobalDates();
    const idx = new Map(dates.map((d, i) => [d, i]));
    await Promise.all(legBaskets.map(async (b) => {
      const series = await getBasketMetricSeries(b, metric).catch(() => []);
      const pairs: [number, number][] = [];
      for (const p of series) { const i = idx.get(p.time); if (i !== undefined) pairs.push([i, p.value]); }
      if (pairs.length) m.set(`BASKET:${b.id}`, { [metric]: pairs });
    }));
    return m;
  };
  const batch = await batchGetMetricSeries([metric]);
  if (batch) {
    const m = new Map<string, any>();
    const misses: string[] = [];
    for (const t of tickerList) { const pairs = batch[t]?.[metric]; if (pairs?.length) m.set(t, { [metric]: pairs }); else misses.push(t); }
    // Legs the workbook doesn't hold load onto the same date axis: a big group
    // in bulk and typed, a few typed names one by one as before.
    if (misses.length > BULK_LEGS && metric === "close") {
      const dates = await fetchGlobalDates();
      const at = new Map(dates.map((d, i) => [d, i]));
      const byId = new Map(misses.map((t) => [t.toUpperCase(), t]));
      await loadBars(misses, {
        fields: ["closes"],
        onChunk: (rows, done, total) => {
          setLoadProgress({ done, total });
          for (const [sym, row] of Object.entries(rows)) {
            const t = byId.get(sym.toUpperCase());
            if (!t || !row.closes) continue;
            const i = new Int32Array(row.dates.length), v = new Float64Array(row.dates.length);
            let k = 0;
            for (let q = 0; q < row.dates.length; q++) {
              const gi = at.get(row.dates[q]);
              if (gi !== undefined && Number.isFinite(row.closes[q])) { i[k] = gi; v[k] = row.closes[q]; k++; }
            }
            if (k) m.set(t, { [metric]: { i: i.subarray(0, k), v: v.subarray(0, k) } });
          }
        },
      });
      setLoadProgress(null);
    } else if (misses.length) {
      const dates = await fetchGlobalDates();
      const at = new Map(dates.map((d, i) => [d, i]));
      let next = 0;
      await Promise.all(Array.from({ length: 8 }, async () => {
        while (next < misses.length) {
          const t = misses[next++];
          const series = await getMetricSeries(t, metric, { slim: true }).catch(() => []);
          const pairs: [number, number][] = [];
          for (const p of series) { const i = at.get(p.time); if (i !== undefined && Number.isFinite(p.value)) pairs.push([i, p.value]); }
          if (pairs.length) m.set(t, { [metric]: pairs });
        }
      }));
    }
    return addBasketLegs(m);
  }
  const map = new Map<string, any>();
  const batchSize = 20;
  for (let i = 0; i < tickerList.length; i += batchSize) {
    const batch = tickerList.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (ticker: string) => {
        try {
          const data = await fetchWorkbookData(ticker);
          if (data) map.set(ticker, data);
        } catch {}
      })
    );
  }
  return addBasketLegs(map);
}

/** The screen the tab hands its worker: every leg with a value, dense on the date axis. */
export function ratioScreenOf(
  workbookData: Map<string, any>, globalDates: string[], tickerList: string[], legKeys: string[], metric: string,
  lookback: string, basketPairsOnly: boolean,
): { legs: string[]; screen: RatioScreen } {
  const T = globalDates.length;
  const named = [...tickerList, ...legKeys].filter((t) => workbookData.get(t)?.[metric]?.length !== 0 && workbookData.get(t)?.[metric]);
  const legs: string[] = [], series: Float64Array[] = [];
  for (const t of named) {
    const dense = legToDense(workbookData.get(t)![metric] as RatioLegData, T);
    if (dense.some((v) => v === v)) { legs.push(t); series.push(dense); }
  }
  const screen: RatioScreen = { legs, series, datesLen: T, metric, lookback, mustInclude: basketPairsOnly && legKeys.length ? legKeys : undefined };
  return { legs, screen };
}

/** The screen's columns as the table's rows. */
export function ratioRowsOf(c: RatioColumns, legs: string[], legKeys: string[], labelOf: (k: string) => string): RatioPair[] {
  const rows: RatioPair[] = new Array(c.count);
  for (let k = 0; k < c.count; k++) {
    const o = k * RATIO_FIELDS, tickerA = legs[c.a[k]], tickerB = legs[c.b[k]];
    rows[k] = { tickerA, tickerB, currentRatio: c.vals[o], zScore: c.vals[o + 1], mean: c.vals[o + 2], std: c.vals[o + 3], pctChange30d: nanToNull(c.vals[o + 4]), pctChange90d: nanToNull(c.vals[o + 5]), ...(legKeys.length ? { labelA: labelOf(tickerA), labelB: labelOf(tickerB) } : {}) };
  }
  return rows;
}

/** The table's filters (extreme only, the value ranges) and the dropdown's sort. */
export function filterRatioPairs(allPairs: RatioPair[], f: {
  filterMode: string; sortBy: string; zThreshold: number;
  vfZScore: ValueFilter; vfRatio: ValueFilter; vfChg30: ValueFilter; vfChg90: ValueFilter; vfMean: ValueFilter; vfStd: ValueFilter;
}): RatioPair[] {
  const { filterMode, sortBy, zThreshold, vfZScore, vfRatio, vfChg30, vfChg90, vfMean, vfStd } = f;
  let list = [...allPairs];
  if (filterMode === "extreme") {
    list = list.filter((p) => Math.abs(p.zScore) >= zThreshold);
  }

  const applyFilter = (
    arr: RatioPair[],
    vf: ValueFilter,
    getter: (p: RatioPair) => number | null
  ) => {
    const min = vf.min.trim() !== "" ? parseFloat(vf.min) : null;
    const max = vf.max.trim() !== "" ? parseFloat(vf.max) : null;
    if (min === null && max === null) return arr;
    return arr.filter((p) => {
      const val = getter(p);
      // A blank value can't satisfy a range (null would coerce to 0).
      if (val == null) return !((min !== null && !isNaN(min)) || (max !== null && !isNaN(max)));
      return !(
        (min !== null && !isNaN(min) && val < min) ||
        (max !== null && !isNaN(max) && val > max)
      );
    });
  };

  list = applyFilter(list, vfZScore, (p) => p.zScore);
  list = applyFilter(list, vfRatio, (p) => p.currentRatio);
  list = applyFilter(list, vfChg30, (p) => p.pctChange30d);
  list = applyFilter(list, vfChg90, (p) => p.pctChange90d);
  list = applyFilter(list, vfMean, (p) => p.mean);
  list = applyFilter(list, vfStd, (p) => p.std);

  switch (sortBy) {
    case "zscore":
      list.sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore));
      break;
    case "name":
      list.sort((a, b) => pairLabel(a).localeCompare(pairLabel(b)));
      break;
    case "change30":
      list.sort((a, b) => (b.pctChange30d == null ? -1 : Math.abs(b.pctChange30d)) - (a.pctChange30d == null ? -1 : Math.abs(a.pctChange30d)));
      break;
    case "change90":
      list.sort((a, b) => (b.pctChange90d == null ? -1 : Math.abs(b.pctChange90d)) - (a.pctChange90d == null ? -1 : Math.abs(a.pctChange90d)));
      break;
  }
  return list;
}

/** The search box: one leg, or "A/B" (either way round). */
export function searchRatioPairs(filteredPairs: RatioPair[], searchQuery: string): RatioPair[] {
  if (!searchQuery.trim()) return filteredPairs;
  // "A/B" splits on the slash only (basket names contain spaces — "WELL/health
  // care"); without a slash, whitespace/commas separate the two legs.
  const q = searchQuery.trim().toUpperCase();
  const parts = (q.includes("/") ? q.split("/") : q.split(/[\s,]+/)).map((x) => x.trim()).filter(Boolean);
  if (parts.length === 0) return filteredPairs;
  const legA = (p: RatioPair) => (p.labelA ?? p.tickerA).toUpperCase();
  const legB = (p: RatioPair) => (p.labelB ?? p.tickerB).toUpperCase();
  if (parts.length === 1) {
    return filteredPairs.filter(
      (p) => legA(p).includes(parts[0]) || legB(p).includes(parts[0])
    );
  }
  return filteredPairs.filter(
    (p) =>
      (legA(p).includes(parts[0]) && legB(p).includes(parts[1])) ||
      (legA(p).includes(parts[1]) && legB(p).includes(parts[0]))
  );
}
