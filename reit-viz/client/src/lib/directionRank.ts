// Direction Ranks (docs/signal-performance-and-direction-ranks-plan.md §6): which way each stock, and
// each pair, is pointing on its 1H, 1D and 1W chart. Pure (no fetch): the hourly job
// (lib/directionRun), the server's storage (server/directionRanks), the page and the tests share it.
//
// The scoring is Pair Rank's own (scoreSeries), with look-backs counted in each chart's OWN bars.
// Pair Rank's timeframe setting keeps its 3 to 12 months on every chart, so its 1H, 1D and 1W lists
// come out 0.97 to 0.99 the same (plan §3.5); these three come out 0.2 to 0.65 the same.
//
// A stock is its ln price; a pair is the ln ratio of the two. Reversing a pair flips its score's
// sign and nothing else (every judge used is odd in its input).
import { getJudge, pairCount, scoreSeries, weekKey, type JudgeSpec } from "./pairRank";
import { readingOf, type Reading } from "./dailyRank";

export const DIR_TFS = ["hourly", "daily", "weekly"] as const;
export type DirTf = (typeof DIR_TFS)[number];
export const DIR_TF_LABEL: Record<DirTf, string> = { hourly: "1H", daily: "1D", weekly: "1W" };

/** The same recipe on every chart, fixed before any result was seen (plan §6.1). */
export const DIRECTION_SPECS: JudgeSpec[] = [
  { id: "mom", weight: 1, sign: 1, params: { l1: 10, l2: 20, l3: 60 } },
  { id: "maTrend", weight: 1, sign: 1, params: { fast: 20, slow: 50, slopeBars: 10 } },
  { id: "hh", weight: 0.5, sign: 1, params: { win: 10, count: 5 } },
  { id: "donch", weight: 0.5, sign: 1, params: { win: 60, tau: 5 } },
];
/** Changing the recipe starts a new history: lists from two recipes are never compared. 2 (2026-12-18): the averages are
 *  the alert engine's SMAs (one indicator library step 4 part 3). */
export const DIRECTION_RECIPE = 2;
export const DIRECTION_PARTS: { key: string; label: string; hint: string }[] = [
  { key: "mom", label: "Momentum", hint: "How far it has moved over 10, 20 and 60 bars, for how much it usually moves." },
  { key: "maTrend", label: "Averages", hint: "Which side of its 20- and 50-bar averages it is on, and which way the 50 is heading." },
  { key: "hh", label: "Highs and lows", hint: "Whether each stretch of 10 bars made a higher high and a higher low than the one before." },
  { key: "donch", label: "Fresh break", hint: "A new 60-bar high or low, fading over the next few bars." },
];

/** Bars a chart needs before it is read (the 60-bar parts, with room to spare). */
export const MIN_DIR_BARS = 80;
/** Nothing in the recipe looks back further than 253 bars, so older ones are never read. */
export const DIR_WINDOW = 400;
export const MAX_DIR_NAMES = 200;
export const MIN_DIR_NAMES = 2;
/** A chart's newest bar may be this many bars behind the group's before the stock isn't read on it. */
const STALE_BARS: Record<DirTf, number> = { hourly: 7, daily: 3, weekly: 1 };
/** A pair closer than this is a tie when counting who beats whom (Pair Rank's own line). */
export const TIE_AT = 10;
/** The line between "flat" and a direction, as on Daily Ranks. */
export const LEAN_AT = 20;

const r1 = (x: number) => Math.round(x * 10) / 10;

export interface DirectionReading { score: number; parts: number[] }

/** One series of finished bars (ln price or ln ratio, oldest first, no gaps) → its direction now. */
export function directionOf(x: Float64Array): DirectionReading | null {
  if (x.length < MIN_DIR_BARS) return null;
  const r = scoreSeries(x.length > DIR_WINDOW ? x.subarray(x.length - DIR_WINDOW) : x, DIRECTION_SPECS);
  if (!(r.conf >= 0.5)) return null;
  return { score: r1(100 * r.s), parts: r.parts.map((p) => r1(100 * p)) };
}

