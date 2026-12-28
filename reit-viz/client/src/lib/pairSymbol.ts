// Pair symbol helpers shared by every "A/B" hand-off writer.
//
// Legs may be BASKET:<id> tokens whose ids carry colons and spaces
// (auto baskets look like "auto:subindustry:Health Care"), so a naive
// `symbol.split("/")` is only safe for plain tickers. This mirrors the rule
// parsePairTicker (below, Charts' own, moved from pages/Dashboard) applies on the
// receiving side.

const PAIR_RE = /^(BASKET:[^/]+|[^/\s]+)\/(BASKET:[^/]+|[^/\s]+)$/i;

/** Split "A/B" (either leg may be BASKET:<id>) into its legs, or null. */
export function splitPairSymbol(symbol: string): [string, string] | null {
  const m = String(symbol ?? "").trim().match(PAIR_RE);
  if (!m) return null;
  // A/A is not a pair (a ratio of 1) — reject it like lib/maSlopeData always did.
  if (m[1].toUpperCase() === m[2].toUpperCase()) return null;
  return [m[1], m[2]];
}

/** Ticker that anchors a pair on Charts (the RELVAL pane's active ticker) = leg A. */
export function pairAnchor(symbol: string): string {
  return splitPairSymbol(symbol)?.[0] ?? symbol;
}

/** "AKR/BXP"-style pair ticker → its two legs, or null. A pair target plots
 *  leg-A ÷ leg-B for EVERY metric (close ratio, relative P/FFO, …), letting
 *  the whole current layout be remapped onto a ratio without rebuilding. */
export function parsePairTicker(t: string | null | undefined): { a: string; b: string } | null {
  if (!t) return null;
  // Legs are plain tickers OR BASKET:<id> tokens. Basket ids keep their case
  // and may contain spaces/colons (auto-basket ids do) — anything but "/".
  const m = /^(BASKET:[^/]+|[A-Za-z0-9.\-]{1,12})\s*\/\s*(BASKET:[^/]+|[A-Za-z0-9.\-]{1,12})$/.exec(t.trim());
  if (!m) return null;
  const norm = (x: string) => {
    const v = x.trim();
    return v.toUpperCase().startsWith("BASKET:") ? v : v.toUpperCase();
  };
  return { a: norm(m[1]), b: norm(m[2]) };
}
