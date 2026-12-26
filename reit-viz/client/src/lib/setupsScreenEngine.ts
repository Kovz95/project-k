// Setups Screener — analog search per ticker (single feature set or preset
// consensus), horizon stats, composite score and table columns, moved verbatim
// out of pages/SetupsScreener.tsx so the page and its nightly alert
// (server/alerts/adapters.ts) run the same code.
import { fetchOhlcSeries } from "@/lib/fetchOhlcSeries";
import { barKey, isPeriodComplete } from "@shared/barMode";
import { holidayCalendarFor, type HolidayFn } from "@shared/usMarketCalendar";
import { fetchCloseSeries } from "@/lib/fetchCloseSeries";
import { computeMetricFeature, loadMetricCols, metricFeatureKeys, metricsOfFeatures } from "@/lib/similarMetricFeatures";
import {
  featureMeta,
  timeFeatureMeta,
  featureKeys,
  computeTimeDim,
  dispatchAlgo,
} from "@/lib/similarSetupsAlgorithms";
import { computeFeatures } from "@/lib/engine/charts";
import type { FilterColumn } from "@/lib/columnFilters";
import type { Hint } from "@/lib/hints/types";

// ─── Types ────────────────────────────────────────────────────────────────────

export type AlgoKey = string;
export type Horizon = "1M" | "3M" | "6M" | "1Y";
export type SortDir = "asc" | "desc";
export type UniverseMode = "all" | "classification" | "basket" | "global";

export interface TickerRow {
  ticker: string;
  [key: string]: unknown;
}

export interface HorizonStats {
  med?: number;
  mean?: number;
  p25?: number;
  p75?: number;
  hL?: number;
  hS?: number;
  bL?: number;
  bS?: number;
}

export interface TickerResult {
  ticker: string;
  status: "pending" | "running" | "ok" | "skipped" | "error";
  errorMsg?: string;
  /** Metric features left out for this name (P13), e.g. "no P/FFO FY2". */
  metricNote?: string;
  matchN?: number;
  baseN?: number;
  composite?: number;
  // horizons
  median1M?: number; mean1M?: number; p25_1M?: number; p75_1M?: number;
  hitLong1M?: number; hitShort1M?: number; baseLong1M?: number; baseShort1M?: number;
  median3M?: number; mean3M?: number; p25_3M?: number; p75_3M?: number;
  hitLong3M?: number; hitShort3M?: number; baseLong3M?: number; baseShort3M?: number;
  median6M?: number; mean6M?: number;
  hitLong6M?: number; hitShort6M?: number; baseLong6M?: number; baseShort6M?: number;
  median1Y?: number; mean1Y?: number;
  hitLong1Y?: number; hitShort1Y?: number; baseLong1Y?: number; baseShort1Y?: number;
  // consensus fields
  consensus_totalPresets?: number;
  consensus_validPresets?: number;
  consensus_perPreset?: { preset: string; n: number; med1M: number; med3M: number; med6M: number; med1Y: number }[];
  consensus_sd1M?: number; consensus_sd3M?: number; consensus_sd6M?: number; consensus_sd1Y?: number;
  consensus_long3M?: number; consensus_short3M?: number;
  consensus_agreement?: number;
  consensus_direction?: "long" | "short" | "mixed";
  consensus_snr?: number;
  consensus_verdict?: string;
}

// ─── Math helpers ─────────────────────────────────────────────────────────────

export function normalizeZ(arr: number[]): number[] {
  const finite = arr.filter(Number.isFinite);
  if (finite.length < 30) return arr.map(() => NaN);
  const mean = finite.reduce((s, v) => s + v, 0) / finite.length;
  const std = Math.sqrt(finite.reduce((s, v) => s + (v - mean) ** 2, 0) / finite.length);
  return std > 0 ? arr.map(v => Number.isFinite(v) ? (v - mean) / std : NaN) : arr.map(() => NaN);
}

export function computeWeightedStats(zArr: number[], fwdArr: number[], weights?: number[]): {
  median: number; mean: number; p25: number; p75: number;
  hitLong: number; hitShort: number; baseLong: number; baseShort: number;
  n: number; baseN: number;
} | null {
  const items: { v: number; w: number }[] = [];
  for (let i = 0; i < zArr.length; i++) {
    if (Number.isFinite(zArr[i])) {
      const w = weights ? (weights[i] ?? 0) : 1;
      if (w > 0) items.push({ v: zArr[i], w });
    }
  }
  if (items.length === 0) return null;
  items.sort((a, b) => a.v - b.v);
  const totalW = items.reduce((s, x) => s + x.w, 0);
  const wPercentile = (p: number) => {
    const target = p * totalW;
    let cum = 0;
    for (const item of items) { cum += item.w; if (cum >= target) return item.v; }
    return items[items.length - 1].v;
  };
  const mean = items.reduce((s, x) => s + x.v * x.w, 0) / totalW;
  const hitLong = items.filter(x => x.v > 0).reduce((s, x) => s + x.w, 0);
  const hitShort = items.filter(x => x.v < 0).reduce((s, x) => s + x.w, 0);
  const finFwd = fwdArr.filter(Number.isFinite);
  const baseLong = finFwd.length > 0 ? finFwd.filter(v => v > 0).length / finFwd.length * 100 : NaN;
  const baseShort = finFwd.length > 0 ? finFwd.filter(v => v < 0).length / finFwd.length * 100 : NaN;
  return {
    median: wPercentile(0.5), mean, p25: wPercentile(0.25), p75: wPercentile(0.75),
    hitLong: hitLong / totalW * 100, hitShort: hitShort / totalW * 100,
    baseLong, baseShort, n: items.length, baseN: finFwd.length,
  };
}

