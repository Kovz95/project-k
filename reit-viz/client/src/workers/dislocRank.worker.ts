// Disloc › Reversion rank worker. Kernel: lib/dislocRank.ts.
//   in:  { type: "rank", series, pairs: [a, b][], cfg } | { type: "validate", series, cfg }
//   out: { type: "progress", done, total } · { type: "result", result } · { type: "error", error }
import { pairNow, validateDisloc, type TickerSeries } from "@/lib/dislocRank";

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  if (!msg) return;
  try {
    const series = msg.series as TickerSeries[];
    const post = (done: number, total: number) => (self as any).postMessage({ type: "progress", done, total });
    let result: unknown;
    if (msg.type === "rank") {
      const by = new Map(series.map((s) => [s.ticker.toUpperCase(), s]));
      const pairs = msg.pairs as Array<[string, string]>;
      result = pairs.map(([a, b], i) => {
        const A = by.get(a.toUpperCase()), B = by.get(b.toUpperCase());
        if (i % 50 === 0) post(i, pairs.length);
        return A && B ? pairNow(A, B, msg.cfg) : null;
      });
    } else if (msg.type === "validate") {
      result = validateDisloc(series, msg.cfg, post);
    } else return;
    (self as any).postMessage({ type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
