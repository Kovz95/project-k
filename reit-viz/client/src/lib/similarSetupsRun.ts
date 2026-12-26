// Similar Setups' run (pages/SimilarSetups.tsx): its types, the series it loads for a selection (a name, a typed
// pair, a basket, a group's composite, a pair of names), SPY as its benchmark, the setup search on one series
// (computeSetupResult), the page's defaults, the consensus across feature presets and the per-ticker table's rows.
// Moved out of the page as they stood, so the page and the connector's run (server/alerts/pageRuns.ts) run the
// same code. The page keeps its state, its tables and its charts.
import { computeFeatures } from "@/lib/engine/charts";
import { fetchOhlcSeries } from "@/lib/fetchOhlcSeries";
import { fetchCloseSeries } from "@/lib/fetchCloseSeries";
import { getBasketOhlc } from "@/lib/basketOhlc";
import type { Basket } from "@/lib/baskets";
import { compositeBuilder } from "@/lib/chainLinkComposite";
import { fetchTradingDates } from "@/lib/fetchTradingDates";
import { getYahooPairsRatio as yahooPairsRatio } from "@/lib/yahooPairsRatio";
import { onDataCleared } from "@/lib/dataCaches";
import { computeMetricFeature, loadMetricCols, metricFeatureKeys, metricsOfFeatures, type MetricCols } from "@/lib/similarMetricFeatures";
import {
  featurePresets,
  featureMeta,
  featureKeys,
  computeTimeDim,
  timeFeatureMeta,
  dispatchAlgo,
} from "@/lib/similarSetupsAlgorithms";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PriceSeries {
  times: string[];
  closes: number[];
  highs: number[];
  lows: number[];
  opens: number[];
  volumes: number[];
  label: string;
  hasVolume: boolean;
  hasOHLC: boolean;
  benchCloses?: number[];
  /** Composite only: members that had prices, of those asked for. */
  coverage?: { used: number; total: number };
}

// Names in flight at once while a composite loads.
const COMPOSITE_LANES = 8;

export interface MatchedBar {
  date: string;
  distance: number;
  weight: number;
  zVec: number[];
  fwd1M: number;
  fwd3M: number;
  fwd6M: number;
  fwd1Y: number;
}

export interface WeightedStats {
  median: number;
  mean: number;
  p25: number;
  p75: number;
  hitRateLong: number;
  hitRateShort: number;
  baseLong: number;
  baseShort: number;
  n: number;
  baseN: number;
}

export interface SetupResult {
  enabledList: string[];
  todayZ: number[];
  matches: MatchedBar[];
  total: number;
  algoInfo: string;
  h1M: WeightedStats | null;
  h3M: WeightedStats | null;
  h6M: WeightedStats | null;
  h1Y: WeightedStats | null;
}

export interface PerTickerRow {
  ticker: string;
  nMatches: number;
  total: number;
  med1M: number;
  med3M: number;
  med6M: number;
  med1Y: number;
  hLong3M: number;
  baseLong3M: number;
  hShort3M: number;
  baseShort3M: number;
  note?: string;
}

export interface ConsensusPresetRow {
  preset: string;
  n: number;
  med1M: number;
  med3M: number;
  med6M: number;
  med1Y: number;
  hLong3M: number;
  baseLong3M: number;
  hShort3M: number;
  baseShort3M: number;
  valid: boolean;
}

export interface ConsensusResult {
  rows: ConsensusPresetRow[];
  valid: ConsensusPresetRow[];
  cons?: {
    med1M: number;
    med3M: number;
    med6M: number;
    med1Y: number;
    sd1M: number;
    sd3M: number;
    sd6M: number;
    sd1Y: number;
  };
  agreement: number;
  direction: "long" | "short" | "mixed";
  long3M?: number;
  short3M?: number;
  snr: number;
  verdict: string;
}

// Time-dimension feature keys come from the lib's separate timeFeatureMeta
// (bundle export `T`/`ae` = TIME_FEATURE_META): dowSin/dowCos/moySin/moyCos.
export const timeFeatureKeys: string[] = Object.keys(
  timeFeatureMeta as Record<string, unknown>
);

// ---------------------------------------------------------------------------
// Math helpers
// ---------------------------------------------------------------------------

