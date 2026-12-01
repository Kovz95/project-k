// Custom tag columns: the cached store and pure lookups (docs/custom-tags-plan.md §2.2).
//
// No React and no heavy imports: classFilterCore / groupScope (which Web Workers and
// scripts import) read tag values through filterValueOf. Edits, hooks and server sync
// live in lib/tickerTags.ts.
//
// One key per company, shared by Universe › Workbook and Universe › Global:
//   - its Global row id when the company is in the Global file (the same 9,414 ids in
//     the Bloomberg and FactSet files, so tags survive a data-mode switch);
//   - otherwise its workbook ticker.
// A lookup also tries the row's ticker and FactSet listing, so a value saved under
// either spelling is found.

export interface TagColumn {
  id: string;
  name: string;
  createdAt: number;
}

export interface TagStore {
  columns: TagColumn[];
  /** columnId → company key (upper-case) → value. */
  values: Record<string, Record<string, string>>;
}

export const TAG_PREFIX = "tag:";
/** Not data-mode scoped: tags are shared by both modes (plan D2). */
export const TAGS_STORAGE_KEY = "reit-viz:ticker-tags:v1";
export const TAGS_CHANGE_EVENT = "reit-viz:ticker-tags:changed";
export const TAG_KEY_RE = /^[A-Za-z0-9.*^=_/ &'-]{1,32}$/;
export const TAG_NAME_MAX = 40;
export const TAG_VALUE_MAX = 60;

export const isTagKey = (k: unknown): k is string => typeof k === "string" && k.startsWith(TAG_PREFIX);
export const tagFilterKey = (columnId: string): string => TAG_PREFIX + columnId;
export const tagColumnIdOf = (key: string): string => key.slice(TAG_PREFIX.length);

const EMPTY: TagStore = { columns: [], values: {} };
const up = (s: unknown) => String(s ?? "").trim().toUpperCase();

function sanitize(raw: any): TagStore {
  if (!raw || typeof raw !== "object") return EMPTY;
  const columns: TagColumn[] = Array.isArray(raw.columns)
    ? raw.columns
        .filter((c: any) => c && typeof c.id === "string" && typeof c.name === "string")
        .map((c: any) => ({ id: c.id, name: c.name, createdAt: Number(c.createdAt) || 0 }))
    : [];
  const values: TagStore["values"] = {};
  if (raw.values && typeof raw.values === "object" && !Array.isArray(raw.values)) {
    for (const [col, m] of Object.entries(raw.values)) {
      if (!m || typeof m !== "object") continue;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(m as Record<string, unknown>)) if (typeof v === "string" && v) out[up(k)] = v;
      values[col] = out;
    }
  }
  return { columns, values };
}

function readCache(): TagStore {
  try {
    if (typeof localStorage === "undefined") return EMPTY;
    const raw = localStorage.getItem(TAGS_STORAGE_KEY);
    return raw ? sanitize(JSON.parse(raw)) : EMPTY;
  } catch {
    return EMPTY;
  }
}

let store: TagStore = readCache();
let version = 0;
let liveColumns = new Set(store.columns.map((c) => c.id));

export const getTagStore = (): TagStore => store;
/** Bumps on every store or key-index change: put it in memo deps that filter by tag. */
export const getTagVersion = (): number => version;

function notify(): void {
  version++;
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(TAGS_CHANGE_EVENT));
}

/** Replace the cached store (server hydrate or a local edit). */
export function setTagStore(next: TagStore, opts: { persist?: boolean } = {}): void {
  store = sanitize(next);
  liveColumns = new Set(store.columns.map((c) => c.id));
  if (opts.persist !== false) {
    try {
      if (typeof localStorage !== "undefined") localStorage.setItem(TAGS_STORAGE_KEY, JSON.stringify(store));
    } catch {
      /* quota: memory only */
    }
  }
  notify();
}

/** Re-read the localStorage copy (another tab changed it). */
export function reloadTagStoreFromCache(): void {
  store = readCache();
  liveColumns = new Set(store.columns.map((c) => c.id));
  notify();
}

export const isLiveTagColumn = (columnId: string): boolean => liveColumns.has(columnId);

// ── Company keys ───────────────────────────────────────────────────────────

/** Upper-case ticker or FactSet listing → Global row id. Fed by loadGlobalRecords. */
let globalIndex: Map<string, string> | null = null;

