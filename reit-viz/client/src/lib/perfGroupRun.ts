// Main-thread side of the Performance group-calls validation worker (docs/perf-group-calls-plan.md).
import type { PGValidateResult } from "./perfGroupScores";

export function runPerfGroupValidation(msg: Record<string, unknown> & { view: string }, onProgress?: (done: number, total: number) => void) {
  let w: Worker | null = null;
  const promise = new Promise<PGValidateResult>((resolve, reject) => {
    try { w = new Worker(new URL("../workers/perfGroupValidate.worker.ts", import.meta.url), { type: "module" }); }
    catch (e) { reject(e); return; }
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "progress") { onProgress?.(m.done, m.total); return; }
      w?.terminate(); w = null;
      if (m.type === "result") resolve(m.result); else reject(new Error(m.error));
    };
    w.onerror = (e) => { w?.terminate(); w = null; reject(new Error(e.message || "validation worker failed")); };
    w.postMessage(msg);
  });
  return { promise, cancel: () => { w?.terminate(); w = null; } };
}
