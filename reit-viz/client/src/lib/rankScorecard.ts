// Weekly Ranks scorecard — did a saved ranking, or a call, work afterwards?
// docs/weekly-ranks-history-plan.md §3.
//
// PURE and dependency-free (no `@/` imports): `npx tsx scripts/test-rank-scorecard.ts`.
//
// Prices are daily closes on the app's global date axis: `dates[i]` is a trading
// day (YYYY-MM-DD, ascending) and each name's closes are a Map<globalIndex, close>
// — the shape dataService.getCloseIndexMap returns. Returns are PRICE returns
// (dividends excluded).
//
// Entry = the close on the call / snapshot date, or the last trading day before
// it. Exit = the close `h` trading days after the entry day, or the latest
// trading day for "since". A name missing a close on the day uses its most recent
// close up to MAX_STALE days earlier; beyond that it is unpriced.

export type CloseMap = Map<number, number>;
export interface PriceBook {
  dates: string[];
  closes: Map<string, CloseMap>;
}

/** "since" = to the latest close; a number = that many trading days. */
export type Horizon = "since" | number;
/** Top / bottom bucket size: a fixed count, or a fraction of the priced names. */
export type Bucket = { kind: "n"; n: number } | { kind: "frac"; frac: number };

export const MAX_STALE = 5;

/** Last index with dates[i] <= date (binary search); -1 when every date is later. */
export function entryIndex(dates: string[], date: string): number {
  let lo = 0, hi = dates.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= date) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** The name's close at idx, or its latest close up to MAX_STALE days before. */
export function closeAtOrBefore(m: CloseMap | undefined, idx: number, maxBack = MAX_STALE): { idx: number; close: number } | null {
  if (!m) return null;
  for (let i = idx; i >= 0 && i >= idx - maxBack; i--) {
    const v = m.get(i);
    if (v != null && Number.isFinite(v) && v > 0) return { idx: i, close: v };
  }
  return null;
}

export interface ReturnWindow { entryIdx: number; exitIdx: number }

/** The entry/exit day indices for a date + horizon, or null when the horizon
 *  hasn't elapsed yet (or the date is before the axis). */
export function windowFor(dates: string[], date: string, h: Horizon): ReturnWindow | null {
  const e = entryIndex(dates, date);
  if (e < 0) return null;
  const last = dates.length - 1;
  const x = h === "since" ? last : e + h;
  if (x > last || x <= e) return null;
  return { entryIdx: e, exitIdx: x };
}

/** Price return of one name over a window; null when unpriced at either end. */
export function windowReturn(pb: PriceBook, ticker: string, w: ReturnWindow): number | null {
  const m = pb.closes.get(ticker);
  const a = closeAtOrBefore(m, w.entryIdx);
  const b = closeAtOrBefore(m, w.exitIdx);
  if (!a || !b || b.idx <= a.idx) return null;
  return b.close / a.close - 1;
}

export function forwardReturn(pb: PriceBook, ticker: string, date: string, h: Horizon): number | null {
  const w = windowFor(pb.dates, date, h);
  return w ? windowReturn(pb, ticker, w) : null;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);

/** Average ranks (1-based), ties share the mean rank. */
function avgRanks(xs: number[]): number[] {
  const idx = xs.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const r = new Array<number>(xs.length);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1].v === idx[i].v) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k].i] = avg;
    i = j + 1;
  }
  return r;
}

function pearson(x: number[], y: number[]): number | null {
  const n = x.length;
  if (n < 2) return null;
  const mx = mean(x), my = mean(y);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  if (sxx === 0 || syy === 0) return null;
  return sxy / Math.sqrt(sxx * syy);
}

/** Bucket size for n priced names (≥1, never more than half). */
export function bucketSize(n: number, b: Bucket): number {
  const half = Math.floor(n / 2);
  if (half < 1) return 0;
  const k = b.kind === "n" ? b.n : Math.round(n * b.frac);
  return Math.max(1, Math.min(half, k));
}

export interface NameScore { ticker: string; rank: number; ret: number; excess: number }

export interface RankingScore {
  /** Names with a return over the window. */
  n: number;
  unpriced: string[];
  /** Equal-weight average return of the priced names. */
  avg: number | null;
  /** Bucket size used. */
  k: number;
  top: number | null;
  bottom: number | null;
  /** top − bottom. */
  spread: number | null;
  /** Spearman of your order vs the return order: +1 = exactly right, −1 = reversed. */
  ic: number | null;
  /** Share of ranked pairs where the higher-ranked name did better (equal = half). */
  pairsRight: number | null;
  /** Average return of each fifth of the order (Q1 = top fifth); [] under 5 names. */
  quintiles: Array<number | null>;
  perName: NameScore[];
  window: ReturnWindow | null;
}