export function alignBenchCloses(tickerDates: string[], benchDates: string[], benchCloses: number[]): number[] {
  const benchMap = new Map<string, number>();
  for (let i = 0; i < benchDates.length; i++) {
    const c = benchCloses[i];
    if (Number.isFinite(c) && c > 0) benchMap.set(benchDates[i], c);
  }
  const result = new Array(tickerDates.length).fill(NaN);
  let lastVal = NaN;
  for (let i = 0; i < tickerDates.length; i++) {
    const v = benchMap.get(tickerDates[i]);
    if (typeof v === "number") { lastVal = v; result[i] = v; }
    else if (Number.isFinite(lastVal)) result[i] = lastVal;
  }
  return result;
}

export async function loadOhlcData(ticker: string): Promise<{ times: string[]; closes: number[]; highs: number[]; lows: number[]; opens: number[]; volumes: number[]; hasVolume: boolean }> {
  let times: string[] = [], closes: number[] = [], highs: number[] = [], lows: number[] = [], opens: number[] = [], volumes: number[] = [], hasVolume = false;
  try {
    const data = await fetchOhlcSeries(ticker);
    if (data.dates.length) {
      times = data.dates; closes = data.closes; highs = data.highs; lows = data.lows;
      opens = data.opens; volumes = data.volumes;
      hasVolume = volumes.some(v => Number.isFinite(v) && v > 0);
    }
  } catch {
    const raw = await fetchCloseSeries(ticker);
    times = raw.map((r: { time: string }) => r.time);
    closes = raw.map((r: { close: number }) => r.close);
    highs = closes.slice(); lows = closes.slice(); opens = closes.slice();
    volumes = new Array(closes.length).fill(0);
  }
  return { times, closes, highs, lows, opens, volumes, hasVolume };
}

/** OHLC cut after `asOf` (YYYY-MM-DD) — the "As of" replay; untouched when empty. */
export function cutOhlcAsOf<T extends { times: string[] }>(o: T, asOf?: string | null): T {
  if (!asOf || !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) return o;
  let n = o.times.length;
  while (n > 0 && o.times[n - 1] > asOf) n--;
  if (n === o.times.length) return o;
  const out: any = { ...o };
  for (const k of Object.keys(o)) if (Array.isArray((o as any)[k])) out[k] = (o as any)[k].slice(0, n);
  return out as T;
}

type SetupsOhlc = { times: string[]; closes: number[]; highs: number[]; lows: number[]; opens: number[]; volumes: number[]; hasVolume: boolean };
/** Daily OHLC → COMPLETED weekly bars (first open, max high, min low, last close, summed volume;
 *  dated the week's last trading day) — the Setups Screener's weekly bars (frequency plan F3 low). */
export function weeklySetupsOhlc(o: SetupsOhlc, cal?: HolidayFn): SetupsOhlc {
  const w: SetupsOhlc = { times: [], closes: [], highs: [], lows: [], opens: [], volumes: [], hasVolume: o.hasVolume };
  let key = Number.NaN;
  for (let i = 0; i < o.times.length; i++) {
    const k = barKey(String(o.times[i]).slice(0, 10), "weekly");
    if (k !== key || !w.times.length) {
      key = k;
      w.times.push(o.times[i]); w.closes.push(o.closes[i]); w.highs.push(o.highs[i]); w.lows.push(o.lows[i]); w.opens.push(o.opens[i]); w.volumes.push(Number.isFinite(o.volumes[i]) ? o.volumes[i] : 0);
      continue;
    }
    const j = w.times.length - 1;
    w.times[j] = o.times[i]; w.closes[j] = o.closes[i];
    if (o.highs[i] > w.highs[j]) w.highs[j] = o.highs[i];
    if (o.lows[i] < w.lows[j]) w.lows[j] = o.lows[i];
    if (Number.isFinite(o.volumes[i])) w.volumes[j] += o.volumes[i];
  }
  const n = w.times.length;
  if (n && !isPeriodComplete(String(w.times[n - 1]).slice(0, 10), "weekly", cal)) for (const k of ["times", "closes", "highs", "lows", "opens", "volumes"] as const) (w[k] as unknown[]).pop();
  return w;
}
/** Forward-return offsets (1M / 3M / 6M / 1Y) and the minimum history, in bars of the run. */
const setupsBars = (bars?: "daily" | "weekly") => (bars === "weekly"
  ? { fwd: [4, 13, 26, 52], min: 104, perDay: 1 / 5 }
  : { fwd: [21, 63, 126, 252], min: 252, perDay: 1 });

