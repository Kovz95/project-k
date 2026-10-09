// Alert runner worker thread (docs/screen-alerts-plan.md).
//
// Runs the CLIENT's own data loaders and screen engines against this server's
// HTTP API, so a nightly alert computes exactly what the screen page computes
// — one engine, one loader, no server re-implementation to drift. The browser
// globals those modules touch are stood in for here, in this thread only:
// window.location (API base), an in-memory localStorage, and a fetch that
// resolves relative "/api/…" URLs. IndexedDB is simply absent (the loaders
// already treat that as a cache miss).
import { parentPort, workerData } from "worker_threads";
import type { AlertHit } from "@shared/alerts";
// Safe to load before the stand-ins: adapters import the client engines
// lazily, inside each adapter (queryClient reads window.location at load).
import { ADAPTERS } from "./adapters";

interface Job { id: number; screenId: string; spec: unknown }
interface Input { baseUrl: string; jobs: Job[] }
export interface JobResult { id: number; ok: boolean; hits?: AlertHit[]; error?: string; ms: number }

const { baseUrl, jobs } = workerData as Input;

function installBrowserStandIns(base: string): void {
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

async function main(): Promise<void> {
  installBrowserStandIns(baseUrl);
  const results: JobResult[] = [];
  for (const job of jobs) {
    const t0 = Date.now();
    const run = ADAPTERS[job.screenId];
    if (!run) { results.push({ id: job.id, ok: false, error: `no adapter for "${job.screenId}"`, ms: 0 }); continue; }
    try {
      const hits = await run(job.spec as any);
      results.push({ id: job.id, ok: true, hits, ms: Date.now() - t0 });
    } catch (e: any) {
      results.push({ id: job.id, ok: false, error: e?.message ?? String(e), ms: Date.now() - t0 });
    }
    parentPort?.postMessage({ type: "progress", done: results.length, total: jobs.length });
  }
  parentPort?.postMessage({ type: "done", results });
}

main().catch((e) => parentPort?.postMessage({ type: "fatal", error: e?.message ?? String(e) }));
