// Bounded insertion for module-level Map caches. These caches previously grew
// without limit — a long session touching many tickers (especially Global
// mode's 9.4k names) accumulated hundreds of full-history payloads and drove
// multi-second GC pauses. Eviction only forces a later refetch, so correctness
// is unaffected.
//
// Re-setting an existing key refreshes its recency (delete + set), so the
// oldest-first eviction approximates LRU for actively re-written entries.
// `pinned` keys are never evicted — use for entries with no refetch source
// (e.g. client-side uploaded data).
export function boundedSet<K, V>(
  map: Map<K, V>,
  key: K,
  value: V,
  cap: number,
  pinned?: Set<K>,
): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size <= cap) return;
  for (const k of map.keys()) {
    if (k === key || pinned?.has(k)) continue;
    map.delete(k);
    if (map.size <= cap) break;
  }
}

/** Ticker caches: an entry used within this window is never evicted. */
export const TICKER_CACHE_IDLE_MS = 60_000;

// Last-use time per entry, per cache (for boundedSetIdle).
const lastUse = new WeakMap<Map<unknown, unknown>, Map<unknown, number>>();

/** Like boundedSet, but an entry used within the last `minIdleMs` is never
 *  evicted — the cap only trims entries that have gone idle. For the ticker
 *  caches: pages that read the whole universe (77 tickers on prod) need every
 *  entry to stay put while they work, because a cache hit must keep returning
 *  the SAME arrays (evicting mid-pass handed out fresh ones and fed render
 *  loops that froze the tab). Callers re-set an entry on every hit, so Map
 *  order is recency order and eviction can stop at the first recent entry.
 *  The cache can exceed `cap` while a large working set is active; it shrinks
 *  back as entries go idle and new ones are inserted. */
export function boundedSetIdle<K, V>(
  map: Map<K, V>,
  key: K,
  value: V,
  cap: number,
  minIdleMs: number,
  pinned?: Set<K>,
): void {
  let used = lastUse.get(map as Map<unknown, unknown>) as Map<K, number> | undefined;
  if (!used) { used = new Map(); lastUse.set(map as Map<unknown, unknown>, used as Map<unknown, number>); }
  const now = Date.now();
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  used.set(key, now);
  if (map.size <= cap) return;
  for (const k of map.keys()) {
    if (map.size <= cap) break;
    if (k === key || pinned?.has(k)) continue;
    if (now - (used.get(k) ?? 0) < minIdleMs) break; // everything after this is newer
    map.delete(k);
    used.delete(k);
  }
}
