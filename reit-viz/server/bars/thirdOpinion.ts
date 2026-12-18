// A third opinion where the store's dividend adjustment and Yahoo's part (docs/one-price-source-plan.md step 5
// part 1's check): FMP's own dividend-adjusted closes on the first and last day both sides share. FMP adjusts by
// the dividends the store copies, so where FMP's adjustment is the store's, read.ts reads them as FMP does and the
// difference is FMP's data against Yahoo's; where FMP's is Yahoo's, the store's dividends or their read fall short.
// Pure but for the fetch, which the route passes in.

export type Opinion = "store" | "yahoo" | "neither" | "none";

export interface PartedRow {
  symbol: string;
  first: string;
  last: string;
  adjYahoo: number;
  adjStore: number;
  adjGap: number;
}

/** Which side FMP's own adjustment over the span agrees with. FMP's adjusted closes come in cents, so the tolerance
 *  widens by a cent's share of each (a 1.50 close is off by up to 0.3%). */
export function opinionOf(adjFmp: number | null, adjStore: number, adjYahoo: number, tol = 0.003): Opinion {
  if (adjFmp == null || !(adjFmp > 0) || !Number.isFinite(adjFmp)) return "none";
  const ds = Math.abs(adjFmp / adjStore - 1), dy = Math.abs(adjFmp / adjYahoo - 1);
  if (ds <= tol && ds <= dy) return "store";
  if (dy <= tol) return "yahoo";
  return "neither";
}

/** The rounding share of two cent-rounded closes. */
export const centShare = (a: number, b: number): number => 0.005 / a + 0.005 / b;

/** Up to `perExchange` rows a store exchange suffix that `keep` takes, evenly through each suffix's rows in symbol
 *  order, so a run says the same of the same data. */
export function sampleSpread<T extends PartedRow>(rows: readonly T[], keep: (r: T) => boolean, perExchange: number): T[] {
  const groups = new Map<string, T[]>();
  for (const r of rows) {
    if (!keep(r)) continue;
    const ex = exchangeOf(r.symbol);
    (groups.get(ex) ?? groups.set(ex, []).get(ex)!).push(r);
  }
  const out: T[] = [];
  for (const g of groups.values()) {
    g.sort((a, b) => (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0));
    const k = Math.min(perExchange, g.length);
    for (let i = 0; i < k; i++) out.push(g[Math.floor((i * g.length) / k)]);
  }
  return out;
}

/** A store symbol's exchange suffix ("US" for none). */
export const exchangeOf = (symbol: string): string => /\.([A-Z]+)$/.exec(symbol)?.[1] ?? "US";

/** FMP's adjustment over a span: its adjusted ÷ the store's raw close on the first day, against the same on the last
 *  (1 when no dividend went ex in between), or null when FMP has no bar on either. */
export function fmpFactor(adjFirst: number | null, closeFirst: number, adjLast: number | null, closeLast: number): number | null {
  if (!(adjFirst! > 0) || !(adjLast! > 0) || !(closeFirst > 0) || !(closeLast > 0)) return null;
  return (adjFirst! / closeFirst) / (adjLast! / closeLast);
}

export interface OpinionCounts { sampled: number; store: number; yahoo: number; neither: number; none: number }
export const emptyCounts = (): OpinionCounts => ({ sampled: 0, store: 0, yahoo: 0, neither: 0, none: 0 });
