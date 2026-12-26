// The Event Lab's condition vocabulary: what a study condition is, its kinds, and a new one's defaults (the page's
// builder starts from newStudyCondition). Moved out of lib/eventSources.ts as it stood, which re-exports it, so the
// connector's Price Action settings (server/mcp/pageTools.ts) read it without reaching the engine. Pure.
import type { FundMeasure } from "./fundamentalSignals";

export type TechnicalConditionType = "sigma" | "high52" | "low52" | "gap";
export type CalendarEventType = "earnings" | "ex_dividend" | "CPI" | "NFP" | "FOMC" | "GDP";
export type CalendarConditionType = CalendarEventType | "month" | "window";
/** "fundamental" = a fundamental print: the market workbook's guidance-at-
 *  issuance gap ("Guidance") or a reported concept from the uploaded
 *  fundamentals ("Concept": level / QoQ / YoY of e.g. FFO per share, resolved
 *  per company through the concept map). The event is the print bar.
 *  "metric" = a metric condition (docs/metric-expansion-plan.md §3.9 b): any metric
 *  crosses a level / its rolling z passes ±k / a σ move ≥ k / a new 52-week high or low,
 *  evaluated on the metric's own values (as of their dates), with a cooldown. */
export type StudyConditionType = TechnicalConditionType | CalendarConditionType | "fundamental" | "metric";

/** What a "metric" condition tests. */
export type MetricCondOp = "crossAbove" | "crossBelow" | "zGte" | "zLte" | "sigmaMove" | "high52" | "low52";
export const METRIC_COND_OPS: MetricCondOp[] = ["crossAbove", "crossBelow", "zGte", "zLte", "sigmaMove", "high52", "low52"];
export const METRIC_COND_OP_LABELS: Record<MetricCondOp, string> = {
  crossAbove: "Crosses above",
  crossBelow: "Crosses below",
  zGte: "z-score ≥ k",
  zLte: "z-score ≤ −k",
  sigmaMove: "σ move ≥ k",
  high52: "New 52-week high",
  low52: "New 52-week low",
};
/** Ops that need a daily-ish series (rolling statistics of its changes). */
export const METRIC_COND_DENSE_OPS = new Set<MetricCondOp>(["zGte", "zLte", "sigmaMove"]);
/** Default cooldown: bars after a firing during which a fresh firing is ignored. */
export const METRIC_COND_DEFAULT_COOLDOWN = 10;

/** Sparse print series a "fundamental" condition gates on. */
export type FundConditionKind = "Guidance" | "Concept";
export const FUND_CONDITION_KINDS: FundConditionKind[] = ["Concept", "Guidance"];
export const FUND_KIND_LABELS: Record<FundConditionKind, string> = {
  "Concept": "Reported fundamental (uploaded)",
  "Guidance": "Guidance vs consensus @ issuance",
};
export type FundConditionOp = "gte" | "lte" | "any";

export type SigmaDirection = "either" | "up" | "down";
export type SigmaBasis = "rolling" | "full";
export type GapDirection = "either" | "up" | "down";