export function normalizeWithStats(values: number[]): {
  z: number[];
  mean: number;
  sd: number;
} {
  const finite = values.filter(Number.isFinite);
  if (finite.length < 30) {
    return { z: values.map(() => NaN), mean: NaN, sd: NaN };
  }
  const mean = finite.reduce((a, b) => a + b, 0) / finite.length;
  const sd = Math.sqrt(
    finite.reduce((a, b) => a + (b - mean) ** 2, 0) / finite.length
  );
  return sd > 0
    ? { z: values.map((v) => (Number.isFinite(v) ? (v - mean) / sd : NaN)), mean, sd }
    : { z: values.map(() => NaN), mean, sd };
}

export function computeWeightedStats(
  values: number[],
  baseValues: number[],
  weights?: number[]
): WeightedStats | null {
  const weighted: { v: number; w: number }[] = [];
  for (let k = 0; k < values.length; k++) {
    if (!Number.isFinite(values[k])) continue;
    const w = weights ? (weights[k] ?? 0) : 1;
    if (w > 0) weighted.push({ v: values[k], w });
  }
  if (weighted.length === 0) return null;
  weighted.sort((a, b) => a.v - b.v);
  const totalW = weighted.reduce((s, x) => s + x.w, 0);
  const quantile = (q: number): number => {
    const target = q * totalW;
    let cum = 0;
    for (const x of weighted) {
      cum += x.w;
      if (cum >= target) return x.v;
    }
    return weighted[weighted.length - 1].v;
  };
  const mean = weighted.reduce((s, x) => s + x.v * x.w, 0) / totalW;
  const longW = weighted.filter((x) => x.v > 0).reduce((s, x) => s + x.w, 0);
  const shortW = weighted.filter((x) => x.v < 0).reduce((s, x) => s + x.w, 0);
  const baseFinite = baseValues.filter(Number.isFinite);
  const baseLong =
    baseFinite.length > 0
      ? (baseFinite.filter((v) => v > 0).length / baseFinite.length) * 100
      : NaN;
  const baseShort =
    baseFinite.length > 0
      ? (baseFinite.filter((v) => v < 0).length / baseFinite.length) * 100
      : NaN;
  return {
    median: quantile(0.5),
    mean,
    p25: quantile(0.25),
    p75: quantile(0.75),
    hitRateLong: (longW / totalW) * 100,
    hitRateShort: (shortW / totalW) * 100,
    baseLong,
    baseShort,
    n: weighted.length,
    baseN: baseFinite.length,
  };
}

