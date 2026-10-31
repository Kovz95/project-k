/**
 * Fundamentals health for Series Health (plan P10): per uploaded company, is
 * the sheet BEHIND the company's reporting (FMP lists an earnings date after
 * the last print on file), is its last period more than a quarter old, and
 * which rows went blank in the latest period. Earnings dates come from the
 * same cached FMP history the Earnings Reaction / projection use.
 */
import { loadEarningsHistory } from "../earningsHistory";
import { listTables, readTable, type PeriodTable } from "./store";

export interface CompanyHealth {
  ticker: string;
  /** latest period on file (any cadence) */
  lastPeriod: string | null;
  lastPeriodEnd: string | null;
  /** its report date from the sheet, or null when the sheet has none */
  lastPrint: string | null;
  /** days since the last print (or since the period end + 45 when no report date) */
  ageDays: number | null;
  /** FMP: the most recent earnings date on or before today, and the next one after */
  lastEarnings: string | null;
  nextEarnings: string | null;
  /** a quarter has been reported (FMP) that the sheet does not carry yet */
  behind: boolean;
  /** last period end is more than ~2 quarters back */
  stale: boolean;
  /** rows blank in the latest quarter that had a value in one of the 4 quarters before */
  rowsMissingLatest: string[];
  quarters: number;
  years: number;
}

export interface FundamentalsHealth {
  checkedAt: string;
  companies: CompanyHealth[];
  behind: string[];
  stale: string[];
}

const addDays = (iso: string, d: number) => new Date(new Date(iso + "T00:00:00Z").getTime() + d * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);

export function companyHealth(table: PeriodTable, earningsDates: string[], today: string): CompanyHealth {
  const all = [...table.periods.Q, ...table.periods.FY].sort((a, b) => a.end.localeCompare(b.end));
  const last = all[all.length - 1] ?? null;
  // the latest print = the latest report date on file, else the latest period end + a typical lag
  const prints = all.map((p) => p.reported).filter((d): d is string => !!d).sort();
  const lastPrint = prints[prints.length - 1] ?? null;
  const asOf = lastPrint ?? (last ? addDays(last.end, 45) : null);
  const past = earningsDates.filter((d) => d <= today).sort();
  const future = earningsDates.filter((d) => d > today).sort();
  const lastEarnings = past[past.length - 1] ?? null;
  // behind: an earnings date later than the last print (allowing a few days of slack for same-day timing)
  const behind = !!asOf && !!lastEarnings && lastEarnings > addDays(asOf, 3);
  const stale = !!last && daysBetween(last.end, today) > 190;
  const q = table.periods.Q;
  const rowsMissingLatest: string[] = [];
  if (q.length) {
    const li = q.length - 1;
    for (const row of table.order) {
      const arr = table.values[row]?.Q;
      if (!arr || arr[li] != null) continue;
      if (arr.slice(Math.max(0, li - 4), li).some((v) => v != null)) rowsMissingLatest.push(row);
    }
  }
  return {
    ticker: table.ticker,
    lastPeriod: last?.label ?? null, lastPeriodEnd: last?.end ?? null, lastPrint,
    ageDays: asOf ? daysBetween(asOf, today) : null,
    lastEarnings, nextEarnings: future[0] ?? null,
    behind, stale, rowsMissingLatest, quarters: q.length, years: table.periods.FY.length,
  };
}

export async function fundamentalsHealth(dataDir: string, today = new Date().toISOString().slice(0, 10)): Promise<FundamentalsHealth> {
  const companies: CompanyHealth[] = [];
  for (const t of listTables(dataDir)) {
    const table = readTable(dataDir, t);
    if (!table) continue;
    let dates: string[] = [];
    try { dates = (await loadEarningsHistory(t)).rows.map((r) => r.date).filter(Boolean); } catch { /* no key / offline: no behind check */ }
    companies.push(companyHealth(table, dates, today));
  }
  companies.sort((a, b) => a.ticker.localeCompare(b.ticker));
  return { checkedAt: new Date().toISOString(), companies, behind: companies.filter((c) => c.behind).map((c) => c.ticker), stale: companies.filter((c) => c.stale).map((c) => c.ticker) };
}
