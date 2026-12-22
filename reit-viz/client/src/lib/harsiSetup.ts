// Your HARSI pullback (docs/long-short-candidates-plan.md §14.2): the setup you read on the weekly and daily HARSI,
// as a rule the Book's judge, its Find tab and the setup's test all read.
//
// The HARSI is the alert engine's (harsi_open / harsi_close, Charts' "HARSI (alert version)"), the same candles as the
// TradingView script it came from (JayRogers' "Heikin Ashi RSI Oscillator"): the RSIs (14) of the close, high and low,
// each less 50, made into Heikin-Ashi candles, green when the close is above the open. Weekly is the finished weeks by
// the one period rule; a pair is the engine's ratio candles (each leg's own weeks divided, as Charts draws a pair).
//
// For a new long (the mirror for a short):
//   1. pulled back to 0: the last finished week's candle closes between −10 and +10, after a week at or above +20
//      in the 13 before it;
//   2. turning green: that week's candle is green, after a red one in the 2 before it;
//   3. the trend holds: that week's close above its 20-week EMA, or the 10- and 20-week EMAs both higher than 4
//      weeks earlier;
//   4. the daily is oversold: the daily candle closes at or below 0.
// Pure but for the engine (lib/engine/charts), which the calling thread turns on.
import type { OhlcBar } from "./indicators";
import { periodCandles } from "./periodCandles";
import { ratioCandles, ratioCandlesAt } from "./ratioCandles";
import { weekNumber } from "@shared/periodBars";
import { harsiAlert, emaSeries } from "./engine/charts";

export const HARSI_SETUP = {
  /** The HARSI's RSI length and candle smoothing (Charts' and the script's defaults). */
  period: 14,
  smoothing: 1,
  /** "Around 0": the weekly candle's close within ±zero. */
  zero: 10,
  /** The earlier high (low, for a short): a weekly close at or beyond ±peak, the script's OB/OS line. */
  peak: 20,
  peakWeeks: 13,
  /** A candle of the other colour within this many weeks before the last. */
  turnWeeks: 2,
  emaFast: 10,
  emaSlow: 20,
  /** The EMAs "up": higher than this many weeks earlier. */
  riseWeeks: 4,
  /** The daily candle's close at or below this for a long (at or above its negative for a short). */
  daily: 0,
} as const;

export type SetupSide = "long" | "short";
export const PART_KEYS = ["pulled", "turning", "trend", "daily"] as const;
export type PartKey = (typeof PART_KEYS)[number];

/** A chart's candles: its daily bars, and its weekly bars (the last may still be forming). */
export interface SetupInput {
  daily: readonly OhlcBar[];
  weekly: readonly OhlcBar[];
}

/** A name's own chart. */
export function singleInput(bars: readonly OhlcBar[]): SetupInput {
  return { daily: bars, weekly: periodCandles(bars, "weekly") };
}

/** A pair's chart, a ÷ b, as the engine builds it: the days both have, each field divided; weekly from each leg's
 *  own weeks. */
export function pairInput(a: readonly OhlcBar[], b: readonly OhlcBar[]): SetupInput {
  return { daily: ratioCandles(a, b), weekly: ratioCandlesAt({ a, b }, "weekly") };
}

/** The HARSI candles and the weekly EMAs over a chart's whole history, causal: a value at a bar reads only the bars
 *  up to it. */
export interface SetupSeries {
  days: string[];
  /** Daily HARSI candle close (NaN where there is none). */
  dClose: Float64Array;
  weeks: string[];
  wOpen: Float64Array;
  wClose: Float64Array;
  /** The week's price (or ratio) close and its EMAs. */
  wPrice: Float64Array;
  wEmaFast: Float64Array;
  wEmaSlow: Float64Array;
  /** Each daily bar's week, as an index into `weeks` (-1 when it has none). */
  weekOf: Int32Array;
}

const toF64 = (xs: readonly (number | null)[]): Float64Array => Float64Array.from(xs, (x) => (x === null || !Number.isFinite(x) ? NaN : x));

function harsiOf(bars: readonly OhlcBar[]): { open: Float64Array; close: Float64Array } {
  if (bars.length < HARSI_SETUP.period + 2) return { open: new Float64Array(bars.length).fill(NaN), close: new Float64Array(bars.length).fill(NaN) };
  const h = harsiAlert(bars, { period: HARSI_SETUP.period, smoothing: HARSI_SETUP.smoothing, maPeriod: 9, maType: "EMA" });
  return { open: toF64(h.open), close: toF64(h.close) };
}

