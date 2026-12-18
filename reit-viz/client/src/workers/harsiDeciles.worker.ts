/**
 * harsiDeciles.worker — runs the HARSI weekly × daily decile study
 * (lib/harsiDeciles.runHarsiDeciles) off the main thread.
 *
 * Protocol:
 *   in:  { type: "run", inputs: DecileTickerInput[], params: DecileParams }
 *   out: { type: "result", result: DecileResult } | { type: "error", error }
 */
import { runHarsiDeciles, type DecileTickerInput, type DecileParams } from "@/lib/harsiDeciles";
import { onEngine } from "@/lib/engine/worker";

self.onmessage = onEngine((e: MessageEvent) => {
  const msg = e.data as { type: string; inputs: DecileTickerInput[]; params: DecileParams };
  if (msg?.type !== "run") return;
  try {
    const result = runHarsiDeciles(msg.inputs, msg.params);
    (self as any).postMessage({ type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: String(err?.message ?? err) });
  }
});
