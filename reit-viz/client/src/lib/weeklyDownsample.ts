// Hand-written from call-site inference
// weeklyDownsample: collapses daily OHLCV bars into weekly Friday-ending bars.
// Callers pass either OHLCVBar[] or a parallel-arrays object, with optional mode string.

import type { OHLCVBar } from "@/lib/fetchTickerOHLCV";
import type { OHLCVResult } from "@/lib/fetchTickerOHLCV";
import { periodRanges, periodValues } from "@shared/periodBars";
import { finishRuleForDates, formingCount, type FinishRule } from "@shared/formingPeriod";

export { OHLCVBar };

export interface WeeklyResult {
  dates: string[];
  closes: number[];
  adjCloses: number[];
  highs: number[];
  lows: number[];
  opens: number[];
  volumes: number[];
  /** For each weekly bar, the daily index of the Friday close bar */
  dailyIndexMap: number[];
  bars?: OHLCVBar[];
}

/**
 * Down-samples daily OHLCV data into weekly bars by the one period rule (shared/periodBars.ts: Monday-to-Sunday
 * weeks, each drawn at its last trading day), the alert database's.
 *
 * Accepts either:
 *  - An array of OHLCVBar objects
 *  - A parallel-arrays object { dates, closes, adjCloses?, highs?, lows?, volumes? }
 * Second argument is the bucket mode: "monthly" buckets by calendar month; anything else (incl. omitted/"weekly")
 * by week. Aggregation per bucket is the rule's: last close, highest high, lowest low above 0, first open, summed
 * volume.
 *
 * Finished periods only (docs/one-price-source-plan.md step 7 part 2, F1): the week or month still forming is left
 * out, as an alert never reads it (`finish`: when a period is finished, shared/formingPeriod.ts; by default today
 * and the series' own days, finishRuleForDates). `finish: null` keeps it, for a reading of the period so far by name
 * (Sigma's live move).
 */
export function weeklyDownsample(
  bars: OHLCVBar[] | { dates: string[]; closes: number[]; adjCloses?: number[]; highs?: number[]; lows?: number[]; opens?: number[]; volumes?: number[] } | any,
  mode?: string,
  finish?: FinishRule | null,
): WeeklyResult {
  // Normalise input into parallel arrays
  let dates: string[];
  let closes: number[];
  let adjCloses: number[];
  let highs: number[];
  let lows: number[];
  let opens: number[];
  let volumes: number[];

  if (Array.isArray(bars)) {
    const barArr = bars as OHLCVBar[];
    dates = barArr.map((b) => b.date);
    closes = barArr.map((b) => b.close);
    adjCloses = closes;
    highs = barArr.map((b) => b.high);
    lows = barArr.map((b) => b.low);
    opens = barArr.map((b) => b.open);
    volumes = barArr.map((b) => b.volume ?? 0);
  } else {
    const obj = bars as any;
    dates = obj.dates ?? [];
    closes = obj.closes ?? [];
    adjCloses = obj.adjCloses ?? closes;
    highs = obj.highs ?? closes;
    lows = obj.lows ?? closes;
    opens = obj.opens ?? closes;
    volumes = obj.volumes ?? new Array(closes.length).fill(0);
  }

  if (!dates || dates.length === 0) {
    return { dates: [], closes: [], adjCloses: [], highs: [], lows: [], opens: [], volumes: [], dailyIndexMap: [] };
  }

  // "daily" is a passthrough: callers that branch on frequency pass it here
  // expecting unchanged bars (weekly bucketing here silently shrank the arrays).
  if (mode === "daily") {
    return { dates, closes, adjCloses, highs, lows, opens, volumes, dailyIndexMap: dates.map((_, i) => i) };
  }

  const wDates: string[] = [];
  const wCloses: number[] = [];
  const wAdjCloses: number[] = [];
  const wHighs: number[] = [];
  const wLows: number[] = [];
  const wOpens: number[] = [];
  const wVolumes: number[] = [];
  const wDailyIndexMap: number[] = [];
  // The one period rule (shared/periodBars.ts, the alert database's): Monday-to-Sunday weeks, so a real weekend
  // session (India, crypto) joins the week it ends; calendar months.
  const { start, end } = periodRanges(dates, mode === "monthly" ? "monthly" : "weekly");
  const cols = { opens, highs, lows, closes, volumes };
  for (let k = 0; k < start.length; k++) {
    const s = start[k], e = end[k];
    const v = periodValues(cols, s, e);
    wDates.push(dates[e]);
    wCloses.push(closes[e]);
    wAdjCloses.push(adjCloses[e]);
    wHighs.push(Number.isFinite(v.high) ? v.high : closes[e]);
    wLows.push(Number.isFinite(v.low) ? v.low : closes[e]);
    wOpens.push(opens[s]);
    wVolumes.push(v.volume ?? 0);
    wDailyIndexMap.push(e);
  }
  const freq = mode === "monthly" ? "monthly" : "weekly";
  if (finish !== null && wDates.length && formingCount(wDates[wDates.length - 1], freq, finish ?? finishRuleForDates(dates))) {
    for (const a of [wDates, wCloses, wAdjCloses, wHighs, wLows, wOpens, wVolumes, wDailyIndexMap] as unknown[][]) a.pop();
  }
  return {
    dates: wDates,
    closes: wCloses,
    adjCloses: wAdjCloses,
    highs: wHighs,
    lows: wLows,
    opens: wOpens,
    volumes: wVolumes,
    dailyIndexMap: wDailyIndexMap,
  };
}


