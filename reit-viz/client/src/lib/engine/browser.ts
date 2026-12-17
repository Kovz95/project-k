// Loading the engine in the browser and in its workers. The file is fetched and compiled once per page (the
// browser caches both); a worker can be handed the page's compiled module (engineModule()) instead of fetching.
import wasmUrl from "./engine.wasm?url";
import { startEngine } from "./index";

let compiled: Promise<WebAssembly.Module> | null = null;

export function engineModule(): Promise<WebAssembly.Module> {
  compiled ??= (async () => {
    const res = await fetch(wasmUrl);
    if (!res.ok) throw new Error(`engine.wasm: HTTP ${res.status}`);
    try {
      return await WebAssembly.compileStreaming(res.clone());
    } catch {
      return WebAssembly.compile(await res.arrayBuffer()); // a server that doesn't say application/wasm
    }
  })();
  return compiled;
}

/** Starts the engine in this thread; resolves when engineSeries() can be called. */
export async function engineReady(module?: WebAssembly.Module): Promise<void> {
  await startEngine(module ?? (await engineModule()));
}
