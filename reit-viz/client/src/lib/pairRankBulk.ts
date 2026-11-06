// Main-thread side of a Pair Rank group run (workers/pairRankLoad.worker.ts).
import type { Panel } from "@/lib/pairRank";

type TimeValueLike = { time: string; value: number };

export interface BulkLoad {
  /** Bars per leg, once loaded. */
  counts: Map<string, number>;
  missing: string[];
  stale: string[];
  /** One panel per list of legs. Call once; it ends the worker. */
  panels(groups: string[][]): Promise<Panel[]>;
  close(): void;
}

export class RunCancelled extends Error {
  constructor() { super("Cancelled."); }
}

const CANCEL_POLL_MS = 200;

export function startBulkLoad(opts: {
  ids: string[];
  given: Map<string, TimeValueLike[]>;
  log: boolean;
  isCancelled: () => boolean;
  onProgress: (done: number, total: number) => void;
}): Promise<BulkLoad> {
  const { ids, given, log, isCancelled, onProgress } = opts;
  const worker = new Worker(new URL("../workers/pairRankLoad.worker.ts", import.meta.url), { type: "module" });
  let poll: ReturnType<typeof setInterval> | undefined;
  const close = () => { if (poll) clearInterval(poll); worker.terminate(); };
  return new Promise<BulkLoad>((resolve, reject) => {
    let wantPanels: ((p: Panel[]) => void) | null = null;
    let failPanels: ((e: Error) => void) | null = null;
    const fail = (e: Error) => { close(); (failPanels ?? reject)(e); };
    poll = setInterval(() => { if (isCancelled()) fail(new RunCancelled()); }, CANCEL_POLL_MS);
    worker.onerror = (e) => fail(new Error(e.message || "Bulk price load failed."));
    worker.onmessage = (e: MessageEvent) => {
      const msg = e.data;
      if (msg.type === "progress") onProgress(msg.done, msg.total);
      else if (msg.type === "error") fail(new Error(msg.error));
      else if (msg.type === "panels") { close(); wantPanels?.(msg.panels); }
      else if (msg.type === "loaded") {
        resolve({
          counts: new Map(Object.entries(msg.counts as Record<string, number>)),
          missing: msg.missing, stale: msg.stale, close,
          panels: (groups) => new Promise<Panel[]>((ok, no) => {
            wantPanels = ok; failPanels = no;
            worker.postMessage({ type: "panels", groups });
          }),
        });
      }
    };
    worker.postMessage({
      type: "load", ids, log, origin: self.location.origin,
      given: [...given].map(([label, pts]) => ({ label, times: pts.map((p) => p.time), values: pts.map((p) => p.value) })),
    });
  });
}

/** One leg's series back out of a panel, for the charts. */
export function legSeries(panel: Panel, row: number, log: boolean): TimeValueLike[] {
  const out: TimeValueLike[] = [];
  const s = panel.series[row];
  for (let t = 0; t < s.length; t++) if (Number.isFinite(s[t])) out.push({ time: panel.dates[t], value: log ? Math.exp(s[t]) : s[t] });
  return out;
}
