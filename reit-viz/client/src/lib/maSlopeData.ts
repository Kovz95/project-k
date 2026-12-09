// Per-frequency price series for the MA slope inflection analysis.
//
// Frequencies and their conventions (mirrors mtfData.ts):
//  - daily:  adjusted closes, workbook-first with Yahoo fallback (any symbol).
//  - weekly: Friday-ending bars derived from adjusted daily; a trailing
//            PARTIAL week is dropped — an inflection may only exist on a
//            completed weekly bar (no lookahead). dailyDates = week-end date.
//  - monthly: calendar-month bars derived from adjusted daily; a trailing
//            PARTIAL month is dropped by the same no-lookahead rule.
//            dailyDates = month-end trading date.
//  - hourly: server intraday store (raw closes — fine for ≤1M horizons, small
//            ex-div bias on longer ones). Symbols with < MIN_HOURLY_BARS bars
//            return null so pages can show a "no usable hourly data" badge.
//
// dailyDates gives every bar a daily calendar date so events can be handed to
// the Charts page as day markers regardless of frequency.

import { fetchIntradayBars, type IntradayBar } from "@/lib/fetchIntradayBars";
import { splitPairSymbol as splitPairShared } from "@/lib/pairSymbol";
import { fetchDailyAnySymbol, fetchDailyMetric, ratioOhlc, isMonthComplete, type DailySeriesInput } from "@/lib/mtfData";
import { isPriceMetric } from "@shared/metricChange";
import { alignMetricOnPrice, metricMaxStaleDays, metricWindowGate, type MetricPt } from "@/lib/metricOnPrice";
import { weeklyDownsample } from "@/lib/weeklyDownsample";
import { dateOfTimestamp } from "@/lib/chartFrequency";
import type { SlopeFreq } from "@/lib/maSlope";

export interface SlopeSeriesData {
  freq: SlopeFreq;
  /** Bar keys: hourly = stringified epoch-seconds; daily/weekly = "YYYY-MM-DD". */
  keys: string[];
  closes: number[];
  highs: number[];
  lows: number[];
  /** Daily calendar date per bar (hourly = the bar's UTC date; weekly = the
   *  week's last daily date) — used for chartBridge markers + display. */
  dailyDates: string[];
  /** Metric runs only (docs/metric-expansion-plan.md §3.12): the metric carried onto each bar's
   *  date (no lookahead). Slope flips are detected on it; forward returns stay on `closes`
   *  (price). Absent = price. */
  signal?: number[];
  /** The metric `signal` holds. */
  signalMetric?: string;
}

const MIN_HOURLY_BARS = 250;
const MAX_HOURLY_DAYS = 3650;

/** Approximate bars per year, for event-frequency stats. */
export const BARS_PER_YEAR: Record<SlopeFreq, number> = {
  hourly: 252 * 6.5,
  daily: 252,
  weekly: 52,
  monthly: 12,
};

/** Forward horizons in BARS per frequency, with display labels. */
export const SLOPE_HORIZONS: Record<SlopeFreq, Array<{ bars: number; label: string }>> = {
  daily: [
    { bars: 5, label: "1W" }, { bars: 10, label: "2W" }, { bars: 21, label: "1M" },
    { bars: 42, label: "2M" }, { bars: 63, label: "3M" }, { bars: 126, label: "6M" },
  ],
  weekly: [
    { bars: 1, label: "1W" }, { bars: 2, label: "2W" }, { bars: 4, label: "1M" },
    { bars: 8, label: "2M" }, { bars: 13, label: "3M" }, { bars: 26, label: "6M" },
  ],
  monthly: [
    { bars: 1, label: "1M" }, { bars: 2, label: "2M" }, { bars: 3, label: "3M" },
    { bars: 6, label: "6M" }, { bars: 12, label: "1Y" },
  ],
  // 6.5 trading hours per day.
  hourly: [
    { bars: 7, label: "1D" }, { bars: 14, label: "2D" }, { bars: 33, label: "1W" },
    { bars: 65, label: "2W" }, { bars: 130, label: "1M" },
  ],
};

