// Group scope: run an analysis on classification groups, workbook or global
// (docs/group-scope-plan.md §2.2). Pure, so workers and tests can use it.
import { type ClassKey } from "@/lib/classTaxonomy";
import { activeFilterKeys, filterValueOf, matchesFilterKeys } from "@/lib/tickerTagsCore";
import { displaySymbolOf, priceSymbolOf } from "@shared/priceSymbol";
import { deserializeClassFilters, emptyClassFilters, type ClassFilters } from "@/lib/classFilterCore";

export type ScopeSource = "workbook" | "global";

export interface ScopeRow {
  ticker: string;
  name?: string;
  fdsTicker?: string;
  nation?: string;
  exchange?: string;
  marketCapMM?: number | null;
  /** In the active workbook: full data. Otherwise Yahoo price and volume only. */
  inWorkbook?: boolean;
  [key: string]: any;
}

/** Classification levels, plus custom tag columns under `tag:<columnId>`
 *  (docs/custom-tags-plan.md §2.3). */
type Filters = Partial<Record<ClassKey, Set<string>>> & { [tagKey: string]: Set<string> | undefined };

export interface ScopeSelection {
  filters: Filters;
  nations: Set<string>;
  exchanges: Set<string>;
  /** Typed symbols. They join whatever the filters match. */
  manual: Set<string>;
  /** Optional, user-chosen: keep the N largest by market cap. No page imposes one. */
  limit: number | null;
  /** What "nothing picked" means (docs/global-blank-start-plan.md): "all" = every
   *  row (the old rule, and the default when absent); "blank" = no rows, so typed
   *  names alone run on just those names. With any level / geo filter the two agree. */
  start?: ScopeStart;
}

export type ScopeStart = "blank" | "all";

/** Global starts blank, Workbook starts with everything (plan D1 / D2). */
export function defaultScopeStart(source: ScopeSource): ScopeStart {
  return source === "global" ? "blank" : "all";
}

/** The start a SAVED scope restores to (plan D3). Saves made before blank starts
 *  existed have no `start` and showed every name when nothing was picked, so they
 *  restore as "all" — no saved view changes what it shows. null = leave as is. */
export function restoredScopeStart(s: { start?: unknown; source?: unknown } | null | undefined): ScopeStart | null {
  if (!s) return null;
  if (s.start === "blank" || s.start === "all") return s.start;
  if (s.source === "workbook" || s.source === "global") return "all";
  return null;
}

/** A page's scope as lib/useGroupScope holds it, without React (a server run rebuilds a saved scope with it). */
export interface ScopeState {
  source: ScopeSource;
  filters: ClassFilters;
  nations: Set<string>;
  exchanges: Set<string>;
  manual: Set<string>;
  limit: number | null;
  start: ScopeStart;
}

/** Where useGroupScope starts, before anything is restored. */
export function initialScopeState(): ScopeState {
  return { source: "workbook", filters: emptyClassFilters(), nations: new Set(), exchanges: new Set(), manual: new Set(), limit: null, start: defaultScopeStart("workbook") };
}

/** What restoring a saved scope sets (useGroupScope's hydrate): each field the save carries, read its way; a field it
 *  lacks isn't in the answer and stays as it was. */
export function savedScopeFields(s: { source?: unknown; filters?: unknown; nations?: unknown; exchanges?: unknown; manual?: unknown; limit?: number | null; start?: unknown }): Partial<ScopeState> {
  const out: Partial<ScopeState> = {};
  if (s.source === "workbook" || s.source === "global") out.source = s.source;
  if (s.filters !== undefined) out.filters = deserializeClassFilters(s.filters as any);
  if (Array.isArray(s.nations)) out.nations = new Set(s.nations);
  if (Array.isArray(s.exchanges)) out.exchanges = new Set(s.exchanges);
  if (Array.isArray(s.manual)) out.manual = new Set(s.manual);
  if (s.limit !== undefined) out.limit = s.limit;
  // Saves from before blank starts showed "everything" when nothing was picked:
  // restore those as "all" so no saved view changes what it shows (plan D3).
  const restored = restoredScopeStart(s);
  if (restored) out.start = restored;
  return out;
}

