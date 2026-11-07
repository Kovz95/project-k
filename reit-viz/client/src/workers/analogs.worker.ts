// Analogs worker: indicator series and the study run off the main thread.
// Kernel: lib/analogEngine.ts, shared with the page's inline fallback.
//
// Protocol:
//   in:  { type: "run", payload: AnalogRequest } | { type: "read", bars, conditions }
//   out: { type: "result", result } | { type: "error", error }
import { readToday, runAnalogs } from "@/lib/analogEngine";

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  if (!msg) return;
  try {
    const result = msg.type === "read" ? readToday(msg.bars, msg.conditions) : runAnalogs(msg.payload);
    (self as any).postMessage({ type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
