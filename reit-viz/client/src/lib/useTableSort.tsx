// Reusable click-to-sort for tables across the app.
//
// Goal: every data table (one row per entity — ticker, pair, optimizer result…)
// can be sorted by clicking a column header, cycling desc → asc, with nulls/NaN
// always sorted last regardless of direction. Mirrors the behaviour of the
// Ranking (Cross-Section) page, which is the reference implementation.
//
// Usage:
//   const sort = useTableSort<Row>("score");            // initial column, desc
//   const rows = sort.apply(rawRows, (row, key) => {    // map column key → value
//     switch (key) {
//       case "ticker": return row.ticker;               // strings sort A→Z / Z→A
//       default: return row[key] as number;             // numbers sort hi→lo / lo→hi
//     }
//   });
//   // in <thead>:
//   <th><SortHeader label="Score" columnKey="score" sort={sort} /></th>
//
// The accessor may return number | string | null | undefined; non-finite numbers
// and nullish values are treated as "missing" and pushed to the bottom.

import { useState, useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { useWorkspaceContext } from "@/lib/workspaceContext";
import { ArrowUp, ArrowDown, ArrowUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Hinted } from "@/components/Hinted";
import type { Hint } from "@/lib/hints/types";

export type SortDir = "asc" | "desc";
export type SortValue = number | string | null | undefined;
export type SortAccessor<T> = (row: T, key: string) => SortValue;

export interface TableSort<T> {
  sortKey: string;
  sortDir: SortDir;
  /** Toggle direction if the same key, otherwise switch to `key` (starting dir). */
  onSort: (key: string) => void;
  /** Return a new, sorted copy of `rows` using `accessor` for the active key. */
  apply: (rows: T[], accessor: SortAccessor<T>) => T[];
  setSort: (key: string, dir?: SortDir) => void;
}

function isMissing(v: SortValue): boolean {
  return v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v));
}

// Sort state persists to sessionStorage (survives in-app tab switches AND a
// full page refresh in the same tab) when a persistKey is supplied.
function validSort(p: any): { key: string; dir: SortDir } | null {
  return p && typeof p.key === "string" && (p.dir === "asc" || p.dir === "desc") ? { key: p.key, dir: p.dir } : null;
}

function loadPersistedSort(persistKey?: string): { key: string; dir: SortDir } | null {
  if (!persistKey) return null;
  try {
    const raw = sessionStorage.getItem("tblsort:" + persistKey);
    if (!raw) return null;
    return validSort(JSON.parse(raw));
  } catch {}
  return null;
}

/** Same shape as the initial value: same typeof, and for objects the same keys with same types. */
function sameShape(v: unknown, init: unknown): boolean {
  if (init === null) return v === null || typeof v === "object";
  if (v === null || typeof v !== typeof init) return false;
  if (typeof init !== "object") return true;
  const a = init as Record<string, unknown>, b = v as Record<string, unknown>;
  return Object.keys(a).every((k) => typeof b[k] === typeof a[k]);
}

/**
 * useState for a hand-rolled table sort that survives tab switches/refresh (sessionStorage
 * `tblsort:<key>`) and rides the workspace (entry `tblsort:<key>`), like useTableSort with a
 * persistKey. The value must be JSON-able; a stored value of another shape is ignored.
 */
