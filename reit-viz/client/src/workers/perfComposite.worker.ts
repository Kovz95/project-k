// Event Lab › Performance composite rows off the main thread (docs/eventlab-path-sparklines-plan.md S1.6).
// A 72-leg pair set is 2,556 pairs: building each pair's ratio bars and its seasonal scan on the
// main thread froze the page for ~50 s and starved the path sparklines. Kernel: lib/perfCompositeRows
// (the page's inline fallback runs the same functions).
//
// Protocol:
//   in:  { type: "pairs", id, legs: PackedLeg[], defs: {def, legs}[], opts: CompositeRowsOpts }
//        { type: "baskets", id, items: {subject, dates, values}[], opts: CompositeRowsOpts & { view } }
//   out: { type: "ready" } (on load — the client falls back to inline if it never comes)
//        { type: "progress", id, done, total } · { type: "result", id, result } · { type: "error", id, error }
import { buildPairRows, buildBasketRows, unpackBarsArr } from "@/lib/perfCompositeRows";

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  if (!msg || (msg.type !== "pairs" && msg.type !== "baskets")) return;
  const post = (m: unknown) => (self as any).postMessage(m);
  try {
    const result = msg.type === "pairs"
      ? buildPairRows(msg.legs, msg.defs, msg.opts, (done, total) => post({ type: "progress", id: msg.id, done, total }))
      : buildBasketRows(msg.items.map((it: any) => ({ subject: it.subject, bars: unpackBarsArr(it) })), msg.opts);
    post({ type: "result", id: msg.id, result });
  } catch (err: any) {
    post({ type: "error", id: msg.id, error: err?.message ?? String(err) });
  }
};

(self as any).postMessage({ type: "ready" });
