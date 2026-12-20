// Frequency transforms for the Charts page (chartConfig.frequency).
//
// Pane time-axis sync is LOGICAL-RANGE based, so every pane must keep the same
// bar density:
//  - weekly/monthly: every pane's series + OHLC are downsampled to period bars
//    (last value / OHLC aggregate, stamped with the period's last trading date —
//    times stay "YYYY-MM-DD" strings, so nothing else changes).
//  - hourly: every pane rides the SAME hourly epoch-second axis (the active
//    ticker's intraday bars). The price series/candles use real hourly data;
//    daily metric series are forward-filled onto the hourly axis (one step per
//    day — "daily RSI under hourly price").

import type { IntradayBar } from "@/lib/fetchIntradayBars";
import { closeRatioPair, keepRatioTag, resampleRatio } from "@/lib/ratioCandles";
import { periodCandles } from "@/lib/periodCandles";
import { dayNumber, periodOfDay, weekNumber } from "@shared/periodBars";
import { finishRuleFor, finishRuleForDates, splitForming, utcToday, type FinishRule } from "@shared/formingPeriod";

export type ChartFrequency = "hourly" | "daily" | "weekly" | "monthly";

export const CHART_FREQUENCIES: { key: ChartFrequency; label: string }[] = [
  { key: "hourly", label: "1H" },
  { key: "daily", label: "D" },
  { key: "weekly", label: "W" },
  { key: "monthly", label: "M" },
];

type TimeValue = { time: string; value: number; [key: string]: any };
type OhlcBar = { time: string; open: number; high: number; low: number; close: number; [key: string]: any };

// ── Period keys ──────────────────────────────────────────────────────────────

/** Coarse bars. Quarterly is for Correlation's Pair tab; Charts stops at monthly. */
export type CoarseFrequency = "weekly" | "monthly" | "quarterly";

/** The period a date is in, as a key: its month, quarter, or Monday-to-Sunday week (the one period rule,
 *  shared/periodBars.ts). */
export function periodKey(date: string, freq: CoarseFrequency): string {
  if (freq === "monthly") return date.slice(0, 7);
  if (freq === "quarterly") return `${date.slice(0, 4)}-Q${Math.ceil(Number(date.slice(5, 7)) / 3)}`;
  return `W${weekNumber(date)}`;
}

// ── Weekly / monthly downsampling ────────────────────────────────────────────

/** Last value per period, stamped with the period's last date. */
export function downsampleSeries(data: TimeValue[], freq: CoarseFrequency): TimeValue[] {
  if (!Array.isArray(data) || data.length === 0) return data ?? [];
  const out: TimeValue[] = [];
  let curKey = "";
  for (const pt of data) {
    if (!pt || typeof pt.time !== "string") continue;
    const k = periodKey(pt.time, freq);
    if (k === curKey && out.length) out[out.length - 1] = pt;
    else {
      out.push(pt);
      curKey = k;
    }
  }
  return out;
}

/** One bar a week or month by the one period rule (lib/periodCandles: the alert database's), drawn at the period's
 *  last day. A pair's candles stay a pair's, the engine's from each leg's own periods (lib/ratioCandles). */
export function downsampleOhlc(bars: OhlcBar[], freq: "weekly" | "monthly"): OhlcBar[] {
  if (!Array.isArray(bars) || bars.length === 0) return bars ?? [];
  return resampleRatio(bars, freq, periodCandles) ?? periodCandles(bars, freq);
}

// ── The period still forming (F1) ────────────────────────────────────────────
//
// Indicators read finished periods only (shared/formingPeriod.ts), and Charts draws the week or month still forming
// apart from the finished bars, labelled (ChartPane). These split a pane's period bars or price line at it.

/** Period candles split at the one still forming. A pair's candles keep their tag (lib/ratioCandles). */
export function splitFormingOhlc<T extends OhlcBar>(bars: T[], freq: "weekly" | "monthly", rule: FinishRule): { final: T[]; forming: T | null } {
  if (!Array.isArray(bars) || !bars.length) return { final: bars ?? [], forming: null };
  const { final, forming } = splitForming(bars, freq, rule);
  return { final: forming ? keepRatioTag(bars, final) : bars, forming };
}

