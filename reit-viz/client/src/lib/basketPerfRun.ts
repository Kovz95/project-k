// Basket Performance's load and table (pages/BasketPerformance.tsx), moved as they stood so the connector's run
// (server/alerts/pageRuns.ts, research-basket-performance) computes what the page does: which baskets show, the
// benchmark, the member closes and basket indexes, each basket's returns, breadth, spread and Move z, the sort, and an
// open basket's member table with its valuation against the basket's peers. Math: lib/basketPerf.ts.
import type { Basket } from "@/lib/useBaskets";
import { groupAutoBaskets, isAutoBasketId, listedBaskets } from "@/lib/autoBaskets";
import { fetchBasketOhlcFor } from "@/lib/basketMetricSeries";
import { ensureSeries, type SeriesCache } from "@/lib/bookCorrLoad";
import { getMultiMetricForAllTickers, getMetricTrailingForTickers, type MetricTrail } from "@/lib/dataService";
import {
  PERIODS, dayToIso, isoToDay, moveZ, percentileOf, periodBars, periodReturn, periodStartDay, summarize, zScores,
  type BasketSummary, type PeriodKey, type Series,
} from "@/lib/basketPerf";
import { MINE, type BasketBench, type BasketWeighting } from "@/lib/basketPerfDefaults";

export const isSplit = (b: Basket) => /^auto:subindustry:.+:(country|exchange):/.test(b.id);

export function basketKey(b: Pick<Basket, "tickers" | "weighting" | "rebalance" | "customWeights" | "volLookback">): string {
  return JSON.stringify([[...b.tickers].sort(), b.weighting, b.rebalance, b.customWeights ?? {}, b.volLookback]);
}
/** A basket's own index (/api/basket/ohlc, its weighting), as a series; one fetch per basket and weighting in `cache`. */
export function loadBasketIndex(b: Basket, cache: Map<string, Promise<Series | null>>): Promise<Series | null> {
  const k = basketKey(b);
  let p = cache.get(k);
  if (!p) {
    p = fetchBasketOhlcFor(b).then((r) => {
      if (!r || !r.closes?.length) return null;
      const days: number[] = [], values: number[] = [];
      for (let i = 0; i < r.priceDates.length; i++) {
        const d = isoToDay(r.priceDates[i]);
        const v = Number(r.closes[i]);
        if (!Number.isFinite(d) || !(v > 0) || (days.length && d <= days[days.length - 1])) continue;
        days.push(d); values.push(v);
      }
      return days.length ? { days, values } : null;
    }).catch(() => null);
    cache.set(k, p);
    p.then((s) => { if (!s) cache.delete(k); });
  }
  return p;
}

export const shortName = (b: Basket) => b.name.replace(/^Auto [A-Za-z]+: /, "");

export interface Row {
  b: Basket;
  set: string;
  rets: Record<PeriodKey, number>;
  summary: BasketSummary;
  vsBench: number;
  moveZ: number;
  noData: boolean;
}

export type ShownBasket = { set: string; b: Basket };

/** The basket sets: each auto basket kind, then the saved ones ("mine"). */
export function basketSetsOf(baskets: Basket[]): [string, Basket[]][] {
  const listed = listedBaskets(baskets);
  const autos = listed.filter((b) => isAutoBasketId(b.id));
  const mine = listed.filter((b) => !isAutoBasketId(b.id));
  const out: [string, Basket[]][] = groupAutoBaskets(autos);
  if (mine.length) out.push([MINE, mine]);
  return out;
}

/** The baskets shown: the sets switched on, subindustry splits only when asked, the search box. */
export function shownBasketsOf(grouped: [string, Basket[]][], sets: string[], splits: boolean, search: string): ShownBasket[] {
  const q = search.trim().toLowerCase();
  const out: { set: string; b: Basket }[] = [];
  for (const [k, bs] of grouped) {
    if (!sets.includes(k)) continue;
    for (const b of bs) {
      if (k === "Auto Sub" && !splits && isSplit(b)) continue;
      if (q && !b.name.toLowerCase().includes(q) && !b.tickers.some((t) => t.toLowerCase() === q)) continue;
      out.push({ set: k, b });
    }
  }
  return out;
}