const EMPTY = (unpriced: string[], window: ReturnWindow | null): RankingScore => ({
  n: 0, unpriced, avg: null, k: 0, top: null, bottom: null, spread: null, ic: null, pairsRight: null, quintiles: [], perName: [], window,
});

/** Score a saved order (index 0 = rank 1) from `date` over horizon `h`. */
export function scoreRanking(order: string[], date: string, h: Horizon, pb: PriceBook, bucket: Bucket): RankingScore {
  const w = windowFor(pb.dates, date, h);
  if (!w) return EMPTY([], null);
  const priced: Array<{ ticker: string; rank: number; ret: number }> = [];
  const unpriced: string[] = [];
  order.forEach((t, i) => {
    const r = windowReturn(pb, t, w);
    if (r == null) unpriced.push(t); else priced.push({ ticker: t, rank: i + 1, ret: r });
  });
  const n = priced.length;
  if (n < 2) return { ...EMPTY(unpriced, w), n, avg: n ? priced[0].ret : null, perName: priced.map((p) => ({ ...p, excess: 0 })) };

  const avg = mean(priced.map((p) => p.ret));
  const k = bucketSize(n, bucket);
  const top = mean(priced.slice(0, k).map((p) => p.ret));
  const bottom = mean(priced.slice(n - k).map((p) => p.ret));

  // IC: correlation of "how high you ranked it" (n..1) with the return's rank.
  const icRaw = pearson(priced.map((_, i) => n - i), avgRanks(priced.map((p) => p.ret)));

  let right = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (priced[i].ret > priced[j].ret) right += 1;
    else if (priced[i].ret === priced[j].ret) right += 0.5;
  }
  const pairsRight = right / ((n * (n - 1)) / 2);

  const quintiles: Array<number | null> = [];
  if (n >= 5) {
    const g: number[][] = [[], [], [], [], []];
    priced.forEach((p, i) => g[Math.floor((i * 5) / n)].push(p.ret));
    for (const xs of g) quintiles.push(xs.length ? mean(xs) : null);
  }

  return {
    n, unpriced, avg, k, top, bottom, spread: top - bottom, ic: icRaw, pairsRight, quintiles,
    perName: priced.map((p) => ({ ...p, excess: p.ret - avg })),
    window: w,
  };
}

export interface CallInput { a: string; b: string; date: string }
export interface CallScore<T extends CallInput = CallInput> {
  call: T;
  aRet: number | null;
  bRet: number | null;
  /** aRet − bRet: positive = the call was right. */
  diff: number | null;
  /** true right, false wrong, null = unscored (unpriced / too young) or a dead heat. */
  hit: boolean | null;
}
export interface CallsSummary<T extends CallInput = CallInput> {
  rows: Array<CallScore<T>>;
  scored: number;
  hits: number;
  hitRate: number | null;
  avgDiff: number | null;
}

/** Score strict calls `a ▸ b`, each from the day it was made, over horizon `h`. */
export function scoreCalls<T extends CallInput>(calls: T[], h: Horizon, pb: PriceBook): CallsSummary<T> {
  const rows: Array<CallScore<T>> = calls.map((c) => {
    const w = windowFor(pb.dates, c.date, h);
    if (!w) return { call: c, aRet: null, bRet: null, diff: null, hit: null };
    const aRet = windowReturn(pb, c.a, w);
    const bRet = windowReturn(pb, c.b, w);
    if (aRet == null || bRet == null) return { call: c, aRet, bRet, diff: null, hit: null };
    const diff = aRet - bRet;
    return { call: c, aRet, bRet, diff, hit: diff > 0 ? true : diff < 0 ? false : null };
  });
  const scoredRows = rows.filter((r) => r.diff != null);
  const decided = scoredRows.filter((r) => r.hit != null);
  const hits = decided.filter((r) => r.hit).length;
  return {
    rows,
    scored: scoredRows.length,
    hits,
    hitRate: decided.length ? hits / decided.length : null,
    avgDiff: scoredRows.length ? mean(scoredRows.map((r) => r.diff!)) : null,
  };
}
