// Debounced Yahoo symbol search (GET /api/yahoo-search?q=) for ticker pickers
// (docs/charts-compare-stocks-plan.md C2). Same request the Sidebar's "Search Yahoo ticker" box makes.
import { useEffect, useRef, useState } from "react";

export interface YahooHit { symbol: string; name: string; exchange: string }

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
