// Scanner replay, off the main thread. Prices arrive once; each "date" message
// asks for every row on that date (lib/scannerReplayRun drives it).
//
//   in:  { type: "init", mode, names, series: { dates, values }[] }
//        { type: "date", date }
//   out: { type: "date", date, rows: Float32Array } | { type: "error", date, error }
import { replayDate, type ReplayMode } from "@/lib/scannerReplay";
import type { ScannerPoint } from "@/lib/scannerPairRow";

let mode: ReplayMode = "singles";
let names: string[] = [];
let points: ScannerPoint[][] = [];

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  if (msg?.type === "init") {
    mode = msg.mode;
    names = msg.names;
    points = msg.series.map((s: { dates: string[]; values: Float64Array }) => s.dates.map((time, i) => ({ time, value: s.values[i] })));
    return;
  }
  if (msg?.type !== "date") return;
  try {
    const day = replayDate(mode, names, points, msg.date);
    (self as any).postMessage({ type: "date", date: day.date, rows: day.rows }, [day.rows.buffer]);
  } catch (err: any) {
    (self as any).postMessage({ type: "error", date: msg.date, error: err?.message ?? String(err) });
  }
};
