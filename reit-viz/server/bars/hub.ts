// The daily price hub's answer from the copy of the store (docs/one-price-source-plan.md step 5 part 2). index.ts
// installs it in server/yahooPrices.ts (setStorePriceSource); it answers once the copy has finished its first sync.
//
// A name the copy holds gets the store's daily bars from HISTORY_START (2010), with adjusted closes from the store's
// dividends (read.ts), in the readers' shape with `source: "store"`, and the listing's quote currency
// (stock_metadata.currency, from FMP's profile). A name it doesn't hold gets null: the hub then asks the store to keep
// it (keep.ts), and a name FMP has nothing for has no prices (step 8). The store keeps final bars only: a
// name's newest bar is the last session's once its job has run (close + 40 minutes) and the copy has synced (15
// minutes), as a workbook name's is.
//
// Part 3: the series that aren't listings (US indices, FX rates, crypto: the worker's price/reference.go) are in the
// copy under FMP's spellings, which seriesSpellings gives for Yahoo's (`BTC-USD` → `BTCUSD`; `^VIX` is spelled
// alike). The worker keeps each currency's market-convention quote against the dollar (`GBPUSD`, `USDJPY`): a rate
// asked the other way (`JPYUSD=X`) is the held one inverted. FMP's FX day ends at 17:00 New York; Yahoo dated its FX
// bars a day later (its bar dated D closed about when FMP's D−1 does), so the store's dates are a day earlier.
import { HISTORY_START, type YahooPriceData } from "../yahooPrices";
import { storePricesOfSymbol, storeSymbolOf, type StorePriceData } from "./read";
import { keptSymbolOf } from "./keep";
import { isFuture } from "../../shared/futures";
import type { BarStore } from "./store";

/** How the hub's asks went since the server started. */
export interface SourceStats {
  since: string;
  /** Answered from the copy. */
  answered: number;
  /** The copy doesn't hold the name (or has no bars from HISTORY_START). */
  notHeld: number;
  /** Reading the copy failed. */
  failed: number;
  /** Time spent reading the copy, all asks. */
  ms: number;
}

const stats: SourceStats = { since: new Date().toISOString(), answered: 0, notHeld: 0, failed: 0, ms: 0 };
export const sourceStats = (): SourceStats => ({ ...stats, ms: Math.round(stats.ms) });

/** Where a Yahoo symbol for a series that isn't a listing may be held, in order: the store symbol, whether its prices
 *  are to be inverted, and the answer's currency. An FX pair `GBPUSD=X` is `GBPUSD`, else `USDGBP` inverted; Yahoo's
 *  `JPY=X` is `USDJPY`, else `JPYUSD` inverted; a crypto `BTC-USD` is `BTCUSD`; an index `^VIX` is itself. An FX
 *  answer is in its quote currency (`JPY=X` in yen), the rest in dollars. Empty for anything else. */
export function seriesSpellings(sym: string): Array<{ symbol: string; invert: boolean; currency: string }> {
  const s = sym.trim().toUpperCase();
  let m = /^([A-Z]{3})([A-Z]{3})=X$/.exec(s);
  if (m) return [{ symbol: m[1] + m[2], invert: false, currency: m[2] }, { symbol: m[2] + m[1], invert: true, currency: m[2] }];
  m = /^([A-Z]{3})=X$/.exec(s);
  if (m) return [{ symbol: `USD${m[1]}`, invert: false, currency: m[1] }, { symbol: `${m[1]}USD`, invert: true, currency: m[1] }];
  m = /^([A-Z0-9]{2,6})-USD$/.exec(s);
  if (m) return [{ symbol: `${m[1]}USD`, invert: false, currency: "USD" }];
  if (s.startsWith("^") || s === "VXX") return [{ symbol: s, invert: false, currency: "USD" }];
  return [];
}

const CRYPTO = new Set(["BTC", "ETH"]);

/** Whether a store symbol is one of the series the worker keeps that aren't listings (price/reference.go): an index
 *  (`^VIX`), VXX, an FX rate (`GBPUSD`, `USDJPY`) or a crypto (`BTCUSD`). */
export const isReferenceSeries = (symbol: string): boolean =>
  // RTYUSD, MGCUSD, SILUSD and ALIUSD are futures (listings), not dollar rates.
  !isFuture(symbol) && (symbol.startsWith("^") || symbol === "VXX" || /^[A-Z]{3}USD$/.test(symbol) || /^USD[A-Z]{3}$/.test(symbol));

