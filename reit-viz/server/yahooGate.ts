// Whether viz may ask Yahoo at all (docs/one-price-source-plan.md step 8 part 3). server/bars installs the rule at
// boot: the `yahooOff` switch (BARS_DIR/source.json), in effect only while the store and hourly switches are on and the
// copy has synced. Before that, and in a server without the copy, Yahoo may be asked as before.
//
// With Yahoo off, every reader that used to fall back to Yahoo (the daily hub, /api/intraday, live quotes, search,
// Chart says' cache files, the copy's comparisons, the repair, the price extension, ADV's currency) answers from the
// store or not at all. A name FMP has none for says so: NO_PRICES.
let off: () => boolean = () => false;

/** server/bars installs the rule (null in tests: Yahoo may be asked). */
export function setYahooOffRule(rule: (() => boolean) | null): void {
  off = rule ?? (() => false);
}

/** True while nothing may ask Yahoo. */
export const yahooIsOff = (): boolean => off();

/** What a page shows for a name the store can't price. */
export const NO_PRICES = "no prices: FMP has none";

/** A caller that asks Yahoo itself ({ yahoo: true }, { full: true }) while it is off. */
export const YAHOO_OFF = "Yahoo is off: prices come from the store only (one price source step 8 part 3)";