export async function analyzeOneTicker(params: {
  ticker: string;
  benchDates: string[];
  benchClosesArr: number[];
  enabled: Set<string>;
  algo: AlgoKey;
  algoParams: { n: number; dtwWindow: number; kernelH: number; regimeK: number };
  exclusion: number;
  preFetched?: ReturnType<typeof loadOhlcData> extends Promise<infer T> ? T : never;
  /** As-of replay (YYYY-MM-DD): analyze the bars up to this date. */
  asOf?: string;
  /** Weekly = completed weekly bars: features on weekly bars, forward 4 / 13 / 26 / 52 weeks,
   *  exclusion (trading days) in weeks, no day-of-week features. Absent = daily. */
  bars?: "daily" | "weekly";
}): Promise<TickerResult> {
  const result: TickerResult = { ticker: params.ticker, status: "pending" };
  try {
    const sb = setupsBars(params.bars);
    const cut = cutOhlcAsOf(params.preFetched ?? await loadOhlcData(params.ticker), params.asOf);
    const ohlc = params.bars === "weekly" ? weeklySetupsOhlc(cut, holidayCalendarFor(params.ticker)) : cut;
    const { times, closes, highs, lows, opens, volumes, hasVolume } = ohlc;

    if (closes.length < sb.min) { result.status = "skipped"; result.errorMsg = `only ${closes.length} ${params.bars === "weekly" ? "weeks" : "bars"}`; return result; }

    const benchAligned = alignBenchCloses(times, params.benchDates, params.benchClosesArr);
    const hasBench = benchAligned.some(v => Number.isFinite(v));

    const isDisabled = (key: string): boolean => {
      const def = (featureMeta as Record<string, { requiresVolume?: boolean; requiresBench?: boolean }>)[key];
      return !!(!def || (def.requiresVolume && !hasVolume) || (def.requiresBench && !hasBench));
    };

    const validFeatureKeys: string[] = (featureKeys as string[]).filter(k => params.enabled.has(k) && !isDisabled(k));
    // Time-dimension keys (dowSin/…/moyCos) live in timeFeatureMeta, NOT
    // featureMeta. Building this list from featureMeta re-listed every enabled
    // technical feature here, and the NaN time-dim lookup below then
    // overwrote its z-series → "today z has NaN" → every ticker skipped.
    // Day-of-week features mean nothing on weekly bars (every bar is a week's end).
    const validTimeDimKeys: string[] = Object.keys(timeFeatureMeta as object).filter(k => params.enabled.has(k) && !(params.bars === "weekly" && k.startsWith("dow")));
    // Metric features (docs/metric-expansion-partial-plan.md P13): a single name's metrics carried
    // onto its price dates; a pair or basket has none. Left out (noted) when a metric is missing.
    const metricKeys = metricFeatureKeys(params.enabled);
    const metricRaw: Record<string, number[]> = {};
    if (metricKeys.length && !params.ticker.includes("/") && !params.ticker.toUpperCase().startsWith("BASKET:")) {
      const mc = await loadMetricCols(params.ticker, times, metricsOfFeatures(metricKeys));
      for (const k of metricKeys) { const raw = computeMetricFeature(k, mc.cols); if (raw && raw.length === closes.length) metricRaw[k] = raw; }
      const sk = Object.values(mc.skipped);
      if (sk.length) result.metricNote = sk.join("; ");
    }
    const validMetricKeys = Object.keys(metricRaw);

    if (validFeatureKeys.length + validTimeDimKeys.length + validMetricKeys.length === 0) {
      result.status = "skipped"; result.errorMsg = "no valid features"; return result;
    }

    const rawFeatures = (computeFeatures as Function)(validFeatureKeys, { closes, highs, lows, opens, volumes, benchCloses: hasBench ? benchAligned : undefined });
    const timeDims = (computeTimeDim as Function)(times);
    const normalizedMap: Record<string, number[]> = {};
    for (const k of validFeatureKeys) normalizedMap[k] = normalizeZ(rawFeatures[k] ?? new Array(closes.length).fill(NaN));
    for (const k of validTimeDimKeys) normalizedMap[k] = normalizeZ(timeDims[k] ?? new Array(closes.length).fill(NaN));
    for (const k of validMetricKeys) normalizedMap[k] = normalizeZ(metricRaw[k]);

    const allKeys = [...validFeatureKeys, ...validTimeDimKeys, ...validMetricKeys];
    const lastIdx = closes.length - 1;
    const todayZ = allKeys.map(k => normalizedMap[k][lastIdx]);
    if (todayZ.some(v => !Number.isFinite(v))) { result.status = "skipped"; result.errorMsg = "today z has NaN"; return result; }

    const exclusionEnd = Math.max(0, lastIdx - Math.round(params.exclusion * sb.perDay));
    const candidates: { date: string; closeIdx: number; zVec: number[]; fwd1M: number; fwd3M: number; fwd6M: number; fwd1Y: number }[] = [];
    for (let d = 0; d <= exclusionEnd; d++) {
      const zVec = allKeys.map(k => normalizedMap[k][d]);
      if (zVec.some(v => !Number.isFinite(v))) continue;
      const price = closes[d];
      if (!(price > 0)) continue;
      const fwdReturn = (offset: number) => { const fi = d + offset; return fi >= closes.length || !(closes[fi] > 0) ? NaN : (closes[fi] / price - 1) * 100; };
      candidates.push({ date: times[d], closeIdx: d, zVec, fwd1M: fwdReturn(sb.fwd[0]), fwd3M: fwdReturn(sb.fwd[1]), fwd6M: fwdReturn(sb.fwd[2]), fwd1Y: fwdReturn(sb.fwd[3]) });
    }
    if (candidates.length === 0) { result.status = "skipped"; result.errorMsg = "no candidates"; return result; }

    const algoInput = {
      bars: candidates, todayZ, n: params.algoParams.n, closes, lastIdx,
      dtwWindow: params.algoParams.dtwWindow,
      kernelH: params.algoParams.kernelH > 0 ? params.algoParams.kernelH : NaN,
      regimeK: params.algoParams.regimeK,
    };
    const algoResult = (dispatchAlgo as Function)(params.algo, algoInput);
    if (algoResult.matches.length === 0) { result.status = "skipped"; result.errorMsg = "no matches"; return result; }

    const matchWeights = algoResult.matches.map((m: { weight: number }) => m.weight);
    const stats1M = computeWeightedStats(algoResult.matches.map((m: { fwd1M: number }) => m.fwd1M), candidates.map(c => c.fwd1M), matchWeights);
    const stats3M = computeWeightedStats(algoResult.matches.map((m: { fwd3M: number }) => m.fwd3M), candidates.map(c => c.fwd3M), matchWeights);
    const stats6M = computeWeightedStats(algoResult.matches.map((m: { fwd6M: number }) => m.fwd6M), candidates.map(c => c.fwd6M), matchWeights);
    const stats1Y = computeWeightedStats(algoResult.matches.map((m: { fwd1Y: number }) => m.fwd1Y), candidates.map(c => c.fwd1Y), matchWeights);

    result.status = "ok";
    result.matchN = algoResult.matches.length;
    result.baseN = candidates.length;
    if (stats1M) { result.median1M = stats1M.median; result.mean1M = stats1M.mean; result.p25_1M = stats1M.p25; result.p75_1M = stats1M.p75; result.hitLong1M = stats1M.hitLong; result.hitShort1M = stats1M.hitShort; result.baseLong1M = stats1M.baseLong; result.baseShort1M = stats1M.baseShort; }
    if (stats3M) { result.median3M = stats3M.median; result.mean3M = stats3M.mean; result.p25_3M = stats3M.p25; result.p75_3M = stats3M.p75; result.hitLong3M = stats3M.hitLong; result.hitShort3M = stats3M.hitShort; result.baseLong3M = stats3M.baseLong; result.baseShort3M = stats3M.baseShort; }
    if (stats6M) { result.median6M = stats6M.median; result.mean6M = stats6M.mean; result.hitLong6M = stats6M.hitLong; result.hitShort6M = stats6M.hitShort; result.baseLong6M = stats6M.baseLong; result.baseShort6M = stats6M.baseShort; }
    if (stats1Y) { result.median1Y = stats1Y.median; result.mean1Y = stats1Y.mean; result.hitLong1Y = stats1Y.hitLong; result.hitShort1Y = stats1Y.hitShort; result.baseLong1Y = stats1Y.baseLong; result.baseShort1Y = stats1Y.baseShort; }
    return result;
  } catch (err) {
    result.status = "error";
    result.errorMsg = err instanceof Error ? err.message : "error";
    return result;
  }
}

