/**
 * Major levels — prices where a stock has made a BIG turn more than once
 * (docs/level-distance-plan.md). They say where price turned before, and so how far
 * it is to the next such place above and below. They do not predict a turn: in
 * scripts/level-hold-study.ts none of them held better than a random line.
 *
 *   turn   = a swing high or low followed by a move of at least `swingAtr` ATRs the
 *            other way (5 on daily bars, 3 weekly, 2 monthly). Two turns at one price are two separate visits by construction.
 *   level  = at least `minTurns` turns inside a band `zoneAtr` ATRs wide, over the last
 *            `years`; its price is the middle turn. Densest band first, no chaining.
 *   always = the 1-year high and low and the highest and lowest on record, once price
 *            has come away from them, and the edges of an open base (lib/bases).
 *
 * Everything at bar m uses bars ≤ m only. Hourly bars are read as daily ones (an hourly
 * chart only holds about 2 years, so it can miss levels a daily chart shows). Pure + worker-safe (no React / DOM).
 */
import { atrSeries } from "@/lib/engine/charts";
import { baseTimeline, openBasesAt, type BaseTf, type BaseTimeline } from "@/lib/bases";
import { barDate, inferBarFrequency, resampleToTf, type BarFrequency } from "@/lib/macdSrLevels";

export interface MajorBars { times: (string | number)[]; highs: number[]; lows: number[]; closes: number[] }

export interface MajorCfg {
  /** Turns a band needs to count as a level. */
  minTurns: number;
  /** Move away (in ATRs) that makes a swing a turn. 0 = the usual for the bar size (TURN_ATR). */
  swingAtr: number;
  /** Width of a level's band, in ATRs. */
  zoneAtr: number;
  /** Years of turns that count. */
  years: number;
}
export const MAJOR_DEFAULTS: MajorCfg = { minTurns: 2, swingAtr: 0, zoneAtr: 1, years: 5 };
/** A weekly or monthly ATR is a bigger move than a daily one, so fewer of them make a turn. */
export const TURN_ATR: Record<BarFrequency, number> = { hourly: 5, daily: 5, weekly: 3, monthly: 2 };

/** Bars in a year, per bar size. */
const YEAR_BARS: Record<BarFrequency, number> = { hourly: 252, daily: 252, weekly: 52, monthly: 12 };
/** An extreme is a level only once a close has come this many ATRs away from it. */
const AWAY_ATR = 2;
/** Average true range ÷ average close-to-close move, for series with closes only. */
export const CLOSE_ONLY_ATR = 1.95;

export interface Turn { idx: number; confirmedIdx: number; price: number; high: boolean }
export type MajorSource = "turns" | "yearHigh" | "yearLow" | "recordHigh" | "recordLow" | "baseTop" | "baseBottom";

export interface MajorLevel {
  price: number;
  /** Turns in the band, oldest first (bar indices). Can be 0 for a base edge. */
  turns: number[];
  sources: MajorSource[];
}

export interface MajorSide extends MajorLevel {
  /** Distance from the close, in % of the close and in ATRs (both ≥ 0). */
  distPct: number;
  distAtr: number;
}

export interface MajorRead {
  /** Bar the reading is for. */
  idx: number;
  close: number;
  atr: number;
  levels: MajorLevel[];
  /** Nearest level at or below / above the close; null = nothing there: price is at its lowest / highest on record. */
  support: MajorSide | null;
  resistance: MajorSide | null;
  /** % up to resistance ÷ % down to support. */
  upDown: number | null;
}

export interface MajorSeries {
  bars: MajorBars; freq: BarFrequency; atr: number[]; turns: Turn[]; bases: BaseTimeline[]; cfg: MajorCfg;
  /** Input bar of each bar (hourly input is read daily). */ last: number[];
  /** Bars before the first full candle of a series whose early bars are closes alone read the ATR and turns of a
   *  close-only series, as the bars up to them give (the rule read the whole series until 2026-12-20). */
  early?: { before: number; atr: number[]; turns: Turn[] };
}

