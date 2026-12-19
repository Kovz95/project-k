// The hourly store (docs/one-price-source-plan.md step 7 part 3): PriceService.GetHourlyBars answers any listing's or
// series' hourly candles from the alert price database, which it fills from FMP the first time a name is asked for
// and keeps fresh when a candle can have closed (stockalert/apps/grpc/price_service/hourly_bars.go). The candle still
// forming is never stored; it comes apart, when asked for. Each candle carries its session day: the day of the daily
// bar it belongs to, in the exchange's own calendar (an ASX candle at 23:00 UTC is the next day's).
//
// A viz ticker is found in the store as the daily hub finds it (resolveHeld): a listing by the Global Universe's join,
// a series by its spellings, an FX rate held the other way round inverted here.
import type { BarStore } from "./store";
import { resolveHeld } from "./hub";
import type { GetHourlyBarsResponse } from "../stockAlerts/gen/price/v1/price";

export interface HourlyStoreBar {
  /** Open time, epoch milliseconds. */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  /** null where the store has none. */
  v: number | null;
  /** The session day, YYYY-MM-DD. */
  day: string;
}

export interface HourlyStoreAnswer {
  ticker: string;
  /** The store's spelling. */
  symbol: string;
  inverted: boolean;
  exchange: string;
  /** FMP has no hourly history for it (asked again a week later). */
  noHistory: boolean;
  bars: HourlyStoreBar[];
  forming: HourlyStoreBar | null;
  fetchedAt: string | null;
  /** The last FMP fetch failed; the bars are what was stored before. */
  fetchError: string;
}

const inv = (x: number) => (x > 0 ? 1 / x : x);

function bar(t: number, o: number, h: number, l: number, c: number, v: number, day: string, invert: boolean): HourlyStoreBar {
  const vol = Number.isFinite(v) ? v : null;
  return invert ? { t: t * 1000, o: inv(o), h: inv(l), l: inv(h), c: inv(c), v: vol, day } : { t: t * 1000, o, h, l, c, v: vol, day };
}

/** GetHourlyBars' columns as bars (pure: tested in scripts/hourly-store.test.ts). */
export function hourlyFromResponse(r: GetHourlyBarsResponse, ticker: string, symbol: string, invert: boolean): HourlyStoreAnswer {
  const bars: HourlyStoreBar[] = [];
  for (let i = 0; i < r.times.length; i++) {
    bars.push(bar(r.times[i], r.open[i], r.high[i], r.low[i], r.close[i], r.volume[i], r.days[i] ?? "", invert));
  }
  const f = r.forming;
  return {
    ticker, symbol, inverted: invert, exchange: r.exchange, noHistory: r.noHistory, bars,
    forming: f ? bar(f.time, f.open, f.high, f.low, f.close, f.volume, f.day, invert) : null,
    fetchedAt: r.fetchedAt ? r.fetchedAt.toISOString() : null,
    fetchError: r.fetchError,
  };
}

// A first fill reads up to five years from FMP, about 31 calls.
const CALL_MS = 120_000;

/** A viz ticker's hourly candles from the store, or null when the store doesn't keep the name (ask elsewhere). */
export async function storeHourly(store: BarStore, ticker: string, opts: { since?: Date; freshFrom?: Date; forming?: boolean } = {}): Promise<HourlyStoreAnswer | null> {
  const asked = ticker.trim().toUpperCase();
  const where = resolveHeld(store, asked, asked);
  if (!where) return null;
  const { priceClient } = await import("../stockAlerts/channel");
  const r = await priceClient.getHourlyBars(
    { ticker: where.symbol, since: opts.since, freshFrom: opts.freshFrom, forming: !!opts.forming },
    { signal: AbortSignal.timeout(CALL_MS) },
  );
  if (!r.held) return null;
  return hourlyFromResponse(r, asked, where.symbol, where.invert);
}

// ── /api/intraday from the store (step 7 part 3b) ──────────────────────────────────────────────────────────────

/** /api/intraday's answer from the store: closed candles only, the forming one apart (`forming`). */
export interface StoreIntraday {
  ticker: string;
  interval: "60m";
  timestamps: number[];
  opens: number[];
  highs: number[];
  lows: number[];
  closes: number[];
  volumes: number[];
  days: string[];
  fetchedAt: string;
  source: "store";
  exchange: string;
  forming: HourlyStoreBar | null;
}