export async function analyzeConsensus(params: {
  ticker: string;
  benchDates: string[];
  benchClosesArr: number[];
  algo: AlgoKey;
  algoParams: { n: number; dtwWindow: number; kernelH: number; regimeK: number };
  exclusion: number;
  presets: Record<string, string[]>;
  /** As-of replay (YYYY-MM-DD): analyze the bars up to this date. */
  asOf?: string;
  bars?: "daily" | "weekly";
}): Promise<TickerResult> {
  const result: TickerResult = { ticker: params.ticker, status: "pending" };
  try {
    // Daily bars go to each preset (analyzeOneTicker resamples when weekly).
    const ohlc = cutOhlcAsOf(await loadOhlcData(params.ticker), params.asOf);
    const minOk = params.bars === "weekly" ? weeklySetupsOhlc(ohlc, holidayCalendarFor(params.ticker)).closes.length >= 104 : ohlc.closes.length >= 252;
    if (!minOk) { result.status = "skipped"; result.errorMsg = `only ${ohlc.closes.length} bars`; return result; }

    const presetKeys = Object.keys(params.presets);
    if (presetKeys.length === 0) { result.status = "skipped"; result.errorMsg = "no presets selected"; return result; }

    const perPreset: { preset: string; r: TickerResult }[] = [];
    for (const presetName of presetKeys) {
      const features = params.presets[presetName];
      const r = await analyzeOneTicker({ ...params, enabled: new Set(features), preFetched: ohlc as never });
      perPreset.push({ preset: presetName, r });
    }

    const valid = perPreset.filter(p => p.r.status === "ok" && Number.isFinite(p.r.median3M ?? NaN));
    result.consensus_totalPresets = perPreset.length;
    result.consensus_validPresets = valid.length;
    result.consensus_perPreset = perPreset.map(p => ({ preset: p.preset, n: p.r.matchN ?? 0, med1M: p.r.median1M ?? NaN, med3M: p.r.median3M ?? NaN, med6M: p.r.median6M ?? NaN, med1Y: p.r.median1Y ?? NaN }));

    if (valid.length === 0) { result.status = "skipped"; result.errorMsg = "no valid presets"; return result; }

    const weightedAvg = (vals: number[], ns: number[]): number => {
      let totalW = 0, sum = 0;
      for (let i = 0; i < vals.length; i++) { if (!Number.isFinite(vals[i])) continue; const w = Math.sqrt(ns[i] || 0); totalW += w; sum += vals[i] * w; }
      return totalW > 0 ? sum / totalW : NaN;
    };
    const stdArr = (arr: number[]): number => {
      const fin = arr.filter(Number.isFinite);
      if (fin.length < 2) return NaN;
      const m = fin.reduce((a, b) => a + b, 0) / fin.length;
      return Math.sqrt(fin.reduce((s, v) => s + (v - m) ** 2, 0) / (fin.length - 1));
    };

    const counts = valid.map(p => p.r.matchN ?? 0);
    const med1Ms = valid.map(p => p.r.median1M ?? NaN);
    const med3Ms = valid.map(p => p.r.median3M ?? NaN);
    const med6Ms = valid.map(p => p.r.median6M ?? NaN);
    const med1Ys = valid.map(p => p.r.median1Y ?? NaN);

    result.median1M = weightedAvg(med1Ms, counts);
    result.median3M = weightedAvg(med3Ms, counts);
    result.median6M = weightedAvg(med6Ms, counts);
    result.median1Y = weightedAvg(med1Ys, counts);
    result.consensus_sd1M = stdArr(med1Ms); result.consensus_sd3M = stdArr(med3Ms);
    result.consensus_sd6M = stdArr(med6Ms); result.consensus_sd1Y = stdArr(med1Ys);
    result.mean1M = weightedAvg(valid.map(p => p.r.mean1M ?? NaN), counts);
    result.mean3M = weightedAvg(valid.map(p => p.r.mean3M ?? NaN), counts);
    result.mean6M = weightedAvg(valid.map(p => p.r.mean6M ?? NaN), counts);
    result.mean1Y = weightedAvg(valid.map(p => p.r.mean1Y ?? NaN), counts);
    result.hitLong3M = weightedAvg(valid.map(p => p.r.hitLong3M ?? NaN), counts);
    result.hitShort3M = weightedAvg(valid.map(p => p.r.hitShort3M ?? NaN), counts);
    result.baseLong3M = weightedAvg(valid.map(p => p.r.baseLong3M ?? NaN), counts);
    result.baseShort3M = weightedAvg(valid.map(p => p.r.baseShort3M ?? NaN), counts);
    result.hitLong1M = weightedAvg(valid.map(p => p.r.hitLong1M ?? NaN), counts);
    result.hitShort1M = weightedAvg(valid.map(p => p.r.hitShort1M ?? NaN), counts);
    result.baseLong1M = weightedAvg(valid.map(p => p.r.baseLong1M ?? NaN), counts);
    result.baseShort1M = weightedAvg(valid.map(p => p.r.baseShort1M ?? NaN), counts);
    result.hitLong6M = weightedAvg(valid.map(p => p.r.hitLong6M ?? NaN), counts);
    result.hitShort6M = weightedAvg(valid.map(p => p.r.hitShort6M ?? NaN), counts);
    result.baseLong6M = weightedAvg(valid.map(p => p.r.baseLong6M ?? NaN), counts);
    result.baseShort6M = weightedAvg(valid.map(p => p.r.baseShort6M ?? NaN), counts);
    result.hitLong1Y = weightedAvg(valid.map(p => p.r.hitLong1Y ?? NaN), counts);
    result.hitShort1Y = weightedAvg(valid.map(p => p.r.hitShort1Y ?? NaN), counts);
    result.baseLong1Y = weightedAvg(valid.map(p => p.r.baseLong1Y ?? NaN), counts);
    result.baseShort1Y = weightedAvg(valid.map(p => p.r.baseShort1Y ?? NaN), counts);
    result.matchN = valid.reduce((s, p) => s + (p.r.matchN ?? 0), 0);
    result.baseN = valid.reduce((s, p) => s + (p.r.baseN ?? 0), 0);

    const longCount = med3Ms.filter(v => Number.isFinite(v) && v > 0).length;
    const shortCount = med3Ms.filter(v => Number.isFinite(v) && v < 0).length;
    const agreement = Math.max(longCount, shortCount) / med3Ms.length;
    const direction: "long" | "short" | "mixed" = longCount > shortCount ? "long" : shortCount > longCount ? "short" : "mixed";
    result.consensus_long3M = longCount; result.consensus_short3M = shortCount;
    result.consensus_agreement = agreement; result.consensus_direction = direction;

    const snr = Number.isFinite(result.consensus_sd3M) && result.consensus_sd3M! > 0 ? Math.abs(result.median3M ?? 0) / result.consensus_sd3M! : NaN;
    result.consensus_snr = snr;

    let verdict = "Mixed — no clear direction";
    if (direction !== "mixed") {
      if (agreement >= 0.8 && (snr >= 1 || !Number.isFinite(snr))) verdict = `Strong ${direction}`;
      else if (agreement >= 0.66) verdict = `Moderate ${direction}`;
      else if (agreement >= 0.55) verdict = `Weak ${direction}`;
      else verdict = `Mixed — ${direction} leaning`;
    }
    result.consensus_verdict = verdict;
    result.status = "ok";
    return result;
  } catch (err) {
    result.status = "error";
    result.errorMsg = err instanceof Error ? err.message : "error";
    return result;
  }
}

