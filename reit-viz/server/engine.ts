// Starts the alert engine (client/src/lib/engine, docs/one-indicator-library-plan.md) in Node: server jobs, scripts
// and tests. The browser and its workers use client/src/lib/engine/browser.ts instead.
import fs from "node:fs";
import path from "node:path";
import { startEngine } from "../client/src/lib/engine/index";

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
