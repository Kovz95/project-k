// Gap Analysis worker: gap detection + pre-gap indicator snapshots off the main
// thread (kernel: lib/gapAnalysis.ts; bars are loaded on the main thread).
//
// Protocol:
//   in:  { type: "detect", sym, bars: GapBars, opts: GapOpts }
//   out: { type: "result", result: GapEvent[] } | { type: "error", error }
import { detectGaps } from "@/lib/gapAnalysis";
import { onEngine } from "@/lib/engine/worker";

self.onmessage = onEngine((e: MessageEvent) => {
  const msg = e.data;
  if (!msg) return;
  try {
    if (msg.type !== "detect") throw new Error(`unknown message ${msg.type}`);
    (self as any).postMessage({ type: "result", result: detectGaps(msg.sym, msg.bars, msg.opts) });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
});
