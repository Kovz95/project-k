// The Book's two legs as the rest of the Book reads them (docs/book-baskets-plan.md B2): one long leg and one short
// leg on the Book and on Charts.
// - The leg chart and its verdict, and each position's "vs the other leg", read the two baskets' own index (the
//   candles Charts draws: POST /api/basket/ohlc, server/basketIndex.ts).
// - The Matrix's averages weigh each name by its weight today under the Book's weighting choice: the rule's own for
//   your sizes and equal, the index's weight schedule (POST /api/basket/weights) for market cap and inverse volatility.
// The specs are shared/bookBaskets' for the positions on screen: on the live Book they are the two baskets exactly; on a
// snapshot or a past date, that Book's names under the same choice.
import { useEffect, useMemo, useState } from "react";
import {
  bookLegLocalWeights,
  bookLegSpec,
  type BookBasketChoice,
  type BookBasketScheme,
  type BookBasketSide,
  type BookLegPosition,
  type BookLegSpec,
  type BookLegWeights,
} from "@shared/bookBaskets";
import { fetchBasketWeights } from "@/lib/basketWeights";
import { getBasketOhlc } from "@/lib/basketOhlc";
import { onDataCleared } from "@/lib/dataCaches";

export type BookLegSpecFull = BookLegSpec & { sizes: BookLegWeights };
export type BookLegSpecs = Record<BookBasketSide, BookLegSpecFull>;

/** Both legs' specs for these positions under a choice (a side with no names has no tickers). */
export function bookLegSpecs(longs: BookLegPosition[], shorts: BookLegPosition[], choice: BookBasketChoice): BookLegSpecs {
  return {
    long: bookLegSpec(longs.map((p) => ({ t: p.t, w: p.w })), choice),
    short: bookLegSpec(shorts.map((p) => ({ t: p.t, w: p.w })), choice),
  };
}

/** What the index reads of a spec: two specs with one key draw one index. */
export function bookLegKey(spec: BookLegSpec): string {
  return JSON.stringify([spec.tickers, spec.weighting, spec.customWeights, spec.rebalance, spec.volLookback]);
}

const basketOf = (spec: BookLegSpec) => ({
  tickers: spec.tickers, weighting: spec.weighting, customWeights: spec.customWeights, volLookback: spec.volLookback, rebalance: spec.rebalance,
});

// ── The index ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** A leg's index: its days (since 1970-01-01, ascending) and closes, as the basket's candles give them. */
export interface LegIndex {
  days: number[];
  closes: number[];
}

const DAY_MS = 86_400_000;
const indexCache = new Map<string, Promise<LegIndex | null>>();
onDataCleared(() => indexCache.clear());

/** One leg's index from the server (one ask per spec until the data changes). null when it has no names, or the
 *  server couldn't build it. */
export function fetchLegIndex(spec: BookLegSpec): Promise<LegIndex | null> {
  if (!spec.tickers.length) return Promise.resolve(null);
  const key = bookLegKey(spec);
  const had = indexCache.get(key);
  if (had) return had;
  const p = getBasketOhlc({ name: key, ...basketOf(spec) }).then((r): LegIndex | null => {
    if (!r || !r.closes.length) return null;
    const days: number[] = [], closes: number[] = [];
    r.priceDates.forEach((d, i) => {
      const day = Math.round(Date.parse(`${d.slice(0, 10)}T00:00:00Z`) / DAY_MS);
      const c = r.closes[i];
      if (Number.isFinite(day) && c > 0) { days.push(day); closes.push(c); }
    });
    return days.length ? { days, closes } : null;
  });
  indexCache.set(key, p);
  // A failed ask is asked again next time.
  void p.then((v) => { if (!v && indexCache.get(key) === p) indexCache.delete(key); });
  return p;
}

export interface LegIndexes {
  long: LegIndex | null;
  short: LegIndex | null;
  /** Each leg's index has been asked for and answered (or it has no names). */
  ready: boolean;
}

