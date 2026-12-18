// Client-derived EVENT series served through getMetricSeries (Pair Rank
// composite plan C5): metrics that don't exist as stored rows but can be built
// from the name's prints + its daily closes.
//
//   "Earnings drift (decayed)" — at each bar, the most recent earnings print's
//   reaction return (prior close → reaction close, %, the reaction-bar rule of
//   lib/earningsReaction) × exp(−bars since / 21). NaN before the first print.
//   Sits on the Yahoo-extended daily axis (same as the price series), so the
//   pair kernel aligns it by date like any other series.
//
// Loaded through lib/earningsReaction.loadPrintEvents with the FMP surprise
// basis (no consensus series needed — cheap), cached per ticker. Kept out of
// dataService to avoid an import cycle (earningsReaction imports dataService);
// getMetricSeries reaches it through a dynamic import.
import { EARNINGS_DRIFT_METRIC, decayedEventSeries } from "@/lib/pairRankStats";
import { loadPrintEvents } from "@/lib/earningsReaction";
import type { TimeValue } from "@/lib/dataService";
import { onDataCleared } from "@/lib/dataCaches";

export const EVENT_SERIES_METRICS: readonly string[] = [EARNINGS_DRIFT_METRIC];
export const EARNINGS_DRIFT_TAU = 21;

export function isEventSeriesMetric(metric: string): boolean {
  return EVENT_SERIES_METRICS.includes(metric);
}

const cache = new Map<string, Promise<TimeValue[]>>();
onDataCleared(() => cache.clear());

export function eventSeries(symbol: string, metric: string): Promise<TimeValue[]> {
  const key = `${symbol.toUpperCase()}|${metric}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      if (metric !== EARNINGS_DRIFT_METRIC) return [];
      const loaded = await loadPrintEvents(symbol, { horizons: [1], surprise: { basis: "fmp", metric: "FFO", bars: 1 } }).catch(() => null);
      if (!loaded || !loaded.events.length) return [];
      const series = decayedEventSeries(loaded.dates.length, loaded.events.map((e) => ({ idx: e.reactionIdx, value: e.reactionRet })), EARNINGS_DRIFT_TAU);
      const out: TimeValue[] = [];
      for (let t = 0; t < series.length; t++) if (Number.isFinite(series[t])) out.push({ time: loaded.dates[t], value: series[t] });
      return out;
    })();
    cache.set(key, p);
  }
  return p;
}
