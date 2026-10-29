// Ranking › Validate worker — walks the composite forward off the main thread.
// Kernel lives in lib/rankValidate.ts (shared with the page's inline fallback).
//
// Protocol:
//   in:  { type: "validate", payload: RankValidatePayload }
//   out: { type: "progress", done, total } · { type: "result", result } · { type: "error", error }
import { runRankValidate, type RankValidatePayload } from "@/lib/rankValidate";

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  if (!msg || msg.type !== "validate") return;
  try {
    const { panel, cfg } = msg.payload as RankValidatePayload;
    const result = runRankValidate(panel, cfg, (done, total) => (self as any).postMessage({ type: "progress", done, total }));
    (self as any).postMessage({ type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
