// IndexedDB persistence for per-ticker workbook payloads.
//
// Both ticker loaders (dataService.getTickerRawBase and
// tickerData.fetchTickerRawBase) keep permanent in-memory caches, but those die
// with the tab — every session re-downloads every ticker it touches. This layer
// makes the first touch of a session instant when the payload was fetched
// recently (TTL below). Each row carries the version of the data it was read
// from (lib/dataCaches), so a page opened after the nightly price update or an
// upload elsewhere reads the new values, not the saved ones. Payloads are stored post-parse, namespaced by loader, and empty
// results are never persisted (a transient outage must not poison the cache).

import { pageDataVersion } from "@/lib/dataCaches";
import { modeScopedKey } from "@/lib/dataModeBoot";

// Per data mode (lib/dataModeBoot.ts): Bloomberg keeps the original name.
const DB_NAME = modeScopedKey("reit-viz-price-cache");
const STORE = "tickers";
const DB_VERSION = 1;
const TTL_MS = 4 * 60 * 60 * 1000; // 4h — same trading day reuse, overnight refresh wins

interface CacheRow {
  key: string;
  savedAt: number;
  /** The data's version (DataVersion.stamp) when it was saved. */
  stamp?: string;
  /** Payload format: 2 = columnar-encoded (below). Older rows are treated as misses. */
  v?: number;
  payload: unknown;
}

// ── Columnar codec ──────────────────────────────────────────────────────────
// IndexedDB structured-clones every value synchronously on the MAIN thread, on
// write (put) and on read (req.result). Payloads are millions of tiny
// [index, value] tuples, the worst case for that clone: the price cache was
// the top main-thread cost on every page (seconds per load at 4x CPU). Long
// pair / number / string arrays are packed into typed arrays (cloned as one
// memcpy) or a joined string, and unpacked on read; exact round-trip,
// including null, NaN and -0. Anything else passes through unchanged.
const FORMAT = 3; // 3: axis can extend past the workbook (server price extension)
const MARK = "\u0000c"; // marker key — cannot collide with metric names
const SEP = "\u0001";
const MIN_PACK = 32;      // small arrays aren't worth packing

function encode(v: unknown): unknown {
  if (Array.isArray(v)) {
    const n = v.length;
    if (n >= MIN_PACK) {
      let pairs = true, nums = true, strs = true, mixed = true;
      for (let i = 0; i < n && (pairs || nums || strs || mixed); i++) {
        const e = v[i];
        if (pairs && !(Array.isArray(e) && e.length === 2 && typeof e[0] === "number" && typeof e[1] === "number")) pairs = false;
        if (nums && !(e === null || typeof e === "number")) nums = false;
        if (strs && !(typeof e === "string" && !e.includes(SEP))) strs = false;
        if (mixed && !(e === null || typeof e === "number" || typeof e === "string")) mixed = false;
      }
      if (pairs) {
        const f = new Float64Array(n * 2);
        for (let i = 0; i < n; i++) { f[2 * i] = v[i][0]; f[2 * i + 1] = v[i][1]; }
        return { [MARK]: "p", f };
      }
      if (nums) {
        const f = new Float64Array(n);
        let z: Uint8Array | null = null;
        for (let i = 0; i < n; i++) {
          const e = v[i];
          if (e === null) { (z ??= new Uint8Array(n))[i] = 1; f[i] = 0; } else f[i] = e;
        }
        return z ? { [MARK]: "n", f, z } : { [MARK]: "n", f };
      }
      if (strs) return { [MARK]: "s", s: v.join(SEP), n };
      // RLE metric arrays from the static ticker files: numbers + nulls + "~N" runs.
      if (mixed) {
        const f = new Float64Array(n), k = new Uint8Array(n), x: string[] = [];
        for (let i = 0; i < n; i++) {
          const e = v[i];
          if (typeof e === "number") f[i] = e; else if (e === null) k[i] = 1; else { k[i] = 2; x.push(e); }
        }
        return { [MARK]: "m", f, k, x };
      }
    }
    let changed = false;
    const out = v.map((e) => { const x = encode(e); if (x !== e) changed = true; return x; });
    return changed ? out : v;
  }
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v)) out[k] = encode((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

function decode(v: unknown): unknown {
  if (Array.isArray(v)) {
    let changed = false;
    const out = v.map((e) => { const x = decode(e); if (x !== e) changed = true; return x; });
    return changed ? out : v;
  }
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    const o = v as Record<string, any>;
    const m = o[MARK];
    if (m === "p") {
      const f: Float64Array = o.f, n = f.length / 2, out = new Array(n);
      for (let i = 0; i < n; i++) out[i] = [f[2 * i], f[2 * i + 1]];
      return out;
    }
    if (m === "n") {
      const f: Float64Array = o.f, z: Uint8Array | undefined = o.z, n = f.length, out = new Array(n);
      for (let i = 0; i < n; i++) out[i] = z && z[i] ? null : f[i];
      return out;
    }
    if (m === "s") return o.n === 0 ? [] : String(o.s).split(SEP);
    if (m === "m") {
      const f: Float64Array = o.f, k: Uint8Array = o.k, x: string[] = o.x, n = f.length, out = new Array(n);
      let j = 0;
      for (let i = 0; i < n; i++) out[i] = k[i] === 0 ? f[i] : k[i] === 1 ? null : x[j++];
      return out;
    }
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o)) out[k] = decode(o[k]);
    return out;
  }
  return v;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "key" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/** Get a cached payload if present and within TTL; null otherwise. */
export async function idbGetFresh(key: string): Promise<unknown | null> {
  const [db, version] = await Promise.all([openDb(), pageDataVersion()]);
  const stamp = version?.stamp;
  if (!db || stamp == null) return null; // a version we can't name: read it from the server
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => {
        const row = req.result as CacheRow | undefined;
        if (row && row.v === FORMAT && row.stamp === stamp && Date.now() - row.savedAt < TTL_MS) {
          try { resolve(decode(row.payload)); } catch { resolve(null); }
        } else resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

// Writes run in idle time: a cold page load fetches dozens of tickers and each
// write (encode + clone) used to land in the middle of the user's interaction.
const whenIdle: (fn: () => void) => void =
  typeof (globalThis as any).requestIdleCallback === "function"
    ? (fn) => (globalThis as any).requestIdleCallback(fn, { timeout: 5000 })
    : (fn) => setTimeout(fn, 200);

/** Fire-and-forget write. Never throws; never blocks the caller. */
export function idbPut(key: string, payload: unknown): void {
  void Promise.all([openDb(), pageDataVersion()]).then(([db, version]) => {
    const stamp = version?.stamp;
    if (!db || stamp == null) return;
    whenIdle(() => {
      try {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put({ key, savedAt: Date.now(), stamp, v: FORMAT, payload: encode(payload) } as CacheRow);
      } catch {
        /* quota / serialization failures are non-fatal */
      }
    });
  });
}

/** Drop everything (dev/debug hook). */
export function idbClearPriceCache(): void {
  void openDb().then((db) => {
    if (!db) return;
    try {
      db.transaction(STORE, "readwrite").objectStore(STORE).clear();
    } catch { /* ignore */ }
  });
}
