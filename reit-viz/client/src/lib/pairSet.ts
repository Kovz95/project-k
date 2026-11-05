// Pair sets (docs/event-lab-pair-sets-plan.md): a leg set that expands to every
// unordered combination, plus explicit pairs. Identity is UNORDERED ({A,B} is
// one pair), but every number on the page is computed on an oriented ratio, so
// each pair resolves to exactly one "A/B" key: combos take leg order (first-added
// leg = numerator), explicit pairs keep the typed order, a flip swaps either.
// React-free so the alert worker and scripts/test-pair-set.ts can import it.
import { MAX_PAIR_LEGS, splitPairKey } from "./wallPairs";

export { MAX_PAIR_LEGS };
export const MAX_PAIRS = (MAX_PAIR_LEGS * (MAX_PAIR_LEGS - 1)) / 2; // 496

const LEG_RE = /^[A-Z0-9.\-^=]{1,12}$/;

export interface PairSetState {
  legs: string[];
  /** Oriented "A/B" keys added one at a time. */
  explicit: string[];
  /** Unordered keys read the other way round. */
  flipped: string[];
  /** Unordered keys the user removed although the legs still form them. */
  excluded: string[];
}

export const EMPTY_PAIR_SET: PairSetState = { legs: [], explicit: [], flipped: [], excluded: [] };

export function isValidLeg(s: string): boolean {
  return LEG_RE.test(s);
}

/** The pair's identity: the same for A/B and B/A. */
export function unorderedKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function unorderedOf(key: string, legs?: ReadonlySet<string>): string | null {
  const ab = splitPairKey(key, legs);
  return ab ? unorderedKey(ab[0], ab[1]) : null;
}

/** Every combination in leg order: L0/L1, L0/L2, …, L1/L2, … */
export function legCombos(legs: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < legs.length; i++) {
    for (let j = i + 1; j < legs.length; j++) out.push(`${legs[i]}/${legs[j]}`);
  }
  return out;
}

/** Explicit pairs first (they win orientation), then the combos; one key per
 *  unordered pair, flips applied, removed combos skipped, capped. */
export function resolvePairs(s: PairSetState, cap: number = MAX_PAIRS): string[] {
  const legSet = new Set(s.legs);
  const flips = new Set(s.flipped);
  const excluded = new Set(s.excluded);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const key of [...s.explicit, ...legCombos(s.legs)]) {
    if (out.length >= cap) break;
    const ab = splitPairKey(key, legSet);
    if (!ab || ab[0] === ab[1]) continue;
    const u = unorderedKey(ab[0], ab[1]);
    if (seen.has(u) || excluded.has(u)) continue;
    seen.add(u);
    out.push(flips.has(u) ? `${ab[1]}/${ab[0]}` : `${ab[0]}/${ab[1]}`);
  }
  return out;
}

/** The unordered identities of everything the set currently resolves to. */
export function pairIdentities(s: PairSetState): Set<string> {
  const legSet = new Set(s.legs);
  const out = new Set<string>();
  for (const p of resolvePairs(s, Infinity)) {
    const u = unorderedOf(p, legSet);
    if (u) out.add(u);
  }
  return out;
}

/** The distinct legs of resolved pairs, first-seen order. */
export function legsOf(pairs: readonly string[], legs?: ReadonlySet<string>): string[] {
  const out = new Set<string>();
  for (const p of pairs) {
    const ab = splitPairKey(p, legs);
    if (ab) { out.add(ab[0]); out.add(ab[1]); }
  }
  return [...out];
}

function strings(x: unknown): string[] {
  return Array.isArray(x) ? x.filter((v): v is string => typeof v === "string" && v.length > 0) : [];
}

/** Any saved shape → state. Old workspaces hold a plain "A/B" string[]
 *  (Performance pairDefs, Sigma customPairs). */
export function migrateLegacy(x: unknown): PairSetState {
  if (Array.isArray(x)) return { ...EMPTY_PAIR_SET, explicit: strings(x).map((p) => p.toUpperCase()) };
  if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    return {
      legs: [...new Set(strings(o.legs).map((t) => t.toUpperCase()))].slice(0, MAX_PAIR_LEGS),
      explicit: strings(o.explicit).map((p) => p.toUpperCase()),
      flipped: strings(o.flipped),
      excluded: strings(o.excluded),
    };
  }
  return EMPTY_PAIR_SET;
}

/** Adds a pair; re-adding a removed combo restores it. Same state back when the
 *  pair is already in the set (in either order). */
export function withPair(s: PairSetState, a: string, b: string): PairSetState {
  const u = unorderedKey(a, b);
  const base = s.excluded.includes(u) ? { ...s, excluded: s.excluded.filter((k) => k !== u) } : s;
  return pairIdentities(base).has(u) ? base : { ...base, explicit: [...base.explicit, `${a}/${b}`] };
}

/** Appends legs up to the cap; `dropped` counts the ones that did not fit. */
export function withLegs(s: PairSetState, list: readonly string[]): { state: PairSetState; dropped: number } {
  const legs = [...s.legs];
  let dropped = 0;
  for (const raw of list) {
    const t = raw.trim().toUpperCase();
    if (!t || legs.includes(t)) continue;
    if (legs.length >= MAX_PAIR_LEGS) { dropped++; continue; }
    legs.push(t);
  }
  return { state: legs.length === s.legs.length ? s : { ...s, legs }, dropped };
}

export function withoutLeg(s: PairSetState, leg: string): PairSetState {
  const mentions = (u: string) => u.split("|").includes(leg);
  return { ...s, legs: s.legs.filter((t) => t !== leg), excluded: s.excluded.filter((u) => !mentions(u)), flipped: s.flipped.filter((u) => !mentions(u)) };
}

export function withoutPair(s: PairSetState, key: string): PairSetState {
  const legSet = new Set(s.legs);
  const ab = splitPairKey(key, legSet);
  if (!ab) return s;
  const u = unorderedKey(ab[0], ab[1]);
  const formedByLegs = legSet.has(ab[0]) && legSet.has(ab[1]);
  return {
    ...s,
    explicit: s.explicit.filter((p) => unorderedOf(p, legSet) !== u),
    flipped: s.flipped.filter((k) => k !== u),
    excluded: formedByLegs && !s.excluded.includes(u) ? [...s.excluded, u] : s.excluded,
  };
}

export function withFlip(s: PairSetState, key: string): PairSetState {
  const ab = splitPairKey(key, new Set(s.legs));
  if (!ab) return s;
  const u = unorderedKey(ab[0], ab[1]);
  return { ...s, flipped: s.flipped.includes(u) ? s.flipped.filter((k) => k !== u) : [...s.flipped, u] };
}

/** Pasted text → pairs ("WELL/VTR") and legs (bare symbols); anything else is
 *  reported, never swallowed. Commas, semicolons and whitespace all separate. */
export function parsePairList(text: string): { pairs: Array<[string, string]>; legs: string[]; bad: string[] } {
  const pairs: Array<[string, string]> = [];
  const legs: string[] = [];
  const bad: string[] = [];
  const tokens = text.toUpperCase().replace(/\s*\/\s*/g, "/").split(/[\s,;]+/).filter(Boolean);
  for (const tok of tokens) {
    if (tok.includes("/")) {
      const ab = splitPairKey(tok);
      if (ab && ab[0] !== ab[1] && isValidLeg(ab[0]) && isValidLeg(ab[1])) pairs.push(ab);
      else bad.push(tok);
    } else if (isValidLeg(tok)) legs.push(tok);
    else bad.push(tok);
  }
  return { pairs, legs, bad };
}
