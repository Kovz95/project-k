/**
 * Fundamental print signals (docs/fundamentals-integration-plan.md, Phase C /
 * P4) — the pure kernel shared by the Universal Screener's `fundamental`
 * family, the Event Lab's "Fundamental print" condition and the alert
 * adapters. Everything here is worker-safe: no DOM, no fetch, no React.
 *
 * A fundamental series reaches a detector as a FORWARD-FILLED step on the
 * bar axis (the sweep's `alignMetricToDates`, Event Lab's `forwardFillOnDates`)
 * plus, when available, a companion of print ORDINALS (1, 2, 3 …, forward-
 * filled the same way). Two consecutive prints can carry the same value
 * (occupancy 95.0 → 95.0), so the ordinal companion — not a value change —
 * says where the prints are; detectors fall back to value changes when the
 * companion is missing.
 *
 * Concept-driven: every signal names a concept id (shared/fundamentalConcepts),
 * resolved per company through the catalog's concept map, so a signal written
 * once works for any uploaded workbook that maps the concept.
 */
import { CONCEPT_BY_ID, conceptMetricName } from "@shared/fundamentalConcepts";
import { highestSeries, lowestSeries } from "@/lib/engine/charts";
import { transformName, SECOND_ORDER_OF, type Cadence } from "@shared/fundamentalTransforms";

/** Suffix of the bundle key that carries a series' print ordinals. */
export const PRINT_ORDINAL_SUFFIX = " #prints";
export const printsKey = (metric: string): string => `${metric}${PRINT_ORDINAL_SUFFIX}`;
export const isPrintsKey = (key: string): boolean => key.endsWith(PRINT_ORDINAL_SUFFIX);

export interface Print { idx: number; value: number }

/** Print ordinals (1..n) of a sparse {time,value} series forward-filled onto a
 *  bar axis — the companion the detectors use to place prints exactly. */
export function printOrdinalsOnDates(pts: { time: string; value: number }[], dates: string[]): (number | null)[] {
  const out: (number | null)[] = new Array(dates.length).fill(null);
  if (pts.length === 0) return out;
  const sorted = [...pts].filter((p) => Number.isFinite(p.value)).sort((a, b) => (a.time < b.time ? -1 : 1));
  let p = 0;
  let last: number | null = null;
  for (let i = 0; i < dates.length; i++) {
    while (p < sorted.length && sorted[p].time <= dates[i]) { last = p + 1; p++; }
    out[i] = last;
  }
  return out;
}

/** The prints of a forward-filled series: bars where the ordinal companion
 *  ticks (exact), else bars where the value first appears or changes. A bar
 *  whose value is null (stale / before the first print) is never a print. */
export function printsOf(values: (number | null)[] | undefined, ordinals?: (number | null)[] | null): Print[] {
  const out: Print[] = [];
  if (!values) return out;
  if (ordinals && ordinals.length === values.length) {
    let prevOrd: number | null = null;
    for (let i = 0; i < values.length; i++) {
      const o = ordinals[i];
      if (o != null && o !== prevOrd) {
        const v = values[i];
        if (v != null && Number.isFinite(v)) out.push({ idx: i, value: v });
      }
      if (o != null) prevOrd = o;
    }
    return out;
  }
  let prev: number | null = null;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v == null || !Number.isFinite(v)) continue;
    if (prev === null || v !== prev) out.push({ idx: i, value: v });
    prev = v;
  }
  return out;
}

// ── metric names ─────────────────────────────────────────────────────────────

/** What a signal reads of a concept: the print itself, or its period-over-period change. */
export type FundMeasure = "level" | "qoq" | "yoy" | "yoy_bps" | "yoy_accel";
export const FUND_MEASURES: FundMeasure[] = ["level", "qoq", "yoy", "yoy_accel"];
export const FUND_MEASURE_LABELS: Record<FundMeasure, string> = { level: "Level", qoq: "QoQ change", yoy: "YoY change", yoy_bps: "YoY Δbps", yoy_accel: "YoY acceleration" };

/** Unit of a measure's values for a concept: "%" for a percentage change,
 *  "pts" for the change of a percent-unit concept (and for any acceleration),
 *  "bps", or the concept's unit. */
export function fundMeasureUnit(concept: string, measure: FundMeasure): string {
  const def = CONCEPT_BY_ID[concept];
  if (measure === "yoy_bps") return "bps";
  if (measure === "yoy_accel") return "pts";
  if (measure === "level") return def?.units[0] ?? "";
  return def?.units.includes("pct") ? "pts" : "%";
}

/** The virtual metric a signal reads: "Reported · <label> (Q)" or its transform
 *  ("… (Q) YoY %" / "… (Q) YoY Δpts" for percent-unit concepts / "… (Q) QoQ %" /
 *  "… (Q) YoY % ΔQoQ" = the YoY rate's change vs the prior quarter, in pts). */
