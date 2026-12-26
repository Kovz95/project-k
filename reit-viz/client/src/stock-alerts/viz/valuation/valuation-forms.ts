// Add Alert's and the Scanner's Valuation category (docs/valuation-alerts-and-lists-plan.md V3, and V4 for a ratio),
// the pure part: which series a builder offers, and the settings "Add condition" saves. The expressions themselves are
// written in types.ts (valuationExpression), like every other category's. Tests: scripts/valuation-conditions.test.ts.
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
/** A ratio's valuation (V4): leg A's ÷ leg B's, each on its own close, so a pair reads a series both legs hold. */
export const VALUATION_RATIO = "on a ratio a valuation is the first leg's ÷ the second's: a series both legs hold";
/** The Scanner's pairs mode: the series picked must be held by both legs, else the pair is listed as not checked. */
export const VALUATION_PAIRS = "on a pair a valuation is the first leg's ÷ the second's: a pair whose legs don't both hold the series picked is listed as not checked";
/** A ratio group (every pair of a list of tickers): which legs hold which series isn't one pair's answer. */
export const VALUATION_RATIO_GROUP = "valuations are one pair's: pick the two tickers of a ratio, not a group";
/** Where no page says which names are the workbook's (a channel rule, the Stock Screener). */
export const VALUATION_NOWHERE = "valuations are the workbook's names, in Add Alert and the Scanner";
/** The REIT workbook's usual series, picked first when the name has it. */
export const DEFAULT_VALUATION_KEY = "p_ffo_fy1";

export const valuationNeedsValue = (type: string): boolean => /^val_(above|below|cross_above|cross_below)$/.test(type);
export const valuationReadsOwnHistory = (type: string): boolean => /^val_(z|pctile)_/.test(type);
export const VALUATION_YEARS = [1, 3, 5] as const;

/** What a symbol's workbook name holds (the server's valuation-keys answer, the fields this needs). */
export interface ValuationKeysOf {
  ticker: string | null;
  keys: ValuationKeyChoice[];
  reason?: string;
}

const LEG = ["first leg", "second leg"] as const;

/** A ratio's offer (V4): the series both legs' workbook names hold, named as the first leg names them. A leg that isn't
 *  a workbook name, or holds none of the other's, says so, naming the leg; a leg's note (its figures not yet at the
 *  alert app) is passed on with its leg named. */
export function pairValuationOffer(a: ValuationKeysOf, b: ValuationKeysOf, timeframe: string | undefined): ValuationOffer {
  const legs = [a, b];
  const notWorkbook = legs.map((l, i) => (l.ticker ? null : `the ${LEG[i]} isn't a workbook name (${l.reason ?? "valuations are the workbook's names"})`)).filter(Boolean);
  if (notWorkbook.length) return offerOnTimeframe({ keys: [], note: `${VALUATION_RATIO}; ${notWorkbook.join("; ")}`, timeframe }, timeframe);
  const inB = new Set(b.keys.map((k) => k.key));
  const keys = a.keys.filter((k) => inB.has(k.key));
  if (!keys.length) return offerOnTimeframe({ keys: [], note: `${VALUATION_RATIO}; the two legs hold no series in common`, timeframe }, timeframe);
  const notes = legs.map((l, i) => (l.reason ? `${LEG[i]}: ${l.reason}` : null)).filter(Boolean);
  return offerOnTimeframe({ keys, note: [VALUATION_RATIO, ...notes].join("; "), timeframe }, timeframe);
}

/** A query's state as an offer reads it: react-query's on the pages, one answer in the connector's list_indicators. */
export interface OfferAsk<T> {
  isLoading: boolean;
  error: unknown;
  data: T | null | undefined;
}

/** What the workbook holds (the server's workbook-valuations answer, the fields this needs). */
export interface WorkbookValuationsOf {
  names: number;
  keys: ValuationKeyChoice[];
  reason?: string;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Add Alert's offer (moved from valuation-offer.tsx's useNameValuationOffer as it stood): the series one alert
 *  symbol's workbook name holds, or for a ratio (s = its first leg, s2 its second) the series both legs hold (V4). A list
 *  of names has none, nor has a ratio group. */
export function nameValuationOffer(
  s: string,
  s2: string,
  o: { ratio: boolean; ratioGroup?: boolean; many: boolean; timeframe: string },
  q: OfferAsk<ValuationKeysOf>,
  q2: OfferAsk<ValuationKeysOf>,
): ValuationOffer {
  const tf = o.timeframe;
  if (o.ratio) {
    if (o.ratioGroup) return { keys: [], note: VALUATION_RATIO_GROUP, timeframe: tf };
    if (!s || !s2) return { keys: [], note: "pick both tickers of the ratio first: valuations are the workbook's names", timeframe: tf };
    if (q.isLoading || q2.isLoading) return { keys: [], loading: true, timeframe: tf };
    if (q.error || !q.data || q2.error || !q2.data) return { keys: [], note: `couldn't find the legs' valuation series: ${errText(q.error ?? q2.error)}`, timeframe: tf };
    return pairValuationOffer(q.data, q2.data, tf);
  }
  if (o.many) return { keys: [], note: "valuations are one workbook name's: pick a single ticker", timeframe: tf };
  if (!s) return { keys: [], note: "pick a ticker first: valuations are the workbook's names", timeframe: tf };
  if (q.isLoading) return { keys: [], loading: true, timeframe: tf };
  if (q.error || !q.data) return { keys: [], note: `couldn't find this name's valuation series: ${errText(q.error)}`, timeframe: tf };
  return offerOnTimeframe({ keys: q.data.keys, note: q.data.reason, timeframe: tf }, tf);
}

/** The Scanner's offer (moved from useWorkbookValuationOffer as it stood): every series any workbook name holds. */
export function workbookValuationOffer(o: { pairs: boolean; timeframe: string }, q: OfferAsk<WorkbookValuationsOf>): ValuationOffer {
  const tf = o.timeframe;
  if (q.isLoading) return { keys: [], loading: true, timeframe: tf };
  if (q.error || !q.data) return { keys: [], note: `couldn't find the workbook's valuation series: ${errText(q.error)}`, timeframe: tf };
  const d = q.data;
  const note = d.reason ?? (o.pairs ? `the workbook's ${d.names} names; ${VALUATION_PAIRS}` : `the workbook's ${d.names} names: one without the series picked is listed as not checked`);
  return offerOnTimeframe({ keys: d.keys, note, timeframe: tf }, tf);
}

/** What Open in Charts says of a ratio's valuation conditions (V4): Charts' pair view takes no metric panes (its research
 *  view draws the price ratio alone), so neither leg's series goes beside it. */
export function ratioValuationNotDrawn(keys: readonly string[]): string {
  return `the pair's valuation, ${keys.join(", ")} (the first leg's ÷ the second's: Charts draws the pair's price ratio only)`;
}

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
