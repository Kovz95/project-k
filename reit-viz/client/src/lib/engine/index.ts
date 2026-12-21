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
  /** Each bar's day as days since 1970-01-01 (engineDays), for the functions that read the bars' dates
   *  (harsi_week_decile's weeks): engineSeries sends it as a sixth column (engine.go DatedColumns). */
  day?: ArrayLike<number>;
}

/** Each bar's day as days since 1970-01-01, for EngineBars' `day`, when every time is a date (YYYY-MM-DD: daily,
 *  weekly and monthly bars); undefined otherwise (intraday bars, whose session day isn't their UTC date). */
export function engineDays(times: ArrayLike<unknown>): Float64Array | undefined {
  const out = new Float64Array(times.length);
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    if (typeof t !== "string" || t.length !== 10 || t[4] !== "-" || t[7] !== "-") return undefined;
    const ms = Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 1, Number(t.slice(8, 10)));
    if (!Number.isFinite(ms)) return undefined;
    out[i] = ms / 86_400_000;
  }
  return out;
}

type SeriesFn = (expression: string, bars: Uint8Array, n: number, out: Uint8Array) => string | null;
type BatchFn = (expression: string, bars: Uint8Array, lens: Uint8Array, cols: number, out: Uint8Array) => string | null;
type RecordsFn = (expression: string, bars: Uint8Array, n: number, extra: Uint8Array | null) => string | [number, Uint8Array];
type LineFn = (expression: string, bars: Uint8Array, n: number, lack: number, out: Uint8Array) => string | [string, string];

let started: Promise<void> | null = null;
let memory: WebAssembly.Memory | null = null;
let seriesFn: SeriesFn | null = null;
let batchFn: BatchFn | null = null;
let recordsFn: RecordsFn | null = null;
let lineFn: LineFn | null = null;
/** The engine's exports that take their inputs in its own memory (vizSeriesIO): no js.Value per call. Builds before
 *  them have none, and engineSeries uses vizEngineSeries. */
let io: { words: (n: number) => number; series: (textBytes: number, n: number, cols: number) => number } | null = null;
/** vizRecordsIO, the records' way through the engine's memory; builds before it have none. */
let recordsIO: ((textBytes: number, n: number, cols: number, extra: number, room: number) => number) | null = null;
/** vizBatchIO, a batch's way through the engine's memory; builds before it have none. */
let batchIO: ((textBytes: number, count: number, cols: number) => number) | null = null;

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
    recordsFn = g.vizEngineRecords ?? null;
    lineFn = g.vizEngineLine ?? null;
    const ex = instance.exports as Record<string, unknown>;
    if (typeof ex.vizIO === "function" && typeof ex.vizSeriesIO === "function")
      io = { words: ex.vizIO as (n: number) => number, series: ex.vizSeriesIO as (t: number, n: number, c: number) => number };
    if (io && typeof ex.vizRecordsIO === "function") recordsIO = ex.vizRecordsIO as typeof recordsIO;
    if (io && typeof ex.vizBatchIO === "function") batchIO = ex.vizBatchIO as typeof batchIO;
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
  const cols = bars.day ? 6 : 5;
  // One buffer for every call up to IO_KEEP: the engine copies the bars out before it answers, so the next call may
  // overwrite them. A bigger call has its own, for the collector after it.
  if (scratch.length < cols * n && cols * n <= IO_KEEP) scratch = new Float64Array(Math.min(Math.max(cols * n, 2 * scratch.length), IO_KEEP));
  const f = cols * n <= IO_KEEP ? scratch.subarray(0, cols * n) : new Float64Array(cols * n);
  f.set(bars.open, 0);
  f.set(bars.high, n);
  f.set(bars.low, 2 * n);
  f.set(bars.close, 3 * n);
  f.set(bars.volume, 4 * n);
  if (bars.day) f.set(bars.day, 5 * n);
  return { bytes: new Uint8Array(f.buffer, 0, f.byteLength), n };
}
let scratch = new Float64Array(0);

const utf8 = new TextEncoder();
const utf8Text = new TextDecoder();

/** engineSeries through the engine's own memory: the expression, the bars and the line in one buffer of the engine's
 *  (vizSeriesIO). A 180-bar call costs about a quarter of what it does through js.FuncOf (6 µs, not 23). Only for a call
 *  that fits in what the engine keeps between calls (IO_KEEP, about 10,000 bars with their candles); null for a bigger
 *  one, which goes through vizEngineSeries: its cost is the bars', and the engine's collector takes its memory back. */
