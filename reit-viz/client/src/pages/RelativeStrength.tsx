// Reconstructed from recovered-bundle/RelativeStrength-DwYUHZhC.js on 2026-06-11
import { useState, useMemo, useCallback } from "react";
import { getClassTaxonomy, visibleClassKey } from "@/lib/classTaxonomy";
import { useAppContext } from "@/lib/appContext";
import { useLocalStorage } from "@/lib/useLocalStorage";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { fetchWorkbookTickers } from "@/lib/fetchWorkbookTickers";
import { fetchTradingDates } from "@/lib/fetchTradingDates";
import { fetchMetricSeries, type MetricSeriesPoint } from "@/lib/fetchMetricSeries";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Settings, Loader2, Download, LineChart } from "lucide-react";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { formatMetricValue, getTickers } from "@/lib/dataService";
import { useQuery } from "@tanstack/react-query";
import { groupMetricsByCategory } from "@/lib/metricCategories";
import { fundamentalInfo } from "@/lib/metricCatalog";
import { useFundamentalPeriods, periodLabelFor } from "@/lib/fundamentalPeriods";
import PeriodChip from "@/components/PeriodChip";
import { PairSeriesDetailOverlay } from "@/pages/PairRatios";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { driverScan } from "@/lib/driverScan";
import { Play as PlayIcon } from "@/lib/icons";
import { useBasketScope, BasketScopeSelect } from "@/components/BasketScopeSelect";

// ─── Types ────────────────────────────────────────────────────────────────────

interface MetricDef {
  key: string;
  label: string;
  family: "valuation" | "growth" | "technical" | "custom";
  direction: 1 | -1;
}

interface MatrixPanel {
  tickers: string[];
  dates: string[];
  matrix: Float64Array[];
}

interface MetricPanelResult {
  xsPeer: MatrixPanel;
  xsUniverse: MatrixPanel;
  tsZ: MatrixPanel;
  direction: 1 | -1;
}

interface SnapshotRow {
  ticker: string;
  score: number;
  scorePercentile: number;
  breakdown: BreakdownRow[];
}

interface BreakdownRow {
  metric: string;
  label: string;
  family: string;
  raw: number;
  xsPeer: number;
  xsUniverse: number;
  tsZ: number;
  contribution: number;
}

interface BacktestBucketStat {
  bucket: string;
  horizon: string;
  n: number;
  meanReturn: number;
  medianReturn: number;
  hitRate: number;
}

interface BacktestLongShort {
  horizon: string;
  n: number;
  meanReturn: number;
  hitRate: number;
  sharpe: number;
}

interface BacktestResult {
  nObservations: number;
  nDates: number;
  bucketStats: BacktestBucketStat[];
  longShort: BacktestLongShort[];
  icPerDate: { date: string; horizon: string; ic: number | null }[];
  icMeans: Record<string, number | null>;
  icStds: Record<string, number | null>;
  equityCurve: { date: string; long: number; short: number; ls: number }[];
}

interface RunResult {
  asOfDate: string;
  snapshot: SnapshotRow[];
  config: RseConfig;
  backtest: BacktestResult | null;
}

interface RseConfig {
  metrics: string[];
  weights: Record<string, number>;
  /** User-added metrics (any picker metric, parsed fundamentals included)
   *  with their own direction; family "custom". */
  extraDefs?: MetricDef[];
  alpha: number;
  xs: {
    scope: "peer" | "universe" | "blend";
    peerWeight: number;
    peerDimension: string;
  };
  ts: {
    window: "rolling" | "expanding";
    rollingBars: number;
    minBars: number;
  };
}

// ─── Constants ────────────────────────────────────────────────────────────────

// Keys must match workbook metric names exactly (see GET /api/ticker/<sym>).
// FY1 multiples are stored with parens: "P/AFFO (FY1)".
const METRIC_DEFS: MetricDef[] = [
  { key: "P/AFFO FY2",            label: "P/AFFO FY2",         family: "valuation", direction: -1 },
  { key: "P/AFFO (FY1)",          label: "P/AFFO FY1",         family: "valuation", direction: -1 },
  { key: "P/FFO FY2",             label: "P/FFO FY2",          family: "valuation", direction: -1 },
  { key: "P/FFO (FY1)",           label: "P/FFO FY1",          family: "valuation", direction: -1 },
  { key: "EV/EBITDA FY2",         label: "EV/EBITDA FY2",      family: "valuation", direction: -1 },
  { key: "Dividend Yield",        label: "Dividend Yield",     family: "valuation", direction:  1 },
  { key: "FY2 AFFO Growth",       label: "FY2 AFFO Growth",    family: "growth",    direction:  1 },
  { key: "FY1 AFFO Growth",       label: "FY1 AFFO Growth",    family: "growth",    direction:  1 },
  { key: "FY2 FFO Growth",        label: "FY2 FFO Growth",     family: "growth",    direction:  1 },
  { key: "FY2 EPS Growth",        label: "FY2 EPS Growth",     family: "growth",    direction:  1 },
  { key: "Dividend / AFFO payout",label: "AFFO Payout Ratio",  family: "growth",    direction: -1 },
  { key: "1M Price Chg%",         label: "1M Momentum",        family: "technical", direction:  1 },
  { key: "3M Price Chg%",         label: "3M Momentum",        family: "technical", direction:  1 },
  { key: "6M Price Chg%",         label: "6M Momentum",        family: "technical", direction:  1 },
  { key: "% off 52wk High",       label: "% off 52wk High",    family: "technical", direction:  1 },
  { key: "Short Interest%",       label: "Short Interest %",   family: "technical", direction: -1 },
];

const METRIC_MAP: Record<string, MetricDef> = Object.fromEntries(METRIC_DEFS.map(m => [m.key, m]));
/** Built-in defs + the config's user-added ones. */
const metricMapFor = (config: RseConfig): Record<string, MetricDef> =>
  config.extraDefs?.length ? { ...METRIC_MAP, ...Object.fromEntries(config.extraDefs.map(m => [m.key, m])) } : METRIC_MAP;

const FAMILY_LABELS: Record<string, string> = {
  valuation: "Valuation",
  growth: "Growth & Quality",
  technical: "Technicals",
  custom: "Custom",
};

const FAMILIES = ["valuation", "growth", "technical", "custom"] as const;

const HORIZON_WINDOWS = [
  { days:   5, label: "1W" },
  { days:  21, label: "1M" },
  { days:  63, label: "3M" },
  { days: 126, label: "6M" },
  { days: 252, label: "12M" },
];

const DEFAULT_METRICS = ["P/AFFO FY2", "P/FFO FY2", "FY2 AFFO Growth", "Dividend Yield", "3M Price Chg%", "% off 52wk High"];

// Max trading days a metric's last value is carried forward (~1 month);
// parsed fundamentals print once a quarter / year, so they carry ~18 months.
const FFILL_BARS = 21;
const ffillBarsFor = (metric: string) => (fundamentalInfo(metric) ? 378 : FFILL_BARS);

const DEFAULT_CONFIG: RseConfig = {
  metrics: DEFAULT_METRICS,
  weights: Object.fromEntries(DEFAULT_METRICS.map(k => [k, 1])),
  alpha: 0.6,
  xs: { scope: "blend", peerWeight: 0.7, peerDimension: "subindustry" },
  ts: { window: "rolling", rollingBars: 504, minBars: 60 },
};

// ─── Math helpers ─────────────────────────────────────────────────────────────

function createMatrix(tickers: string[], dates: string[]): MatrixPanel {
  const matrix = tickers.map(() => {
    const row = new Float64Array(dates.length);
    row.fill(NaN);
    return row;
  });
  return { tickers, dates, matrix };
}

function fillMatrixRow(panel: MatrixPanel, tickerIdx: number, series: MetricSeriesPoint[]) {
  const dateIndex = new Map<string, number>();
  for (let i = 0; i < panel.dates.length; i++) dateIndex.set(panel.dates[i], i);
  const row = panel.matrix[tickerIdx];
  for (const point of series) {
    const idx = dateIndex.get(point.time);
    if (idx !== undefined && point.value != null && Number.isFinite(point.value)) row[idx] = point.value;
  }
}

