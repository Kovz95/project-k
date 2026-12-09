// Seasonal Rank derived metrics (docs/seasonal-rank-plan.md S1), served by
// getMetricSeries through a dynamic import (this module reads closes back
// through dataService — same cycle rule as lib/eventSeries).
//
//   Seasonal edge <H>            shrunk t of the span's prior-years return over [t, t+H],
//                                calendar only (minus each year's average span — no drift)
//   Seasonal edge <H> vs peers   same on the return minus its FactSet subindustry peers'
//                                (self excluded, ≥ 3 other peers) — the cross-sectional edge
//                                (= the Seasonal Rank view's default score)
//   Seasonal avg return <H>      mean prior-years OWN return of that span, % (= Seasonal Patterns)
//   Seasonal win % <H>           side-aware hit rate of that span, %
//
// Every value on date t uses years before year(t) only (shared/seasonalRank),
// so the series is safe for Ranking › Validate and the Pair Rank walk-forward.
import { getMetricSeries, getTickers, type TimeValue } from "@/lib/dataService";
import { onDataCleared } from "@/lib/dataCaches";
import {
  buildReturnTable, excessTables, forecastSeries, parseSeasonalMetric, yearAxis, calendarOnly, SR_DEFAULTS, toSeasonalBars,
  type ReturnTable, type SRBar, type SRField,
} from "@shared/seasonalRank";

const barsCache = new Map<string, Promise<SRBar[]>>();
/** `metric` (docs/metric-expansion-plan.md §1.4): any stored metric; default price.
 *  Price keeps its `> 0` filter; other metrics keep every finite value (spreads and
 *  revisions can be ≤ 0 — the change mode decides what a "return" is downstream). */
export function seasonalBars(symbol: string, metric = "close"): Promise<SRBar[]> {
  const isPrice = metric === "close";
  const key = isPrice ? symbol.toUpperCase() : `${symbol.toUpperCase()}|${metric}`;
  let p = barsCache.get(key);
  if (!p) {
    p = getMetricSeries(symbol, metric).then((pts) => toSeasonalBars(pts, metric)).catch(() => []);
    barsCache.set(key, p);
  }
  return p;
}

const tableCache = new Map<string, Promise<{ bars: SRBar[]; table: ReturnTable } | null>>();
function ownTable(symbol: string, days: number) {
  const key = `${symbol.toUpperCase()}|${days}`;
  let p = tableCache.get(key);
  if (!p) {
    p = seasonalBars(symbol).then((bars) => (bars.length > 300 ? { bars, table: buildReturnTable(bars, days) } : null));
    tableCache.set(key, p);
  }
  return p;
}

/** Excess tables for one subindustry (shared by every member), keyed by subindustry + horizon. */
const peerCache = new Map<string, Promise<Map<string, { bars: SRBar[]; table: ReturnTable }>>>();
function peerTables(subindustry: string, members: string[], days: number) {
  // Members in the key: a reclassification changes a group's membership under the same name.
  const key = `${subindustry}|${days}|${[...members].sort().join(",")}`;
  let p = peerCache.get(key);
  if (!p) {
    p = (async () => {
      const bars = await Promise.all(members.map((m) => seasonalBars(m)));
      const keep = members.map((m, i) => ({ m, b: bars[i] })).filter((x) => x.b.length > 300);
      const ax = yearAxis(keep.map((x) => x.b));
      const tables = keep.map((x) => buildReturnTable(x.b, days, ax));
      const ex = excessTables(tables, tables.map(() => 0)).map(calendarOnly);
      return new Map(keep.map((x, i) => [x.m.toUpperCase(), { bars: x.b, table: ex[i] }]));
    })();
    peerCache.set(key, p);
  }
  return p;
}

const FIELD: Record<string, SRField> = { edge: "score", edgePeers: "score", avg: "mean", win: "win" };

const seriesCache = new Map<string, Promise<TimeValue[]>>();
onDataCleared(() => { for (const c of [barsCache, tableCache, peerCache, seriesCache]) c.clear(); });
export function seasonalMetricSeries(symbol: string, metric: string): Promise<TimeValue[]> {
  const parsed = parseSeasonalMetric(metric);
  if (!parsed) return Promise.resolve([]);
  const key = `${symbol.toUpperCase()}|${metric}`;
  let p = seriesCache.get(key);
  if (!p) {
    p = (async () => {
      let src: { bars: SRBar[]; table: ReturnTable } | null | undefined;
      if (parsed.kind === "edgePeers") {
        const metas = await getTickers();
        const me = metas.find((t) => t.ticker.toUpperCase() === symbol.toUpperCase());
        if (!me?.subindustry) return [];
        const members = metas.filter((t) => t.subindustry === me.subindustry).map((t) => t.ticker);
        if (members.length < 4) return [];
        src = (await peerTables(me.subindustry, members, parsed.h.days)).get(symbol.toUpperCase());
      } else {
        const own = await ownTable(symbol, parsed.h.days);
        src = own && parsed.kind === "edge" ? { bars: own.bars, table: calendarOnly(own.table) } : own;
      }
      if (!src) return [];
      const dates = src.bars.map((b) => b.date);
      const vals = forecastSeries(src.table, dates, { ...SR_DEFAULTS, horizonDays: parsed.h.days }, FIELD[parsed.kind]);
      const out: TimeValue[] = [];
      for (let i = 0; i < dates.length; i++) if (Number.isFinite(vals[i])) out.push({ time: dates[i], value: vals[i] });
      return out;
    })();
    seriesCache.set(key, p);
  }
  return p;
}
