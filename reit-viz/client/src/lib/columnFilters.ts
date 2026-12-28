// Per-column table filters — shared across every data table in the app.
//
// A table declares its columns once ({ key, type, get }) and gets:
//   • useColumnFilters(columns, { persistKey }) — filter state, apply(rows),
//     categorical facets, and get/set of the whole state for page presets;
//   • <ColumnFilterButton> (components/ColumnFilter.tsx) — the funnel popover
//     that sits in a column header;
//   • <ColumnFilterBar> — "Showing 42 of 77 · chips · Clear all".
//
// Filter expressions by column type:
//   num   ">5"  ">=5"  "<0.5"  "=0"  "1-3" / "1..3"  "5" (= ≥5)  "blank"  "!blank"
//         Unit suffixes K / M / B / T work everywhere ("> 2B", "500M-2B"); a column whose
//         raw values are in millions declares scale: 1e6 so "2B" means 2,000 of its units.
//         "%" and "$" are ignored ("> 5%" = "> 5" — percent columns filter in the % shown).
//   text  "office" (contains)  "office|retail" (OR)  "!office" (exclude)  "=O" (exact)  "blank" "!blank"
//   date  ">2026-06-01"  "<=2026-09-30"  "2026-01-01..2026-03-31"  "last 30d"  "next 14d"  "blank" "!blank"
//   bool  "yes" | "no"
//   cat   string[] of selected values ("(blank)" selects empty cells)
// Rows whose value is missing never satisfy a value filter (they do satisfy "blank").
//
// Display-units migration: every non-empty state carries a reserved
// UNITS_STAMP_KEY entry (lib/unitMigrations UNITS_VERSION). A state restored
// without it (sessionStorage, page preset, workspace) predates the latest
// metric display-unit change; tables whose columns show a named metric pass
// `metricOf(key)` so those numeric filters are rescaled once on load.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseNumericFilter } from "./numericFilter";
import { UNITS_VERSION, needsUnitsMigration, migrateNumericExpr } from "./unitMigrations";
import { useWorkspaceContext } from "./workspaceContext";

export type ColumnType = "num" | "text" | "cat" | "date" | "bool";
export interface FilterColumn<T> {
  key: string;
  type: ColumnType;
  /** Cell value used for filtering (and facet labels for "cat"). */
  get: (row: T) => unknown;
  /** Human label for chips; defaults to the key. */
  label?: string;
  /** num only: size of one raw unit in absolute terms, for K/M/B/T suffixes
   *  (e.g. 1e6 when values are $ millions). Default 1. */
  scale?: number;
  /** cat only: facet order in the filter menu (values not listed sort after, alphabetically). */
  facetOrder?: readonly string[];
}
export type ColumnFilterValue = string | string[];
export type ColumnFilterState = Record<string, ColumnFilterValue>;
export const BLANK = "(blank)";

const isBlank = (v: unknown) => v === null || v === undefined || v === "" || (typeof v === "number" && !Number.isFinite(v));
const blankWord = (s: string): boolean | null => {
  const t = s.trim().toLowerCase();
  return t === "blank" || t === "empty" ? true : t === "!blank" || t === "!empty" || t === "notblank" ? false : null;
};

export function isActive(v: ColumnFilterValue | undefined): boolean {
  return Array.isArray(v) ? v.length > 0 : typeof v === "string" && v.trim() !== "";
}

const toIsoDate = (v: unknown): string | null => {
  if (isBlank(v)) return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === "number") {
    // epoch seconds or ms
    const ms = v > 1e11 ? v : v * 1000;
    const d = new Date(ms);
    return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v));
  return m ? m[1] : null;
};
const isoOffset = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};

const SUFFIX: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, bn: 1e9, t: 1e12 };
/** "> 2B" → "> 2000" for scale 1e6; strips $ % and spaces between number and suffix. */
export function normalizeNumericExpr(raw: string, scale = 1): string {
  return raw
    .replace(/[$%]/g, "")
    .replace(/(\d+(?:\.\d+)?)\s*(bn|[kmbt])(?![a-z])/gi, (_, n, suf) => String((parseFloat(n) * SUFFIX[suf.toLowerCase()]) / scale));
}

