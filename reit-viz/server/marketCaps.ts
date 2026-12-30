// Daily market-cap history per ticker from FMP (stable
// historical-market-capitalization), for cap-weighted baskets. The workbook
// carries no market cap or share count, so this is the only real cap source.
//
// Cache: data/market-caps/<TICKER>.json = { symbol, fetchedAt, rows: [[date, cap], …] }
// ascending by date (~4.3k rows / ~100 KB per name since 2009). First use
// downloads the full history in one call (limit 5000); after that only a short
// tail is re-fetched, at most every 12 h. FMP failures NEVER overwrite or
// shrink a good cache — the cached rows keep serving and the ticker backs off
// for an hour (same rule as the earnings calendar / intraday callers).
import fs from "fs";
import path from "path";
import { modeDataDir, onDataModeChanged } from "./dataMode";

const CACHE_DIR = path.join(process.cwd(), "data", "market-caps");
const FMP_URL = "https://financialmodelingprep.com/stable/historical-market-capitalization";
const FULL_FROM = "2000-01-01";
const REFRESH_MS = 12 * 3600_000;
const BACKOFF_MS = 3600_000;
const TAIL_DAYS = 14;
const CONCURRENCY = 4;

export interface CapFile {
  symbol: string;
  fetchedAt: string;
  rows: [string, number][];
}

const memo = new Map<string, CapFile>();
const failedAt = new Map<string, number>();
const inflight = new Map<string, Promise<CapFile | null>>();
export const capStats = { fullFetches: 0, tailFetches: 0, failures: 0, lastError: "" as string, lastFetchAt: "" as string };

function fmpKey(): string {
  return process.env.FMP_API_KEY?.trim() ?? "";
}

/** Workbook ticker → FMP symbol (share-class separators are dashes on FMP). */
export function fmpCapSymbol(ticker: string): string {
  return ticker.toUpperCase().replace(/[/.]/g, "-");
}

function fileOf(ticker: string): string {
  return path.join(CACHE_DIR, `${ticker.toUpperCase().replace(/[^A-Z0-9_-]/g, "_")}.json`);
}

function readCache(ticker: string): CapFile | null {
  const k = ticker.toUpperCase();
  const hit = memo.get(k);
  if (hit) return hit;
  try {
    const f = JSON.parse(fs.readFileSync(fileOf(k), "utf8")) as CapFile;
    if (f && Array.isArray(f.rows)) { memo.set(k, f); return f; }
  } catch { /* no cache yet */ }
  return null;
}

function writeCache(ticker: string, f: CapFile): void {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const p = fileOf(ticker);
  fs.writeFileSync(p + ".tmp", JSON.stringify(f));
  fs.renameSync(p + ".tmp", p);
  memo.set(ticker.toUpperCase(), f);
}

