// Correlation › Disloc › Reversion rank. Ranks dislocated pairs by THEIR OWN
// track record: when this pair's spread was stretched this way before, did
// fading it pay over the next h days?
//
//   spread s_t = ln(A) − ln(B);  z_t = (s_t − mean) / sd over the trailing
//   `lookback` days (causal — not the scan's full-history z).
//   An episode starts when |z| first reaches `entry` (after being below it);
//   the next one may start only after h days, so outcomes never overlap.
//   Fade return over h = −side · (s_{i+h} − s_i) · 100 (long the cheap leg,
//   short the rich one, log %); "reverted" = |z| ≤ revertZ within h.
//
// Validate walks month-ends across EVERY pair in scope: each pair stretched
// past `entry` that day gets a score from its episodes finished by then only;
// the realised fade return over the next h days is the outcome. Controls: fade
// every stretched pair (does fading pay at all?) and rank by |z| alone.
// Pure and worker-safe.
import { spearman, neweyWestT } from "@/lib/pairRankStats";

export interface DRCfg {
  lookback: number;
  entry: number;
  h: number;
  revertZ: number;
  minEpisodes: number;
}
export const DR_DEFAULTS: DRCfg = { lookback: 252, entry: 2, h: 21, revertZ: 0.5, minEpisodes: 5 };
export type DRRankBy = "expected" | "mean" | "hit" | "reverted" | "t";
export const DR_RANK_BY: Array<{ v: DRRankBy; label: string; hint: string }> = [
  { v: "expected", label: "Expected fade %", hint: "Mean fade return over h, shrunk toward 0 for few episodes: mean · n / (n + 3)." },
  { v: "mean", label: "Mean fade %", hint: "Average return of fading past dislocations of this side over h." },
  { v: "hit", label: "Hit %", hint: "Share of past fades that made money over h." },
  { v: "reverted", label: "Reverted %", hint: "Share of past dislocations whose spread came back to |z| ≤ revert level within h." },
  { v: "t", label: "t-stat", hint: "Mean fade return in standard errors." },
];

export interface TickerSeries { ticker: string; dates: string[]; closes: Float64Array }
export interface Episode { i: number; side: 1 | -1; ret: number; reverted: boolean; days: number | null; doneAt: number }
export interface DRStats { n: number; mean: number | null; median: number | null; hit: number | null; reverted: number | null; medDays: number | null; t: number | null; expected: number | null }
export interface DRPairNow {
  a: string; b: string;
  asOf: string;
  /** Current trailing spread z (+ = A rich vs B). */
  z: number | null;
  /** −1 = A cheap / B rich (fade: long A, short B); +1 = A rich. */
  side: 1 | -1 | 0;
  long: string; short: string;
  /** Past episodes on the current side (both sides when not stretched). */
  stats: DRStats;
  /** All finished past episodes, both sides. */
  allEpisodes: number;
  stretched: boolean;
}

// ── Pair series ─────────────────────────────────────────────────────────────
/** Log-ratio spread on the two legs' common dates. */
export function pairSpread(A: TickerSeries, B: TickerSeries): { dates: string[]; s: Float64Array } {
  const bi = new Map(B.dates.map((d, i) => [d, i] as [string, number]));
  const dates: string[] = []; const vals: number[] = [];
  for (let i = 0; i < A.dates.length; i++) {
    const j = bi.get(A.dates[i]); if (j === undefined) continue;
    const a = A.closes[i], b = B.closes[j];
    if (a > 0 && b > 0) { dates.push(A.dates[i]); vals.push(Math.log(a) - Math.log(b)); }
  }
  return { dates, s: Float64Array.from(vals) };
}

/** Trailing z of the spread (window ends at t, inclusive). */
export function trailingZ(s: Float64Array, L: number): Float64Array {
  const n = s.length, z = new Float64Array(n).fill(NaN);
  let sum = 0, sq = 0;
  for (let t = 0; t < n; t++) {
    sum += s[t]; sq += s[t] * s[t];
    if (t >= L) { sum -= s[t - L]; sq -= s[t - L] * s[t - L]; }
    if (t >= L - 1) {
      const m = sum / L, v = Math.max(0, sq / L - m * m), sd = Math.sqrt(v);
      z[t] = sd > 1e-12 ? (s[t] - m) / sd : 0;
    }
  }
  return z;
}

