// Rank Matrix › Pairs: what the tab (components/rankMatrix/PairMatrixTab.tsx) does with the pair rankings, moved
// out of the component as it stood so that the connector's run (server/alerts/pageRuns.ts, research-rank-matrix-pairs)
// is the page's own code: the pairs in scope, the Run on one load of the legs' prices, the table's filter and order,
// and Validate's extra histories and its test. The rankings are lib/pairMatrixRun's; the matrix is lib/pairMatrix's.
import { buildPairMatrix, legsOf, pairKey, PM_COLUMNS, type PMColKey, type PMColumn, type PMRow } from "@/lib/pairMatrix";
import { colBook, colDisloc, colEarningsPairs, colSeasonalPairs, histDisloc, histSeasonalPairs, type BookSnapRef } from "@/lib/pairMatrixRun";
import { pairFwdByMonth, validatePairMatrix, type PMHist, type PMValidate } from "@/lib/pairMatrixValidate";
import { loadOhlc, monthEndDates, type RMName, type RMOhlc } from "@/lib/rankMatrixRun";
import { scopePairs } from "@/lib/pairEarnings";

export type PairPeers = "subindustry" | "any";
export type PairSortKey = PMColKey | "consensus" | "split" | "pair" | "chart";
/** The Run button is off above this many pairs. */
export const PAIR_MAX = 20000;
/** Validate's horizon (bars). */
export const PAIR_VAL_H = 21;

/** The pairs the tab ranks: every two names (or two of one sub-industry), and the Pair Book's pairs in scope always. */
export function matrixPairs(names: RMName[], peers: PairPeers, snap: BookSnapRef | null): Array<[string, string]> {
  const inScope = new Set(names.map((n) => n.ticker.toUpperCase()));
  const g = new Map(names.map((n) => [n.ticker, n.group]));
  const base = scopePairs(names.map((n) => n.ticker), peers === "any" ? undefined : (t) => g.get(t) ?? "");
  const have = new Set(base.map(([a, b]) => pairKey(a, b)));
  // Pair Book pairs in scope are always included, whatever the peer rule.
  if (snap) for (const k of snap.book.d) { const [l, s] = k.split(">"); if (l && s && inScope.has(l.toUpperCase()) && inScope.has(s.toUpperCase()) && !have.has(pairKey(l, s))) { have.add(pairKey(l, s)); base.push(legsOf(pairKey(l, s))); } }
  return base;
}

/** The tab's Run: the Pair Book column at once, Relative earnings started first on its own loader, then the legs'
 *  prices once and the two price rankings on them. Each column is handed to `done` as it settles (not after a
 *  cancel) or its error to `failed`. */
export async function runPairColumns(names: RMName[], pairs: Array<[string, string]>, snap: BookSnapRef | null, io: {
  prog: (k: string, done: number, total: number) => void; isCancelled: () => boolean;
  book: (c: PMColumn) => void; done: (k: PMColKey, c: PMColumn) => void; failed: (k: PMColKey, e: unknown) => void;
  started?: () => void; prices: (px: Map<string, RMOhlc>, legs: number) => void;
}): Promise<void> {
  const { prog, isCancelled } = io;
  const inScope = new Set(names.map((n) => n.ticker.toUpperCase()));
  const settle = (k: PMColKey, p: Promise<PMColumn>) => p.then((c) => { if (!isCancelled()) io.done(k, c); }).catch((e) => io.failed(k, e));
  io.book(colBook(snap, inScope));
  const early = settle("earnings", colEarningsPairs(names, pairs, prog, isCancelled));
  const legs = [...new Set(pairs.flat())];
  io.started?.();
  const px = await loadOhlc(names.filter((n) => legs.includes(n.ticker)), (_k, d, t) => prog("prices", d, t), isCancelled);
  io.prices(px, legs.length);
  if (!isCancelled()) await Promise.all([early, settle("disloc", colDisloc(px, pairs, prog, isCancelled)), settle("seasonal", colSeasonalPairs(px, pairs, prog, isCancelled))]);
}

/** The table's rows: pairs with calls from at least `minHave` rankings (conflicts only if asked), in the sort's order,
 *  missing values last. `chart` (the Chart says spread) is the page's own: `chart(r)` gives it. */
export function shownPairRows(rows: PMRow[], o: { minHave: number; onlyConflict: boolean; sort: { k: PairSortKey; dir: 1 | -1 }; chart?: (r: PMRow) => number | null }): PMRow[] {
  const { sort } = o;
  const v = rows.filter((r) => r.have >= o.minHave && (!o.onlyConflict || r.conflict));
  const key = (r: PMRow): number | string | null => sort.k === "pair" ? r.key : sort.k === "consensus" ? r.consensus?.strength ?? null : sort.k === "split" ? r.split : sort.k === "chart" ? o.chart?.(r) ?? null : r.cells[sort.k] ? Math.abs(r.cells[sort.k]!.pos - 50) : null;
  return v.sort((a, b) => { const x = key(a), y = key(b); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
}

/** The matrix of the columns that ran, in the tab's column order. */
export const pairRows = (cols: Partial<Record<PMColKey, PMColumn>>): PMRow[] => buildPairMatrix(PM_COLUMNS.map((c) => cols[c.k]).filter((c): c is PMColumn => !!c), 1);

/** Validate's step 1: the month-end histories Disloc reversion and Seasonal pairs lack (Relative earnings has its own). */
export async function pairExtraHistories(px: Map<string, RMOhlc>, pairs: Array<[string, string]>, extra: Partial<Record<PMColKey, PMHist>>, io: { busy: (s: string) => void; cancelled: () => boolean }): Promise<Partial<Record<PMColKey, PMHist>>> {
  const asOfs = monthEndDates(px, 5), next = { ...extra };
  if (!next.disloc) { io.busy("disloc history"); next.disloc = await histDisloc(px, pairs, asOfs, (_k, d, t) => io.busy(`disloc history ${d}/${t} pairs`), io.cancelled); }
  if (!next.seasonal && !io.cancelled()) { io.busy("seasonal history"); next.seasonal = await histSeasonalPairs(px, pairs, asOfs, () => {}); }
  return next;
}

/** The histories Validate reads; it runs when all three are there. */
export function pairHists(cols: Partial<Record<PMColKey, PMColumn>>, extra: Partial<Record<PMColKey, PMHist>>): Partial<Record<PMColKey, PMHist>> {
  const h: Partial<Record<PMColKey, PMHist>> = {};
  if (extra.disloc) h.disloc = extra.disloc;
  if (extra.seasonal) h.seasonal = extra.seasonal;
  if (cols.earnings?.hist) h.earnings = cols.earnings.hist;
  return h;
}
export const pairHistsReady = (h: Partial<Record<PMColKey, PMHist>>): boolean => !!(h.disloc && h.seasonal && h.earnings);

/** Validate's test: the consensus and each ranking against the favoured leg less the other over the next 21 bars. */
export function pairValidate(hists: Partial<Record<PMColKey, PMHist>>, px: Map<string, RMOhlc>, minHave: number): PMValidate {
  const keys = new Set<string>(); for (const hh of Object.values(hists)) for (const m of hh!.values()) for (const k of m.keys()) keys.add(k);
  const yms = [...hists.earnings!.keys(), ...hists.seasonal!.keys()].sort();
  const since = yms.length ? yms[0] : "0000-00";
  return validatePairMatrix(hists, pairFwdByMonth(px, [...keys], PAIR_VAL_H, since), PAIR_VAL_H, Math.min(minHave, 3));
}
