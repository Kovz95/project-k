// Earnings Momentum Rank — rank stocks on their latest earnings print, point-in-time:
//   · reaction: prior close → reaction-bar close on the latest print (lib/earningsReaction);
//   · surprise: that print's surprise on the page's basis (default: Street FY1
//     revision across the print) — only once its measurement window has closed;
//   · drift: reaction close → today, the post-earnings drift so far;
//   · guidance: the latest guidance issue vs consensus (%, lib/guidanceMetrics)
//     within the past year.
// Each component is a percentile within the scope on the date; the score is the
// mean of the enabled components a stock has (≥ 2, or all if fewer are enabled).
// Pure — prints/guidance are loaded on the page.
import { spearman, neweyWestT } from "@/lib/pairRank";
import { monthEndIdx } from "@/lib/signalRank";

export type EMKey = "reaction" | "surprise" | "drift" | "guidance";
export const EM_COMPONENTS: Array<{ k: EMKey; label: string; hint: string }> = [
  { k: "reaction", label: "Reaction", hint: "Prior close → reaction-bar close on the latest print, %." },
  { k: "surprise", label: "Surprise", hint: "The latest print's surprise (default: Street FY1 revision across the print), once its window has closed." },
  { k: "drift", label: "Drift since", hint: "Reaction close → today, % (post-earnings drift so far)." },
  { k: "guidance", label: "Guidance vs cons", hint: "Latest guidance issue vs consensus at issue, % (past 12 months)." },
];

export interface EMPrint { reactionIdx: number; reactionDate: string; reactionRet: number; surprisePct: number | null; surpriseBars: number | null; reportDate: string }
export interface EMInputs { ticker: string; dates: string[]; closes: number[]; prints: EMPrint[]; guidance: Array<{ time: string; value: number }> }
export interface EMCfg { h: number; /** The latest print must be at most this many bars old. */ maxAgeBars: number; /** Surprise window when the print doesn't say. */ surpriseBars: number; guidanceDays: number; years: number }
export const EM_DEFAULTS: EMCfg = { h: 21, maxAgeBars: 95, surpriseBars: 3, guidanceDays: 365, years: 5 };

export interface EMPoint {
  ym: string; date: string;
  printDate: string | null; reactionDate: string | null; barsSince: number | null;
  reaction: number | null; surprise: number | null; drift: number | null; guidance: number | null; guidanceDate: string | null;
  fwd: number | null;
}
export interface EMTicker { ticker: string; now: EMPoint; months: EMPoint[] }

const addDays = (d: string, k: number) => new Date(Date.parse(d + "T00:00:00Z") + k * 864e5).toISOString().slice(0, 10);

export function emPointAt(x: EMInputs, m: number, cfg: EMCfg): EMPoint {
  const d = x.dates[m];
  let e: EMPrint | null = null;
  for (const p of x.prints) if (p.reactionIdx <= m && (!e || p.reactionIdx > e.reactionIdx)) e = p;
  if (e && m - e.reactionIdx > cfg.maxAgeBars) e = null;
  const sb = e ? (e.surpriseBars ?? cfg.surpriseBars) : 0;
  const from = addDays(d, -cfg.guidanceDays);
  let g: { time: string; value: number } | null = null;
  for (const p of x.guidance) if (p.time <= d && p.time >= from && Number.isFinite(p.value) && (!g || p.time > g.time)) g = p;
  const c = x.closes;
  return {
    ym: d.slice(0, 7), date: d,
    printDate: e?.reportDate ?? null, reactionDate: e?.reactionDate ?? null, barsSince: e ? m - e.reactionIdx : null,
    reaction: e ? e.reactionRet : null,
    surprise: e && e.surprisePct != null && e.reactionIdx + sb <= m ? e.surprisePct : null,
    drift: e && c[e.reactionIdx] > 0 ? (c[m] / c[e.reactionIdx] - 1) * 100 : null,
    guidance: g ? g.value : null, guidanceDate: g ? g.time : null,
    fwd: m + cfg.h < c.length && c[m] > 0 ? Math.log(c[m + cfg.h] / c[m]) * 100 : null,
  };
}

