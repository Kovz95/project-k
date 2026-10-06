// Attribution Screener worker — holds the loaded series and runs the screen /
// event-study kernels off the main thread (lib/attributionScreen.ts, shared
// with the page's inline fallback).
//
// Protocol (request/response by id, so data is sent once and reused):
//   in:  { id, type: "load" | "screen" | "study" | "triggers", payload }
//   out: { id, ok: true, result } | { id, ok: false, error }
import { createAttrEngine } from "@/lib/attributionScreen";

const engine = createAttrEngine();

self.onmessage = (e: MessageEvent) => {
  const { id, type, payload } = e.data ?? {};
  try {
    const fn = (engine as any)[type];
    if (typeof fn !== "function") throw new Error(`unknown request ${type}`);
    (self as any).postMessage({ id, ok: true, result: fn(payload) });
  } catch (err: any) {
    (self as any).postMessage({ id, ok: false, error: err?.message ?? String(err) });
  }
};
