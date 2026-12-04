// Tests for the alert app's old addresses once stockalertappkovich.com serves
// viz (docs/p8-one-stack-plan.md Step 4): the path → section mapping
// (shared/stockAlertsOldSite.ts), that it covers every page the section has,
// and the server's 302 behind the site login (server/oldSiteRedirects.ts).
// Run: npx tsx scripts/old-site-redirects.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import express from "express";
import { oldSiteTarget, OLD_SITE_PATHS, ALERT_SITE_HOSTS } from "../shared/stockAlertsOldSite";
import { installOldSiteRedirects } from "../server/oldSiteRedirects";
import { installAuth, hashPassword, SESSION_COOKIE } from "../server/auth";

test("old paths map into the section, query in front of the #", () => {
  assert.equal(oldSiteTarget("/inbox", "?channel=x"), "/?channel=x#/stock-alerts/inbox");
  assert.equal(oldSiteTarget("/inbox", ""), "/#/stock-alerts/inbox");
  assert.equal(oldSiteTarget("/inbox/", "?"), "/#/stock-alerts/inbox", "trailing slash, empty query");
  assert.equal(oldSiteTarget("/alerts/123/edit", ""), "/#/stock-alerts/alerts/123/edit");
  assert.equal(oldSiteTarget("/discord/weekly", "?x=1&y=2"), "/?x=1&y=2#/stock-alerts/discord/weekly");
  assert.equal(oldSiteTarget("/alerts/history", "?ticker=AAPL"), "/?ticker=AAPL#/stock-alerts/alerts/history");
  assert.equal(oldSiteTarget("/", ""), null, "a bare / is the client's job (viz's own #/… links)");
  for (const p of ["/api/sa/x/y", "/login", "/healthz", "/data/macro/x.json", "/assets/index.js", "/alerts/1/edit/x", "/alertsx", "/breadth"]) {
    assert.equal(oldSiteTarget(p, ""), null, p);
  }
  assert.ok(ALERT_SITE_HOSTS.includes("stockalertappkovich.com"));
});

test("every Next page of the alert app has a redirect", () => {
  const app = path.resolve(import.meta.dirname, "../../stockalert/apps/ui/web/app");
  if (!fs.existsSync(app)) return; // the Next UI is deleted in Step 5
  const pages: string[] = [];
  const walk = (dir: string, rel: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(dir, e.name), `${rel}/${e.name}`);
      else if (e.name === "page.tsx" && rel) pages.push(rel);
    }
  };
  walk(app, "");
  assert.ok(pages.length > 20, `${pages.length} pages`);
  for (const p of pages) {
    const sample = p.replace(/\[[^\]]+\]/g, "42");
    assert.ok(oldSiteTarget(sample, ""), `${p} (as ${sample}) has no redirect`);
  }
  assert.equal(OLD_SITE_PATHS.length + 1, pages.length, "the list holds exactly the Next pages (+ /alerts/[id]/edit as a pattern)");
});

test("every route of viz's section is a redirect target that it serves", () => {
  // Each target's #-path must be a route StockAlertsSection knows (a sidebar
  // page, an OTHER_ROUTES entry or a Discord timeframe redirect).
  const src = fs.readFileSync(path.resolve(import.meta.dirname, "../client/src/stock-alerts/shell/StockAlertsSection.tsx"), "utf8");
  const pages = fs.readFileSync(path.resolve(import.meta.dirname, "../client/src/stock-alerts/shell/pages.ts"), "utf8");
  const known = new Set([...pages.matchAll(/path: "([^"]+)"/g)].map((m) => m[1]));
  for (const m of src.matchAll(/path: "([^"]+)"/g)) known.add(m[1]);
  for (const tf of ["hourly", "daily", "weekly", "monthly"]) known.add(`/discord/${tf}`);
  for (const p of OLD_SITE_PATHS) assert.ok(known.has(p), `${p} isn't a route of the section`);
});

// ─── Over HTTP, behind the login ─────────────────────────────────────────────

type Res = { status: number; headers: http.IncomingHttpHeaders; body: string };
function request(port: number, method: string, p: string, headers: Record<string, string> = {}, body?: string): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: p, headers }, (res) => {
      let b = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (b += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: b }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

test("the server redirects old paths after the login, GET/HEAD only", async () => {
  const PASSWORD = "correct horse battery staple";
  const app = express();
  app.use(express.json());
  installAuth(app, { env: { VIZ_LOGIN_HASH: hashPassword(PASSWORD), VIZ_SESSION_SECRET: "s".repeat(40) }, failDelayMs: 0, log: () => {} });
  installOldSiteRedirects(app);
  app.post("/inbox", (_req, res) => res.json({ posted: true }));
  app.get("/{*path}", (_req, res) => res.type("html").send("<html>app</html>"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as any).port as number;
  try {
    // Not signed in: the login comes first and keeps the old address as next.
    let r = await request(port, "GET", "/inbox?channel=x", { accept: "text/html" });
    assert.equal(r.status, 302);
    assert.equal(r.headers.location, `/login?next=${encodeURIComponent("/inbox?channel=x")}`);

    const login = await request(port, "POST", "/login", { "content-type": "application/json", accept: "application/json" }, JSON.stringify({ password: PASSWORD }));
    assert.equal(login.status, 200);
    const cookie = ([] as string[]).concat(login.headers["set-cookie"] ?? []).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!.split(";")[0];

    r = await request(port, "GET", "/inbox?channel=x", { cookie });
    assert.equal(r.status, 302);
    assert.equal(r.headers.location, "/?channel=x#/stock-alerts/inbox");
    assert.equal(r.headers["x-viz-old-site"], "1");
    assert.match(String(r.headers["cache-control"]), /no-store/);

    r = await request(port, "HEAD", "/discord/custom", { cookie });
    assert.equal(r.status, 302);
    assert.equal(r.headers.location, "/#/stock-alerts/discord/custom");

    r = await request(port, "GET", "/alerts/abc-123/edit", { cookie });
    assert.equal(r.headers.location, "/#/stock-alerts/alerts/abc-123/edit");

    r = await request(port, "POST", "/inbox", { cookie, "content-type": "application/json" }, "{}");
    assert.equal(r.status, 200, "a POST isn't redirected");

    r = await request(port, "GET", "/", { cookie });
    assert.equal(r.status, 200, "a bare / is the app");
    r = await request(port, "GET", "/healthz");
    assert.equal(r.status, 200);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