/** Compile one filter expression into a predicate over a cell value (null = no-op). */
export function compileFilter(type: ColumnType, value: ColumnFilterValue | undefined, scale = 1): ((v: unknown) => boolean) | null {
  if (!isActive(value)) return null;
  if (type === "cat") {
    const set = new Set(value as string[]);
    return (v) => (isBlank(v) ? set.has(BLANK) : set.has(String(v)));
  }
  const raw = String(value).trim();
  const bw = blankWord(raw);
  if (bw !== null) return (v) => isBlank(v) === bw;

  if (type === "bool") {
    const want = /^(y|yes|true|1|on)$/i.test(raw) ? true : /^(n|no|false|0|off)$/i.test(raw) ? false : null;
    if (want === null) return null;
    return (v) => !isBlank(v) && Boolean(v) === want;
  }

  if (type === "num") {
    // "|>2|" applies the inner expression to the absolute value (big moves either way).
    const absM = /^\|(.+)\|$/.exec(raw);
    const fn = parseNumericFilter(normalizeNumericExpr(absM ? absM[1].trim() : raw, scale));
    if (!fn) return null;
    return (v) => {
      const n = typeof v === "number" ? v : v == null || v === "" ? null : Number(v);
      return fn(absM && n != null && isFinite(n) ? Math.abs(n) : n);
    };
  }

  if (type === "date") {
    const rel = /^(last|next)\s*(\d+)\s*d$/i.exec(raw) ?? /^(\d+)\s*d$/i.exec(raw);
    if (rel) {
      const n = parseInt(rel.length === 3 ? rel[2] : rel[1], 10);
      const next = rel.length === 3 && rel[1].toLowerCase() === "next";
      const lo = next ? isoOffset(0) : isoOffset(-n), hi = next ? isoOffset(n) : isoOffset(0);
      return (v) => { const d = toIsoDate(v); return d != null && d >= lo && d <= hi; };
    }
    const range = /^(\d{4}-\d{2}-\d{2})\s*\.\.\s*(\d{4}-\d{2}-\d{2})$/.exec(raw);
    if (range) return (v) => { const d = toIsoDate(v); return d != null && d >= range[1] && d <= range[2]; };
    const cmp = /^(>=|<=|>|<|=)?\s*(\d{4}-\d{2}-\d{2})$/.exec(raw);
    if (cmp) {
      const [, op = "=", ref] = cmp;
      return (v) => {
        const d = toIsoDate(v);
        if (d == null) return false;
        return op === ">" ? d > ref : op === ">=" ? d >= ref : op === "<" ? d < ref : op === "<=" ? d <= ref : d === ref;
      };
    }
    // Fall back to a text match on the date string ("2026-09" → that month).
    return (v) => (toIsoDate(v) ?? String(v ?? "")).includes(raw);
  }

  // text
  const tokens = raw.split("|").map((t) => t.trim()).filter(Boolean);
  const excl = tokens.filter((t) => t.startsWith("!") && t.length > 1).map((t) => t.slice(1).toLowerCase());
  const incl = tokens.filter((t) => !t.startsWith("!"));
  if (!excl.length && !incl.length) return null;
  return (v) => {
    if (isBlank(v)) return false;
    const s = String(v).toLowerCase();
    if (excl.some((x) => s.includes(x))) return false;
    if (!incl.length) return true;
    return incl.some((t) => (t.startsWith("=") ? s === t.slice(1).toLowerCase() : s.includes(t.toLowerCase())));
  };
}

/** Human-readable chip text for an active filter. */
export function describeFilter(type: ColumnType, value: ColumnFilterValue): string {
  if (Array.isArray(value)) return value.length <= 2 ? value.join(", ") : `${value.slice(0, 2).join(", ")} +${value.length - 2}`;
  return type === "bool" ? (/^(y|yes|true|1|on)$/i.test(value) ? "Yes" : "No") : value.trim();
}

/** Reserved state key holding the display-units version (never a column, so
 *  apply / active / chips ignore it). */
export const UNITS_STAMP_KEY = "__units";
/** Column key → the metric whose value that column shows (null = not a metric value). */
export type FilterMetricOf = (key: string) => string | null | undefined;

/** Bring a saved state up to the current display units: an unstamped state's
 *  numeric filters on unit-changed metrics are rescaled, then the result is
 *  stamped. Stamped states pass through; an empty state stays {}. */
export function migrateFilterStateUnits(state: ColumnFilterState, metricOf?: FilterMetricOf): ColumnFilterState {
  const keys = Object.keys(state).filter((k) => k !== UNITS_STAMP_KEY);
  if (!keys.length) return {};
  if (!needsUnitsMigration(state[UNITS_STAMP_KEY])) return state;
  const out: ColumnFilterState = {};
  for (const k of keys) {
    const v = state[k];
    const metric = typeof v === "string" && metricOf ? metricOf(k) : null;
    out[k] = metric ? migrateNumericExpr(v as string, metric) : v;
  }
  out[UNITS_STAMP_KEY] = String(UNITS_VERSION);
  return out;
}

