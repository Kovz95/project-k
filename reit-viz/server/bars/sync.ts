// Keeping viz's copy of the alert price database in step with it, and checking it
// (docs/one-price-source-plan.md step 4). The store is reached through a BarSource (source.ts over
// PriceService; the tests use one in memory).
//
// A sync asks which tickers changed since its cursor, less a margin: a write is stamped with its
// transaction's start, and may commit later. A ticker it doesn't hold, or whose history_version moved
// (rows were deleted, which no read can show), is read whole; any other only for the rows written since.
// The cursor moves only when every ticker was read. A check sums up every ticker's rows on both sides and
// reads again whole each one that differs (a ticker renamed by a migration leaves no other trace).
import { BAR_KINDS, emptySeries, mergeSeries, seriesOf, summarize, type BarKind, type BarSeries, type SeriesSummary } from "./format";
import type { BarStore } from "./store";

export interface SourceTicker {
  ticker: string;
  version: number;
}

/** One ticker's rows of one kind, as StreamBars sends them. */
export interface SourceBlock {
  ticker: string;
  kind: BarKind;
  version: number;
  days: ArrayLike<number>;
  cols: ArrayLike<number>[];
}

export interface SourceDigest extends SeriesSummary {
  ticker: string;
  kind: BarKind;
  version: number;
}

export interface BarSource {
  /** Tickers changed at or after `since`, or every ticker with rows; and the store's clock. */
  tickers(since?: Date): Promise<{ asOf: Date; tickers: SourceTicker[] }>;
  /** The tickers' rows (written at or after `updatedSince`, else all), one block per ticker and kind. */
  stream(tickers: string[], updatedSince: Date | undefined, onBlock: (b: SourceBlock) => void): Promise<void>;
  /** Every ticker and kind summed up. */
  digests(tickers: string[]): Promise<SourceDigest[]>;
}

export interface SyncOptions {
  /** How far before the cursor a sync asks from. */
  marginMs?: number;
  /** Tickers per StreamBars call. */
  batch?: number;
  /** A pause between calls, to leave the database to the jobs. */
  pauseMs?: number;
  log?: (msg: string) => void;
  /** Stops between batches when it says so (the server shutting down). */
  stop?: () => boolean;
}

export interface SyncResult {
  startedAt: string;
  tookMs: number;
  /** "first" when the copy was empty. */
  kind: "first" | "changes";
  listed: number;
  whole: number;
  changed: number;
  /** Rows read from the store. */
  rowsRead: number;
  /** Tickers the store no longer holds, removed here. */
  removed: number;
  cursor: string;
}

const DEFAULTS = { marginMs: 15 * 60_000, batch: 100, pauseMs: 250 };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Reads tickers whole into the store, `batch` at a time. Returns rows read. */
async function readWhole(store: BarStore, source: BarSource, tickers: string[], o: Required<Pick<SyncOptions, "batch" | "pauseMs">> & SyncOptions): Promise<number> {
  let rows = 0;
  for (let i = 0; i < tickers.length; i += o.batch) {
    if (o.stop?.()) throw new Error("stopped");
    const part = tickers.slice(i, i + o.batch);
    const got = new Map<string, { version: number; byKind: Partial<Record<BarKind, BarSeries>> }>();
    await source.stream(part, undefined, (b) => {
      const g = got.get(b.ticker) ?? { version: b.version, byKind: {} };
      g.version = b.version;
      g.byKind[b.kind] = seriesOf(b.kind, b.days, b.cols);
      rows += b.days.length;
      got.set(b.ticker, g);
    });
    const m = store.read();
    for (const t of part) {
      const g = got.get(t);
      // No block at all: the store holds nothing for it any more.
      store.put(t, g?.version ?? m.tickers[t]?.v ?? 0, g?.byKind ?? {}, true);
    }
    store.saveManifest();
    if (i + o.batch < tickers.length) await wait(o.pauseMs);
  }
  return rows;
}

let syncing: Promise<unknown> | null = null;

/** Runs one sync or check at a time: a second call waits for the first. */
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = (syncing ?? Promise.resolve()).catch(() => undefined).then(fn);
  syncing = run;
  return run.finally(() => { if (syncing === run) syncing = null; });
}

export function syncBars(store: BarStore, source: BarSource, opts: SyncOptions = {}): Promise<SyncResult> {
  return exclusive(() => syncOnce(store, source, opts));
}

