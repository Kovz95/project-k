// Live quotes from FMP for the names the copy of the store holds (docs/one-price-source-plan.md step 5 part 4).
// /api/quotes/live asks FMP's batch quote (100 symbols a request) for every name the copy holds, under the store's
// spelling (resolveHeld: the listing, or a series, a rate perhaps held the other way round); the rest get the error
// quote NO_QUOTE (step 8 part 3b: nothing else answers). FMP's quote has no market state: it is worked out from viz's
// own session table (shared/marketHours.ts) for the quote's exchange, FX's week (Sunday to Friday 17:00 New York) and
// crypto's every day, and left out for an exchange the table lacks.
import { EXCHANGES, dateInZone, statusAt, timeInZone, weekdayOf, type HolidayMap } from "../../shared/marketHours";
import { futuresOpen, futuresSessionDay } from "../../shared/futures";

/** One name's live quote, as Event Lab's Sigma and Earnings pages and Charts' forming day read it. */
export interface LiveQuote {
  symbol: string;
  last: number | null;
  previousClose: number | null;
  regularMarketTime: number | null; // unix seconds
  currency: string | null;
  marketState: string | null;
  error?: string;
  /** Who answered: FMP. */
  source?: "fmp";
  /** The session the quote's prices belong to: its calendar day in the exchange's zone (crypto: UTC). Unset where
   *  unknown. With `open`, `high`, `low` and `volume`, that session's bar so far: Charts draws it apart as the day
   *  still forming (docs/one-price-source-plan.md step 7 part 2). */
  day?: string | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  volume?: number | null;
}

/** The quote of a name FMP has no quote for. */
export const NO_QUOTE = "no quote: FMP has none";
export const emptyQuote = (symbol: string, error: string): LiveQuote =>
  ({ symbol, last: null, previousClose: null, regularMarketTime: null, currency: null, marketState: null, error });

/** FMP's batch quote takes many symbols; 100 keeps a URL short. */
export const FMP_QUOTE_BATCH = 100;

/** FMP's quote `exchange` → viz's session table (shared/marketHours.ts). Indices on FMP are "INDEX": ours are US. */
const FMP_EXCHANGE: Record<string, string> = {
  NASDAQ: "us", NYSE: "us", AMEX: "us", NYSEARCA: "us", BATS: "us", CBOE: "us", OTC: "us", INDEX: "us",
  TSX: "tsx", TSXV: "tsx", SAO: "b3", LSE: "lse", EURONEXT: "euronext", XETRA: "xetra", SIX: "six", JPX: "jpx",
  HKSE: "hkex", SHH: "china", SHZ: "china", NSE: "nse", BSE: "nse", KSC: "krx", KOE: "krx", ASX: "asx",
};

/** The market state words the pages read ("REGULAR" lights Sigma's live dot; Yahoo's words, kept). */
const STATE: Record<string, string> = { open: "REGULAR", auction: "REGULAR", lunch: "REGULAR", pre: "PRE", post: "POST", overnight: "POST", closed: "CLOSED" };


/** A market state for an FMP quote's exchange at `nowUtc`, or null for an exchange viz's table lacks. */
export function marketStateOf(fmpExchange: string, nowUtc: number, holidays?: HolidayMap): string | null {
  const ex = String(fmpExchange || "").toUpperCase();
  if (ex === "CRYPTO") return "REGULAR";
  if (ex === "COMMODITY") return futuresOpen(nowUtc) ? "REGULAR" : "CLOSED";
  if (ex === "FOREX") {
    // Sunday 17:00 to Friday 17:00, New York.
    const NY = "America/New_York";
    const day = weekdayOf(dateInZone(nowUtc, NY)), hour = Number(timeInZone(nowUtc, NY).slice(0, 2));
    const open = day === 6 ? false : day === 0 ? hour >= 17 : day === 5 ? hour < 17 : true;
    return open ? "REGULAR" : "CLOSED";
  }
  const def = EXCHANGES.find((e) => e.id === FMP_EXCHANGE[ex]);
  return def ? STATE[statusAt(def, nowUtc, holidays).state] ?? null : null;
}