/** Keep only well-formed, active entries of a saved filter state (the units stamp is a string, so it stays). */
function cleanFilterState(state: unknown): ColumnFilterState {
  const clean: ColumnFilterState = {};
  if (state && typeof state === "object") {
    for (const [k, v] of Object.entries(state as Record<string, unknown>)) {
      if ((typeof v === "string" || (Array.isArray(v) && v.every((x) => typeof x === "string"))) && isActive(v as ColumnFilterValue)) clean[k] = v as ColumnFilterValue;
    }
  }
  return clean;
}

function loadPersisted(persistKey?: string, metricOf?: FilterMetricOf): ColumnFilterState {
  if (!persistKey) return {};
  try {
    const raw = sessionStorage.getItem("colfilt:" + persistKey);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? migrateFilterStateUnits(parsed, metricOf) : {};
  } catch {
    return {};
  }
}

type CompiledFilter<T> = { key: string; get: (row: T) => unknown; test: (v: unknown) => boolean };
function compileFilterState<T>(filters: ColumnFilterState, byKey: Map<string, FilterColumn<T>>): CompiledFilter<T>[] {
  const out: CompiledFilter<T>[] = [];
  for (const [key, value] of Object.entries(filters)) {
    const col = byKey.get(key);
    if (!col) continue;
    const test = compileFilter(col.type, value, col.scale ?? 1);
    if (test) out.push({ key, get: col.get, test });
  }
  return out;
}

/** Non-hook form of ColumnFilters.apply: the rows passing a saved filter state
 *  (same unit migration as setAll). Used by nightly alerts. */
export function applyColumnFilterState<T>(rows: T[], columns: FilterColumn<T>[], state: ColumnFilterState | null | undefined, metricOf?: FilterMetricOf): T[] {
  const clean: ColumnFilterState = {};
  for (const [k, v] of Object.entries(state ?? {})) {
    if ((typeof v === "string" || (Array.isArray(v) && v.every((x) => typeof x === "string"))) && isActive(v)) clean[k] = v;
  }
  const fs = compileFilterState(migrateFilterStateUnits(clean, metricOf), new Map(columns.map((col) => [col.key, col])));
  return fs.length ? rows.filter((r) => fs.every((f) => f.test(f.get(r)))) : rows;
}

/** Labels of the active filters in a saved state, e.g. "SI % > 5". */
export function describeFilterState<T>(columns: FilterColumn<T>[], state: ColumnFilterState | null | undefined): string[] {
  const byKey = new Map(columns.map((col) => [col.key, col]));
  return Object.entries(state ?? {})
    .filter(([k, v]) => byKey.has(k) && isActive(v as ColumnFilterValue))
    .map(([k, v]) => `${byKey.get(k)!.label ?? k} ${describeFilter(byKey.get(k)!.type, v as ColumnFilterValue)}`);
}

/** One column's filter set (or cleared, with undefined/""/[]) on a state, as a table's own setFilter sets it:
 *  anything entered now is in the current display units, so a non-empty state carries the stamp. */
export function withFilter(prev: ColumnFilterState, key: string, value: ColumnFilterValue | undefined): ColumnFilterState {
  const next = { ...prev };
  if (value === undefined || !isActive(value)) delete next[key];
  else next[key] = value;
  // Anything entered now is in current display units.
  if (!Object.keys(next).some((k) => k !== UNITS_STAMP_KEY)) return {};
  if (needsUnitsMigration(next[UNITS_STAMP_KEY])) next[UNITS_STAMP_KEY] = String(UNITS_VERSION);
  return next;
}

/** The active filters of a state whose column exists, with the column's type and label (a table's `active`). */
export function activeFiltersOf<T>(filters: ColumnFilterState, byKey: Map<string, FilterColumn<T>>): { key: string; label: string; type: ColumnType; value: ColumnFilterValue }[] {
  return Object.entries(filters)
    .filter(([k, v]) => byKey.has(k) && isActive(v))
    .map(([key, value]) => ({ key, value, type: byKey.get(key)!.type, label: byKey.get(key)!.label ?? key }));
}

export interface ColumnFilters<T> {
  columns: FilterColumn<T>[];
  filters: ColumnFilterState;
  /** Set (or clear, with undefined/""/[]) one column's filter. */
  setFilter: (key: string, value: ColumnFilterValue | undefined) => void;
  /** Replace the whole state (page presets / workspace restore). The input is
   *  treated as SAVED state: unstamped → display-units migrated (see top). */
  setAll: (state: ColumnFilterState | undefined | null) => void;
  clearAll: () => void;
  /** Active filters whose column currently exists. */
  active: { key: string; label: string; type: ColumnType; value: ColumnFilterValue }[];
  isFiltered: (key: string) => boolean;
  /** Rows passing every active column filter (optionally ignoring one column). */
  apply: (rows: T[], exceptKey?: string) => T[];
  /** Distinct values (with counts) of a column across `rows` filtered by every OTHER column. */
  facets: (key: string, rows: T[]) => { value: string; count: number }[];
  /** For numeric columns: min / max across `rows` (for popover hints). */
  range: (key: string, rows: T[]) => { min: number; max: number } | null;
  persistKey?: string;
}

