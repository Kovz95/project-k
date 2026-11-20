// Static caching (server/static.ts): Vite's content-hashed /assets files are cached for a year
// (immutable); index.html, the SPA fallback and /data files revalidate on every load.
//   npx tsx --tsconfig tsconfig.json scripts/test-static-cache.ts
import express from "express";
import fs from "fs";
import os from "os";
import path from "path";
import type { AddressInfo } from "net";
import { serveStatic } from "../server/static";

let fails = 0;
const check = (name: string, ok: boolean, detail = "") => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? " — " + detail : ""}`); };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "static-cache-"));
fs.mkdirSync(path.join(dir, "assets")); fs.mkdirSync(path.join(dir, "data"));
fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html><div id=root></div>");
fs.writeFileSync(path.join(dir, "assets", "index-AbC123.js"), "console.log(1)");
fs.writeFileSync(path.join(dir, "assets", "index-AbC123.css"), "body{}");
fs.writeFileSync(path.join(dir, "data", "global-universe.json"), "[]");

const app = express();
serveStatic(app, dir);
const server = app.listen(0);
const port = (server.address() as AddressInfo).port;
const get = async (p: string) => { const r = await fetch(`http://127.0.0.1:${port}${p}`); await r.arrayBuffer(); return { status: r.status, cc: r.headers.get("cache-control") ?? "" }; };
try {
  const js = await get("/assets/index-AbC123.js"), css = await get("/assets/index-AbC123.css");
  check("hashed JS chunk: cached a year, immutable", js.status === 200 && js.cc === "public, max-age=31536000, immutable", js.cc);
  check("hashed CSS: cached a year, immutable", css.status === 200 && css.cc === "public, max-age=31536000, immutable", css.cc);
  const root = await get("/"), idx = await get("/index.html"), spa = await get("/pairs/anything");
  check("index.html (/) revalidates", root.status === 200 && root.cc === "no-cache", root.cc);
  check("index.html (direct) revalidates", idx.status === 200 && idx.cc === "no-cache", idx.cc);
  check("SPA fallback route revalidates", spa.status === 200 && spa.cc === "no-cache", spa.cc);
  const data = await get("/data/global-universe.json");
  check("/data JSON (not hashed) revalidates", data.status === 200 && data.cc === "no-cache", data.cc);
} finally {
  // Wait for the close: exiting while it is in flight trips a libuv assertion on Windows.
  server.closeAllConnections?.();
  await new Promise<void>((r) => server.close(() => r()));
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(fails ? `${fails} FAILED` : "all passed");
// exitCode, not process.exit(): exiting while fetch's keep-alive sockets close trips a libuv assertion on Windows.
process.exitCode = fails ? 1 : 0;
