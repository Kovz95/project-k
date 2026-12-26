// A viz universe (the Book, a basket, a tag value) as alert-database symbols,
// for the Scanner and Add Alert. Callable through the bridge as
// POST /api/sa/universe-actions/<fn> (./index.ts).
import { alertSymbols, matchTickers, type MatchedTicker, type UnmatchedTicker } from "./alert-symbols";

export type { MatchedTicker, UnmatchedTicker };

/** Far above the widest list (the whole Global Universe); a bad call fails clearly. */
const MAX_TICKERS = 30_000;

export type UniverseSymbols = { matched: MatchedTicker[]; unmatched: UnmatchedTicker[] };

export async function matchUniverse(tickers: string[]): Promise<UniverseSymbols> {
  if (!Array.isArray(tickers) || tickers.some((t) => typeof t !== "string")) throw new Error("tickers must be a list of symbols");
  if (tickers.length > MAX_TICKERS) throw new Error(`too many tickers (${tickers.length}, at most ${MAX_TICKERS})`);
  return matchTickers(tickers, await alertSymbols());
}
