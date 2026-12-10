// The Long/Short Book, loaded app-wide (docs/book-filter-plan.md §2.1).
//
// ONE server pref blob (`reit-viz:book`, shared by both data modes: positions are
// real-world, not vendor data). Boots from the localStorage copy at import, then the
// server copy wins; re-read when the window regains focus. pages/Book.tsx edits it
// through setBook(); every other page reads it through the built-in "Book" tag column
// (id sys-book, Long / Short) this module publishes, so any filter row, ticker picker
// or tag-aware table can filter by the book without visiting /book.
import { dayInZone } from "@/lib/timeFormat";
import { currentTimeZone } from "@/lib/timeZone";
import { useSyncExternalStore } from "react";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";
import { BOOK_TAG_COLUMN_ID, setVirtualTagColumn } from "@/lib/tickerTagsCore";
import type { SerializedGroupScope } from "@/lib/useGroupScope";
import {
  appendLog, diffBook, normalizeLog, normalizeSnapshots, seedLog, sortSnapshots,
  type BookLogEntry, type BookSnapshot,
} from "@/lib/bookHistory";

export const BOOK_KEY = "reit-viz:book";
/** Saved snapshots (docs/book-redesign-plan.md §4), shared by both data modes like the book. */
export const BOOK_SNAPSHOTS_KEY = "reit-viz:book:snapshots";
export const BOOK_TAG_COLUMN_NAME = "Book";
export type BookSide = "long" | "short";
export type BookFreq = "daily" | "weekly";

export interface BookPosition {
  /** Upper-case symbol (workbook ticker, Global price symbol or any Yahoo symbol). */
  t: string;
  /** Size in % of capital; null = not set. */
  w: number | null;
  note: string;
  /** Date added (local YYYY-MM-DD) — the since-added return starts at that day's close. */
  at: string;
}

export interface BookBlob {
  v: 1;
  longs: BookPosition[];
  shorts: BookPosition[];
  /** Lookback in TRADING DAYS (weekly bars use days ÷ 5). */
  window: number;
  freq: BookFreq;
  topK: number;
  hideBook: boolean;
  scope: SerializedGroupScope | null;
  /** Automatic change log (lib/bookHistory): the book on any past date. Kept by the store. */
  log?: BookLogEntry[];
}

export const BOOK_WINDOWS = [60, 120, 252, 504] as const;
export const BOOK_TOPKS = [3, 5, 10] as const;
export const BOOK_DEFAULTS: BookBlob = { v: 1, longs: [], shorts: [], window: 252, freq: "daily", topK: 5, hideBook: false, scope: null };

/** Today in the app's time zone, YYYY-MM-DD. */
export function bookToday(): string {
  return dayInZone(new Date(), currentTimeZone());
}

function normPositions(v: unknown): BookPosition[] {
  if (!Array.isArray(v)) return [];
  const out: BookPosition[] = [];
  const seen = new Set<string>();
  for (const p of v as any[]) {
    const t = String(p?.t ?? "").trim().toUpperCase();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    const w = Number(p?.w);
    out.push({
      t,
      w: p?.w === null || p?.w === undefined || p?.w === "" || !Number.isFinite(w) ? null : w,
      note: typeof p?.note === "string" ? p.note : "",
      at: typeof p?.at === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.at) ? p.at : bookToday(),
    });
  }
  return out;
}

/** Any stored value → a valid blob (old blobs' mirrorTags / tagCol are dropped). */
export function normalizeBook(v: any): BookBlob {
  if (!v || typeof v !== "object") return { ...BOOK_DEFAULTS };
  const longs = normPositions(v.longs);
  const longSet = new Set(longs.map((p) => p.t));
  return {
    v: 1,
    longs,
    shorts: normPositions(v.shorts).filter((p) => !longSet.has(p.t)), // a name sits on one side only
    window: (BOOK_WINDOWS as readonly number[]).includes(v.window) ? v.window : BOOK_DEFAULTS.window,
    freq: v.freq === "weekly" ? "weekly" : "daily",
    topK: (BOOK_TOPKS as readonly number[]).includes(v.topK) ? v.topK : BOOK_DEFAULTS.topK,
    hideBook: !!v.hideBook,
    scope: v.scope && typeof v.scope === "object" ? v.scope : null,
    log: normalizeLog(v.log),
  };
}

/** Symbol → "Long" / "Short": the values of the built-in Book tag column. */
export function bookTagValues(b: Pick<BookBlob, "longs" | "shorts">): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of b.longs) out[p.t] = "Long";
  for (const p of b.shorts) if (!out[p.t]) out[p.t] = "Short";
  return out;
}

function readLocal(): BookBlob {
  try {
    if (typeof localStorage === "undefined") return { ...BOOK_DEFAULTS };
    const raw = localStorage.getItem(BOOK_KEY);
    return normalizeBook(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...BOOK_DEFAULTS };
  }
}

// ── Module state ────────────────────────────────────────────────────────────

let book: BookBlob = readLocal();
let bookJson = JSON.stringify(book);
let hydrated = false;
/** Bumps when a server read changes the book (Book.tsx re-applies it to its controls). */
let serverRev = 0;
let lastHydrate = 0;
let lastLocalEdit = 0;
let hydrating: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function publishColumn(): void {
  setVirtualTagColumn(BOOK_TAG_COLUMN_ID, BOOK_TAG_COLUMN_NAME, bookTagValues(book));
}

function apply(next: BookBlob, fromServer: boolean): boolean {
  const json = JSON.stringify(next);
  if (json === bookJson) return false;
  book = next;
  bookJson = json;
  if (fromServer) serverRev++;
  publishColumn();
  emit();
  return true;
}

