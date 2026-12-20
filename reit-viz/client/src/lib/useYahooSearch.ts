// Debounced symbol search (GET /api/yahoo-search?q=, which keeps its old name) for ticker pickers
// (docs/charts-compare-stocks-plan.md C2). Same request the Sidebar's search box makes. The server answers from the
// price database (`source: "store"`), then FMP's hits for names the database doesn't hold yet (`source: "fmp"`;
// docs/one-price-source-plan.md step 5 part 4, step 8 part 3).
import { useEffect, useRef, useState } from "react";

export interface YahooHit { symbol: string; name: string; exchange: string; source?: "store" | "fmp" }

/** A hit FMP's search found that the price database doesn't hold yet (step 8 part 3). */
export const FMP_NEW_TITLE = "Not in the price database yet: opening it asks the store to keep FMP's prices for it";
/** The tag a search hit carries: where its prices come from, when not the price database. */
export function searchSourceTag(source: YahooHit["source"]): { label: string; title: string } | null {
  return source === "fmp" ? { label: "FMP", title: FMP_NEW_TITLE } : null;
}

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
