// Client-derived DIVIDEND SPREAD series served through getMetricSeries
// (docs/dividend-spread-embed-plan.md — the retired /spread page as a metric):
//
//   "Dividend Yield − 10Y Treasury" = Dividend Yield (%) − DGS10 (%)
//   "Dividend Yield − 2Y Treasury"  = Dividend Yield (%) − DGS2 (%)
//
// The rate comes from the macro pipeline (lib/macroStatic.fetchStaticSeries:
// /data/macro/<id>.json, FRED-backed) and is forward-filled onto the name's
// dates — the last rate known on or before each date, never looked ahead.
// Values are in percentage POINTS (dataService registers them percent-stored
// so the "yield" ×100 display rule leaves them alone). Kept out of dataService
// to avoid an import cycle; getMetricSeries reaches it by dynamic import.
import { fetchStaticSeries } from "@/lib/macroStatic";
import { getMetricSeries, type TimeValue } from "@/lib/dataService";
import { spreadSeries } from "@/lib/divSpreadMath";
import { onDataCleared } from "@/lib/dataCaches";

export { spreadSeries };

export interface DivSpreadDef { metric: string; tenorId: string; tenorLabel: string }

export const DIV_SPREAD_METRICS: readonly DivSpreadDef[] = [
  { metric: "Dividend Yield − 10Y Treasury", tenorId: "DGS10", tenorLabel: "10Y" },
  { metric: "Dividend Yield − 2Y Treasury", tenorId: "DGS2", tenorLabel: "2Y" },
];
export const DIV_SPREAD_SOURCE = "Dividend Yield";

export function divSpreadDef(metric: string): DivSpreadDef | null {
  return DIV_SPREAD_METRICS.find((d) => d.metric === metric) ?? null;
}
export function isDivSpreadMetric(metric: string): boolean {
  return divSpreadDef(metric) !== null;
}

const rateCache = new Map<string, Promise<TimeValue[]>>();
function rateSeries(tenorId: string): Promise<TimeValue[]> {
  let p = rateCache.get(tenorId);
  if (!p) {
    p = fetchStaticSeries(tenorId).then((rows) => rows.map((x) => ({ time: String(x.time), value: Number(x.value) })));
    p.catch(() => rateCache.delete(tenorId));
    rateCache.set(tenorId, p);
  }
  return p;
}

const cache = new Map<string, Promise<TimeValue[]>>();
onDataCleared(() => { cache.clear(); rateCache.clear(); });

export function divSpreadSeries(symbol: string, metric: string): Promise<TimeValue[]> {
  const def = divSpreadDef(metric);
  if (!def) return Promise.resolve([]);
  const key = `${symbol.toUpperCase()}|${metric}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      const [dy, rate] = await Promise.all([
        getMetricSeries(symbol, DIV_SPREAD_SOURCE, { slim: true }).catch(() => [] as TimeValue[]),
        rateSeries(def.tenorId).catch(() => [] as TimeValue[]),
      ]);
      if (!dy.length || !rate.length) return [];
      return spreadSeries(dy, rate);
    })();
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}