function seriesInMemory(expression: string, bars: EngineBars | ArrayLike<number>, door: NonNullable<typeof io>, mem: WebAssembly.Memory): Float64Array | null {
  const closes = !("close" in bars);
  const n = closes ? bars.length : bars.close.length;
  if (n === 0) return new Float64Array(0);
  const cols = closes ? 1 : bars.day ? 6 : 5;
  const text = utf8.encode(expression);
  const tw = Math.ceil(text.length / 8);
  if (tw + (cols + 1) * n > IO_KEEP || (closes && 4 * n > IO_KEEP)) return null;
  const at = door.words(tw + (cols + 1) * n); // may grow the memory: views are made after it
  new Uint8Array(mem.buffer, at, text.length).set(text);
  const f = new Float64Array(mem.buffer, at + tw * 8, cols * n);
  if (closes) f.set(bars);
  else {
    f.set(bars.open, 0);
    f.set(bars.high, n);
    f.set(bars.low, 2 * n);
    f.set(bars.close, 3 * n);
    f.set(bars.volume, 4 * n);
    if (bars.day) f.set(bars.day, 5 * n);
  }
  const err = door.series(text.length, n, cols);
  if (err) throw new Error(`${expression}: ${utf8Text.decode(new Uint8Array(mem.buffer, door.words(0), err))}`);
  return new Float64Array(mem.buffer, at + (tw + cols * n) * 8, n).slice();
}
/** engine_js.go's ioKeep: the float64s its buffers keep from call to call (512 KB). The page's own buffer for the
 *  bars keeps as many. */
const IO_KEEP = 1 << 16;

/**
 * One expression's line on the bars, in the alert engine's words ("rsi(14)", "bbands(20, 2, type='upper')",
 * "zscore(rsi(14), lookback=20)"): every bar's reading, NaN where there is none.
 */
export function engineSeries(expression: string, bars: EngineBars | ArrayLike<number>): Float64Array {
  if (!seriesFn) throw new Error("the engine isn't started: await engineReady() first");
  if (io && memory) {
    const line = seriesInMemory(expression, bars, io, memory);
    if (line) return line;
  }
  const { bytes, n } = columns(bars);
  const out = new Float64Array(n);
  if (n === 0) return out;
  const err = seriesFn(expression, bytes, n, new Uint8Array(out.buffer));
  if (err) throw new Error(`${expression}: ${err}`);
  return out;
}

/**
 * A drawing with more than a value a bar, as rows of `width` numbers each: the engine's record functions
 * (stockalert/indicator/records.go), such as "macd_sr_levels(12, 26, 9, 6)", every MACD S/R level with its span. `extra`
 * is the function's own column, one value a bar, when it takes one. `perBar` is how many values a bar the rows hold,
 * when the caller knows (one row a bar of `width`): the call then goes the way they fit, and is computed once.
 */
export function engineRecords(expression: string, bars: EngineBars | ArrayLike<number>, extra?: ArrayLike<number>, perBar?: number): { width: number; rows: Float64Array } {
  if (!recordsFn) throw new Error(seriesFn ? "this engine build has no records: rebuild it (node scripts/build-engine.mjs)" : "the engine isn't started: await engineReady() first");
  if (io && recordsIO && memory) {
    const r = recordsInMemory(expression, bars, extra, io, recordsIO, memory, perBar);
    if (r) return r;
  }
  const { bytes, n } = columns(bars);
  if (n === 0) return { width: 0, rows: new Float64Array(0) };
  const x = extra ? Float64Array.from(extra) : null;
  const r = recordsFn(expression, bytes, n, x ? new Uint8Array(x.buffer) : null);
  if (typeof r === "string") throw new Error(`${expression}: ${r}`);
  const [width, raw] = r;
  return { width, rows: new Float64Array(raw.buffer, raw.byteOffset, raw.byteLength / 8) };
}

/** Rows a records call leaves room for in the engine's memory, as values a bar, when its caller doesn't say: the widest
 *  research record is 7. A call whose rows need more (a book of levels on a long history) is asked again through
 *  vizEngineRecords; one whose caller says they won't fit goes there first. */
const RECORD_ROOM = 8;

/** engineRecords through the engine's own memory (vizRecordsIO), as seriesInMemory does for a line: the expression, the
 *  bars, the extra column and the rows in one buffer of the engine's. null when it doesn't fit there, or the rows need
 *  more room than it left: vizEngineRecords then. */
