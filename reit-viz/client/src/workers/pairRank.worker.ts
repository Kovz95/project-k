// Pair Rank worker — scores a range of pairs off the main thread.
// Kernel lives in lib/pairRank.ts (shared with the page's inline fallback).
// The payload's Float64Array panel arrives intact via structured clone.
//
// Catalog-derived judges (lib/pairRankCatalog.ts) are loaded LAZILY and only
// when a spec asks for one: that module's import chain reaches dataService,
// which touches `window` at module scope and would otherwise kill this worker
// at evaluation time (→ sweepPool falls back to the main thread for EVERY run).
// If the lazy import fails, the chunk is reported as an error and the page's
// inline fallback scores it with the catalog judges instead.
//
// Protocol:
//   in:  { type: "run", payload: ChunkPayload }
//        { type: "validate", payload: ValidatePayload }   (walk-forward; emits progress)
//   out: { type: "result", result: ChunkResult | ValidateResult }
//        { type: "error", error }
//
// The kernel's RSI, MACD and moving-average judges and the builder's indicators read the alert engine (one indicator
// library step 4 part 3): onEngine starts it here before the first job, as in every research worker.
import { scorePairChunk, scorePairsAtDates, type ChunkPayload, type ValidatePayload, type JudgeDef, type JudgeSpec } from "@/lib/pairRank";
import { onEngine } from "@/lib/engine/worker";
import { chartsOnEngine } from "@/lib/engine/charts";

let catalogPromise: Promise<Record<string, JudgeDef>> | null = null;
function loadCatalog(): Promise<Record<string, JudgeDef>> {
  if (!catalogPromise) {
    catalogPromise = import("@/lib/pairRankCatalog").then((m) => m.catalogJudges());
  }
  return catalogPromise;
}

// Custom builder judges (lib/pairRankPipe → lib/indicatorCompute → the Charts
// indicator registry): also lazy, so plain runs don't load the registry.
let pipePromise: Promise<typeof import("@/lib/pairRankPipe")> | null = null;
function loadPipes() {
  if (!pipePromise) pipePromise = import("@/lib/pairRankPipe");
  return pipePromise;
}

self.onmessage = onEngine(async (e: MessageEvent) => {
  const msg = e.data;
  if (!msg || (msg.type !== "run" && msg.type !== "validate")) return;
  try {
    const specs = msg.payload.specs as JudgeSpec[];
    const needsCatalog = specs.some((s) => s.id.startsWith("catalog:"));
    const needsPipes = specs.some((s) => s.id.startsWith("pipe:"));
    let extra: Record<string, JudgeDef> | undefined = needsCatalog ? { ...(await loadCatalog()) } : undefined;
    if (needsPipes) {
      const pipes = await loadPipes();
      // A pipe on one of the engine's own indicators (lib/engineIndicators) has no line without it: the run's error.
      if (pipes.pipesReadEngine(specs) && !chartsOnEngine()) throw new Error("a judge reads one of the alert engine's indicators, and the engine didn't start in this worker");
      extra = { ...(extra ?? {}), ...pipes.pipeJudgesFor(specs) };
    }
    const result = msg.type === "validate"
      ? scorePairsAtDates(msg.payload as ValidatePayload, extra, (done) => (self as any).postMessage({ type: "progress", done }))
      : scorePairChunk(msg.payload as ChunkPayload, extra);
    (self as any).postMessage({ type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
});
