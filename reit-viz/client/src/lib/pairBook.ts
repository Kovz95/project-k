// Pair Rank › Pair Book (docs/pair-book-plan.md Phases 1–2): the pairs
// themselves as a ranked trade list, long ▸ short.
//
// Every decided verdict s_ij splits (lib/pairRank.decomposeVerdicts) into
//   implied_ij = tanh(u_i − u_j)  — what one score per name can express, and
//   excess_ij  = s_ij − implied_ij — the pair-specific part the name ranking hides.
// Sort modes: Direct |s|·conf · Excess |excess|·conf (same sign as s only) ·
// Tradable = Direct × clip(corr, 0, 1) × half-life penalty (reversion judges).
// A per-name cap keeps the top of the list from being one outlier vs everyone.
// Pure (the page loads prices / ADV).
import { decomposeVerdicts, type VerdictMatrix, type VerdictDecomposition } from "@/lib/pairRank";

export type BookMode = "direct" | "excess" | "tradable";
export const BOOK_MODES: Array<{ v: BookMode; label: string; hint: string }> = [
  { v: "direct", label: "Direct", hint: "|verdict| × confidence — the strongest chart calls." },
  { v: "excess", label: "Excess", hint: "|excess| × confidence, where the excess points the same way as the verdict — ideas the name ranking can't express." },
  { v: "tradable", label: "Tradable", hint: "Direct × return correlation (clipped at 0) × a half-life penalty for reversion judges — the shortlist you'd put on." },
];

export interface PairTrade {
  /** Daily log-return correlation over the last `window` common days. */
  corr: number | null;
  /** Annualised volatility of the log ratio, %. */
  ratioVol: number | null;
  /** AR(1) mean-reversion half-life of the log ratio in trading days (null = not mean-reverting). */
  halfLife: number | null;
  /** Common days used. */
  days: number;
}

export interface BookRow {
  /** Long leg index (the verdict prefers it), short leg index. */
  long: number; short: number;
  /** Canonical matrix index long·n + short. */
  k: number;
  s: number; conf: number;
  implied: number; excess: number;
  rankLong: number; rankShort: number;
  /** The name order agrees with the call (long ranked above short). */
  orderAgrees: boolean;
  trade: PairTrade | null;
  /** min(ADV $MM of the two legs). */
  minAdv: number | null;
  direct: number; excessScore: number; tradable: number;
}

/** Return correlation, ratio vol and AR(1) half-life from two close series on dates. */
export function pairTrade(a: { time: string; value: number }[], b: { time: string; value: number }[], window = 252, hlWindow = 504): PairTrade {
  const bm = new Map(b.map((p) => [p.time.slice(0, 10), p.value]));
  const pa: number[] = [], pb: number[] = [];
  for (const p of a) { const v = bm.get(p.time.slice(0, 10)); if (v !== undefined && p.value > 0 && v > 0) { pa.push(p.value); pb.push(v); } }
  const n = pa.length;
  if (n < 60) return { corr: null, ratioVol: null, halfLife: null, days: n };
  // Returns over the last `window` days.
  const ra: number[] = [], rb: number[] = [], dr: number[] = [];
  for (let i = Math.max(1, n - window); i < n; i++) { const x = Math.log(pa[i] / pa[i - 1]), y = Math.log(pb[i] / pb[i - 1]); ra.push(x); rb.push(y); dr.push(x - y); }
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  const ma = mean(ra), mb = mean(rb), md = mean(dr);
  let sab = 0, saa = 0, sbb = 0, sdd = 0;
  for (let i = 0; i < ra.length; i++) { sab += (ra[i] - ma) * (rb[i] - mb); saa += (ra[i] - ma) ** 2; sbb += (rb[i] - mb) ** 2; sdd += (dr[i] - md) ** 2; }
  const corr = saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
  const ratioVol = Math.sqrt(sdd / Math.max(1, dr.length - 1)) * Math.sqrt(252) * 100;
  // AR(1) on the log ratio: Δs_t = α + β s_{t−1}; half-life = −ln 2 / ln(1 + β) when −1 < β < 0.
  const s: number[] = []; for (let i = Math.max(0, n - hlWindow); i < n; i++) s.push(Math.log(pa[i] / pb[i]));
  let sx = 0, sy = 0, sxx = 0, sxy = 0; const m = s.length - 1;
  for (let i = 1; i < s.length; i++) { const x = s[i - 1], y = s[i] - s[i - 1]; sx += x; sy += y; sxx += x * x; sxy += x * y; }
  const den = m * sxx - sx * sx;
  const beta = den !== 0 ? (m * sxy - sx * sy) / den : 0;
  // Only call it mean-reverting when the Dickey-Fuller t clears the 10% critical value (−2.57):
  // a plain AR(1) fit finds a spurious ~40-day half-life on pure random walks.
  const alpha = (sy - beta * sx) / Math.max(1, m);
  let sse = 0; for (let i = 1; i < s.length; i++) { const e = s[i] - s[i - 1] - alpha - beta * s[i - 1]; sse += e * e; }
  const se = den > 0 && m > 2 ? Math.sqrt((sse / (m - 2)) * m / den) : Infinity;
  const dfT = se > 0 && Number.isFinite(se) ? beta / se : 0;
  const halfLife = beta < 0 && beta > -1 && dfT <= -2.57 ? -Math.LN2 / Math.log(1 + beta) : null;
  return { corr, ratioVol, halfLife, days: n };
}

