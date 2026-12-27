// Daily Ranks — do the lists work? (docs/daily-ranks-plan.md §5.2, §9). Scores on past days against
// what the stocks did next: the pair list by rank correlation and top fifth − bottom fifth, the
// absolute reading by Up vs Down, and the expected move learned from both. Pure; the same arithmetic
// as scripts/daily-ranks-evidence.ts (the P0 test): equal on its planted-signal data, 2026-12-09.
//
// Entry is the close AFTER the ranking, so a list is never credited with the move that made it.
import { neweyWestT, spearman } from "./pairRankStats";
import { DEFAULT_SIZES, absCheck, suggestSizes, type SizeInput } from "./dailySizing";

/** Sessions ahead: a week, a month, three months. */
export const RECORD_HORIZONS = [5, 21, 63] as const;
/** A reading of ±20 and beyond is a call; nearer zero is flat. */
export const CALL_AT = 20;

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const fin = (x: number | null | undefined): x is number => x != null && Number.isFinite(x);

/** One ranked day: each name's pair score, absolute reading, and what it returned afterwards. */
export interface ScoredDay { date: string; s: Array<number | null>; a: Array<number | null>; r: Array<number | null> }

/** Return from the close after bar `at` to `h` sessions later, on ln prices; a gap of up to 5 bars is filled back. */
export function nextReturn(ln: Float64Array, at: number, h: number): number | null {
  const near = (i: number) => { for (let k = i; k > i - 5 && k >= 0; k--) if (Number.isFinite(ln[k])) return ln[k]; return NaN; };
  if (at + 1 + h >= ln.length) return null;
  const x = near(at + 1), y = near(at + 1 + h);
  return Number.isFinite(x) && Number.isFinite(y) ? Math.exp(y - x) - 1 : null;
}

export interface Stat { v: number | null; t: number | null; n: number }
const statOf = (xs: Array<number | null>, lag: number): Stat => { const v = xs.filter(fin); return { v: v.length ? mean(v) : null, t: v.length >= 8 ? neweyWestT(v, lag) : null, n: v.length }; };

const MIN_IC = 10, MIN_FIFTHS = 15, MIN_SIDE = 3;
const both = (a: Array<number | null>, b: Array<number | null>): [number[], number[]] => { const x: number[] = [], y: number[] = []; a.forEach((v, i) => { const q = b[i]; if (fin(v) && fin(q)) { x.push(v); y.push(q); } }); return [x, y]; };

export interface PairRecord {
  /** Average rank correlation between the list and the next return. */
  ic: Stat;
  /** Top fifth − bottom fifth, average return. */
  fifths: Stat;
}
export interface AloneRecord {
  up: { n: number; rose: number | null; mean: number | null };
  down: { n: number; rose: number | null; mean: number | null };
  all: { n: number; rose: number | null; mean: number | null };
  /** Up − Down within the same day, averaged over days. */
  diff: Stat;
}

/** `lag`: how many of the neighbouring days share part of the same return window. */
export function pairRecord(days: ScoredDay[], lag: number): PairRecord {
  return {
    ic: statOf(days.map((d) => { const [x, y] = both(d.s, d.r); return x.length >= MIN_IC ? spearman(x, y) : null; }), lag),
    fifths: statOf(days.map((d) => {
      const [x, y] = both(d.s, d.r);
      if (x.length < MIN_FIFTHS) return null;
      const q = Math.floor(x.length / 5), ix = x.map((_, i) => i).sort((a, b) => x[b] - x[a]);
      return mean(ix.slice(0, q).map((i) => y[i])) - mean(ix.slice(-q).map((i) => y[i]));
    }), lag),
  };
}

export function aloneRecord(days: ScoredDay[], lag: number): AloneRecord {
  const pool = days.flatMap((d) => d.a.map((a, i) => ({ a, r: d.r[i] }))).filter((x): x is { a: number; r: number } => fin(x.a) && fin(x.r));
  const part = (xs: number[]) => ({ n: xs.length, rose: xs.length ? xs.filter((v) => v > 0).length / xs.length : null, mean: xs.length ? mean(xs) : null });
  return {
    up: part(pool.filter((x) => x.a >= CALL_AT).map((x) => x.r)),
    down: part(pool.filter((x) => x.a <= -CALL_AT).map((x) => x.r)),
    all: part(pool.map((x) => x.r)),
    diff: statOf(days.map((d) => { const [a, y] = both(d.a, d.r); const u = y.filter((_, i) => a[i] >= CALL_AT), w = y.filter((_, i) => a[i] <= -CALL_AT); return u.length >= MIN_SIDE && w.length >= MIN_SIDE ? mean(u) - mean(w) : null; }), lag),
  };
}

export interface ExpectedModel {
  /** The group's average return over the horizon. */
  avg: number;
  /** Extra return per 100 points of absolute score, pulled toward zero; 0 = scores haven't predicted moves here. */
  per100: number;
  /** The unpulled slope's t, clustered by day. */
  t: number | null;
  /** The average score the slope is measured from. */
  mid: number;
  days: number;
}

const MIN_MODEL_DAYS = 24;

/** Average move plus an amount per point of score, learned from these days. Standard errors are
 *  clustered by day because names move together. Never negative: a score that worked backwards is
 *  treated as no evidence, not as a signal to fade. */
