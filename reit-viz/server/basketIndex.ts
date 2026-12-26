// Basket price index (POST /api/basket/ohlc, /api/basket/series) and its
// weight schedule (POST /api/basket/weights). Pure: callers pass decoded
// member series keyed by global date index.
//
// The index is chain-linked like a real portfolio: each member holds a value
// that grows with its own price; the index moves by the value-weighted member
// return. That fixes the old "rebase every member to its own first close"
// formula, which dropped the basket whenever a later-listed member joined at
// 100 (Hotel REIT (NYSE) −16% the day APLE listed). While membership is
// constant and nothing rebalances, the result is identical to the old formula.
//
//  - Start: the first date any member has a close; values = target weights
//    (index 100).
//  - A member that starts trading later is bought in at its target weight; the
//    others are scaled down pro rata, so the index level doesn't jump.
//  - Rebalance (monthly / quarterly; daily for "fmp_cap_daily"): values reset
//    to the target weights computed AS OF that date. "none" = buy and hold.
//  - Target weights per scheme, as of the date (no look-ahead): equal, custom,
//    price (close), inverse_vol (σ of log returns over volLookback), cap
//    schemes (FMP market cap; Enterprise-Value-implied where FMP has none;
//    "yahoo_cap" = today's caps, the legacy current-snapshot scheme; a Yahoo
//    member takes the universe file's current cap on every date). A member with
//    no resolvable weight gets the average of the others'.
//  - Explicit `weights` with no scheme (legacy callers) = static weights, no rebalance.
//  - Members whose prices stop (delisted) keep their last value until the next
//    rebalance, which drops them once they've been silent for 10 sessions.

export interface BasketSpec {
  tickers: string[];
  weighting?: string;
  customWeights?: Record<string, number>;
  volLookback?: number;
  rebalance?: string;
  /** Legacy: static weights aligned with tickers. */
  weights?: number[];
}

/** Read-only series by global date index (a Map, or a DenseSeries). */
export interface SeriesLike {
  get(i: number): number | undefined;
  has(i: number): boolean;
  readonly size: number;
  keys(): Iterable<number>;
}

/** Compact series over the global date axis: one Float64Array (NaN = no
 *  value), decoded from the stored RLE form ("~N" = N missing). ~8 bytes per
 *  date vs ~60+ for a Map entry - cheap enough to keep decoded members cached. */
export class DenseSeries implements SeriesLike {
  private v: Float64Array;
  readonly size: number;
  constructor(encoded: (number | string | null)[] | undefined, n: number) {
    this.v = new Float64Array(n).fill(NaN);
    let idx = 0, count = 0;
    for (const item of encoded ?? []) {
      if (typeof item === "string" && item.startsWith("~")) { idx += parseInt(item.slice(1)) || 0; continue; }
      if (typeof item === "number" && Number.isFinite(item) && idx < n) { this.v[idx] = item; count++; }
      idx++;
    }
    this.size = count;
  }
  get(i: number): number | undefined { const x = this.v[i]; return x === x && i >= 0 ? x : undefined; }
  has(i: number): boolean { return this.get(i) !== undefined; }
  *keys(): Iterable<number> { for (let i = 0; i < this.v.length; i++) if (this.v[i] === this.v[i]) yield i; }
}

export interface MemberSeries {
  ticker: string;
  close: SeriesLike;
  open?: SeriesLike;
  high?: SeriesLike;
  low?: SeriesLike;
  vol?: SeriesLike;
  /** Enterprise Value by date index (cap fallback). */
  ev?: SeriesLike;
  /** FMP market cap by date index. */
  cap?: SeriesLike;
  /** Yahoo members only: today's cap in $ from the universe file, used on every
   *  date. A snapshot, so it carries no history; the page says so. */
  capSnapshot?: number;
}

export interface IndexBar { i: number; open: number; high: number; low: number; close: number; volume: number }
export interface WeightPoint {
  i: number;
  reason: "start" | "rebalance" | "entry";
  weights: Record<string, number>;
  /** What each weight was set from at this point: the scheme's raw value
   *  (market cap $, close, 1/σ, custom raw, 1 for equal) and its source. */
  basis?: Record<string, { raw: number; source: WeightSource }>;
}
export type WeightSource = "fmp" | "ev-implied" | "snapshot" | "average" | "static" | "computed";

