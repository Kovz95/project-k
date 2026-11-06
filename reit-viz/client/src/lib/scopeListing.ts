// Global rows as a run should see them: the listing symbol (HSBA-GB) in `.ticker`
// instead of the row id (054052), so results, chips and alerts all show a listing
// and every loader gets a symbol it can price. Workbook names keep their ticker.
import { mergeScopePool, scopeLabel, type ScopeRow } from "@/lib/groupScope";

export interface ListingRow extends ScopeRow {
  /** Global file id, when `.ticker` was swapped for the listing. */
  rowId?: string;
  /** Not in the workbook: Yahoo price and volume only. */
  priceOnly?: boolean;
}

export function toListingRow(row: ScopeRow): ListingRow {
  if (row.inWorkbook) return row;
  const label = scopeLabel(row);
  return { ...row, ticker: label, name: row.name ?? label, rowId: row.ticker, priceOnly: true };
}

/** Workbook names as they are, everything else as a price-only listing. */
export function listingPool(workbook: ScopeRow[], global: ScopeRow[], excluded?: Set<string>): ListingRow[] {
  const merged = mergeScopePool("global", workbook, global);
  const kept = excluded && excluded.size > 0
    ? merged.filter((r) => r.inWorkbook || !excluded.has(String(r.ticker).toUpperCase()))
    : merged;
  return kept.map(toListingRow);
}

/** Typed symbols saved before listings: row ids become their listing. */
export function manualToListing(manual: Set<string>, pool: ListingRow[]): Set<string> {
  if (manual.size === 0) return manual;
  const byId = new Map<string, string>();
  for (const r of pool) if (r.rowId) byId.set(r.rowId, r.ticker);
  return new Set([...manual].map((m) => byId.get(m) ?? m));
}

/** Tickers that have Yahoo price and volume only. */
export function priceOnlySet(rows: ListingRow[]): Set<string> {
  const s = new Set<string>();
  for (const r of rows) if (r.priceOnly) s.add(r.ticker);
  return s;
}

/** The N largest by market cap. Only ever a user's choice. */
export function topByMarketCap<T extends ScopeRow>(rows: T[], n: number | null): T[] {
  if (n == null || n <= 0 || rows.length <= n) return rows;
  return [...rows].sort((a, b) => (b.marketCapMM ?? -1) - (a.marketCapMM ?? -1)).slice(0, n);
}
