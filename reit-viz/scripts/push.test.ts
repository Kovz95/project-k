// Tests for the phone app's push notifications (docs/phone-app-plan.md §5):
// endpoint and key checks, a real web-push request decrypted with the test
// device's key, the sender's answers, the device store, which alerts each
// device gets and what they say, and the watcher over a fake inbox stream
// (batching, resume, resync, stale alerts, ended subscriptions).
// Run: npx tsx --test scripts/push.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "push-test-"));
process.env.VIZ_PUSH_DIR = dir;
delete process.env.VAPID_PUBLIC_KEY;
delete process.env.VAPID_PRIVATE_KEY;

const { endpointProblem, keysProblem, pushRequest, sendPush, vapidKeys, resetVapidKeys, PUSH_TTL_S } = await import("../server/stockAlerts/push/send");
const { PushStore } = await import("../server/stockAlerts/push/store");
const { appUrl, buildPayload, deviceWants } = await import("../server/stockAlerts/push/payload");
const { PushWatcher } = await import("../server/stockAlerts/push/watcher");
const { pushText, batchPing, pingWorthy } = await import("../client/src/stock-alerts/lib/inbox-ping");
const { sectionHrefFromAppUrl } = await import("../client/src/lib/phoneApp");
const { viewForDevice, zoneForDevice } = await import("../shared/timeZonePref");
const { updatePushDevice, subscribePush } = await import("../server/stockAlerts/vizActions/push-actions");
const { pushStore } = await import("../server/stockAlerts/push/store");
import type { InboxChannelsData, InboxNotificationData } from "../server/stockAlerts/actions/inbox-actions";
import type { StreamNotificationsResponse } from "../server/stockAlerts/gen/inbox/v1/inbox";

const ece = createRequire(import.meta.url)("http_ece");

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

// ─── fixtures ────────────────────────────────────────────────────────────────

/** A browser's push keys: an ECDH P-256 pair and a 16-byte auth secret. */
function fakeBrowser() {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ecdh, auth, keys: { p256dh: ecdh.getPublicKey("base64url"), auth: auth.toString("base64url") } };
}

const APPLE = "https://web.push.apple.com/QGuQyavXutnMH-8tXPZSH4Y";

function alert(id: number, over: Partial<InboxNotificationData> = {}): InboxNotificationData {
  return {
    id,
    createdAt: new Date().toISOString(),
    source: "scheduler",
    alertId: `a${id}`,
    alertName: "RSI oversold",
    ticker: "AAPL",
    pair: "",
    stockName: "Apple Inc.",
    timeframe: "1d",
    exchange: "NASDAQ",
    economy: "United States",
    isin: "",
    conditions: [
      { text: "rsi(14) < 30", timeframe: "", met: true, valuesText: "**28.40** vs **30.00**", readings: [] },
      { text: "close > sma(200)", timeframe: "", met: true, valuesText: "", readings: [] },
      { text: "volume > 1e6", timeframe: "", met: false, valuesText: "", readings: [] },
    ],
    channelIds: ["us"],
    starred: false,
    system: null,
    ...over,
  };
}

function sys(id: number, level: "info" | "warning" | "error"): InboxNotificationData {
  return alert(id, {
    source: "system",
    ticker: "",
    stockName: "",
    alertName: "",
    conditions: [],
    channelIds: [],
    system: { kind: level === "info" ? "job_complete" : "job_error", level, title: "NYSE daily check failed", lines: ["Timed out after 30 min", "Retrying at 17:10"] },
  });
}