/** The store's answer in /api/intraday's shape (pure). Null when it has no candle: the caller asks Yahoo. */
export function intradayFromHourly(a: HourlyStoreAnswer, now = Date.now()): StoreIntraday | null {
  if (a.noHistory || !a.bars.length) return null;
  const b = a.bars;
  return {
    ticker: a.ticker, interval: "60m",
    timestamps: b.map((x) => Math.round(x.t / 1000)),
    opens: b.map((x) => x.o), highs: b.map((x) => x.h), lows: b.map((x) => x.l), closes: b.map((x) => x.c),
    volumes: b.map((x) => x.v ?? 0), days: b.map((x) => x.day),
    fetchedAt: a.fetchedAt ?? new Date(now).toISOString(), source: "store", exchange: a.exchange, forming: a.forming,
  };
}

const MEMO_MS = 60_000;
const MEMO_CAP = 400;
const memo = new Map<string, { at: number; value: StoreIntraday | "not-kept" }>();
const running = new Map<string, Promise<StoreIntraday | "not-kept">>();

/** A viz ticker's 60m bars from the store for /api/intraday, or "not-kept" (Yahoo answers). Asked again at most once
 *  a minute per name, unless `freshFrom` (epoch ms) is after the last answer; one ask per name at a time. Throws when
 *  the alert stack doesn't answer. */
export async function intradayFromStore(store: BarStore, ticker: string, freshFrom = 0): Promise<StoreIntraday | "not-kept"> {
  const key = ticker.trim().toUpperCase();
  const now = Date.now();
  const hit = memo.get(key);
  // A caller waiting for a candle wants FMP asked since `freshFrom`, not viz.
  const fetched = hit ? (hit.value === "not-kept" ? hit.at : Date.parse(hit.value.fetchedAt) || 0) : 0;
  if (hit && now - hit.at < MEMO_MS && fetched >= freshFrom) return hit.value;
  const busy = running.get(key);
  if (busy) return busy;
  const p = (async () => {
    const a = await storeHourly(store, key, { forming: true, ...(freshFrom > 0 ? { freshFrom: new Date(freshFrom) } : {}) });
    const value = (a && intradayFromHourly(a)) || "not-kept";
    memo.delete(key);
    memo.set(key, { at: Date.now(), value });
    if (memo.size > MEMO_CAP) memo.delete(memo.keys().next().value as string);
    return value;
  })().finally(() => running.delete(key));
  running.set(key, p);
  return p;
}

// ── The warm-up (step 7 part 3b) ────────────────────────────────────────────────────────────────────────────────
// Before the hourly switch goes on, the store fills every name viz's own hourly store holds, so no page waits for a
// first fill. Two names at a time (price_service makes at most four FMP calls at once). Counts only.

export interface HourlyWarm {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  /** Names asked for, and how each went. */
  total: number;
  done: number;
  /** The store doesn't keep it (Yahoo answers it). */
  notKept: number;
  /** Filled, or already filled. */
  filled: number;
  noHistory: number;
  failed: number;
  /** The first failure's message (no ticker in it). */
  error: string | null;
}

const warm: HourlyWarm = { running: false, startedAt: null, finishedAt: null, total: 0, done: 0, notKept: 0, filled: 0, noHistory: 0, failed: 0, error: null };

export function hourlyWarmStatus(): HourlyWarm { return { ...warm }; }

/** Starts the warm-up over `tickers` (viz tickers) unless one is running. False when one was. */
export function startHourlyWarm(store: BarStore, tickers: string[], lanes = 2): boolean {
  if (warm.running) return false;
  Object.assign(warm, { running: true, startedAt: new Date().toISOString(), finishedAt: null, total: tickers.length, done: 0, notKept: 0, filled: 0, noHistory: 0, failed: 0, error: null });
  let next = 0;
  const lane = async () => {
    while (next < tickers.length) {
      const t = tickers[next++];
      try {
        const a = await storeHourly(store, t);
        if (!a) warm.notKept++;
        else if (a.noHistory) warm.noHistory++;
        else if (a.bars.length) warm.filled++;
        else warm.noHistory++;
        if (a?.fetchError && !warm.error) warm.error = a.fetchError.replace(/\bfor \S+/g, "for a name");
      } catch (e) {
        warm.failed++;
        if (!warm.error) warm.error = String((e as Error).message ?? e).replace(/\bfor \S+/g, "for a name").slice(0, 200);
      }
      warm.done++;
    }
  };
  void Promise.all(Array.from({ length: Math.max(1, lanes) }, lane)).finally(() => {
    warm.running = false;
    warm.finishedAt = new Date().toISOString();
  });
  return true;
}
