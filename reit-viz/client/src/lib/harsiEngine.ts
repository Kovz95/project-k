// HARSI optimizer — per-name data load + "Screen this config" firing, moved
// verbatim out of pages/HarsiOptimizer.tsx (handleRunOptimizer's per-ticker
// block, the page's loaders and signal detectors) so the page and its nightly
// alert (server/alerts/adapters.ts) run the same code. The page records the
// exact-config firing right after the load (no sweep gating).
import { filterByDateRange, resampleWeekly } from "@/lib/optimizerInputSeries";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, type PriceVariant } from "@/lib/priceVariant";
import { getBasketOhlc as getBasketOhlcFn } from "@/lib/basketOhlc";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { weeklyDownsamplePrices } from "@/lib/weeklyDownsample";
import { buildFiringInfo, type FiringInfo } from "@/lib/screenFiring";
import { loadSignalSeries, inputMetricOf } from "@/lib/signalSeries";
import { isHourlyFrequency, loadHourlyOhlc } from "@/lib/hourlyBars";

const getBasketOhlc = getBasketOhlcFn as any;
const weeklyDownsampleD = weeklyDownsamplePrices as any;

export type HarsiScreenSpec = {
  kind: string;
  /** Grid-of-one for the worker (filled in by parseHarsiConfig). */
  grid?: any;
  label: string;
  candleLength: number; candleSmoothing: number | null; rsiLength: number; stochLength: number;
  smoothK: number; smoothD: number; ob: number; os: number; confirmation: number; lookback: number;
};

// ── Signal detection helpers (used for evaluate + screen) ──────────────────────

export function detectRsiThresholdSignals(
  rsi: (number | null)[],
  obThreshold: number,
  osThreshold: number,
  minIdx: number
): { index: number; direction: string }[] {
  const result: { index: number; direction: string }[] = [];
  for (let i = Math.max(1, minIdx); i < rsi.length; i++) {
    const cur = rsi[i];
    const prev = rsi[i - 1];
    if (cur === null || prev === null) continue;
    if (prev <= osThreshold && cur > osThreshold) result.push({ index: i, direction: "buy" });
    else if (prev >= obThreshold && cur < obThreshold) result.push({ index: i, direction: "sell" });
  }
  return result;
}

export function detectStochKDCross(
  stochK: (number | null)[],
  stochD: (number | null)[],
  obThreshold: number,
  osThreshold: number,
  minIdx: number
): { index: number; direction: string }[] {
  const result: { index: number; direction: string }[] = [];
  for (let i = Math.max(1, minIdx); i < stochK.length; i++) {
    const kCur = stochK[i];
    const kPrev = stochK[i - 1];
    const dCur = stochD[i];
    const dPrev = stochD[i - 1];
    if (kCur === null || kPrev === null || dCur === null || dPrev === null) continue;
    const crossUp = kPrev <= dPrev && kCur > dCur;
    const crossDown = kPrev >= dPrev && kCur < dCur;
    if (crossUp && kCur < osThreshold && dCur < osThreshold)
      result.push({ index: i, direction: "buy" });
    else if (crossDown && kCur > obThreshold && dCur > obThreshold)
      result.push({ index: i, direction: "sell" });
  }
  return result;
}