// ─── Horizon accessor ─────────────────────────────────────────────────────────

export function getHorizonStats(row: TickerResult, horizon: Horizon): HorizonStats {
  const map: Record<Horizon, HorizonStats> = {
    "1M": { med: row.median1M, mean: row.mean1M, p25: row.p25_1M, p75: row.p75_1M, hL: row.hitLong1M, hS: row.hitShort1M, bL: row.baseLong1M, bS: row.baseShort1M },
    "3M": { med: row.median3M, mean: row.mean3M, p25: row.p25_3M, p75: row.p75_3M, hL: row.hitLong3M, hS: row.hitShort3M, bL: row.baseLong3M, bS: row.baseShort3M },
    "6M": { med: row.median6M, mean: row.mean6M, p25: undefined, p75: undefined, hL: row.hitLong6M, hS: row.hitShort6M, bL: row.baseLong6M, bS: row.baseShort6M },
    "1Y": { med: row.median1Y, mean: row.mean1Y, p25: undefined, p75: undefined, hL: row.hitLong1Y, hS: row.hitShort1Y, bL: row.baseLong1Y, bS: row.baseShort1Y },
  };
  return map[horizon];
}

export function compositeScore(row: TickerResult, horizon: Horizon, consensus: boolean): number {
  const h = getHorizonStats(row, horizon);
  if (consensus) {
    if (!Number.isFinite(h.med ?? NaN)) return NaN;
    const n = row.matchN ?? 0;
    if (n <= 0) return NaN;
    const agreement = row.consensus_agreement ?? 0;
    const snr = row.consensus_snr;
    const snrFactor = Number.isFinite(snr) ? Math.min(2, Math.max(0, snr!)) : 1;
    return (h.med ?? 0) * Math.sqrt(n) * agreement * snrFactor;
  }
  if (!Number.isFinite(h.med ?? NaN) || !Number.isFinite(h.hL ?? NaN) || !row.matchN) return NaN;
  // Edge on the MEDIAN's side: an up-setup must also go up more often than
  // usual, a down-setup must go down more often than usual. Multiplying the
  // median by the long-side edge alone made a bearish setup (negative median ×
  // below-normal % up) score positive and land in "Top long setups". Mixed
  // evidence (median one way, frequency the other) scores 0.
  const med = h.med ?? 0;
  const sideEdge = med >= 0
    ? (h.hL ?? 0) - (h.bL ?? 50)
    : Number.isFinite(h.hS ?? NaN) ? (h.hS ?? 0) - (h.bS ?? 50) : (h.bL ?? 50) - (h.hL ?? 0);
  return med * Math.sqrt(row.matchN) * (Math.max(0, sideEdge) / 50);
}

