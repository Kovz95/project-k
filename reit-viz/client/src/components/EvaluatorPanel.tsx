// Reconstructed from recovered-bundle/EvaluatorPanel-BcObXxAZ.js on 2026-06-11
import { BarTime } from "@/components/BarTime";
import React from "react";
import {
  formatHitRate,
  hitRateColorClass,
  HORIZONS,
  fetchMetricSeries,
  fetchMacroSeriesBatch,
  buildSignalProfile,
  aggregateSignalProfiles,
} from "@/lib/signalUtils";
import { harsiCompute } from "@/lib/harsi";
import { tvaCompute } from "@/lib/tva";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { formatMetricDisplay, metricDecimals, isPercentMetric, fixedNoNegZero, getTickersCacheSync } from "@/lib/dataService";
import { fundamentalInfo } from "@/lib/metricCatalog";
import { groupMetricsByCategory } from "@/lib/metricCategories";
import MetricPicker from "@/components/MetricPicker";
import { buildBacktestResult, type SignalProfile, type SignalDetailRow, type HorizonRow, type BacktestResult } from "@/lib/backtestResult";
import { computeATRFromOHLC, computeMACD, computeRollingDrawdown, onSeries, smaSeries, stochSeries, wilderRSI } from "@/lib/engine/charts";
import { type DataPoint, type OhlcBar } from "@/lib/indicators";
import { barsFor, BARS_PER_YEAR, type BarMode } from "@shared/barMode";
import { Hinted, HintExplainer, hintTitle } from "@/components/Hinted";
import { ColHead } from "@/components/ColHead";
import { getHint } from "@/lib/hints/types";
import { optHeader, optFilterLabel } from "@/lib/optimizerColumns";
import { ValuationAsOfChip } from "@/components/ValuationAsOf";
import "@/lib/hints/evaluatorPanel"; // control hints (shared-eval-* catalog; registers on import)
export { buildBacktestResult, type SignalProfile, type SignalDetailRow, type HorizonRow, type BacktestResult };

