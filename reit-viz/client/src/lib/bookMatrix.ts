// The Long/Short Book's Matrix in numbers (components/book/BookMatrix.tsx, docs/book-corr-matrix-plan.md): each long
// against each short, each row's and column's average to the other side, "Most hedged first", the long-vs-short overall
// and the long leg against the short leg; and the page's own pairs list and Hedged tile (pages/Book.tsx). The averages
// and the legs weigh each name by its weight today in its leg's basket, under the Book's weighting choice
// (docs/book-baskets-plan.md B2, lib/bookLegs useMatrixWeights). Moved here as they stood so the connector's run (server/alerts/pageRuns.ts, research-book-matrix)
// reads the Book with the page's code. Everything comes from the result the page computed (lib/bookCorr).
import { focusPairRho, legReturns, legStats, type BookCorrResult } from "@/lib/bookCorr";
import type { BookPosition, BookSide } from "@/lib/bookStore";

type Side = BookSide;
export type MatrixOrder = "book" | "hedged";
/** Each name's share of its leg today (lib/bookLegs), per leg. */
export interface MatrixWeights { long: Record<string, number>; short: Record<string, number> }

/** Plain words for a pair's ρ: cover for long vs short, overlap for the same side. */
export function pairWords(rho: number, hedge: boolean): string {
  if (!Number.isFinite(rho)) return "";
  if (hedge) {
    if (rho >= 0.6) return "a good hedge";
    if (rho >= 0.3) return "a partial hedge";
    if (rho >= 0) return "little hedge";
    return "moves against it: adds to the risk";
  }
  if (rho >= 0.6) return "largely the same bet";
  if (rho >= 0.3) return "partly the same bet";
  return "different bets";
}

/** The Matrix's numbers for a result and the book's sides, weighted and ordered as the panel's view says: each name by
 *  its share of its leg (`weights`; a name the leg's weights don't hold counts 0), or every name the same when the
 *  weights are null (still being read, or unreadable). */
export function bookMatrixOf(result: BookCorrResult | null, longs: BookPosition[], shorts: BookPosition[], weights: MatrixWeights | null, order: MatrixOrder) {
  const all = [...longs, ...shorts];
  const weightOf = (() => {
    const m = new Map<string, number>();
    for (const p of shorts) m.set(p.t, weights ? weights.short[p.t] ?? 0 : 1);
    for (const p of longs) m.set(p.t, weights ? weights.long[p.t] ?? 0 : 1);
    return (t: string) => m.get(t) ?? (weights ? 0 : 1);
  })();
  const have = new Set(result?.focusLabels ?? []);
  const side = (() => {
    const m = new Map<string, BookSide>();
    for (const p of longs) m.set(p.t, "long");
    for (const p of shorts) m.set(p.t, "short");
    return m;
  })();

  const rho = (a: string, b: string): { rho: number; n: number } =>
    !result ? { rho: NaN, n: 0 } : a === b ? { rho: 1, n: result.observations } : focusPairRho(result, a, b);
  /** Weighted average ρ of `t` against `others` (itself left out; pairs without a ρ skipped). */
  const avgOf = (t: string, others: string[]): number => {
    let s = 0, w = 0;
    for (const o of others) {
      if (o === t) continue;
      const r = rho(t, o).rho;
      if (!Number.isFinite(r)) continue;
      s += weightOf(o) * r; w += weightOf(o);
    }
    return w > 0 ? s / w : NaN;
  };

  const L = longs.map((p) => p.t), S = shorts.map((p) => p.t);
  const sortBy = (xs: string[], others: string[]) =>
    order === "book" ? xs : [...xs].sort((a, b) => {
      const x = avgOf(a, others), y = avgOf(b, others);
      if (!Number.isFinite(x)) return Number.isFinite(y) ? 1 : 0;
      if (!Number.isFinite(y)) return -1;
      return y - x;
    });
  const rowsL = sortBy(L, S), colsS = sortBy(S, L);

  // Overall long-vs-short average: each pair counts by the two weights multiplied
  // (equal weights → the plain mean, the same number as the Hedged tile).
  const overall = (() => {
    let s = 0, w = 0;
    for (const a of L) for (const b of S) {
      const r = rho(a, b).rho;
      if (!Number.isFinite(r)) continue;
      const ww = weightOf(a) * weightOf(b);
      s += ww * r; w += ww;
    }
    return w > 0 ? s / w : NaN;
  })();

  // Long leg vs short leg.
  const legs = (() => {
    if (!result || !result.focusReturns?.length || !longs.length || !shorts.length) return null;
    const ll = legReturns(result, longs.map((p) => ({ label: p.t, weight: weightOf(p.t) })));
    const sl = legReturns(result, shorts.map((p) => ({ label: p.t, weight: weightOf(p.t) })));
    return legStats(result.axisDays, ll, sl, result.freq === "weekly" ? 13 : 63);
  })();

  return { all, weighted: weights !== null, weightOf, have, side, rho, avgOf, L, S, rowsL, colsS, overall, legs };
}
export type BookMatrix = ReturnType<typeof bookMatrixOf>;

/** The name on the other side a row moves most with (the Matrix's last column). */
export function bestAgainst(rho: BookMatrix["rho"], r: string, others: string[]): { best: string; bestRho: number } {
  let best = "", bestRho = -Infinity;
  for (const c of others) { const x = rho(r, c).rho; if (Number.isFinite(x) && x > bestRho) { bestRho = x; best = c; } }
  return { best, bestRho };
}

export type BookPairRow = { key: string; a: string; b: string; sa: Side; sb: Side; kind: "hedge" | "long2" | "short2"; rho: number; n: number };

/** Every pair of the book with a ρ, a long first in a hedge pair (the page's Pairs panel). */
export function bookPairsOf(result: BookCorrResult | null, vLongs: BookPosition[], vShorts: BookPosition[]): BookPairRow[] {
  if (!result) return [];
  const all = [...vLongs.map((p) => ({ t: p.t, s: "long" as Side })), ...vShorts.map((p) => ({ t: p.t, s: "short" as Side }))];
  const out: BookPairRow[] = [];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    // Long first in a hedge pair.
    const [x, y] = all[i].s === "short" && all[j].s === "long" ? [all[j], all[i]] : [all[i], all[j]];
    const { rho, n } = focusPairRho(result, x.t, y.t);
    if (!Number.isFinite(rho)) continue;
    const kind: BookPairRow["kind"] = x.s !== y.s ? "hedge" : x.s === "long" ? "long2" : "short2";
    out.push({ key: `${x.t}-${y.t}`, a: x.t, b: y.t, sa: x.s, sb: y.s, kind, rho, n });
  }
  return out;
}

/** The Hedged tile and its same-side twin: the plain average ρ of the hedge pairs and of the same-side pairs. */
export function avgRhoOf(bookPairs: BookPairRow[]): { hedge: number; same: number } {
  let hs = 0, hc = 0, ss = 0, sc = 0;
  for (const p of bookPairs) {
    if (p.kind === "hedge") { hs += p.rho; hc++; } else { ss += p.rho; sc++; }
  }
  return { hedge: hc ? hs / hc : NaN, same: sc ? ss / sc : NaN };
}
