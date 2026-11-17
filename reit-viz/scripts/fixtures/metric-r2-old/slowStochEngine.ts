// Slow Stoch optimizer — per-name series prep + "Screen this config" firing,
// moved verbatim out of pages/SlowStochOptimizer.tsx (handleRun's runItem and
// the page's data fetchers) so the page and its nightly alert
// (server/alerts/adapters.ts) run the same code.
import { filterByDateRange, resampleWeekly } from "@/lib/optimizerInputSeries";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, type PriceVariant } from "@/lib/priceVariant";
import { getBasketOhlc } from "@/lib/basketOhlc";
import { weeklyDownsamplePrices } from "@/lib/weeklyDownsample";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { computeSlowStoch, kdCrossSignals, kThresholdSignals, kdCrossInZoneSignals, type SignalKind, type StochParams } from "@/lib/slowStochSweep";
import { buildFiringInfo, type FiringInfo } from "@/lib/screenFiring";

export interface SeriesData {
  closes: number[];
  highs: number[];
  lows: number[];
  volumes: number[];
  priceDates: string[];
  globalIndices: number[];
}

export async function fetchTickerSeries(
  ticker: string,
  frequency: string,
  globalDates: string[],
  dateRange: any,
  variant: PriceVariant | null = null
): Promise<SeriesData | null> {
  try {
    const raw = withPriceVariant(await (fetchTickerOHLCV as any)(ticker), variant);
    const filtered = filterByDateRange(raw, dateRange ?? null);
    const n = filtered.adjCloses.length;
    const adjFactor = filtered.closes.map((c: number, i: number) => {
      const adj = filtered.adjCloses[i];
      return c > 0 && Number.isFinite(c) && Number.isFinite(adj) ? adj / c : 1;
    });
    const highs = filtered.highs.map((h: number, i: number) => h * adjFactor[i]);
    const lows = filtered.lows.map((l: number, i: number) => l * adjFactor[i]);
    const opens = filtered.opens.map((o: number, i: number) => o * adjFactor[i]);
    const dateMap = new Map<string, number>();
    for (let i = 0; i < globalDates.length; i++) dateMap.set(globalDates[i], i);
    const globalIndices = filtered.dates.map((d: string) => dateMap.get(d) ?? -1);

    const resampled: any = (resampleWeekly as any)({
      dates: filtered.dates, opens, highs, lows,
      closes: filtered.adjCloses, adjCloses: filtered.adjCloses, volumes: filtered.volumes
    }, frequency);
    const minLength = frequency === "weekly" ? 52 : frequency === "monthly" ? 24 : 252;
    if (resampled.closes.length < minLength) return null;
    const resampledGlobalIndices = resampled.dailyIndexMap.map((idx: number) => idx >= 0 ? globalIndices[idx] ?? -1 : -1);
    void n;
    return {
      closes: resampled.closes,
      highs: resampled.highs,
      lows: resampled.lows,
      volumes: resampled.volumes,
      priceDates: resampled.dates,
      globalIndices: resampledGlobalIndices,
    };
  } catch {
    return null;
  }
}

export async function fetchPairSeries(
  tickerA: string,
  tickerB: string,
  globalDates: string[],
  dateRange: any
): Promise<SeriesData | null> {
  try {
    const ratio = await getYahooPairsRatio(tickerA, tickerB, globalDates);
    if (!ratio || ratio.indices.length < 252) return null;
    let prices = ratio.prices.slice();
    let dates = ratio.indices.map((i: number) => globalDates[i] || "");
    let indices = ratio.indices.slice();
    if (dateRange) {
      const { start, end } = dateRange;
      let lo = 0;
      while (lo < dates.length && dates[lo] < start) lo++;
      let hi = dates.length - 1;
      while (hi >= 0 && dates[hi] > end) hi--;
      if (lo > hi) return null;
      prices = prices.slice(lo, hi + 1);
      dates = dates.slice(lo, hi + 1);
      indices = indices.slice(lo, hi + 1);
    }
    return {
      closes: prices,
      highs: prices.slice(),
      lows: prices.slice(),
      volumes: [],
      priceDates: dates,
      globalIndices: indices,
    };
  } catch {
    return null;
  }
}

export interface SlowStochRunSettings {
  mode: string; frequency: string; freqKey: string; dateRange: any; pairTickerA: string; pairTickerB: string; variant: PriceVariant | null;
}

