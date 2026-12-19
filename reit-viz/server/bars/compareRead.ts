// How a name's store prices (read.ts) compare with the Yahoo prices viz reads today (docs/one-price-source-plan.md
// step 5's check): on the days both hold, how often the closes differ, and whether the dividend adjustment agrees.
// Pure: the route in index.ts feeds it.

export interface PriceSide {
  dates: readonly string[];
  closes: readonly number[];
  adjCloses: readonly number[];
}

export interface ReadCompare {
  /** Days both hold (positive closes), from `since`, and the first and last of them. */
  shared: number;
  first: string;
  last: string;
  /** Shared days whose closes differ by more than 1%, and more than 0.1%. */
  over1: number;
  over01: number;
  /** Days only one side holds within the span both cover. */
  onlyYahoo: number;
  onlyStore: number;
  /** The dividend adjustment over the shared span: each side's adjusted ÷ raw close on the first shared day, taken to
   *  its last (1 when no dividend went ex in between). `adjGap` = store ÷ Yahoo − 1. */
  adjYahoo: number;
  adjStore: number;
  adjGap: number;
  /** Why the adjustments part, dividend by dividend: `dividendDiff`. */
  div: DividendDiff;
}

/** The two sides' dividends over the shared span, each read from its own adjusted ÷ raw close: a step down of over
 *  1e-5 from one shared day to the next is a dividend that went ex on the later day, its size the step's −ln. Steps a
 *  side takes within two shared days of each other are one dividend. Counts:
 *  - `same`: both, within 10% of each other;
 *  - `units`: both, 50–200× apart (Yahoo reads a pence or cents dividend as pounds or rand on London's and
 *    Johannesburg's pence and cents prices);
 *  - `size`: both, otherwise more than 10% apart;
 *  - `onlyYahoo`, `onlyStore`: one side's alone;
 *  - `yahooUp`: Yahoo's ratio stepping up going back, no dividend (its cache keeps older bars' adjusted closes when it
 *    merges a newer download's tail).
 *  `cause` is the kind that moves the adjustment most (by the steps' −ln), or "none" when none moves it by 0.2%. */
export interface DividendDiff {
  same: number;
  units: number;
  size: number;
  onlyYahoo: number;
  onlyStore: number;
  yahooUp: number;
  /** The `size` ones by store ÷ Yahoo: under 0.2, 0.2–0.5, 0.5–0.75, 0.75–0.9, 1.11–1.33, 1.33–2, 2–5, over 5
   *  (`APART_EDGES`); and of them, the ones within 2% of a split's ratio (2, 3, 4, 5 or 10, or its inverse). */
  apartBy: number[];
  splitLike: number;
  cause: DividendCause;
}
export type DividendCause = "none" | "units" | "size" | "onlyYahoo" | "onlyStore" | "yahooUp";
export const DIVIDEND_CAUSES: readonly DividendCause[] = ["units", "size", "onlyYahoo", "onlyStore", "yahooUp", "none"];

const STEP = 1e-5;
/** `apartBy`'s upper edges, store ÷ Yahoo; the last bucket is over 5. */
export const APART_EDGES = [0.2, 0.5, 0.75, 0.9, 1.34, 2, 5] as const;
const SPLITS = [2, 3, 4, 5, 10];
const apartBucket = (q: number) => { const i = APART_EDGES.findIndex((e) => q <= e); return i < 0 ? APART_EDGES.length : i; };
const splitLike = (q: number) => SPLITS.some((r) => Math.abs(q / r - 1) <= 0.02 || Math.abs(q * r - 1) <= 0.02);

