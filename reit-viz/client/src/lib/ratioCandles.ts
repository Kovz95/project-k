// A pair's candles, as the alert engine builds them (docs/indicator-set-parity-plan.md §3.5, step 7, choice D1).
//
// The engine (stockalert/indicator/ratio.go RatioOHLCV) divides the two legs field by field on the days both have:
// open ÷ open, high ÷ high, low ÷ low, close ÷ close, dropping a day where any of the second leg's four is not above
// zero, with volume 0 (a ratio trades nothing). A weekly or monthly pair is each leg's own weekly or monthly bars,
// divided the same way. Charts' indicators on a pair read these candles, so they give the scan's numbers.
//
// A pair's candle as drawn is the envelope of the four divided fields (its high the largest, its low the smallest):
// high ÷ high can be below close ÷ close, which a candle can't show. The drawn candles carry their legs (a tag, below),
// and `indicatorCandles` turns them into the engine's for whatever reads them; the resamplers (chartFrequency
// downsampleOhlc, indicatorRegistry resampleIndicatorBars) keep the tag, and resample each leg, not the ratio.
// Pure: scripts/indicator-parity-fixture.ts builds its pair with `ratioCandles`, and stockalert/expr's
// TestIndicatorParityRatioIsRatioOHLCV holds it to the engine's.

import type { OhlcBar } from "./indicators";

export type RatioFreq = "daily" | "weekly" | "monthly";
export interface RatioLegs {
  a: readonly OhlcBar[];
  b: readonly OhlcBar[];
}
/** What a tagged array is: the drawn envelope, or the engine's candles; at which frequency; from which legs. */
export interface RatioTag {
  legs: RatioLegs;
  freq: RatioFreq;
  kind: "display" | "engine";
}

const TAGS = new WeakMap<object, RatioTag>();

export function ratioTagOf(bars: unknown): RatioTag | undefined {
  return bars && typeof bars === "object" ? TAGS.get(bars as object) : undefined;
}

function tag<T extends object>(bars: T, t: RatioTag): T {
  TAGS.set(bars, t);
  return bars;
}

/** Whether these are a pair's candles (drawn or the engine's). */
export function isRatioCandles(bars: unknown): boolean {
  return !!ratioTagOf(bars);
}

/** The engine's ratio candles (indicator.RatioOHLCV): the days both legs have, in the first leg's order, each field
 *  divided by the second leg's, a day dropped where any of the second leg's four is not above zero; volume 0. */
export function ratioCandles(a: readonly OhlcBar[], b: readonly OhlcBar[]): OhlcBar[] {
  const den = new Map<string, OhlcBar>();
  for (const d of b) den.set(String(d.time), d);
  const out: OhlcBar[] = [];
  for (const n of a) {
    const d = den.get(String(n.time));
    if (!d || !(d.open > 0) || !(d.high > 0) || !(d.low > 0) || !(d.close > 0)) continue;
    out.push({ time: n.time, open: n.open / d.open, high: n.high / d.high, low: n.low / d.low, close: n.close / d.close, volume: 0 });
  }
  return out;
}

