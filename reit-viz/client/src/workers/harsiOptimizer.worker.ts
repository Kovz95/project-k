/**
 * harsiOptimizer.worker — the HARSI Optimizer's sweep in a worker. The kernel is lib/harsiSweep.ts
 * (runHarsiSweep, moved out of this file as it stood so a run elsewhere runs the same code).
 *
 * The original hashed worker chunk (harsiOptimizer.worker-D5NE8xS_.js) was
 * lost with the recovered bundle; the page's Run hung forever. This rebuilds
 * the grid sweep from the page's visible contract (HarsiOptimizer.tsx:
 * optimizerParams payload, HarsiTickerResult/HarsiConfig consumed by the
 * results table + detail panel, countCombos' axis spec, and the page's own
 * signal detectors — now shared via lib/harsiSignals.ts).
 *
 * Protocol:
 *   in:  { type: "run", id?, ticker, name, closes, highs, lows, priceCloses?, params, frequency, timeframe }
 *   out: { type: "progress", configsDone, configsTotal }
 *        { type: "result", result: HarsiTickerResult | null }
 *        { type: "error", error }
 */
import { onEngine } from "@/lib/engine/worker";
import { runHarsiSweep } from "@/lib/harsiSweep";

self.onmessage = onEngine((e: MessageEvent) => {
  const msg = e.data;
  if (!msg || msg.type !== "run") return;
  try {
    const result = runHarsiSweep(msg, (configsDone, configsTotal) => (self as any).postMessage({ type: "progress", id: msg.id, configsDone, configsTotal }));
    (self as any).postMessage({ type: "result", id: msg.id, result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", id: msg.id, error: String(err?.message ?? err) });
  }
});

export {};
