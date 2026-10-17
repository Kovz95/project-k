// Typed "A/B" ratio entry shared by the ticker pickers (Charts carousel, Pairs
// Compare legs): each leg resolves to an exact ticker symbol or a BASKET by
// name (substring match, prefix wins, then shortest name) — "WELL/health" →
// WELL ÷ Healthcare REITs basket.

type NamedBasket = { id: string; name: string };

/** Baskets whose name contains `term` (case-insensitive), prefix matches
 *  first, then shorter names. Empty term → all, in their given order. */
export function matchBasketsByName<B extends NamedBasket>(term: string, baskets: B[], limit = Infinity): B[] {
  const lc = term.trim().toLowerCase();
  if (!lc) return baskets.slice(0, limit);
  const rank = (b: B) => (b.name.toLowerCase().startsWith(lc) ? 0 : 1);
  return baskets
    .filter((b) => b.name.toLowerCase().includes(lc))
    .sort((x, y) => rank(x) - rank(y) || x.name.length - y.name.length)
    .slice(0, limit);
}

/** One typed leg → its token ("WELL" / "BASKET:<id>") and display name. */
export function resolveRatioLeg<B extends NamedBasket>(
  term: string,
  isTicker: (upper: string) => boolean,
  baskets: B[],
): { token: string; name: string } | null {
  const t = term.trim();
  if (!t) return null;
  const up = t.toUpperCase();
  if (isTicker(up)) return { token: up, name: up };
  const best = matchBasketsByName(t, baskets, 1)[0];
  return best ? { token: `BASKET:${best.id}`, name: best.name } : null;
}

/** "A/B" query → its two raw terms (either may be empty), or null without a "/". */
export function splitRatioQuery(q: string): { a: string; b: string } | null {
  const slash = q.indexOf("/");
  if (slash < 0) return null;
  return { a: q.slice(0, slash).trim(), b: q.slice(slash + 1).trim() };
}
