// Signal on a metric, outcome on price (docs/metric-expansion-plan.md §1.4 / §3.11 / §3.12).
// The Scanner and MA Slope compute their signal on a metric (P/FFO, a yield, short interest …)
// while forward returns, hit rates, edge and t stay on PRICE. This carries the metric onto the
// price dates as of its own dates (shared/metricChange carryForwardOntoDates: a value printed on
// day d is first usable on the first price date ≥ d, never earlier), trims the price history to
// where the metric starts, and refuses a metric that has stopped updating.
//
// No React / page imports: the Scanner replay worker and the nightly alert adapters load it.
import { carryForwardOntoDates } from "@shared/metricChange";
import { maxStaleLag } from "@shared/derivedMetrics";
import { densityGate, type GateKind, type GateResult } from "@shared/metricDensity";

export type MetricPt = { time: string; value: number };

/** A metric whose last value is older than this (calendar days before the last price date) is
 *  treated as stopped: carrying it forward would pass a stale print off as today's reading.
 *  Long enough for quarterly fundamentals reported ~6 weeks after quarter end. */
export const METRIC_MAX_STALE_DAYS = 200;
/** The same for one metric: a daily series (a multiple, a yield) has the shared freshness window of
 *  63 trading days; only prints get the longer one. */
export const metricMaxStaleDays = (metric: string): number => Math.min(METRIC_MAX_STALE_DAYS, Math.ceil((maxStaleLag(metric) * 7) / 5));

export interface MetricOnPrice {
  /** Price points from the first date the metric is known (same order as the input). */
  prices: MetricPt[];
  /** The metric carried onto each of those price dates (no nulls). */
  signal: number[];
}

const day = (t: string) => t.slice(0, 10);

/** Finite metric points on or before `lastDate`, dates cut to YYYY-MM-DD. */
export function metricPointsUpTo(metric: ReadonlyArray<MetricPt>, lastDate?: string): MetricPt[] {
  const out: MetricPt[] = [];
  for (const p of metric) {
    if (!p || typeof p.time !== "string" || !Number.isFinite(p.value)) continue;
    const t = day(p.time);
    if (lastDate && t > lastDate) continue;
    out.push({ time: t, value: p.value });
  }
  return out;
}

/**
 * The metric carried forward onto the price dates (no lookahead), with the price series trimmed
 * to start where the metric does. null when the metric never overlaps the prices or its last
 * value (on or before the last price date) is more than `maxStaleDays` old.
 */
export function alignMetricOnPrice(prices: ReadonlyArray<MetricPt>, metric: ReadonlyArray<MetricPt>, maxStaleDays = METRIC_MAX_STALE_DAYS): MetricOnPrice | null {
  if (!prices.length) return null;
  const dates = prices.map((p) => day(p.time));
  const lastPx = dates[dates.length - 1];
  const pts = metricPointsUpTo(metric, lastPx);
  if (!pts.length) return null;
  let lastM = "";
  for (const p of pts) if (p.time > lastM) lastM = p.time;
  if ((Date.parse(lastPx + "T00:00:00Z") - Date.parse(lastM + "T00:00:00Z")) / 86_400_000 > maxStaleDays) return null;
  const carried = carryForwardOntoDates(pts, dates);
  const first = carried.findIndex((v) => v != null);
  if (first < 0) return null;
  return { prices: prices.slice(first), signal: carried.slice(first) as number[] };
}

/** Density gate of the metric over the window the prices cover (from the first to the last price date). */
export function metricWindowGate(kind: GateKind, metric: ReadonlyArray<MetricPt>, prices: ReadonlyArray<MetricPt>): GateResult | null {
  if (!prices.length) return null;
  const first = day(prices[0].time), last = day(prices[prices.length - 1].time);
  const pts = metricPointsUpTo(metric, last).filter((p) => p.time >= first);
  return densityGate(kind, pts);
}
