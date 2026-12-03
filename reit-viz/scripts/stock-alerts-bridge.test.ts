// Tests for the Stock Alerts bridge (server/stockAlerts/routes.ts) with fake
// action modules: wire codec, errors, unknown actions, and the heartbeat that
// keeps a long call alive through nginx. Run: npx tsx scripts/stock-alerts-bridge.test.ts
import express from "express";
import compression from "compression";
import http from "node:http";
import zlib from "node:zlib";
import { registerStockAlertsRoutes } from "../server/stockAlerts/routes";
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
  server.close();
  process.exit(fail ? 1 : 0);
})();
