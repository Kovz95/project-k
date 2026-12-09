// The day each workbook name's valuations are from, for the as-of chips and
// tooltips (docs/live-valuation-plan.md §4.4; logic in shared/valuationAsOf.ts).
// One read per page load, again every 30 minutes and when the window is focused,
// so a tab open across the nightly price update shows the new dates.
import { useQuery } from "@tanstack/react-query";
import { API_BASE, queryClient } from "@/lib/queryClient";
import type { ValuationAsOf } from "@shared/valuationAsOf";

export {
  asOfCsvCols, asOfDetail, asOfFor, asOfText, EV_HELD_WHY, heldFromTime, isHeldEv, olderThanRest, shortDay, summarizeAsOf, valuationKind, valuationTitle,
  type AsOfSummary, type TickerAsOf, type ValuationAsOf,
} from "@shared/valuationAsOf";

const KEY = ["/api/valuation-asof"];

async function read(): Promise<ValuationAsOf | null> {
  try {
    const r = await fetch(`${API_BASE || ""}/api/valuation-asof`);
    const j = r.ok ? await r.json() : null;
    return j && typeof j.tickers === "object" ? (j as ValuationAsOf) : null;
  } catch {
    return null; // an older server: no chip rather than an error
  }
}

const OPTIONS = { queryKey: KEY, queryFn: read, staleTime: 10 * 60_000, refetchInterval: 30 * 60_000, refetchOnWindowFocus: true, retry: false } as const;

/** The active data mode's as-of dates; null until read (or on an older server). */
export function useValuationAsOf(): ValuationAsOf | null {
  // The app's client explicitly: the Stock Alerts section has its own.
  return useQuery<ValuationAsOf | null>(OPTIONS, queryClient).data ?? null;
}

/** Outside React (CSV exports). */
export const loadValuationAsOf = (): Promise<ValuationAsOf | null> => queryClient.fetchQuery(OPTIONS).catch(() => null);