export function conceptSignalMetric(concept: string, measure: FundMeasure, cadence: Cadence = "Q"): string {
  const base = conceptMetricName(concept, cadence);
  if (measure === "level") return base;
  if (measure === "yoy_bps") return transformName(base, "YoY", "Δbps");
  const pct = !!CONCEPT_BY_ID[concept]?.units.includes("pct");
  if (measure === "yoy_accel") return transformName(base, "YoY", pct ? "Δpts" : "%", false, SECOND_ORDER_OF[cadence]);
  return transformName(base, measure === "qoq" ? "QoQ" : "YoY", pct ? "Δpts" : "%");
}

// ── detectors (each returns bar indices, ascending) ──────────────────────────

export type FundDirection = "long" | "short";

/** YoY changes sign at this print: to positive (long) / to negative (short). */
export function detectYoySignFlip(prints: Print[], dir: FundDirection): number[] {
  const out: number[] = [];
  for (let k = 1; k < prints.length; k++) {
    const prev = prints[k - 1].value, cur = prints[k].value;
    if (dir === "long" ? prev < 0 && cur > 0 : prev > 0 && cur < 0) out.push(prints[k].idx);
  }
  return out;
}

/** Second derivative: YoY this print − YoY last print ≥ k (long) / ≤ −k (short). */
export function detectAcceleration(prints: Print[], k: number, dir: FundDirection): number[] {
  const out: number[] = [];
  const lim = Math.abs(k);
  for (let i = 1; i < prints.length; i++) {
    const d = prints[i].value - prints[i - 1].value;
    if (dir === "long" ? d >= lim && d > 0 : d <= -lim && d < 0) out.push(prints[i].idx);
  }
  return out;
}

/** The change series crosses zero after `n` same-sign prints: turned positive
 *  after n negatives (long) / negative after n positives (short). */
export function detectInflection(prints: Print[], n: number, dir: FundDirection): number[] {
  const need = Math.max(1, Math.round(n));
  const out: number[] = [];
  for (let i = need; i < prints.length; i++) {
    const cur = prints[i].value;
    if (dir === "long" ? cur <= 0 : cur >= 0) continue;
    let ok = true;
    for (let j = i - need; j < i; j++) {
      const v = prints[j].value;
      if (dir === "long" ? v >= 0 : v <= 0) { ok = false; break; }
    }
    if (ok) out.push(prints[i].idx);
  }
  return out;
}

/** New n-print high (long) / low (short): the print beats every one of the previous n (the engine's highest or
 *  lowest of them). */
export function detectPrintExtreme(prints: Print[], n: number, dir: FundDirection): number[] {
  const need = Math.max(1, Math.round(n));
  const out: number[] = [];
  const prior = (dir === "long" ? highestSeries : lowestSeries)(prints.map((p) => p.value), need);
  for (let i = need; i < prints.length; i++) {
    const ext = prior[i - 1] ?? (dir === "long" ? -Infinity : Infinity);
    if (dir === "long" ? prints[i].value > ext : prints[i].value < ext) out.push(prints[i].idx);
  }
  return out;
}

/** A QoQ % change ≥ k (long: raise) / ≤ −k (short: cut); k = 0 means any change in that direction. */
export function detectChange(prints: Print[], k: number, dir: FundDirection): number[] {
  const lim = Math.abs(k);
  return prints.filter((p) => (dir === "long" ? p.value > 0 && p.value >= lim : p.value < 0 && p.value <= -lim)).map((p) => p.idx);
}

/** The level crosses `x` between consecutive prints: falls below (long) / rises above (short). */
export function detectLevelCross(prints: Print[], x: number, dir: FundDirection): number[] {
  const out: number[] = [];
  for (let i = 1; i < prints.length; i++) {
    const prev = prints[i - 1].value, cur = prints[i].value;
    if (dir === "long" ? prev >= x && cur < x : prev <= x && cur > x) out.push(prints[i].idx);
  }
  return out;
}

/** Every print (direction-agnostic). */
export const detectPrints = (prints: Print[]): number[] => prints.map((p) => p.idx);

/**
 * FY actual vs the year's INITIAL guidance midpoint: the first guidance print
 * strictly after the previous FY print and before this one (REITs issue next
 * year's guidance with the Q4 / FY print, so the print ON the previous FY bar
 * can be either year's — the first in-year print is the unambiguous "initial").
 * Fires on the FY print bar when actual / initial − 1 ≥ k% (long) / ≤ −k% (short).
 */
export function detectVsInitialGuidance(fyPrints: Print[], guidancePrints: Print[], kPct: number, dir: FundDirection): number[] {
  const out: number[] = [];
  const lim = Math.abs(kPct);
  for (let i = 0; i < fyPrints.length; i++) {
    const lo = i > 0 ? fyPrints[i - 1].idx : -1;
    const hi = fyPrints[i].idx;
    const initial = guidancePrints.find((g) => g.idx > lo && g.idx < hi);
    if (!initial || initial.value === 0) continue;
    const gap = (fyPrints[i].value / Math.abs(initial.value) - 1) * 100;
    if (dir === "long" ? gap >= lim && gap > 0 : gap <= -lim && gap < 0) out.push(hi);
  }
  return out;
}

