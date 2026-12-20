// Hourly price history for /api/intraday (docs/one-price-source-plan.md step 7 part 3).
//
// With the hourly switch on (server/bars/switch.ts), a name the alert price database keeps is answered from it
// (PriceService.GetHourlyBars, through setStoreHourlySource): its closed candles, each with its session day, and
// the hour in progress apart. Every other name, and every name while the switch is off or the alert stack doesn't
// answer, is answered from Yahoo (v8 chart, 60m, about two years) until step 8. With Yahoo off (step 8 part 3,
// server/yahooGate.ts) the store's answer is the only one: a name it doesn't keep is asked for (server/bars/keep.ts),
// and one FMP has no hours for has none.
//
// Yahoo's answers are kept in a merging store (data/intraday-store): bars ever fetched are kept, and a refresh
// pulls Yahoo's window again at most every REFRESH_TTL_MS. If a refresh fails, the stale store is served.
//
// Until part 3d (2026-12-20) this file also fetched FMP's hourly bars itself, five years per name, and stored
// them here read as New York time for every exchange (non-US bars at the wrong moment). retireOldHourlyStore
// deletes those files once the switch is on; the deploy's data backups from before hold them.

import fs from "fs";
import path from "path";
import { toYahooSymbol } from "./yahooPrices";
import { noteYahoo } from "./yahooLedger";
import { yahooIsOff } from "./yahooGate";

const CHART_BASE = "https://query1.finance.yahoo.com/v8/finance/chart";
const STORE_DIR = path.join(process.cwd(), "data", "intraday-store");
// The pre-store TTL cache (before 2026-07-24); nothing reads it since part 3d, and the retirement deletes it.
const LEGACY_CACHE_DIR = path.join(process.cwd(), "data", "yahoo-intraday-cache");
const REFRESH_TTL_MS = 20 * 60 * 1000; // don't ask Yahoo more often than this per name

/** The bar sizes /api/intraday answers: hourly only (30m and 15m had no caller and went in part 3d). */
export const INTRADAY_INTERVALS: Record<string, { yahooInterval: string; maxDays: number }> = {
  "60m": { yahooInterval: "60m", maxDays: 729 },
};

const MAX_REQUEST_DAYS = 3650;

export interface IntradayPriceData {
  ticker: string;
  interval: string;
  /** Epoch seconds (UTC) for each bar's session slot start. */
  timestamps: number[];
  opens: number[];
  highs: number[];
  lows: number[];
  closes: number[];
  volumes: number[];
  fetchedAt: string;
  /** Each bar's session day, YYYY-MM-DD: the day of the daily bar it belongs to. */
  days?: string[];
  /** Who answered: the alert store, or Yahoo. */
  source?: "store" | "yahoo";
}

interface IntradayStore extends IntradayPriceData {
  provider: "yahoo";
  /** Yahoo's exchangeTimezoneName for the symbol: its bars' session days are dates there. */
  tz?: string;
}

interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

// ── Store I/O ───────────────────────────────────────────────────────────────

function storeFile(ticker: string, interval: string): string {
  return path.join(STORE_DIR, `${ticker.toUpperCase()}-${interval}.json`);
}

/** A name's Yahoo bars as kept; a file of the retired FMP half is not read. */
function readStore(ticker: string, interval: string): IntradayStore | null {
  try {
    const s = JSON.parse(fs.readFileSync(storeFile(ticker, interval), "utf-8")) as IntradayStore;
    return s?.provider === "yahoo" && Array.isArray(s.timestamps) ? s : null;
  } catch {
    return null;
  }
}

function writeStore(store: IntradayStore): void {
  try {
    fs.mkdirSync(STORE_DIR, { recursive: true });
    fs.writeFileSync(storeFile(store.ticker, store.interval), JSON.stringify(store));
  } catch {
    /* best-effort */
  }
}

function toBars(d: IntradayPriceData): Bar[] {
  const out: Bar[] = new Array(d.timestamps.length);
  for (let i = 0; i < d.timestamps.length; i++) {
    out[i] = { t: d.timestamps[i], o: d.opens[i], h: d.highs[i], l: d.lows[i], c: d.closes[i], v: d.volumes[i] ?? 0 };
  }
  return out;
}

function fromBars(ticker: string, interval: string, bars: Bar[]): IntradayPriceData {
  bars.sort((a, b) => a.t - b.t);
  return {
    ticker,
    interval,
    timestamps: bars.map((b) => b.t),
    opens: bars.map((b) => b.o),
    highs: bars.map((b) => b.h),
    lows: bars.map((b) => b.l),
    closes: bars.map((b) => b.c),
    volumes: bars.map((b) => b.v),
    fetchedAt: new Date().toISOString(),
  };
}

/** Merge new bars over old by timestamp (new wins — revised bars heal). */
function mergeBars(oldBars: Bar[], newBars: Bar[]): Bar[] {
  const m = new Map<number, Bar>();
  for (const b of oldBars) m.set(b.t, b);
  for (const b of newBars) m.set(b.t, b);
  return [...m.values()];
}