export function alignBenchToTarget(
  targetTimes: string[],
  sourceTimes: string[],
  sourceValues: number[]
): number[] {
  const map = new Map<string, number>();
  for (let k = 0; k < sourceTimes.length; k++) {
    if (Number.isFinite(sourceValues[k]) && sourceValues[k] > 0) {
      map.set(sourceTimes[k], sourceValues[k]);
    }
  }
  const out = new Array<number>(targetTimes.length).fill(NaN);
  let carry = NaN;
  for (let k = 0; k < targetTimes.length; k++) {
    const v = map.get(targetTimes[k]);
    if (typeof v === "number") { carry = v; out[k] = v; }
    else if (Number.isFinite(carry)) out[k] = carry;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Price loading helpers
// ---------------------------------------------------------------------------

// Fetch one leg of a typed pair the same way the page fetches a single
// ticker (OHLCV endpoint first, close-only fallback). Only dates+closes are
// kept — ratio "high/low" built from per-leg highs/lows is not a real
// extreme of the spread (leg extremes happen at different times), so the
// ratio series is close-only by construction.
export async function loadLegCloseSeries(
  ticker: string
): Promise<{ times: string[]; closes: number[] } | null> {
  try {
    const ohlcv = await fetchOhlcSeries(ticker);
    if (ohlcv.dates.length) return { times: ohlcv.dates, closes: ohlcv.closes };
  } catch {}
  try {
    const pts = await fetchCloseSeries(ticker);
    if (pts.length) {
      return {
        times: pts.map((p: { time: string }) => p.time),
        closes: pts.map((p: { close: number }) => p.close),
      };
    }
  } catch {}
  // Non-workbook symbols (ETFs like VNQ/IYR, indices) aren't in /api/ticker;
  // fall back to the server Yahoo price cache the same way loadSpySeries and
  // the pair-picker's yahooPairsRatio do, so typed pairs match that reach.
  try {
    const res = await fetch(`/api/yahoo-prices/${encodeURIComponent(ticker)}`);
    if (res.ok) {
      const data = await res.json();
      const closes: number[] =
        Array.isArray(data?.adjCloses) && data.adjCloses.length
          ? data.adjCloses
          : data?.closes;
      if (Array.isArray(data?.dates) && Array.isArray(closes) && closes.length) {
        return { times: data.dates, closes };
      }
    }
  } catch {}
  return null;
}

export async function loadTargetSeries(params: {
  mode: string;
  singleTicker: string;
  typedPair: string;
  basketSymbol: string;
  basket: Basket | null;
  industryTickers: string[];
  industryLabel: string;
  pairA: string;
  pairB: string;
}): Promise<PriceSeries | null> {
  const { mode, singleTicker, typedPair, basketSymbol, basket, industryTickers, industryLabel, pairA, pairB } = params;

  if (mode === "single" && typedPair) {
    const [legTickerA, legTickerB] = typedPair.split("/");
    if (!legTickerA || !legTickerB || legTickerA === legTickerB) return null;
    const [legA, legB] = await Promise.all([
      loadLegCloseSeries(legTickerA),
      loadLegCloseSeries(legTickerB),
    ]);
    if (!legA || !legB) return null;
    // Inner-join the two legs on date, then ratio close = closeA / closeB.
    const bByDate = new Map<string, number>();
    for (let k = 0; k < legB.times.length; k++) {
      const v = legB.closes[k];
      if (Number.isFinite(v) && v > 0) bByDate.set(legB.times[k], v);
    }
    const times: string[] = [];
    const closes: number[] = [];
    for (let k = 0; k < legA.times.length; k++) {
      const ca = legA.closes[k];
      if (!Number.isFinite(ca) || !(ca > 0)) continue;
      const cb = bByDate.get(legA.times[k]);
      if (cb === undefined) continue;
      times.push(legA.times[k]);
      closes.push(ca / cb);
    }
    if (closes.length === 0) return null;
    return {
      times,
      closes,
      highs: closes.slice(),
      lows: closes.slice(),
      opens: closes.slice(),
      volumes: new Array(closes.length).fill(0),
      label: `${legTickerA} / ${legTickerB}`,
      hasVolume: false,
      hasOHLC: false,
    };
  }

  if (mode === "single") {
    if (!singleTicker) return null;
    try {
      const ohlcv = await fetchOhlcSeries(singleTicker);
      if (!ohlcv.dates.length) return null;
      const hasVolume = ohlcv.volumes.some(
        (v: number) => Number.isFinite(v) && v > 0
      );
      return {
        times: ohlcv.dates,
        closes: ohlcv.closes,
        highs: ohlcv.highs,
        lows: ohlcv.lows,
        opens: ohlcv.opens,
        volumes: ohlcv.volumes,
        label: singleTicker,
        hasVolume,
        hasOHLC: true,
      };
    } catch {
      const pts = await fetchCloseSeries(singleTicker);
      if (!pts.length) return null;
      const closes = pts.map((p: { close: number }) => p.close);
      return {
        times: pts.map((p: { time: string }) => p.time),
        closes,
        highs: closes.slice(),
        lows: closes.slice(),
        opens: closes.slice(),
        volumes: new Array(closes.length).fill(0),
        label: singleTicker,
        hasVolume: false,
        hasOHLC: false,
      };
    }
  }

  if (mode === "basket") {
    if (!basketSymbol || !basket) return null;
    const ohlc = await getBasketOhlc(basket);
    if (!ohlc || !ohlc.closes.length) return null;
    const volumes = ohlc.volumes ?? new Array(ohlc.closes.length).fill(0);
    return {
      times: ohlc.priceDates,
      closes: ohlc.closes,
      highs: ohlc.highs,
      lows: ohlc.lows,
      opens: ohlc.opens,
      volumes,
      label: basket.name || basketSymbol,
      hasVolume: volumes.some((v: number) => Number.isFinite(v) && v > 0),
      hasOHLC: true,
    };
  }

  if (mode === "industry") {
    if (industryTickers.length === 0) return null;
    // Chain-linked equal-weight composite of every member, a few loading at a
    // time (lib/chainLinkComposite). No member is dropped for size.
    const composite = compositeBuilder();
    let nextMember = 0;
    await Promise.all(
      Array.from({ length: Math.min(COMPOSITE_LANES, industryTickers.length) }, async () => {
        while (nextMember < industryTickers.length) {
          const slot = nextMember++;
          try {
            composite.add(await fetchCloseSeries(industryTickers[slot]), slot);
          } catch { /* counted as missing in coverage */ }
        }
      })
    );
    if (composite.count() === 0) return null;
    const { times, closes: compositeCloses } = composite.build();
    return {
      times,
      closes: compositeCloses,
      highs: compositeCloses.slice(),
      lows: compositeCloses.slice(),
      opens: compositeCloses.slice(),
      volumes: new Array(compositeCloses.length).fill(0),
      label: industryLabel,
      hasVolume: false,
      hasOHLC: false,
      coverage: { used: composite.count(), total: industryTickers.length },
    };
  }

  if (mode === "pair" || mode === "pairCombo") {
    if (!pairA || !pairB || pairA === pairB) return null;
    const tradingDates = await fetchTradingDates();
    const pairData = await yahooPairsRatio(pairA, pairB, tradingDates);
    if (!pairData || pairData.prices.length === 0) return null;
    const times = pairData.indices.map((idx: number) => tradingDates[idx]);
    const closes = pairData.prices;
    return {
      times,
      closes,
      highs: closes.slice(),
      lows: closes.slice(),
      opens: closes.slice(),
      volumes: new Array(closes.length).fill(0),
      label: `${pairA} / ${pairB}`,
      hasVolume: false,
      hasOHLC: false,
    };
  }

  return null;
}

// SPY benchmark series, memoized module-wide (per-ticker runs request it for
// every constituent). The workbook may not contain SPY, so fall back to the
// server's Yahoo price cache.
let spySeriesPromise: Promise<{ dates: string[]; closes: number[] } | null> | null = null;
onDataCleared(() => { spySeriesPromise = null; });
export function loadSpySeries(): Promise<{ dates: string[]; closes: number[] } | null> {
  if (!spySeriesPromise) {
    spySeriesPromise = (async () => {
      try {
        const spy = await fetchOhlcSeries("SPY");
        if (spy.dates.length) return { dates: spy.dates, closes: spy.closes };
      } catch {}
      try {
        const res = await fetch("/api/yahoo-prices/SPY");
        if (res.ok) {
          const data = await res.json();
          const closes: number[] =
            Array.isArray(data?.adjCloses) && data.adjCloses.length
              ? data.adjCloses
              : data?.closes;
          if (Array.isArray(data?.dates) && Array.isArray(closes) && closes.length) {
            return { dates: data.dates, closes };
          }
        }
      } catch {}
      return null;
    })();
  }
  return spySeriesPromise;
}

export async function loadBenchmarkSeries(targetTimes: string[]): Promise<number[] | null> {
  const spy = await loadSpySeries();
  if (!spy) return null;
  return alignBenchToTarget(targetTimes, spy.dates, spy.closes);
}

export async function loadTickerData(ticker: string): Promise<PriceSeries | null> {
  let series: PriceSeries | null = null;
  try {
    const ohlcv = await fetchOhlcSeries(ticker);
    if (ohlcv.dates.length) {
      const hasVolume = ohlcv.volumes.some(
        (v: number) => Number.isFinite(v) && v > 0
      );
      series = {
        times: ohlcv.dates,
        closes: ohlcv.closes,
        highs: ohlcv.highs,
        lows: ohlcv.lows,
        opens: ohlcv.opens,
        volumes: ohlcv.volumes,
        label: ticker,
        hasVolume,
        hasOHLC: true,
      };
    }
  } catch {}

  if (!series) {
    try {
      const pts = await fetchCloseSeries(ticker);
      if (!pts.length) return null;
      const closes = pts.map((p: { close: number }) => p.close);
      series = {
        times: pts.map((p: { time: string }) => p.time),
        closes,
        highs: closes.slice(),
        lows: closes.slice(),
        opens: closes.slice(),
        volumes: new Array(closes.length).fill(0),
        label: ticker,
        hasVolume: false,
        hasOHLC: false,
      };
    } catch {
      return null;
    }
  }

  if (!series) return null;

  const spy = await loadSpySeries();
  if (spy) {
    series.benchCloses = alignBenchToTarget(series.times, spy.dates, spy.closes);
  }

  return series;
}

// ---------------------------------------------------------------------------
// Core algorithm dispatcher
// ---------------------------------------------------------------------------

export function computeSetupResult(
  series: PriceSeries,
  enabledFeatures: Set<string>,
  params: {
    n: number;
    exclusion: number;
    lookbackBars: number;
    algo: string;
    dtwWindow: number;
    kernelH: number;
    regimeK: number;
  },
  /** Metric features (P13): the name's metrics carried onto series.times. */
  metricCols?: MetricCols | null,
): SetupResult | null {
  if (!series || series.closes.length < 252) return null;
  const hasVolume = !!series.hasVolume;
  const hasBench = !!series.benchCloses;

  const isDisabled = (key: string): boolean => {
    const meta = (featureMeta as Record<string, { requiresVolume?: boolean; requiresBench?: boolean }>)[key]
      ?? (featureKeys as unknown as Record<string, { requiresVolume?: boolean; requiresBench?: boolean }>)[key];
    return !!(!meta || (meta.requiresVolume && !hasVolume) || (meta.requiresBench && !hasBench));
  };

  const enabledTechnical = (featureKeys as string[]).filter(
    (k) => enabledFeatures.has(k) && !isDisabled(k)
  );
  const enabledTime = timeFeatureKeys.filter((k) => enabledFeatures.has(k));
  // Metric features (P13) whose metric loaded for this name; appended after the price ones.
  const metricRaw: Record<string, number[]> = {};
  for (const k of metricFeatureKeys(enabledFeatures)) {
    const raw = computeMetricFeature(k, metricCols);
    if (raw && raw.length === series.closes.length) metricRaw[k] = raw;
  }
  const enabledMetric = Object.keys(metricRaw);

  if (enabledTechnical.length + enabledTime.length + enabledMetric.length === 0) return null;

  const priceCtx = {
    closes: series.closes,
    highs: series.highs,
    lows: series.lows,
    opens: series.opens,
    volumes: series.volumes,
    benchCloses: series.benchCloses,
  };

  const rawFeatures = computeFeatures(enabledTechnical, priceCtx);
  const timeDimFeatures = computeTimeDim(series.times);

  const zMap: Record<string, number[]> = {};
  for (const key of enabledTechnical) {
    const raw = (rawFeatures as Record<string, number[]>)[key] ?? new Array(series.closes.length).fill(NaN);
    zMap[key] = normalizeWithStats(raw).z;
  }
  for (const key of enabledTime) {
    const raw = (timeDimFeatures as Record<string, number[]>)[key] ?? new Array(series.closes.length).fill(NaN);
    zMap[key] = normalizeWithStats(raw).z;
  }

  for (const key of enabledMetric) zMap[key] = normalizeWithStats(metricRaw[key]).z;

  const allEnabled = [...enabledTechnical, ...enabledTime, ...enabledMetric];
  const closes = series.closes;
  const lastIdx = closes.length - 1;
  const todayZ = allEnabled.map((k) => zMap[k][lastIdx]);
  if (todayZ.some((v) => !Number.isFinite(v))) return null;

  const searchEnd = Math.max(0, lastIdx - params.exclusion);
  const searchStart = params.lookbackBars > 0 ? Math.max(0, lastIdx - params.lookbackBars) : 0;

  const candidateBars: {
    date: string;
    closeIdx: number;
    zVec: number[];
    fwd1M: number;
    fwd3M: number;
    fwd6M: number;
    fwd1Y: number;
  }[] = [];

  for (let i = searchStart; i <= searchEnd; i++) {
    const zVec = allEnabled.map((k) => zMap[k][i]);
    if (zVec.some((v) => !Number.isFinite(v))) continue;
    const price = closes[i];
    if (!(price > 0)) continue;
    const fwd = (n: number) => {
      const nextIdx = i + n;
      return nextIdx >= closes.length || !(closes[nextIdx] > 0)
        ? NaN
        : ((closes[nextIdx] / price - 1) * 100);
    };
    candidateBars.push({
      date: series.times[i],
      closeIdx: i,
      zVec,
      fwd1M: fwd(21),
      fwd3M: fwd(63),
      fwd6M: fwd(126),
      fwd1Y: fwd(252),
    });
  }

  if (candidateBars.length === 0) return null;

  const algoInput = {
    bars: candidateBars,
    todayZ,
    n: params.n,
    closes,
    lastIdx,
    dtwWindow: params.dtwWindow,
    kernelH: params.kernelH > 0 ? params.kernelH : NaN,
    regimeK: params.regimeK,
  };

  const algoOutput = dispatchAlgo(params.algo, algoInput);
  const matches: MatchedBar[] = algoOutput.matches.map((m) => ({
    date: m.date,
    distance: m.distance,
    weight: m.weight,
    zVec: m.zVec ?? [],
    fwd1M: m.fwd1M ?? NaN,
    fwd3M: m.fwd3M ?? NaN,
    fwd6M: m.fwd6M ?? NaN,
    fwd1Y: m.fwd1Y ?? NaN,
  }));

  if (matches.length === 0) {
    return {
      enabledList: allEnabled,
      todayZ,
      matches: [],
      total: candidateBars.length,
      algoInfo: algoOutput.info,
      h1M: null,
      h3M: null,
      h6M: null,
      h1Y: null,
    };
  }

  const weights = matches.map((m) => m.weight);
  return {
    enabledList: allEnabled,
    todayZ,
    matches,
    total: candidateBars.length,
    algoInfo: algoOutput.info,
    h1M: computeWeightedStats(
      matches.map((m) => m.fwd1M),
      candidateBars.map((b) => b.fwd1M),
      weights
    ),
    h3M: computeWeightedStats(
      matches.map((m) => m.fwd3M),
      candidateBars.map((b) => b.fwd3M),
      weights
    ),
    h6M: computeWeightedStats(
      matches.map((m) => m.fwd6M),
      candidateBars.map((b) => b.fwd6M),
      weights
    ),
    h1Y: computeWeightedStats(
      matches.map((m) => m.fwd1Y),
      candidateBars.map((b) => b.fwd1Y),
      weights
    ),
  };
}

// ---------------------------------------------------------------------------
// The page's settings and runs, moved out of its component
// ---------------------------------------------------------------------------

export { SIMILAR_SETUPS_CHOICES, SIMILAR_SETUPS_DEFAULTS, defaultConsensusPresets, defaultSimilarFeatures, type SimilarAlgoParams } from "@/lib/similarSetupsDefaults";
import type { SimilarAlgoParams } from "@/lib/similarSetupsDefaults";

/** The page's series for a selection, with SPY aligned onto it as the benchmark: null when nothing loads. */
export async function loadSimilarTarget(params: Parameters<typeof loadTargetSeries>[0]): Promise<PriceSeries | null> {
  const series = await loadTargetSeries(params);
  if (!series) return null;
  const benchCloses = await loadBenchmarkSeries(series.times);
  return { ...series, benchCloses: benchCloses ?? undefined };
}

/** A single name's metric features carried onto its bars (the page's main series reads them): a metric that
 *  failed to load is left out, with why. */
export function loadMainMetricCols(ticker: string, times: string[], featureMetrics: string[]): Promise<{ cols: MetricCols; skipped: Record<string, string> }> {
  return loadMetricCols(ticker, times, featureMetrics)
    .catch(() => ({ cols: {}, skipped: Object.fromEntries(featureMetrics.map((m) => [m, `${m} failed to load`])) }));
}

/** Why a selection's search reads no metric feature: a pair has no workbook metric, a composite neither (its
 *  per-ticker run reads each name's). Null for a single name. */
export const metricFeaturesUnavailable = (mode: string, typedPair: string): string | null =>
  typedPair || mode === "pair" || mode === "pairCombo"
    ? "pairs have no workbook metric, so metric features are left out"
    : mode === "industry" || mode === "basket"
      ? "the composite has no workbook metric; metric features apply to each name in the per-ticker run"
      : null;

/** The consensus view: the search on each chosen feature preset, their weighted medians, how many agree, and the
 *  verdict. Null when the series is too short to search. */
export function similarConsensus(priceSeries: PriceSeries | null, consensusPresets: Set<string>, algoParams: SimilarAlgoParams): ConsensusResult | null {
  if (!priceSeries || priceSeries.closes.length < 252) return null;
  const rows: ConsensusPresetRow[] = [];
  for (const presetName of Object.keys(featurePresets as Record<string, string[]>)) {
    if (!consensusPresets.has(presetName)) continue;
    const features = new Set((featurePresets as Record<string, string[]>)[presetName]);
    const result = computeSetupResult(priceSeries, features, algoParams);
    if (!result || !result.matches.length) {
      rows.push({
        preset: presetName,
        n: 0,
        med1M: NaN,
        med3M: NaN,
        med6M: NaN,
        med1Y: NaN,
        hLong3M: NaN,
        baseLong3M: NaN,
        hShort3M: NaN,
        baseShort3M: NaN,
        valid: false,
      });
      continue;
    }
    rows.push({
      preset: presetName,
      n: result.matches.length,
      med1M: result.h1M?.median ?? NaN,
      med3M: result.h3M?.median ?? NaN,
      med6M: result.h6M?.median ?? NaN,
      med1Y: result.h1Y?.median ?? NaN,
      hLong3M: result.h3M?.hitRateLong ?? NaN,
      baseLong3M: result.h3M?.baseLong ?? NaN,
      hShort3M: result.h3M?.hitRateShort ?? NaN,
      baseShort3M: result.h3M?.baseShort ?? NaN,
      valid: true,
    });
  }

  const valid = rows.filter((r) => r.valid && Number.isFinite(r.med3M));
  if (valid.length === 0) {
    return { rows, valid, agreement: NaN, direction: "mixed", snr: NaN, verdict: "No valid presets produced matches." };
  }

  // Weighted consensus
  const wtAvg = (key: keyof ConsensusPresetRow): number => {
    let wSum = 0;
    let vSum = 0;
    for (const r of valid) {
      const v = r[key] as number;
      if (!Number.isFinite(v)) continue;
      const w = Math.sqrt(r.n);
      wSum += w;
      vSum += v * w;
    }
    return wSum > 0 ? vSum / wSum : NaN;
  };
  const stdDev = (key: keyof ConsensusPresetRow): number => {
    const vals = valid.map((r) => r[key] as number).filter(Number.isFinite);
    if (vals.length < 2) return NaN;
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    return Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (vals.length - 1));
  };

  const cons = {
    med1M: wtAvg("med1M"),
    med3M: wtAvg("med3M"),
    med6M: wtAvg("med6M"),
    med1Y: wtAvg("med1Y"),
    sd1M: stdDev("med1M"),
    sd3M: stdDev("med3M"),
    sd6M: stdDev("med6M"),
    sd1Y: stdDev("med1Y"),
  };

  const long3M = valid.filter((r) => r.med3M > 0).length;
  const short3M = valid.filter((r) => r.med3M < 0).length;
  const agreement = Math.max(long3M, short3M) / valid.length;
  const direction: "long" | "short" | "mixed" =
    long3M > short3M ? "long" : short3M > long3M ? "short" : "mixed";
  const snr =
    Number.isFinite(cons.sd3M) && cons.sd3M > 0
      ? Math.abs(cons.med3M) / cons.sd3M
      : NaN;

  let verdict = "Mixed — no clear direction";
  if (direction !== "mixed") {
    const side = direction === "long" ? "long" : "short";
    if (agreement >= 0.8 && (snr >= 1 || !Number.isFinite(snr)))
      verdict = `Strong ${side}`;
    else if (agreement >= 0.66) verdict = `Moderate ${side}`;
    else if (agreement >= 0.55) verdict = `Weak ${side}`;
    else verdict = `Mixed — ${side} leaning`;
  }

  return { rows, valid, cons, agreement, direction, long3M, short3M, snr, verdict };
}

/** One name or pair of the per-ticker table. */
export interface PerTickerItem { kind: string; ticker?: string; a?: string; b?: string }
/** The per-ticker table's items for a selection: a group's or a basket's members (a basket inside is left out),
 *  or the leg set's pairs. Any other selection has none. */
export function perTickerItems(mode: string, x: { industryTickers: string[]; basketTickers: string[]; pairs: { a?: string | null; b?: string | null }[] }): PerTickerItem[] {
  if (mode === "industry") {
    return x.industryTickers
      .filter((t: any) => t && !(t as string).startsWith("BASKET:"))
      .map((t: any) => ({ kind: "single" as const, ticker: t as string }));
  }
  if (mode === "basket") {
    return x.basketTickers
      .filter((t) => t && !t.startsWith("BASKET:"))
      .map((t) => ({ kind: "single" as const, ticker: t }));
  }
  if (mode === "pairCombo") {
    return x.pairs.map((p) => ({
      kind: "pair" as const,
      a: p.a ?? "",
      b: p.b ?? "",
    }));
  }
  return [];
}
/** Names the per-ticker runner loads at once. */
export const PER_TICKER_BATCH = 8;

/** A per-ticker item's series: a name's own (with SPY), or a pair's ratio on the trading dates. */
export async function loadPerTickerSeries(item: PerTickerItem): Promise<PriceSeries | null> {
  if (item.kind === "single") return loadTickerData(item.ticker!);
  const dates = await fetchTradingDates();
  const pairData = await yahooPairsRatio(item.a!, item.b!, dates);
  if (!pairData || pairData.prices.length === 0) return null;
  const times = pairData.indices.map((idx: number) => dates[idx]);
  const closes = pairData.prices;
  return {
    times,
    closes,
    highs: closes.slice(),
    lows: closes.slice(),
    opens: closes.slice(),
    volumes: new Array(closes.length).fill(0),
    label: `${item.a} / ${item.b}`,
    hasVolume: false,
    hasOHLC: false,
  };
}
export const perTickerKey = (item: PerTickerItem) =>
  item.kind === "single" ? item.ticker! : `${item.a}/${item.b}`;

/** One row of the per-ticker table: the search on the item's own series, or why it has none. */
export async function perTickerRow(item: PerTickerItem, featSet: Set<string>, params: SimilarAlgoParams, runMetrics: string[]): Promise<PerTickerRow> {
  const key = perTickerKey(item);
  try {
    const series = await loadPerTickerSeries(item);
    if (!series) {
      return { ticker: key, nMatches: 0, total: 0, med1M: NaN, med3M: NaN, med6M: NaN, med1Y: NaN, hLong3M: NaN, baseLong3M: NaN, hShort3M: NaN, baseShort3M: NaN, note: "load failed" };
    }
    if (series.closes.length < 252) {
      return { ticker: key, nMatches: 0, total: series.closes.length, med1M: NaN, med3M: NaN, med6M: NaN, med1Y: NaN, hLong3M: NaN, baseLong3M: NaN, hShort3M: NaN, baseShort3M: NaN, note: `<252 bars (${series.closes.length})` };
    }
    // Metric features (P13): single names read their own metrics; pairs have none.
    const mc = runMetrics.length && item.kind === "single" ? await loadMetricCols(item.ticker!, series.times, runMetrics) : null;
    const result = computeSetupResult(series, featSet, params, mc?.cols);
    if (!result) {
      return { ticker: key, nMatches: 0, total: series.closes.length, med1M: NaN, med3M: NaN, med6M: NaN, med1Y: NaN, hLong3M: NaN, baseLong3M: NaN, hShort3M: NaN, baseShort3M: NaN, note: "no valid today vector" };
    }
    if (result.matches.length === 0) {
      return { ticker: key, nMatches: 0, total: result.total, med1M: NaN, med3M: NaN, med6M: NaN, med1Y: NaN, hLong3M: NaN, baseLong3M: NaN, hShort3M: NaN, baseShort3M: NaN, note: "no matches" };
    }
    return {
      ...(mc && Object.keys(mc.skipped).length ? { note: Object.values(mc.skipped).join("; ").slice(0, 60) } : {}),
      ticker: key,
      nMatches: result.matches.length,
      total: result.total,
      med1M: result.h1M?.median ?? NaN,
      med3M: result.h3M?.median ?? NaN,
      med6M: result.h6M?.median ?? NaN,
      med1Y: result.h1Y?.median ?? NaN,
      hLong3M: result.h3M?.hitRateLong ?? NaN,
      baseLong3M: result.h3M?.baseLong ?? NaN,
      hShort3M: result.h3M?.hitRateShort ?? NaN,
      baseShort3M: result.h3M?.baseShort ?? NaN,
    };
  } catch (err: unknown) {
    const msg = (err as { message?: string })?.message;
    return { ticker: key, nMatches: 0, total: 0, med1M: NaN, med3M: NaN, med6M: NaN, med1Y: NaN, hLong3M: NaN, baseLong3M: NaN, hShort3M: NaN, baseShort3M: NaN, note: msg ? String(msg).slice(0, 60) : "error" };
  }
}
