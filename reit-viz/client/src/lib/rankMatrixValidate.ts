// Rank Matrix › Validate (docs/rank-matrix-plan.md P2). Pure.
// At each month-end, every column's oriented value per name (each built from data up to
// that date only by its own kernel) → percentiles within that month's names → Agreement
// (equal-weight mean, ≥ minHave) and Split (best − worst), exactly as the live matrix.
// Outcome = each name's next-h-bar log return from that month-end. Newey-West t on the
// monthly series.
import { spearman, neweyWestT } from "@/lib/pairRank";
import { buildMatrix, type RMColKey, type RMColumn } from "@/lib/rankMatrix";

/** ym → name → oriented value. */
export type RMHist = Map<string, Map<string, number>>;
/** ym → name → forward log return, %. */
export type RMFwd = Map<string, Map<string, number>>;

export interface RMStat { mean: number | null; t: number | null; hit: number | null; months: number; perMonth: number }
export interface RMValidate {
  agreement: { ic: RMStat; tmb: RMStat };
  /** Each column alone on the same months and outcome. */
  columns: Array<{ k: RMColKey; ic: RMStat; tmb: RMStat }>;
  /** Agreement's IC among consensus names (split below that month's median) vs contested names. */
  consensusIc: RMStat; contestedIc: RMStat;
  /** Mean forward return of the most-contested third minus the least-contested third. */
  splitSpread: RMStat;
  months: number; decisions: number;
}

const stat = (v: number[], n: number, lag: number): RMStat => ({
  mean: v.length ? v.reduce((a, x) => a + x, 0) / v.length : null,
  t: v.length >= 3 ? neweyWestT(v, lag) : null,
  hit: v.length ? (v.filter((x) => x > 0).length / v.length) * 100 : null,
  months: v.length, perMonth: v.length ? n / v.length : 0,
});

function icAndTmb(pairs: Array<{ s: number; f: number }>): { ic: number | null; tmb: number | null } {
  if (pairs.length < 8) return { ic: null, tmb: null };
  const ic = spearman(pairs.map((p) => p.s), pairs.map((p) => p.f));
  const srt = [...pairs].sort((a, b) => b.s - a.s), q = Math.max(1, Math.floor(srt.length / 3));
  const m = (v: typeof pairs) => v.reduce((a, x) => a + x.f, 0) / v.length;
  return { ic, tmb: m(srt.slice(0, q)) - m(srt.slice(srt.length - q)) };
}

export function validateMatrix(hists: Partial<Record<RMColKey, RMHist>>, fwd: RMFwd, h: number, include: RMColKey[], minHave = 3): RMValidate {
  const lag = Math.max(0, Math.ceil(h / 21) - 1);
  const keys = Object.keys(hists) as RMColKey[];
  const yms = [...fwd.keys()].sort();
  const acc = { aIc: [] as number[], aTmb: [] as number[], cons: [] as number[], cont: [] as number[], split: [] as number[] };
  const colAcc = new Map(keys.map((k) => [k, { ic: [] as number[], tmb: [] as number[], n: 0 }]));
  let decisions = 0, used = 0, aN = 0, consN = 0, contN = 0, splitN = 0;
  for (const ym of yms) {
    const f = fwd.get(ym)!;
    const cols: RMColumn[] = keys.map((k) => {
      const m = hists[k]!.get(ym) ?? new Map<string, number>();
      const cells = new Map<string, { v: number; text: string }>();
      for (const [n, v] of m) if (Number.isFinite(v) && f.has(n)) cells.set(n, { v, text: "" });
      return { k, cells, t: null, tNote: "", missing: 0 };
    });
    const names = [...f.keys()];
    const rows = buildMatrix(names, cols, include, minHave).filter((r) => r.agreement != null);
    if (rows.length >= 8) used++;
    decisions += rows.length;
    const a = icAndTmb(rows.map((r) => ({ s: r.agreement!, f: f.get(r.name)! })));
    if (a.ic != null) { acc.aIc.push(a.ic); acc.aTmb.push(a.tmb!); aN += rows.length; }
    for (const c of cols) {
      const x = icAndTmb([...c.cells].map(([n, v]) => ({ s: v.v, f: f.get(n)! })));
      if (x.ic != null) { const ca = colAcc.get(c.k)!; ca.ic.push(x.ic); ca.tmb.push(x.tmb!); ca.n += c.cells.size; }
    }
    const withSplit = rows.filter((r) => r.split != null);
    if (withSplit.length >= 16) {
      const srt = [...withSplit].sort((p, q) => p.split!.gap - q.split!.gap);
      const half = Math.floor(srt.length / 2);
      const lo = srt.slice(0, half), hi = srt.slice(half);
      const ic = (v: typeof srt) => (v.length >= 8 ? spearman(v.map((r) => r.agreement!), v.map((r) => f.get(r.name)!)) : null);
      const c1 = ic(lo), c2 = ic(hi);
      if (c1 != null) { acc.cons.push(c1); consN += lo.length; }
      if (c2 != null) { acc.cont.push(c2); contN += hi.length; }
      const q = Math.max(1, Math.floor(srt.length / 3));
      const mean = (v: typeof srt) => v.reduce((s, r) => s + f.get(r.name)!, 0) / v.length;
      acc.split.push(mean(srt.slice(srt.length - q)) - mean(srt.slice(0, q))); splitN += srt.length;
    }
  }
  return {
    agreement: { ic: stat(acc.aIc, aN, lag), tmb: stat(acc.aTmb, aN, lag) },
    columns: keys.map((k) => { const c = colAcc.get(k)!; return { k, ic: stat(c.ic, c.n, lag), tmb: stat(c.tmb, c.n, lag) }; }),
    consensusIc: stat(acc.cons, consN, lag), contestedIc: stat(acc.cont, contN, lag), splitSpread: stat(acc.split, splitN, lag),
    months: used, decisions,
  };
}

/** Forward log returns (%) from each name's month-ends, keyed by ym. */
export function forwardByMonth(series: Map<string, { dates: string[]; adj: ArrayLike<number> }>, h: number, sinceYm: string): RMFwd {
  const out: RMFwd = new Map();
  for (const [name, s] of series) {
    const d = s.dates;
    for (let i = 0; i < d.length - 1; i++) {
      if (d[i].slice(0, 7) === d[i + 1].slice(0, 7)) continue; // not a month-end
      const ym = d[i].slice(0, 7);
      if (ym < sinceYm || i + h >= d.length) continue;
      const a = s.adj[i], b = s.adj[i + h];
      if (!(a > 0 && b > 0)) continue;
      (out.get(ym) ?? out.set(ym, new Map()).get(ym)!).set(name, Math.log(b / a) * 100);
    }
  }
  return out;
}
