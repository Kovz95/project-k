// Daily Ranks worker thread (server/dailyRanks/index.ts): runs one setup with the client's own code
// (lib/dailyRankRun) against this server's HTTP API, so the list is computed from exactly what the
// pages read. Browser globals come from the alerts stand-ins.
//
// Protocol: one "result" {output} or "fatal" {error}.
import { parentPort, workerData } from "worker_threads";
import { installBrowserStandIns } from "../alerts/browserStandIns";
import { nextNyseTradingDay } from "@shared/usMarketCalendar";
import type { DailyJob, DailyJobOutput } from "@/lib/dailyRankRun";
import { engineOnNode } from "../engine";

export interface DailyWorkerInput { baseUrl: string; mode: string; job: Omit<DailyJob, "nextSession"> }
export type DailyWorkerOutput = DailyJobOutput;

async function main(): Promise<void> {
  const { baseUrl, mode, job } = workerData as DailyWorkerInput;
  installBrowserStandIns(baseUrl);
  // In a browser `window` is the global object. Without this, tsx's own parser (dev only) reads
  // self.Int8Array off the stand-in and fails.
  Object.setPrototypeOf((globalThis as any).window, globalThis);
  // The client keeps some loaders per data mode, read once when they load (lib/dataModeBoot).
  localStorage.setItem("reit-viz:data-mode", mode);
  const { runDailySetup } = await import("@/lib/dailyRankRun");
  // Pair Rank's kernel and pipes read the alert engine (one indicator library step 4 part 3), and the list's history is
  // the engine's numbers (dailyRank's DAILY_RECIPE): with no engine there is no list, and the 10:00 UTC run tries again.
  if (!(await engineOnNode())) throw new Error("the indicator engine didn't start, so no list was made");
  parentPort?.postMessage({ type: "result", output: await runDailySetup({ ...job, nextSession: nextNyseTradingDay }) });
}

main().catch((e) => parentPort?.postMessage({ type: "fatal", error: e?.message ?? String(e) }));
