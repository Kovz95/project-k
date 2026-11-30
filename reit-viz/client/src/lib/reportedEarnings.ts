// Earnings dates where the company actually REPORTED — the one list every
// earnings-marker toggle draws (Charts markers + FY boundary lines, Valuation
// Workbench, Premium / Discount).
//
// Two sources, neither good enough alone (checked on prod 2026-11-30, 76 names):
//  - the workbook's "Earnings report dates" (events.earnings): the vendor's
//    announcement dates — 94% identical to FMP's where both exist — but the
//    list goes stale between workbook refreshes (every name was missing its
//    last two prints) and an upload can carry junk: the 2026-11 FactSet sheet
//    had spilled market data read as dates (DLR got every trading day Jun–Nov
//    2026). The parser no longer reads it (scripts/parse-workbook.py
//    event_dates_from_cells); data parsed before that fix keeps it until the
//    next upload, so this rule must not trust an unconfirmed workbook date.
//  - FMP's per-symbol history (/api/earnings-history): fresh, but it has gaps
//    (CDP 2020–21), and its rows WITHOUT an estimate are weak: some names'
//    older rows sit on the fiscal QUARTER END (CDP 2013–18), others on a filing
//    date weeks off the release (PECO, INVH).
//
// Rule (reportedPrintDates):
//  −1. The workbook list counts only up to its first step BACK in time: it is
//     stored in sheet column order (prints written left to right, ascending —
//     every parser since the fix also sorts), and the spilled data that
//     followed the real list began with a value that went backwards (a price
//     read as a 1900 date, then the next spilled row).
//  0. Workbook dates in a RUN (≥ RUN_MIN chained < MIN_GAP_DAYS apart) are
//     junk, not prints — real prints are ~90 days apart — and never count.
//  1. A workbook date with an FMP report (estimate present) within ±MATCH_DAYS
//     is a print, drawn on the workbook's date.
//  2. A weak FMP row confirms the nearest workbook date within ±WEAK_MATCH_DAYS;
//     a quarter-end one only the first in the PERIOD_END_LAG_DAYS after it.
//  3. An FMP row no workbook date matched is a print on FMP's date (the prints
//     after the workbook list goes stale, the years before it starts) — except
//     a quarter-end stamp, which is never drawn by itself.
//  4. A workbook date nothing confirmed still counts where FMP has no report
//     within FMP_GAP_DAYS (before FMP's history, FMP gaps, no FMP at all).
//  5. Reported only: on or before today, and FMP rows need actuals — except a
//     scheduled row from the last ACTUALS_LAG_DAYS whose actuals haven't landed.
//  6. One marker per print: nothing within MIN_GAP_DAYS of a kept date
//     (confirmed dates win, then FMP-only, then workbook-only).

import { getTickerEvents } from "@/lib/dataService";
import { API_BASE } from "@/lib/queryClient";

export interface EarningsHistoryRow {
  date: string;
  time: "bmo" | "amc" | "" | null;
  epsActual: number | null;
  epsEstimated: number | null;
  revenueActual: number | null;
  revenueEstimated: number | null;
}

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

const MATCH_DAYS = 10;
const WEAK_MATCH_DAYS = 45;
const PERIOD_END_LAG_DAYS = 60;
const FMP_GAP_DAYS = 45;
const ACTUALS_LAG_DAYS = 45;
const MIN_GAP_DAYS = 21;
const RUN_MIN = 3;
const MIN_DATE = "1990-01-01";
const QUARTER_ENDS = new Set(["03-31", "06-30", "09-30", "12-31"]);
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Days since the epoch for a YYYY-MM-DD (UTC). */
export const dayNum = (iso: string): number => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86400000);