/** Non-overlapping episodes (entry on the crossing, next start ≥ h later). */
export function findEpisodes(s: Float64Array, z: Float64Array, cfg: DRCfg): Episode[] {
  const out: Episode[] = [];
  let nextAllowed = 0;
  for (let i = 1; i < s.length; i++) {
    if (i < nextAllowed || !Number.isFinite(z[i]) || !Number.isFinite(z[i - 1])) continue;
    const now = Math.abs(z[i]) >= cfg.entry, before = Math.abs(z[i - 1]) >= cfg.entry;
    if (!now || before) continue;
    if (i + cfg.h >= s.length) break; // outcome not finished yet
    const side: 1 | -1 = z[i] > 0 ? 1 : -1;
    const ret = -side * (s[i + cfg.h] - s[i]) * 100;
    let days: number | null = null;
    for (let k = 1; k <= cfg.h; k++) if (Number.isFinite(z[i + k]) && Math.abs(z[i + k]) <= cfg.revertZ) { days = k; break; }
    out.push({ i, side, ret, reverted: days !== null, days, doneAt: i + cfg.h });
    nextAllowed = i + cfg.h;
  }
  return out;
}

export function statsOf(eps: Episode[]): DRStats {
  const n = eps.length;
  if (!n) return { n: 0, mean: null, median: null, hit: null, reverted: null, medDays: null, t: null, expected: null };
  const r = eps.map((e) => e.ret);
  const mean = r.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  const sorted = [...r].sort((a, b) => a - b);
  const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const days = eps.filter((e) => e.days !== null).map((e) => e.days!).sort((a, b) => a - b);
  return {
    n, mean, median,
    hit: (r.filter((v) => v > 0).length / n) * 100,
    reverted: (eps.filter((e) => e.reverted).length / n) * 100,
    medDays: days.length ? days[Math.floor((days.length - 1) / 2)] : null,
    t: sd > 0 ? mean / (sd / Math.sqrt(n)) : null,
    expected: mean * (n / (n + 3)),
  };
}

/** Today's reading + track record of one pair. */
export function pairNow(A: TickerSeries, B: TickerSeries, cfg: DRCfg = DR_DEFAULTS): DRPairNow | null {
  const { dates, s } = pairSpread(A, B);
  if (s.length < cfg.lookback + cfg.h + 30) return null;
  const z = trailingZ(s, cfg.lookback);
  const eps = findEpisodes(s, z, cfg);
  const zt = z[z.length - 1];
  const stretched = Number.isFinite(zt) && Math.abs(zt) >= cfg.entry;
  const side: 1 | -1 | 0 = Number.isFinite(zt) && zt !== 0 ? (zt > 0 ? 1 : -1) : 0;
  const same = side === 0 ? eps : eps.filter((e) => e.side === side);
  return {
    a: A.ticker, b: B.ticker, asOf: dates[dates.length - 1],
    z: Number.isFinite(zt) ? zt : null, side,
    long: side > 0 ? B.ticker : A.ticker, short: side > 0 ? A.ticker : B.ticker,
    stats: statsOf(same), allEpisodes: eps.length, stretched,
  };
}

/** pairNow at several past dates in one pass (Rank Matrix Validate). Identical to pairNow on
 *  the series truncated at each date: the trailing z only reads the past, and an episode
 *  counts only once its outcome finished (doneAt ≤ that bar). */
