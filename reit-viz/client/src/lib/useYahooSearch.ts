// Debounced Yahoo symbol search (GET /api/yahoo-search?q=) for ticker pickers
// (docs/charts-compare-stocks-plan.md C2). Same request the Sidebar's "Search Yahoo ticker" box makes.
// With the price source switch on, the server answers from the price database first (`source: "store"`), then
// Yahoo's hits for names the database doesn't hold (`source: "yahoo"`; docs/one-price-source-plan.md step 5 part 4).
import { useEffect, useRef, useState } from "react";

export interface YahooHit { symbol: string; name: string; exchange: string; source?: "store" | "yahoo" }

/** The tag on a hit the price database doesn't hold, while the database answers search. */
export const YAHOO_ONLY_TITLE = "Not in the price database: its prices come from Yahoo";

export function useYahooSearch(query: string, enabled = true, delayMs = 220): { results: YahooHit[]; searching: boolean } {
  const [results, setResults] = useState<YahooHit[]>([]);
  const [searching, setSearching] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    const q = query.trim();
    if (!enabled || !q) { abort.current?.abort(); setResults([]); setSearching(false); return; }
    setSearching(true);
    const t = setTimeout(() => {
      abort.current?.abort();
      const ctrl = new AbortController();
      abort.current = ctrl;
      fetch(`/api/yahoo-search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : { results: [] }))
        .then((j) => { setResults(Array.isArray(j?.results) ? j.results : []); setSearching(false); })
        .catch((e) => { if (e?.name !== "AbortError") { setResults([]); setSearching(false); } });
    }, delayMs);
    return () => clearTimeout(t);
  }, [query, enabled, delayMs]);
  useEffect(() => () => abort.current?.abort(), []);
  return { results, searching };
}