export interface HeldQuote { symbol: string; invert: boolean; currency?: string }

/** The calendar day of a quote's last trade in its exchange's zone (crypto: UTC), or null where unknown (FX, whose
 *  day ends at 17:00 New York, and an exchange viz's table lacks). */
export function quoteDayOf(fmpExchange: string, timestampSec: unknown): string | null {
  if (typeof timestampSec !== "number" || !Number.isFinite(timestampSec) || timestampSec <= 0) return null;
  const ex = String(fmpExchange || "").toUpperCase();
  if (ex === "CRYPTO") return new Date(timestampSec * 1000).toISOString().slice(0, 10);
  if (ex === "COMMODITY") return futuresSessionDay(timestampSec * 1000); // from 18:00 New York, the next day's
  const def = EXCHANGES.find((e) => e.id === FMP_EXCHANGE[ex]);
  return def ? dateInZone(timestampSec * 1000, def.tz) : null;
}

/** One live quote from an FMP quote row, named as asked; a rate held the other way round is inverted. */
export function quoteFromFmp(asked: string, row: any, held: HeldQuote, currency: string | null, nowUtc: number, holidays?: HolidayMap): LiveQuote {
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
  const inv = (v: number | null) => (v !== null && held.invert ? 1 / v : v);
  // Inverted, the day's high is the held quote's low over one.
  const [hi, lo] = held.invert ? [row?.dayLow, row?.dayHigh] : [row?.dayHigh, row?.dayLow];
  return {
    symbol: asked,
    last: inv(num(row?.price)),
    previousClose: inv(num(row?.previousClose)),
    regularMarketTime: typeof row?.timestamp === "number" ? row.timestamp : null,
    currency,
    marketState: marketStateOf(row?.exchange, nowUtc, holidays),
    source: "fmp",
    day: quoteDayOf(row?.exchange, row?.timestamp),
    open: inv(num(row?.open)),
    high: inv(num(hi)),
    low: inv(num(lo)),
    volume: typeof row?.volume === "number" && Number.isFinite(row.volume) && row.volume >= 0 ? row.volume : null,
  };
}

/** FMP quotes for the asked symbols the copy holds (`held[i]`, null = not held), by index. A batch FMP refuses or
 *  that fails leaves its names out, and Yahoo answers them. */
export async function fmpQuotes(
  asked: string[],
  held: Array<HeldQuote | null>,
  currencyOf: (h: HeldQuote) => string | null,
  key: string,
  opts: { fetchFn?: typeof fetch; nowUtc?: number; holidays?: HolidayMap } = {},
): Promise<Map<number, LiveQuote>> {
  const fetchFn = opts.fetchFn ?? fetch;
  const nowUtc = opts.nowUtc ?? Date.now();
  const out = new Map<number, LiveQuote>();
  const want = [...new Set(held.filter((h): h is HeldQuote => !!h).map((h) => h.symbol))];
  const rows = new Map<string, any>();
  for (let i = 0; i < want.length; i += FMP_QUOTE_BATCH) {
    const part = want.slice(i, i + FMP_QUOTE_BATCH);
    try {
      const r = await fetchFn(`https://financialmodelingprep.com/api/v3/quote/${part.map(encodeURIComponent).join(",")}?apikey=${encodeURIComponent(key)}`);
      if (!r.ok) continue;
      const j: any = await r.json();
      if (!Array.isArray(j)) continue; // FMP's refusals are objects ({ "Error Message": … })
      for (const row of j) if (row?.symbol) rows.set(String(row.symbol).toUpperCase(), row);
    } catch { /* Yahoo answers these */ }
  }
  held.forEach((h, i) => {
    const row = h ? rows.get(h.symbol.toUpperCase()) : undefined;
    if (h && row && typeof row.price === "number") out.set(i, quoteFromFmp(asked[i], row, h, currencyOf(h), nowUtc, opts.holidays));
  });
  return out;
}