/** `DividendDiff` from each side's adjusted ÷ raw ratio on the shared days, in order. */
export function dividendDiff(ratioYahoo: readonly number[], ratioStore: readonly number[]): DividendDiff {
  const ys: Array<{ k: number; d: number; used?: boolean }> = [], ss: typeof ys = [];
  const weight: Record<DividendCause, number> = { none: 0, units: 0, size: 0, onlyYahoo: 0, onlyStore: 0, yahooUp: 0 };
  let yahooUp = 0;
  for (let k = 1; k < ratioYahoo.length; k++) {
    const fy = ratioYahoo[k - 1] / ratioYahoo[k], fs = ratioStore[k - 1] / ratioStore[k];
    if (fy < 1 - STEP) ys.push({ k, d: -Math.log(fy) });
    else if (fy > 1 + STEP) { yahooUp++; weight.yahooUp += Math.log(fy); }
    if (fs < 1 - STEP) ss.push({ k, d: -Math.log(fs) });
  }
  const out: DividendDiff = { same: 0, units: 0, size: 0, onlyYahoo: 0, onlyStore: 0, yahooUp, apartBy: new Array(APART_EDGES.length + 1).fill(0), splitLike: 0, cause: "none" };
  let j = 0;
  for (const y of ys) {
    while (j < ss.length && (ss[j].used || ss[j].k < y.k - 2)) j++;
    let best = -1;
    for (let m = j; m < ss.length && ss[m].k <= y.k + 2; m++) if (!ss[m].used && (best < 0 || Math.abs(ss[m].k - y.k) < Math.abs(ss[best].k - y.k))) best = m;
    if (best < 0) { out.onlyYahoo++; weight.onlyYahoo += y.d; continue; }
    const s = ss[best];
    s.used = true;
    const q = s.d / y.d;
    if (q >= 0.9 && q <= 1 / 0.9) out.same++;
    else if ((q >= 50 && q <= 200) || (q >= 1 / 200 && q <= 1 / 50)) { out.units++; weight.units += Math.abs(s.d - y.d); }
    else {
      out.size++;
      weight.size += Math.abs(s.d - y.d);
      out.apartBy[apartBucket(q)]++;
      if (splitLike(q)) out.splitLike++;
    }
  }
  for (const s of ss) if (!s.used) { out.onlyStore++; weight.onlyStore += s.d; }
  let top = 0.002;
  for (const c of DIVIDEND_CAUSES) if (weight[c] > top) { top = weight[c]; out.cause = c; }
  return out;
}

/** Compare two sides on the days both hold from `since` (ISO), or null when they share none. */
/** How closely the store's closes follow Yahoo's from `since`: on each day both hold, Yahoo's close against the
 *  store's `lag` bars earlier (1 for FX, whose Yahoo bars are dated a day after FMP's). The median gap in percent and
 *  how many days are over 1% apart. */
export function seriesAgreement(yahoo: PriceSide, store: PriceSide, since: string, lag = 0): { days: number; medianPct: number; over1: number } {
  const at = new Map<string, number>();
  store.dates.forEach((d, j) => at.set(d, j));
  const gaps: number[] = [];
  for (let i = 0; i < yahoo.dates.length; i++) {
    const d = yahoo.dates[i];
    const j = at.get(d);
    if (d < since || j === undefined || j - lag < 0 || !(yahoo.closes[i] > 0) || !(store.closes[j - lag] > 0)) continue;
    gaps.push(Math.abs(store.closes[j - lag] / yahoo.closes[i] - 1));
  }
  gaps.sort((a, b) => a - b);
  const mid = gaps.length ? (gaps.length % 2 ? gaps[(gaps.length - 1) / 2] : (gaps[gaps.length / 2 - 1] + gaps[gaps.length / 2]) / 2) : NaN;
  return { days: gaps.length, medianPct: mid * 100, over1: gaps.filter((g) => g > 0.01).length };
}

