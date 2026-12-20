// GET /api/valuation-asof: the day each name's valuations are from
// (docs/live-valuation-plan.md §4.4; what it means: shared/valuationAsOf.ts).
// Reads every ticker file once per data version: routes.ts caches it on the data
// signature, so an upload or a price update refreshes it.
import fs from "fs";
import path from "path";
import { valuationKind, type TickerAsOf, type ValuationAsOf } from "@shared/valuationAsOf";
import { classifyPriceSeries } from "@shared/valuationRules";
import type { DataMode } from "./dataMode";
import { yieldToLoop } from "./dataWriteLock";
import type { ExtensionState } from "./priceExtension";
import { loadUniverseFile } from "./universeSync";

type Rle = (number | string | null)[];

/** Index of the last value at or before `max` in a stored (run-length) series, or −1. */
function lastIndex(enc: Rle, max: number): number {
  let idx = 0, last = -1;
  for (const item of enc) {
    if (idx > max) break;
    if (typeof item === "string" && item.startsWith("~")) idx += parseInt(item.slice(1), 10);
    else { if (typeof item === "number" && Number.isFinite(item)) last = idx; idx++; }
  }
  return last;
}

/** One name's dates from its stored series. `wbLen` = the workbook's part of `dates`;
 *  `filledFrom` = the first workbook day its closes were filled from a price source. */
export function tickerAsOf(raw: Record<string, unknown>, dates: string[], wbLen: number, ext: Pick<ExtensionState, "sources" | "skipped" | "filled" | "rolled">, ticker: string): TickerAsOf {
  const end = dates.length - 1;
  const at = (i: number) => (i >= 0 ? dates[i] ?? null : null);
  // A filled day inside the workbook range isn't the workbook's own.
  const filledFrom = ext.filled?.[ticker]?.from;
  let wbEnd = wbLen - 1;
  if (filledFrom) while (wbEnd >= 0 && dates[wbEnd] >= filledFrom) wbEnd--;
  const closeIdx = Array.isArray(raw.close) ? lastIndex(raw.close as Rle, end) : -1;
  let est = -1, ev = -1;
  const older: Record<string, string> = {};
  for (const [m, enc] of Object.entries(raw)) {
    if (!Array.isArray(enc) || m.startsWith("__")) continue;
    const kind = valuationKind(m);
    if (!kind) continue;
    if (kind === "held-ev") { ev = Math.max(ev, lastIndex(enc as Rle, wbEnd)); continue; }
    if (classifyPriceSeries(m) === "price-earnings") est = Math.max(est, lastIndex(enc as Rle, wbEnd));
    const last = lastIndex(enc as Rle, end);
    if (last >= 0 && last < closeIdx) older[m] = dates[last];
  }
  return {
    price: at(closeIdx),
    source: ext.sources?.[ticker] ?? (closeIdx >= wbLen ? "alert-db" : "workbook"),
    estimates: at(est),
    ev: at(ev),
    ...(ext.skipped?.[ticker] ? { skipped: ext.skipped[ticker] } : {}),
    ...(Object.keys(older).length ? { older } : {}),
    ...(ext.rolled?.[ticker] ? { rolled: ext.rolled[ticker] } : {}),
  };
}

/** The valuation series a name has any value of. */
export function valuationSeries(raw: Record<string, unknown>): string[] {
  return Object.entries(raw).filter(([m, enc]) => !m.startsWith("__") && Array.isArray(enc) && valuationKind(m) && enc.some((x) => typeof x === "number" && Number.isFinite(x))).map(([m]) => m);
}
/** Fill in `lacks`: the series some other name has and this one doesn't. */
export function markLacks(tickers: ValuationAsOf["tickers"], has: Map<string, string[]>): void {
  const all = [...new Set([...has.values()].flat())];
  for (const [t, a] of Object.entries(tickers)) {
    const own = new Set(has.get(t)), lacks = all.filter((m) => !own.has(m));
    if (lacks.length) a.lacks = lacks;
  }
}

export async function computeValuationAsOf(dataDir: string, mode: DataMode, ext: ExtensionState): Promise<ValuationAsOf> {
  const readOr = <T,>(p: string, empty: T): T => { try { return JSON.parse(fs.readFileSync(p, "utf-8")); } catch { return empty; } };
  const dates = readOr<string[]>(path.join(dataDir, "dates.json"), []);
  const metas = readOr<{ ticker: string }[]>(path.join(dataDir, "tickers.json"), []);
  const extended = ext.state === "extended" && !!ext.workbookLen && ext.totalLen === dates.length;
  const wbLen = extended ? ext.workbookLen! : dates.length;
  const tickers: ValuationAsOf["tickers"] = {}, has = new Map<string, string[]>();
  for (const { ticker } of metas) {
    await yieldToLoop();
    const raw = readOr<Record<string, unknown> | null>(path.join(dataDir, "tickers", `${ticker}.json`), null);
    if (!raw) continue;
    tickers[ticker.toUpperCase()] = tickerAsOf(raw, dates, wbLen, extended ? ext : {}, ticker);
    has.set(ticker.toUpperCase(), valuationSeries(raw));
  }
  markLacks(tickers, has);
  const meta = loadUniverseFile(mode).meta as { exportDate?: string; builtAt?: string };
  return {
    mode,
    workbookLastDate: dates[wbLen - 1] ?? null,
    extendedThrough: extended ? dates[dates.length - 1] : null,
    appliedAt: extended ? ext.appliedAt ?? null : null,
    tickers,
    globalUniverse: { exportDate: meta.exportDate ?? meta.builtAt?.slice(0, 10) ?? null },
  };
}
