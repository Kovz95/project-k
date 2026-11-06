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
import { getHeapStatistics } from "v8";
import type { AlertHit } from "@shared/alerts";
// Safe to load before the stand-ins: adapters import the client engines
// lazily, inside each adapter (queryClient reads window.location at load).
import { ADAPTERS } from "./adapters";
import { beginAlertRun, endAlertRun, fairBudgetMs } from "./runBudget";

interface Job { id: number; screenId: string; spec: unknown; resumeFrom?: number | null }
interface Input { baseUrl: string; jobs: Job[]; recycleMb?: number; budgetMs: number; runDeadline: number }
export interface JobResult {
  id: number; ok: boolean; hits?: AlertHit[]; error?: string; ms: number; heapMb?: number;
  /** Plain words on how far the run got. */
  note?: string | null;
  /** Set when the budget ran out: the next run starts here. */
  resumeAt?: number | null;
}

const { baseUrl, jobs, recycleMb, budgetMs, runDeadline } = workerData as Input;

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

// Protocol (server/alerts/index.ts): "start" {id} before each job, "result"
// {result} right after it (the runner stores it immediately and times each job
// out on its own), then "done" when the list is finished.
async function main(): Promise<void> {
  installBrowserStandIns(baseUrl);
  for (const [i, job] of jobs.entries()) {
    parentPort?.postMessage({ type: "start", id: job.id });
    const t0 = Date.now();
    const run = ADAPTERS[job.screenId];
    let result: JobResult;
    if (!run) result = { id: job.id, ok: false, error: `no adapter for "${job.screenId}"`, ms: 0 };
    else {
      beginAlertRun({ budgetMs: fairBudgetMs(budgetMs, runDeadline - t0, jobs.length - i), resumeFrom: job.resumeFrom });
      try {
        const hits = await run(job.spec as any);
        result = { id: job.id, ok: true, hits, ms: Date.now() - t0, ...endAlertRun() };
      } catch (e: any) {
        endAlertRun();
        result = { id: job.id, ok: false, error: e?.message ?? String(e), ms: Date.now() - t0 };
      }
    }
    // This worker's heap after the job (total = allocated, incl. not-yet-collected).
    result.heapMb = Math.round(getHeapStatistics().total_heap_size / 1e6);
    parentPort?.postMessage({ type: "result", result });
    // The loaders' caches only grow across jobs; past the threshold hand the
    // rest of the list to a fresh worker (the runner respawns) rather than
    // creep toward the heap cap.
    if (recycleMb && result.heapMb != null && result.heapMb > recycleMb && job !== jobs[jobs.length - 1]) {
      parentPort?.postMessage({ type: "recycle", heapMb: result.heapMb });
      return;
    }
  }
  parentPort?.postMessage({ type: "done" });
}

main().catch((e) => parentPort?.postMessage({ type: "fatal", error: e?.message ?? String(e) }));
