// The Stock Alerts app's service worker (reit-viz/docs/phone-app-plan.md §5).
// Push notifications only: no fetch handler and no cache, so every page loads
// exactly as it would without it, and a deploy shows up on the next load.
//
// A push carries JSON from server/stockAlerts/push/payload.ts:
//   { title, body, url, tag, badge, timestamp }
// iOS requires every push to show a notification, so this always shows one.
const DEFAULT_URL = "/?app=alerts#/stock-alerts/inbox";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let msg = {};
  try {
    msg = event.data ? event.data.json() : {};
  } catch {
    msg = { body: event.data ? event.data.text() : "" };
  }
  const work = [
    self.registration.showNotification(msg.title || "Stock Alerts", {
      body: msg.body || "",
      tag: msg.tag || undefined,
      icon: "/icons/icon-192.png",
      timestamp: typeof msg.timestamp === "number" ? msg.timestamp : undefined,
      data: { url: msg.url || DEFAULT_URL },
    }),
  ];
  // The unread count on the app icon (home-screen apps, iOS 16.4+).
  const nav = self.navigator;
  if (typeof msg.badge === "number" && nav && typeof nav.setAppBadge === "function") {
    work.push((msg.badge > 0 ? nav.setAppBadge(msg.badge) : nav.clearAppBadge()).catch(() => {}));
  }
  event.waitUntil(Promise.all(work));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || DEFAULT_URL, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // The app's own window if it's open (shell/PhoneApp.tsx navigates on
      // this message), else open the app at the alert.
      const app = windows.find((w) => new URL(w.url).searchParams.get("app") === "alerts");
      if (app) {
        app.postMessage({ type: "stock-alerts:open", url });
        try {
          await app.focus();
        } catch {
          // focus can be refused; the app still navigates
        }
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
