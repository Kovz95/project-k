// Runs the ratio matrix on its worker. See lib/ratioMatrix.ts.
import { RealWorkerPool } from "./realWorkerPool";
import { ratioSince, type RatioMatrixResult, type RatioSeries } from "./ratioMatrix";

export type RatioMatrixData = RatioMatrixResult & { missing: string[]; stale: string[] };
export interface RatioProgress { phase: string; done: number; total: number }

export async function fetchRatioMatrix(
  ids: { id: string; label: string; market: string }[],
  given: RatioSeries[],
  opts: { trailingDays: number; asOf: number; onProgress?: (m: RatioProgress) => void },
): Promise<RatioMatrixData> {
  const { trailingDays, asOf, onProgress } = opts;
  const pool = new RealWorkerPool(() => new Worker(new URL("../workers/ratioMatrix.worker.ts", import.meta.url), { type: "module" }), 1);
  try {
    const out = await pool.run<RatioMatrixData>(
      { type: "ratioMatrix", ids, given, trailingDays, asOf, since: ratioSince(trailingDays, asOf), origin: self.location.origin },
      onProgress,
    );
    if (!out) throw new Error("The pair matrix returned nothing.");
    return out;
  } finally {
    pool.terminate();
  }
}