/** Zigzag: a turn is confirmed on the close that is `k` ATRs away from the swing's extreme. */
function findTurns(b: MajorBars, atr: number[], k: number): Turn[] {
  const { highs, lows, closes } = b;
  const out: Turn[] = [];
  let dir = 0, hi = 0, lo = 0;
  let start = 0; // first bar with an ATR: where the data begins is not a turn
  const push = (idx: number, confirmedIdx: number, high: boolean) => { if (idx > start) out.push({ idx, confirmedIdx, price: high ? highs[idx] : lows[idx], high }); };
  for (let i = 1; i < closes.length; i++) {
    const a = atr[i];
    if (!(a > 0)) { hi = i; lo = i; start = i; continue; }
    if (dir >= 0 && highs[i] >= highs[hi]) hi = i;
    if (dir <= 0 && lows[i] <= lows[lo]) lo = i;
    if (dir >= 0 && highs[hi] - closes[i] >= k * a) {
      push(hi, i, true);
      dir = -1; lo = i;
      for (let j = hi; j <= i; j++) if (lows[j] <= lows[lo]) lo = j;
    } else if (dir <= 0 && closes[i] - lows[lo] >= k * a) {
      push(lo, i, false);
      dir = 1; hi = i;
      for (let j = lo; j <= i; j++) if (highs[j] >= highs[hi]) hi = j;
    }
  }
  return out;
}

/** The per-series part (ATR, turns), done once; read it at any bar with `majorLevelsAt`. */
export function majorSeries(input: MajorBars, config: Partial<MajorCfg> = {}): MajorSeries {
  const cfg = { ...MAJOR_DEFAULTS, ...config };
  let freq = inferBarFrequency(input.times);
  let bars = input;
  let last = input.times.map((_, i) => i);
  if (freq === "hourly") {
    const d = resampleToTf(input.times, input, "daily");
    last = d.ranges.map((r) => r.last);
    bars = { times: last.map((i) => barDate(input.times[i])), highs: d.highs, lows: d.lows, closes: d.closes };
    freq = "daily";
  }
  const { highs, lows, closes } = bars;
  // A series of closes alone (every bar's high and low its close) reads a wider ATR, as of each bar: up to the first
  // full candle the bars so far are closes alone.
  const plain = closes.findIndex((c, i) => !(highs[i] === c && lows[i] === c));
  const raw = atrSeries(highs, lows, closes, 14).map((a) => a ?? 0);
  const atr = plain < 0 ? raw.map((a) => a * CLOSE_ONLY_ATR) : raw;
  const k = cfg.swingAtr > 0 ? cfg.swingAtr : TURN_ATR[freq];
  const early = plain > 0 ? raw.map((a) => a * CLOSE_ONLY_ATR) : null;
  const tfs: BaseTf[] = freq === "monthly" ? ["monthly"] : freq === "weekly" ? ["weekly", "monthly"] : ["daily", "weekly", "monthly"];
  return {
    bars, freq, atr, turns: findTurns(bars, atr, k), bases: baseTimeline(bars.times, closes, tfs, freq), cfg, last,
    ...(early ? { early: { before: plain, atr: early, turns: findTurns(bars, early, k) } } : {}),
  };
}

