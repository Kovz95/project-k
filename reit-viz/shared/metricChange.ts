// One definition of "change" for any metric (docs/metric-expansion-plan.md §1.2).
//
// The price-only analyses (Performance, Seasonal, Sigma, Regimes …) measure a
// percent change between two closes. On another metric that is not always the
// right question:
//   price and multiples          → % change      (P/FFO 15× → 16.5× is +10%)
//   yields, cap rates, % series  → level change in bp (dividend yield 4.0% → 4.5% is +50bp)
//   anything that can be ≤ 0     → level change  (spreads, revisions, 2s10s, growth rates)
// Price is ALWAYS % change, so every existing price number stays identical.
//
// Pure and dependency-light: shared by the server routes, the client loaders and
// the tests. The percent-unit rules below duplicate the NAME rules of the
// client's isPercentMetric (client/src/lib/dataService.ts) without its metric
// catalog; catalog-aware callers pass `percentStorage` to override them.

import { isHVMetric } from "./derivedMetrics";
import { isGrowthAdjPlain } from "./growthAdjusted";
import type { ChangeUnit } from "./macroRegimes";

export type ChangeMode = "pct" | "level";

/** How a percent-unit metric is stored:
 *   "points"  7.2 = 7.2%      (Short Interest%, 10Y yield, HV, regime edge …)
 *   "decimal" 0.072 = 7.2%    (Dividend Yield, FFO Yield, cap rate, growth rates …)
 *   "bps"     72 = 72bp       (Δbps transforms)
 *   null      not a percent metric. */
export type PercentStorage = "points" | "decimal" | "bps" | null;

/** Header unit of a change: "%" percent change, "bp" basis points, "pp" percentage
 *  points, "" the metric's own units (a level change of a non-percent metric). */
export type ChangeUnitLabel = "%" | "bp" | "pp" | "";

export interface ChangeOpts {
  /** Catalog-aware override of the name rules (client isPercentMetric, server catalog). */
  percentStorage?: (metric: string) => PercentStorage | undefined;
  /** Level unit for percent metrics: bp (default, decision §5.2) or pp. */
  percentUnit?: "bp" | "pp";
}

export interface ChangeSpec {
  mode: ChangeMode;
  /** Multiplier from a level difference to `unit` (bp of a points series = 100). Unused in pct mode. */
  scale: number;
  unit: ChangeUnitLabel;
}

/** The price spec — what every route used before metrics existed. */
export const PRICE_CHANGE: ChangeSpec = Object.freeze({ mode: "pct", scale: 1, unit: "%" }) as ChangeSpec;

const PRICE_NAMES = new Set(["close", "price", "adj close", "adjclose", "adjcloses"]);

/** A missing / empty metric means price; "price" is accepted as an alias of "close". */
export function isPriceMetric(metric: string | null | undefined): boolean {
  if (metric == null) return true;
  const m = String(metric).trim().toLowerCase();
  return m === "" || PRICE_NAMES.has(m);
}

/** Request param → metric name: anything price-like (or absent) → "close". */
export function normalizeMetricParam(v: unknown): string {
  if (typeof v !== "string") return "close";
  const s = v.trim();
  return isPriceMetric(s) ? "close" : s;
}

/** Request param → change mode, or undefined (= the metric's default). */
export function parseChangeParam(v: unknown): ChangeMode | undefined {
  return v === "pct" || v === "level" ? v : undefined;
}

/** `raw.close` for price, else the metric through `encode` (the server's
 *  encodedMetric: stored, derived and "Reported ·" series). Price returns the
 *  very same array object — byte-identical downstream. */
export function seriesForWith<T>(
  raw: Record<string, any>,
  metric: string | null | undefined,
  encode: (raw: Record<string, any>, metric: string) => T | undefined,
): T | undefined {
  if (isPriceMetric(metric)) return raw.close;
  return encode(raw, String(metric));
}

