/**
 * Metrics offered in every picker that are NOT workbook rows: they are derived
 * from parsed series on read. Shared by the client raw-data view
 * (dataService.ts lazyRaw) and the server batch endpoints (routes.ts) so both
 * sides resolve the same names to the same numbers.
 */

import { parseTransformName, isTransformName, companionSeriesName, computeTransform } from "./fundamentalTransforms";

/** Realized (historical) volatility: annualized stdev of daily log returns of
 *  `close` over a trailing window of N trading days, in PERCENT (25 = 25%). */
export const HV_WINDOWS: Record<string, number> = {
  "HV 30D": 30,
  "HV 60D": 60,
  "HV 90D": 90,
  "HV 180D": 180,
};

/** Picker names that read another stored series verbatim. */
export const METRIC_ALIASES: Record<string, string> = {
  "Volume": "Volume (shares)",
  // Optimizer / screener lists use the capitalized name; the workbook row is
  // "Implied cap rate" (the capitalized name loaded nothing before).
  "Implied Cap Rate": "Implied cap rate",
};

/** num ÷ den − 1 (growth) or num ÷ den (ratio), den forward-filled onto num's
 *  dates; skipped where den ≤ 0. DECIMAL, like the stored growth/payout rows.
 *  `invert` emits den ÷ num instead — used for earnings yields, which iterate
 *  on PRICE dates (num = close) with the per-share estimate forward-filled. */
export const RATIO_METRICS: Record<string, { num: string; den: string; minus1: boolean; invert?: boolean }> = {
  "Dividend / AFFO payout": { num: "Dividend", den: "AFFO FY1", minus1: false },
  // Earnings yields (no workbook row exists for any ticker): estimate ÷ price.
  "FFO Yield FY1":  { num: "close", den: "FFO FY1",  minus1: false, invert: true },
  "AFFO Yield FY1": { num: "close", den: "AFFO FY1", minus1: false, invert: true },
  "FFO Yield LTM":  { num: "close", den: "FFO LTM",  minus1: false, invert: true },
  "FFO Yield FY2":  { num: "close", den: "FFO FY2",  minus1: false, invert: true },
  "AFFO Yield LTM": { num: "close", den: "AFFO LTM", minus1: false, invert: true },
  "AFFO Yield FY2": { num: "close", den: "AFFO FY2", minus1: false, invert: true },
  // Sell-side stance as a share (0..1): Buy ÷ Total — the ratings-delta judge's series (Pair Rank composite plan C5).
  "Buy ratings share": { num: "Buy Ratings", den: "Total ratings", minus1: false },
};

/** Trailing change of a stored series vs ~1 year (252 trading days) earlier, DECIMAL. */
export const YOY_METRICS: Record<string, string> = {
  "Sales LTM YoY%": "Sales LTM",
};

export function isHVMetric(metric: string): boolean {
  return metric in HV_WINDOWS;
}

/** True when `metric` is resolved by derivedPairs() rather than stored. */
export function isDerivedSeriesMetric(metric: string): boolean {
  return metric in HV_WINDOWS || metric in METRIC_ALIASES || metric in RATIO_METRICS || metric in YOY_METRICS
    || isTransformName(metric);
}

// ── Freshness (docs/series-availability-plan.md) ──
// A value counts as CURRENT at a date only if its last data point is at most
// this many trading days earlier: ~3 months for daily series, ~18 months for
// event series that print rarely (guidance). Older
// values are stale — pickers hide them and as-of lookups return nothing
// instead of passing a years-old number off as today's.
export function maxStaleLag(metric: string): number {
  // Parsed fundamentals ("<row> (Q)" / "(FY)") and their transforms print
  // once a quarter or once a year: an 18-month window keeps an annual series
  // current between prints.
  return /guidance|@Issue/i.test(metric) || /\((Q|FY)\)( |$)/.test(metric) ? 378 : 63;
}

/** True when a value stamped at `valueIdx` is still current at `targetIdx`. */
export function isFreshAt(metric: string, valueIdx: number, targetIdx: number): boolean {
  return targetIdx - valueIdx <= maxStaleLag(metric);
}

/** Retired metric names → their current equivalent (saved layouts, presets,
 *  filters keep loading after a rename). */
export const RENAMED_METRICS: Record<string, string> = {
  "HVOL 30D": "HV 30D",
  "HVOL 60D": "HV 60D",
  "HVOL 90D": "HV 90D",
  "HVOL 180D": "HV 180D",
  "EBITDA FY2 Growth%": "FY2 EBITDA Growth",
  "EBITDA Fwd Growth%": "FY1 EBITDA Growth",
  "FY2 Sales Growth": "Sales growth (FY2)",
  "SI Δ 1W": "SI Δ Last Report", // now counted in exchange reports (shared/siDelta.ts)
};

