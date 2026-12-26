// Starts the alert engine (client/src/lib/engine, docs/one-indicator-library-plan.md) in Node: server jobs, scripts
// and tests. The browser and its workers use client/src/lib/engine/browser.ts instead.
import fs from "node:fs";
import path from "node:path";
import { startEngine } from "../client/src/lib/engine/index";
import { engineOnInThread } from "../client/src/lib/engine/thread";

/** engine.wasm: ENGINE_WASM, else beside the server bundle (dist/), else the client's (scripts/build-engine.mjs). */
export function engineFile(): string {
  const candidates = [
    process.env.ENGINE_WASM,
    path.resolve(process.cwd(), "dist/engine.wasm"),
    path.resolve(process.cwd(), "client/src/lib/engine/engine.wasm"),
  ].filter((p): p is string => !!p);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error(`no engine.wasm (looked in ${candidates.join(", ")}): run node scripts/build-engine.mjs`);
  return found;
}

/** Starts the engine in this thread (once); then engineSeries() and the batches can be called. */
export async function engineReadyNode(file = engineFile()): Promise<void> {
  await startEngine(await WebAssembly.compile(fs.readFileSync(file)));
}

/** Starts the engine in this thread and turns the door (client/src/lib/engine/charts) on, so a server job computes every
 *  indicator as the pages do (one-indicator-library step 4); once per thread, later calls wait for the first. An engine
 *  that doesn't start is logged, and the job computes with the TypeScript, as before. Resolves whether it is on. */
let onInThread: Promise<boolean> | null = null;
export function engineOnNode(file?: string): Promise<boolean> {
  return (onInThread ??= (async () => {
    try {
      await engineReadyNode(file);
      engineOnInThread();
      return true;
    } catch (e) {
      console.error("[engine] the indicator engine didn't start in this thread, so it computes with the TypeScript:", (e as Error)?.message ?? e);
      return false;
    }
  })());
}
