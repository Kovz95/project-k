// Shared harness for running optimizer sweeps in Web Workers, following the
// HARSI/Oscillators/Range pattern (RealWorkerPool, hardwareConcurrency-bounded).
// Each task carries a main-thread `inline` fallback — the same lib kernel the
// worker imports — so a failed worker spawn (CSP, dev quirk) degrades to the
// yielding in-page path instead of a dead Run button.
//
// Cancellation note: terminate() kills workers, which leaves any in-flight
// pool.run promise unsettled forever — call it only AFTER the dispatch loop
// has fully drained, never mid-run. To cancel a single-task run, wait through
// untilAborted and terminate in the finally: nothing is left waiting on the task.
import { RealWorkerPool } from "@/lib/realWorkerPool";

export const abortError = () => new DOMException("Run cancelled", "AbortError");

/** Waits for a worker task, but rejects with AbortError as soon as `signal`
 *  aborts. The task's own promise is dropped, so terminate() can then kill it. */
export function untilAborted<T>(task: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return task;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    if (signal.aborted) onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    task.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

export interface SweepPool {
  /** Worker-pool width — use as the page's dispatch concurrency. */
  size: number;
  /** Its workers still take tasks (none failed to start or crashed, and it isn't terminated): one worth keeping. */
  readonly healthy: boolean;
  run<T>(task: any, inline: () => Promise<T | null>, onProgress?: (msg: any) => void): Promise<T | null>;
  terminate(): void;
}

export function createSweepPool(makeWorker: () => Worker, sizeOverride?: number): SweepPool {
  const size = sizeOverride
    ?? Math.min(Math.max(2, (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4), 8);
  let pool: RealWorkerPool | null = null;
  try { pool = new RealWorkerPool(makeWorker, size); } catch { pool = null; }
  let broken = pool == null;
  return {
    size,
    get healthy() { return !broken; },
    async run(task, inline, onProgress) {
      if (!broken && pool) {
        try {
          return await pool.run(task, onProgress);
        } catch {
          broken = true; // worker failed to spawn/compile — inline from here on
        }
      }
      return inline();
    },
    terminate() {
      try { pool?.terminate(); } catch { /* already gone */ }
      pool = null;
      broken = true;
    },
  };
}