/** The gap (%) of an FY print vs the year's initial guidance, for display; null when unavailable. */
export function vsInitialGuidanceGap(fyPrints: Print[], guidancePrints: Print[], fyIdx: number): number | null {
  const i = fyPrints.findIndex((p) => p.idx === fyIdx);
  if (i < 0) return null;
  const lo = i > 0 ? fyPrints[i - 1].idx : -1;
  const initial = guidancePrints.find((g) => g.idx > lo && g.idx < fyIdx);
  return initial && initial.value !== 0 ? (fyPrints[i].value / Math.abs(initial.value) - 1) * 100 : null;
}

// ── the signal table (shared by the catalog, the Event Lab and the alert text) ─

export type FundSignalId =
  | "fund.yoy_sign_flip" | "fund.yoy_accel" | "fund.margin_inflection" | "fund.kpi_extreme"
  | "fund.dividend_change" | "fund.leverage_cross" | "fund.vs_guidance_mid" | "fund.print_today";

export const FUND_SIGNAL_IDS: FundSignalId[] = [
  "fund.yoy_sign_flip", "fund.yoy_accel", "fund.margin_inflection", "fund.kpi_extreme",
  "fund.dividend_change", "fund.leverage_cross", "fund.vs_guidance_mid", "fund.print_today",
];
export const isFundSignalId = (id: string): id is FundSignalId => (FUND_SIGNAL_IDS as string[]).includes(id);

/** Headline concepts a "something printed" check looks at, in order of preference. */
export const HEADLINE_CONCEPTS = ["revenue", "ffo_ps", "affo_ps", "eps", "noi", "ebitda"];

/** The virtual metrics a fundamental signal reads for a preset's params. The
 *  first entry is the series the detector fires on; `fund.vs_guidance_mid`
 *  also lists the guidance series, `fund.print_today` every headline concept. */
export function fundSignalMetrics(id: string, params: Record<string, number | string>): string[] {
  const c = String(params.concept ?? "");
  switch (id) {
    case "fund.yoy_sign_flip":
    case "fund.yoy_accel": return [conceptSignalMetric(c, "yoy")];
    case "fund.margin_inflection": return [conceptSignalMetric(c, "yoy_bps")];
    case "fund.kpi_extreme": return [conceptSignalMetric(c, "level")];
    case "fund.dividend_change": return [conceptSignalMetric("dps", "qoq")];
    case "fund.leverage_cross": return [conceptSignalMetric("net_debt_ebitda", "level")];
    // the shared guidance-walk series (shared/derivedMetrics REPORTED_GUIDANCE): FY actual ÷ the year's initial
    // guidance midpoint − 1, printed on the FY bar, in percent after the display rules
    case "fund.vs_guidance_mid": return [`Reported ${String(params.family ?? "FFO/share")} actual vs initial guidance %`];
    case "fund.print_today": return HEADLINE_CONCEPTS.map((h) => conceptSignalMetric(h, "level"));
    default: return [];
  }
}

/** Run a fundamental signal over series looked up by metric name (the
 *  Universal bundle's `valuation` map or any equivalent). `get(metric)` returns
 *  the forward-filled values; `get(printsKey(metric))` the ordinals (optional). */
export function detectFundSignal(
  id: string,
  params: Record<string, number | string>,
  dir: FundDirection,
  get: (key: string) => (number | null)[] | undefined,
): number[] {
  const metrics = fundSignalMetrics(id, params);
  const prints = (m: string) => printsOf(get(m), get(printsKey(m)));
  switch (id) {
    case "fund.yoy_sign_flip": return detectYoySignFlip(prints(metrics[0]), dir);
    case "fund.yoy_accel": return detectAcceleration(prints(metrics[0]), Number(params.k ?? 2), dir);
    case "fund.margin_inflection": return detectInflection(prints(metrics[0]), Number(params.n ?? 2), dir);
    case "fund.kpi_extreme": return detectPrintExtreme(prints(metrics[0]), Number(params.n ?? 8), dir);
    case "fund.dividend_change": return detectChange(prints(metrics[0]), Number(params.k ?? 0), dir);
    case "fund.leverage_cross": return detectLevelCross(prints(metrics[0]), Number(params.x ?? 6), dir);
    case "fund.vs_guidance_mid": return detectChange(prints(metrics[0]), Number(params.k ?? 1), dir);
    case "fund.print_today": {
      // the first headline concept the company maps decides where its prints are
      for (const m of metrics) { const p = prints(m); if (p.length) return detectPrints(p); }
      return [];
    }
    default: return [];
  }
}
