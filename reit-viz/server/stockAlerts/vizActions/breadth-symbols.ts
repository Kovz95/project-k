// viz tickers → alert-database symbols, for Breadth's universes
// (docs/breadth-universe-plan.md §3). Not listed in vizActions/index.ts: the
// bridge exposes every function an action module exports, and this isn't one.
import { yahooSymbolCandidates } from "../../yahooPrices";
import { toAlertTicker } from "@shared/alertSymbols";

/**
 * The alert symbol for a viz ticker, or null when the alert database has none.
 * The chain Charts uses to price a name (the Global Universe alias, a retired
 * ticker's successor, Yahoo's spelling for the country: INVE.B-SE → INVE-B.ST),
 * then the alert app's own spelling of a Yahoo symbol (.RO → .BU, -UN.TO →
 * -UT.TO). Each Yahoo candidate is tried in order, then the ticker as it stands.
 * `tried` is the first spelling looked up, for the page's "not found" list.
 */
export function alertSymbolFor(vizTicker: string, known: Set<string>): { symbol: string | null; tried: string } {
  const t = vizTicker.trim().toUpperCase();
  const tries: string[] = [];
  for (const y of yahooSymbolCandidates(t)) {
    tries.push(toAlertTicker(y));
    // A bare US share class written with a dot (BRK.B): Yahoo and FMP use a dash.
    if (/^[A-Z]+\.[A-Z]$/.test(y)) tries.push(y.replace(".", "-"));
  }
  tries.push(t);
  for (const s of tries) if (known.has(s)) return { symbol: s, tried: s };
  return { symbol: null, tried: tries[0] ?? t };
}
