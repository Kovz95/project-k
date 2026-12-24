// The valuations viz sends the alert engine (docs/valuation-alerts-and-lists-plan.md, V2). For each workbook name the
// copy of the store holds, for each series an alert can read (shared/valuationKeys.ts), k on every day there is both
// a value and a store close:
//   a multiple: k = close ÷ multiple (the held figure per share), the engine's valuation() is close ÷ k;
//   a yield:    k = yield × close,                                 the engine's valuation() is k ÷ close.
// The close is the store's own (the bars the engine reads), not the ticker file's, so the engine's reading on a day
// viz has is viz's number exactly, whatever the workbook's closes were; on a day after it (the alert runs at 21:40
// UTC, viz's price update at 22:15) the engine holds k, as viz's update does (a multiple moves with the close).
// Only names whose figures changed are sent; a failed send is tried again until the alert app has it.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { valuationKey, valuationKind, type ValuationKind } from "@shared/valuationKeys";
import { rleDecode, type RleArray } from "./realign";

export type Dense = (number | null)[];

/** One series as sent: k aligned to the name's days (NaN where none). */
export interface ValuationSeriesOut { key: string; kind: ValuationKind; k: number[] }
/** One name as sent (PutValuationInputs' ValuationName). `days` are days since 1970-01-01. */
export interface ValuationNameOut {
  ticker: string;
  days: number[];
  estimatesAsOf: string;
  sentThrough: string;
  digest: string;
  series: ValuationSeriesOut[];
}

const DAY_MS = 86_400_000;
export const epochDay = (iso: string): number => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
export const isoOfDay = (d: number): string => new Date(d * DAY_MS).toISOString().slice(0, 10);

/** k for one series on one day, or NaN. A multiple of 0 has no figure; a negative one (a loss) has. A yield of 0 is
 *  a figure (0 × close), a negative one too. */
export function kOf(kind: ValuationKind, value: number | null | undefined, close: number | null | undefined): number {
  if (value == null || !Number.isFinite(value) || close == null || !Number.isFinite(close) || close <= 0) return NaN;
  if (kind === "per_close") return value === 0 ? NaN : close / value;
  return value * close;
}

/** What the engine computes from k (the same rule as stockalert/indicator/valuation.go), for the tests and the check. */
export function valueOf(kind: ValuationKind, k: number, close: number): number {
  if (!Number.isFinite(k) || !Number.isFinite(close) || close <= 0) return NaN;
  if (kind === "per_close") return k === 0 ? NaN : close / k;
  return k / close;
}

export interface NameInput {
  /** The alert database's spelling (the copy's symbol). */
  symbol: string;
  /** viz's date axis (ISO, oldest first) and the name's stored series on it. */
  axis: readonly string[];
  series: Record<string, Dense>;
  /** The store's daily bars: dates (ISO) and raw closes. */
  storeDates: readonly string[];
  storeCloses: readonly number[];
  /** The day the held estimates are from: the workbook's last day. */
  estimatesAsOf: string;
}

/** A name's figures, or null when it has none an alert can read. Days run from the first day any series has a figure
 *  to the last; `sentThrough` is the last. */
export function inputsForName(p: NameInput): ValuationNameOut | null {
  const close = new Map<string, number>();
  for (let i = 0; i < p.storeDates.length; i++) close.set(p.storeDates[i], p.storeCloses[i]);
  const picked: { key: string; kind: ValuationKind; values: Dense }[] = [];
  const seen = new Set<string>();
  for (const name of Object.keys(p.series).sort()) {
    const key = valuationKey(name), kind = valuationKind(name);
    if (!key || !kind || seen.has(key)) continue;
    seen.add(key);
    picked.push({ key, kind, values: p.series[name] });
  }
  if (!picked.length) return null;
  // The axis days the store has a close on, and each series' k there.
  const idx: number[] = [];
  for (let i = 0; i < p.axis.length; i++) if (close.has(p.axis[i])) idx.push(i);
  const ks = picked.map((s) => idx.map((i) => kOf(s.kind, s.values[i], close.get(p.axis[i]))));
  let first = -1, last = -1;
  for (let j = 0; j < idx.length; j++) {
    if (ks.some((k) => Number.isFinite(k[j]))) { if (first < 0) first = j; last = j; }
  }
  if (first < 0) return null;
  const days = idx.slice(first, last + 1).map((i) => epochDay(p.axis[i]));
  const series = picked
    .map((s, n) => ({ key: s.key, kind: s.kind, k: ks[n].slice(first, last + 1) }))
    .filter((s) => s.k.some(Number.isFinite));
  const out: Omit<ValuationNameOut, "digest"> = {
    ticker: p.symbol, days, estimatesAsOf: p.estimatesAsOf, sentThrough: p.axis[idx[last]], series,
  };
  return { ...out, digest: digestOf(out) };
}

