// Live Signal Rank — the optimizers' "which strategy works on this stock?"
// question asked walk-forward, across stocks.
//
// Per stock, at each month-end decision date m:
//   · candidates = every catalog signal × preset × direction (lib/universalSignalCatalog;
//     all 44 price/volume detectors are causal — scripts/audit-signal-causality.ts);
//   · live = fired within the last `liveBars` bars up to m;
//   · training stats use only trades that FINISHED by m (event i with i + h ≤ m);
//   · pick = the live candidate with the best training t (≥ minT, ≥ minOcc trades).
// The pick's outcome is the direction-signed log return from m over h bars.
// A stock's walk-forward RECORD at date t = the outcomes of its past picks that
// had finished by t. Today's list: stocks with a live pick, ranked by that record.
// Validate (cross-sectional): does ranking by the record predict the next h bars?
// Pure — detection runs in workers/signalRank.worker.ts.
import { spearman, neweyWestT } from "@/lib/pairRankStats";

export interface SRCfg {
  /** Holding horizon in bars. */
  h: number;
  /** A candidate is live when it fired within this many bars (inclusive of today). */
  liveBars: number;
  /** Fewest finished training trades a candidate needs. */
  minOcc: number;
  /** Least training t-stat for a candidate to be picked. */
  minT: number;
  /** Signal settings firing more often than this (events per year of history) are dropped: an always-live signal isn't an event. */
  maxPerYear: number;
  /** Bar size (frequency plan F3 #11): weekly runs on COMPLETED weeks; h / liveBars stay in trading
   *  days and convert to weeks. Absent = daily. */
  bars?: "daily" | "weekly";
  /** Bars per year of the series walkForward sees (set by computeTicker; default 252). */
  barsPerYear?: number;
}
export const SR_DEFAULTS: SRCfg = { h: 21, liveBars: 5, minOcc: 8, minT: 1, maxPerYear: 24 };

export type SRRankBy = "expected" | "mean" | "hit" | "t" | "inSampleT";
export const SR_RANK_BY: Array<{ v: SRRankBy; label: string; hint: string }> = [
  { v: "expected", label: "Expected (WF)", hint: "Walk-forward mean outcome shrunk for few picks: mean · n / (n + 3)." },
  { v: "mean", label: "WF mean", hint: "Mean outcome of this stock's past picks." },
  { v: "hit", label: "WF hit %", hint: "Share of past picks that made money." },
  { v: "t", label: "WF t", hint: "t-stat of the past picks' outcomes." },
  { v: "inSampleT", label: "In-sample t (control)", hint: "The picked signal's own training t-stat — what a plain optimizer would rank by." },
];

export interface SRCand { key: string; label: string; signalId: string; dir: 1 | -1; idx: number[] }
export interface SRPick { key: string; label: string; signalId: string; dir: 1 | -1; n: number; mean: number; t: number; lastIdx: number }
export interface SRRec { n: number; mean: number | null; hit: number | null; t: number | null }
export interface SRMonth { ym: string; m: number; date: string; pick: SRPick | null; fwd: number | null; rec: SRRec }
export interface SRTicker {
  ticker: string;
  asOf: string;
  months: SRMonth[];
  /** Today's pick (decision at the last bar) and the record as of today. */
  now: { pick: SRPick | null; rec: SRRec; lastSignalDate: string | null; recent: Array<{ date: string; label: string; dir: 1 | -1; fwd: number | null }> };
  cands: number;
}

const upper = (a: number[], x: number) => { let lo = 0, hi = a.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (a[mid] <= x) lo = mid + 1; else hi = mid; } return lo; };

export function recOf(v: number[]): SRRec {
  const n = v.length;
  if (!n) return { n: 0, mean: null, hit: null, t: null };
  const mean = v.reduce((s, x) => s + x, 0) / n;
  const sd = n > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)) : 0;
  return { n, mean, hit: (v.filter((x) => x > 0).length / n) * 100, t: n > 1 && sd > 0 ? (mean / sd) * Math.sqrt(n) : null };
}

/** Month-end bar indices (last bar of each calendar month) of a date list. */
export function monthEndIdx(dates: string[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < dates.length; i++) if (i === dates.length - 1 || dates[i + 1].slice(0, 7) !== dates[i].slice(0, 7)) out.push(i);
  return out;
}

