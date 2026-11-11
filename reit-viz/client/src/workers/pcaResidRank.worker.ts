// PCA Residual Rank worker: aligns the group and runs the s-score walk-forward.
// Kernel lib/pcaResidRank.
//   in:  { type: "run", series: {ticker, dates, closes}[], cfg }
//   out: { type: "progress", done, total } · { type: "result", result: { now, months } } · { type: "error", error }
import { buildPRInput, computePcaResid, type PRCfg } from "@/lib/pcaResidRank";

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  if (!msg || msg.type !== "run") return;
  try {
    const cfg = msg.cfg as PRCfg;
    const inp = buildPRInput(msg.series, Math.round(cfg.years * 252) + cfg.W + cfg.h + 30);
    const result = computePcaResid(inp, cfg, (done, total) => (self as any).postMessage({ type: "progress", done, total }));
    (self as any).postMessage({ type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