const STALE_SESSIONS = 10;
const CAP_SCHEMES = new Set(["market_cap", "fmp_cap_daily", "yahoo_cap"]);

/** Last value at or before i within `maxBack` indices. */
function asOf(m: SeriesLike | undefined, i: number, maxBack = 10): number | undefined {
  if (!m) return undefined;
  for (let j = i; j >= Math.max(0, i - maxBack); j--) {
    const v = m.get(j);
    if (v !== undefined) return v;
  }
  return undefined;
}

function sortedKeys(m: SeriesLike): number[] {
  return [...m.keys()].sort((a, b) => a - b);
}

export function computeBasketIndex(
  spec: BasketSpec,
  members: MemberSeries[],
  dates: string[],
  /** asOfIndex: also return the drifted holdings at the last bar ≤ this index. */
  opts?: { asOfIndex?: number },
) {
  const n = dates.length;
  // A named scheme wins (older clients also send their precomputed snapshot
  // `weights`); bare `weights` = legacy static weights; neither = equal.
  const weighting = spec.weighting ? spec.weighting : spec.weights ? "static" : "equal";
  const staticW = new Map<string, number>();
  if (spec.weights) {
    spec.tickers.forEach((t, k) => staticW.set(t.toUpperCase(), Math.max(0, Number(spec.weights![k]) || 0)));
  }
  const rebalance = weighting === "fmp_cap_daily" ? "daily" : weighting === "static" ? "none" : (spec.rebalance ?? "none");
  const volLookback = Math.max(2, spec.volLookback ?? 60);

  const M = members.filter((m) => m.close.size > 0);
  const keys = M.map((m) => sortedKeys(m.close));
  const first = keys.map((k) => k[0]);
  const last = keys.map((k) => k[k.length - 1]);
  // Forward-filled close as of i (members never "gap" once they've started).
  const lastClose = new Array<number>(M.length).fill(NaN);

  // EV → cap scale per member: cap/EV at the earliest date both exist, so an
  // EV-only stretch is expressed in market-cap units (not debt-inflated).
  const ownScale = M.map((m) => {
    if (!m.cap || !m.ev) return NaN;
    for (const i of sortedKeys(m.cap)) {
      const ev = asOf(m.ev, i, 5);
      if (ev && ev > 0) return m.cap.get(i)! / ev;
    }
    return NaN;
  });
  // A member with no FMP history of its own borrows the basket's median
  // cap/EV ratio — workbook EV is in $ millions while FMP caps are in $, so an
  // unscaled EV would weigh ~0 next to capped peers. With no caps anywhere,
  // EV is still taken as $ millions so the basis reads in dollars.
  const finiteScales = ownScale.filter(Number.isFinite).sort((a, b) => a - b);
  const medianScale = finiteScales.length ? finiteScales[Math.floor(finiteScales.length / 2)] : 1e6;
  const evScale = ownScale.map((s) => (Number.isFinite(s) ? s : medianScale));
  const latestCap = M.map((m) => (m.cap && m.cap.size ? m.cap.get(sortedKeys(m.cap).pop()!) : undefined));
  const sources: Record<string, WeightSource> = {};

  const capAt = (k: number, i: number): number | undefined => {
    const m = M[k];
    if (weighting === "yahoo_cap") {
      if (latestCap[k]) { sources[m.ticker] = "fmp"; return latestCap[k]; }
    } else {
      const c = asOf(m.cap, i);
      if (c && c > 0) { sources[m.ticker] = "fmp"; return c; }
    }
    const ev = asOf(m.ev, i, 63);
    if (ev && ev > 0) {
      sources[m.ticker] = "ev-implied";
      return ev * evScale[k];
    }
    if (m.capSnapshot && m.capSnapshot > 0) { sources[m.ticker] = "snapshot"; return m.capSnapshot; }
    return undefined;
  };

  const rawWeight = (k: number, i: number): number | undefined => {
    const t = M[k].ticker;
    switch (weighting) {
      case "static": sources[t] = "static"; return staticW.get(t.toUpperCase()) ?? 0;
      case "custom": return spec.customWeights?.[t] ?? spec.customWeights?.[t.toUpperCase()];
      case "price": return lastClose[k] > 0 ? lastClose[k] : undefined;
      case "inverse_vol": {
        const rets: number[] = [];
        let prev: number | undefined;
        for (let j = Math.max(first[k], i - volLookback); j <= i; j++) {
          const c = M[k].close.get(j);
          if (c === undefined) continue;
          if (prev && prev > 0) rets.push(Math.log(c / prev));
          prev = c;
        }
        if (rets.length < 2) return undefined;
        const mu = rets.reduce((s, v) => s + v, 0) / rets.length;
        const sd = Math.sqrt(rets.reduce((s, v) => s + (v - mu) ** 2, 0) / rets.length);
        return sd > 0 ? 1 / sd : undefined;
      }
      default:
        if (CAP_SCHEMES.has(weighting)) return capAt(k, i);
        return 1; // equal (and unknown schemes)
    }
  };

  let lastBasis: WeightPoint["basis"] = undefined;
  /** Normalized target weights over `ks` as of i (missing → average of the rest). */
  const targetWeights = (ks: number[], i: number): Map<number, number> => {
    const raw = new Map<number, number>();
    const missing: number[] = [];
    for (const k of ks) {
      const w = rawWeight(k, i);
      if (w !== undefined && Number.isFinite(w) && w > 0) {
        raw.set(k, w);
        // cap schemes record fmp / ev-implied inside capAt
        if (!CAP_SCHEMES.has(weighting) && weighting !== "static") sources[M[k].ticker] = "computed";
      }
      else if (weighting === "static") raw.set(k, 0);
      else missing.push(k);
    }
    const resolved = [...raw.values()].filter((v) => v > 0);
    const avg = resolved.length ? resolved.reduce((s, v) => s + v, 0) / resolved.length : 1;
    for (const k of missing) { raw.set(k, avg); sources[M[k].ticker] = "average"; }
    let tot = [...raw.values()].reduce((s, v) => s + v, 0);
    if (!(tot > 0)) { for (const k of ks) raw.set(k, 1); tot = ks.length; }
    const out = new Map<number, number>();
    lastBasis = {};
    for (const k of ks) {
      out.set(k, raw.get(k)! / tot);
      lastBasis[M[k].ticker] = { raw: raw.get(k)!, source: sources[M[k].ticker] ?? (weighting === "equal" ? "computed" : "static") };
    }
    return out;
  };

  const isRebalanceDay = (i: number, prevI: number): boolean => {
    if (rebalance === "daily") return true;
    if (rebalance !== "monthly" && rebalance !== "quarterly") return false;
    const a = dates[prevI], b = dates[i];
    if (!a || !b) return false;
    const ma = +a.slice(5, 7), mb = +b.slice(5, 7);
    if (a.slice(0, 4) !== b.slice(0, 4)) return true;
    return rebalance === "monthly" ? ma !== mb : Math.floor((ma - 1) / 3) !== Math.floor((mb - 1) / 3);
  };

  const value = new Map<number, number>(); // member k → current value
  const bars: IndexBar[] = [];
  const schedule: WeightPoint[] = [];
  const record = (i: number, reason: WeightPoint["reason"]) => {
    const tot = [...value.values()].reduce((s, v) => s + v, 0) || 1;
    const w: Record<string, number> = {};
    for (const [k, v] of value) w[M[k].ticker] = v / tot;
    schedule.push({ i, reason, weights: w, basis: lastBasis });
  };
  const asOfIndex = opts?.asOfIndex;
  let asOfHoldings: { i: number; weights: Record<string, number> } | null = null;
  const snapshot = (i: number) => {
    if (asOfIndex === undefined || i > asOfIndex) return;
    const tot = [...value.values()].reduce((s, v) => s + v, 0);
    if (!(tot > 0)) return;
    const w: Record<string, number> = {};
    for (const [k, v] of value) w[M[k].ticker] = v / tot;
    asOfHoldings = { i, weights: w };
  };
  let level = NaN;
  let prevI = -1;

  for (let i = 0; i < n; i++) {
    let anyClose = false;
    for (let k = 0; k < M.length; k++) if (M[k].close.has(i)) { anyClose = true; break; }
    if (!anyClose) continue;

    if (!Number.isFinite(level)) {
      // Start: everyone trading today, at target weights.
      const ks: number[] = [];
      for (let k = 0; k < M.length; k++) if (M[k].close.has(i)) { lastClose[k] = M[k].close.get(i)!; ks.push(k); }
      level = 100;
      for (const [k, w] of targetWeights(ks, i)) value.set(k, level * w);
      record(i, "start");
      bars.push({ i, open: 100, high: 100, low: 100, close: 100, volume: ks.reduce((s, k) => s + (M[k].vol?.get(i) ?? 0) * (value.get(k)! / 100), 0) });
      snapshot(i);
      prevI = i;
      continue;
    }

    // 1) Move held members by their own price change.
    const tot0 = [...value.values()].reduce((s, v) => s + v, 0);
    let c = 0, o = 0, h = 0, l = 0, vol = 0;
    for (const [k, v] of value) {
      const pc = lastClose[k];
      const cl = M[k].close.get(i);
      const rc = cl !== undefined && pc > 0 ? cl / pc : 1;
      const ro = cl !== undefined && pc > 0 ? (M[k].open?.get(i) ?? cl) / pc : 1;
      const rh = cl !== undefined && pc > 0 ? (M[k].high?.get(i) ?? cl) / pc : 1;
      const rl = cl !== undefined && pc > 0 ? (M[k].low?.get(i) ?? cl) / pc : 1;
      const share = tot0 > 0 ? v / tot0 : 0;
      c += share * rc; o += share * ro; h += share * rh; l += share * rl;
      vol += share * (M[k].vol?.get(i) ?? 0);
      if (cl !== undefined) lastClose[k] = cl;
      value.set(k, v * rc);
    }
    const prevLevel = level;
    level = prevLevel * c;
    const open = prevLevel * o, close = level;
    const high = Math.max(prevLevel * h, open, close), low = Math.min(prevLevel * l, open, close);

    // 2) Entrants (first close today) and rebalances, at today's close.
    const entrants: number[] = [];
    for (let k = 0; k < M.length; k++) {
      if (first[k] === i && !value.has(k)) { entrants.push(k); lastClose[k] = M[k].close.get(i)!; }
    }
    const tot1 = [...value.values()].reduce((s, v) => s + v, 0);
    if (isRebalanceDay(i, prevI)) {
      const active = [...value.keys(), ...entrants].filter((k) => last[k] >= i - STALE_SESSIONS);
      if (active.length) {
        value.clear();
        for (const [k, w] of targetWeights(active, i)) value.set(k, level * w);
        record(i, "rebalance");
      }
    } else if (entrants.length) {
      const ks = [...value.keys(), ...entrants];
      const tw = targetWeights(ks, i);
      const entrantShare = entrants.reduce((s, k) => s + tw.get(k)!, 0);
      const scale = tot1 > 0 ? (level * (1 - entrantShare)) / tot1 : 0;
      for (const [k, v] of value) value.set(k, v * scale);
      for (const k of entrants) value.set(k, level * tw.get(k)!);
      record(i, "entry");
    }
    bars.push({ i, open, high, low, close, volume: vol });
    snapshot(i);
    prevI = i;
  }
  // Today's holdings (drifted since the last rebalance) as value shares.
  const totNow = [...value.values()].reduce((s, v) => s + v, 0);
  const latest: Record<string, number> | null = totNow > 0 ? {} : null;
  if (latest) for (const [k, v] of value) latest[M[k].ticker] = v / totNow;
  return { bars, schedule, latest, asOfHoldings: asOfHoldings as { i: number; weights: Record<string, number> } | null, sources, rebalance, weighting };
}
