// Custom tag columns: hooks, edits and server sync (docs/custom-tags-plan.md §2.2).
// Pure lookups are in lib/tickerTagsCore.ts.
//
// The server file (/api/ticker-labels → data/ticker-tags.json, shared by both data
// modes) is the record; localStorage is only a boot cache. Edits apply locally at
// once and reach the server as per-key upserts through ONE serialized queue (the
// classification-overrides lesson: never push a whole map on an edit). The server
// copy is re-read on load and when the window regains focus.
import { useSyncExternalStore } from "react";
import {
  getTagStore,
  getTagVersion,
  getUserTagStore,
  isSystemTagColumn,
  isTagKey,
  reloadTagStoreFromCache,
  setTagStore,
  tagColumnIdOf,
  tagKeyOf,
  tagKeysOf,
  TAG_KEY_RE,
  TAG_NAME_MAX,
  TAG_VALUE_MAX,
  TAGS_CHANGE_EVENT,
  TAGS_STORAGE_KEY,
  type TagColumn,
  type TagStore,
} from "@/lib/tickerTagsCore";

export * from "@/lib/tickerTagsCore";
// The Long/Short Book loads with the tags and publishes the built-in "Book" column
// (docs/book-filter-plan.md), so any page that filters by tag can filter by the book.
import "@/lib/bookStore";

const API = "/api/ticker-labels";

// ── Server sync ────────────────────────────────────────────────────────────

let chain: Promise<void> = Promise.resolve();
let pending = 0;
let lastError: string | null = null;

function queue(fn: () => Promise<Response>): void {
  pending++;
  chain = chain.then(async () => {
    try {
      const res = await fn();
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try { msg = (await res.json())?.error || msg; } catch { /* not JSON */ }
        lastError = msg;
      } else lastError = null;
    } catch {
      lastError = "offline";
    } finally {
      pending--;
      // Once everything is sent, take the server's copy (normalised, plus anyone else's edits).
      if (pending === 0) void hydrateTags(true);
    }
  });
}

const post = (path: string, body?: unknown) =>
  fetch(`${API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
    keepalive: true,
  });

let lastHydrate = 0;
let hydrating: Promise<void> | null = null;

/** Pull the server copy. Skipped while edits are queued (theirs would be older). */
export function hydrateTags(force = false): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (hydrating) return hydrating;
  if (!force && Date.now() - lastHydrate < 15_000) return Promise.resolve();
  hydrating = (async () => {
    try {
      const res = await fetch(API);
      if (!res.ok) return;
      const text = await res.text();
      if (!text || text.trimStart().startsWith("<")) return; // SPA fallback: an old server
      const server = JSON.parse(text);
      if (pending > 0) return;
      lastHydrate = Date.now();
      const cur = getUserTagStore();
      if (JSON.stringify(cur) !== JSON.stringify({ columns: server.columns ?? [], values: server.values ?? {} })) setTagStore(server);
    } catch {
      /* offline: keep the cache */
    } finally {
      hydrating = null;
    }
  })();
  return hydrating;
}

if (typeof window !== "undefined") {
  void hydrateTags(true);
  window.addEventListener("focus", () => void hydrateTags());
  window.addEventListener("storage", (e) => {
    if (e.key === TAGS_STORAGE_KEY) reloadTagStoreFromCache();
  });
}

/** The last server refusal ("At most 50 tag columns"…), or null. */
export const tagSyncError = (): string | null => lastError;

// ── Hooks ──────────────────────────────────────────────────────────────────

function subscribe(cb: () => void): () => void {
  window.addEventListener(TAGS_CHANGE_EVENT, cb);
  return () => window.removeEventListener(TAGS_CHANGE_EVENT, cb);
}

/** The whole store; re-renders on any change. */
export function useTickerTags(): TagStore {
  return useSyncExternalStore(subscribe, getTagStore, getTagStore);
}

/** The tag columns, in order. */
export function useTagColumns(): TagColumn[] {
  return useTickerTags().columns;
}

/** Changes whenever a value, a column or the company-key index changes (memo deps). */
export function useTagVersion(): number {
  return useSyncExternalStore(subscribe, getTagVersion, getTagVersion);
}

// ── Edits ──────────────────────────────────────────────────────────────────

const clean = (v: string, max: number) => v.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** A copy of the USER's store (never the built-in columns) to edit and save. */
function cloneStore(): TagStore {
  const s = getUserTagStore();
  const values: TagStore["values"] = {};
  for (const [c, m] of Object.entries(s.values)) values[c] = { ...m };
  return { columns: s.columns.map((c) => ({ ...c })), values };
}

/** Add a column; returns its id (or null for an empty name). */
export function createTagColumn(name: string): string | null {
  const n = clean(name, TAG_NAME_MAX);
  if (!n) return null;
  const id = `c_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const s = cloneStore();
  s.columns.push({ id, name: n, createdAt: Date.now() });
  setTagStore(s);
  queue(() => post("/columns", { id, name: n }));
  return id;
}

