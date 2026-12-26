/**
 * Date-axis realignment for merge operations.
 *
 * Per-ticker data files store each metric as a position-indexed, run-length-
 * encoded array against the global dates.json axis:
 *   { "close": [v0, v1, "~3", v5, ...], ... }   // "~N" = N consecutive nulls
 *
 * When a merge unions two date axes (existing prod dates + an incoming
 * workbook's dates), the merged axis can insert dates *in the middle*. Every
 * ticker file aligned to an old axis must then be remapped to the merged axis,
 * or its values silently shift out of alignment. These helpers do that remap:
 * decode RLE → reposition by date → re-encode RLE.
 */
import fs from "fs";
import path from "path";
import { yieldToLoop } from "./dataWriteLock";
import { isRetiredMetric } from "../shared/retiredMetrics";

export type RleArray = (number | string | null)[];

/** Decode an RLE metric array to a dense array of exactly `length` (null-padded/truncated). */
export function rleDecode(rle: RleArray, length: number): (number | null)[] {
  const out: (number | null)[] = [];
  for (const item of rle) {
    if (typeof item === "string" && item.startsWith("~")) {
      const n = parseInt(item.slice(1), 10);
      for (let i = 0; i < n; i++) out.push(null);
    } else if (item === null || item === undefined) {
      out.push(null);
    } else {
      out.push(item as number);
    }
  }
  if (out.length < length) {
    while (out.length < length) out.push(null);
  } else if (out.length > length) {
    out.length = length;
  }
  return out;
}

/** Run-length-encode a dense array, collapsing null runs to "~N". */
export function rleEncode(dense: (number | null)[]): RleArray {
  const out: RleArray = [];
  let nullRun = 0;
  for (const v of dense) {
    if (v === null || v === undefined) {
      nullRun++;
    } else {
      if (nullRun > 0) { out.push(`~${nullRun}`); nullRun = 0; }
      out.push(v);
    }
  }
  if (nullRun > 0) out.push(`~${nullRun}`);
  return out;
}