export function detectHaFlip(
  haClose: (number | null)[],
  haOpen: (number | null)[],
  confirmation: number,
  minIdx: number
): { index: number; direction: string }[] {
  const result: { index: number; direction: string }[] = [];
  let signTracker = 0;
  let consecutiveCount = 0;
  let lastDir: string | null = null;
  let flipStart = -1;
  for (let i = Math.max(0, minIdx); i < haClose.length; i++) {
    const hc = haClose[i];
    const ho = haOpen[i];
    if (hc === null || ho === null) {
      signTracker = 0;
      lastDir = null;
      consecutiveCount = 0;
      continue;
    }
    const diff = hc - ho;
    const dir = diff > 0 ? 1 : diff < 0 ? -1 : 0;
    if (dir === 0) {
      if (lastDir) consecutiveCount += 1;
      continue;
    }
    if (signTracker === 0) {
      signTracker = dir;
      continue;
    }
    if (dir !== signTracker) {
      lastDir = dir > 0 ? "buy" : "sell";
      flipStart = i;
      consecutiveCount = 0;
      signTracker = dir;
    } else if (lastDir) consecutiveCount += 1;
    if (lastDir && consecutiveCount >= confirmation) {
      const emitIdx = flipStart + confirmation;
      if (emitIdx < haClose.length) result.push({ index: emitIdx, direction: lastDir });
      lastDir = null;
      consecutiveCount = 0;
    }
  }
  return result;
}

export function detectComposite(
  rsi: (number | null)[],
  stochK: (number | null)[],
  stochD: (number | null)[],
  obThreshold: number,
  osThreshold: number,
  lookback: number,
  minIdx: number
): { index: number; direction: string }[] {
  const result: { index: number; direction: string }[] = [];
  const lb = Math.max(1, lookback);
  let lastEmit = "none";
  for (let i = Math.max(1, minIdx); i < rsi.length; i++) {
    const rsiVal = rsi[i];
    if (rsiVal === null) {
      lastEmit = "none";
      continue;
    }
    let hasBuyStoch = false;
    let hasSellStoch = false;
    for (let f = i; f > Math.max(0, i - lb); f--) {
      const k = stochK[f];
      const d = stochD[f];
      if (k !== null && d !== null) {
        if (k < d) hasBuyStoch = true;
        if (k > d) hasSellStoch = true;
      }
    }
    let sig = "none";
    if (rsiVal <= osThreshold && hasBuyStoch) sig = "buy";
    else if (rsiVal >= obThreshold && hasSellStoch) sig = "sell";
    if (sig !== "none" && sig !== lastEmit) result.push({ index: i, direction: sig });
    lastEmit = sig;
  }
  return result;
}

// ── Data loaders ───────────────────────────────────────────────────────────────

export interface HarsiData {
  closes: number[];
  highs: number[];
  lows: number[];
  volumes: number[] | null;
  priceDates: string[];
  globalIndices: number[];
  /** Metric runs (docs/metric-expansion-partial-plan.md P6): closes = highs = lows hold the
   *  METRIC (carried onto price dates, no lookahead, resampled like price) the HA-RSI is
   *  computed on; this is the traded price on the same bars — every outcome reads it.
   *  Absent = price run. */
  priceCloses?: number[];
}

/** One name's metric-run HARSI input on the run's bars (`freq`: daily / weekly / monthly, or
 *  weekly_on_daily / monthly_on_daily for the coarse-closes path) plus the traded price. */