export function setTagGlobalIndex(rows: { ticker?: unknown; fdsTicker?: unknown }[]): void {
  if (!rows?.length) return;
  const m = new Map<string, string>();
  // Row ids first (they win), then listings as a fallback.
  for (const r of rows) {
    const id = up(r.ticker);
    if (id && !m.has(id)) m.set(id, id);
  }
  for (const r of rows) {
    const f = up(r.fdsTicker);
    if (f && !m.has(f)) m.set(f, up(r.ticker));
  }
  globalIndex = m;
  notify();
}

type RowLike = { ticker?: unknown; fdsTicker?: unknown } | string;

/** The key a value is SAVED under for this company (plan D3). */
export function tagKeyOf(row: RowLike): string {
  const t = up(typeof row === "string" ? row : row?.ticker);
  const f = typeof row === "string" ? "" : up(row?.fdsTicker);
  const id = globalIndex ? globalIndex.get(t) ?? (f ? globalIndex.get(f) : undefined) : undefined;
  return id ?? t;
}

/** Every key a value for this company may sit under, the saved key first. */
export function tagKeysOf(row: RowLike): string[] {
  const out = [tagKeyOf(row)];
  const t = up(typeof row === "string" ? row : row?.ticker);
  const f = typeof row === "string" ? "" : up(row?.fdsTicker);
  if (t && !out.includes(t)) out.push(t);
  if (f && !out.includes(f)) out.push(f);
  return out.filter(Boolean);
}

/** This company's value in one column, or undefined. */
export function tagValueOf(row: RowLike, columnId: string, s: TagStore = store): string | undefined {
  const col = s.values[columnId];
  if (!col) return undefined;
  for (const k of tagKeysOf(row)) {
    const v = col[k];
    if (v) return v;
  }
  return undefined;
}

/** This company's values across the live columns, in column order. */
export function tagValuesOf(row: RowLike, s: TagStore = store): { column: TagColumn; value: string }[] {
  const out: { column: TagColumn; value: string }[] = [];
  for (const c of s.columns) {
    const v = tagValueOf(row, c.id, s);
    if (v) out.push({ column: c, value: v });
  }
  return out;
}

/** Lower-case tag text for search boxes (plan D5). "" when untagged. */
export function tagSearchText(row: RowLike): string {
  if (store.columns.length === 0) return "";
  return tagValuesOf(row).map((t) => t.value).join(" ").toLowerCase();
}

// ── Filtering ──────────────────────────────────────────────────────────────

const CLASS_FILTER_KEYS = new Set(["economy", "sector", "subsector", "industryGroup", "industry", "subindustry"]);

/** A row's value for a filter key: a classification level, or a `tag:<id>` column. */
export function filterValueOf(row: any, key: string): string | undefined {
  if (!isTagKey(key)) return row?.[key];
  return tagValueOf(row, tagColumnIdOf(key));
}

/**
 * Keys of a filter object that actually narrow: classification levels and LIVE tag
 * columns with a non-empty selection. A filter on a removed column is ignored
 * (plan D4) instead of matching nothing. `skip` leaves one key out (option counts).
 */
export function activeFilterKeys(filters: Record<string, unknown> | null | undefined, skip?: string): string[] {
  if (!filters) return [];
  const out: string[] = [];
  for (const [k, v] of Object.entries(filters)) {
    if (k === skip) continue;
    if (!(v instanceof Set) || v.size === 0) continue;
    if (CLASS_FILTER_KEYS.has(k) || (isTagKey(k) && liveColumns.has(tagColumnIdOf(k)))) out.push(k);
  }
  return out;
}

/** OR within a key, AND across keys. */
export function matchesFilterKeys(row: any, filters: Record<string, unknown>, keys: string[]): boolean {
  for (const k of keys) {
    const sel = filters[k] as Set<string>;
    const v = filterValueOf(row, k);
    if (v == null || !sel.has(v)) return false;
  }
  return true;
}

/** Value → row count for one tag column over `rows`. */
export function tagValueCounts(rows: RowLike[], columnId: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const r of rows) {
    const v = tagValueOf(r, columnId);
    if (v) counts[v] = (counts[v] ?? 0) + 1;
  }
  return counts;
}

/** Every distinct value in a column (all companies, not only a list), sorted. */
export function tagColumnValues(columnId: string, s: TagStore = store): string[] {
  return [...new Set(Object.values(s.values[columnId] ?? {}))].sort((a, b) => a.localeCompare(b));
}