/** The benchmark as a basket: the REIT universe (its cap-weighted index, or its members' plain average), or a basket. */
export function benchBasketOf(bench: BasketBench, allTickers: { ticker: string }[], baskets: Basket[]): Basket | null {
  if (bench === "universe" || bench === "universe-eq") {
    return { id: "bp:universe", name: "REIT universe", tickers: allTickers.map((t) => t.ticker.toUpperCase()), createdAt: 0, updatedAt: 0, weighting: "market_cap", rebalance: "monthly", customWeights: {}, volLookback: 60 };
  }
  return baskets.find((b) => b.id === bench) ?? null;
}

/** Every member whose closes the page loads (the shown baskets', the equal-weight universe's, VNQ or SPY). */
export function memberSymsOf(shown: ShownBasket[], benchBasket: Basket | null, bench: BasketBench): string[] {
  const s = new Set<string>();
  for (const { b } of shown) for (const t of b.tickers) s.add(t.toUpperCase());
  if (benchBasket && bench === "universe-eq") for (const t of benchBasket.tickers) s.add(t);
  if (bench === "VNQ" || bench === "SPY") s.add(bench);
  return [...s].sort();
}

/** The page's load: member closes since the longest period's start (lib/bookCorrLoad), then each basket's index, 6 at
 *  a time. False when a newer load took over (`stale`). */
export async function loadBasketPerf(a: { memberSyms: string[]; shown: ShownBasket[]; benchBasket: Basket | null; customStart: string; workbookSet: Set<string> }, o: {
  seriesCache: SeriesCache;
  indexCache: Map<string, Promise<Series | null>>;
  indexes: Map<string, Series | null>;
  signal?: AbortSignal;
  onPhase?: (p: { done: number; total: number; phase: string }) => void;
  stale?: () => boolean;
}): Promise<boolean> {
  const { memberSyms, shown, benchBasket, customStart } = a;
  const now = new Date();
  const today = Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 86400000);
  const earliest = Math.min(periodStartDay("12M", today), periodStartDay("YTD", today), customStart ? isoToDay(customStart) : Infinity) - 21;
  // 3M sparklines and the 12M column both fit in this window.
  o.onPhase?.({ done: 0, total: memberSyms.length, phase: "Loading member prices" });
  await ensureSeries(memberSyms.map((sym) => ({ sym, workbook: a.workbookSet.has(sym), since: dayToIso(earliest) })), o.seriesCache, {
    signal: o.signal,
    onProgress: (done, total) => { if (!o.stale?.()) o.onPhase?.({ done, total, phase: "Loading member prices" }); },
  });
  if (o.stale?.()) return false;
  // Basket indexes (the basket's own weighting), 6 at a time.
  const want: Basket[] = [...shown.map(({ b }) => b), ...(benchBasket ? [benchBasket] : [])];
  let done = 0;
  o.onPhase?.({ done: 0, total: want.length, phase: "Loading basket indexes" });
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(6, want.length) }, async () => {
    while (next < want.length && !o.signal?.aborted) {
      const b = want[next++];
      const s = await loadBasketIndex(b, o.indexCache);
      o.indexes.set(basketKey(b), s);
      done++;
      if (!o.stale?.()) o.onPhase?.({ done, total: want.length, phase: "Loading basket indexes" });
    }
  }));
  if (o.stale?.()) return false;
  return true;
}

/** The table: each shown basket's returns over every period, its members' summary on the sort period, how far it is
 *  from the benchmark, its Move z, and the heat scale. */
