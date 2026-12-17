// The one indicator library (docs/one-indicator-library-plan.md): the alert engine's Go code (stockalert/indicator
// and the condition language stockalert/expr), compiled to WebAssembly by scripts/build-engine.mjs. Every indicator
// viz computes is to come through here, so Charts, the research pages and the alerts read one copy of the maths.
//
// Start it once per thread: engineReady() (./browser) in the browser and its workers, startEngine() with a compiled
// module anywhere (Node reads the file). Then engineSeries() is synchronous.
import "./wasm_exec.js";

/** Bars as the engine reads them. A caller with closes only passes the closes alone. */
export interface EngineBars {
  open: ArrayLike<number>;
  high: ArrayLike<number>;
  low: ArrayLike<number>;
  close: ArrayLike<number>;
  volume: ArrayLike<number>;
}

type SeriesFn = (expression: string, bars: Uint8Array, n: number, out: Uint8Array) => string | null;
type BatchFn = (expression: string, bars: Uint8Array, lens: Uint8Array, cols: number, out: Uint8Array) => string | null;

let started: Promise<void> | null = null;
let memory: WebAssembly.Memory | null = null;
let seriesFn: SeriesFn | null = null;
let batchFn: BatchFn | null = null;

/** Starts the engine in this thread from a compiled module (once; later calls return the first start). */
export function startEngine(module: WebAssembly.Module): Promise<void> {
  started ??= (async () => {
    const g = globalThis as any;
    const go = new g.Go();
    const instance = await WebAssembly.instantiate(module, go.importObject);
    memory = instance.exports.mem as WebAssembly.Memory;
    void go.run(instance); // runs main() until it waits for calls; the functions are set by then
    if (!g.vizEngineReady) throw new Error("the engine didn't start");
    seriesFn = g.vizEngineSeries;
    batchFn = g.vizEngineBatch;
  })();
  return started;
}

export function engineStarted(): boolean {
  return seriesFn != null;
}

/** The engine's memory in this thread, in bytes. */
export function engineMemoryBytes(): number {
  return memory?.buffer.byteLength ?? 0;
}

function columns(bars: EngineBars | ArrayLike<number>): { bytes: Uint8Array; n: number } {
  if (!("close" in bars)) {
    const f = bars instanceof Float64Array ? bars : Float64Array.from(bars);
    return { bytes: new Uint8Array(f.buffer, f.byteOffset, f.byteLength), n: f.length };
  }
  const n = bars.close.length;
  const f = new Float64Array(5 * n);
  [bars.open, bars.high, bars.low, bars.close, bars.volume].forEach((c, k) => f.set(c, k * n));
  return { bytes: new Uint8Array(f.buffer), n };
}

/**
 * One expression's line on the bars, in the alert engine's words ("rsi(14)", "bbands(20, 2, type='upper')",
 * "zscore(rsi(14), lookback=20)"): every bar's reading, NaN where there is none.
 */
export function engineSeries(expression: string, bars: EngineBars | ArrayLike<number>): Float64Array {
  if (!seriesFn) throw new Error("the engine isn't started: await engineReady() first");
  const { bytes, n } = columns(bars);
  const out = new Float64Array(n);
  if (n === 0) return out;
  const err = seriesFn(expression, bytes, n, new Uint8Array(out.buffer));
  if (err) throw new Error(`${expression}: ${err}`);
  return out;
}

/** engineSeries, as the research pages' (number | null)[] lines: null where there is no reading. */
export function engineLine(expression: string, bars: EngineBars | ArrayLike<number>): (number | null)[] {
  return Array.from(engineSeries(expression, bars), (v) => (Number.isNaN(v) ? null : v));
}

/** One expression on many closes-only series in one call into the engine. */
export function engineBatchCloses(expression: string, series: ArrayLike<number>[]): Float64Array[] {
  if (!batchFn) throw new Error("the engine isn't started: await engineReady() first");
  const lens = Int32Array.from(series, (s) => s.length);
  const total = lens.reduce((a, b) => a + b, 0);
  const f = new Float64Array(total);
  let at = 0;
  for (const s of series) { f.set(s, at); at += s.length; }
  const out = new Float64Array(total);
  const err = batchFn(expression, new Uint8Array(f.buffer), new Uint8Array(lens.buffer), 1, new Uint8Array(out.buffer));
  if (err) throw new Error(`${expression}: ${err}`);
  at = 0;
  return Array.from(lens, (n) => out.subarray(at, (at += n)));
}
