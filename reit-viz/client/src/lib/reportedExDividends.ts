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
//     FMP's date — they are the same exchange-set day).
//  2. A workbook date FMP doesn't confirm stands only where FMP has no row
//     (past or declared) within FMP_GAP_DAYS — before FMP's history, FMP gaps,
//     no FMP at all. Inside FMP coverage it's spill (the stray 2026-06-30).
//  3. FMP ex-dates nothing matched are drawn only OUTSIDE the span of the
//     workbook dates kept by 1–2: after it (the prints the stale list lacks)
//     and before it. Inside it the workbook is the authority (HR).
//  4. Only ex-dates on or before today.

import { getTickerEvents } from "@/lib/dataService";
import { API_BASE } from "@/lib/queryClient";
import { dayNum, leadingWorkbookDates, runIndices, todayIso, PLAIN_SYMBOL } from "@/lib/reportedEarnings";

export interface DividendHistoryRow {
  /** Ex-dividend date (YYYY-MM-DD). */
  date: string;
  dividend: number | null;
  frequency: string | null;
}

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

const MATCH_DAYS = 3;
const FMP_GAP_DAYS = 45;
const RUN_GAP_DAYS = 7;
const RUN_MIN = 3;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** The ex-dividend dates (see the rule above), ascending. `workbook` =
 *  events.ex_dividend as stored; `fmp` = /api/dividend-history rows;
 *  `today` = YYYY-MM-DD. Pure. */
export function reportedExDates(workbook: readonly unknown[], fmp: readonly DividendHistoryRow[], today: string): string[] {
  const wb = leadingWorkbookDates(workbook, today);
  const wbN = wb.map(dayNum);
  const junk = runIndices(wb, RUN_GAP_DAYS, RUN_MIN);
  const rows = [...new Set(fmp.filter((r) => r && typeof r.date === "string" && ISO.test(r.date) && r.date >= "1990-01-01").map((r) => r.date))].sort();
  const allN = rows.map(dayNum);
  const past = rows.filter((d) => d <= today);
  const pastN = past.map(dayNum);
  const usedF: boolean[] = new Array(past.length).fill(false);

  const kept: string[] = [];
  for (let i = 0; i < wb.length; i++) {
    if (junk.has(i)) continue;
    // 1: the nearest unused FMP ex-date within ±MATCH_DAYS confirms it.
    let best = -1;
    for (let j = 0; j < past.length; j++) {
      const d = Math.abs(pastN[j] - wbN[i]);
      if (!usedF[j] && d <= MATCH_DAYS && (best < 0 || d < Math.abs(pastN[best] - wbN[i]))) best = j;
    }
    if (best >= 0) { usedF[best] = true; kept.push(past[best]); continue; }
    // 2: unconfirmed — only where FMP has nothing near it.
    if (!allN.some((n) => Math.abs(n - wbN[i]) <= FMP_GAP_DAYS)) kept.push(wb[i]);
  }
  // 3: FMP fills outside the workbook's (kept) span.
  const sorted = [...kept].sort();
  const lo = sorted[0], hi = sorted[sorted.length - 1];
  const out = new Set(kept);
  for (let j = 0; j < past.length; j++) {
    if (usedF[j]) continue;
    if (!kept.length || past[j] < lo || past[j] > hi) out.add(past[j]);
  }
  return [...out].sort();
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
