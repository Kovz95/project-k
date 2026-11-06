// Helpers for running a screen over a large group (docs/group-scope-plan.md §2.6).
// No DOM or React, so tests and workers can use them.
import { scopeLabel, type ScopeRow } from "@/lib/groupScope";

/** Names loading at once. Each is a full price fetch, so keep it modest. */
export const RUN_LANES = 6;

/** The symbol to load a member with. Workbook names keep their ticker; anything
 *  else goes by its listing, which is also what the page shows. */
export const scopeSymbol = (r: ScopeRow): string => (r.inWorkbook ? String(r.ticker) : scopeLabel(r));

/** Runs `fn` over `items`, at most `lanes` at a time. Stops taking new items once
 *  `isCancelled` is true. `index` is the item's position, so a caller can write
 *  into a slot and keep input order. `fn` handles its own errors. */
export async function forEachBounded<T>(
  items: Iterable<T>,
  fn: (item: T, index: number) => Promise<void>,
  opts: { lanes?: number; isCancelled?: () => boolean } = {},
): Promise<void> {
  const { lanes = RUN_LANES, isCancelled } = opts;
  const it = items[Symbol.iterator]();
  let index = 0;
  const lane = async () => {
    while (!isCancelled?.()) {
      const next = it.next();
      if (next.done) return;
      await fn(next.value, index++);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, lanes) }, lane));
}

// Leg caches hold a few hundred names. Walking pairs in blocks keeps the working
// set inside that; the plain nested order would miss on every pair past it.
const PAIR_BLOCK = 128;

/** Every unordered pair, without building the list. Up to one block of legs this
 *  is the plain nested order. */
export function* pairsOf(legs: string[]): Generator<[string, string]> {
  for (let a = 0; a < legs.length; a += PAIR_BLOCK) {
    const aEnd = Math.min(a + PAIR_BLOCK, legs.length);
    for (let b = a; b < legs.length; b += PAIR_BLOCK) {
      const bEnd = Math.min(b + PAIR_BLOCK, legs.length);
      for (let i = a; i < aEnd; i++) {
        for (let j = Math.max(i + 1, b); j < bEnd; j++) yield [legs[i], legs[j]];
      }
    }
  }
}

export const pairCountOf = (legs: number): number => (legs >= 2 ? (legs * (legs - 1)) / 2 : 0);

/** Run rows worth keeping in the session copy. Past `max` the copy would overflow
 *  sessionStorage and take the page's settings with it, so the rows stay in memory
 *  only and a reload starts empty. */
export const sessionRows = <T,>(rows: T[], max: number): T[] => (rows.length <= max ? rows : []);

/** A page's run list from group members: basket scope and the text search on
 *  top. Names typed by hand always stay. `extras` are basket members the pool
 *  doesn't hold, already narrowed to the group's filters. */
export function scopeTargets(
  members: ScopeRow[],
  opts: { inScope: (ticker: string) => boolean; manual: Set<string>; search?: string; extras?: ScopeRow[] },
): { ticker: string; name: string }[] {
  const q = (opts.search ?? "").toLowerCase();
  const out: { ticker: string; name: string }[] = [];
  const seen = new Set<string>();
  const add = (m: ScopeRow, label: string) => {
    const ticker = scopeSymbol(m);
    if (seen.has(ticker.toUpperCase())) return;
    seen.add(ticker.toUpperCase());
    out.push({ ticker, name: m.name || label });
  };
  const matches = (m: ScopeRow, label: string) =>
    !q || label.toLowerCase().includes(q) || String(m.ticker).toLowerCase().includes(q) || String(m.name ?? "").toLowerCase().includes(q);
  for (const m of members) {
    const label = scopeLabel(m);
    const typed = opts.manual.has(String(m.ticker).toUpperCase()) || (!!m.fdsTicker && opts.manual.has(String(m.fdsTicker).toUpperCase()));
    if (!typed) {
      // Baskets store listings for global names, so an id alone can miss.
      if (!opts.inScope(m.ticker) && !(m.fdsTicker && opts.inScope(m.fdsTicker))) continue;
      if (!matches(m, label)) continue;
    }
    add(m, label);
  }
  for (const m of opts.extras ?? []) {
    const label = scopeLabel(m);
    if (matches(m, label)) add(m, label);
  }
  return out;
}
