// Pair tiles on Chart Walls: on a "pairs" wall a tile key "A/B" plots A's
// series ÷ B's series of whatever metric the tile shows (wall metric, per-tile
// override, + close). Only pairs walls read keys as pairs — real tickers carry
// slashes too (BRK/A) — and the split prefers the wall's own legs so a leg like
// BRK/A still splits right ("BRK/A/O" → BRK/A ÷ O).
// Kept dependency-free so walls.ts and wallData.ts can both import it.

/** Leg cap for a pairs wall: 32·31/2 = 496 pairs (same cap as usePairComboPicker). */
export const MAX_PAIR_LEGS = 32;

export function pairKey(a: string, b: string): string {
  return `${a.toUpperCase()}/${b.toUpperCase()}`;
}

/** "A/B" → [A, B]. With `legs`, the split whose two sides are both legs wins;
 *  otherwise the first slash with non-empty sides. null when there is none. */
export function splitPairKey(key: string, legs?: ReadonlySet<string>): [string, string] | null {
  let first: [string, string] | null = null;
  for (let i = key.indexOf("/"); i !== -1; i = key.indexOf("/", i + 1)) {
    if (i <= 0 || i >= key.length - 1) continue;
    const ab: [string, string] = [key.slice(0, i), key.slice(i + 1)];
    if (!legs) return ab;
    if (legs.has(ab[0]) && legs.has(ab[1])) return ab;
    first ??= ab;
  }
  return first;
}

/** Deduped, upper-cased, capped legs. */
export function normalizeLegs(legs: string[]): string[] {
  const seen = new Set<string>();
  return legs.map((t) => t.trim().toUpperCase()).filter((t) => t && !seen.has(t) && seen.add(t)).slice(0, MAX_PAIR_LEGS);
}

/** Every unordered pair of the legs, in leg order: AB, AC, …, BC, … */
export function pairKeysFromLegs(legs: string[]): string[] {
  const uniq = normalizeLegs(legs);
  const out: string[] = [];
  for (let i = 0; i < uniq.length; i++) for (let j = i + 1; j < uniq.length; j++) out.push(pairKey(uniq[i], uniq[j]));
  return out;
}