/** The pool for a source. Workbook classification and names win on overlap; a
 *  workbook name missing from the global file (VMRK) still joins its groups. */
export function mergeScopePool(source: ScopeSource, workbook: ScopeRow[], global: ScopeRow[]): ScopeRow[] {
  const geo = new Map<string, ScopeRow>();
  for (const g of global) {
    geo.set(String(g.ticker).toUpperCase(), g);
    if (g.fdsTicker) geo.set(String(g.fdsTicker).toUpperCase(), g);
  }
  // Geography and size only exist on the global row.
  const wb = workbook.map((t) => {
    const g = geo.get(String(t.ticker).toUpperCase());
    return { ...t, nation: t.nation ?? g?.nation, exchange: t.exchange ?? g?.exchange, marketCapMM: t.marketCapMM ?? g?.marketCapMM, inWorkbook: true };
  });
  if (source === "workbook") return wb;
  const byId = new Map<string, ScopeRow>();
  for (const t of wb) byId.set(String(t.ticker).toUpperCase(), t);
  const used = new Set<string>();
  const out: ScopeRow[] = [];
  for (const g of global) {
    const id = String(g.ticker).toUpperCase();
    const hit = byId.get(id) ?? (g.fdsTicker ? byId.get(String(g.fdsTicker).toUpperCase()) : undefined);
    if (!hit) {
      out.push(g);
      continue;
    }
    used.add(String(hit.ticker).toUpperCase());
    out.push({ ...g, ...hit });
  }
  for (const t of wb) if (!used.has(String(t.ticker).toUpperCase())) out.push(t);
  return out;
}

function matchesGeo(row: ScopeRow, nations: Set<string>, exchanges: Set<string>): boolean {
  if (nations.size > 0 && !nations.has(row.nation ?? "")) return false;
  if (exchanges.size > 0 && !exchanges.has(row.exchange ?? "")) return false;
  return true;
}

export function hasScopeFilters(sel: ScopeSelection): boolean {
  return activeFilterKeys(sel.filters).length > 0 || sel.nations.size > 0 || sel.exchanges.size > 0;
}

/** OR within a level, AND across levels and geography. Manual names always join.
 *  start "blank" with no level / geo filter: only the typed names. */
export function applyScope(pool: ScopeRow[], sel: ScopeSelection): ScopeRow[] {
  const manual = new Set([...sel.manual].map((m) => m.toUpperCase()));
  const blankStart = sel.start === "blank" && !hasScopeFilters(sel);
  const picked = new Set<string>();
  const typed: ScopeRow[] = [];
  let out: ScopeRow[] = [];
  const keys = activeFilterKeys(sel.filters);
  for (const r of pool) {
    const id = String(r.ticker).toUpperCase();
    const listing = String(r.fdsTicker ?? "").toUpperCase();
    const named = manual.has(id) || (!!listing && manual.has(listing));
    if (named || (!blankStart && matchesFilterKeys(r, sel.filters, keys) && matchesGeo(r, sel.nations, sel.exchanges))) {
      (named ? typed : out).push(r);
      picked.add(id);
      if (named) { manual.delete(id); manual.delete(listing); }
    }
  }
  if (sel.limit != null && sel.limit > 0 && out.length > sel.limit) {
    out = [...out].sort((a, b) => (b.marketCapMM ?? -1) - (a.marketCapMM ?? -1)).slice(0, sel.limit);
  }
  // Typed names are outside Top N: the user asked for them by name. That covers
  // symbols nobody classified (XLK, a workbook-less ETF) too.
  out = [...typed, ...out];
  for (const m of manual) if (!picked.has(m)) out.push({ ticker: m, name: m });
  return out;
}

