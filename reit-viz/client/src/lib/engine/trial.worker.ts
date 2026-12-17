// The one-library trial (docs/one-indicator-library-plan.md step 1), in a browser worker: the RSI Regime optimizer's
// sweep with today's RSI or the engine's. Driven by scripts/engine-trial-browser.mjs; not part of any page.
import { startEngine, engineLine, engineMemoryBytes } from "./index";
import { runRsiRegimeSweep, setRsiForTrial, type RsiSweepPayload } from "@/lib/rsiRegimeSweep";
import { weeklyDownsample } from "@/lib/weeklyDownsample";

let payloads: RsiSweepPayload[] = [];

// A result holds every signal's forward profile (megabytes): the page gets a hash of it, not the result.
function hash(s: string): string {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return (a >>> 0).toString(16) + (b >>> 0).toString(16) + ":" + s.length;
}

self.onmessage = async (ev: MessageEvent) => {
  const m = ev.data;
  if (m.type === "start") {
    const t0 = performance.now();
    await startEngine(m.module as WebAssembly.Module);
    (self as any).postMessage({ type: "started", ms: performance.now() - t0, memory: engineMemoryBytes() });
  } else if (m.type === "names") {
    payloads = (m.names as { closes: number[]; dates: string[] }[]).map((n) => {
      const weekly = weeklyDownsample({ dates: n.dates, closes: n.closes, adjCloses: n.closes }, "daily") as any;
      return {
        prices: n.closes, computePrices: weekly.closes as number[], weeklyExpanded: null, weekly,
        freqForCalc: "daily", freqForResample: "daily", signalMode: "zone", returnMode: "threshold",
        bandMin: 0.05, bandMax: 0.1, targetReturn: 0.05,
      };
    });
    (self as any).postMessage({ type: "ready", count: payloads.length });
  } else if (m.type === "sweep") {
    setRsiForTrial(m.impl === "engine" ? (prices, period) => engineLine(`rsi(${period})`, prices) : null);
    let ms = 0;
    const results: { hash: string; best: string | null; signal: string | null }[] = [];
    for (const p of payloads) {
      const t0 = performance.now();
      const r = await runRsiRegimeSweep(p);
      ms += performance.now() - t0;
      results.push({ hash: hash(JSON.stringify(r)), best: r?.bestConfig.configLabel ?? null, signal: r?.currentSignal ?? null });
    }
    (self as any).postMessage({ type: "swept", ms, results, memory: engineMemoryBytes() });
  }
};
