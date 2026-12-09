// Slim series loader for wall tiles (docs/chart-wall-plan.md §3, §10.2).
//
// `getMetricSeries` → `getTickerRaw` parses the FULL ~3.7 MB ticker record
// (≈18 MB heap per tile). The server's per-metric route returns just the one
// series (~150 KB) and makes a ChartPane tile ~2.5 MB. Metrics the server does
// not know — client-side computed FY1 ratios and "(Default)" pseudo-metrics —
// fall back to the full path for that tile only.
import { API_BASE } from "@/lib/queryClient";
import { getMetricSeries, isComputedRatioMetric, metricMultiplier, type TimeValue } from "@/lib/dataService";
import { isDefaultMetricName } from "@/lib/defaultEarningsMetric";
import { boundedSet } from "@/lib/boundedCache";
import { ratioSeries } from "@/lib/pairValuation";
import { splitPairKey } from "@/lib/wallPairs";
import { onDataCleared } from "@/lib/dataCaches";

const cache = new Map<string, Promise<TimeValue[]>>();
const CACHE_CAP = 400; // 8 windows × 8 tiles × a few metrics, per realm

export function needsFullLoader(metric: string): boolean {
  return isDefaultMetricName(metric) || isComputedRatioMetric(metric);
}

async function fetchSlim(ticker: string, metric: string): Promise<TimeValue[] | null> {
  try {
    const res = await fetch(`${API_BASE}/api/ticker/${encodeURIComponent(ticker)}/metric/${encodeURIComponent(metric)}`);
    if (!res.ok) return null;
    if (!(res.headers.get("content-type") || "").includes("application/json")) return null;
    const body = await res.json();
    if (!Array.isArray(body)) return null;
    // The route serves RAW stored values; scale to display units so both paths
    // match getMetricSeries (decimal percents ×100) — one unit system for tiles.
    const mult = metricMultiplier(metric);
    return mult === 1 ? (body as TimeValue[]) : (body as TimeValue[]).map((p) => ({ time: p.time, value: p.value * mult }));
  } catch {
    return null;
  }
}

/** One (ticker, metric) series, slim first, full loader as fallback. Sorted,
 *  finite values only. With `pair` (a pairs wall: its legs), a pair key
 *  "A/B" loads both legs and returns the date-aligned ratio A ÷ B. */
export function loadWallSeries(ticker: string, metric: string, pair?: { legs: ReadonlySet<string> }): Promise<TimeValue[]> {
  if (pair) {
    const ab = splitPairKey(ticker.toUpperCase(), pair.legs);
    if (ab) {
      const key = `${ab[0]}÷${ab[1]}|${metric}`;
      const hit = cache.get(key);
      if (hit) return hit;
      const p = Promise.all([loadWallSeries(ab[0], metric), loadWallSeries(ab[1], metric)]).then(([a, b]) => ratioSeries(a, b));
      boundedSet(cache, key, p, CACHE_CAP);
      p.catch(() => cache.delete(key));
      return p;
    }
  }
  const key = `${ticker.toUpperCase()}|${metric}`;
  const hit = cache.get(key);
  if (hit) return hit;
  // probe hook: who misses the cache, and when (last 200)
  try {
    const log: any[] = ((window as any).__wallSeriesMisses ??= []);
    log.push({ key, at: Math.round(performance.now()), size: cache.size });
    if (log.length > 200) log.splice(0, log.length - 200);
  } catch {}
  const p = (async () => {
    let pts: TimeValue[] | null = null;
    if (!needsFullLoader(metric)) pts = await fetchSlim(ticker, metric);
    if (!pts) pts = await getMetricSeries(ticker, metric);
    return pts.filter((x) => x && x.value != null && Number.isFinite(x.value));
  })();
  boundedSet(cache, key, p, CACHE_CAP);
  p.catch(() => cache.delete(key));
  return p;
}

export function clearWallSeriesCache(): void {
  cache.clear();
}

// ── latest value of one metric for every workbook ticker (wall sort) ──
const latestCache = new Map<string, { at: number; p: Promise<Map<string, number | null>> }>();
onDataCleared(() => { cache.clear(); latestCache.clear(); });
const LATEST_TTL_MS = 5 * 60 * 1000;

export function fetchLatestValues(metric: string): Promise<Map<string, number | null>> {
  const hit = latestCache.get(metric);
  if (hit && Date.now() - hit.at < LATEST_TTL_MS) return hit.p;
  const p = (async () => {
    const out = new Map<string, number | null>();
    try {
      const res = await fetch(`${API_BASE}/api/metric/${encodeURIComponent(metric)}/latest`);
      if (res.ok && (res.headers.get("content-type") || "").includes("application/json")) {
        const rows = (await res.json()) as { ticker: string; value: number | null }[];
        if (Array.isArray(rows)) rows.forEach((r) => out.set(String(r.ticker).toUpperCase(), r.value));
      }
    } catch { /* leave empty → sort falls back to source order */ }
    return out;
  })();
  latestCache.set(metric, { at: Date.now(), p });
  return p;
}
