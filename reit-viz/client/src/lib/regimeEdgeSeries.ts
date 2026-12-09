// Regime edge derived metrics (docs/macro-regimes-plan.md R5), served by
// getMetricSeries through a dynamic import (this module reads closes back
// through dataService — same cycle rule as lib/seasonalRankSeries).
//
//   Regime edge 10Y / CPI / Fed / Curve / Credit
//     On each close: the name's annualised mean daily return in the regime state
//     known at that close, minus its annualised mean over all days so far — both
//     from returns before it (shared/macroRegimes regimeEdgeSeries). Positive =
//     this name has done better than its own average in the state we are in now.
//     Point-in-time, so it is safe for Ranking › Validate and walk-forwards.
import { getMetricSeries, type TimeValue } from "@/lib/dataService";
import { regimeMetricSpec, regimeTimeline, labelDates, regimeEdgeSeries, type KnownPoint, type RegimeSpec } from "@shared/macroRegimes";
import { onDataCleared } from "@/lib/dataCaches";

const knownCache = new Map<string, Promise<KnownPoint[]>>();
function knownFor(spec: RegimeSpec): Promise<KnownPoint[]> {
  const key = `${spec.driver}|${spec.transform}`;
  let p = knownCache.get(key);
  if (!p) {
    p = fetch(`/api/performance/regimes/known?spec=${encodeURIComponent(JSON.stringify(spec))}`)
      .then(async (r) => { const t = await r.text(); if (!r.ok || t.trimStart().startsWith("<")) return []; return (JSON.parse(t).known ?? []) as KnownPoint[]; })
      .catch(() => []);
    // A failed fetch must not stick for the whole session.
    p.then((k) => { if (!k.length) knownCache.delete(key); });
    knownCache.set(key, p);
  }
  return p;
}

const seriesCache = new Map<string, Promise<TimeValue[]>>();
onDataCleared(() => { seriesCache.clear(); knownCache.clear(); });
export function regimeMetricSeries(symbol: string, metric: string): Promise<TimeValue[]> {
  const spec = regimeMetricSpec(metric);
  if (!spec) return Promise.resolve([]);
  const key = `${symbol.toUpperCase()}|${metric}`;
  let p = seriesCache.get(key);
  if (!p) {
    p = (async () => {
      const [known, pts] = await Promise.all([knownFor(spec), getMetricSeries(symbol, "close").catch(() => [] as TimeValue[])]);
      if (!known.length || pts.length < 260) return [];
      const bars = pts.filter((q) => Number.isFinite(q.value) && q.value > 0).map((q) => ({ date: q.time.slice(0, 10), close: q.value })).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      const dates = bars.map((b) => b.date);
      const tl = regimeTimeline(known, spec, new Date().toISOString().slice(0, 10));
      const edge = regimeEdgeSeries(bars.map((b) => b.close), labelDates(dates, tl), tl.nStates);
      const out: TimeValue[] = [];
      for (let i = 0; i < dates.length; i++) if (Number.isFinite(edge[i])) out.push({ time: dates[i], value: edge[i] });
      return out;
    })();
    p.then((v) => { if (!v.length) seriesCache.delete(key); });
    seriesCache.set(key, p);
  }
  return p;
}
