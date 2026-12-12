// The time zone the app shows its times in (docs/time-zone-plan.md §3, §12),
// and whether it writes them 12-hour or 24-hour (docs/clock-format-plan.md).
//
// Zone: "auto" is this device's own zone; anything else is an IANA name picked
// by hand ("Europe/London"). Clock: "12h" (the default) or "24h". Each covers
// every device: it lives in the server's prefs (lib/serverPrefs), with
// localStorage as the copy read before first paint. Open windows follow each
// other through the `storage` event, and pick up a change made on another
// device when they come back to the front.
//
// `?tz=Europe/London` and `?clock=24h` in the real query string override the
// choice for that page load (checks) until one is picked by hand; they are
// never saved.
import { useSyncExternalStore } from "react";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";
import { AUTO_TIME_ZONE, CLOCK_KEY, clockOf, DEFAULT_CLOCK, isClock, isTimeZone, TIME_ZONE_KEY, type Clock } from "@shared/timeZonePref";
import type { TimeView } from "@/lib/timeFormat";

/** "auto" or an IANA zone name. */
export type TimeZonePref = string;
export { AUTO_TIME_ZONE, CLOCK_KEY, DEFAULT_CLOCK, isClock, isTimeZone, TIME_ZONE_KEY };
export type { Clock, TimeView };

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

function readStored(key: string): unknown {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}
const storedZone = (): TimeZonePref => {
  const v = readStored(TIME_ZONE_KEY);
  return typeof v === "string" && v ? v : AUTO_TIME_ZONE;
};
const storedClock = (): Clock => clockOf(readStored(CLOCK_KEY));

function queryParam(name: string): string | null {
  try {
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}

let zoneOverride: string | null = (() => {
  const q = queryParam("tz");
  return isTimeZone(q) ? q : null;
})();
let clockOverride: Clock | null = (() => {
  const q = queryParam("clock");
  return isClock(q) ? q : null;
})();

let pref: TimeZonePref = zoneOverride ?? storedZone();
let zone = resolve(pref);
let clock: Clock = clockOverride ?? storedClock();
const listeners = new Set<() => void>();

function update(nextPref: TimeZonePref, nextClock: Clock): void {
  const z = resolve(nextPref);
  if (nextPref === pref && z === zone && nextClock === clock) return;
  pref = nextPref;
  zone = z;
  clock = nextClock;
  listeners.forEach((l) => l());
}

// ── the server's copy ──

const REFRESH_EVERY_MS = 60_000;
/** A save is debounced, then posted: don't read the old value back meanwhile. */
const SETTLE_MS = 5_000;
let loadedAt = -Infinity;
let zonePickedAt = -Infinity;
let clockPickedAt = -Infinity;

async function refreshFromServer(): Promise<void> {
  const now = Date.now();
  const askZone = !zoneOverride && now - zonePickedAt >= SETTLE_MS;
  const askClock = !clockOverride && now - clockPickedAt >= SETTLE_MS;
  if ((!askZone && !askClock) || now - loadedAt < REFRESH_EVERY_MS) return;
  loadedAt = now;
  const [z, c] = await Promise.all([
    askZone ? loadServerPref<TimeZonePref>(TIME_ZONE_KEY) : Promise.resolve(undefined),
    askClock ? loadServerPref<Clock>(CLOCK_KEY) : Promise.resolve(undefined),
  ]);
  let nextPref = pref;
  let nextClock = clock;
  if (askZone && !zoneOverride) {
    // Picked while this was loading, and the load put the old value in localStorage.
    if (zonePickedAt >= now) saveServerPref(TIME_ZONE_KEY, pref);
    else nextPref = typeof z === "string" && z ? z : AUTO_TIME_ZONE;
  }
  if (askClock && !clockOverride) {
    if (clockPickedAt >= now) saveServerPref(CLOCK_KEY, clock);
    else nextClock = clockOf(c);
  }
  update(nextPref, nextClock);
}

/** Pick a zone, or AUTO_TIME_ZONE, for every device. */
export function setTimeZonePref(next: TimeZonePref): void {
  zoneOverride = null;
  zonePickedAt = Date.now();
  saveServerPref(TIME_ZONE_KEY, next);
  update(next, clock);
}

/** Pick 12-hour or 24-hour, for every device. */
export function setClockPref(next: Clock): void {
  clockOverride = null;
  clockPickedAt = Date.now();
  saveServerPref(CLOCK_KEY, next);
  update(pref, next);
}

let wired = false;
function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  if (!wired) {
    wired = true;
    window.addEventListener("storage", (e) => {
      if (e.key === TIME_ZONE_KEY && !zoneOverride) update(storedZone(), clock);
      if (e.key === CLOCK_KEY && !clockOverride) update(pref, storedClock());
    });
    const onFront = () => {
      if (document.visibilityState !== "visible") return;
      update(pref, clock); // the device may have changed zone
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

/** The zone to show times in. Re-renders when it changes (not when the clock does: see useTimeView). */
export function useTimeZone(): string {
  return useSyncExternalStore(subscribe, currentTimeZone, currentTimeZone);
}

const currentPref = (): TimeZonePref => pref;

/** The choice ("auto" or a zone) and its setter. */
export function useTimeZonePref(): [TimeZonePref, (p: TimeZonePref) => void] {
  return [useSyncExternalStore(subscribe, currentPref, currentPref), setTimeZonePref];
}

/** 12-hour or 24-hour, outside React's render. */
export const currentClock = (): Clock => clock;

/** The clock choice and its setter. */
export function useClockPref(): [Clock, (c: Clock) => void] {
  return [useSyncExternalStore(subscribe, currentClock, currentClock), setClockPref];
}

// One object per zone and clock, so a memo or effect that depends on it reruns
// only when one of them changes.
const views = new Map<string, TimeView>();
/** The zone and clock to write times in, outside React's render. */
export function currentTimeView(): TimeView {
  const key = `${zone}|${clock}`;
  let v = views.get(key);
  if (!v) {
    v = Object.freeze({ zone, clock });
    views.set(key, v);
  }
  return v;
}

/** The zone and clock to write times in, for the formatters in lib/timeFormat. Re-renders when either changes. */
export function useTimeView(): TimeView {
  return useSyncExternalStore(subscribe, currentTimeView, currentTimeView);
}
