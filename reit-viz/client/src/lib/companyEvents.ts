// Company event dates — earnings prints and ex-dividend dates — for every
// study that conditions on them (Event Lab Perf / Study / Sigma, Gap Analysis).
// The same checked lists the Charts markers draw (lib/reportedEarnings,
// lib/reportedExDividends), never the raw workbook lists: those go stale
// between refreshes and data parsed before 2026-11-30 carries spilled junk
// (a marker on every trading day Jun–Nov 2026 for DLR, prices read as 1900 dates).
import { reportedEarningsDates } from "./reportedEarnings";
import { reportedExDividendDates } from "./reportedExDividends";

export type CompanyEventKind = "earnings" | "ex_dividend";

/** Checked dates of one company event, ascending; [] on any failure. */
export function companyEventDates(ticker: string, kind: CompanyEventKind): Promise<string[]> {
  return (kind === "earnings" ? reportedEarningsDates(ticker) : reportedExDividendDates(ticker)).catch(() => []);
}

/** companyEventDates for many names (a few at a time), keyed by ticker. */
export async function companyEventDatesBy(tickers: readonly string[], kind: CompanyEventKind): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  const list = [...new Set(tickers)];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(8, list.length) }, async () => {
    while (next < list.length) {
      const t = list[next++];
      out[t] = await companyEventDates(t, kind);
    }
  }));
  return out;
}
