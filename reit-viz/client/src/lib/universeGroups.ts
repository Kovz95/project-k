// Group a table's rows into a tree by classification levels (docs/universe-group-by-plan.md).
// Pure: no React. Universe › Workbook draws the result; any level reader works,
// so other fields (Nation, a tag) could use it too.
//
// - Levels are broad → narrow. Nested grouping passes every level down to the
//   chosen one; flat grouping passes one level.
// - Rows keep the order they come in (the table's sort), inside each group.
// - A group with exactly one child group shares one header with it (§4.2): the
//   header stands for several levels, and a name repeated at consecutive levels
//   is drawn once ("Equity REITs › Equity REITs" → "Equity REITs").
// - Names with no value at a level go in the "—" group, listed last.

import { ALL_CLASS_KEYS, visibleClassKey, type ClassTaxonomy } from "@/lib/classTaxonomy";

export const BLANK_GROUP = "—";

/** A saved "Group by" level as the table reads it: "none", or the level shown (a level the data hides, Subsector under
 *  BICS, as its visible twin). */
export function visibleGroupBy(groupByRaw: string, tax: ClassTaxonomy): string {
  return groupByRaw === "none" || !(ALL_CLASS_KEYS as string[]).includes(groupByRaw) ? "none" : visibleClassKey(groupByRaw, tax);
}

/** The levels a table groups by: Nested = every level from the top down to the picked one; off = that level only. */
export function classGroupLevels(groupBy: string, groupNested: boolean, tax: ClassTaxonomy): string[] {
  if (groupBy === "none") return [];
  const at = tax.keys.indexOf(groupBy as (typeof tax.keys)[number]);
  if (at < 0) return [];
  return groupNested ? tax.keys.slice(0, at + 1) : [groupBy];
}

export interface GroupSum {
  /** Sum of the known values. */
  total: number;
  /** How many rows had a value. */
  known: number;
}

export interface GroupNode<R> {
  /** Levels this header stands for, broad → narrow (several after a merge). */
  levels: string[];
  /** The value at each of those levels. */
  values: string[];
  /** What the header shows: `values` with a repeat of the previous value dropped. */
  trail: string[];
  /** Stable id: the path from the top down to the deepest level the header stands for. */
  key: string;
  /** Every row under this header, in table order. */
  rows: R[];
  count: number;
  /** One entry per `sums` reader. */
  sums: Record<string, GroupSum>;
  /** Child headers; empty at the deepest level. */
  children: GroupNode<R>[];
}

export interface GroupOptions<R> {
  /** A row's value at a level (default `row[level]`); blank → "—". */
  get?: (row: R, level: string) => string | null | undefined;
  /** Numeric readers summed per group (null = no value). */
  sums?: Record<string, (row: R) => number | null | undefined>;
  /** Order groups by one sum's total (or its mean over the rows with a value) instead
   *  of A→Z; groups with no value go last. */
  order?: { sum: string; dir: "asc" | "desc"; stat?: "total" | "mean" };
}

const defaultGet = (row: unknown, level: string) => (row as Record<string, unknown>)?.[level] as string | null | undefined;

const valueAt = <R,>(row: R, level: string, get: GroupOptions<R>["get"]): string => {
  const v = (get ?? defaultGet)(row, level);
  const s = typeof v === "string" ? v.trim() : v == null ? "" : String(v);
  return s === "" ? BLANK_GROUP : s;
};

/** The key for a path of [level, value] pairs. The level is in it because two
 *  levels can share a name (Ind. Group and Industry both "Equity REITs"). */
export const groupKeyOf = (path: Array<[string, string]>): string => JSON.stringify(path);

const dedupeTrail = (values: string[]): string[] => values.filter((v, i) => i === 0 || v !== values[i - 1]);

function sumRows<R>(rows: R[], sums: GroupOptions<R>["sums"]): Record<string, GroupSum> {
  const out: Record<string, GroupSum> = {};
  for (const [name, read] of Object.entries(sums ?? {})) {
    let total = 0;
    let known = 0;
    for (const r of rows) {
      const v = read(r);
      if (v != null && Number.isFinite(v)) { total += v; known++; }
    }
    out[name] = { total, known };
  }
  return out;
}

function compareGroups<R>(order: GroupOptions<R>["order"]) {
  return (a: GroupNode<R>, b: GroupNode<R>): number => {
    // "—" is always last, whatever the order.
    const aBlank = a.values[0] === BLANK_GROUP;
    const bBlank = b.values[0] === BLANK_GROUP;
    if (aBlank !== bBlank) return aBlank ? 1 : -1;
    if (order) {
      const as = a.sums[order.sum];
      const bs = b.sums[order.sum];
      const aHas = !!as && as.known > 0;
      const bHas = !!bs && bs.known > 0;
      if (aHas !== bHas) return aHas ? -1 : 1;
      if (aHas && bHas) {
        const av = order.stat === "mean" ? as.total / as.known : as.total;
        const bv = order.stat === "mean" ? bs.total / bs.known : bs.total;
        if (av !== bv) return order.dir === "asc" ? av - bv : bv - av;
      }
    }
    return a.values[0].localeCompare(b.values[0]);
  };
}

