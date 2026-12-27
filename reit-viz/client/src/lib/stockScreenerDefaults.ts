// The Stock Screener's condition model (pages/Screener.tsx): a condition's shape, its checks, its label, the page's
// templates, and what its "Alert me" saves. Pure (types, and the derived series' names): the page, its engine
// (lib/stockScreenerEngine, which re-exports all of this) and the connector's research_screen read it. The blocks
// below moved here from lib/stockScreenerEngine as they stood.
import type { BarMode } from "@shared/barMode";
import { DERIVED_DEFS } from "@/lib/derivedDefaults";
import type { DerivedType } from "@/lib/derivedDefaults";

/** A condition's bar size: daily (default) or COMPLETED weekly / monthly bars. */
export type ConditionFreq = BarMode;
export const CONDITION_FREQS: { value: ConditionFreq; label: string }[] = [
  { value: "daily", label: "D" }, { value: "weekly", label: "W" }, { value: "monthly", label: "M" },
];
export const condFreqOf = (c: { freq?: string }): ConditionFreq => (c.freq === "weekly" || c.freq === "monthly" ? c.freq : "daily");

// Picker metric lists live in lib/metricUniverse (shared by every page).
export const DEFAULT_METRIC = "P/FFO FY2";

export const INDICATOR_TYPES = [
  "None", "SMA", "EMA", "HMA", "WMA", "DEMA", "TEMA", "KAMA", "FRAMA", "T3", "ALMA", "LSMA", "SLSMA", "RSI", "ROC",
  "MACD Line", "MACD Signal", "MACD Hist",
  "BB Upper", "BB Basis", "BB Lower",
  "ATR", "Stoch %K", "Stoch %D", "OBV",
] as const;
export type IndicatorType =
  | "SMA" | "EMA" | "HMA" | "WMA" | "DEMA" | "TEMA" | "KAMA" | "FRAMA" | "T3" | "ALMA" | "LSMA" | "SLSMA" | "RSI" | "ROC"
  | "MACD Line" | "MACD Signal" | "MACD Hist"
  | "BB Upper" | "BB Basis" | "BB Lower"
  | "ATR" | "Stoch %K" | "Stoch %D" | "OBV";

// Default periods per indicator type
export const INDICATOR_DEFAULTS: Partial<Record<IndicatorType, number>> = {
  SMA: 20, EMA: 20, HMA: 20, WMA: 20, DEMA: 20, TEMA: 20, KAMA: 20, FRAMA: 20, T3: 20, ALMA: 20, LSMA: 20, SLSMA: 20, RSI: 14, ROC: 12,
  "MACD Line": 26, "MACD Signal": 26, "MACD Hist": 26,
  "BB Upper": 20, "BB Basis": 20, "BB Lower": 20,
  ATR: 14, "Stoch %K": 14, "Stoch %D": 14, OBV: 1,
};

// Source type for the left side of a condition
export type SourceType = "metric" | "correlation" | "derived" | "alert";

export const SOURCE_TYPES: { value: SourceType; label: string }[] = [
  { value: "metric", label: "Single Metric" },
  { value: "correlation", label: "Correlation" },
  { value: "derived", label: "Pairs / Derived" },
  { value: "alert", label: "Alert condition" },
];

/** Tests the alert engine answers, on its own prices (lib/screenerAlertScan.ts):
 *  built with Add Alert's builder, so anything an alert can say works here. */
export interface AlertTests {
  timeframe: "1h" | "1d" | "1wk" | "1mo";
  logic: "AND" | "OR";
  /** 0 = its latest bar; n = any of its last n bars. */
  lookbackBars: number;
  tests: { expression: string; label: string }[];
}
export const ALERT_TIMEFRAME_LABELS: Record<AlertTests["timeframe"], string> = { "1h": "hourly", "1d": "daily", "1wk": "weekly", "1mo": "monthly" };
export const newAlertTests = (): AlertTests => ({ timeframe: "1d", logic: "AND", lookbackBars: 0, tests: [] });
export const isAlertCondition = (c: ScreenerCondition): boolean => c.sourceType === "alert";
/** Its results carry the date it was true on, beside the value. */
export const hasMatchDate = (c: ScreenerCondition): boolean => isAlertCondition(c) || (c.lookbackMode ?? "now") !== "now";
/** Why the screen can't run as it stands, or null. */
export function conditionsProblem(conds: ScreenerCondition[], asOf?: string): string | null {
  if (!conds.some(isAlertCondition)) return null;
  if (conds.some((c) => isAlertCondition(c) && !c.alert?.tests.length)) return "The alert condition has no test in it yet: press “Add test”, or remove the row.";
  if (asOf) return "Alert conditions are only tested on the latest bars. Clear the as-of date, or remove them.";
  return null;
}

