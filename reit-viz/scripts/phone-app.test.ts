// Tests for the phone app's install files (docs/phone-app-plan.md §4–§5): the
// manifest and its icons, and the service worker (/sw.js) run in a stand-in
// worker scope: a push shows its notification and sets the badge, a tap
// focuses the app's window or opens it.
// Run: npx tsx --test scripts/phone-app.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { PHONE_APP_START } from "../shared/phoneApp";
import { PHONE_APP_FILES } from "../server/auth";

const pub = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "client", "public");

function pngSize(file: string): [number, number] {
  const b = fs.readFileSync(file);
  assert.equal(b.subarray(1, 4).toString("ascii"), "PNG", `${file} is a PNG`);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

test("manifest: standalone, opens the Inbox, icons exist at their sizes", () => {
  const m = JSON.parse(fs.readFileSync(path.join(pub, "manifest.webmanifest"), "utf8"));
  assert.equal(m.display, "standalone");
  assert.equal(m.start_url, PHONE_APP_START);
  assert.equal(m.scope, "/");
  assert.equal(m.name, "Stock Alerts");
  assert.ok(m.icons.some((i: any) => i.purpose === "maskable"));
  for (const icon of m.icons) {
    const [w, h] = pngSize(path.join(pub, icon.src));
    assert.equal(`${w}x${h}`, icon.sizes, icon.src);
  }
  assert.deepEqual(pngSize(path.join(pub, "apple-touch-icon.png")), [180, 180]);
});

test("every install file the login leaves open is in client/public", () => {
  for (const f of PHONE_APP_FILES) assert.ok(fs.existsSync(path.join(pub, f)), f);
});

/** /sw.js in a stand-in service worker scope. */
function loadWorker(windows: { url: string }[] = []) {
  const listeners: Record<string, (e: any) => void> = {};
  const shown: { title: string; options: any }[] = [];
  const badges: (number | "clear")[] = [];
  const opened: string[] = [];
  const posted: { url: string; msg: any }[] = [];
  const focused: string[] = [];
  const clients = windows.map((w) => ({
    url: w.url,
    postMessage: (msg: any) => posted.push({ url: w.url, msg }),
    focus: async () => {
      focused.push(w.url);
    },
  }));
  const self: any = {
    location: { origin: "https://stockalertappkovich.com" },
    addEventListener: (type: string, fn: (e: any) => void) => (listeners[type] = fn),
    skipWaiting: () => {},
    registration: { showNotification: async (title: string, options: any) => shown.push({ title, options }) },
    navigator: { setAppBadge: async (n: number) => badges.push(n), clearAppBadge: async () => badges.push("clear") },
    clients: {
      claim: async () => {},
      matchAll: async () => clients,
      openWindow: async (url: string) => opened.push(url),
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(pub, "sw.js"), "utf8"), { self, URL, console });
  /** Fires an event and waits for its waitUntil. */
  async function fire(type: string, e: any) {
    let work: Promise<unknown> = Promise.resolve();
    listeners[type]({ ...e, waitUntil: (p: Promise<unknown>) => (work = p) });
    await work;
  }
  return { fire, shown, badges, opened, posted, focused };
}

const pushEvent = (payload: unknown) => ({ data: { json: () => payload, text: () => JSON.stringify(payload) } });

test("sw.js push: shows the notification with its address and sets the badge", async () => {
  const w = loadWorker();
  await w.fire("push", pushEvent({ title: "Apple Inc. — AAPL", body: "RSI oversold", url: "/?channel=us&app=alerts#/stock-alerts/inbox", tag: "inbox-7", badge: 3, timestamp: 5 }));
  assert.equal(w.shown.length, 1);
  assert.equal(w.shown[0].title, "Apple Inc. — AAPL");
  assert.equal(w.shown[0].options.body, "RSI oversold");
  assert.equal(w.shown[0].options.tag, "inbox-7");
  assert.equal(w.shown[0].options.data.url, "/?channel=us&app=alerts#/stock-alerts/inbox");
  assert.deepEqual(w.badges, [3]);
  await w.fire("push", pushEvent({ title: "x", badge: 0 }));
  assert.deepEqual(w.badges, [3, "clear"]);
  // Junk still shows something: iOS ends a subscription whose pushes show nothing.
  await w.fire("push", { data: { json: () => { throw new Error("bad"); }, text: () => "plain text" } });
  assert.equal(w.shown[2].title, "Stock Alerts");
  assert.equal(w.shown[2].options.body, "plain text");
  assert.equal(w.shown[2].options.data.url, PHONE_APP_START);
  await w.fire("push", { data: null });
  assert.equal(w.shown.length, 4);
});

test("sw.js click: the app's open window navigates and comes forward; else the app opens there", async () => {
  const url = "/?channel=us&app=alerts#/stock-alerts/inbox";
  const note = () => ({ notification: { data: { url }, close: () => {} } });
  const open = loadWorker([{ url: "https://stockalertappkovich.com/#/charts" }, { url: "https://stockalertappkovich.com/?app=alerts#/stock-alerts/alerts" }]);
  await open.fire("notificationclick", note());
  assert.deepEqual(open.posted.map((p) => p.url), ["https://stockalertappkovich.com/?app=alerts#/stock-alerts/alerts"], "the app's window, not viz's");
  // (a plain copy: the message was made in the worker's realm)
  assert.deepEqual({ ...open.posted[0].msg }, { type: "stock-alerts:open", url: `https://stockalertappkovich.com${url}` });
  assert.equal(open.focused.length, 1);
  assert.equal(open.opened.length, 0);
  const closed = loadWorker([{ url: "https://stockalertappkovich.com/#/charts" }]);
  await closed.fire("notificationclick", note());
  assert.deepEqual(closed.opened, [`https://stockalertappkovich.com${url}`]);
});
