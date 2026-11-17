// Runs a Scanner replay on Web Workers, one past date per task. Falls back to a
// yielding main-thread loop over the same kernel if workers can't start.
import { replayDate, replayDates, type ReplayDay, type ReplayMode, type ReplaySignals } from "@/lib/scannerReplay";
import type { ScannerPoint } from "@/lib/scannerPairRow";
import { createYielder } from "@/lib/yieldMain";

export interface ReplayRunInput {
  mode: ReplayMode;
  names: string[];
  series: ScannerPoint[][];
  step: number;
  /** Singles on a metric: the metric carried onto each name's price dates (absent = price). */
  signals?: ReplaySignals;
  onProgress?: (done: number, total: number, date: string) => void;
  isCancelled?: () => boolean;
}

/** Every date's rows in date order, or null if cancelled. */
export async function runScannerReplay(input: ReplayRunInput): Promise<ReplayDay[] | null> {
  const { mode, names, series, step, signals, onProgress, isCancelled } = input;
  const dates = replayDates(series, step);
  const out = new Map<string, ReplayDay>();
  const queue = [...dates];
  const inFlight = new Map<Worker, string>();
  const cores = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4;
  const lanes = Math.min(8, Math.max(1, cores - 1), Math.max(1, dates.length));
  const tell = (date: string) => onProgress?.(out.size, dates.length, date);

  if (dates.length) await new Promise<void>((resolve) => {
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
      const date = queue.shift();
      if (date === undefined) {
        if (inFlight.size === 0) finish();
        return;
      }
      inFlight.set(w, date);
      w.postMessage({ type: "date", date });
    };
    const lost = (w: Worker) => {
      const date = inFlight.get(w);
      if (date !== undefined) { queue.unshift(date); inFlight.delete(w); }
      const i = workers.indexOf(w);
      if (i >= 0) workers.splice(i, 1);
      w.terminate();
      if (workers.length === 0) finish(); // the inline pass below takes what's left
    };
    // Cancel has no message to ride on, so poll for it.
    const watch = setInterval(() => { if (isCancelled?.()) finish(); }, 200);
    try {
      const payload = series.map((p) => ({ dates: p.map((x) => x.time), values: Float64Array.from(p, (x) => x.value) }));
      for (let i = 0; i < lanes; i++) {
        const w = new Worker(new URL("../workers/scannerReplay.worker.ts", import.meta.url), { type: "module" });
        workers.push(w);
        w.onmessage = (e: MessageEvent) => {
          const msg = e.data;
          if (msg?.type === "error") { lost(w); return; }
          out.set(msg.date, { date: msg.date, rows: msg.rows });
          inFlight.delete(w);
          tell(msg.date);
          feed(w);
        };
        w.onerror = () => lost(w);
        w.postMessage({ type: "init", mode, names, series: payload, ...(signals ? { signals: { metric: signals.metric, highMeansCheap: signals.highMeansCheap, signals: signals.signals.map((s) => Float64Array.from(s)) } } : {}) });
        feed(w);
      }
    } catch {
      for (const w of [...workers]) lost(w);
      finish();
    }
  });

  if (isCancelled?.()) return null;
  const tick = createYielder();
  for (const date of dates) {
    if (out.has(date)) continue;
    if (isCancelled?.()) return null;
    out.set(date, replayDate(mode, names, series, date, signals));
    tell(date);
    await tick();
  }
  return dates.map((d) => out.get(d)!);
}
