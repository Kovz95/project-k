/**
 * Data transforms: z-score and percentile over full history or rolling window.
 *
 * These operate on the entire series so every point is expressed
 * relative to its historical distribution (expanding or fixed-window).
 */

import type { DataPoint } from "./indicators";

/**
 * Convert a series to expanding-window z-scores.
 * Each point = (value - mean_of_all_prior) / std_of_all_prior.
 * Requires at least 2 points to produce a z-score; earlier points are dropped.
 */
export function toZScore(data: DataPoint[]): DataPoint[] {
  if (data.length < 2) return [];
  const result: DataPoint[] = [];

  // Expanding-window z-score: at each point, use all data from start to current
  let sum = 0;
  let sumSq = 0;

  for (let i = 0; i < data.length; i++) {
    sum += data[i].value;
    sumSq += data[i].value * data[i].value;
    const n = i + 1;
    if (n < 2) continue; // need at least 2 points for std

    const mean = sum / n;
    const variance = sumSq / n - mean * mean;
    const std = Math.sqrt(Math.max(0, variance));

    if (std === 0) {
      result.push({ time: data[i].time, value: 0 });
    } else {
      result.push({ time: data[i].time, value: (data[i].value - mean) / std });
    }
  }

  return result;
}

/**
 * Convert a series to rolling (fixed-window) z-scores.
 * Each point = (value - mean_of_window) / std_of_window.
 * Uses exactly `window` trailing data points (including current).
 * Points before the window is full are computed with an expanding window.
 */
export function toRollingZScore(data: DataPoint[], window: number): DataPoint[] {
  if (data.length < 2) return [];
  const result: DataPoint[] = [];
  const values = data.map(d => d.value);

  for (let i = 1; i < data.length; i++) {
    // Determine the window: use all available if fewer than `window` points
    const start = Math.max(0, i - window + 1);
    const slice = values.slice(start, i + 1);
    const n = slice.length;

    let sum = 0;
    let sumSq = 0;
    for (let j = 0; j < n; j++) {
      sum += slice[j];
      sumSq += slice[j] * slice[j];
    }
    const mean = sum / n;
    const variance = sumSq / n - mean * mean;
    const std = Math.sqrt(Math.max(0, variance));

    if (std === 0) {
      result.push({ time: data[i].time, value: 0 });
    } else {
      result.push({ time: data[i].time, value: (data[i].value - mean) / std });
    }
  }

  return result;
}

/**
 * Convert a series to expanding percentile ranks (0–100).
 * Each point's percentile = % of all prior values (inclusive) that are ≤ current value.
 */
export function toPercentile(data: DataPoint[]): DataPoint[] {
  if (data.length < 1) return [];
  const result: DataPoint[] = [];

  // Keep a sorted copy of historical values seen so far
  const history: number[] = [];

  for (let i = 0; i < data.length; i++) {
    // Insert current value in sorted position
    const val = data[i].value;
    insertSorted(history, val);

    // Count how many values are ≤ current value
    const n = history.length;
    if (n < 2) {
      result.push({ time: data[i].time, value: 50 }); // only 1 point = 50th percentile
      continue;
    }

    // Find rightmost index where history[idx] <= val
    let countLessEqual = upperBound(history, val);
    const pct = ((countLessEqual - 1) / (n - 1)) * 100;
    result.push({ time: data[i].time, value: Math.round(pct * 100) / 100 });
  }

  return result;
}

/**
 * Convert a series to rolling (fixed-window) percentile ranks (0–100).
 * Uses exactly `window` trailing data points (including current).
 */
export function toRollingPercentile(data: DataPoint[], window: number): DataPoint[] {
  if (data.length < 1) return [];
  const result: DataPoint[] = [];
  const values = data.map(d => d.value);

  // Percentile rank only needs a COUNT of window values ≤ the current one: one
  // pass, no allocation. (slice + copy + sort per bar was ~1.3 s per series at
  // a 5Y window, and the transform runs for every series in the pane.)
  for (let i = 0; i < data.length; i++) {
    const start = Math.max(0, i - window + 1);
    const n = i + 1 - start;
    if (n < 2) {
      result.push({ time: data[i].time, value: 50 });
      continue;
    }
    const val = values[i];
    let countLE = 0;
    for (let j = start; j <= i; j++) if (values[j] <= val) countLE++;
    const pct = ((countLE - 1) / (n - 1)) * 100;
    result.push({ time: data[i].time, value: Math.round(pct * 100) / 100 });
  }

  return result;
}

/** Insert val into sorted array (ascending) */
function insertSorted(arr: number[], val: number) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < val) lo = mid + 1;
    else hi = mid;
  }
  arr.splice(lo, 0, val);
}

/** Return count of elements <= val in sorted array */
function upperBound(arr: number[], val: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= val) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Sign-preserving ("symmetric") log: f(v) = sign(v) · log10(1 + |v|).
 * Compresses large magnitudes while keeping 0 at 0 and preserving sign, so it
 * works for series that cross zero (e.g. reward:risk, z-score) where a plain
 * logarithmic axis can't — it tames spikes without dropping negative values.
 */
export function toSymlog(data: DataPoint[]): DataPoint[] {
  return data.map((d) => ({
    time: d.time,
    value: Math.sign(d.value) * Math.log10(1 + Math.abs(d.value)),
  }));
}

export type DataTransform = "raw" | "zscore" | "percentile" | "symlog";

/** Bars per trading day of a series, from its typical spacing: ~7 on hourly (epoch-second or
 *  timestamped points), 1 daily, 1/5 weekly, 1/21 monthly, 1/63 quarterly. Used to turn a
 *  window labelled in trading days ("63d", "1Y" = 252) into this series' own bars. */
export function barsPerTradingDay(data: readonly { time: unknown }[]): number {
  const n = data.length;
  if (n < 4) return 1;
  const toMs = (t: unknown): number => (typeof t === "number" ? (t < 1e11 ? t * 1000 : t) : Date.parse(String(t).length <= 10 ? String(t) + "T00:00:00Z" : String(t)));
  const gaps: number[] = [];
  for (let k = Math.max(1, n - 80); k < n; k++) {
    const a = toMs(data[k - 1].time), b = toMs(data[k].time);
    if (Number.isFinite(a) && Number.isFinite(b) && b > a) gaps.push((b - a) / 86400000);
  }
  if (gaps.length < 3) return 1;
  gaps.sort((x, y) => x - y);
  const med = gaps[gaps.length >> 1]; // calendar days between bars
  if (med < 0.5) return 7; // hourly: ~7 regular-session bars a day
  if (med < 4) return 1;
  if (med < 15) return 1 / 5;
  if (med < 45) return 1 / 21;
  return 1 / 63;
}

/** A trading-day window in this series' bars (≥ 2; 0 stays 0 = expanding). */
export function windowInBars(dailyWindow: number, data: readonly { time: unknown }[]): number {
  if (!dailyWindow) return 0;
  const k = barsPerTradingDay(data);
  return k === 1 ? dailyWindow : Math.max(2, Math.round(dailyWindow * k));
}

/** Window = 0 or undefined means expanding (original behavior). */
export function applyTransform(
  data: DataPoint[],
  transform: DataTransform,
  window?: number
): DataPoint[] {
  const useRolling = window && window > 0;
  switch (transform) {
    case "zscore":
      return useRolling ? toRollingZScore(data, window) : toZScore(data);
    case "percentile":
      return useRolling ? toRollingPercentile(data, window) : toPercentile(data);
    case "symlog":
      return toSymlog(data);
    case "raw":
    default:
      return data;
  }
}
