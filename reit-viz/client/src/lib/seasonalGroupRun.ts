// Main-thread side of the seasonal group-calls worker, with a fallback: if the worker
// fails or stays silent (seen with module workers on the Vite dev server) the same pure
// engine runs on the main thread — a few hundred ms at most.
import { groupCalls, type SGMeta, type SGResult, type SGSettings, type SGWindowIn } from "./seasonalGroupCalls";

export function runGroupCalls(windows: SGWindowIn[], metas: SGMeta[], scope: string[], settings: Partial<SGSettings> & { levels: string[] }, timeoutMs = 8000): { promise: Promise<SGResult>; cancel: () => void } {
  let w: Worker | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let done = false;
  const stop = () => { done = true; if (timer) clearTimeout(timer); w?.terminate(); w = null; };
  const promise = new Promise<SGResult>((resolve, reject) => {
    const fallback = () => {
      if (done) return;
      stop();
      try { resolve(groupCalls(windows, metas, scope, settings)); } catch (e) { reject(e); }
    };
    try { w = new Worker(new URL("../workers/seasonalGroupCalls.worker.ts", import.meta.url), { type: "module" }); }
    catch { fallback(); return; }
    timer = setTimeout(fallback, timeoutMs);
    w.onmessage = (e) => {
      if (done) return;
      const m = e.data;
      if (m.type === "result") { stop(); resolve(m.result); } else fallback();
    };
    w.onerror = () => fallback();
    w.postMessage({ windows, metas, scope, settings });
  });
  return { promise, cancel: stop };
}

/** G3 walk-forward validation (tens of seconds) — worker only, no main-thread fallback. */
export function runGroupValidationJob(input: import("./seasonalGroupValidate").SGValidateInput, onProgress?: (done: number, total: number) => void) {
  let w: Worker | null = null;
  const promise = new Promise<import("./seasonalGroupValidate").SGValidateResult>((resolve, reject) => {
    try { w = new Worker(new URL("../workers/seasonalGroupValidate.worker.ts", import.meta.url), { type: "module" }); }
    catch (e) { reject(e); return; }
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "progress") { onProgress?.(m.done, m.total); return; }
      w?.terminate(); w = null;
      if (m.type === "result") resolve(m.result); else reject(new Error(m.error));
    };
    w.onerror = (e) => { w?.terminate(); w = null; reject(new Error(e.message || "validation worker failed")); };
    w.postMessage(input);
  });
  return { promise, cancel: () => { w?.terminate(); w = null; } };
}