function isoDaysAgo(fromIso: string, days: number): string {
  const d = new Date(fromIso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

async function fetchRange(symbol: string, from: string, to: string): Promise<[string, number][]> {
  const url = `${FMP_URL}?symbol=${encodeURIComponent(symbol)}&from=${from}&to=${to}&limit=5000&apikey=${fmpKey()}`;
  const resp = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  if (!resp.ok) throw new Error(`FMP market cap ${resp.status} for ${symbol}`);
  const j = await resp.json();
  if (!Array.isArray(j)) throw new Error(`FMP market cap: unexpected payload for ${symbol}`);
  return j
    .filter((r: any) => typeof r?.date === "string" && Number.isFinite(r?.marketCap) && r.marketCap > 0)
    .map((r: any) => [r.date.slice(0, 10), Number(r.marketCap)] as [string, number])
    .sort((a, b) => a[0].localeCompare(b[0]));
}

/** Cached rows only — never calls FMP (the FINRA short-interest projection
 *  reads shares outstanding from these without adding FMP traffic). */
export function cachedCapRows(ticker: string): [string, number][] | null {
  return readCache(ticker)?.rows ?? null;
}

/** Cached rows for a ticker, refreshing from FMP when stale (never throws). `fmpSymbol`: FMP's spelling when it isn't
 *  the workbook rule's (a name off the workbook, by the copy of the store's symbol); a cache kept under another
 *  spelling is fetched again whole. */
async function ensureTicker(ticker: string, fmpSymbol?: string): Promise<CapFile | null> {
  const k = ticker.toUpperCase();
  const symbol = fmpSymbol ?? fmpCapSymbol(k);
  const kept = readCache(k);
  const cached = kept && kept.symbol && kept.symbol !== symbol ? null : kept;
  const fresh = cached && Date.now() - Date.parse(cached.fetchedAt) < REFRESH_MS;
  if (fresh || !fmpKey()) return cached;
  if (Date.now() - (failedAt.get(k) ?? 0) < BACKOFF_MS) return cached;
  const running = inflight.get(k);
  if (running) return running;
  const p = (async () => {
    const today = new Date().toISOString().slice(0, 10);
    try {
      const lastDate = cached?.rows.length ? cached.rows[cached.rows.length - 1][0] : null;
      const from = lastDate ? isoDaysAgo(lastDate, TAIL_DAYS) : FULL_FROM;
      const rows = await fetchRange(symbol, from, today);
      capStats.lastFetchAt = new Date().toISOString();
      if (lastDate) capStats.tailFetches++; else capStats.fullFetches++;
      if (!rows.length && !cached) {
        // FMP has no caps for this symbol — remember the miss so we don't re-ask
        // every request; it re-probes after REFRESH_MS like any other entry.
        const empty: CapFile = { symbol, fetchedAt: new Date().toISOString(), rows: [] };
        writeCache(k, empty);
        return empty;
      }
      const merged = new Map<string, number>(cached?.rows ?? []);
      for (const [d, v] of rows) merged.set(d, v);
      const out: CapFile = {
        symbol,
        fetchedAt: new Date().toISOString(),
        rows: [...merged.entries()].sort((a, b) => a[0].localeCompare(b[0])),
      };
      writeCache(k, out);
      return out;
    } catch (e: any) {
      failedAt.set(k, Date.now());
      capStats.failures++;
      capStats.lastError = String(e?.message ?? e).replace(/apikey=[^&\s]+/gi, "apikey=***");
      return cached; // keep serving the old rows
    } finally {
      inflight.delete(k);
    }
  })();
  inflight.set(k, p);
  return p;
}

/** Market caps by date for each ticker (refreshes stale caches, bounded concurrency). `symbolOf` gives FMP's
 *  spelling of a ticker when the workbook rule (`fmpCapSymbol`) isn't it. */
export async function getMarketCaps(tickers: string[], symbolOf?: (ticker: string) => string | undefined): Promise<Map<string, Map<string, number>>> {
  const out = new Map<string, Map<string, number>>();
  const queue = [...new Set(tickers.map((t) => t.toUpperCase()))];
  const worker = async () => {
    for (let t = queue.shift(); t; t = queue.shift()) {
      const f = await ensureTicker(t, symbolOf?.(t));
      if (f?.rows.length) out.set(t, new Map(f.rows));
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return out;
}

/** Keep the universe's caps warm (production-gated; MARKET_CAPS_WARM=1 to opt
 *  in elsewhere): once shortly after boot, then every 12 h. After the first
 *  full download each pass is one small tail call per name. */
export function scheduleMarketCapWarm(): void {
  if (process.env.NODE_ENV !== "production" && process.env.MARKET_CAPS_WARM !== "1") return;
  if (!fmpKey()) return;
  const run = async () => {
    try {
      const file = path.join(modeDataDir(), "tickers.json");
      if (!fs.existsSync(file)) return; // a data mode with no upload yet: nothing to warm
      const tickers = (JSON.parse(fs.readFileSync(file, "utf8")) as any[]).map((t) => String(t.ticker));
      await getMarketCaps(tickers);
    } catch (e: any) {
      capStats.lastError = `warm: ${String(e?.message ?? e)}`;
    }
  };
  setTimeout(run, 4 * 60_000).unref?.();
  setInterval(run, REFRESH_MS).unref?.();
  // A data-mode switch brings the other dataset's names: warm their caps too.
  onDataModeChanged(() => { setTimeout(run, 60_000).unref?.(); });
}

/** Cache coverage for /api/market-caps/status. */
export function marketCapStatus(tickers: string[]) {
  const per = tickers.map((t) => {
    const f = readCache(t);
    return {
      ticker: t,
      rows: f?.rows.length ?? 0,
      first: f?.rows[0]?.[0] ?? null,
      last: f?.rows[f.rows.length - 1]?.[0] ?? null,
      fetchedAt: f?.fetchedAt ?? null,
    };
  });
  return { hasKey: !!fmpKey(), cached: per.filter((p) => p.rows > 0).length, total: tickers.length, stats: capStats, tickers: per };
}
