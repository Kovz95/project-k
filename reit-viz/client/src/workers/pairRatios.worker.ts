// Pair Rank › Ratios off the main thread. Kernel is lib/pairRatios.ts.
import { screenRatios, type RatioScreen } from "@/lib/pairRatios";

self.onmessage = (e: MessageEvent) => {
  if (e.data?.type !== "ratios") return;
  try {
    const cols = screenRatios(e.data.screen as RatioScreen, (done, total) => (self as any).postMessage({ type: "progress", done, total }));
    // subarray views: copy to exact size so the transfer doesn't carry the slack.
    const a = cols.a.slice(), b = cols.b.slice(), vals = cols.vals.slice();
    (self as any).postMessage({ type: "result", result: { a, b, vals, count: cols.count } }, [a.buffer, b.buffer, vals.buffer]);
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