/** Stored series `metric` is computed from, or null when it isn't derived here. */
export function derivedSeriesSources(metric: string): string[] | null {
  if (metric in HV_WINDOWS) return ["close"];
  // Client-built event series (reit-viz/client/src/lib/eventSeries.ts): the name's prints on its closes.
  if (metric === "Earnings drift (decayed)") return ["close"];
  // Client-built dividend spreads vs Treasuries (reit-viz/client/src/lib/divSpreadSeries.ts).
  if (metric === "Dividend Yield − 10Y Treasury" || metric === "Dividend Yield − 2Y Treasury") return ["Dividend Yield"];
  if (metric in METRIC_ALIASES) return [METRIC_ALIASES[metric]];
  const r = RATIO_METRICS[metric];
  if (r) return [r.num, r.den];
  if (metric in YOY_METRICS) return [YOY_METRICS[metric]];
  const t = parseTransformName(metric);
  if (t) return [t.base, companionSeriesName(t.cadence)];
  return null;
}

/** True when `metric` is backed: stored (per `has`) or derived from series that
 *  are all stored. For availability checks over a set of stored metric names. */
export function isMetricBacked(metric: string, has: (stored: string) => boolean): boolean {
  if (has(metric)) return true;
  const src = derivedSeriesSources(metric);
  return !!src && src.every(has);
}

export const DERIVED_SERIES_NAMES = [
  ...Object.keys(HV_WINDOWS), ...Object.keys(METRIC_ALIASES),
  ...Object.keys(RATIO_METRICS), ...Object.keys(YOY_METRICS),
];

function ratioPairs(num: [number, number][], den: [number, number][], minus1: boolean, invert = false): [number, number][] {
  const out: [number, number][] = [];
  let j = 0, d: number | null = null;
  for (const [idx, n] of num) {
    while (j < den.length && den[j][0] <= idx) d = den[j++][1];
    if (invert) {
      // den ÷ num (e.g. FFO ÷ price); a negative estimate gives a negative yield.
      if (d !== null && Number.isFinite(d) && n > 0) out.push([idx, d / n]);
    } else if (d !== null && d > 0 && Number.isFinite(n)) out.push([idx, minus1 ? n / d - 1 : n / d]);
  }
  return out;
}

function yoyPairs(series: [number, number][], lag = 252): [number, number][] {
  const out: [number, number][] = [];
  let j = 0, past: number | null = null;
  for (const [idx, v] of series) {
    while (j < series.length && series[j][0] <= idx - lag) past = series[j++][1];
    if (past !== null && past > 0 && Number.isFinite(v)) out.push([idx, v / past - 1]);
  }
  return out;
}

/**
 * Rolling realized vol from [dateIdx, close] pairs sorted by dateIdx. A value
 * is emitted at each close that ends a full window of `window` returns.
 * Non-positive closes break the return chain (no log return across them).
 */
export function computeHVPairs(closes: [number, number][], window: number): [number, number][] {
  const out: [number, number][] = [];
  const rets: number[] = [];
  let sum = 0, sumSq = 0;
  let prev: number | null = null;
  for (const [idx, c] of closes) {
    if (!(c > 0) || !Number.isFinite(c)) { prev = null; continue; }
    if (prev !== null) {
      const r = Math.log(c / prev);
      rets.push(r);
      sum += r; sumSq += r * r;
      if (rets.length > window) {
        const old = rets[rets.length - 1 - window];
        sum -= old; sumSq -= old * old;
      }
      if (rets.length >= window) {
        const mean = sum / window;
        const variance = Math.max(0, (sumSq - window * mean * mean) / (window - 1));
        out.push([idx, Math.sqrt(variance * 252) * 100]);
      }
    }
    prev = c;
  }
  return out;
}

/**
 * Resolve a derived metric from a ticker's stored series. `get` returns the
 * sorted [dateIdx, value] pairs for a stored metric (or undefined). Returns
 * undefined when `metric` isn't derived or its source series is missing.
 */
export function derivedPairs(
  metric: string,
  get: (stored: string) => [number, number][] | undefined,
  // Fundamental transforms need to know whether the base row is a percent
  // (fraction-stored) so Δpts comes out in percentage points. Callers with a
  // metric catalog pass the lookup; without it Δpts is in raw stored units.
  opts?: { isPercentUnit?: (base: string) => boolean },
): [number, number][] | undefined {
  const alias = METRIC_ALIASES[metric];
  if (alias) return get(alias);
  const t = parseTransformName(metric);
  if (t) {
    const base = get(t.base), period = get(companionSeriesName(t.cadence));
    if (!base?.length || !period?.length) return undefined;
    const r = computeTransform(base, period, t.comparator, t.output, !!opts?.isPercentUnit?.(t.base));
    return r.length ? r : undefined;
  }
  const window = HV_WINDOWS[metric];
  if (window) {
    const closes = get("close");
    if (!closes?.length) return undefined;
    const hv = computeHVPairs(closes, window);
    return hv.length ? hv : undefined;
  }
  const ratio = RATIO_METRICS[metric];
  if (ratio) {
    const num = get(ratio.num), den = get(ratio.den);
    if (!num?.length || !den?.length) return undefined;
    const r = ratioPairs(num, den, ratio.minus1, ratio.invert);
    return r.length ? r : undefined;
  }
  const yoySrc = YOY_METRICS[metric];
  if (yoySrc) {
    const s = get(yoySrc);
    if (!s?.length) return undefined;
    const r = yoyPairs(s);
    return r.length ? r : undefined;
  }
  return undefined;
}