export function setupSeries(input: SetupInput): SetupSeries {
  const days = input.daily.map((b) => String(b.time).slice(0, 10));
  const weeks = input.weekly.map((b) => String(b.time).slice(0, 10));
  const d = harsiOf(input.daily);
  const w = harsiOf(input.weekly);
  const wPrice = Float64Array.from(input.weekly, (b) => b.close);
  const closes = Array.from(wPrice);
  const weekOf = new Int32Array(days.length).fill(-1);
  const wk = weeks.map((t) => weekNumber(t));
  let k = 0;
  for (let i = 0; i < days.length; i++) {
    const n = weekNumber(days[i]);
    while (k < wk.length && wk[k] < n) k++;
    if (k < wk.length && wk[k] === n) weekOf[i] = k;
  }
  return {
    days, dClose: d.close, weeks, wOpen: w.open, wClose: w.close, wPrice,
    wEmaFast: toF64(emaSeries(closes, HARSI_SETUP.emaFast)),
    wEmaSlow: toF64(emaSeries(closes, HARSI_SETUP.emaSlow)),
    weekOf,
  };
}

export interface SideReading {
  parts: Record<PartKey, boolean>;
  met: number;
  setup: boolean;
  /** The highest weekly close in the 13 weeks before (the lowest, for a short), and how many weeks ago. */
  extreme: number;
  extremeAgo: number;
  /** Weeks since a candle of the other colour (1 or 2), or null when none in the window. */
  otherAgo: number | null;
}

export interface SetupReading {
  /** The daily bar read, and the finished week read. */
  day: string;
  week: string;
  /** The weekly candle: its close (the HARSI), green or red. */
  wHarsi: number;
  wGreen: boolean;
  /** The week's close, its EMAs now and riseWeeks before. */
  wPrice: number;
  emaFast: number;
  emaSlow: number;
  emaFastBefore: number;
  emaSlowBefore: number;
  /** The daily candle's close. */
  dHarsi: number;
  long: SideReading;
  short: SideReading;
}

/** The reading at daily bar i. The week holding i counts when it is finished: when a later bar is in another week,
 *  or for the last bar, when `lastWeekDone` says so (shared/formingPeriod's rule). Null without a finished week with
 *  a HARSI candle, or without a daily one. */
export function readingAt(s: SetupSeries, i: number, lastWeekDone: boolean): SetupReading | null {
  if (i < 0 || i >= s.days.length) return null;
  return readingWith(s, i, i < s.days.length - 1 ? weekNumber(s.days[i + 1]) !== weekNumber(s.days[i]) : lastWeekDone);
}

/** The reading at daily bar i with the week holding it counted when `weekDone`, whatever bars follow: the reading as
 *  of a day, when the calendar says whether its week is over (lib/dailyHarsi's `scoresOn`). */
export function readingWith(s: SetupSeries, i: number, weekDone: boolean): SetupReading | null {
  if (i < 0 || i >= s.days.length) return null;
  let k = s.weekOf[i];
  if (k < 0) return null;
  if (!weekDone) k--;
  if (k < 0) return null;
  const wC = s.wClose[k], wO = s.wOpen[k], dC = s.dClose[i];
  if (!Number.isFinite(wC) || !Number.isFinite(wO) || !Number.isFinite(dC)) return null;
  const H = HARSI_SETUP;
  const green = wC > wO;
  const isGreen = (j: number) => s.wClose[j] > s.wOpen[j];
  const known = (j: number) => j >= 0 && Number.isFinite(s.wClose[j]) && Number.isFinite(s.wOpen[j]);
  const before = k - H.riseWeeks;
  const ef = s.wEmaFast[k], es = s.wEmaSlow[k];
  const efB = before >= 0 ? s.wEmaFast[before] : NaN, esB = before >= 0 ? s.wEmaSlow[before] : NaN;
  const price = s.wPrice[k];

  const side = (sign: 1 | -1): SideReading => {
    let extreme = NaN, extremeAgo = 0;
    for (let j = k - 1; j >= Math.max(0, k - H.peakWeeks); j--) {
      const v = s.wClose[j];
      if (Number.isFinite(v) && (!(extreme === extreme) || sign * v > sign * extreme)) { extreme = v; extremeAgo = k - j; }
    }
    let otherAgo: number | null = null;
    for (let j = k - 1; j >= k - H.turnWeeks; j--) {
      if (known(j) && isGreen(j) !== (sign === 1)) { otherAgo = k - j; break; }
    }
    const parts: Record<PartKey, boolean> = {
      pulled: Math.abs(wC) <= H.zero && sign * extreme >= H.peak,
      turning: (sign === 1 ? green : !green) && otherAgo !== null,
      trend: sign * (price - es) > 0 || (sign * (ef - efB) > 0 && sign * (es - esB) > 0),
      daily: sign * dC <= -H.daily,
    };
    const met = PART_KEYS.filter((p) => parts[p]).length;
    return { parts, met, setup: met === PART_KEYS.length, extreme, extremeAgo, otherAgo };
  };
  return {
    day: s.days[i], week: s.weeks[k], wHarsi: wC, wGreen: green, wPrice: price,
    emaFast: ef, emaSlow: es, emaFastBefore: efB, emaSlowBefore: esB, dHarsi: dC,
    long: side(1), short: side(-1),
  };
}