// ─── The page's Run, moved out of its component ───────────────────────────────

/** SPY's dates and closes, the page's benchmark: none when SPY doesn't load (the page runs on). */
export async function loadSetupsBench(): Promise<{ benchDates: string[]; benchCloses: number[] }> {
  let benchDates: string[] = [], benchCloses: number[] = [];
  try {
    const spyData = await fetchOhlcSeries("SPY");
    benchDates = spyData.dates; benchCloses = spyData.closes;
  } catch { /**/ }
  return { benchDates, benchCloses };
}

export interface SetupsScreenRun {
  tickers: string[];
  consensusMode: boolean;
  enabled: Set<string>;
  presetsMap: Record<string, string[]>;
  algo: AlgoKey;
  algoParams: { n: number; dtwWindow: number; kernelH: number; regimeK: number };
  exclusion: number;
  asOf?: string;
  bars: "daily" | "weekly";
}

/** The page's Run: each name's search in batches (4 names at once with the consensus, else 6), in the universe's
 *  order. `cancelled` stops it between batches; `onBatchStart` and `onBatch` are the page's table and progress. */
export async function runSetupsScreen(
  run: SetupsScreenRun,
  bench: { benchDates: string[]; benchCloses: number[] },
  hooks: { cancelled?: () => boolean; onBatchStart?: (batch: string[]) => void; onBatch?: (batchResults: TickerResult[], done: number) => void } = {},
): Promise<TickerResult[]> {
  const { consensusMode, enabled: enabledFeatures, presetsMap, algo, algoParams, exclusion, asOf, bars: setupsBars } = run;
  const { benchDates, benchCloses } = bench;
  const BATCH = consensusMode ? 4 : 6;
  const queue = [...run.tickers];
  let done = 0;
  const all: TickerResult[] = [];

  while (queue.length > 0 && !hooks.cancelled?.()) {
    const batch = queue.splice(0, BATCH);
    hooks.onBatchStart?.(batch);
    const batchResults = await Promise.all(batch.map(ticker =>
      consensusMode
        ? analyzeConsensus({ ticker, benchDates, benchClosesArr: benchCloses, algo, algoParams, exclusion, presets: presetsMap, asOf: asOf || undefined, bars: setupsBars })
        : analyzeOneTicker({ ticker, benchDates, benchClosesArr: benchCloses, enabled: enabledFeatures, algo, algoParams, exclusion, asOf: asOf || undefined, bars: setupsBars })
    ));
    done += batchResults.length;
    all.push(...batchResults);
    hooks.onBatch?.(batchResults, done);
  }
  return all;
}

/** Each finished row with its composite at the horizon (the page's table and its top lists read these). */
export const withComposite = (results: TickerResult[], selectedHorizon: Horizon, consensusMode: boolean): TickerResult[] =>
  results.map(r => r.status === "ok" ? { ...r, composite: compositeScore(r, selectedHorizon, consensusMode) } : r);

/** The page's table order: finished rows by the column, a missing value last, then the rest as they came; a sort on
 *  status sorts the whole list. */
