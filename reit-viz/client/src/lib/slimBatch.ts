// Shared request policy for slim ticker records (GET /api/ticker/<sym>?m=…),
// used by both raw-ticker loaders (dataService.getTickerRawSlim,
// tickerData.fetchTickerRawSlim). Each slim request still makes the server
// parse the ticker's whole file, so callers that read several metrics of one
// name must not turn into one request per metric:
//   - requests for the same ticker in the same tick merge into one request;
//   - a record already fetched / in flight serves any subset of its metrics;
//   - a failed slim fetch (null) drops out and the caller's full-record
//     fallback runs instead;
//   - at most `slots` requests in flight: a 70-name page fired them all at
//     once, the server parsed 70 files concurrently and some timed out (each
//     then fell back to a full record).

interface Entry<T> { ms: Set<string>; p: Promise<T>; open: boolean }

export function makeSlimLoader<T>(fetchSlim: (key: string, metrics: string[]) => Promise<T | null>, cap = 400, slots = 8) {
  const byKey = new Map<string, Entry<T>[]>();
  let active = 0;
  const waiting: (() => void)[] = [];
  const limited = async (key: string, ms: string[]): Promise<T | null> => {
    if (active >= slots) await new Promise<void>((r) => waiting.push(r));
    active++;
    try { return await fetchSlim(key, ms); } finally { active--; waiting.shift()?.(); }
  };
  return {
    get(key: string, metrics: string[], fallback: () => Promise<T>): Promise<T> {
      const list = byKey.get(key) ?? [];
      for (const e of list) if (metrics.every((m) => e.ms.has(m))) return e.p;
      const open = list.find((e) => e.open);
      if (open) {
        for (const m of metrics) open.ms.add(m);
        return open.p;
      }
      const entry: Entry<T> = { ms: new Set(metrics), p: null as unknown as Promise<T>, open: true };
      entry.p = (async () => {
        await new Promise((r) => setTimeout(r, 0)); // gather this tick's requests for `key`
        entry.open = false;
        const r = await limited(key, [...entry.ms].sort()).catch(() => null);
        if (r != null) return r;
        const cur = byKey.get(key);
        if (cur) byKey.set(key, cur.filter((e) => e !== entry));
        return fallback();
      })();
      list.push(entry);
      byKey.delete(key); // re-insert → most recent last
      byKey.set(key, list);
      if (byKey.size > cap) byKey.delete(byKey.keys().next().value!);
      return entry.p;
    },
    clear() { byKey.clear(); },
  };
}
