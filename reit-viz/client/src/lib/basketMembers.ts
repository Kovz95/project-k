// Basket members drawn from the Global Universe. A member is stored as a symbol
// the price layer can use (HSBA-GB, not the row id 054052); baskets saved earlier
// with row ids keep working because the server translates them.
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { displaySymbolOf } from "@shared/priceSymbol";
import { basketOutsiderRows, type ScopeRow } from "@/lib/groupScope";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { scopeSymbolOf as basketSymbolOf } from "@/lib/scopeResolve";

export { basketSymbolOf };

/** Basket members with no workbook row. Pages that filter the workbook by a basket
 *  would drop these without a word. */
export function basketOutsiders(members: Set<string> | null | undefined, workbook: { ticker: string }[]): string[] {
  if (!members) return [];
  const wb = new Set(workbook.map((t) => String(t.ticker).toUpperCase()));
  return [...members].filter((t) => !wb.has(t));
}

/** Rows for a selected basket's members outside the workbook and the pool. A page
 *  adds these to its run, price only. `workbook` is the whole workbook, so a name
 *  the universe filter hides doesn't come back as an outsider. */
export function useBasketOutsiders(
  members: Set<string> | null | undefined,
  workbook: { ticker: string }[],
  pool: ScopeRow[],
): ScopeRow[] {
  const { metas, hidden, delisted } = useGlobalUniverse();
  // A delisted member stays in the basket (priced up to its last bar), under its own name.
  const named = useMemo(() => (delisted?.length ? [...metas, ...delisted] : metas), [metas, delisted]);
  return useMemo(
    () => basketOutsiderRows(members, workbook, pool, named as ScopeRow[], hidden as ScopeRow[] | undefined),
    [members, workbook, pool, named, hidden],
  );
}

/** Symbols for a list of rows, deduped, with the rows that have none. */
export function basketSymbolsOf(rows: ScopeRow[]): { symbols: string[]; skipped: ScopeRow[] } {
  const symbols = new Set<string>();
  const skipped: ScopeRow[] = [];
  for (const r of rows) {
    const s = basketSymbolOf(r);
    if (s) symbols.add(s);
    else skipped.push(r);
  }
  return { symbols: [...symbols], skipped };
}

/** A picker pool whose `ticker` is already the stored symbol, so search rows and
 *  bulk adds show and save listings. `globalId` keeps the row id. */
export function withBasketSymbols<T extends ScopeRow>(rows: T[]): (T & { globalId: string })[] {
  const out: (T & { globalId: string })[] = [];
  for (const r of rows) {
    const s = basketSymbolOf(r);
    if (s) out.push({ ...r, ticker: s, globalId: String(r.ticker) });
  }
  return out;
}

/** Row id → listing, so a basket saved with ids still reads as listings. */
export function listingLabels(rows: ScopeRow[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of rows) {
    const label = displaySymbolOf(r);
    if (label !== r.ticker) out.set(String(r.ticker).toUpperCase(), label);
  }
  return out;
}

export interface BasketCoverage {
  requested: number;
  workbook: number;
  yahoo: string[];
  unpriced: string[];
  pending: string[];
  weightNote: string | null;
}

export async function fetchBasketCoverage(basket: {
  tickers: string[];
  weighting?: string;
}): Promise<BasketCoverage> {
  const res = await fetch("/api/basket/coverage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ basket: { tickers: basket.tickers, weighting: basket.weighting } }),
  });
  if (!res.ok) throw new Error(`coverage ${res.status}`);
  return res.json();
}

/** Keeps asking while cold names are still being fetched. */
export function useBasketCoverage(basket: { tickers: string[]; weighting?: string } | null | undefined, enabled = true) {
  return useQuery({
    queryKey: ["basket-coverage", basket?.tickers.join(","), basket?.weighting],
    queryFn: () => fetchBasketCoverage(basket!),
    enabled: enabled && !!basket?.tickers.length,
    staleTime: 60_000,
    refetchInterval: (q) => ((q.state.data?.pending.length ?? 0) > 0 ? 5_000 : false),
  });
}

/** One line a person can act on, or null when everything priced from the workbook. */
export function coverageLine(c: BasketCoverage): string | null {
  const priced = c.workbook + c.yahoo.length;
  const parts: string[] = [];
  if (c.yahoo.length) parts.push(`${c.yahoo.length} price-only from the alert price store, price return in local currency`);
  if (c.pending.length) parts.push(`${c.pending.length} still loading`);
  if (c.unpriced.length) parts.push(`${c.unpriced.length} could not be priced`);
  if (!parts.length) return null;
  return `Priced ${priced} of ${c.requested}. ${parts.join(", ")}.`;
}
