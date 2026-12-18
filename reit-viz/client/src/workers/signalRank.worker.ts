// Live Signal Rank worker: one stock per task. Kernel lib/signalRankRun.computeTicker.
//   in:  { type: "run", payload: { bundle, cfg, signalIds } }
//   out: { type: "result", result: SRTicker } | { type: "error", error }
import { computeTicker } from "@/lib/signalRankRun";
import { onEngine } from "@/lib/engine/worker";

self.onmessage = onEngine((e: MessageEvent) => {
  const msg = e.data;
  if (!msg || msg.type !== "run") return;
  try {
    const { bundle, cfg, signalIds } = msg.payload;
    (self as any).postMessage({ type: "result", result: computeTicker(bundle, cfg, signalIds) });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
});
