// Server-synced preference store for named-template stores (pair templates,
// screener saved screens, disloc presets, indicator sets, ...).
//
// Templates used to live in per-browser localStorage; they now live in the
// server's SQLite prefs table (/api/prefs/:key) so the same saved templates
// appear on every computer. localStorage is kept as a boot cache + offline
// fallback:
//   - state initializers still read localStorage synchronously for instant UI;
//   - loadServerPref() then hydrates from the server (server value wins);
//   - if the server has NO value but localStorage does, the local value is
//     pushed up once (seamless migration of existing saved templates);
//   - saveServerPref() writes localStorage immediately and debounces a POST.
//
// The 5001 dev container predates /api/prefs and answers unmatched /api routes
// with 200 text/html — every response is content-type checked so that setup
// silently degrades to localStorage-only instead of corrupting stores.
import { API_BASE } from "@/lib/queryClient";
// Data-derived stores (ranking snapshots …) are kept per data mode on the server too.
import { modeScopedPrefKey, modeScopedKey, isModeScopedKey, type BootDataMode } from "@/lib/dataModeBoot";

function lsGet(key: string): any {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

function lsSet(key: string, value: any): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

async function fetchJson(url: string, init?: RequestInit): Promise<any | undefined> {
  try {
    const res = await fetch(`${API_BASE}${url}`, init);
    if (!res.ok) return undefined;
    if (!(res.headers.get("content-type") || "").includes("application/json")) return undefined;
    return await res.json();
  } catch {
    return undefined;
  }
}

// Ad-blocker filter lists match URLs containing "prefs" (reads like
// telemetry) and silently eat these requests in real browsers. The server
// registers every prefs route under /api/kv/… too; try the canonical path
// first and fail over to the alias. Sticky: once the alias is the one that
// works, prefer it for the rest of the session so we don't pay a blocked
// request per call.
const PREF_BASES = ["/api/prefs", "/api/kv"] as const;
let prefBaseIdx = 0;

async function prefRequest(suffix: string, init?: RequestInit): Promise<any | undefined> {
  const first = await fetchJson(`${PREF_BASES[prefBaseIdx]}${suffix}`, init);
  if (first !== undefined) return first;
  const altIdx = 1 - prefBaseIdx;
  const second = await fetchJson(`${PREF_BASES[altIdx]}${suffix}`, init);
  if (second !== undefined) {
    prefBaseIdx = altIdx;
    return second;
  }
  return undefined;
}

// Last value known to be on the server per key (loaded or successfully
// posted). Pages re-save their state right after hydrating from it; skipping
// a POST of the identical value avoids an echo write on every page open.
const lastSynced = new Map<string, string>();
const keyOf = (value: any): string | null => { try { return JSON.stringify(value) ?? null; } catch { return null; } };

function postPref(key: string, value: any): Promise<any | undefined> {
  const json = keyOf(value);
  return prefRequest(`/${encodeURIComponent(modeScopedPrefKey(key))}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ value }),
  }).then((r) => {
    if (r !== undefined && json !== null) lastSynced.set(key, json);
    return r;
  });
}

/**
 * Load a pref, server-first. Returns null when neither the server nor
 * localStorage has a value. Callers typically initialize state from
 * localStorage synchronously, then apply this promise's result if non-null.
 */
/** A server thread running the client's code (server/alerts/browserStandIns.ts sets the flag) has no store of its
 *  own to migrate: its localStorage is a stand-in that lives as long as the thread, so a copy kept from an earlier
 *  read would be posted back by the one-time migration below once the server's value is gone (a deleted Pair Book
 *  snapshot saved again by a connector's read). There a value the server no longer has is gone. */
const onServerThread = (): boolean => (globalThis as any).__vizServerThread === true;

export async function loadServerPref<T>(key: string): Promise<T | null> {
  const body = await prefRequest(`/${encodeURIComponent(modeScopedPrefKey(key))}`);
  const local = lsGet(key);
  if (body === undefined) return local; // server unreachable / route absent
  if (body.value !== null && body.value !== undefined) {
    lsSet(key, body.value);
    const json = keyOf(body.value);
    if (json !== null) lastSynced.set(key, json);
    return body.value as T;
  }
  if (local !== null && !onServerThread()) {
    void postPref(key, local); // one-time migration of existing local store
    return local as T;
  }
  return null;
}

/**
 * Read a pref as ANOTHER data mode stores it (`key` in Bloomberg, `key@factset` in
 * FactSet) — server only, no localStorage read/write and no sync bookkeeping, so it
 * never disturbs this mode's copy. null when the other mode has nothing saved.
 */
export async function loadServerPrefInMode<T>(key: string, mode: BootDataMode): Promise<T | null> {
  const body = await prefRequest(`/${encodeURIComponent(isModeScopedKey(key) ? modeScopedKey(key, mode) : key)}`);
  return body?.value ?? null;
}

/**
 * loadServerPrefInMode that tells "the server has nothing" (ok, null) apart from
 * "the server couldn't be read" (not ok). One-time migrations must only mark
 * themselves done after a successful read.
 */
export async function loadServerPrefInModeChecked<T>(key: string, mode: BootDataMode): Promise<{ ok: boolean; value: T | null }> {
  const body = await prefRequest(`/${encodeURIComponent(isModeScopedKey(key) ? modeScopedKey(key, mode) : key)}`);
  return body === undefined ? { ok: false, value: null } : { ok: true, value: (body.value ?? null) as T | null };
}

const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Persist a pref: localStorage immediately, server POST debounced per key
 * (fire-and-forget — last write wins).
 */
export function saveServerPref(key: string, value: any, debounceMs = 400): void {
  lsSet(key, value);
  const prev = saveTimers.get(key);
  if (prev) clearTimeout(prev);
  saveTimers.set(key, setTimeout(() => {
    saveTimers.delete(key);
    if (lastSynced.get(key) === keyOf(value)) return; // server already has exactly this
    void postPref(key, value);
  }, debounceMs));
}

export function deleteServerPref(key: string): void {
  try { localStorage.removeItem(key); } catch {}
  lastSynced.delete(key);
  void prefRequest(`/${encodeURIComponent(modeScopedPrefKey(key))}/delete`, { method: "POST" });
}
