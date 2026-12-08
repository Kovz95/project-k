// The Stock Alerts phone app (docs/phone-app-plan.md §4): viz opened as
// `/?app=alerts#/stock-alerts/inbox` (the home-screen app's start URL; the
// server's `/app` redirects there) renders only shell/PhoneApp.tsx. Read once
// at boot: it never changes for a window. The window is named PHONE_APP_NAME,
// so a reload keeps the mode even if the query has lost the flag, and
// lib/nav.tsx keeps `app=alerts` in the query on every navigation (the
// notification click in /sw.js finds the app's window by it).
//
// Like kiosk and pop-out windows, the phone app never mounts AutoSaveManager:
// its autosave would write the phone's state over the shared workspace.
export const PHONE_APP_NAME = "stock-alerts-app";
export const PHONE_APP_QUERY = { key: "app", value: "alerts" } as const;

/** The app's home: the Inbox (shared with the server's /app and the manifest). */
export { PHONE_APP_START } from "@shared/phoneApp";

export const isPhoneApp: boolean = (() => {
  try {
    const on =
      new URLSearchParams(window.location.search).get(PHONE_APP_QUERY.key) === PHONE_APP_QUERY.value ||
      window.name.startsWith(PHONE_APP_NAME);
    if (on && !window.name.startsWith(PHONE_APP_NAME)) window.name = PHONE_APP_NAME;
    return on;
  } catch {
    return false;
  }
})();

/** Opened from the home screen, not in a browser tab. */
export function isStandalone(): boolean {
  try {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  } catch {
    return false;
  }
}

/** An iPhone or iPad (iPadOS reports itself as a Mac with touch). */
export function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/**
 * The section href a phone-app address opens (a notification's url, /sw.js):
 * "/?app=alerts&channel=x#/stock-alerts/inbox" → "/inbox?channel=x". Anything
 * outside the section opens the Inbox.
 */
export function sectionHrefFromAppUrl(url: string, origin: string): string {
  const u = new URL(url, origin);
  const path = u.hash.replace(/^#/, "").split("?")[0];
  const base = "/stock-alerts";
  const section = path === base || path.startsWith(`${base}/`) ? path.slice(base.length) || "/inbox" : "/inbox";
  u.searchParams.delete(PHONE_APP_QUERY.key);
  const qs = u.searchParams.toString();
  return section + (qs ? `?${qs}` : "");
}

/** Leaves the phone app for full viz in this window (a browser tab). */
export function leavePhoneApp(): void {
  window.name = "";
  window.location.assign("/");
}

const DARK_BG = "#0e1115";
const LIGHT_BG = "#f6f7f9";

function ensureTag(selector: string, create: () => HTMLElement): HTMLElement {
  const found = document.head.querySelector<HTMLElement>(selector);
  if (found) return found;
  const el = create();
  document.head.appendChild(el);
  return el;
}

function meta(name: string, content: string): void {
  const el = ensureTag(`meta[name="${name}"]`, () => {
    const m = document.createElement("meta");
    m.setAttribute("name", name);
    return m;
  });
  el.setAttribute("content", content);
}

function link(rel: string, href: string): void {
  const el = ensureTag(`link[rel="${rel}"]`, () => {
    const l = document.createElement("link");
    l.setAttribute("rel", rel);
    return l;
  });
  el.setAttribute("href", href);
}

/**
 * The phone app's <head>: the manifest and icons that make "Add to Home
 * Screen" install it, full-screen on iOS with the page drawn under the status
 * bar (the shell pads for it), and the viewport reaching into the notch's
 * safe areas. Only in phone mode, so desktop viz doesn't offer itself as an
 * installable app. Idempotent.
 */
export function installPhoneAppHead(): void {
  document.title = "Stock Alerts";
  link("manifest", "/manifest.webmanifest");
  link("apple-touch-icon", "/apple-touch-icon.png");
  // No viewport-fit=cover and no translucent status bar: iOS 27 keeps its own
  // 62 pt status-bar band in home-screen apps anyway (WebKit bug 301994), and
  // asking to draw under it left the page in a state where fixed elements were
  // hit-tested 62 pt below where they were drawn (measured on an iPhone with
  // iOS 27.2, 2026-12-08: the tab bar couldn't be tapped). The app sits below an
  // opaque status bar instead, the usual layout.
  meta("viewport", "width=device-width, initial-scale=1.0, maximum-scale=1");
  meta("apple-mobile-web-app-capable", "yes");
  meta("mobile-web-app-capable", "yes");
  meta("apple-mobile-web-app-status-bar-style", "black");
  meta("apple-mobile-web-app-title", "Stock Alerts");
  meta("theme-color", document.documentElement.classList.contains("light") ? LIGHT_BG : DARK_BG);
}