/** A price line's period points split at the one still forming. */
export function splitFormingSeries<T extends TimeValue>(points: T[], freq: "weekly" | "monthly", rule: FinishRule): { final: T[]; forming: T | null } {
  if (!Array.isArray(points) || !points.length) return { final: points ?? [], forming: null };
  return splitForming(points, freq, rule);
}

/** The bar size a forming bar is: the hour in progress on a 1H chart (the alert store's forming candle), today's
 *  session (from the live quote, lib/liveBar.ts), or a week or month. */
export type FormingPeriod = "hourly" | "daily" | "weekly" | "monthly";
/** A price line's point still forming, kept beside its finished points (PlottedSeries.forming). */
export type FormingPoint = { time: string; value: number; period: FormingPeriod };
/** The candle still forming, kept beside the finished ones. */
export type FormingCandle = { bar: OhlcBar; period: FormingPeriod };

/** The label a forming bar carries on the chart. */
export function formingTitle(period: FormingPeriod): string {
  return period === "hourly" ? "Hour forming" : period === "daily" ? "Day forming" : period === "weekly" ? "Week forming" : "Month forming";
}

/** The pane's candle still forming once today's session so far (lib/liveBar.ts `LiveBar`) is in it: on a daily pane
 *  the session itself, at a week or month the period's forming candle with the session folded in (opened by the
 *  period's first finished day, the session's high, low and last price on top), or the session alone as a new period's
 *  first day. `finalBars` are the finished bars the pane draws, `forming` the period split off them. A session the bars
 *  already hold (the date axis has it) changes nothing. A session in a later period than a forming one (a holiday the
 *  finishing rule didn't know) leaves the forming one as it is. */
export function withLiveBar(
  finalBars: OhlcBar[] | null | undefined,
  forming: FormingCandle | null,
  live: { time: string; open: number; high: number; low: number; close: number; volume?: number } | null | undefined,
  period: Exclude<FormingPeriod, "hourly">,
): FormingCandle | null {
  if (!live) return forming;
  const lastFinal = finalBars?.length ? String(finalBars[finalBars.length - 1].time) : "";
  const lastDay = forming && String(forming.bar.time) > lastFinal ? String(forming.bar.time) : lastFinal;
  if (!lastDay || live.time <= lastDay) return forming;
  const bar: OhlcBar = { time: live.time, open: live.open, high: live.high, low: live.low, close: live.close, ...(live.volume !== undefined ? { volume: live.volume } : {}) };
  if (period === "daily") return { bar, period };
  const p = periodOfDay(dayNumber(live.time), period);
  if (forming) {
    if (periodOfDay(dayNumber(String(forming.bar.time)), period) !== p) return forming;
    const f = forming.bar;
    const volume = f.volume !== undefined && live.volume !== undefined ? f.volume + live.volume : undefined;
    return { bar: { time: live.time, open: f.open, high: Math.max(f.high, live.high), low: Math.min(f.low, live.low), close: live.close, ...(volume !== undefined ? { volume } : {}) }, period };
  }
  // The newest finished bar's period is over (else it would be forming): the session opens a new one.
  if (lastFinal && periodOfDay(dayNumber(lastFinal), period) >= p) return null;
  return { bar, period };
}

/** A research reading's period bars (downsampleOhlc / downsampleSeries of `dailyDates`' days) as of `asOf` (default
 *  today): finished periods only (F1), as an alert reads them. The week or month still forming as of that day is
 *  left out (a reading "as of" a past Wednesday leaves out that week). Keeps a pair's ratio tag. */
export function finishedPeriods<T extends { time: string | number }>(
  bars: T[],
  freq: "weekly" | "monthly",
  dailyDates: readonly string[],
  asOf?: string | null,
): T[] {
  const { final } = splitForming(bars, freq, finishRuleForDates(dailyDates, asOf || utcToday()));
  return final === bars ? bars : keepRatioTag(bars, final);
}

/** A price line: a stock's close (its pane's own or a compared one) or a pair's price ratio. Its period still forming
 *  is drawn apart; other lines (a valuation, a fundamental) keep their newest value as it is. */
