// PCA group runs (docs/group-scope-plan.md §2.6). Loads, aligns and factors a
// group here, so none of it touches the main thread. The run is lib/pcaGroupRun's
// (pcaGroupCompute), which a run started elsewhere calls too.
//
// Protocol:
//   in:  { type: "groupPca", ids, given, since, origin, minObs, numComponents, kClusters, standardizeMode, mode }
//   out: { type: "progress", phase, done, total } then { type: "result", result } or { type: "error", error }
import { pcaGroupCompute, type PcaGroupAsk } from "@/lib/pcaGroupRun";

const post = (msg: unknown) => (self as any).postMessage(msg);

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data;
  if (msg?.type !== "groupPca") return;
  try {
    const result = await pcaGroupCompute(msg as PcaGroupAsk, (p) => post({ type: "progress", ...p }));
    post({ type: "result", result });
  } catch (err: any) {
    post({ type: "error", error: err?.message ?? String(err) });
  }
};