export function pairHistory(A: TickerSeries, B: TickerSeries, asOfs: string[], cfg: DRCfg = DR_DEFAULTS): Array<DRPairNow | null> {
  const { dates, s } = pairSpread(A, B);
  const z = trailingZ(s, cfg.lookback);
  const eps = findEpisodes(s, z, cfg);
  return asOfs.map((d) => {
    let lo = 0, hi = dates.length - 1, t = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (dates[mid] <= d) { t = mid; lo = mid + 1; } else hi = mid - 1; }
    if (t < 0 || t + 1 < cfg.lookback + cfg.h + 30) return null;
    const done = eps.filter((e) => e.doneAt <= t);
    const zt = z[t];
    const stretched = Number.isFinite(zt) && Math.abs(zt) >= cfg.entry;
    const side: 1 | -1 | 0 = Number.isFinite(zt) && zt !== 0 ? (zt > 0 ? 1 : -1) : 0;
    const same = side === 0 ? done : done.filter((e) => e.side === side);
    return {
      a: A.ticker, b: B.ticker, asOf: dates[t], z: Number.isFinite(zt) ? zt : null, side,
      long: side > 0 ? B.ticker : A.ticker, short: side > 0 ? A.ticker : B.ticker,
      stats: statsOf(same), allEpisodes: done.length, stretched,
    };
  });
}

export function drScore(p: DRPairNow, by: DRRankBy, minEpisodes: number): number | null {
  if (p.stats.n < minEpisodes) return null;
  const v = p.stats[by];
  return v == null || !Number.isFinite(v) ? null : v;
}

// ── Validate ────────────────────────────────────────────────────────────────
export interface DRValidateCfg extends DRCfg { by: DRRankBy; years: number; maxPairs: number }
export interface DRValidateRow { date: string; n: number; ic: number | null; icZ: number | null; fadeAll: number; topMinusBottom: number | null }
export interface DRValidateResult {
  rows: DRValidateRow[];
  /** Score vs realised fade return. */
  ic: { mean: number | null; t: number | null; hit: number | null };
  /** |z| alone vs realised fade return. */
  icZ: { mean: number | null; t: number | null };
  /** Fading every stretched pair: mean return per date and its t. */
  fadeAll: { mean: number | null; t: number | null; hit: number | null };
  /** Top half minus bottom half of the score, per date. */
  topMinusBottom: { mean: number | null; t: number | null };
  pairs: number; candidates: number; ms: number;
}

function monthEnds(dates: string[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < dates.length; i++) if (i === dates.length - 1 || dates[i].slice(0, 7) !== dates[i + 1].slice(0, 7)) out.push(i);
  return out;
}
const avg = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);

