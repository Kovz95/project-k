// Symbol search over what the copy of the store holds (docs/one-price-source-plan.md step 5 part 4). With the price
// source switch on, /api/yahoo-search answers from the alert database's listings the copy holds and the series that
// aren't listings (indices, FX rates, crypto), spelled as Charts spells them (toChartSymbol), so a pick charts from
// the store. Yahoo's own hits for names the copy doesn't hold follow, marked `source: "yahoo"`: their prices still
// come from Yahoo until step 8.
//
// With Yahoo off (step 8 part 3), FMP's search finds the names the copy doesn't hold instead (fmpSearch), marked
// `source: "fmp"`, in FMP's spelling: opening one asks the store to keep it (keep.ts).
import { toChartSymbol } from "../../shared/alertSymbols";
import { yahooSpelling } from "./hub";

export interface SearchHit { symbol: string; name: string; exchange: string; source: "store" | "yahoo" | "fmp" }

/** FMP's symbol search, then its name search (`/stable/search-symbol`, `/stable/search-name`): up to `limit` hits not
 *  held (`isHeld`), symbol hits first. A search FMP refuses or fails adds nothing. */
export async function fmpSearch(
  q: string, key: string, isHeld: (symbol: string) => boolean,
  opts: { fetchFn?: typeof fetch; limit?: number } = {},
): Promise<SearchHit[]> {
  const fetchFn = opts.fetchFn ?? fetch;
  const limit = opts.limit ?? 5;
  if (!key || !q.trim()) return [];
  const ask = async (kind: "symbol" | "name"): Promise<any[]> => {
    try {
      const r = await fetchFn(`https://financialmodelingprep.com/stable/search-${kind}?query=${encodeURIComponent(q.trim())}&limit=10&apikey=${encodeURIComponent(key)}`);
      if (!r.ok) return [];
      const j: any = await r.json();
      return Array.isArray(j) ? j : []; // FMP's refusals are objects ({ "Error Message": … })
    } catch {
      return [];
    }
  };
  const [bySymbol, byName] = await Promise.all([ask("symbol"), ask("name")]);
  const out: SearchHit[] = [];
  const seen = new Set<string>();
  for (const it of [...bySymbol, ...byName]) {
    const symbol = String(it?.symbol ?? "").trim().toUpperCase();
    if (!symbol || seen.has(symbol) || isHeld(symbol)) continue;
    seen.add(symbol);
    out.push({ symbol, name: String(it?.name ?? ""), exchange: String(it?.exchange ?? it?.exchangeShortName ?? ""), source: "fmp" });
    if (out.length >= limit) break;
  }
  return out;
}

export interface SearchListing { symbol: string; name: string; exchange: string; isin?: string; marketValue?: number }

/** The series' names, by store symbol (FX rates and crypto are named from their spelling). */
const SERIES_NAMES: Record<string, string> = {
  "^GSPC": "S&P 500 index", "^TNX": "US 10-year Treasury yield", "^VIX": "CBOE Volatility Index",
  VXX: "iPath S&P 500 VIX Short-Term Futures ETN", BTCUSD: "Bitcoin in US dollars", ETHUSD: "Ethereum in US dollars",
};

/** A held series as Charts asks for it: its Yahoo spelling and name. An FX rate held as USDJPY is offered both ways,
 *  `JPY=X` (USD/JPY) and `JPYUSD=X` (JPY/USD), the spelling ADV asks for. */
export function seriesHits(held: string[]): SearchHit[] {
  const out: SearchHit[] = [];
  for (const s of held) {
    const usdx = /^USD([A-Z]{3})$/.exec(s), xusd = /^([A-Z]{3})USD$/.exec(s);
    if (usdx) {
      out.push({ symbol: `${usdx[1]}=X`, name: `USD/${usdx[1]} exchange rate`, exchange: "FX", source: "store" });
      out.push({ symbol: `${usdx[1]}USD=X`, name: `${usdx[1]}/USD exchange rate`, exchange: "FX", source: "store" });
    } else if (xusd && !SERIES_NAMES[s]) {
      out.push({ symbol: `${s}=X`, name: `${xusd[1]}/USD exchange rate`, exchange: "FX", source: "store" });
    } else {
      out.push({ symbol: yahooSpelling(s), name: SERIES_NAMES[s] ?? s, exchange: s.startsWith("^") ? "Index" : /USD$/.test(s) ? "Crypto" : "NYSE Arca", source: "store" });
    }
  }
  return out;
}

/** How well a hit matches: 0 best, null none. Symbol (either spelling) exact, an ISIN exact, symbol prefix, name
 *  prefix, a name word's prefix, then symbol or name containing it. */
function rank(q: string, symbol: string, alt: string, name: string, isin = ""): number | null {
  const Q = q.toUpperCase(), n = name.toUpperCase();
  const base = (s: string) => s.replace(/^\^/, "").replace(/[.=-].*$/, "");
  if (symbol === Q || alt === Q || (isin && isin.toUpperCase() === Q)) return 0;
  if (base(symbol) === Q || base(alt) === Q) return 1;
  if (symbol.startsWith(Q) || alt.startsWith(Q)) return 2;
  if (n.startsWith(Q)) return 3;
  if (n.split(/[\s/&.,()-]+/).some((w) => w.startsWith(Q))) return 4;
  if (Q.length >= 2 && (symbol.includes(Q) || n.includes(Q))) return 5;
  return null;
}

/** The store's hits for `q`: held listings (charted under toChartSymbol's spelling; bigger companies first on a tie)
 *  and held series, at most `limit`. */
export function searchStore(q: string, listings: SearchListing[], isHeld: (symbol: string) => boolean, series: SearchHit[], limit = 10): SearchHit[] {
  const query = q.trim();
  if (!query) return [];
  const scored: Array<{ hit: SearchHit; r: number; mv: number }> = [];
  for (const l of listings) {
    if (!l.symbol || !isHeld(l.symbol)) continue;
    const c = toChartSymbol(l.symbol, l.exchange, l.isin ?? "");
    const symbol = c.kind === "symbol" ? c.symbol : l.symbol;
    const r = rank(query, symbol, l.symbol.toUpperCase(), l.name || "", l.isin);
    if (r !== null) scored.push({ hit: { symbol, name: l.name || "", exchange: l.exchange || "", source: "store" }, r, mv: l.marketValue ?? 0 });
  }
  for (const h of series) {
    const r = rank(query, h.symbol, h.symbol.replace(/=X$/, ""), h.name);
    if (r !== null) scored.push({ hit: h, r, mv: Infinity });
  }
  scored.sort((a, b) => a.r - b.r || b.mv - a.mv || a.hit.symbol.localeCompare(b.hit.symbol));
  const seen = new Set<string>(), out: SearchHit[] = [];
  for (const s of scored) {
    if (seen.has(s.hit.symbol)) continue;
    seen.add(s.hit.symbol);
    out.push(s.hit);
    if (out.length >= limit) break;
  }
  return out;
}