// ── Percent-unit rules (names only; mirror of client dataService) ──
const DECIMAL_PERCENT = new Set([
  "FY1 EPS Growth", "FY2 EPS Growth", "FY1 FFO Growth", "FY2 FFO Growth", "FY1 AFFO Growth", "FY2 AFFO Growth",
  "Sales LTM YoY%", "Dividend Yield", "FFO Yield LTM", "FFO Yield FY2", "FFO Yield FY1", "AFFO Yield LTM", "AFFO Yield FY2",
  "% off 52wk High", "% off 52wk Low",
]);
const DIV_SPREADS = ["Dividend Yield − 10Y Treasury", "Dividend Yield − 2Y Treasury"];

/** Macro rate series (FRED percent series, plotted as metrics): stored in points. */
const MACRO_POINTS_RE = /\btreasury\b|\b\d+\s*y(ea)?r?\b.*\byield\b|\b2s10s\b|\b10y\s*[-−]\s*2y\b|\bcurve\b|breakeven|fed funds|mortgage rate|\boas\b|unemployment rate|\bcpi\b.*\b(yoy|%)/i;

export function percentStorageByName(metric: string): PercentStorage {
  if (isGrowthAdjPlain(metric)) return null; // PEG / growth-fit z / %ile: plain numbers despite "growth" in the name
  if (/Δ\s*bps\b/i.test(metric)) return "bps";
  if (/Δ\s*pts\b/i.test(metric)) return "points";
  if (DIV_SPREADS.includes(metric)) return "points";
  if (/^seasonal (avg return|win %) /i.test(metric) || /^Regime edge /.test(metric)) return "points";
  if (metric.includes("Chg%") || metric.includes("Interest%") || /^SI Δ /.test(metric)
    || metric.includes("@Issue vs Cons%") || isHVMetric(metric) || /^Return on /i.test(metric)) return "points";
  if (/\b(YoY|QoQ|2Y)\s*%$/.test(metric)) return "points"; // fundamental transforms, already in percent
  if (DECIMAL_PERCENT.has(metric)) return "decimal";
  if (/growth\b/i.test(metric) || /\byield\b/i.test(metric) || /\bpayout\b/i.test(metric) || /cap\s*rate/i.test(metric)
    || /%\s*off\b/i.test(metric) || /%\s*change/i.test(metric) || metric === "Bull%" || metric === "Bear%"
    || /^FCF\/P\b/.test(metric) || metric.startsWith("Guidance vs consensus - ") || / vs initial( guidance)? %/.test(metric)) {
    // A macro yield ("10Y Treasury yield") is in points even though it says "yield".
    return MACRO_POINTS_RE.test(metric) ? "points" : "decimal";
  }
  if (MACRO_POINTS_RE.test(metric)) return "points";
  return null;
}

function percentStorageOf(metric: string, opts?: ChangeOpts): PercentStorage {
  const o = opts?.percentStorage?.(metric);
  return o !== undefined ? o : percentStorageByName(metric);
}

/** Series that can sit at or below zero: spreads, revisions, curves, growth rates, surprises. */
export function canBeNonPositive(metric: string): boolean {
  return /spread|revision|\brev\b|surprise|\b2s10s\b|\bcurve\b|\s[-−]\s|growth\b|\bchg\b|chg%|Δ|\bdelta\b|\b(yoy|qoq)\b|% off\b|vs cons|vs initial|guidance vs|\bedge\b|momentum|net debt|\bfcf\b|free cash flow|operating income|\beps\b(?!.*\/)/i.test(metric)
    && !/^p\s*\/|^ev\s*\//i.test(metric);
}

/**
 * Default change mode: price and multiples → pct; percent metrics → level (bp);
 * series that can be ≤ 0 → level. `values` (optional) settles the ≤ 0 question
 * from the data: any value ≤ 0 → level.
 */
export function defaultChangeMode(metric: string | null | undefined, opts?: ChangeOpts & { values?: ArrayLike<number> }): ChangeMode {
  if (isPriceMetric(metric)) return "pct";
  const m = String(metric);
  if (percentStorageOf(m, opts)) return "level";
  if (canBeNonPositive(m)) return "level";
  const vals = opts?.values;
  if (vals) for (let i = 0; i < vals.length; i++) if (Number.isFinite(vals[i]) && vals[i] <= 0) return "level";
  return "pct";
}

