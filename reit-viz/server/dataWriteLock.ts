// Reader/writer lock for the data directory (data/tickers/*.json, dates.json,
// tickers.json, events.json …).
//
// Upload / ingest / wipe jobs used to rewrite every ticker file in one
// synchronous burst, freezing the whole server (every request, every tab) for
// as long as the job ran. They now yield to the event loop between files — so
// workspaces, prefs, job-progress polling etc. stay responsive — and take this
// lock for their write phase, so requests that READ ticker data wait until the
// write is complete instead of seeing a half-updated dataset (some tickers on a
// new date axis, dates.json still old) and caching it.
//
// Writers wait for in-flight readers to finish (capped, so a stuck connection
// can't block a write forever), new readers queue behind a waiting writer, and
// writers run one at a time.

export const yieldToLoop = () => new Promise<void>((r) => setImmediate(r));
// Listeners told when a write finishes (e.g. the scan-cache prewarm).
const writtenListeners: Array<(label: string) => void> = [];
export function onDataWritten(cb: (label: string) => void): void {
  writtenListeners.push(cb);
}

// Hooks run as the writer, before the write's own work (e.g. the price
// extension strips its appended days so uploads see pure workbook data).
const beforeWriteHooks: Array<(label: string) => Promise<void>> = [];
export function onBeforeDataWrite(cb: (label: string) => Promise<void>): void {
  beforeWriteHooks.push(cb);
}

let readers = 0;
let writing = false;
let writersWaiting = 0;
let waiters: Array<() => void> = [];

function notify() {
  const w = waiters;
  waiters = [];
  for (const f of w) f();
}
const changed = () => new Promise<void>((r) => waiters.push(r));

/** Readers queue behind an active or waiting writer. */
export async function acquireDataRead(): Promise<void> {
  while (writing || writersWaiting > 0) await changed();
  readers++;
}

export function releaseDataRead(): void {
  readers = Math.max(0, readers - 1);
  notify();
}

export function isDataWriteActive(): boolean {
  return writing || writersWaiting > 0;
}

const READER_DRAIN_MAX_MS = 30_000;

/** Become the only writer once in-flight reads have drained; returns the
 *  release function (call it in a `finally`). Never nest. */
export async function beginDataWrite(label: string, opts?: { skipHooks?: boolean }): Promise<() => void> {
  writersWaiting++;
  try {
    const deadline = Date.now() + READER_DRAIN_MAX_MS;
    while (writing || readers > 0) {
      if (!writing && Date.now() > deadline) {
        console.warn(`[data-write] ${label}: ${readers} reader(s) still active after ${READER_DRAIN_MAX_MS / 1000}s — writing anyway`);
        break;
      }
      await Promise.race([changed(), new Promise((r) => setTimeout(r, 1000))]);
    }
    writing = true;
  } finally {
    writersWaiting--;
  }
  for (const hook of opts?.skipHooks ? [] : beforeWriteHooks) {
    try { await hook(label); } catch (e: any) { console.warn(`[data-write] ${label}: before-write hook failed: ${e?.message ?? e}`); }
  }
  const t0 = Date.now();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    writing = false;
    console.log(`[data-write] ${label}: done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    notify();
    for (const cb of writtenListeners) setImmediate(() => { try { cb(label); } catch { /* listener error */ } });
  };
}

/** Run `fn` as the only writer (see beginDataWrite). Never nest. */
export async function withDataWrite<T>(label: string, fn: () => Promise<T> | T): Promise<T> {
  const release = await beginDataWrite(label);
  try {
    return await fn();
  } finally {
    release();
  }
}