export const OPERATORS = [">", "<", ">=", "<=", "crosses_above", "crosses_below"] as const;
export type Operator = typeof OPERATORS[number];

export const OPERATOR_LABELS: Record<Operator, string> = {
  ">": ">",
  "<": "<",
  ">=": "≥",
  "<=": "≤",
  crosses_above: "crosses ↑",
  crosses_below: "crosses ↓",
};

export const LOOKBACK_OPTIONS = [
  { label: "1M", value: 21 },
  { label: "3M", value: 63 },
  { label: "6M", value: 126 },
  { label: "1Y", value: 252 },
  { label: "2Y", value: 504 },
  { label: "5Y", value: 1260 },
];

// Lookback presets for the historical screener
export const LOOKBACK_PRESETS = [
  { label: "1M", days: 21 },
  { label: "3M", days: 63 },
  { label: "6M", days: 126 },
  { label: "1Y", days: 252 },
  { label: "2Y", days: 504 },
  { label: "5Y", days: 1260 },
  { label: "Max", days: 99999 },
];

export type RightType = "value" | "metric" | "percentile";

export interface IndicatorConfig {
  type: IndicatorType;
  period: number;
}

export type LookbackMode = "now" | "preset" | "custom";

export interface ScreenerCondition {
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
  /** sourceType "alert": everything below is unused. */
  alert?: AlertTests;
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
  /** Bars this condition runs on (absent = daily): weekly / monthly use completed periods, the
   *  indicator period counts those bars (SMA 40 = a 40-week MA) and day lookbacks convert. */
  freq?: ConditionFreq;
}

export const CONDITION_UNITS_VERSION = 2;

const PRICE_FIELDS = new Set(["close", "open", "high", "low", "volume", "volume (shares)", "adj close", "adjclose"]);
export const isPriceField = (metric: string | undefined): boolean => !metric || PRICE_FIELDS.has(metric.toLowerCase());

/** True when a condition reads something a price-only name doesn't have. */
export function conditionNeedsWorkbook(c: ScreenerCondition): boolean {
  if (isAlertCondition(c)) return false;
  if (!isPriceField(c.leftMetric)) return true;
  if (c.sourceMetric2 && !isPriceField(c.sourceMetric2)) return true;
  return c.rightType === "metric" && !isPriceField(c.rightMetric);
}

