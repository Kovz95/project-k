// Seasonal group calls worker (docs/seasonal-group-calls-plan.md G1). Kernel: lib/seasonalGroupCalls.
//   in:  { windows, metas, scope, settings }   out: { type: "result", result } | { type: "error", error }
import { groupCalls } from "@/lib/seasonalGroupCalls";

self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  try {
    (self as any).postMessage({ type: "result", result: groupCalls(m.windows, m.metas, m.scope, m.settings) });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
