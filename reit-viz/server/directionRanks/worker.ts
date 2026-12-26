// Direction Ranks worker thread (server/directionRanks/index.ts): runs one group with the client's
// own code (lib/directionRun) against this server's HTTP API, like the Daily Ranks worker.
//
// Protocol: one "result" {output} or "fatal" {error}.
import { parentPort, workerData } from "worker_threads";
import { installBrowserStandIns } from "../alerts/browserStandIns";
import type { DirectionJob, DirectionOutput } from "@/lib/directionRun";
import { engineOnNode } from "../engine";

export interface DirectionWorkerInput { baseUrl: string; mode: string; job: DirectionJob }
export type DirectionWorkerOutput = DirectionOutput;

async function main(): Promise<void> {
  const { baseUrl, mode, job } = workerData as DirectionWorkerInput;
  installBrowserStandIns(baseUrl);
  // In a browser `window` is the global object (see server/dailyRanks/worker.ts).
  Object.setPrototypeOf((globalThis as any).window, globalThis);
  localStorage.setItem("reit-viz:data-mode", mode);
  // Pair Rank's kernel reads the alert engine (one indicator library step 4 part 3), and the runs are the engine's numbers
  // (DIRECTION_RECIPE): with no engine there is no run.
  if (!(await engineOnNode())) throw new Error("the indicator engine didn't start, so no run was made");
  const { runDirection } = await import("@/lib/directionRun");
  parentPort?.postMessage({ type: "result", output: await runDirection(job) });
}

main().catch((e) => parentPort?.postMessage({ type: "fatal", error: e?.message ?? String(e) }));
