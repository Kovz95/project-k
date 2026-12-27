// Stock Screener — metric options, condition model and evaluateCondition,
// moved verbatim out of pages/Screener.tsx so the page and its nightly alert
// (server/alerts/adapters.ts) run the same code.
import { getMetricSeries, formatMetricDisplay, getTradingDates } from "@/lib/dataService";
import { isFreshTime } from "@/lib/freshness";
import { computeSMA, computeEMA, computeHMA, computeRSI, computeROC, computeMACD, computeBollingerBands, computeATR, computeStochastic, computeOBV, computeMaByType } from "@/lib/engine/charts";
import type { DataPoint } from "@/lib/indicators";
import {
  alignSeries,
  computeDerived,
  DERIVED_DEFS,
  type DerivedType,
  type TV,
} from "@/lib/pairMath";
import { MA_TYPES, type MaType } from "@/lib/maEngine";
import type { HandoffIndicator, HandoffSeries } from "@/lib/chartIndicatorHandoff";
import { resampleSeries, isPeriodComplete, barKey, barsFor } from "@shared/barMode";
import { holidayCalendarFor, type HolidayFn } from "@shared/usMarketCalendar";
import {
  ALERT_TIMEFRAME_LABELS, CONDITION_FREQS, CONDITION_UNITS_VERSION, DEFAULT_METRIC, INDICATOR_DEFAULTS, INDICATOR_TYPES, LOOKBACK_OPTIONS, LOOKBACK_PRESETS, OPERATORS, OPERATOR_LABELS, SCREENER_TEMPLATES, SOURCE_TYPES, condFreqOf, conditionLabel, conditionNeedsWorkbook, conditionsProblem, hasMatchDate, isAlertCondition, isPriceField, newAlertTests, newCondition,
  type AlertTests, type ConditionFreq, type IndicatorConfig, type IndicatorType, type LookbackMode, type Operator, type RightType, type ScreenerCondition, type ScreenerTemplate, type SourceType,
} from "@/lib/stockScreenerDefaults";
// The condition model, its checks, labels and templates are lib/stockScreenerDefaults (pure: the connector reads
// them too); they are re-exported here, where they used to be.
export * from "@/lib/stockScreenerDefaults";


/** A daily series on completed weekly / monthly bars: the last value of each Mon–Sun week /
 *  calendar month, stamped on its last date; the still-forming period is dropped until it closes
 *  (so a weekly "close > 40-week MA" can't pass on Tuesday and fail by Friday). */
export function seriesOnBars(series: DataPoint[], freq: ConditionFreq, cal?: HolidayFn): DataPoint[] {
  if (freq === "daily" || series.length === 0) return series;
  const r = resampleSeries(series.map((d) => String(d.time).slice(0, 10)), series.map((d) => d.value), freq);
  const out: DataPoint[] = [];
  for (let i = 0; i < r.dates.length; i++) { const v = r.values[i]; if (v != null && Number.isFinite(v)) out.push({ time: r.dates[i], value: v }); }
  if (out.length && !isPeriodComplete(String(out[out.length - 1].time), freq, cal)) out.pop();
  return out;
}


// Every maEngine MA type, in the picker's "Moving Averages" group.
export const ENGINE_MA_TYPES = MA_TYPES as IndicatorType[];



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
export const isUnitsV2RescaledMetric = (m?: string) =>
  !!m && (/^FCF\/P\b/.test(m) || m.startsWith("Guidance vs consensus - "));

// Indicators whose output is a price LEVEL in the source metric's own units —
// formatted with the metric's formatter (decimals + "%" for percent metrics).
export const LEVEL_INDICATORS = new Set<IndicatorType>([...ENGINE_MA_TYPES, "BB Upper", "BB Basis", "BB Lower"]);
// Indicators linear in the source's scale (levels plus differences: MACD, ATR).
// Rescaling the source rescales their output; RSI / ROC / Stoch don't change.
export const SCALE_LINEAR_INDICATORS = new Set<IndicatorType>([...LEVEL_INDICATORS, "MACD Line", "MACD Signal", "MACD Hist", "ATR"]);

/** True when the condition's LEFT value moved ×100 with units v2 (a plain
 *  single-metric source in the rescaled family, raw or via a scale-linear
 *  indicator). */
export function leftRescaledInV2(c: any): boolean {
  if ((c?.sourceType ?? "metric") !== "metric" || !isUnitsV2RescaledMetric(c?.leftMetric)) return false;
  return !c.leftIndicator || SCALE_LINEAR_INDICATORS.has(c.leftIndicator.type);
}

/** Migrate saved conditions to the current units once (idempotent via the
 *  per-condition unitsV stamp). Returns the stamped conditions plus the ids
 *  whose left values were rescaled (to fix saved result values with them). */
