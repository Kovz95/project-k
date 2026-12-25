// Add Alert's and the Scanner's Valuation category (docs/valuation-alerts-and-lists-plan.md V3), the pure part: which
// series a builder offers, and the settings "Add condition" saves. The expressions themselves are written in
// types.ts (valuationExpression), like every other category's. Tests: scripts/valuation-conditions.test.ts.
import { valuationBarsPerYear, type ConditionParams } from "@/stock-alerts/app/alerts/add/_components/types";

/** One series a builder offers: the engine's key, viz's name for it, and how many workbook names hold it (the
 *  Scanner's list of every name's keys). */
export interface ValuationKeyChoice {
  key: string;
  label: string;
  kind: string;
  names?: number;
}

/** What the builder offers in the Valuation category: the series, or why there are none. */
export interface ValuationOffer {
  keys: ValuationKeyChoice[];
  /** Why there are no keys, or a note to show above them. */
  note?: string;
  /** The alert's (or the group's) timeframe: "1d", "1wk", "1mo", "1h". */
  timeframe?: string;
  loading?: boolean;
}

/** The engine's own reasons (stockalert/indicator/valuation.go). */
export const VALUATION_HOURLY = "valuations are daily: use a daily, weekly or monthly alert";
export const VALUATION_RATIO = "a ratio has no valuation";
/** Where no page says which names are the workbook's (a channel rule, the Stock Screener). */
export const VALUATION_NOWHERE = "valuations are the workbook's names, in Add Alert and the Scanner";
/** The REIT workbook's usual series, picked first when the name has it. */
export const DEFAULT_VALUATION_KEY = "p_ffo_fy1";

export const valuationNeedsValue = (type: string): boolean => /^val_(above|below|cross_above|cross_below)$/.test(type);
export const valuationReadsOwnHistory = (type: string): boolean => /^val_(z|pctile)_/.test(type);
export const VALUATION_YEARS = [1, 3, 5] as const;

/** Hourly bars have no valuation: the builder offers none there, with the engine's reason. */
export function offerOnTimeframe(offer: ValuationOffer, timeframe: string | undefined): ValuationOffer {
  const tf = timeframe ?? offer.timeframe;
  if (tf === "1h" || tf === "hourly") return { keys: [], note: VALUATION_HOURLY, timeframe: tf };
  return { ...offer, timeframe: tf };
}

/** The key the builder shows: the one picked if offered, else P/FFO (FY1), else the first. */
export function pickValuationKey(keys: readonly ValuationKeyChoice[], picked: string | undefined): ValuationKeyChoice | undefined {
  return keys.find((k) => k.key === picked) ?? keys.find((k) => k.key === DEFAULT_VALUATION_KEY) ?? keys[0];
}

/** The own history's bars: the years picked on the timeframe's bars (a daily year is 252 bars, weekly 52, monthly 12). */
export const valuationLookback = (years: number, timeframe: string | undefined): number => Math.round(years * valuationBarsPerYear(timeframe));

/** What "Add condition" saves for a valuation form, or why it can't yet: the key the builder shows (and its name, for
 *  the alert's), the own history in the timeframe's bars, and a typed value where the form compares with one. */
export function valuationAddParams(type: string, params: ConditionParams, offer: ValuationOffer | null): { params: ConditionParams } | { why: string } {
  if (!offer) return { why: VALUATION_NOWHERE };
  if (offer.loading) return { why: "finding which valuation series this name has…" };
  const key = pickValuationKey(offer.keys, params.valKey);
  if (!key) return { why: offer.note ?? VALUATION_NOWHERE };
  if (!type) return { why: "pick a signal" };
  if (valuationNeedsValue(type) && (params.valValue == null || !Number.isFinite(params.valValue))) return { why: "type the value to compare with" };
  const p: ConditionParams = { ...params, valKey: key.key, valLabel: key.label };
  if (valuationReadsOwnHistory(type)) {
    p.valYears = params.valYears ?? 3;
    p.valLookback = valuationLookback(p.valYears, offer.timeframe);
  }
  return { params: p };
}
