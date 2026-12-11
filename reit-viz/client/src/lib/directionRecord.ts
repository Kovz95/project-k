// Direction Ranks: has a direction been worth anything? (plan §3.5, §6.4). Weekly, on every past
// week the hourly prices reach, and on the lists the job really made. Pure.
//
// Getting in is at the close after the list, so no list is credited with the move that made it.
// Returns are total returns. Every mean comes with a t that allows for overlapping windows.
import { neweyWestT, pairCount, spearman } from "./pairRank";
import { nextReturn, type Stat } from "./dailyRankRecord";
import { LEAN_AT, agreeOf, averageOf, type Score, type Trio } from "./directionRank";

/** Trading days after getting in. */
export const DIR_HORIZONS = [5, 20] as const;
export type DirHorizon = (typeof DIR_HORIZONS)[number];

/** One past list: scores by chart then name, pair scores by chart (i < j), and the bar of the daily series it stood at. */
export interface PastList { date: string; at: number; s: Score[][]; p: Score[][] | null }

export interface DirStats {
  /** Does a higher place go with a better return? 1H, 1D, 1W, then the three averaged. */
  order: [Stat, Stat, Stat, Stat];
  /** Stocks up (down) on all three, less the group's average return. */
  up: Stat;
  down: Stat;
  /** The rising side's return less the falling side's, for pairs past the "lean" line: 1H, 1D, 1W, the average. */
  pairs: [Stat, Stat, Stat, Stat];
  /** The same for pairs where all three charts agree. */
  pairsAgree: Stat;
}
export interface DirRecordPart { lists: number; from: string; to: string; by: Record<DirHorizon, DirStats> }
export interface DirectionRecord {
  at: string;
  names: number;
  /** Weeks between the past lists tested. */
  everyWeeks: number;
  /** Rebuilt from today's names and their price history. */
  past: DirRecordPart | null;
  /** Lists made live, one per trading day. */
  live: DirRecordPart | null;
}

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const stat = (xs: Array<number | null>, lag: number): Stat => { const v = xs.filter((x): x is number => x != null && Number.isFinite(x)); return { v: v.length ? mean(v) : null, t: v.length >= 8 ? neweyWestT(v, lag) : null, n: v.length }; };
const MIN_NAMES = 10;
/** Fewer stocks than this on one side say more about themselves than about the direction. */
const MIN_SIDE = 3;
/** One stock's return counts for at most ±50%, as on Signal Performance: a takeover isn't a direction. */
const CAP = 0.5;

/** `apart`: trading days between one list and the next. */
export function directionStats(lists: PastList[], ret: Float64Array[], h: number, apart: number): DirStats {
  const lag = Math.max(0, Math.ceil(h / apart) - 1), n = ret.length;
  const days = lists.map((l) => ({ l, r: ret.map((x) => { const v = nextReturn(x, l.at, h); return v == null ? null : Math.max(-CAP, Math.min(CAP, v)); }) })).filter((d) => d.r.some((x) => x != null));
  const avg = (s: Score[][], i: number): Score => averageOf([s[0][i], s[1][i], s[2][i]]);
  const orderAt = (d: (typeof days)[number], k: number): number | null => {
    const x: number[] = [], y: number[] = [];
    for (let i = 0; i < n; i++) { const a = k < 3 ? d.l.s[k][i] : avg(d.l.s, i), b = d.r[i]; if (a != null && b != null) { x.push(a); y.push(b); } }
    return x.length >= MIN_NAMES ? spearman(x, y) : null;
  };
  const agreed = (d: (typeof days)[number], want: "up" | "down"): number | null => {
    const all = d.r.filter((x): x is number => x != null), mine = d.r.filter((x, i): x is number => x != null && agreeOf([d.l.s[0][i], d.l.s[1][i], d.l.s[2][i]]) === want);
    return mine.length >= MIN_SIDE && all.length >= MIN_NAMES ? mean(mine) - mean(all) : null;
  };
  const pairMove = (d: (typeof days)[number], read: (t: Trio) => Score): number | null => {
    if (!d.l.p) return null;
    let q = 0, sum = 0, c = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++, q++) {
      const a = d.r[i], b = d.r[j];
      if (a == null || b == null) continue;
      const s = read([d.l.p[0][q], d.l.p[1][q], d.l.p[2][q]]);
      if (s == null || Math.abs(s) < LEAN_AT) continue;
      sum += s > 0 ? a - b : b - a; c++;
    }
    return c ? sum / c : null;
  };
  const four = (f: (k: number) => Stat) => [0, 1, 2, 3].map(f) as [Stat, Stat, Stat, Stat];
  return {
    order: four((k) => stat(days.map((d) => orderAt(d, k)), lag)),
    up: stat(days.map((d) => agreed(d, "up")), lag),
    down: stat(days.map((d) => agreed(d, "down")), lag),
    pairs: four((k) => stat(days.map((d) => pairMove(d, (t) => (k < 3 ? t[k] : averageOf(t)))), lag)),
    pairsAgree: stat(days.map((d) => pairMove(d, (t) => { const a = agreeOf(t); return a === "up" ? 100 : a === "down" ? -100 : null; })), lag),
  };
}

export function recordPart(lists: PastList[], ret: Float64Array[], apart: number): DirRecordPart | null {
  if (!lists.length) return null;
  return {
    lists: lists.length, from: lists[0].date, to: lists[lists.length - 1].date,
    by: Object.fromEntries(DIR_HORIZONS.map((h) => [h, directionStats(lists, ret, h, apart)])) as DirRecordPart["by"],
  };
}

/** How many weeks to step between past lists so their pairs stay within `budget` scores. */
export const weeksApart = (weeks: number, names: number, budget: number): number => Math.max(1, Math.ceil((weeks * pairCount(names) * 3) / budget));