export function digestOf(n: Omit<ValuationNameOut, "digest">): string {
  const h = crypto.createHash("sha1");
  h.update(`${n.ticker}|${n.estimatesAsOf}|${n.sentThrough}|${n.days.join(",")}|`);
  for (const s of n.series) h.update(`${s.key}:${s.kind}:${s.k.map((x) => (Number.isFinite(x) ? x : "")).join(",")};`);
  return h.digest("hex");
}

/** What to send: names whose digest isn't the one the alert app has, and names it has that viz no longer sends. */
export function toSend(sent: Record<string, string>, now: ValuationNameOut[]): { send: ValuationNameOut[]; remove: string[] } {
  const have = new Set(now.map((n) => n.ticker));
  return {
    send: now.filter((n) => sent[n.ticker] !== n.digest),
    remove: Object.keys(sent).filter((t) => !have.has(t)).sort(),
  };
}

/** Names in calls of at most `maxBytes` (8 bytes a number), one name per call at least. */
export function batches(names: ValuationNameOut[], maxBytes = 8 * 1024 * 1024): ValuationNameOut[][] {
  const out: ValuationNameOut[][] = [];
  let cur: ValuationNameOut[] = [], size = 0;
  for (const n of names) {
    const b = 8 * n.days.length * (1 + n.series.length) + 64 * n.series.length + 256;
    if (cur.length && size + b > maxBytes) { out.push(cur); cur = []; size = 0; }
    cur.push(n); size += b;
  }
  if (cur.length) out.push(cur);
  return out;
}

// ── The job ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface SendResult { names: number; removed: number }
export interface ValuationInputsDeps {
  /** The data folder production runs (the active mode's). */
  dataDir: () => string;
  /** The store's daily bars of the workbook names: { synced, bars: viz ticker → { symbol, dates, closes } | null }. */
  storeBars: (tickers: string[]) => { synced: boolean; bars: Map<string, { symbol: string; dates: string[]; closes: number[] } | null> };
  /** The workbook's last day (price-extension.json), else the axis' last. */
  workbookLastDate: (dir: string) => string | undefined;
  /** Waits until the price update isn't writing the ticker files. */
  settled: () => Promise<unknown>;
  /** PriceService.PutValuationInputs. */
  put: (names: ValuationNameOut[], removeTickers: string[]) => Promise<SendResult>;
  log?: (msg: string) => void;
}

export interface ValuationInputsState {
  /** symbol → digest the alert app has. */
  sent: Record<string, string>;
  lastRun?: { at: string; ok: boolean; message: string; names: number; keys: number; sent: number; removed: number; tookMs: number };
  /** Names with figures and the ones the store doesn't hold, at the last run. */
  noStore?: number;
}

