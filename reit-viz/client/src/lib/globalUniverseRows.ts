// Universe › Global's rows (pages/GlobalUniverseExplorer.tsx): each listing with its next earnings and last report, the
// page's pasted tickers, its "Reported in the last N days" filter and its sort. Moved out of the page on 2026-12-26 as
// they stood, so the MCP connector's page run (global_universe) answers the rows the page shows.
import { overrideKeyFor } from "@/lib/classOverrideApply";
import { computeClassTaxonomy, type ClassTaxonomy } from "@/lib/classTaxonomy";
import { latestPrint, type AllPeriods } from "@/lib/fundamentalPeriods";
import { lastReportedFor, reportedCell, type LastReportedData } from "@/lib/lastReported";
import type { EarningsStatus } from "@/lib/earningsStatus";
import { isTagKey, tagColumnIdOf, tagValueOf } from "@/lib/tickerTagsCore";

/** Levels this dataset actually distinguishes: Bloomberg BICS has four (its Economy = Sector and Sub-Sector = Industry
 *  Group columns repeat), FactSet six. */
export function globalTaxonomyOf(records: any[]): ClassTaxonomy {
  const t0 = computeClassTaxonomy(records as any[]);
  const bics = (records as any[]).length > 0 && !t0.isVisible("economy") && !t0.isVisible("subsector");
  return bics ? computeClassTaxonomy((records as any[]).map((r) => ({ ...r, classSource: "bloomberg-bics" }))) : t0;
}

export function compareValues(a: any, b: any): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

/** The tickers pasted into the page's box: split on spaces, commas and semicolons, upper case. */
export function pastedTickersOf(text: string): Set<string> {
  const set = new Set<string>();
  for (const tok of text.split(/[\s,;]+/)) {
    const t = tok.trim().toUpperCase();
    if (t) set.add(t);
  }
  return set;
}

/** Each row with its next earnings (FMP's forward calendar) and its last report (FMP's actuals, the upload's last
 *  print for the tooltip), keyed as the page keys them: the workbook ticker an override reads, the row's id, its
 *  FactSet ticker. */
export function withReportCols(
  records: any[], statusFor: (ticker: string) => EarningsStatus | null, fundPeriods: AllPeriods | null,
  lastRep: LastReportedData | null, wbIndex: Parameters<typeof overrideKeyFor>[1],
): any[] {
  return records.map((r) => {
    const st = statusFor(String(r.ticker ?? ""));
    const earnStatus = st ? (st.confirmed === true ? "Confirmed" : st.confirmed === false ? "Projected" : "") : "";
    const wbT = overrideKeyFor(r, wbIndex).workbookTicker;
    let lp = null as ReturnType<typeof latestPrint>;
    if (fundPeriods && Object.keys(fundPeriods).length) {
      for (const k of [wbT, r.ticker, r.fdsTicker]) {
        if (k && (lp = latestPrint(fundPeriods, String(k)))) break;
      }
    }
    const c = reportedCell(lastReportedFor(lastRep, wbT, r.ticker, r.fdsTicker), lp);
    const rep = { reported: c.label, reportedDate: c.date, reportedTitle: c.title, reportedUploadBehind: c.uploadBehind };
    return st
      ? { ...r, nextEarnings: st.date, earnDays: st.days, earnTime: st.time, earnStatus, ...rep }
      : { ...r, nextEarnings: null, earnDays: null, earnTime: "", earnStatus, ...rep };
  });
}

/** The day a report must be on or after to pass "Reported in the last `days` days", counted back from today in New
 *  York (the US trading day); "" for 0 (any report on record). */
export function reportedCutoffOf(days: number): string {
  if (!days) return "";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export const passesReported = (r: any, cutoff: string): boolean => !!r.reportedDate && r.reportedDate >= cutoff;

/** The table's sort: a column, nulls last either way; Reported by its print day; a tag column by its value. */
export function sortGlobalRows<T>(rows: T[], sort: { key: string; dir: "asc" | "desc" }): T[] {
  const arr = rows.slice();
  const dir = sort.dir === "asc" ? 1 : -1;
  // Nulls sink to the BOTTOM regardless of direction (otherwise a
  // descending sort floats every "—" row above the real values).
  // Reported sorts by the print date, not the "2Q26" label.
  const sk = sort.key === "reported" ? "reportedDate" : sort.key;
  const tagId = isTagKey(sk) ? tagColumnIdOf(sk) : null;
  arr.sort((a: any, b: any) => {
    const av = tagId ? tagValueOf(a, tagId) ?? null : a[sk];
    const bv = tagId ? tagValueOf(b, tagId) ?? null : b[sk];
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    return compareValues(av, bv) * dir;
  });
  return arr;
}
