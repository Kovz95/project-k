// Seasonal group calls — walk-forward validation worker (docs/seasonal-group-calls-plan.md G3).
//   in:  SGValidateInput   out: { type: "progress", done, total } · { type: "result", result } · { type: "error", error }
import { runGroupValidation } from "@/lib/seasonalGroupValidate";

self.onmessage = (e: MessageEvent) => {
  try {
    const result = runGroupValidation(e.data, (done, total) => { if (done % 10 === 0 || done === total) (self as any).postMessage({ type: "progress", done, total }); });
    (self as any).postMessage({ type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
