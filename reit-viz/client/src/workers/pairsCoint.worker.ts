// Pair Screener: scores one tile of pairs off the main thread (docs/group-scope-plan.md
// §2.6). Maths is lib/pairsScreenerMath.ts, shared with the nightly alert.
import { screenTile, type CointTile } from "@/lib/pairsScreenerMath";

self.onmessage = (e: MessageEvent) => {
  if (e.data?.type !== "tile") return;
  try {
    (self as any).postMessage({ type: "result", result: screenTile(e.data.tile as CointTile) });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
