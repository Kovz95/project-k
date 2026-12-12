// Basis / judge series for Pair Rank at a compute frequency — shared by the
// page (pages/PairRank.tsx) and the nightly alert (lib/pairRankAlert.ts).
//
//   daily / weekly → the metric series (weekly collapses to week-ends INSIDE
//                    the kernel, so both read the same daily points)
//   hourly         → 60-minute price bars from GET /api/intraday/:ticker
//                    (Yahoo ≤ ~2y, FMP-backed store deeper), keyed
//                    `YYYY-MM-DDTHH:MM` UTC via intradayTimeKey so the kernel's
//                    string-date machinery (sort, weekKey, month-ends) works
//                    unchanged. Price only: multiples / fundamentals have no
//                    intraday prints. Judge series that ARE daily (estimates,
//                    ratings, drift) are carried forward onto the hourly axis by
//                    extraPanelsFor → alignDailyToIntraday (strictly-before rule).
import { formatHourlyBar, type TimeView } from "@/lib/timeFormat";
import { getMetricSeries, type TimeValue } from "@/lib/dataService";
import { fetchIntradayBars } from "@/lib/fetchIntradayBars";
import { intradayTimeKey, type BasisMode, type Frequency } from "@/lib/pairRank";

/** Ask the server for everything it holds (Yahoo caps ~729d; the permanent store may go further). */
export const HOURLY_DAYS = 3650;
export const HOURLY_BASIS_NOTE = "Hourly runs score 60-minute price bars — the basis is price (close); multiples and fundamentals have no intraday prints.";

export const hourlyBasisOk = (basis: string): boolean => basis === "close";

export async function loadPairSeries(leg: string, basis: string, mode: BasisMode, freq: Frequency): Promise<TimeValue[]> {
  if (freq === "hourly") {
    if (!hourlyBasisOk(basis)) throw new Error(HOURLY_BASIS_NOTE);
    const bars = await fetchIntradayBars(leg, "60m", HOURLY_DAYS);
    const out: TimeValue[] = [];
    for (const b of bars) if (Number.isFinite(b.close) && b.close > 0) out.push({ time: intradayTimeKey(b.time), value: b.close });
    out.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    // Defensive: a provider merge can repeat a slot — keep the last print of each.
    return out.filter((p, i) => i === out.length - 1 || p.time !== out[i + 1].time);
  }
  const pts = await getMetricSeries(leg, basis);
  return pts.filter((p) => Number.isFinite(p.value) && (mode === "spread" || p.value > 0));
}

/** Collapse an intraday series to one point per session (its last bar), keyed
 *  YYYY-MM-DD — for chart surfaces that only take business-day strings. Daily
 *  input is returned as-is. */
export function sessionCloses(series: TimeValue[]): TimeValue[] {
  if (!series.length || series[0].time.length <= 10) return series;
  const out: TimeValue[] = [];
  for (const p of series) {
    const d = p.time.slice(0, 10);
    if (out.length && out[out.length - 1].time === d) out[out.length - 1] = { time: d, value: p.value };
    else out.push({ time: d, value: p.value });
  }
  return out;
}

/** Human form of a panel's last key: an hourly key is a UTC time, shown in the chosen zone. */
export const fmtAxisKey = (k: string, tv: TimeView): string => (k.length > 10 ? formatHourlyBar(Date.parse(`${k}:00Z`) / 1000, tv) : k);
