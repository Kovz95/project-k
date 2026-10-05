// Client-side "current value" freshness — the same rule the server batch
// endpoints use (@shared/derivedMetrics maxStaleLag / isFreshAt), applied to
// a {time, value}[] series read on the client. A series whose last print
// trails the evaluation date by more than the metric's window (63 trading
// days; 378 for event series) has NO current value: callers show "—" and
// leave the name out of rankings/percentiles instead of passing a years-old
// number off as today's (e.g. ADC P/FCF (LTM) stopped in 2011).
// Only "current"/"as-of" reads use this — charts keep the full history.
import { isFreshAt } from "@shared/derivedMetrics";

type Pt = { time: string; value: number | null | undefined };

/** Largest index i with dates[i] <= time (date part only), or -1. `dates`
 *  is the ascending global trading-date axis (getDates()). */
export function dateIndexAtOrBefore(dates: readonly string[], time: string): number {
  const t = time.slice(0, 10);
  let lo = 0, hi = dates.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** True when a value stamped `time` is still current at `asOf` (default:
 *  the last global date). Fails open when the axis is unavailable. */
export function isFreshTime(metric: string, time: string, dates: readonly string[], asOf?: string): boolean {
  if (!dates.length) return true;
  const target = asOf ? dateIndexAtOrBefore(dates, asOf) : dates.length - 1;
  const idx = dateIndexAtOrBefore(dates, time);
  if (target < 0 || idx < 0) return true;
  return isFreshAt(metric, idx, target);
}

/** Last finite value at or before `asOf` (default: latest), or null when
 *  there is none or it is stale for `metric`. */
export function freshLast(series: readonly Pt[], metric: string, dates: readonly string[], asOf?: string): number | null {
  for (let i = series.length - 1; i >= 0; i--) {
    const p = series[i];
    if (asOf && p.time.slice(0, 10) > asOf.slice(0, 10)) continue;
    const v = p.value;
    if (v == null || !Number.isFinite(v)) continue;
    return isFreshTime(metric, p.time, dates, asOf) ? v : null;
  }
  return null;
}