// ── The group's prices on one chart ─────────────────────────────────────────

/** Every name's ln closes against one list of bars. `keys` sort in time; NaN = no bar. */
export interface DirPanel { tf: DirTf; names: string[]; keys: number[]; ln: Float64Array[] }
export interface Closes { keys: number[]; closes: number[] }

/** A bar's key: the hour it started in, its day, its week. Names an hour grid shares (9:30 and 9:00 starts) meet on it. */
export const hourKey = (epochSec: number): number => Math.floor(epochSec / 3600);
export const dayKey = (date: string): number => Math.round(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / 86_400_000);
export const dayOfKey = (key: number): string => new Date(key * 86_400_000).toISOString().slice(0, 10);

export function buildDirPanel(tf: DirTf, names: string[], closes: Map<string, Closes>): DirPanel {
  const all = new Set<number>();
  for (const t of names) for (const k of closes.get(t)?.keys ?? []) all.add(k);
  const keys = [...all].sort((a, b) => a - b), at = new Map(keys.map((k, i) => [k, i]));
  const ln = names.map((t) => {
    const out = new Float64Array(keys.length).fill(NaN), c = closes.get(t);
    c?.keys.forEach((k, i) => { if (c.closes[i] > 0) out[at.get(k)!] = Math.log(c.closes[i]); });
    return out;
  });
  return { tf, names, keys, ln };
}

/** Daily closes → the last close of each week. The week in progress is left out. */
export function weeklyCloses(dates: string[], closes: number[], through: string): { closes: Closes; dates: string[] } {
  const out: Closes = { keys: [], closes: [] }, last: string[] = [];
  for (let i = 0; i < dates.length; i++) {
    const k = weekKey(dates[i]);
    if (out.keys[out.keys.length - 1] === k) { out.closes[out.closes.length - 1] = closes[i]; last[last.length - 1] = dates[i]; }
    else { out.keys.push(k); out.closes.push(closes[i]); last.push(dates[i]); }
  }
  if (out.keys.length && !weekDone(out.keys[out.keys.length - 1], through)) { out.keys.pop(); out.closes.pop(); last.pop(); }
  return { closes: out, dates: last };
}

/** Has the week `key` finished once the sessions up to and including `through` have closed? Late after a Friday holiday, never early. */
export function weekDone(key: number, through: string): boolean {
  const k = weekKey(through);
  return k > key || (k === key && [5, 6, 0].includes(new Date(`${through}T12:00:00Z`).getUTCDay()));
}

/** The newest bar at least half the names have: one name's early bar doesn't move the list on. −1 = none. */
export function groupBar(p: DirPanel, upTo = Infinity): number {
  const need = Math.max(1, Math.ceil(p.names.length / 2));
  for (let i = p.keys.length - 1; i >= 0; i--) {
    if (p.keys[i] > upTo) continue;
    let c = 0;
    for (const s of p.ln) if (Number.isFinite(s[i]) && ++c >= need) return i;
  }
  return -1;
}

/** One name's own bars up to and including `bar`; null when its last one is too far behind. */
export function seriesTo(p: DirPanel, i: number, bar: number): Float64Array | null {
  const s = p.ln[i];
  let last = bar;
  while (last >= 0 && !Number.isFinite(s[last])) last--;
  if (last < 0 || bar - last > STALE_BARS[p.tf]) return null;
  const out = new Float64Array(DIR_WINDOW);
  let k = DIR_WINDOW;
  for (let j = last; j >= 0 && k > 0; j--) if (Number.isFinite(s[j])) out[--k] = s[j];
  return out.subarray(k);
}

