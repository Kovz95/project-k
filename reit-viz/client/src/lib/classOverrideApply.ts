// Classification overrides across BOTH universes (docs/global-classification-edit-plan.md §2.1–2.2).
//
// One override store (lib/reclassificationOverrides → /api/classification-overrides), one key
// per company:
//   - a workbook name → its WORKBOOK ticker (whichever tab the edit came from);
//   - a global-only name → its global ROW ID (GlobalRecord.ticker, upper-cased) — a row id,
//     never the price symbol (6,366 of 9,414 differ: `054052`, `*RY`).
// A global row is "the workbook name" when its ticker, else its fdsTicker, matches a workbook
// ticker (the same rule as mergeScopePool / useGlobalGeoMap).
//
// For names in both, the global view shows the workbook's EFFECTIVE classification (plan D2,
// "workbook wins"), so the two tabs can never disagree about one company.
//
// Pure — no React, no fetch — so the hook, the non-hook loader, the nightly alerts adapter and
// scripts/test-class-overrides-global.ts share it.

export const CLASS_OVERRIDE_FIELDS = ["economy", "sector", "subsector", "industryGroup", "industry", "subindustry"] as const;
export type ClassOverrideField = (typeof CLASS_OVERRIDE_FIELDS)[number];
export type OverrideRecord = Partial<Record<ClassOverrideField, string>>;
export type OverrideMap = Record<string, OverrideRecord>;

type Row = { ticker: string; fdsTicker?: string | null; [k: string]: any };

const up = (s: unknown) => String(s ?? "").trim().toUpperCase();

/** Upper-cased workbook ticker → the workbook's own spelling (the override key). */
export function workbookKeyIndex(workbook: { ticker: string }[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const t of workbook) if (t?.ticker) m.set(up(t.ticker), String(t.ticker));
  return m;
}

/** The override key for a global row, and whether it is a workbook name. */
export function overrideKeyFor(row: Row, wbIndex: Map<string, string>): { key: string; workbookTicker: string | null } {
  const id = up(row.ticker);
  const hit = wbIndex.get(id) ?? (row.fdsTicker ? wbIndex.get(up(row.fdsTicker)) : undefined);
  return hit ? { key: hit, workbookTicker: hit } : { key: id, workbookTicker: null };
}

/** Look up a record whatever the key's case (the server upper-cases; older local keys may not). */
export function overrideFor(overrides: OverrideMap, key: string): OverrideRecord | undefined {
  return overrides[key] ?? overrides[up(key)];
}

/** Rows with their own overrides applied. Rows without one keep their identity. */
export function applyClassOverrides<T extends Row>(rows: T[], overrides: OverrideMap, keyOf: (r: T) => string | null = (r) => r.ticker): T[] {
  if (!rows.length || !overrides || Object.keys(overrides).length === 0) return rows;
  let changed = false;
  const out = rows.map((r) => {
    const k = keyOf(r);
    const o = k ? overrideFor(overrides, k) : undefined;
    if (!o || Object.keys(o).length === 0) return r;
    changed = true;
    return { ...r, ...o };
  });
  return changed ? out : rows;
}

/**
 * The effective global universe: workbook names take the workbook's effective classification
 * (raw workbook + overrides); global-only names take their own override by row id. Rows that
 * change nothing keep their identity (memoised tables don't re-render 9,400 rows).
 */
export function effectiveGlobalRows<T extends Row>(globalRows: T[], rawWorkbook: Row[], overrides: OverrideMap): T[] {
  if (!globalRows.length) return globalRows;
  const ov = overrides ?? {};
  const wbIndex = workbookKeyIndex(rawWorkbook);
  const wbBy = new Map<string, Row>();
  for (const t of rawWorkbook) if (t?.ticker) wbBy.set(String(t.ticker), t);
  let changed = false;
  const out = globalRows.map((g) => {
    const { key, workbookTicker } = overrideKeyFor(g, wbIndex);
    let patch: Record<string, string> | null = null;
    if (workbookTicker) {
      const wb = wbBy.get(workbookTicker);
      const o = overrideFor(ov, key) ?? {};
      for (const f of CLASS_OVERRIDE_FIELDS) {
        // Override, else the workbook value; an empty workbook level keeps the global value.
        const v = (o[f] ?? (wb?.[f] as string | undefined)) || undefined;
        if (v && v !== g[f]) (patch ??= {})[f] = v;
      }
    } else {
      const o = overrideFor(ov, key);
      if (o) for (const f of CLASS_OVERRIDE_FIELDS) if (o[f] && o[f] !== g[f]) (patch ??= {})[f] = o[f]!;
    }
    if (!patch) return g;
    changed = true;
    return { ...g, ...patch };
  });
  return changed ? out : globalRows;
}

/** Workbook rows by their own ticker spelling (the override key). */
export function workbookRowsByKey(rawWorkbook: Row[]): Map<string, Row> {
  const m = new Map<string, Row>();
  for (const t of rawWorkbook) if (t?.ticker) m.set(String(t.ticker), t);
  return m;
}

/**
 * The value "clear to revert" returns a cell to: the raw workbook value for a workbook name
 * (an empty workbook level falls back to the file, as effectiveGlobalRows shows it), else the
 * raw global file value.
 */
export function overrideBaseFor(row: Row, field: ClassOverrideField, wbIndex: Map<string, string>, wbBy: Map<string, Row>, rawGlobalRow: Row | undefined): string {
  const { workbookTicker } = overrideKeyFor(row, wbIndex);
  const wbv = workbookTicker ? wbBy.get(workbookTicker)?.[field] : undefined;
  return String(wbv || rawGlobalRow?.[field] || "");
}

/** Override keys that match neither a workbook ticker nor a global row id (e.g. after a dataset rebuild). */
export function orphanOverrideKeys(overrides: OverrideMap, rawWorkbook: { ticker: string }[], globalRows: Row[]): string[] {
  const known = new Set<string>();
  for (const t of rawWorkbook) known.add(up(t.ticker));
  for (const g of globalRows) known.add(up(g.ticker));
  return Object.keys(overrides ?? {}).filter((k) => !known.has(up(k)));
}