// Carry each metric's last known value forward up to maxBars trading days, so
// sparsely-updated fundamentals (e.g. Dividend / AFFO payout, which can lag the
// price series by days or weeks) still count in the snapshot. Prices are NEVER
// forward-filled — stale prices would fabricate flat returns in the backtest.
function forwardFillMatrix(panel: MatrixPanel, maxBars: number) {
  for (const row of panel.matrix) {
    let lastVal = NaN;
    let age = 0;
    for (let d = 0; d < row.length; d++) {
      if (Number.isFinite(row[d])) {
        lastVal = row[d];
        age = 0;
      } else if (Number.isFinite(lastVal) && ++age <= maxBars) {
        row[d] = lastVal;
      }
    }
  }
}

function percentileRank(value: number, array: Float64Array | number[]): number {
  if (!Number.isFinite(value)) return NaN;
  let below = 0, equal = 0, total = 0;
  for (let i = 0; i < array.length; i++) {
    const v = array[i];
    if (Number.isFinite(v)) { total++; if (v < value) below++; else if (v === value) equal++; }
  }
  return total === 0 ? NaN : (below + 0.5 * equal) / total * 100;
}

function meanStd(arr: Float64Array | number[]): { mean: number; std: number; n: number } {
  let sum = 0, n = 0;
  for (let i = 0; i < arr.length; i++) { const v = arr[i]; if (Number.isFinite(v)) { sum += v; n++; } }
  if (n === 0) return { mean: NaN, std: NaN, n: 0 };
  const mean = sum / n;
  if (n < 2) return { mean, std: NaN, n };
  let ss = 0;
  for (let i = 0; i < arr.length; i++) { const v = arr[i]; if (Number.isFinite(v)) ss += (v - mean) ** 2; }
  return { mean, std: Math.sqrt(ss / (n - 1)), n };
}

function clampZ(z: number, cap = 4): number {
  return Number.isFinite(z) ? Math.max(-cap, Math.min(cap, z)) : NaN;
}

function buildPeerIndex(tickers: { [key: string]: unknown }[], dimension: string): Map<number, string> {
  const peerMap = new Map<number, string>();
  for (let i = 0; i < tickers.length; i++) {
    const val = (tickers[i] as Record<string, unknown>)[dimension];
    peerMap.set(i, typeof val === "string" && val.length > 0 ? val : "__UNCLASSIFIED__");
  }
  return peerMap;
}

function computeXsPercentile(panel: MatrixPanel, scope: "universe" | "peer", peerIndex?: Map<number, string>): MatrixPanel {
  const nTickers = panel.tickers.length;
  const nDates = panel.dates.length;
  const result = createMatrix(panel.tickers, panel.dates);

  if (scope === "universe") {
    for (let d = 0; d < nDates; d++) {
      const col = new Float64Array(nTickers);
      for (let t = 0; t < nTickers; t++) col[t] = panel.matrix[t][d];
      for (let t = 0; t < nTickers; t++) result.matrix[t][d] = percentileRank(col[t], col);
    }
    return result;
  }

  if (!peerIndex) throw new Error("peerIndex required for peer scope");
  const groups = new Map<string, number[]>();
  for (let i = 0; i < nTickers; i++) {
    const g = peerIndex.get(i) || "__UNCLASSIFIED__";
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(i);
  }
  for (let d = 0; d < nDates; d++) {
    for (const [, members] of groups) {
      const groupVals = new Float64Array(members.length);
      for (let i = 0; i < members.length; i++) groupVals[i] = panel.matrix[members[i]][d];
      for (let i = 0; i < members.length; i++) result.matrix[members[i]][d] = percentileRank(groupVals[i], groupVals);
    }
  }
  return result;
}

function computeTsZ(panel: MatrixPanel, opts: { window: "rolling" | "expanding"; rollingBars: number; minBars: number }): MatrixPanel {
  const nTickers = panel.tickers.length;
  const nDates = panel.dates.length;
  const result = createMatrix(panel.tickers, panel.dates);
  const minBars = Math.max(2, opts.minBars);

  for (let t = 0; t < nTickers; t++) {
    const row = panel.matrix[t];
    const out = result.matrix[t];
    if (opts.window === "expanding") {
      let sum = 0, sumSq = 0, cnt = 0;
      for (let d = 0; d < nDates; d++) {
        const v = row[d];
        if (Number.isFinite(v)) {
          if (cnt >= minBars) {
            const mean = sum / cnt;
            const variance = sumSq / cnt - mean * mean;
            const std = variance > 0 ? Math.sqrt(variance * cnt / (cnt - 1)) : NaN;
            out[d] = Number.isFinite(std) && std > 0 ? clampZ((v - mean) / std) : NaN;
          }
          sum += v; sumSq += v * v; cnt++;
        }
      }
    } else {
      // Sliding-window Welford mean/variance over a ring buffer of the last
      // `windowSize` finite values — O(1) amortised per bar. (Recomputing
      // meanStd over the window plus Array.shift() per bar was O(W) per bar:
      // ~8 s of main-thread work per Run at the default 504-bar window.)
      // The window is re-summed exactly every `windowSize` inserts to cancel
      // drift, and a near-zero std falls back to the exact two-pass meanStd so
      // flat windows behave exactly as before (std 0 → no z-score).
      const windowSize = Math.max(minBars, Math.floor(opts.rollingBars) || minBars, 1);
      const ring = new Float64Array(windowSize);
      let head = 0, n = 0, mean = 0, m2 = 0, sinceResync = 0;
      const at = (k: number) => ring[(head - n + k + windowSize) % windowSize]; // k-th oldest
      const exact = () => {
        let s1 = 0; for (let k = 0; k < n; k++) s1 += at(k);
        const mu = s1 / n;
        let s2 = 0; for (let k = 0; k < n; k++) { const e = at(k) - mu; s2 += e * e; }
        return { mu, s2 };
      };
      for (let d = 0; d < nDates; d++) {
        const v = row[d];
        if (n >= minBars && n >= 2 && Number.isFinite(v)) {
          let mu = mean, std = Math.sqrt(Math.max(0, m2) / (n - 1));
          if (!(std > 1e-6 * Math.max(1, Math.abs(mean)))) { const e = exact(); mu = e.mu; std = Math.sqrt(e.s2 / (n - 1)); }
          if (std > 0) out[d] = clampZ((v - mu) / std);
        }
        if (Number.isFinite(v)) {
          if (n === windowSize) {
            const old = ring[head];
            n--;
            if (n === 0) { mean = 0; m2 = 0; } else { const dOld = old - mean; mean -= dOld / n; m2 -= dOld * (old - mean); }
          }
          ring[head] = v; head = (head + 1) % windowSize;
          n++;
          const dNew = v - mean; mean += dNew / n; m2 += dNew * (v - mean);
          if (++sinceResync >= windowSize) { sinceResync = 0; const e = exact(); mean = e.mu; m2 = e.s2; }
        }
      }
    }
  }
  return result;
}

