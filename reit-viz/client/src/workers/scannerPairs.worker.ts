// Scanner pairs, off the main thread. Prices arrive once; each "row" message asks
// for leg `a` against every later leg (lib/scannerPairsRun drives it).
//
//   in:  { type: "init", tickers, classes, series: { dates, values }[] }
//        { type: "row", a }
//   out: { type: "row", a, rows: PairResult[] } | { type: "error", a, error }
import { scannerPairRow, type ScannerPoint } from "@/lib/scannerPairRow";
import { onEngine } from "@/lib/engine/worker";

let tickers: string[] = [];
let classes: string[] = [];
let points: ScannerPoint[][] = [];

self.onmessage = onEngine((e: MessageEvent) => {
  const msg = e.data;
  if (msg?.type === "init") {
    tickers = msg.tickers;
    classes = msg.classes;
    points = msg.series.map((s: { dates: string[]; values: Float64Array }) => s.dates.map((time, i) => ({ time, value: s.values[i] })));
    return;
  }
  if (msg?.type !== "row") return;
  const a = msg.a as number;
  try {
    const rows = [];
    for (let b = a + 1; b < tickers.length; b++) rows.push(scannerPairRow(tickers[a], tickers[b], classes[a], classes[b], points[a], points[b]));
    (self as any).postMessage({ type: "row", a, rows });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", a, error: err?.message ?? String(err) });
  }
});
