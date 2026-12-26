// Rank Matrix's Stocks tab (pages/RankMatrix.tsx), what its component did with the rankings, moved as it stood so that
// the page and the connector's run (server/alerts/pageRuns.ts) run the same code: the Run (every column on one load of
// prices, the ones with their own loaders started first), which columns count toward Agreement, the table's filter and
// order, and Validate (the month-end histories the columns lack, then the test). The columns themselves were already
// lib/rankMatrixRun's, the matrix lib/rankMatrix's.
import { NOT_COUNTED, isSplit, type RMColKey, type RMColumn, type RMDelta, type RMRow } from "@/lib/rankMatrix";
import { loadOhlc, colStrength, colLevel, colPca, colSeasonal, colAnalogs, colEarnings, colSignal, colRegime, colHarsi, histSeasonal, histAnalogs, monthEndDates, type RMName, type RMOhlc, type RMProgress, type RMSettings } from "@/lib/rankMatrixRun";
import { histHarsi } from "@/lib/harsiColumn";
import { validateMatrix, forwardByMonth, type RMHist, type RMValidate } from "@/lib/rankMatrixValidate";
import { peerGroups } from "@/lib/vsModelsCompute";

/** Validate's window: five years of month-ends, a 21-bar forward return. */
export const VAL_YEARS = 5, VAL_H = 21;

/** The page's sort: a column, Agreement, Split, the name, or what only the page reads (a snapshot's change, the
 *  seasonal course, the chart's direction). */
export type MatrixSortKey = RMColKey | "agreement" | "split" | "name" | "delta" | "course" | "rest" | "chart";

/** The Run: each column in `want` on one load of prices (Earnings, Live signal and Macro regime start at once, on
 *  their own loaders); each column as it finishes (`done`) or fails (`failed`), the prices when loaded. */
export async function runMatrixColumns(
  names: RMName[], S: RMSettings, want: Set<RMColKey>,
  io: { prog: RMProgress; isCancelled: () => boolean; done: (k: RMColKey, c: RMColumn) => void; failed: (k: RMColKey, e: unknown) => void; started?: () => void; prices: (px: Map<string, RMOhlc>) => void },
): Promise<void> {
  const { prog, isCancelled } = io;
  const settle = (k: RMColKey, p: Promise<RMColumn>) => p.then((c) => { if (!isCancelled()) io.done(k, c); })
    .catch((e) => io.failed(k, e));
  // Earnings and Live signal have their own loaders — start them at once.
  const early = [want.has("earnings") ? settle("earnings", colEarnings(names, prog, isCancelled, S)) : null, want.has("signal") ? settle("signal", colSignal(names, prog, isCancelled, S)) : null, want.has("regime") ? settle("regime", colRegime(names, prog, isCancelled, S)) : null];
  io.started?.();
  const px = await loadOhlc(names, prog, isCancelled);
  io.prices(px);
  const groupOf = peerGroups(names, S);
  if (!isCancelled()) await Promise.all([
    ...early,
    want.has("strength") ? settle("strength", colStrength(px, prog, isCancelled, S)) : null,
    want.has("level") ? settle("level", colLevel(px, prog, isCancelled, S)) : null,
    want.has("pca") ? settle("pca", colPca(px, prog, isCancelled, S)) : null,
    want.has("seasonal") ? settle("seasonal", colSeasonal(px, groupOf, prog, isCancelled, S)) : null,
    want.has("analogs") ? settle("analogs", colAnalogs(px, prog, isCancelled, S)) : null,
    want.has("harsi") ? settle("harsi", colHarsi(names, px, prog, isCancelled)) : null,
  ]);
}

/** The columns Agreement counts: the shown ones, but Level when it doesn't count and what is never counted. */
export function matrixInclude(visible: RMColKey[], levelCounts: boolean): RMColKey[] {
  return visible.filter((k) => (k !== "level" || levelCounts) && !NOT_COUNTED.has(k));
}