export function validateDisloc(series: TickerSeries[], cfg: DRValidateCfg, onProgress?: (done: number, total: number) => void): DRValidateResult {
  const t0 = Date.now();
  // Common calendar: the union of dates; each pair maps its own dates onto it.
  const all = new Set<string>(); for (const s of series) for (const d of s.dates) all.add(d);
  const cal = [...all].sort(); const calIdx = new Map(cal.map((d, i) => [d, i] as [string, number]));
  const ends = monthEnds(cal).filter((e) => e + cfg.h < cal.length).slice(-Math.max(6, Math.round(cfg.years * 12)));
  const endSet = new Map(ends.map((e, k) => [e, k] as [number, number]));
  // Per rebalance date: candidates (score, |z|, realised).
  const byDate: Array<Array<{ score: number | null; az: number; real: number }>> = ends.map(() => []);
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < series.length; i++) for (let j = i + 1; j < series.length; j++) pairs.push([i, j]);
  const use = pairs.slice(0, cfg.maxPairs);
  use.forEach(([ia, ib], pi) => {
    const { dates, s } = pairSpread(series[ia], series[ib]);
    if (s.length < cfg.lookback + cfg.h + 30) return;
    const z = trailingZ(s, cfg.lookback);
    const eps = findEpisodes(s, z, cfg);
    // Episodes in completion order, per side: running lists for "finished by t".
    let ptr = 0; const done: Record<string, Episode[]> = { "1": [], "-1": [] };
    for (let t = 0; t < s.length; t++) {
      while (ptr < eps.length && eps[ptr].doneAt <= t) { done[String(eps[ptr].side)].push(eps[ptr]); ptr++; }
      const k = endSet.get(calIdx.get(dates[t]) ?? -1);
      if (k === undefined || t + cfg.h >= s.length || !Number.isFinite(z[t]) || Math.abs(z[t]) < cfg.entry) continue;
      const side: 1 | -1 = z[t] > 0 ? 1 : -1;
      const st = statsOf(done[String(side)]);
      const sc = st.n >= cfg.minEpisodes ? st[cfg.by] : null;
      byDate[k].push({ score: sc == null || !Number.isFinite(sc) ? null : sc, az: Math.abs(z[t]), real: -side * (s[t + cfg.h] - s[t]) * 100 });
    }
    if ((pi + 1) % 200 === 0) onProgress?.(pi + 1, use.length);
  });
  onProgress?.(use.length, use.length);
  const rows: DRValidateRow[] = ends.map((e, k) => {
    const c = byDate[k];
    const scored = c.filter((x) => x.score !== null);
    const ic = scored.length >= 5 ? spearman(scored.map((x) => x.score!), scored.map((x) => x.real)) : null;
    const icZ = c.length >= 5 ? spearman(c.map((x) => x.az), c.map((x) => x.real)) : null;
    let tmb: number | null = null;
    if (scored.length >= 6) {
      const srt = [...scored].sort((a, b) => b.score! - a.score!); const half = Math.floor(srt.length / 2);
      tmb = avg(srt.slice(0, half).map((x) => x.real))! - avg(srt.slice(-half).map((x) => x.real))!;
    }
    return { date: cal[e], n: c.length, ic, icZ, fadeAll: c.length ? avg(c.map((x) => x.real))! : NaN, topMinusBottom: tmb };
  });
  const lag = Math.max(0, Math.ceil(cfg.h / 21) - 1);
  const ser = (v: Array<number | null>) => v.filter((x): x is number => x != null && Number.isFinite(x));
  const ics = ser(rows.map((r) => r.ic)), icz = ser(rows.map((r) => r.icZ)), fa = ser(rows.map((r) => r.fadeAll)), tm = ser(rows.map((r) => r.topMinusBottom));
  return {
    rows,
    ic: { mean: avg(ics), t: ics.length >= 3 ? neweyWestT(ics, lag) : null, hit: ics.length ? (ics.filter((x) => x > 0).length / ics.length) * 100 : null },
    icZ: { mean: avg(icz), t: icz.length >= 3 ? neweyWestT(icz, lag) : null },
    fadeAll: { mean: avg(fa), t: fa.length >= 3 ? neweyWestT(fa, lag) : null, hit: fa.length ? (fa.filter((x) => x > 0).length / fa.length) * 100 : null },
    topMinusBottom: { mean: avg(tm), t: tm.length >= 3 ? neweyWestT(tm, lag) : null },
    pairs: use.length, candidates: rows.reduce((a, r) => a + r.n, 0), ms: Date.now() - t0,
  };
}

// ── The worker's batch calls (workers/dislocRank.worker.ts), here so that a thread without Web Workers (a server job
// running Rank Matrix's Pairs tab) runs the same code. Moved out of the worker as they stood.
export interface DRHistoryCall { asOf: string; z: number | null; long: string; short: string; n: number; expected: number | null }

/** Each pair's reading now ("rank"): null where a leg has no series. */
export function pairsNow(series: TickerSeries[], pairs: Array<[string, string]>, cfg: DRCfg, post: (done: number, total: number) => void): Array<DRPairNow | null> {
  const by = new Map(series.map((s) => [s.ticker.toUpperCase(), s]));
  return pairs.map(([a, b], i) => {
    const A = by.get(a.toUpperCase()), B = by.get(b.toUpperCase());
    if (i % 50 === 0) post(i, pairs.length);
    return A && B ? pairNow(A, B, cfg) : null;
  });
}

/** Rank Matrix Validate ("history"): each pair's call at each month-end, point-in-time. */
export function pairsHistory(series: TickerSeries[], pairs: Array<[string, string]>, asOfs: string[], cfg: DRCfg, post: (done: number, total: number) => void): Array<Array<DRHistoryCall | null> | null> {
  const by = new Map(series.map((s) => [s.ticker.toUpperCase(), s]));
  return pairs.map(([a, b], i) => {
    const A = by.get(a.toUpperCase()), B = by.get(b.toUpperCase());
    if (i % 25 === 0) post(i, pairs.length);
    return A && B ? pairHistory(A, B, asOfs, cfg).map((p) => (p && p.stretched ? { asOf: p.asOf, z: p.z, long: p.long, short: p.short, n: p.stats.n, expected: p.stats.expected } : null)) : null;
  });
}
