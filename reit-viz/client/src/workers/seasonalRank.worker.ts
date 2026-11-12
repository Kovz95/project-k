// Seasonal Rank worker (docs/seasonal-rank-plan.md): ranks a scope at a date
// and walks the score forward with its placebos, off the main thread.
// Kernel: lib/seasonalRankRun.ts (shared with the page's inline fallback).
//
// Protocol:
//   in:  { type: "rank", payload: { input: PackedInput, asOf?: string } }
//        { type: "validate", payload: { input: PackedInput, cfg: SRValidateCfg } }
//        { type: "rankMany", payload: { input: PackedInput, asOfs: string[] } }  (Rank Matrix Validate)
//   out: { type: "stage", stage } · { type: "result", result } · { type: "error", error }
import { rankSeasonal, rankSeasonalMany, validateSeasonal, unpackBars, type PackedBars, type SRInput, type SRValidateCfg } from "@/lib/seasonalRankRun";

export type PackedInput = Omit<SRInput, "bars"> & { bars: PackedBars[] };

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  if (!msg || (msg.type !== "rank" && msg.type !== "validate" && msg.type !== "rankMany")) return;
  try {
    const p = msg.payload as { input: PackedInput; asOf?: string; asOfs?: string[]; cfg?: SRValidateCfg };
    const input: SRInput = { ...p.input, bars: p.input.bars.map(unpackBars) };
    const result = msg.type === "rank" ? rankSeasonal(input, p.asOf)
      : msg.type === "rankMany" ? rankSeasonalMany(input, p.asOfs ?? [])
      : validateSeasonal(input, p.cfg!, (stage) => (self as any).postMessage({ type: "stage", stage }));
    (self as any).postMessage({ type: "result", result });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
