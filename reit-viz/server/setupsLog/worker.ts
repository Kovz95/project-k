// Setups monthly-log worker thread (server/setupsLog/index.ts; docs/pair-setups-log.md).
//
// Runs the CLIENT's Setups engine — the one the Pair Rank › Setups tab runs in its Web Worker
// — so a log entry is exactly what the tab would have shown on that month-end: the same
// loader (POST /api/yahoo-prices/bars on this server), lib/pairSetupsRun with asOf = the
// month-end, then lib/setupsLog's compaction. Heavy (every pair × every month-end), hence a
// worker: the server's event loop never waits on it.
//
// Protocol: "start" {key} before each job, "result" {result} after it, "done" at the end.
import { parentPort, workerData } from "worker_threads";
import { engineOnNode } from "../engine";
import { installBrowserStandIns } from "../alerts/browserStandIns";
import { loadBars, type BarRow } from "@/lib/yahooBars";
import { runPairSetups, type SetupsBarRow } from "@/lib/pairSetupsRun";
import { compactSetupsResult, setupsLogCfg, type SetupsLogPayload, type SetupsLogSettings } from "@/lib/setupsLog";

export interface SetupsLogJob { key: string; legs: string[]; settings: SetupsLogSettings; asOf: string }
export interface SetupsLogJobResult { key: string; ok: boolean; payload?: SetupsLogPayload; missing?: string[]; error?: string; ms: number }
interface Input { baseUrl: string; jobs: SetupsLogJob[] }

const MARKET = "VNQ";
const { baseUrl, jobs } = workerData as Input;

async function runJob(job: SetupsLogJob): Promise<SetupsLogJobResult> {
  const t0 = Date.now();
  const ids = [...new Set([...job.legs, ...(job.settings.market ? [MARKET] : [])])];
  const rows: Record<string, BarRow> = {};
  const report = await loadBars(ids, {
    origin: baseUrl,
    fields: ["opens", "highs", "lows", "closes", "adjCloses"],
    onChunk: (chunk) => { Object.assign(rows, chunk); },
  });
  const bars: Record<string, SetupsBarRow> = {};
  for (const l of job.legs) if (rows[l]) bars[l] = rows[l];
  // The month-end's bar must be in: most legs priced on asOf, or the entry is refused (the
  // nightly tries again) rather than logged a day short.
  const withBar = job.legs.filter((l) => bars[l]?.dates?.includes(job.asOf)).length;
  if (withBar < Math.max(3, Math.ceil(job.legs.length * 0.6))) {
    throw new Error(`prices for ${job.asOf} are in for only ${withBar} of ${job.legs.length} names — not logged`);
  }
  const market = job.settings.market && rows[MARKET] ? rows[MARKET] : null;
  const result = runPairSetups({
    legs: job.legs, bars, market, cfg: setupsLogCfg(job.settings), zMin: job.settings.zMin, aggregation: job.settings.aggregation, asOf: job.asOf,
  });
  if (result.asOf !== job.asOf) throw new Error(`the run read ${result.asOf}, not ${job.asOf}`);
  return { key: job.key, ok: true, payload: compactSetupsResult(result, bars, job.settings.aggregation), missing: report.missing, ms: Date.now() - t0 };
}

async function main(): Promise<void> {
  // Every indicator from the engine, as the pages compute it (server/engine.ts; the TypeScript if it doesn't start).
  await engineOnNode();
  installBrowserStandIns(baseUrl);
  for (const job of jobs) {
    parentPort?.postMessage({ type: "start", key: job.key });
    const t0 = Date.now();
    let result: SetupsLogJobResult;
    try { result = await runJob(job); }
    catch (e: any) { result = { key: job.key, ok: false, error: e?.message ?? String(e), ms: Date.now() - t0 }; }
    parentPort?.postMessage({ type: "result", result });
  }
  parentPort?.postMessage({ type: "done" });
}

main().catch((e) => parentPort?.postMessage({ type: "fatal", error: e?.message ?? String(e) }));
