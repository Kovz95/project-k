// The upcoming-earnings lookup behind lib/earningsNow's chips and Universe › Global's next-earnings columns: the
// forward calendar (/api/earnings-calendar, FMP's, server-cached 12h) and each name's earliest upcoming report. Moved
// out of lib/earningsNow.tsx on 2026-12-26 as it stood (no React here), so the MCP connector's page run
// (global_universe) reads the dates the page shows.
import { API_BASE } from "@/lib/queryClient";

export interface EarningsStatus {
  date: string;
  days: number;
  time: string; // "bmo" | "amc" | ""
  epsEstimated: number | null;
  /** FMP flag: true = company-confirmed, false = FMP projection, null = unknown (older cache). */
  confirmed: boolean | null;
}

export interface CalRow { symbol: string; date: string; time: string; epsEstimated: number | null; confirmed?: boolean | null; tickers?: string[] }

let cache: CalRow[] | null = null;
let inflight: Promise<CalRow[]> | null = null;

/** The calendar once loaded this session, else null. */
export const cachedCalendar = (): CalRow[] | null => cache;

export async function loadCalendar(): Promise<CalRow[]> {
  if (cache) return cache;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetch(`${API_BASE}/api/earnings-calendar`);
      if (!res.ok || !(res.headers.get("content-type") || "").includes("application/json")) return [];
      const rows = await res.json();
      cache = Array.isArray(rows) ? rows : [];
      return cache;
    } catch {
      return [];
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Each name's earliest upcoming report, by the internal tickers the server matched each FMP symbol to and the symbol. */
export function earningsIndex(rows: CalRow[]): Map<string, EarningsStatus> {
  // Index by the exact internal tickers the server matched each FMP symbol
  // to ("BKG.L" → "BKG-GB"), plus the raw symbol. Keep the EARLIEST upcoming date.
  const m = new Map<string, EarningsStatus>();
  const today = new Date().toISOString().slice(0, 10);
  const todayMs = new Date(today + "T00:00:00Z").getTime();
  const put = (key: string, st: EarningsStatus) => {
    const k = key.toUpperCase();
    const prev = m.get(k);
    if (!prev || st.date < prev.date) m.set(k, st);
  };
  for (const r of rows) {
    if (r.date < today) continue;
    const days = Math.round((new Date(r.date + "T00:00:00Z").getTime() - todayMs) / 86400000);
    const st: EarningsStatus = { date: r.date, days, time: r.time, epsEstimated: r.epsEstimated, confirmed: typeof r.confirmed === "boolean" ? r.confirmed : null };
    put(r.symbol, st);
    for (const t of r.tickers ?? []) if (t.toUpperCase() !== r.symbol.toUpperCase()) put(t, st);
  }
  return m;
}

/** One name's earliest upcoming report in the index, by any of its spellings' upper case. */
export const statusIn = (map: Map<string, EarningsStatus>, ticker: string): EarningsStatus | null => map.get(ticker.toUpperCase()) ?? null;