export function defaultPrimaryHorizon(freq: SlopeFreq): number {
  const hs = SLOPE_HORIZONS[freq];
  // 1M equivalent: daily 21, weekly 4, hourly 130.
  const oneM = hs.find((h) => h.label === "1M");
  return (oneM ?? hs[hs.length - 1]).bars;
}

export function horizonLabel(freq: SlopeFreq, bars: number): string {
  return SLOPE_HORIZONS[freq].find((h) => h.bars === bars)?.label ?? `${bars}b`;
}

/** "A/B" symbols are pair ratios; anything else is a single ticker (any Yahoo
 *  symbol — the daily loader falls back past the workbook). */
export function isPairSymbol(symbol: string): boolean {
  return symbol.includes("/");
}

/** {a,b}-shaped wrapper over the shared splitter (lib/pairSymbol) so both
 *  agree on basket legs ("BASKET:x y/Z") and rejection rules. */
export function splitPairSymbol(symbol: string): { a: string; b: string } | null {
  const legs = splitPairShared(symbol.trim());
  if (!legs) return null;
  const up = (s: string) => (s.toUpperCase().startsWith("BASKET:") ? s : s.toUpperCase());
  const a = up(legs[0]), b = up(legs[1]);
  return a !== b ? { a, b } : null;
}

/** Aligned A/B ratio daily arrays (adjusted closes; H/L are the o/c/h-ratio
 *  envelope — the true intrabar ratio extremes are unknowable). */
async function loadPairDaily(a: string, b: string): Promise<DailySeriesInput | null> {
  const [dA, dB] = await Promise.all([fetchDailyAnySymbol(a), fetchDailyAnySymbol(b)]);
  if (!dA?.dates.length || !dB?.dates.length) return null;
  const adjA = dA.adjCloses.length === dA.dates.length ? dA.adjCloses : dA.closes;
  const adjB = dB.adjCloses.length === dB.dates.length ? dB.adjCloses : dB.closes;
  const idxB = new Map(dB.dates.map((d, i) => [d, i]));
  const out: DailySeriesInput = { dates: [], opens: [], highs: [], lows: [], closes: [], adjCloses: [], volumes: [] };
  for (let i = 0; i < dA.dates.length; i++) {
    const j = idxB.get(dA.dates[i]);
    if (j === undefined) continue;
    const r = ratioOhlc(dA.opens[i], dA.highs[i], dA.lows[i], adjA[i], dB.opens[j], dB.highs[j], dB.lows[j], adjB[j]);
    if (!r) continue;
    out.dates.push(dA.dates[i]);
    out.opens.push(r.o);
    out.highs.push(r.h);
    out.lows.push(r.l);
    out.closes.push(r.c);
    out.adjCloses.push(r.c);
    out.volumes!.push(0);
  }
  return out.dates.length >= 60 ? out : null;
}

async function loadHourlyBars(symbol: string): Promise<IntradayBar[]> {
  const pair = isPairSymbol(symbol) ? splitPairSymbol(symbol) : null;
  if (!pair) return fetchIntradayBars(symbol, "60m", MAX_HOURLY_DAYS).catch(() => [] as IntradayBar[]);
  const [hA, hB] = await Promise.all([
    fetchIntradayBars(pair.a, "60m", MAX_HOURLY_DAYS).catch(() => [] as IntradayBar[]),
    fetchIntradayBars(pair.b, "60m", MAX_HOURLY_DAYS).catch(() => [] as IntradayBar[]),
  ]);
  const barB = new Map(hB.map((bar) => [bar.time, bar]));
  const out: IntradayBar[] = [];
  for (const bar of hA) {
    const o = barB.get(bar.time);
    if (!o) continue;
    const r = ratioOhlc(bar.open, bar.high, bar.low, bar.close, o.open, o.high, o.low, o.close);
    if (!r) continue;
    out.push({ time: bar.time, open: r.o, high: r.h, low: r.l, close: r.c, volume: 0 });
  }
  return out;
}

