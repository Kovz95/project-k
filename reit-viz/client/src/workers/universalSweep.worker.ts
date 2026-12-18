// Universal Hit-Rate Screener worker — per-subject signal sweep off the main
// thread. Kernel: evaluateBundle in lib/universalSweep.ts (also the inline
// fallback), so worker and page produce identical rows.
//
// Protocol:
//   in:  { type: "run", payload: { bundle: SeriesBundle, settings: SweepSettings } }
//   out: { type: "result", result: QualifiedSetup[] } | { type: "error", error }
import { evaluateBundle } from "@/lib/universalSweep";
import { onEngine } from "@/lib/engine/worker";

const noYield = async () => {};

self.onmessage = onEngine(async (e: MessageEvent) => {
  const msg = e.data;
  if (!msg || msg.type !== "run") return;
  try {
    const rows = await evaluateBundle(msg.payload.bundle, msg.payload.settings, noYield);
    (self as any).postMessage({ type: "result", result: rows });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
});
