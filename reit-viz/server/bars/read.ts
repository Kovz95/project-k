// Reading viz's copy of the alert price store by viz ticker (docs/one-price-source-plan.md step 5): a name's
// daily bars in the shape the Yahoo readers take (YahooPriceData), with total-return closes from the store's
// dividends (shared/adjustedCloses.ts, choice D1). Nothing switches here: step 5's later parts point the readers
// at it.
//
// Which store symbol a viz ticker is:
//   1. the Global Universe row's own join (server/universeSync.ts, `alertSymbol`), when the active mode's joined
//      universe lists the name;
//   2. else the chain Breadth and the Price sources report use (alertSymbolFor: the universe's alias, a retired
//      ticker's successor, the FactSet → FMP rule, Yahoo's spellings in the alert app's form), the first the
//      copy holds.
// A name the copy doesn't hold has no store prices (null): the caller decides what that means.
import { getActiveMode } from "../dataMode";
import { alertSymbolFor } from "../stockAlerts/vizActions/breadth-symbols";
import { liveGlobalUniverseSync } from "../universeSync";
import { storePricesOfSymbol, type StorePriceData } from "./daily";
import type { BarStore } from "./store";

export { storePricesOfSymbol, type StorePriceData };

/** The Global Universe's join for the active mode, ticker → store symbol: rebuilt when the joined universe is. */
let guJoin: { of: unknown; map: Map<string, string> } | null = null;
function guSymbol(ticker: string): string | undefined {
  const live = liveGlobalUniverseSync(getActiveMode());
  if (!live) return undefined;
  if (guJoin?.of !== live) {
    const map = new Map<string, string>();
    for (const r of live.records) {
      const t = String(r.ticker ?? "").toUpperCase();
      if (t && r.alertSymbol && r.listed !== false) map.set(t, String(r.alertSymbol).toUpperCase());
    }
    guJoin = { of: live, map };
  }
  return guJoin.map.get(ticker);
}

/** The symbols the copy holds, as a set: made again when the manifest is, or a minute on (a sync adds to it in place). */
let heldSet: { of: object; at: number; set: Set<string> } | null = null;
function heldSymbols(tickers: Record<string, unknown>): Set<string> {
  if (!heldSet || heldSet.of !== tickers || Date.now() - heldSet.at > 60_000) heldSet = { of: tickers, at: Date.now(), set: new Set(Object.keys(tickers)) };
  return heldSet.set;
}

/** The store symbol for a viz ticker that the copy holds, or null. */
export function storeSymbolOf(store: BarStore, vizTicker: string): string | null {
  const t = vizTicker.trim().toUpperCase();
  if (!t) return null;
  const held = store.read().tickers;
  const gu = guSymbol(t);
  if (gu && held[gu]) return gu;
  return alertSymbolFor(t, heldSymbols(held)).symbol;
}

/** A viz ticker's store prices, or null when the copy doesn't hold the name. */
export function storePrices(store: BarStore, vizTicker: string): StorePriceData | null {
  const symbol = storeSymbolOf(store, vizTicker);
  return symbol ? storePricesOfSymbol(store, symbol, vizTicker.trim().toUpperCase()) : null;
}
