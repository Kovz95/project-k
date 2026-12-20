// A name's daily bars as Charts draws them (docs/one-price-source-plan.md step 8 part 4): GET /api/chart-bars/:ticker,
// every bar the copy of the alert price store holds, from its first (2003 at the earliest), on the name's own trading
// days. That is what an alert reads, so an indicator Charts draws on them has the alert's value on the last bar (an OBV
// or a VIDYA remembers where it started; a foreign listing's sessions the workbook's date axis lacks are bars too).
// Research keeps the workbook's axis from 2009-12-31 (choice A1): it reads getOhlcData, never this.
// null: a workbook name held on the workbook's prices, a basket or pair (built from their legs), or no prices; the
// caller then draws getOhlcData's bars, as before.
import type { OhlcPoint } from "@/lib/dataService";
import { boundedSet } from "@/lib/boundedCache";
import { onDataCleared } from "@/lib/dataCaches";

const CAP = 60;
const cache = new Map<string, Promise<OhlcPoint[] | null>>();
onDataCleared(() => cache.clear());

/** The hub's columns as OHLC points: a bar with no close is left out, a missing open, high or low is the close. */
export function chartBarsOf(d: { dates?: unknown; opens?: unknown; highs?: unknown; lows?: unknown; closes?: unknown; volumes?: unknown }): OhlcPoint[] {
  const dates = Array.isArray(d.dates) ? (d.dates as string[]) : [];
  const col = (a: unknown) => (Array.isArray(a) && a.length === dates.length ? (a as number[]) : null);
  const o = col(d.opens), h = col(d.highs), l = col(d.lows), c = col(d.closes), v = col(d.volumes);
  if (!c) return [];
  const out: OhlcPoint[] = [];
  for (let i = 0; i < dates.length; i++) {
    const close = c[i];
    if (typeof dates[i] !== "string" || !Number.isFinite(close)) continue;
    const at = (a: number[] | null) => (a && Number.isFinite(a[i]) ? a[i] : close);
    out.push({ time: dates[i], open: at(o), high: at(h), low: at(l), close, ...(v && Number.isFinite(v[i]) ? { volume: v[i] } : {}) });
  }
  return out;
}

/** The name's own bars over its whole history, or null (see above). Promise-cached; cleared when the data moves. */
export function fetchChartBars(ticker: string): Promise<OhlcPoint[] | null> {
  const key = ticker.trim().toUpperCase();
  if (!key || key.startsWith("BASKET:") || key.includes("/")) return Promise.resolve(null);
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      try {
        const r = await fetch(`/api/chart-bars/${encodeURIComponent(key)}`);
        // 404: held on the workbook's prices, or FMP has no prices (remembered). Anything else, 503 "no prices yet"
        // (the store still getting them) included: drawn the old way now, asked again next time.
        if (!r.ok && r.status !== 404) cache.delete(key);
        if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return null;
        const bars = chartBarsOf(await r.json());
        return bars.length ? bars : null;
      } catch {
        cache.delete(key);
        return null;
      }
    })();
    boundedSet(cache, key, p, CAP);
  }
  return p;
}

/** The days of a name's own bars that the date axis lacks, merged into it: the daily view's axis when the active name
 *  has any (its years before the axis starts, a foreign session on a day the axis skips). Null when it adds none: the
 *  plain daily view, on the axis alone. */
export function ownDailyAxis(axis: readonly string[], own: readonly { time: string }[] | undefined): string[] | null {
  if (!own?.length || !axis.length) return null;
  const on = new Set(axis);
  const extra = own.map((b) => b.time).filter((t) => typeof t === "string" && !on.has(t));
  if (!extra.length) return null;
  return [...new Set([...axis, ...extra])].sort();
}