export function isPriceLine(s: { metric?: string; ticker?: string; pair?: string; id?: string }): boolean {
  return s.metric === "close" || !!closeRatioPair(s);
}

type PaneLine = { metric?: string; ticker?: string; pair?: string; id?: string; data: TimeValue[] };

/** A pane's series and candles at a weekly or monthly bar size (null: neither, nothing split), split at the period
 *  still forming: each price line keeps its finished points and carries the forming one as `forming`, and the
 *  candles (the pane's ticker's, or the pair's when the pane draws a pair's price ratio) likewise. */
export function splitPaneForming<S extends PaneLine>(
  series: S[],
  ohlc: OhlcBar[] | null | undefined,
  freq: "weekly" | "monthly" | null,
  activeTicker: string | null | undefined,
  today: string = utcToday(),
): { series: S[]; ohlc: OhlcBar[] | null | undefined; forming: FormingCandle | null } {
  if (!freq) return { series, ohlc, forming: null };
  let changed = false;
  const out = series.map((s) => {
    if (!isPriceLine(s) || !Array.isArray(s.data) || !s.data.length) return s;
    const { final, forming } = splitFormingSeries(s.data, freq, finishRuleFor(closeRatioPair(s) ?? s.ticker, today));
    if (!forming) return s;
    changed = true;
    return { ...s, data: final, forming: { time: String(forming.time), value: forming.value, period: freq } satisfies FormingPoint };
  });
  const own = series.some((s) => s.metric === "close" && s.ticker === activeTicker);
  const pair = own ? null : series.map((s) => closeRatioPair(s)).find(Boolean) ?? null;
  const c = Array.isArray(ohlc) && ohlc.length ? splitFormingOhlc(ohlc, freq, finishRuleFor(pair ?? activeTicker, today)) : null;
  return { series: changed ? out : series, ohlc: c ? c.final : ohlc, forming: c?.forming ? { bar: c.forming, period: freq } : null };
}

// ── Hourly transforms ────────────────────────────────────────────────────────

/** UTC date string of an epoch-second bar time. */
export function dateOfTimestamp(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

/** An hourly bar's session day: the server's (the day of the daily bar it belongs to: an ASX bar at 23:00 UTC is the
 *  next day's), else its UTC date. Every join of hourly bars to days goes through it. */
export function barDay(b: { time: number; day?: string }): string {
  return b.day ?? dateOfTimestamp(b.time);
}

/** Intraday bars → candlestick data (epoch-second times, typed loosely for LWC). */
export function intradayToOhlc(bars: IntradayBar[]): any[] {
  return bars.map((b) => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }));
}

/** Intraday bars → close line series. */
export function intradayToLine(bars: IntradayBar[]): any[] {
  return bars.map((b) => ({ time: b.time, value: b.close }));
}

/**
 * Forward-fill a daily {time,value} series onto the hourly axis: each hourly
 * bar takes the value of the latest daily point whose date ≤ the bar's date.
 * Points before the first daily value are omitted.
 */
export function fillDailyOntoHourlyAxis(daily: TimeValue[], axis: IntradayBar[]): any[] {
  if (!Array.isArray(daily) || daily.length === 0 || !axis?.length) return [];
  const pts = daily
    .filter((p) => p && typeof p.time === "string" && Number.isFinite(p.value))
    .sort((a, b) => a.time.localeCompare(b.time));
  if (!pts.length) return [];
  const out: any[] = [];
  let i = 0;
  let cur: number | null = null;
  for (const bar of axis) {
    const d = barDay(bar);
    while (i < pts.length && pts[i].time <= d) {
      cur = pts[i].value;
      i++;
    }
    if (cur != null) out.push({ time: bar.time, value: cur });
  }
  return out;
}

/**
 * Align another ticker's intraday closes onto the canonical hourly axis
 * (timestamp match, forward-filled through gaps).
 */
export function alignIntradayToAxis(bars: IntradayBar[], axis: IntradayBar[]): any[] {
  if (!bars?.length || !axis?.length) return [];
  const map = new Map<number, number>();
  for (const b of bars) map.set(b.time, b.close);
  const out: any[] = [];
  let cur: number | null = null;
  for (const a of axis) {
    const v = map.get(a.time);
    if (v != null) cur = v;
    if (cur != null) out.push({ time: a.time, value: cur });
  }
  return out;
}