/** As-of replay: a daily input cut after `asOf` (YYYY-MM-DD); empty = untouched. */
export function cutDailyInputAsOf(d: DailySeriesInput, asOf?: string): DailySeriesInput {
  if (!asOf) return d;
  let n = d.dates.length;
  while (n > 0 && d.dates[n - 1] > asOf) n--;
  if (n === d.dates.length) return d;
  const cut = <T,>(a: T[] | undefined): T[] | undefined => (a ? a.slice(0, n) : a);
  return { ...d, dates: d.dates.slice(0, n), opens: d.opens.slice(0, n), highs: d.highs.slice(0, n), lows: d.lows.slice(0, n), closes: d.closes.slice(0, n), adjCloses: d.adjCloses.slice(0, n), volumes: cut(d.volumes) };
}

/** The slope series for `symbol` at `freq`; `asOf` (YYYY-MM-DD) replays the
 *  load as of that day — daily input / hourly bars cut after it before the
 *  weekly-monthly assembly (the trailing-partial rule then applies at the
 *  as-of) and before the hourly minimum, so every bar is on or before it. */
export async function loadSlopeSeries(symbol: string, freq: SlopeFreq, asOf?: string): Promise<SlopeSeriesData | null> {
  const pair = isPairSymbol(symbol) ? splitPairSymbol(symbol) : null;
  if (isPairSymbol(symbol) && !pair) return null;

  if (freq === "hourly") {
    const bars0 = await loadHourlyBars(symbol);
    const bars = asOf ? bars0.filter((b) => dateOfTimestamp(b.time) <= asOf) : bars0;
    if (bars.length < MIN_HOURLY_BARS) return null;
    return {
      freq,
      keys: bars.map((b) => String(b.time)),
      closes: bars.map((b) => b.close),
      highs: bars.map((b) => b.high),
      lows: bars.map((b) => b.low),
      dailyDates: bars.map((b) => dateOfTimestamp(b.time)),
    };
  }

  const daily0 = pair ? await loadPairDaily(pair.a, pair.b) : await fetchDailyAnySymbol(symbol);
  const daily = daily0 ? cutDailyInputAsOf(daily0, asOf) : daily0;
  if (!daily || !daily.dates.length) return null;
  const adj = daily.adjCloses.length === daily.dates.length ? daily.adjCloses : daily.closes;

  if (freq === "daily") {
    return { freq, keys: daily.dates, closes: adj, highs: daily.highs, lows: daily.lows, dailyDates: daily.dates };
  }

  const w = weeklyDownsample({
    dates: daily.dates,
    closes: adj,
    adjCloses: adj,
    highs: daily.highs,
    lows: daily.lows,
    opens: daily.opens,
    volumes: daily.volumes ?? [],
  }, freq === "monthly" ? "monthly" : undefined);
  // Drop a trailing partial bucket — weeklyDownsample flushes it, so an
  // incomplete final bar means "this period, still forming" (same rule as
  // mtfData). Weekly: last bar must be a Friday. Monthly: no weekday of the
  // same month may remain after the last bar.
  let end = w.dates.length;
  const lastEnd = w.dates[end - 1];
  if (lastEnd) {
    if (freq === "monthly") {
      if (!isMonthComplete(lastEnd)) end--;
    } else if (new Date(lastEnd + "T00:00:00Z").getUTCDay() !== 5) {
      end--;
    }
  }
  if (end < 2) return null;
  return {
    freq,
    keys: w.dates.slice(0, end),
    closes: w.closes.slice(0, end),
    highs: w.highs.slice(0, end),
    lows: w.lows.slice(0, end),
    dailyDates: w.dates.slice(0, end),
  };
}

// ── Slope turns on a metric, returns on price (docs/metric-expansion-plan.md §3.12) ──

/** Fewest bars a metric run needs once the metric is aligned (the shortest MA + slope warmup). */
export const MIN_METRIC_BARS = 60;

/** Why a metric run can't take this symbol / frequency before anything loads, or null. */
export function slopeMetricRefusal(symbol: string, freq: SlopeFreq, metric: string | null | undefined): string | null {
  if (isPriceMetric(metric)) return null;
  if (freq === "hourly") return "hourly bars are price only";
  if (isPairSymbol(symbol)) return "pair ratios stay on price";
  return null;
}

export type SlopeLoad = { ok: true; data: SlopeSeriesData } | { ok: false; reason: string };

