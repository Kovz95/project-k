// Starting the engine for Charts in this page (docs/one-indicator-library-plan.md steps 3 and 8). main.tsx starts it
// before the first render; Charts' indicators (./charts) are the engine's, with no TypeScript behind them. A chart drawn
// before it was ready draws again when it is (./chartsRev); a page where it failed says so (EngineOffBanner).
import { engineReady } from "./browser";
import { engineOnInThread } from "./thread";
import { chartsEngineSettled } from "./chartsRev";

let state: "off" | "starting" | "on" | "failed" = "off";
let started: Promise<void> | null = null;
let failedWhy = "";

/** Starts the engine and turns it on for Charts (once). A failure is logged and shown: the page draws no indicators. */
export function startChartsEngine(): Promise<void> {
  started ??= (async () => {
    state = "starting";
    const t0 = performance.now();
    try {
      await engineReady();
      // One small reading first (./thread): an engine that can't answer it stays off.
      engineOnInThread();
      state = "on";
      // For the Charts probe (verify-prod): how long the engine took to start in this page.
      (globalThis as { __vizEngine?: unknown }).__vizEngine = { state, ms: Math.round(performance.now() - t0) };
    } catch (e) {
      state = "failed";
      failedWhy = (e as Error)?.message || String(e);
      (globalThis as { __vizEngine?: unknown }).__vizEngine = { state, ms: Math.round(performance.now() - t0) };
      console.error("Charts: the indicator engine didn't start, so this page draws no indicators", e);
    }
    chartsEngineSettled(state === "failed" ? failedWhy : undefined);
  })();
  return started;
}

/** Where the engine is in this page: off (not asked for), starting, on, or failed. */
export function chartsEngineState(): typeof state {
  return state;
}