export interface StudyCondition {
  id: string;
  type: StudyConditionType;
  // technical params (PriceAction-compatible)
  sigma: number;
  /** Optional band upper bound: fires when sigma ≤ |z| < sigmaMax. Undefined =
   *  floor semantics (every pre-existing condition). */
  sigmaMax?: number;
  sigmaWindow: number;
  sigmaDirection: SigmaDirection;
  sigmaBasis: SigmaBasis;
  gapPct: number;
  gapDirection: GapDirection;
  // calendar params
  /** 1-12 for type "month": fires on the first trading bar of that month each year. */
  month: number;
  /** "MM-DD" anchors for type "window": fires on the first bar at/after startMMDD each year. */
  startMMDD: string;
  // fundamental-print params (type "fundamental"): fires on the PRINT bars of
  // the series where the printed value passes the comparator ("any" = every
  // print). Guidance: the guidance-vs-consensus gap at issuance / revision.
  // Concept: a reported concept's level / QoQ / YoY from the uploaded
  // fundamentals. The series arrives via opts.fundSeries (see fundSeriesKey).
  fundKind: FundConditionKind;
  fundOp: FundConditionOp;
  fundThreshold: number;
  /** Concept id (shared/fundamentalConcepts) for fundKind "Concept". */
  fundConcept: string;
  /** What of the concept is read for fundKind "Concept". */
  fundMeasure: FundMeasure;
  // metric-condition params (type "metric"). Optional so saved conditions from
  // before M4 load unchanged; newStudyCondition fills the defaults.
  /** The metric tested (any MetricPicker metric, never price). */
  mcMetric?: string;
  mcOp?: MetricCondOp;
  /** Crossing level, in the metric's displayed units (Dividend Yield 4.5 = 4.5%). */
  mcThreshold?: number;
  /** k for the z-score and σ-move ops. */
  mcK?: number;
  /** Rolling window in bars for the z-score / σ-move ops. */
  mcWindow?: number;
  /** σ-move direction. */
  mcDirection?: SigmaDirection;
  /** Bars after a firing before the condition may fire again. */
  mcCooldown?: number;
  /** Backward smear: condition counts as firing at bar i if its raw mask
   *  fired in [i-withinBars, i] (i.e. up to N bars EARLIER — one-sided). */
  withinBars: number;
}

/** Every condition type, in the order of the page's Type picker (StudyFamily's condition row; page-runs holds the two
 *  together). */
export const STUDY_CONDITION_TYPES: StudyConditionType[] = ["sigma", "high52", "low52", "gap", "earnings", "ex_dividend", "CPI", "NFP", "FOMC", "GDP", "month", "window", "fundamental", "metric"];
export const CALENDAR_EVENT_TYPES: CalendarEventType[] = ["earnings", "ex_dividend", "CPI", "NFP", "FOMC", "GDP"];
export const MACRO_EVENT_TYPES: CalendarEventType[] = ["CPI", "NFP", "FOMC", "GDP"];

export function isCalendarType(t: StudyConditionType): t is CalendarConditionType {
  return t === "month" || t === "window" || (CALENDAR_EVENT_TYPES as string[]).includes(t);
}

export function newStudyCondition(type: StudyConditionType = "sigma"): StudyCondition {
  return {
    id: Math.random().toString(36).slice(2, 10), type,
    sigma: 2, sigmaWindow: 60, sigmaDirection: "either", sigmaBasis: "rolling",
    gapPct: 2, gapDirection: "either",
    month: new Date().getMonth() + 1, startMMDD: "01-01",
    fundKind: "Concept", fundConcept: "ffo_ps", fundMeasure: "yoy", fundOp: "gte", fundThreshold: 0,
    mcMetric: "P/FFO FY2", mcOp: "zLte", mcThreshold: 0, mcK: 2, mcWindow: 252, mcDirection: "either",
    mcCooldown: METRIC_COND_DEFAULT_COOLDOWN,
    withinBars: 0,
  };
}

/** A metric condition's settings with defaults filled (pre-M4 conditions lack them). */
export function metricCondParams(c: Partial<StudyCondition>): {
  metric: string; op: MetricCondOp; threshold: number; k: number; window: number; direction: SigmaDirection; cooldown: number;
} {
  const op = c.mcOp && (METRIC_COND_OPS as string[]).includes(c.mcOp) ? c.mcOp : "zLte";
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  return {
    metric: c.mcMetric || "P/FFO FY2",
    op,
    threshold: num(c.mcThreshold, 0),
    k: Math.abs(num(c.mcK, 2)),
    window: Math.max(10, Math.floor(num(c.mcWindow, 252))),
    direction: c.mcDirection === "up" || c.mcDirection === "down" ? c.mcDirection : "either",
    cooldown: Math.max(0, Math.floor(num(c.mcCooldown, METRIC_COND_DEFAULT_COOLDOWN))),
  };
}
