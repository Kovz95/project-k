// The Yahoo hub's answer from the copy of the store (docs/one-price-source-plan.md step 5 part 2). index.ts installs
// it in server/yahooPrices.ts (setStorePriceSource); it answers only while the switch is on (switch.ts).
//
// A name the copy holds gets the store's daily bars from HISTORY_START (2010, the span the Yahoo cache holds), with
// adjusted closes from the store's dividends (read.ts), in the Yahoo readers' shape with `source: "store"`. A name
// it doesn't hold gets null, and Yahoo answers as before (non-stock symbols, FX and crypto until part 3; names FMP
// can't price). The store keeps final bars only: a name's newest bar is the last session's once its job has run
// (close + 40 minutes) and the copy has synced (15 minutes), as a workbook name's is.
import { HISTORY_START, type YahooPriceData } from "../yahooPrices";
import { storePricesOfSymbol, storeSymbolOf, type StorePriceData } from "./read";
import type { BarStore } from "./store";
import { sourceSwitch } from "./switch";

/** How the hub's asks went since the server started. */
export interface SourceStats {
  since: string;
  /** Answered from the copy. */
  answered: number;
  /** The copy doesn't hold the name (or has no bars from HISTORY_START): Yahoo answered. */
  notHeld: number;
  /** Reading the copy failed: Yahoo answered. */
  failed: number;
  /** Time spent reading the copy, all asks. */
  ms: number;
}

const stats: SourceStats = { since: new Date().toISOString(), answered: 0, notHeld: 0, failed: 0, ms: 0 };
export const sourceStats = (): SourceStats => ({ ...stats, ms: Math.round(stats.ms) });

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
    exchangeDays: true,
    source: "store",
  };
}

/** The hub's answer for a ticker it resolved to `sym`, or null (Yahoo answers): the switch is off, the copy hasn't
 *  finished its first sync, or it doesn't hold the name. The copy is looked up by the ticker as asked (the Global
 *  Universe's join), then by the resolved symbol; the answer is named as Yahoo's would be (`sym`). */
export function storeAnswer(store: BarStore, ticker: string, sym: string): YahooPriceData | null {
  if (!sourceSwitch().store || !store.read().cursor) return null;
  const t0 = performance.now();
  try {
    const asked = ticker.trim().toUpperCase();
    const symbol = storeSymbolOf(store, asked) ?? (sym && sym !== asked ? storeSymbolOf(store, sym) : null);
    const p = symbol ? storePricesOfSymbol(store, symbol, sym || asked) : null;
    const out = p ? fromDay(p, HISTORY_START) : null;
    if (out) stats.answered++;
    else stats.notHeld++;
    return out;
  } catch {
    stats.failed++;
    return null;
  } finally {
    stats.ms += performance.now() - t0;
  }
}
