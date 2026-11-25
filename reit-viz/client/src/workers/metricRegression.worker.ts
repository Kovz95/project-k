// Correlation › Regression worker: the fits, placebo and time-shift runs off the main
// thread. Kernel: lib/metricRegression.ts (the page's inline fallback is the same code).
//
// Protocol:
//   in:  { type: "run", data: RegData, cfg: RegCfg }
//   out: { type: "progress", done, total } | { type: "result", result: RegResult } | { type: "error", error }
import { runRegression } from "@/lib/metricRegression";

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  if (!msg || msg.type !== "run") return;
  try {
    (self as any).postMessage({ type: "result", result: runRegression(msg.data, msg.cfg, (done, total) => (self as any).postMessage({ type: "progress", done, total })) });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
