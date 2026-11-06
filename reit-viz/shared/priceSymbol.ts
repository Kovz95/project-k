// The symbol to price a Global Universe row with (docs/group-scope-plan.md §2.1).
//
// A row's `ticker` is an id, not a symbol: HSBC is 054052, Toyota 7203, Royal
// Bank of Canada *RY. Only `fdsTicker` (HSBA-GB, 7203-JP, RY-CA) says where the
// name trades. Plain US listings keep the bare ticker, which is also the key
// their cached price files already use; share classes (BRK.B) need the -US form
// so the Yahoo mapper turns the dot into a dash.

export interface PriceSymbolRow {
  ticker?: string | null;
  fdsTicker?: string | null;
  nation?: string | null;
}

/** Internal fetch symbol for a global row, or null when it has neither id. */
export function priceSymbolOf(row: PriceSymbolRow): string | null {
  const id = String(row.ticker ?? "").toUpperCase();
  const fds = String(row.fdsTicker ?? "").toUpperCase();
  if (!fds) return id || null;
  const usNation = !row.nation || row.nation === "UNITED STATES";
  if (usNation && fds === `${id}-US` && !id.includes(".")) return id;
  return fds;
}

/** True when a row's id can't be sent to a price source as it stands. A name
 *  whose id is already a working US symbol (ARM, LIN) is not one of these. */
export function needsPriceAlias(row: PriceSymbolRow): boolean {
  const id = String(row.ticker ?? "").toUpperCase();
  const sym = priceSymbolOf(row);
  if (!id || !sym || sym === id) return false;
  return !(sym === `${id}-US` && !id.includes("."));
}

/** What to show for a global row: the listing, never an id like 054052. */
export function displaySymbolOf(row: PriceSymbolRow): string {
  const id = String(row.ticker ?? "");
  if (!needsPriceAlias(row)) return id;
  return String(row.fdsTicker ?? id);
}
