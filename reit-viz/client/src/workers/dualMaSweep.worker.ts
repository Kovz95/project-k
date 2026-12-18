// Dual-MA optimizer worker — runs the grid search off the main thread.
// Kernel lives in lib/dualMaSweep.ts (shared with the page's inline fallback).
//
// Protocol:
//   in:  { type: "run", prices, cfg, topK, barsPerYear, tradePrices? }  (tradePrices = M5 metric runs: P&L on price)
//   out: { type: "result", result: ParamResult[] }
//        { type: "error", error }
import { runDualMaSweep } from "@/lib/dualMaSweep";
import { onEngine } from "@/lib/engine/worker";

self.onmessage = onEngine(async (e: MessageEvent) => {
  const msg = e.data;
  if (!msg || msg.type !== "run") return;
  try {
    const result = await runDualMaSweep(msg.prices, msg.cfg, msg.topK, msg.barsPerYear, msg.tradePrices ?? null);
    (self as any).postMessage({ type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
});
