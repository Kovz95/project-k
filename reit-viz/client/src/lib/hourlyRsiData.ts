// Hourly pilot (docs/frequency-coverage-plan.md "Hourly"): one name's 60-minute closes,
// dividend / split ADJUSTED with each session's daily adjustment factor (adjClose ÷ close of the
// same day), plus the map a daily series needs to be projected onto the hourly bars.
// Intraday history is a few years and the cache holds 60 names, so callers keep runs small.
import { fetchIntradayBars, type IntradayBar } from "@/lib/fetchIntradayBars";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";

/** Names an hourly run may hold (the intraday cache keeps 60 for 15 minutes). */
export const HOURLY_MAX_NAMES = 60;

const nyDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
/** New York date of an epoch-second bar time: the hourly labels' date, and a bar's day where the server sent none. */
export const sessionDateOf = (epochSec: number): string => nyDate.format(new Date(epochSec * 1000));
/** A bar's session day: the server's (the day of the daily bar it belongs to), else its New York date. */
export const barDayOf = (b: IntradayBar): string => b.day ?? sessionDateOf(b.time);

export interface HourlyAdjusted {
  /** Epoch-second bar times and their session days (barDayOf). */
  times: number[];
  dates: string[];
  /** Adjusted hourly closes. */
  closes: number[];
  /** Daily adjusted closes over the name's whole daily history … */
  dailyCloses: number[];
  dailyDates: string[];
  /** … and, per daily bar, the hourly index from which that day's close is known (its last hourly
   *  bar; 0 for days before the hourly history starts). Non-decreasing — the weekIndex shape
   *  lib/weeklyDownsample expandWeeklyToDaily takes. */
  dayIndex: number[];
}

/** Pure: adjust intraday bars with a daily series and build the day → hourly map. */
export function adjustHourly(bars: IntradayBar[], daily: { dates: string[]; closes: number[]; adjCloses: number[] }): HourlyAdjusted | null {
  const ok = bars.filter((b) => b && Number.isFinite(b.close) && b.close > 0).sort((a, b) => a.time - b.time);
  if (!ok.length || !daily.dates.length) return null;
  const factorOf = new Map<string, number>();
  for (let i = 0; i < daily.dates.length; i++) {
    const c = daily.closes[i], a = daily.adjCloses[i];
    if (c > 0 && a > 0) factorOf.set(daily.dates[i].slice(0, 10), a / c);
  }
  const times: number[] = [], dates: string[] = [], closes: number[] = [];
  let lastFactor = NaN;
  for (const b of ok) {
    const d = barDayOf(b);
    const f = factorOf.get(d) ?? lastFactor;
    if (!Number.isFinite(f)) continue; // before the daily history starts
    lastFactor = f;
    times.push(b.time); dates.push(d); closes.push(b.close * f);
  }
  if (!closes.length) return null;
  const lastIdxOf = new Map<string, number>();
  dates.forEach((d, i) => lastIdxOf.set(d, i));
  const dailyDates = daily.dates.map((d) => d.slice(0, 10));
  const first = dates[0];
  const dayIndex: number[] = [];
  const keepDaily: number[] = [];
  let prev = 0;
  for (let i = 0; i < dailyDates.length; i++) {
    const d = dailyDates[i];
    const at = d < first ? 0 : lastIdxOf.get(d);
    if (at === undefined) continue; // a session with a daily bar but no hourly bars: skip it
    if (dates.length && d > dates[dates.length - 1]) break;
    prev = Math.max(prev, at);
    dayIndex.push(prev);
    keepDaily.push(i);
  }
  return {
    times, dates, closes,
    dailyCloses: keepDaily.map((i) => daily.adjCloses[i]),
    dailyDates: keepDaily.map((i) => dailyDates[i]),
    dayIndex,
  };
}

export async function loadHourlyAdjusted(ticker: string): Promise<HourlyAdjusted | null> {
  const [bars, daily] = await Promise.all([
    fetchIntradayBars(ticker, "60m", 3650).catch(() => [] as IntradayBar[]),
    fetchTickerOHLCV(ticker).catch(() => null),
  ]);
  if (!bars.length || !daily) return null;
  return adjustHourly(bars, { dates: daily.dates, closes: daily.closes, adjCloses: daily.adjCloses });
}