/** The judge's score for a chart read as numerator ÷ denominator: + the long setup's parts, − the short's, in
 *  quarters; whichever side has more (a full long setup is +1, since its candle can't be red too). */
export function setupScore(r: SetupReading | null): number {
  if (!r) return NaN;
  return r.long.met >= r.short.met ? r.long.met / PART_KEYS.length : -r.short.met / PART_KEYS.length;
}

const sgn = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}`;

/** Each part in words, for the side asked about. */
export function setupWords(r: SetupReading, side: SetupSide): string[] {
  const x = side === "long" ? r.long : r.short;
  const H = HARSI_SETUP;
  const mark = (ok: boolean) => (ok ? "✓" : "✗");
  const extreme = Number.isFinite(x.extreme) ? `${sgn(x.extreme)} ${x.extremeAgo} week${x.extremeAgo === 1 ? "" : "s"} before` : "no reading before";
  const pct = Number.isFinite(r.emaSlow) && r.emaSlow !== 0 ? (100 * (r.wPrice - r.emaSlow)) / Math.abs(r.emaSlow) : NaN;
  const emaDir = (now: number, then: number) => (!Number.isFinite(now) || !Number.isFinite(then) ? "no reading" : now > then ? "rising" : now < then ? "falling" : "flat");
  return [
    `${mark(x.parts.pulled)} Weekly HARSI ${sgn(r.wHarsi)} (around 0 is ±${H.zero}); its ${side === "long" ? "high" : "low"} in the ${H.peakWeeks} weeks before: ${extreme} (needs ${side === "long" ? "+" : "−"}${H.peak}).`,
    `${mark(x.parts.turning)} Weekly candle ${r.wGreen ? "green" : "red"}${x.otherAgo ? `, ${side === "long" ? "red" : "green"} ${x.otherAgo} week${x.otherAgo === 1 ? "" : "s"} before` : `, no ${side === "long" ? "red" : "green"} one in the ${H.turnWeeks} weeks before`}.`,
    `${mark(x.parts.trend)} Week's close ${Number.isFinite(pct) ? `${Math.abs(pct).toFixed(1)}% ${pct >= 0 ? "above" : "below"}` : "against"} its ${H.emaSlow}-week EMA; ${H.emaFast}-week EMA ${emaDir(r.emaFast, r.emaFastBefore)}, ${H.emaSlow}-week ${emaDir(r.emaSlow, r.emaSlowBefore)} over ${H.riseWeeks} weeks.`,
    `${mark(x.parts.daily)} Daily HARSI ${sgn(r.dHarsi)} (${side === "long" ? "at or below" : "at or above"} 0; ${side === "long" ? "−" : "+"}20 is the script's ${side === "long" ? "oversold" : "overbought"} line).`,
  ];
}

/** The last bar on or before `day` (YYYY-MM-DD), or -1. */
export function lastIndexOn(days: readonly string[], day: string): number {
  let lo = 0, hi = days.length - 1, at = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (days[m] <= day) { at = m; lo = m + 1; } else hi = m - 1;
  }
  return at;
}
