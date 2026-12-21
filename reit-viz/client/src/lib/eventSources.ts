// Event-source registry for the Event Lab: everything that can produce
// trigger bars for lib/eventStudy's kernel, under ONE condition vocabulary.
//
//  - Technical sources (sigma / high52 / low52 / gap) are ported VERBATIM from
//    pages/PriceAction.tsx's computeConditionMask, so studies built from them
//    reproduce the old page's numbers exactly.
//  - Calendar sources map event DATES (earnings / ex-div from lib/companyEvents
//    — the checked lists the Charts markers draw — macro prints from
//    data/events.json via getMacroEventDates, plus
//    month-of-year and MM-DD window anchors) onto trading bars: each event
//    date fires on the first bar at-or-after it.
//  - Conditions combine with AND/OR. Each condition carries `withinBars`
//    (default 0): its mask is smeared forward N bars, which is what makes
//    cross-vocabulary studies like "2σ down within 5 bars before earnings"
//    expressible — AND of {earnings, withinBars 0} with {sigma, withinBars 5}.
//    With withinBars 0 everywhere, AND/OR semantics match PriceAction exactly
//    (trigger value = first condition's value under AND, first firing's under OR).

import { mean, type EventBundle } from "./eventStudy";
import { highestSeries, lowestSeries } from "./engine/charts";
import { getMacroEventDates } from "./dataService";
import { companyEventDates } from "./companyEvents";
import { detectSigmaMoves, datesToBarIndices } from "./sigmaDetect";
export { datesToBarIndices };
import { printsOf, printsKey, conceptSignalMetric, fundMeasureUnit, FUND_MEASURE_LABELS, type FundMeasure } from "./fundamentalSignals";
import { CONCEPT_BY_ID } from "@shared/fundamentalConcepts";
import { densityGate, sigmaMinChanges, classifyDensity, type GateResult } from "@shared/metricDensity";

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

/** The key a condition's print series is stored under in StudyMaskOpts.fundSeries
 *  (its ordinal companion sits under printsKey(key)): the slot name for guidance,
 *  the virtual "Reported · …" metric for a concept. */
export function fundSeriesKey(c: Pick<StudyCondition, "fundKind" | "fundConcept" | "fundMeasure">): string {
  return (c.fundKind ?? "Guidance") === "Guidance" ? "Guidance" : conceptSignalMetric(c.fundConcept || "ffo_ps", c.fundMeasure || "yoy");
}
/** The metric a Concept condition fetches (null for the guidance slot). */
export function fundSeriesMetric(c: Pick<StudyCondition, "fundKind" | "fundConcept" | "fundMeasure">): string | null {
  return (c.fundKind ?? "Guidance") === "Concept" ? fundSeriesKey(c) : null;
}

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

/** Can a metric condition run on this series? Crossings and 52-week extremes work on any
 *  series (a quarterly print crossing a level is a real event); the z-score and σ-move ops
 *  need a daily-ish series (shared/metricDensity "sigma" gate, floor = 60% of the window). */
