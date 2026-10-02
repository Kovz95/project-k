// Macro Sensitivity worker — per-ticker factor regressions off the main thread.
// Kernel lives in lib/macroSensitivity.ts (shared with the page's inline fallback).
//
// Protocol:
//   in:  { type: "run", payload: SensPayload }
//   out: { type: "result", result: SensRow | { ticker, skip } }
//        { type: "error", error }
import { computeMacroSensitivity } from "@/lib/macroSensitivity";

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  if (!msg || msg.type !== "run") return;
  try {
    (self as any).postMessage({ type: "result", result: computeMacroSensitivity(msg.payload) });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