export interface BookOpts {
  tau: number; confMin: number;
  /** Apply the half-life penalty (reversion / value judges). */
  reversion: boolean;
  trade?: Map<number, PairTrade | null>;
  /** leg index → ADV $MM. */
  adv?: (i: number) => number | null;
}

/** Every decided pair, oriented long ▸ short, with its decomposition and scores. */
export function buildBook(m: VerdictMatrix, dec: VerdictDecomposition, order: number[], o: BookOpts): BookRow[] {
  const { n, s, conf } = m;
  const rank = new Int32Array(n); order.forEach((i, r) => { rank[i] = r + 1; });
  const out: BookRow[] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const kij = i * n + j, v = s[kij], c = conf[kij];
    if (!(Math.abs(v) >= o.tau) || !(c >= o.confMin)) continue;
    const long = v > 0 ? i : j, short = v > 0 ? j : i, k = long * n + short;
    const sv = Math.abs(v), imp = dec.implied[k], exc = dec.excess[k];
    const trade = o.trade?.get(Math.min(i, j) * n + Math.max(i, j)) ?? null;
    const aL = o.adv?.(long) ?? null, aS = o.adv?.(short) ?? null;
    const minAdv = aL != null && aS != null ? Math.min(aL, aS) : null;
    const direct = sv * c;
    const excessScore = exc > 0 ? Math.abs(exc) * c : 0; // oriented: s > 0 for (long, short), so excess must be > 0
    const corrW = trade?.corr != null ? Math.max(0, Math.min(1, trade.corr)) : 0;
    const hlW = o.reversion && trade ? (trade.halfLife == null ? 0.25 : Math.max(0.25, Math.min(1, 63 / trade.halfLife))) : 1;
    out.push({
      long, short, k, s: sv, conf: c, implied: imp, excess: exc,
      rankLong: rank[long], rankShort: rank[short], orderAgrees: rank[long] < rank[short],
      trade, minAdv, direct, excessScore, tradable: direct * corrW * hlW,
    });
  }
  return out;
}

export interface BookFilters { minS: number; nameCap: number; minCorr: number | null; maxHalfLife: number | null; minAdv: number | null; onlyDisagree: boolean; limit: number }
export function scoreOfRow(r: BookRow, mode: BookMode): number { return mode === "direct" ? r.direct : mode === "excess" ? r.excessScore : r.tradable; }

