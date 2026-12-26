// Tests for the Stock Alerts bridge (server/stockAlerts/routes.ts) with fake
// action modules: wire codec, errors, unknown actions, and the heartbeat that
// keeps a long call alive through nginx; and the inbox stream (SSE).
// Run: npx tsx scripts/stock-alerts-bridge.test.ts
import express from "express";
import compression from "compression";
import http from "node:http";
import zlib from "node:zlib";
import { registerStockAlertsRoutes } from "../server/stockAlerts/routes";
import { registerInboxStream, type InboxStreamFn } from "../server/stockAlerts/inboxStream";
import { toWire, fromWire } from "@shared/stockAlertsWire";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const modules = {
  t: {
    fast: async (x: number) => ({ x, at: new Date("2026-01-01T00:00:00Z") }),
    slow: async (ms: number) => { await sleep(ms); return { done: true, n: NaN }; },
    slowFail: async (ms: number) => { await sleep(ms); throw new Error("boom late"); },
    fastFail: async () => { throw new Error("boom early"); },
  },
};
const app = express();
app.use(compression());
app.use(express.json());
registerStockAlertsRoutes(app, { modules, heartbeatAfterMs: 300, heartbeatEveryMs: 200 });
const server = app.listen(0);
const port = (server.address() as any).port;

function post(path: string, args: unknown[]) {
  return new Promise<{ status: number; chunks: number; body: string; firstByteMs: number }>((resolve, reject) => {
    const t0 = Date.now(); let first = -1; let chunks = 0; let body = "";
    const req = http.request({ port, path, method: "POST", headers: { "content-type": "application/json", "accept-encoding": "gzip" } }, (res) => {
      const z = res.headers["content-encoding"] === "gzip" ? res.pipe(zlib.createGunzip({ flush: zlib.constants.Z_SYNC_FLUSH })) : res;
      z.on("data", (d: Buffer) => { if (first < 0) first = Date.now() - t0; chunks++; body += d.toString(); });
      z.on("end", () => resolve({ status: res.statusCode!, chunks, body, firstByteMs: first }));
    });
    req.on("error", reject);
    req.end(JSON.stringify({ args: toWire(args) }));
  });
}
let fail = 0;
const check = (name: string, ok: boolean, info: unknown) => { console.log(ok ? "PASS" : "FAIL", name, ok ? "" : JSON.stringify(info)); if (!ok) fail++; };
(async () => {
  let r = await post("/api/sa/t/fast", [7]);
  let b: any = fromWire(JSON.parse(r.body));
  check("fast: 200 + Date decoded", r.status === 200 && b.result.x === 7 && b.result.at instanceof Date, r);
  r = await post("/api/sa/t/fastFail", []);
  check("fastFail: 500 {error}", r.status === 500 && JSON.parse(r.body).error === "boom early", r);
  r = await post("/api/sa/t/slow", [1100]);
  b = fromWire(JSON.parse(r.body));
  check("slow: 200, heartbeats arrive before result (through gzip)", r.status === 200 && r.firstByteMs < 700 && r.chunks >= 3 && /^ +\{/.test(r.body) && b.result.done === true && Number.isNaN(b.result.n), { ...r, body: r.body.slice(0, 40) });
  r = await post("/api/sa/t/slowFail", [700]);
  check("slowFail: 200 with {error} after heartbeat", r.status === 200 && JSON.parse(r.body).error === "boom late" && r.body.startsWith(" "), r);
  r = await post("/api/sa/t/nope", []);
  check("unknown fn: 404", r.status === 404, r);
  r = await post("/api/sa/t/hasOwnProperty", []);
  check("prototype key: 404", r.status === 404, r);
  // ── the inbox stream (Server-Sent Events) ──
  const seen: { afterId: number; aborted: boolean }[] = [];
  const fakeStream: InboxStreamFn = (req, { signal }) =>
    (async function* () {
      const call = { afterId: req.afterId, aborted: false };
      seen.push(call);
      signal.addEventListener("abort", () => (call.aborted = true));
      yield { heartbeat: { latestId: 41, resync: false } };
      await sleep(250);
      yield {
        notification: {
          id: 42, createdAt: new Date("2026-12-03T21:10:00Z"), source: "alert", alertId: "a1", alertName: "PK cross",
          ticker: "PK", pair: "", stockName: "Park Hotels", timeframe: "1h", exchange: "NYSE", economy: "Finance",
          isin: "", conditions: [], channelIds: ["c1"], starred: false, system: undefined,
        } as any,
      };
      // then stay open, like the real stream, until the client goes away
      while (!signal.aborted) await sleep(50);
    })();
  const app2 = express();
  app2.use(compression());
  registerInboxStream(app2, { stream: fakeStream, pingMs: 150 });
  const server2 = app2.listen(0);
  const port2 = (server2.address() as any).port;
  const sse = await new Promise<{ status: number; type: string; enc: string; events: { at: number; text: string }[] }>((resolve, reject) => {
    const t0 = Date.now();
    const events: { at: number; text: string }[] = [];
    const req = http.get(
      { port: port2, path: "/api/sa/inbox/stream?after=5", headers: { "accept-encoding": "gzip", "last-event-id": "40" } },
      (res) => {
        res.setEncoding("utf8");
        res.on("data", (d: string) => events.push({ at: Date.now() - t0, text: d }));
        setTimeout(() => {
          req.destroy(); // the browser tab goes away
          resolve({ status: res.statusCode!, type: String(res.headers["content-type"]), enc: String(res.headers["content-encoding"] ?? ""), events });
        }, 700);
      },
    );
    req.on("error", (e: any) => (e.code === "ECONNRESET" ? undefined : reject(e)));
  });
  await sleep(150);
  const all = sse.events.map((e) => e.text).join("");
  const notifAt = sse.events.find((e) => e.text.includes("event: notification"))?.at ?? -1;
  check(
    "stream: event-stream, not compressed by compression()",
    sse.status === 200 && sse.type.startsWith("text/event-stream") && sse.enc === "",
    { status: sse.status, type: sse.type, enc: sse.enc },
  );
  check("stream: retry + heartbeat sent at once, with ids", /^retry: 3000\n\n/.test(all) && all.includes("id: 41\nevent: heartbeat\ndata: {\"latestId\":41,\"resync\":false}"), all.slice(0, 120));
  check(
    "stream: the notification arrives when it happens (not buffered to the end)",
    notifAt > 150 && notifAt < 600 && /id: 42\nevent: notification\ndata: \{"id":42,"createdAt":"2026-12-03T21:10:00.000Z"/.test(all),
    { notifAt, all: all.slice(0, 300) },
  );
  check("stream: ': ping' comments while idle", (all.match(/: ping\n\n/g) ?? []).length >= 2, all.length);
  check("stream: resumes from max(Last-Event-ID, ?after)", seen[0]?.afterId === 40, seen);
  check("stream: client disconnect cancels the gRPC call", seen[0]?.aborted === true, seen);
  server2.close();
  server.close();
  process.exit(fail ? 1 : 0);
})();