/**
 * Pull the server copy (the server wins). Throttled to 15 s unless forced; skipped
 * right after a local edit, and a reply is dropped if an edit landed while it was in
 * flight (that edit's save is newer than what the server sent).
 */
export function hydrateBook(force = false): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (hydrating) return hydrating;
  const now = Date.now();
  if (!force && (now - lastHydrate < 15_000 || now - lastLocalEdit < 5_000)) return Promise.resolve();
  const started = now;
  hydrating = loadServerPref<BookBlob>(BOOK_KEY)
    .then((v) => {
      lastHydrate = Date.now();
      if (lastLocalEdit < started) {
        if (v) apply(normalizeBook(v), true);
      } else {
        // loadServerPref cached the older server copy locally: put the edit back.
        try { localStorage.setItem(BOOK_KEY, bookJson); } catch { /* quota */ }
      }
    })
    .catch(() => { /* offline: keep the local copy */ })
    .finally(() => {
      hydrating = null;
      if (!hydrated) {
        hydrated = true;
        emit();
      }
    });
  return hydrating;
}

/** Resolves once the first server read has finished (or failed). */
export function whenBookHydrated(): Promise<void> {
  if (hydrated) return Promise.resolve();
  return hydrateBook(true);
}

export const getBook = (): BookBlob => book;
export const isBookHydrated = (): boolean => hydrated;
export const getBookServerRev = (): number => serverRev;

/**
 * Replace the book (Book.tsx's edits). Saved locally at once and to the server
 * (debounced). Callers wait for whenBookHydrated() first, so a stale boot copy never
 * overwrites a newer server value. The change log is the store's: the caller's `log`
 * is ignored, and the positions that changed are appended to it (a book with no log
 * yet is first recorded as it stands, each name on its added date).
 */
export function setBook(next: BookBlob): void {
  const n = normalizeBook(next);
  const now = Date.now();
  const today = bookToday();
  const prevLog = book.log ?? [];
  const base = prevLog.length ? prevLog : seedLog(book, today, now - 1);
  n.log = appendLog(base, diffBook(book, n, today, now));
  lastLocalEdit = now;
  if (apply(n, false) && hydrated) saveServerPref(BOOK_KEY, n);
}

/** The change log (seeded from the current book when it has none yet). */
export function getBookLog(): BookLogEntry[] {
  return book.log?.length ? book.log : seedLog(book, bookToday(), 0);
}

// ── Snapshots ───────────────────────────────────────────────────────────────

function readLocalSnapshots(): BookSnapshot[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(BOOK_SNAPSHOTS_KEY);
    return normalizeSnapshots(raw ? JSON.parse(raw) : []);
  } catch {
    return [];
  }
}

let snapshots: BookSnapshot[] = readLocalSnapshots();
let snapshotsHydrated = false;
const snapListeners = new Set<() => void>();
const emitSnaps = () => { for (const l of snapListeners) l(); };

function hydrateSnapshots(): void {
  if (typeof window === "undefined") return;
  loadServerPref<BookSnapshot[]>(BOOK_SNAPSHOTS_KEY)
    .then((v) => { if (v) snapshots = normalizeSnapshots(v); })
    .catch(() => { /* offline: keep the local copy */ })
    .finally(() => { snapshotsHydrated = true; emitSnaps(); });
}

function saveSnapshots(next: BookSnapshot[]): void {
  snapshots = sortSnapshots(next);
  if (snapshotsHydrated) saveServerPref(BOOK_SNAPSHOTS_KEY, snapshots);
  else try { localStorage.setItem(BOOK_SNAPSHOTS_KEY, JSON.stringify(snapshots)); } catch { /* quota */ }
  emitSnaps();
}

export const getBookSnapshots = (): BookSnapshot[] => snapshots;
export const areBookSnapshotsHydrated = (): boolean => snapshotsHydrated;

/**
 * Save the current book as a snapshot for `date`. `replaceId` overwrites that snapshot
 * (the "replace the one on this date" choice); otherwise a new one is added.
 */
export function saveBookSnapshot(opts: { date: string; note: string; replaceId?: string | null; from?: BookBlob }): BookSnapshot {
  const b = opts.from ?? book;
  const snap: BookSnapshot = {
    id: `s_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    date: opts.date,
    savedAt: Date.now(),
    note: opts.note.trim().slice(0, 500),
    longs: b.longs.map((p) => ({ ...p })),
    shorts: b.shorts.map((p) => ({ ...p })),
    window: b.window,
    freq: b.freq,
    topK: b.topK,
  };
  saveSnapshots([...snapshots.filter((s) => s.id !== opts.replaceId), snap]);
  return snap;
}

export function deleteBookSnapshot(id: string): void {
  saveSnapshots(snapshots.filter((s) => s.id !== id));
}

export function useBookSnapshots(): BookSnapshot[] {
  return useSyncExternalStore(
    (cb) => { snapListeners.add(cb); return () => { snapListeners.delete(cb); }; },
    getBookSnapshots, getBookSnapshots,
  );
}

// ── Hooks ───────────────────────────────────────────────────────────────────

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

export function useBook(): BookBlob {
  return useSyncExternalStore(subscribe, getBook, getBook);
}

export function useBookHydrated(): boolean {
  return useSyncExternalStore(subscribe, isBookHydrated, isBookHydrated);
}

export function useBookServerRev(): number {
  return useSyncExternalStore(subscribe, getBookServerRev, getBookServerRev);
}

// ── Boot ────────────────────────────────────────────────────────────────────

if (typeof window !== "undefined") {
  publishColumn();
  void hydrateBook(true);
  hydrateSnapshots();
  window.addEventListener("focus", () => void hydrateBook());
}
