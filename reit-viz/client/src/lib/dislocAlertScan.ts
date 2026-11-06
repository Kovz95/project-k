// A group dislocation scan for the nightly alert. Same legs and kernel as
// dislocGroupScan, but with no Web Workers: the alert thread has none, and it needs
// to stop on a time budget, so the caller walks rows() one at a time.
import { resolveSeriesDataStatic, type DataPoint } from "./macroStatic";
import { groupHistoryLabel, HISTORY_YEARS, idioGroups, type GroupScanName } from "./dislocGroupScan";
import { idioGroupRows, packLeg, packedAligner, scanPairRow, type DislocationRow, type IdioRow, type PackedLeg, type ScanParams, type ScanSkipped } from "./dislocKernel";
import { loadBars } from "./yahooBars";

export { groupHistoryLabel };

export interface DislocLegs {
  legs: PackedLeg[];
  missing: string[];
  stale: string[];
  tooShort: string[];
}

export async function loadDislocLegs(names: GroupScanName[], window: number): Promise<DislocLegs> {
  const seen = new Set<string>();
  const uniq = names.filter((n) => n.label && !seen.has(n.label) && seen.add(n.label));
  const legs: PackedLeg[] = [];
  const tooShort: string[] = [];
  const add = (label: string, dates: string[], values: ArrayLike<number>) => {
    const leg = packLeg(label, dates, values, window);
    if (leg) legs.push(leg);
    else tooShort.push(label);
  };
  const book = uniq.filter((n) => n.inWorkbook);
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < book.length) {
      const n = book[next++];
      const points = await resolveSeriesDataStatic(`${n.label}:close`).catch(() => [] as DataPoint[]);
      add(n.label, points.map((p) => p.time), points.map((p) => p.value));
    }
  }));
  const since = new Date(Date.now() - HISTORY_YEARS * 365.25 * 86400000).toISOString().slice(0, 10);
  const byId = new Map(uniq.filter((n) => !n.inWorkbook).map((n) => [n.label.toUpperCase(), n.label]));
  const report = await loadBars([...byId.keys()], {
    since, fields: ["adjCloses"], origin: self.location.origin,
    onChunk: (rows) => {
      for (const [sym, row] of Object.entries(rows)) {
        const label = byId.get(sym.toUpperCase());
        if (label && row.adjCloses) add(label, row.dates, row.adjCloses);
      }
    },
  });
  // Load order varies; pairs must not.
  const order = new Map(uniq.map((n, i) => [n.label, i]));
  legs.sort((a, b) => order.get(a.ticker)! - order.get(b.ticker)!);
  return { legs, tooShort, missing: report.missing, stale: report.stale };
}

/** All flagged pairs of leg i against the legs after it. */
export function scanLegRow(legs: PackedLeg[], i: number, params: ScanParams, skipped: ScanSkipped): DislocationRow[] {
  const rows: DislocationRow[] = [];
  for (let j = i + 1; j < legs.length; j++) {
    const row = scanPairRow(legs[i], legs[j], packedAligner, params, skipped);
    if (row) rows.push(row);
  }
  return rows;
}

export function idioWork(legs: PackedLeg[], names: GroupScanName[]) {
  return idioGroups(legs, new Map(names.map((n) => [n.label, n.subindustry ?? ""])));
}

export function scanIdioGroup(g: { group: string; members: number[] }, legs: PackedLeg[], params: ScanParams): IdioRow[] {
  return idioGroupRows(g.group, g.members.map((i) => legs[i]), packedAligner, params, () => {});
}