function computeCompositeScoreMatrix(
  metricPanels: Record<string, MetricPanelResult>,
  config: RseConfig
): MatrixPanel {
  const validMetrics = config.metrics.filter(m => metricPanels[m]);
  if (validMetrics.length === 0) {
    const first = Object.values(metricPanels)[0];
    if (!first) throw new Error("No panels provided");
    return createMatrix(first.xsUniverse.tickers, first.xsUniverse.dates);
  }

  const base = metricPanels[validMetrics[0]].xsUniverse;
  const nTickers = base.tickers.length;
  const nDates = base.dates.length;
  const result = createMatrix(base.tickers, base.dates);

  let totalWeight = 0;
  const weights: Record<string, number> = {};
  for (const m of validMetrics) { const w = config.weights[m] ?? 1; weights[m] = w; totalWeight += w; }
  if (totalWeight === 0) totalWeight = 1;

  const peerFraction = config.xs.scope === "peer" ? 1 : config.xs.scope === "universe" ? 0 : config.xs.peerWeight;
  const univFraction = 1 - peerFraction;

  for (let t = 0; t < nTickers; t++) {
    for (let d = 0; d < nDates; d++) {
      let weightedSum = 0, weightSumUsed = 0;
      for (const m of validMetrics) {
        const panel = metricPanels[m];
        const wNorm = weights[m] / totalWeight;
        const direction = panel.direction;
        const xsPeer = panel.xsPeer.matrix[t][d];
        const xsUniv = panel.xsUniverse.matrix[t][d];
        let xs = NaN;
        if (config.xs.scope === "peer") xs = xsPeer;
        else if (config.xs.scope === "universe") xs = xsUniv;
        else if (Number.isFinite(xsPeer) && Number.isFinite(xsUniv)) xs = peerFraction * xsPeer + univFraction * xsUniv;
        else if (Number.isFinite(xsPeer)) xs = xsPeer;
        else if (Number.isFinite(xsUniv)) xs = xsUniv;

        const xsScore = Number.isFinite(xs) ? (direction === 1 ? xs : 100 - xs) : NaN;
        const tsZ = panel.tsZ.matrix[t][d];
        const tsZDir = Number.isFinite(tsZ) ? tsZ * direction : NaN;
        const tsScore = Number.isFinite(tsZDir) ? Math.max(0, Math.min(100, 50 + 12.5 * tsZDir)) : NaN;

        let combined: number;
        if (Number.isFinite(xsScore) && Number.isFinite(tsScore)) combined = config.alpha * xsScore + (1 - config.alpha) * tsScore;
        else if (Number.isFinite(xsScore)) combined = xsScore;
        else if (Number.isFinite(tsScore)) combined = tsScore;
        else continue;

        weightedSum += wNorm * combined;
        weightSumUsed += wNorm;
      }
      if (weightSumUsed > 0) result.matrix[t][d] = weightedSum / weightSumUsed;
    }
  }
  return result;
}

function buildSnapshot(
  metricPanels: Record<string, MetricPanelResult>,
  rawPanels: Record<string, MatrixPanel>,
  compositePanel: MatrixPanel,
  config: RseConfig,
  dateIdx: number
): SnapshotRow[] {
  const nTickers = compositePanel.tickers.length;
  const validMetrics = config.metrics.filter(m => metricPanels[m]);

  let totalWeight = 0;
  const weights: Record<string, number> = {};
  for (const m of validMetrics) { const w = config.weights[m] ?? 1; weights[m] = w; totalWeight += w; }
  if (totalWeight === 0) totalWeight = 1;

  const peerFraction = config.xs.scope === "peer" ? 1 : config.xs.scope === "universe" ? 0 : config.xs.peerWeight;
  const univFraction = 1 - peerFraction;

  const compositeCol = new Float64Array(nTickers);
  for (let t = 0; t < nTickers; t++) compositeCol[t] = compositePanel.matrix[t][dateIdx];

  const rows: SnapshotRow[] = [];
  for (let t = 0; t < nTickers; t++) {
    const score = compositeCol[t];
    if (!Number.isFinite(score)) continue;
    const breakdown: BreakdownRow[] = [];
    const metricMap = metricMapFor(config);
    for (const m of validMetrics) {
      const metaDef = metricMap[m];
      if (!metaDef) continue;
      const panel = metricPanels[m];
      const rawPanel = rawPanels[m];
      const raw = rawPanel ? rawPanel.matrix[t][dateIdx] : NaN;
      const xsPeer = panel.xsPeer.matrix[t][dateIdx];
      const xsUniv = panel.xsUniverse.matrix[t][dateIdx];
      const tsZ = panel.tsZ.matrix[t][dateIdx];
      const direction = panel.direction;

      let xs = NaN;
      if (config.xs.scope === "peer") xs = xsPeer;
      else if (config.xs.scope === "universe") xs = xsUniv;
      else if (Number.isFinite(xsPeer) && Number.isFinite(xsUniv)) xs = peerFraction * xsPeer + univFraction * xsUniv;
      else if (Number.isFinite(xsPeer)) xs = xsPeer;
      else if (Number.isFinite(xsUniv)) xs = xsUniv;

      const xsScore = Number.isFinite(xs) ? (direction === 1 ? xs : 100 - xs) : NaN;
      const tsZDir = Number.isFinite(tsZ) ? tsZ * direction : NaN;
      const tsScore = Number.isFinite(tsZDir) ? Math.max(0, Math.min(100, 50 + 12.5 * tsZDir)) : NaN;
      let combined: number;
      if (Number.isFinite(xsScore) && Number.isFinite(tsScore)) combined = config.alpha * xsScore + (1 - config.alpha) * tsScore;
      else if (Number.isFinite(xsScore)) combined = xsScore;
      else if (Number.isFinite(tsScore)) combined = tsScore;
      else combined = NaN;

      const wNorm = weights[m] / totalWeight;
      breakdown.push({
        metric: m,
        label: metaDef.label,
        family: metaDef.family,
        raw,
        xsPeer,
        xsUniverse: xsUniv,
        tsZ,
        contribution: Number.isFinite(combined) ? wNorm * combined : NaN,
      });
    }
    rows.push({ ticker: compositePanel.tickers[t], score, scorePercentile: percentileRank(score, compositeCol), breakdown });
  }
  rows.sort((a, b) => b.score - a.score);
  return rows;
}

// ─── Backtest helpers ─────────────────────────────────────────────────────────

