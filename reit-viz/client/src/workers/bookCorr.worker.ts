// Long/Short Book correlation worker. Kernel: lib/bookCorr.ts (pure; the page's
// inline fallback runs the same function).
//   in:  { type: "run", task: BookCorrTask }
//   out: { type: "result", result: BookCorrResult } · { type: "error", error }
import { computeBookCorr, type BookCorrTask } from "@/lib/bookCorr";

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  if (!msg || msg.type !== "run") return;
  try {
    const result = computeBookCorr(msg.task as BookCorrTask);
    (self as any).postMessage({ type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
