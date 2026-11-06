// Runs every Scanner pair (N choose 2) on Web Workers. Falls back to a yielding
// main-thread loop over the same kernel if workers can't start. Rows come back in
// nested (a, b) order whichever worker finishes first.
import { scannerPairRow, type PairResult, type ScannerPoint } from "@/lib/scannerPairRow";
import { createYielder } from "@/lib/yieldMain";

export interface ScannerPairsInput {
  tickers: string[];
  classes: string[];
  prices: ScannerPoint[][];
  onProgress?: (done: number, total: number, label: string) => void;
  isCancelled?: () => boolean;
}

const pairsInRow = (n: number, a: number) => n - a - 1;

/** Main-thread path for the given rows, yielding so the tab stays responsive. */
export async function scannerPairRowsInline(input: ScannerPairsInput, rowsToDo: number[], out: PairResult[][], startDone = 0): Promise<number> {
  const { tickers, classes, prices, onProgress, isCancelled } = input;
  const total = (tickers.length * (tickers.length - 1)) / 2;
  const tick = createYielder();
  let done = startDone;
  for (const a of rowsToDo) {
    const rows: PairResult[] = [];
    for (let b = a + 1; b < tickers.length; b++) {
      if (isCancelled?.()) { out[a] = rows; return done; }
      rows.push(scannerPairRow(tickers[a], tickers[b], classes[a], classes[b], prices[a], prices[b]));
      done++;
      await tick();
    }
    out[a] = rows;
    onProgress?.(done, total, `${tickers[a]} (${done.toLocaleString()}/${total.toLocaleString()})`);
  }
  return done;
}

export async function runScannerPairs(input: ScannerPairsInput): Promise<PairResult[]> {
  const { tickers, classes, prices, onProgress, isCancelled } = input;
  const n = tickers.length;
  if (n < 2) return [];
  const total = (n * (n - 1)) / 2;
  const out: PairResult[][] = new Array(n);
  const lanes = Math.min(4, Math.max(1, ((typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4) - 1), n);
  const queue = Array.from({ length: Math.max(0, n - 1) }, (_, a) => a);
  const inFlight = new Map<Worker, number>();
  let done = 0;

  await new Promise<void>((resolve) => {
    const workers: Worker[] = [];
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearInterval(watch);
      for (const w of workers) w.terminate();
      resolve();
    };
    const feed = (w: Worker) => {
      const a = queue.shift();
      if (a === undefined) {
        if (inFlight.size === 0) finish();
        return;
      }
      inFlight.set(w, a);
      w.postMessage({ type: "row", a });
    };
    const lost = (w: Worker) => {
      const a = inFlight.get(w);
      if (a !== undefined) { queue.unshift(a); inFlight.delete(w); }
      const i = workers.indexOf(w);
      if (i >= 0) workers.splice(i, 1);
      w.terminate();
      if (workers.length === 0) finish(); // the inline pass below takes what's left
    };
    // Cancel has no message to ride on, so poll for it.
    const watch = setInterval(() => { if (isCancelled?.()) finish(); }, 200);
    try {
      const series = prices.map((p) => ({ dates: p.map((x) => x.time), values: Float64Array.from(p, (x) => x.value) }));
      for (let i = 0; i < lanes; i++) {
        const w = new Worker(new URL("../workers/scannerPairs.worker.ts", import.meta.url), { type: "module" });
        workers.push(w);
        w.onmessage = (e: MessageEvent) => {
          const msg = e.data;
          if (msg?.type === "error") { lost(w); return; }
          out[msg.a] = msg.rows;
          inFlight.delete(w);
          done += pairsInRow(n, msg.a);
          onProgress?.(done, total, `${tickers[msg.a]} (${done.toLocaleString()}/${total.toLocaleString()})`);
          feed(w);
        };
        w.onerror = () => lost(w);
        w.postMessage({ type: "init", tickers, classes, series });
        feed(w);
      }
    } catch {
      for (const w of [...workers]) lost(w);
      finish();
    }
  });

  if (!isCancelled?.()) {
    const left = [...inFlight.values(), ...queue].sort((x, y) => x - y);
    if (left.length) await scannerPairRowsInline(input, left, out, done);
  }
  const flat: PairResult[] = [];
  for (const rows of out) if (rows) for (const r of rows) flat.push(r);
  return flat;
}
