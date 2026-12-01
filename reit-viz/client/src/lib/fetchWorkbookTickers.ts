// Hand-written from call-site inference

export interface TickerMeta {
  ticker: string;
  name?: string;
  economy?: string;
  sector?: string;
  subsector?: string;
  industryGroup?: string;
  industry?: string;
  subindustry?: string;
  metrics?: string[];
  [key: string]: any;
}

// Server-side excluded ("workbook") tickers, fetched fresh each call so the
// hidden set stays current. Screeners and other consumers that load tickers
// through this helper inherit the exclusions (hidden from all tabs).
async function fetchExcludedWorkbook(): Promise<Set<string>> {
  try {
    const res = await fetch("/api/excluded-tickers/workbook");
    if (!res.ok) return new Set();
    const data = await res.json();
    return new Set((data.tickers ?? []).map((t: string) => String(t).toUpperCase()));
  } catch {
    return new Set();
  }
}

/** The workbook names minus the hidden ones, WITH the user's reclassifications applied —
 *  dataService getTickers() (cached there; it used to fetch /api/tickers itself, so ~20
 *  screeners grouped reclassified names under their workbook class). Dynamic import:
 *  queryClient re-exports this module, and dataService pulls in a large graph. */
export async function fetchWorkbookTickers(): Promise<TickerMeta[]> {
  const { getTickers } = await import("@/lib/dataService");
  const base = (await getTickers()) as TickerMeta[];
  const excluded = await fetchExcludedWorkbook();
  return excluded.size > 0
    ? base.filter((t) => !excluded.has(String(t.ticker).toUpperCase()))
    : base;
}