// ── Yahoo provider ──────────────────────────────────────────────────────────

async function yahooFetch(sym: string, yahooInterval: string, maxDays: number): Promise<{ bars: Bar[]; tz?: string }> {
  const period2 = Math.floor(Date.now() / 1000);
  const period1 = period2 - maxDays * 86400;
  const url =
    `${CHART_BASE}/${encodeURIComponent(toYahooSymbol(sym))}` +
    `?period1=${period1}&period2=${period2}` +
    `&interval=${yahooInterval}&includePrePost=false`;
  const resp = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
      Accept: "application/json",
    },
  });
  if (!resp.ok) throw new Error(`Yahoo intraday request failed (${resp.status}) for ${sym}`);
  const body: any = await resp.json();
  const result = body?.chart?.result?.[0];
  if (!result) {
    const desc = body?.chart?.error?.description;
    throw new Error(desc ? `Yahoo: ${desc}` : `No intraday data for ${sym}`);
  }
  const ts: number[] = result.timestamp ?? [];
  const tz = typeof result.meta?.exchangeTimezoneName === "string" ? result.meta.exchangeTimezoneName : undefined;
  const quote = result.indicators?.quote?.[0] ?? {};
  const bars: Bar[] = [];
  for (let i = 0; i < ts.length; i++) {
    const c = quote.close?.[i];
    if (c == null || !Number.isFinite(c)) continue; // drop null bars (halts etc.)
    bars.push({
      t: ts[i],
      o: Number.isFinite(quote.open?.[i]) ? quote.open[i] : c,
      h: Number.isFinite(quote.high?.[i]) ? quote.high[i] : c,
      l: Number.isFinite(quote.low?.[i]) ? quote.low[i] : c,
      c,
      v: Number.isFinite(quote.volume?.[i]) ? quote.volume[i] : 0,
    });
  }
  return { bars, tz };
}

// ── Public API ──────────────────────────────────────────────────────────────

const inflight = new Map<string, Promise<IntradayPriceData>>();

/** The alert store's answer for a name's 60m bars (server/bars/index.ts sets it): null while the hourly switch is
 *  off (Yahoo answers), "not-kept" for a name the store doesn't keep or has no history for (Yahoo answers). It
 *  throws when the alert stack doesn't answer (Yahoo answers). */
export type StoreHourlySource = (ticker: string, freshFrom: number) => Promise<IntradayPriceData | "not-kept" | null>;
let storeHourlySource: StoreHourlySource | null = null;
export function setStoreHourlySource(fn: StoreHourlySource | null): void { storeHourlySource = fn; }

/** Since the server started: 60m asks answered by the alert store, by Yahoo for a name it doesn't keep, and by
 *  Yahoo because the alert stack didn't answer. */
const hourlyStats = { since: new Date().toISOString(), store: 0, notKept: 0, failed: 0 };
export function storeHourlyStats() { return { ...hourlyStats }; }

export async function fetchYahooIntraday(
  ticker: string,
  interval = "60m",
  days?: number,
  /** Prices fetched before this moment (epoch ms) are too old, whatever REFRESH_TTL_MS says. */
  freshFrom = 0,
): Promise<IntradayPriceData> {
  const sym = (ticker ?? "").toUpperCase();
  if (!sym) throw new Error("ticker is required");
  const spec = INTRADAY_INTERVALS[interval];
  if (!spec) throw new Error(`unsupported interval "${interval}" (use ${Object.keys(INTRADAY_INTERVALS).join("/")})`);

  const rangeDays = Math.min(Math.max(1, days ?? MAX_REQUEST_DAYS), MAX_REQUEST_DAYS);

  if (storeHourlySource) {
    let r: IntradayPriceData | "not-kept" | null = null;
    try {
      r = await storeHourlySource(sym, freshFrom);
    } catch {
      hourlyStats.failed++;
    }
    if (r === "not-kept") hourlyStats.notKept++;
    else if (r) {
      hourlyStats.store++;
      return sliceToDays(r, rangeDays);
    }
    // Step 8 part 3: with Yahoo off, the store's answer is the only one.
    if (yahooIsOff()) {
      throw new Error(r === "not-kept" ? "no hourly prices: FMP has none" : "no hourly prices yet: the alert store didn't answer; try again later");
    }
  }
  noteYahoo("hourly", sym);

  const key = `${sym}|${interval}`;
  const running = inflight.get(key);
  if (running) return running.then((d) => sliceToDays(withDays(d), rangeDays));

  const p = refreshStore(sym, interval, freshFrom).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p.then((d) => sliceToDays(withDays(d), rangeDays));
}