export function useColumnFilters<T>(
  columns: FilterColumn<T>[],
  opts: { persistKey?: string; metricOf?: FilterMetricOf } = {},
): ColumnFilters<T> {
  const { persistKey } = opts;
  // Ref so setAll keeps a stable identity (pages list it in effect deps).
  const metricOfRef = useRef(opts.metricOf);
  metricOfRef.current = opts.metricOf;
  // With a persistKey the filters also ride the workspace (entry `colfilt:<key>`): the
  // workspace copy wins on mount, and a workspace load re-applies it.
  const ws = useWorkspaceContext();
  const wsKey = persistKey ? "colfilt:" + persistKey : "";
  const [filters, setFilters] = useState<ColumnFilterState>(() => {
    const cached = wsKey ? ws.getCachedState(wsKey) : undefined;
    if (cached && typeof cached === "object") return migrateFilterStateUnits(cleanFilterState(cached), opts.metricOf);
    return loadPersisted(persistKey, opts.metricOf);
  });

  useEffect(() => {
    if (!persistKey) return;
    try {
      if (Object.keys(filters).length) sessionStorage.setItem("colfilt:" + persistKey, JSON.stringify(filters));
      else sessionStorage.removeItem("colfilt:" + persistKey);
    } catch { /* storage unavailable */ }
    // Workspace: skip a never-filtered table and unchanged values (no needless autosaves).
    const cached = ws.getCachedState(wsKey);
    const empty = !Object.keys(filters).length;
    if (cached === undefined && empty) return;
    if (cached !== undefined && JSON.stringify(cached) === JSON.stringify(filters)) return;
    ws.pushState(wsKey, filters);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, persistKey]);

  const lastGen = useRef(ws.restoreGen);
  useEffect(() => {
    if (!wsKey || ws.restoreGen === lastGen.current) return;
    lastGen.current = ws.restoreGen;
    const cached = ws.getCachedState(wsKey);
    if (cached && typeof cached === "object") setFilters(migrateFilterStateUnits(cleanFilterState(cached), metricOfRef.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws.restoreGen, wsKey]);

  const byKey = useMemo(() => new Map(columns.map((c) => [c.key, c])), [columns]);

  const setFilter = useCallback((key: string, value: ColumnFilterValue | undefined) => {
    setFilters((prev) => withFilter(prev, key, value));
  }, []);
  const setAll = useCallback((state: ColumnFilterState | undefined | null) => {
    setFilters(migrateFilterStateUnits(cleanFilterState(state), metricOfRef.current));
  }, []);
  const clearAll = useCallback(() => setFilters({}), []);

  // Filters for columns that are not currently shown (dynamic column sets) are
  // kept in state but ignored — they come back if the column does.
  const compiled = useMemo(() => compileFilterState(filters, byKey), [filters, byKey]);

  const apply = useCallback((rows: T[], exceptKey?: string) => {
    const fs = exceptKey ? compiled.filter((c) => c.key !== exceptKey) : compiled;
    if (!fs.length) return rows;
    return rows.filter((r) => fs.every((c) => c.test(c.get(r))));
  }, [compiled]);

  const facets = useCallback((key: string, rows: T[]) => {
    const col = byKey.get(key);
    if (!col) return [];
    const counts = new Map<string, number>();
    for (const r of apply(rows, key)) {
      const v = col.get(r);
      const k = isBlank(v) ? BLANK : String(v);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const ord = col.facetOrder ? new Map(col.facetOrder.map((v, i) => [v, i])) : null;
    const rank = (v: string) => ord?.get(v) ?? Infinity;
    return [...counts.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => (a.value === BLANK ? 1 : b.value === BLANK ? -1 : rank(a.value) - rank(b.value) || a.value.localeCompare(b.value, undefined, { numeric: true })));
  }, [byKey, apply]);

  const range = useCallback((key: string, rows: T[]) => {
    const col = byKey.get(key);
    if (!col) return null;
    let min = Infinity, max = -Infinity;
    for (const r of rows) {
      const v = col.get(r);
      if (typeof v === "number" && Number.isFinite(v)) { if (v < min) min = v; if (v > max) max = v; }
    }
    return Number.isFinite(min) ? { min, max } : null;
  }, [byKey]);

  const active = useMemo(() => activeFiltersOf(filters, byKey), [filters, byKey]);

  return {
    columns, filters, setFilter, setAll, clearAll, active,
    isFiltered: (key) => isActive(filters[key]) && byKey.has(key),
    apply, facets, range, persistKey,
  };
}