export function computeEarningsMomentum(x: EMInputs, cfg: EMCfg): EMTicker | null {
  const n = x.closes.length;
  if (n < 260) return null;
  const since = n - 1 - Math.round(cfg.years * 252) - cfg.h;
  const months = monthEndIdx(x.dates).filter((m) => m >= Math.max(252, since) && m < n - 1).map((m) => emPointAt(x, m, cfg));
  return { ticker: x.ticker, now: emPointAt(x, n - 1, cfg), months };
}

export interface EMScored { p: EMPoint; pct: Record<EMKey, number | null>; score: number | null }
export function scoreEM(points: EMPoint[], enabled: EMKey[]): EMScored[] {
  const pct = new Map<EMKey, Map<number, number>>();
  for (const k of EM_COMPONENTS.map((c) => c.k)) {
    const v = points.map((p, i) => ({ i, v: p[k] })).filter((x): x is { i: number; v: number } => x.v != null && Number.isFinite(x.v)).sort((a, b) => a.v - b.v);
    const m = new Map<number, number>();
    // Mid-rank for ties, scaled 0–100.
    for (let r = 0; r < v.length;) { let q = r; while (q + 1 < v.length && v[q + 1].v === v[r].v) q++; const pr = v.length > 1 ? (((r + q) / 2) / (v.length - 1)) * 100 : 50; for (let z = r; z <= q; z++) m.set(v[z].i, pr); r = q + 1; }
    pct.set(k, m);
  }
  const need = Math.min(2, enabled.length);
  return points.map((p, i) => {
    const pc = Object.fromEntries(EM_COMPONENTS.map((c) => [c.k, pct.get(c.k)!.get(i) ?? null])) as Record<EMKey, number | null>;
    const have = enabled.map((k) => pc[k]).filter((v): v is number => v != null);
    return { p, pct: pc, score: have.length >= need && have.length > 0 ? have.reduce((a, x) => a + x, 0) / have.length : null };
  });
}

export interface EMTest { k: EMKey | "score"; ic: number | null; t: number | null; hit: number | null; tmb: number | null; tmbT: number | null; months: number }
export function validateEM(rows: EMTicker[], enabled: EMKey[], h: number): { tests: EMTest[]; decisions: number; months: number } {
  const by = new Map<string, EMPoint[]>();
  for (const r of rows) for (const p of r.months) if (p.fwd != null) (by.get(p.ym) ?? by.set(p.ym, []).get(p.ym)!).push(p);
  const yms = [...by.keys()].sort();
  const lag = Math.max(0, Math.ceil(h / 21) - 1);
  const keys: Array<EMKey | "score"> = ["score", ...EM_COMPONENTS.map((c) => c.k)];
  const acc = new Map(keys.map((k) => [k, { ics: [] as number[], tmb: [] as number[] }]));
  let decisions = 0;
  for (const ym of yms) {
    const sc = scoreEM(by.get(ym)!, enabled);
    for (const k of keys) {
      const c = sc.map((x) => ({ s: k === "score" ? x.score : x.p[k], f: x.p.fwd! })).filter((x): x is { s: number; f: number } => x.s != null && Number.isFinite(x.s));
      if (k === "score") decisions += c.length;
      if (c.length < 8) continue;
      const ic = spearman(c.map((x) => x.s), c.map((x) => x.f)); if (ic != null) acc.get(k)!.ics.push(ic);
      const srt = [...c].sort((a, b) => b.s - a.s), q = Math.max(1, Math.floor(srt.length / 3));
      const mean = (v: typeof c) => v.reduce((a, x) => a + x.f, 0) / v.length;
      acc.get(k)!.tmb.push(mean(srt.slice(0, q)) - mean(srt.slice(srt.length - q)));
    }
  }
  const st = (v: number[]) => ({ mean: v.length ? v.reduce((a, x) => a + x, 0) / v.length : null, t: v.length >= 3 ? neweyWestT(v, lag) : null, hit: v.length ? (v.filter((x) => x > 0).length / v.length) * 100 : null });
  return { tests: keys.map((k) => { const a = st(acc.get(k)!.ics), b = st(acc.get(k)!.tmb); return { k, ic: a.mean, t: a.t, hit: a.hit, tmb: b.mean, tmbT: b.t, months: acc.get(k)!.ics.length }; }), decisions, months: yms.length };
}
