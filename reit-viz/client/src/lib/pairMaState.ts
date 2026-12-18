// Pair MA state — where each leg and the A/B ratio sit against their own moving average.
//
// For the "legs vs MA" strip on the pair ratio charts (Pairs / Compare, Pair Rank detail).
// Same measures as the Setups engine (lib/pairSetups.ts) and the MA / pullback study
// (docs/ma-extension-study-results.md):
//   distance  = close ÷ MA − 1 (%), the MA computed on the series' own history;
//   percentile = own-history (expanding) percentile of that distance, 252-bar burn-in,
//                mid-rank ties — how stretched it is compared with its own past;
//   quintile  = Q1 (bottom fifth) … Q5 (top fifth) of that percentile.
// The ratio A/B is built on the legs' common dates and gets the same three measures, plus
// its change over the last 14 completed weeks (the study's weekly pair trend).
//
// Why the ratio and the legs agree: the ratio's distance from its MA ≈ A's distance − B's
// (same sign on ~99 % of pair-days in the study universe). What the ratio can't show is
// the SIDE — both legs above, both below, or one each side — which is why the strip
// reports it separately.
//
// Pure (no DOM) — tested by scripts/test-pair-ma-state.ts.
import { MA_TYPES, type MaType } from "./maEngine";
import { computeMaByType } from "@/lib/engine/charts";
import { ownHistoryPct } from "./pairSetups";
import { weeklyBarsFromDaily, projectCompletedWeeks } from "./completedWeeks";

export interface PairMaCfg { type: MaType; len: number }
export const PAIR_MA_DEFAULT: PairMaCfg = { type: "EMA", len: 50 };
export const PAIR_MA_BURN_IN = 252;
export const PAIR_MA_ROC_WEEKS = 14;

export function normalizePairMaCfg(v: any): PairMaCfg {
  const type = v && (MA_TYPES as readonly string[]).includes(v.type) ? (v.type as MaType) : PAIR_MA_DEFAULT.type;
  const n = Number(v?.len);
  const len = Number.isFinite(n) ? Math.max(2, Math.min(400, Math.round(n))) : PAIR_MA_DEFAULT.len;
  return { type, len };
}

interface Pt { time: string; value: number }

export interface SeriesMaState {
  /** Date the state is read at (the pair's last common date). */
  date: string;
  value: number;
  ma: number;
  /** close ÷ MA − 1, in %. */
  dist: number;
  /** Own-history percentile of `dist`, 0..1 (NaN until PAIR_MA_BURN_IN bars of distance). */
  pct: number;
  /** 1..5 (0 = not enough history). */
  quintile: number;
}

export type PairSide = "bothAbove" | "bothBelow" | "split";

export interface PairMaState {
  a: SeriesMaState | null;
  b: SeriesMaState | null;
  ratio: SeriesMaState | null;
  /** Both legs above their MA / both below / one each side (null if a leg has no MA yet or sits exactly on it). */
  side: PairSide | null;
  /** Ratio change over the last 14 completed weeks, % (null = not enough weeks). */
  roc14w: number | null;
  /** Number of common dates the ratio was built on. */
  n: number;
}

/** Which side of their MA two legs are on, from their % distances (null = unknown / exactly on it). */
export function pairSideOf(dA: number | null | undefined, dB: number | null | undefined): PairSide | null {
  if (dA == null || dB == null || !Number.isFinite(dA) || !Number.isFinite(dB) || dA === 0 || dB === 0) return null;
  return dA > 0 && dB > 0 ? "bothAbove" : dA < 0 && dB < 0 ? "bothBelow" : "split";
}

const quintile = (p: number) => (Number.isFinite(p) ? Math.min(4, Math.floor(p * 5)) + 1 : 0);

/** Distance-from-MA series (%) and its own-history percentile for one positive series. */
function distSeries(values: number[], cfg: PairMaCfg): { ma: (number | null)[]; dist: Float64Array; pct: Float64Array } {
  const ma = computeMaByType(values, cfg.len, cfg.type) as (number | null)[];
  const dist = new Float64Array(values.length).fill(NaN);
  for (let i = 0; i < values.length; i++) {
    const m = ma[i];
    if (m != null && Number.isFinite(m) && m > 0 && values[i] > 0) dist[i] = (values[i] / m - 1) * 100;
  }
  return { ma, dist, pct: ownHistoryPct(dist, PAIR_MA_BURN_IN) };
}

function stateAt(values: number[], times: string[], cfg: PairMaCfg, at: string): SeriesMaState | null {
  // index of the last bar on or before `at`
  let k = -1;
  for (let i = times.length - 1; i >= 0; i--) if (times[i] <= at) { k = i; break; }
  if (k < 0) return null;
  const { ma, dist, pct } = distSeries(values.slice(0, k + 1), cfg);
  const m = ma[k];
  if (m == null || !Number.isFinite(dist[k])) return null;
  return { date: times[k], value: values[k], ma: m, dist: dist[k], pct: pct[k], quintile: quintile(pct[k]) };
}

const clean = (s: Pt[] | null | undefined): Pt[] => {
  if (!s) return [];
  const out: Pt[] = [];
  for (const p of s) if (p && typeof p.time === "string" && Number.isFinite(p.value) && p.value > 0) out.push(p);
  out.sort((x, y) => (x.time < y.time ? -1 : x.time > y.time ? 1 : 0));
  // one value per date (last wins)
  const dedup: Pt[] = [];
  for (const p of out) { if (dedup.length && dedup[dedup.length - 1].time === p.time) dedup[dedup.length - 1] = p; else dedup.push(p); }
  return dedup;
};

/**
 * Each leg's and the ratio's position against the MA, read at the pair's last common date.
 * Legs use their own full history (up to that date); the ratio uses the common dates.
 */
export function pairMaState(a0: Pt[] | null | undefined, b0: Pt[] | null | undefined, cfg: PairMaCfg = PAIR_MA_DEFAULT): PairMaState {
  const a = clean(a0), b = clean(b0);
  const bMap = new Map(b.map((p) => [p.time, p.value]));
  const rt: string[] = [], rv: number[] = [];
  for (const p of a) { const bv = bMap.get(p.time); if (bv !== undefined) { rt.push(p.time); rv.push(p.value / bv); } }
  const empty: PairMaState = { a: null, b: null, ratio: null, side: null, roc14w: null, n: rt.length };
  if (!rt.length) return empty;
  const at = rt[rt.length - 1];
  const sa = stateAt(a.map((p) => p.value), a.map((p) => p.time), cfg, at);
  const sb = stateAt(b.map((p) => p.value), b.map((p) => p.time), cfg, at);
  const sr = stateAt(rv, rt, cfg, at);
  const side = sa && sb ? pairSideOf(sa.dist, sb.dist) : null;
  // 14-completed-week change of the ratio, as the study / Setups engine read it on any day
  const wk = weeklyBarsFromDaily(rt, rv, rv, rv);
  const roc = wk.closes.map((c, k) => (k >= PAIR_MA_ROC_WEEKS && wk.closes[k - PAIR_MA_ROC_WEEKS] > 0 ? (c / wk.closes[k - PAIR_MA_ROC_WEEKS] - 1) * 100 : null));
  const proj = projectCompletedWeeks(roc, wk);
  const r14 = proj[proj.length - 1];
  return { a: sa, b: sb, ratio: sr, side, roc14w: r14 == null || !Number.isFinite(r14) ? null : r14, n: rt.length };
}