function arrayMean(arr: number[]): number {
  if (arr.length === 0) return NaN;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function arrayMedian(arr: number[]): number {
  if (arr.length === 0) return NaN;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function arrayStd(arr: number[]): number {
  if (arr.length < 2) return NaN;
  const m = arrayMean(arr);
  return Math.sqrt(arr.reduce((s, v) => s + (v - m) ** 2, 0) / (arr.length - 1));
}

function assignBuckets(scores: Float64Array, nBuckets: number): Int16Array {
  const n = scores.length;
  const result = new Int16Array(n).fill(-1);
  const valid: { i: number; s: number }[] = [];
  for (let i = 0; i < n; i++) if (Number.isFinite(scores[i])) valid.push({ i, s: scores[i] });
  if (valid.length < nBuckets) return result;
  valid.sort((a, b) => b.s - a.s);
  const step = valid.length / nBuckets;
  for (let i = 0; i < valid.length; i++) {
    result[valid[i].i] = Math.min(nBuckets - 1, Math.floor(i / step));
  }
  return result;
}

function runBacktest(compositePanel: MatrixPanel, pricePanel: MatrixPanel, opts: { nBuckets: number; rebalanceBars: number; hitThreshold: number }): BacktestResult {
  const nTickers = compositePanel.tickers.length;
  const nDates = compositePanel.dates.length;
  const { nBuckets, rebalanceBars, hitThreshold } = opts;

  const bucketReturns: Record<string, Record<string, number[]>> = {};
  const bucketHits: Record<string, Record<string, number[]>> = {};
  for (const h of HORIZON_WINDOWS) { bucketReturns[h.label] = {}; bucketHits[h.label] = {}; for (let b = 0; b < nBuckets; b++) { bucketReturns[h.label][`D${b+1}`] = []; bucketHits[h.label][`D${b+1}`] = []; } }

  const icPerDate: { date: string; horizon: string; ic: number | null }[] = [];
  const longShortByHorizon: Record<string, { date: string; ret: number }[]> = {};
  const equityCurveLong: { date: string; ret: number }[] = [];
  const equityCurveShort: { date: string; ret: number }[] = [];
  for (const h of HORIZON_WINDOWS) longShortByHorizon[h.label] = [];

  const rebalDates = new Set<string>();
  let nObs = 0;

  // A typed/saved 0 or negative step would never advance (infinite loop → tab freeze).
  const step = Number.isFinite(rebalanceBars) && rebalanceBars >= 1 ? Math.floor(rebalanceBars) : 21;
  for (let d = 0; d < nDates; d += step) {
    const scores = new Float64Array(nTickers);
    for (let t = 0; t < nTickers; t++) scores[t] = NaN;
    for (let t = 0; t < nTickers; t++) scores[t] = compositePanel.matrix[t][d];
    const buckets = assignBuckets(scores, nBuckets);

    for (const h of HORIZON_WINDOWS) {
      const futureIdx = d + h.days;
      if (futureIdx >= nDates) continue;
      const observations: { ret: number; bucket: number; score: number }[] = [];
      for (let t = 0; t < nTickers; t++) {
        const pNow = pricePanel.matrix[t][d];
        const pFut = pricePanel.matrix[t][futureIdx];
        const score = scores[t];
        const bucket = buckets[t];
        if (Number.isFinite(pNow) && Number.isFinite(pFut) && pNow > 0 && Number.isFinite(score) && bucket >= 0) {
          observations.push({ ret: pFut / pNow - 1, bucket, score });
        }
      }
      if (observations.length < nBuckets * 2) continue;
      rebalDates.add(compositePanel.dates[d]);
      for (const { ret, bucket } of observations) {
        const key = `D${bucket + 1}`;
        bucketReturns[h.label][key].push(ret);
        bucketHits[h.label][key].push(ret >= hitThreshold ? 1 : 0);
      }
      const rets = observations.map(o => o.ret);
      const icScores = observations.map(o => o.score);
      const ic = (driverScan as (x: number[], y: number[]) => number | null)(icScores, rets);
      icPerDate.push({ date: compositePanel.dates[d], horizon: h.label, ic });

      const q1Rets = observations.filter(o => o.bucket === 0).map(o => o.ret);
      const qLast = observations.filter(o => o.bucket === nBuckets - 1).map(o => o.ret);
      if (q1Rets.length > 0 && qLast.length > 0) {
        longShortByHorizon[h.label].push({ date: compositePanel.dates[d], ret: arrayMean(q1Rets) - arrayMean(qLast) });
      }
      if (h.label === "1M") nObs += observations.length;
    }

    // 1M equity curve
    const fut1M = d + 21;
    if (fut1M < nDates) {
      const q1 = [], qLast: number[] = [];
      for (let t = 0; t < nTickers; t++) {
        const pNow = pricePanel.matrix[t][d], pFut = pricePanel.matrix[t][fut1M];
        if (Number.isFinite(pNow) && Number.isFinite(pFut) && pNow > 0 && buckets[t] >= 0) {
          if (buckets[t] === 0) q1.push(pFut / pNow - 1);
          if (buckets[t] === nBuckets - 1) qLast.push(pFut / pNow - 1);
        }
      }
      if (q1.length && qLast.length) {
        equityCurveLong.push({ date: compositePanel.dates[d], ret: arrayMean(q1) });
        equityCurveShort.push({ date: compositePanel.dates[d], ret: arrayMean(qLast) });
      }
    }
  }

  const bucketStats: BacktestBucketStat[] = [];
  for (const h of HORIZON_WINDOWS) {
    for (let b = 0; b < nBuckets; b++) {
      const key = `D${b + 1}`;
      const rets = bucketReturns[h.label][key];
      const hits = bucketHits[h.label][key];
      bucketStats.push({ bucket: key, horizon: h.label, n: rets.length, meanReturn: rets.length ? arrayMean(rets) : NaN, medianReturn: rets.length ? arrayMedian(rets) : NaN, hitRate: hits.length ? arrayMean(hits) : NaN });
    }
  }

  const longShort: BacktestLongShort[] = HORIZON_WINDOWS.map(h => {
    const spreads = longShortByHorizon[h.label].map(e => e.ret);
    if (spreads.length === 0) return { horizon: h.label, n: 0, meanReturn: NaN, hitRate: NaN, sharpe: NaN };
    const mean = arrayMean(spreads);
    const std = arrayStd(spreads);
    const hitRate = arrayMean(spreads.map(r => r > 0 ? 1 : 0));
    const annFactor = 252 / Math.max(1, h.days);
    const sharpe = Number.isFinite(std) && std > 0 ? mean * annFactor / (std * Math.sqrt(annFactor)) : NaN;
    return { horizon: h.label, n: spreads.length, meanReturn: mean, hitRate, sharpe };
  });

  const icMeans: Record<string, number | null> = {};
  const icStds: Record<string, number | null> = {};
  for (const h of HORIZON_WINDOWS) {
    const ics = icPerDate.filter(x => x.horizon === h.label && x.ic !== null).map(x => x.ic as number);
    icMeans[h.label] = ics.length ? arrayMean(ics) : null;
    icStds[h.label] = ics.length > 1 ? arrayStd(ics) : null;
  }

  let longCum = 1, shortCum = 1, lsCum = 1;
  const equityCurve: { date: string; long: number; short: number; ls: number }[] = [];
  for (let i = 0; i < equityCurveLong.length; i++) {
    longCum *= 1 + equityCurveLong[i].ret;
    shortCum *= 1 + equityCurveShort[i].ret;
    lsCum *= 1 + (equityCurveLong[i].ret - equityCurveShort[i].ret);
    equityCurve.push({ date: equityCurveLong[i].date, long: longCum, short: shortCum, ls: lsCum });
  }

  return { nObservations: nObs, nDates: rebalDates.size, bucketStats, longShort, icPerDate, icMeans, icStds, equityCurve };
}

// ─── Display helpers ──────────────────────────────────────────────────────────

function cx(...classes: (string | false | undefined | null)[]): string { return classes.filter(Boolean).join(" "); }
function fmtPct(v: number, decimals = 1): string { return Number.isFinite(v) ? v.toFixed(decimals) + "%" : "—"; }
function fmtNum(v: number, decimals = 2): string { return Number.isFinite(v) ? v.toFixed(decimals) : "—"; }

// ─── Sub-components ───────────────────────────────────────────────────────────

// Column filters shared by the decile tables and the full universe ranking.
// scorePercentile is already 0–100 (shown via fmtPct), so filter on it raw.
const RS_FILTER_COLUMNS: FilterColumn<SnapshotRow>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
  { key: "score", type: "num", label: "Score", get: (r) => r.score },
  { key: "pctile", type: "num", label: "Percentile", get: (r) => r.scorePercentile },
];

function DecileTable({ title, rows, positive }: { title: string; rows: SnapshotRow[]; positive: boolean }) {
  const sort = useTableSort<SnapshotRow>("", "desc", "desc", "rse-decile-" + title);
  const cf = useColumnFilters(RS_FILTER_COLUMNS, { persistKey: positive ? "rs-decile-long" : "rs-decile-short" });
  const filteredRows = useMemo(() => cf.apply(rows), [cf.apply, rows]);
  const displayRows = sort.apply(filteredRows, (row, key) => {
    switch (key) {
      case "ticker": return row.ticker;
      case "score": return row.score;
      case "pctile": return row.scorePercentile;
      default: return null;
    }
  });
  return (
    <div>
      <div className={cx("text-sm font-semibold mb-1", positive ? "text-green-600" : "text-red-600")}>{title}</div>
      <ColumnFilterBar cf={cf} shown={filteredRows.length} total={rows.length} className="mb-1" />
      <table className="w-full text-xs">
        <thead><tr className="text-left border-b">
          <th className="p-1"><SortHeader label="Ticker" columnKey="ticker" sort={sort} filter={<ColumnFilterButton cf={cf} columnKey="ticker" rows={rows} />} /></th>
          <th className="p-1 text-right"><SortHeader label="Score" columnKey="score" sort={sort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="score" rows={rows} />} /></th>
          <th className="p-1 text-right"><SortHeader label="Pctile" columnKey="pctile" sort={sort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="pctile" rows={rows} />} /></th>
        </tr></thead>
        <tbody>
          {displayRows.map(row => (
            <tr key={row.ticker} className="border-b hover:bg-muted/50">
              <td className="p-1 font-mono">{row.ticker}</td>
              <td className="p-1 text-right">{fmtNum(row.score)}</td>
              <td className="p-1 text-right">{fmtPct(row.scorePercentile)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function UniverseRankingPanel({ snapshot, asOfDate }: { snapshot: SnapshotRow[]; backtest: BacktestResult | null; asOfDate: string }) {
  const cf = useColumnFilters(RS_FILTER_COLUMNS, { persistKey: "rs-universe" });
  const filteredSnapshot = useMemo(() => cf.apply(snapshot), [cf.apply, snapshot]);
  const handleExport = () => {
    const header = "rank,ticker,score,percentile\n";
    const rows = filteredSnapshot.map((r, i) => `${i + 1},${r.ticker},${r.score.toFixed(2)},${r.scorePercentile.toFixed(1)}`).join("\n");
    const blob = new Blob([header + rows], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `rse-ranking-${asOfDate}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  const decileSize = Math.ceil(snapshot.length / 10);
  const rankSort = useTableSort<SnapshotRow>("", "desc", "desc", "rse-ranking");
  const rankedRows = rankSort.apply(filteredSnapshot, (row, key) => {
    switch (key) {
      case "ticker": return row.ticker;
      case "score": return row.score;
      case "pctile": return row.scorePercentile;
      default: return null;
    }
  });
  return (
    <div className="bg-card border rounded-md p-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-semibold">Universe Ranking (top = strongest)</h3>
        <Button size="sm" variant="outline" onClick={handleExport}><Download className="w-3 h-3 mr-1" /> CSV</Button>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <DecileTable title="Top Decile (LONG)" rows={snapshot.slice(0, decileSize)} positive={true} />
        <DecileTable title="Bottom Decile (SHORT)" rows={snapshot.slice(-decileSize).reverse()} positive={false} />
      </div>
      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Show full ranking ({snapshot.length} tickers)</summary>
        <ColumnFilterBar cf={cf} shown={filteredSnapshot.length} total={snapshot.length} className="mt-2" />
        <div className="mt-2 max-h-[400px] overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-card"><tr className="text-left border-b">
              <th className="p-1">#</th><th className="p-1"><SortHeader label="Ticker" columnKey="ticker" sort={rankSort} filter={<ColumnFilterButton cf={cf} columnKey="ticker" rows={snapshot} />} /></th>
              <th className="p-1 text-right"><SortHeader label="Score" columnKey="score" sort={rankSort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="score" rows={snapshot} />} /></th><th className="p-1 text-right"><SortHeader label="Percentile" columnKey="pctile" sort={rankSort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="pctile" rows={snapshot} />} /></th>
            </tr></thead>
            <tbody>
              {rankedRows.map((row, idx) => (
                <tr key={row.ticker} className="border-b hover:bg-muted/50">
                  <td className="p-1">{idx + 1}</td>
                  <td className="p-1 font-mono">{row.ticker}</td>
                  <td className="p-1 text-right">{fmtNum(row.score)}</td>
                  <td className="p-1 text-right">{fmtPct(row.scorePercentile)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function PerMetricEdge({ a, b, aSym, bSym }: { a: SnapshotRow; b: SnapshotRow; aSym: string; bSym: string }) {
  const pairs = new Map<string, { aRow: BreakdownRow; bRow: BreakdownRow }>();
  for (const aRow of a.breakdown) {
    const bRow = b.breakdown.find(r => r.metric === aRow.metric);
    if (bRow) pairs.set(aRow.metric, { aRow, bRow });
  }
  return (
    <div>
      <h4 className="text-sm font-semibold mb-2">Per-Metric Edge</h4>
      <table className="w-full text-xs">
        <thead><tr className="text-left border-b">
          <th className="p-1">Metric</th>
          <th className="p-1 text-right">{aSym} contrib</th>
          <th className="p-1 text-right">{bSym} contrib</th>
          <th className="p-1 text-right">Δ (A−B)</th>
        </tr></thead>
        <tbody>
          {[...pairs.entries()].map(([metric, { aRow, bRow }]) => {
            const diff = (aRow.contribution || 0) - (bRow.contribution || 0);
            return (
              <tr key={metric} className="border-b">
                <td className="p-1">{aRow.label}</td>
                <td className="p-1 text-right">{fmtNum(aRow.contribution)}</td>
                <td className="p-1 text-right">{fmtNum(bRow.contribution)}</td>
                <td className={cx("p-1 text-right font-semibold", diff > 0 ? "text-green-600" : diff < 0 ? "text-red-600" : "")}>
                  {diff > 0 ? "+" : ""}{fmtNum(diff)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function PairConvictionPanel({ a, b, aSym, bSym, snapshot }: { a: SnapshotRow | undefined; b: SnapshotRow | undefined; aSym: string; bSym: string; snapshot: SnapshotRow[] }) {
  void snapshot;
  // A/B ratio chart overlay: null = closed, undefined = loading, [] = no data.
  const [ratioChart, setRatioChart] = useState<{ time: string; value: number }[] | undefined | null>(null);
  const openChart = async () => {
    setRatioChart(undefined);
    try {
      const d = await getYahooPairsRatio(aSym, bSym);
      setRatioChart(
        d ? d.dates.map((t, i) => ({ time: t, value: d.ratio[i] })).filter((p) => Number.isFinite(p.value)) : [],
      );
    } catch {
      setRatioChart([]);
    }
  };
  if (!a || !b) {
    return (
      <div className="bg-card border rounded-md p-4 text-sm text-muted-foreground">
        One or both tickers not found in scored universe: {!a ? aSym : ""} {!b ? bSym : ""}
      </div>
    );
  }
  const diff = a.score - b.score;
  const direction = diff > 0 ? `LONG ${aSym} / SHORT ${bSym}` : `LONG ${bSym} / SHORT ${aSym}`;
  const absDiff = Math.abs(diff);
  const conviction = absDiff > 25 ? "Strong" : absDiff > 10 ? "Moderate" : "Weak";
  return (
    <div className="bg-card border rounded-md p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Pair Conviction</h3>
        <button
          className="flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-border text-muted-foreground hover:text-foreground hover:bg-accent"
          onClick={openChart}
          title="Open the A/B price ratio with the full Charts-tab indicator suite"
          data-testid="rse-pair-chart"
        >
          <LineChart className="w-3 h-3" /> Chart
        </button>
      </div>
      <div className="text-center py-3 bg-muted/30 rounded">
        <div className="text-2xl font-bold">{direction}</div>
        <div className="text-sm text-muted-foreground mt-1">
          Spread: <strong>{diff.toFixed(1)}</strong> · Conviction: <strong>{conviction}</strong>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        {[{ sym: aSym, row: a }, { sym: bSym, row: b }].map(({ sym, row }) => (
          <div key={sym} className="border rounded p-3">
            <div className="font-bold text-lg">{sym}</div>
            <div className="text-3xl font-mono">{fmtNum(row.score)}</div>
            <div className="text-xs text-muted-foreground">Universe percentile: {fmtPct(row.scorePercentile)}</div>
          </div>
        ))}
      </div>
      <PerMetricEdge a={a} b={b} aSym={aSym} bSym={bSym} />

      {/* A/B ratio detail — shared chart stack with the full indicator suite. */}
      {ratioChart !== null && (
        <PairSeriesDetailOverlay
          onBack={() => setRatioChart(null)}
          heading={`${aSym} / ${bSym}`}
          subtitle="Price ratio"
          series={ratioChart}
          seriesTitle={`Ratio: ${aSym} / ${bSym} — Price`}
          storageKey="reit-viz:rse-pair-indicators"
          testid="rse-pair-detail"
        />
      )}
    </div>
  );
}

function SingleNamePanel({ row, sym, asOfDate }: { row: SnapshotRow | undefined; sym: string; snapshot: SnapshotRow[]; asOfDate?: string }) {
  // Parsed fundamentals in the breakdown: the print's period after the raw
  // value (the raw is carried forward, so label by the as-of date).
  const fundPeriods = useFundamentalPeriods();
  if (!row) return <div className="bg-card border rounded-md p-4 text-sm text-muted-foreground">Ticker {sym} not found in scored universe.</div>;
  const pctile = row.scorePercentile;
  const stance = pctile >= 70 ? "OVERWEIGHT" : pctile <= 30 ? "UNDERWEIGHT" : "NEUTRAL";
  const stanceClass = pctile >= 70 ? "text-green-600" : pctile <= 30 ? "text-red-600" : "text-amber-600";
  return (
    <div className="bg-card border rounded-md p-4 space-y-4">
      <h3 className="font-semibold">{sym} — Relative Strength Profile</h3>
      <div className="grid grid-cols-3 gap-4 text-center">
        <div><div className="text-xs text-muted-foreground">Composite Score</div><div className="text-3xl font-mono">{fmtNum(row.score)}</div></div>
        <div><div className="text-xs text-muted-foreground">Universe Percentile</div><div className="text-3xl font-mono">{fmtPct(pctile, 0)}</div></div>
        <div><div className="text-xs text-muted-foreground">Stance</div><div className={cx("text-2xl font-bold", stanceClass)}>{stance}</div></div>
      </div>
      <div>
        <h4 className="text-sm font-semibold mb-2">Per-Metric Breakdown</h4>
        <table className="w-full text-xs">
          <thead><tr className="text-left border-b">
            <th className="p-1">Metric</th><th className="p-1 text-right">Raw</th>
            <th className="p-1 text-right">Peer %ile</th><th className="p-1 text-right">Univ %ile</th>
            <th className="p-1 text-right">TS z</th><th className="p-1 text-right">Contrib</th>
          </tr></thead>
          <tbody>
            {row.breakdown.map(br => (
              <tr key={br.metric} className="border-b">
                <td className="p-1">{br.label}</td>
                {/* br.raw is the stored workbook value (fetchMetricSeries) → raw-value formatter */}
                <td className="p-1 text-right">{formatMetricValue(br.raw, br.metric) || "—"}{Number.isFinite(br.raw) && <PeriodChip period={periodLabelFor(fundPeriods, br.metric, null, asOfDate ?? null)} className="ml-1" testId={`rse-period-${br.metric}`} />}</td>
                <td className="p-1 text-right">{fmtPct(br.xsPeer, 0)}</td>
                <td className="p-1 text-right">{fmtPct(br.xsUniverse, 0)}</td>
                <td className="p-1 text-right">{fmtNum(br.tsZ)}</td>
                <td className={cx("p-1 text-right font-semibold", br.contribution > 5 ? "text-green-600" : br.contribution < -5 ? "text-red-600" : "")}>
                  {fmtNum(br.contribution)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function BacktestPanel({ bt }: { bt: BacktestResult }) {
  return (
    <div className="bg-card border rounded-md p-4 space-y-4">
      <h3 className="font-semibold">Backtest Results</h3>
      <div className="text-xs text-muted-foreground">{bt.nObservations} ticker-date observations across {bt.nDates} rebalance dates</div>
      <div>
        <h4 className="text-sm font-semibold mb-2">Long-Short (Top vs Bottom Decile)</h4>
        <table className="w-full text-xs">
          <thead><tr className="text-left border-b">
            <th className="p-1">Horizon</th><th className="p-1 text-right">N</th>
            <th className="p-1 text-right">Mean Spread</th><th className="p-1 text-right">Hit %</th>
            <th className="p-1 text-right">Sharpe</th>
          </tr></thead>
          <tbody>
            {bt.longShort.map(row => (
              <tr key={row.horizon} className="border-b">
                <td className="p-1">{row.horizon}</td>
                <td className="p-1 text-right">{row.n}</td>
                <td className={cx("p-1 text-right font-semibold", row.meanReturn > 0 ? "text-green-600" : "text-red-600")}>{fmtPct(row.meanReturn * 100, 2)}</td>
                <td className="p-1 text-right">{fmtPct(row.hitRate * 100, 0)}</td>
                <td className="p-1 text-right">{fmtNum(row.sharpe)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <h4 className="text-sm font-semibold mb-2">Information Coefficient (Spearman rank corr, score vs fwd return)</h4>
        <table className="w-full text-xs">
          <thead><tr className="text-left border-b">
            <th className="p-1">Horizon</th><th className="p-1 text-right">IC mean</th>
            <th className="p-1 text-right">IC stdev</th><th className="p-1 text-right">IC IR (mean/std)</th>
          </tr></thead>
          <tbody>
            {HORIZON_WINDOWS.map(h => {
              const icMean = bt.icMeans[h.label];
              const icStd = bt.icStds[h.label];
              const ir = icMean !== null && icStd !== null && icStd > 0 ? icMean / icStd : null;
              return (
                <tr key={h.label} className="border-b">
                  <td className="p-1">{h.label}</td>
                  <td className={cx("p-1 text-right font-semibold", icMean !== null && icMean > 0 ? "text-green-600" : icMean !== null && icMean < 0 ? "text-red-600" : "")}>{icMean !== null ? icMean.toFixed(3) : "—"}</td>
                  <td className="p-1 text-right">{icStd !== null ? icStd.toFixed(3) : "—"}</td>
                  <td className="p-1 text-right">{ir !== null ? ir.toFixed(2) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div>
        <h4 className="text-sm font-semibold mb-2">Bucket Returns by Horizon</h4>
        <table className="w-full text-xs">
          <thead><tr className="text-left border-b">
            <th className="p-1">Bucket</th>
            {HORIZON_WINDOWS.map(h => <th key={h.label} className="p-1 text-right">{h.label} Mean</th>)}
          </tr></thead>
          <tbody>
            {Array.from(new Set(bt.bucketStats.map(r => r.bucket))).map(bucket => (
              <tr key={bucket} className="border-b">
                <td className="p-1 font-semibold">{bucket}</td>
                {HORIZON_WINDOWS.map(h => {
                  const stat = bt.bucketStats.find(s => s.bucket === bucket && s.horizon === h.label);
                  return (
                    <td key={h.label} className={cx("p-1 text-right", stat && stat.meanReturn > 0 ? "text-green-600" : stat && stat.meanReturn < 0 ? "text-red-600" : "")}>
                      {stat && Number.isFinite(stat.meanReturn) ? fmtPct(stat.meanReturn * 100, 2) : "—"}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ResultsPanel({ mode, result, pairA, pairB, single }: { mode: string; result: RunResult; pairA: string; pairB: string; single: string }) {
  const { snapshot, asOfDate, backtest } = result;
  const snapshotMap = useMemo(() => { const m = new Map<string, SnapshotRow>(); for (const r of snapshot) m.set(r.ticker, r); return m; }, [snapshot]);
  return (
    <div className="space-y-4">
      <div className="text-xs text-muted-foreground">As of <strong>{asOfDate}</strong> · {snapshot.length} tickers scored</div>
      {mode === "universe" && <UniverseRankingPanel snapshot={snapshot} backtest={backtest} asOfDate={asOfDate} />}
      {mode === "pair" && <PairConvictionPanel a={snapshotMap.get(pairA)} b={snapshotMap.get(pairB)} aSym={pairA} bSym={pairB} snapshot={snapshot} />}
      {mode === "single" && <SingleNamePanel row={snapshotMap.get(single)} sym={single} snapshot={snapshot} asOfDate={asOfDate} />}
      {backtest && mode === "universe" && <BacktestPanel bt={backtest} />}
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function RelativeStrength() {
  const appCtx = useAppContext();
  const [mode, setMode] = useLocalStorage<string>("rse:mode", "universe");
  const [config, setConfig] = useLocalStorage<RseConfig>("rse:cfg", DEFAULT_CONFIG);
  const [pairA, setPairA] = useLocalStorage<string>("rse:pairA", "O");
  const [pairB, setPairB] = useLocalStorage<string>("rse:pairB", "NNN");
  const [singleTicker, setSingleTicker] = useLocalStorage<string>("rse:single", "O");
  const [doBacktest, setDoBacktest] = useLocalStorage<boolean>("rse:doBT", true);
  const [hitThreshold, setHitThreshold] = useLocalStorage<string>("rse:hitTh", "5");
  const [rebalanceBars, setRebalanceBars] = useLocalStorage<number>("rse:reb", 21);
  const [nBuckets, setNBuckets] = useLocalStorage<number>("rse:buckets", 10);
  const [result, setResult] = useLocalStorage<RunResult | null>("rse:result", null);
  const basketScope = useBasketScope("reit-viz:basket-scope:relative-strength");
  const [isRunning, setIsRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [progressMsg, setProgressMsg] = useState("");
  // "Add metric…" options: every loaded ticker's metrics (grouped like the
  // other pickers) minus the ones already in the framework.
  const { data: tickersMeta } = useQuery({ queryKey: ["/clf-tickers"], queryFn: getTickers, staleTime: 5 * 60_000 });
  const addableGroups = useMemo(() => {
    const s = new Set<string>();
    for (const t of tickersMeta ?? []) for (const m of t.metrics ?? []) s.add(m);
    const have = new Set([...METRIC_DEFS.map(d => d.key), ...(config.extraDefs ?? []).map(d => d.key)]);
    return groupMetricsByCategory([...s].filter(m => !have.has(m)).sort());
  }, [tickersMeta, config.extraDefs]);

  useWorkspaceTab("relative-strength",
    () => ({ mode, cfg: config, pairA, pairB, singleTicker, doBacktest, hitThreshold, rebalanceBars, nBuckets }),
    (saved: Record<string, unknown>) => {
      if (saved.mode) setMode(saved.mode as string);
      if (saved.cfg) setConfig(saved.cfg as RseConfig);
      if (typeof saved.pairA === "string") setPairA(saved.pairA);
      if (typeof saved.pairB === "string") setPairB(saved.pairB);
      if (typeof saved.singleTicker === "string") setSingleTicker(saved.singleTicker);
      if (typeof saved.doBacktest === "boolean") setDoBacktest(saved.doBacktest);
      if (typeof saved.hitThreshold === "string") setHitThreshold(saved.hitThreshold);
      if (typeof saved.rebalanceBars === "number" && saved.rebalanceBars >= 1) setRebalanceBars(saved.rebalanceBars);
      if (typeof saved.nBuckets === "number") setNBuckets(saved.nBuckets);
    }
  );

  const handleRun = useCallback(async () => {
    setIsRunning(true);
    setErrorMsg(null);
    setProgressMsg("");
    try {
      const [allTickers, tradingDates] = await Promise.all([fetchWorkbookTickers(), fetchTradingDates()]);
      // An empty filteredTickersList means the universe context hasn't loaded
      // yet (startup race) — fall back to the full workbook rather than erroring.
      const tickerList = (appCtx.filteredTickersList?.length ? appCtx.filteredTickersList : allTickers.map((t: { ticker: string }) => t.ticker));
      const visibleSet = new Set(tickerList.map((t: { ticker: string } | string) => typeof t === "string" ? t : t.ticker));
      const filtered = allTickers
        .filter((t: { ticker: string }) => visibleSet.has(t.ticker))
        .filter((t: { ticker: string }) => basketScope.inScope(t.ticker));
      if (filtered.length < 5) {
        throw new Error(basketScope.members ? "Need at least 5 tickers in the basket scope — pick a larger basket or clear the scope" : "Need at least 5 tickers in universe");
      }
      const tickers = filtered.map((t: { ticker: string }) => t.ticker);

      setProgressMsg(`Loading metrics for ${tickers.length} tickers…`);
      // Drop metric keys that no longer exist in METRIC_DEFS / the config's
      // own extra defs (stale saved configs).
      const metricMap = metricMapFor(config);
      const metrics = config.metrics.filter(m => metricMap[m]);
      if (metrics.length === 0) throw new Error("No valid metrics selected — pick at least one in Framework Configuration");
      const rawPanels: Record<string, MatrixPanel> = {};
      const pricePanel = createMatrix(tickers, tradingDates);
      for (const m of metrics) rawPanels[m] = createMatrix(tickers, tradingDates);

      const BATCH = 20;
      for (let i = 0; i < tickers.length; i += BATCH) {
        const batch = tickers.slice(i, i + BATCH);
        await Promise.all(batch.map(async (ticker: string, bIdx: number) => {
          const tickerIdx = i + bIdx;
          try {
            const closeSeries = await fetchMetricSeries(ticker, "close");
            if (closeSeries.length) fillMatrixRow(pricePanel, tickerIdx, closeSeries);
          } catch { /**/ }
          for (const m of metrics) {
            try {
              const series = await fetchMetricSeries(ticker, m);
              if (series.length) fillMatrixRow(rawPanels[m], tickerIdx, series);
            } catch { /**/ }
          }
        }));
        setProgressMsg(`Loading metrics… ${Math.min(i + BATCH, tickers.length)}/${tickers.length}`);
      }

      setProgressMsg("Computing percentiles + z-scores…");
      for (const m of metrics) forwardFillMatrix(rawPanels[m], ffillBarsFor(m));
      const peerIndex = buildPeerIndex(filtered, config.xs.peerDimension);
      const metricPanels: Record<string, MetricPanelResult> = {};
      for (const m of metrics) {
        const metaDef = metricMap[m];
        if (!metaDef) continue;
        metricPanels[m] = {
          xsPeer: computeXsPercentile(rawPanels[m], "peer", peerIndex),
          xsUniverse: computeXsPercentile(rawPanels[m], "universe"),
          tsZ: computeTsZ(rawPanels[m], config.ts),
          direction: metaDef.direction,
        };
      }

      setProgressMsg("Computing composite scores…");
      const compositePanel = computeCompositeScoreMatrix(metricPanels, config);

      let latestDateIdx = tradingDates.length - 1;
      while (latestDateIdx >= 0) {
        let coverage = 0;
        for (let t = 0; t < tickers.length; t++) if (Number.isFinite(compositePanel.matrix[t][latestDateIdx])) coverage++;
        if (coverage >= Math.floor(tickers.length * 0.5)) break;
        latestDateIdx--;
      }
      if (latestDateIdx < 0) throw new Error("No date has sufficient coverage to score");

      const snapshot = buildSnapshot(metricPanels, rawPanels, compositePanel, config, latestDateIdx);
      let backtest: BacktestResult | null = null;
      if (doBacktest) {
        setProgressMsg("Running backtest…");
        backtest = runBacktest(compositePanel, pricePanel, {
          nBuckets,
          rebalanceBars,
          hitThreshold: parseFloat(hitThreshold || "5") / 100,
        });
      }

      setResult({ asOfDate: tradingDates[latestDateIdx], snapshot, config, backtest });
      setProgressMsg("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsRunning(false);
    }
  }, [appCtx, config, doBacktest, hitThreshold, rebalanceBars, nBuckets, setResult, basketScope.members, basketScope.inScope]);

  return (
    <div className="p-6 space-y-4 max-w-[1400px] mx-auto">
      <header>
        <h1 className="text-2xl font-bold">Relative Strength Engine</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Multi-variable composite score: cross-sectional percentile rank (peer + universe) blended with time-series z-score. Three output modes — universe ranking, pair conviction, single-name vs peer.
        </p>
      </header>

      {/* Mode selector */}
      <div className="flex flex-wrap gap-2 items-center bg-muted/40 p-3 rounded-md">
        <span className="text-sm font-medium mr-2">Mode:</span>
        {(["universe", "pair", "single"] as const).map(m => (
          <Button key={m} size="sm" variant={mode === m ? "default" : "outline"} onClick={() => setMode(m)}>
            {m === "universe" ? "Universe Ranking" : m === "pair" ? "Pair Trade" : "Single-Name"}
          </Button>
        ))}
        {mode === "pair" && (
          <>
            <span className="text-sm ml-4">Long:</span>
            <Input className="w-24 h-8" value={pairA} onChange={e => setPairA(e.target.value.toUpperCase())} placeholder="A" />
            <span className="text-sm">Short:</span>
            <Input className="w-24 h-8" value={pairB} onChange={e => setPairB(e.target.value.toUpperCase())} placeholder="B" />
          </>
        )}
        {mode === "single" && (
          <>
            <span className="text-sm ml-4">Ticker:</span>
            <Input className="w-24 h-8" value={singleTicker} onChange={e => setSingleTicker(e.target.value.toUpperCase())} />
          </>
        )}
        {/* Basket scope — restricts the scored universe to the basket's members
            (applies to all three modes; ranks/percentiles are relative to it). */}
        <label className="flex items-center gap-1.5 ml-auto text-xs text-muted-foreground">
          Basket scope
          <BasketScopeSelect scope={basketScope} className="h-8 w-[160px] text-xs" />
        </label>
      </div>

      {/* Config panel */}
      <div className="bg-card border rounded-md p-4 space-y-4">
        <h2 className="font-semibold flex items-center gap-2">
          <Settings className="w-4 h-4 text-muted-foreground" /> Framework Configuration
        </h2>

        {/* Metric checkboxes */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {FAMILIES.map(family => {
            const familyMetrics = family === "custom" ? (config.extraDefs ?? []) : METRIC_DEFS.filter(m => m.family === family);
            return (
              <div key={family} className="space-y-1">
                <h3 className="text-xs font-bold uppercase text-muted-foreground">{FAMILY_LABELS[family]}</h3>
                {family === "custom" && (
                  // Any picker metric (parsed fundamentals included) joins the
                  // framework with its own direction; starts checked, weight 1.
                  <select
                    className="w-full h-6 bg-background border border-border rounded px-1 text-xs"
                    value=""
                    onChange={e => {
                      const key = e.target.value;
                      if (!key) return;
                      setConfig((prev: RseConfig) => {
                        if ((prev.extraDefs ?? []).some(d => d.key === key) || METRIC_MAP[key]) return prev;
                        const def: MetricDef = { key, label: key.includes(" · ") ? key.slice(key.indexOf(" · ") + 3) : key, family: "custom", direction: 1 };
                        return { ...prev, extraDefs: [...(prev.extraDefs ?? []), def], metrics: [...prev.metrics, key], weights: { ...prev.weights, [key]: 1 } };
                      });
                    }}
                    data-testid="rse-add-metric"
                  >
                    <option value="">Add metric…</option>
                    {addableGroups.map(({ category, metrics: ms }) => (
                      <optgroup key={category} label={category}>
                        {ms.map(m => <option key={m} value={m}>{m}</option>)}
                      </optgroup>
                    ))}
                  </select>
                )}
                {familyMetrics.map(metaDef => {
                  const checked = config.metrics.includes(metaDef.key);
                  return (
                    <div key={metaDef.key} className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={e => {
                          const isChecked = e.target.checked;
                          setConfig((prev: RseConfig) => {
                            const updated = { ...prev };
                            if (isChecked) { updated.metrics = [...prev.metrics, metaDef.key]; updated.weights = { ...prev.weights, [metaDef.key]: 1 }; }
                            else { updated.metrics = prev.metrics.filter(k => k !== metaDef.key); const w = { ...prev.weights }; delete w[metaDef.key]; updated.weights = w; }
                            return updated;
                          });
                        }}
                      />
                      <span className="flex-1" title={metaDef.key}>{metaDef.label}</span>
                      {family === "custom" ? (
                        <>
                          <button
                            type="button"
                            className="text-muted-foreground hover:text-foreground"
                            title={`Direction: ${metaDef.direction > 0 ? "higher = bull" : "higher = bear"} — click to flip`}
                            onClick={() => setConfig((prev: RseConfig) => ({ ...prev, extraDefs: (prev.extraDefs ?? []).map(d => (d.key === metaDef.key ? { ...d, direction: d.direction > 0 ? -1 : 1 } : d)) }))}
                            data-testid={`rse-flip-${metaDef.key}`}
                          >{metaDef.direction > 0 ? "↑" : "↓"}</button>
                          <button
                            type="button"
                            className="text-muted-foreground hover:text-destructive"
                            title="Remove this metric"
                            onClick={() => setConfig((prev: RseConfig) => { const w = { ...prev.weights }; delete w[metaDef.key]; return { ...prev, extraDefs: (prev.extraDefs ?? []).filter(d => d.key !== metaDef.key), metrics: prev.metrics.filter(k => k !== metaDef.key), weights: w }; })}
                            data-testid={`rse-remove-${metaDef.key}`}
                          >×</button>
                        </>
                      ) : (
                        <span className="text-muted-foreground" title="Direction: +1 higher=bull, -1 higher=bear">{metaDef.direction > 0 ? "↑" : "↓"}</span>
                      )}
                      {checked && (
                        <Input
                          type="number" step="0.1" min="0" max="5"
                          value={config.weights[metaDef.key] ?? 1}
                          onChange={e => {
                            const w = parseFloat(e.target.value);
                            setConfig((prev: RseConfig) => ({ ...prev, weights: { ...prev.weights, [metaDef.key]: Number.isFinite(w) ? w : 1 } }));
                          }}
                          className="w-14 h-6 text-xs"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        {/* XS/TS controls */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t">
          <div>
            <label className="text-xs text-muted-foreground">XS ⇄ TS Blend (α)</label>
            <div className="flex items-center gap-2">
              <input
                type="range" min="0" max="100" value={Math.round(config.alpha * 100)}
                onChange={e => setConfig((prev: RseConfig) => ({ ...prev, alpha: parseInt(e.target.value, 10) / 100 }))}
                className="flex-1"
              />
              <span className="text-xs w-16 text-right">{Math.round(config.alpha * 100)}% XS / {100 - Math.round(config.alpha * 100)}% TS</span>
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">XS Scope</label>
            <div className="flex gap-1">
              {(["peer", "universe", "blend"] as const).map(scope => (
                <Button key={scope} size="sm" variant={config.xs.scope === scope ? "default" : "outline"} onClick={() => setConfig((prev: RseConfig) => ({ ...prev, xs: { ...prev.xs, scope } }))} className="text-xs">{scope}</Button>
              ))}
            </div>
            {config.xs.scope === "blend" && (
              <div className="flex items-center gap-2 text-xs">
                <span>Peer wt:</span>
                <Input type="number" step="0.1" min="0" max="1" value={config.xs.peerWeight}
                  onChange={e => setConfig((prev: RseConfig) => ({ ...prev, xs: { ...prev.xs, peerWeight: parseFloat(e.target.value) || 0 } }))}
                  className="w-16 h-6 text-xs"
                />
              </div>
            )}
            <Select value={visibleClassKey(config.xs.peerDimension)} onValueChange={val => setConfig((prev: RseConfig) => ({ ...prev, xs: { ...prev.xs, peerDimension: val } }))}>
              <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {[...getClassTaxonomy().keys].reverse().map((k) => <SelectItem key={k} value={k}>{getClassTaxonomy().label(k)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">TS Window</label>
            <Select value={config.ts.window} onValueChange={val => setConfig((prev: RseConfig) => ({ ...prev, ts: { ...prev.ts, window: val as "rolling" | "expanding" } }))}>
              <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="rolling">Rolling</SelectItem>
                <SelectItem value="expanding">Expanding</SelectItem>
              </SelectContent>
            </Select>
            {config.ts.window === "rolling" && (
              <div className="flex items-center gap-2 text-xs">
                <span>Bars:</span>
                <Input type="number" step="20" min="20" value={config.ts.rollingBars}
                  onChange={e => setConfig((prev: RseConfig) => ({ ...prev, ts: { ...prev.ts, rollingBars: parseInt(e.target.value, 10) || 252 } }))}
                  className="w-20 h-6 text-xs"
                />
              </div>
            )}
            <div className="flex items-center gap-2 text-xs">
              <span>Min bars:</span>
              <Input type="number" step="10" min="2" value={config.ts.minBars}
                onChange={e => setConfig((prev: RseConfig) => ({ ...prev, ts: { ...prev.ts, minBars: parseInt(e.target.value, 10) || 2 } }))}
                className="w-16 h-6 text-xs"
              />
            </div>
          </div>
        </div>

        {/* Backtest options */}
        <div className="flex flex-wrap gap-4 items-center pt-2 border-t text-xs">
          <div className="flex items-center gap-2">
            <Checkbox checked={doBacktest} onCheckedChange={v => setDoBacktest(!!v)} id="bt" />
            <label htmlFor="bt">Run backtest</label>
          </div>
          {doBacktest && (
            <>
              <div className="flex items-center gap-1">
                <span>Buckets:</span>
                <Input type="number" min="3" max="10" value={nBuckets} onChange={e => setNBuckets(parseInt(e.target.value, 10) || 10)} className="w-14 h-6 text-xs" />
              </div>
              <div className="flex items-center gap-1">
                <span>Rebalance (bars):</span>
                <Input type="number" min="5" value={rebalanceBars} onChange={e => setRebalanceBars(Math.max(1, parseInt(e.target.value, 10) || 21))} className="w-16 h-6 text-xs" />
              </div>
              <div className="flex items-center gap-1">
                <span>Hit threshold %:</span>
                <Input type="number" step="0.5" value={hitThreshold} onChange={e => setHitThreshold(e.target.value)} className="w-16 h-6 text-xs" />
              </div>
            </>
          )}
          <div className="flex-1" />
          <Button onClick={handleRun} disabled={isRunning || config.metrics.length === 0} size="sm" className="ml-auto">
            {isRunning ? (
              <><Loader2 className="w-4 h-4 mr-1 animate-spin" /> Running…</>
            ) : (
              <><PlayIcon className="w-4 h-4 mr-1" /> Run</>
            )}
          </Button>
        </div>
        {progressMsg && <div className="text-xs text-muted-foreground">{progressMsg}</div>}
        {errorMsg && <div className="text-xs text-red-600 bg-red-50 border border-red-200 p-2 rounded">{errorMsg}</div>}
      </div>

      {result && <ResultsPanel mode={mode} result={result} pairA={pairA} pairB={pairB} single={singleTicker} />}
    </div>
  );
}