/** The table as shown: names with a reading, only splits if asked, what `keep` keeps; in the sort's order, a missing
 *  value last. `own` reads the keys only the page has (course, rest, chart). */
export function shownRows(rows: RMRow[], f: {
  onlySplits: boolean; sort: { k: MatrixSortKey; dir: 1 | -1 }; delta?: Map<string, RMDelta> | null;
  keep?: (r: RMRow) => boolean; own?: (k: "course" | "rest" | "chart", r: RMRow) => number | string | null;
}): RMRow[] {
  const { sort } = f;
  const v = rows.filter((r) => Object.keys(r.cells).length > 0 && (!f.onlySplits || isSplit(r)) && (!f.keep || f.keep(r)));
  const key = (r: RMRow): number | string | null => sort.k === "name" ? r.name : sort.k === "agreement" ? r.agreement : sort.k === "split" ? r.split?.gap ?? null : sort.k === "delta" ? f.delta?.get(r.name)?.dAgree ?? null
    : sort.k === "course" || sort.k === "rest" || sort.k === "chart" ? f.own?.(sort.k, r) ?? null : r.cells[sort.k]?.pct ?? null;
  return v.sort((a, b) => { const x = key(a), y = key(b); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
}

/** Validate's first step: the month-end histories a column doesn't carry (Seasonal, Analogs, HARSI), for the shown
 *  columns that ran, over what was already made. */
export async function matrixExtraHistories(
  px: Map<string, RMOhlc>, names: RMName[], S: RMSettings, vis: Set<RMColKey>, cols: Partial<Record<RMColKey, RMColumn>>,
  extraHist: Partial<Record<RMColKey, RMHist>>, io: { busy: (what: string) => void; cancelled: () => boolean },
): Promise<Partial<Record<RMColKey, RMHist>>> {
  const asOfs = monthEndDates(px, VAL_YEARS);
  const groupOf = peerGroups(names, S);
  const next: Partial<Record<RMColKey, RMHist>> = { ...extraHist };
  if (vis.has("seasonal") && cols.seasonal && !next.seasonal) { io.busy("seasonal history"); next.seasonal = await histSeasonal(px, groupOf, asOfs, () => {}, S); }
  if (vis.has("analogs") && cols.analogs && !next.analogs && !io.cancelled()) {
    io.busy("analog history");
    next.analogs = await histAnalogs(px, VAL_YEARS, (_k, d, t) => io.busy(`analog history ${d}/${t} month-ends`), io.cancelled, S);
  }
  if (vis.has("harsi") && cols.harsi && !next.harsi && !io.cancelled()) { io.busy("HARSI history"); next.harsi = await histHarsi(px, VAL_YEARS, io.cancelled); }
  return next;
}

/** Each shown column's month-end history: the extra one, else its own. */
export function matrixHists(visible: RMColKey[], cols: Partial<Record<RMColKey, RMColumn>>, extra: Partial<Record<RMColKey, RMHist>>): Partial<Record<RMColKey, RMHist>> {
  const h: Partial<Record<RMColKey, RMHist>> = {};
  for (const k of visible) { const x = extra[k] ?? cols[k]?.hist; if (x) h[k] = x; }
  return h;
}

/** Validate: Agreement and each column against the next 21 bars' return, month-end by month-end, over the last five
 *  years of history (when every shown column has one). */
export function matrixValidate(hists: Partial<Record<RMColKey, RMHist>>, px: Map<string, RMOhlc>, visible: RMColKey[], include: RMColKey[], minHave: number): RMValidate {
  const yms = [...(hists[visible.find((k) => k !== "seasonal" && k !== "analogs") ?? visible[0]]?.keys() ?? [])].sort();
  const since = yms.length ? yms[Math.max(0, yms.length - VAL_YEARS * 12)] : "0000-00";
  const fwd = forwardByMonth(px, VAL_H, since);
  return validateMatrix(hists, fwd, VAL_H, include, minHave);
}