/** Resolve the mode (explicit or default) and the level unit / scale. Price is always pct. */
export function changeSpec(metric: string | null | undefined, mode?: ChangeMode, opts?: ChangeOpts & { values?: ArrayLike<number> }): ChangeSpec {
  if (isPriceMetric(metric)) return PRICE_CHANGE;
  const m = String(metric);
  const md = mode ?? defaultChangeMode(m, opts);
  if (md === "pct") return { mode: "pct", scale: 1, unit: "%" };
  const st = percentStorageOf(m, opts);
  const pp = opts?.percentUnit === "pp";
  if (st === "points") return pp ? { mode: "level", scale: 1, unit: "pp" } : { mode: "level", scale: 100, unit: "bp" };
  if (st === "decimal") return pp ? { mode: "level", scale: 100, unit: "pp" } : { mode: "level", scale: 10000, unit: "bp" };
  if (st === "bps") return pp ? { mode: "level", scale: 0.01, unit: "pp" } : { mode: "level", scale: 1, unit: "bp" };
  return { mode: "level", scale: 1, unit: "" };
}

/** Header unit for a metric in a mode: "%" | "bp" | "pp" | "". */
export function changeUnit(metric: string | null | undefined, mode?: ChangeMode, opts?: ChangeOpts): ChangeUnitLabel {
  return changeSpec(metric, mode, opts).unit;
}

/** The macro-regimes vocabulary for the same unit ("%" → "%chg"); null for a raw-unit level change. */
export function toMacroChangeUnit(u: ChangeUnitLabel): ChangeUnit | null {
  return u === "%" ? "%chg" : u === "bp" ? "bp" : u === "pp" ? "pp" : null;
}

/**
 * Change from `a` to `b`. pct: ((b − a) / a) × 100, null when a ≤ 0 (undefined);
 * level: (b − a) × scale. null when either side is missing or not finite.
 * The pct arithmetic is exactly the expression the price routes used.
 */
export function changeOf(a: number | null | undefined, b: number | null | undefined, mode: ChangeMode = "pct", scale = 1): number | null {
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (mode === "pct") {
    if (a <= 0) return null;
    return ((b - a) / a) * 100;
  }
  return (b - a) * scale;
}

/** changeOf with a resolved spec. */
export const changeBy = (a: number | null | undefined, b: number | null | undefined, cs: ChangeSpec): number | null =>
  changeOf(a, b, cs.mode, cs.scale);

/**
 * Carry a sparse {time, value} metric forward onto `dates` (sorted YYYY-MM-DD),
 * as of the metric's own date: a value printed on day d is first usable on the
 * first date ≥ d + `lagDays` (a macro release lag), never earlier — so no future
 * value leaks backwards. A value more than `maxLag` bars old goes null instead of
 * passing a stale print off as current. (Moved here from lib/universalSweep's
 * alignMetricToDates, which now calls this with lagDays = 0.)
 */
export function carryForwardOntoDates(
  pts: ReadonlyArray<{ time: string; value: number }>,
  dates: readonly string[],
  maxLag = Infinity,
  lagDays = 0,
): (number | null)[] {
  const out: (number | null)[] = new Array(dates.length).fill(null);
  if (pts.length === 0) return out;
  const shift = (t: string): string => {
    if (!lagDays) return t;
    const d = new Date(t.slice(0, 10) + "T00:00:00Z");
    if (!Number.isFinite(d.getTime())) return t;
    d.setUTCDate(d.getUTCDate() + lagDays);
    return d.toISOString().slice(0, 10);
  };
  const sorted = (lagDays ? pts.map((p) => ({ time: shift(p.time), value: p.value })) : [...pts]).sort((a, b) => (a.time < b.time ? -1 : 1));
  let p = 0;
  let last: number | null = null;
  let lastIdx = -1;
  for (let i = 0; i < dates.length; i++) {
    while (p < sorted.length && sorted[p].time <= dates[i]) {
      if (Number.isFinite(sorted[p].value)) { last = sorted[p].value; lastIdx = i; }
      p++;
    }
    out[i] = i - lastIdx <= maxLag ? last : null;
  }
  return out;
}
