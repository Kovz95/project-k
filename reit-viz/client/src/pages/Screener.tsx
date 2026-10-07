import { useState, useMemo, useCallback, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getTickers, getMetricSeries, formatMetricDisplay, getCustomFundamentalMetrics, getTradingDates, getTickersCacheSync } from "@/lib/dataService";
import { isFreshTime } from "@/lib/freshness";
import { groupMetricsByCategory, DERIVED_METRICS } from "@/lib/metricCategories";
import type { TickerMeta } from "@/lib/dataService";
import {
  computeSMA,
  computeEMA,
  computeHMA,
  computeRSI,
  computeROC,
  computeMACD,
  computeBollingerBands,
  computeATR,
  computeStochastic,
  computeOBV,
} from "@/lib/indicators";
import type { DataPoint } from "@/lib/indicators";
import {
  alignSeries,
  computeDerived,
  DERIVED_DEFS,
  type DerivedType,
  type TV,
} from "@/lib/pairMath";
import { useUniverse } from "@/lib/universeContext";
import { useBasketScope, BasketScopeSelect } from "@/components/BasketScopeSelect";
import { PagePresets } from "@/components/PagePresets";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { MA_TYPES, computeMaByType, type MaType } from "@/lib/maEngine";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import DateInput from "@/components/DateInput";
import { Badge } from "@/components/ui/badge";
import {
  Filter,
  Plus,
  X,
  Play,
  Search,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ChevronRight,
  AlertCircle,
  ListFilter,
  Check,
  ArrowRightLeft,
  Download,
  Clock,
  Calendar,
  Save,
  Trash2,
  FolderOpen,
  Globe,
  ChevronDown as ChevronDownIcon,
} from "lucide-react";
import ClassificationFilters from "@/components/ClassificationFilters";
import { useGeoFilter } from "@/lib/useGeoFilter";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandInput,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { apiRequest } from "@/lib/queryClient";
import { computeRvVerdictBatch } from "@/lib/rvVerdict";
import { navigateToTicker, navigateToPairs } from "@/lib/navigateToPairs";
import { sendConfigToCharts, type HandoffIndicator, type HandoffSeries } from "@/lib/chartIndicatorHandoff";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import type { ScreenerPreset } from "@shared/schema";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";

// ─────────────────────────────────────────────
// Metric options (mirror Ranking.tsx exactly)
// ─────────────────────────────────────────────
const METRIC_OPTIONS: Record<string, string[]> = {
  Valuation: [
    "P/E LTM", "P/E FY2", "P/S LTM", "P/S FY2",
    "EV/EBITDA LTM", "EV/EBITDA FY2", "P/FFO LTM", "P/FFO FY2",
    "P/AFFO LTM", "P/AFFO FY2", "Implied Cap Rate",
  ],
  "Company Defaults": ["EPS (Default)", "EPS FY1 (Default)", "EPS Growth (Default)", "EPS Growth FY1 (Default)"],
  Yields: [
    "FFO Yield LTM", "FFO Yield FY2", "AFFO Yield LTM", "AFFO Yield FY2",
    "Dividend Yield",
  ],
  Estimates: [
    "EPS FY1", "EPS FY2", "FFO FY1", "FFO FY2",
    "AFFO FY1", "AFFO FY2", "EBITDA FY1", "EBITDA FY2",
  ],
  Growth: [
    "FY1 EPS Growth", "FY2 EPS Growth",
    "FY1 FFO Growth", "FY2 FFO Growth",
    "FY1 AFFO Growth", "FY2 AFFO Growth",
  ],
  Performance: [
    "1Y Price Chg%", "6M Price Chg%", "3M Price Chg%", "1M Price Chg%",
    "% off 52wk High", "% off 52wk Low",
  ],
  "Short Interest": [
    "Short Interest%", "SI Δ 1W", "SI Δ 1M", "SI Δ 3M", "SI Δ 6M",
  ],
  Other: [
    "close", "Enterprise Value", "Dividend",
    "Buy Ratings", "Hold Ratings", "Sell Ratings",
  ],
};

const ALL_METRICS = Object.values(METRIC_OPTIONS).flat();
const DEFAULT_METRIC = "P/FFO FY2";

const INDICATOR_TYPES = [
  "None", "SMA", "EMA", "HMA", "WMA", "DEMA", "TEMA", "KAMA", "FRAMA", "T3", "ALMA", "LSMA", "SLSMA", "RSI", "ROC",
  "MACD Line", "MACD Signal", "MACD Hist",
  "BB Upper", "BB Basis", "BB Lower",
  "ATR", "Stoch %K", "Stoch %D", "OBV",
] as const;
type IndicatorType =
  | "SMA" | "EMA" | "HMA" | "WMA" | "DEMA" | "TEMA" | "KAMA" | "FRAMA" | "T3" | "ALMA" | "LSMA" | "SLSMA" | "RSI" | "ROC"
  | "MACD Line" | "MACD Signal" | "MACD Hist"
  | "BB Upper" | "BB Basis" | "BB Lower"
  | "ATR" | "Stoch %K" | "Stoch %D" | "OBV";

// Every maEngine MA type, in the picker's "Moving Averages" group.
const ENGINE_MA_TYPES = MA_TYPES as IndicatorType[];

// Default periods per indicator type
const INDICATOR_DEFAULTS: Partial<Record<IndicatorType, number>> = {
  SMA: 20, EMA: 20, HMA: 20, WMA: 20, DEMA: 20, TEMA: 20, KAMA: 20, FRAMA: 20, T3: 20, ALMA: 20, LSMA: 20, SLSMA: 20, RSI: 14, ROC: 12,
  "MACD Line": 26, "MACD Signal": 26, "MACD Hist": 26,
  "BB Upper": 20, "BB Basis": 20, "BB Lower": 20,
  ATR: 14, "Stoch %K": 14, "Stoch %D": 14, OBV: 1,
};

// Source type for the left side of a condition
type SourceType = "metric" | "correlation" | "derived";

const SOURCE_TYPES: { value: SourceType; label: string }[] = [
  { value: "metric", label: "Single Metric" },
  { value: "correlation", label: "Correlation" },
  { value: "derived", label: "Pairs / Derived" },
];

const OPERATORS = [">", "<", ">=", "<=", "crosses_above", "crosses_below"] as const;
type Operator = typeof OPERATORS[number];

const OPERATOR_LABELS: Record<Operator, string> = {
  ">": ">",
  "<": "<",
  ">=": "≥",
  "<=": "≤",
  crosses_above: "crosses ↑",
  crosses_below: "crosses ↓",
};

const LOOKBACK_OPTIONS = [
  { label: "1M", value: 21 },
  { label: "3M", value: 63 },
  { label: "6M", value: 126 },
  { label: "1Y", value: 252 },
  { label: "2Y", value: 504 },
  { label: "5Y", value: 1260 },
];

// Lookback presets for the historical screener
const LOOKBACK_PRESETS = [
  { label: "1M", days: 21 },
  { label: "3M", days: 63 },
  { label: "6M", days: 126 },
  { label: "1Y", days: 252 },
  { label: "2Y", days: 504 },
  { label: "5Y", days: 1260 },
  { label: "Max", days: 99999 },
];

type RightType = "value" | "metric" | "percentile";

interface IndicatorConfig {
  type: IndicatorType;
  period: number;
}

type LookbackMode = "now" | "preset" | "custom";

interface ScreenerCondition {
  id: string;
  // ── Source (left side) ──
  sourceType?: SourceType;             // "metric" (default) | "correlation" | "derived"
  leftMetric: string;
  leftIndicator?: IndicatorConfig;
  // For correlation / derived sources:
  sourceTicker2?: string;              // second ticker
  sourceMetric2?: string;              // metric for second ticker
  derivedType?: DerivedType;           // which derived computation (ratio, zscore, etc.)
  derivedWindow?: number;              // rolling window for corr / z-score etc.
  // ── Operator ──
  operator: Operator;
  // ── Right side ──
  rightType: RightType;
  rightValue?: number;
  rightMetric?: string;
  rightIndicator?: IndicatorConfig;
  rightPercentile?: number;
  lookbackDays?: number;
  // Lookback fields
  lookbackMode?: LookbackMode;       // "now" = latest only (default), "preset" = use presetDays, "custom" = date range
  lookbackPresetDays?: number;        // for preset mode (e.g. 252 = 1Y)
  lookbackStartDate?: string;         // ISO date string for custom mode
  lookbackEndDate?: string;           // ISO date string for custom mode
  // Display-units version the thresholds were entered in (see
  // migrateConditionUnits). Absent = saved before units v2.
  unitsV?: number;
}

// ─────────────────────────────────────────────
// Saved-condition units migration
// ─────────────────────────────────────────────
// Units v2 (2026-10-05): "FCF/P…" and "Guidance vs consensus - …" display as
// percent (×100: 0.042 → 4.2%) instead of raw decimals, so getMetricSeries now
// returns them ×100. A numeric threshold saved before that was entered in the
// old decimal units and must be ×100'd once. The stamp lives on each condition
// (server presets store a bare condition array, so there is no state-level
// slot), which makes the migration idempotent on every load path: workspace
// restore, PagePresets templates (both via restore) and server presets.
const CONDITION_UNITS_VERSION = 2;
const isUnitsV2RescaledMetric = (m?: string) =>
  !!m && (/^FCF\/P\b/.test(m) || m.startsWith("Guidance vs consensus - "));

// Indicators whose output is a price LEVEL in the source metric's own units —
// formatted with the metric's formatter (decimals + "%" for percent metrics).
const LEVEL_INDICATORS = new Set<IndicatorType>([...ENGINE_MA_TYPES, "BB Upper", "BB Basis", "BB Lower"]);
// Indicators linear in the source's scale (levels plus differences: MACD, ATR).
// Rescaling the source rescales their output; RSI / ROC / Stoch don't change.
const SCALE_LINEAR_INDICATORS = new Set<IndicatorType>([...LEVEL_INDICATORS, "MACD Line", "MACD Signal", "MACD Hist", "ATR"]);

/** True when the condition's LEFT value moved ×100 with units v2 (a plain
 *  single-metric source in the rescaled family, raw or via a scale-linear
 *  indicator). */
function leftRescaledInV2(c: any): boolean {
  if ((c?.sourceType ?? "metric") !== "metric" || !isUnitsV2RescaledMetric(c?.leftMetric)) return false;
  return !c.leftIndicator || SCALE_LINEAR_INDICATORS.has(c.leftIndicator.type);
}

/** Migrate saved conditions to the current units once (idempotent via the
 *  per-condition unitsV stamp). Returns the stamped conditions plus the ids
 *  whose left values were rescaled (to fix saved result values with them). */
function migrateConditionUnits(conds: any[]): { conditions: any[]; rescaledIds: Set<string> } {
  const rescaledIds = new Set<string>();
  const conditions = conds.map((c) => {
    if (!c || typeof c !== "object" || (c.unitsV ?? 1) >= CONDITION_UNITS_VERSION) return c;
    const next = { ...c, unitsV: CONDITION_UNITS_VERSION };
    if (leftRescaledInV2(c)) {
      if (c.id) rescaledIds.add(c.id);
      if (c.rightType === "value" && typeof c.rightValue === "number" && Number.isFinite(c.rightValue)) {
        // Round off float noise (0.042 * 100 = 4.2000000000000002).
        next.rightValue = Math.round(c.rightValue * 100 * 1e8) / 1e8;
      }
    }
    return next;
  });
  return { conditions, rescaledIds };
}

interface RvVerdict {
  ticker: string;
  label: string;
  premPctile?: number | null;
  growthPctile?: number | null;
  premGap?: number | null;
  impliedPrem?: number | null;
  lastP?: number | null;
  lastG?: number | null;
  rationale?: string;
}

interface ScreenerResult {
  ticker: string;
  name: string;
  sector: string;
  subsector: string;
  values: Record<string, number | null>; // keyed by condition id → left value (latest or value at match date)
  matchDates: Record<string, string | null>; // keyed by condition id → date when condition was true (lookback mode)
  rv?: RvVerdict; // relative-value verdict (attached when rvFilter !== "all")
}

function newCondition(): ScreenerCondition {
  return {
    id: Math.random().toString(36).slice(2),
    leftMetric: DEFAULT_METRIC,
    operator: "<",
    rightType: "value",
    rightValue: 15,
    lookbackDays: 252,
    unitsV: CONDITION_UNITS_VERSION,
  };
}

// ─────────────────────────────────────────────
// Screener Templates
// ─────────────────────────────────────────────
interface ScreenerTemplate {
  name: string;
  description: string;
  conditions: Omit<ScreenerCondition, "id">[];
}

const SCREENER_TEMPLATES: ScreenerTemplate[] = [
  {
    name: "Cheap P/FFO",
    description: "P/FFO FY2 < 15x",
    conditions: [
      { leftMetric: "P/FFO FY2", operator: "<", rightType: "value", rightValue: 15, lookbackDays: 252 },
    ],
  },
  {
    name: "Value + Yield",
    description: "P/FFO FY2 < 14x AND Div Yield > 4%",
    conditions: [
      { leftMetric: "P/FFO FY2", operator: "<", rightType: "value", rightValue: 14, lookbackDays: 252 },
      { leftMetric: "Dividend Yield", operator: ">", rightType: "value", rightValue: 4, lookbackDays: 252 },
    ],
  },
  {
    name: "High Yield",
    description: "Dividend Yield > 5%",
    conditions: [
      { leftMetric: "Dividend Yield", operator: ">", rightType: "value", rightValue: 5, lookbackDays: 252 },
    ],
  },
  {
    name: "Growth at Reasonable Price",
    description: "FY2 FFO Growth > 5% AND P/FFO FY2 < 18x",
    conditions: [
      { leftMetric: "FY2 FFO Growth", operator: ">", rightType: "value", rightValue: 5, lookbackDays: 252 },
      { leftMetric: "P/FFO FY2", operator: "<", rightType: "value", rightValue: 18, lookbackDays: 252 },
    ],
  },
  {
    name: "Momentum",
    description: "3M Price Chg > 10% AND 1M Price Chg > 0%",
    conditions: [
      { leftMetric: "3M Price Chg%", operator: ">", rightType: "value", rightValue: 10, lookbackDays: 252 },
      { leftMetric: "1M Price Chg%", operator: ">", rightType: "value", rightValue: 0, lookbackDays: 252 },
    ],
  },
  {
    name: "Beaten Down",
    description: "% off 52wk High < -25%",
    conditions: [
      { leftMetric: "% off 52wk High", operator: "<", rightType: "value", rightValue: -25, lookbackDays: 252 },
    ],
  },
  {
    name: "Historical Cheap",
    description: "P/FFO FY2 below 20th percentile (1Y)",
    conditions: [
      { leftMetric: "P/FFO FY2", operator: "<", rightType: "percentile", rightPercentile: 20, lookbackDays: 252 },
    ],
  },
  {
    name: "Short Squeeze Candidates",
    description: "Short Interest > 10% AND 1M Price Chg > 5%",
    conditions: [
      { leftMetric: "Short Interest%", operator: ">", rightType: "value", rightValue: 10, lookbackDays: 252 },
      { leftMetric: "1M Price Chg%", operator: ">", rightType: "value", rightValue: 5, lookbackDays: 252 },
    ],
  },
  {
    name: "AFFO Yield > FFO Yield",
    description: "AFFO Yield FY2 > FFO Yield FY2 (capital-light)",
    conditions: [
      { leftMetric: "AFFO Yield FY2", operator: ">", rightType: "metric", rightMetric: "FFO Yield FY2", lookbackDays: 252 },
    ],
  },
  {
    name: "RSI Oversold",
    description: "RSI(14) of close < 30",
    conditions: [
      { leftMetric: "close", leftIndicator: { type: "RSI" as IndicatorType, period: 14 }, operator: "<", rightType: "value", rightValue: 30, lookbackDays: 252 },
    ],
  },
];

// ─────────────────────────────────────────────
// Indicator computation helper (all ChartPane indicators)
// ─────────────────────────────────────────────
function applyIndicator(series: DataPoint[], ind?: IndicatorConfig): DataPoint[] {
  if (!ind) return series;
  switch (ind.type) {
    case "SMA": return computeSMA(series, ind.period);
    case "EMA": return computeEMA(series, ind.period);
    case "HMA": return computeHMA(series, ind.period);
    case "WMA": case "DEMA": case "TEMA": case "KAMA": case "FRAMA":
    case "T3": case "ALMA": case "LSMA": case "SLSMA": {
      // Close-only series here, so FRAMA's high/low inputs fall back to the values.
      const ma = computeMaByType(series.map((d) => d.value), ind.period, ind.type);
      const out: DataPoint[] = [];
      for (let i = 0; i < series.length; i++) { const v = ma[i]; if (v != null && Number.isFinite(v)) out.push({ time: series[i].time, value: v }); }
      return out;
    }
    case "RSI": return computeRSI(series, ind.period);
    case "ROC": return computeROC(series, ind.period);
    case "MACD Line": { const m = computeMACD(series, 12, 26, 9); return m.macdLine; }
    case "MACD Signal": { const m = computeMACD(series, 12, 26, 9); return m.signalLine; }
    case "MACD Hist": { const m = computeMACD(series, 12, 26, 9); return m.histogram; }
    case "BB Upper": { const b = computeBollingerBands(series, ind.period, 2); return b.upper; }
    case "BB Basis": { const b = computeBollingerBands(series, ind.period, 2); return b.basis; }
    case "BB Lower": { const b = computeBollingerBands(series, ind.period, 2); return b.lower; }
    case "ATR": return computeATR(series, ind.period);
    case "Stoch %K": { const s = computeStochastic(series, ind.period, 3); return s.k; }
    case "Stoch %D": { const s = computeStochastic(series, ind.period, 3); return s.d; }
    case "OBV": return computeOBV(series);
    default: return series;
  }
}

