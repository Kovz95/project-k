// Shared hourly data path for the oscillator optimizers (Slow Stoch, Oscillators, HARSI, ROC):
// one name's 60-minute OHLC, dividend / split ADJUSTED with each session's daily factor
// (adjClose ÷ close of the same day), labelled "YYYY-MM-DD HH:MM" in New York time so every bar
// has its own key. Optimizers hand these bars to their sweeps in place of daily bars and count
// forward horizons with HOURLY_BARS_PER_DAY (1W = 35 bars). The RSI Regime pilot's
// lib/hourlyRsiData.ts is the closes-only twin with a daily → hourly projection map.
import { fetchIntradayBars, type IntradayBar } from "@/lib/fetchIntradayBars";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { HOURLY_MAX_NAMES, barDayOf, sessionDateOf } from "@/lib/hourlyRsiData";

export { HOURLY_MAX_NAMES };
/** Hourly bars per US session (6.5 h → 7 bars, the last one a half bar). */
export const HOURLY_BARS_PER_DAY = 7;
/** Why "Plot on Charts" is off on hourly runs: Charts research views open on DAILY bars, so the
 *  config's N-hour indicator would draw as N-day and the hourly signal times have no bar. */
export const HOURLY_PLOT_HINT = "Plot is off on hourly runs — Charts research views open on daily bars, so an N-hour indicator would draw as N-day. Run daily / weekly / monthly to plot.";
/** Optimizer frequency value of the hourly path. */
export const isHourlyFrequency = (f: string | null | undefined): boolean => f === "hourly";

const nyTime = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false });
/** "YYYY-MM-DD HH:MM" (New York) of an epoch-second bar time. */
export const hourlyLabelOf = (epochSec: number): string => `${sessionDateOf(epochSec)} ${nyTime.format(new Date(epochSec * 1000))}`;

export interface HourlyOhlc {
  /** Unique bar labels "YYYY-MM-DD HH:MM" (New York: the bar's moment) and their session days (barDayOf). */
  labels: string[];
  sessionDates: string[];
  opens: number[];
  highs: number[];
  lows: number[];
  closes: number[];
  volumes: number[];
}

/** Pure: adjust intraday OHLC with a daily series' factors; `range` cuts on session dates. */
export function adjustHourlyOhlc(
  bars: IntradayBar[],
  daily: { dates: string[]; closes: number[]; adjCloses: number[] },
  range?: { start?: string | null; end?: string | null } | null,
): HourlyOhlc | null {
  const ok = bars.filter((b) => b && Number.isFinite(b.close) && b.close > 0).sort((a, b) => a.time - b.time);
  if (!ok.length || !daily.dates.length) return null;
  const factorOf = new Map<string, number>();
  for (let i = 0; i < daily.dates.length; i++) {
    const c = daily.closes[i], a = daily.adjCloses[i];
    if (c > 0 && a > 0) factorOf.set(daily.dates[i].slice(0, 10), a / c);
  }
  const out: HourlyOhlc = { labels: [], sessionDates: [], opens: [], highs: [], lows: [], closes: [], volumes: [] };
  let lastFactor = NaN;
  for (const b of ok) {
    const d = barDayOf(b);
    if (range?.start && d < range.start) continue;
    if (range?.end && d > range.end) continue;
    const f = factorOf.get(d) ?? lastFactor;
    if (!Number.isFinite(f)) continue;
    lastFactor = f;
    const fin = (v: number) => (Number.isFinite(v) && v > 0 ? v * f : b.close * f);
    out.labels.push(hourlyLabelOf(b.time)); out.sessionDates.push(d);
    out.opens.push(fin(b.open)); out.highs.push(fin(b.high)); out.lows.push(fin(b.low)); out.closes.push(b.close * f);
    out.volumes.push(Number.isFinite(b.volume) ? b.volume : 0);
  }
  return out.closes.length ? out : null;
}

/** ISO bounds of a page date range (Date objects or strings; open ends = null). */
export function rangeBounds(dateRange: any): { start: string | null; end: string | null } {
  const iso = (v: unknown): string | null => {
    if (!v) return null;
    if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
    const s = String(v);
    return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
  };
  return { start: iso(dateRange?.start ?? dateRange?.startDate ?? dateRange?.from), end: iso(dateRange?.end ?? dateRange?.endDate ?? dateRange?.to) };
}

export async function loadHourlyOhlc(ticker: string, dateRange?: any): Promise<HourlyOhlc | null> {
  const [bars, daily] = await Promise.all([
    fetchIntradayBars(ticker, "60m", 3650).catch(() => [] as IntradayBar[]),
    fetchTickerOHLCV(ticker).catch(() => null),
  ]);
  if (!bars.length || !daily) return null;
  return adjustHourlyOhlc(bars, { dates: daily.dates, closes: daily.closes, adjCloses: daily.adjCloses }, dateRange ? rangeBounds(dateRange) : null);
}