export function sortSetupsRows(filteredResults: TickerResult[], sortCol: string, sortDir: SortDir, selectedHorizon: Horizon): TickerResult[] {
  // Status sorts the WHOLE list (the ok/other split below intentionally
  // pins non-ok rows to the bottom for every other column).
  if (sortCol === "status") {
    return [...filteredResults].sort((a, b) =>
      sortDir === "asc" ? a.status.localeCompare(b.status) : b.status.localeCompare(a.status));
  }
  const ok = filteredResults.filter(r => r.status === "ok");
  const other = filteredResults.filter(r => r.status !== "ok");
  const getVal = (r: TickerResult): number | string => {
    const h = getHorizonStats(r, selectedHorizon);
    switch (sortCol) {
      case "ticker": return r.ticker;
      case "median": return h.med ?? NaN;
      case "mean": return h.mean ?? NaN;
      case "p25": return h.p25 ?? NaN;
      case "p75": return h.p75 ?? NaN;
      case "hitLong": return h.hL ?? NaN;
      case "hitLongEdge": return (h.hL ?? NaN) - (h.bL ?? NaN);
      case "hitShort": return h.hS ?? NaN;
      case "hitShortEdge": return (h.hS ?? NaN) - (h.bS ?? NaN);
      case "n": return r.matchN ?? NaN;
      case "composite": return r.composite ?? NaN;
      case "agreement": return r.consensus_agreement ?? NaN;
      case "dispersion": return (selectedHorizon === "1M" ? r.consensus_sd1M : selectedHorizon === "3M" ? r.consensus_sd3M : selectedHorizon === "6M" ? r.consensus_sd6M : r.consensus_sd1Y) ?? NaN;
      case "snr": return r.consensus_snr ?? NaN;
      case "validPresets": return r.consensus_validPresets ?? NaN;
      case "verdict": return r.consensus_verdict ?? "";
      default: return NaN;
    }
  };
  ok.sort((a, b) => {
    const va = getVal(a), vb = getVal(b);
    if (typeof va === "string" && typeof vb === "string") return sortDir === "asc" ? va.localeCompare(vb) : vb.localeCompare(va);
    const na = typeof va === "number" ? va : NaN;
    const nb = typeof vb === "number" ? vb : NaN;
    if (!Number.isFinite(na) && !Number.isFinite(nb)) return 0;
    if (!Number.isFinite(na)) return 1;
    if (!Number.isFinite(nb)) return -1;
    return sortDir === "asc" ? na - nb : nb - na;
  });
  return [...ok, ...other];
}

/** The page's top lists: the ten finished names with the highest composite (long) or the lowest (short). */
export function topSetups(resultsWithComposite: TickerResult[], side: "long" | "short"): TickerResult[] {
  return side === "long"
    ? [...resultsWithComposite].filter(r => r.status === "ok" && Number.isFinite(r.composite ?? NaN)).sort((a, b) => (b.composite ?? -Infinity) - (a.composite ?? -Infinity)).slice(0, 10)
    : [...resultsWithComposite].filter(r => r.status === "ok" && Number.isFinite(r.composite ?? NaN)).sort((a, b) => (a.composite ?? Infinity) - (b.composite ?? Infinity)).slice(0, 10);
}

// Result rows hold NaN in their stat slots when a horizon had no data; JSON
// round-trips NaN as null. Put NaN back on restore so compositeScore / the
// `?? NaN` guards see the same shape a live run produces (a null baseLong
// would otherwise fall into the `?? 50` default and change the composite).
export const SETUPS_NON_NUMERIC_KEYS = new Set([
  "ticker", "status", "errorMsg", "consensus_direction", "consensus_verdict", "consensus_perPreset",
]);
export const SETUPS_STATUSES = new Set(["pending", "running", "ok", "skipped", "error"]);
export function reviveSetupsRow(r: any): TickerResult {
  const out: any = { ...r };
  for (const k of Object.keys(out)) if (out[k] === null && !SETUPS_NON_NUMERIC_KEYS.has(k)) out[k] = NaN;
  if (Array.isArray(out.consensus_perPreset)) {
    out.consensus_perPreset = out.consensus_perPreset.map((p: any) => ({
      ...p,
      med1M: p?.med1M ?? NaN, med3M: p?.med3M ?? NaN, med6M: p?.med6M ?? NaN, med1Y: p?.med1Y ?? NaN,
    }));
  }
  return out as TickerResult;
}

