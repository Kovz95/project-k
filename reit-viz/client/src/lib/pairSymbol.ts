// Pair symbol helpers shared by every "A/B" hand-off writer.
//
// Legs may be BASKET:<id> tokens whose ids carry colons and spaces
// (auto baskets look like "auto:subindustry:Health Care"), so a naive
// `symbol.split("/")` is only safe for plain tickers. This mirrors the rule
// Dashboard.parsePairTicker applies on the receiving side.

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
