// Liquidity-matched pairs on the global universe (docs/group-scope-plan.md §2.6).
// Quadratic per group, so it stays off the main thread.
import { buildLiquidityPairs } from "@/lib/liquidityPairs";

self.onmessage = (e: MessageEvent) => {
  try {
    (self as any).postMessage({ type: "result", result: buildLiquidityPairs(e.data.legs, e.data.opts) });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
