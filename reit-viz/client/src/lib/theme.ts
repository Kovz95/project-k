// App theme: Dark / Light / System (docs/light-mode-plan.md).
//
// Same store pattern as lib/gridPref: one value in localStorage, a window event
// so every mounted consumer updates at once, and the `storage` event so other
// tabs (and kiosk wall windows — same origin) follow. Per DEVICE, not per
// workspace: a theme belongs to the screen, not the layout.
//
// The resolved theme is a class on <html>: "dark" (index.html ships it, so dark
// is the safe default) or "light". The inline boot script in index.html applies
// it before first paint; this module keeps it in sync afterwards.
//
// `?theme=light|dark|system` in the real query string overrides the stored
// value for that page load (verification, kiosk walls) until the user picks a
// theme explicitly — it is never persisted.

import { useSyncExternalStore } from "react";

export type ThemePref = "dark" | "light" | "system";
export type ResolvedTheme = "dark" | "light";

export const THEME_STORAGE_KEY = "reit-viz:theme";
const CHANGE_EVENT = "reit-viz:theme-changed";
const PREFS: ThemePref[] = ["dark", "light", "system"];

const isPref = (v: unknown): v is ThemePref => v === "dark" || v === "light" || v === "system";

let urlOverride: ThemePref | null = (() => {
  try {
    const q = new URLSearchParams(window.location.search).get("theme");
    return isPref(q) ? q : null;
  } catch {
    return null;
  }
})();

function readPref(): ThemePref {
  if (urlOverride) return urlOverride;
  try {
    const v = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isPref(v)) return v;
  } catch { /* ignore */ }
  return "dark";
}

function systemQuery(): MediaQueryList | null {
  try { return window.matchMedia("(prefers-color-scheme: light)"); } catch { return null; }
}

function resolve(pref: ThemePref): ResolvedTheme {
  if (pref === "system") return systemQuery()?.matches ? "light" : "dark";
  return pref;
}

/** The theme on screen right now (read from the <html> class — always in sync). */
export function currentTheme(): ResolvedTheme {
  try {
    return document.documentElement.classList.contains("dark") ? "dark" : "light";
  } catch {
    return "dark";
  }
}

/** Put the resolved theme on <html>; true when it changed. */
function apply(t: ResolvedTheme): boolean {
  const el = document.documentElement;
  const changed = currentTheme() !== t || el.classList.contains(t === "dark" ? "light" : "dark");
  el.classList.toggle("dark", t === "dark");
  el.classList.toggle("light", t === "light");
  el.style.colorScheme = t;
  return changed;
}

const emit = () => window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
const syncFromPref = () => { apply(resolve(readPref())); emit(); };

try {
  apply(resolve(readPref()));
  // OS light/dark change while on "System".
  systemQuery()?.addEventListener("change", () => { if (readPref() === "system") syncFromPref(); });
  // Another tab / wall window picked a theme.
  window.addEventListener("storage", (e) => { if (e.key === THEME_STORAGE_KEY && !urlOverride) syncFromPref(); });
} catch { /* non-browser */ }

export function setThemePref(p: ThemePref): void {
  urlOverride = null; // an explicit choice beats a one-off ?theme=
  try { window.localStorage.setItem(THEME_STORAGE_KEY, p); } catch { /* ignore */ }
  apply(resolve(p));
  emit();
}

/** Cycle Dark → Light → System → Dark. */
export function nextThemePref(p: ThemePref): ThemePref {
  return PREFS[(PREFS.indexOf(p) + 1) % PREFS.length];
}

function subscribe(cb: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, cb);
  return () => window.removeEventListener(CHANGE_EVENT, cb);
}

/** The stored preference + setter. */
export function useThemePref(): [ThemePref, (p: ThemePref) => void] {
  const p = useSyncExternalStore(subscribe, readPref, () => "dark" as ThemePref);
  return [p, setThemePref];
}

/** The theme actually on screen ("system" resolved). Re-renders on every change. */
export function useResolvedTheme(): ResolvedTheme {
  return useSyncExternalStore(subscribe, currentTheme, () => "dark" as ResolvedTheme);
}

/** Subscribe outside React (canvas renderers, chart primitives). Returns an unsubscribe. */
export function onThemeChange(cb: (t: ResolvedTheme) => void): () => void {
  const h = () => cb(currentTheme());
  window.addEventListener(CHANGE_EVENT, h);
  return () => window.removeEventListener(CHANGE_EVENT, h);
}
