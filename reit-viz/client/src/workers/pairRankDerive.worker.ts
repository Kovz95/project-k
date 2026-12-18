// Pair Rank results for a large run: ranks and stats first, then the cyclic-triangle
// census with progress, so the Rank tab never waits on it. Kernel is lib/pairRank.ts.
//
// Protocol:
//   in:  { type: "derive", n, s, conf, groups, legs, aggregation, tau, confMin }
//   out: { type: "derived", core }, { type: "censusProgress", fraction }, { type: "census", census }
//        { type: "error", error }
import { deriveResult, triangleCensusBits, type VerdictMatrix } from "@/lib/pairRankStats";

const post = (msg: unknown) => (self as any).postMessage(msg);

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  if (msg?.type !== "derive") return;
  try {
    const { n, s, conf, groups, legs, aggregation, tau, confMin } = msg;
    const m: VerdictMatrix = { n, s, conf };
    const core = deriveResult(m, groups, legs, aggregation, tau, confMin, (sub) => triangleCensusBits(sub, tau, confMin, 1));
    post({ type: "derived", core });
    let last = 0;
    const census = triangleCensusBits(m, tau, confMin, 300, (fraction) => {
      if (fraction - last >= 0.02 || fraction === 1) { last = fraction; post({ type: "censusProgress", fraction }); }
    });
    post({ type: "census", census });
  } catch (err: any) {
    post({ type: "error", error: err?.message ?? String(err) });
  }
};