function recordsInMemory(
  expression: string, bars: EngineBars | ArrayLike<number>, extra: ArrayLike<number> | undefined,
  door: NonNullable<typeof io>, call: NonNullable<typeof recordsIO>, mem: WebAssembly.Memory, perBar?: number,
): { width: number; rows: Float64Array } | null {
  const closes = !("close" in bars);
  const n = closes ? bars.length : bars.close.length;
  if (n === 0) return { width: 0, rows: new Float64Array(0) };
  if (extra && extra.length !== n) return null;
  // A function that reads the bars' days (Major Levels' bar size and weeks) gets them as a sixth column.
  const cols = closes ? 1 : bars.day ? 6 : 5;
  const text = utf8.encode(expression);
  const tw = Math.ceil(text.length / 8), xn = extra ? n : 0, room = Math.max(1, Math.ceil(perBar ?? RECORD_ROOM)) * n;
  const words = tw + cols * n + xn + 1 + room;
  if (words > IO_KEEP || (closes && 4 * n > IO_KEEP)) return null;
  const at = door.words(words); // may grow the memory: views are made after it
  new Uint8Array(mem.buffer, at, text.length).set(text);
  const f = new Float64Array(mem.buffer, at + tw * 8, cols * n + xn);
  if (closes) f.set(bars);
  else {
    f.set(bars.open, 0);
    f.set(bars.high, n);
    f.set(bars.low, 2 * n);
    f.set(bars.close, 3 * n);
    f.set(bars.volume, 4 * n);
    if (bars.day) f.set(bars.day, 5 * n);
  }
  if (extra) f.set(extra, cols * n);
  const width = call(text.length, n, cols, extra ? 1 : 0, room);
  if (width < 0) {
    const msg = utf8Text.decode(new Uint8Array(mem.buffer, door.words(0), -width));
    if (msg.startsWith("rows: ")) return null;
    throw new Error(`${expression}: ${msg}`);
  }
  const out = new Float64Array(mem.buffer, at + (tw + cols * n + xn) * 8, 1 + room);
  return { width, rows: out.slice(1, 1 + out[0]) };
}

/** What a chart's bars don't have (Go's expr.BarsLack): "candles" when they are a line's closes standing in, "volume"
 *  when real candles have none. */
export type BarsLack = "nothing" | "candles" | "volume";
const LACK: Record<BarsLack, number> = { nothing: 0, candles: 1, volume: 2 };

/** Charts' Alert indicator: an expression's line, its name and whether it is in price units ("price"), or why there is
 *  none. It is Go's expr.ComputeLine, the code PriceService.ComputeSeries serves, so the refusals are the server's: what
 *  has no line (arithmetic, an index, a timeframe suffix) and what reads what the bars lack. */
export function engineAlertLine(
  expression: string, bars: EngineBars | ArrayLike<number>, lack: BarsLack,
): { label: string; pane: string; values: Float64Array } | { error: string } {
  if (!lineFn) throw new Error(seriesFn ? "this engine build has no Alert indicator: rebuild it (node scripts/build-engine.mjs)" : "the engine isn't started: await engineReady() first");
  const { bytes, n } = columns(bars);
  if (n === 0) return { error: "no bars" };
  const out = new Float64Array(n);
  const r = lineFn(expression, bytes, n, LACK[lack], new Uint8Array(out.buffer));
  if (typeof r === "string") return { error: r };
  return { label: r[0], pane: r[1], values: out };
}

/** engineSeries, as the research pages' (number | null)[] lines: null where there is no reading. */
export function engineLine(expression: string, bars: EngineBars | ArrayLike<number>): (number | null)[] {
  return Array.from(engineSeries(expression, bars), (v) => (Number.isNaN(v) ? null : v));
}

/** Values sent into the engine in one batch call, at most: 4 MB of closes, or 820 kB of each of five columns. A bigger
 *  batch goes in parts, so a thread's engine memory stays inside the plan's 64 MB (G1). A series longer than this goes
 *  alone. */
export const BATCH_VALUES = 1 << 19;

/** Told of each series the engine couldn't compute (index into the batch, the engine's reason); its line is all NaN. */
export type BatchErrors = (series: number, message: string) => void;

/** batch through the engine's memory (vizBatchIO): as many whole series to a call as fit in what it keeps (IO_KEEP), so
 *  a call's own cost, as much as a short RSI's, is paid once for them all. Fills out, and returns the series left to
 *  vizEngineBatch: one too long for the buffer alone, and every series of a call the engine failed on (vizEngineBatch
 *  names each one that fails). */
