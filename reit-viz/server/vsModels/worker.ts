// Weekly Ranks › Vs models nightly worker thread (server/vsModels/index.ts).
//
// Runs the CLIENT's own model code — lib/vsModelsCompute, the same function the page's Run
// button calls — against this server's HTTP API, so a nightly reading is exactly what the
// button would have produced. Browser globals come from the alerts stand-ins; there are no
// Web Workers in Node, so each Rank Matrix model takes its inline fallback.
//
// Protocol: "result" {result} after each job, "done" at the end.
import { parentPort, workerData } from "worker_threads";
import { engineOnNode } from "../engine";
import { installBrowserStandIns } from "../alerts/browserStandIns";
import type { ModelRun } from "@/lib/vsModels";
import type { RankPoint } from "@/lib/rankTrends";

export interface VsModelsJob {
  key: string;
  order: string[];
  history: RankPoint[];
  snapshots: Array<{ id: string; name: string; date: string; order: string[] }>;
  /** NY trading date the live run is stamped with. */
  today: string;
  mode: string;
  /** RMSettings of the user's last manual run (null = each model's defaults). */
  settings: unknown;
}
export interface VsModelsJobResult {
  key: string; ok: boolean; ms: number;
  live?: ModelRun; rebuilt?: ModelRun[]; names?: number;
  /** Models that failed (the run still saves what the others returned). */
  failed?: string[];
  error?: string;
}
interface Input { baseUrl: string; jobs: VsModelsJob[] }

const LEVEL_KEYS = ["subindustry", "industry", "industryGroup", "subsector", "sector"];
const { baseUrl, jobs } = workerData as Input;

/** The stored settings over each model's defaults, one section at a time. */
function settingsFrom<T extends object>(stored: unknown, defaults: T): T {
  if (!stored || typeof stored !== "object") return defaults;
  const out: any = { ...defaults };
  for (const k of Object.keys(defaults)) {
    const v = (stored as any)[k];
    if (v && typeof v === "object" && !Array.isArray(v)) out[k] = { ...(defaults as any)[k], ...v };
  }
  return out as T;
}

async function runJob(job: VsModelsJob): Promise<VsModelsJobResult> {
  const t0 = Date.now();
  // Loaded after the stand-ins: the client's data layer reads window.location at load.
  const { computeModelRuns, namesOf } = await import("@/lib/vsModelsCompute");
  const { resolveSettings } = await import("@/lib/rankMatrixRun");
  const { getTickers } = await import("@/lib/dataService");
  const { mergeChartPoints } = await import("@/lib/rankTrends");
  const meta = await getTickers().catch(() => []);
  const byT = new Map(meta.map((m: any) => [String(m.ticker).toUpperCase(), m]));
  const points = mergeChartPoints(job.history, job.snapshots, job.order, job.today);
  const names = namesOf(job.order, points).map((t) => {
    const m: any = byT.get(t.toUpperCase());
    const levels = Object.fromEntries(LEVEL_KEYS.map((k) => [k, String(m?.[k] ?? "")]));
    return { ticker: t, inWorkbook: !!m, group: levels.subindustry || levels.industry, levels };
  });
  const S = settingsFrom(job.settings, resolveSettings(false));
  const r = await computeModelRuns({ order: job.order, points, today: job.today, names, S, mode: job.mode, by: "nightly" }, () => {}, () => false);
  if (!r) throw new Error("cancelled");
  const failed = Object.entries(r.steps).filter(([, s]) => s?.status === "error").map(([k, s]) => `${k}: ${s!.error ?? "failed"}`);
  return { key: job.key, ok: true, live: r.live, rebuilt: r.rebuilt, names: names.length, failed, ms: Date.now() - t0 };
}

async function main(): Promise<void> {
  // Every indicator from the engine, as the pages compute it (server/engine.ts; the TypeScript if it doesn't start).
  await engineOnNode();
  installBrowserStandIns(baseUrl);
  for (const job of jobs) {
    const t0 = Date.now();
    let result: VsModelsJobResult;
    try { result = await runJob(job); }
    catch (e: any) { result = { key: job.key, ok: false, error: e?.message ?? String(e), ms: Date.now() - t0 }; }
    parentPort?.postMessage({ type: "result", result });
  }
  parentPort?.postMessage({ type: "done" });
}

main().catch((e) => parentPort?.postMessage({ type: "fatal", error: e?.message ?? String(e) }));