/** Alias for weeklyDownsample (used by some optimizer pages). */
export const downsampleWeekly = weeklyDownsample;

/** 
 * Map a weekly bar index back to the corresponding daily bar index.
 * weeklyResult.dailyIndexMap[weeklyIdx] gives the daily end-of-week index.
 */
export function mapWeeklyIndexToDaily(
  weeklyResult: WeeklyResult,
  weeklyIdx: number
): number {
  return weeklyResult.dailyIndexMap[weeklyIdx] ?? weeklyIdx;
}

// ── weekly_on_daily helpers (recovered verbatim from weeklyDownsample-BzVm8wGH.js) ──

/**
 * weekly_on_daily aggregate (bundle export `d`/`T`): collapse a daily price series into
 * one value per week (the last bar of each week, by the one period rule), returning the weekly prices and,
 * for each weekly bar, the DAILY index of that week's last bar. Finished periods only, as weeklyDownsample
 * (`finish: null` keeps the one forming).
 */
export function weeklyDownsamplePrices(
  prices: number[],
  dates: string[],
  mode?: string,
  finish?: FinishRule | null,
): { prices: number[]; weekIndex: number[] } {
  const outPrices: number[] = [];
  const weekIndex: number[] = [];
  const freq = mode === "monthly" ? "monthly" : "weekly";
  const { end } = periodRanges(dates, freq, 0, prices.length);
  for (const e of end) { outPrices.push(prices[e]); weekIndex.push(e); }
  if (finish !== null && weekIndex.length && formingCount(dates[weekIndex[weekIndex.length - 1]], freq, finish ?? finishRuleForDates(dates))) {
    outPrices.pop();
    weekIndex.pop();
  }
  return { prices: outPrices, weekIndex };
}

/**
 * Expand weekly values back to a daily-length array (bundle export `e`/`g`): forward-fill,
 * so each daily bar carries the value of the most recent completed week.
 * `weekIndex` is the per-week daily end-index array from weeklyDownsamplePrices.
 */
export function expandWeeklyToDaily(
  values: number[],
  weekIndex: number[],
  dailyLength: number
): number[] {
  const out = new Array(dailyLength).fill(NaN);
  if (values.length === 0) return out;
  let e = -1;
  for (let i = 0; i < dailyLength; i++) {
    while (e + 1 < weekIndex.length && weekIndex[e + 1] <= i) e++;
    if (e >= 0 && Number.isFinite(values[e])) out[i] = values[e];
  }
  return out;
}

// Some pages call these as properties of the weeklyDownsample function
// (e.g. `(weeklyDownsample as any).aggregate`, `resampleWeekly.expandWeeklyToDaily`).
(weeklyDownsample as any).aggregate = weeklyDownsamplePrices;
(weeklyDownsample as any).expandWeeklyToDaily = expandWeeklyToDaily;