export async function loadHarsiMetricData(
  ticker: string,
  metric: string,
  freq: string,
  dates: string[],
  dr: any,
): Promise<HarsiData | null> {
  const ss = await loadSignalSeries(ticker, { kind: "workbook", metric }, { dateRange: dr, minBars: 1 }).catch(() => null);
  if (!ss) return null;
  const dateMap = new Map<string, number>();
  for (let i = 0; i < dates.length; i++) dateMap.set(dates[i], i);
  const globalIdx = ss.dates.map((d) => dateMap.get(d) ?? -1);
  if (freq.endsWith("_on_daily")) {
    const wodMode = freq === "monthly_on_daily" ? "monthly" : undefined;
    const wC = weeklyDownsampleD(ss.signal, ss.dates, wodMode);
    const wP = weeklyDownsampleD(ss.price, ss.dates, wodMode);
    if (wC.prices.length < (wodMode ? 24 : 52)) return null;
    const wVol = new Array(wC.weekIndex.length);
    let lastIdx = -1;
    for (let i = 0; i < wC.weekIndex.length; i++) {
      const wi = wC.weekIndex[i];
      let sum = 0;
      for (let j = lastIdx + 1; j <= wi; j++) sum += ss.volumes[j] || 0;
      wVol[i] = sum;
      lastIdx = wi;
    }
    return {
      closes: wC.prices, highs: wC.prices, lows: wC.prices, volumes: wVol,
      priceDates: wC.weekIndex.map((d: number) => ss.dates[d] ?? ""),
      globalIndices: wC.weekIndex.map((d: number) => globalIdx[d] ?? -1),
      priceCloses: wP.prices,
    };
  }
  const bars = (v: number[]) => ({ dates: ss.dates, opens: v, highs: v, lows: v, closes: v, adjCloses: v, volumes: ss.volumes });
  const sig: any = (resampleWeekly as any)(bars(ss.signal), freq);
  const px: any = (resampleWeekly as any)(bars(ss.price), freq);
  const minLen = freq === "weekly" ? 52 : freq === "monthly" ? 24 : 252;
  if (sig.closes.length < minLen) return null;
  return {
    // HA candles from the metric's closes (a metric has no intrabar high / low).
    closes: sig.closes, highs: sig.closes, lows: sig.closes, volumes: sig.volumes,
    priceDates: sig.dates,
    globalIndices: sig.dailyIndexMap.map((f: number) => (f >= 0 ? (globalIdx[f] ?? -1) : -1)),
    priceCloses: px.closes,
  };
}

export async function loadHarsiTickerData(
  ticker: string,
  freqMode: string,
  dates: string[],
  dr: any,
  variant: PriceVariant | null,
): Promise<HarsiData | null> {
  try {
    const raw = withPriceVariant(await (fetchTickerOHLCV as any)(ticker), variant);
    const filtered: any = (filterByDateRange as any)(raw, dr ?? null);
    const adjCloses: number[] = filtered.adjCloses;
    const closes: number[] = filtered.closes;
    const rawHighs: number[] = filtered.highs;
    const rawLows: number[] = filtered.lows;
    const opens: number[] = filtered.opens;
    const volumes: number[] = filtered.volumes;
    const rawDates: string[] = filtered.dates;
    const adjFactors = closes.map((c, i) => {
      const adj = adjCloses[i];
      return c > 0 && Number.isFinite(c) && Number.isFinite(adj) ? adj / c : 1;
    });
    const adjHighs = rawHighs.map((h, i) => h * adjFactors[i]);
    const adjLows = rawLows.map((l, i) => l * adjFactors[i]);
    const adjOpens = opens.map((o, i) => o * adjFactors[i]);

    const dateMap = new Map<string, number>();
    for (let i = 0; i < dates.length; i++) dateMap.set(dates[i], i);
    const globalIdxFromRaw = rawDates.map((d) => dateMap.get(d) ?? -1);

    const resampled: any = (resampleWeekly as any)(
      {
        dates: rawDates,
        opens: adjOpens,
        highs: adjHighs,
        lows: adjLows,
        closes: adjCloses,
        adjCloses,
        volumes,
      },
      freqMode
    );
    const minLen = freqMode === "weekly" ? 52 : freqMode === "monthly" ? 24 : 252;
    if (resampled.closes.length < minLen) return null;
    const resampledGlobal = resampled.dailyIndexMap
      ? resampled.dailyIndexMap.map((f: number) =>
          f >= 0 ? (globalIdxFromRaw[f] ?? -1) : -1
        )
      : resampled.priceDates.map((d: string) => dateMap.get(d) ?? -1);
    return {
      closes: resampled.closes,
      highs: resampled.highs,
      lows: resampled.lows,
      volumes: resampled.volumes,
      priceDates: resampled.dates ?? resampled.priceDates,
      globalIndices: resampledGlobal,
    };
  } catch {
    return null;
  }
}

