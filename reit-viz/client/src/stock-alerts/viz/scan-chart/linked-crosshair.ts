// The scan view's linked crosshair (scan-view-full-charts-plan.md, choice E1): hovering a bar on one timeframe's chart
// marks the bar covering the same time on the others. A day on the daily chart marks its week on the weekly chart;
// a week on the weekly chart marks its last day on the daily one. Hourly bars belong to their UTC day.

import type { ScanChartTf } from "../scan-charts";

const RANK: Record<ScanChartTf, number> = { "1h": 0, "1d": 1, "1wk": 2, "1mo": 3 };

/** A chart time (a day, or an hourly bar's epoch seconds) as its UTC day. */
const dayOf = (t: string | number): string => (typeof t === "number" ? new Date(t * 1000).toISOString().slice(0, 10) : t.slice(0, 10));

/** The period a day falls in on a timeframe: the day; the week (its Monday); the month. */
export function periodKey(day: string, tf: ScanChartTf): string {
  if (tf === "1mo") return day.slice(0, 7);
  if (tf !== "1wk") return day;
  const ms = Date.parse(`${day}T00:00:00Z`);
  const monday = ms - ((new Date(ms).getUTCDay() + 6) % 7) * 86_400_000;
  return new Date(monday).toISOString().slice(0, 10);
}

/**
 * The bar on another chart to mark for a time hovered on this one: the bar in the same period of the coarser of the
 * two timeframes, the last such bar when the other chart is the finer one. Null when the other chart has none.
 */
export function linkedCrosshairTime(time: string | number, fromTf: ScanChartTf, toTf: ScanChartTf, toTimes: (string | number | null)[]): string | number | null {
  const coarser = RANK[fromTf] >= RANK[toTf] ? fromTf : toTf;
  const key = periodKey(dayOf(time), coarser);
  for (let i = toTimes.length - 1; i >= 0; i--) {
    const t = toTimes[i];
    if (t === null) continue;
    const k = periodKey(dayOf(t), coarser);
    if (k === key) return t;
    if (k < key) return null; // bars are in time order: nothing later can match
  }
  return null;
}