/** Levels and the nearest one each side, as known at bar `m` of `s.bars` (default: the last bar). */
export function majorLevelsAt(s: MajorSeries, m = s.bars.closes.length - 1): MajorRead | null {
  const { bars: { highs, lows, closes }, cfg } = s;
  const { atr, turns } = s.early && m < s.early.before ? s.early : s;
  const close = closes[m], a = atr[m];
  if (!(close > 0) || !(a > 0)) return null;
  const year = YEAR_BARS[s.freq];
  // Band width from the past year's typical ATR, so a level doesn't come and go with each day's volatility.
  let sum = 0, cnt = 0;
  for (let i = Math.max(0, m - year + 1); i <= m; i++) if (atr[i] > 0 && closes[i] > 0) { sum += atr[i] / closes[i]; cnt++; }
  const tall = 1 + (cfg.zoneAtr * sum) / cnt; // a band's top ÷ its bottom

  // Bands of turns, densest first. A turn belongs to one band.
  const pool = turns.filter((t) => t.confirmedIdx <= m && t.idx > m - cfg.years * year && t.price > 0).sort((x, z) => x.price - z.price);
  const levels: MajorLevel[] = [];
  let free = pool;
  while (free.length) {
    let from = 0, count = 0;
    for (let i = 0, j = 0; i < free.length; i++) {
      while (j < free.length && free[j].price <= free[i].price * tall) j++;
      if (j - i > count) { count = j - i; from = i; }
    }
    if (count < Math.max(1, cfg.minTurns)) break;
    const band = free.slice(from, from + count), mid = count >> 1;
    levels.push({
      price: count % 2 ? band[mid].price : (band[mid - 1].price + band[mid].price) / 2,
      turns: band.map((t) => t.idx).sort((x, z) => x - z), sources: ["turns"],
    });
    free = [...free.slice(0, from), ...free.slice(from + count)];
  }

  // Named prices join a level they fall on, or stand alone.
  const add = (price: number, source: MajorSource) => {
    const on = levels.filter((l) => Math.max(l.price, price) <= Math.min(l.price, price) * tall).sort((x, z) => Math.abs(x.price - price) - Math.abs(z.price - price))[0];
    if (on) { if (!on.sources.includes(source)) on.sources.push(source); return; }
    levels.push({ price, turns: free.filter((t) => Math.max(t.price, price) <= Math.min(t.price, price) * tall).map((t) => t.idx).sort((x, z) => x - z), sources: [source] });
  };
  const extreme = (from: number, high: boolean, source: MajorSource) => {
    let at = from;
    for (let i = from; i <= m; i++) if (high ? highs[i] >= highs[at] : lows[i] <= lows[at]) at = i;
    const p = high ? highs[at] : lows[at];
    let away = 0;
    for (let i = at; i <= m; i++) away = Math.max(away, high ? p - closes[i] : closes[i] - p);
    if (p > 0 && away >= AWAY_ATR * a) add(p, source);
  };
  extreme(0, true, "recordHigh"); extreme(0, false, "recordLow");
  extreme(Math.max(0, m - year + 1), true, "yearHigh"); extreme(Math.max(0, m - year + 1), false, "yearLow");
  for (const b of openBasesAt(s.bases, m)) { add(b.top, "baseTop"); add(b.bottom, "baseBottom"); }

  levels.sort((x, z) => x.price - z.price);
  const side = (l: MajorLevel | undefined): MajorSide | null => (l ? { ...l, distPct: (Math.abs(l.price - close) / close) * 100, distAtr: Math.abs(l.price - close) / a } : null);
  const support = side(levels.filter((l) => l.price <= close).at(-1)), resistance = side(levels.find((l) => l.price > close));
  return { idx: m, close, atr: a, levels, support, resistance, upDown: support && resistance && support.distPct > 0 ? resistance.distPct / support.distPct : null };
}

/** "3 turns · 1-yr high" — why a price is a major level. `since` = first year of the history. */
export function majorWhy(l: Pick<MajorLevel, "turns" | "sources">, since?: string): string {
  const name: Record<MajorSource, string> = {
    turns: "", yearHigh: "1-yr high", yearLow: "1-yr low", baseTop: "base top", baseBottom: "base bottom",
    recordHigh: since ? `highest since ${since}` : "record high", recordLow: since ? `lowest since ${since}` : "record low",
  };
  const n = l.turns.length;
  return [n > 1 ? `${n} turns` : n === 1 && !l.sources.some((x) => x !== "turns") ? "1 turn" : "", ...l.sources.map((x) => name[x])].filter(Boolean).join(" · ");
}