/** True if two date axes are positionally identical (so no realignment is needed). */
export function sameAxis(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Remap one ticker's RLE metric map from `fromDates` onto the merged axis. */
export function realignTickerData(
  tickerData: Record<string, RleArray>,
  fromDates: string[],
  mergedIndexByDate: Map<string, number>,
  mergedLen: number,
): Record<string, RleArray> {
  const fromToMerged = new Array<number>(fromDates.length);
  for (let i = 0; i < fromDates.length; i++) {
    const gi = mergedIndexByDate.get(fromDates[i]);
    fromToMerged[i] = gi === undefined ? -1 : gi;
  }
  const out: Record<string, RleArray> = {};
  for (const [metric, rle] of Object.entries(tickerData)) {
    const dense = rleDecode(rle, fromDates.length);
    const newDense: (number | null)[] = new Array(mergedLen).fill(null);
    for (let i = 0; i < dense.length; i++) {
      const v = dense[i];
      if (v === null) continue;
      const gi = fromToMerged[i];
      if (gi >= 0) newDense[gi] = v;
    }
    out[metric] = rleEncode(newDense);
  }
  return out;
}

/**
 * Realign every per-ticker file in `tickerDir` to `mergedDates`. For each ticker,
 * `axisOf` returns the source date axis its file is currently aligned to (e.g.
 * the existing prod axis for untouched tickers, or the incoming workbook's axis
 * for freshly written ones). Files already on the merged axis are skipped.
 * Returns the number of files rewritten.
 */
export function realignTickerFiles(
  tickerDir: string,
  mergedDates: string[],
  axisOf: (ticker: string) => string[] | null,
): number {
  const mergedIndex = new Map<string, number>(mergedDates.map((d, i) => [d, i]));
  const mergedLen = mergedDates.length;
  let count = 0;
  if (!fs.existsSync(tickerDir)) return 0;
  for (const file of fs.readdirSync(tickerDir)) {
    if (!file.endsWith(".json")) continue;
    const ticker = file.slice(0, -5);
    const from = axisOf(ticker);
    if (!from || sameAxis(from, mergedDates)) continue;
    const full = path.join(tickerDir, file);
    let data: Record<string, RleArray>;
    try {
      data = JSON.parse(fs.readFileSync(full, "utf8"));
    } catch {
      continue;
    }
    const re = realignTickerData(data, from, mergedIndex, mergedLen);
    fs.writeFileSync(full, JSON.stringify(re));
    count++;
  }
  return count;
}

/** realignTickerFiles, yielding to the event loop between files so the server
 *  keeps answering other requests while a large dataset is rewritten. Use from
 *  async write jobs (inside withDataWrite). */
export async function realignTickerFilesAsync(
  tickerDir: string,
  mergedDates: string[],
  axisOf: (ticker: string) => string[] | null,
): Promise<number> {
  const mergedIndex = new Map<string, number>(mergedDates.map((d, i) => [d, i]));
  const mergedLen = mergedDates.length;
  let count = 0;
  if (!fs.existsSync(tickerDir)) return 0;
  for (const file of fs.readdirSync(tickerDir)) {
    if (!file.endsWith(".json")) continue;
    const ticker = file.slice(0, -5);
    const from = axisOf(ticker);
    if (!from || sameAxis(from, mergedDates)) continue;
    await yieldToLoop();
    const full = path.join(tickerDir, file);
    let data: Record<string, RleArray>;
    try {
      data = JSON.parse(fs.readFileSync(full, "utf8"));
    } catch {
      continue;
    }
    const re = realignTickerData(data, from, mergedIndex, mergedLen);
    fs.writeFileSync(full, JSON.stringify(re));
    count++;
  }
  return count;
}

/**
 * Date-level merge for "update" uploads: `existing` (aligned to existingDates)
 * and `incoming` (aligned to incomingDates) onto `mergedDates`. Incoming
 * non-null values win on the dates they cover; every other date keeps the
 * existing value, so a short-window workbook (e.g. the last two weeks)
 * refreshes those dates without truncating older history. Metrics present on
 * only one side are kept, except retired ones (shared/retiredMetrics.ts).
 */
/**
 * Drop a stray row that's an exact copy of another series on the same ticker
 * and whose name is rare across the workbook (a mislabeled row, e.g. BNL's
 * "roe 1" = "Return on equity (LTM)"). A name is only dropped in favour of a
 * more widespread twin, so two legitimately identical vendor rows survive.
 * Twin of scripts/parse-workbook.py drop_stray_duplicates — this one runs on
 * date-merge ("update") uploads, which union old and new metrics.
 * "Copy" = every point the rare row has equals the twin at the same date —
 * after a date merge the twin may extend further (the parser already dropped
 * the stray from the new file, so only the old copy remains).
 * `freq` = how many tickers carry each metric name; `len` = axis length.
 * Returns the dropped names.
 */
export function dropStrayDuplicates(record: Record<string, RleArray>, freq: Map<string, number>, nTickers: number, len: number): string[] {
  const rare = Math.max(2, Math.floor(0.05 * Math.max(1, nTickers)));
  const names = Object.keys(record);
  const dense = new Map<string, (number | null)[]>();
  const get = (n: string) => {
    let d = dense.get(n);
    if (!d) { d = rleDecode(record[n], len); dense.set(n, d); }
    return d;
  };
  const dropped: string[] = [];
  for (const a of names) {
    const fa = freq.get(a) ?? 0;
    if (fa > rare) continue;
    const da = get(a);
    // Too few points to call it a copy rather than a coincidence.
    if (da.reduce<number>((n, v) => (v != null ? n + 1 : n), 0) < 20) continue;
    for (const b of names) {
      if (b === a || !(a in record) || !(b in record) || (freq.get(b) ?? 0) <= fa) continue;
      const db = get(b);
      let copy = true;
      for (let i = 0; i < len; i++) if (da[i] != null && da[i] !== db[i]) { copy = false; break; }
      if (copy) { delete record[a]; dropped.push(a); break; }
    }
  }
  return dropped;
}

export function mergeTickerDataByDate(
  existing: Record<string, RleArray>,
  existingDates: string[],
  incoming: Record<string, RleArray>,
  incomingDates: string[],
  mergedDates: string[],
): Record<string, RleArray> {
  const mergedIndex = new Map<string, number>(mergedDates.map((d, i) => [d, i]));
  const mergedLen = mergedDates.length;
  const place = (dense: (number | null)[], data: Record<string, RleArray>, dates: string[], metric: string) => {
    const rle = data[metric];
    if (!rle) return;
    const src = rleDecode(rle, dates.length);
    for (let i = 0; i < src.length; i++) {
      const v = src[i];
      if (v === null) continue;
      const gi = mergedIndex.get(dates[i]);
      if (gi !== undefined) dense[gi] = v;
    }
  };
  const out: Record<string, RleArray> = {};
  for (const metric of new Set([...Object.keys(existing), ...Object.keys(incoming)])) {
    if (isRetiredMetric(metric)) continue;
    const dense: (number | null)[] = new Array(mergedLen).fill(null);
    place(dense, existing, existingDates, metric);
    place(dense, incoming, incomingDates, metric);
    out[metric] = rleEncode(dense);
  }
  return out;
}