/** Yahoo's own spelling of a reference series: `GBPUSD` → `GBPUSD=X`, `USDJPY` → `JPY=X`, `BTCUSD` → `BTC-USD`. */
export function yahooSpelling(symbol: string): string {
  let m = /^USD([A-Z]{3})$/.exec(symbol);
  if (m) return `${m[1]}=X`;
  m = /^([A-Z]{3})USD$/.exec(symbol);
  if (!m) return symbol;
  return CRYPTO.has(m[1]) ? `${m[1]}-USD` : `${symbol}=X`;
}

/** A rate's prices the other way round: each price its reciprocal, a bar's high the reciprocal of its low. */
export function invertPrices(p: YahooPriceData): YahooPriceData {
  const inv = (a: number[]) => a.map((x) => (x > 0 ? 1 / x : x));
  return { ...p, opens: inv(p.opens), highs: inv(p.lows), lows: inv(p.highs), closes: inv(p.closes), adjCloses: inv(p.adjCloses) };
}

/** A name's store prices from `since` on, in the hub's shape: null when it has no bar then. */
export function fromDay(p: StorePriceData, since: string): YahooPriceData | null {
  let i = 0;
  while (i < p.dates.length && p.dates[i] < since) i++;
  if (i >= p.dates.length) return null;
  const cut = <T>(a: T[]): T[] => (i ? a.slice(i) : a);
  return {
    ticker: p.ticker,
    dates: cut(p.dates),
    opens: cut(p.opens),
    highs: cut(p.highs),
    lows: cut(p.lows),
    closes: cut(p.closes),
    // Adjusted over the whole history, then cut: a dividend scales only the closes before it.
    adjCloses: cut(p.adjCloses),
    volumes: cut(p.volumes),
    fetchedAt: p.fetchedAt,
    finalThrough: p.finalThrough,
    source: "store",
  };
}

/** Where the copy holds a ticker the hub resolved to `sym`: the store symbol, whether its prices are inverted (an FX
 *  rate held the other way round), and a series' currency. Looked up by the ticker as asked (the Global Universe's
 *  join), then by the resolved symbol; a series that isn't a listing by its spellings (seriesSpellings). Null when
 *  the copy doesn't hold it. Search and live quotes resolve as the price answers do. */
export function resolveHeld(store: BarStore, ticker: string, sym: string): { symbol: string; invert: boolean; currency?: string } | null {
  const m = store.read();
  const asked = ticker.trim().toUpperCase();
  const series = [...seriesSpellings(asked), ...(sym ? seriesSpellings(sym) : [])].find((x) => m.tickers[x.symbol]);
  if (series) return series;
  const symbol = storeSymbolOf(store, asked) ?? (sym && sym !== asked ? storeSymbolOf(store, sym) : null);
  if (symbol) return { symbol, invert: false };
  // Step 8 part 2: a name the store found or kept under another spelling (keep.ts: `GC=F` → `GCUSD`).
  const kept = keptSymbolOf(asked) ?? (sym ? keptSymbolOf(sym) : null);
  return kept && m.tickers[kept] ? { symbol: kept, invert: false } : null;
}

/** The hub's answer for a ticker it resolved to `sym`, or null: the copy hasn't finished its first sync, or it doesn't
 *  hold the name. The copy is looked up by the ticker as asked (the Global
 *  Universe's join), then by the resolved symbol; a series that isn't a listing by its spellings (seriesSpellings); the answer is
 *  named as Yahoo's would be (`sym`). `currencyOf` gives a listing's quote currency by store symbol. `since`: the
 *  first day answered, HISTORY_START for the readers (research's span), "" for every bar the copy holds (Charts). */
export function storeAnswer(store: BarStore, ticker: string, sym: string, currencyOf?: (symbol: string) => string | undefined, since: string = HISTORY_START): YahooPriceData | null {
  const m = store.read();
  if (!m.cursor) return null;
  const t0 = performance.now();
  try {
    const asked = ticker.trim().toUpperCase();
    // A series that isn't a listing is held under FMP's spelling, perhaps the other way round (an FX rate).
    const where = resolveHeld(store, asked, sym);
    const p = where ? storePricesOfSymbol(store, where.symbol, sym || asked) : null;
    const held = p ? fromDay(p, since) : null;
    const out = held && where?.invert ? invertPrices(held) : held;
    if (out) {
      const currency = where?.currency ?? currencyOf?.(where!.symbol);
      if (currency) out.currency = currency;
      stats.answered++;
    } else stats.notHeld++;
    return out;
  } catch {
    stats.failed++;
    return null;
  } finally {
    stats.ms += performance.now() - t0;
  }
}