export function usePersistedSort<S>(persistKey: string, initial: S): [S, Dispatch<SetStateAction<S>>] {
  const ws = useWorkspaceContext();
  const key = "tblsort:" + persistKey;
  const read = (): S => {
    const c = ws.getCachedState(key);
    if (c !== undefined && sameShape(c, initial)) return c as S;
    try {
      const raw = sessionStorage.getItem(key);
      if (raw != null) { const p = JSON.parse(raw); if (sameShape(p, initial)) return p as S; }
    } catch {}
    return initial;
  };
  const [value, setValue] = useState<S>(read);
  const initialJson = useRef(JSON.stringify(initial));
  useEffect(() => {
    const json = JSON.stringify(value);
    try { sessionStorage.setItem(key, json); } catch {}
    const cached = ws.getCachedState(key);
    if (cached === undefined && json === initialJson.current) return; // never changed: don't write
    if (cached !== undefined && JSON.stringify(cached) === json) return;
    ws.pushState(key, value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, value]);
  const lastGen = useRef(ws.restoreGen);
  useEffect(() => {
    if (ws.restoreGen === lastGen.current) return;
    lastGen.current = ws.restoreGen;
    const c = ws.getCachedState(key);
    if (c !== undefined && sameShape(c, initial)) setValue(c as S);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws.restoreGen, key]);
  return [value, setValue];
}

/**
 * @param initialKey  column key to sort by on first render ("" = unsorted)
 * @param initialDir  direction for the initial key (default "desc")
 * @param startDir    direction applied when the user clicks a *new* column (default "desc")
 * @param persistKey  when set, the active sort is saved to sessionStorage under
 *                    this key and restored on mount (survives tab switch + refresh)
 */
/** The table's sort, outside the hook (a server run sorts as the page's table does): missing values last either way. */
export function sortRowsBy<T>(rows: T[], accessor: SortAccessor<T>, sortKey: string | null, sortDir: SortDir): T[] {
    if (!sortKey || rows.length < 2) return rows;
    const arr = [...rows];
    arr.sort((a, b) => {
      const av = accessor(a, sortKey);
      const bv = accessor(b, sortKey);
      const am = isMissing(av), bm = isMissing(bv);
      if (am && bm) return 0;
      if (am) return 1;   // missing always last, regardless of direction
      if (bm) return -1;
      if (typeof av === "string" || typeof bv === "string") {
        const cmp = String(av).localeCompare(String(bv));
        return sortDir === "asc" ? cmp : -cmp;
      }
      return sortDir === "asc" ? (av as number) - (bv as number) : (bv as number) - (av as number);
    });
    return arr;
}

export function useTableSort<T>(
  initialKey = "",
  initialDir: SortDir = "desc",
  startDir: SortDir = "desc",
  persistKey?: string,
): TableSort<T> {
  // With a persistKey the sort also rides the workspace (entry `tblsort:<key>`): the workspace
  // cache wins over sessionStorage on mount, and a workspace load re-applies it.
  const ws = useWorkspaceContext();
  const wsKey = persistKey ? "tblsort:" + persistKey : "";
  const initial = () => validSort(wsKey ? ws.getCachedState(wsKey) : null) ?? loadPersistedSort(persistKey);
  const [sortKey, setSortKey] = useState(() => initial()?.key ?? initialKey);
  const [sortDir, setSortDir] = useState<SortDir>(() => initial()?.dir ?? initialDir);

  useEffect(() => {
    if (!persistKey) return;
    try {
      sessionStorage.setItem("tblsort:" + persistKey, JSON.stringify({ key: sortKey, dir: sortDir }));
    } catch {}
    // Workspace: skip a never-sorted table (nothing cached, still on the initial sort) and
    // unchanged values, so mounting tables doesn't trigger autosaves.
    const cached = validSort(ws.getCachedState(wsKey));
    if (!cached && sortKey === initialKey && sortDir === initialDir) return;
    if (cached && cached.key === sortKey && cached.dir === sortDir) return;
    ws.pushState(wsKey, { key: sortKey, dir: sortDir });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persistKey, sortKey, sortDir]);

  // A workspace load (restoreGen bump) re-applies the saved sort.
  const lastGen = useRef(ws.restoreGen);
  useEffect(() => {
    if (!wsKey || ws.restoreGen === lastGen.current) return;
    lastGen.current = ws.restoreGen;
    const s = validSort(ws.getCachedState(wsKey));
    if (s) { setSortKey(s.key); setSortDir(s.dir); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws.restoreGen, wsKey]);

  const onSort = useCallback((key: string) => {
    setSortKey((prevKey) => {
      if (prevKey === key) {
        setSortDir((d) => (d === "asc" ? "desc" : "asc"));
        return prevKey;
      }
      setSortDir(startDir);
      return key;
    });
  }, [startDir]);

  const setSort = useCallback((key: string, dir: SortDir = startDir) => {
    setSortKey(key);
    setSortDir(dir);
  }, [startDir]);

  const apply = useCallback((rows: T[], accessor: SortAccessor<T>): T[] => sortRowsBy(rows, accessor, sortKey, sortDir), [sortKey, sortDir]);

  return { sortKey, sortDir, onSort, apply, setSort };
}

/** Sort direction glyph: neutral when the column isn't the active sort. */
export function SortIndicator({ active, dir, className }: { active: boolean; dir: SortDir; className?: string }) {
  const cls = cn("w-2.5 h-2.5 inline-block shrink-0", className);
  if (!active) return <ArrowUpDown className={cn(cls, "opacity-30")} />;
  return dir === "asc" ? <ArrowUp className={cls} /> : <ArrowDown className={cls} />;
}

/**
 * Clickable column-header label. Drop inside an existing `<th>` / `<TableHead>`:
 *   <th className="text-right"><SortHeader label="P/E" columnKey="pe" sort={sort} align="right" /></th>
 * Renders a button so it's keyboard-accessible; inherits the cell's text styles.
 */
export function SortHeader<T>({
  label,
  columnKey,
  sort,
  align = "left",
  className,
  title,
  filter,
  hint,
  hintId,
}: {
  label: React.ReactNode;
  columnKey: string;
  sort: TableSort<T>;
  align?: "left" | "right" | "center";
  className?: string;
  title?: string;
  /** Optional column-filter control (e.g. <ColumnFilterButton/>) shown beside the label. */
  filter?: React.ReactNode;
  /** Plain-English hover definition (docs/plain-english-headers-plan.md). Replaces `title`. */
  hint?: Hint | string;
  /** Hint id for probes (defaults to `col-<columnKey>`). */
  hintId?: string;
}) {
  const active = sort.sortKey === columnKey;
  const button = (
    <button
      type="button"
      onClick={() => sort.onSort(columnKey)}
      title={hint ? undefined : title}
      data-col={columnKey}
      className={cn(
        "inline-flex items-center gap-0.5 select-none hover:text-foreground transition-colors",
        active ? "text-foreground" : "",
        align === "right" ? "justify-end flex-row-reverse" : align === "center" ? "justify-center" : "",
        className,
      )}
    >
      <span>{label}</span>
      <SortIndicator active={active} dir={sort.sortDir} />
    </button>
  );
  const labelled = hint ? <Hinted id={hintId ?? `col-${columnKey}`} hint={hint}>{button}</Hinted> : button;
  if (!filter) return labelled;
  return (
    <span className={cn("inline-flex items-center gap-0.5", align === "right" && "flex-row-reverse")}>
      {labelled}
      {filter}
    </span>
  );
}