/** Rows the selection's filters keep. Typed names and Top N don't apply. */
export function inSelection(rows: ScopeRow[], sel: ScopeSelection): ScopeRow[] {
  // A filter test, so "blank" doesn't apply: no filters keeps every row.
  return applyScope(rows, { ...sel, manual: new Set(), limit: null, start: "all" });
}

/** Basket members neither the workbook nor the pool holds. A plain pool filter would
 *  lose these, so they run on price. The global file gives them a listing and
 *  classification; a symbol it doesn't list stays bare. `hidden` holds names the
 *  user excluded from the Global Universe, which stay out. */
export function basketOutsiderRows(
  members: Set<string> | null | undefined,
  workbook: { ticker: string }[],
  pool: ScopeRow[],
  global: ScopeRow[],
  hidden: ScopeRow[] = [],
): ScopeRow[] {
  if (!members || members.size === 0) return [];
  const keysOf = (r: ScopeRow) => [r.ticker, r.fdsTicker, priceSymbolOf(r)].filter(Boolean).map((k) => String(k).toUpperCase());
  const known = new Set(workbook.map((t) => String(t.ticker).toUpperCase()));
  for (const r of pool) for (const k of keysOf(r)) known.add(k);
  for (const r of hidden) for (const k of keysOf(r)) known.add(k);
  const byKey = new Map<string, ScopeRow>();
  for (const g of global) for (const k of keysOf(g)) byKey.set(k, g);
  const seen = new Set<string>();
  const out: ScopeRow[] = [];
  for (const m of members) {
    const id = m.toUpperCase();
    if (known.has(id)) continue;
    const g = byKey.get(id);
    if (g && keysOf(g).some((k) => known.has(k))) continue;
    const row: ScopeRow = g ? { ...g, inWorkbook: false } : { ticker: id, name: id, inWorkbook: false };
    const key = displaySymbolOf(row).toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

/** Options for one level (or `tag:<id>` column) given the choices made at the others, with counts. */
export function levelOptions(pool: ScopeRow[], sel: ScopeSelection, level: ClassKey | string): Record<string, number> {
  const counts: Record<string, number> = {};
  const keys = activeFilterKeys(sel.filters, level);
  for (const r of pool) {
    const v = filterValueOf(r, level);
    if (!v || !matchesFilterKeys(r, sel.filters, keys) || !matchesGeo(r, sel.nations, sel.exchanges)) continue;
    counts[v] = (counts[v] ?? 0) + 1;
  }
  return counts;
}

/** Display label: the listing, never a row id like 054052. */
export const scopeLabel = (r: ScopeRow): string => displaySymbolOf(r);

// ── Honest labels (plan decisions 3 and 4) ─────────────────────────────────

const APAC = new Set(["JP", "HK", "CN", "TW", "KR", "IN", "AU", "NZ", "SG", "MY", "TH", "ID", "PH", "VN"]);
const AMERICAS = new Set(["US", "CA", "MX", "BR", "AR", "CL", "CO", "PE"]);

/** Trading region of a row, by where it lists rather than where it's domiciled. */
export function regionOf(row: ScopeRow): "Americas" | "EMEA" | "Asia-Pacific" {
  const m = String(row.fdsTicker ?? "").match(/-([A-Z]{2})$/);
  if (!m) return "Americas"; // workbook-only and typed symbols are US listings
  if (APAC.has(m[1])) return "Asia-Pacific";
  return AMERICAS.has(m[1]) ? "Americas" : "EMEA";
}

/** Regions present, for the mixed-session warning. */
export function regionsIn(rows: ScopeRow[]): string[] {
  return [...new Set(rows.map(regionOf))].sort();
}

// About 100 KB per name for full history (three prod responses, 2026-11-06).
const MB_PER_NAME = 0.1;

export interface ScopeSize { names: number; pairs: number; mb: number }

export function scopeSize(names: number): ScopeSize {
  return { names, pairs: (names * (names - 1)) / 2, mb: Math.round(names * MB_PER_NAME) };
}

/** Above this a run deserves a size note before it starts. It warns; it never blocks. */
export const LARGE_RUN_NAMES = 150;
