// Ex-dividend history for one symbol from FMP (/stable/dividends — `date` is
// the ex-date; declared future dividends are included). The client checks the
// workbook's "Ex dividend dates" list against it (client/src/lib/
// reportedExDividends.ts): the workbook list goes stale between refreshes and
// a 2026-11 upload carried spilled market data in it.
//
// One FMP call per symbol per HISTORY_TTL_MS, cached under the shared data
// dir as `dividend-history/<SYM>.json`, stale-served when FMP fails (and not
// retried for an hour). FMP_API_KEY only exists on prod; without it the route
// answers the cache (or {rows: []}) with noKey.
import fs from "fs";
import path from "path";
import { sharedDataDir } from "./dataMode";
import { fmpSymbolFor } from "./earningsHistory";

export interface DividendHistoryRow {
  /** Ex-dividend date (YYYY-MM-DD). */
  date: string;
  dividend: number | null;
  /** FMP's label: "Quarterly" | "Monthly" | "Special" | "Irregular" | … */
  frequency: string | null;
}

export interface DividendHistoryResponse {
  symbol: string;
  fmpSymbol: string;
  rows: DividendHistoryRow[];
  fetchedAt: number | null;
  noKey?: boolean;
  stale?: boolean;
}

const HISTORY_TTL_MS = 24 * 3600 * 1000;
let fetchFailedAt = 0;

const histDir = () => path.join(sharedDataDir(), "dividend-history");
const num = (v: any) => (typeof v === "number" && Number.isFinite(v) ? v : null);

function readCache<T>(file: string): T | null {
  try { return JSON.parse(fs.readFileSync(file, "utf-8")) as T; } catch { return null; }
}

async function fetchSymbolRows(fmpSymbol: string, key: string): Promise<DividendHistoryRow[] | null> {
  const url = `https://financialmodelingprep.com/stable/dividends?symbol=${encodeURIComponent(fmpSymbol)}&limit=1000&apikey=${key}`;
  const resp = await fetch(url);
  // FMP down / throttled → null (stale-serve + back off); any other 4xx is
  // about THIS symbol (unknown / not covered) → no dividends, cached as such.
  if (resp.status === 429 || resp.status >= 500) return null;
  if (!resp.ok) return [];
  const raw = await resp.json();
  if (!Array.isArray(raw)) return null;
  const byDate = new Map<string, DividendHistoryRow>();
  for (const r of raw) {
    const date = typeof r?.date === "string" ? r.date.slice(0, 10) : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || byDate.has(date)) continue;
    byDate.set(date, { date, dividend: num(r.dividend), frequency: typeof r?.frequency === "string" ? r.frequency : null });
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export async function loadDividendHistory(internal: string): Promise<DividendHistoryResponse> {
  const symbol = internal.toUpperCase();
  const fmpSymbol = fmpSymbolFor(symbol);
  const key = process.env.FMP_API_KEY?.trim() ?? "";
  const file = path.join(histDir(), `${symbol.replace(/[^A-Z0-9.\-]/g, "_")}.json`);
  const cached = readCache<{ fetchedAt: number; rows: DividendHistoryRow[] }>(file);
  if (!key) return { symbol, fmpSymbol, rows: cached?.rows ?? [], fetchedAt: cached?.fetchedAt ?? null, noKey: true };
  if (cached && Date.now() - cached.fetchedAt < HISTORY_TTL_MS) return { symbol, fmpSymbol, rows: cached.rows, fetchedAt: cached.fetchedAt };

  const fresh = Date.now() - fetchFailedAt < 3600 * 1000 ? null : await fetchSymbolRows(fmpSymbol, key).catch(() => null);
  if (!fresh) {
    fetchFailedAt = fetchFailedAt || Date.now();
    return { symbol, fmpSymbol, rows: cached?.rows ?? [], fetchedAt: cached?.fetchedAt ?? null, stale: true };
  }
  fetchFailedAt = 0;
  const fetchedAt = Date.now();
  try {
    if (!fs.existsSync(histDir())) fs.mkdirSync(histDir(), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ fetchedAt, rows: fresh }));
  } catch { /* read-only fs: serve anyway */ }
  return { symbol, fmpSymbol, rows: fresh, fetchedAt };
}
