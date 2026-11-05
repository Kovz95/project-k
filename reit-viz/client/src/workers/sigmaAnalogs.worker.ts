// Sigma analogs worker — runs the "past moves" study for a batch of names off
// the main thread (docs/sigma-analogs-plan.md §1.2). Kernel: lib/sigmaAnalogs.ts
// (pure; shared with the page's inline fallback).
//
// Protocol:
//   in:  { type: "run", payload: SigmaAnalogBatch }
//   out: { type: "result", result: SigmaAnalogBatchResult }
//        { type: "error", error }
import { runSigmaAnalogBatch, type SigmaAnalogBatch } from "@/lib/sigmaAnalogs";

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  if (!msg || msg.type !== "run") return;
  try {
    (self as any).postMessage({ type: "result", result: runSigmaAnalogBatch(msg.payload as SigmaAnalogBatch) });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
