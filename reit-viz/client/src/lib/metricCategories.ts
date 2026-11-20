/**
 * Shared metric categorization for every metric dropdown/picker in the app.
 *
 * The set of available metrics is data-driven (the workbook parser captures
 * whatever rows exist — see scripts/parse-workbook.py), so categorization is
 * RULE-BASED rather than a hand-maintained list: any new metric auto-lands in a
 * sensible group, and anything unrecognized falls through to "Other" (never
 * hidden). Use groupMetricsByCategory() to turn a flat list of available metric
 * names into ordered, labeled groups for rendering.
 */

import { isMetricBackedInUniverse } from "@/lib/dataService";
import { fundamentalInfo, catalogCategoryLabel, catalogGroupOrder, getShowTransforms, ttmEligible } from "@/lib/metricCatalog";
import { transformVariants, parseTransformName } from "@shared/fundamentalTransforms";
import { REPORTED_DERIVED_NAMES } from "@shared/derivedMetrics";
import { SEASONAL_METRIC_NAMES } from "@shared/seasonalRank";
import { REGIME_METRIC_NAMES } from "@shared/macroRegimes";

// Display order of categories. Anything a rule emits that isn't here (shouldn't
// happen) is appended after, before "Other".
export const CATEGORY_ORDER = [
  "Default",
  "Price",
  "Volume & Liquidity",
  "Valuation",
  "Valuation (Bloomberg adj. EPS / EV)",
  "Yields",
  "Growth",
  "Estimates (FY1/FY2)",
  "Estimates (Next Qtr)",
  "Guidance",
  "Reported (LTM / FY0)",
  "Reported (cross-company)",
  "REIT / NAV & Leverage",
  "Returns & Book Value",
  "Banks",
  "Insurance",
  "Dividends",
  "Price Performance",
  "Seasonality",
  "Ratings & Sentiment",
  "Volatility",
  "Other",
] as const;

// Client-derived metrics that are computed in the app rather than parsed from the
// workbook — always offered alongside the data-backed metrics.
export const DERIVED_METRICS = [
  // Growth-adjusted valuation on NTM estimates (shared/growthAdjusted, frequency plan Part B V1).
  "PEG (P/FFO, NTM)", "PEG (P/AFFO, NTM)", "FFO yield + growth (NTM)", "AFFO yield + growth (NTM)",
  "P/FFO vs own growth fit z (NTM)", "P/AFFO vs own growth fit z (NTM)",
  "P/FFO %ile at similar growth (NTM)", "P/AFFO %ile at similar growth (NTM)",
  "EPS (Default)", "EPS FY1 (Default)",
  "EPS Growth (Default)", "EPS Growth FY1 (Default)",
  "Volume",
  "SI Δ Last Report", "SI Δ 1M", "SI Δ 3M", "SI Δ 6M",
  // Realized vol + Volume alias are resolved in shared/derivedMetrics.ts.
  "HV 30D", "HV 60D", "HV 90D", "HV 180D",
  // Weekly / monthly-return vol + 12-1 momentum (shared/derivedMetrics, frequency plan F3 #8).
  "HV 52W", "HV 36M", "12-1M Price Chg%",
  // Pair Rank events & flow judges (composite plan C5): Buy ÷ Total ratings
  // (shared/derivedMetrics RATIO_METRICS) and the decayed earnings reaction
  // (lib/eventSeries).
  "Buy ratings share", "Earnings drift (decayed)",
  // Dividend yield − Treasury tenor (lib/divSpreadSeries) — the retired
  // /spread page as a metric (docs/dividend-spread-embed-plan.md).
  "Dividend Yield − 10Y Treasury", "Dividend Yield − 2Y Treasury",
  // Seasonal-rank point-in-time forecasts (lib/seasonalRankSeries, docs/seasonal-rank-plan.md).
  ...SEASONAL_METRIC_NAMES,
  // Regime edge per name (lib/regimeEdgeSeries, docs/macro-regimes-plan.md R5).
  ...REGIME_METRIC_NAMES,
  // Guidance vs consensus frozen at each issuance/revision print
  "FFO Guidance @Issue vs Cons%", "AFFO Guidance @Issue vs Cons%",
  "EBITDA Guidance @Issue vs Cons%", "EPS Guidance @Issue vs Cons%",
  "Sales Guidance @Issue vs Cons%",
  // Reported × market (shared/derivedMetrics REPORTED_RATIOS): P / reported FFO (TTM), reported yield / payout,
  // EV / reported EBITDA, implied FY1 growth — resolved per company through the concept map; hidden until a
  // company maps the legs (isMetricBackedInUniverse).
  // …and the guidance-walk series (REPORTED_GUIDANCE): guidance vs initial, actual vs initial guidance, raises YTD.
  ...REPORTED_DERIVED_NAMES,
];

// A metric no loaded ticker backs (no stored rows, no derivable sources — e.g.
// Implied Cap Rate when the workbook has no cap-rate row) is hidden from
// pickers, presets and columns instead of plotting blank. See
// docs/series-availability-plan.md.
export function isMetricUnavailable(metric: string): boolean {
  return !isMetricBackedInUniverse(metric);
}

