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
