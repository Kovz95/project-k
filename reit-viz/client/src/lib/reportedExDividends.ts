// Ex-dividend dates that actually happened — what the Charts ex-dividend
// toggle draws (never the raw events.ex_dividend list).
//
// Two sources (checked 2026-11-30): the workbook's "Ex dividend dates" list
// and FMP's dividend history (/api/dividend-history, server/dividendHistory.ts).
// Where both cover a dividend they agree to the day (124 of 125 sampled; one
// 3 days apart). But:
//  - the workbook list goes stale between refreshes (ends ~Mar–Jun 2026), and
//    data parsed before the parser fix carries the 2026-11 spill (a stray
//    2026-06-30 / 07-01, daily runs, 1900 dates) — see reportedEarnings.ts;
//  - FMP is NOT safe to draw wherever it has a row: HR's 2017–22 FMP history
//    interleaves two dividend series (legacy HR + HTA through their merger),
//    where the workbook follows the one its own prices belong to.
// So the workbook leads where it has coverage, and FMP checks it and fills
// the rest.
//
// Rule (reportedExDates):
//  −1/0. The workbook list's leading ascending block (reportedEarnings
//     leadingWorkbookDates), minus RUNs of ≥ RUN_MIN dates chained less than
//     RUN_GAP_DAYS apart (spilled daily rows; specials sit a week or more apart,
//     e.g. HR 2022-07-05 / 07-13 / 07-21, so they survive).
//  1. A workbook date with an FMP ex-date within ±MATCH_DAYS is drawn (on
//     FMP's date — they are the same exchange-set day). Same-day pairs are
//     made first, then 1, 2, 3 days apart, so a near neighbour never steals
//     another date's exact match (IRM 2014-09-23 / 09-26).
//  2. A workbook date FMP doesn't confirm stands when it lies BETWEEN
//     confirmed workbook dates — spin-off distributions FMP doesn't list as
//     dividends (O 2021-11-15 Orion, WPC 2023-11-02 NLOP, VNO 2015-01-16 UE);
//     the spill only ever follows the real list — or where FMP has no row
//     (past or declared) within FMP_GAP_DAYS (before FMP's history, FMP gaps,
//     no FMP at all). Otherwise it's spill (the stray 2026-06-30 after the end).
//  3. FMP ex-dates nothing matched are drawn only OUTSIDE the span of the
//     workbook dates kept by 1–2: after it (the prints the stale list lacks)
//     and before it. Inside it the workbook is the authority (HR).
//  4. Only ex-dates on or before today.

import { getTickerEvents } from "@/lib/dataService";
import { API_BASE } from "@/lib/queryClient";
import { todayIso, PLAIN_SYMBOL } from "@/lib/reportedEarnings";

export type { DividendHistoryRow } from "@shared/reportedExDates";
import { reportedExDates, type DividendHistoryRow } from "@shared/reportedExDates";
export { reportedExDates };

const histCache = new Map<string, Promise<DividendHistoryRow[]>>();

/** FMP ex-dividend history; [] without the key / on failure. */
export function fetchDividendHistory(ticker: string): Promise<DividendHistoryRow[]> {
  const key = ticker.toUpperCase();
  let p = histCache.get(key);
  if (!p) {
    p = (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/dividend-history/${encodeURIComponent(key)}`);
        if (!res.ok || !(res.headers.get("content-type") || "").includes("application/json")) return [];
        const j = await res.json();
        return Array.isArray(j?.rows) ? (j.rows as DividendHistoryRow[]) : [];
      } catch { return []; }
    })();
    histCache.set(key, p);
  }
  return p;
}

/** The ex-dividend dates of `ticker`, ascending (workbook checked against FMP). */
export async function reportedExDividendDates(ticker: string): Promise<string[]> {
  const t = (ticker || "").trim().toUpperCase();
  if (!t) return [];
  const [ev, fmp] = await Promise.all([
    getTickerEvents(t).catch(() => ({} as Record<string, any>)),
    PLAIN_SYMBOL.test(t) ? fetchDividendHistory(t) : Promise.resolve([] as DividendHistoryRow[]),
  ]);
  return reportedExDates(Array.isArray(ev?.ex_dividend) ? ev.ex_dividend : [], fmp, todayIso());
}
