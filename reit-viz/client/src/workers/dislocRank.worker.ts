// Disloc › Reversion rank worker. Kernel: lib/dislocRank.ts.
//   in:  { type: "rank", series, pairs: [a, b][], cfg } | { type: "validate", series, cfg } | { type: "history", series, pairs, asOfs, cfg }
//   out: { type: "progress", done, total } · { type: "result", result } · { type: "error", error }
import { pairsNow, pairsHistory, validateDisloc, type TickerSeries } from "@/lib/dislocRank";

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  if (!msg) return;
  try {
    const series = msg.series as TickerSeries[];
    const post = (done: number, total: number) => (self as any).postMessage({ type: "progress", done, total });
    let result: unknown;
    if (msg.type === "rank") {
      result = pairsNow(series, msg.pairs as Array<[string, string]>, msg.cfg, post);
    } else if (msg.type === "history") {
      // Rank Matrix Validate: each pair's call at each month-end, point-in-time.
      result = pairsHistory(series, msg.pairs as Array<[string, string]>, msg.asOfs, msg.cfg, post);
    } else if (msg.type === "validate") {
      result = validateDisloc(series, msg.cfg, post);
    } else return;
    (self as any).postMessage({ type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
