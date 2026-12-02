// "Chart says" column text (docs/absolute-direction-plan.md §4): ONE source for the header,
// hover, filter, sort and CSV of every Chart says column. The cell is
// components/DirectionBadge; the data is lib/useAbsDirection.
import type { Hint } from "@/lib/hints/types";
import { G, GH } from "@/lib/columns/glossary";
import { DIR_VERDICTS, VERDICT_LABEL, partLines, type DirRecord, type DirVerdict } from "@/lib/absDirection";
import type { DirCell } from "@/lib/useAbsDirection";
import type { FilterColumn } from "@/lib/columnFilters";

export const DIRECTION_HEADER = G.chartSays;
export const DIRECTION_FILTER_LABEL = `${G.chartSays} (own chart: up / down)`;
export const directionHint = (): Hint => GH.chartSays();
/** Pair rows (two leg badges): `legs` names them, e.g. "Long leg / short leg". */
export const directionPairHint = (legs = "Long leg / short leg"): Hint => ({
  does: `${legs}, each from its own chart. ${GH.chartSays().does}`,
  read: "Each leg: ▲▲ Up · ▲ Lean up · – Flat · ▼ Lean down · ▼▼ Down; hover a leg for its five checks, days held and record. Sorts by the first leg's score minus the second's (−10 to +10): high = the charts back the trade (long rising, short falling), low = they fight it. Both legs falling can still be a good pair, but it's worth knowing.",
  note: GH.chartSays().note,
});

export const VERDICT_MARK: Record<DirVerdict, string> = { up: "▲▲", leanUp: "▲", flat: "–", leanDown: "▼", down: "▼▼" };
/** Sort value: the score (null sorts last). */
export const directionSort = (c: DirCell | null | undefined): number | null => (c ? c.s : null);
/** Filter / facet value: the verdict word. */
export const directionValue = (c: DirCell | null | undefined): string | null => (c ? VERDICT_LABEL[c.v] : null);
export const directionCsv = (c: DirCell | null | undefined): string => (c ? `${VERDICT_LABEL[c.v]} (${c.s >= 0 ? "+" : ""}${c.s})` : "");
/** Pair rows (long leg, short leg): long score − short score, HALVED so it sits on the
 *  single-name −5..+5 scale (tables that mix stocks and pairs sort on one scale). */
export const directionPairSort = (ca: DirCell | null | undefined, cb: DirCell | null | undefined): number | null => (ca && cb ? (ca.s - cb.s) / 2 : null);
export const directionPairValue = (ca: DirCell | null | undefined, cb: DirCell | null | undefined): string | null => (ca && cb ? `${directionValue(ca)} / ${directionValue(cb)}` : null);
export const directionPairCsv = (ca: DirCell | null | undefined, cb: DirCell | null | undefined): string => `${directionCsv(ca)} / ${directionCsv(cb)}`;
/** Facet order for "cat" filters. */
export const DIRECTION_FACETS = DIR_VERDICTS.map((v) => VERDICT_LABEL[v]);

/** A FilterColumn for a table whose rows carry a symbol. */
export function directionFilterColumn<T>(get: (row: T) => DirCell | null | undefined, key = "chartSays"): FilterColumn<T> {
  return { key, type: "cat", label: DIRECTION_FILTER_LABEL, get: (r) => directionValue(get(r)), facetOrder: DIRECTION_FACETS };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
export function recordLine(rec: DirRecord | null | undefined, v: DirVerdict, w: boolean): string {
  const h = rec?.h1;
  if (!h || !h.by[v]?.n) return "";
  const b = h.by[v];
  return `Record (${w ? "workbook names" : `${rec!.names.toLocaleString()} global names`}, month-ends since ${rec!.since.slice(0, 4)}): names reading ${VERDICT_LABEL[v]} rose the next month ${pct(b.rose)} of the time (avg ${b.mean >= 0 ? "+" : ""}${pct(b.mean)}) vs ${pct(h.all.rose)} for all names (avg ${h.all.mean >= 0 ? "+" : ""}${pct(h.all.mean)}).`;
}

export function directionTitle(c: DirCell): string {
  return [
    c.old ? `OLD READING — this name's prices stop on ${c.a} (the rest are read to ${c.asOf}).` : "",
    `Chart says: ${VERDICT_LABEL[c.v]} (score ${c.s >= 0 ? "+" : ""}${c.s} of ±5) for ${c.d} day${c.d === 1 ? "" : "s"} · as of ${c.a}`,
    ...partLines(c.p),
    recordLine(c.rec, c.v, c.w),
    "The trend of this stock's own chart — absolute, not vs the other names. A description, not a forecast.",
  ].filter(Boolean).join("\n");
}
