// Main-thread side of the Performance group-calls validation worker (docs/perf-group-calls-plan.md).
import { seasonalRankScores, type PGValidateResult, type Bars, type SRScoreOpts } from "./perfGroupScores";
import type { SRChange } from "@shared/seasonalRank";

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

/** Seasonal Rank's live group scores in the worker: computing them in a useMemo held the
 *  render for ~0.3–0.8 s on switching to Seasonal Rank. Inline fallback if no worker. */
export function runSeasonalRankScores(bars: Record<string, Bars>, iso: string, opts: SRScoreOpts & { change?: SRChange }, signal?: AbortSignal): Promise<Map<string, number>> {
  const packed: Record<string, { dates: string[]; values: Float64Array }> = {};
  for (const [t, b] of Object.entries(bars)) packed[t] = { dates: b.map((x) => x.date), values: Float64Array.from(b, (x) => x.close) };
  return new Promise<Map<string, number>>((resolve, reject) => {
    let w: Worker;
    try { w = new Worker(new URL("../workers/perfGroupValidate.worker.ts", import.meta.url), { type: "module" }); }
    catch { try { resolve(seasonalRankScores(bars, iso, opts)); } catch (e) { reject(e); } return; }
    const done = () => { w.terminate(); signal?.removeEventListener("abort", onAbort); };
    const onAbort = () => { done(); reject(new DOMException("cancelled", "AbortError")); };
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener("abort", onAbort);
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "progress") return;
      done();
      if (m.type === "result") resolve(new Map(m.result as Array<[string, number]>));
      else reject(new Error(m.error));
    };
    w.onerror = (e) => { done(); try { resolve(seasonalRankScores(bars, iso, opts)); } catch { reject(new Error(e.message || "scores worker failed")); } };
    w.postMessage({ view: "sr-scores", packed, iso, opts });
  });
}