/** The whole walk-forward for one stock. `cands[].idx` must be sorted ascending and causal. */
export function walkForward(ticker: string, dates: string[], closes: ArrayLike<number>, cands: SRCand[], cfg: SRCfg): SRTicker {
  const n = closes.length, { h, liveBars, minOcc, minT } = cfg, maxPerYear = cfg.maxPerYear ?? Infinity;
  const perYear = cfg.barsPerYear ?? 252;
  // Per-candidate event returns + prefix sums (events in index order).
  const prep = cands.map((c) => {
    const idx = c.idx.filter((i) => i >= 0 && i < n);
    const r: number[] = [], S = [0], SS = [0];
    for (const i of idx) { const v = i + h < n && closes[i] > 0 && closes[i + h] > 0 ? c.dir * Math.log(closes[i + h] / closes[i]) * 100 : 0; r.push(v); S.push(S[S.length - 1] + v); SS.push(SS[SS.length - 1] + v * v); }
    return { c, idx, S, SS };
  });
  const pickAt = (t: number): SRPick | null => {
    let best: SRPick | null = null;
    for (const p of prep) {
      const live = upper(p.idx, t); // events ≤ t
      if (!live || p.idx[live - 1] <= t - liveBars) continue;
      if (live / Math.max(1, (t + 1) / perYear) > maxPerYear) continue; // event rate so far — an always-live setting isn't an event
      const k = upper(p.idx, t - h); // finished: i + h ≤ t
      if (k < minOcc) continue;
      const mean = p.S[k] / k, v = (p.SS[k] - k * mean * mean) / (k - 1);
      const tt = v > 0 ? (mean / Math.sqrt(v)) * Math.sqrt(k) : 0;
      if (tt < minT) continue;
      if (!best || tt > best.t) best = { key: p.c.key, label: p.c.label, signalId: p.c.signalId, dir: p.c.dir, n: k, mean, t: tt, lastIdx: p.idx[live - 1] };
    }
    return best;
  };
  const fwdAt = (m: number, dir: 1 | -1) => (m + h < n && closes[m] > 0 && closes[m + h] > 0 ? dir * Math.log(closes[m + h] / closes[m]) * 100 : null);
  const ends = monthEndIdx(dates).filter((m) => m >= perYear);
  const decided: Array<{ m: number; fwd: number | null }> = [];
  const months: SRMonth[] = [];
  const recAt = (t: number) => recOf(decided.filter((d) => d.m + h <= t && d.fwd != null).map((d) => d.fwd!));
  for (const m of ends) {
    const pick = pickAt(m);
    const fwd = pick ? fwdAt(m, pick.dir) : null;
    months.push({ ym: dates[m].slice(0, 7), m, date: dates[m], pick, fwd, rec: recAt(m) });
    if (pick) decided.push({ m, fwd });
  }
  const last = n - 1;
  const pick = pickAt(last);
  const recent = months.filter((x) => x.pick).slice(-12).map((x) => ({ date: x.date, label: x.pick!.label, dir: x.pick!.dir, fwd: x.fwd }));
  return { ticker, asOf: dates[last], months, now: { pick, rec: recAt(last), lastSignalDate: pick ? dates[pick.lastIdx] : null, recent }, cands: cands.length };
}

export function srScore(rec: SRRec, pick: SRPick | null, by: SRRankBy, minRec: number): number | null {
  if (!pick) return null;
  if (by === "inSampleT") return pick.t;
  if (rec.n < minRec || rec.mean == null) return null;
  switch (by) {
    case "expected": return (rec.mean * rec.n) / (rec.n + 3);
    case "mean": return rec.mean;
    case "hit": return rec.hit;
    case "t": return rec.t;
  }
}

export interface SRValidateCfg { by: SRRankBy; minRec: number; years: number; h: number }
export interface SRValidateResult {
  months: Array<{ ym: string; names: number; ic: number | null; icIS: number | null; all: number; tmb: number | null }>;
  ic: { mean: number | null; t: number | null; hit: number | null };
  icIS: { mean: number | null; t: number | null };
  all: { mean: number | null; t: number | null; hit: number | null };
  tmb: { mean: number | null; t: number | null };
  decisions: number; names: number;
}

/** Cross-sectional walk-forward over month-ends (months keyed by YYYY-MM across stocks). */
export function validateSignalRank(rows: SRTicker[], cfg: SRValidateCfg): SRValidateResult {
  const by = new Map<string, Array<{ s: number; is: number; f: number }>>();
  for (const r of rows) for (const x of r.months) {
    if (!x.pick || x.fwd == null) continue;
    const s = srScore(x.rec, x.pick, cfg.by, cfg.minRec);
    if (s == null) continue;
    (by.get(x.ym) ?? by.set(x.ym, []).get(x.ym)!).push({ s, is: x.pick.t, f: x.fwd });
  }
  const yms = [...by.keys()].sort().slice(-Math.max(6, Math.round(cfg.years * 12)));
  const months: SRValidateResult["months"] = [];
  let decisions = 0;
  for (const ym of yms) {
    const c = by.get(ym)!; decisions += c.length;
    const all = c.reduce((a, x) => a + x.f, 0) / c.length;
    let ic: number | null = null, icIS: number | null = null, tmb: number | null = null;
    if (c.length >= 5) {
      ic = spearman(c.map((x) => x.s), c.map((x) => x.f));
      icIS = spearman(c.map((x) => x.is), c.map((x) => x.f));
      const srt = [...c].sort((a, b) => b.s - a.s), half = Math.floor(srt.length / 2);
      const mean = (v: typeof c) => v.reduce((a, x) => a + x.f, 0) / v.length;
      tmb = mean(srt.slice(0, half)) - mean(srt.slice(srt.length - half));
    }
    months.push({ ym, names: c.length, ic, icIS, all, tmb });
  }
  const lag = Math.max(0, Math.ceil(cfg.h / 21) - 1);
  const ser = (k: "ic" | "icIS" | "all" | "tmb") => months.map((x) => x[k]).filter((v): v is number => v != null && Number.isFinite(v));
  const st = (v: number[]) => ({ mean: v.length ? v.reduce((a, x) => a + x, 0) / v.length : null, t: v.length >= 3 ? neweyWestT(v, lag) : null, hit: v.length ? (v.filter((x) => x > 0).length / v.length) * 100 : null });
  const ic = st(ser("ic")), icIS = st(ser("icIS")), all = st(ser("all")), tmb = st(ser("tmb"));
  return { months, ic, icIS: { mean: icIS.mean, t: icIS.t }, all, tmb: { mean: tmb.mean, t: tmb.t }, decisions, names: rows.length };
}