export async function loadHarsiPairData(
  tickerA: string,
  tickerB: string,
  dates: string[],
  dr: any
): Promise<HarsiData | null> {
  try {
    const ratio = await getYahooPairsRatio(tickerA, tickerB, dates);
    if (!ratio || ratio.indices.length < 252) return null;
    let prices = ratio.prices.slice();
    let priceDates = ratio.indices.map((i: number) => dates[i] || "");
    let globalIdx = ratio.indices.slice();
    if (dr) {
      const s = dr.start, e = dr.end;
      let lo = 0;
      while (lo < priceDates.length && priceDates[lo] < s) lo++;
      let hi = priceDates.length - 1;
      while (hi >= 0 && priceDates[hi] > e) hi--;
      if (lo > hi) return null;
      prices = prices.slice(lo, hi + 1);
      priceDates = priceDates.slice(lo, hi + 1);
      globalIdx = globalIdx.slice(lo, hi + 1);
    }
    return {
      closes: prices,
      highs: prices.slice(),
      lows: prices.slice(),
      volumes: [],
      priceDates,
      globalIndices: globalIdx,
    };
  } catch {
    return null;
  }
}

export interface HarsiRunSettings {
  runMode: string; frequency: string; resampleMode: string; dateRange: any; pairTickerA: string; pairTickerB: string; variant: PriceVariant | null;
  /** Input Series selection: `{ kind: "workbook", metric }` computes HA-RSI on the metric,
   *  outcomes on price (single / universe / basket names; pairs and combined baskets stay on
   *  price). Absent / price = the old path. */
  inputSelection?: { kind?: string; series?: string; metric?: string } | null;
}

/** The metric a run's HA-RSI uses (null = price): pairs / combined baskets stay on price. */
export function harsiRunMetric(s: Pick<HarsiRunSettings, "runMode" | "inputSelection">, combinedBasket: boolean): string | null {
  if (s.runMode === "pair" || s.runMode === "pairCombo" || combinedBasket) return null;
  return inputMetricOf(s.inputSelection);
}

/** Hourly path (lib/hourlyBars): one name's adjusted 60-minute bars, labelled "YYYY-MM-DD HH:MM". */
export async function loadHarsiHourlyData(ticker: string, dates: string[], dateRange: any): Promise<HarsiData | null> {
  const h = await loadHourlyOhlc(ticker, dateRange);
  if (!h || h.closes.length < 700) return null;
  const dmap = new Map(dates.map((d, i) => [d, i] as const));
  return { closes: h.closes, highs: h.highs, lows: h.lows, volumes: h.volumes, priceDates: h.labels, globalIndices: h.sessionDates.map((d) => dmap.get(d) ?? -1) };
}

