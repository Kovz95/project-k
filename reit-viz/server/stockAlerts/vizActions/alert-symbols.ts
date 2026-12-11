// viz tickers → the alert database's symbols, for everything that hands it a
// viz list (Breadth, the Scanner and Add Alert's universes, the Stock
// Screener's alert conditions). Not listed in ./index.ts: the bridge exposes
// every function an action module exports, and these aren't for the browser.
import { priceClient } from "../channel";
import { alertSymbolFor } from "./breadth-symbols";

// The alert database's symbols, refreshed every 30 minutes (Breadth's own
// reload interval): a listing added there is found here soon after.
const SYMBOLS_TTL_MS = 30 * 60 * 1000;
let symbolsCache: { at: number; set: Set<string> } | null = null;
let symbolsLoading: Promise<Set<string>> | null = null;

export async function alertSymbols(): Promise<Set<string>> {
  if (symbolsCache && Date.now() - symbolsCache.at < SYMBOLS_TTL_MS) return symbolsCache.set;
  symbolsLoading ??= priceClient
    .getStockMetadataMap({})
    .then((res) => {
      const set = new Set((res.items ?? []).map((i) => i.symbol.toUpperCase()));
      symbolsCache = { at: Date.now(), set };
      return set;
    })
    .finally(() => {
      symbolsLoading = null;
    });
  return symbolsLoading;
}

export type MatchedTicker = { ticker: string; symbol: string };
export type UnmatchedTicker = {
  /** The viz ticker. */
  ticker: string;
  /** The alert symbol it was looked up as. */
  tried: string;
};

/** Each distinct viz ticker's alert symbol, in the order given; the ones with none apart. */
export function matchTickers(tickers: string[], known: Set<string>): { matched: MatchedTicker[]; unmatched: UnmatchedTicker[] } {
  const matched: MatchedTicker[] = [], unmatched: UnmatchedTicker[] = [];
  const seen = new Set<string>();
  for (const t of tickers) {
    const ticker = t.trim().toUpperCase();
    if (!ticker || seen.has(ticker)) continue;
    seen.add(ticker);
    const { symbol, tried } = alertSymbolFor(ticker, known);
    if (symbol) matched.push({ ticker, symbol });
    else unmatched.push({ ticker, tried });
  }
  return { matched, unmatched };
}