const dayFormats = new Map<string, Intl.DateTimeFormat>();
/** YYYY-MM-DD of an epoch-second time in a time zone (New York's when the zone is unknown). */
export function dayIn(epochSec: number, tz = "America/New_York"): string {
  let f = dayFormats.get(tz);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    } catch {
      f = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
    }
    dayFormats.set(tz, f);
  }
  return f.format(new Date(epochSec * 1000));
}

/** Yahoo's bars with their session days: true times, dated in the exchange's zone (New York's for a file kept
 *  before its zone was). What a kept file holds besides is left out. */
export function withDays(d: IntradayPriceData): IntradayPriceData {
  const { provider: _p, tz, backfilled: _b, fmpMissAt: _m, ...rest } = d as IntradayStore & { backfilled?: unknown; fmpMissAt?: unknown };
  return { ...rest, days: d.timestamps.map((t) => dayIn(t, tz)), source: "yahoo" };
}

async function refreshStore(sym: string, interval: string, freshFrom: number): Promise<IntradayPriceData> {
  const spec = INTRADAY_INTERVALS[interval];
  const store = readStore(sym, interval);
  const now = Date.now();
  const fetchedAt = store ? new Date(store.fetchedAt).getTime() : 0;
  if (store && now - fetchedAt < REFRESH_TTL_MS && fetchedAt >= Math.min(freshFrom, now)) return store;
  try {
    const { bars, tz } = await yahooFetch(sym, spec.yahooInterval, spec.maxDays);
    const merged = store ? mergeBars(toBars(store), bars) : bars;
    const zone = tz ?? store?.tz;
    const next: IntradayStore = { ...fromBars(sym, interval, merged), provider: "yahoo", ...(zone ? { tz: zone } : {}) };
    writeStore(next);
    return next;
  } catch (e) {
    if (store && store.timestamps.length) return store; // stale beats dead
    throw e;
  }
}

// ── Retiring the FMP half (part 3d) ─────────────────────────────────────────

export interface HourlyRetire {
  at: string;
  /** Files of FMP's bars deleted (the alert store keeps those names), and their size. */
  fmpDeleted: number;
  /** Files of other bar sizes (30m, 15m) or that couldn't be read, deleted. */
  otherDeleted: number;
  bytesFreed: number;
  /** Yahoo's files kept (names the alert store doesn't keep). */
  yahooKept: number;
  /** Files of the pre-store cache folder, deleted with it. */
  legacyDeleted: number;
  errors: number;
}
let lastRetire: HourlyRetire | null = null;
export function hourlyRetireStatus(): HourlyRetire | null { return lastRetire ? { ...lastRetire } : null; }

/** Deletes what nothing reads since part 3d: the store's FMP files, its files at other bar sizes or unreadable, and
 *  the pre-store cache folder. Keeps Yahoo's 60m files. Safe to run again (it finds nothing). Counts only. */
export async function retireOldHourlyStore(dir = STORE_DIR, legacyDir = LEGACY_CACHE_DIR): Promise<HourlyRetire> {
  const out: HourlyRetire = { at: new Date().toISOString(), fmpDeleted: 0, otherDeleted: 0, bytesFreed: 0, yahooKept: 0, legacyDeleted: 0, errors: 0 };
  let names: string[] = [];
  try { names = await fs.promises.readdir(dir); } catch { /* no store */ }
  for (const f of names) {
    if (!f.endsWith(".json")) continue;
    const file = path.join(dir, f);
    try {
      const size = (await fs.promises.stat(file)).size;
      let provider = "";
      try { provider = String(JSON.parse(await fs.promises.readFile(file, "utf-8"))?.provider ?? ""); } catch { /* unreadable */ }
      if (f.endsWith("-60m.json") && provider === "yahoo") { out.yahooKept++; continue; }
      await fs.promises.unlink(file);
      out.bytesFreed += size;
      if (f.endsWith("-60m.json") && provider === "fmp") out.fmpDeleted++;
      else out.otherDeleted++;
    } catch {
      out.errors++;
    }
  }
  try {
    out.legacyDeleted = (await fs.promises.readdir(legacyDir)).length;
    await fs.promises.rm(legacyDir, { recursive: true, force: true });
  } catch { /* none */ }
  lastRetire = out;
  return out;
}

/** Trim a full-range series to the trailing `days` calendar days. */
function sliceToDays(data: IntradayPriceData, days: number): IntradayPriceData {
  const cutoff = Math.floor(Date.now() / 1000) - days * 86400;
  const { timestamps } = data;
  if (!timestamps.length || timestamps[0] >= cutoff) return data;
  let start = 0;
  while (start < timestamps.length && timestamps[start] < cutoff) start++;
  return {
    ...data,
    timestamps: timestamps.slice(start),
    opens: data.opens.slice(start),
    highs: data.highs.slice(start),
    lows: data.lows.slice(start),
    closes: data.closes.slice(start),
    volumes: data.volumes.slice(start),
    ...(data.days ? { days: data.days.slice(start) } : {}),
  };
}