/** A period's key: the Monday of its ISO week, or its month (the resamplers' grouping). */
function periodOf(t: string, freq: "weekly" | "monthly"): string {
  if (freq === "monthly") return t.slice(0, 7);
  const d = new Date(`${t.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** One leg's weekly or monthly bars: first open, highest high, lowest low, last close, stamped with the last day. */
function legPeriods(bars: readonly OhlcBar[], freq: "weekly" | "monthly"): OhlcBar[] {
  const out: OhlcBar[] = [];
  let key = "";
  for (const b of bars) {
    const k = periodOf(String(b.time), freq);
    const cur = out[out.length - 1];
    if (k !== key || !cur) {
      out.push({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close });
      key = k;
    } else {
      cur.time = b.time;
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
    }
  }
  return out;
}

/** The engine's candles for a pair at a frequency: daily, or each leg's own weekly / monthly bars divided. `days`
 *  (default: every day the daily ratio has) limits the legs to those days first, so the periods are stamped with the
 *  last of them, as resampling the ratio's own line stamps them. */
export function ratioCandlesAt(legs: RatioLegs, freq: RatioFreq, days?: ReadonlySet<string>): OhlcBar[] {
  const daily = ratioCandles(legs.a, legs.b);
  const keep = days ?? new Set(daily.map((d) => String(d.time)));
  if (freq === "daily") return tag(days ? daily.filter((d) => keep.has(String(d.time))) : daily, { legs, freq, kind: "engine" });
  // Only the days the daily ratio has (both legs, a usable second leg), so both legs' periods end on the same day.
  const usable = new Set(daily.map((d) => String(d.time)).filter((t) => keep.has(t)));
  const on = (bars: readonly OhlcBar[]) => bars.filter((x) => usable.has(String(x.time)));
  return tag(ratioCandles(legPeriods(on(legs.a), freq), legPeriods(on(legs.b), freq)), { legs, freq, kind: "engine" });
}

/** A pair's candles as Charts draws them: the engine's days, each candle the envelope of the four divided fields. */
export function pairDisplayCandles(a: readonly OhlcBar[], b: readonly OhlcBar[]): OhlcBar[] {
  const legs: RatioLegs = { a, b };
  const out = ratioCandles(a, b).map((r) => ({
    time: r.time,
    open: r.open,
    close: r.close,
    high: Math.max(r.open, r.high, r.low, r.close),
    low: Math.min(r.open, r.high, r.low, r.close),
  }));
  return tag(out, { legs, freq: "daily", kind: "display" });
}

const ENGINE_OF = new WeakMap<object, OhlcBar[]>();

/** The candles a pane's indicators read: a pair's drawn candles become the engine's at the same frequency (the same
 *  days); any other bars are returned as they are. */
export function indicatorCandles<T>(bars: T): T {
  const t = ratioTagOf(bars);
  if (!t || t.kind === "engine") return bars;
  let out = ENGINE_OF.get(bars as object);
  if (!out) {
    out = ratioCandlesAt(t.legs, t.freq);
    ENGINE_OF.set(bars as object, out);
  }
  return out as unknown as T;
}

/** For the resamplers: a tagged array resampled. The drawn candles resample as they are (and stay tagged); the
 *  engine's are each leg's own period bars over the same days, each placed on the plain resample's bar of the same
 *  time (which it equals in time). Untagged bars: null, resample as usual. */
export function resampleRatio(
  bars: readonly OhlcBar[],
  freq: "weekly" | "monthly",
  plain: (bars: OhlcBar[], freq: "weekly" | "monthly") => OhlcBar[],
): OhlcBar[] | null {
  const t = ratioTagOf(bars);
  if (!t) return null;
  const out = plain(bars as OhlcBar[], freq);
  if (t.kind === "display") return tag(out, { ...t, freq });
  const days = t.freq === "daily" ? new Set(bars.map((b) => String(b.time))) : undefined;
  const byTime = new Map(ratioCandlesAt(t.legs, freq, days).map((r) => [String(r.time), r]));
  return tag(out.map((p) => byTime.get(String(p.time)) ?? p), { ...t, freq });
}

/** A copy's tag (candlesUnder's aligned candles are the same candles). */
export function keepRatioTag<T extends object>(from: unknown, to: T): T {
  const t = ratioTagOf(from);
  return t ? tag(to, t) : to;
}

/** "A/B" when this series is a pair's price ratio: a relative-value close ratio (ticker RELVAL, its legs in `pair`;
 *  Dashboard's loadPairRatio names it "ratio", its presets "close"). Its pane's candles are the pair's. */
export function closeRatioPair(s: { ticker?: string; metric?: string; pair?: string; id?: string } | null | undefined): string | null {
  if (!s || s.ticker !== "RELVAL" || !s.pair || !/^[^/]+\/[^/]+$/.test(s.pair)) return null;
  const close = s.metric === "close" || (s.metric === "ratio" && String(s.id ?? "").startsWith("relval:close:"));
  return close ? s.pair : null;
}
