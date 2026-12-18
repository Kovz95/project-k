// "Chart says" nightly worker thread (server/absDirection/index.ts): reads each name's
// prices straight from disk (workbook ticker files of the active mode; the Yahoo disk cache
// for Global Universe names), runs lib/absDirection, and returns today's reading per name
// plus the walk-forward record (month-end verdict vs the next 1 / 3 months' price move).
// Pure compute + fs: no HTTP, no browser stand-ins.
import fs from "fs";
import path from "path";
import { parentPort, workerData } from "worker_threads";
import { engineOnNode } from "../engine";
import { buildRecord, directionSeries, monthEndObs, readingAt, type DirObs, type DirReading, type DirRecord } from "@/lib/absDirection";

export interface AbsDirInput {
  workbook: { dir: string; tickers: string[] };
  /** Global names: the Yahoo cache file + every key a page may carry for the row. */
  yahoo: Array<{ file: string; keys: string[] }>;
  /** Record window start (YYYY-MM-DD). */
  since: string;
}
export interface AbsDirOutput {
  rows: Array<{ keys: string[]; r: DirReading; w: boolean }>;
  record: { workbook: DirRecord; global: DirRecord };
  missing: number;
  ms: number;
}

const MIN_BARS = 300;
const rle = (enc: Array<number | string | null> | undefined): (number | null)[] => {
  const out: (number | null)[] = [];
  for (const x of enc ?? []) { if (typeof x === "string" && x.startsWith("~")) { for (let k = parseInt(x.slice(1)); k > 0; k--) out.push(null); } else out.push(typeof x === "number" ? x : null); }
  return out;
};
type Bars = { dates: string[]; closes: number[]; highs: number[]; lows: number[] };
const empty = (): Bars => ({ dates: [], closes: [], highs: [], lows: [] });

function workbookBars(dir: string, t: string, dates: string[]): Bars {
  const raw = JSON.parse(fs.readFileSync(path.join(dir, "tickers", `${t}.json`), "utf8"));
  const c = rle(raw.close ?? raw.Close), h = rle(raw.high ?? raw.High), l = rle(raw.low ?? raw.Low);
  const o = empty();
  for (let i = 0; i < Math.min(dates.length, c.length); i++) { const v = c[i]; if (v == null || !(v > 0)) continue; o.dates.push(dates[i]); o.closes.push(v); o.highs.push(h[i] ?? v); o.lows.push(l[i] ?? v); }
  return o;
}
function yahooBars(file: string): Bars {
  const p = JSON.parse(fs.readFileSync(file, "utf8"));
  const o = empty();
  for (let i = 0; i < (p.dates?.length ?? 0); i++) { const v = p.closes?.[i]; if (!(v > 0)) continue; o.dates.push(p.dates[i]); o.closes.push(v); o.highs.push(p.highs?.[i] ?? v); o.lows.push(p.lows?.[i] ?? v); }
  return o;
}

function main(): void {
  const t0 = Date.now();
  const inp = workerData as AbsDirInput;
  const out: AbsDirOutput = { rows: [], record: null as any, missing: 0, ms: 0 };
  const obsW: DirObs[] = [], obsG: DirObs[] = [];
  let nW = 0, nG = 0;
  const one = (b: Bars, keys: string[], w: boolean) => {
    if (b.closes.length < MIN_BARS) { out.missing++; return; }
    const s = directionSeries(b);
    const r = readingAt(s, b.dates, s.n - 1);
    if (!r) { out.missing++; return; }
    out.rows.push({ keys, r, w });
    (w ? obsW : obsG).push(...monthEndObs(s, b.dates, b.closes, inp.since));
    if (w) nW++; else nG++;
  };
  let dates: string[] = [];
  try { dates = JSON.parse(fs.readFileSync(path.join(inp.workbook.dir, "dates.json"), "utf8")); } catch { /* no upload in this mode */ }
  for (const t of inp.workbook.tickers) {
    try { one(workbookBars(inp.workbook.dir, t, dates), [t.toUpperCase()], true); } catch { out.missing++; }
  }
  for (const y of inp.yahoo) {
    try { one(yahooBars(y.file), y.keys, false); } catch { out.missing++; }
  }
  out.record = { workbook: buildRecord(obsW, nW, inp.since), global: buildRecord(obsG, nG, inp.since) };
  out.ms = Date.now() - t0;
  parentPort?.postMessage({ type: "result", result: out });
}

// The engine first (server/engine.ts): MACD S/R's breaks are Charts', as the page computes them.
void engineOnNode().then(() => {
  try { main(); } catch (e: any) { parentPort?.postMessage({ type: "fatal", error: e?.message ?? String(e) }); }
});
