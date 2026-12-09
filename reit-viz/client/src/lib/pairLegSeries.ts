// Leg-level loading for pair sets: each LEG is fetched once and ratios are joined
// in memory, so a 32-leg set costs 32 requests rather than two per pair.
import { getMetricSeries } from "@/lib/dataService";
import { boundedSet } from "@/lib/boundedCache";
import { onDataCleared } from "@/lib/dataCaches";

export interface LegPoint { time: string; value: number }

const LEG_CACHE_CAP = 64;
// Promises, so concurrent pairs sharing a leg share one request.
const legCache = new Map<string, Promise<LegPoint[]>>();
onDataCleared(() => legCache.clear());

/** `metric` (docs/metric-expansion-plan.md §1.4): default price. A non-price metric
 *  never falls back to the Yahoo price proxy — a name without it returns []. */
async function fetchLeg(sym: string, metric = "close"): Promise<LegPoint[]> {
  try {
    const s = await getMetricSeries(sym, metric, { slim: true });
    if (s.length) return s;
  } catch { /* fall through to the price proxy */ }
  if (metric !== "close") return [];
  try {
    const resp = await fetch(`/api/yahoo-prices/${encodeURIComponent(sym)}`);
    if (!resp.ok) return [];
    const j = await resp.json();
    const closes: number[] = (j.adjCloses?.length ? j.adjCloses : j.closes) ?? [];
    return (j.dates ?? []).map((d: string, i: number) => ({ time: d, value: closes[i] })).filter((p: LegPoint) => Number.isFinite(p.value));
  } catch {
    return [];
  }
}

/** Workbook closes, falling back to the Yahoo / FMP proxy for external symbols. */
export function loadLegCloses(sym: string, metric = "close"): Promise<LegPoint[]> {
  const key = metric === "close" ? sym : `${sym}|${metric}`;
  let p = legCache.get(key);
  if (!p) {
    p = fetchLeg(sym, metric).then((s) => {
      if (!s.length) legCache.delete(key); // a failed fetch must not stick
      return s;
    });
    boundedSet(legCache, key, p, LEG_CACHE_CAP);
  }
  return p;
}

/** A ÷ B on the dates both legs share (positive prices only). */
export function ratioBars(a: readonly LegPoint[], b: readonly LegPoint[]): Array<{ date: string; close: number }> {
  const byDate = new Map(b.map((p) => [p.time, p.value]));
  const bars: Array<{ date: string; close: number }> = [];
  for (const p of a) {
    const v = byDate.get(p.time);
    if (v != null && v > 0 && p.value > 0) bars.push({ date: p.time, close: p.value / v });
  }
  return bars;
}

/** Runs `fn` over `items` with at most `width` in flight. */
export async function mapPool<T>(items: readonly T[], width: number, fn: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, worker));
}