// ---------------------------------------------------------------------------
// Column-filter persist keys. These panels mount on ~10 optimizer pages (and
// inline in result rows), so default keys are prefixed by the current route
// ("#/combo-optimizer" -> "combo-optimizer-..."); inline instances get a stable
// per-title suffix so several open at once never share state.
// ---------------------------------------------------------------------------
function routeSlug(): string {
  try {
    const raw = (window.location.hash || "").replace(/^#/, "").split("?")[0];
    const slug = raw.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase();
    return slug || "charts";
  } catch {
    return "page";
  }
}
function shortHash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PriceContext {
  prices: number[];
  highs?: number[] | null;
  lows?: number[] | null;
  volumes?: number[] | null;
  dates: string[];
  benchmarkPrices?: number[] | null;
  /** For pair mode — use legA ticker for fundamentals */
  mode?: string;
  pairLegA?: string | null;
  /** Bar size of `prices`; absent = inferred from the dates (an optimizer that evaluated on
   *  weekly / monthly bars passes those bars here; "hourly" = 7 bars per session, lib/hourlyBars). */
  bar?: EvalBar | null;
}

export interface FeatureContext {
  prices: number[];
  highs?: number[] | null;
  lows?: number[] | null;
  volumes?: number[] | null;
  dates: string[];
  benchmarkPrices?: number[] | null;
  fundamentals: Record<string, (number | null)[]>;
  macro: Record<string, (number | null)[]>;
  /** company the fundamentals were read for (pair mode: leg A) */
  fundTicker?: string;
  /** Bar size of `prices` (daily when absent). Features named in TIME ("1M return", "50d MA",
   *  "1Y high") convert to these bars; features named in bars (RSI(14), ATR(14)) don't. */
  bar?: EvalBar | null;
}

/** Bar sizes Hit Conditions reads: the shared D / W / M plus hourly (7 bars per session). */
export type EvalBar = BarMode | "hourly";
const HOURLY_BARS_PER_SESSION = 7;
/** An hourly axis label from lib/hourlyBars: "YYYY-MM-DD HH:MM" (New York). */
const HOURLY_LABEL_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

/** Weekly / monthly when the typical gap between bars says so (the median of up to 60 gaps);
 *  hourly when the axis carries bar times ("YYYY-MM-DD HH:MM", lib/hourlyBars). */
export function inferBarMode(dates: readonly string[]): EvalBar {
  if (dates.length && HOURLY_LABEL_RE.test(String(dates[dates.length - 1]))) return "hourly";
  const gaps: number[] = [];
  for (let k = Math.max(1, dates.length - 60); k < dates.length; k++) {
    const a = Date.parse(String(dates[k - 1]).slice(0, 10)), b = Date.parse(String(dates[k]).slice(0, 10));
    if (Number.isFinite(a) && Number.isFinite(b) && b > a) gaps.push((b - a) / 86400000);
  }
  if (gaps.length < 3) return "daily";
  gaps.sort((x, y) => x - y);
  const med = gaps[gaps.length >> 1];
  return med >= 20 ? "monthly" : med >= 5 ? "weekly" : "daily";
}
const barOf = (ctx: FeatureContext): BarMode => (ctx.bar === "weekly" || ctx.bar === "monthly" ? ctx.bar : "daily");
/** A trading-day window in the context's bars (21 → 4 weekly / 1 monthly / 147 hourly). */
const bw = (ctx: FeatureContext, days: number): number =>
  ctx.bar === "hourly" ? Math.max(1, Math.round(days * HOURLY_BARS_PER_SESSION)) : barsFor(days, barOf(ctx));
/** Bars per year of the context, for annualising (hourly: 252 sessions × 7). */
const barsPerYear = (ctx: FeatureContext): number =>
  ctx.bar === "hourly" ? BARS_PER_YEAR.daily * HOURLY_BARS_PER_SESSION : BARS_PER_YEAR[barOf(ctx)];

// ── User-added features: parsed fundamentals of the evaluated company ──
// One persisted list for every host page (ROC, MA Crossover, Oscillators…):
// metric names ("DLR · NOI margin (Q)", transforms too) that become features
// read like the built-in fundamentals (last print carried forward).
const EXTRA_FEATURES_KEY = "reit-viz:evaluator:extra-metrics-v1";
let extraFeatureMetrics: string[] | null = null;
const extraListeners = new Set<() => void>();
function readExtraFeatureMetrics(): string[] {
  if (extraFeatureMetrics) return extraFeatureMetrics;
  try {
    const raw = localStorage.getItem(EXTRA_FEATURES_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    extraFeatureMetrics = Array.isArray(arr) ? arr.filter((m) => typeof m === "string") : [];
  } catch { extraFeatureMetrics = []; }
  return extraFeatureMetrics!;
}
function setExtraFeatureMetrics(next: string[]): void {
  extraFeatureMetrics = next;
  try { localStorage.setItem(EXTRA_FEATURES_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  for (const l of extraListeners) l();
}
export function useExtraFeatureMetrics(): string[] {
  return React.useSyncExternalStore(
    (cb) => { extraListeners.add(cb); return () => { extraListeners.delete(cb); }; },
    readExtraFeatureMetrics,
    readExtraFeatureMetrics,
  );
}
export const addExtraFeatureMetric = (m: string) => { const cur = readExtraFeatureMetrics(); if (m && !cur.includes(m)) setExtraFeatureMetrics([...cur, m]); };
export const removeExtraFeatureMetric = (m: string) => setExtraFeatureMetrics(readExtraFeatureMetrics().filter((x) => x !== m));
/** FeatureDefs for the user-added metrics (ids "x:<metric>"). A quarterly /
 *  annual print is carried up to ~400 bars so FY series still resolve. */
export function extraFeatureDefs(metrics: string[]): FeatureDef[] {
  return metrics.map((m) => ({
    id: `x:${m}`,
    label: m.includes(" · ") ? m.slice(m.indexOf(" · ") + 3) : m,
    description: `${m} — latest print at the signal date`,
    category: "fundamentals",
    format: "num",
    decimals: 2,
    metric: m,
    compute: (ctx, i) => lastFundamental(ctx.fundamentals[m], i, 400),
  }));
}

export interface FeatureDef {
  id: string;
  label: string;
  description: string;
  category: string;
  // pct = stored decimal (0.05 → 5%); pp = already in percent (FRED rates: 4.25 → 4.25%)
  format: "pct" | "pp" | "bp" | "z" | "ratio" | "num";
  decimals: number;
  /** Workbook metric whose value this feature IS (read via getMetricSeries, so
   *  already in display units). Set → cells use the shared metric formatter. */
  metric?: string;
  compute: (ctx: FeatureContext, idx: number) => number | null;
}

export interface FilterRule {
  featureId: string;
  op: ">" | "<" | ">=" | "<=";
  threshold: number;
}





export interface FeatureAnalysisRow {
  feature: {
    id: string;
    label: string;
    description: string;
    category: string;
    format: string;
    decimals: number;
    metric?: string;
  };
  hitValues: number[];
  missValues: number[];
  hitN: number;
  missN: number;
  hitMedian: number;
  missMedian: number;
  hitP25: number;
  hitP75: number;
  missP25: number;
  missP75: number;
  medianSpread: number;
  cohensD: number;
  ks: number;
  ksPVal: number;
  auc: number;
  separationScore: number;
}

export interface HitConditionsAnalysis {
  totalSignals: number;
  hitCount: number;
  missCount: number;
  rows: FeatureAnalysisRow[];
  qValues: Record<string, number>;
}

export interface FilteredStats {
  retained: number;
  dropped: number;
  hitRate: number;
  baseHitRate: number;
  lift: number;
  retainedHits: number;
  retainedMisses: number;
}

// ---------------------------------------------------------------------------
// Rolling math helpers
// ---------------------------------------------------------------------------

// The SMA under "% from SMA" is Charts' (the engine's, through lib/engine/charts), computed once per series and period.
const smaCache = new WeakMap<number[], Map<number, (number | null)[]>>();
function rollingMean(prices: number[], i: number, n: number): number | null {
  let byPeriod = smaCache.get(prices);
  if (!byPeriod) smaCache.set(prices, (byPeriod = new Map()));
  let series = byPeriod.get(n);
  if (!series) byPeriod.set(n, (series = smaSeries(prices, n)));
  return series[i] ?? null;
}

function rollingVolRaw(prices: number[], i: number, n: number): number | null {
  if (i < n) return null;
  const rets: number[] = [];
  for (let k = i - n + 1; k <= i; k++) {
    const prev = prices[k - 1];
    const cur = prices[k];
    if (!(prev > 0) || !Number.isFinite(cur)) return null;
    rets.push((cur - prev) / prev);
  }
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) * (b - mean), 0) / rets.length;
  return Math.sqrt(variance);
}

function rollingVolAnnualized(prices: number[], i: number, n: number, perYear = 252): number | null {
  const v = rollingVolRaw(prices, i, n);
  return v === null ? null : v * Math.sqrt(perYear);
}

// Wilder RSI, the same series as the chart's RSI pane (this used to be a plain
// average of the last `period` changes, which read up to ~60 points apart).
const rsiCache = new WeakMap<number[], Map<number, (number | null)[]>>();
function rsi(prices: number[], i: number, period = 14): number | null {
  let byPeriod = rsiCache.get(prices);
  if (!byPeriod) rsiCache.set(prices, (byPeriod = new Map()));
  let series = byPeriod.get(period);
  if (!series) byPeriod.set(period, (series = wilderRSI(prices, period)));
  return series[i] ?? null;
}

/** The index runs [from, to) over which `ok` holds. */
function finiteRuns(n: number, ok: (k: number) => boolean): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  let start = -1;
  for (let k = 0; k <= n; k++) {
    if (k < n && ok(k)) {
      if (start < 0) start = k;
    } else if (start >= 0) {
      runs.push([start, k]);
      start = -1;
    }
  }
  return runs;
}

// ATR and MACD are Charts' own (lib/indicators: Wilder's ATR; MACD on EMAs seeded
// with their SMA), so these columns read what Charts' panes draw and the alert
// engine computes. ATR used to be a plain average of the last 14 true ranges (about
// 14% off), and MACD skipped bars 12–25 of its fast EMA. A gap (a missing value)
// starts them again after it, as a new chart would.
const atrCache = new WeakMap<number[], { closes: number[]; lows: number[]; byPeriod: Map<number, (number | null)[]> }>();
function atr(
  closes: number[],
  highs: number[],
  lows: number[],
  i: number,
  period = 14
): number | null {
  let memo = atrCache.get(highs);
  if (!memo || memo.closes !== closes || memo.lows !== lows) {
    atrCache.set(highs, (memo = { closes, lows, byPeriod: new Map() }));
  }
  let series = memo.byPeriod.get(period);
  if (!series) {
    const out = new Array<number | null>(closes.length).fill(null);
    const ok = (k: number) => Number.isFinite(closes[k]) && Number.isFinite(highs[k]) && Number.isFinite(lows[k]);
    for (const [from, to] of finiteRuns(closes.length, ok)) {
      const bars: OhlcBar[] = [];
      for (let k = from; k < to; k++) bars.push({ time: String(k), open: closes[k], high: highs[k], low: lows[k], close: closes[k] });
      for (const p of computeATRFromOHLC(bars, period)) out[Number(p.time)] = p.value;
    }
    memo.byPeriod.set(period, (series = out));
  }
  return series[i] ?? null;
}

const macdCache = new WeakMap<number[], (number | null)[]>();
function macdHistogram(prices: number[], i: number): number | null {
  let series = macdCache.get(prices);
  if (!series) {
    const out = new Array<number | null>(prices.length).fill(null);
    for (const [from, to] of finiteRuns(prices.length, (k) => Number.isFinite(prices[k]))) {
      const data: DataPoint[] = [];
      for (let k = from; k < to; k++) data.push({ time: String(k), value: prices[k] });
      for (const p of computeMACD(data, 12, 26, 9).histogram) out[Number(p.time)] = p.value;
    }
    macdCache.set(prices, (series = out));
  }
  return series[i] ?? null;
}

// Stochastic %K is Charts' raw %K (the engine's): no reading where the range hasn't moved (E1), where this read 50.
const stochCache = new WeakMap<number[], { lows: number[]; closes: number[]; byPeriod: Map<number, (number | null)[]> }>();
function stochK(
  highs: number[],
  lows: number[],
  closes: number[],
  i: number,
  period = 14
): number | null {
  let memo = stochCache.get(highs);
  if (!memo || memo.lows !== lows || memo.closes !== closes) stochCache.set(highs, (memo = { lows, closes, byPeriod: new Map() }));
  let k = memo.byPeriod.get(period);
  if (!k) memo.byPeriod.set(period, (k = stochSeries(highs, lows, closes, period, 3, 1).k));
  return k[i] ?? null;
}

// Drawdown from the window's high, as a fraction: Charts' Drawdown (the engine's drawdown, in percent), computed once
// per series and window.
const drawdownCache = new WeakMap<number[], Map<number, (number | null)[]>>();
function drawdownFromHigh(prices: number[], i: number, n: number): number | null {
  let byWindow = drawdownCache.get(prices);
  if (!byWindow) drawdownCache.set(prices, (byWindow = new Map()));
  let dd = byWindow.get(n);
  if (!dd) byWindow.set(n, (dd = onSeries(prices, (bars) => computeRollingDrawdown(bars, n)).map((v) => (v == null ? null : v / 100))));
  // Charts' drawdown reads the window so far before it fills; this feature starts at a full window, as it always has.
  return i < n - 1 ? null : dd[i] ?? null;
}

function lastFundamental(
  arr: (number | null)[] | undefined,
  i: number,
  lookback = 252
): number | null {
  if (!arr) return null;
  const start = Math.max(0, i - lookback);
  for (let k = i; k >= start; k--) {
    const v = arr[k];
    if (v != null && Number.isFinite(v)) return v;
  }
  return null;
}

function fundamentalChange(
  arr: (number | null)[] | undefined,
  i: number,
  n: number
): number | null {
  const cur = lastFundamental(arr, i);
  const prev = lastFundamental(arr, i - n);
  return cur === null || prev === null ? null : cur - prev;
}

function rollingFundamentalZScore(
  arr: (number | null)[] | undefined,
  i: number,
  n: number
): number | null {
  if (!arr) return null;
  const start = Math.max(0, i - n + 1);
  const vals: number[] = [];
  for (let k = start; k <= i; k++) {
    const v = arr[k];
    if (v != null && Number.isFinite(v)) vals.push(v);
  }
  if (vals.length < Math.max(20, n / 4)) return null;
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const variance = vals.reduce((a, b) => a + (b - mean) * (b - mean), 0) / vals.length;
  const sd = Math.sqrt(variance);
  if (!(sd > 0)) return null;
  const cur = lastFundamental(arr, i);
  return cur === null ? null : (cur - mean) / sd;
}

function priceReturn(prices: number[], i: number, n: number): number | null {
  const prev = prices[i - n];
  const cur = prices[i];
  return !(prev > 0) || !Number.isFinite(cur) ? null : cur / prev - 1;
}

function distFromSma(prices: number[], i: number, n: number): number | null {
  const sma = rollingMean(prices, i, n);
  return sma === null || !(sma > 0) || !Number.isFinite(prices[i]) ? null : prices[i] / sma - 1;
}

// ---------------------------------------------------------------------------
// HARSI / TVA caches
// ---------------------------------------------------------------------------

const harsiCache = new WeakMap<number[], ReturnType<typeof harsiCompute> | null>();
const tvaCache = new WeakMap<number[], ReturnType<typeof tvaCompute> | null>();

function getHarsi(ctx: FeatureContext): ReturnType<typeof harsiCompute> | null {
  const cached = harsiCache.get(ctx.prices);
  if (cached !== undefined) return cached;
  if (!ctx.highs || !ctx.lows || ctx.highs.length !== ctx.prices.length) {
    harsiCache.set(ctx.prices, null);
    return null;
  }
  try {
    const result = harsiCompute(ctx.prices, ctx.highs, ctx.lows, {
      candleLength: 14,
      candleSmoothing: 1,
      rsiLength: 7,
      rsiSmoothed: true,
      stochLength: 14,
      smoothK: 3,
      smoothD: 3,
      stochFit: 80,
    });
    harsiCache.set(ctx.prices, result);
    return result;
  } catch {
    harsiCache.set(ctx.prices, null);
    return null;
  }
}

function getTva(ctx: FeatureContext): ReturnType<typeof tvaCompute> | null {
  const cached = tvaCache.get(ctx.prices);
  if (cached !== undefined) return cached;
  if (!ctx.volumes || ctx.volumes.length !== ctx.prices.length) {
    tvaCache.set(ctx.prices, null);
    return null;
  }
  let validCount = 0;
  for (let k = 0; k < ctx.volumes.length; k++) {
    if (Number.isFinite(ctx.volumes[k]) && ctx.volumes[k]! > 0) {
      validCount++;
      if (validCount >= 30) break;
    }
  }
  if (validCount < 30) {
    tvaCache.set(ctx.prices, null);
    return null;
  }
  try {
    const result = tvaCompute(ctx.prices, ctx.volumes as number[], 15, 3, 5);
    tvaCache.set(ctx.prices, result);
    return result;
  } catch {
    tvaCache.set(ctx.prices, null);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Color flip recency helper
// ---------------------------------------------------------------------------

function colorFlipRecency(
  signalArr: (number | null)[],
  i: number,
  lookback: number
): number | null {
  if (!signalArr || i < 1 || i >= signalArr.length) return null;
  const cur = signalArr[i];
  const sign = (v: number | null | undefined): number => {
    if (v == null || !Number.isFinite(v as number)) return 0;
    const n = v as number;
    return n > 0 ? 1 : n < 0 ? -1 : 0;
  };
  const curSign = sign(cur);
  if (curSign === 0) return null;
  const start = Math.max(0, i - lookback);
  for (let k = i - 1; k >= start; k--) {
    const s = sign(signalArr[k]);
    if (s !== 0 && s !== curSign) return i - k;
  }
  return lookback + 1;
}

// ---------------------------------------------------------------------------
// Feature definitions (35 features across 6 categories)
// ---------------------------------------------------------------------------

const FEATURES: FeatureDef[] = [
  {
    id: "ret_1m",
    label: "Trailing 1M return",
    description: "Price change over the last 21 trading days",
    category: "price-action",
    format: "pct",
    decimals: 1,
    compute: (ctx, i) => priceReturn(ctx.prices, i, bw(ctx, 21)),
  },
  {
    id: "ret_3m",
    label: "Trailing 3M return",
    description: "Price change over the last 63 trading days",
    category: "price-action",
    format: "pct",
    decimals: 1,
    compute: (ctx, i) => priceReturn(ctx.prices, i, bw(ctx, 63)),
  },
  {
    id: "ret_6m",
    label: "Trailing 6M return",
    description: "Price change over the last 126 trading days",
    category: "price-action",
    format: "pct",
    decimals: 1,
    compute: (ctx, i) => priceReturn(ctx.prices, i, bw(ctx, 126)),
  },
  {
    id: "ret_1y",
    label: "Trailing 1Y return",
    description: "Price change over the last 252 trading days",
    category: "price-action",
    format: "pct",
    decimals: 1,
    compute: (ctx, i) => priceReturn(ctx.prices, i, bw(ctx, 252)),
  },
  {
    id: "rv_21",
    label: "Realized vol 1M (annualized)",
    description: "Std dev of daily returns over last 21 days, * sqrt(252)",
    category: "price-action",
    format: "pct",
    decimals: 1,
    compute: (ctx, i) => rollingVolAnnualized(ctx.prices, i, Math.max(2, bw(ctx, 21)), barsPerYear(ctx)),
  },
  {
    id: "rv_63",
    label: "Realized vol 3M (annualized)",
    description: "Std dev of daily returns over last 63 days, * sqrt(252)",
    category: "price-action",
    format: "pct",
    decimals: 1,
    compute: (ctx, i) => rollingVolAnnualized(ctx.prices, i, Math.max(2, bw(ctx, 63)), barsPerYear(ctx)),
  },
  {
    id: "dist_50d",
    label: "Distance from 50d MA",
    description: "(price / 50d-SMA) - 1",
    category: "price-action",
    format: "pct",
    decimals: 1,
    compute: (ctx, i) => distFromSma(ctx.prices, i, bw(ctx, 50)),
  },
  {
    id: "dist_200d",
    label: "Distance from 200d MA",
    description: "(price / 200d-SMA) - 1",
    category: "price-action",
    format: "pct",
    decimals: 1,
    compute: (ctx, i) => distFromSma(ctx.prices, i, bw(ctx, 200)),
  },
  {
    id: "dd_252",
    label: "Drawdown from 1Y high",
    description: "(price - max(price, 252 bars)) / max",
    category: "price-action",
    format: "pct",
    decimals: 1,
    compute: (ctx, i) => drawdownFromHigh(ctx.prices, i, bw(ctx, 252)),
  },
  {
    id: "rsi_14",
    label: "RSI(14)",
    description: "Wilder RSI over 14 bars (same as the chart's RSI pane)",
    category: "technical",
    format: "num",
    decimals: 1,
    compute: (ctx, i) => rsi(ctx.prices, i, 14),
  },
  {
    id: "atr_14_pct",
    label: "ATR(14) / price",
    description: "Average True Range as % of price",
    category: "technical",
    format: "pct",
    decimals: 2,
    compute: (ctx, i) => {
      if (!ctx.highs || !ctx.lows) return null;
      const atrVal = atr(ctx.prices, ctx.highs, ctx.lows, i, 14);
      return atrVal === null || !(ctx.prices[i] > 0) ? null : atrVal / ctx.prices[i];
    },
  },
  {
    id: "macd_hist",
    label: "MACD histogram",
    description: "MACD(12,26) − signal(9), in price units",
    category: "technical",
    format: "num",
    decimals: 3,
    compute: (ctx, i) => macdHistogram(ctx.prices, i),
  },
  {
    id: "stoch_k_14",
    label: "Stochastic %K(14)",
    description: "Position of close in 14-bar high-low range, 0-100",
    category: "technical",
    format: "num",
    decimals: 1,
    compute: (ctx, i) =>
      !ctx.highs || !ctx.lows ? null : stochK(ctx.highs, ctx.lows, ctx.prices, i, 14),
  },
  {
    id: "harsi_color",
    label: "HARSI candle color (+1 green / −1 red)",
    description:
      "Sign of HARSI haClose − haOpen at signal bar (defaults: candle 14, smoothing 1).",
    category: "technical",
    format: "num",
    decimals: 0,
    compute: (ctx, i) => {
      const h = getHarsi(ctx);
      if (!h) return null;
      const haClose = h.haClose[i];
      const haOpen = h.haOpen[i];
      if (haClose === null || haOpen === null) return null;
      const diff = haClose - haOpen;
      return Number.isFinite(diff) ? (diff > 0 ? 1 : diff < 0 ? -1 : 0) : null;
    },
  },
  {
    id: "harsi_color_flip_recency",
    label: "HARSI color flip recency (bars)",
    description:
      "Bars since the last green↔red color flip (sign change of haClose−haOpen). Lookback 60 bars; 61 = no flip in window. Low value = recent flip.",
    category: "technical",
    format: "num",
    decimals: 0,
    compute: (ctx, i) => {
      const h = getHarsi(ctx);
      if (!h) return null;
      const diffArr: (number | null)[] = new Array(i + 1);
      for (let k = Math.max(0, i - 60); k <= i; k++) {
        const haClose = h.haClose[k];
        const haOpen = h.haOpen[k];
        diffArr[k] = haClose !== null && haOpen !== null ? haClose - haOpen : null;
      }
      return colorFlipRecency(diffArr, i, 60);
    },
  },
  {
    id: "tva_os_sign",
    label: "TVA regime (+1 bull / −1 bear)",
    description:
      "Sign of TVA oscillator os = WMA(close,15) − SMA(close,15). Requires volumes; null without them.",
    category: "technical",
    format: "num",
    decimals: 0,
    compute: (ctx, i) => {
      const t = getTva(ctx);
      if (!t) return null;
      const os = t.os[i];
      return os == null || !Number.isFinite(os) ? null : os > 0 ? 1 : os < 0 ? -1 : 0;
    },
  },
  {
    id: "tva_regime_flip_recency",
    label: "TVA regime flip recency (bars)",
    description:
      "Bars since the last TVA regime shift (sign change of os). Lookback 60 bars; 61 = no flip in window. Low value = recent regime change. Requires volumes.",
    category: "technical",
    format: "num",
    decimals: 0,
    compute: (ctx, i) => {
      const t = getTva(ctx);
      return t ? colorFlipRecency(t.os as (number | null)[], i, 60) : null;
    },
  },
  {
    id: "p_ffo_fy2",
    label: "P/FFO FY2",
    description: "Forward FY2 price-to-FFO multiple",
    category: "valuation",
    format: "ratio",
    decimals: 1,
    metric: "P/FFO FY2",
    compute: (ctx, i) => lastFundamental(ctx.fundamentals["P/FFO FY2"], i),
  },
  {
    id: "ffo_yield_fy2",
    label: "FFO Yield FY2",
    description: "1 / P/FFO FY2",
    category: "valuation",
    format: "pct",
    decimals: 2,
    metric: "FFO Yield FY2",
    compute: (ctx, i) => lastFundamental(ctx.fundamentals["FFO Yield FY2"], i),
  },
  {
    id: "div_yield",
    label: "Dividend Yield",
    description: "Trailing dividend yield",
    category: "valuation",
    format: "pct",
    decimals: 2,
    metric: "Dividend Yield",
    compute: (ctx, i) => lastFundamental(ctx.fundamentals["Dividend Yield"], i),
  },
  {
    id: "ev_ebitda_fy2",
    label: "EV/EBITDA FY2",
    description: "Forward FY2 EV/EBITDA",
    category: "valuation",
    format: "ratio",
    decimals: 1,
    metric: "EV/EBITDA FY2",
    compute: (ctx, i) => lastFundamental(ctx.fundamentals["EV/EBITDA FY2"], i),
  },
  {
    id: "ev_ebitda_z_252",
    label: "EV/EBITDA z-score (1Y)",
    description: "z-score of EV/EBITDA FY2 vs trailing 252-bar window",
    category: "valuation",
    format: "z",
    decimals: 2,
    compute: (ctx, i) => rollingFundamentalZScore(ctx.fundamentals["EV/EBITDA FY2"], i, bw(ctx, 252)),
  },
  {
    id: "p_ffo_z_252",
    label: "P/FFO z-score (1Y)",
    description: "z-score of P/FFO FY2 vs trailing 252-bar window",
    category: "valuation",
    format: "z",
    decimals: 2,
    compute: (ctx, i) => rollingFundamentalZScore(ctx.fundamentals["P/FFO FY2"], i, bw(ctx, 252)),
  },
  {
    id: "off_52w_high",
    label: "% off 52wk High",
    description: "From workbook: percent off the trailing 52-week high",
    category: "valuation",
    format: "pct",
    decimals: 1,
    metric: "% off 52wk High",
    compute: (ctx, i) => lastFundamental(ctx.fundamentals["% off 52wk High"], i),
  },
  {
    id: "off_52w_low",
    label: "% off 52wk Low",
    description: "From workbook: percent off the trailing 52-week low",
    category: "valuation",
    format: "pct",
    decimals: 1,
    metric: "% off 52wk Low",
    compute: (ctx, i) => lastFundamental(ctx.fundamentals["% off 52wk Low"], i),
  },
  {
    id: "fy1_eps_growth",
    label: "FY1 EPS Growth",
    description: "Consensus FY1 EPS growth",
    category: "fundamentals",
    format: "pct",
    decimals: 1,
    metric: "FY1 EPS Growth",
    compute: (ctx, i) => lastFundamental(ctx.fundamentals["FY1 EPS Growth"], i),
  },
  {
    id: "fy2_ffo_growth",
    label: "FY2 FFO Growth",
    description: "Consensus FY2 FFO growth",
    category: "fundamentals",
    format: "pct",
    decimals: 1,
    metric: "FY2 FFO Growth",
    compute: (ctx, i) => lastFundamental(ctx.fundamentals["FY2 FFO Growth"], i),
  },
  {
    id: "ffo_fy2_3m_chg",
    label: "FFO FY2 3M revision",
    description: "Change in FFO FY2 estimate over last 63 bars",
    category: "fundamentals",
    format: "num",
    decimals: metricDecimals("FFO FY2"),
    compute: (ctx, i) => fundamentalChange(ctx.fundamentals["FFO FY2"], i, bw(ctx, 63)),
  },
  {
    id: "short_interest",
    label: "Short Interest %",
    description: "Short interest as % of float",
    category: "sentiment",
    format: "pct",
    decimals: 2,
    metric: "Short Interest%",
    compute: (ctx, i) => lastFundamental(ctx.fundamentals["Short Interest%"], i),
  },
  {
    id: "buy_minus_sell_ratings",
    label: "Buy − Sell ratings",
    description: "(Buy ratings − Sell ratings)",
    category: "sentiment",
    format: "num",
    decimals: 0,
    compute: (ctx, i) => {
      const buy = lastFundamental(ctx.fundamentals["Buy Ratings"], i);
      const sell = lastFundamental(ctx.fundamentals["Sell Ratings"], i);
      return buy === null || sell === null ? null : buy - sell;
    },
  },
  {
    id: "bull_minus_bear",
    label: "Bull% − Bear%",
    description: "AAII-style sentiment differential",
    category: "sentiment",
    format: "pct",
    decimals: 1,
    // Both legs share Bull%'s units (already display-scaled) — format as Bull%.
    metric: "Bull%",
    compute: (ctx, i) => {
      const bull = lastFundamental(ctx.fundamentals["Bull%"], i);
      const bear = lastFundamental(ctx.fundamentals["Bear%"], i);
      return bull === null || bear === null ? null : bull - bear;
    },
  },
  {
    id: "ust10",
    label: "10Y Treasury",
    description: "Constant-maturity 10Y yield (FRED DGS10)",
    category: "macro",
    format: "pp",
    decimals: 2,
    compute: (ctx, i) => lastFundamental(ctx.macro["DGS10"] as (number | null)[], i),
  },
  {
    id: "ust10_1m_chg",
    label: "10Y change over 1M",
    description: "Δ DGS10 over 21 trading days, in pp",
    category: "macro",
    format: "bp",
    decimals: 0,
    compute: (ctx, i) => {
      const chg = fundamentalChange(ctx.macro["DGS10"] as (number | null)[], i, bw(ctx, 21));
      return chg === null ? null : chg * 100;
    },
  },
  {
    id: "yc_2s10s",
    label: "2s10s spread",
    description: "DGS10 − DGS2 (FRED computed)",
    category: "macro",
    format: "pp",
    decimals: 2,
    compute: (ctx, i) =>
      lastFundamental(ctx.macro["SPREAD_10Y_2Y"] as (number | null)[], i),
  },
  {
    id: "ig_oas",
    label: "IG OAS",
    description: "BAML US IG corporate option-adjusted spread",
    category: "macro",
    format: "pp",
    decimals: 2,
    compute: (ctx, i) =>
      lastFundamental(ctx.macro["BAMLC0A0CM"] as (number | null)[], i),
  },
  {
    id: "hy_oas",
    label: "HY OAS",
    description: "BAML US HY corporate option-adjusted spread",
    category: "macro",
    format: "pp",
    decimals: 2,
    compute: (ctx, i) =>
      lastFundamental(ctx.macro["BAMLH0A0HYM2"] as (number | null)[], i),
  },
  {
    id: "vix",
    label: "VIX",
    description: "CBOE Volatility Index level",
    category: "macro",
    format: "num",
    decimals: 1,
    compute: (ctx, i) => lastFundamental(ctx.macro["VIXCLS"] as (number | null)[], i),
  },
  {
    id: "real_10y",
    label: "10Y real yield",
    description: "10Y TIPS yield (DFII10)",
    category: "macro",
    format: "pp",
    decimals: 2,
    compute: (ctx, i) => lastFundamental(ctx.macro["DFII10"] as (number | null)[], i),
  },
  {
    id: "breakeven_10y",
    label: "10Y breakeven",
    description: "10Y inflation breakeven (T10YIE)",
    category: "macro",
    format: "pp",
    decimals: 2,
    compute: (ctx, i) => lastFundamental(ctx.macro["T10YIE"] as (number | null)[], i),
  },
];

// ---------------------------------------------------------------------------
// Statistical helpers
// ---------------------------------------------------------------------------

function median(values: number[]): number {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return NaN;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function percentile(values: number[], p: number): number {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return NaN;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const frac = idx - lo;
  return sorted[lo + 1] !== undefined ? sorted[lo] + frac * (sorted[lo + 1] - sorted[lo]) : sorted[lo];
}

function ksStat(a: number[], b: number[]): number {
  const sa = a.filter(Number.isFinite).sort((x, y) => x - y);
  const sb = b.filter(Number.isFinite).sort((x, y) => x - y);
  if (sa.length === 0 || sb.length === 0) return 0;
  let i = 0;
  let j = 0;
  let maxD = 0;
  while (i < sa.length && j < sb.length) {
    const va = sa[i];
    const vb = sb[j];
    if (va <= vb) i++;
    else j++;
    const da = i / sa.length;
    const db = j / sb.length;
    const diff = Math.abs(da - db);
    if (diff > maxD) maxD = diff;
  }
  return maxD;
}

function ksPValue(d: number, n1: number, n2: number): number {
  if (n1 < 1 || n2 < 1) return 1;
  const n = (n1 * n2) / (n1 + n2);
  const lambda = (Math.sqrt(n) + 0.12 + 0.11 / Math.sqrt(n)) * d;
  let sum = 0;
  let prev = 0;
  let converged = false;
  for (let k = 1; k <= 100; k++) {
    const term = 2 * Math.pow(-1, k - 1) * Math.exp(-2 * k * k * lambda * lambda);
    sum += term;
    if (k > 1 && Math.abs(term) < 1e-10 && Math.abs(prev) < 1e-10) {
      converged = true;
      break;
    }
    prev = term;
  }
  if (!converged) sum = sum >= 0 ? sum : 0;
  if (sum < 0) sum = 0;
  if (sum > 1) sum = 1;
  return sum;
}

function auc(hits: number[], misses: number[]): number {
  const a = hits.filter(Number.isFinite);
  const b = misses.filter(Number.isFinite);
  if (a.length === 0 || b.length === 0) return 0.5;
  const all = a.map((x) => ({ x, g: 1 })).concat(b.map((x) => ({ x, g: 0 })));
  all.sort((u, v) => u.x - v.x);
  let pos = 0;
  let rankSum = 0;
  while (pos < all.length) {
    let end = pos;
    while (end + 1 < all.length && all[end + 1].x === all[pos].x) end++;
    const avgRank = (pos + end) / 2 + 1;
    for (let k = pos; k <= end; k++) {
      if (all[k].g === 1) rankSum += avgRank;
    }
    pos = end + 1;
  }
  return (rankSum - (a.length * (a.length + 1)) / 2) / (a.length * b.length);
}

function cohensD(a: number[], b: number[]): number {
  const na = a.filter(Number.isFinite);
  const nb = b.filter(Number.isFinite);
  if (na.length === 0 || nb.length === 0) return 0;
  const meanA = na.reduce((s, v) => s + v, 0) / na.length;
  const meanB = nb.reduce((s, v) => s + v, 0) / nb.length;
  const varA = na.reduce((s, v) => s + (v - meanA) * (v - meanA), 0) / na.length;
  const varB = nb.reduce((s, v) => s + (v - meanB) * (v - meanB), 0) / nb.length;
  const pooledSd = Math.sqrt((varA * na.length + varB * nb.length) / (na.length + nb.length));
  return pooledSd > 0 ? (meanA - meanB) / pooledSd : 0;
}

function bhCorrection(pValues: number[]): number[] {
  const n = pValues.length;
  const indexed = pValues.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const adjusted = new Array<number>(n);
  let runMin = 1;
  for (let k = indexed.length - 1; k >= 0; k--) {
    const { p, i } = indexed[k];
    const q = Math.min(runMin, (p * n) / (k + 1));
    adjusted[i] = q;
    runMin = q;
  }
  return adjusted;
}

// ---------------------------------------------------------------------------
// Core analysis functions
// ---------------------------------------------------------------------------

function analyzeHitConditions(params: {
  signals: SignalProfile[];
  horizon: string;
  useBand: boolean;
  context: FeatureContext;
  minSamples?: number;
  features?: FeatureDef[];
}): HitConditionsAnalysis {
  const features = params.features ?? FEATURES;
  const minSamples = params.minSamples ?? 5;
  const hits: SignalProfile[] = [];
  const misses: SignalProfile[] = [];
  for (const sig of params.signals) {
    if (sig.signalIdx === undefined) continue;
    const hit = params.useBand
      ? sig.hitBand?.[params.horizon]
      : sig.hitTarget[params.horizon];
    hit ? hits.push(sig) : misses.push(sig);
  }
  const rows: FeatureAnalysisRow[] = [];
  const rawPValues: number[] = [];

  for (const feat of features) {
    const hitVals: number[] = [];
    const missVals: number[] = [];
    for (const sig of hits) {
      const v = feat.compute(params.context, sig.signalIdx!);
      if (v !== null && Number.isFinite(v)) hitVals.push(v);
    }
    for (const sig of misses) {
      const v = feat.compute(params.context, sig.signalIdx!);
      if (v !== null && Number.isFinite(v)) missVals.push(v);
    }
    if (hitVals.length < minSamples || missVals.length < minSamples) continue;
    const hitMedian = median(hitVals);
    const missMedian = median(missVals);
    const ks = ksStat(hitVals, missVals);
    const ksPVal = ksPValue(ks, hitVals.length, missVals.length);
    const row: FeatureAnalysisRow = {
      feature: {
        id: feat.id,
        label: feat.label,
        description: feat.description,
        category: feat.category,
        format: feat.format,
        decimals: feat.decimals,
        metric: feat.metric,
      },
      hitValues: hitVals,
      missValues: missVals,
      hitN: hitVals.length,
      missN: missVals.length,
      hitMedian,
      missMedian,
      hitP25: percentile(hitVals, 0.25),
      hitP75: percentile(hitVals, 0.75),
      missP25: percentile(missVals, 0.25),
      missP75: percentile(missVals, 0.75),
      medianSpread: hitMedian - missMedian,
      cohensD: cohensD(hitVals, missVals),
      ks,
      ksPVal,
      auc: auc(hitVals, missVals),
      separationScore: ks * Math.sqrt(Math.min(hitVals.length, missVals.length)),
    };
    rows.push(row);
    rawPValues.push(ksPVal);
  }

  const qArr = bhCorrection(rawPValues);
  const qValues: Record<string, number> = {};
  rows.forEach((r, idx) => {
    qValues[r.feature.id] = qArr[idx];
  });
  rows.sort((a, b) => b.separationScore - a.separationScore);

  return {
    totalSignals: hits.length + misses.length,
    hitCount: hits.length,
    missCount: misses.length,
    rows,
    qValues,
  };
}

function aggregateFiltered(
  signals: SignalProfile[],
  horizon: string,
  useBand: boolean,
  filters: FilterRule[],
  context: FeatureContext,
  features: FeatureDef[] = FEATURES
): FilteredStats {
  const featMap = new Map(features.map((f) => [f.id, f]));
  let retained = 0;
  let retainedHits = 0;
  let retainedMisses = 0;
  let dropped = 0;
  let totalHits = 0;
  let total = 0;

  for (const sig of signals) {
    if (sig.signalIdx === undefined) continue;
    total++;
    const isHit = useBand ? sig.hitBand?.[horizon] : sig.hitTarget[horizon];
    if (isHit) totalHits++;
    let pass = true;
    for (const rule of filters) {
      const feat = featMap.get(rule.featureId);
      if (!feat) { pass = false; break; }
      const val = feat.compute(context, sig.signalIdx);
      if (val === null || !Number.isFinite(val)) { pass = false; break; }
      switch (rule.op) {
        case ">": if (!(val > rule.threshold)) pass = false; break;
        case "<": if (!(val < rule.threshold)) pass = false; break;
        case ">=": if (!(val >= rule.threshold)) pass = false; break;
        case "<=": if (!(val <= rule.threshold)) pass = false; break;
      }
      if (!pass) break;
    }
    if (pass) {
      retained++;
      isHit ? retainedHits++ : retainedMisses++;
    } else {
      dropped++;
    }
  }

  const hitRate = retained > 0 ? retainedHits / retained : 0;
  const baseHitRate = total > 0 ? totalHits / total : 0;
  return {
    retained,
    dropped,
    hitRate,
    baseHitRate,
    lift: baseHitRate > 0 ? hitRate / baseHitRate : 0,
    retainedHits,
    retainedMisses,
  };
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

function formatValue(
  val: number | null | undefined,
  format: string,
  decimals = 1
): string {
  if (val == null || !Number.isFinite(val)) return "—";
  switch (format) {
    case "pct":
      return (val * 100).toFixed(decimals) + "%";
    case "pp":
      return val.toFixed(decimals) + "%";
    case "bp":
      return val.toFixed(decimals) + " bp";
    case "z":
      return (val >= 0 ? "+" : "") + val.toFixed(decimals);
    case "ratio":
      return val.toFixed(decimals) + "×";
    default:
      return val.toFixed(decimals);
  }
}

function formatSpread(
  val: number | null | undefined,
  format: string,
  decimals = 1
): string {
  if (!Number.isFinite(val as number)) return "—";
  const v = val as number;
  switch (format) {
    case "pct":
      return (v >= 0 ? "+" : "") + (v * 100).toFixed(decimals) + "pp";
    case "pp":
      return (v >= 0 ? "+" : "") + v.toFixed(decimals) + "pp";
    case "bp":
      return (v >= 0 ? "+" : "") + v.toFixed(decimals) + " bp";
    case "z":
      return (v >= 0 ? "+" : "") + v.toFixed(decimals);
    case "ratio":
      return (v >= 0 ? "+" : "") + v.toFixed(decimals) + "×";
    default:
      return (v >= 0 ? "+" : "") + v.toFixed(decimals);
  }
}

type FeatureFmt = { format: string; decimals: number; metric?: string };

/** Feature value cell: workbook-metric features use the shared metric
 *  formatter (values are already display-scaled), others their own format. */
function formatFeatureValue(val: number | null | undefined, f: FeatureFmt): string {
  if (f.metric) return formatMetricDisplay(val, f.metric) || "—";
  return formatValue(val, f.format, f.decimals);
}

/** Hit−miss median spread: metric features keep the signed spread style in
 *  the metric's own units/decimals ("pp" for percent metrics). */
function formatFeatureSpread(val: number | null | undefined, f: FeatureFmt): string {
  if (!f.metric) return formatSpread(val, f.format, f.decimals);
  if (!Number.isFinite(val as number)) return "—";
  const v = val as number;
  const suffix = isPercentMetric(f.metric) ? "pp" : f.format === "ratio" ? "×" : "";
  return (v >= 0 ? "+" : "") + v.toFixed(metricDecimals(f.metric)) + suffix;
}

function formatPVal(p: number): string {
  if (!Number.isFinite(p)) return "—";
  if (p < 0.001) return "<0.001";
  if (p < 0.01 || p < 1) return p.toFixed(3);
  return p.toFixed(2);
}

function formatPct(val: number, decimals = 1): string {
  return Number.isFinite(val) ? `${(val * 100).toFixed(decimals)}%` : "—";
}

// Forward returns from the backtest kernel (signalUtils.buildSignalProfile)
// are already PERCENT (4.5 = 4.5%) — unlike win/hit rates, which are
// fractions and go through formatPct.
function formatRetPct(val: number, decimals = 1): string {
  return Number.isFinite(val) ? `${fixedNoNegZero(val, decimals)}%` : "—";
}

function formatFixed(val: number): string {
  return Number.isFinite(val) ? val.toFixed(2) : "—";
}

const CATEGORY_COLORS: Record<string, string> = {
  "price-action": "bg-sky-500/15 text-sky-300",
  technical: "bg-violet-500/15 text-violet-300",
  valuation: "bg-emerald-500/15 text-emerald-300",
  fundamentals: "bg-amber-500/15 text-amber-300",
  sentiment: "bg-pink-500/15 text-pink-300",
  macro: "bg-orange-500/15 text-orange-300",
};

const OP_LABELS: Record<string, string> = {
  ">": "greater than",
  "<": "less than",
  ">=": "≥",
  "<=": "≤",
};

const HORIZON_LABELS = (HORIZONS as { label: string }[]).map((h) => h.label);

function aucColorClass(val: number): string {
  const dist = Math.abs(val - 0.5);
  if (dist > 0.25) return "text-emerald-400 font-bold";
  if (dist > 0.15) return "text-emerald-300";
  if (dist > 0.08) return "text-yellow-300";
  return "text-muted-foreground";
}

function cohensColorClass(val: number): string {
  const abs = Math.abs(val);
  if (abs > 0.8) return "text-emerald-400 font-bold";
  if (abs > 0.5) return "text-emerald-300";
  if (abs > 0.2) return "text-yellow-300";
  return "text-muted-foreground";
}

function niceStep(range: number, targetTicks = 5): number {
  if (!isFinite(range) || range <= 0) return 1;
  const raw = range / targetTicks;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  let step: number;
  if (norm < 1.5) step = 1;
  else if (norm < 3) step = 2;
  else if (norm < 7) step = 5;
  else step = 10;
  return step * mag;
}

// ---------------------------------------------------------------------------
// Mini distribution bar (violin proxy)
// ---------------------------------------------------------------------------

interface DistBarProps {
  p25: number;
  p75: number;
  median: number;
  lo: number;
  hi: number;
  color: string;
}

function DistBar({ p25, p75, median: med, lo, hi, color }: DistBarProps) {
  const range = hi - lo;
  if (!(range > 0)) {
    return <div className="h-2 w-24 bg-muted/20" />;
  }
  const toPercent = (v: number) => Math.max(0, Math.min(100, ((v - lo) / range) * 100));
  return (
    <div className="relative h-2 w-24 bg-muted/15 rounded-sm">
      <div
        className={`absolute h-2 ${color} rounded-sm`}
        style={{ left: `${toPercent(p25)}%`, width: `${toPercent(p75) - toPercent(p25)}%` }}
      />
      <div
        className="absolute h-2 w-[2px] bg-ink/80"
        style={{ left: `${toPercent(med)}%` }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// HitRate badge
// ---------------------------------------------------------------------------

function HitRateBadge({ value }: { value: number }) {
  let cls = "bg-red-500/15 text-red-300 border-red-500/30";
  if (value >= 0.55) cls = "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
  else if (value >= 0.4) cls = "bg-amber-500/15 text-amber-300 border-amber-500/30";
  return (
    <span className={`inline-block px-1.5 py-0.5 text-[10px] rounded border ${cls}`}>
      {formatPct(value, 0)}
    </span>
  );
}

// ---------------------------------------------------------------------------
// TStatBadge
// ---------------------------------------------------------------------------

function TStatBadge({ value }: { value: number }) {
  const abs = Math.abs(value);
  let cls = "text-muted-foreground";
  if (abs >= 2) cls = "text-emerald-400 font-semibold";
  else if (abs >= 1.5) cls = "text-amber-300";
  return <span className={cls}>{formatFixed(value)}</span>;
}

// ---------------------------------------------------------------------------
// EquityCurveChart
// ---------------------------------------------------------------------------

interface EquityCurveChartProps {
  result: BacktestResult;
}

function EquityCurveChart({ result }: EquityCurveChartProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(720);

  React.useEffect(() => {
    if (!containerRef.current) return;
    const el = containerRef.current;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      if (w > 0) setWidth(w);
    });
    ro.observe(el);
    setWidth(el.clientWidth || 720);
    return () => ro.disconnect();
  }, []);

  const curve = result.equityCurve;

  const layout = React.useMemo(() => {
    const W = Math.max(320, Math.floor(width));
    const H = 220;
    const padL = 52;
    const padR = 16;
    const padT = 14;
    const padB = 28;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;
    const returns = curve.map((p) => p.cumReturn);
    const yLo = Math.min(0, ...returns.length ? returns : [0]);
    const yHi = Math.max(0, ...returns.length ? returns : [0]);
    const pad = (yHi - yLo || 0.01) * 0.08;
    const yLoP = yLo - pad;
    const yHiP = yHi + pad;
    const yRange = yHiP - yLoP || 1;
    const xToPx = (i: number) =>
      curve.length <= 1 ? padL + innerW / 2 : padL + (i / (curve.length - 1)) * innerW;
    const yToPx = (v: number) => padT + innerH - ((v - yLoP) / yRange) * innerH;
    const step = niceStep(yRange, 5);
    const tickStart = Math.ceil(yLoP / step) * step;
    const ticks: number[] = [];
    for (let v = tickStart; v <= yHiP + 1e-9; v += step) {
      ticks.push(Number(v.toFixed(10)));
    }
    return { W, H, padL, padR, padT, padB, innerW, innerH, xToPx, yToPx, yTicks: ticks, yLo: yLoP, yHi: yHiP };
  }, [width, curve]);

  if (curve.length < 1) {
    return (
      <div
        ref={containerRef}
        className="h-[220px] flex items-center justify-center text-xs text-muted-foreground"
      >
        Not enough signals to plot equity curve.
      </div>
    );
  }

  const { W, H, padL, padR, padT, padB, innerW, innerH, xToPx, yToPx, yTicks } = layout;
  const linePath = curve
    .map((pt, i) => `${i === 0 ? "M" : "L"}${xToPx(i)},${yToPx(pt.cumReturn)}`)
    .join(" ");
  const lastReturn = curve[curve.length - 1].cumReturn;
  const lineColor = lastReturn >= 0 ? "rgb(52 211 153)" : "rgb(248 113 113)";
  const fillColor =
    lastReturn >= 0 ? "rgba(52,211,153,0.12)" : "rgba(248,113,113,0.12)";
  const zeroY = yToPx(0);
  const fillPath = `${curve
    .map((pt, i) => `${i === 0 ? "M" : "L"}${xToPx(i)},${yToPx(pt.cumReturn)}`)
    .join(" ")} L${xToPx(curve.length - 1)},${zeroY} L${xToPx(0)},${zeroY} Z`;

  const xLabelIdxs = (() => {
    if (curve.length <= 1) return [0];
    const count = Math.min(5, curve.length);
    const set = new Set<number>();
    for (let k = 0; k < count; k++) {
      set.add(Math.round((k / (count - 1)) * (curve.length - 1)));
    }
    return Array.from(set).sort((a, b) => a - b);
  })();

  return (
    <div ref={containerRef} className="w-full">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        className="block"
        style={{ maxWidth: "100%" }}
      >
        {yTicks.map((tick, idx) => {
          const py = yToPx(tick);
          const isZero = Math.abs(tick) < 1e-9;
          return (
            <g key={`y-${idx}`}>
              <line
                x1={padL}
                x2={W - padR}
                y1={py}
                y2={py}
                stroke={isZero ? "rgb(113 113 122)" : "rgb(63 63 70)"}
                strokeWidth={isZero ? 1 : 0.6}
                strokeDasharray={isZero ? undefined : "2,3"}
              />
              <text
                x={padL - 6}
                y={py + 3}
                textAnchor="end"
                fontSize={10}
                fill="rgb(161 161 170)"
                fontFamily="ui-monospace,monospace"
              >
                {formatRetPct(tick, 0)}
              </text>
            </g>
          );
        })}
        <line
          x1={padL}
          x2={W - padR}
          y1={padT + innerH}
          y2={padT + innerH}
          stroke="rgb(82 82 91)"
          strokeWidth={0.8}
        />
        {xLabelIdxs.map((i) => {
          const px = xToPx(i);
          const isLast = i === curve.length - 1;
          const anchor = i === 0 ? "start" : isLast ? "end" : "middle";
          return (
            <text
              key={`x-${i}`}
              x={px}
              y={padT + innerH + 16}
              textAnchor={anchor}
              fontSize={10}
              fill="rgb(161 161 170)"
              fontFamily="ui-monospace,monospace"
            >
              {curve[i].date}
            </text>
          );
        })}
        <path d={fillPath} fill={fillColor} stroke="none" />
        <path
          d={linePath}
          fill="none"
          stroke={lineColor}
          strokeWidth={1.6}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {curve.length <= 80 &&
          curve.map((pt, i) => (
            <circle
              key={`d-${i}`}
              cx={xToPx(i)}
              cy={yToPx(pt.cumReturn)}
              r={1.8}
              fill={lineColor}
            />
          ))}
        <text
          x={W - padR}
          y={padT}
          textAnchor="end"
          fontSize={11}
          fill={lineColor}
          fontFamily="ui-monospace,monospace"
          fontWeight={600}
        >
          {`cum ${formatRetPct(lastReturn, 1)} · n=${curve.length}`}
        </text>
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------------------
// SignalStatsTable
// ---------------------------------------------------------------------------

interface SignalStatsTableProps {
  rows: HorizonRow[];
}

function SignalStatsTable({ rows }: SignalStatsTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-muted-foreground border-b border-border">
            <th className="text-left px-2 py-1 font-medium align-bottom" data-testid="shared-eval-col-horizon"><ColHead col="horizon" label={optHeader("horizon")} hint={getHint("shared-eval-col-horizon")} hintId="shared-eval-col-horizon" /></th>
            <th className="text-right px-2 py-1 font-medium align-bottom" data-testid="shared-eval-col-n"><ColHead col="n" label={optHeader("signals")} hint={getHint("shared-eval-col-n")} hintId="shared-eval-col-n" align="right" /></th>
            <th className="text-right px-2 py-1 font-medium align-bottom" data-testid="shared-eval-col-hit"><ColHead col="hit" label={optHeader("hit")} hint={getHint("shared-eval-col-hit")} hintId="shared-eval-col-hit" align="right" /></th>
            <th className="text-right px-2 py-1 font-medium align-bottom" data-testid="shared-eval-col-win"><ColHead col="win" label={optHeader("win")} hint={getHint("shared-eval-col-win")} hintId="shared-eval-col-win" align="right" /></th>
            <th className="text-right px-2 py-1 font-medium align-bottom" data-testid="shared-eval-col-avg"><ColHead col="avg" label={optHeader("avg")} hint={getHint("shared-eval-col-avg")} hintId="shared-eval-col-avg" align="right" /></th>
            <th className="text-right px-2 py-1 font-medium align-bottom" data-testid="shared-eval-col-median"><ColHead col="median" label={optHeader("median")} hint={getHint("shared-eval-col-median")} hintId="shared-eval-col-median" align="right" /></th>
            <th className="text-right px-2 py-1 font-medium align-bottom" data-testid="shared-eval-col-std"><ColHead col="std" label={optHeader("std")} hint={getHint("shared-eval-col-std")} hintId="shared-eval-col-std" align="right" /></th>
            <th className="text-right px-2 py-1 font-medium align-bottom" data-testid="shared-eval-col-t"><ColHead col="t" label={optHeader("tStat")} hint={getHint("shared-eval-col-t")} hintId="shared-eval-col-t" align="right" /></th>
            {/* Was "Max DD": it is the AVERAGE worst adverse excursion, not an equity drawdown (plan §4a). */}
            <th className="text-right px-2 py-1 font-medium align-bottom" data-testid="shared-eval-col-maxdd"><ColHead col="maxdd" label={optHeader("trough")} hint={getHint("shared-eval-col-maxdd")} hintId="shared-eval-col-maxdd" align="right" /></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.horizon} className="border-b border-border/50">
              <td className="px-2 py-1 font-mono text-foreground">{row.horizon}</td>
              <td className="text-right px-2 py-1 font-mono text-muted-foreground">
                {row.count}
              </td>
              <td className="text-right px-2 py-1">
                <HitRateBadge value={row.hitRate} />
              </td>
              <td className="text-right px-2 py-1 font-mono">
                {formatPct(row.winRate, 0)}
              </td>
              <td
                className={`text-right px-2 py-1 font-mono ${
                  row.avgReturn >= 0 ? "text-emerald-300" : "text-red-300"
                }`}
              >
                {formatRetPct(row.avgReturn)}
              </td>
              <td
                className={`text-right px-2 py-1 font-mono ${
                  row.medianReturn >= 0 ? "text-emerald-300 dark:text-emerald-300/80" : "text-red-300 dark:text-red-300/80"
                }`}
              >
                {formatRetPct(row.medianReturn)}
              </td>
              <td className="text-right px-2 py-1 font-mono text-muted-foreground">
                {formatRetPct(row.stdReturn, 1)}
              </td>
              <td className="text-right px-2 py-1 font-mono">
                <TStatBadge value={row.tStat} />
              </td>
              <td className="text-right px-2 py-1 font-mono text-red-300 dark:text-red-300/80">
                {formatRetPct(row.avgTrough)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// SignalDetailTable
// ---------------------------------------------------------------------------

interface SignalDetailTableProps {
  signals: SignalDetailRow[];
  /** Column-filter persist key (default "<route>-signal-log"). */
  filterKey?: string;
}

const SIGNAL_LOG_FILTER_COLUMNS: FilterColumn<SignalDetailRow>[] = [
  { key: "date", type: "date", label: "Date", get: (s) => s.date },
  { key: "entry", type: "num", label: optFilterLabel("entryPrice"), get: (s) => s.entryPrice },
  ...(HORIZONS as { label: string }[]).map((h): FilterColumn<SignalDetailRow> => ({
    key: h.label,
    type: "num",
    label: `Fwd ${h.label} %`,
    get: (s) => {
      return s.returns[h.label] ?? null; // already percent
    },
  })),
];

function SignalDetailTable({ signals, filterKey }: SignalDetailTableProps) {
  const [open, setOpen] = React.useState(false);
  const [sortKey, setSortKey] = React.useState<string>("date");
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">("asc");
  const persistKey = React.useMemo(() => filterKey ?? `${routeSlug()}-signal-log`, [filterKey]);
  const cf = useColumnFilters(SIGNAL_LOG_FILTER_COLUMNS, { persistKey });
  const filteredSignals = React.useMemo(() => cf.apply(signals), [cf.apply, signals]);
  const fb = (key: string) => <ColumnFilterButton cf={cf} columnKey={key} rows={signals} className="ml-1" />;

  const sorted = React.useMemo(() => {
    const copy = [...filteredSignals];
    copy.sort((a, b) => {
      let va: number;
      let vb: number;
      if (sortKey === "date") {
        va = a.num;
        vb = b.num;
      } else if (sortKey === "entry") {
        va = a.entryPrice;
        vb = b.entryPrice;
      } else {
        va = a.returns[sortKey] ?? -Infinity;
        vb = b.returns[sortKey] ?? -Infinity;
      }
      return sortDir === "asc" ? va - vb : vb - va;
    });
    return copy;
  }, [filteredSignals, sortKey, sortDir]);

  function handleSort(key: string) {
    if (sortKey === key) {
      setSortDir(sortDir === "asc" ? "desc" : "asc");
    } else {
      setSortKey(key);
      setSortDir(key === "date" ? "asc" : "desc");
    }
  }

  function downloadCsv() {
    const header = [
      "#",
      "date",
      "entry",
      ...(HORIZONS as { label: string }[]).map((h) => h.label),
      ...(HORIZONS as { label: string }[]).map((h) => `${h.label}_hit`),
    ].join(",");
    const rows = filteredSignals.map((sig) => {
      const cells = [String(sig.num), sig.date, sig.entryPrice.toFixed(4)];
      for (const { label } of HORIZONS as { label: string }[]) {
        const v = sig.returns[label];
        cells.push(v == null ? "" : v.toFixed(4));
      }
      for (const { label } of HORIZONS as { label: string }[]) {
        cells.push(sig.hitTarget[label] ? "1" : "0");
      }
      return cells.join(",");
    });
    const csv = [header, ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `signals_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  if (signals.length === 0) return null;

  return (
    <div className="bg-card border border-border rounded">
      <Hinted id="shared-eval-signal-detail-toggle">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="w-full flex items-center justify-between px-3 py-2 text-xs hover:bg-accent/30 transition-colors"
        data-testid="toggle-signal-detail"
      >
        <span className="font-medium text-foreground">
          <span className="font-mono mr-2">{open ? "▼" : "▶"}</span>
          Per-signal detail ·{" "}
          {filteredSignals.length !== signals.length ? `${filteredSignals.length} of ${signals.length}` : signals.length} signal
          {signals.length === 1 ? "" : "s"}
        </span>
        <span className="text-muted-foreground">
          {open ? "hide" : "show entry dates and forward returns"}
        </span>
      </button>
      </Hinted>

      {open && (
        <div className="border-t border-border p-3">
          <div className="flex justify-between items-center mb-2">
            <div className="text-[10px] text-muted-foreground">
              Each row is one signal. Cells are endpoint returns at each horizon —
              green dot indicates the +/− target was touched intra-window.
            </div>
            <Hinted id="shared-eval-signal-csv">
            <button
              type="button"
              onClick={downloadCsv}
              className="text-[10px] font-mono px-2 py-1 rounded border border-border hover:bg-accent/40 text-muted-foreground hover:text-foreground transition-colors"
            >
              Download CSV
            </button>
            </Hinted>
          </div>
          <ColumnFilterBar cf={cf} shown={filteredSignals.length} total={signals.length} className="mb-2" />
          <div className="overflow-x-auto max-h-[420px]">
            <table className="w-full text-[11px] font-mono">
              <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                <tr className="text-muted-foreground border-b border-border">
                  <th
                    className="text-right px-2 py-1 cursor-pointer hover:text-foreground"
                    onClick={() => handleSort("date")}
                    data-testid="shared-eval-sig-col-num"
                  >
                    <Hinted id="shared-eval-sig-col-num" span><span>Signal #</span></Hinted>{sortKey === "date" ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                  </th>
                  <th
                    className="text-left px-2 py-1 cursor-pointer hover:text-foreground"
                    onClick={() => handleSort("date")}
                    data-testid="shared-eval-sig-col-date"
                  >
                    <Hinted id="shared-eval-sig-col-date" span><span>Date</span></Hinted>{sortKey === "date" ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                    {fb("date")}
                  </th>
                  <th
                    className="text-right px-2 py-1 cursor-pointer hover:text-foreground"
                    onClick={() => handleSort("entry")}
                    data-testid="shared-eval-sig-col-entry"
                  >
                    <Hinted id="shared-eval-sig-col-entry" span><span>{optHeader("entryPrice")}</span></Hinted>{sortKey === "entry" ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                    {fb("entry")}
                  </th>
                  {(HORIZONS as { label: string; days: number }[]).map((h) => (
                    <th
                      key={h.label}
                      className="text-right px-2 py-1 cursor-pointer hover:text-foreground"
                      onClick={() => handleSort(h.label)}
                      data-testid={`shared-eval-sig-col-hz-${h.label}`}
                    >
                      <Hinted id="shared-eval-sig-col-hz" hint={`${h.label} = ${h.days} bars after the signal. ${hintTitle("shared-eval-sig-col-hz") ?? ""}`} span><span>Fwd {h.label} %</span></Hinted>
                      {sortKey === h.label ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                      {fb(h.label)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sorted.length === 0 && (
                  <tr>
                    <td colSpan={3 + HORIZONS.length} className="text-center px-2 py-3 text-muted-foreground">
                      No rows match the column filters.
                    </td>
                  </tr>
                )}
                {sorted.map((sig) => (
                  <tr
                    key={sig.num}
                    className="border-b border-border/40 hover:bg-accent/20"
                  >
                    <td className="text-right px-2 py-1 text-muted-foreground">
                      {sig.num}
                    </td>
                    <td className="text-left px-2 py-1 text-foreground"><BarTime at={sig.date} /></td>
                    <td className="text-right px-2 py-1 text-muted-foreground">
                      {sig.entryPrice.toFixed(2)}
                    </td>
                    {(HORIZONS as { label: string }[]).map((h) => {
                      const ret = sig.returns[h.label];
                      const hit = sig.hitTarget[h.label];
                      if (ret == null) {
                        return (
                          <td
                            key={h.label}
                            className="text-right px-2 py-1 text-muted-foreground dark:text-muted-foreground/85"
                          >
                            —
                          </td>
                        );
                      }
                      const retClass = ret >= 0 ? "text-emerald-300" : "text-red-300";
                      return (
                        <td key={h.label} className="text-right px-2 py-1">
                          <span className={retClass}>
                            {(ret >= 0 ? "+" : "") + fixedNoNegZero(ret, 2) + "%"}
                          </span>
                          {hit && (
                            <span
                              className="ml-1 text-emerald-400"
                              title="Target hit intra-window"
                            >
                              ●
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// HitConditionsTable (filter sandbox)
// ---------------------------------------------------------------------------

interface HitConditionsTableProps {
  signals: SignalProfile[];
  context: FeatureContext;
  defaultHorizon?: string;
  useBand?: boolean;
  direction?: "buy" | "sell";
  title?: string;
  /** Column-filter persist key (see EvaluatorPanelLoaderProps.filterKey). */
  filterKey?: string;
}

/** Value as the Hit/Miss median cells show it (pct features render x100;
 *  workbook-metric features are already in display units). */
const hcDisplay = (row: FeatureAnalysisRow, v: number) =>
  Number.isFinite(v) ? (row.feature.format === "pct" && !row.feature.metric ? v * 100 : v) : null;

function HitConditionsTable({
  signals,
  context,
  defaultHorizon = "1M",
  useBand = false,
  direction = "buy",
  title,
  filterKey,
}: HitConditionsTableProps) {
  const [horizon, setHorizon] = React.useState(defaultHorizon);
  const [minSamples, setMinSamples] = React.useState(5);
  const [filters, setFilters] = React.useState<FilterRule[]>([]);
  const [categoryFilter, setCategoryFilter] = React.useState("all");
  const [sigFilter, setSigFilter] = React.useState("all");
  // Built-in features + the user-added parsed fundamentals (loaded into
  // context.fundamentals by the loader; absent ones just compute null).
  const extraMetrics = useExtraFeatureMetrics();
  const allFeatures = React.useMemo(() => [...FEATURES, ...extraFeatureDefs(extraMetrics)], [extraMetrics]);
  // "Add fundamental…" options: the evaluated company's parsed fundamentals.
  const addableFundamentals = React.useMemo(() => {
    const tk = context.fundTicker;
    if (!tk) return [] as { category: string; metrics: string[] }[];
    const meta = (getTickersCacheSync() || []).find((t) => t.ticker === tk);
    const names = (meta?.metrics || []).filter((m: string) => !!fundamentalInfo(m) && !extraMetrics.includes(m));
    return groupMetricsByCategory(names);
  }, [context.fundTicker, extraMetrics]);

  const analysis = React.useMemo(
    () =>
      analyzeHitConditions({
        signals,
        horizon,
        useBand,
        context,
        minSamples,
        features: allFeatures,
      }),
    [signals, horizon, useBand, context, minSamples, allFeatures]
  );

  const filtered = React.useMemo<FilteredStats | null>(
    () =>
      filters.length === 0
        ? null
        : aggregateFiltered(signals, horizon, useBand, filters, context, allFeatures),
    [signals, horizon, useBand, filters, context]
  );

  const rangeMap = React.useMemo(() => {
    const map = new Map<string, [number, number]>();
    for (const row of analysis.rows) {
      const all = [...row.hitValues, ...row.missValues];
      if (all.length === 0) continue;
      let lo = Infinity;
      let hi = -Infinity;
      for (const v of all) {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      map.set(row.feature.id, [lo, hi]);
    }
    return map;
  }, [analysis.rows]);

  // Empty initial sort key preserves the default order (rows arrive pre-sorted by
  // separationScore); clicking any header re-ranks by that column.
  const sort = useTableSort<FeatureAnalysisRow>("", "desc", "desc", "evaluator-hitconditions");
  // Column filters (same keys as the sort), applied after Group / q<0.05.
  const qValues = analysis.qValues;
  const hcColumns = React.useMemo<FilterColumn<FeatureAnalysisRow>[]>(
    () => [
      { key: "indicator", type: "text", label: "Indicator", get: (r) => `${r.feature.category.split("-")[0].slice(0, 4)} ${r.feature.label}` },
      { key: "hitMedian", type: "num", label: "Hit median", get: (r) => hcDisplay(r, r.hitMedian) },
      { key: "missMedian", type: "num", label: "Miss median", get: (r) => hcDisplay(r, r.missMedian) },
      { key: "medianSpread", type: "num", label: "Hit − miss median", get: (r) => hcDisplay(r, r.medianSpread) },
      { key: "cohensD", type: "num", label: "Effect size |d|", get: (r) => Math.abs(r.cohensD) },
      { key: "ks", type: "num", label: "Separation (KS)", get: (r) => r.ks },
      { key: "auc", type: "num", label: "Hit odds (AUC)", get: (r) => r.auc },
      { key: "p", type: "num", label: "p (raw)", get: (r) => r.ksPVal },
      { key: "q", type: "num", label: "q (FDR-adj.)", get: (r) => qValues[r.feature.id] },
      { key: "hitN", type: "num", label: "Hits (n)", get: (r) => r.hitN },
      { key: "missN", type: "num", label: "Misses (n)", get: (r) => r.missN },
    ],
    [qValues]
  );
  const persistKey = React.useMemo(
    () =>
      filterKey ??
      (title && !/^Hit Conditions/i.test(title)
        ? `${routeSlug()}-hit-conditions-${shortHash(`${direction}|${title}`)}`
        : `${routeSlug()}-hit-conditions`),
    [filterKey, title, direction]
  );
  const cf = useColumnFilters(hcColumns, { persistKey });
  const hcBaseRows = React.useMemo(
    () =>
      analysis.rows.filter((row) => {
        if (categoryFilter !== "all" && row.feature.category !== categoryFilter) return false;
        if (sigFilter === "q05") {
          const q = analysis.qValues[row.feature.id];
          if (q === undefined || q > 0.05) return false;
        }
        return true;
      }),
    [analysis, categoryFilter, sigFilter]
  );
  const hcFiltered = React.useMemo(() => cf.apply(hcBaseRows), [cf.apply, hcBaseRows]);
  const fb = (key: string) => <ColumnFilterButton cf={cf} columnKey={key} rows={hcBaseRows} />;
  const visibleRows = React.useMemo(
    () => {
      return sort.apply(hcFiltered, (row, key) => {
        switch (key) {
          case "indicator": return row.feature.label;
          case "hitMedian": return row.hitMedian;
          case "missMedian": return row.missMedian;
          case "medianSpread": return row.medianSpread;
          case "cohensD": return Math.abs(row.cohensD);
          case "ks": return row.ks;
          case "auc": return row.auc;
          case "p": return row.ksPVal;
          case "q": return analysis.qValues[row.feature.id];
          case "hitN": return row.hitN;
          case "missN": return row.missN;
          default: return null;
        }
      });
    },
    [analysis, hcFiltered, sort.apply]
  );

  function updateFilter(idx: number, patch: Partial<FilterRule>) {
    setFilters((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  }

  function removeFilter(idx: number) {
    setFilters((prev) => prev.filter((_, i) => i !== idx));
  }

  function addFilter(featureId: string, threshold: number) {
    if (filters.length >= 3) return;
    setFilters((prev) => [...prev, { featureId, op: ">", threshold }]);
  }

  const baseHitRate =
    analysis.totalSignals > 0 ? analysis.hitCount / analysis.totalSignals : 0;

  return (
    <div className="border border-border rounded p-3 bg-card/30 space-y-3">
      {/* Header */}
      <div className="flex items-baseline gap-2 flex-wrap">
        <span className="text-xs font-bold text-foreground">Hit Conditions</span>
        <HintExplainer id="shared-eval-hc-stats" className="self-center" />
        {title && (
          <span className="text-[10px] text-muted-foreground">· {title}</span>
        )}
        <span className="text-[10px] text-muted-foreground ml-auto">
          {analysis.totalSignals} signals ·{" "}
          <span className="text-emerald-300">{analysis.hitCount} hits</span> ·{" "}
          <span className="text-rose-300">{analysis.missCount} misses</span> · base hit
          rate{" "}
          <span className={hitRateColorClass(baseHitRate)}>
            {formatHitRate(baseHitRate)}
          </span>
        </span>
      </div>

      {/* Controls */}
      <div className="flex items-center gap-3 flex-wrap text-[10px]">
        <label className="flex items-center gap-1">
          <span className="text-muted-foreground">Horizon</span>
          <Hinted id="shared-eval-hc-horizon">
          <select
            className="bg-background border border-border rounded px-1 py-0.5"
            value={horizon}
            onChange={(e) => setHorizon(e.target.value)}
          >
            {HORIZON_LABELS.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
          </Hinted>
        </label>
        <label className="flex items-center gap-1">
          <span className="text-muted-foreground">Min n</span>
          <Hinted id="shared-eval-hc-min-n">
          <input
            type="number"
            className="bg-background border border-border rounded px-1 py-0.5 w-12"
            value={minSamples}
            min={3}
            onChange={(e) => setMinSamples(Math.max(3, parseInt(e.target.value) || 5))}
          />
          </Hinted>
        </label>
        <label className="flex items-center gap-1">
          <span className="text-muted-foreground">Group</span>
          <Hinted id="shared-eval-hc-group">
          <select
            className="bg-background border border-border rounded px-1 py-0.5"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="all">All categories</option>
            <option value="price-action">Price action</option>
            <option value="technical">Technical</option>
            <option value="valuation">Valuation</option>
            <option value="fundamentals">Fundamentals</option>
            <option value="sentiment">Sentiment</option>
            <option value="macro">Macro</option>
          </select>
          </Hinted>
        </label>
        <ValuationAsOfChip tickers={[context.fundTicker]} compact testId="hit-conditions-asof-chip" />
        {context.bar === "hourly" && (
          <span className="text-[10px] text-muted-foreground" title="Multiples and yields have one value a day, at the close. An hourly bar uses the last finished day's, so a signal never reads a close that hasn't happened yet." data-testid="hit-conditions-daily-note">
            valuations: daily close, used from the next session
          </span>
        )}
        {/* Parsed fundamentals of the evaluated company as extra features */}
        {(addableFundamentals.length > 0 || extraMetrics.length > 0) && (
          <label className="flex items-center gap-1">
            <span className="text-muted-foreground">Fundamental</span>
            {/* Hint on the wrapper; title="" keeps MetricPicker from echoing the placeholder as a native tooltip. */}
            <Hinted id="shared-eval-hc-add-fundamental" span>
            <MetricPicker
              mode="add"
              onAdd={addExtraFeatureMetric}
              groups={addableFundamentals}
              testId="hit-conditions-add-fundamental"
              placeholder="Add fundamental…"
              title=""
              triggerClassName="h-6 text-[11px] max-w-[220px]"
            />
            </Hinted>
            {extraMetrics.map((m) => (
              <span key={m} className="inline-flex items-center gap-0.5 px-1 rounded bg-muted text-foreground/80" data-testid={`hit-conditions-extra-${m}`}>
                {m.includes(" · ") ? m.slice(m.indexOf(" · ") + 3) : m}
                <Hinted id="shared-eval-hc-remove-fundamental">
                <button type="button" className="text-muted-foreground hover:text-destructive" onClick={() => removeExtraFeatureMetric(m)} aria-label={`Remove ${m}`}>×</button>
                </Hinted>
              </span>
            ))}
          </label>
        )}
        <label className="flex items-center gap-1">
          <Hinted id="shared-eval-hc-q05">
          <input
            type="checkbox"
            checked={sigFilter === "q05"}
            onChange={(e) => setSigFilter(e.target.checked ? "q05" : "all")}
          />
          </Hinted>
          <span className="text-muted-foreground">Only BH q&lt;0.05</span>
        </label>
        <span className="text-muted-foreground ml-auto">
          {direction === "buy"
            ? "Hit = signal reached upside target"
            : "Hit = signal reached downside target"}
        </span>
      </div>

      <ColumnFilterBar cf={cf} shown={hcFiltered.length} total={hcBaseRows.length} />

      {/* Table */}
      <div data-scroll-table="" className="overflow-auto max-h-[70vh]">
        <table className="w-full text-[10px] font-mono">
          <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-[9px] text-muted-foreground uppercase tracking-wide border-b border-border/40">
            <tr>
              <th className="text-left px-1 py-1" data-testid="shared-eval-hc-col-indicator"><SortHeader label="Indicator" columnKey="indicator" sort={sort} filter={fb("indicator")} hint={getHint("shared-eval-hc-col-indicator")} hintId="shared-eval-hc-col-indicator" /></th>
              <th className="text-center px-1 py-1" data-testid="shared-eval-hc-col-hit-median"><SortHeader label="Hit median" columnKey="hitMedian" sort={sort} align="center" filter={fb("hitMedian")} hint={getHint("shared-eval-hc-col-hit-median")} hintId="shared-eval-hc-col-hit-median" /></th>
              <th className="text-center px-1 py-1" data-testid="shared-eval-hc-col-miss-median"><SortHeader label="Miss median" columnKey="missMedian" sort={sort} align="center" filter={fb("missMedian")} hint={getHint("shared-eval-hc-col-miss-median")} hintId="shared-eval-hc-col-miss-median" /></th>
              <th className="text-center px-1 py-1" data-testid="shared-eval-hc-col-spread"><SortHeader label="Hit − miss median" columnKey="medianSpread" sort={sort} align="center" filter={fb("medianSpread")} hint={getHint("shared-eval-hc-col-spread")} hintId="shared-eval-hc-col-spread" /></th>
              <th className="text-center px-1 py-1" data-testid="shared-eval-hc-col-d"><SortHeader label="Effect size |d|" columnKey="cohensD" sort={sort} align="center" filter={fb("cohensD")} hint={getHint("shared-eval-hc-col-d")} hintId="shared-eval-hc-col-d" /></th>
              <th className="text-center px-1 py-1" data-testid="shared-eval-hc-col-ks"><SortHeader label="Separation (KS)" columnKey="ks" sort={sort} align="center" filter={fb("ks")} hint={getHint("shared-eval-hc-col-ks")} hintId="shared-eval-hc-col-ks" /></th>
              <th className="text-center px-1 py-1" data-testid="shared-eval-hc-col-auc"><SortHeader label="Hit odds (AUC)" columnKey="auc" sort={sort} align="center" filter={fb("auc")} hint={getHint("shared-eval-hc-col-auc")} hintId="shared-eval-hc-col-auc" /></th>
              <th className="text-center px-1 py-1" data-testid="shared-eval-hc-col-p"><SortHeader label="p (raw)" columnKey="p" sort={sort} align="center" filter={fb("p")} hint={getHint("shared-eval-hc-col-p")} hintId="shared-eval-hc-col-p" /></th>
              <th className="text-center px-1 py-1" data-testid="shared-eval-hc-col-q"><SortHeader label="q (FDR-adj.)" columnKey="q" sort={sort} align="center" filter={fb("q")} hint={getHint("shared-eval-hc-col-q")} hintId="shared-eval-hc-col-q" /></th>
              <th className="text-center px-1 py-1" data-testid="shared-eval-hc-col-n-hit"><SortHeader label="Hits (n)" columnKey="hitN" sort={sort} align="center" filter={fb("hitN")} hint={getHint("shared-eval-hc-col-n-hit")} hintId="shared-eval-hc-col-n-hit" /></th>
              <th className="text-center px-1 py-1" data-testid="shared-eval-hc-col-n-miss"><SortHeader label="Misses (n)" columnKey="missN" sort={sort} align="center" filter={fb("missN")} hint={getHint("shared-eval-hc-col-n-miss")} hintId="shared-eval-hc-col-n-miss" /></th>
              <th className="text-left px-1 py-1" data-testid="shared-eval-hc-col-dist"><Hinted id="shared-eval-hc-col-dist" span><span>Distribution (IQR + median)</span></Hinted></th>
              <th className="text-center px-1 py-1" data-testid="shared-eval-hc-col-filter"><Hinted id="shared-eval-hc-col-filter" span><span>Filter</span></Hinted></th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 && hcBaseRows.length > 0 && (
              <tr>
                <td colSpan={13} className="text-center py-4 text-muted-foreground">
                  No rows match the column filters.
                </td>
              </tr>
            )}
            {visibleRows.length === 0 && hcBaseRows.length === 0 && (
              <tr>
                <td colSpan={13} className="text-center py-4 text-muted-foreground">
                  No features have enough hit AND miss samples (≥ {minSamples} each).
                  Try lowering Min n, or pick a horizon with more hits.
                </td>
              </tr>
            )}
            {visibleRows.map((row) => {
              const qVal = analysis.qValues[row.feature.id];
              const range = rangeMap.get(row.feature.id);
              const lo = range ? range[0] : 0;
              const hi = range ? range[1] : 1;
              return (
                <tr
                  key={row.feature.id}
                  className="border-b border-border/20 hover:bg-muted/10"
                >
                  <td className="px-1 py-1">
                    <div className="flex items-center gap-1">
                      <span
                        className={`px-1 rounded text-[8px] uppercase ${
                          CATEGORY_COLORS[row.feature.category] ?? "bg-muted/20"
                        }`}
                      >
                        {row.feature.category.split("-")[0].slice(0, 4)}
                      </span>
                      <span
                        className="text-foreground"
                        title={row.feature.description}
                      >
                        {row.feature.label}
                      </span>
                    </div>
                  </td>
                  <td className="text-center px-1 py-1 text-emerald-300">
                    {formatFeatureValue(row.hitMedian, row.feature)}
                  </td>
                  <td className="text-center px-1 py-1 text-rose-300">
                    {formatFeatureValue(row.missMedian, row.feature)}
                  </td>
                  <td className="text-center px-1 py-1 text-foreground">
                    {formatFeatureSpread(row.medianSpread, row.feature)}
                  </td>
                  <td className={`text-center px-1 py-1 ${cohensColorClass(row.cohensD)}`}>
                    {Math.abs(row.cohensD).toFixed(2)}
                  </td>
                  <td className="text-center px-1 py-1 text-foreground">
                    {row.ks.toFixed(2)}
                  </td>
                  <td className={`text-center px-1 py-1 ${aucColorClass(row.auc)}`}>
                    {row.auc.toFixed(2)}
                  </td>
                  <td className="text-center px-1 py-1 text-muted-foreground">
                    {formatPVal(row.ksPVal)}
                  </td>
                  <td
                    className={`text-center px-1 py-1 ${
                      qVal !== undefined && qVal < 0.05
                        ? "text-emerald-300 font-bold"
                        : "text-muted-foreground"
                    }`}
                  >
                    {qVal !== undefined ? formatPVal(qVal) : "—"}
                  </td>
                  <td className="text-center px-1 py-1 text-emerald-300">
                    {row.hitN}
                  </td>
                  <td className="text-center px-1 py-1 text-rose-300">{row.missN}</td>
                  <td className="px-1 py-1">
                    <div className="flex flex-col gap-0.5">
                      <DistBar
                        p25={row.hitP25}
                        p75={row.hitP75}
                        median={row.hitMedian}
                        lo={lo}
                        hi={hi}
                        color="bg-emerald-500/60"
                      />
                      <DistBar
                        p25={row.missP25}
                        p75={row.missP75}
                        median={row.missMedian}
                        lo={lo}
                        hi={hi}
                        color="bg-rose-500/60"
                      />
                    </div>
                  </td>
                  <td className="text-center px-1 py-1">
                    <Hinted id="shared-eval-hc-add-filter">
                    <button
                      className="text-[9px] px-1.5 py-0.5 rounded bg-primary/20 hover:bg-primary/30 text-primary hover:text-sky-900 dark:hover:text-primary disabled:opacity-30"
                      disabled={
                        filters.length >= 3 ||
                        filters.some((f) => f.featureId === row.feature.id)
                      }
                      onClick={() => addFilter(row.feature.id, row.hitMedian)}
                    >
                      + filter
                    </button>
                    </Hinted>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Filter sandbox */}
      <div className="border-t border-border/40 pt-3">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-xs font-bold text-foreground">Filter sandbox</span>
          <HintExplainer id="shared-eval-hc-filter" />
          <span className="text-[10px] text-muted-foreground">
            Stack up to 3 AND-rules. We require ALL rules to pass; signals where any
            feature is unavailable are dropped.
          </span>
        </div>
        {filters.length === 0 ? (
          <div className="text-[10px] text-muted-foreground italic">
            Click{" "}
            <span className="text-primary">+ filter</span> on any indicator above, or
            pick one to start:
            <Hinted id="shared-eval-hc-pick-filter">
            <select
              className="bg-background border border-border rounded ml-2 px-1 py-0.5"
              value=""
              onChange={(e) => {
                const id = e.target.value;
                if (!id || !allFeatures.find((f) => f.id === id)) return;
                const row = analysis.rows.find((r) => r.feature.id === id);
                addFilter(id, row?.hitMedian ?? 0);
              }}
            >
              <option value="">Choose indicator…</option>
              {allFeatures.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
            </Hinted>
          </div>
        ) : (
          <div className="space-y-2">
            {filters.map((rule, idx) => {
              const featDef = allFeatures.find((f) => f.id === rule.featureId);
              const analysisRow = analysis.rows.find(
                (r) => r.feature.id === rule.featureId
              );
              if (!featDef) return null;
              return (
                <div
                  key={idx}
                  className="flex items-center gap-2 text-[10px] flex-wrap"
                >
                  {idx > 0 && (
                    <span className="text-muted-foreground">AND</span>
                  )}
                  <Hinted id="shared-eval-hc-rule-feature">
                  <select
                    className="bg-background border border-border rounded px-1 py-0.5"
                    value={rule.featureId}
                    onChange={(e) => updateFilter(idx, { featureId: e.target.value })}
                  >
                    {allFeatures.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                  </Hinted>
                  <Hinted id="shared-eval-hc-rule-op">
                  <select
                    className="bg-background border border-border rounded px-1 py-0.5"
                    value={rule.op}
                    onChange={(e) =>
                      updateFilter(idx, { op: e.target.value as FilterRule["op"] })
                    }
                  >
                    <option value=">">{OP_LABELS[">"]}</option>
                    <option value="<">{OP_LABELS["<"]}</option>
                    <option value=">=">{OP_LABELS[">="]}</option>
                    <option value="<=">{OP_LABELS["<="]}</option>
                  </select>
                  </Hinted>
                  <Hinted id="shared-eval-hc-rule-threshold">
                  <input
                    type="number"
                    step="any"
                    className="bg-background border border-border rounded px-1 py-0.5 w-24 font-mono"
                    value={rule.threshold}
                    onChange={(e) =>
                      updateFilter(idx, { threshold: parseFloat(e.target.value) })
                    }
                  />
                  </Hinted>
                  <span className="text-muted-foreground">
                    (
                    {featDef.metric && isPercentMetric(featDef.metric)
                      ? "percent — 5 = 5%"
                      : featDef.format === "pct"
                      ? "decimal — 0.05 = 5%"
                      : featDef.format === "pp"
                      ? "percent — 5 = 5%"
                      : featDef.format === "bp"
                      ? "bp"
                      : featDef.format === "z"
                      ? "stdevs"
                      : featDef.format === "ratio"
                      ? "× multiple"
                      : "raw"}
                    )
                  </span>
                  {analysisRow && (
                    <span className="text-muted-foreground">
                      hit median{" "}
                      {formatFeatureValue(analysisRow.hitMedian, featDef)}{" "}
                      · miss median{" "}
                      {formatFeatureValue(analysisRow.missMedian, featDef)}
                    </span>
                  )}
                  <Hinted id="shared-eval-hc-rule-remove" className="ml-auto" span>
                  <button
                    className="text-[9px] px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-300"
                    onClick={() => removeFilter(idx)}
                  >
                    remove
                  </button>
                  </Hinted>
                </div>
              );
            })}
            {filtered && (
              <div className="border-t border-border/30 pt-2 mt-2 grid grid-cols-2 sm:grid-cols-5 gap-2 text-[10px] font-mono">
                <div>
                  <div className="text-[9px] text-muted-foreground uppercase">
                    Retained
                  </div>
                  <div className="text-foreground">
                    {filtered.retained}{" "}
                    <span className="text-muted-foreground">/ {analysis.totalSignals}</span>
                  </div>
                </div>
                <div>
                  <div className="text-[9px] text-muted-foreground uppercase">Dropped</div>
                  <div className="text-rose-300">{filtered.dropped}</div>
                </div>
                <div>
                  <div className="text-[9px] text-muted-foreground uppercase">
                    Filtered hit rate
                  </div>
                  <div className={hitRateColorClass(filtered.hitRate) + " font-bold"}>
                    {formatHitRate(filtered.hitRate)}
                  </div>
                </div>
                <div>
                  <div className="text-[9px] text-muted-foreground uppercase">
                    Base hit rate
                  </div>
                  <div className={hitRateColorClass(filtered.baseHitRate)}>
                    {formatHitRate(filtered.baseHitRate)}
                  </div>
                </div>
                <div>
                  <div className="text-[9px] text-muted-foreground uppercase">Lift</div>
                  <div
                    className={
                      filtered.lift >= 1.2
                        ? "text-emerald-400 font-bold"
                        : filtered.lift >= 1
                        ? "text-yellow-300"
                        : "text-rose-300"
                    }
                  >
                    {filtered.lift.toFixed(2)}×
                  </div>
                </div>
              </div>
            )}
            {filtered && filtered.retained < 5 && (
              <div className="text-[10px] text-yellow-400 italic">
                ⚠ Only {filtered.retained} signals retained — too few for any conclusion.
                Loosen the rule(s) or pick a coarser threshold.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Methodology */}
      <details className="text-[9px] text-muted-foreground">
        <summary className="cursor-pointer">Methodology</summary>
        <ul className="list-disc ml-4 mt-1 space-y-0.5">
          <li>
            <b>Look-ahead safe:</b> every indicator reads only data up to and including
            the signal bar.
          </li>
          <li>
            <b>KS:</b> two-sample Kolmogorov-Smirnov test statistic between hit and miss
            distributions, [0, 1]; bigger = more separation.
          </li>
          <li>
            <b>p:</b> two-sided asymptotic KS p-value. <b>q:</b> Benjamini-Hochberg
            adjusted (FDR) — controls for testing many features at once.
          </li>
          <li>
            <b>AUC:</b> probability a random hit&apos;s value exceeds a random miss&apos;s
            value. 0.5 = no info, ≥0.7 or ≤0.3 is meaningful.
          </li>
          <li>
            <b>|d|:</b> Cohen&apos;s d (pooled) — standardized median spread; rough
            effect-size guide: 0.2 small, 0.5 medium, 0.8 large.
          </li>
          <li>
            <b>Distribution bar:</b> P25–P75 box with median tick. Green = hits, red =
            misses.
          </li>
          <li>
            <b>Sample sizes:</b> n &lt; 10 makes any &quot;100% hit rate&quot; filter
            unreliable. Default sort penalises tiny samples (KS × √min(n)).
          </li>
        </ul>
      </details>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Fundamental metric keys and macro keys
// ---------------------------------------------------------------------------

const FUNDAMENTAL_METRICS = [
  "P/FFO FY2",
  "FFO Yield FY2",
  "Dividend Yield",
  "EV/EBITDA FY2",
  "FY1 EPS Growth",
  "FY2 FFO Growth",
  "FFO FY2",
  "% off 52wk High",
  "% off 52wk Low",
  "Short Interest%",
  "Buy Ratings",
  "Hold Ratings",
  "Sell Ratings",
  "Bull%",
  "Bear%",
];

const MACRO_SERIES = [
  "DGS10",
  "DGS2",
  "SPREAD_10Y_2Y",
  "BAMLC0A0CM",
  "BAMLH0A0HYM2",
  "VIXCLS",
  "DFII10",
  "T10YIE",
];

function alignSeriesToDates(
  pts: { time: string; value: number }[],
  dates: string[],
  /** Hourly bars: a value dated D (a daily close / print) applies from the NEXT session on, so an
   *  intraday signal never reads that day's end-of-day value (no lookahead). */
  hourly = false
): (number | null)[] {
  if (hourly) {
    const sorted = pts.filter((p) => Number.isFinite(p.value)).map((p) => ({ d: String(p.time).slice(0, 10), v: p.value })).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
    const res: (number | null)[] = new Array(dates.length).fill(null);
    let j = 0, last: number | null = null;
    for (let k = 0; k < dates.length; k++) {
      const day = String(dates[k]).slice(0, 10);
      while (j < sorted.length && sorted[j].d < day) last = sorted[j++].v;
      res[k] = last;
    }
    return res;
  }
  const map = new Map<string, number>();
  for (const pt of pts) {
    if (Number.isFinite(pt.value)) map.set(pt.time, pt.value);
  }
  const out: (number | null)[] = new Array(dates.length).fill(null);
  let carry: number | null = null;
  for (let k = 0; k < dates.length; k++) {
    const v = map.get(dates[k]);
    if (v !== undefined) carry = v;
    out[k] = carry;
  }
  return out;
}

// ---------------------------------------------------------------------------
// EvaluatorPanelResult (named export: E in bundle → EvaluatorPanelResult)
// ---------------------------------------------------------------------------

export interface EvaluatorPanelResultProps {
  result: BacktestResult | null;
  loading: boolean;
  setupLabel: string;
  tickerLabel: string;
  /** Column-filter persist key for the per-signal log (default "<route>-signal-log"). */
  filterKey?: string;
  /** Metric runs (docs/metric-expansion-plan.md M5): "Signal on {metric} · returns on price".
   *  The page computes the signal on the metric and passes PRICE as the result's closes. */
  signalNote?: string | null;
}

export function EvaluatorPanelResult({
  result,
  loading,
  setupLabel,
  tickerLabel,
  filterKey,
  signalNote,
}: EvaluatorPanelResultProps) {
  if (loading) {
    return (
      <div className="bg-card border border-border rounded p-4 text-sm text-muted-foreground">
        Evaluating setup…
      </div>
    );
  }

  if (!result) {
    return (
      <div className="bg-card border border-border rounded p-4 text-xs text-muted-foreground">
        Configure your indicator parameters above and click{" "}
        <span className="font-semibold text-foreground">Evaluate</span> to see hit rate,
        average return, and signal count for this exact setup.
      </div>
    );
  }

  if (result.signalCount === 0) {
    return (
      <div className="bg-card border border-border rounded p-4 text-xs">
        <div className="text-foreground font-medium mb-1">No signals fired</div>
        <div className="text-muted-foreground">
          The setup{" "}
          <span className="font-mono text-amber-300">{setupLabel}</span> produced 0
          signals on <span className="font-mono">{tickerLabel}</span> across the available
          history. Try relaxing parameters or pick a different ticker.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="bg-card border border-border rounded p-3">
        <div className="flex items-baseline justify-between gap-3 mb-2">
          <div>
            <div className="text-xs text-muted-foreground flex items-center gap-1">Setup <HintExplainer id="shared-eval-stats" /></div>
            <div className="text-sm font-semibold text-foreground font-mono">
              {setupLabel}
            </div>
            {signalNote && <div className="text-[10px] text-amber-300 font-mono" data-testid="shared-eval-signal-note">{signalNote}</div>}
          </div>
          <div className="text-right">
            <div className="text-xs text-muted-foreground">Instrument</div>
            <div className="text-sm font-semibold text-foreground font-mono">
              {tickerLabel}
            </div>
          </div>
          <div className="text-right">
            <div className="text-xs text-muted-foreground">Signals</div>
            <div className="text-sm font-semibold text-foreground font-mono">
              {result.signalCount}
            </div>
          </div>
          <div className="text-right">
            <div className="text-xs text-muted-foreground">Window</div>
            <div className="text-xs text-foreground font-mono">
              <BarTime at={result.firstSignalDate} /> → <BarTime at={result.lastSignalDate} />
            </div>
          </div>
        </div>
        <SignalStatsTable rows={result.rows} />
      </div>

      <div className="bg-card border border-border rounded p-3">
        <div className="text-xs text-muted-foreground mb-2">
          Equity curve (cumulative 1M return per signal, direction-adjusted)
        </div>
        <EquityCurveChart result={result} />
      </div>

      <SignalDetailTable signals={result.signals} filterKey={filterKey} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// EvaluatorPanelLoader (named export: H in bundle → EvaluatorPanelLoader)
// Loads fundamentals + macro then renders HitConditionsTable
// ---------------------------------------------------------------------------

export interface EvaluatorPanelLoaderProps {
  ticker: string;
  priceContext: PriceContext;
  signals: SignalProfile[];
  defaultHorizon?: string;
  useBand?: boolean;
  direction?: "buy" | "sell";
  title?: string;
  /** Column-filter persist key for the hit-conditions table. Default:
   *  "<route>-hit-conditions" for the main panel (title "Hit Conditions - ..."
   *  or no title), "<route>-hit-conditions-<hash(direction|title)>" for
   *  inline per-row instances so concurrent panels never collide. */
  filterKey?: string;
}

export function EvaluatorPanelLoader({
  ticker,
  priceContext,
  signals,
  defaultHorizon = "1M",
  useBand = false,
  direction = "buy",
  title,
  filterKey,
}: EvaluatorPanelLoaderProps) {
  const [context, setContext] = React.useState<FeatureContext | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState("Loading…");
  // User-added fundamentals ride along with the built-in fetch list.
  const extraMetrics = useExtraFeatureMetrics();

  React.useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        setStatus("Loading fundamentals…");
        const fundamentals: Record<string, (number | null)[]> = {};
        const evalBar: EvalBar = priceContext.bar ?? inferBarMode(priceContext.dates);
        const hourlyAxis = evalBar === "hourly";

        // For pair mode, use legA as the fundamental source ticker
        const fundTicker =
          priceContext.mode === "pair" && priceContext.pairLegA
            ? priceContext.pairLegA
            : ticker;

        const fundResults = await Promise.all(
          [...FUNDAMENTAL_METRICS, ...extraMetrics].map(async (metric) => {
            try {
              const series = await fetchMetricSeries(fundTicker, metric);
              const pts = series.dates
                .map((time, idx) => ({ time, value: series.values[idx] }))
                .filter((p): p is { time: string; value: number } => p.value != null);
              return [metric, alignSeriesToDates(pts, priceContext.dates, hourlyAxis)] as const;
            } catch {
              return [
                metric,
                new Array(priceContext.dates.length).fill(null),
              ] as const;
            }
          })
        );
        if (cancelled) return;
        for (const [metric, arr] of fundResults) {
          fundamentals[metric] = arr;
        }

        setStatus("Loading macro series…");
        const macro: Record<string, (number | null)[]> = {};
        try {
          const macroBatch = await fetchMacroSeriesBatch(MACRO_SERIES);
          if (cancelled) return;
          const macroByKey = new Map(macroBatch.map((m) => [m.seriesKey, m]));
          for (const key of MACRO_SERIES) {
            const entry = macroByKey.get(key);
            const pts = entry
              ? entry.dates
                  .map((time, idx) => ({ time, value: entry.values[idx] }))
                  .filter((p): p is { time: string; value: number } => p.value != null)
              : [];
            macro[key] = alignSeriesToDates(pts, priceContext.dates, hourlyAxis);
          }
        } catch {
          for (const key of MACRO_SERIES) {
            macro[key] = new Array(priceContext.dates.length).fill(null);
          }
        }
        if (cancelled) return;

        setContext({
          prices: priceContext.prices,
          highs: priceContext.highs,
          lows: priceContext.lows,
          volumes: priceContext.volumes,
          dates: priceContext.dates,
          benchmarkPrices: priceContext.benchmarkPrices,
          fundamentals,
          macro,
          fundTicker,
          bar: evalBar,
        });
      } catch (err: unknown) {
        if (!cancelled) {
          setError(
            String((err as { message?: string })?.message ?? err)
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [ticker, priceContext, extraMetrics]);

  if (error) {
    return (
      <div className="border border-red-500/30 rounded p-2 bg-red-500/5 mt-2">
        <div className="text-[10px] text-red-300 font-mono">
          Hit Conditions failed to load: {error}
        </div>
      </div>
    );
  }

  if (context) {
    return (
      <HitConditionsTable
        signals={signals}
        context={context}
        defaultHorizon={defaultHorizon}
        useBand={useBand}
        direction={direction}
        title={title}
        filterKey={filterKey}
      />
    );
  }

  return (
    <div className="border border-border/30 rounded p-2 bg-card/30 mt-2">
      <div className="text-[10px] text-muted-foreground font-mono">
        Hit Conditions — {status}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// buildBacktestResult (named export: e in bundle → buildBacktestResult)
// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// Bundle alias exports (minified names used by optimizer pages)
// e = buildBacktestResult, E = EvaluatorPanelResult, H = EvaluatorPanelLoader
// ---------------------------------------------------------------------------
export {
  buildBacktestResult as e,
  EvaluatorPanelResult as E,
  EvaluatorPanelLoader as H,
};
/** For scripts/test-hourly-hit-conditions.ts: the built-in features and the series alignment. */
export { FEATURES as HIT_CONDITION_FEATURES, alignSeriesToDates };