/** Filtered, sorted by mode, with the per-name cap applied greedily down the list. */
export function rankBook(rows: BookRow[], n: number, mode: BookMode, f: BookFilters): BookRow[] {
  const ok = rows.filter((r) => r.s >= f.minS
    && (mode !== "excess" || r.excessScore > 0)
    && (f.minCorr == null || (r.trade?.corr ?? -Infinity) >= f.minCorr)
    && (f.maxHalfLife == null || (r.trade?.halfLife != null && r.trade.halfLife <= f.maxHalfLife))
    && (f.minAdv == null || (r.minAdv ?? -Infinity) >= f.minAdv)
    && (!f.onlyDisagree || !r.orderAgrees));
  ok.sort((a, b) => scoreOfRow(b, mode) - scoreOfRow(a, mode) || b.direct - a.direct);
  const used = new Int32Array(n); const out: BookRow[] = [];
  for (const r of ok) {
    if (out.length >= f.limit) break;
    if (f.nameCap > 0 && (used[r.long] >= f.nameCap || used[r.short] >= f.nameCap)) continue;
    used[r.long]++; used[r.short]++; out.push(r);
  }
  return out;
}

// ─── Continuity (plan Phase 3): the top pairs saved with each daily snapshot ──

/** Top pairs saved with a Pair Rank snapshot: "LONG>SHORT" keys, best first. d = by Direct, e = by Excess. */
export interface BookSnap { d: string[]; e?: string[] }
export const BOOK_SNAP_K = 50;
/** Excess needs the decomposition; skip it on very large runs (main thread). */
export const BOOK_SNAP_MAX_EXCESS_N = 300;
export const pairKeyOf = (legs: string[], r: { long: number; short: number }) => `${legs[r.long]}>${legs[r.short]}`;

/** Which snapshot list a sort mode compares against (Tradable reweights Direct, so it compares with Direct's list). */
export const snapListFor = (mode: BookMode): "d" | "e" => (mode === "excess" ? "e" : "d");

/** Uncapped ranking by the snapshot basis — what gets saved, and what today's rows are compared with. */
export function basisRanks(rows: BookRow[], legs: string[], basis: "d" | "e"): Map<string, number> {
  const val = (r: BookRow) => (basis === "d" ? r.direct : r.excessScore);
  const ok = basis === "e" ? rows.filter((r) => r.excessScore > 0) : rows.slice();
  ok.sort((a, b) => val(b) - val(a) || b.direct - a.direct);
  return new Map(ok.map((r, i) => [pairKeyOf(legs, r), i + 1]));
}

export function bookSnapshot(m: VerdictMatrix, legs: string[], tau: number, confMin: number, K = BOOK_SNAP_K): BookSnap {
  const withExcess = m.n <= BOOK_SNAP_MAX_EXCESS_N;
  const dec: VerdictDecomposition = withExcess ? decomposeVerdicts(m, confMin)
    : { u: new Float64Array(m.n), implied: new Float32Array(m.n * m.n), excess: new Float32Array(m.n * m.n), excessShare: null };
  const rows = buildBook(m, dec, Array.from({ length: m.n }, (_, i) => i), { tau, confMin, reversion: false });
  const top = (b: "d" | "e") => [...basisRanks(rows, legs, b).entries()].filter(([, r]) => r <= K).map(([k]) => k);
  return withExcess ? { d: top("d"), e: top("e") } : { d: top("d") };
}

export interface BookDiff {
  /** Pair key → change in rank (+ = moved up), or "new" (in today's top K, not in the snapshot's list). Only for today's top K. */
  delta: Map<string, number | "new">;
  /** In the snapshot's list, out of today's top K: current rank (null = no longer a decided call in this direction). */
  dropped: Array<{ key: string; was: number; now: number | null }>;
}
export function diffBook(curr: Map<string, number>, prior: string[], K = BOOK_SNAP_K): BookDiff {
  const was = new Map(prior.map((k, i) => [k, i + 1]));
  const delta = new Map<string, number | "new">();
  for (const [k, r] of curr) if (r <= K) { const w = was.get(k); delta.set(k, w == null ? "new" : w - r); }
  const dropped = prior.map((k, i) => ({ key: k, was: i + 1, now: curr.get(k) ?? null })).filter((x) => x.now == null || x.now > K);
  return { delta, dropped };
}