/** One name's series exactly as handleRun's runItem builds it (null = skipped). */
export async function loadSlowStochSeries(
  item: { ticker: string; name?: string; pairA?: string; pairB?: string },
  s: SlowStochRunSettings,
  ctx: { globalDates: string[]; basketObj: any },
): Promise<SeriesData | null> {
  const { mode, frequency, freqKey, dateRange, pairTickerA, pairTickerB, variant } = s;
  const { globalDates, basketObj } = ctx;
  let series: SeriesData | null = null;
  if (basketObj && mode === "basket") {
    const ohlc = await getBasketOhlc(basketObj, dateRange);
    if (!ohlc || ohlc.closes.length < 252) return null;
    const dmap = new Map<string, number>();
    for (let i = 0; i < globalDates.length; i++) dmap.set(globalDates[i], i);
    series = {
      closes: ohlc.closes, highs: ohlc.highs, lows: ohlc.lows, volumes: ohlc.volumes,
      priceDates: ohlc.priceDates,
      globalIndices: ohlc.priceDates.map((d: string) => dmap.get(d) ?? -1),
    };
  } else if (frequency.endsWith("_on_daily") && mode !== "pair" && mode !== "pairCombo") {
    const daily = await fetchTickerSeries(item.ticker, "daily", globalDates, dateRange, variant);
    if (!daily) return null;
    // weeklyDownsamplePrices, NOT weeklyDownsample: (values, dates) ->
    // { prices, weekIndex }. The OHLCV downsampler returned a different
    // shape here and the ?? fallbacks silently produced garbage series.
    const wodMode = frequency === "monthly_on_daily" ? "monthly" : undefined;
    const wkCloses = weeklyDownsamplePrices(daily.closes as any, daily.priceDates as any, wodMode) as any;
    const wkHighs = weeklyDownsamplePrices(daily.highs as any, daily.priceDates as any, wodMode) as any;
    const wkLows = weeklyDownsamplePrices(daily.lows as any, daily.priceDates as any, wodMode) as any;
    if ((wkCloses.prices ?? wkCloses)?.length < (wodMode ? 24 : 52)) return null;
    const weekIdx = wkCloses.weekIndex ?? [];
    const volsWeekly = (() => {
      if (!daily.volumes) return [];
      const out: number[] = new Array(weekIdx.length);
      let prev = -1;
      for (let i = 0; i < weekIdx.length; i++) {
        const wi = weekIdx[i];
        let sum = 0;
        for (let j = prev + 1; j <= wi; j++) sum += daily.volumes[j] || 0;
        out[i] = sum; prev = wi;
      }
      return out;
    })();
    series = {
      closes: wkCloses.prices ?? wkCloses,
      highs: wkHighs.prices ?? wkHighs,
      lows: wkLows.prices ?? wkLows,
      volumes: volsWeekly,
      priceDates: weekIdx.map((i: number) => daily.priceDates[i] ?? ""),
      globalIndices: weekIdx.map((i: number) => daily.globalIndices[i] ?? -1),
    };
  } else if (mode === "pair") {
    series = await fetchPairSeries(pairTickerA, pairTickerB, globalDates, dateRange);
  } else if (mode === "pairCombo") {
    series = await fetchPairSeries(item.pairA ?? "", item.pairB ?? "", globalDates, dateRange);
  } else {
    series = await fetchTickerSeries(item.ticker, freqKey, globalDates, dateRange, variant);
  }
  return series;
}

/** Single-config detection on the same series the kernel used → last-fired bar + dated entries. */
export function slowStochFiring(s: SeriesData, screen: { kind: SignalKind; params: StochParams }): FiringInfo {
  const p = screen.params;
  const { slowK, slowD } = computeSlowStoch(s.closes, s.highs, s.lows, p.kLength, p.smoothK, p.smoothD);
  const warmup = p.kLength + p.smoothK + p.smoothD + 20;
  const sigs = screen.kind === "kd_cross"
    ? kdCrossSignals(slowK, slowD, warmup)
    : screen.kind === "k_threshold"
    ? kThresholdSignals(slowK, p.obThreshold, p.osThreshold, warmup)
    : kdCrossInZoneSignals(slowK, slowD, p.obThreshold, p.osThreshold, warmup);
  return buildFiringInfo(sigs, s.priceDates);
}
