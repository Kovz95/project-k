// The Data Explorer's fundamentals revisions (components/FundamentalsTable.tsx): the cells a later upload overwrote,
// from GET /api/fundamentals/:ticker/revisions (oldest first), found by row, cadence and period end. Moved here from
// the table on 2026-12-26 as it stood, so the MCP connector's fundamentals tool marks the cells the table marks. Pure.

export interface Revision { row: string; cadence: "Q" | "FY"; period: string; end: string; old: number; new: number; uploadedAt: string; workbook: string }

/** A cell's key: its row, cadence and period end. */
export const revisionCellKey = (row: string, cadence: "Q" | "FY", end: string): string => `${row}|${cadence}|${end}`;

/** Revisions by cell, in the route's order: a cell revised twice lists both. */
export function revisionsByCell(revisions: Revision[]): Map<string, Revision[]> {
  const m = new Map<string, Revision[]>();
  for (const r of revisions) { const k = revisionCellKey(r.row, r.cadence, r.end); m.set(k, [...(m.get(k) ?? []), r]); }
  return m;
}
