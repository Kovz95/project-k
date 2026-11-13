// Main-thread side of the bull / bear worker (docs/bull-bear-multiple-plan.md B1/B2).
// One worker per call; the engine never runs on the main thread (memory rule: all
// heavy client compute on Web Workers).
import type { BBMeta, BBRow, BBSettings, BBTickerInput, CalibResult, RateSeries } from "./bullBearMultiple";
import type { BBValidateResult } from "./bullBearValidate";

export interface BBRunPayload {
  inputs: BBTickerInput[];
  metas: BBMeta[];
  rates: RateSeries | null;
  settings: BBSettings;
  /** Names that get rows (default: all). */
  subjects?: string[];
}

function run<T>(msg: Record<string, unknown>, onProgress?: (done: number, total: number, phase?: string) => void): { promise: Promise<T>; cancel: () => void } {
  let w: Worker | null = null;
  let settle: ((err?: Error) => void) | null = null;
  const promise = new Promise<T>((resolve, reject) => {
    try { w = new Worker(new URL("../workers/bullBear.worker.ts", import.meta.url), { type: "module" }); }
    catch (e) { reject(e); return; }
    settle = (err) => { w?.terminate(); w = null; if (err) reject(err); };
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "progress") { onProgress?.(m.done, m.total, m.phase); return; }
      w?.terminate(); w = null;
      if (m.type === "result") resolve(m.result as T); else reject(new Error(m.error));
    };
    w.onerror = (e) => settle?.(new Error(e.message || "bull/bear worker failed"));
    w.postMessage(msg);
  });
  return { promise, cancel: () => settle?.(new Error("cancelled")) };
}

export function runBullBearRows(p: BBRunPayload, date?: string) {
  return run<BBRow[]>({ type: "rows", ...p, date });
}

export function runBullBearCalibration(p: BBRunPayload, every = 21, onProgress?: (done: number, total: number) => void) {
  return run<CalibResult>({ type: "calibrate", ...p, every }, onProgress);
}

/** Walk-forward calibration + Skew rank test (B3). Minutes on a full universe — progress by phase. */
export function runBullBearValidation(p: BBRunPayload & { groups?: Record<string, string> }, every = 21, onProgress?: (done: number, total: number, phase?: string) => void) {
  return run<BBValidateResult>({ type: "validate", ...p, every }, onProgress);
}