export function basketPerfTable(a: {
  shown: ShownBasket[]; memberSyms: string[]; seriesCache: SeriesCache; indexes: Map<string, Series | null>;
  customStart: string; sortPeriod: PeriodKey; weighting: BasketWeighting; bench: BasketBench; benchBasket: Basket | null;
}) {
  const { shown, memberSyms, seriesCache, indexes, customStart, sortPeriod, weighting, bench, benchBasket } = a;
  const memberSeries = (t: string): Series | null => {
    const c = seriesCache.get(t);
    return c ? { days: c.days, values: c.closes } : null;
  };
  const asOfDay = (() => {
    let m = -Infinity;
    for (const t of memberSyms) {
      const s = memberSeries(t);
      if (s && s.days.length) m = Math.max(m, s.days[s.days.length - 1]);
    }
    return m > -Infinity ? m : NaN;
  })();
  const cs = customStart && /^\d{4}-\d{2}-\d{2}$/.test(customStart) ? isoToDay(customStart) : undefined;
  const periods: PeriodKey[] = cs !== undefined ? [...PERIODS, "custom"] : PERIODS;
  const activeSort: PeriodKey = sortPeriod === "custom" && cs === undefined ? "3M" : sortPeriod;

  const memberRet = (t: string, p: PeriodKey) => {
    const s = memberSeries(t);
    return s ? periodReturn(s, p, asOfDay, cs)?.ret ?? NaN : NaN;
  };

  const basketRet = (b: Basket, p: PeriodKey, equal: boolean): number => {
    if (equal) return summarize(b.tickers.map((t) => ({ t, ret: memberRet(t.toUpperCase(), p) }))).equalRet;
    const s = indexes.get(basketKey(b));
    return s ? periodReturn(s, p, asOfDay, cs)?.ret ?? NaN : NaN;
  };

  const benchRets = (() => {
    const out = {} as Record<PeriodKey, number>;
    for (const p of periods) {
      if (bench === "VNQ" || bench === "SPY") out[p] = memberRet(bench, p);
      else out[p] = benchBasket ? basketRet(benchBasket, p, bench === "universe-eq") : NaN;
    }
    return out;
  })();

  const rows: Row[] = (() => {
    if (!(asOfDay === asOfDay)) return [];
    return shown.map(({ set, b }) => {
      const rets = {} as Record<PeriodKey, number>;
      for (const p of periods) rets[p] = basketRet(b, p, weighting === "equal");
      const members = b.tickers.map((t) => ({ t: t.toUpperCase(), ret: memberRet(t.toUpperCase(), activeSort) }));
      const summary = summarize(members, 5);
      const idx = indexes.get(basketKey(b));
      const mz = idx ? moveZ(idx, periodBars(idx, activeSort, asOfDay, cs), asOfDay) : NaN;
      return { b, set, rets, summary, vsBench: rets[activeSort] - benchRets[activeSort], moveZ: mz, noData: summary.priced === 0 && !Number.isFinite(rets[activeSort]) };
    });
  })();
  // Heat scale per period: the 90th percentile of |return| across rows.
  const scale = (() => {
    const out = {} as Record<PeriodKey, number>;
    for (const p of periods) {
      const xs = rows.map((r) => Math.abs(r.rets[p])).filter(Number.isFinite).sort((a, b) => a - b);
      out[p] = xs.length ? xs[Math.floor(xs.length * 0.9)] || xs[xs.length - 1] : 0;
    }
    return out;
  })();
  return { memberSeries, asOfDay, cs, periods, activeSort, memberRet, basketRet, benchRets, rows, scale };
}
export type BasketPerfTable = ReturnType<typeof basketPerfTable>;

/** The page's sort: a column (a period's return, vs bench, breadth, spread, Move z, name, members), blanks last. */
export function sortBasketRows(list: Row[], sortCol: string, sortDir: "asc" | "desc", activeSort: PeriodKey): Row[] {
  const sortVal = (r: Row): number | string => {
    switch (sortCol) {
      case "name": return r.b.name;
      case "n": return r.b.tickers.length;
      case "vs": return r.vsBench;
      case "breadth": return r.summary.breadth;
      case "spread": return r.summary.spread;
      case "z": return r.moveZ;
      case "ret": return r.rets[activeSort];
      default: return PERIODS.includes(sortCol as PeriodKey) || sortCol === "custom" ? r.rets[sortCol as PeriodKey] : r.rets[activeSort];
    }
  };
  return [...list].sort((a, b) => {
    const x = sortVal(a), y = sortVal(b);
    if (typeof x === "string" || typeof y === "string") return (sortDir === "asc" ? 1 : -1) * String(x).localeCompare(String(y));
    const fx = Number.isFinite(x), fy = Number.isFinite(y);
    if (!fx || !fy) return fx === fy ? 0 : fx ? -1 : 1; // blanks last
    return sortDir === "asc" ? (x as number) - (y as number) : (y as number) - (x as number);
  });
}

