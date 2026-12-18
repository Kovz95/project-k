// Level Proximity Rank worker: one stock per task. Kernel lib/levelRankRun.computeLevelTicker.
//   in:  { type: "run", payload: { bars, cfg } }
//   out: { type: "result", result: LRTicker | null } | { type: "error", error }
import { computeLevelTicker } from "@/lib/levelRankRun";
import { onEngine } from "@/lib/engine/worker";

self.onmessage = onEngine((e: MessageEvent) => {
  const msg = e.data;
  if (!msg || msg.type !== "run") return;
  try {
    (self as any).postMessage({ type: "result", result: computeLevelTicker(msg.payload.bars, msg.payload.cfg) });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
});