/** The slope series with the signal on `metric` (absent / "close" = loadSlopeSeries, price).
 *  Daily price closes (adjusted) as loadSlopeSeries reads them, the metric carried onto those
 *  dates as of its own dates and trimmed to where it starts; weekly / monthly bars take the
 *  metric as of each bar's last daily date. Refuses: hourly, pairs, no metric for the name, a
 *  stopped metric, a series too sparse for the bar size (density gate: quarterly always; monthly
 *  except on monthly bars), or too few bars. `asOf` cuts both series first. */
export async function loadSlopeSeriesFor(symbol: string, freq: SlopeFreq, asOf?: string, metric?: string | null): Promise<SlopeLoad> {
  if (isPriceMetric(metric)) {
    const data = await loadSlopeSeries(symbol, freq, asOf);
    return data ? { ok: true, data } : { ok: false, reason: freq === "hourly" ? "no usable hourly data (need 250+ bars)" : "no price data" };
  }
  const m = String(metric);
  const refused = slopeMetricRefusal(symbol, freq, m);
  if (refused) return { ok: false, reason: refused };
  const [daily0, md] = await Promise.all([fetchDailyAnySymbol(symbol), fetchDailyMetric(symbol, m).catch(() => null)]);
  const daily = daily0 ? cutDailyInputAsOf(daily0, asOf) : daily0;
  if (!daily || !daily.dates.length) return { ok: false, reason: "no price data" };
  const adj = daily.adjCloses.length === daily.dates.length ? daily.adjCloses : daily.closes;
  const prices: MetricPt[] = daily.dates.map((time, i) => ({ time, value: adj[i] }));
  const pts: MetricPt[] = md ? md.dates.map((time, i) => ({ time, value: md.closes[i] })) : [];
  const aligned = alignMetricOnPrice(prices, pts, metricMaxStaleDays(m));
  if (!aligned) return { ok: false, reason: pts.length ? `${m} has stopped updating` : `no ${m}` };
  const gate = metricWindowGate(freq === "monthly" ? "monthly-view" : "seasonal", pts, aligned.prices);
  if (gate?.verdict === "block") return { ok: false, reason: gate.reason };
  const off = daily.dates.length - aligned.prices.length;
  const dates = daily.dates.slice(off);
  const closes = adj.slice(off);
  const sig = aligned.signal;

  if (freq === "daily") {
    if (dates.length < MIN_METRIC_BARS) return { ok: false, reason: `under ${MIN_METRIC_BARS} bars of ${m}` };
    return { ok: true, data: { freq, keys: dates, closes, highs: daily.highs.slice(off), lows: daily.lows.slice(off), dailyDates: dates, signal: sig, signalMetric: m } };
  }
  const w = weeklyDownsample({
    dates, closes, adjCloses: closes,
    highs: daily.highs.slice(off), lows: daily.lows.slice(off), opens: daily.opens.slice(off),
    volumes: (daily.volumes ?? []).slice(off),
  }, freq === "monthly" ? "monthly" : undefined);
  // Same trailing-partial rule as loadSlopeSeries (no lookahead).
  let end = w.dates.length;
  const lastEnd = w.dates[end - 1];
  if (lastEnd) {
    if (freq === "monthly") { if (!isMonthComplete(lastEnd)) end--; }
    else if (new Date(lastEnd + "T00:00:00Z").getUTCDay() !== 5) end--;
  }
  const minBars = freq === "monthly" ? 24 : MIN_METRIC_BARS;
  if (end < minBars) return { ok: false, reason: `under ${minBars} ${freq} bars of ${m}` };
  // The metric as of each bar's last daily close (dailyIndexMap), never a later day.
  const wSig = w.dailyIndexMap.slice(0, end).map((di) => sig[di]);
  return {
    ok: true,
    data: {
      freq,
      keys: w.dates.slice(0, end),
      closes: w.closes.slice(0, end),
      highs: w.highs.slice(0, end),
      lows: w.lows.slice(0, end),
      dailyDates: w.dates.slice(0, end),
      signal: wSig,
      signalMetric: m,
    },
  };
}
