// Bull / bear P/FFO worker (docs/bull-bear-multiple-plan.md B1/B2). Kernel: lib/bullBearMultiple.
//   in:  { type: "rows", inputs, metas, rates, settings, subjects?, date? }
//        { type: "calibrate", inputs, metas, rates, settings, subjects?, every? }
//        { type: "validate", inputs, metas, rates, settings, subjects, groups?, every? } (lib/bullBearValidate)
//   out: { type: "progress", done, total } · { type: "result", result } · { type: "error", error }
import { buildContext, computeBullBearRows, calibrate } from "@/lib/bullBearMultiple";
import { runBullBearValidation } from "@/lib/bullBearValidate";

self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  try {
    if (m.type === "validate") {
      const result = runBullBearValidation(m, (phase, done, total) => (self as any).postMessage({ type: "progress", phase, done, total }));
      (self as any).postMessage({ type: "result", result });
      return;
    }
    const ctx = buildContext(m.inputs, m.metas, m.rates, m.settings, m.subjects);
    if (m.type === "rows") {
      (self as any).postMessage({ type: "result", result: computeBullBearRows(ctx, m.date) });
    } else if (m.type === "calibrate") {
      const result = calibrate(ctx, { every: m.every, onProgress: (done, total) => (self as any).postMessage({ type: "progress", done, total }) });
      (self as any).postMessage({ type: "result", result });
    } else {
      throw new Error(`unknown message type ${m?.type}`);
    }
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
