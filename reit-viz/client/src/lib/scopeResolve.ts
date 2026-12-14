// A saved group scope (a wall's source, an alert's universe) resolved to symbols.
// Pure and React-free: the nightly alert worker runs it too.
import { deserializeClassFilters } from "@/lib/classFilterCore";
import { applyScope, hasScopeFilters, mergeScopePool, type ScopeRow, type ScopeSelection, type ScopeSource } from "@/lib/groupScope";
import { priceSymbolOf } from "@shared/priceSymbol";
import type { AlertUniverse } from "@shared/alerts";

export interface SavedScope {
  source: ScopeSource;
  filters: Record<string, string[]>;
  nations?: string[];
  exchanges?: string[];
  limit?: number | null;
  /** Typed names (docs/global-blank-start-plan.md P4): they join the group, and
   *  with no group they ARE the scope. Absent on older saves. */
  manual?: string[];
}

/** What to store or fetch for a row. A workbook name keeps its workbook ticker. */
export function scopeSymbolOf(row: ScopeRow): string | null {
  if (row.inWorkbook) return String(row.ticker).toUpperCase();
  return priceSymbolOf(row);
}

/** Basket member → its row, for every spelling a basket may hold: a workbook
 *  ticker, a Global listing's symbol (HSBA-GB), or the row id older saves used
 *  (054052). Workbook rows win, as in mergeScopePool, and a Global spelling of a
 *  workbook name reads the workbook row. Pass rows with overrides applied. */
export function memberRowLookup(workbook: ScopeRow[], global: ScopeRow[]): Map<string, ScopeRow> {
  const out = new Map<string, ScopeRow>();
  const put = (k: unknown, r: ScopeRow) => {
    const s = String(k ?? "").trim().toUpperCase();
    if (s && !out.has(s)) out.set(s, r);
  };
  const wb = mergeScopePool("workbook", workbook, global);
  for (const r of wb) put(r.ticker, r);
  for (const g of global) {
    const hit = out.get(String(g.ticker).toUpperCase()) ?? (g.fdsTicker ? out.get(String(g.fdsTicker).toUpperCase()) : undefined);
    const row = hit?.inWorkbook ? hit : g;
    put(priceSymbolOf(g), row);
    put(g.ticker, row);
    put(g.fdsTicker, row);
  }
  return out;
}

export function selectionOf(s: SavedScope): ScopeSelection {
  return {
    filters: deserializeClassFilters(s.filters as any) as any,
    nations: new Set(s.nations ?? []),
    exchanges: new Set(s.exchanges ?? []),
    manual: new Set((s.manual ?? []).map((m) => String(m).toUpperCase())),
    limit: s.limit ?? null,
    // A saved scope always starts blank: nothing picked = no names.
    start: "blank",
  };
}

/** Member rows, each with its symbol. No group and no typed names means no names,
 *  not the whole universe: an unfinished wall must not become 9,414 tiles. Typed
 *  names alone are the scope; with a group they join it. */
export function resolveSavedScope(s: SavedScope, workbook: ScopeRow[], global: ScopeRow[]): (ScopeRow & { symbol: string })[] {
  const sel = selectionOf(s);
  if (!hasScopeFilters(sel) && sel.manual.size === 0) return [];
  const out: (ScopeRow & { symbol: string })[] = [];
  for (const r of applyScope(mergeScopePool(s.source, workbook, global), sel)) {
    const symbol = scopeSymbolOf(r);
    if (symbol) out.push({ ...r, symbol: symbol.toUpperCase() });
  }
  return out;
}

/** A Global group as a live alert universe, so the alert follows the group. Typed
 *  names can't be replayed that way, so a scope with some stays a frozen list. */
export function alertUniverseOfScope(s: { source: ScopeSource; filters: unknown; nations: string[]; exchanges: string[]; manual: string[]; limit: number | null }): AlertUniverse {
  if (s.source !== "global" || s.manual.length) return { kind: "list" };
  return { kind: "class", source: "global", filters: s.filters as Record<string, string[]>, nations: s.nations, exchanges: s.exchanges, limit: s.limit };
}
