// Liquidity-matched pairs on the global universe (docs/group-scope-plan.md §2.6).
// Quadratic per group, so it stays off the main thread.
import { buildLiquidityPairs, computePairStats } from "@/lib/liquidityPairs";

self.onmessage = (e: MessageEvent) => {
  try {
    const m = e.data;
    const result = m.type === "stats" ? computePairStats(m.pairs, m.closes, m.window) : buildLiquidityPairs(m.legs, m.opts);
    (self as any).postMessage({ type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
