// Technical Strength Rank worker: one stock per task. Kernel lib/strengthRank.computeStrength.
//   in:  { type: "run", payload: { bars, h, years } }
//   out: { type: "result", result: StrTicker | null } | { type: "error", error }
import { computeStrength } from "@/lib/strengthRank";
import { onEngine } from "@/lib/engine/worker";

self.onmessage = onEngine((e: MessageEvent) => {
  const msg = e.data;
  if (!msg || msg.type !== "run") return;
  try {
    const { bars, h, years } = msg.payload;
    (self as any).postMessage({ type: "result", result: computeStrength(bars, h, years) });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
});