// ─────────────────────────────────────────────
// Charts research view for a screened ticker: the first condition's left
// series (+ its indicator) as the main pane, every other condition's left
// metric as its own pane — exactly the series the screen tested.
// ─────────────────────────────────────────────
function screenerIndicatorHandoff(ind?: IndicatorConfig): HandoffIndicator[] {
  if (!ind) return [];
  const p = ind.period;
  if ((ENGINE_MA_TYPES as string[]).includes(ind.type)) return [{ kind: "ma", maType: ind.type.toLowerCase(), period: p }];
  switch (ind.type) {
    case "RSI": return [{ kind: "builtin", key: "rsi", params: { period: p } }];
    case "ROC": return [{ kind: "builtin", key: "roc", params: { period: p } }];
    case "MACD Line": case "MACD Signal": case "MACD Hist": return [{ kind: "builtin", key: "macd", params: { fast: 12, slow: 26, signal: 9 } }];
    case "BB Upper": case "BB Basis": case "BB Lower": return [{ kind: "builtin", key: "bollinger", params: { period: p, mult: 2 } }];
    case "ATR": return [{ kind: "builtin", key: "atr", params: { period: p } }];
    case "Stoch %K": case "Stoch %D": return [{ kind: "builtin", key: "stochastic", params: { kPeriod: p, dPeriod: 3 } }];
    case "OBV": return [{ kind: "builtin", key: "obv", params: {} }];
    default: return [];
  }
}

function screenerChartConfig(conds: ScreenerCondition[]): { series?: HandoffSeries; extraSeries: HandoffSeries[]; indicators: HandoffIndicator[] } {
  const metricConds = conds.filter((c) => (c.sourceType ?? "metric") === "metric" && c.leftMetric);
  const asSeries = (m: string): HandoffSeries => (m === "close" ? { kind: "price" } : { kind: "metric", metric: m });
  const main = metricConds[0];
  if (!main) return { extraSeries: [], indicators: [] };
  const extras = [...new Set(metricConds.slice(1).map((c) => c.leftMetric))].filter((m) => m !== main.leftMetric && m !== "close");
  return {
    series: asSeries(main.leftMetric),
    extraSeries: extras.map((metric) => ({ kind: "metric" as const, metric })),
    indicators: screenerIndicatorHandoff(main.leftIndicator),
  };
}

// ─────────────────────────────────────────────
// Resolve the "source" series for a condition+ticker
// Returns a DataPoint[] for the left side before indicator application
// ─────────────────────────────────────────────
async function resolveSourceSeries(
  symbol: string,
  cond: ScreenerCondition,
): Promise<DataPoint[]> {
  const srcType = cond.sourceType ?? "metric";

  if (srcType === "metric") {
    return (await getMetricSeries(symbol, cond.leftMetric)) as DataPoint[];
  }

  // For correlation / derived, we need both tickers' data
  const ticker2 = cond.sourceTicker2;
  const metric2 = cond.sourceMetric2 ?? "close";
  if (!ticker2) return [];

  const [seriesA, seriesB] = await Promise.all([
    getMetricSeries(symbol, cond.leftMetric),
    getMetricSeries(ticker2, metric2),
  ]);
  if (seriesA.length === 0 || seriesB.length === 0) return [];

  const aligned = alignSeries(
    seriesA as TV[],
    seriesB as TV[],
  );
  if (aligned.length === 0) return [];

  const win = cond.derivedWindow ?? 60;

  if (srcType === "correlation") {
    return computeDerived("correlation", aligned, win) as DataPoint[];
  }

  // "derived" — use the specified derived type
  const dtype = cond.derivedType ?? "ratio";
  return computeDerived(dtype, aligned, win) as DataPoint[];
}

// ─────────────────────────────────────────────
// Percentile helper — rank of `value` in `arr` (0–100)
// ─────────────────────────────────────────────
function percentileRank(value: number, arr: number[]): number {
  if (arr.length === 0) return 50;
  const below = arr.filter((v) => v < value).length;
  return (below / arr.length) * 100;
}

// ─────────────────────────────────────────────
// Point-in-time comparison helper
// ─────────────────────────────────────────────
function compareOp(left: number, op: Operator, right: number, prevLeft?: number | null, prevRight?: number | null): boolean {
  switch (op) {
    case ">":  return left > right;
    case "<":  return left < right;
    case ">=": return left >= right;
    case "<=": return left <= right;
    case "crosses_above":
      return prevLeft !== null && prevLeft !== undefined &&
             prevRight !== null && prevRight !== undefined &&
             prevLeft <= prevRight && left > right;
    case "crosses_below":
      return prevLeft !== null && prevLeft !== undefined &&
             prevRight !== null && prevRight !== undefined &&
             prevLeft >= prevRight && left < right;
  }
  return false;
}

// ─────────────────────────────────────────────
// Compute the lookback window (start index) for a series
// Returns { startIdx, endIdx } for the portion of the series to scan
// ─────────────────────────────────────────────
function getLookbackRange(
  series: DataPoint[],
  cond: ScreenerCondition
): { startIdx: number; endIdx: number } | null {
  if (series.length === 0) return null;
  const endIdx = series.length - 1;

  const mode = cond.lookbackMode ?? "now";
  if (mode === "now") {
    return { startIdx: endIdx, endIdx };
  }

  if (mode === "preset") {
    const days = cond.lookbackPresetDays ?? 21;
    const startIdx = Math.max(0, series.length - days);
    return { startIdx, endIdx };
  }

  if (mode === "custom") {
    const startDate = cond.lookbackStartDate;
    const endDate = cond.lookbackEndDate;
    let si = 0;
    let ei = series.length - 1;
    if (startDate) {
      const sd = startDate.replace(/-/g, "");
      si = series.findIndex((p) => {
        const d = typeof p.time === "string" ? p.time.replace(/-/g, "") : String(p.time);
        return d >= sd;
      });
      if (si === -1) return null; // all data before start date
    }
    if (endDate) {
      const ed = endDate.replace(/-/g, "");
      // Find last index <= endDate
      for (let i = series.length - 1; i >= si; i--) {
        const d = typeof series[i].time === "string" ? (series[i].time as string).replace(/-/g, "") : String(series[i].time);
        if (d <= ed) { ei = i; break; }
      }
    }
    return { startIdx: si, endIdx: ei };
  }

  return { startIdx: endIdx, endIdx };
}

// ─────────────────────────────────────────────
// Evaluate a single condition for one ticker
// Returns { leftVal, pass, matchDate } or null if data unavailable
// matchDate = the date when condition was true (for lookback modes)
// ─────────────────────────────────────────────
async function evaluateCondition(
  symbol: string,
  cond: ScreenerCondition
): Promise<{ leftVal: number | null; pass: boolean; matchDate: string | null }> {
  // Resolve source series (single metric, correlation, or derived pair)
  const leftRaw = await resolveSourceSeries(symbol, cond);
  if (leftRaw.length === 0) return { leftVal: null, pass: false, matchDate: null };

  // Apply indicator on top of the source series
  const leftSeries = applyIndicator(leftRaw as DataPoint[], cond.leftIndicator);
  if (leftSeries.length === 0) return { leftVal: null, pass: false, matchDate: null };

  // Freshness: a series whose last print trails the global date axis by more
  // than the metric's stale window has NO current value — "—" and no match,
  // not a years-old number (lib/freshness, same rule as the server). Pair /
  // correlation sources must be current on both legs.
  const dates = await getTradingDates().catch(() => [] as string[]);
  const srcType = cond.sourceType ?? "metric";
  const leftLastTime = String(leftSeries[leftSeries.length - 1].time);
  const leftFresh = isFreshTime(cond.leftMetric, leftLastTime, dates)
    && (srcType === "metric" || isFreshTime(cond.sourceMetric2 ?? "close", leftLastTime, dates));
  const latestLeft: number | null = leftFresh ? leftSeries[leftSeries.length - 1].value : null;

  const isCross = cond.operator === "crosses_above" || cond.operator === "crosses_below";
  const mode = cond.lookbackMode ?? "now";

  // ── Resolve right side series (if needed) ──
  let rightSeries: DataPoint[] | null = null;
  let rightFresh = true;
  if (cond.rightType === "metric") {
    const rightMetric = cond.rightMetric ?? DEFAULT_METRIC;
    const rightRaw = await getMetricSeries(symbol, rightMetric);
    if (rightRaw.length === 0) return { leftVal: latestLeft, pass: false, matchDate: null };
    rightSeries = applyIndicator(rightRaw as DataPoint[], cond.rightIndicator);
    if (rightSeries.length === 0) return { leftVal: latestLeft, pass: false, matchDate: null };
    rightFresh = isFreshTime(rightMetric, String(rightSeries[rightSeries.length - 1].time), dates);
  }

  // ── "Now" mode — evaluate latest point only (original behavior) ──
  if (mode === "now") {
    if (latestLeft === null || !rightFresh) return { leftVal: latestLeft, pass: false, matchDate: null };
    const leftLast = latestLeft;
    const leftPrev = isCross && leftSeries.length >= 2 ? leftSeries[leftSeries.length - 2].value : null;
    let rightLast: number | null = null;
    let rightPrev: number | null = null;

    if (cond.rightType === "value") {
      rightLast = cond.rightValue ?? 0;
      rightPrev = rightLast;
    } else if (cond.rightType === "metric" && rightSeries) {
      rightLast = rightSeries[rightSeries.length - 1].value;
      rightPrev = isCross && rightSeries.length >= 2 ? rightSeries[rightSeries.length - 2].value : rightLast;
    } else if (cond.rightType === "percentile") {
      const pct = cond.rightPercentile ?? 50;
      const lookback = cond.lookbackDays ?? 252;
      const window = leftSeries.slice(-lookback).map((d) => d.value).filter((v) => Number.isFinite(v));
      if (window.length === 0) return { leftVal: leftLast, pass: false, matchDate: null };
      window.sort((a, b) => a - b);
      const idx = Math.max(0, Math.min(window.length - 1, Math.round((pct / 100) * (window.length - 1))));
      rightLast = window[idx];
      rightPrev = rightLast;
    }

    if (rightLast === null) return { leftVal: leftLast, pass: false, matchDate: null };
    const pass = compareOp(leftLast, cond.operator, rightLast, leftPrev, rightPrev);
    return { leftVal: leftLast, pass, matchDate: null };
  }

  // ── Lookback mode — scan historical window, pass if true at ANY point ──
  const range = getLookbackRange(leftSeries, cond);
  if (!range) return { leftVal: null, pass: false, matchDate: null };

  const { startIdx, endIdx } = range;

  // Build a date→index map for right series alignment
  let rightMap: Map<string, number> | null = null;
  if (rightSeries) {
    rightMap = new Map();
    rightSeries.forEach((p, i) => {
      const d = typeof p.time === "string" ? p.time : String(p.time);
      rightMap!.set(d, i);
    });
  }

  // For percentile mode in lookback, we compute the percentile threshold once
  // based on the full lookback window of the raw left series
  let percentileThreshold: number | null = null;
  if (cond.rightType === "percentile") {
    const pct = cond.rightPercentile ?? 50;
    const lookback = cond.lookbackDays ?? 252;
    const window = leftSeries.slice(-lookback).map((d) => d.value).filter((v) => Number.isFinite(v));
    if (window.length === 0) return { leftVal: latestLeft, pass: false, matchDate: null };
    window.sort((a, b) => a - b);
    const idx = Math.max(0, Math.min(window.length - 1, Math.round((pct / 100) * (window.length - 1))));
    percentileThreshold = window[idx];
  }

  // Scan from most recent backward (so first match = most recent date)
  for (let i = endIdx; i >= startIdx; i--) {
    const leftVal = leftSeries[i].value;
    const leftDate = typeof leftSeries[i].time === "string" ? leftSeries[i].time as string : String(leftSeries[i].time);
    const prevLeftVal = i > 0 ? leftSeries[i - 1].value : null;

    let rightVal: number | null = null;
    let prevRightVal: number | null = null;

    if (cond.rightType === "value") {
      rightVal = cond.rightValue ?? 0;
      prevRightVal = rightVal;
    } else if (cond.rightType === "metric" && rightSeries && rightMap) {
      const rIdx = rightMap.get(leftDate);
      if (rIdx === undefined) continue; // no matching date
      rightVal = rightSeries[rIdx].value;
      prevRightVal = rIdx > 0 ? rightSeries[rIdx - 1].value : rightVal;
    } else if (cond.rightType === "percentile" && percentileThreshold !== null) {
      rightVal = percentileThreshold;
      prevRightVal = percentileThreshold;
    }

    if (rightVal === null) continue;

    const pass = compareOp(leftVal, cond.operator, rightVal, prevLeftVal, prevRightVal);
    if (pass) {
      return { leftVal: leftVal, pass: true, matchDate: leftDate };
    }
  }

  return { leftVal: latestLeft, pass: false, matchDate: null };
}

// ─────────────────────────────────────────────
// Human-readable condition label
// ─────────────────────────────────────────────
function conditionLabel(cond: ScreenerCondition): string {
  const srcType = cond.sourceType ?? "metric";
  let baseSource = cond.leftMetric;
  if (srcType === "correlation") {
    baseSource = `Corr(${cond.leftMetric} × ${cond.sourceTicker2 ?? "?"}:${cond.sourceMetric2 ?? "close"}, ${cond.derivedWindow ?? 60}d)`;
  } else if (srcType === "derived") {
    const dt = DERIVED_DEFS.find(d => d.type === cond.derivedType);
    baseSource = `${dt?.label ?? cond.derivedType ?? "ratio"}(${cond.leftMetric} × ${cond.sourceTicker2 ?? "?"}:${cond.sourceMetric2 ?? "close"})`;
  }
  const leftStr = cond.leftIndicator
    ? `${cond.leftIndicator.type}(${cond.leftIndicator.period}) of ${baseSource}`
    : baseSource;

  const opStr = OPERATOR_LABELS[cond.operator];

  let rightStr = "";
  if (cond.rightType === "value") {
    rightStr = String(cond.rightValue ?? "");
  } else if (cond.rightType === "metric") {
    const rm = cond.rightMetric ?? DEFAULT_METRIC;
    rightStr = cond.rightIndicator
      ? `${cond.rightIndicator.type}(${cond.rightIndicator.period}) of ${rm}`
      : rm;
  } else {
    const lb = LOOKBACK_OPTIONS.find((o) => o.value === (cond.lookbackDays ?? 252))?.label ?? "1Y";
    rightStr = `${cond.rightPercentile ?? 50}th pctile (${lb})`;
  }

  // Add lookback suffix
  const lbMode = cond.lookbackMode ?? "now";
  let lbStr = "";
  if (lbMode === "preset") {
    const preset = LOOKBACK_PRESETS.find((p) => p.days === (cond.lookbackPresetDays ?? 21));
    lbStr = ` (any in ${preset?.label ?? "1M"})`;
  } else if (lbMode === "custom") {
    const s = cond.lookbackStartDate ?? "...";
    const e = cond.lookbackEndDate ?? "...";
    lbStr = ` (any ${s} – ${e})`;
  }

  return `${leftStr} ${opStr} ${rightStr}${lbStr}`;
}

// ─────────────────────────────────────────────
// Format value for display
// ─────────────────────────────────────────────
// Left values come from getMetricSeries (already in display units). A plain
// metric source — raw or through a LEVEL indicator (MA / Bollinger band, still
// in the metric's units) — uses the shared metric formatter; oscillators,
// differences and correlation / derived values aren't in the metric's units,
// so they get a generic number (never the metric's "%" suffix).
function fmtValue(val: number | null | undefined, cond: ScreenerCondition): string {
  if (val === null || val === undefined || isNaN(val)) return "—";
  if ((cond.sourceType ?? "metric") === "metric" && (!cond.leftIndicator || LEVEL_INDICATORS.has(cond.leftIndicator.type))) {
    return formatMetricDisplay(val, cond.leftMetric) || "—";
  }
  return val.toFixed(Math.abs(val) < 10 ? 2 : 1);
}

// ─────────────────────────────────────────────
// Sub-component: IndicatorPicker
// ─────────────────────────────────────────────
const INDICATOR_GROUPS: { label: string; types: (typeof INDICATOR_TYPES[number])[] }[] = [
  { label: "Moving Averages", types: [...ENGINE_MA_TYPES] },
  { label: "Oscillators", types: ["RSI", "ROC", "Stoch %K", "Stoch %D"] },
  { label: "MACD", types: ["MACD Line", "MACD Signal", "MACD Hist"] },
  { label: "Bollinger", types: ["BB Upper", "BB Basis", "BB Lower"] },
  { label: "Other", types: ["ATR", "OBV"] },
];