/** Both legs' indexes for these specs. */
export function useLegIndexes(specs: BookLegSpecs): LegIndexes {
  const kl = bookLegKey(specs.long), ks = bookLegKey(specs.short);
  const [got, setGot] = useState<{ key: string; v: LegIndexes } | null>(null);
  const key = `${kl}\u0001${ks}`;
  useEffect(() => {
    let alive = true;
    void Promise.all([fetchLegIndex(specs.long), fetchLegIndex(specs.short)]).then(([long, short]) => {
      if (alive) setGot({ key, v: { long, short, ready: true } });
    });
    return () => { alive = false; };
    // The keys stand for the specs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return got && got.key === key ? got.v : { long: null, short: null, ready: false };
}

// ── The weights today ──────────────────────────────────────────────────────────────────────────────────────────────

export interface LegWeightsNow {
  /** Each name's share of its leg today. */
  weights: Record<string, number>;
  /** Where each name's weight came from (the index's sources: fmp, snapshot, average…). */
  sources: Record<string, string>;
  /** Names the index had no prices for. */
  unpriced: string[];
}

/** A leg's weights today as the index holds them (its weight schedule's latest holdings). null when the server can't
 *  give them. */
export async function legWeightsNow(spec: BookLegSpec): Promise<LegWeightsNow | null> {
  if (!spec.tickers.length) return { weights: {}, sources: {}, unpriced: [] };
  const r = await fetchBasketWeights(basketOf(spec));
  if (!r) return null;
  const cov = (r as unknown as { coverage?: { unpriced?: string[] } }).coverage;
  return { weights: r.latest?.weights ?? {}, sources: r.sources ?? {}, unpriced: cov?.unpriced ?? [] };
}

/** The weights a leg's averages read: the rule's for your sizes and equal, else the index's. null while the index's
 *  are still being read, or when they couldn't be. */
export async function legWeightsFor(spec: BookLegSpecFull, scheme: BookBasketScheme): Promise<Record<string, number> | null> {
  return bookLegLocalWeights(spec, scheme) ?? (await legWeightsNow(spec))?.weights ?? null;
}

export interface LegWeightsState extends LegWeightsNow {
  /** The index's own answer has come (the rule's weights show until then). */
  loaded: boolean;
  /** The index couldn't give them. */
  failed: boolean;
}

/** A leg's weights now: the rule's at once where it gives them, then the index's (with each name's source). */
export function useLegWeights(spec: BookLegSpecFull, scheme: BookBasketScheme): LegWeightsState {
  const local = useMemo(() => bookLegLocalWeights(spec, scheme), [spec, scheme]);
  const key = bookLegKey(spec);
  const [got, setGot] = useState<{ key: string; w: LegWeightsNow | null } | null>(null);
  useEffect(() => {
    if (!spec.tickers.length) return;
    let alive = true;
    void legWeightsNow(spec).then((w) => { if (alive) setGot({ key, w }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (got && got.key === key && got.w) return { ...got.w, loaded: true, failed: false };
  const failed = !!got && got.key === key && !got.w;
  return { weights: local ?? {}, sources: {}, unpriced: [], loaded: false, failed };
}

/** The weights the Matrix's averages read for both legs: the rule's for your sizes and equal, else the index's once
 *  they have come. null while they are being read or when they couldn't be (the Matrix then counts every name the same
 *  and says so). */
export function useMatrixWeights(specs: BookLegSpecs, scheme: BookBasketScheme): { weights: { long: Record<string, number>; short: Record<string, number> } | null; failed: boolean } {
  const l = useLegWeights(specs.long, scheme), s = useLegWeights(specs.short, scheme);
  const localL = bookLegLocalWeights(specs.long, scheme), localS = bookLegLocalWeights(specs.short, scheme);
  const okL = !specs.long.tickers.length || l.loaded, okS = !specs.short.tickers.length || s.loaded;
  const value = localL && localS
    ? { weights: { long: localL, short: localS }, failed: false }
    : okL && okS
    ? { weights: { long: specs.long.tickers.length ? l.weights : {}, short: specs.short.tickers.length ? s.weights : {} }, failed: false }
    : { weights: null, failed: l.failed || s.failed };
  // One object while the weights stay the same, so what is computed from them isn't computed again each render.
  const key = JSON.stringify(value);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => value, [key]);
}