/** True when every metric in `metrics` is available (for multi-metric presets). */
export function allMetricsAvailable(metrics: string[]): boolean {
  return !metrics.some(isMetricUnavailable);
}

// Ordered match rules — FIRST match wins, so order encodes precedence
// (e.g. "growth" before valuation; price multiples before their metric family).
const RULES: Array<[string, (m: string) => boolean]> = [
  // Pseudo-metrics resolved per ticker from the Universe-tab default-metric
  // rules — surfaced in their own section at the very top of every picker.
  ["Default", (m) => /\(Default\)$/.test(m)],
  ["Price", (m) => ["close", "open", "high", "low"].includes(m)],
  ["Volume & Liquidity", (m) => /\bvolume\b|avg daily/i.test(m)],
  ["Ratings & Sentiment", (m) => /ratings|\bbull\b|\bbear\b|short interest|^si |days to cover|shares short/i.test(m)],
  ["Volatility", (m) => /^hv\b|^hvol\b/i.test(m)],
  ["Price Performance", (m) => /^Regime edge /.test(m)],
  ["Seasonality", (m) => /^seasonal (edge|avg return|win %) /i.test(m)],
  ["Price Performance", (m) => /price chg|off 52wk|52wk (high|low)/i.test(m)],
  // Growth-adjusted valuation (shared/growthAdjusted): valuation readings, not growth rates.
  ["Valuation", (m) => /(yield \+ growth|own growth fit z|%ile at similar growth) \(ntm\)$/i.test(m)],
  ["Growth", (m) => /growth/i.test(m)],
  ["Guidance", (m) => /guidance/i.test(m)],
  // Bloomberg-calculated multiples on Bloomberg's OWN inputs — pe_ratio() on its
  // adjusted EPS, ev_to_ebitda() / ev_to_sales() on its own EV — so they don't
  // equal price ÷ the "EPS …" series (is_eps) or Enterprise Value ÷ EBITDA shown
  // here (PLD P/E FY1 29.3 vs 128.84 ÷ EPS FY1 3.49). Labelled so nobody expects
  // them to tie. (EV/EBITDA LTM and EV/S LTM do tie and stay under Valuation.)
  ["Valuation (Bloomberg adj. EPS / EV)", (m) =>
    /^p\/e (\(fy[012]\)|fy[12]|ltm)$/i.test(m) || /^ev\/(ebitda|s) (\(fy[012]\)|fy[12])$/i.test(m)],
  // Price/EV/FCF multiples (incl. P / NAV, P / EPRA, P / Tangible book) — keep all
  // "multiples" together under Valuation regardless of the underlying family.
  // Enterprise Value itself (the EV level behind the EV/ multiples) lives here too.
  ["Valuation", (m) =>
    /^p\s*\/|^ev\s*\/|^fcf\s*\/|\/ev\b|^p\/(b|fcf|ffo|affo|e|s)\b|peg|implied cap|^enterprise value$/i.test(m)],
  ["Yields", (m) => /yield/i.test(m)],
  ["Dividends", (m) => /dividend|payout/i.test(m)],
  ["Insurance", (m) => /combined ratio|loss ratio|expense ratio|premium|embedded value|solvency/i.test(m)],
  // Profitability and book value apply to every company, not just banks.
  ["Returns & Book Value", (m) => /tangible book|return on (equity|assets|tangible)|\brot(c)?e\b/i.test(m)],
  ["Banks", (m) =>
    /net interest|\bcet1\b|\bnpl\b|\bloan|\bdeposit|efficiency ratio|loan loss/i.test(m)],
  // NAV, leverage and (European names) EPRA measures.
  ["REIT / NAV & Leverage", (m) => /epra|\bnav\b|\bnoi\b|net operating income|net debt|gross asset|implied cap/i.test(m)],
  ["Estimates (Next Qtr)", (m) => /consensus nq|\(nq\)|\bnq\b/i.test(m)],
  ["Estimates (FY1/FY2)", (m) => /consensus fy[12]|\bfy[12]\b|\(fy[12]\)/i.test(m)],
  ["Reported (LTM / FY0)", (m) => /\bltm\b|\bfy0\b|\(fy0\)/i.test(m)],
];

/** Map a metric name to its display category (rule order = precedence).
 *  Parsed fundamentals (and their transforms) take the workbook's own
 *  "Category › Sub-category" from the metric catalog instead. */
export function categorizeMetric(name: string): string {
  const f = fundamentalInfo(name);
  if (f) return catalogCategoryLabel(f.entry);
  for (const [cat, test] of RULES) {
    if (test(name)) return cat;
  }
  return "Other";
}

const _orderIndex = new Map<string, number>(CATEGORY_ORDER.map((c, i) => [c, i]));
const OTHER_INDEX = CATEGORY_ORDER.length - 1;

/** Sort key of a group label: built-ins by CATEGORY_ORDER; catalog groups
 *  after them (workbook order), everything unknown just before "Other". */
