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
//   out: { type: "result", result: ChunkResult }
//        { type: "error", error }
import { scorePairChunk, type ChunkPayload, type JudgeDef } from "@/lib/pairRank";

let catalogPromise: Promise<Record<string, JudgeDef>> | null = null;
function loadCatalog(): Promise<Record<string, JudgeDef>> {
  if (!catalogPromise) {
    catalogPromise = import("@/lib/pairRankCatalog").then((m) => m.catalogJudges());
  }
  return catalogPromise;
}

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data;
  if (!msg || msg.type !== "run") return;
  try {
    const payload = msg.payload as ChunkPayload;
    const needsCatalog = payload.specs.some((s) => s.id.startsWith("catalog:"));
    const extra = needsCatalog ? await loadCatalog() : undefined;
    const result = scorePairChunk(payload, extra);
    (self as any).postMessage({ type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
