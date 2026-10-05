// One-time migrations for user-saved numeric thresholds when a metric's
// DISPLAY units change (stored data is untouched; only what the user sees and
// types against moves).
//
// v2 (2026-10-05): two decimal-stored families started displaying ×100 with a
// "%" suffix (dataService isDecimalPercentMetric):
//   • "FCF/P …"                    0.042  → 4.20%
//   • "Guidance vs consensus - …"  -0.0496 → -4.96%
// A filter / threshold / reference line typed before that ("> 0.03") is now
// 100× too small. ("Return on …" only gained a "%" suffix — numbers unchanged,
// nothing to migrate.)
//
// Stores carry a version stamp; a record WITHOUT one predates v2 and is
// migrated once on load, then stamped. Keep this file free of `@/` imports so
// it stays testable with plain tsx.

export const UNITS_VERSION = 2;

/** True when a saved record (its stamp) predates the current display units. */
export function needsUnitsMigration(stamp: unknown): boolean {
  const v = typeof stamp === "number" ? stamp : typeof stamp === "string" ? Number(stamp) : NaN;
  return !(Number.isFinite(v) && v >= UNITS_VERSION);
}

/** True for metrics whose display units changed in v2 (now shown ×100). Must
 *  mirror dataService's percent rules: names that were already percent-scaled
 *  (or percent-stored) before the change are excluded. */
export function metricUnitsChanged(metric: unknown): boolean {
  if (typeof metric !== "string") return false;
  const m = metric.trim();
  if (!(/^FCF\/P\b/.test(m) || m.startsWith("Guidance vs consensus - "))) return false;
  // Percent-stored names (suffix only, never rescaled) — unchanged.
  if (m.startsWith("Fund: ") || /Chg%|Interest%|@Issue vs Cons%/.test(m) || /^Return on /i.test(m)) return false;
  // Already ×100 under the pre-v2 rules — unchanged.
  if (/growth\b|\byield\b|\bpayout\b|cap\s*rate|%\s*off\b|%\s*change/i.test(m)) return false;
  return true;
}

/** Display-unit factor between the pre-v2 and v2 value of `metric` (100 or 1). */
export function unitsFactor(metric: unknown): number {
  return metricUnitsChanged(metric) ? 100 : 1;
}

// ×100 without float noise (0.042*100 → 4.2, not 4.200000000000001).
const scale = (n: number, f: number) => Number((n * f).toPrecision(12));

/** A pre-v2 numeric threshold on `metric`, in v2 display units. Non-finite
 *  values pass through. */
export function migrateThreshold(value: number, metric: unknown): number {
  const f = unitsFactor(metric);
  return f === 1 || !Number.isFinite(value) ? value : scale(value, f);
}

/** A pre-v2 threshold kept as a STRING (an input box: "0.04", "" = unset).
 *  Unparseable / empty strings pass through. `log10` = the value is on a
 *  log10 axis, where ×100 is +2. */
export function migrateThresholdString(value: string, metric: unknown, opts: { log10?: boolean } = {}): string {
  const f = unitsFactor(metric);
  if (f === 1 || typeof value !== "string" || value.trim() === "") return value;
  const n = Number(value.trim());
  if (!Number.isFinite(n)) return value;
  return String(opts.log10 ? Number((n + Math.log10(f)).toPrecision(12)) : scale(n, f));
}

/**
 * A pre-v2 column-filter expression (lib/columnFilters num grammar: ">0.03",
 * "0.02-0.05", "-0.05..-0.01", "|>0.02|", "=0", "0.03", "blank", "!blank",
 * K/M/B/T suffixes, "%"/"$" ignored) rescaled into v2 units by multiplying every
 * number literal; operators, signs, range separators and suffixes are kept.
 * Expressions it can't rewrite safely (exponent or leading-dot literals) are
 * returned unchanged, as is everything for a metric whose units didn't change.
 */
export function migrateNumericExpr(expr: string, metric: unknown): string {
  const f = unitsFactor(metric);
  if (f === 1 || typeof expr !== "string") return expr;
  // Commas are ignored by the parser (thousands separators) — drop them so
  // "1,000" is one literal, not two.
  const s = expr.replace(/,/g, "");
  if (/\d[eE][-+]?\d/.test(s) || /(^|[^\d.])\.\d/.test(s)) return expr;
  return s.replace(/\d+(?:\.\d+)?/g, (lit) => String(scale(parseFloat(lit), f)));
}