export function renameTagColumn(id: string, name: string): void {
  if (isSystemTagColumn(id)) return;
  const n = clean(name, TAG_NAME_MAX);
  const s = cloneStore();
  const col = s.columns.find((c) => c.id === id);
  if (!n || !col || col.name === n) return;
  col.name = n;
  setTagStore(s);
  queue(() => post(`/columns/${encodeURIComponent(id)}`, { name: n }));
}

export function deleteTagColumn(id: string): void {
  if (isSystemTagColumn(id)) return; // built-in: removed only by its source (the book)
  const s = cloneStore();
  s.columns = s.columns.filter((c) => c.id !== id);
  delete s.values[id];
  setTagStore(s);
  queue(() => post(`/columns/${encodeURIComponent(id)}/delete`));
}

type RowLike = { ticker?: unknown; fdsTicker?: unknown } | string;

/** How many companies hold a value in a column. */
export function tagColumnCount(id: string): number {
  return Object.keys(getTagStore().values[id] ?? {}).length;
}

/**
 * Set one company's value ("" clears it). The value is saved under the company's key
 * (plan D3); a copy under another spelling of the same company is cleared, so it can't
 * shadow the edit.
 */
export function setTagValue(columnId: string, row: RowLike, value: string): void {
  setTagValueBulk(columnId, [row], value);
}

/** Set (or clear, with "") one value on many companies in one request. */
export function setTagValueBulk(columnId: string, rows: RowLike[], value: string): number {
  const v = clean(value, TAG_VALUE_MAX);
  if (isSystemTagColumn(columnId)) return 0;
  const s = cloneStore();
  if (!s.columns.some((c) => c.id === columnId)) return 0;
  const col = (s.values[columnId] ??= {});
  const setKeys: string[] = [];
  const clearKeys: string[] = [];
  for (const r of rows) {
    const key = tagKeyOf(r);
    if (!TAG_KEY_RE.test(key)) continue;
    for (const alt of tagKeysOf(r).slice(1)) {
      if (col[alt] !== undefined && TAG_KEY_RE.test(alt)) {
        delete col[alt];
        clearKeys.push(alt);
      }
    }
    if (v) {
      if (col[key] === v) continue;
      col[key] = v;
      setKeys.push(key);
    } else if (col[key] !== undefined) {
      delete col[key];
      clearKeys.push(key);
    }
  }
  if (!setKeys.length && !clearKeys.length) return 0;
  setTagStore(s);
  const send = (keys: string[], val: string) => {
    if (!keys.length) return;
    if (keys.length === 1) queue(() => post("/values", { column: columnId, key: keys[0], value: val }));
    else queue(() => post("/values/_bulk", { column: columnId, keys, value: val }));
  };
  send(clearKeys, "");
  send(setKeys, v);
  return setKeys.length + clearKeys.length;
}

/** Display name of a `tag:<id>` filter key, or null when it isn't a live tag column. */
export function tagKeyLabel(key: string): string | null {
  if (!isTagKey(key)) return null;
  return getTagStore().columns.find((c) => c.id === tagColumnIdOf(key))?.name ?? null;
}
