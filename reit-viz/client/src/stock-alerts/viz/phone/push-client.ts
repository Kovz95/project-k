// The browser side of push notifications (docs/phone-app-plan.md §5): can
// this device receive them, its service worker (/sw.js) and its push
// subscription. The server side is server/stockAlerts/vizActions/push-actions.ts.
import { isIos, isStandalone } from "@/lib/phoneApp";

/**
 * ok: it can subscribe. needs-install: an iPhone or iPad in a Safari tab
 * (iOS offers push only to apps on the Home Screen, 16.4+). unsupported:
 * anything else without the Push API.
 */
export type PushSupport = "ok" | "needs-install" | "unsupported";

export function pushSupport(): PushSupport {
  if (typeof window === "undefined") return "unsupported";
  const has = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (has) return "ok";
  if (isIos() && !isStandalone()) return "needs-install";
  return "unsupported";
}

export function notificationPermission(): NotificationPermission | "unsupported" {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

const SW_URL = "/sw.js";

/** The service worker, registered if it isn't yet. */
async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing) return existing;
  await navigator.serviceWorker.register(SW_URL, { scope: "/" });
  return navigator.serviceWorker.ready;
}

/** Registers /sw.js where push works, so a notification tap reaches this window. */
export async function ensureServiceWorker(): Promise<void> {
  if (pushSupport() !== "ok") return;
  try {
    await registration();
  } catch {
    // a private window or a blocked worker: push stays off
  }
}

/** This device's subscription, if it has one. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== "ok") return null;
  const reg = await navigator.serviceWorker.getRegistration("/");
  return reg ? reg.pushManager.getSubscription() : null;
}

function keyBytes(base64url: string): Uint8Array {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function sameKey(sub: PushSubscription, publicKey: string): boolean {
  const have = sub.options?.applicationServerKey;
  if (!have) return true; // can't tell: keep it
  const a = new Uint8Array(have);
  const b = keyBytes(publicKey);
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * Asks for permission and subscribes. Call it straight from a tap, before any
 * other await: iOS shows the permission prompt only from a user gesture.
 */
export async function subscribeThisDevice(publicKey: string): Promise<PushSubscription> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error(
      permission === "denied"
        ? "Notifications are blocked for this app. Allow them in Settings → Notifications, then try again."
        : "Notifications weren't allowed.",
    );
  }
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  // Signed up with another server key (the keys were replaced): start over.
  if (sub && !sameKey(sub, publicKey)) {
    await sub.unsubscribe();
    sub = null;
  }
  return sub ?? reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) as BufferSource });
}

/** The subscription as the server stores it. */
export function subscriptionJson(sub: PushSubscription): { endpoint: string; keys: { p256dh: string; auth: string } } {
  const j = sub.toJSON();
  return { endpoint: j.endpoint ?? sub.endpoint, keys: { p256dh: j.keys?.p256dh ?? "", auth: j.keys?.auth ?? "" } };
}

/** "iPhone", "Mac · Chrome"…: how the device is listed. */
export function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  const os = /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "Computer";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  return `${os} · ${browser}`;
}

/** Closes this app's notifications still in Notification Center (it's open: the Inbox shows them). */
export async function closeShownNotifications(): Promise<void> {
  if (pushSupport() !== "ok") return;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    const shown = (await reg?.getNotifications()) ?? [];
    for (const n of shown) n.close();
  } catch {
    // not supported here
  }
}

/** The app icon's badge (installed apps; iOS 16.4+, Chrome/Edge desktop). */
export function setAppBadge(count: number): void {
  const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  try {
    if (count > 0) void nav.setAppBadge?.(count)?.catch(() => {});
    else void nav.clearAppBadge?.()?.catch(() => {});
  } catch {
    // not supported
  }
}