// ─── Column filters (main results table) ──────────────────────────────────────
// Returns / hit rates / edges are already in % / pp; Agreement is a 0–1
// fraction shown as % → ×100. Horizon-dependent getters follow the selected
// horizon, mirroring the cells.
export const STATUS_LABEL: Record<TickerResult["status"], string> = { pending: "queued", running: "running", ok: "ok", skipped: "skipped", error: "error" };
export const fin = (v: number | undefined) => (Number.isFinite(v ?? NaN) ? (v as number) : null);
export function setupsColumns(horizon: Horizon, consensus: boolean): FilterColumn<TickerResult>[] {
  // Only columns currently rendered — filters on hidden columns are kept but ignored.
  const hidden = new Set(consensus ? ["mean", "p25", "p75", "n"] : ["agreement", "dispersion", "snr", "validPresets", "verdict"]);
  if (horizon === "6M" || horizon === "1Y") { hidden.add("p25"); hidden.add("p75"); }
  return allSetupsColumns(horizon, consensus).filter((c) => !hidden.has(c.key));
}
// Plain-English headers + hover definitions (docs/plain-english-headers-plan.md §E9).
// ONE catalog for the main-table <th>, the Top long/short lists and the filter
// labels. Keys are the persisted sort/filter keys and never change.
// NOTE: Agreement and SNR are always computed from the 3M medians (analyzeConsensus),
// whatever horizon is selected — the headers say so.
export function setupsColHead(key: string, horizon: Horizon, consensus: boolean): { label: string; hint: Hint } {
  const H = horizon;
  switch (key) {
    case "ticker": return { label: "Ticker", hint: { does: "The name screened. Click an ok row to open it in Similar Setups." } };
    case "composite": return consensus
      ? { label: `Setup score ${H}`, hint: { does: `Consensus score: median fwd ${H} × √matches × preset agreement (3M) × signal ÷ noise (3M, capped at 2).`, read: "Positive = past setups like today's went up; negative = down. Bigger = stronger and better agreed." } }
      : { label: `Setup score ${H}`, hint: { does: `Median fwd ${H} × √matches × (how much more often than normal the setup moved the median's way) ÷ 50.`, read: "Positive = past setups like today's went up, and up more often than usual; negative = down, and down more often than usual.", note: "0 when the median and the frequency disagree (e.g. median up but up less often than normal)." } };
    case "median": return { label: `Median fwd ${H} %`, hint: { does: `Weighted median return ${H} after the matched past setups.${consensus ? " Consensus: √matches-weighted average of each preset's median." : ""}` } };
    case "mean": return { label: `Avg fwd ${H} %`, hint: { does: `Weighted average return ${H} after the matched past setups.` } };
    case "p25": return { label: `Bad case ${H} %`, hint: { does: `25th percentile of the ${H} forward returns of the matches: a quarter did worse.` } };
    case "p75": return { label: `Good case ${H} %`, hint: { does: `75th percentile of the ${H} forward returns of the matches: a quarter did better.` } };
    case "hitLong": return { label: `% up ${H}`, hint: { does: `Weighted share of matched setups followed by a positive ${H} return.` } };
    case "hitLongEdge": return { label: `% up vs normal ${H} (pp)`, hint: { does: `% up ${H} minus the share of ALL past days (this name) followed by a positive ${H} return.`, read: "Positive = the setup went up more often than an ordinary day." } };
    case "hitShort": return { label: `% down ${H}`, hint: { does: `Weighted share of matched setups followed by a negative ${H} return.` } };
    case "hitShortEdge": return { label: `% down vs normal ${H} (pp)`, hint: { does: `% down ${H} minus the share of ALL past days (this name) followed by a negative ${H} return.`, read: "Positive = the setup fell more often than an ordinary day (green = good for a short)." } };
    case "agreement": return { label: "Preset agreement (3M) %", hint: { does: "Share of the valid presets whose 3M median points the majority's way.", read: "Always 3M, whatever horizon is selected. 100% = every preset agrees." } };
    case "dispersion": return { label: `Spread across presets ${H} (pp)`, hint: { does: `Standard deviation of the presets' median fwd ${H} returns, in percentage points.`, read: "Small = the presets tell the same story." } };
    case "snr": return { label: "Signal ÷ noise (3M)", hint: { does: "|3M median| ÷ the spread of the presets' 3M medians.", read: "Always 3M, whatever horizon is selected. Above 1 = the call is bigger than the disagreement." } };
    case "validPresets": return { label: "Valid presets", hint: { does: "Presets that found enough matches, of those selected." } };
    case "n": return { label: "Matches", hint: { does: "Past setups matched to today's (after the exclusion window)." } };
    case "verdict": return { label: "Verdict", hint: { does: "Consensus call from preset agreement (3M) and signal ÷ noise: Strong ≥ 80% agree with SNR ≥ 1; Moderate ≥ 66%; Weak ≥ 55%; else Mixed." } };
    case "status": return { label: "Status", hint: { does: "Run status for the name: queued, running, ok, skipped (hover for the reason) or error." } };
    default: return { label: key, hint: { does: key } };
  }
}

export function allSetupsColumns(horizon: Horizon, consensus = false): FilterColumn<TickerResult>[] {
  const L = (k: string) => setupsColHead(k, horizon, consensus).label;
  const h = (r: TickerResult) => getHorizonStats(r, horizon);
  const sd = (r: TickerResult) => (horizon === "1M" ? r.consensus_sd1M : horizon === "3M" ? r.consensus_sd3M : horizon === "6M" ? r.consensus_sd6M : r.consensus_sd1Y);
  return [
    { key: "ticker", type: "text", label: L("ticker"), get: (r) => r.ticker },
    { key: "composite", type: "num", label: L("composite"), get: (r) => fin(r.composite) },
    { key: "median", type: "num", label: L("median"), get: (r) => fin(h(r).med) },
    { key: "mean", type: "num", label: L("mean"), get: (r) => fin(h(r).mean) },
    { key: "p25", type: "num", label: L("p25"), get: (r) => fin(h(r).p25) },
    { key: "p75", type: "num", label: L("p75"), get: (r) => fin(h(r).p75) },
    { key: "hitLong", type: "num", label: L("hitLong"), get: (r) => fin(h(r).hL) },
    { key: "hitLongEdge", type: "num", label: L("hitLongEdge"), get: (r) => fin((h(r).hL ?? NaN) - (h(r).bL ?? NaN)) },
    { key: "hitShort", type: "num", label: L("hitShort"), get: (r) => fin(h(r).hS) },
    { key: "hitShortEdge", type: "num", label: L("hitShortEdge"), get: (r) => fin((h(r).hS ?? NaN) - (h(r).bS ?? NaN)) },
    { key: "agreement", type: "num", label: L("agreement"), get: (r) => (Number.isFinite(r.consensus_agreement ?? NaN) ? Math.round(r.consensus_agreement! * 100) : null) },
    { key: "dispersion", type: "num", label: L("dispersion"), get: (r) => fin(sd(r)) },
    { key: "snr", type: "num", label: L("snr"), get: (r) => fin(r.consensus_snr) },
    { key: "validPresets", type: "num", label: L("validPresets"), get: (r) => fin(r.consensus_validPresets) },
    { key: "n", type: "num", label: L("n"), get: (r) => fin(r.matchN) },
    { key: "verdict", type: "cat", label: L("verdict"), get: (r) => r.consensus_verdict || null },
    { key: "status", type: "cat", label: L("status"), get: (r) => STATUS_LABEL[r.status] ?? r.status },
  ];
}
