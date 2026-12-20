// Hourly price history for /api/intraday (docs/one-price-source-plan.md step 7 part 3, step 8 part 3b).
//
// The alert price database answers every 60m ask (PriceService.GetHourlyBars, through setStoreHourlySource, which
// server/bars/index.ts installs): a name's closed candles, each with its session day, and the hour in progress apart.
// A name it doesn't keep is asked for first (server/bars/keep.ts), and one FMP has no hours for has none. There is no
// other source: Yahoo's hourly bars and their files (data/intraday-store) went in step 8 part 3b, and
// server/bars/retireYahoo.ts deletes the files.

/** The bar sizes /api/intraday answers: hourly only. */
export const INTRADAY_INTERVALS: Record<string, { maxDays: number }> = {
  "60m": { maxDays: 3650 },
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
  /** Who answered: the alert store. */
  source?: "store";
}

/** The alert store's answer for a name's 60m bars (server/bars/index.ts sets it): "not-kept" for a name the store
 *  doesn't keep, even after asking, or has no hours for; null while the copy of the store hasn't synced. It throws
 *  when the alert stack doesn't answer. */
export type StoreHourlySource = (ticker: string, freshFrom: number) => Promise<IntradayPriceData | "not-kept" | null>;
let storeHourlySource: StoreHourlySource | null = null;
export function setStoreHourlySource(fn: StoreHourlySource | null): void { storeHourlySource = fn; }

/** Since the server started: 60m asks answered by the alert store, asks for a name it doesn't keep, and asks the
 *  alert stack didn't answer. */
const hourlyStats = { since: new Date().toISOString(), store: 0, notKept: 0, failed: 0 };
export function storeHourlyStats() { return { ...hourlyStats }; }

export const NO_HOURLY = "no hourly prices: FMP has none";
const NO_ANSWER = "no hourly prices yet: the alert store didn't answer; try again later";
const NOT_SYNCED = "no hourly prices yet: the copy of the alert price store hasn't finished its first sync; try again in a few minutes";
const STORE_OFF = "no hourly prices: the copy of the alert price store is off here (production, or BARS_MIRROR=1)";

export async function fetchYahooIntraday(
  ticker: string,
  interval = "60m",
  days?: number,
  /** Ask the store for candles fetched since this moment (epoch ms): a tail fetch if one can have closed since. */
  freshFrom = 0,
): Promise<IntradayPriceData> {
  const sym = (ticker ?? "").toUpperCase();
  if (!sym) throw new Error("ticker is required");
  if (!INTRADAY_INTERVALS[interval]) throw new Error(`unsupported interval "${interval}" (use ${Object.keys(INTRADAY_INTERVALS).join("/")})`);
  if (!storeHourlySource) throw new Error(STORE_OFF);
  const rangeDays = Math.min(Math.max(1, days ?? MAX_REQUEST_DAYS), MAX_REQUEST_DAYS);
  let r: IntradayPriceData | "not-kept" | null = null;
  try {
    r = await storeHourlySource(sym, freshFrom);
  } catch {
    hourlyStats.failed++;
    throw new Error(NO_ANSWER);
  }
  if (r === "not-kept") {
    hourlyStats.notKept++;
    throw new Error(NO_HOURLY);
  }
  if (!r) throw new Error(NOT_SYNCED);
  hourlyStats.store++;
  return sliceToDays(r, rangeDays);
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
