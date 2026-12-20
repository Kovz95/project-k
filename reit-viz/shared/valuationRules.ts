// How each stored daily series moves on a day the workbook doesn't have, when
// only the price is known (docs/live-valuation-plan.md §4.1). One list for the
// price extension's new days (server/priceTail.ts), the overlay's rescaled rows
// (server/priceOverlay.ts), the client's vendor-lag fill (lib/tickerData.ts)
// and Series Health's guard against names no rule covers.
//
// Estimates come only from the uploaded market workbook and are held between
// uploads, so a price ÷ estimate multiple on a new day is today's close ÷ the
// held estimate, which is v₀ × Pₜ / P₀. EV needs a share count and net debt
// the workbook doesn't give day by day, so EV series stay at their workbook
// value (empty on new days).
//
// Changing a rule changes the extension's output: bump RULES in
// server/priceExtension.ts so the next run rebuilds the tail, and update the
// pinned names in scripts/test-valuation-rules.ts.

export type PriceSeriesKind =
  /** open / high / low / close: the price itself. */
  | "ohlc"
  /** P/E, P/FFO, P/AFFO, P / EPRA Earnings, PEG: v₀ × Pₜ / P₀ (= today's close ÷ the held estimate). */
  | "price-earnings"
  /** Every other price multiple (P/S, P/B, P/TBV, P / NAV, P/FCF): v₀ × Pₜ / P₀. */
  | "price-other"
  /** Dividend / FFO / AFFO / Earnings / FCF yields, FCF/P: v₀ × P₀ / Pₜ. */
  | "yield"
  /** N-month price change, 52-week high / low and % off them: rebuilt from the bars. */
  | "price-stat"
  /** Enterprise Value and EV multiples: held at the workbook value (empty on new days). */
  | "held-ev"
  /** Volumes and historical volatility: empty on new days (they need full bars and volume). */
  | "volume"
  /** Everything else (estimates, guidance, ratings, short interest …): carried at the last workbook value if daily. */
  | "carry";

const OHLC = new Set(["open", "high", "low", "close"]);
/** "1M Price Chg%", "1Y Price Chg%": N months / years. */
export const PRICE_CHG_RE = /^(\d+)([MY]) Price Chg%$/;
export const PRICE_STATS = new Set(["52wk High", "52wk Low", "% off 52wk High", "% off 52wk Low"]);
// "EV/EBITDA FY2", "EV / Reported EBITDA (TTM)", "FCF/EV (LTM)", "Enterprise Value"
const HELD_EV = /^(EV\s*\/|Enterprise Value)|\/\s*EV\b/i;
// "3M Avg Daily Volume (shares)", "Dollar Volume ($)", "Volume (shares)", "HV 30D"
const VOLUME = /^(\d+M Avg Daily|Dollar Volume|Volume|HV )/i;
/** A name's daily volume, under each spelling a workbook gives it (shares, never scaled with the price). A workbook
 *  name rebuilt on the store's bars takes the store's (one-price-source-plan.md §2.4: workbook names "gain it"); the
 *  series built from it ("3M Avg Daily Volume", "HV 30D") stay the workbook's. */
export const DAILY_VOLUME: ReadonlySet<string> = new Set(["Volume (shares)", "volume", "Volume"]);
// "P/E (FY1)", "P/FFO FY2", "P/AFFO LTM", "P / EPRA Earnings (FY1)", "P / Reported FFO (TTM)",
// "Price to Earnings FY1", "PEG ratio", "PEG (P/FFO, NTM)"
const PRICE_EARNINGS = [
  /^P\s*\/\s*(Reported\s+)?(E|EPS|FFO|AFFO|EPRA\s+(Earnings|EPS))\b/i,
  /^Price[\s-]*(to\b|\/)[\s-]*(Reported\s+)?(Earnings|EPS|FFO|AFFO)\b/i,
  /^PEG\b/i,
];
// "P/S LTM", "P/B (FY2)", "P / NAV", "P / Tangible book value (P/TBV)", "P/FCF (LTM)", "Price to Book"
const PRICE_OTHER = /^(P\s*\/|Price[\s-]*(to\b|\/))/i;
// "Dividend Yield (FY1)", "FFO Yield FY2", "FCF/P (LTM)"
const YIELD = /^(Dividend Yield|FFO Yield|AFFO Yield|FFO\/AFFO Yield|Earnings Yield|FCF Yield|FCF\/P)\b/i;

/** How a series moves when only the price moves. */
export function classifyPriceSeries(name: string): PriceSeriesKind {
  const m = name.trim();
  if (OHLC.has(m)) return "ohlc";
  if (PRICE_CHG_RE.test(m) || PRICE_STATS.has(m)) return "price-stat";
  if (HELD_EV.test(m)) return "held-ev";
  if (VOLUME.test(m)) return "volume";
  if (PRICE_EARNINGS.some((r) => r.test(m))) return "price-earnings";
  if (PRICE_OTHER.test(m)) return "price-other";
  if (YIELD.test(m)) return "yield";
  return "carry";
}

/** Multiples that move with the price (v₀ × Pₜ / P₀). */
export const movesWithPrice = (k: PriceSeriesKind) => k === "price-earnings" || k === "price-other";

/** A name that looks price-based but matched no rule (it would be carried flat):
 *  Series Health lists these so a new spelling is caught. */
const LOOKS_PRICE = /\bP\s*\/|price[\s-]*(to\b|\/)|\/\s*P\b|\bPEG?\b|\byield\b|\bEV\b/i;
export function looksPriceBasedButUnclassified(name: string): boolean {
  return classifyPriceSeries(name) === "carry" && LOOKS_PRICE.test(name) && !KNOWN_NOT_PRICE.has(name);
}
/** Names the guard's words catch that are not price-based. */
const KNOWN_NOT_PRICE = new Set([
  "EPRA net initial yield", // rent ÷ property value
  "Reported Dividend Yield", // derived on read from close (server/derivedMetrics), never stored
]);

/** How a price-based value moves when its close moves by the factor f (an overlaid
 *  workbook row, server/priceOverlay.ts). undefined = not price-based: left alone. */
export function rescaleWithClose(name: string, v: number, f: number): number | undefined {
  const k = classifyPriceSeries(name);
  if (movesWithPrice(k)) return v * f;
  if (k === "yield") return v / f;
  if (PRICE_CHG_RE.test(name)) return ((1 + v / 100) * f - 1) * 100;
  if (name === "% off 52wk High" || name === "% off 52wk Low") return (1 + v) * f - 1;
  return undefined;
}

// "P/FFO FY2", "P/FFO (FY1)", "P/E LTM", "P/AFFO (FY0)", … → family + period.
const MULTIPLE_METRIC_RE = /^P\/(FFO|AFFO|E)\s*(?:\((FY\d|LTM)\)|(FY\d|LTM))\s*$/i;

/** A stored P/E, P/FFO or P/AFFO name → its family / period and the per-share
 *  estimate it divides ("P/FFO FY2" → "FFO FY2"). The client's vendor-lag fill
 *  (lib/tickerData.ts) uses it to rebuild a tail as close ÷ estimate. */
export function priceEarningsEstimate(
  metric: string,
): { family: string; period: string; estimateMetric: string } | null {
  const m = metric.trim().match(MULTIPLE_METRIC_RE);
  if (!m) return null;
  const family = m[1].toUpperCase() === "E" ? "EPS" : m[1].toUpperCase();
  const period = (m[2] ?? m[3] ?? "").toUpperCase();
  return { family, period, estimateMetric: `${family} ${period}` };
}
