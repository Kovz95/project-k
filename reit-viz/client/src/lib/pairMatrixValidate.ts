// Rank Matrix › Pairs › Validate. Pure.
// At each month-end, every pair ranking's call per pair (each rebuilt from data up to that
// date only) → buildPairMatrix exactly as live → trade the consensus: long the leg the
// average call favours, short the other, for the next h bars. Outcome per pair = the
// log move of A ÷ B (A = the alphabetically first leg) over h bars from that month-end.
// Newey-West t on the monthly series of means.
import { spearman, neweyWestT } from "@/lib/pairRank";
import { buildPairMatrix, legsOf, type PMCall, type PMColKey, type PMColumn } from "@/lib/pairMatrix";

/** ym → pair key → that ranking's call then. */
export type PMHist = Map<string, Map<string, PMCall>>;
/** ym → pair key → forward log move of A ÷ B over h bars, %. */
export type PMFwd = Map<string, Map<string, number>>;

export interface PMStat { mean: number | null; t: number | null; hit: number | null; months: number; perMonth: number }
export interface PMValidate {
  /** Long the consensus leg, every pair with ≥ minHave calls. */
  consensus: PMStat;
  /** The same with any number of calls (≥ 1). */
  consensusAll: PMStat;
  /** Symmetric IC of the consensus position (agreement − 50) vs the forward A ÷ B move. */
  ic: PMStat;
  /** Long the consensus leg, strongest third of consensus only. */
  strong: PMStat;
  agreeing: PMStat; conflicted: PMStat;
  /** Each ranking alone: long the leg it favours. */
  columns: Array<{ k: PMColKey; trade: PMStat }>;
  months: number; decisions: number;
}

const stat = (v: number[], n: number, lag: number): PMStat => ({
  mean: v.length ? v.reduce((a, x) => a + x, 0) / v.length : null,
  t: v.length >= 3 ? neweyWestT(v, lag) : null,
  hit: v.length ? (v.filter((x) => x > 0).length / v.length) * 100 : null,
  months: v.length, perMonth: v.length ? n / v.length : 0,
});
const mean = (v: number[]) => v.reduce((a, x) => a + x, 0) / v.length;

export function validatePairMatrix(hists: Partial<Record<PMColKey, PMHist>>, fwd: PMFwd, h: number, minHave = 2): PMValidate {
  const lag = Math.max(0, Math.ceil(h / 21) - 1);
  const keys = Object.keys(hists) as PMColKey[];
  const acc: Record<string, { v: number[]; n: number }> = {};
  const push = (k: string, v: number[]) => { if (!v.length) return; (acc[k] ??= { v: [], n: 0 }).v.push(mean(v)); acc[k].n += v.length; };
  let used = 0, decisions = 0;
  for (const ym of [...fwd.keys()].sort()) {
    const f = fwd.get(ym)!;
    const cols: PMColumn[] = keys.map((k) => {
      const calls = new Map<string, PMCall>();
      for (const [key, c] of hists[k]!.get(ym) ?? []) if (f.has(key)) calls.set(key, c);
      return { k, calls, t: null, tNote: "" };
    });
    const rows = buildPairMatrix(cols, 1).filter((r) => r.consensus && r.agreement !== 50);
    const oriented = (r: (typeof rows)[number]) => (r.consensus!.long === r.a ? f.get(r.key)! : -f.get(r.key)!);
    const enough = rows.filter((r) => r.have >= minHave);
    if (enough.length) used++;
    decisions += enough.length;
    push("consensus", enough.map(oriented));
    push("consensusAll", rows.map(oriented));
    if (enough.length >= 8) {
      const x = enough.map((r) => r.agreement! - 50), y = enough.map((r) => f.get(r.key)!);
      const ic = spearman([...x, ...x.map((v) => -v)], [...y, ...y.map((v) => -v)]);
      if (ic != null) (acc.ic ??= { v: [], n: 0 }).v.push(ic), (acc.ic.n += enough.length);
    }
    if (enough.length >= 3) { const srt = [...enough].sort((p, q) => q.consensus!.strength - p.consensus!.strength); push("strong", srt.slice(0, Math.max(1, Math.floor(srt.length / 3))).map(oriented)); }
    push("agreeing", enough.filter((r) => !r.conflict).map(oriented));
    push("conflicted", enough.filter((r) => r.conflict).map(oriented));
    for (const c of cols) push(`col:${c.k}`, [...c.calls].map(([key, call]) => (call.long === legsOf(key)[0] ? f.get(key)! : -f.get(key)!)));
  }
  const g = (k: string) => stat(acc[k]?.v ?? [], acc[k]?.n ?? 0, lag);
  return {
    consensus: g("consensus"), consensusAll: g("consensusAll"), ic: g("ic"), strong: g("strong"),
    agreeing: g("agreeing"), conflicted: g("conflicted"),
    columns: keys.map((k) => ({ k, trade: g(`col:${k}`) })),
    months: used, decisions,
  };
}

/** Forward A ÷ B log move (%) over h common bars from each month-end on the pair's common dates. */
export function pairFwdByMonth(px: Map<string, { dates: string[]; adj: ArrayLike<number> }>, keys: string[], h: number, sinceYm: string): PMFwd {
  const out: PMFwd = new Map();
  for (const key of keys) {
    const [a, b] = legsOf(key); const A = px.get(a), B = px.get(b); if (!A || !B) continue;
    const bi = new Map(B.dates.map((d, i) => [d, i] as [string, number]));
    const d: string[] = [], s: number[] = [];
    A.dates.forEach((dt, i) => { const j = bi.get(dt); if (j !== undefined && A.adj[i] > 0 && B.adj[j] > 0) { d.push(dt); s.push(Math.log(A.adj[i]) - Math.log(B.adj[j])); } });
    for (let i = 0; i + 1 < d.length; i++) {
      if (d[i].slice(0, 7) === d[i + 1].slice(0, 7)) continue;
      const ym = d[i].slice(0, 7);
      if (ym < sinceYm || i + h >= d.length) continue;
      (out.get(ym) ?? out.set(ym, new Map()).get(ym)!).set(key, (s[i + h] - s[i]) * 100);
    }
  }
  return out;
}
