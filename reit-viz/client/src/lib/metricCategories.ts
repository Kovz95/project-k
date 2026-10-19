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
  "Fundamentals (Reported)",
  "Fundamentals (Growth)",
  "Fundamentals (TTM & Multiples)",
  "Fundamentals (Period-End)",
  "Reported (LTM / FY0)",
  "REIT / NAV & Leverage",
  "Returns & Book Value",
  "Banks",
  "Insurance",
  "Dividends",
  "Price Performance",
  "Ratings & Sentiment",
  "Volatility",
  "Other",
] as const;

// Client-derived metrics that are computed in the app rather than parsed from the
// workbook — always offered alongside the data-backed metrics.
export const DERIVED_METRICS = [
  "EPS (Default)", "EPS FY1 (Default)",
  "EPS Growth (Default)", "EPS Growth FY1 (Default)",
  "Volume",
  "SI Δ Last Report", "SI Δ 1M", "SI Δ 3M", "SI Δ 6M",
  // Realized vol + Volume alias are resolved in shared/derivedMetrics.ts.
  "HV 30D", "HV 60D", "HV 90D", "HV 180D",
  // Guidance vs consensus frozen at each issuance/revision print
  "FFO Guidance @Issue vs Cons%", "AFFO Guidance @Issue vs Cons%",
  "EBITDA Guidance @Issue vs Cons%", "EPS Guidance @Issue vs Cons%",
  "Sales Guidance @Issue vs Cons%",
];

// A metric no loaded ticker backs (no stored rows, no derivable sources — e.g.
// Implied Cap Rate before a cap-rate upload) is hidden from pickers, presets
// and columns instead of plotting blank. See docs/series-availability-plan.md.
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
  // Uploaded historical actuals ("Fund: <name> (Q)" report-date stamped,
  // "Fund: <name> (Q PE)" period-end stamped) and their at-ingest derived
  // series — must precede the generic growth/valuation/yield rules so e.g.
  // "Fund: FFO Growth (Q)" stays here. Order within the block: PE twins
  // first (any suffix), then derived families, then raw prints as catch-all.
  ["Fundamentals (Period-End)", (m) => /^fund: .*\bPE\)$/i.test(m)],
  ["Fundamentals (Growth)", (m) => /^fund: /i.test(m) && / (YoY%|Accel|Surprise%|2Y Stack%|3Y Stack%) \(/.test(m)],
  ["Fundamentals (TTM & Multiples)", (m) => /^fund: /i.test(m) && / (TTM|P\/TTM) \(/.test(m)],
  ["Fundamentals (Reported)", (m) => /^fund: /i.test(m)],
  ["Price", (m) => ["close", "open", "high", "low"].includes(m)],
  ["Volume & Liquidity", (m) => /\bvolume\b|avg daily/i.test(m)],
  ["Ratings & Sentiment", (m) => /ratings|\bbull\b|\bbear\b|short interest|^si /i.test(m)],
  ["Volatility", (m) => /^hv\b|^hvol\b/i.test(m)],
  ["Price Performance", (m) => /price chg|off 52wk|52wk (high|low)/i.test(m)],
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
  ["Dividends", (m) => /dividend/i.test(m)],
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

/** Map a metric name to its display category (rule order = precedence). */
export function categorizeMetric(name: string): string {
  for (const [cat, test] of RULES) {
    if (test(name)) return cat;
  }
  return "Other";
}

const _orderIndex = new Map<string, number>(CATEGORY_ORDER.map((c, i) => [c, i]));

/**
 * Group a flat list of available metric names into ordered, labeled categories.
 * Empty categories are omitted; metrics within a category are sorted A→Z.
 */
export function groupMetricsByCategory(
  metrics: string[],
): Array<{ category: string; metrics: string[] }> {
  const map = new Map<string, string[]>();
  for (const m of metrics) {
    if (isMetricUnavailable(m)) continue;
    const c = categorizeMetric(m);
    if (!map.has(c)) map.set(c, []);
    map.get(c)!.push(m);
  }
  const cats = [...map.keys()].sort((a, b) => {
    const ia = _orderIndex.has(a) ? _orderIndex.get(a)! : CATEGORY_ORDER.length - 1;
    const ib = _orderIndex.has(b) ? _orderIndex.get(b)! : CATEGORY_ORDER.length - 1;
    return ia - ib || a.localeCompare(b);
  });
  return cats.map((category) => ({
    category,
    metrics: map.get(category)!.sort((a, b) => a.localeCompare(b)),
  }));
}

/** Convenience: a category->metrics object (insertion order preserved) for callers that want a Record. */
export function groupMetricsRecord(metrics: string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const { category, metrics: ms } of groupMetricsByCategory(metrics)) {
    out[category] = ms;
  }
  return out;
}