function IndicatorPicker({
  value,
  onChange,
  compact = false,
}: {
  value?: IndicatorConfig;
  onChange: (v: IndicatorConfig | undefined) => void;
  compact?: boolean;
}) {
  const selected = value?.type ?? "None";
  const period = value?.period ?? 20;
  // OBV has no meaningful period param
  const showPeriod = value && value.type !== "OBV";

  return (
    <div className="flex items-center gap-1">
      <Select
        value={selected}
        onValueChange={(v) => {
          if (v === "None") {
            onChange(undefined);
          } else {
            const t = v as IndicatorType;
            onChange({ type: t, period: value?.period ?? INDICATOR_DEFAULTS[t] ?? 20 });
          }
        }}
      >
        <SelectTrigger
          className="h-7 text-[11px] border-border bg-muted/20 focus:ring-0 focus:ring-offset-0 w-auto shrink-0"
          style={{ minWidth: 150 }}
          data-testid="select-indicator-type"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="text-xs max-h-72">
          <SelectItem value="None" className="text-xs py-1">None</SelectItem>
          {INDICATOR_GROUPS.map((g) => (
            <div key={g.label}>
              <div className="px-2 py-1 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                {g.label}
              </div>
              {g.types.map((t) => (
                <SelectItem key={t} value={t} className="text-xs py-1 pl-4">
                  {t}
                </SelectItem>
              ))}
            </div>
          ))}
        </SelectContent>
      </Select>
      {showPeriod && (
        <Input
          type="number"
          min={1}
          max={500}
          value={period}
          onChange={(e) => {
            const p = parseInt(e.target.value) || 1;
            onChange({ type: value.type, period: Math.max(1, p) });
          }}
          className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
          data-testid="input-indicator-period"
        />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// Pairs extras: relative multiple z band + MA slope state
// (computed server-side in /api/pairs-screen → server/pairsScreenExtras.ts;
// the band / state / N-bars are client-side filters over the returned rows,
// so changing them re-filters instantly without a re-run).
// ─────────────────────────────────────────────

interface PairsRelCfg {
  enabled: boolean;
  metric: string;
  /** Trailing aligned observations; 0 = full history. */
  lookback: number;
  orient: "cheapFirst" | "asis";
  zMin: number | null;
  zMax: number | null;
}

type PairsMaState =
  | "any" | "rising" | "falling" | "curvUp" | "curvDown" | "bottoming" | "topping"
  | "slopeTurnUp" | "slopeTurnDown" | "curvTurnUp" | "curvTurnDown";

interface PairsMaCfg {
  enabled: boolean;
  source: "screen" | "rel";
  maType: MaType;
  period: number;
  slopeLookback: number;
  state: PairsMaState;
  /** Bars window for the "turned" states. */
  within: number;
}

const DEFAULT_PAIRS_REL: PairsRelCfg = {
  enabled: false, metric: "P/FFO FY2", lookback: 1260, orient: "cheapFirst", zMin: null, zMax: -2,
};
const DEFAULT_PAIRS_MA: PairsMaCfg = {
  // Slope L 10, not /ma-slope's 3: on a daily DEMA20 pair ratio the L=3
  // curvature regime flips every ~2 bars (median), which makes "curving up" a
  // coin toss; L=10 roughly halves the flip rate.
  enabled: false, source: "screen", maType: "DEMA", period: 20, slopeLookback: 10, state: "curvUp", within: 5,
};

const REL_LOOKBACKS = [
  { label: "1Y", value: 252 },
  { label: "3Y", value: 756 },
  { label: "5Y", value: 1260 },
  { label: "10Y", value: 2520 },
  { label: "All", value: 0 },
];

const REL_BANDS: { label: string; zMin: number | null; zMax: number | null; asisOnly?: boolean }[] = [
  { label: "≤ −2σ", zMin: null, zMax: -2 },
  { label: "−2 to −1σ", zMin: -2, zMax: -1 },
  { label: "≤ −1σ", zMin: null, zMax: -1 },
  { label: "+1 to +2σ", zMin: 1, zMax: 2, asisOnly: true },
  { label: "≥ +2σ", zMin: 2, zMax: null, asisOnly: true },
  { label: "Any", zMin: null, zMax: null },
];

const MA_STATE_OPTS: { key: PairsMaState; label: string; tip: string }[] = [
  { key: "any", label: "Any (columns only)", tip: "No MA filter — just add the slope/curvature columns" },
  { key: "curvUp", label: "Curving up", tip: "Curvature regime up: the slope itself is rising (last curvature inflection was up)" },
  { key: "curvDown", label: "Curving down", tip: "Curvature regime down: the slope is falling" },
  { key: "bottoming", label: "Bottoming (curv ↑, slope ↓)", tip: "Still in a down-slope regime but the slope has started rising — early turn" },
  { key: "topping", label: "Topping (curv ↓, slope ↑)", tip: "Still in an up-slope regime but the slope has started falling" },
  { key: "rising", label: "Slope rising", tip: "Slope regime up (last slope inflection was up)" },
  { key: "falling", label: "Slope falling", tip: "Slope regime down" },
  { key: "curvTurnUp", label: "Curvature turned ↑ ≤ N bars", tip: "Curvature inflected up within the last N bars" },
  { key: "curvTurnDown", label: "Curvature turned ↓ ≤ N bars", tip: "Curvature inflected down within the last N bars" },
  { key: "slopeTurnUp", label: "Slope turned ↑ ≤ N bars", tip: "Slope inflected up within the last N bars" },
  { key: "slopeTurnDown", label: "Slope turned ↓ ≤ N bars", tip: "Slope inflected down within the last N bars" },
];

function pairMatchesMaState(r: any, state: PairsMaState, within: number): boolean {
  switch (state) {
    case "any": return true;
    case "rising": return r.maSlopeDir === "up";
    case "falling": return r.maSlopeDir === "down";
    case "curvUp": return r.maCurvDir === "up";
    case "curvDown": return r.maCurvDir === "down";
    case "bottoming": return r.maCurvDir === "up" && r.maSlopeDir === "down";
    case "topping": return r.maCurvDir === "down" && r.maSlopeDir === "up";
    case "slopeTurnUp": return r.maSlopeDir === "up" && r.maSlopeBarsAgo != null && r.maSlopeBarsAgo <= within;
    case "slopeTurnDown": return r.maSlopeDir === "down" && r.maSlopeBarsAgo != null && r.maSlopeBarsAgo <= within;
    case "curvTurnUp": return r.maCurvDir === "up" && r.maCurvBarsAgo != null && r.maCurvBarsAgo <= within;
    case "curvTurnDown": return r.maCurvDir === "down" && r.maCurvBarsAgo != null && r.maCurvBarsAgo <= within;
  }
}

/** Server-side part of the extras config — a change here needs a re-run. */
function pairsExtrasRequest(rel: PairsRelCfg, ma: PairsMaCfg) {
  const needRel = rel.enabled || (ma.enabled && ma.source === "rel");
  return {
    relMult: needRel
      ? { metric: rel.metric, lookback: rel.lookback, orient: rel.enabled ? rel.orient : "asis" }
      : undefined,
    maState: ma.enabled
      ? { source: ma.source, maType: ma.maType, period: ma.period, slopeLookback: ma.slopeLookback }
      : undefined,
  };
}

// ─────────────────────────────────────────────
// Sub-component: MetricSelect
// ─────────────────────────────────────────────
function MetricSelect({
  value,
  onChange,
  width = 150,
}: {
  value: string;
  onChange: (v: string) => void;
  width?: number;
}) {
  const customMetrics = getCustomFundamentalMetrics();
  // Warm the tickers cache so the list below recomputes once it resolves.
  const { data: tickersMetaAll } = useQuery({ queryKey: ["/clf-tickers"], queryFn: getTickers });
  // Union curated metrics + the loaded universe's metrics + derived, grouped.
  const metricGroups = useMemo(() => {
    const s = new Set<string>([...Object.values(METRIC_OPTIONS).flat(), ...DERIVED_METRICS]);
    for (const t of tickersMetaAll || getTickersCacheSync() || []) for (const m of t.metrics || []) s.add(m);
    return groupMetricsByCategory([...s]);
  }, [tickersMetaAll]);
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        className="h-7 text-[11px] border-border bg-muted/20 focus:ring-0 focus:ring-offset-0 truncate"
        style={{ width }}
        data-testid="select-metric"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="text-xs max-h-72">
        {metricGroups.map(({ category, metrics }) => (
          <div key={category}>
            <div className="px-2 py-1 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
              {category}
            </div>
            {metrics.map((m) => (
              <SelectItem key={m} value={m} className="text-xs py-1 pl-4">
                {m}
              </SelectItem>
            ))}
          </div>
        ))}
        {customMetrics.length > 0 && (
          <div>
            <div className="px-2 py-1 text-[10px] font-semibold text-emerald-400 uppercase tracking-wider">
              Uploaded Fundamental
            </div>
            {customMetrics.map((m) => (
              <SelectItem key={m} value={m} className="text-xs py-1 pl-4">
                {m}
              </SelectItem>
            ))}
          </div>
        )}
      </SelectContent>
    </Select>
  );
}

// ─────────────────────────────────────────────
// Sub-component: TickerSelect (for second ticker in corr/derived)
// ─────────────────────────────────────────────
function TickerSelect({
  value,
  onChange,
  tickers,
  width = 100,
}: {
  value: string;
  onChange: (v: string) => void;
  tickers: TickerMeta[];
  width?: number;
}) {
  const [open, setOpen] = useState(false);
  const selected = tickers.find((t) => t.ticker === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          className="h-7 text-[11px] border border-border bg-muted/20 rounded-md px-2 flex items-center justify-between gap-1 truncate font-mono hover:bg-muted/40 focus:outline-none focus:ring-0"
          style={{ width }}
          data-testid="select-ticker2"
          title={selected ? `${selected.ticker} — ${selected.name}` : "Select ticker"}
        >
          <span className="truncate">
            {selected ? (
              <>
                <span>{selected.ticker}</span>
                <span className="ml-1 text-muted-foreground text-[10px]">{selected.name}</span>
              </>
            ) : (
              <span className="text-muted-foreground">Select…</span>
            )}
          </span>
          <ChevronDownIcon size={10} className="text-muted-foreground shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[420px] p-0" align="start">
        <Command
          filter={(val, search) => {
            const v = search.toLowerCase().trim();
            return v ? (val.includes(v) ? 1 : 0) : 1;
          }}
        >
          <CommandInput
            placeholder="Search ticker or name…"
            className="h-8 text-xs"
            data-testid="input-ticker2-search"
          />
          <CommandList className="max-h-[260px]">
            <CommandEmpty>No ticker found.</CommandEmpty>
            <CommandGroup>
              {tickers.map((t) => (
                <CommandItem
                  key={t.ticker}
                  value={`${t.ticker} ${t.name}`.toLowerCase()}
                  onSelect={() => {
                    onChange(t.ticker);
                    setOpen(false);
                  }}
                  className="text-xs py-1 cursor-pointer"
                  data-testid={`option-ticker2-${t.ticker}`}
                >
                  <span className="font-mono w-14 shrink-0 whitespace-nowrap">{t.ticker}</span>
                  <span className="ml-1 text-muted-foreground text-[10px] flex-1 min-w-0 truncate" title={t.name}>
                    {t.name}
                  </span>
                  {value === t.ticker && (
                    <Check size={10} className="ml-auto text-primary shrink-0" />
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// ─────────────────────────────────────────────
// Sub-component: DerivedTypeSelect
// ─────────────────────────────────────────────
const DERIVED_GROUPS_UI = ["Core", "Z-Score", "Stats"] as const;

function DerivedTypeSelect({
  value,
  onChange,
}: {
  value: DerivedType;
  onChange: (v: DerivedType) => void;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as DerivedType)}>
      <SelectTrigger
        className="h-7 text-[11px] border-border bg-muted/20 focus:ring-0 focus:ring-offset-0"
        style={{ width: 110 }}
        data-testid="select-derived-type"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="text-xs max-h-72">
        {DERIVED_GROUPS_UI.map((g) => (
          <div key={g}>
            <div className="px-2 py-1 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
              {g}
            </div>
            {DERIVED_DEFS.filter((d) => d.group === g).map((d) => (
              <SelectItem key={d.type} value={d.type} className="text-xs py-1 pl-4" title={d.tip}>
                {d.label}
              </SelectItem>
            ))}
          </div>
        ))}
      </SelectContent>
    </Select>
  );
}

// ─────────────────────────────────────────────
// Sub-component: ConditionRow
// ─────────────────────────────────────────────
function ConditionRow({
  condition,
  index,
  onChange,
  onRemove,
  tickers,
}: {
  condition: ScreenerCondition;
  index: number;
  onChange: (updated: ScreenerCondition) => void;
  onRemove: () => void;
  tickers: TickerMeta[];
}) {
  const c = condition;
  const srcType = c.sourceType ?? "metric";

  function patch(partial: Partial<ScreenerCondition>) {
    onChange({ ...c, ...partial });
  }

  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5 py-2 px-2 rounded border border-border/60 bg-muted/10">
      {/* AND badge (shown from 2nd condition onwards) */}
      {index > 0 && (
        <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest mr-1 w-7">
          AND
        </span>
      )}
      {index === 0 && (
        <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest mr-1 w-7">
          IF
        </span>
      )}

      {/* SOURCE TYPE TOGGLE */}
      <div className="flex rounded overflow-hidden border border-border/60 h-7">
        {SOURCE_TYPES.map((st) => (
          <button
            key={st.value}
            onClick={() => {
              const p: Partial<ScreenerCondition> = { sourceType: st.value };
              // Set sensible defaults when switching source type
              if (st.value !== "metric" && !c.sourceTicker2 && tickers.length > 0) {
                p.sourceTicker2 = tickers[0]?.ticker ?? "";
                p.sourceMetric2 = "close";
                p.derivedWindow = 60;
              }
              if (st.value === "derived" && !c.derivedType) {
                p.derivedType = "ratio";
              }
              patch(p);
            }}
            className={`px-1.5 text-[10px] font-medium transition-colors ${
              srcType === st.value
                ? "bg-primary text-primary-foreground"
                : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
            }`}
            data-testid={`btn-source-type-${st.value}`}
          >
            {st.label}
          </button>
        ))}
      </div>

      {/* LEFT SIDE — Metric 1 (always shown) */}
      <MetricSelect
        value={c.leftMetric}
        onChange={(v) => patch({ leftMetric: v })}
        width={148}
      />

      {/* Correlation / Derived: show Ticker 2 + Metric 2 + Window */}
      {srcType !== "metric" && (
        <>
          <span className="text-[10px] text-muted-foreground font-medium">×</span>
          <TickerSelect
            value={c.sourceTicker2 ?? (tickers[0]?.ticker ?? "")}
            onChange={(v) => patch({ sourceTicker2: v })}
            tickers={tickers}
            width={90}
          />
          <MetricSelect
            value={c.sourceMetric2 ?? "close"}
            onChange={(v) => patch({ sourceMetric2: v })}
            width={120}
          />
          <div className="flex items-center gap-0.5">
            <span className="text-[10px] text-muted-foreground">win</span>
            <Input
              type="number"
              min={5}
              max={2000}
              value={c.derivedWindow ?? 60}
              onChange={(e) => patch({ derivedWindow: Math.max(5, parseInt(e.target.value) || 60) })}
              className="h-7 w-12 text-[11px] bg-muted/20 border-border text-center px-0.5"
              data-testid="input-derived-window"
            />
          </div>
        </>
      )}

      {/* Derived: show derived type selector */}
      {srcType === "derived" && (
        <DerivedTypeSelect
          value={c.derivedType ?? "ratio"}
          onChange={(v) => patch({ derivedType: v })}
        />
      )}

      {/* Indicator on top of source series */}
      <IndicatorPicker
        value={c.leftIndicator}
        onChange={(v) => patch({ leftIndicator: v })}
      />

      {/* OPERATOR */}
      <Select
        value={c.operator}
        onValueChange={(v) => patch({ operator: v as Operator })}
      >
        <SelectTrigger
          className="h-7 w-[100px] text-[11px] border-border bg-muted/20 focus:ring-0 focus:ring-offset-0"
          data-testid="select-operator"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="text-xs">
          {OPERATORS.map((op) => (
            <SelectItem key={op} value={op} className="text-xs py-1">
              {OPERATOR_LABELS[op]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {/* RIGHT SIDE TYPE TOGGLE */}
      <div className="flex rounded overflow-hidden border border-border/60 h-7">
        {(["value", "metric", "percentile"] as RightType[]).map((rt) => (
          <button
            key={rt}
            onClick={() => patch({ rightType: rt })}
            className={`px-2 text-[10px] font-medium transition-colors ${
              c.rightType === rt
                ? "bg-primary text-primary-foreground"
                : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
            }`}
            data-testid={`btn-right-type-${rt}`}
          >
            {rt === "value" ? "Value" : rt === "metric" ? "Metric" : "Pctile"}
          </button>
        ))}
      </div>

      {/* RIGHT SIDE INPUTS */}
      {c.rightType === "value" && (
        <Input
          type="number"
          value={c.rightValue ?? ""}
          onChange={(e) => patch({ rightValue: parseFloat(e.target.value) || 0 })}
          className="h-7 w-20 text-[11px] bg-muted/20 border-border text-center px-1"
          placeholder="value"
          data-testid="input-right-value"
        />
      )}

      {c.rightType === "metric" && (
        <>
          <MetricSelect
            value={c.rightMetric ?? DEFAULT_METRIC}
            onChange={(v) => patch({ rightMetric: v })}
            width={148}
          />
          <IndicatorPicker
            value={c.rightIndicator}
            onChange={(v) => patch({ rightIndicator: v })}
          />
        </>
      )}

      {c.rightType === "percentile" && (
        <>
          <div className="flex items-center gap-1">
            <Input
              type="number"
              min={1}
              max={99}
              value={c.rightPercentile ?? 50}
              onChange={(e) => patch({ rightPercentile: Math.max(1, Math.min(99, parseInt(e.target.value) || 50)) })}
              className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
              data-testid="input-percentile"
            />
            <span className="text-[10px] text-muted-foreground">pctile</span>
          </div>
          <Select
            value={String(c.lookbackDays ?? 252)}
            onValueChange={(v) => patch({ lookbackDays: parseInt(v) })}
          >
            <SelectTrigger
              className="h-7 w-16 text-[11px] border-border bg-muted/20 focus:ring-0 focus:ring-offset-0"
              data-testid="select-lookback"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="text-xs">
              {LOOKBACK_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={String(o.value)} className="text-xs py-1">
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </>
      )}

      {/* LOOKBACK CONTROLS */}
      <div className="flex items-center gap-1 ml-1 border-l border-border/40 pl-1.5">
        {/* Now / Lookback toggle */}
        <div className="flex rounded overflow-hidden border border-border/60 h-7">
          <button
            onClick={() => patch({ lookbackMode: "now" })}
            className={`px-1.5 text-[10px] font-medium transition-colors flex items-center gap-0.5 ${
              (c.lookbackMode ?? "now") === "now"
                ? "bg-primary text-primary-foreground"
                : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
            }`}
            data-testid="btn-lookback-now"
            title="Evaluate at latest data point only"
          >
            Now
          </button>
          <button
            onClick={() => patch({ lookbackMode: "preset", lookbackPresetDays: c.lookbackPresetDays ?? 21 })}
            className={`px-1.5 text-[10px] font-medium transition-colors flex items-center gap-0.5 ${
              (c.lookbackMode ?? "now") === "preset"
                ? "bg-primary text-primary-foreground"
                : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
            }`}
            data-testid="btn-lookback-preset"
            title="True at any point in preset window"
          >
            <Clock size={9} />
            Lookback
          </button>
          <button
            onClick={() => patch({ lookbackMode: "custom" })}
            className={`px-1.5 text-[10px] font-medium transition-colors flex items-center gap-0.5 ${
              (c.lookbackMode ?? "now") === "custom"
                ? "bg-primary text-primary-foreground"
                : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
            }`}
            data-testid="btn-lookback-custom"
            title="True at any point in custom date range"
          >
            <Calendar size={9} />
            Range
          </button>
        </div>

        {/* Preset pills */}
        {(c.lookbackMode ?? "now") === "preset" && (
          <div className="flex rounded overflow-hidden border border-border/60 h-7">
            {LOOKBACK_PRESETS.map((p) => (
              <button
                key={p.days}
                onClick={() => patch({ lookbackPresetDays: p.days })}
                className={`px-1.5 text-[10px] font-medium transition-colors ${
                  (c.lookbackPresetDays ?? 21) === p.days
                    ? "bg-accent text-accent-foreground"
                    : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
                }`}
                data-testid={`btn-lb-preset-${p.label}`}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}

        {/* Custom date range */}
        {(c.lookbackMode ?? "now") === "custom" && (
          <div className="flex items-center gap-1">
            <DateInput
              value={c.lookbackStartDate ?? ""}
              onChange={(v) => patch({ lookbackStartDate: v })}
              className="h-7 w-[120px] text-[10px] bg-muted/20 border-border px-1"
              buttonClassName="h-7 w-7"
              data-testid="input-lb-start-date"
            />
            <span className="text-[10px] text-muted-foreground">–</span>
            <DateInput
              value={c.lookbackEndDate ?? ""}
              onChange={(v) => patch({ lookbackEndDate: v })}
              className="h-7 w-[120px] text-[10px] bg-muted/20 border-border px-1"
              buttonClassName="h-7 w-7"
              data-testid="input-lb-end-date"
            />
          </div>
        )}
      </div>

      {/* REMOVE */}
      <button
        onClick={onRemove}
        className="ml-auto h-6 w-6 flex items-center justify-center rounded hover:bg-destructive/20 text-muted-foreground hover:text-destructive transition-colors"
        data-testid="btn-remove-condition"
        aria-label="Remove condition"
      >
        <X size={13} />
      </button>
    </div>
  );
}

// ─────────────────────────────────────────────
// Sort state
// ─────────────────────────────────────────────
type SortKey = "ticker" | "name" | "sector" | "rv_label" | "rv_prem_pct" | "rv_growth_pct" | "rv_prem_gap" | string;
interface SortState {
  key: SortKey;
  dir: "asc" | "desc";
}

// ─────────────────────────────────────────────
// Main Screener component
// ─────────────────────────────────────────────
export default function Screener() {
  const {
    universeTickers,
    isFiltered,
    filteredCount,
    totalCount,
    filters: universeFilters,
    setFilters: setUniverseFilters,
    search: universeSearch,
    setSearch: setUniverseSearch,
    manualTickers: universeManualTickers,
    setManualTickers: setUniverseManualTickers,
  } = useUniverse();
  const basketScope = useBasketScope("reit-viz:basket-scope:screener");
  const [showUniverseFilter, setShowUniverseFilter] = useState(true);

  const [conditions, setConditions] = useState<ScreenerCondition[]>([newCondition()]);
  const [results, setResults] = useState<ScreenerResult[]>([]);
  const [hasRun, setHasRun] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number } | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [sort, setSort] = useState<SortState>({ key: "ticker", dir: "asc" });

  // Pairs screening state
  const [screenMode, setScreenMode] = useState<"single" | "pairs" | "pairCombo">("single");
  // RV (relative-value) verdict filter — applied after other conditions (single mode)
  const [rvFilter, setRvFilter] = useState<"all" | "attractive" | "expensive" | "neutral">("all");
  const [rvDimension, setRvDimension] = useState<"subsector" | "sector">("subsector");
  const [rvValMetric, setRvValMetric] = useState("P/FFO FY2");
  const [rvGrowthMetric, setRvGrowthMetric] = useState("FY2 FFO Growth");
  const [rvBand, setRvBand] = useState(0.5);
  const [lastRunConditions, setLastRunConditions] = useState<ScreenerCondition[] | null>(null);
  const [warnSource, setWarnSource] = useState<string | null>(null);
  const [pairsMetricA, setPairsMetricA] = useState("close");
  const [pairsMetricB, setPairsMetricB] = useState("close");
  const [pairsZWindow, setPairsZWindow] = useState(60);
  const [pairsBetaLookback, setPairsBetaLookback] = useState(52);
  const [pairsSpreadZWindow, setPairsSpreadZWindow] = useState(8);
  const [pairsOlsResidWindow, setPairsOlsResidWindow] = useState(52);
  const [pairsMinCorr, setPairsMinCorr] = useState(0.5);
  const [pairsMaxHalfLife, setPairsMaxHalfLife] = useState(500);
  const [pairsZFilter, setPairsZFilter] = useState<"all" | "extreme" | "mean_revert">("all");
  const [pairsResults, setPairsResults] = useState<any[]>([]);
  const [pairsHasRun, setPairsHasRun] = useState(false);
  const [pairsScanProgress, setPairsScanProgress] = useState<string | null>(null);
  const [pairsRel, setPairsRel] = useState<PairsRelCfg>(DEFAULT_PAIRS_REL);
  const [pairsMa, setPairsMa] = useState<PairsMaCfg>(DEFAULT_PAIRS_MA);
  // Extras request the current pairsResults were computed with (null = none).
  const [pairsRunExtras, setPairsRunExtras] = useState<ReturnType<typeof pairsExtrasRequest> | null>(null);
  const [pairsSort, setPairsSort] = useState<{ key: string; dir: "asc" | "desc" }>({ key: "absRawZ", dir: "desc" });

  const abortRef = useRef(false);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [saveName, setSaveName] = useState("");

  const qc = useQueryClient();

  // ── Saved presets ──
  const { data: savedPresets = [] } = useQuery<ScreenerPreset[]>({
    queryKey: ["/api/screener-presets"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/screener-presets");
      return res.json();
    },
  });

  const savePresetMut = useMutation({
    mutationFn: async (payload: { label: string; conditions: ScreenerCondition[] }) => {
      const res = await apiRequest("POST", "/api/screener-presets", payload);
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/screener-presets"] });
      setSaveDialogOpen(false);
      setSaveName("");
    },
  });

  const deletePresetMut = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("POST", `/api/screener-presets/${id}/delete`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/screener-presets"] });
    },
  });

  function handleSavePreset() {
    const name = saveName.trim();
    if (!name || conditions.length === 0) return;
    // Strip runtime id from conditions before saving — we'll regenerate on load
    const cleaned = conditions.map(({ id, ...rest }) => rest);
    savePresetMut.mutate({ label: name, conditions: cleaned as any });
  }

  function loadPreset(preset: ScreenerPreset) {
    try {
      const parsed = JSON.parse(preset.conditions);
      if (!Array.isArray(parsed)) return;
      // Server presets keep their original JSON; migrating on every load is
      // safe because each load starts from that unstamped copy.
      const withIds = migrateConditionUnits(parsed).conditions.map((c: any) => ({ ...c, id: Math.random().toString(36).slice(2) }));
      setConditions(withIds);
      setResults([]);
      setHasRun(false);
    } catch { /* ignore bad JSON */ }
  }

  // ── Ticker list ──
  const { data: allTickers = [] } = useQuery<TickerMeta[]>({
    queryKey: ["/universe-tickers"],
    queryFn: getTickers,
  });

  // Country/Exchange geo filter, additive to the classification universe filter.
  const geo = useGeoFilter(allTickers, "screener-universe-geo");

  const scopedTickers = useMemo(() => {
    let base = universeTickers
      ? allTickers.filter((t) => universeTickers.has(t.ticker))
      : allTickers;
    if (basketScope.members) base = base.filter((t) => basketScope.inScope(t.ticker));
    return geo.filterByGeo(base);
  }, [allTickers, universeTickers, basketScope.members, geo.filterByGeo]);

  // "Pair Combo" mode: explicit leg set → all leg combinations (shared picker,
  // same as the optimizers). The mode previously had no render branch at all.
  const pairCombo = usePairComboPicker(
    scopedTickers.map((t) => t.ticker),
    screenMode === "pairCombo",
    "reit-viz:screener:paircombo",
  );

  // ── Per-column filters (lib/columnFilters) ──
  // Single-mode columns are dynamic: one value column per condition (key = condition
  // id, same as the sort key) + "<condId>-date" when the condition has a lookback,
  // + the RV columns when the RV filter is on.
  const singleFilterColumns = useMemo<FilterColumn<ScreenerResult>[]>(() => {
    const cols: FilterColumn<ScreenerResult>[] = [
      { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
      { key: "name", type: "text", label: "Name", get: (r) => r.name },
      { key: "sector", type: "cat", label: "Sector", get: (r) => r.sector || r.subsector || null },
    ];
    for (const cond of conditions) {
      const label = cond.leftIndicator ? `${cond.leftIndicator.type}(${cond.leftIndicator.period})` : cond.leftMetric;
      cols.push({ key: cond.id, type: "num", label, get: (r) => r.values?.[cond.id] ?? null });
      if ((cond.lookbackMode ?? "now") !== "now") {
        cols.push({ key: `${cond.id}-date`, type: "date", label: `${label} Match Date`, get: (r) => r.matchDates?.[cond.id] ?? null });
      }
    }
    if (rvFilter !== "all") {
      cols.push(
        { key: "rv_label", type: "cat", label: "Verdict", get: (r) => r.rv?.label ?? null },
        { key: "rv_prem_pct", type: "num", label: "Prem %ile", get: (r) => r.rv?.premPctile ?? null },
        { key: "rv_growth_pct", type: "num", label: "Growth %ile", get: (r) => r.rv?.growthPctile ?? null },
        { key: "rv_prem_gap", type: "num", label: "Prem Gap", get: (r) => r.rv?.premGap ?? null },
      );
    }
    return cols;
  }, [conditions, rvFilter]);
  const cf = useColumnFilters(singleFilterColumns, { persistKey: "screener" });

  // Pairs columns: Rel / MA columns exist only when the last run computed them.
  const pairsFilterColumns = useMemo<FilterColumn<any>[]>(() => {
    const cols: FilterColumn<any>[] = [
      { key: "pair", type: "text", label: "Pair", get: (r) => `${r.tickerA}/${r.tickerB}` },
      { key: "ratio", type: "num", label: "Ratio", get: (r) => r.ratio },
      { key: "logRatio", type: "num", label: "Log Ratio", get: (r) => r.logRatio },
      { key: "rawZ", type: "num", label: "Raw Z", get: (r) => r.rawZ },
      { key: "absRawZ", type: "num", label: "|Raw Z|", get: (r) => (r.rawZ == null ? null : Math.abs(r.rawZ)) },
      { key: "spreadZ", type: "num", label: "Spread Z", get: (r) => r.spreadZ },
      { key: "olsResidZ", type: "num", label: "OLS Z", get: (r) => r.olsResidZ },
      { key: "correlation", type: "num", label: "Corr", get: (r) => r.correlation },
      { key: "rollingBeta", type: "num", label: "Beta", get: (r) => r.rollingBeta },
      { key: "rollingR2", type: "num", label: "R²", get: (r) => r.rollingR2 },
      { key: "betaAdjSpread", type: "num", label: "β-Adj Sprd", get: (r) => r.betaAdjSpread },
      { key: "halfLife", type: "num", label: "Half-Life", get: (r) => r.halfLife },
      { key: "dataPoints", type: "num", label: "Pts", get: (r) => r.dataPoints },
    ];
    if (pairsRunExtras?.relMult) {
      cols.push(
        { key: "relZ", type: "num", label: "Rel Z", get: (r) => r.relZ },
        { key: "relPctile", type: "num", label: "Rel %ile", get: (r) => r.relPctile },
      );
    }
    if (pairsRunExtras?.maState) {
      cols.push(
        { key: "maSlope", type: "num", label: "MA Slope", get: (r) => r.maSlope },
        { key: "maCurv", type: "num", label: "Curv", get: (r) => r.maCurv },
        // MA State column (sort key maCurvBarsAgo) filters on the regime label.
        {
          key: "maCurvBarsAgo", type: "cat", label: "MA State",
          get: (r) => (r.maSlopeDir == null && r.maCurvDir == null ? null : `slope ${r.maSlopeDir ?? "?"} · curv ${r.maCurvDir ?? "?"}`),
        },
      );
    }
    return cols;
  }, [pairsRunExtras]);
  const cfPairs = useColumnFilters(pairsFilterColumns, { persistKey: "screener-pairs" });

  // ── Workspace persistence ──
  const serialize = useCallback(() => ({
    conditions,
    results,
    hasRun,
    sort,
    screenMode,
    pairsMetricA,
    pairsMetricB,
    pairsZWindow,
    pairsBetaLookback,
    pairsSpreadZWindow,
    pairsOlsResidWindow,
    pairsMinCorr,
    pairsMaxHalfLife,
    pairsZFilter,
    pairsResults,
    pairsHasRun,
    pairsSort,
    pairsRel,
    pairsMa,
    pairsRunExtras,
    colFilters: cf.filters,
    pairsColFilters: cfPairs.filters,
  }), [conditions, results, hasRun, sort, screenMode, pairsMetricA, pairsMetricB, pairsZWindow, pairsBetaLookback, pairsSpreadZWindow, pairsOlsResidWindow, pairsMinCorr, pairsMaxHalfLife, pairsZFilter, pairsResults, pairsHasRun, pairsSort, pairsRel, pairsMa, pairsRunExtras, cf.filters, cfPairs.filters]);

  const restore = useCallback((saved: any) => {
    if (!saved) return;
    // Units migration (workspace state + PagePresets templates both land here).
    const { conditions: restoredConditions, rescaledIds } =
      migrateConditionUnits(Array.isArray(saved.conditions) ? saved.conditions : []);
    if (restoredConditions.length > 0) setConditions(restoredConditions);
    // Saved result values of a migrated condition were in the old units too.
    const rescaleValues = (r: any) => {
      if (rescaledIds.size === 0 || !r?.values) return r;
      const values = { ...r.values };
      for (const id of rescaledIds) if (typeof values[id] === "number") values[id] = values[id] * 100;
      return { ...r, values };
    };

    // Remap result values/matchDates if condition IDs in results don't match
    // restored condition IDs (can happen after code updates or preset loads)
    if (Array.isArray(saved.results) && restoredConditions.length > 0) {
      const condIds = restoredConditions.map((c: any) => c.id);
      const remapped = saved.results.map((r: any) => {
        if (!r.values) return r;
        // Check if any current condition ID already exists in values
        const hasMatch = condIds.some((id: string) => r.values[id] !== undefined);
        if (hasMatch) return r; // IDs already align

        // Positional remap: old IDs → new IDs by position
        const oldKeys = Object.keys(r.values);
        const newValues: Record<string, number | null> = {};
        const newMatchDates: Record<string, string | null> = {};
        for (let i = 0; i < Math.min(oldKeys.length, condIds.length); i++) {
          newValues[condIds[i]] = r.values[oldKeys[i]];
          if (r.matchDates) newMatchDates[condIds[i]] = r.matchDates[oldKeys[i]];
        }
        return { ...r, values: newValues, matchDates: newMatchDates };
      });
      setResults(remapped.map(rescaleValues));
    } else if (Array.isArray(saved.results)) {
      setResults(saved.results.map(rescaleValues));
    }

    if (typeof saved.hasRun === "boolean") setHasRun(saved.hasRun);
    if (saved.sort) setSort(saved.sort);
    if (saved.screenMode) setScreenMode(saved.screenMode);
    if (saved.pairsMetricA) setPairsMetricA(saved.pairsMetricA);
    if (saved.pairsMetricB) setPairsMetricB(saved.pairsMetricB);
    if (saved.pairsZWindow !== undefined) setPairsZWindow(saved.pairsZWindow);
    if (saved.pairsBetaLookback !== undefined) setPairsBetaLookback(saved.pairsBetaLookback);
    if (saved.pairsSpreadZWindow !== undefined) setPairsSpreadZWindow(saved.pairsSpreadZWindow);
    if (saved.pairsOlsResidWindow !== undefined) setPairsOlsResidWindow(saved.pairsOlsResidWindow);
    if (saved.pairsMinCorr !== undefined) setPairsMinCorr(saved.pairsMinCorr);
    if (saved.pairsMaxHalfLife !== undefined) setPairsMaxHalfLife(saved.pairsMaxHalfLife);
    if (saved.pairsZFilter) setPairsZFilter(saved.pairsZFilter);
    if (Array.isArray(saved.pairsResults)) setPairsResults(saved.pairsResults);
    if (typeof saved.pairsHasRun === "boolean") setPairsHasRun(saved.pairsHasRun);
    if (saved.pairsSort) setPairsSort(saved.pairsSort);
    if (saved.pairsRel && typeof saved.pairsRel === "object") setPairsRel({ ...DEFAULT_PAIRS_REL, ...saved.pairsRel });
    if (saved.pairsMa && typeof saved.pairsMa === "object") {
      const m = { ...DEFAULT_PAIRS_MA, ...saved.pairsMa };
      if (!MA_TYPES.includes(m.maType)) m.maType = DEFAULT_PAIRS_MA.maType;
      setPairsMa(m);
    }
    if (saved.pairsRunExtras !== undefined) setPairsRunExtras(saved.pairsRunExtras ?? null);
    if (saved.colFilters !== undefined) cf.setAll(saved.colFilters);
    if (saved.pairsColFilters !== undefined) cfPairs.setAll(saved.pairsColFilters);
  }, [cf.setAll, cfPairs.setAll]);

  useWorkspaceTab("screener", serialize, restore);

  // ── Add / update / remove conditions ──
  function addCondition() {
    setConditions((prev) => [...prev, newCondition()]);
  }

  function updateCondition(id: string, updated: ScreenerCondition) {
    setConditions((prev) => prev.map((c) => (c.id === id ? updated : c)));
  }

  function removeCondition(id: string) {
    setConditions((prev) => {
      const next = prev.filter((c) => c.id !== id);
      return next.length === 0 ? [newCondition()] : next;
    });
  }

  // ── Run screen ──
  async function runScreen() {
    if (isScanning || conditions.length === 0) return;

    setIsScanning(true);
    setScanError(null);
    setResults([]);
    setHasRun(false);
    setLastRunConditions(null);
    setWarnSource(null);
    abortRef.current = false;

    const tickers = scopedTickers;
    const total = tickers.length;
    setScanProgress({ done: 0, total });

    // Compute scan-window banner when any condition uses preset lookback
    try {
      if (conditions.some((c) => (c.lookbackMode ?? "now") === "preset")) {
        const dates = await getTradingDates();
        const end = dates[dates.length - 1];
        const presetDays =
          conditions.find((c) => (c.lookbackMode ?? "now") === "preset")?.lookbackPresetDays ?? 21;
        const startIdx = Math.max(0, dates.length - presetDays);
        const start = dates[startIdx];
        setWarnSource(`Scan window: ${start} to ${end}`);
      }
    } catch {}

    const matchedResults: ScreenerResult[] = [];
    const BATCH = 20;

    try {
      for (let b = 0; b < tickers.length; b += BATCH) {
        if (abortRef.current) break;
        const batch = tickers.slice(b, b + BATCH);

        const batchResults = await Promise.all(
          batch.map(async (ticker) => {
            const evalResults = await Promise.all(
              conditions.map((cond) => evaluateCondition(ticker.ticker, cond))
            );

            // All conditions must pass (AND logic)
            const allPass = evalResults.every((r) => r.pass);

            // Build value map keyed by condition id
            const values: Record<string, number | null> = {};
            const matchDates: Record<string, string | null> = {};
            conditions.forEach((cond, i) => {
              values[cond.id] = evalResults[i].leftVal;
              matchDates[cond.id] = evalResults[i].matchDate;
            });

            return { ticker, allPass, values, matchDates };
          })
        );

        for (const r of batchResults) {
          if (r.allPass) {
            matchedResults.push({
              ticker: r.ticker.ticker,
              name: r.ticker.name,
              sector: r.ticker.sector,
              subsector: r.ticker.subsector,
              values: r.values,
              matchDates: r.matchDates,
            });
          }
        }

        setScanProgress({ done: Math.min(b + BATCH, total), total });
      }

      // ── Relative-Value verdict filter (applied after AND conditions) ──
      let finalResults = matchedResults;
      if (rvFilter !== "all" && matchedResults.length > 0 && !abortRef.current) {
        const prevWarn = warnSource;
        try {
          setWarnSource((w) => (w ? `${w} · Computing RV verdicts...` : "Computing RV verdicts..."));
          // Client-side: same peer-relative math as the P/D Screener
          // (`/api/rv-verdict-batch` is a server stub that returns []).
          const metaByTicker = new Map(scopedTickers.map((t) => [t.ticker, t]));
          const rvRows = await computeRvVerdictBatch(
            matchedResults.map((r) => ({ ticker: r.ticker, peerClass: String((metaByTicker.get(r.ticker) as any)?.[rvDimension] ?? "") })),
            rvDimension,
            rvValMetric,
            rvGrowthMetric,
            rvBand,
            {
              concurrency: 4,
              isCancelled: () => abortRef.current,
              onProgress: (done, total) => setScanProgress({ done, total }),
            },
          );
          const rvMap = new Map<string, RvVerdict>();
          for (const v of rvRows) rvMap.set(v.ticker, v);
          const wantedLabel =
            rvFilter === "attractive" ? "Attractive" : rvFilter === "expensive" ? "Expensive" : "Neutral";
          finalResults = matchedResults
            .map((r) => ({ ...r, rv: rvMap.get(r.ticker) }))
            .filter((r) => r.rv && r.rv.label === wantedLabel);
          setWarnSource(prevWarn);
        } catch (err: any) {
          setWarnSource(prevWarn);
          setScanError(`RV filter failed: ${err?.message ?? "unknown error"}. Showing all matches.`);
        }
      }

      setResults(finalResults);
      setHasRun(true);
      setLastRunConditions(JSON.parse(JSON.stringify(conditions)));
    } catch (err: any) {
      setScanError(err?.message ?? "Scan failed");
    } finally {
      setIsScanning(false);
      setScanProgress(null);
    }
  }

  function cancelScan() {
    abortRef.current = true;
  }

  // ── Load template ──
  function loadTemplate(tpl: ScreenerTemplate) {
    const newConds = tpl.conditions.map((c) => ({
      ...c,
      id: Math.random().toString(36).slice(2),
      unitsV: CONDITION_UNITS_VERSION, // built-in templates are in current units
    })) as ScreenerCondition[];
    setConditions(newConds);
    setResults([]);
    setHasRun(false);
  }

  // ── Run pairs screen ──
  async function runPairsScreen() {
    if (isScanning) return;
    setIsScanning(true);
    setPairsResults([]);
    setPairsHasRun(false);
    setScanError(null);
    setPairsScanProgress("Computing pairs...");

    try {
      const comboMode = screenMode === "pairCombo";
      const comboPairs = comboMode ? pairCombo.pairs : [];
      if (comboMode && comboPairs.length === 0) throw new Error("Pair Combo: add at least two legs (or a pair) first");
      const tickerList = comboMode
        ? Array.from(new Set(comboPairs.flatMap((p) => [p.tickerA.toUpperCase(), p.tickerB.toUpperCase()])))
        : scopedTickers.map(t => t.ticker);
      const totalPairs = comboMode ? comboPairs.length : (tickerList.length * (tickerList.length - 1)) / 2;
      setPairsScanProgress(`Analyzing ${totalPairs} pairs across ${tickerList.length} tickers...`);

      const extras = pairsExtrasRequest(pairsRel, pairsMa);
      const resp = await apiRequest("POST", "/api/pairs-screen", {
        tickers: tickerList,
        metricA: pairsMetricA,
        metricB: pairsMetricB,
        zWindow: pairsZWindow,
        betaLookback: pairsBetaLookback,
        spreadZWindow: pairsSpreadZWindow,
        olsResidWindow: pairsOlsResidWindow,
        ...extras,
      });
      const data = await resp.json();

      // Apply filters
      let filtered = data.results || [];
      if (comboMode) {
        const want = new Set(comboPairs.map((p) => `${p.tickerA.toUpperCase()}/${p.tickerB.toUpperCase()}`));
        filtered = filtered.filter((r: any) => want.has(`${String(r.tickerA).toUpperCase()}/${String(r.tickerB).toUpperCase()}`) || want.has(`${String(r.tickerB).toUpperCase()}/${String(r.tickerA).toUpperCase()}`));
      }
      if (pairsMinCorr > 0) {
        filtered = filtered.filter((r: any) => Math.abs(r.correlation) >= pairsMinCorr);
      }
      if (pairsMaxHalfLife < 9999) {
        filtered = filtered.filter((r: any) => r.halfLife !== null && r.halfLife <= pairsMaxHalfLife);
      }
      if (pairsZFilter === "extreme") {
        filtered = filtered.filter((r: any) => Math.abs(r.rawZ) >= 1.5);
      } else if (pairsZFilter === "mean_revert") {
        filtered = filtered.filter((r: any) => Math.abs(r.rawZ) >= 1.5 && r.halfLife !== null && r.halfLife <= 300);
      }

      setPairsResults(filtered);
      setPairsRunExtras(extras);
      setPairsHasRun(true);
    } catch (err: any) {
      setScanError(err?.message ?? "Pairs scan failed");
    } finally {
      setIsScanning(false);
      setPairsScanProgress(null);
    }
  }

  // ── Pairs extras: live filters over the last run's rows ──
  const pairsExtrasStale = useMemo(
    () => pairsHasRun && JSON.stringify(pairsExtrasRequest(pairsRel, pairsMa)) !== JSON.stringify(pairsRunExtras ?? {}),
    [pairsHasRun, pairsRel, pairsMa, pairsRunExtras],
  );
  // Columns / filters only apply when the last run actually computed them.
  const pairsRelShown = !!pairsRunExtras?.relMult;
  const pairsMaShown = !!pairsRunExtras?.maState;
  const pairsRelFilterOn = pairsRel.enabled && pairsRelShown && (pairsRel.zMin != null || pairsRel.zMax != null);
  const pairsMaFilterOn = pairsMa.enabled && pairsMaShown && pairsMa.state !== "any";

  // ── Pairs live filters (Rel z band, MA state) → base rows for column filters ──
  const pairsBaseRows = useMemo(() => {
    let arr = pairsResults;
    if (pairsRelFilterOn) {
      arr = arr.filter((r: any) =>
        r.relZ != null
        && (pairsRel.zMin == null || r.relZ >= pairsRel.zMin)
        && (pairsRel.zMax == null || r.relZ <= pairsRel.zMax));
    }
    if (pairsMaFilterOn) arr = arr.filter((r: any) => pairMatchesMaState(r, pairsMa.state, pairsMa.within));
    return arr;
  }, [pairsResults, pairsRelFilterOn, pairsMaFilterOn, pairsRel.zMin, pairsRel.zMax, pairsMa.state, pairsMa.within]);
  const pairsFilteredRows = useMemo(() => cfPairs.apply(pairsBaseRows), [cfPairs.apply, pairsBaseRows]);

  // ── Pairs sorting ──
  const sortedPairsResults = useMemo(() => {
    const arr = [...pairsFilteredRows];
    arr.sort((a, b) => {
      let av: number, bv: number;
      const key = pairsSort.key;
      if (key === "absRawZ") {
        av = Math.abs(a.rawZ ?? 0); bv = Math.abs(b.rawZ ?? 0);
      } else if (key === "pair") {
        const cmp = a.tickerA.localeCompare(b.tickerA) || a.tickerB.localeCompare(b.tickerB);
        return pairsSort.dir === "asc" ? cmp : -cmp;
      } else {
        // Generic numeric sort for all other keys
        av = a[key] ?? (pairsSort.dir === "asc" ? 9999 : -9999);
        bv = b[key] ?? (pairsSort.dir === "asc" ? 9999 : -9999);
      }
      const cmp = av - bv;
      return pairsSort.dir === "asc" ? cmp : -cmp;
    });
    return arr;
  }, [pairsFilteredRows, pairsSort]);

  function togglePairsSort(key: string) {
    setPairsSort(prev =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "halfLife" ? "asc" : "desc" }
    );
  }

  // ── Export pairs CSV ──
  function exportPairsCSV() {
    if (sortedPairsResults.length === 0) return;
    const relCols = pairsRelShown ? `,Rel ${pairsRunExtras!.relMult!.metric} Ratio,Rel Z,Rel Pctile` : "";
    const maCols = pairsMaShown ? ",MA Slope (bps/bar),MA Curvature,Slope Regime,Slope Inflection Bars Ago,Curvature Regime,Curvature Inflection Bars Ago" : "";
    const header = `Ticker A,Ticker B,Ratio,Log Ratio,Raw Z,Spread Z,OLS Resid Z,Correlation,Rolling Beta,Rolling R2,Beta-Adj Spread,Half-Life,Data Points${relCols}${maCols}`;
    const f = (v: any) => v !== null && v !== undefined ? v : "N/A";
    const lines = sortedPairsResults.map(r =>
      `${r.tickerA},${r.tickerB},${f(r.ratio)},${f(r.logRatio)},${f(r.rawZ)},${f(r.spreadZ)},${f(r.olsResidZ)},${f(r.correlation)},${f(r.rollingBeta)},${f(r.rollingR2)},${f(r.betaAdjSpread)},${f(r.halfLife)},${f(r.dataPoints)}`
      + (pairsRelShown ? `,${f(r.relRatio)},${f(r.relZ)},${f(r.relPctile)}` : "")
      + (pairsMaShown ? `,${f(r.maSlope)},${f(r.maCurv)},${f(r.maSlopeDir)},${f(r.maSlopeBarsAgo)},${f(r.maCurvDir)},${f(r.maCurvBarsAgo)}` : "")
    );
    const csv = [header, ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pairs_screen_${pairsMetricA}_${pairsMetricB}_z${pairsZWindow}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ── Sorting ──
  function toggleSort(key: SortKey) {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "asc" }
    );
  }

  const filteredResults = useMemo(() => cf.apply(results), [cf.apply, results]);
  const sortedResults = useMemo(() => {
    const arr = [...filteredResults];
    arr.sort((a, b) => {
      let av: any;
      let bv: any;

      if (sort.key === "ticker") { av = a.ticker; bv = b.ticker; }
      else if (sort.key === "name") { av = a.name; bv = b.name; }
      else if (sort.key === "sector") { av = a.sector; bv = b.sector; }
      else if (sort.key === "rv_label") { av = a.rv?.label ?? ""; bv = b.rv?.label ?? ""; }
      else if (sort.key === "rv_prem_pct") { av = a.rv?.premPctile ?? -Infinity; bv = b.rv?.premPctile ?? -Infinity; }
      else if (sort.key === "rv_growth_pct") { av = a.rv?.growthPctile ?? -Infinity; bv = b.rv?.growthPctile ?? -Infinity; }
      else if (sort.key === "rv_prem_gap") { av = a.rv?.premGap ?? -Infinity; bv = b.rv?.premGap ?? -Infinity; }
      else if (sort.key.endsWith("-date")) {
        // "<conditionId>-date" → the condition's match date (ISO string sorts).
        const condId = sort.key.slice(0, -5);
        av = a.matchDates?.[condId] ?? "";
        bv = b.matchDates?.[condId] ?? "";
      }
      else {
        // condition id → numeric value
        av = a.values[sort.key] ?? -Infinity;
        bv = b.values[sort.key] ?? -Infinity;
      }

      if (av === bv) return a.ticker.localeCompare(b.ticker);
      const cmp = typeof av === "string" ? av.localeCompare(bv) : av - bv;
      return sort.dir === "asc" ? cmp : -cmp;
    });
    return arr;
  }, [filteredResults, sort]);

  // ── Stale-results detection (filters changed since last run) ──
  const isStale = useMemo(() => {
    if (!hasRun || !lastRunConditions) return false;
    try {
      return JSON.stringify(conditions) !== JSON.stringify(lastRunConditions);
    } catch {
      return false;
    }
  }, [hasRun, conditions, lastRunConditions]);

  // ── Export single-mode results to CSV ──
  function exportCsv() {
    const cols = lastRunConditions ?? conditions;
    const rows = sortedResults.map((row) => {
      const rec: Record<string, any> = {
        ticker: row.ticker,
        name: row.name,
        sector: row.sector,
      };
      cols.forEach((c) => {
        rec[c.leftMetric] = row.values[c.id] ?? null;
      });
      if (rvFilter !== "all" && row.rv) {
        rec["RV Verdict"] = row.rv.label;
        rec["Prem Pctile"] = row.rv.premPctile ?? null;
        rec["Growth Pctile"] = row.rv.growthPctile ?? null;
        rec["Prem Gap %"] = row.rv.premGap ?? null;
        rec["Implied Prem %"] = row.rv.impliedPrem ?? null;
        rec["Today Prem %"] = row.rv.lastP ?? null;
        rec["Today Growth Diff (pp)"] = row.rv.lastG ?? null;
      }
      return rec;
    });
    const header = Object.keys(rows[0] || {});
    const csv = [
      header.join(","),
      ...rows.map((r) => header.map((h) => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(",")),
    ].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `screener_results_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  }

  // ── Sort icon ──
  function SortIcon({ colKey }: { colKey: SortKey }) {
    if (sort.key !== colKey)
      return <ArrowUpDown size={10} className="ml-0.5 text-muted-foreground/50 inline" />;
    return sort.dir === "asc"
      ? <ArrowUp size={10} className="ml-0.5 text-primary inline" />
      : <ArrowDown size={10} className="ml-0.5 text-primary inline" />;
  }

  // ── Universe badge ──
  const universeLabel = isFiltered
    ? `${filteredCount} / ${totalCount} tickers`
    : `${totalCount} tickers`;

  // ── Column header helper ──
  function ColHeader({ label, sortKey }: { label: string; sortKey: SortKey }) {
    return (
      <th
        className="px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground cursor-pointer select-none hover:text-foreground whitespace-nowrap"
        onClick={() => toggleSort(sortKey)}
        data-testid={`th-${sortKey}`}
      >
        {label}
        <SortIcon colKey={sortKey} />
        <ColumnFilterButton cf={cf} columnKey={sortKey} rows={results} className="ml-0.5" />
      </th>
    );
  }

  // ── Pairs sort icon ──
  function PairsSortIcon({ colKey }: { colKey: string }) {
    if (pairsSort.key !== colKey)
      return <ArrowUpDown size={10} className="ml-0.5 text-muted-foreground/50 inline" />;
    return pairsSort.dir === "asc"
      ? <ArrowUp size={10} className="ml-0.5 text-primary inline" />
      : <ArrowDown size={10} className="ml-0.5 text-primary inline" />;
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-background text-foreground">
      {/* ── Header bar ── */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border shrink-0">
        <Filter size={14} className="text-muted-foreground" />
        <span className="text-sm font-semibold">Screener</span>

        {/* Mode toggle: Single / Pairs */}
        <div className="flex rounded overflow-hidden border border-border/60 h-7 ml-2">
          <button
            onClick={() => setScreenMode("single")}
            className={`px-2.5 text-[10px] font-medium transition-colors flex items-center gap-1 ${
              screenMode === "single"
                ? "bg-primary text-primary-foreground"
                : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
            }`}
            data-testid="btn-mode-single"
          >
            <Filter size={10} />
            Single
          </button>
          <button
            onClick={() => setScreenMode("pairs")}
            className={`px-2.5 text-[10px] font-medium transition-colors flex items-center gap-1 ${
              screenMode === "pairs"
                ? "bg-primary text-primary-foreground"
                : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
            }`}
            data-testid="btn-mode-pairs"
          >
            <ArrowRightLeft size={10} />
            Pairs
          </button>
          <button
            onClick={() => setScreenMode("pairCombo")}
            className={`px-2.5 text-[10px] font-medium transition-colors flex items-center gap-1 ${
              screenMode === "pairCombo"
                ? "bg-primary text-primary-foreground"
                : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
            }`}
            data-testid="btn-mode-pairCombo"
          >
            <ArrowRightLeft size={10} />
            Pair Combo
          </button>
        </div>

        {/* Load screens dropdown (single mode only) */}
        {screenMode === "single" && (
          <Popover>
            <PopoverTrigger asChild>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs px-2 gap-1"
                data-testid="btn-templates"
              >
                <FolderOpen size={12} />
                Load
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-80 p-0" align="start">
              {/* Saved presets */}
              {savedPresets.length > 0 && (
                <>
                  <div className="p-2 border-b border-border">
                    <span className="text-[11px] font-semibold text-primary uppercase tracking-wider">Saved Screens</span>
                  </div>
                  <div className="max-h-48 overflow-auto">
                    {savedPresets.map((preset) => {
                      let condCount = 0;
                      try { condCount = JSON.parse(preset.conditions).length; } catch {}
                      return (
                        <div
                          key={preset.id}
                          className="flex items-center gap-1 px-3 py-2 hover:bg-muted/30 transition-colors border-b border-border/20 last:border-0 group"
                        >
                          <button
                            onClick={() => loadPreset(preset)}
                            className="flex-1 text-left min-w-0"
                            data-testid={`btn-preset-${preset.id}`}
                          >
                            <div className="text-xs font-medium text-foreground truncate">{preset.label}</div>
                            <div className="text-[10px] text-muted-foreground mt-0.5">
                              {condCount} condition{condCount !== 1 ? "s" : ""}
                            </div>
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              deletePresetMut.mutate(preset.id);
                            }}
                            className="shrink-0 h-5 w-5 flex items-center justify-center rounded opacity-0 group-hover:opacity-100 hover:bg-destructive/20 text-muted-foreground hover:text-destructive transition-all"
                            data-testid={`btn-delete-preset-${preset.id}`}
                            title="Delete saved screen"
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
              {/* Built-in templates */}
              <div className="p-2 border-b border-border">
                <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">Built-in Templates</span>
              </div>
              <div className="max-h-48 overflow-auto">
                {SCREENER_TEMPLATES.map((tpl, i) => (
                  <button
                    key={i}
                    onClick={() => loadTemplate(tpl)}
                    className="w-full text-left px-3 py-2 hover:bg-muted/30 transition-colors border-b border-border/20 last:border-0"
                    data-testid={`btn-template-${i}`}
                  >
                    <div className="text-xs font-medium text-foreground">{tpl.name}</div>
                    <div className="text-[10px] text-muted-foreground mt-0.5">{tpl.description}</div>
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        )}

        {/* Save current screen (single mode only) */}
        {screenMode === "single" && (
          <Popover open={saveDialogOpen} onOpenChange={setSaveDialogOpen}>
            <PopoverTrigger asChild>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs px-2 gap-1"
                disabled={conditions.length === 0}
                data-testid="btn-save-screen"
              >
                <Save size={12} />
                Save
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64 p-3" align="start">
              <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider mb-2">Save Current Screen</div>
              <div className="flex gap-1.5">
                <Input
                  value={saveName}
                  onChange={(e) => setSaveName(e.target.value)}
                  placeholder="Screen name…"
                  className="h-7 text-xs flex-1"
                  onKeyDown={(e) => { if (e.key === "Enter") handleSavePreset(); }}
                  autoFocus
                  data-testid="input-save-name"
                />
                <Button
                  size="sm"
                  className="h-7 text-xs px-3"
                  disabled={!saveName.trim() || savePresetMut.isPending}
                  onClick={handleSavePreset}
                  data-testid="btn-confirm-save"
                >
                  {savePresetMut.isPending ? "…" : "Save"}
                </Button>
              </div>
              <div className="text-[10px] text-muted-foreground mt-1.5">
                Saves {conditions.length} condition{conditions.length !== 1 ? "s" : ""}
              </div>
            </PopoverContent>
          </Popover>
        )}

        <div className="flex-1" />

        {/* RV verdict filter (single mode only) */}
        {screenMode === "single" && (
          <Popover>
            <PopoverTrigger asChild>
              <button
                className={`flex items-center gap-1 text-[10px] h-5 px-1.5 rounded border transition-colors ${
                  rvFilter !== "all"
                    ? rvFilter === "attractive"
                      ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                      : rvFilter === "expensive"
                        ? "border-rose-500/50 bg-rose-500/10 text-rose-600 dark:text-rose-400"
                        : "border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                    : "border-border text-muted-foreground hover:text-foreground"
                }`}
                data-testid="btn-toggle-rv-filter"
                title="Filter results by Relative Value verdict (cross-sectional vs peer group)"
              >
                <Filter size={9} />
                RV:{" "}
                {rvFilter === "all"
                  ? "Off"
                  : rvFilter === "attractive"
                    ? "Attractive"
                    : rvFilter === "expensive"
                      ? "Expensive"
                      : "Neutral"}
                <ChevronDownIcon size={9} />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-72 p-3" align="end">
              <div className="text-xs font-semibold mb-2">RV Verdict Filter</div>
              <div className="text-[10px] text-muted-foreground mb-3 leading-relaxed">
                Cross-sectional value: combines today's premium-vs-peers percentile (conditional on growth) and growth percentile (conditional on premium). Applied AFTER your other conditions.
              </div>
              <div className="text-[10px] text-muted-foreground mb-1">Show only</div>
              <div className="flex gap-1 mb-3">
                {([
                  { key: "all", label: "Off" },
                  { key: "attractive", label: "Attractive" },
                  { key: "expensive", label: "Expensive" },
                  { key: "neutral", label: "Neutral" },
                ] as const).map((opt) => (
                  <button
                    key={opt.key}
                    onClick={() => setRvFilter(opt.key)}
                    className={`flex-1 text-[10px] h-6 rounded border transition-colors ${
                      rvFilter === opt.key
                        ? "border-primary/50 bg-primary/10 text-primary"
                        : "border-border text-muted-foreground hover:text-foreground"
                    }`}
                    data-testid={`btn-rv-filter-${opt.key}`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="border-t border-border pt-2 space-y-2">
                <div>
                  <div className="text-[10px] text-muted-foreground mb-1">Peer dimension</div>
                  <Select value={rvDimension} onValueChange={(v) => setRvDimension(v as "subsector" | "sector")}>
                    <SelectTrigger className="h-7 text-[11px]" data-testid="select-rv-dimension">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="subsector">Sub-industry</SelectItem>
                      <SelectItem value="sector">Sector</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <div className="text-[10px] text-muted-foreground mb-1">Valuation metric</div>
                  <Select value={rvValMetric} onValueChange={setRvValMetric}>
                    <SelectTrigger className="h-7 text-[11px]" data-testid="select-rv-val">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="P/FFO FY2">P/FFO FY2</SelectItem>
                      <SelectItem value="P/FFO LTM">P/FFO LTM</SelectItem>
                      <SelectItem value="P/AFFO FY2">P/AFFO FY2</SelectItem>
                      <SelectItem value="EV/EBITDA FY2">EV/EBITDA FY2</SelectItem>
                      <SelectItem value="EV/EBITDA LTM">EV/EBITDA LTM</SelectItem>
                      <SelectItem value="P/E FY2">P/E FY2</SelectItem>
                      <SelectItem value="P/E LTM">P/E LTM</SelectItem>
                      <SelectItem value="Dividend Yield">Dividend Yield</SelectItem>
                      <SelectItem value="FFO Yield FY2">FFO Yield FY2</SelectItem>
                      <SelectItem value="AFFO Yield FY2">AFFO Yield FY2</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <div className="text-[10px] text-muted-foreground mb-1">Growth metric</div>
                  <Select value={rvGrowthMetric} onValueChange={setRvGrowthMetric}>
                    <SelectTrigger className="h-7 text-[11px]" data-testid="select-rv-growth">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="FY1 FFO Growth">FY1 FFO Growth</SelectItem>
                      <SelectItem value="FY2 FFO Growth">FY2 FFO Growth</SelectItem>
                      <SelectItem value="FY2 AFFO Growth">FY2 AFFO Growth</SelectItem>
                      <SelectItem value="FY1 EPS Growth">FY1 EPS Growth</SelectItem>
                      <SelectItem value="FY2 EPS Growth">FY2 EPS Growth</SelectItem>
                      <SelectItem value="FY2 EBITDA Growth">FY2 EBITDA Growth</SelectItem>
                      <SelectItem value="Sales LTM YoY%">Sales LTM YoY%</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <div className="text-[10px] text-muted-foreground mb-1">
                    Conditional band: ±{rvBand.toFixed(2)}σ
                  </div>
                  <Select value={String(rvBand)} onValueChange={(v) => setRvBand(parseFloat(v))}>
                    <SelectTrigger className="h-7 text-[11px]" data-testid="select-rv-band">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="0.25">±0.25σ (tight)</SelectItem>
                      <SelectItem value="0.5">±0.50σ</SelectItem>
                      <SelectItem value="0.75">±0.75σ</SelectItem>
                      <SelectItem value="1">±1.00σ (wide)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </PopoverContent>
          </Popover>
        )}

        <PagePresets
          storageKey="reit-viz:screener:presets"
          label="Templates"
          testIdPrefix="screener-presets"
          capture={() => { const { results: _r, hasRun: _h, ...cfg } = serialize() as any; return cfg; }}
          apply={restore}
        />

        {/* Basket scope */}
        <BasketScopeSelect scope={basketScope} />

        {/* Universe filter toggle */}
        <button
          onClick={() => setShowUniverseFilter(!showUniverseFilter)}
          className={`flex items-center gap-1 text-[10px] h-5 px-1.5 rounded border transition-colors ${
            isFiltered
              ? "border-primary/50 bg-primary/10 text-primary"
              : "border-border text-muted-foreground hover:text-foreground"
          }`}
          data-testid="btn-toggle-universe"
        >
          <Globe size={9} />
          {universeLabel}
          <ChevronDownIcon size={9} className={`transition-transform ${showUniverseFilter ? "rotate-180" : ""}`} />
        </button>

        {/* Run / Cancel */}
        {isScanning ? (
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs px-3"
            onClick={cancelScan}
            data-testid="btn-cancel"
          >
            <X size={12} className="mr-1" />
            Cancel
          </Button>
        ) : screenMode === "single" ? (
          <Button
            size="sm"
            className="h-7 text-xs px-3 gap-1"
            onClick={runScreen}
            disabled={conditions.length === 0}
            data-testid="btn-run-screen"
          >
            <Play size={12} />
            Run Screen
          </Button>
        ) : (
          <Button
            size="sm"
            className="h-7 text-xs px-3 gap-1"
            onClick={runPairsScreen}
            data-testid="btn-run-pairs-screen"
          >
            <Play size={12} />
            Run Pairs Screen
          </Button>
        )}
      </div>

      {/* ═══════════════ UNIVERSE FILTER BAR ═══════════════ */}
      {showUniverseFilter && (
        <div className="px-3 py-1.5 border-b border-border shrink-0 bg-muted/10">
          <ClassificationFilters
            filters={universeFilters}
            onFiltersChange={setUniverseFilters}
            search={universeSearch}
            onSearchChange={setUniverseSearch}
            manualTickers={universeManualTickers}
            onManualTickersChange={setUniverseManualTickers}
            filteredCount={filteredCount}
            totalCount={totalCount}
            testIdPrefix="screener-universe"
            extraFilters={geo.geoFilterUI}
          />
        </div>
      )}

      {/* ═══════════════ SINGLE MODE ═══════════════ */}
      {screenMode === "single" && (
        <>
          {/* ── Condition Builder ── */}
          <div className="px-3 pt-2 pb-2 border-b border-border shrink-0 bg-muted/5">
            <div className="flex flex-col gap-1.5">
              {conditions.map((cond, i) => (
                <ConditionRow
                  key={cond.id}
                  condition={cond}
                  index={i}
                  onChange={(updated) => updateCondition(cond.id, updated)}
                  onRemove={() => removeCondition(cond.id)}
                  tickers={allTickers}
                />
              ))}
            </div>

            {/* Add condition */}
            <button
              onClick={addCondition}
              className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
              data-testid="btn-add-condition"
            >
              <Plus size={12} />
              Add condition
            </button>
          </div>

          {/* ── Active condition summary ── */}
          {conditions.length > 0 && (
            <div className="px-3 py-1.5 border-b border-border/40 flex flex-wrap gap-1.5 items-center shrink-0">
              <span className="text-[10px] text-muted-foreground mr-0.5">Screening for:</span>
              {conditions.map((c) => (
                <Badge
                  key={c.id}
                  variant="secondary"
                  className="text-[10px] h-5 px-1.5 font-normal max-w-xs truncate"
                  title={conditionLabel(c)}
                >
                  {conditionLabel(c)}
                </Badge>
              ))}
            </div>
          )}

          {/* ── Scan progress ── */}
          {isScanning && scanProgress && (
            <div className="px-3 py-2 border-b border-border/40 shrink-0">
              <div className="flex items-center gap-2">
                <div className="flex-1 h-1 bg-muted rounded-full overflow-hidden">
                  <div
                    className="h-full bg-primary transition-all duration-300 rounded-full"
                    style={{ width: `${(scanProgress.done / scanProgress.total) * 100}%` }}
                  />
                </div>
                <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                  Scanning {scanProgress.done} of {scanProgress.total} tickers…
                </span>
              </div>
            </div>
          )}

          {/* ── Error ── */}
          {scanError && screenMode === "single" && (
            <div className="px-3 py-2 border-b border-destructive/30 flex items-center gap-2 text-xs text-destructive shrink-0">
              <AlertCircle size={13} />
              {scanError}
            </div>
          )}

          {/* ── Single Results ── */}
          <div className="flex-1 overflow-auto min-h-0">
            {!hasRun && !isScanning && (
              <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground">
                <div className="w-10 h-10 rounded-full bg-muted/30 flex items-center justify-center">
                  <Search size={18} className="text-muted-foreground/60" />
                </div>
                <div className="text-center">
                  <p className="text-sm font-medium text-foreground/70">Define conditions and run the screen</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    All conditions are AND-ed. Use Lookback to find tickers where a condition was true at any point in a time window.
                  </p>
                </div>
                <Button
                  size="sm"
                  className="gap-1 text-xs mt-1"
                  onClick={runScreen}
                  data-testid="btn-run-empty-state"
                >
                  <Play size={12} />
                  Run Screen
                </Button>
              </div>
            )}

            {hasRun && !isScanning && (
              <div className="flex flex-col h-full min-h-0">
                {/* Results header */}
                <div className="px-3 py-1.5 border-b border-border/40 flex items-center gap-2 shrink-0 flex-wrap">
                  <span className="text-[11px] font-semibold text-foreground" data-testid="text-match-count">
                    {results.length} of {scopedTickers.length} tickers match
                  </span>
                  {results.length > 0 && (
                    <ChevronRight size={12} className="text-muted-foreground" />
                  )}
                  {results.length === 0 && (
                    <span className="text-[11px] text-muted-foreground">— no tickers pass all conditions</span>
                  )}
                  {warnSource && (
                    <span className="text-[10px] text-muted-foreground">{warnSource}</span>
                  )}
                  {isStale && (
                    <button
                      onClick={runScreen}
                      className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30 hover:bg-amber-500/25 transition-colors"
                      title="Filters have changed since the last run. Click to re-run."
                      data-testid="banner-stale-results"
                    >
                      <AlertCircle size={10} /> Filters changed — re-run
                    </button>
                  )}
                  {results.length > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      className={`h-6 gap-1 text-[11px] ${isStale ? "" : "ml-auto"}`}
                      onClick={exportCsv}
                      data-testid="export-csv"
                    >
                      <Download className="w-3 h-3" />
                    </Button>
                  )}
                </div>

                <ColumnFilterBar cf={cf} shown={filteredResults.length} total={results.length} className="px-3 py-1 border-b border-border/40 shrink-0" />

                {results.length === 0 ? (
                  <div className="flex flex-col items-center justify-center flex-1 gap-2 text-muted-foreground">
                    <AlertCircle size={18} className="text-muted-foreground/50" />
                    <p className="text-xs">No tickers matched all conditions. Try relaxing your criteria.</p>
                  </div>
                ) : (
                  <div className="overflow-auto flex-1 min-h-0">
                    <table className="w-full text-xs border-separate border-spacing-0">
                      <thead className="sticky top-0 z-10 bg-background">
                        <tr className="border-b border-border">
                          {ColHeader({ label: "Ticker", sortKey: "ticker" })}
                          {ColHeader({ label: "Name", sortKey: "name" })}
                          {ColHeader({ label: "Sector", sortKey: "sector" })}
                          {conditions.map((cond) => {
                            const hasLookback = (cond.lookbackMode ?? "now") !== "now";
                            return [
                              <th
                                key={cond.id}
                                className="px-2 py-1.5 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground cursor-pointer select-none hover:text-foreground whitespace-nowrap"
                                onClick={() => toggleSort(cond.id)}
                                data-testid={`th-cond-${cond.id}`}
                                title={conditionLabel(cond)}
                              >
                                <span className="truncate block max-w-[120px] text-right ml-auto">
                                  {cond.leftIndicator
                                    ? `${cond.leftIndicator.type}(${cond.leftIndicator.period})`
                                    : cond.leftMetric}
                                </span>
                                <SortIcon colKey={cond.id} />
                                <ColumnFilterButton cf={cf} columnKey={cond.id} rows={results} className="ml-0.5" />
                              </th>,
                              hasLookback && (
                                <th
                                  key={`${cond.id}-date`}
                                  className="px-2 py-1.5 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground cursor-pointer select-none hover:text-foreground whitespace-nowrap"
                                  onClick={() => toggleSort(`${cond.id}-date`)}
                                  title="Most recent date when condition was true"
                                >
                                  Match Date
                                  <SortIcon colKey={`${cond.id}-date`} />
                                  <ColumnFilterButton cf={cf} columnKey={`${cond.id}-date`} rows={results} className="ml-0.5" />
                                </th>
                              ),
                            ];
                          })}
                          {rvFilter !== "all" && (
                            <>
                              <th
                                className="px-2 py-1.5 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground cursor-pointer select-none hover:text-foreground whitespace-nowrap"
                                onClick={() => toggleSort("rv_label")}
                                title="Relative Value verdict (cross-sectional vs peers)"
                                data-testid="th-rv-label"
                              >
                                Verdict <SortIcon colKey="rv_label" /><ColumnFilterButton cf={cf} columnKey="rv_label" rows={results} className="ml-0.5" />
                              </th>
                              <th
                                className="px-2 py-1.5 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground cursor-pointer select-none hover:text-foreground whitespace-nowrap"
                                onClick={() => toggleSort("rv_prem_pct")}
                                title="Premium percentile within peers at similar growth (lower = cheaper)"
                                data-testid="th-rv-prem-pct"
                              >
                                Prem %ile <SortIcon colKey="rv_prem_pct" /><ColumnFilterButton cf={cf} columnKey="rv_prem_pct" rows={results} className="ml-0.5" />
                              </th>
                              <th
                                className="px-2 py-1.5 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground cursor-pointer select-none hover:text-foreground whitespace-nowrap"
                                onClick={() => toggleSort("rv_growth_pct")}
                                title="Growth percentile within peers at similar premium (higher = stronger)"
                                data-testid="th-rv-growth-pct"
                              >
                                Growth %ile <SortIcon colKey="rv_growth_pct" /><ColumnFilterButton cf={cf} columnKey="rv_growth_pct" rows={results} className="ml-0.5" />
                              </th>
                              <th
                                className="px-2 py-1.5 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground cursor-pointer select-none hover:text-foreground whitespace-nowrap"
                                onClick={() => toggleSort("rv_prem_gap")}
                                title="Today's premium minus the median premium of peers at similar growth (negative = below fair)"
                                data-testid="th-rv-prem-gap"
                              >
                                Prem Gap <SortIcon colKey="rv_prem_gap" /><ColumnFilterButton cf={cf} columnKey="rv_prem_gap" rows={results} className="ml-0.5" />
                              </th>
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {sortedResults.map((row, i) => (
                          <tr
                            key={row.ticker}
                            className={`border-b border-border/30 hover:bg-muted/20 transition-colors ${
                              i % 2 === 0 ? "" : "bg-muted/5"
                            }`}
                            data-testid={`row-ticker-${row.ticker}`}
                          >
                            {/* Ticker */}
                            <td className="px-2 py-1.5 whitespace-nowrap">
                              <span
                                role="link"
                                className="font-mono font-semibold text-primary hover:underline cursor-pointer"
                                data-testid={`link-ticker-${row.ticker}`}
                                title="Open in Charts — research view of the screened series"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const cfg = screenerChartConfig(conditions);
                                  if (!cfg.series) { navigateToTicker(row.ticker); return; }
                                  sendConfigToCharts({
                                    ticker: row.ticker,
                                    series: cfg.series,
                                    extraSeries: cfg.extraSeries,
                                    label: `Screen · ${conditions.length} condition${conditions.length === 1 ? "" : "s"}`,
                                    source: "research:stock",
                                    indicators: cfg.indicators,
                                  });
                                }}
                              >
                                {row.ticker}
                              </span>
                            </td>

                            {/* Name */}
                            <td
                              className="px-2 py-1.5 text-muted-foreground max-w-[180px] truncate"
                              title={row.name}
                              data-testid={`text-name-${row.ticker}`}
                            >
                              {row.name}
                            </td>

                            {/* Sector */}
                            <td
                              className="px-2 py-1.5 text-muted-foreground whitespace-nowrap"
                              data-testid={`text-sector-${row.ticker}`}
                            >
                              {row.sector || row.subsector || "—"}
                            </td>

                            {/* Per-condition left values + optional match date */}
                            {conditions.map((cond, ci) => {
                              let val = row.values[cond.id];
                              // Fallback: if val is undefined (not null), try positional lookup
                              if (val === undefined) {
                                const valKeys = Object.keys(row.values);
                                if (ci < valKeys.length) val = row.values[valKeys[ci]];
                              }
                              const display = fmtValue(val, cond);
                              const hasLookback = (cond.lookbackMode ?? "now") !== "now";
                              const matchDate = row.matchDates?.[cond.id];
                              return [
                                <td
                                  key={cond.id}
                                  className="px-2 py-1.5 text-right font-mono tabular-nums text-foreground"
                                  data-testid={`val-${row.ticker}-${cond.id}`}
                                >
                                  {display}
                                </td>,
                                hasLookback && (
                                  <td
                                    key={`${cond.id}-date`}
                                    className="px-2 py-1.5 text-right font-mono tabular-nums text-muted-foreground text-[10px]"
                                  >
                                    {matchDate ?? "—"}
                                  </td>
                                ),
                              ];
                            })}

                            {/* RV verdict cells */}
                            {rvFilter !== "all" && (
                              <>
                                <td
                                  className="px-2 py-1.5 whitespace-nowrap"
                                  data-testid={`rv-label-${row.ticker}`}
                                >
                                  {row.rv ? (
                                    <span
                                      className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                        row.rv.label === "Attractive"
                                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30"
                                          : row.rv.label === "Expensive"
                                            ? "bg-rose-500/15 text-rose-700 dark:text-rose-400 border border-rose-500/30"
                                            : "bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30"
                                      }`}
                                      title={row.rv.rationale || ""}
                                    >
                                      {row.rv.label}
                                    </span>
                                  ) : (
                                    <span className="text-muted-foreground text-[10px]">—</span>
                                  )}
                                </td>
                                <td
                                  className="px-2 py-1.5 text-right font-mono tabular-nums text-foreground"
                                  data-testid={`rv-prem-pct-${row.ticker}`}
                                >
                                  {row.rv?.premPctile != null ? row.rv.premPctile.toFixed(0) : "—"}
                                </td>
                                <td
                                  className="px-2 py-1.5 text-right font-mono tabular-nums text-foreground"
                                  data-testid={`rv-growth-pct-${row.ticker}`}
                                >
                                  {row.rv?.growthPctile != null ? row.rv.growthPctile.toFixed(0) : "—"}
                                </td>
                                <td
                                  className="px-2 py-1.5 text-right font-mono tabular-nums text-foreground"
                                  data-testid={`rv-prem-gap-${row.ticker}`}
                                >
                                  {row.rv?.premGap != null
                                    ? `${row.rv.premGap > 0 ? "+" : ""}${row.rv.premGap.toFixed(1)}%`
                                    : "—"}
                                </td>
                              </>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}

      {/* ═══════════════ PAIRS MODE ═══════════════ */}
      {(screenMode === "pairs" || screenMode === "pairCombo") && (
        <>
          {screenMode === "pairCombo" && (
            <div className="px-3 pt-2 pb-2 border-b border-border shrink-0 bg-muted/5" data-testid="screener-paircombo">
              <div className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider mb-1">
                Pair legs · {pairCombo.pairs.length} pair{pairCombo.pairs.length === 1 ? "" : "s"}{pairCombo.capped ? " (capped)" : ""}
              </div>
              {pairCombo.ui}
            </div>
          )}
          {/* ── Pairs Controls ── */}
          <div className="px-3 pt-2 pb-2 border-b border-border shrink-0 bg-muted/5">
            {/* Row 1: Metrics + Z-Window */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Metric A</span>
                <MetricSelect value={pairsMetricA} onChange={setPairsMetricA} width={138} />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Metric B</span>
                <MetricSelect value={pairsMetricB} onChange={setPairsMetricB} width={138} />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Z-Window</span>
                <div className="flex rounded overflow-hidden border border-border/60 h-7">
                  {[20, 60, 120, 250].map((w) => (
                    <button
                      key={w}
                      onClick={() => setPairsZWindow(w)}
                      className={`px-2 text-[10px] font-medium transition-colors ${
                        pairsZWindow === w
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
                      }`}
                      data-testid={`btn-pairs-z-${w}`}
                    >
                      {w}d
                    </button>
                  ))}
                </div>
                <Input
                  type="number" min={5} max={2000}
                  value={pairsZWindow}
                  onChange={(e) => setPairsZWindow(Math.max(5, parseInt(e.target.value) || 60))}
                  className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                  data-testid="input-pairs-z-window"
                />
              </div>
            </div>
            {/* Row 2: Spread Z / OLS params + filters */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mt-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">β Lookback</span>
                <Input
                  type="number" min={5} max={2000}
                  value={pairsBetaLookback}
                  onChange={(e) => setPairsBetaLookback(Math.max(5, parseInt(e.target.value) || 52))}
                  className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                  data-testid="input-pairs-beta-lookback"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Spread Z Win</span>
                <Input
                  type="number" min={2} max={500}
                  value={pairsSpreadZWindow}
                  onChange={(e) => setPairsSpreadZWindow(Math.max(2, parseInt(e.target.value) || 8))}
                  className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                  data-testid="input-pairs-spread-z-window"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">OLS Win</span>
                <Input
                  type="number" min={5} max={2000}
                  value={pairsOlsResidWindow}
                  onChange={(e) => setPairsOlsResidWindow(Math.max(5, parseInt(e.target.value) || 52))}
                  className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                  data-testid="input-pairs-ols-window"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Min Corr</span>
                <Input
                  type="number" step={0.05} min={0} max={1}
                  value={pairsMinCorr}
                  onChange={(e) => setPairsMinCorr(Math.max(0, Math.min(1, parseFloat(e.target.value) || 0)))}
                  className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                  data-testid="input-pairs-min-corr"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Max HL</span>
                <Input
                  type="number" min={1} max={9999}
                  value={pairsMaxHalfLife}
                  onChange={(e) => setPairsMaxHalfLife(Math.max(1, parseInt(e.target.value) || 500))}
                  className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                  data-testid="input-pairs-max-half-life"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Filter</span>
                <div className="flex rounded overflow-hidden border border-border/60 h-7">
                  {(["all", "extreme", "mean_revert"] as const).map((f) => (
                    <button
                      key={f}
                      onClick={() => setPairsZFilter(f)}
                      className={`px-2 text-[10px] font-medium transition-colors ${
                        pairsZFilter === f
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
                      }`}
                      data-testid={`btn-pairs-filter-${f}`}
                    >
                      {f === "all" ? "All" : f === "extreme" ? "|Z| ≥ 1.5" : "Mean Revert"}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {/* Row 3: Relative multiple z band */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mt-2" data-testid="pairs-rel-controls">
              <label
                className="flex items-center gap-1.5 cursor-pointer"
                title="Z-score of log(multiple A ÷ multiple B) vs its own trailing window — e.g. P/FFO relative multiple ≤ −2σ"
              >
                <input
                  type="checkbox"
                  checked={pairsRel.enabled}
                  onChange={(e) => setPairsRel((c) => ({ ...c, enabled: e.target.checked }))}
                  data-testid="chk-pairs-rel"
                />
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Rel Multiple</span>
              </label>
              <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 ${pairsRel.enabled ? "" : "opacity-40 pointer-events-none"}`}>
                <MetricSelect value={pairsRel.metric} onChange={(v) => setPairsRel((c) => ({ ...c, metric: v }))} width={138} />
                <div className="flex rounded overflow-hidden border border-border/60 h-7" title="History window the relative multiple is z-scored against">
                  {REL_LOOKBACKS.map((lb) => (
                    <button
                      key={lb.value}
                      onClick={() => setPairsRel((c) => ({ ...c, lookback: lb.value }))}
                      className={`px-2 text-[10px] font-medium transition-colors ${
                        pairsRel.lookback === lb.value ? "bg-primary text-primary-foreground" : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
                      }`}
                      data-testid={`btn-pairs-rel-lb-${lb.value}`}
                    >
                      {lb.label}
                    </button>
                  ))}
                </div>
                <div className="flex rounded overflow-hidden border border-border/60 h-7">
                  {(["cheapFirst", "asis"] as const).map((o) => (
                    <button
                      key={o}
                      onClick={() => setPairsRel((c) => ({
                        ...c, orient: o,
                        // A signed-positive band can't match once every pair is oriented cheap-leg-first.
                        ...(o === "cheapFirst" && ((c.zMin ?? -Infinity) > 0) ? { zMin: null, zMax: -2 } : {}),
                      }))}
                      className={`px-2 text-[10px] font-medium transition-colors ${
                        pairsRel.orient === o ? "bg-primary text-primary-foreground" : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
                      }`}
                      title={o === "cheapFirst"
                        ? "Orient every pair so A is the relatively cheap leg (z ≤ 0) — each unordered pair is checked both ways"
                        : "Keep the screen's A/B order — z is signed for A÷B"}
                      data-testid={`btn-pairs-rel-orient-${o}`}
                    >
                      {o === "cheapFirst" ? "Cheap leg = A" : "As listed"}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Z Band</span>
                  <div className="flex rounded overflow-hidden border border-border/60 h-7">
                    {REL_BANDS.filter((b) => !b.asisOnly || pairsRel.orient === "asis").map((b) => {
                      const on = pairsRel.zMin === b.zMin && pairsRel.zMax === b.zMax;
                      return (
                        <button
                          key={b.label}
                          onClick={() => setPairsRel((c) => ({ ...c, zMin: b.zMin, zMax: b.zMax }))}
                          className={`px-2 text-[10px] font-medium transition-colors ${
                            on ? "bg-primary text-primary-foreground" : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
                          }`}
                          data-testid={`btn-pairs-rel-band-${b.label}`}
                        >
                          {b.label}
                        </button>
                      );
                    })}
                  </div>
                  <Input
                    type="number" step={0.1}
                    value={pairsRel.zMin ?? ""}
                    placeholder="min"
                    onChange={(e) => { const v = parseFloat(e.target.value); setPairsRel((c) => ({ ...c, zMin: Number.isFinite(v) ? v : null })); }}
                    className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                    title="Minimum z (blank = open)"
                    data-testid="input-pairs-rel-zmin"
                  />
                  <span className="text-[10px] text-muted-foreground">to</span>
                  <Input
                    type="number" step={0.1}
                    value={pairsRel.zMax ?? ""}
                    placeholder="max"
                    onChange={(e) => { const v = parseFloat(e.target.value); setPairsRel((c) => ({ ...c, zMax: Number.isFinite(v) ? v : null })); }}
                    className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                    title="Maximum z (blank = open)"
                    data-testid="input-pairs-rel-zmax"
                  />
                </div>
              </div>
            </div>
            {/* Row 4: MA slope / curvature state */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mt-2" data-testid="pairs-ma-controls">
              <label
                className="flex items-center gap-1.5 cursor-pointer"
                title="MA slope inflection engine (same as /ma-slope) run on each pair's ratio"
              >
                <input
                  type="checkbox"
                  checked={pairsMa.enabled}
                  onChange={(e) => setPairsMa((c) => ({ ...c, enabled: e.target.checked }))}
                  data-testid="chk-pairs-ma"
                />
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">MA Slope</span>
              </label>
              <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 ${pairsMa.enabled ? "" : "opacity-40 pointer-events-none"}`}>
                <div className="flex rounded overflow-hidden border border-border/60 h-7">
                  {(["screen", "rel"] as const).map((src) => (
                    <button
                      key={src}
                      onClick={() => setPairsMa((c) => ({ ...c, source: src }))}
                      className={`px-2 text-[10px] font-medium transition-colors ${
                        pairsMa.source === src ? "bg-primary text-primary-foreground" : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
                      }`}
                      title={src === "screen"
                        ? `MA on the screen ratio (${pairsMetricA}${pairsMetricA !== pairsMetricB ? ` ÷ ${pairsMetricB}` : ""} of A ÷ B)`
                        : `MA on the relative multiple ratio (${pairsRel.metric} A ÷ B)`}
                      data-testid={`btn-pairs-ma-src-${src}`}
                    >
                      {src === "screen" ? "Screen ratio" : "Rel multiple"}
                    </button>
                  ))}
                </div>
                <Select value={pairsMa.maType} onValueChange={(v) => setPairsMa((c) => ({ ...c, maType: v as MaType }))}>
                  <SelectTrigger className="h-7 w-[76px] text-[11px] bg-muted/20 border-border" data-testid="select-pairs-ma-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="text-xs">
                    {MA_TYPES.map((t) => <SelectItem key={t} value={t} className="text-xs">{t}</SelectItem>)}
                  </SelectContent>
                </Select>
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Period</span>
                  <Input
                    type="number" min={2} max={500}
                    value={pairsMa.period}
                    onChange={(e) => setPairsMa((c) => ({ ...c, period: Math.max(2, Math.min(500, parseInt(e.target.value) || 20)) }))}
                    className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                    data-testid="input-pairs-ma-period"
                  />
                </div>
                <div className="flex items-center gap-1.5" title="Bars the slope difference spans (L). Larger = smoother slope and a steadier curvature state (short L flips curvature every few bars on daily ratios)">
                  <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Slope L</span>
                  <Input
                    type="number" min={1} max={50}
                    value={pairsMa.slopeLookback}
                    onChange={(e) => setPairsMa((c) => ({ ...c, slopeLookback: Math.max(1, Math.min(50, parseInt(e.target.value) || 10)) }))}
                    className="h-7 w-12 text-[11px] bg-muted/20 border-border text-center px-1"
                    data-testid="input-pairs-ma-slope-lb"
                  />
                </div>
                <Select value={pairsMa.state} onValueChange={(v) => setPairsMa((c) => ({ ...c, state: v as PairsMaState }))}>
                  <SelectTrigger className="h-7 w-[190px] text-[11px] bg-muted/20 border-border" data-testid="select-pairs-ma-state">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="text-xs">
                    {MA_STATE_OPTS.map((o) => (
                      <SelectItem key={o.key} value={o.key} className="text-xs" title={o.tip}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {pairsMa.state.includes("Turn") && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">N</span>
                    <Input
                      type="number" min={0} max={250}
                      value={pairsMa.within}
                      onChange={(e) => setPairsMa((c) => ({ ...c, within: Math.max(0, parseInt(e.target.value) || 0) }))}
                      className="h-7 w-12 text-[11px] bg-muted/20 border-border text-center px-1"
                      data-testid="input-pairs-ma-within"
                    />
                  </div>
                )}
              </div>
            </div>
            {pairsExtrasStale && (
              <div className="mt-2 text-[10px] text-amber-400" data-testid="pairs-extras-stale">
                Rel Multiple / MA Slope settings changed since the last run — re-run the pairs screen to recompute. (Z band, MA state and N re-filter live.)
              </div>
            )}
          </div>

          {/* ── Pairs progress ── */}
          {isScanning && pairsScanProgress && (
            <div className="px-3 py-2 border-b border-border/40 shrink-0">
              <div className="flex items-center gap-2">
                <div className="animate-spin h-3 w-3 border-2 border-primary border-t-transparent rounded-full" />
                <span className="text-[10px] text-muted-foreground">{pairsScanProgress}</span>
              </div>
            </div>
          )}

          {/* ── Error ── */}
          {scanError && screenMode === "pairs" && (
            <div className="px-3 py-2 border-b border-destructive/30 flex items-center gap-2 text-xs text-destructive shrink-0">
              <AlertCircle size={13} />
              {scanError}
            </div>
          )}

          {/* ── Pairs Results ── */}
          <div className="flex-1 overflow-auto min-h-0">
            {!pairsHasRun && !isScanning && (
              <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground">
                <div className="w-10 h-10 rounded-full bg-muted/30 flex items-center justify-center">
                  <ArrowRightLeft size={18} className="text-muted-foreground/60" />
                </div>
                <div className="text-center">
                  <p className="text-sm font-medium text-foreground/70">Pairs screening</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Ratio, Log Ratio, Raw Z, Spread Z, OLS Resid Z, Correlation, Beta, R², Beta-Adj Spread, Half-Life
                  </p>
                </div>
                <Button
                  size="sm"
                  className="gap-1 text-xs mt-1"
                  onClick={runPairsScreen}
                  data-testid="btn-run-pairs-empty-state"
                >
                  <Play size={12} />
                  Run Pairs Screen
                </Button>
              </div>
            )}

            {pairsHasRun && !isScanning && (
              <div className="flex flex-col h-full min-h-0">
                {/* Pairs results header */}
                <div className="px-3 py-1.5 border-b border-border/40 flex items-center gap-2 shrink-0">
                  <span className="text-[11px] font-semibold text-foreground" data-testid="text-pairs-count">
                    {sortedPairsResults.length} pairs
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    ({pairsMetricA}{pairsMetricA !== pairsMetricB ? ` / ${pairsMetricB}` : ""}, z{pairsZWindow}d, β{pairsBetaLookback}d)
                  </span>
                  {(pairsRelFilterOn || pairsMaFilterOn) && (
                    <span className="text-[10px] text-primary" data-testid="text-pairs-extras-filter">
                      {pairsRelFilterOn && `rel ${pairsRunExtras!.relMult!.metric} z ${
                        pairsRel.zMin != null && pairsRel.zMax != null ? `${pairsRel.zMin} to ${pairsRel.zMax}`
                          : pairsRel.zMax != null ? `≤ ${pairsRel.zMax}` : `≥ ${pairsRel.zMin}`
                      }`}
                      {pairsRelFilterOn && pairsMaFilterOn && " · "}
                      {pairsMaFilterOn && `${pairsRunExtras!.maState!.maType}${pairsRunExtras!.maState!.period}: ${
                        MA_STATE_OPTS.find((o) => o.key === pairsMa.state)?.label.replace("N bars", `${pairsMa.within} bars`)
                      }`}
                      {` (of ${pairsResults.length})`}
                    </span>
                  )}
                  <div className="flex-1" />
                  {sortedPairsResults.length > 0 && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 text-[10px] px-2 gap-1"
                      onClick={exportPairsCSV}
                      data-testid="btn-export-pairs-csv"
                    >
                      <Download size={10} />
                      CSV
                    </Button>
                  )}
                </div>

                <ColumnFilterBar cf={cfPairs} shown={pairsFilteredRows.length} total={pairsBaseRows.length} className="px-3 py-1 border-b border-border/40 shrink-0" />

                {pairsBaseRows.length === 0 ? (
                  <div className="flex flex-col items-center justify-center flex-1 gap-2 text-muted-foreground">
                    <AlertCircle size={18} className="text-muted-foreground/50" />
                    <p className="text-xs">No pairs matched the current filters. Try relaxing correlation or half-life thresholds.</p>
                  </div>
                ) : (
                  <div className="overflow-auto flex-1 min-h-0">
                    <table className="w-full text-xs border-separate border-spacing-0">
                      <thead className="sticky top-0 z-10 bg-background">
                        <tr className="border-b border-border">
                          {([
                            { key: "pair", label: "Pair", align: "left" },
                            { key: "ratio", label: "Ratio" },
                            { key: "logRatio", label: "Log Ratio" },
                            { key: "rawZ", label: "Raw Z" },
                            { key: "absRawZ", label: "|Raw Z|" },
                            { key: "spreadZ", label: "Spread Z" },
                            { key: "olsResidZ", label: "OLS Z" },
                            { key: "correlation", label: "Corr" },
                            { key: "rollingBeta", label: "Beta" },
                            { key: "rollingR2", label: "R²" },
                            { key: "betaAdjSpread", label: "β-Adj Sprd" },
                            { key: "halfLife", label: "Half-Life" },
                            { key: "dataPoints", label: "Pts" },
                            ...(pairsRelShown ? [
                              { key: "relZ", label: "Rel Z", title: `Relative ${pairsRunExtras!.relMult!.metric} (A ÷ B) z vs its ${pairsRunExtras!.relMult!.lookback ? `${Math.round(pairsRunExtras!.relMult!.lookback / 252)}Y` : "full-history"} window` },
                              { key: "relPctile", label: "Rel %ile", title: "Percentile of the relative multiple within the same window" },
                            ] : []),
                            ...(pairsMaShown ? [
                              { key: "maSlope", label: `${pairsRunExtras!.maState!.maType}${pairsRunExtras!.maState!.period} Slope`, title: "MA slope now, bps/bar (on the " + (pairsRunExtras!.maState!.source === "rel" ? "relative multiple" : "screen") + " ratio A ÷ B)" },
                              { key: "maCurv", label: "Curv", title: "Raw change in slope over the last bar (bps/bar²). The ▲/▼ curvature state uses /ma-slope's hysteresis, so a small opposite reading inside the dead zone doesn't flip it" },
                              { key: "maCurvBarsAgo", label: "MA State", title: "Slope / curvature regime (last inflection) and bars since it — sorts by bars since the last curvature inflection" },
                            ] : []),
                          ] as { key: string; label: string; align?: string; title?: string }[]).map((col) => (
                            <th
                              key={col.key}
                              className={`px-1.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground cursor-pointer select-none hover:text-foreground whitespace-nowrap ${
                                col.align === "left" ? "text-left" : "text-right"
                              }`}
                              onClick={() => togglePairsSort(col.key)}
                              title={col.title}
                              data-testid={`th-${col.key}`}
                            >
                              {col.label} <PairsSortIcon colKey={col.key} />
                              <ColumnFilterButton cf={cfPairs} columnKey={col.key} rows={pairsBaseRows} className="ml-0.5" />
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sortedPairsResults.map((row: any, i: number) => {
                          const zColor = (v: number | null) => {
                            if (v === null) return "text-muted-foreground";
                            const abs = Math.abs(v);
                            return abs >= 2 ? "text-red-400" : abs >= 1.5 ? "text-amber-400" : "text-foreground";
                          };
                          const fmt = (v: any, d: number = 2) => v !== null && v !== undefined ? Number(v).toFixed(d) : "—";
                          return (
                            <tr
                              key={`${row.tickerA}-${row.tickerB}`}
                              className={`border-b border-border/30 hover:bg-muted/20 transition-colors cursor-pointer ${
                                i % 2 === 0 ? "" : "bg-muted/5"
                              }`}
                              data-testid={`row-pair-${row.tickerA}-${row.tickerB}`}
                              title="Open in Pairs"
                              onClick={() => navigateToPairs(String(row.tickerA).toUpperCase(), String(row.tickerB).toUpperCase(), pairsMetricA === pairsMetricB ? pairsMetricA : undefined)}
                            >
                              <td className="px-1.5 py-1.5 whitespace-nowrap">
                                <span className="font-mono font-semibold text-primary">{row.tickerA}</span>
                                <span className="text-muted-foreground mx-0.5">/</span>
                                <span className="font-mono font-semibold text-primary">{row.tickerB}</span>
                              </td>
                              <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">{fmt(row.ratio, 3)}</td>
                              <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">{fmt(row.logRatio, 4)}</td>
                              <td className={`px-1.5 py-1.5 text-right font-mono tabular-nums ${zColor(row.rawZ)}`}>{fmt(row.rawZ)}</td>
                              <td className={`px-1.5 py-1.5 text-right font-mono tabular-nums ${zColor(row.rawZ)}`}>{row.rawZ !== null ? Math.abs(row.rawZ).toFixed(2) : "—"}</td>
                              <td className={`px-1.5 py-1.5 text-right font-mono tabular-nums ${zColor(row.spreadZ)}`}>{fmt(row.spreadZ)}</td>
                              <td className={`px-1.5 py-1.5 text-right font-mono tabular-nums ${zColor(row.olsResidZ)}`}>{fmt(row.olsResidZ)}</td>
                              <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">{fmt(row.correlation, 3)}</td>
                              <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">{fmt(row.rollingBeta, 3)}</td>
                              <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">{fmt(row.rollingR2, 3)}</td>
                              <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">{fmt(row.betaAdjSpread, 4)}</td>
                              <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">{row.halfLife !== null ? row.halfLife.toFixed(1) : "N/A"}</td>
                              <td className="px-1.5 py-1.5 text-right text-muted-foreground font-mono tabular-nums">{row.dataPoints ?? "—"}</td>
                              {pairsRelShown && (
                                <>
                                  <td
                                    className={`px-1.5 py-1.5 text-right font-mono tabular-nums ${
                                      row.relZ == null ? "text-muted-foreground" : row.relZ <= -2 ? "text-green-400 font-semibold" : row.relZ <= -1 ? "text-green-400" : row.relZ >= 2 ? "text-red-400 font-semibold" : row.relZ >= 1 ? "text-red-400" : "text-foreground"
                                    }`}
                                    title={row.relRatio != null ? `${pairsRunExtras!.relMult!.metric} ratio ${Number(row.relRatio).toFixed(3)} · ${row.relN} obs` : "Relative multiple unavailable (missing or non-positive multiples)"}
                                    data-testid="cell-pairs-relz"
                                  >
                                    {fmt(row.relZ)}
                                  </td>
                                  <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">{row.relPctile != null ? Number(row.relPctile).toFixed(0) : "—"}</td>
                                </>
                              )}
                              {pairsMaShown && (
                                <>
                                  <td className={`px-1.5 py-1.5 text-right font-mono tabular-nums ${row.maSlope == null ? "text-muted-foreground" : row.maSlope > 0 ? "text-green-400" : "text-red-400"}`}>{fmt(row.maSlope, 1)}</td>
                                  <td className={`px-1.5 py-1.5 text-right font-mono tabular-nums ${row.maCurv == null ? "text-muted-foreground" : row.maCurv > 0 ? "text-green-400" : "text-red-400"}`}>{fmt(row.maCurv, 2)}</td>
                                  <td className="px-1.5 py-1.5 text-right font-mono tabular-nums whitespace-nowrap" data-testid="cell-pairs-mastate">
                                    {row.maSlopeDir == null && row.maCurvDir == null ? (
                                      <span className="text-muted-foreground">—</span>
                                    ) : (
                                      <>
                                        <span className={row.maSlopeDir === "up" ? "text-green-400" : "text-red-400"} title="Slope regime · bars since the last slope inflection">
                                          slope {row.maSlopeDir === "up" ? "▲" : "▼"}{row.maSlopeBarsAgo != null ? ` ${row.maSlopeBarsAgo}b` : ""}
                                        </span>
                                        <span className="text-muted-foreground mx-1">·</span>
                                        <span className={row.maCurvDir === "up" ? "text-green-400" : "text-red-400"} title="Curvature regime · bars since the last curvature inflection">
                                          curv {row.maCurvDir === "up" ? "▲" : "▼"}{row.maCurvBarsAgo != null ? ` ${row.maCurvBarsAgo}b` : ""}
                                        </span>
                                      </>
                                    )}
                                  </td>
                                </>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
