// Client-side "current value" freshness — the same rule the server batch
// endpoints use (@shared/derivedMetrics maxStaleLag / isFreshAt), applied to
// a {time, value}[] series read on the client. A series whose last print
// trails the evaluation date by more than the metric's window (63 trading
// days; 378 for event series) has NO current value: callers show "—" and
// leave the name out of rankings/percentiles instead of passing a years-old
// number off as today's (e.g. ADC P/FCF (LTM) stopped in 2011).
// Only "current"/"as-of" reads use this — charts keep the full history.
import { useEffect, useState } from "react";
import { getDates } from "@/lib/dataService";

type Pt = { time: string; value: number | null | undefined };

// dateIndexAtOrBefore and isFreshTime live in shared/rvVerdict.ts (the server judges freshness the same way).
import { dateIndexAtOrBefore, isFreshTime } from "@shared/rvVerdict";
export { dateIndexAtOrBefore, isFreshTime };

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

/** Global date axis for freshness checks inside components (getDates is
 *  cached; [] until it loads — the checks above fail open on an empty axis). */
export function useFreshnessAxis(): string[] {
  const [dates, setDates] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    getDates().then((d) => { if (alive) setDates(d); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  return dates;
}

/** For a single-series/pair header: the date of the series' last point when
 *  that point is STALE (callers show "—" + "data ends <date>" instead of a
 *  "Now" value), or null when it's current / unknown. `metric` picks the
 *  window (guidance gets the long one); pass "" for a generic series. */
export function staleSince(series: readonly Pt[] | null | undefined, metric: string, dates: readonly string[]): string | null {
  if (!series?.length) return null;
  for (let i = series.length - 1; i >= 0; i--) {
    const p = series[i];
    if (p.value == null || !Number.isFinite(p.value)) continue;
    return isFreshTime(metric, p.time, dates) ? null : p.time.slice(0, 10);
  }
  return null;
}