/** The ratio's bars: only the ones both have. */
export function ratioTo(p: DirPanel, i: number, j: number, bar: number): Float64Array | null {
  const a = p.ln[i], b = p.ln[j];
  let last = bar;
  while (last >= 0 && !Number.isFinite(a[last] - b[last])) last--;
  if (last < 0 || bar - last > STALE_BARS[p.tf]) return null;
  const out = new Float64Array(DIR_WINDOW);
  let k = DIR_WINDOW;
  for (let q = last; q >= 0 && k > 0; q--) { const v = a[q] - b[q]; if (Number.isFinite(v)) out[--k] = v; }
  return out.subarray(k);
}

export type Score = number | null;

export const scoresAt = (p: DirPanel, bar: number): Score[] =>
  p.names.map((_, i) => { const x = bar < 0 ? null : seriesTo(p, i, bar); return x ? directionOf(x)?.score ?? null : null; });

/** Every pair i < j in Pair Rank's order, each score read as "i over j". */
export function pairScoresAt(p: DirPanel, bar: number): Score[] {
  const n = p.names.length, out: Score[] = new Array(pairCount(n)).fill(null);
  let q = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++, q++) { const x = bar < 0 ? null : ratioTo(p, i, j, bar); out[q] = x ? directionOf(x)?.score ?? null : null; }
  return out;
}

/** The share of the others each name beats on this chart, 0 to 100; a tie counts half. */
export function winShare(n: number, pairs: Score[]): Score[] {
  const won = new Array(n).fill(0), met = new Array(n).fill(0);
  let q = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++, q++) {
    const s = pairs[q];
    if (s == null) continue;
    met[i]++; met[j]++;
    if (s >= TIE_AT) won[i]++; else if (s <= -TIE_AT) won[j]++; else { won[i] += 0.5; won[j] += 0.5; }
  }
  return met.map((m, i) => (m ? r1((100 * won[i]) / m) : null));
}

// ── Places ──────────────────────────────────────────────────────────────────

/** Places 1 to N, highest first; equal scores share a place. Null stays null. */
export function placesOf(scores: Score[]): Score[] {
  const ix = scores.map((_, i) => i).filter((i) => scores[i] != null).sort((a, b) => scores[b]! - scores[a]!);
  const out: Score[] = scores.map(() => null);
  ix.forEach((i, k) => { out[i] = k && scores[ix[k - 1]] === scores[i] ? out[ix[k - 1]] : k + 1; });
  return out;
}

export type Trio = [Score, Score, Score];
/** The three charts' average; null unless all three could be read. */
export const averageOf = (t: Trio): Score => (t.some((x) => x == null) ? null : r1((t[0]! + t[1]! + t[2]!) / 3));

export type Agree = "up" | "down" | "mixed" | null;
/** All three point the same way, each past the "lean" line. */
export const agreeOf = (t: Trio): Agree => (t.some((x) => x == null) ? null : t.every((x) => x! >= LEAN_AT) ? "up" : t.every((x) => x! <= -LEAN_AT) ? "down" : "mixed");
export const readingOfScore = (s: Score): Reading | null => (s == null ? null : readingOf(s));

/** What the job leaves for the page: every name and pair on the newest bars, and as they stood at the last close before. */
export interface DirectionLists {
  names: string[];
  /** Scores by chart (hourly, daily, weekly), then by name. */
  s: Score[][];
  /** Share of the others beaten, the same way. */
  w: Score[][];
  /** Pairs i < j by chart. */
  p: Score[][];
  prev: { s: Score[][]; w: Score[][]; p: Score[][] };
  /** The session `prev` stood at the close of. */
  prevDay: string | null;
  /** Each chart's newest finished bar: the moment it finished (1H), or its last session. */
  bars: Record<DirTf, string | null>;
}

export interface StockRow {
  t: string;
  s: Trio;
  r: Trio;
  avg: Score;
  order: Score;
  /** Places gained since the last close before today (+ = up the list). */
  change: Score;
  agree: Agree;
}