function groupSortKey(label: string): [number, number, number] {
  const i = _orderIndex.get(label);
  if (i !== undefined) return [i, 0, 0];
  const cg = catalogGroupOrder(label);
  if (cg) return [OTHER_INDEX - 0.5, cg[0], cg[1]];
  return [OTHER_INDEX - 0.25, 0, 0];
}

/** Within a group: fundamentals in sheet order, each followed by its
 *  transforms in variant order; everything else A→Z. */
function metricSortKey(m: string): [number, number, string] {
  const f = fundamentalInfo(m);
  if (!f) return [Number.MAX_SAFE_INTEGER, 0, m];
  if (f.kind === "transform") return [f.entry.order, 1 + Math.max(0, transformVariants(f.base).indexOf(m)), m];
  return [f.entry.order, 0, m];
}

/** With "Show transforms" on, add the QoQ / YoY / 2Y × % / Δpts / Δbps
 *  variants of every fundamental in the list (docs/fundamentals-parser-plan.md). */
function withTransformVariants(metrics: string[]): string[] {
  if (!getShowTransforms()) return metrics;
  const out = [...metrics];
  const seen = new Set(metrics);
  for (const m of metrics) {
    if (fundamentalInfo(m)?.kind !== "fundamental") continue;
    const ttmOk = ttmEligible(m);
    for (const v of transformVariants(m)) {
      if (seen.has(v)) continue;
      if (!ttmOk && parseTransformName(v)?.ttm) continue; // TTM only for flow rows
      seen.add(v); out.push(v);
    }
  }
  return out;
}

/**
 * Group a flat list of available metric names into ordered, labeled categories.
 * Empty categories are omitted; metrics within a category are sorted A→Z
 * (parsed fundamentals keep their workbook row order, followed by their
 * transforms when "Show transforms" is on).
 */
export function groupMetricsByCategory(
  metrics: string[],
): Array<{ category: string; metrics: string[] }> {
  const map = new Map<string, string[]>();
  for (const m of withTransformVariants(metrics)) {
    if (isMetricUnavailable(m)) continue;
    const c = categorizeMetric(m);
    if (!map.has(c)) map.set(c, []);
    map.get(c)!.push(m);
  }
  const cats = [...map.keys()].sort((a, b) => {
    const ka = groupSortKey(a), kb = groupSortKey(b);
    return ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2] || a.localeCompare(b);
  });
  return cats.map((category) => ({
    category,
    metrics: map.get(category)!.sort((a, b) => {
      const ka = metricSortKey(a), kb = metricSortKey(b);
      return ka[0] - kb[0] || ka[1] - kb[1] || ka[2].localeCompare(kb[2]);
    }),
  }));
}

// ── Families: a coarse split ABOVE the categories ──
// Pickers that list hundreds of parsed-fundamental groups next to the price /
// multiple / estimate groups let the user scope the list to one family.
//   market       — anything that moves with the tape: price, volume, multiples,
//                  yields, performance, volatility, ratings/short interest
//   fundamental  — company reported / estimated figures: parsed workbook rows
//                  (and their transforms), estimates, guidance, reported LTM,
//                  growth, dividends, NAV / leverage, returns, bank & insurance
//                  rows, plus the per-ticker "(Default)" estimate pseudo-metrics
//   other        — whatever no rule recognised
export type MetricFamily = "market" | "fundamental" | "other";
export const METRIC_FAMILIES: Array<{ key: MetricFamily; label: string }> = [
  { key: "market", label: "Market" },
  { key: "fundamental", label: "Fundamentals" },
  { key: "other", label: "Other" },
];
const MARKET_CATEGORIES = new Set<string>([
  "Price",
  "Volume & Liquidity",
  "Valuation",
  "Valuation (Bloomberg adj. EPS / EV)",
  "Yields",
  "Price Performance",
  "Ratings & Sentiment",
  "Volatility",
]);
const FUNDAMENTAL_CATEGORIES = new Set<string>([
  "Default",
  "Growth",
  "Estimates (FY1/FY2)",
  "Estimates (Next Qtr)",
  "Guidance",
  "Reported (LTM / FY0)",
  "Reported (cross-company)",
  "REIT / NAV & Leverage",
  "Returns & Book Value",
  "Banks",
  "Insurance",
  "Dividends",
]);

/** Family of a picker group label (a CATEGORY_ORDER name or a catalog
 *  "TICKER › Category › Sub" label — every catalog group is fundamental). */
export function categoryFamily(category: string): MetricFamily {
  if (MARKET_CATEGORIES.has(category)) return "market";
  if (FUNDAMENTAL_CATEGORIES.has(category)) return "fundamental";
  if (category.includes(" › ") || catalogGroupOrder(category)) return "fundamental";
  return "other";
}

/** Family of a single metric name. */
export function metricFamily(name: string): MetricFamily {
  return categoryFamily(categorizeMetric(name));
}

/** Convenience: a category->metrics object (insertion order preserved) for callers that want a Record. */
export function groupMetricsRecord(metrics: string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const { category, metrics: ms } of groupMetricsByCategory(metrics)) {
    out[category] = ms;
  }
  return out;
}
