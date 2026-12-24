// Valuation series an alert can read (docs/valuation-alerts-and-lists-plan.md, V2 and decision V-C1): every stored
// series that moves with the close (shared/valuationRules.ts: price ÷ earnings, price ÷ other, yields), each under
// one engine key. viz sends the alert engine k for each day, and the engine's valuation(key='…') computes the series
// on its own bars from it:
//   a multiple (price ÷ x): k = close ÷ multiple (the held x per share), the engine's value close ÷ k;
//   a yield (x ÷ price):    k = yield × close (the held x per share),    the engine's value k ÷ close.
// EV series stay out (no share count, decided 2026-12-08), and so do the growth-adjusted series (shared/
// growthAdjusted.ts), which are worked out on read and don't move with the close alone.
import { isGrowthAdjMetric } from "./growthAdjusted";
import { classifyPriceSeries } from "./valuationRules";

export type ValuationKind = "per_close" | "over_close";

/** The engine's spelling of a key: lower-case words joined by "_". */
export const VALUATION_KEY_RE = /^[a-z0-9_]+$/;

/** How a series is sent, or null when an alert can't read it. */
export function valuationKind(name: string): ValuationKind | null {
  if (isGrowthAdjMetric(name.trim())) return null;
  const k = classifyPriceSeries(name);
  if (k === "price-earnings" || k === "price-other") return "per_close";
  if (k === "yield") return "over_close";
  return null;
}

/** A series' engine key ("P/FFO (FY1)" and "P/FFO FY1" → "p_ffo_fy1", "P / NAV" → "p_nav", "FCF/P (LTM)" →
 *  "fcf_p_ltm"), or null when an alert can't read it. The two data modes' spellings of one series differ only in
 *  brackets and spaces, so both give one key. */
export function valuationKey(name: string): string | null {
  if (!valuationKind(name)) return null;
  const key = name
    .trim()
    .toLowerCase()
    .replace(/%/g, " pct ")
    .replace(/\+/g, " plus ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return key && VALUATION_KEY_RE.test(key) ? key : null;
}

/** A key's series name as a label, from the names a ticker file holds (the first spelling found), else the key. */
export function valuationLabel(key: string, names: Iterable<string>): string {
  for (const n of names) if (valuationKey(n) === key) return n;
  return key;
}
