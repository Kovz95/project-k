// The time zone the app shows its times in (docs/time-zone-plan.md §3, §12).
//
// "auto" is this device's own zone; anything else is an IANA name picked by
// hand ("Europe/London"), which covers every device: it lives in the server's
// prefs (lib/serverPrefs), with localStorage as the copy read before first
// paint. Open windows follow each other through the `storage` event, and pick
// up a change made on another device when they come back to the front.
//
// `?tz=Europe/London` in the real query string overrides the choice for that
// page load (checks) until one is picked by hand; it is never saved.
import { useSyncExternalStore } from "react";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";

/** "auto" or an IANA zone name. */
export type TimeZonePref = string;
export const AUTO_TIME_ZONE = "auto";
/** Named when the setting covered only Stock Alerts; kept so a saved pick still counts. */
export const TIME_ZONE_KEY = "stock-alerts:time-zone:v1";

export function isTimeZone(v: unknown): v is string {
  if (typeof v !== "string" || !v) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: v });
    return true;
  } catch {
    return false;
  }
}

/** This device's zone, as it is now (a laptop can change zone while the page is open). */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** A zone this browser doesn't know falls back to the device's. */
const resolve = (p: TimeZonePref): string => (p !== AUTO_TIME_ZONE && isTimeZone(p) ? p : deviceTimeZone());

function readStored(): TimeZonePref {
  try {
    const v = JSON.parse(window.localStorage.getItem(TIME_ZONE_KEY) ?? "null");
    return typeof v === "string" && v ? v : AUTO_TIME_ZONE;
  } catch {
    return AUTO_TIME_ZONE;
  }
}

let override: string | null = (() => {
  try {
    const q = new URLSearchParams(window.location.search).get("tz");
    return isTimeZone(q) ? q : null;
  } catch {
    return null;
  }
})();

let pref: TimeZonePref = override ?? readStored();
let zone = resolve(pref);
const listeners = new Set<() => void>();

function update(next: TimeZonePref): void {
  const z = resolve(next);
  if (next === pref && z === zone) return;
  pref = next;
  zone = z;
  listeners.forEach((l) => l());
}

// ── the server's copy ──

const REFRESH_EVERY_MS = 60_000;
/** A save is debounced, then posted: don't read the old value back meanwhile. */
const SETTLE_MS = 5_000;
let loadedAt = -Infinity;
let pickedAt = -Infinity;

async function refreshFromServer(): Promise<void> {
  const now = Date.now();
  if (override || now - loadedAt < REFRESH_EVERY_MS || now - pickedAt < SETTLE_MS) return;
  loadedAt = now;
  const value = await loadServerPref<TimeZonePref>(TIME_ZONE_KEY);
  if (override) return;
  if (pickedAt >= now) {
    // Picked while this was loading, and the load put the old value in localStorage.
    saveServerPref(TIME_ZONE_KEY, pref);
    return;
  }
  update(typeof value === "string" && value ? value : AUTO_TIME_ZONE);
}

/** Pick a zone, or AUTO_TIME_ZONE, for every device. */
export function setTimeZonePref(next: TimeZonePref): void {
  override = null;
  pickedAt = Date.now();
  saveServerPref(TIME_ZONE_KEY, next);
  update(next);
}

let wired = false;
function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  if (!wired) {
    wired = true;
    window.addEventListener("storage", (e) => {
      if (e.key === TIME_ZONE_KEY && !override) update(readStored());
    });
    const onFront = () => {
      if (document.visibilityState !== "visible") return;
      update(pref); // the device may have changed zone
      void refreshFromServer();
    };
    document.addEventListener("visibilitychange", onFront);
    window.addEventListener("focus", onFront);
  }
  void refreshFromServer();
  return () => listeners.delete(cb);
}

/** The zone to show times in, outside React's render. */
export const currentTimeZone = (): string => zone;

/** The zone to show times in. Re-renders when it changes. */
export function useTimeZone(): string {
  return useSyncExternalStore(subscribe, currentTimeZone, currentTimeZone);
}

const currentPref = (): TimeZonePref => pref;

/** The choice ("auto" or a zone) and its setter. */
export function useTimeZonePref(): [TimeZonePref, (p: TimeZonePref) => void] {
  return [useSyncExternalStore(subscribe, currentPref, currentPref), setTimeZonePref];
}