function batchInMemory(expression: string, series: (EngineBars | ArrayLike<number>)[], lens: number[], cols: 1 | 5, out: Float64Array[],
  door: NonNullable<typeof io>, call: NonNullable<typeof batchIO>, mem: WebAssembly.Memory): number[] {
  const text = utf8.encode(expression);
  const tw = Math.ceil(text.length / 8);
  const left: number[] = [];
  for (let from = 0; from < series.length; ) {
    let to = from, total = 0;
    while (to < series.length && tw + (to - from + 1) + (cols + 1) * (total + lens[to]) <= IO_KEEP && (cols === 5 || 4 * lens[to] <= IO_KEEP)) total += lens[to++];
    if (to === from) {
      left.push(from++);
      continue;
    }
    const k = to - from;
    const at = door.words(tw + k + (cols + 1) * total); // may grow the memory: views are made after it
    new Uint8Array(mem.buffer, at, text.length).set(text);
    const w = new Float64Array(mem.buffer, at, tw + k + cols * total);
    let p = tw + k;
    for (let q = from; q < to; q++) {
      const s = series[q], n = lens[q];
      w[tw + q - from] = n;
      if (cols === 1) w.set(s as ArrayLike<number>, p);
      else {
        const b = s as EngineBars;
        w.set(b.open, p);
        w.set(b.high, p + n);
        w.set(b.low, p + 2 * n);
        w.set(b.close, p + 3 * n);
        w.set(b.volume, p + 4 * n);
      }
      p += cols * n;
    }
    if (call(text.length, k, cols)) {
      for (let q = from; q < to; q++) left.push(q);
    } else {
      const lines = new Float64Array(mem.buffer, at + (tw + k + cols * total) * 8, total);
      let a = 0;
      for (let q = from; q < to; q++) out[q] = lines.slice(a, (a += lens[q]));
    }
    from = to;
  }
  return left;
}

function batch(expression: string, series: (EngineBars | ArrayLike<number>)[], cols: 1 | 5, onError?: BatchErrors): Float64Array[] {
  if (!batchFn) throw new Error("the engine isn't started: await engineReady() first");
  const lens = series.map((s) => ("close" in s ? s.close.length : s.length));
  const out: Float64Array[] = new Array(series.length);
  const rest = io && batchIO && memory ? batchInMemory(expression, series, lens, cols, out, io, batchIO, memory) : series.map((_, k) => k);
  // The rest through vizEngineBatch, in parts of BATCH_VALUES; rest[from + k] is a part's series k.
  for (let from = 0; from < rest.length; ) {
    let to = from, values = 0;
    while (to < rest.length && (to === from || values + cols * lens[rest[to]] <= BATCH_VALUES)) values += cols * lens[rest[to++]];
    const part = rest.slice(from, to).map((k) => lens[k]);
    const total = part.reduce((a, b) => a + b, 0);
    const f = new Float64Array(cols * total);
    let at = 0;
    for (let q = from; q < to; q++) {
      const s = series[rest[q]], n = lens[rest[q]];
      if (cols === 1) f.set(s as ArrayLike<number>, at);
      else {
        const b = s as EngineBars;
        [b.open, b.high, b.low, b.close, b.volume].forEach((c, j) => f.set(c, at + j * n));
      }
      at += cols * n;
    }
    const res = new Float64Array(total);
    const err = batchFn(expression, new Uint8Array(f.buffer), new Uint8Array(Int32Array.from(part).buffer), cols, new Uint8Array(res.buffer));
    if (err) {
      // "series 3: …; series 7: …", numbered within this part
      const parts = err.split(/; (?=series \d+: )/).map((p) => /^series (\d+): ([\s\S]*)$/.exec(p));
      if (!onError || parts.some((m) => !m)) {
        throw new Error(`${expression}: ${err.replace(/series (\d+)/g, (_, k) => `series ${rest[from + Number(k)]}`)}`);
      }
      for (const m of parts) onError(rest[from + Number(m![1])], m![2]);
    }
    at = 0;
    for (let q = from; q < to; q++) out[rest[q]] = res.subarray(at, (at += lens[rest[q]]));
    from = to;
  }
  return out;
}

/**
 * One expression on many series of bars (each a stock's, or a pair's ratio candles), in as few calls as fit. A series
 * the engine can't compute throws, or with onError is all NaN and reported there.
 */
export function engineBatch(expression: string, series: EngineBars[], onError?: BatchErrors): Float64Array[] {
  return batch(expression, series, 5, onError);
}

/** One expression on many closes-only series (open, high and low = the close, no volume). */
export function engineBatchCloses(expression: string, series: ArrayLike<number>[], onError?: BatchErrors): Float64Array[] {
  return batch(expression, series, 1, onError);
}