const trio = (xs: Score[][], i: number): Trio => [xs[0]?.[i] ?? null, xs[1]?.[i] ?? null, xs[2]?.[i] ?? null];

/** The Stocks table. `versus`: rank by the share of the others beaten instead of each stock's own direction. */
export function stockRows(l: DirectionLists, versus: boolean): StockRow[] {
  const by = versus ? l.w : l.s, was = versus ? l.prev.w : l.prev.s;
  const places = by.map(placesOf);
  const avg = l.names.map((_, i) => averageOf(trio(by, i))), order = placesOf(avg);
  const before = placesOf(l.names.map((_, i) => averageOf(trio(was, i))));
  return l.names.map((t, i) => ({
    t, s: trio(by, i), r: trio(places, i), avg: avg[i], order: order[i],
    change: order[i] != null && before[i] != null ? before[i]! - order[i]! : null,
    agree: agreeOf(trio(l.s, i)),
  }));
}

export interface PairRow extends StockRow {
  /** The rising side and the falling one; `t` is "A/B". */
  a: string;
  b: string;
  /** The other side was winning at the last close: there is no earlier place to compare with. */
  turned: boolean;
}

/** Every pair once, the side that is winning on average first. */
export function pairRows(l: DirectionLists): PairRow[] {
  const out: PairRow[] = [], prevAvg: Score[] = [];
  let q = 0;
  for (let i = 0; i < l.names.length; i++) for (let j = i + 1; j < l.names.length; j++, q++) {
    const raw = trio(l.p, q), avg = averageOf(raw);
    if (avg == null) continue;
    const flip = avg < 0, turn = (x: Score): Score => (x == null ? null : flip ? 0 - x : x);
    const s = raw.map(turn) as Trio, a = l.names[flip ? j : i], b = l.names[flip ? i : j];
    const was = averageOf(trio(l.prev.p, q));
    out.push({ t: `${a}/${b}`, a, b, s, r: [null, null, null], avg: turn(avg), order: null, change: null, agree: agreeOf(s), turned: was != null && was !== 0 && was < 0 !== flip });
    prevAvg.push(was == null ? null : Math.abs(was));
  }
  const places = [0, 1, 2].map((k) => placesOf(out.map((x) => x.s[k]))), order = placesOf(out.map((x) => x.avg));
  const before = placesOf(prevAvg);
  out.forEach((x, i) => { x.r = [places[0][i], places[1][i], places[2][i]]; x.order = order[i]; x.change = !x.turned && order[i] != null && before[i] != null ? before[i]! - order[i]! : null; });
  return out;
}

/** The strongest pairs with no stock on either side more than `max` times; null = no limit. Rows come in the order wanted. */
export function capPerStock<T extends { a: string; b: string }>(rows: T[], max: number | null): T[] {
  if (max == null) return rows;
  const used = new Map<string, number>(), of = (t: string) => used.get(t) ?? 0;
  return rows.filter((r) => { if (of(r.a) >= max || of(r.b) >= max) return false; used.set(r.a, of(r.a) + 1); used.set(r.b, of(r.b) + 1); return true; });
}

// ── Groups ──────────────────────────────────────────────────────────────────

/** "alerts" | "workbook" | "book:all|long|short" | "basket:<id>" | "portfolio:<id>" | "daily:<setup id>" */
export type DirectionGroupKey = string;
export const DEFAULT_DIRECTION_GROUP: DirectionGroupKey = "alerts";
export const isDirectionGroupKey = (k: unknown): k is DirectionGroupKey =>
  typeof k === "string" && k.length <= 200 && (k === "alerts" || k === "workbook" || /^book:(all|long|short)$/.test(k) || /^(basket|portfolio):.+$/.test(k) || /^daily:\d+$/.test(k));

if (DIRECTION_SPECS.some((s) => !getJudge(s.id))) throw new Error("Direction Ranks: a judge is missing from Pair Rank");