function build<R>(rows: R[], levels: string[], depth: number, parent: Array<[string, string]>, opts: GroupOptions<R>): GroupNode<R>[] {
  if (depth >= levels.length) return [];
  const level = levels[depth];
  const byValue = new Map<string, R[]>();
  for (const r of rows) {
    const v = valueAt(r, level, opts.get);
    const list = byValue.get(v);
    if (list) list.push(r);
    else byValue.set(v, [r]);
  }
  const nodes: GroupNode<R>[] = [];
  for (const [value, groupRows] of byValue) {
    const path: Array<[string, string]> = [...parent, [level, value]];
    nodes.push({
      levels: [level],
      values: [value],
      trail: [value],
      key: groupKeyOf(path),
      rows: groupRows,
      count: groupRows.length,
      sums: sumRows(groupRows, opts.sums),
      children: build(groupRows, levels, depth + 1, path, opts),
    });
  }
  return nodes.sort(compareGroups(opts.order));
}

/** A header with one child header takes the child in (repeatedly). */
function mergeChains<R>(nodes: GroupNode<R>[]): GroupNode<R>[] {
  return nodes.map((n) => {
    let cur = n;
    const levels = [...n.levels];
    const values = [...n.values];
    while (cur.children.length === 1) {
      cur = cur.children[0];
      levels.push(...cur.levels);
      values.push(...cur.values);
    }
    return { ...n, levels, values, trail: dedupeTrail(values), key: cur.key, children: mergeChains(cur.children) };
  });
}

/** The group tree for `rows` (already in table order) at `levels` (broad → narrow). */
export function buildClassGroups<R>(rows: R[], levels: string[], opts: GroupOptions<R> = {}): GroupNode<R>[] {
  if (levels.length === 0) return [];
  return mergeChains(build(rows, levels, 0, [], opts));
}

export type DrawItem<R> =
  | { kind: "group"; node: GroupNode<R>; depth: number }
  | { kind: "row"; row: R; depth: number };

/** What to draw, top to bottom: headers, and the rows of each open deepest group.
 *  A folded header hides everything under it; the headers under it keep their own state. */
export function flattenGroups<R>(tree: GroupNode<R>[], isCollapsed: (key: string) => boolean): DrawItem<R>[] {
  const out: DrawItem<R>[] = [];
  const walk = (nodes: GroupNode<R>[], depth: number) => {
    for (const node of nodes) {
      out.push({ kind: "group", node, depth });
      if (isCollapsed(node.key)) continue;
      if (node.children.length > 0) walk(node.children, depth + 1);
      else for (const row of node.rows) out.push({ kind: "row", row, depth: depth + 1 });
    }
  };
  walk(tree, 0);
  return out;
}

export type PagedDrawItem<R> = DrawItem<R> & { continued?: boolean };

/** How many pages `items` fills at `pageSize` lines a page (at least 1). */
export const drawPageCount = (items: unknown[], pageSize: number): number => Math.max(1, Math.ceil(items.length / pageSize));

/** One page of a drawn list (headers count as lines). A page that starts inside a
 *  group first repeats the headers it sits under, marked `continued`. */
export function pageOfDraw<R>(items: DrawItem<R>[], page: number, pageSize: number): PagedDrawItem<R>[] {
  const start = page * pageSize;
  const slice: PagedDrawItem<R>[] = items.slice(start, start + pageSize);
  if (start === 0 || slice.length === 0) return slice;
  const lead: PagedDrawItem<R>[] = [];
  // A row at depth d sits under a header at d - 1; a header at d under one at d - 1.
  let need = slice[0].depth - 1;
  for (let i = start - 1; i >= 0 && need >= 0; i--) {
    const it = items[i];
    if (it.kind === "group" && it.depth === need) {
      lead.unshift({ ...it, continued: true });
      need--;
    }
  }
  return [...lead, ...slice];
}

/** Every header key in the tree (for Collapse all). */
export function allGroupKeys<R>(tree: GroupNode<R>[]): string[] {
  const out: string[] = [];
  const walk = (nodes: GroupNode<R>[]) => { for (const n of nodes) { out.push(n.key); walk(n.children); } };
  walk(tree);
  return out;
}

/** The keys a row sits under, one per level (every prefix of its path). Opening
 *  all of them opens the row's group, whichever level a merged header is keyed at. */
export function pathKeysOf<R>(row: R, levels: string[], get?: GroupOptions<R>["get"]): string[] {
  const path: Array<[string, string]> = [];
  return levels.map((level) => {
    path.push([level, valueAt(row, level, get)]);
    return groupKeyOf(path);
  });
}