async function syncOnce(store: BarStore, source: BarSource, opts: SyncOptions): Promise<SyncResult> {
  const o = { ...DEFAULTS, ...opts };
  const t0 = Date.now();
  const m = store.read();
  const first = !m.cursor;
  const list = await source.tickers(first ? undefined : new Date(Date.parse(m.cursor!) - o.marginMs));
  // What the copy holds is current as of `base`: the cursor, or the clock of a first sync that failed part
  // way, whose tickers then need only what was written since. A first sync notes its clock before reading.
  const base = m.cursor ?? m.started ?? null;
  if (first && !m.started) { m.started = list.asOf.toISOString(); store.saveManifest(); }
  const since = base ? new Date(Date.parse(base) - o.marginMs) : undefined;
  const whole: string[] = [];
  const changed: string[] = [];
  for (const t of list.tickers) {
    const held = m.tickers[t.ticker];
    if (!since || !held || held.v !== t.version) whole.push(t.ticker);
    else changed.push(t.ticker);
  }
  let rowsRead = 0;
  // A first sync also drops files no ticker of the store's has (a copy left from before).
  let removed = 0;
  if (first) {
    const keep = new Set(list.tickers.map((t) => t.ticker));
    for (const t of new Set([...Object.keys(m.tickers), ...store.filedTickers()])) {
      if (!keep.has(t)) { store.put(t, 0, {}, true); removed++; }
    }
    if (removed) store.saveManifest();
  }
  o.log?.(`${first ? "first sync" : "sync"}: ${list.tickers.length} tickers, ${whole.length} whole, ${changed.length} changed`);

  // Changed tickers: only the rows written since, merged in. One whose version moved meanwhile is read whole.
  const again: string[] = [];
  for (let i = 0; i < changed.length; i += o.batch) {
    if (o.stop?.()) throw new Error("stopped");
    const part = changed.slice(i, i + o.batch);
    const got = new Map<string, SourceBlock[]>();
    await source.stream(part, since, (b) => {
      rowsRead += b.days.length;
      got.set(b.ticker, [...(got.get(b.ticker) ?? []), b]);
    });
    for (const t of part) {
      const blocks = got.get(t) ?? [];
      const held = store.read().tickers[t];
      if (!held || blocks.some((b) => b.version !== held.v)) { again.push(t); continue; }
      const byKind: Partial<Record<BarKind, BarSeries>> = {};
      for (const b of blocks) byKind[b.kind] = mergeSeries(store.series(t, b.kind) ?? emptySeries(b.kind), seriesOf(b.kind, b.days, b.cols));
      if (blocks.length) store.put(t, held.v, byKind, false);
    }
    store.saveManifest();
    if (i + o.batch < changed.length) await wait(o.pauseMs);
  }
  const wholeList = [...whole, ...again];
  const before = new Set(Object.keys(store.read().tickers));
  rowsRead += await readWhole(store, source, wholeList, o);
  removed += wholeList.filter((t) => before.has(t) && !store.read().tickers[t]).length;

  store.read().cursor = list.asOf.toISOString();
  store.read().started = null;
  store.saveManifest();
  return {
    startedAt: new Date(t0).toISOString(), tookMs: Date.now() - t0, kind: first ? "first" : "changes",
    listed: list.tickers.length, whole: wholeList.length, changed: changed.length - again.length, rowsRead, removed,
    cursor: list.asOf.toISOString(),
  };
}

// ── The check ────────────────────────────────────────────────────────────────────────────────────────────

export interface CheckResult {
  startedAt: string;
  tookMs: number;
  /** Tickers on either side. */
  tickers: number;
  /** Ticker × kind pairs compared, and those whose rows matched to the bit. */
  compared: number;
  matched: number;
  /** Pairs that differed, by kind, and how: rows the copy lacks or holds extra, or values. */
  differ: Record<BarKind, number>;
  missingHere: number;
  extraHere: number;
  valuesDiffer: number;
  /** Tickers read again whole, and pairs still differing after (0 unless the store moved meanwhile). */
  repaired: number;
  stillDiffer: number;
  /** Up to 20 of the tickers that differed, for the server's log and the status route (never CI output). */
  sample: string[];
}

export interface CheckOptions extends SyncOptions {
  /** Read again whole every ticker that differed (default true). */
  repair?: boolean;
}

export function checkBars(store: BarStore, source: BarSource, opts: CheckOptions = {}): Promise<CheckResult> {
  return exclusive(() => checkOnce(store, source, opts));
}

async function compare(store: BarStore, source: BarSource, tickers: string[], o: Required<Pick<SyncOptions, "batch" | "pauseMs">> & SyncOptions) {
  const out = { compared: 0, matched: 0, missingHere: 0, extraHere: 0, valuesDiffer: 0, differ: Object.fromEntries(BAR_KINDS.map((k) => [k, 0])) as Record<BarKind, number>, tickers: new Set<string>() };
  for (let i = 0; i < tickers.length; i += o.batch) {
    if (o.stop?.()) throw new Error("stopped");
    const part = tickers.slice(i, i + o.batch);
    let n = 0;
    for (const d of await source.digests(part)) {
      // Reading and summing a file takes a millisecond: let requests in now and then.
      if (++n % 25 === 0) await new Promise((r) => setImmediate(r));
      const here = summarize(store.series(d.ticker, d.kind));
      if (!d.rows && !here.rows) continue;
      out.compared++;
      if (here.rows === d.rows && here.firstDay === d.firstDay && here.lastDay === d.lastDay && here.sha256 === d.sha256) {
        out.matched++;
        continue;
      }
      out.differ[d.kind]++;
      out.tickers.add(d.ticker);
      if (here.rows < d.rows) out.missingHere++;
      else if (here.rows > d.rows) out.extraHere++;
      else out.valuesDiffer++;
    }
    if (i + o.batch < tickers.length) await wait(o.pauseMs);
  }
  return out;
}

async function checkOnce(store: BarStore, source: BarSource, opts: CheckOptions): Promise<CheckResult> {
  const o = { ...DEFAULTS, batch: 200, ...opts };
  const t0 = Date.now();
  const list = await source.tickers();
  const all = [...new Set([...list.tickers.map((t) => t.ticker), ...Object.keys(store.read().tickers), ...store.filedTickers()])].sort();
  const first = await compare(store, source, all, o);
  const bad = [...first.tickers].sort();
  let stillDiffer = 0;
  if (bad.length && opts.repair !== false) {
    o.log?.(`check: ${bad.length} tickers differ; reading them again whole`);
    await readWhole(store, source, bad, o);
    const after = await compare(store, source, bad, o);
    stillDiffer = after.compared - after.matched;
  }
  return {
    startedAt: new Date(t0).toISOString(), tookMs: Date.now() - t0, tickers: all.length,
    compared: first.compared, matched: first.matched, differ: first.differ,
    missingHere: first.missingHere, extraHere: first.extraHere, valuesDiffer: first.valuesDiffer,
    repaired: opts.repair === false ? 0 : bad.length, stillDiffer, sample: bad.slice(0, 20),
  };
}