// ── Vertical-line date helpers ───────────────────────────────────────────────

/**
 * Re-stamp a series' points onto the shared weekly/monthly axis: each point
 * moves to the first axis date ≥ its time (its containing period bar). Dense
 * series already sit on period-end axis dates and pass through unchanged;
 * SPARSE series (print-stamped guidance series) would otherwise
 * keep mid-week dates that don't exist on the axis — LWC then inserts extra
 * time slots on that pane and the logical-range pane sync drifts. Points past
 * the last axis date clamp to it; collisions keep the later point.
 */
export function snapSeriesToAxisDates(data: TimeValue[], axisDates: string[]): TimeValue[] {
  if (!Array.isArray(data) || data.length === 0 || !axisDates?.length) return data ?? [];
  const out: TimeValue[] = [];
  const lastAxis = axisDates[axisDates.length - 1];
  let dirty = false;
  for (const pt of data) {
    if (!pt || typeof pt.time !== "string") continue;
    let lo = 0;
    let hi = axisDates.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (axisDates[mid] >= pt.time) { ans = mid; hi = mid - 1; }
      else lo = mid + 1;
    }
    const snapped = ans >= 0 ? axisDates[ans] : lastAxis;
    if (snapped !== pt.time) dirty = true;
    if (out.length && out[out.length - 1].time === snapped) out[out.length - 1] = { ...pt, time: snapped };
    else out.push(snapped === pt.time ? pt : { ...pt, time: snapped });
  }
  return dirty || out.length !== data.length ? out : data;
}

/** Snap "YYYY-MM-DD" dates to the first axis date ≥ each (weekly/monthly). */
export function snapDatesToAxisDates(dates: string[], axisDates: string[]): string[] {
  if (!dates?.length || !axisDates?.length) return [];
  const out: string[] = [];
  for (const d of dates) {
    let lo = 0;
    let hi = axisDates.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (axisDates[mid] >= d) { ans = mid; hi = mid - 1; }
      else lo = mid + 1;
    }
    if (ans >= 0) out.push(axisDates[ans]);
  }
  return [...new Set(out)];
}

/** Another name's weekly or monthly candles on the active name's period axis (one date per period, ascending): each
 *  moved to the axis date of its own week or month, a period the axis lacks left out (before the active name's first
 *  bar, after its last, a week it didn't trade). Not a nearest-date snap: that piled every earlier period onto the
 *  axis's first slot, and dropped a week whose last session fell after the active name's. The same array when every
 *  candle already sits on its period's axis date. */
export function barsOnPeriodAxis<T extends { time: unknown }>(bars: T[], axisDates: string[], freq: "weekly" | "monthly"): T[] {
  if (!Array.isArray(bars) || !bars.length || !axisDates?.length) return bars ?? [];
  const slot = new Map<number, string>();
  for (const d of axisDates) {
    const p = periodOfDay(dayNumber(d), freq);
    if (Number.isFinite(p)) slot.set(p, d);
  }
  const out: T[] = [];
  let moved = false;
  for (const b of bars) {
    const t = typeof b?.time === "string" ? b.time : null;
    const at = t ? slot.get(periodOfDay(dayNumber(t), freq)) : undefined;
    if (!at) { moved = true; continue; }
    if (at !== t) moved = true;
    const bar = at === t ? b : { ...b, time: at };
    if (out.length && (out[out.length - 1].time as string) === at) out[out.length - 1] = bar;
    else out.push(bar);
  }
  return moved || out.length !== bars.length ? out : bars;
}

/** Map dates to each date's first hourly bar timestamp (as any, for LWC). */
export function datesToAxisTimestamps(dates: string[], axis: IntradayBar[]): any[] {
  if (!dates?.length || !axis?.length) return [];
  const firstOfDay = new Map<string, number>();
  for (const b of axis) {
    const d = barDay(b);
    if (!firstOfDay.has(d)) firstOfDay.set(d, b.time);
  }
  const out: any[] = [];
  for (const d of dates) {
    const ts = firstOfDay.get(d);
    if (ts != null) out.push(ts);
  }
  return out;
}