export function newCondition(): ScreenerCondition {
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
export interface ScreenerTemplate {
  name: string;
  description: string;
  conditions: Omit<ScreenerCondition, "id">[];
}

export const SCREENER_TEMPLATES: ScreenerTemplate[] = [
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

export function conditionLabel(cond: ScreenerCondition): string {
  if (isAlertCondition(cond)) {
    const a = cond.alert ?? newAlertTests();
    const tests = a.tests.map((t) => t.label).join(a.logic === "OR" ? " or " : " and ") || "no test yet";
    return `Alert, ${ALERT_TIMEFRAME_LABELS[a.timeframe]}: ${tests}${a.lookbackBars ? ` (in its last ${a.lookbackBars} bars)` : ""}`;
  }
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

  const fq = condFreqOf(cond);
  return `${fq === "daily" ? "" : fq === "weekly" ? "[W] " : "[M] "}${leftStr} ${opStr} ${rightStr}${lbStr}`;
}

// ─── A condition built outside the page ───────────────────────────────────────────────────────────────────────

/** The indicators a condition can read a metric through: the picker's list without its "None". */
export const STOCK_SCREEN_INDICATORS = INDICATOR_TYPES.filter((t) => t !== "None") as IndicatorType[];
/** An indicator as the picker makes one: the type, with its own opening period unless one is given (1 at least). */
export const stockScreenIndicator = (type: IndicatorType, period?: number): IndicatorConfig => ({ type, period: Math.max(1, period ?? INDICATOR_DEFAULTS[type] ?? 20) });

/** A plain-metric condition as the page's editor builds one: a new condition, then the row's own edits patched on
 *  (its `patch`): the metric, the indicator, the operator, the right side picked and filled, "any in" a preset of
 *  days, and the bars. What an edit doesn't touch stays as a new condition has it. */
export function stockScreenCondition(id: string, a: {
  metric: string; indicator?: IndicatorConfig; operator: Operator; value?: number; versusMetric?: string; versusIndicator?: IndicatorConfig;
  percentile?: number; percentileDays?: number; anyWithinDays?: number; freq?: ConditionFreq;
}): ScreenerCondition {
  const c: ScreenerCondition = { ...newCondition(), id, leftMetric: a.metric, operator: a.operator };
  if (a.indicator) c.leftIndicator = a.indicator;
  if (a.freq && a.freq !== "daily") c.freq = a.freq;
  if (a.versusMetric != null) {
    c.rightType = "metric"; c.rightMetric = a.versusMetric;
    if (a.versusIndicator) c.rightIndicator = a.versusIndicator;
  } else if (a.percentile != null) {
    c.rightType = "percentile"; c.rightPercentile = Math.max(1, Math.min(99, a.percentile));
    if (a.percentileDays != null) c.lookbackDays = a.percentileDays;
  } else c.rightValue = a.value ?? 0;
  if (a.anyWithinDays != null) { c.lookbackMode = "preset"; c.lookbackPresetDays = a.anyWithinDays; }
  return c;
}

/** A template's conditions as the page loads them (its "Templates" menu): each with an id, in current units. */
export const stockScreenTemplateConditions = (tpl: ScreenerTemplate, idOf: (i: number) => string): ScreenerCondition[] =>
  tpl.conditions.map((c, i) => ({
    ...c,
    id: idOf(i),
    unitsV: CONDITION_UNITS_VERSION, // built-in templates are in current units
  })) as ScreenerCondition[];

// ─── What the page's "Save preset" saves ──────────────────────────────────────────────────────────

/** The page's "Save preset" (pages/Screener.tsx handleSavePreset) for POST /api/screener-presets: the name trimmed,
 *  and the conditions without their runtime ids (the page makes new ones when it loads a preset). Nothing without a
 *  name or a condition. */
export function screenerPresetBody(saveName: string, conditions: ScreenerCondition[]): { label: string; conditions: Omit<ScreenerCondition, "id">[] } | null {
  const name = saveName.trim();
  if (!name || conditions.length === 0) return null;
  // Strip runtime id from conditions before saving — we'll regenerate on load
  const cleaned = conditions.map(({ id, ...rest }) => rest);
  return { label: name, conditions: cleaned };
}

// ─── What the page's "Alert me" saves ─────────────────────────────────────────────────────────────────────────

/** The relative-value verdict filter the page opens on (applied after the conditions), and its choices. */
export const STOCK_SCREEN_RV_DEFAULTS = { filter: "all" as StockScreenRvFilter, dimension: "subindustry", valMetric: "P/FFO FY2", growthMetric: "FY2 FFO Growth", band: 0.5 };
export const STOCK_SCREEN_RV_FILTERS = ["all", "attractive", "expensive", "neutral"] as const;
export type StockScreenRvFilter = (typeof STOCK_SCREEN_RV_FILTERS)[number];
/** The page's "Conditional band" menu, in σ. */
export const STOCK_SCREEN_RV_BANDS = [0.25, 0.5, 0.75, 1];

/** The screen's name on a saved alert, after "Screener · ". */
export const stockScreenLabel = (conditions: ScreenerCondition[]) => conditions.map(conditionLabel).join(" ∧ ").slice(0, 80);

/** The names the run takes: a workbook-only condition leaves price-only names out. */
export const stockScreenNames = <T extends { priceOnly?: boolean }>(conditions: ScreenerCondition[], scoped: T[]): T[] =>
  (conditions.some(conditionNeedsWorkbook) ? scoped.filter((t) => !t.priceOnly) : scoped);

/** What "Alert me" saves (server/alerts/adapters.ts stockScreener reads it): each name with its peer class on the
 *  verdict's level, the conditions with their labels, and the verdict filter when one is on. */
export function stockScreenSpec(a: {
  names: any[]; conditions: ScreenerCondition[]; rvFilter: StockScreenRvFilter; rvDimension: string; rvValMetric: string; rvGrowthMetric: string; rvBand: number;
}) {
  return {
    tickers: a.names.map((t: any) => ({ ticker: t.ticker, [a.rvDimension]: t[a.rvDimension], ...(t.priceOnly ? { priceOnly: true } : {}) })),
    conditions: a.conditions, labels: a.conditions.map(conditionLabel),
    rv: a.rvFilter === "all" ? null : { filter: a.rvFilter, dimension: a.rvDimension, valMetric: a.rvValMetric, growthMetric: a.rvGrowthMetric, band: a.rvBand },
  };
}
/** The line under "Alert me". */
export const stockScreenSummary = (names: number, conditions: number, rvFilter: StockScreenRvFilter) =>
  `Every night: screen ${names} names and report names that newly match all ${conditions} condition${conditions === 1 ? "" : "s"}${rvFilter === "all" ? "" : ` and are RV-${rvFilter}`}.`;