export function migrateConditionUnits(conds: any[]): { conditions: any[]; rescaledIds: Set<string> } {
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

export interface RvVerdict {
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

export interface ScreenerResult {
  ticker: string;
  name: string;
  sector: string;
  subsector: string;
  values: Record<string, number | null>; // keyed by condition id → left value (latest or value at match date)
  matchDates: Record<string, string | null>; // keyed by condition id → date when condition was true (lookback mode)
  /** Keyed by condition id: what an alert condition's indicators read that day, as text. */
  alertValues?: Record<string, string>;
  /** Not in the workbook: Yahoo price and volume only, so no verdict. */
  priceOnly?: boolean;
  rv?: RvVerdict; // relative-value verdict (attached when rvFilter !== "all")
}



// ─────────────────────────────────────────────
// Indicator computation helper (all ChartPane indicators)
// ─────────────────────────────────────────────
export function applyIndicator(series: DataPoint[], ind?: IndicatorConfig): DataPoint[] {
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
export function screenerIndicatorHandoff(ind?: IndicatorConfig, freq: ConditionFreq = "daily"): HandoffIndicator[] {
  const out = screenerIndicatorHandoffDaily(ind);
  // A weekly / monthly condition's indicator computes on those bars on Charts too.
  return freq === "daily" ? out : out.map((d) => ({ ...d, freq }));
}
function screenerIndicatorHandoffDaily(ind?: IndicatorConfig): HandoffIndicator[] {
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

export function screenerChartConfig(conds: ScreenerCondition[]): { series?: HandoffSeries; extraSeries: HandoffSeries[]; indicators: HandoffIndicator[] } {
  const metricConds = conds.filter((c) => (c.sourceType ?? "metric") === "metric" && c.leftMetric);
  const asSeries = (m: string): HandoffSeries => (m === "close" ? { kind: "price" } : { kind: "metric", metric: m });
  const main = metricConds[0];
  if (!main) return { extraSeries: [], indicators: [] };
  const extras = [...new Set(metricConds.slice(1).map((c) => c.leftMetric))].filter((m) => m !== main.leftMetric && m !== "close");
  return {
    series: asSeries(main.leftMetric),
    extraSeries: extras.map((metric) => ({ kind: "metric" as const, metric })),
    indicators: screenerIndicatorHandoff(main.leftIndicator, condFreqOf(main)),
  };
}

// ─────────────────────────────────────────────
// Resolve the "source" series for a condition+ticker
// Returns a DataPoint[] for the left side before indicator application
// ─────────────────────────────────────────────
export async function resolveSourceSeries(
  symbol: string,
  cond: ScreenerCondition,
): Promise<DataPoint[]> {
  const srcType = cond.sourceType ?? "metric";

  if (srcType === "metric") {
    return (await getMetricSeries(symbol, cond.leftMetric, { slim: true })) as DataPoint[];
  }

  // For correlation / derived, we need both tickers' data
  const ticker2 = cond.sourceTicker2;
  const metric2 = cond.sourceMetric2 ?? "close";
  if (!ticker2) return [];

  const [seriesA, seriesB] = await Promise.all([
    getMetricSeries(symbol, cond.leftMetric, { slim: true }),
    getMetricSeries(ticker2, metric2, { slim: true }),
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
export function percentileRank(value: number, arr: number[]): number {
  if (arr.length === 0) return 50;
  const below = arr.filter((v) => v < value).length;
  return (below / arr.length) * 100;
}

// ─────────────────────────────────────────────
// Point-in-time comparison helper
// ─────────────────────────────────────────────
export function compareOp(left: number, op: Operator, right: number, prevLeft?: number | null, prevRight?: number | null): boolean {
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
// As-of replay: a series / the date axis cut after `asOf` (YYYY-MM-DD), so a
// condition is evaluated exactly as it would have been on that day ("now" =
// that day's last print; lookback windows end there; freshness is judged
// against that day). Empty as-of = untouched.
// ─────────────────────────────────────────────
export function cutSeriesAsOf<T extends { time: string | number }>(series: T[], asOf?: string): T[] {
  if (!asOf || series.length === 0) return series;
  let n = series.length;
  while (n > 0 && String(series[n - 1].time).slice(0, 10) > asOf) n--;
  return n === series.length ? series : series.slice(0, n);
}
export function cutDatesAsOf(dates: string[], asOf?: string): string[] {
  if (!asOf || dates.length === 0) return dates;
  let n = dates.length;
  while (n > 0 && dates[n - 1] > asOf) n--;
  return n === dates.length ? dates : dates.slice(0, n);
}

// ─────────────────────────────────────────────
// Compute the lookback window (start index) for a series
// Returns { startIdx, endIdx } for the portion of the series to scan
// ─────────────────────────────────────────────
export function getLookbackRange(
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
export async function evaluateCondition(
  symbol: string,
  condIn: ScreenerCondition,
  asOf?: string,
): Promise<{ leftVal: number | null; pass: boolean; matchDate: string | null }> {
  const freq = condFreqOf(condIn);
  // Day lookbacks (percentile window, "any in 3M") in this condition's bars.
  const cond: ScreenerCondition = freq === "daily" ? condIn : {
    ...condIn,
    ...(condIn.lookbackDays != null ? { lookbackDays: barsFor(condIn.lookbackDays, freq) } : {}),
    ...(condIn.lookbackPresetDays != null ? { lookbackPresetDays: condIn.lookbackPresetDays >= 99999 ? condIn.lookbackPresetDays : barsFor(condIn.lookbackPresetDays, freq) } : {}),
  };
  // Resolve source series (single metric, correlation, or derived pair);
  // as-of replay cuts it after that day; weekly / monthly conditions resample to completed bars.
  const leftRaw = seriesOnBars(cutSeriesAsOf(await resolveSourceSeries(symbol, cond), asOf), freq, holidayCalendarFor(symbol));
  if (leftRaw.length === 0) return { leftVal: null, pass: false, matchDate: null };

  // Apply indicator on top of the source series
  const leftSeries = applyIndicator(leftRaw as DataPoint[], cond.leftIndicator);
  if (leftSeries.length === 0) return { leftVal: null, pass: false, matchDate: null };

  // Freshness: a series whose last print trails the global date axis by more
  // than the metric's stale window has NO current value — "—" and no match,
  // not a years-old number (lib/freshness, same rule as the server). Pair /
  // correlation sources must be current on both legs.
  const dates = cutDatesAsOf(await getTradingDates().catch(() => [] as string[]), asOf);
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
    const rightRaw = seriesOnBars(cutSeriesAsOf((await getMetricSeries(symbol, rightMetric, { slim: true })) as DataPoint[], asOf), freq, holidayCalendarFor(symbol));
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

  // Build a date→index map for right series alignment (weekly / monthly: by period, since each
  // side is stamped on its own last date in the period)
  const alignKey = (t: string) => (freq === "daily" ? t : String(barKey(t.slice(0, 10), freq)));
  let rightMap: Map<string, number> | null = null;
  if (rightSeries) {
    rightMap = new Map();
    rightSeries.forEach((p, i) => {
      const d = typeof p.time === "string" ? p.time : String(p.time);
      rightMap!.set(alignKey(d), i);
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
      const rIdx = rightMap.get(alignKey(leftDate));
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

// ─────────────────────────────────────────────
// Format value for display
// ─────────────────────────────────────────────
// Left values come from getMetricSeries (already in display units). A plain
// metric source — raw or through a LEVEL indicator (MA / Bollinger band, still
// in the metric's units) — uses the shared metric formatter; oscillators,
// differences and correlation / derived values aren't in the metric's units,
// so they get a generic number (never the metric's "%" suffix).
export function fmtValue(val: number | null | undefined, cond: ScreenerCondition): string {
  if (val === null || val === undefined || isNaN(val)) return "—";
  if ((cond.sourceType ?? "metric") === "metric" && (!cond.leftIndicator || LEVEL_INDICATORS.has(cond.leftIndicator.type))) {
    return formatMetricDisplay(val, cond.leftMetric) || "—";
  }
  return val.toFixed(Math.abs(val) < 10 ? 2 : 1);
}

// ─────────────────────────────────────────────
// Sub-component: IndicatorPicker
// ─────────────────────────────────────────────
export const INDICATOR_GROUPS: { label: string; types: (typeof INDICATOR_TYPES[number])[] }[] = [
  { label: "Moving Averages", types: [...ENGINE_MA_TYPES] },
  { label: "Oscillators", types: ["RSI", "ROC", "Stoch %K", "Stoch %D"] },
  { label: "MACD", types: ["MACD Line", "MACD Signal", "MACD Hist"] },
  { label: "Bollinger", types: ["BB Upper", "BB Basis", "BB Lower"] },
  { label: "Other", types: ["ATR", "OBV"] },
];

/** One name through the screen: every condition must pass (AND), with each
 *  condition's left value and match date keyed by condition id. Alert conditions
 *  aren't for this function: ask the alert engine (lib/screenerAlertScan.ts). */
export async function screenTicker(symbol: string, conditions: ScreenerCondition[], asOf?: string): Promise<{ allPass: boolean; values: Record<string, number | null>; matchDates: Record<string, string | null> }> {
  const evalResults = await Promise.all(conditions.map((cond) => evaluateCondition(symbol, cond, asOf)));
  const allPass = evalResults.every((r) => r.pass);
  const values: Record<string, number | null> = {};
  const matchDates: Record<string, string | null> = {};
  conditions.forEach((cond, i) => {
    values[cond.id] = evalResults[i].leftVal;
    matchDates[cond.id] = evalResults[i].matchDate;
  });
  return { allPass, values, matchDates };
}
