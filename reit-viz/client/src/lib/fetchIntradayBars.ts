// Intraday bars for the Charts hourly frequency — GET /api/intraday/:ticker.
// Bars carry epoch-second times (lightweight-charts intraday time type) and their session day: the day of the
// daily bar each belongs to (docs/one-price-source-plan.md step 7 part 3b). A bar's day is `day`, never its UTC or
// New York date: an ASX bar at 23:00 UTC is the next day's.

export interface IntradayBar {
  time: number; // epoch seconds UTC
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** Session day, YYYY-MM-DD (from the server; absent only from an old server). */
  day?: string;
}

import { boundedSet } from "@/lib/boundedCache";
import { onDataCleared } from "@/lib/dataCaches";

const CACHE_TTL_MS = 15 * 60 * 1000;
const CACHE_CAP = 60; // TTL alone never deletes — bound stale entries too
const cache = new Map<string, { at: number; bars: IntradayBar[]; forming: IntradayBar | null }>();
const inflight = new Map<string, Promise<IntradayBar[]>>();
// The source switch moves the data stamp: bars from the other source go.
onDataCleared(() => { cache.clear(); });

/** The candle still forming when the name's bars were last fetched (the alert store answers it apart; null when
 *  there is none or the bars came from elsewhere). Never part of fetchIntradayBars' bars. */
export function intradayForming(ticker: string, interval = "60m", days?: number): IntradayBar | null {
  return cache.get(`${ticker.toUpperCase()}|${interval}|${days ?? ""}`)?.forming ?? null;
}

export async function fetchIntradayBars(
  ticker: string,
  interval = "60m",
  days?: number,
): Promise<IntradayBar[]> {
  const key = `${ticker.toUpperCase()}|${interval}|${days ?? ""}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.bars;
  const running = inflight.get(key);
  if (running) return running;

  const p = (async () => {
    try {
      const qs = new URLSearchParams({ interval });
      if (days) qs.set("days", String(days));
      const res = await fetch(`/api/intraday/${encodeURIComponent(ticker.toUpperCase())}?${qs}`);
      if (!res.ok) return [];
      const ct = res.headers.get("content-type") ?? "";
      if (!ct.includes("json")) return []; // SPA fallback (old server without the route)
      const data = await res.json();
      if (!Array.isArray(data?.timestamps)) return [];
      const bars: IntradayBar[] = [];
      for (let i = 0; i < data.timestamps.length; i++) {
        bars.push({
          time: data.timestamps[i],
          open: data.opens[i],
          high: data.highs[i],
          low: data.lows[i],
          close: data.closes[i],
          volume: data.volumes?.[i] ?? 0,
          ...(typeof data.days?.[i] === "string" ? { day: data.days[i] as string } : {}),
        });
      }
      const f = data.forming;
      const forming: IntradayBar | null = f && Number.isFinite(f.t) && f.c > 0
        ? { time: Math.round(f.t / 1000), open: f.o, high: f.h, low: f.l, close: f.c, volume: f.v ?? 0, ...(f.day ? { day: f.day } : {}) }
        : null;
      boundedSet(cache, key, { at: Date.now(), bars, forming }, CACHE_CAP);
      return bars;
    } catch {
      return [];
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}
