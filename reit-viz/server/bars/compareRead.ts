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
}

/** Compare two sides on the days both hold from `since` (ISO), or null when they share none. */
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
  return { shared: sharedIdx.length, first: sFirst, last: sLast, over1, over01, onlyYahoo, onlyStore, adjYahoo, adjStore, adjGap: adjStore / adjYahoo - 1 };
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
}

export function totalsOf(rows: readonly ReadCompare[]): ReadCompareTotals {
  const t: ReadCompareTotals = { names: 0, anyOver1: 0, manyOver1: 0, adjWithin05: 0, adjWithin2: 0, adjFurther: 0, adjUnreadable: 0, sharedDays: 0, onlyYahoo: 0, onlyStore: 0 };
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
  }
  return t;
}
