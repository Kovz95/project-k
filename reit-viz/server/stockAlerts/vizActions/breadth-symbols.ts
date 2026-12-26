// viz tickers → alert-database symbols, for Breadth's universes
// (docs/breadth-universe-plan.md §3). Not listed in vizActions/index.ts: the
// bridge exposes every function an action module exports, and this isn't one.
import { resolvePriceSymbol, yahooSymbolCandidates } from "../../yahooPrices";
import { fdsToAlertSymbols, toAlertTicker } from "@shared/alertSymbols";

/**
 * The alert symbol for a viz ticker, or null when the alert database has none.
 * First the Global Universe's own join (server/universeSync.ts): the row's
 * FactSet listing through the shared FactSet → FMP rule (fdsToAlertSymbols:
 * 500325-IN → RELIANCE.BO, ISB-IS → ISB.IC). Then the chain Charts uses to price
 * a name (the Global Universe alias, a retired ticker's successor, Yahoo's
 * spelling for the country: INVE.B-SE → INVE-B.ST) with the alert app's spelling
 * of a Yahoo symbol. Each candidate is tried in order, then the ticker as it stands.
 * `tried` is the first spelling looked up, for the page's "not found" list.
 */
export function alertSymbolFor(vizTicker: string, known: Set<string>): { symbol: string | null; tried: string } {
  const tries = alertSymbolCandidates(vizTicker);
  for (const s of tries) if (known.has(s)) return { symbol: s, tried: s };
  return { symbol: null, tried: tries[0] ?? vizTicker.trim().toUpperCase() };
}

/** Every alert spelling of a viz ticker, best first (alertSymbolFor tries them in
 *  order; the price extension asks the alert price database for all of them). */
export function alertSymbolCandidates(vizTicker: string): string[] {
  const t = vizTicker.trim().toUpperCase();
  const tries: string[] = [];
  const listing = resolvePriceSymbol(t);
  if (/-[A-Z]{2}$/.test(listing)) tries.push(...fdsToAlertSymbols(listing));
  for (const y of yahooSymbolCandidates(t)) {
    tries.push(toAlertTicker(y));
    // A bare US share class written with a dot (BRK.B): Yahoo and FMP use a dash.
    if (/^[A-Z]+\.[A-Z]$/.test(y)) tries.push(y.replace(".", "-"));
  }
  tries.push(t);
  return [...new Set(tries)];
}
