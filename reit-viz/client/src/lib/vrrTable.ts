// Re-Rate + Residence (pages/ValuationRerateResidence.tsx): what the page does to make its table, moved out of the
// component as it stood so that the connector's run (server/alerts/pageRuns.ts, research-val-rerate) is the page's
// own code: each name's cells (lib/rerateEngine, one series fetch per name × metric), the group's pairs, the pinned
// pairs, a cell's reading under each column and the table's order.
import { getMetricSeries, getDates, prefetchMetricSeries, fixedNoNegZero } from "@/lib/dataService";
import { PAIR_RATIO_METRIC, ratioSeries, unorderedPairs, type PairBasis } from "@/lib/pairValuation";
import { getRerateMetric, lookbackLabel, type RerateRow, type RerateMetric } from "@/lib/valuationRerate";
import { HORIZONS, computeRerateCell, rerateCellRich, richOf, type TickerMetaLite, type Cell, type RerateCellSettings } from "@/lib/rerateEngine";
import { computeReturns, computeTailStats, type TailStats } from "@/lib/valuationContext";
import type { VrrColCtx, VrrSortCol } from "@/lib/vrrColumns";

const slimSeries = (ticker: string, metric: string) => getMetricSeries(ticker, metric, { slim: true });
export const fmtMove = (v: number | undefined) => (v !== undefined && Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${fixedNoNegZero(v, 0)}%` : "—");

/** The columns' context: their headers and descriptions read the forward horizon, the scenario move, the anchor and
 *  the lookback. */
export function vrrColCtx(a: { horizon: number; pctMove: number; indLabel: string; indBasis: "price" | "metric"; indicatorMode: boolean; criticalMode: boolean; basis: string; lookbackDays: number }): VrrColCtx {
  const { horizon, pctMove, indLabel, indBasis, indicatorMode, criticalMode, basis, lookbackDays } = a;
  return {
    horizon: HORIZONS.find((h) => h.days === horizon)?.label ?? "",
    move: fmtMove(pctMove), ind: indLabel, indBasis,
    anchor: indicatorMode ? "indicator" : criticalMode ? "levels" : "pct",
    lookback: basis === "trailing" ? `trailing ${lookbackLabel(lookbackDays)} history` : "full (expanding) history",
    minTailN: MIN_TAIL_N,
  };
}
const cellOf = (settings: RerateCellSettings) => (
  meta: { ticker: string; name: string } & Partial<TickerMetaLite>,
  series: { time: string; value: number }[],
  close: { time: string; value: number }[],
  metric: RerateMetric,
  axis: string[],
  freshKey: string = metric.key,
): Cell | null => computeRerateCell(meta, series, close, metric, axis, settings, freshKey);

// One table row per ticker; per metric it carries BOTH stat families computed
// from the same series (either may be null on thin history).
export type MultiRow = { meta: TickerMetaLite; byMetric: Record<string, Cell> };

export type SortCol = "ticker" | VrrSortCol;
export const FWD_COLS = new Set<SortCol>(["fwdRich", "fwdCheap", "edge", "cheapEdge"]);

export const MIN_TAIL_N = 60;

// Level family (the retired Valuation page): % premium / discount of the
// current value vs the lookback mean.
export const premOf = (rr: RerateRow | null): number =>
  rr && rr.stats.mean !== 0 ? ((rr.m0 - rr.stats.mean) / rr.stats.mean) * 100 : NaN;

export const rrOf = (rr: RerateRow | null): number =>
  rr && Math.abs(rr.toCheap) > 0 && Number.isFinite(rr.toRich) ? rr.toRich / Math.abs(rr.toCheap) : NaN;

// Critical-mode reward:risk = upside room to resistance ÷ downside room to support.
export const critRatio = (rr: RerateRow | null): number => {
  const s = rr?.critical?.support?.move, r = rr?.critical?.resistance?.move;
  return s !== undefined && r !== undefined && Math.abs(s) > 1e-6 && Number.isFinite(r) ? Math.abs(r) / Math.abs(s) : NaN;
};

export const cellPfRich = (c: Cell | undefined, m: RerateMetric): number =>
  c?.res ? c.res.proFormaRich : c?.rr ? richOf(c.rr.proFormaPctile, m.lowIsCheap) : NaN;

// Unified richness for a cell (residence's as-of value wins; falls back to the
// re-rate percentile converted to the richness orientation).
const cellRich = rerateCellRich;
// Indicator anchor sorts only when the pro-forma multiple is defined — matches
// the cell render (a "—" trio must sort as absent, not by its residual move/rich).
const indSortOk = (c: Cell) => !!c.indAnchor && Number.isFinite(c.rr?.proForma);

/** The metrics' definitions, and the pairs mode's ratio named for its basis. */
export function vrrMetricsOf(metricKeys: string[], pairBasis: PairBasis): { metrics: RerateMetric[]; pairRatioMetric: RerateMetric } {
  const metrics = metricKeys.map((k) => getRerateMetric(k));
  const pairRatioMetric: RerateMetric = { ...PAIR_RATIO_METRIC, label: pairBasis === "price" ? "A/B Price Ratio" : `A/B ${metricKeys[0]} Ratio` };
  return { metrics, pairRatioMetric };
}

/** What the table shows: each metric, or the pairs mode's one ratio; and the metric it sorts on. */
export function vrrShown(metrics: RerateMetric[], pairRatioMetric: RerateMetric, metricKeys: string[], pairMode: boolean, sortMetric: string | null) {
  const effMetrics = pairMode ? [pairRatioMetric] : metrics;
  const effMetricKeys = pairMode ? [PAIR_RATIO_METRIC.key] : metricKeys;
  const effSortMetric = pairMode
    ? PAIR_RATIO_METRIC.key
    : (sortMetric && metricKeys.includes(sortMetric) ? sortMetric : metricKeys[0]);
  return { effMetrics, effMetricKeys, effSortMetric };
}

/** The page's single mode: every name's cells, one per metric (a name with none is left out). */
export async function vrrSingleRows(tickers: TickerMetaLite[], metricKeys: string[], settings: RerateCellSettings): Promise<MultiRow[]> {
  const computeCell = cellOf(settings);
  const out: MultiRow[] = [];
  const axis = await getDates().catch(() => [] as string[]);
  const batchSize = 12;
    for (let b = 0; b < tickers.length; b += batchSize) {
      const batch = tickers.slice(b, b + batchSize);
      const results = await Promise.all(batch.map(async (t) => {
        await prefetchMetricSeries(t.ticker, ["close", ...metricKeys]);
        const close = await slimSeries(t.ticker, "close").catch(() => []);
        const byMetric: Record<string, Cell> = {};
        for (const mk of metricKeys) {
          const m = getRerateMetric(mk);
          const series = await slimSeries(t.ticker, mk).catch(() => []);
          const cell = computeCell(t, series, close, m, axis);
          if (cell) byMetric[mk] = cell;
        }
        return Object.keys(byMetric).length ? { meta: t, byMetric } : null;
      }));
      for (const r of results) if (r) out.push(r);
    }
    return out;
}

/** The page's pairs mode: every pair of the legs, on the price ratio or the metric's (a ratio of under 30 days is
 *  left out). `signal` stops a long run. */
export async function vrrPairRows(pairLegs: TickerMetaLite[], pairBasis: PairBasis, pairMetricKey: string, settings: RerateCellSettings, signal: { aborted: boolean }): Promise<MultiRow[]> {
  const computeCell = cellOf(settings);
    const seriesKey = pairBasis === "price" ? "close" : pairMetricKey;
    const seriesByTicker = new Map<string, { time: string; value: number }[]>();
    const batchSize = 12;
    for (let b = 0; b < pairLegs.length; b += batchSize) {
      const batch = pairLegs.slice(b, b + batchSize);
      await Promise.all(batch.map(async (t) => {
        seriesByTicker.set(t.ticker, await slimSeries(t.ticker, seriesKey).catch(() => []));
      }));
    }
    const out: MultiRow[] = [];
    const axis = await getDates().catch(() => [] as string[]);
    const pairs = unorderedPairs(pairLegs);
    for (let i = 0; i < pairs.length; i++) {
      const [A, B] = pairs[i];
      const ratio = ratioSeries(seriesByTicker.get(A.ticker) || [], seriesByTicker.get(B.ticker) || []);
      if (ratio.length < 30) continue;
      const meta: TickerMetaLite = {
        ticker: `${A.ticker}/${B.ticker}`, name: `${A.name} / ${B.name}`,
        economy: A.economy, sector: A.sector, subsector: A.subsector,
        industryGroup: A.industryGroup, industry: A.industry, subindustry: A.subindustry,
        legA: A.ticker, legB: B.ticker,
      };
      // Forward returns are the ratio's own (pass ratio as the "close").
      const cell = computeCell(meta, ratio, ratio, PAIR_RATIO_METRIC, axis, seriesKey);
      if (cell) out.push({ meta, byMetric: { [PAIR_RATIO_METRIC.key]: cell } });
      if (i % 200 === 199) {
        await new Promise((r) => setTimeout(r));
        // A long run stops when its filters change or the page closes.
        if (signal.aborted) throw new DOMException("Pair run replaced", "AbortError");
      }
    }
    return out;
}

/** The pairs pinned in single mode: each metric's ratio judged against its own history, forward returns on the price
 *  ratio. */
export async function vrrCustomPairRows(customPairs: string[], tickers: TickerMetaLite[], metricKeys: string[], settings: RerateCellSettings): Promise<MultiRow[]> {
  const computeCell = cellOf(settings);
  const out: MultiRow[] = [];
  const axis = await getDates().catch(() => [] as string[]);
  for (const pairKey of customPairs) {
      const [a, b] = pairKey.split("/");
      await Promise.all([a, b].map((leg) => prefetchMetricSeries(leg, ["close", ...metricKeys])));
      const [closeA, closeB] = await Promise.all([
        slimSeries(a, "close").catch(() => []),
        slimSeries(b, "close").catch(() => []),
      ]);
      const priceRatio = ratioSeries(closeA, closeB);
      if (priceRatio.length < 30) continue;
      const A = tickers.find((t) => t.ticker === a), B = tickers.find((t) => t.ticker === b);
      const meta: TickerMetaLite = {
        ticker: pairKey, name: `${A?.name ?? a} / ${B?.name ?? b}`,
        economy: A?.economy ?? "", sector: A?.sector ?? "", subsector: A?.subsector ?? "",
        industryGroup: A?.industryGroup ?? "", industry: A?.industry ?? "", subindustry: A?.subindustry ?? "",
        legA: a, legB: b,
      };
      const byMetric: Record<string, Cell> = {};
      for (const mk of metricKeys) {
        const m = getRerateMetric(mk);
        const [sA, sB] = await Promise.all([
          slimSeries(a, mk).catch(() => []),
          slimSeries(b, mk).catch(() => []),
        ]);
        if (!sA.length || !sB.length) continue;
        const mulRatio = ratioSeries(sA, sB);
        if (mulRatio.length < 30) continue;
        // Same orientation as the underlying metric: for direct multiples a
        // LOW ratio = A cheap vs B; for yields the reading inverts with it.
        const cell = computeCell(meta, mulRatio, priceRatio, m, axis);
        if (cell) byMetric[mk] = cell;
      }
      if (Object.keys(byMetric).length) out.push({ meta, byMetric });
    }
    return out;
}

/** The Cheap / Fair / Rich chips: the rows' z-scores on the sort metric, a z beyond ±1 counted cheap or rich by the
 *  metric's orientation (for a yield a low z is the rich side). Counted before the column filters. */
export function vrrZSummary(baseRows: MultiRow[], effSortMetric: string, sortMetricDef: RerateMetric | undefined) {
  const zs = baseRows.map((r) => r.byMetric[effSortMetric]?.rr?.nowZ).filter((z): z is number => typeof z === "number" && Number.isFinite(z));
  if (!zs.length) return null;
  const low = zs.filter((z) => z <= -1).length, high = zs.filter((z) => z >= 1).length;
  const lowIsCheap = sortMetricDef?.lowIsCheap ?? true;
  const sorted = [...zs].sort((a, b) => a - b);
  return {
    cheap: lowIsCheap ? low : high, rich: lowIsCheap ? high : low, fair: zs.length - low - high,
    cheapBand: lowIsCheap ? { zMin: null, zMax: -1 } : { zMin: 1, zMax: null },
    richBand: lowIsCheap ? { zMin: 1, zMax: null } : { zMin: null, zMax: -1 },
    medianZ: sorted[Math.floor(sorted.length / 2)], n: zs.length,
  };
}

/** The Tails family: the shape of each cell's log-returns over the lookback (lib/valuationContext), keyed
 *  `${ticker}|${metric}`. */
export function vrrTails(rows: MultiRow[], retStride: number, retPerYear: number): Map<string, TailStats> {
  const m = new Map<string, TailStats>();
  for (const r of rows) {
    for (const [mk, c] of Object.entries(r.byMetric)) {
      const rets = computeReturns((c.trailing ?? []).filter(Number.isFinite), retStride);
      if (rets.length >= 5) m.set(`${r.meta.ticker}|${mk}`, computeTailStats(rets, retPerYear));
    }
  }
  return m;
}

/** What a cell's reading under a column depends on beyond the cell: the metrics shown, the Tails family's stats, the
 *  forward horizon and the level mode. */
export interface VrrSortCtx { effMetrics: RerateMetric[]; effMetricKeys: string[]; tailsByKey: Map<string, TailStats>; horizon: number; indicatorMode: boolean; criticalMode: boolean }

// Raw value of one (column, metric) cell — shared by the sort and the column
// filters (null = absent; the sort maps that to −Infinity).
export function vrrCellValue(row: MultiRow, col: SortCol, metricKey: string, x: VrrSortCtx): number | null {
  const { effMetrics, effMetricKeys, tailsByKey, horizon, indicatorMode, criticalMode } = x;
  const c = row.byMetric[metricKey];
  if (!c) return null;
  const m = effMetrics[effMetricKeys.indexOf(metricKey)] ?? effMetrics[0];
  let v: number;
  switch (col) {
    case "m0": v = c.rr?.m0 ?? c.res?.m0 ?? NaN; break;
    case "rich": v = cellRich(c, m); break;
    case "z": v = c.rr?.nowZ ?? NaN; break;
    case "mean": v = c.rr?.stats.mean ?? NaN; break;
    case "std": v = c.rr?.stats.std ?? NaN; break;
    case "pctile": v = c.rr?.nowPctile ?? NaN; break;
    case "prem": v = premOf(c.rr); break;
    case "annVol": v = tailsByKey.get(`${row.meta.ticker}|${metricKey}`)?.annVol ?? NaN; break;
    case "skew": v = tailsByKey.get(`${row.meta.ticker}|${metricKey}`)?.skew ?? NaN; break;
    case "exKurt": v = tailsByKey.get(`${row.meta.ticker}|${metricKey}`)?.exKurt ?? NaN; break;
    case "var5": v = tailsByKey.get(`${row.meta.ticker}|${metricKey}`)?.var5 ?? NaN; break;
    case "cvar5": v = tailsByKey.get(`${row.meta.ticker}|${metricKey}`)?.cvar5 ?? NaN; break;
    case "proForma": v = indicatorMode ? (indSortOk(c) ? (c.rr?.proForma ?? NaN) : NaN) : criticalMode ? (c.rr?.critical?.support?.move ?? NaN) : (c.rr?.proForma ?? NaN); break;
    case "pfRich": v = indicatorMode ? (indSortOk(c) ? cellPfRich(c, m) : NaN) : criticalMode ? (c.rr?.critical?.resistance?.move ?? NaN) : cellPfRich(c, m); break;
    case "seen": v = indicatorMode ? (indSortOk(c) ? (c.indAnchor?.move ?? NaN) : NaN) : criticalMode ? critRatio(c.rr) : (c.res?.proFormaFreqRicher ?? NaN); break;
    case "toMedian": v = c.rr?.toMedian ?? NaN; break;
    case "toRich": v = c.rr?.toRich ?? NaN; break;
    case "toCheap": v = c.rr?.toCheap ?? NaN; break;
    case "rr": v = rrOf(c.rr); break;
    case "richPctTime": v = c.res?.richPctTime ?? NaN; break;
    case "cheapPctTime": v = c.res?.cheapPctTime ?? NaN; break;
    case "richCount": v = c.res?.richCount ?? NaN; break;
    case "cheapCount": v = c.res?.cheapCount ?? NaN; break;
    case "fwdRich": v = c.res?.fwd[horizon]?.rich.median ?? NaN; break;
    case "fwdCheap": v = c.res?.fwd[horizon]?.cheap.median ?? NaN; break;
    case "edge": {
      const f = c.res?.fwd[horizon];
      v = f ? f.rich.median - f.base.median : NaN; break;
    }
    case "cheapEdge": {
      const f = c.res?.fwd[horizon];
      v = f ? f.cheap.median - f.base.median : NaN; break;
    }
    default: v = NaN;
  }
  return Number.isFinite(v) ? v : null;
}

/** The table's order on a column of the sort metric: on a forward column, a cell with enough tail visits first. */
export function vrrSortRows(rows: MultiRow[], sortCol: SortCol, sortDir: "asc" | "desc", effSortMetric: string, x: VrrSortCtx): MultiRow[] {
  const { horizon } = x;
  const tailReliable = (c: Cell | undefined, col: SortCol): boolean => {
    const f = c?.res?.fwd[horizon];
    if (!f) return false;
    return (col === "fwdCheap" || col === "cheapEdge" ? f.cheap.n : f.rich.n) >= MIN_TAIL_N;
  };

  const sortValue = (row: MultiRow, col: SortCol): number | string => {
    if (col === "ticker") return row.meta.ticker;
    return vrrCellValue(row, col, effSortMetric, x) ?? -Infinity;
  };
  return rows.slice().sort((a, b) => {
    if (FWD_COLS.has(sortCol)) {
      const ra = tailReliable(a.byMetric[effSortMetric], sortCol), rb = tailReliable(b.byMetric[effSortMetric], sortCol);
      if (ra !== rb) return ra ? -1 : 1;
    }
    const av = sortValue(a, sortCol), bv = sortValue(b, sortCol);
    const cmp = typeof av === "string" || typeof bv === "string"
      ? String(av).localeCompare(String(bv)) : (av as number) - (bv as number);
    return sortDir === "asc" ? cmp : -cmp;
  });
}
