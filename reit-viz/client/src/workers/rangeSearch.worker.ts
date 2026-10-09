/**
 * rangeSearch.worker — runs the Range Optimizer kernel (lib/rangeSearch) off
 * the main thread.
 *
 * Protocol:
 *   in:  { type: "run", id, payload }
 *   out: { id, type: "progress", done, total }
 *        { id, type: "result", result: RangeResult }
 *        { id, type: "error", error }
 */
import { runRangeSearch, type Payload } from "@/lib/rangeSearch";

self.onmessage = (e: MessageEvent) => {
  const data = e.data;
  if (!data || data.type !== "run") return;
  const { id, payload } = data as { id: number; payload: Payload };
  try {
    const result = runRangeSearch(payload, (done, total) => {
      (self as any).postMessage({ id, type: "progress", done, total });
    });
    (self as any).postMessage({ id, type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ id, type: "error", error: String(err?.message ?? err) });
  }
};

export {};