export function compareRead(yahoo: PriceSide, store: PriceSide, since = ""): ReadCompare | null {
  const y = new Map<string, number>();
  for (let i = 0; i < yahoo.dates.length; i++) if (yahoo.dates[i] >= since && yahoo.closes[i] > 0) y.set(yahoo.dates[i], i);
  const sharedIdx: Array<[number, number]> = [];
  let onlyStore = 0;
  const yFirst = [...y.keys()][0] ?? "", yLast = [...y.keys()].pop() ?? "";
  for (let j = 0; j < store.dates.length; j++) {
    const d = store.dates[j];
    if (d < since || !(store.closes[j] > 0)) continue;
    const i = y.get(d);
    if (i !== undefined) sharedIdx.push([i, j]);
    else if (d >= yFirst && d <= yLast) onlyStore++;
  }
  if (!sharedIdx.length) return null;
  const sFirst = store.dates[sharedIdx[0][1]], sLast = store.dates[sharedIdx[sharedIdx.length - 1][1]];
  const storeDays = new Set(store.dates);
  let onlyYahoo = 0;
  for (const d of y.keys()) if (d >= sFirst && d <= sLast && !storeDays.has(d)) onlyYahoo++;
  let over1 = 0, over01 = 0;
  for (const [i, j] of sharedIdx) {
    const r = Math.abs(store.closes[j] / yahoo.closes[i] - 1);
    if (r > 0.01) over1++;
    if (r > 0.001) over01++;
  }
  const factor = (s: PriceSide, a: number, b: number) => (s.adjCloses[a] / s.closes[a]) / (s.adjCloses[b] / s.closes[b]);
  const [ya, sa] = sharedIdx[0], [yb, sb] = sharedIdx[sharedIdx.length - 1];
  const adjYahoo = factor(yahoo, ya, yb), adjStore = factor(store, sa, sb);
  const div = dividendDiff(sharedIdx.map(([i]) => yahoo.adjCloses[i] / yahoo.closes[i]), sharedIdx.map(([, j]) => store.adjCloses[j] / store.closes[j]));
  return { shared: sharedIdx.length, first: sFirst, last: sLast, over1, over01, onlyYahoo, onlyStore, adjYahoo, adjStore, adjGap: adjStore / adjYahoo - 1, div };
}

/** Counts over many names (no names): what the check prints. */
export interface ReadCompareTotals {
  names: number;
  /** Names with any shared day over 1%; with over 1% of shared days over 1%. */
  anyOver1: number;
  manyOver1: number;
  /** Names whose dividend adjustment over the span agrees within 0.5%, within 2%, or further apart; and ones with no
   *  adjustment readable (a side's adjusted closes missing). */
  adjWithin05: number;
  adjWithin2: number;
  adjFurther: number;
  adjUnreadable: number;
  sharedDays: number;
  onlyYahoo: number;
  onlyStore: number;
  /** Every name's dividends added up (`DividendDiff`'s counts), and the names whose adjustments part by over 2% by
   *  their `cause`. */
  dividends: Omit<DividendDiff, "cause">;
  partedBy: Record<DividendCause, number>;
}

export function totalsOf(rows: readonly ReadCompare[]): ReadCompareTotals {
  const t: ReadCompareTotals = { names: 0, anyOver1: 0, manyOver1: 0, adjWithin05: 0, adjWithin2: 0, adjFurther: 0, adjUnreadable: 0, sharedDays: 0, onlyYahoo: 0, onlyStore: 0,
    dividends: { same: 0, units: 0, size: 0, onlyYahoo: 0, onlyStore: 0, yahooUp: 0, apartBy: new Array(APART_EDGES.length + 1).fill(0), splitLike: 0 },
    partedBy: { none: 0, units: 0, size: 0, onlyYahoo: 0, onlyStore: 0, yahooUp: 0 } };
  for (const r of rows) {
    t.names++;
    if (r.over1 > 0) t.anyOver1++;
    if (r.over1 > 0.01 * r.shared) t.manyOver1++;
    const g = Math.abs(r.adjGap);
    if (!Number.isFinite(g)) t.adjUnreadable++;
    else if (g <= 0.005) t.adjWithin05++;
    else if (g <= 0.02) t.adjWithin2++;
    else t.adjFurther++;
    t.sharedDays += r.shared;
    t.onlyYahoo += r.onlyYahoo;
    t.onlyStore += r.onlyStore;
    const d = t.dividends;
    d.same += r.div.same; d.units += r.div.units; d.size += r.div.size; d.onlyYahoo += r.div.onlyYahoo;
    d.onlyStore += r.div.onlyStore; d.yahooUp += r.div.yahooUp; d.splitLike += r.div.splitLike;
    r.div.apartBy.forEach((n, i) => (d.apartBy[i] += n));
    if (g > 0.02) t.partedBy[r.div.cause]++;
  }
  return t;
}