export function expectedModel(days: ScoredDay[]): ExpectedModel | null {
  const m = days.map((d) => d.a.map((a, i) => ({ a, r: d.r[i] })).filter((x): x is { a: number; r: number } => fin(x.a) && fin(x.r))).filter((x) => x.length);
  if (m.length < MIN_MODEL_DAYS) return null;
  const all = m.flat(), mid = mean(all.map((x) => x.a)), avg = mean(all.map((x) => x.r));
  const sxx = all.reduce((s, x) => s + (x.a - mid) ** 2, 0);
  if (!(sxx > 0)) return { avg, per100: 0, t: null, mid, days: m.length };
  const k = all.reduce((s, x) => s + (x.a - mid) * (x.r - avg), 0) / sxx;
  const v = m.reduce((s, d) => s + d.reduce((q, x) => q + (x.a - mid) * (x.r - avg - k * (x.a - mid)), 0) ** 2, 0) / sxx ** 2;
  const t = v > 0 ? k / Math.sqrt(v) : null;
  const pulled = t != null && k > 0 ? k * Math.max(0, 1 - 1 / (t * t)) : 0;
  return { avg, per100: 100 * pulled, t, mid, days: m.length };
}

export const expectedMove = (m: ExpectedModel, score: number | null): number => m.avg + (score == null ? 0 : (m.per100 / 100) * (score - m.mid));

/** Sizing by the list against equal sizes in the same names, rebalanced monthly. */
export interface SizingRecord {
  /** A year on the gross book after costs, and its t. */
  ranked: Stat;
  equal: Stat;
  /** Ranked less equal, the same months. */
  diff: Stat;
  /** Share of the book traded each month (one way). */
  traded: number;
}
/** Fewer names can't fill both sides at the largest position allowed. */
export const MIN_SIZED = Math.ceil((DEFAULT_SIZES.longPct + DEFAULT_SIZES.shortPct) / DEFAULT_SIZES.maxPct);
/** One side of a trade. */
export const TRADE_COST = 0.001;

/** A paper book sized by the Sizes tab's standard rules (half long, half short, sides from the list, no
 *  volume limit) and one holding the same names and sides in equal sizes. `days` = month-ends. */
export function sizingRecord(days: Array<ScoredDay & { v: Array<number | null> }>, tau = 0.1): SizingRecord | null {
  const weigh = (d: ScoredDay & { v: Array<number | null> }, equal: boolean): number[] => {
    const order = d.s.map((_, i) => i).filter((i) => fin(d.s[i])).sort((p, q) => d.s[q]! - d.s[p]! || p - q), N = order.length, names: SizeInput[] = [], at: number[] = [];
    order.forEach((i, k) => {
      if (Math.abs(d.s[i]!) < 100 * tau) return;
      const side = d.s[i]! > 0 ? 1 : -1;
      at.push(i);
      names.push({ t: String(i), side, pct: equal ? (side > 0 ? 100 : 0) : N > 1 ? 100 * (1 - k / (N - 1)) : 50, abs: equal || d.a[i] == null ? undefined : absCheck(side, d.a[i]!), vol: equal ? null : d.v[i] });
    });
    const w = new Array<number>(d.s.length).fill(0);
    suggestSizes(names, DEFAULT_SIZES).rows.forEach((r, k) => { w[at[k]] = r.side * r.size; });
    return w;
  };
  const use = days.filter((d) => d.s.filter(fin).length >= MIN_SIZED);
  if (use.length < MIN_MODEL_DAYS) return null;
  let traded = 0, n = 0;
  const book = (equal: boolean): Array<number | null> => {
    let prev: number[] | null = null;
    return use.map((d) => {
      const w = weigh(d, equal), to = prev ? w.reduce((x, v, i) => x + Math.abs(v - prev![i]), 0) / 2 : 50;
      prev = w;
      if (w.every((x) => x === 0)) return null;
      if (!equal) { traded += to; n++; }
      return w.reduce((x, v, i) => x + (v / 100) * (d.r[i] ?? 0), 0) - TRADE_COST * 2 * (to / 100);
    });
  };
  const year = (xs: Array<number | null>): Stat => { const s = statOf(xs, 1); return { ...s, v: s.v == null ? null : 12 * s.v }; };
  const ranked = book(false), equal = book(true);
  return { ranked: year(ranked), equal: year(equal), diff: year(ranked.map((x, i) => (x == null || equal[i] == null ? null : x - equal[i]!))), traded: n ? traded / n : 0 };
}

/** The long test a setup gets when it is made and once a month: month-ends over 10 years, today's members. */
export interface DailyTest {
  at: string;
  hash: string;
  names: number;
  from: string | null;
  to: string | null;
  months: number;
  h21: { pair: PairRecord; alone: AloneRecord; model: ExpectedModel | null };
  h63: { pair: PairRecord; alone: AloneRecord; model: ExpectedModel | null };
  /** Null for a group too small to fill both sides. */
  sizing?: SizingRecord | null;
}

/** Daily lists already stored, scored as their returns come in. */
export interface DailyRecord {
  at: string;
  hash: string;
  live: Record<string, { pair: PairRecord; alone: AloneRecord; days: number }>;
  rebuilt: Record<string, { pair: PairRecord; alone: AloneRecord; days: number }>;
  liveFrom: string | null;
}
/** Live sessions before the tab stops saying "too early to judge" (about six months). */
export const JUDGE_AFTER = 126;
