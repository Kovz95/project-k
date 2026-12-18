// Wall scan worker — pattern + trendline detection for a batch of wall names
// off the main thread (lib/wallScan.ts is the kernel, shared with the inline
// fallback).
//
// Protocol:
//   in:  { items: { ticker, pts }[], opts }
//   out: { type: "result", result: WallScanHit[] } | { type: "error", error }
import { scanSeries } from "@/lib/wallScan";
import { onEngine } from "@/lib/engine/worker";

self.onmessage = onEngine((e: MessageEvent) => {
  const msg = e.data;
  if (!msg) return;
  try {
    const out = [];
    for (const it of msg.items ?? []) out.push(...scanSeries(it.ticker, it.pts, msg.opts));
    (self as any).postMessage({ type: "result", result: out });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
});
