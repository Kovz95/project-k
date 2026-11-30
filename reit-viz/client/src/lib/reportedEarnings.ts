// Earnings dates where the company actually REPORTED. The rule itself is
// pure and shared with the server: shared/reportedPrints.ts (read its header
// for what it does and why). This module adds the client loaders: FMP history
// via /api/earnings-history, and reportedEarningsDates(ticker) for every
// earnings-marker toggle and earnings study.

import { getTickerEvents } from "@/lib/dataService";
import { API_BASE } from "@/lib/queryClient";
import { reportedPrints, reportedPrintDates, leadingWorkbookDates, runIndices, dayNum, type EarningsHistoryRow, type ReportedPrint } from "@shared/reportedPrints";
export { reportedPrints, reportedPrintDates, leadingWorkbookDates, runIndices, dayNum };
export type { EarningsHistoryRow, ReportedPrint };


const histCache = new Map<string, Promise<EarningsHistoryRow[]>>();

/** FMP-backed history (dates + timing + surprise); [] without the key. */
export function fetchEarningsHistory(ticker: string): Promise<EarningsHistoryRow[]> {
  const key = ticker.toUpperCase();
  let p = histCache.get(key);
  if (!p) {
    p = (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/earnings-history/${encodeURIComponent(key)}`);
        if (!res.ok || !(res.headers.get("content-type") || "").includes("application/json")) return [];
        const j = await res.json();
        return Array.isArray(j?.rows) ? (j.rows as EarningsHistoryRow[]) : [];
      } catch { return []; }
    })();
    histCache.set(key, p);
  }
  return p;
}

/** Local today as YYYY-MM-DD. */
export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A plain symbol FMP could know (not a pair "A/B", basket id or formula). */
export const PLAIN_SYMBOL = /^[A-Z0-9][A-Z0-9.\-]{0,14}$/i;

/** The dates `ticker` reported earnings, ascending (workbook ∪ FMP, see top). */
export async function reportedEarningsDates(ticker: string): Promise<string[]> {
  const t = (ticker || "").trim().toUpperCase();
  if (!t) return [];
  const [ev, fmp] = await Promise.all([
    getTickerEvents(t).catch(() => ({} as Record<string, any>)),
    PLAIN_SYMBOL.test(t) ? fetchEarningsHistory(t) : Promise.resolve([] as EarningsHistoryRow[]),
  ]);
  return reportedPrintDates(Array.isArray(ev?.earnings) ? ev.earnings : [], fmp, todayIso());
}