const CHANNELS: InboxChannelsData = {
  channels: [
    { id: "us", name: "US", description: "", category: "", color: "blue", position: 0, enabled: true, muted: false, createdAt: null, updatedAt: null, unreadCount: 4, ruleCount: 0, routeCount: 1 },
    { id: "eu", name: "Europe", description: "", category: "", color: "green", position: 1, enabled: true, muted: false, createdAt: null, updatedAt: null, unreadCount: 2, ruleCount: 0, routeCount: 1 },
    { id: "noise", name: "Noise", description: "", category: "", color: "gray", position: 2, enabled: true, muted: true, createdAt: null, updatedAt: null, unreadCount: 50, ruleCount: 0, routeCount: 1 },
  ],
  allUnreadCount: 56,
  starredCount: 0,
};

// ─── endpoints and keys ──────────────────────────────────────────────────────

test("endpointProblem: browsers' push services only; local http only when allowed", () => {
  for (const ok of [APPLE, "https://fcm.googleapis.com/fcm/send/abc", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=x"]) {
    assert.equal(endpointProblem(ok, {}), null, ok);
  }
  assert.match(endpointProblem("http://web.push.apple.com/x", {})!, /isn't https/);
  assert.match(endpointProblem("https://evil.example/x", {})!, /evil\.example isn't a known push service/);
  assert.match(endpointProblem("https://web.push.apple.com.evil.example/x", {})!, /known push service/);
  assert.match(endpointProblem("not a url", {})!, /isn't a URL/);
  assert.match(endpointProblem(undefined, {})!, /no endpoint/);
  assert.match(endpointProblem("http://127.0.0.1:9/x", {})!, /isn't https/);
  assert.equal(endpointProblem("http://127.0.0.1:9/x", { VIZ_PUSH_ALLOW_LOCAL: "1" }), null);
  assert.match(endpointProblem("http://localhost:9/x", { VIZ_PUSH_ALLOW_LOCAL: "1" })!, /isn't https/);
});

test("keysProblem: a real browser key passes, junk doesn't", () => {
  assert.equal(keysProblem({ endpoint: APPLE, keys: fakeBrowser().keys }), null);
  assert.match(keysProblem({ endpoint: APPLE, keys: { p256dh: "AAAA", auth: "BBBB" } })!, /keys don't work/);
  assert.match(keysProblem({ endpoint: APPLE, keys: undefined as any })!, /no keys/);
});

test("VAPID keys: generated once into the push folder, then reused; .env wins", () => {
  resetVapidKeys();
  const a = vapidKeys({});
  assert.ok(fs.existsSync(path.join(dir, "push-vapid.json")));
  resetVapidKeys();
  const b = vapidKeys({});
  assert.equal(a.publicKey, b.publicKey, "same pair after a restart");
  assert.equal(a.subject, "https://stockalertappkovich.com");
  resetVapidKeys();
  const env = vapidKeys({ VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv", VAPID_SUBJECT: "mailto:x@example.com" });
  assert.deepEqual(env, { publicKey: "pub", privateKey: "priv", subject: "mailto:x@example.com" });
  resetVapidKeys();
});

test("a push request decrypts with the device's key, with TTL, urgency and a VAPID header", () => {
  const browser = fakeBrowser();
  const keys = vapidKeys({});
  const payload = { title: "Apple Inc. — AAPL", body: "RSI oversold", url: "/?app=alerts#/stock-alerts/inbox", tag: "inbox-1", badge: 3, timestamp: 1 };
  const req = pushRequest({ endpoint: APPLE, keys: browser.keys }, payload, keys);
  assert.equal(req.method, "POST");
  assert.equal(req.endpoint, APPLE);
  assert.equal(req.headers.TTL, String(PUSH_TTL_S));
  assert.equal(req.headers.Urgency, "high");
  assert.equal(req.headers["Content-Encoding"], "aes128gcm");
  assert.match(req.headers.Authorization, new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${keys.publicKey}$`));
  // The JWT's audience is the push service's origin, its subject ours.
  const claims = JSON.parse(Buffer.from(req.headers.Authorization.split(/[ =,.]+/)[3], "base64url").toString());
  assert.equal(claims.aud, "https://web.push.apple.com");
  assert.equal(claims.sub, "https://stockalertappkovich.com");
  const plain = ece.decrypt(req.body, { version: "aes128gcm", privateKey: browser.ecdh, authSecret: browser.auth });
  assert.deepEqual(JSON.parse(plain.toString("utf8")), payload);
});

test("sendPush: 201 ok; 404/410 gone; Apple's reason kept; network errors kept", async () => {
  const browser = fakeBrowser();
  const target = { endpoint: APPLE, keys: browser.keys };
  const answer = (status: number, body = "") => async () => ({ status, text: async () => body });
  let seen: { url: string; headers: Record<string, string>; body?: Uint8Array } | null = null;
  const ok = await sendPush(target, { title: "x" }, {
    fetchFn: async (url, init) => {
      seen = { url, headers: init.headers, body: init.body };
      return { status: 201, text: async () => "" };
    },
  });
  assert.deepEqual(ok, { ok: true, status: 201 });
  assert.equal(seen!.url, APPLE);
  assert.ok(!("Content-Length" in seen!.headers), "fetch sets the length");
  assert.ok(seen!.body && seen!.body.length > 0);
  assert.deepEqual(await sendPush(target, {}, { fetchFn: answer(410) }), { ok: false, status: 410, gone: true, error: "410" });
  assert.equal((await sendPush(target, {}, { fetchFn: answer(404) }) as any).gone, true);
  const jwt = await sendPush(target, {}, { fetchFn: answer(403, '{"reason":"BadJwtToken"}') });
  assert.deepEqual(jwt, { ok: false, status: 403, gone: false, error: "403 BadJwtToken" });
  const down = await sendPush(target, {}, { fetchFn: async () => { throw new Error("ECONNRESET"); } });
  assert.deepEqual(down, { ok: false, status: 0, gone: false, error: "ECONNRESET" });
  const refused = await sendPush({ endpoint: "https://evil.example/x", keys: browser.keys }, {}, { fetchFn: answer(201) });
  assert.equal(refused.ok, false, "never posts to an unknown host");
});

// ─── store ───────────────────────────────────────────────────────────────────

test("PushStore: upsert keeps id and history, update, results, lastId, remove; survives a reload", () => {
  const file = path.join(dir, "store-test.json");
  const store = new PushStore(file);
  const b = fakeBrowser();
  const d = store.upsert({ endpoint: APPLE, keys: b.keys, name: "iPhone", channels: null, systemAlerts: true });
  store.recordResult(d.id, null, new Date("2026-12-08T15:00:00Z"));
  const again = store.upsert({ endpoint: APPLE, keys: fakeBrowser().keys, name: "iPhone", channels: ["us"], systemAlerts: false });
  assert.equal(again.id, d.id);
  assert.equal(again.createdAt, d.createdAt);
  assert.equal(again.lastSentAt, "2026-12-08T15:00:00.000Z");
  assert.deepEqual(again.channels, ["us"]);
  store.recordResult(d.id, "403 BadJwtToken");
  assert.equal(store.find(APPLE)!.lastError, "403 BadJwtToken");
  assert.equal(store.find(APPLE)!.lastSentAt, "2026-12-08T15:00:00.000Z", "an error keeps the last success");
  assert.equal(store.update(APPLE, { systemAlerts: true })!.systemAlerts, true);
  assert.equal(store.update("https://web.push.apple.com/other", { systemAlerts: true }), undefined);
  store.setLastId(42);
  store.setLastId(7); // never backwards
  const reloaded = new PushStore(file);
  assert.equal(reloaded.lastId(), 42);
  assert.equal(reloaded.devices().length, 1);
  assert.ok(reloaded.remove(d.id));
  assert.ok(!reloaded.remove(d.id));
  assert.equal(new PushStore(file).devices().length, 0);
  assert.equal(new PushStore(path.join(dir, "missing.json")).devices().length, 0, "no file = no devices");
});

// ─── rules and text ──────────────────────────────────────────────────────────

test("deviceWants: in-app rules, then the device's channels and job switch", () => {
  const all = { channels: null, systemAlerts: true };
  assert.ok(deviceWants(all, alert(1), CHANNELS));
  assert.ok(!deviceWants(all, alert(2, { channelIds: ["noise"] }), CHANNELS), "only in a muted channel");
  assert.ok(deviceWants(all, alert(3, { channelIds: ["noise", "eu"] }), CHANNELS), "also in an unmuted one");
  assert.ok(deviceWants(all, alert(4, { channelIds: [] }), CHANNELS), "no channels yet: still pings, as in-app");
  assert.ok(!deviceWants(all, sys(5, "info"), CHANNELS), "routine status never");
  assert.ok(deviceWants(all, sys(6, "error"), CHANNELS));
  assert.ok(!deviceWants({ channels: null, systemAlerts: false }, sys(7, "warning"), CHANNELS));
  const picked = { channels: ["eu"], systemAlerts: true };
  assert.ok(!deviceWants(picked, alert(8), CHANNELS));
  assert.ok(deviceWants(picked, alert(9, { channelIds: ["eu"] }), CHANNELS));
  assert.ok(deviceWants(picked, sys(10, "error"), CHANNELS), "jobs follow the switch, not the channels");
  assert.ok(pingWorthy(alert(11, { channelIds: ["noise"] }), undefined), "without the channel list nothing counts as muted");
});

test("pushText: one alert with its conditions; a batch; a failed job", () => {
  const one = pushText([alert(1)]);
  assert.equal(one.title, "\u{1F7E2} Apple Inc. — AAPL", "a daily alert: the green circle (docs/inbox-timeframe-colors-plan.md)");
  assert.equal(one.body, "RSI oversold\nrsi(14) < 30 → 28.40 vs 30.00\nclose > sma(200)\nDaily · NASDAQ");
  assert.equal(one.href, "/inbox?channel=us");
  const many = alert(9, { conditions: [1, 2, 3, 4].map((i) => ({ text: `c${i}`, timeframe: "", met: true, valuesText: "", readings: [] })) });
  assert.match(pushText([many]).body, /c1\nc2\n\+2 more conditions/);
  const batch = pushText([alert(1), alert(2, { ticker: "MSFT", stockName: "Microsoft" }), alert(3, { ticker: "NVDA", stockName: "" }), alert(4)]);
  assert.equal(batch.title, "\u{1F7E2} 4 new alerts");
  assert.equal(batch.body, "Apple Inc. — AAPL, Microsoft — MSFT, NVDA, +1 more");
  assert.equal(batch.href, "/inbox?channel=us", "all in one channel: open it");
  assert.equal(batchPing([alert(1), alert(2, { channelIds: ["eu"] })]).href, "/inbox");
  const job = pushText([sys(5, "error")]);
  assert.equal(job.title, "NYSE daily check failed");
  assert.equal(job.body, "Timed out after 30 min\nRetrying at 17:10");
});

// ─── the time in a job's notification (docs/time-zone-plan.md §13) ────────────

/** A skipped job as the worker stores it (stockalert/inbox/system.go JobSkipped). */
const skippedJob = (id: number) => {
  const n = sys(id, "warning");
  return { ...n, system: { ...n.system!, title: "NYSE daily check skipped", lines: ["FMP hasn't published the 2026-12-10 daily bar yet", "Started 2026-12-10 04:40:03 PM ET"] } };
};
const plain = (s: string) => s.replace(/\s+/g, " ");

test("pushText: a job's start in the phone's zone and the picked clock; New York time while the zone isn't known", () => {
  const body = (zone?: string, clock: "12h" | "24h" = "12h") => plain(pushText([skippedJob(1)], zone ? { zone, clock } : undefined).body);
  assert.equal(body("Europe/London"), "FMP hasn't published the 2026-12-10 daily bar yet Started Dec 10, 2026, 9:40:03 PM GMT");
  assert.match(body("Asia/Tokyo"), /Started Dec 11, 2026, 6:40:03 AM JST$/);
  assert.match(body("Europe/London", "24h"), /Started Dec 10, 2026, 21:40:03 GMT$/);
  assert.match(body(), /Started 2026-12-10 04:40:03 PM ET$/);
  assert.equal(plain(buildPayload([skippedJob(2)], CHANNELS, Date.now(), { zone: "Europe/London", clock: "12h" }).body), body("Europe/London"));
});

test("viewForDevice: the picked zone and clock; 12-hour unless 24-hour is picked", () => {
  assert.deepEqual(viewForDevice("Asia/Tokyo", "24h", "Europe/London"), { zone: "Asia/Tokyo", clock: "24h" });
  assert.deepEqual(viewForDevice("auto", null, "Europe/London"), { zone: "Europe/London", clock: "12h" });
  for (const bad of [undefined, "", "25h", 24, "auto"]) assert.equal(viewForDevice("auto", bad, "Europe/London")?.clock, "12h", String(bad));
  // No zone known: 12-hour leaves the stored New York line as it is; 24-hour rewrites it in New York time.
  assert.equal(viewForDevice("auto", "12h", null), undefined);
  assert.deepEqual(viewForDevice("auto", "24h", null), { zone: "America/New_York", clock: "24h" });
});

test("zoneForDevice: the zone picked in the app, else the device's own", () => {
  assert.equal(zoneForDevice("Asia/Tokyo", "Europe/London"), "Asia/Tokyo");
  for (const none of ["auto", null, undefined, "", "Mars/Base", 5]) assert.equal(zoneForDevice(none, "Europe/London"), "Europe/London", String(none));
  assert.equal(zoneForDevice("auto", null), undefined);
  assert.equal(zoneForDevice("auto", "Mars/Base"), undefined);
});

test("a device's zone: stored when it signs up or opens the app, kept otherwise, junk ignored", async () => {
  const endpoint = "https://fcm.googleapis.com/fcm/send/zone";
  const subscription = { endpoint, keys: fakeBrowser().keys };
  const zone = () => pushStore().find(endpoint)!.timeZone;
  await subscribePush({ subscription, name: "Pixel" });
  assert.equal(zone(), null, "an app from before this was built says nothing");
  await updatePushDevice(endpoint, { timeZone: "Europe/London" });
  assert.equal(zone(), "Europe/London");
  await updatePushDevice(endpoint, { systemAlerts: false });
  await updatePushDevice(endpoint, { timeZone: "Mars/Base" });
  await subscribePush({ subscription });
  assert.equal(zone(), "Europe/London");
  await subscribePush({ subscription, timeZone: "America/New_York" });
  assert.equal(zone(), "America/New_York");
  assert.equal(pushStore().find(endpoint)!.systemAlerts, false, "the other settings stay");
  pushStore().remove(endpoint);
  // A devices file from before this was built still loads.
  const old = path.join(dir, "old.json");
  fs.writeFileSync(old, JSON.stringify({ version: 1, lastId: 7, devices: [{ id: "x", endpoint: APPLE, keys: fakeBrowser().keys, name: "iPhone", channels: null, systemAlerts: true, createdAt: "2026-12-08T00:00:00Z", lastSentAt: null, lastError: null }] }));
  assert.equal(new PushStore(old).devices()[0].timeZone, null);
  assert.equal(new PushStore(old).lastId(), 7);
});

test("payload: app address, tag, badge (unmuted unread), timestamp", () => {
  const n = alert(12, { createdAt: "2026-12-08T21:40:00.000Z" });
  const p = buildPayload([n], CHANNELS);
  assert.equal(p.url, "/?channel=us&app=alerts#/stock-alerts/inbox");
  assert.equal(p.tag, "inbox-12");
  assert.equal(p.badge, 6, "4 + 2; the muted channel's 50 don't count");
  assert.equal(p.timestamp, Date.parse("2026-12-08T21:40:00.000Z"));
  assert.ok(!("badge" in buildPayload([n], undefined)), "no channel list, no badge");
  assert.equal(buildPayload([n, alert(13)], CHANNELS).tag, "inbox-12+2");
  assert.equal(appUrl("/inbox"), "/?app=alerts#/stock-alerts/inbox");
  // The app reads its own addresses back (shell/PhoneApp.tsx, /sw.js clicks).
  assert.equal(sectionHrefFromAppUrl(p.url, "https://x.test"), "/inbox?channel=us");
  assert.equal(sectionHrefFromAppUrl("/?app=alerts#/charts", "https://x.test"), "/inbox");
  assert.equal(sectionHrefFromAppUrl("https://x.test/?app=alerts#/stock-alerts", "https://x.test"), "/inbox");
});

// ─── the watcher ─────────────────────────────────────────────────────────────

/** A controllable stand-in for InboxService.StreamNotifications. */
class FakeStream {
  calls: number[] = [];
  private queue: StreamNotificationsResponse[] = [];
  private waiting: (() => void) | null = null;
  private ended = false;
  push(ev: StreamNotificationsResponse) {
    this.queue.push(ev);
    this.waiting?.();
  }
  end() {
    this.ended = true;
    this.waiting?.();
  }
  fn = (req: { afterId: number }, opts: { signal: AbortSignal }) => {
    this.calls.push(Number(req.afterId));
    this.ended = false;
    const self = this;
    return (async function* () {
      while (!opts.signal.aborted) {
        if (self.queue.length) {
          yield self.queue.shift()!;
          continue;
        }
        if (self.ended) return;
        await new Promise<void>((r) => {
          self.waiting = r;
          opts.signal.addEventListener("abort", () => r(), { once: true });
        });
        self.waiting = null;
      }
    })();
  };
}

/** The gRPC shape of an alert (what toInboxNotificationData reads). */
function wire(n: InboxNotificationData): StreamNotificationsResponse {
  return {
    notification: {
      id: n.id,
      createdAt: n.createdAt ? new Date(n.createdAt) : undefined,
      source: n.source,
      alertId: n.alertId,
      alertName: n.alertName,
      ticker: n.ticker,
      pair: n.pair,
      stockName: n.stockName,
      timeframe: n.timeframe,
      exchange: n.exchange,
      economy: n.economy,
      isin: n.isin,
      conditions: n.conditions.map((c) => ({ text: c.text, timeframe: c.timeframe, met: c.met, valuesText: c.valuesText, readings: [] })),
      channelIds: n.channelIds,
      starred: false,
      system: n.system ?? undefined,
    },
  } as unknown as StreamNotificationsResponse;
}
const beat = (latestId: number, resync = false) => ({ heartbeat: { latestId, resync } }) as unknown as StreamNotificationsResponse;

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, what: string, ms = 2000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await tick(5);
  }
}

function setup(file: string, sendImpl?: (endpoint: string) => { ok: true; status: number } | { ok: false; status: number; gone: boolean; error: string }, timeZonePref?: () => unknown, clockPref?: () => unknown) {
  const store = new PushStore(path.join(dir, file));
  const stream = new FakeStream();
  const sent: { endpoint: string; payload: any }[] = [];
  const logs: string[] = [];
  const watcher = new PushWatcher({
    store,
    stream: stream.fn as any,
    listChannels: async () => CHANNELS,
    send: async (target, payload) => {
      sent.push({ endpoint: target.endpoint, payload });
      return sendImpl ? sendImpl(target.endpoint) : { ok: true as const, status: 201 };
    },
    timeZonePref,
    clockPref,
    log: (m) => logs.push(m),
    batchMs: 20,
    retryMinMs: 5,
    retryMaxMs: 10,
  });
  return { store, stream, sent, logs, watcher };
}

test("watcher: idle without devices; batches a run per device; keeps its position", async () => {
  const { store, stream, sent, watcher } = setup("w1.json");
  watcher.ensure();
  assert.equal(watcher.isRunning, false, "no devices, no stream");
  const phone = store.upsert({ endpoint: APPLE, keys: fakeBrowser().keys, name: "iPhone", channels: null, systemAlerts: true });
  store.upsert({ endpoint: "https://fcm.googleapis.com/fcm/send/eu-only", keys: fakeBrowser().keys, name: "Pixel", channels: ["eu"], systemAlerts: false });
  watcher.ensure();
  assert.equal(watcher.isRunning, true);
  await until(() => stream.calls.length === 1, "the stream");
  assert.deepEqual(stream.calls, [0], "first start: live only");
  stream.push(beat(100));
  await until(() => store.lastId() === 100, "the position from the heartbeat");

  // A scheduler run: three alerts stored together.
  stream.push(wire(alert(101)));
  stream.push(wire(alert(102, { ticker: "MSFT", stockName: "Microsoft" })));
  stream.push(wire(alert(103, { channelIds: ["eu"], ticker: "SAP", stockName: "SAP SE" })));
  await until(() => sent.length === 2, "one send per device");
  const toPhone = sent.find((s) => s.endpoint === APPLE)!.payload;
  assert.equal(toPhone.title, "\u{1F7E2} 3 new alerts");
  assert.equal(toPhone.badge, 6);
  const toPixel = sent.find((s) => s.endpoint !== APPLE)!.payload;
  assert.equal(toPixel.title, "\u{1F7E2} SAP SE — SAP", "only its channel");
  await until(() => store.lastId() === 103, "position after the batch");
  assert.ok(store.find(APPLE)!.lastSentAt, "success recorded");

  // A dropped stream resumes from the position.
  stream.end();
  await until(() => stream.calls.length === 2, "reconnect");
  assert.equal(stream.calls[1], 103);
  stream.push(wire(alert(103))); // replayed: already sent
  stream.push(beat(103));
  await tick(60);
  assert.equal(sent.length, 2, "no repeat");

  store.remove(phone.id);
  store.remove("https://fcm.googleapis.com/fcm/send/eu-only");
  watcher.ensure();
  await watcher.done;
  assert.equal(watcher.isRunning, false, "last device gone: stream closed");
});

test("watcher: stale alerts and resyncs don't flood; an ended subscription is removed", async () => {
  const { store, stream, sent, logs, watcher } = setup("w2.json", (ep) =>
    ep === APPLE ? { ok: false, status: 410, gone: true, error: "410 Unregistered" } : { ok: true, status: 201 },
  );
  store.upsert({ endpoint: APPLE, keys: fakeBrowser().keys, name: "Old iPhone", channels: null, systemAlerts: true });
  store.upsert({ endpoint: "https://fcm.googleapis.com/fcm/send/b", keys: fakeBrowser().keys, name: "Pixel", channels: null, systemAlerts: true });
  store.setLastId(10);
  watcher.ensure();
  await until(() => stream.calls.length === 1, "the stream");
  assert.deepEqual(stream.calls, [10], "resumes after a restart");

  // The backfill after an outage: an hour old, not pushed.
  stream.push(wire(alert(11, { createdAt: new Date(Date.now() - 60 * 60 * 1000).toISOString() })));
  stream.push(beat(11));
  await until(() => store.lastId() === 11, "position past the stale alert");
  assert.equal(sent.length, 0);
  assert.ok(logs.some((l) => /older than 15 min/.test(l)));

  // Too far behind: skip ahead without sending.
  stream.push(beat(500, true));
  await until(() => store.lastId() === 500, "resync position");
  assert.equal(sent.length, 0);

  // A fresh alert: the ended subscription is removed, the other gets it.
  stream.push(wire(alert(501)));
  await until(() => sent.length === 2, "sends");
  await until(() => store.devices().length === 1, "removal");
  assert.equal(store.devices()[0].name, "Pixel");
  assert.ok(logs.some((l) => /Old iPhone: subscription ended \(410 Unregistered\); removed/.test(l)));
  watcher.stop();
  await watcher.done;
});

test("watcher: a job's time follows the picked zone, else each device's own", async () => {
  let pref: unknown = "auto";
  const { store, stream, sent, watcher } = setup("w3.json", undefined, () => {
    if (pref === "broken") throw new Error("no database");
    return pref;
  });
  const b = "https://fcm.googleapis.com/fcm/send/tokyo", c = "https://fcm.googleapis.com/fcm/send/unknown";
  store.upsert({ endpoint: APPLE, keys: fakeBrowser().keys, name: "iPhone", channels: null, systemAlerts: true, timeZone: "Europe/London" });
  store.upsert({ endpoint: b, keys: fakeBrowser().keys, name: "Pixel", channels: null, systemAlerts: true, timeZone: "Asia/Tokyo" });
  store.upsert({ endpoint: c, keys: fakeBrowser().keys, name: "Old", channels: null, systemAlerts: true });
  store.setLastId(1);
  watcher.ensure();
  await until(() => stream.calls.length === 1, "the stream");
  const run = async (id: number) => {
    sent.length = 0;
    stream.push(wire(skippedJob(id)));
    await until(() => sent.length === 3 && store.lastId() === id, `job ${id}`);
    return [APPLE, b, c].map((e) => plain(sent.find((s) => s.endpoint === e)!.payload.body).split("Started ")[1]);
  };
  const own = ["Dec 10, 2026, 9:40:03 PM GMT", "Dec 11, 2026, 6:40:03 AM JST", "2026-12-10 04:40:03 PM ET"];
  assert.deepEqual(await run(2), own);
  pref = "Europe/Paris"; // picked since: read again before each send
  assert.deepEqual(await run(3), Array(3).fill("Dec 10, 2026, 10:40:03 PM CET"));
  pref = "broken";
  assert.deepEqual(await run(4), own, "still sent");
  watcher.stop();
  await watcher.done;
});

test("watcher: a job's time follows the picked clock, read before each send", async () => {
  let clock: unknown = null;
  const { store, stream, sent, watcher } = setup("w4.json", undefined, () => "auto", () => {
    if (clock === "broken") throw new Error("no database");
    return clock;
  });
  const c = "https://fcm.googleapis.com/fcm/send/unknown";
  store.upsert({ endpoint: APPLE, keys: fakeBrowser().keys, name: "iPhone", channels: null, systemAlerts: true, timeZone: "Europe/London" });
  store.upsert({ endpoint: c, keys: fakeBrowser().keys, name: "Old", channels: null, systemAlerts: true });
  store.setLastId(1);
  watcher.ensure();
  await until(() => stream.calls.length === 1, "the stream");
  const run = async (id: number) => {
    sent.length = 0;
    stream.push(wire(skippedJob(id)));
    await until(() => sent.length === 2 && store.lastId() === id, `job ${id}`);
    return [APPLE, c].map((e) => plain(sent.find((s) => s.endpoint === e)!.payload.body).split("Started ")[1]);
  };
  const twelve = ["Dec 10, 2026, 9:40:03 PM GMT", "2026-12-10 04:40:03 PM ET"];
  assert.deepEqual(await run(2), twelve); // nothing picked: 12-hour
  clock = "24h";
  assert.deepEqual(await run(3), ["Dec 10, 2026, 21:40:03 GMT", "Dec 10, 2026, 16:40:03 EST"]);
  clock = "broken";
  assert.deepEqual(await run(4), twelve, "still sent, in 12-hour");
  watcher.stop();
  await watcher.done;
});