const stateFile = (dir: string) => path.join(dir, "valuation-inputs.json");
export function readValuationState(dir: string): ValuationInputsState {
  try { const s = JSON.parse(fs.readFileSync(stateFile(dir), "utf8")); return s && typeof s.sent === "object" ? s : { sent: {} }; } catch { return { sent: {} }; }
}
function writeState(dir: string, s: ValuationInputsState): void {
  const tmp = `${stateFile(dir)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s));
  fs.renameSync(tmp, stateFile(dir));
}

/** Every workbook name's figures, read from the ticker files as they stand. */
export function computeAll(dir: string, deps: Pick<ValuationInputsDeps, "storeBars" | "workbookLastDate">): { names: ValuationNameOut[]; noStore: number; synced: boolean } {
  let axis: string[] = [];
  try { axis = JSON.parse(fs.readFileSync(path.join(dir, "dates.json"), "utf8")); } catch { return { names: [], noStore: 0, synced: false }; }
  const tdir = path.join(dir, "tickers");
  let tickers: string[] = [];
  try { tickers = fs.readdirSync(tdir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)); } catch { /* none */ }
  const store = deps.storeBars(tickers);
  if (!store.synced) return { names: [], noStore: 0, synced: false };
  const asOf = deps.workbookLastDate(dir) ?? axis[axis.length - 1] ?? "";
  const names: ValuationNameOut[] = [];
  const bySymbol = new Set<string>();
  let noStore = 0;
  for (const t of tickers.sort()) {
    let raw: Record<string, RleArray>;
    try { raw = JSON.parse(fs.readFileSync(path.join(tdir, `${t}.json`), "utf8")); } catch { continue; }
    const series: Record<string, Dense> = {};
    for (const [m, enc] of Object.entries(raw)) if (Array.isArray(enc) && valuationKey(m)) series[m] = rleDecode(enc, axis.length);
    if (!Object.keys(series).length) continue;
    const b = store.bars.get(t);
    if (!b) { noStore++; continue; }
    if (bySymbol.has(b.symbol)) continue; // two viz names on one listing: the first (sorted) is sent
    const n = inputsForName({ symbol: b.symbol, axis, series, storeDates: b.dates, storeCloses: b.closes, estimatesAsOf: asOf });
    if (n) { names.push(n); bySymbol.add(b.symbol); }
  }
  return { names, noStore, synced: true };
}

export const RETRY_MS = 10 * 60_000;

export function createValuationSender(deps: ValuationInputsDeps) {
  const log = deps.log ?? ((m: string) => console.log(`[valuation-inputs] ${m}`));
  let running: Promise<string> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  async function once(): Promise<string> {
    const t0 = Date.now();
    await deps.settled();
    const dir = deps.dataDir();
    const state = readValuationState(dir);
    const { names, noStore, synced } = computeAll(dir, deps);
    const keys = names.reduce((a, n) => a + n.series.length, 0);
    const record = (ok: boolean, message: string, sent: number, removed: number) => {
      state.lastRun = { at: new Date().toISOString(), ok, message, names: names.length, keys, sent, removed, tookMs: Date.now() - t0 };
      state.noStore = noStore;
      writeState(dir, state);
      return message;
    };
    if (!synced) return record(false, "the copy of the store hasn't synced: nothing sent", 0, 0);
    const { send, remove } = toSend(state.sent, names);
    if (!send.length && !remove.length) return record(true, `${names.length} names, ${keys} series: nothing changed`, 0, 0);
    let sent = 0, removed = 0;
    try {
      const parts = batches(send);
      if (!parts.length) parts.push([]);
      for (let i = 0; i < parts.length; i++) {
        const r = await deps.put(parts[i], i === 0 ? remove : []);
        for (const n of parts[i]) state.sent[n.ticker] = n.digest;
        if (i === 0) for (const t of remove) delete state.sent[t];
        sent += r.names; removed += r.removed;
        writeState(dir, state);
      }
    } catch (e: any) {
      const msg = `${sent} of ${send.length} names sent, then: ${e?.message ?? e}`;
      log(`failed: ${msg}; trying again in ${RETRY_MS / 60_000} min`);
      schedule(RETRY_MS);
      return record(false, msg, sent, removed);
    }
    const msg = `${names.length} names, ${keys} series: sent ${sent}, removed ${removed}`;
    log(msg);
    return record(true, msg, sent, removed);
  }

  function schedule(ms: number) {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void run(); }, ms);
    timer.unref?.();
  }

  /** Runs one at a time; a run asked for while one runs is the one running. */
  function run(): Promise<string> {
    if (running) return running;
    running = once().catch((e: any) => `failed: ${e?.message ?? e}`).finally(() => { running = null; });
    return running;
  }

  return { run, schedule, stop: () => { stopped = true; if (timer) clearTimeout(timer); }, running: () => !!running };
}