/** A workbook event date (YYYY-MM-DD or M/D/YYYY) → YYYY-MM-DD, else null. */
function normalizeWorkbookDate(d: unknown): string | null {
  const s = String(d ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
}

/** A workbook event list (events.earnings / events.ex_dividend) as stored →
 *  its leading ascending block (rule −1 below), kept to 1990..today. */
export function leadingWorkbookDates(workbook: readonly unknown[], today: string): string[] {
  const lead: string[] = [];
  for (const v of workbook) {
    const d = normalizeWorkbookDate(v);
    if (!d) continue;
    if (lead.length && d <= lead[lead.length - 1]) break;
    lead.push(d);
  }
  return lead.filter((d) => d >= MIN_DATE && d <= today);
}

/** Indices of dates (sorted) in a run: ≥ minRun chained < gapDays apart. */
export function runIndices(dates: readonly string[], gapDays: number, minRun: number): Set<number> {
  const n = dates.map(dayNum);
  const out = new Set<number>();
  for (let s = 0; s < n.length;) {
    let e = s;
    while (e + 1 < n.length && n[e + 1] - n[e] < gapDays) e++;
    if (e - s + 1 >= minRun) for (let k = s; k <= e; k++) out.add(k);
    s = e + 1;
  }
  return out;
}

/** The dates a name reported earnings (see the rule above), ascending.
 *  `workbook` = events.earnings as stored; `fmp` = /api/earnings-history rows;
 *  `today` = YYYY-MM-DD (nothing after it is returned). Pure. */
export function reportedPrintDates(workbook: readonly unknown[], fmp: readonly EarningsHistoryRow[], today: string): string[] {
  return reportedPrints(workbook, fmp, today).map((p) => p.date);
}

/** One print the rule kept. `date` = the marker date (the workbook's when a
 *  workbook date was confirmed). `fmp` = the FMP row behind it, if any;
 *  `weak` = that row has no estimate (a filing date / period-end stamp — its
 *  own date is not the release, so only its numbers are worth using). */
export interface ReportedPrint { date: string; fmp: EarningsHistoryRow | null; weak: boolean }

/** reportedPrintDates with the FMP row behind each print (ascending). Pure. */
export function reportedPrints(workbook: readonly unknown[], fmp: readonly EarningsHistoryRow[], today: string): ReportedPrint[] {
  const todayN = dayNum(today);
  // −1: the leading ascending block of the list as stored.
  const wb = leadingWorkbookDates(workbook, today);
  const wbN = wb.map(dayNum);
  const reported = fmp
    .filter((r) => r && typeof r.date === "string" && ISO.test(r.date) && r.date >= MIN_DATE && r.date <= today)
    .filter((r) => r.epsActual != null || r.revenueActual != null || (r.epsEstimated != null && todayN - dayNum(r.date) <= ACTUALS_LAG_DAYS))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const isWeak = (r: EarningsHistoryRow) => r.epsEstimated == null;
  const isPeriodEnd = (r: EarningsHistoryRow) => isWeak(r) && QUARTER_ENDS.has(r.date.slice(5));

  // 0: runs of closely spaced workbook dates are junk — out of play from the start.
  const used: boolean[] = new Array(wb.length).fill(false);
  for (const k of runIndices(wb, MIN_GAP_DAYS, RUN_MIN)) used[k] = true;
  /** Nearest unused workbook date with lo ≤ (date − n) ≤ hi, or −1. */
  const nearest = (n: number, lo: number, hi: number): number => {
    let best = -1;
    for (let i = 0; i < wb.length; i++) {
      const d = wbN[i] - n;
      if (!used[i] && d >= lo && d <= hi && (best < 0 || Math.abs(d) < Math.abs(wbN[best] - n))) best = i;
    }
    return best;
  };
  const confirmed: ReportedPrint[] = [];
  const fmpOnly: ReportedPrint[] = [];
  // 1 + 3: FMP reports (estimate present) first — they carry the release date.
  for (const r of reported) {
    if (isWeak(r)) continue;
    const i = nearest(dayNum(r.date), -MATCH_DAYS, MATCH_DAYS);
    if (i >= 0) { used[i] = true; confirmed.push({ date: wb[i], fmp: r, weak: false }); } else fmpOnly.push({ date: r.date, fmp: r, weak: false });
  }
  // 2 + 3: then weak rows (filing dates, period-end stamps).
  for (const r of reported) {
    if (!isWeak(r)) continue;
    const pe = isPeriodEnd(r);
    const i = pe ? nearest(dayNum(r.date), 1, PERIOD_END_LAG_DAYS) : nearest(dayNum(r.date), -WEAK_MATCH_DAYS, WEAK_MATCH_DAYS);
    if (i >= 0) { used[i] = true; confirmed.push({ date: wb[i], fmp: r, weak: true }); } else if (!pe) fmpOnly.push({ date: r.date, fmp: r, weak: true });
  }
  // 4: an unconfirmed workbook date stands only where FMP has no report near it.
  const fmpN = reported.filter((r) => !isPeriodEnd(r)).map((r) => dayNum(r.date));
  const wbOnly: ReportedPrint[] = wb.filter((_, i) => !used[i] && !fmpN.some((n) => Math.abs(n - wbN[i]) <= FMP_GAP_DAYS)).map((date) => ({ date, fmp: null, weak: false }));
  // 6: one marker per print.
  const kept: number[] = [];
  const out: ReportedPrint[] = [];
  for (const p of [...confirmed, ...fmpOnly, ...wbOnly]) {
    const n = dayNum(p.date);
    if (kept.some((k) => Math.abs(k - n) < MIN_GAP_DAYS)) continue;
    kept.push(n);
    out.push(p);
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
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
