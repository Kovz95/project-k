// Browser globals the client's loaders and engines touch, stood in for inside a
// worker thread (server/alerts/worker.ts, server/setupsLog/worker.ts): window.location
// (API base), an in-memory localStorage, and a fetch that resolves relative "/api/…"
// URLs against this server. IndexedDB is simply absent (loaders treat that as a miss).
export function installBrowserStandIns(base: string): void {
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, String(v)),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
    key: (i: number) => [...mem.keys()][i] ?? null,
    get length() { return mem.size; },
  };
  const g = globalThis as any;
  g.localStorage = storage;
  g.sessionStorage = storage;
  g.window = {
    location: { pathname: "/", origin: base, href: `${base}/`, search: "", hash: "", host: new URL(base).host },
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
    localStorage: storage, sessionStorage: storage,
    setTimeout, clearTimeout, requestIdleCallback: undefined,
  };
  g.self = g.window;
  const realFetch = globalThis.fetch;
  // Resolve like a browser on the site root: "/api/x" AND bare "data/macro/x.json"
  // (lib/macroStatic fetches without a leading slash).
  g.fetch = (u: any, init?: any) => realFetch(typeof u === "string" && !/^[a-z][a-z0-9+.-]*:/i.test(u) ? new URL(u, `${base}/`).href : u, init);
}