export function metricConditionGate(c: Partial<StudyCondition>, pts: ReadonlyArray<{ time: string; value: number }>): GateResult {
  const p = metricCondParams(c);
  if (!METRIC_COND_DENSE_OPS.has(p.op)) {
    const info = classifyDensity(pts);
    return info.points > 0
      ? { verdict: "allow", reason: "", info }
      : { verdict: "block", reason: `No ${p.metric} series.`, info };
  }
  return densityGate("sigma", pts, { minNonZero: sigmaMinChanges(p.window) });
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CAL_LABELS: Record<CalendarEventType, string> = {
  earnings: "Earnings", ex_dividend: "Ex-dividend", CPI: "CPI print", NFP: "NFP print", FOMC: "FOMC", GDP: "GDP print",
};

export function studyConditionLabel(c: StudyCondition): string {
  const within = c.withinBars > 0 ? ` (≤${c.withinBars}b prior)` : "";
  if (c.type === "sigma") {
    const dir = c.sigmaDirection === "either" ? "±" : c.sigmaDirection === "up" ? "+" : "−";
    const basis = c.sigmaBasis === "full" ? "full hist" : `${c.sigmaWindow}d`;
    const size = c.sigmaMax != null && Number.isFinite(c.sigmaMax) && c.sigmaMax > c.sigma ? `${c.sigma}–${c.sigmaMax}σ` : `${c.sigma}σ`;
    return `${dir}${size} 1d (${basis})${within}`;
  }
  if (c.type === "metric") {
    const p = metricCondParams(c);
    const cd = p.cooldown > 0 ? `, ${p.cooldown}b cooldown` : "";
    const dir = p.direction === "either" ? "±" : p.direction === "up" ? "+" : "−";
    const what =
      p.op === "crossAbove" ? `crosses above ${p.threshold}` :
      p.op === "crossBelow" ? `crosses below ${p.threshold}` :
      p.op === "zGte" ? `z(${p.window}) ≥ ${p.k}` :
      p.op === "zLte" ? `z(${p.window}) ≤ −${p.k}` :
      p.op === "sigmaMove" ? `${dir}${p.k}σ move (${p.window}b)` :
      p.op === "high52" ? "new 52w high" : "new 52w low";
    return `${p.metric} ${what}${cd ? ` (${cd.slice(2)})` : ""}${within}`;
  }
  if (c.type === "high52") return `New 52w high${within}`;
  if (c.type === "low52") return `New 52w low${within}`;
  if (c.type === "gap") {
    const dir = c.gapDirection === "either" ? "±" : c.gapDirection === "up" ? "+" : "−";
    return `${dir}${c.gapPct}% gap${within}`;
  }
  if (c.type === "month") return `Start of ${MONTH_NAMES[(c.month - 1 + 12) % 12]}${within}`;
  if (c.type === "window") return `Yearly window ${c.startMMDD}${within}`;
  if (c.type === "fundamental") {
    const kind = c.fundKind ?? "Guidance";
    const op = c.fundOp === "gte" ? "≥" : c.fundOp === "lte" ? "≤" : null;
    if (kind === "Concept") {
      const concept = c.fundConcept || "ffo_ps", measure = c.fundMeasure || "yoy";
      const what = `${CONCEPT_BY_ID[concept]?.label ?? concept}${measure === "level" ? "" : ` ${FUND_MEASURE_LABELS[measure]}`}`;
      const unit = fundMeasureUnit(concept, measure);
      const unitText = unit === "%" || unit === "pts" || unit === "bps" ? unit : "";
      return op ? `${what} ${op} ${c.fundThreshold}${unitText ? ` ${unitText}` : ""}${within}` : `${what} print${within}`;
    }
    return op ? `${FUND_KIND_LABELS[kind]} ${op} ${c.fundThreshold}${within}` : `${FUND_KIND_LABELS[kind]} print${within}`;
  }
  return `${CAL_LABELS[c.type as CalendarEventType] ?? c.type}${within}`;
}

// ── Calendar date plumbing ───────────────────────────────────────────────────

export interface CalendarDates {
  earnings: string[];
  ex_dividend: string[];
  CPI: string[];
  NFP: string[];
  FOMC: string[];
  GDP: string[];
}

const normDate = (d: string): string => {
  if (!d) return "";
  if (d.includes("-")) return d.slice(0, 10);
  const parts = d.split("/");
  if (parts.length === 3) {
    const [m, day, y] = parts;
    return `${y}-${m.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }
  return d;
};

/** Per-symbol calendar dates: earnings / ex-div = the checked lists the Charts
 *  markers draw (lib/companyEvents — workbook dates checked against FMP, never
 *  the raw workbook list), macro prints from the shared __macro__ block (empty
 *  arrays when absent — render a "no dates available" state, don't treat as an
 *  error). Used by Gap Analysis and the Event Lab Study family. */
export async function fetchCalendarDates(symbol: string): Promise<CalendarDates> {
  const [earnings, exDividend, macro] = await Promise.all([
    companyEventDates(symbol, "earnings"),
    companyEventDates(symbol, "ex_dividend"),
    getMacroEventDates().catch(() => ({} as any)),
  ]);
  const clean = (arr: unknown): string[] =>
    (Array.isArray(arr) ? arr : []).map((d) => normDate(String(d))).filter((d) => d.length === 10).sort();
  return {
    earnings: clean(earnings),
    ex_dividend: clean(exDividend),
    CPI: clean((macro as any)?.CPI),
    NFP: clean((macro as any)?.NFP),
    FOMC: clean((macro as any)?.FOMC),
    GDP: clean((macro as any)?.GDP),
  };
}

// datesToBarIndices lives in ./sigmaDetect (pure, worker-safe) and is re-exported above.

// ── Mask computation ─────────────────────────────────────────────────────────

export interface ConditionMask { mask: boolean[]; value: (number | null)[] }

/** Trailing daily % returns aligned to the bundle (index 0 = null). */
function dailyReturns(closes: (number | null)[]): (number | null)[] {
  const n = closes.length;
  const rets: (number | null)[] = new Array(n).fill(null);
  for (let i = 1; i < n; i++) {
    const p = closes[i - 1], c = closes[i];
    if (p != null && c != null && p > 0) rets[i] = (c / p - 1) * 100;
  }
  return rets;
}

/** Compute one condition's raw mask over the bundle. Technical branches are a
 *  verbatim port of PriceAction's computeConditionMask; calendar branches mark
 *  the mapped bars with that day's % move as the trigger value (0 when the
 *  move is unavailable). */
export interface StudyMaskOpts {
  extremeWindow?: number;
  /** Fundamental print series (forward-filled onto the bundle's bars), keyed by
   *  fundSeriesKey(condition), each optionally with its print-ordinal companion
   *  under printsKey(key) — required for type "fundamental" conditions. */
  fundSeries?: Record<string, (number | null)[] | undefined>;
  /** Metric-condition series keyed by metric name, carried forward onto the bundle's
   *  bars as of each value's own date (no lookahead). `level` = the client change spec's
   *  scale when the metric's change is a level change (bp of a yield); absent = % change. */
  metricSeries?: Record<string, { values: (number | null)[]; level?: number } | undefined>;
  /** Ids of metric conditions the density gate refused for this name (no events). */
  metricBlocked?: ReadonlySet<string>;
}

/**
 * One metric condition's mask over a bar-aligned metric series (pure; exported for the
 * tests). Raw truth per bar, then RISING EDGE + COOLDOWN: a bar fires only when the test
 * turns true (false → true) and at least `cooldown` bars have passed since the last
 * firing, so a z-score that stays below −2 for a month fires once, not every day.
 * Every test reads bars ≤ i only (trailing windows exclude bar i), so nothing leaks back.
 * Trigger value: the metric (crossings / extremes), the z-score, or the move in the
 * metric's change unit (σ move).
 */
export function metricConditionMask(
  values: (number | null)[],
  cond: Partial<StudyCondition>,
  opts: { level?: number; extremeWindow?: number } = {},
): ConditionMask {
  const p = metricCondParams(cond);
  const n = values.length;
  const raw = new Array<boolean>(n).fill(false);
  const rawVal = new Array<number | null>(n).fill(null);
  const ok = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);
  if (p.op === "crossAbove" || p.op === "crossBelow") {
    // A crossing compares with the last DEFINED value before bar i.
    let prev: number | null = null;
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (!ok(v)) continue;
      if (prev != null) {
        const hit = p.op === "crossAbove" ? prev < p.threshold && v >= p.threshold : prev > p.threshold && v <= p.threshold;
        if (hit) { raw[i] = true; rawVal[i] = v; }
      }
      prev = v;
    }
  } else if (p.op === "zGte" || p.op === "zLte") {
    const w = p.window;
    for (let i = w; i < n; i++) {
      const v = values[i];
      if (!ok(v)) continue;
      let s = 0, s2 = 0, cnt = 0;
      for (let j = i - w; j < i; j++) { const x = values[j]; if (ok(x)) { s += x; s2 += x * x; cnt++; } }
      if (cnt < Math.floor(w * 0.6) || cnt < 2) continue;
      const mu = s / cnt;
      const sd = Math.sqrt(Math.max(0, (s2 - cnt * mu * mu) / (cnt - 1)));
      if (!(sd > 0)) continue;
      const z = (v - mu) / sd;
      if (p.op === "zGte" ? z >= p.k : z <= -p.k) { raw[i] = true; rawVal[i] = z; }
    }
  } else if (p.op === "sigmaMove") {
    const det = detectSigmaMoves(values, {
      sigma: p.k, sigmaWindow: p.window, sigmaDirection: p.direction, sigmaBasis: "rolling",
      ...(opts.level != null ? { level: opts.level } : {}),
    });
    for (let i = 0; i < n; i++) if (det.mask[i]) { raw[i] = true; rawVal[i] = det.value[i]; }
  } else {
    const ew = Math.max(2, Math.floor(opts.extremeWindow ?? 252));
    const hi = p.op === "high52";
    // The highest or lowest of the ew values before the bar (the engine's), with at least 60% of them there.
    const prior = (hi ? highestSeries : lowestSeries)(values, ew);
    const had = countsUpTo(values, ok);
    for (let i = ew; i < n; i++) {
      const v = values[i];
      if (!ok(v)) continue;
      const extreme = prior[i - 1];
      if (had[i] - had[i - ew] < Math.floor(ew * 0.6) || extreme == null) continue;
      if (hi ? v > extreme : v < extreme) { raw[i] = true; rawVal[i] = v; }
    }
  }
  const mask = new Array<boolean>(n).fill(false);
  const value = new Array<number | null>(n).fill(null);
  let last = -Infinity;
  for (let i = 0; i < n; i++) {
    if (!raw[i] || (i > 0 && raw[i - 1])) continue;
    if (i - last <= p.cooldown) continue;
    last = i;
    mask[i] = true;
    value[i] = rawVal[i];
  }
  return { mask, value };
}

/** How many values before each index pass `has`: had[i] counts values[0 .. i−1], so had[i] − had[i − w] the w before i. */
function countsUpTo<T>(values: readonly T[], has: (x: T) => boolean): Int32Array {
  const out = new Int32Array(values.length + 1);
  for (let i = 0; i < values.length; i++) out[i + 1] = out[i] + (has(values[i]) ? 1 : 0);
  return out;
}

export function computeStudyMask(
  cond: StudyCondition,
  bundle: EventBundle,
  calendar?: CalendarDates | null,
  opts?: StudyMaskOpts,
): ConditionMask {
  // "52-week" extreme lookback in BARS — 252 on daily bars; coarse-bar
  // studies pass 52 (weekly) / 12 (monthly) so the condition keeps meaning
  // "one-year extreme" instead of demanding 21 years of monthly bars.
  const extremeWindow = Math.max(2, Math.floor(opts?.extremeWindow ?? 252));
  const closes = bundle.closes;
  const opens = bundle.opens ?? [];
  const n = closes.length;
  const mask = new Array<boolean>(n).fill(false);
  const value = new Array<number | null>(n).fill(null);

  if (cond.type === "sigma") {
    // Single detector shared with the Sigma tab's analogs (lib/sigmaDetect.ts).
    const det = detectSigmaMoves(closes, {
      sigma: cond.sigma, sigmaMax: cond.sigmaMax, sigmaWindow: cond.sigmaWindow,
      sigmaDirection: cond.sigmaDirection, sigmaBasis: cond.sigmaBasis,
    });
    return { mask: det.mask, value: det.value };
  } else if (cond.type === "high52" || cond.type === "low52") {
    // The highest or lowest of the closes before the bar (the engine's), with at least 60% of them there.
    const hi = cond.type === "high52";
    const prior = (hi ? highestSeries : lowestSeries)(closes, extremeWindow);
    const had = countsUpTo(closes, (x) => x != null);
    for (let i = extremeWindow; i < n; i++) {
      const v = closes[i];
      if (v == null) continue;
      const extreme = prior[i - 1] ?? (hi ? -Infinity : Infinity);
      if (had[i] - had[i - extremeWindow] < Math.floor(extremeWindow * 0.6)) continue;
      if (hi ? v > extreme : v < extreme) { mask[i] = true; value[i] = v; }
    }
  } else if (cond.type === "gap") {
    for (let i = 1; i < n; i++) {
      const prev = closes[i - 1], openVal = opens[i];
      if (prev == null || openVal == null || prev <= 0) continue;
      const gap = (openVal / prev - 1) * 100;
      const absGap = Math.abs(gap);
      let fire = false;
      if (cond.gapDirection === "either") fire = absGap >= cond.gapPct;
      else if (cond.gapDirection === "up") fire = gap >= cond.gapPct;
      else fire = gap <= -cond.gapPct;
      if (fire) { mask[i] = true; value[i] = gap; }
    }
  } else if (cond.type === "metric") {
    // The metric's own values carried onto the bars; a name without the series, or
    // one the density gate refused, simply yields no events.
    const s = opts?.metricSeries?.[metricCondParams(cond).metric];
    if (s && s.values.length === n && !opts?.metricBlocked?.has(cond.id)) {
      return metricConditionMask(s.values, cond, { level: s.level, extremeWindow });
    }
  } else if (cond.type === "fundamental") {
    // Fires on print bars (the ordinal companion's ticks, else value changes
    // of the forward-filled series) that pass the comparator; the trigger
    // value is the print itself, so the study's trigger-value column reads as
    // the guidance gap / the reported value.
    const key = fundSeriesKey(cond);
    const series = opts?.fundSeries?.[key];
    if (series && series.length === n) {
      const op = cond.fundOp ?? "gte";
      for (const { idx: i, value: v } of printsOf(series, opts?.fundSeries?.[printsKey(key)])) {
        const fire = op === "any" || (op === "gte" ? v >= cond.fundThreshold : v <= cond.fundThreshold);
        if (fire) { mask[i] = true; value[i] = v; }
      }
    }
  } else {
    // Calendar branches — resolve trigger bar indices, mark with day's % move.
    const rets = dailyReturns(closes);
    let idxs: number[] = [];
    if (cond.type === "month") {
      const m = String(Math.min(12, Math.max(1, Math.round(cond.month)))).padStart(2, "0");
      let prevKey = "";
      for (let i = 0; i < n; i++) {
        const d = bundle.dates[i] ?? "";
        const key = d.slice(0, 7);
        if (key !== prevKey) {
          if (d.slice(5, 7) === m) idxs.push(i);
          prevKey = key;
        }
      }
    } else if (cond.type === "window") {
      const mmdd = /^\d{2}-\d{2}$/.test(cond.startMMDD) ? cond.startMMDD : "01-01";
      const years = new Set<string>();
      for (const d of bundle.dates) if (d) years.add(d.slice(0, 4));
      const targets = [...years].sort().map((y) => `${y}-${mmdd}`);
      idxs = datesToBarIndices(targets, bundle.dates);
    } else {
      const dates = calendar?.[cond.type as CalendarEventType] ?? [];
      idxs = datesToBarIndices(dates, bundle.dates);
    }
    for (const i of idxs) {
      mask[i] = true;
      value[i] = rets[i] ?? 0;
    }
  }
  return { mask, value };
}

/** Warmup bars a condition needs before its mask is meaningful (verbatim for
 *  technical types; calendar types need only 1 prior bar for the day-move). */
export function warmupFor(cond: StudyCondition, extremeWindow = 252): number {
  if (cond.type === "sigma") return cond.sigmaBasis === "full" ? 30 : cond.sigmaWindow + 2;
  if (cond.type === "high52" || cond.type === "low52") return extremeWindow + 1;
  if (cond.type === "gap") return 2;
  if (cond.type === "metric") {
    // The mask enforces its own windows; warm up like the matching price condition.
    const p = metricCondParams(cond);
    if (p.op === "high52" || p.op === "low52") return extremeWindow + 1;
    if (METRIC_COND_DENSE_OPS.has(p.op)) return p.window + (p.op === "sigmaMove" ? 2 : 0);
    return 1;
  }
  return 1; // calendar + guidance prints need only the prior bar's close
}

/** Smear a mask forward: out[i] fires if mask fired anywhere in [i-within, i]. */
function smearMask(m: ConditionMask, within: number, n: number): ConditionMask {
  if (within <= 0) return m;
  const mask = new Array<boolean>(n).fill(false);
  const value = new Array<number | null>(n).fill(null);
  let lastFire = -1;
  let lastVal: number | null = null;
  for (let i = 0; i < n; i++) {
    if (m.mask[i]) { lastFire = i; lastVal = m.value[i]; }
    if (lastFire >= 0 && i - lastFire <= within) { mask[i] = true; value[i] = lastVal; }
  }
  return { mask, value };
}

/** Combine condition masks into trigger hits. With every withinBars at 0 this
 *  reproduces PriceAction's combination exactly (AND: fires where all fire,
 *  value from the FIRST condition; OR: value from the first FIRING condition). */
export function combineConditions(
  conditions: StudyCondition[],
  bundle: EventBundle,
  combinator: "AND" | "OR",
  calendar?: CalendarDates | null,
  opts?: StudyMaskOpts,
): Array<{ idx: number; val: number }> {
  const n = bundle.closes.length;
  const valid = conditions.filter(Boolean);
  if (!valid.length) return [];
  const masks = valid.map((c) => smearMask(computeStudyMask(c, bundle, calendar, opts), c.withinBars, n));
  const warmup = Math.max(...valid.map((c) => warmupFor(c, opts?.extremeWindow ?? 252)));
  const hits: Array<{ idx: number; val: number }> = [];
  for (let i = warmup; i < n; i++) {
    let fire = combinator === "AND";
    let val: number | null = null;
    for (let k = 0; k < masks.length; k++) {
      const m = masks[k].mask[i];
      if (combinator === "AND") {
        if (!m) { fire = false; break; }
        if (val == null) val = masks[k].value[i];
      } else if (m) {
        fire = true; val = masks[k].value[i]; break;
      }
    }
    if (fire && val != null) hits.push({ idx: i, val });
  }
  return hits;
}