/** One name's series exactly as the run's per-ticker block builds it (null = skipped). */
export async function loadHarsiItemData(
  ticker: { ticker: string; pairA?: string; pairB?: string },
  s: HarsiRunSettings,
  ctx: { dates: string[]; combinedBasket: any },
): Promise<HarsiData | null> {
  const { runMode, frequency, resampleMode, dateRange, pairTickerA, pairTickerB, variant } = s;
  const { dates, combinedBasket } = ctx;
  const metric = harsiRunMetric(s, !!(combinedBasket && runMode === "basket"));
  if (isHourlyFrequency(frequency)) {
    // Single names on price only (the page offers H nowhere else).
    if (metric || runMode === "pair" || runMode === "pairCombo" || (combinedBasket && runMode === "basket")) return null;
    return loadHarsiHourlyData(ticker.ticker, dates, dateRange);
  }
  if (metric) {
    const freq = (frequency as string).endsWith("_on_daily") ? (frequency as string) : resampleMode;
    return loadHarsiMetricData(ticker.ticker, metric, freq, dates, dateRange);
  }
  let data: any;
  if ((frequency as string).endsWith("_on_daily") && runMode !== "pair" && runMode !== "pairCombo") {
    const daily = await loadHarsiTickerData(ticker.ticker, "daily", dates, dateRange, variant);
    if (!daily) return null;
    const wodMode = (frequency as string) === "monthly_on_daily" ? "monthly" : undefined;
    const wC = weeklyDownsampleD(daily.closes, daily.priceDates, wodMode);
    const wH = weeklyDownsampleD(daily.highs, daily.priceDates, wodMode);
    const wL = weeklyDownsampleD(daily.lows, daily.priceDates, wodMode);
    if (wC.prices.length < (wodMode ? 24 : 52)) return null;
    const wVol = (() => {
      if (!daily.volumes) return [];
      const vol = daily.volumes;
      const result = new Array(wC.weekIndex.length);
      let lastIdx = -1;
      for (let i = 0; i < wC.weekIndex.length; i++) {
        const wi = wC.weekIndex[i];
        let sum = 0;
        for (let j = lastIdx + 1; j <= wi; j++) sum += vol[j] || 0;
        result[i] = sum;
        lastIdx = wi;
      }
      return result;
    })();
    data = {
      closes: wC.prices,
      highs: wH.prices,
      lows: wL.prices,
      volumes: wVol,
      priceDates: wC.weekIndex.map((d: number) => daily.priceDates[d] ?? ""),
      globalIndices: wC.weekIndex.map((d: number) => daily.globalIndices[d] ?? -1),
    };
  } else if (combinedBasket && runMode === "basket") {
    const bar = await getBasketOhlc(combinedBasket, dateRange);
    if (!bar || bar.closes.length < 252) return null;
    const dateMap = new Map<string, number>();
    for (let i = 0; i < dates.length; i++) dateMap.set(dates[i], i);
    data = {
      closes: bar.closes,
      highs: bar.highs,
      lows: bar.lows,
      volumes: bar.volumes,
      priceDates: bar.priceDates,
      globalIndices: bar.priceDates.map((d: string) => dateMap.get(d) ?? -1),
    };
  } else {
    const isPair = runMode === "pair" || runMode === "pairCombo";
    if (isPair) {
      const legA = runMode === "pairCombo" ? ticker.pairA : pairTickerA;
      const legB = runMode === "pairCombo" ? ticker.pairB : pairTickerB;
      data = await loadHarsiPairData(legA as string, legB as string, dates, dateRange);
    } else {
      data = await loadHarsiTickerData(ticker.ticker, resampleMode, dates, dateRange, variant);
    }
  }
  return data ?? null;
}

/** One harsiCompute + detect pass on the same series the worker gets. */
export async function harsiScreenFiring(
  screen: HarsiScreenSpec,
  data: { closes: number[]; highs: number[]; lows: number[]; priceDates: string[] },
  p: { candleSmoothing: number | null; rsiSmoothed: any; stochFit: any },
): Promise<FiringInfo | null> {
  const { candleSmoothing, rsiSmoothed, stochFit } = p;
  const harsiModule: any = await import("@/lib/harsi" as any);
  const computeHarsi = harsiModule.harsiCompute ?? harsiModule.c ?? harsiModule.default;
  const ind = computeHarsi(data.closes, data.highs, data.lows, {
    candleLength: screen.candleLength, candleSmoothing: screen.candleSmoothing ?? candleSmoothing,
    rsiLength: screen.rsiLength, rsiSmoothed, stochLength: screen.stochLength,
    smoothK: screen.smoothK, smoothD: screen.smoothD, stochFit,
  });
  const warmup = Math.max(screen.candleLength, screen.rsiLength, screen.stochLength) + 30;
  const sigs =
    screen.kind === "rsi_threshold" ? detectRsiThresholdSignals(ind.rsi, screen.ob, screen.os, warmup)
    : screen.kind === "stoch_kd_cross" ? detectStochKDCross(ind.stochK, ind.stochD, screen.ob, screen.os, warmup)
    : screen.kind === "ha_flip" ? detectHaFlip(ind.haClose, ind.haOpen, screen.confirmation, warmup)
    : detectComposite(ind.rsi, ind.stochK, ind.stochD, screen.ob, screen.os, screen.lookback, warmup);
  return buildFiringInfo(sigs, data.priceDates);
}
