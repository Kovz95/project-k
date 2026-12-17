// Starting the engine for Charts in this page (docs/one-indicator-library-plan.md step 3). main.tsx starts it before the
// first render; from then on Charts' indicators (./charts) are the engine's. A chart drawn before it was ready draws
// again when it is (./chartsRev).
import { engineReady } from "./browser";
import { chartsEngine } from "./charts";
import { engineSeries } from "./index";
import { chartsEngineSettled } from "./chartsRev";

let state: "off" | "starting" | "on" | "failed" = "off";
let started: Promise<void> | null = null;

/** Starts the engine and turns it on for Charts (once). A failure is logged and Charts keeps its TypeScript. */
export function startChartsEngine(): Promise<void> {
  started ??= (async () => {
    state = "starting";
    const t0 = performance.now();
    try {
      await engineReady();
      // One small reading first: the engine's first call pays once for what every later one reuses (about 7 ms in
      // Chrome), which is better paid here than by the first chart; and an engine that can't answer it stays off.
      const warm = engineSeries("rsi(14)", Float64Array.from({ length: 64 }, (_, i) => 100 + Math.sin(i / 3)));
      if (!Number.isFinite(warm[63])) throw new Error("the engine's first reading came back empty");
      chartsEngine(true);
      state = "on";
      // For the Charts probe (verify-prod): how long the engine took to start in this page.
      (globalThis as { __vizEngine?: unknown }).__vizEngine = { state, ms: Math.round(performance.now() - t0) };
    } catch (e) {
      state = "failed";
      (globalThis as { __vizEngine?: unknown }).__vizEngine = { state, ms: Math.round(performance.now() - t0) };
      console.error("Charts: the indicator engine didn't start, so Charts computes with its own TypeScript", e);
    }
    chartsEngineSettled();
  })();
  return started;
}

/** Where the engine is in this page: off (not asked for), starting, on, or failed. */
export function chartsEngineState(): typeof state {
  return state;
}