/** The rows under their set, in the page's order. */
export function bySetOf(rows: Row[]): [string, Row[]][] {
  const m = new Map<string, Row[]>();
  for (const r of rows) { const a = m.get(r.set) ?? []; a.push(r); m.set(r.set, a); }
  return [...m.entries()];
}

export const benchLabelOf = (bench: BasketBench, benchBasket: Basket | null): string => bench === "universe" ? "REIT universe (cap-wtd)" : bench === "universe-eq" ? "REIT universe (equal)" : bench === "VNQ" || bench === "SPY" ? bench : benchBasket?.name ?? bench;

// ── An open basket's member table ────────────────────────────────────────────

export interface MemberValuation { metric: string; v: Map<string, number>; pct: Map<string, number> }
/** Valuation on the page's as-of day: each member's value, and its percentile against its own last 5 years. */
export async function memberValuation(tickers: string[], metric: string, asOfIso: string | undefined): Promise<MemberValuation> {
  const [rows, trail] = await Promise.all([
    getMultiMetricForAllTickers([metric], asOfIso).catch(() => [] as any[]),
    getMetricTrailingForTickers(tickers, metric, 1260, asOfIso).catch(() => ({} as Record<string, MetricTrail>)),
  ]);
  const v = new Map<string, number>();
  for (const r of rows) {
    const x = r.values?.[metric];
    if (tickers.includes(String(r.ticker).toUpperCase()) && typeof x === "number" && Number.isFinite(x)) v.set(String(r.ticker).toUpperCase(), x);
  }
  const pct = new Map<string, number>();
  for (const t of tickers) {
    const h = trail[t]?.values ?? [];
    const x = v.get(t);
    if (x !== undefined) pct.set(t, percentileOf(x, h));
  }
  return { metric, v, pct };
}
/** Each member's valuation as a z against the basket's peers. */
export function memberValZ(val: MemberValuation | null, tickers: string[]): Map<string, number> {
  const m = new Map<string, number>();
  if (!val) return m;
  const zs = zScores(tickers.map((t) => val.v.get(t) ?? NaN));
  tickers.forEach((t, i) => m.set(t, zs[i]));
  return m;
}
/** The member table's sort: a period's return, z in the basket, vs basket, the value, its z, its percentile, the ticker. */
export function sortMemberRows(tickers: string[], sortCol: string, dir: "asc" | "desc", ctx: {
  memberRet: (t: string, p: PeriodKey) => number; summary: BasketSummary; activeSort: PeriodKey; basketRets: Record<PeriodKey, number>;
  val: MemberValuation | null; valZ: Map<string, number>;
}): string[] {
  const { memberRet, summary, activeSort, basketRets, val, valZ } = ctx;
  const get = (t: string): number | string => {
    if (sortCol === "t") return t;
    if (sortCol === "z") return summary.z.get(t) ?? NaN;
    if (sortCol === "x") return memberRet(t, activeSort) - basketRets[activeSort];
    if (sortCol === "val") return val?.v.get(t) ?? NaN;
    if (sortCol === "valz") return valZ.get(t) ?? NaN;
    if (sortCol === "pct") return val?.pct.get(t) ?? NaN;
    return memberRet(t, sortCol as PeriodKey);
  };
  return [...tickers].sort((a, c) => {
    const x = get(a), y = get(c);
    if (typeof x === "string" || typeof y === "string") return (dir === "asc" ? 1 : -1) * String(x).localeCompare(String(y));
    const fx = Number.isFinite(x), fy = Number.isFinite(y);
    if (!fx || !fy) return fx === fy ? 0 : fx ? -1 : 1;
    return dir === "asc" ? (x as number) - (y as number) : (y as number) - (x as number);
  });
}
