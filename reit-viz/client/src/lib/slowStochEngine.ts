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
import { loadSignalSeries, inputMetricOf, closeOnlyBars } from "@/lib/signalSeries";
import { isHourlyFrequency, loadHourlyOhlc } from "@/lib/hourlyBars";

export interface SeriesData {
  closes: number[];
  highs: number[];
  lows: number[];
  volumes: number[];
  priceDates: string[];
  globalIndices: number[];
  /** Metric runs (docs/metric-expansion-partial-plan.md P5): closes = highs = lows hold the
   *  METRIC (carried onto price dates, no lookahead, resampled like price); this is the traded
   *  price on the same bars, which every forward return / P&L reads. Absent = price run. */
  priceCloses?: number[];
}

/** One name's metric-run series on the run's bars (daily / weekly / monthly / W·M on daily):
 *  the close-only stochastic input (H = L = C = metric) plus the traded price. */
export async function fetchMetricSeries(
  ticker: string,
  metric: string,
  frequency: string,
  globalDates: string[],
  dateRange: any,
): Promise<SeriesData | null> {
  const ss = await loadSignalSeries(ticker, { kind: "workbook", metric }, { dateRange, minBars: 1 }).catch(() => null);
  if (!ss) return null;
  const dateMap = new Map<string, number>();
  for (let i = 0; i < globalDates.length; i++) dateMap.set(globalDates[i], i);
  const globalIdx = ss.dates.map((d) => dateMap.get(d) ?? -1);
  if (frequency.endsWith("_on_daily")) {
    // Coarse closes on the coarse bars, as the price W/D path (weeklyDownsamplePrices = last bar of each week / month).
    const wodMode = frequency === "monthly_on_daily" ? "monthly" : undefined;
    const wk = weeklyDownsamplePrices(ss.signal as any, ss.dates as any, wodMode) as any;
    const wkP = weeklyDownsamplePrices(ss.price as any, ss.dates as any, wodMode) as any;
    if (wk.prices.length < (wodMode ? 24 : 52)) return null;
    const weekIdx: number[] = wk.weekIndex;
    const vols: number[] = new Array(weekIdx.length);
    let prev = -1;
    for (let i = 0; i < weekIdx.length; i++) {
      let sum = 0;
      for (let j = prev + 1; j <= weekIdx[i]; j++) sum += ss.volumes[j] || 0;
      vols[i] = sum; prev = weekIdx[i];
    }
    return {
      closes: wk.prices, highs: wk.prices, lows: wk.prices, volumes: vols,
      priceDates: weekIdx.map((i) => ss.dates[i] ?? ""),
      globalIndices: weekIdx.map((i) => globalIdx[i] ?? -1),
      priceCloses: wkP.prices,
    };
  }
  const sig: any = (resampleWeekly as any)({ dates: ss.dates, opens: ss.signal, highs: ss.signal, lows: ss.signal, closes: ss.signal, adjCloses: ss.signal, volumes: ss.volumes }, frequency);
  const px: any = (resampleWeekly as any)({ dates: ss.dates, opens: ss.price, highs: ss.price, lows: ss.price, closes: ss.price, adjCloses: ss.price, volumes: ss.volumes }, frequency);
  const minLength = frequency === "weekly" ? 52 : frequency === "monthly" ? 24 : 252;
  if (sig.closes.length < minLength) return null;
  return {
    // Close-only: a metric has no intrabar high / low.
    closes: sig.closes, highs: sig.closes, lows: sig.closes, volumes: sig.volumes,
    priceDates: sig.dates,
    globalIndices: sig.dailyIndexMap.map((idx: number) => (idx >= 0 ? globalIdx[idx] ?? -1 : -1)),
    priceCloses: px.closes,
  };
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
  /** Input Series selection: a `{ kind: "workbook", metric }` runs the close-only stochastic on
   *  the metric, outcomes on price (single / universe / basket names; pairs and combined baskets
   *  stay on price). Absent / price = the old path. */
  inputSelection?: { kind?: string; series?: string; metric?: string } | null;
  /** Stochastic (close-only) on PRICE: highs / lows replaced by the closes. Default off. */
  closeOnly?: boolean;
}

/** The metric a run's signal uses (null = price): pairs / combined baskets stay on price. */
export function slowStochRunMetric(s: Pick<SlowStochRunSettings, "mode" | "inputSelection">, combinedBasket: boolean): string | null {
  if (s.mode === "pair" || s.mode === "pairCombo" || combinedBasket) return null;
  return inputMetricOf(s.inputSelection);
}

/** Hourly path (lib/hourlyBars): one name's adjusted 60-minute bars, labelled "YYYY-MM-DD HH:MM". */
export async function loadSlowStochHourly(ticker: string, dateRange: any, globalDates: string[]): Promise<SeriesData | null> {
  const h = await loadHourlyOhlc(ticker, dateRange);
  if (!h || h.closes.length < 700) return null;
  const dmap = new Map(globalDates.map((d, i) => [d, i] as const));
  return { closes: h.closes, highs: h.highs, lows: h.lows, volumes: h.volumes, priceDates: h.labels, globalIndices: h.sessionDates.map((d) => dmap.get(d) ?? -1) };
}

/** One name's series exactly as handleRun's runItem builds it (null = skipped). */
export async function loadSlowStochSeries(
  item: { ticker: string; name?: string; pairA?: string; pairB?: string },
  s: SlowStochRunSettings,
  ctx: { globalDates: string[]; basketObj: any },
): Promise<SeriesData | null> {
  const { mode, frequency, freqKey, dateRange } = s;
  const metric = slowStochRunMetric(s, !!(ctx.basketObj && mode === "basket"));
  // Hourly path (lib/hourlyBars): a single name's adjusted 60-minute bars in place of daily bars.
  if (isHourlyFrequency(frequency)) {
    if (mode === "pair" || mode === "pairCombo" || (ctx.basketObj && mode === "basket") || metric) return null;
    const series = await loadSlowStochHourly(item.ticker, dateRange, ctx.globalDates);
    return series && s.closeOnly ? closeOnlyBars(series) : series;
  }
  if (metric) return fetchMetricSeries(item.ticker, metric, frequency.endsWith("_on_daily") ? frequency : freqKey, ctx.globalDates, dateRange);
  const series = await loadPriceSeries(item, s, ctx);
  return series && s.closeOnly ? closeOnlyBars(series) : series;
}

async function loadPriceSeries(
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
