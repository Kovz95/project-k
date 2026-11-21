// Record-shaped bar maps whose values are built on first read (docs/eventlab-path-sparklines-plan.md
// S1.6). A 72-leg pair set is 2,556 ratio series × ~5,000 bars — building them all up front
// allocated ~13M objects in one task. Callers keep reading `rec[name]` / Object.keys(rec) as before;
// only the series actually read get built, and an LRU keeps the recent ones.
//
// Never put these inside React Query data: structural sharing walks plain objects and would
// read (build) every value. Build them in a useMemo next to the query instead.
export type Bars = Array<{ date: string; close: number }>;
export type BarsRecord = Record<string, Bars>;

export function lazyBarsRecord(names: readonly string[], build: (name: string) => Bars | null, cap = 300): BarsRecord {
  const set = new Set(names);
  const cache = new Map<string, Bars>();
  const get = (k: string): Bars | undefined => {
    if (!set.has(k)) return undefined;
    let v = cache.get(k);
    if (v) { cache.delete(k); cache.set(k, v); return v; }
    v = build(k) ?? [];
    cache.set(k, v);
    if (cache.size > cap) cache.delete(cache.keys().next().value!);
    return v;
  };
  return new Proxy({} as BarsRecord, {
    get: (_t, p) => (typeof p === "string" ? get(p) : undefined),
    has: (_t, p) => typeof p === "string" && set.has(p),
    ownKeys: () => [...set],
    // An accessor, so Object.keys (which reads descriptors) doesn't build every value.
    getOwnPropertyDescriptor: (_t, p) => (typeof p === "string" && set.has(p) ? { configurable: true, enumerable: true, get: () => get(p) } : undefined),
  });
}

/** Several records as one, later ones winning (as `{ ...a, ...b }`) — without reading every value. */
export function mergeBarsRecords(...recs: Array<BarsRecord | null | undefined>): BarsRecord {
  const list = recs.filter((r): r is BarsRecord => !!r);
  const owner = (k: string) => { for (let i = list.length - 1; i >= 0; i--) if (k in list[i]) return list[i]; return undefined; };
  return new Proxy({} as BarsRecord, {
    get: (_t, p) => (typeof p === "string" ? owner(p)?.[p] : undefined),
    has: (_t, p) => typeof p === "string" && !!owner(p),
    ownKeys: () => [...new Set(list.flatMap((r) => Object.keys(r)))],
    getOwnPropertyDescriptor: (_t, p) => {
      if (typeof p !== "string") return undefined;
      const o = owner(p);
      return o ? { configurable: true, enumerable: true, get: () => o[p] } : undefined;
    },
  });
}
