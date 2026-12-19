// "Chart says" nightly worker thread (server/absDirection/index.ts): reads each name's
// prices straight from disk (workbook ticker files of the active mode; for Global Universe
// names the copy of the alert price store where the hub would answer from it, else the Yahoo
// disk cache), runs lib/absDirection, and returns today's reading per name plus the
// walk-forward record (month-end verdict vs the next 1 / 3 months' price move).
// Pure compute + fs: no HTTP, no browser stand-ins.
import fs from "fs";
import path from "path";
import { parentPort, workerData } from "worker_threads";
import { engineOnNode } from "../engine";
import { storePricesOfSymbol } from "../bars/daily";
import { BarStore } from "../bars/store";
import { weekendBarsToDrop } from "@shared/weekendBars";
import { buildRecord, directionSeries, monthEndObs, readingAt, type DirObs, type DirReading, type DirRecord } from "@/lib/absDirection";

export interface AbsDirInput {
  workbook: { dir: string; tickers: string[] };
  /** Global names: where their prices are (the copy's store symbol, else the Yahoo cache file) + every key a page
   *  may carry for the row. */
  global: Array<{ store?: string; file?: string; keys: string[] }>;
  /** The copy of the alert price store, for the names it answers (server/bars), and the hub's first day. */
  store?: { dir: string; from: string };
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
  // Weekend bars that can't be sessions are left out, as the hub leaves them out (server/weekendGuard.ts).
  const weekend = p.exchangeDays === true && p.dates?.length ? new Set(weekendBarsToDrop(path.basename(file, ".json"), p.dates).drop) : null;
  for (let i = 0; i < (p.dates?.length ?? 0); i++) { const v = p.closes?.[i]; if (!(v > 0) || weekend?.has(i)) continue; o.dates.push(p.dates[i]); o.closes.push(v); o.highs.push(p.highs?.[i] ?? v); o.lows.push(p.lows?.[i] ?? v); }
  return o;
}
/** A name's bars from the copy, as the hub answers them (server/bars/hub.ts: from its first day on). */
function storeBars(store: BarStore, symbol: string, from: string): Bars {
  const p = storePricesOfSymbol(store, symbol);
  const o = empty();
  for (let i = 0; p && i < p.dates.length; i++) {
    if (p.dates[i] < from) continue;
    o.dates.push(p.dates[i]); o.closes.push(p.closes[i]); o.highs.push(p.highs[i]); o.lows.push(p.lows[i]);
  }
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
  const store = inp.store ? new BarStore(inp.store.dir) : null;
  for (const g of inp.global) {
    try { one(g.store && store ? storeBars(store, g.store, inp.store!.from) : yahooBars(g.file!), g.keys, false); } catch { out.missing++; }
  }
  out.record = { workbook: buildRecord(obsW, nW, inp.since), global: buildRecord(obsG, nG, inp.since) };
  out.ms = Date.now() - t0;
  parentPort?.postMessage({ type: "result", result: out });
}

// The engine first (server/engine.ts): MACD S/R's breaks are Charts', as the page computes them.
void engineOnNode().then(() => {
  try { main(); } catch (e: any) { parentPort?.postMessage({ type: "fatal", error: e?.message ?? String(e) }); }
});
