// Tests for the site login (server/auth.ts, docs/p8-one-stack-plan.md Step 2):
// password hashing, the signed session cookie, redirect targets, the failed-login
// limiter, the gate over HTTP (pages, API, internal calls, logout), and the
// worker-thread fetch that carries the internal token (server/alerts/browserStandIns.ts).
// Run: npx tsx scripts/auth.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import {
  hashPassword, verifyPassword, isPasswordHash, sessionKey, signSession, verifySession,
  readCookie, safeNext, LoginLimiter, installAuth, internalHeaders, SESSION_COOKIE, SESSION_MS,
  PHONE_APP_FILES, RENEW_AFTER_MS, sessionIssuedAt,
} from "../server/auth";
import { installPhoneAppRoutes } from "../server/phoneApp";
import { PHONE_APP_START } from "../shared/phoneApp";

const PASSWORD = "correct horse battery staple";
const HASH = hashPassword(PASSWORD);

test("hashPassword / verifyPassword", () => {
  assert.ok(isPasswordHash(HASH), HASH);
  assert.ok(verifyPassword(PASSWORD, HASH));
  assert.ok(!verifyPassword("wrong", HASH));
  assert.ok(!verifyPassword(PASSWORD, ""));
  assert.ok(!verifyPassword(PASSWORD, "scrypt$16384$8$1$short$short"));
  assert.ok(!verifyPassword(PASSWORD, "bcrypt$x"));
  assert.ok(!verifyPassword(PASSWORD, HASH.replace(/\$16384\$/, "$99999999$")), "absurd N refused");
  assert.notEqual(hashPassword(PASSWORD), HASH, "random salt");
  assert.ok(!isPasswordHash("plain-password"));
  assert.ok(isPasswordHash(` ${HASH}\n`), "whitespace from .env tolerated");
});

test("session cookie: valid, expired, tampered, other key", () => {
  const key = sessionKey("s".repeat(40), HASH);
  const now = 1_800_000_000_000;
  const tok = signSession(key, now);
  assert.ok(verifySession(key, tok, now + 1000));
  assert.ok(!verifySession(key, tok, now + SESSION_MS + 1), "expired");
  assert.ok(!verifySession(key, tok.slice(0, -2) + "xx", now), "bad mac");
  const [p, m] = tok.split(".");
  const forged = Buffer.from(JSON.stringify({ v: 1, iat: now, exp: now + 10 * SESSION_MS })).toString("base64url");
  assert.ok(!verifySession(key, `${forged}.${m}`, now), "payload swapped");
  assert.ok(!verifySession(sessionKey("t".repeat(40), HASH), tok, now), "other secret");
  assert.ok(!verifySession(sessionKey("s".repeat(40), hashPassword("new")), tok, now), "password changed signs out");
  assert.ok(!verifySession(key, undefined, now));
  assert.ok(!verifySession(key, `${p}.${m}.x`, now));
  assert.ok(!verifySession(key, signSession(key, now + 5 * 60_000), now), "issued in the future");
});

test("readCookie", () => {
  assert.equal(readCookie("a=1; viz_session=abc.def; b=2", "viz_session"), "abc.def");
  assert.equal(readCookie("viz_sessionx=1", "viz_session"), undefined);
  assert.equal(readCookie(undefined, "viz_session"), undefined);
  assert.equal(readCookie("viz_session=%E0%A4%A", "viz_session"), undefined, "bad escape");
});

test("safeNext keeps same-site paths only", () => {
  assert.equal(safeNext("/#/stock-alerts/inbox"), "/#/stock-alerts/inbox");
  assert.equal(safeNext("/?kiosk=1#/"), "/?kiosk=1#/");
  for (const bad of ["//evil.com", "/\\evil.com", "https://evil.com", "evil", "", undefined, 5, "/login?next=/", "/logout", "/x\r\nSet-Cookie: a=b"]) {
    assert.equal(safeNext(bad), "/", String(bad));
  }
});

test("LoginLimiter blocks after max failures inside the window", () => {
  const l = new LoginLimiter(3, 1000);
  l.fail("a", 0); l.fail("a", 10); assert.ok(!l.blocked("a", 20));
  l.fail("a", 20); assert.ok(l.blocked("a", 30)); assert.ok(!l.blocked("b", 30), "per address");
  assert.ok(!l.blocked("a", 1015), "window slides");
  l.fail("a", 1100); l.fail("a", 1100); l.fail("a", 1100); l.reset("a"); assert.ok(!l.blocked("a", 1100));
});

// ─── Over HTTP ───────────────────────────────────────────────────────────────

type Res = { status: number; headers: http.IncomingHttpHeaders; body: string };
function request(port: number, method: string, path: string, opts: { headers?: Record<string, string>; body?: string } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path, headers: opts.headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

async function serve(env: NodeJS.ProcessEnv, limiter?: LoginLimiter): Promise<{ port: number; close: () => Promise<void>; logs: string[] }> {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  const logs: string[] = [];
  installAuth(app, { env, limiter, failDelayMs: 0, log: (m) => logs.push(m) });
  app.get("/api/thing", (_req, res) => res.json({ ok: true }));
  app.post("/api/thing", (_req, res) => res.json({ ok: true, posted: true }));
  app.get("/{*path}", (_req, res) => res.type("html").send("<html>app</html>"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as any).port as number;
  return { port, logs, close: () => new Promise((r) => server.close(() => r())) };
}

const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
const FORM = { "content-type": "application/x-www-form-urlencoded" };
const cookieFrom = (r: Res) => {
  const set = ([] as string[]).concat(r.headers["set-cookie"] ?? []).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  return set ? set.split(";")[0] : "";
};

test("login off (no VIZ_LOGIN_HASH): everything passes, /login goes home", async () => {
  const s = await serve({ NODE_ENV: "production" });
  try {
    assert.equal((await request(s.port, "GET", "/api/thing")).status, 200);
    assert.equal((await request(s.port, "GET", "/", { headers: { accept: "text/html" } })).body, "<html>app</html>");
    const st = await request(s.port, "GET", "/api/auth/status");
    assert.deepEqual(JSON.parse(st.body), { enabled: false, loggedIn: true });
    assert.equal((await request(s.port, "GET", "/login")).status, 302);
    assert.equal((await request(s.port, "GET", "/healthz")).status, 200);
    assert.ok(s.logs.some((l) => /login is OFF/.test(l)), "prod warns when off");
  } finally {
    await s.close();
  }
});

test("a malformed VIZ_LOGIN_HASH leaves login off and says so", async () => {
  const s = await serve({ VIZ_LOGIN_HASH: "hunter2" });
  try {
    assert.equal((await request(s.port, "GET", "/api/thing")).status, 200);
    assert.ok(s.logs.some((l) => /isn't a scrypt hash/.test(l)));
  } finally {
    await s.close();
  }
});

test("login on: gate, login, session, internal calls, logout", async () => {
  const s = await serve({ VIZ_LOGIN_HASH: HASH, VIZ_SESSION_SECRET: "k".repeat(64), NODE_ENV: "production" });
  try {
    // Locked: API 401 with the marker, pages redirect to /login with next.
    const api = await request(s.port, "GET", "/api/thing");
    assert.equal(api.status, 401);
    assert.equal(api.headers["x-login-required"], "1");
    const post = await request(s.port, "POST", "/api/thing", { headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(post.status, 401);
    const page = await request(s.port, "GET", "/data/x.json?a=1", { headers: { accept: "text/html,*/*" } });
    assert.equal(page.status, 302);
    assert.equal(page.headers.location, "/login?next=%2Fdata%2Fx.json%3Fa%3D1");
    assert.equal((await request(s.port, "GET", "/assets/app.js", { headers: { accept: "*/*" } })).status, 401, "non-page asset");
    assert.equal((await request(s.port, "GET", "/healthz")).status, 200);
    assert.deepEqual(JSON.parse((await request(s.port, "GET", "/api/auth/status")).body), { enabled: true, loggedIn: false });

    // The login page.
    const lp = await request(s.port, "GET", "/login?next=%2F%23%2Fstock-alerts");
    assert.equal(lp.status, 200);
    assert.match(lp.body, /type="password"/);
    assert.match(lp.body, /name="next" value="\/#\/stock-alerts"/);
    assert.equal(lp.headers["x-frame-options"], "DENY");
    const xss = await request(s.port, "GET", `/login?next=${encodeURIComponent('/"><script>x</script>')}`);
    assert.ok(!xss.body.includes("<script>x"), "next is escaped");

    // Wrong password: back to the form, no cookie.
    const bad = await request(s.port, "POST", "/login", { headers: FORM, body: form({ password: "nope", next: "/#/x" }) });
    assert.equal(bad.status, 303);
    assert.equal(bad.headers.location, "/login?e=1&next=%2F%23%2Fx");
    assert.equal(cookieFrom(bad), "");
    assert.match((await request(s.port, "GET", "/login?e=1")).body, /Wrong password/);

    // Right password: cookie (HttpOnly, SameSite=Lax, Secure in production) and back to next.
    const ok = await request(s.port, "POST", "/login", { headers: FORM, body: form({ password: PASSWORD, next: "/#/stock-alerts" }) });
    assert.equal(ok.status, 303);
    assert.equal(ok.headers.location, "/#/stock-alerts");
    const setCookie = String(ok.headers["set-cookie"]);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Lax/);
    assert.match(setCookie, /Secure/);
    assert.match(setCookie, /Max-Age=2592000/);
    const cookie = cookieFrom(ok);
    assert.ok(cookie);
    assert.equal((await request(s.port, "GET", "/api/thing", { headers: { cookie } })).status, 200);
    assert.equal((await request(s.port, "GET", "/", { headers: { cookie, accept: "text/html" } })).body, "<html>app</html>");
    assert.deepEqual(JSON.parse((await request(s.port, "GET", "/api/auth/status", { headers: { cookie } })).body), { enabled: true, loggedIn: true });
    assert.equal((await request(s.port, "GET", "/login?next=%2F%23%2Fy", { headers: { cookie } })).headers.location, "/#/y", "already signed in");

    // An off-site next is ignored.
    const off = await request(s.port, "POST", "/login", { headers: FORM, body: form({ password: PASSWORD, next: "//evil.com" }) });
    assert.equal(off.headers.location, "/");

    // JSON login (scripts): 200 + cookie, or 401.
    const j = await request(s.port, "POST", "/login", { headers: { "content-type": "application/json" }, body: JSON.stringify({ password: PASSWORD }) });
    assert.equal(j.status, 200);
    assert.ok(cookieFrom(j));
    const jb = await request(s.port, "POST", "/login", { headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "x" }) });
    assert.equal(jb.status, 401);

    // The server's calls to itself.
    assert.equal((await request(s.port, "GET", "/api/thing", { headers: internalHeaders() })).status, 200);
    assert.equal((await request(s.port, "GET", "/api/thing", { headers: { "x-viz-internal": "0".repeat(64) } })).status, 401);
    assert.equal((await request(s.port, "GET", "/api/thing", { headers: { "x-viz-internal": "short" } })).status, 401);

    // Logout clears the cookie.
    const out = await request(s.port, "POST", "/logout", { headers: { cookie } });
    assert.equal(out.status, 303);
    assert.equal(out.headers.location, "/login");
    assert.match(String(out.headers["set-cookie"]), /viz_session=;/);

    // A cookie signed under another password is refused.
    const other = signSession(sessionKey("k".repeat(64), hashPassword("old")));
    assert.equal((await request(s.port, "GET", "/api/thing", { headers: { cookie: `${SESSION_COOKIE}=${other}` } })).status, 401);
  } finally {
    await s.close();
  }
});

test("too many failed logins from one address are refused, even with the right password", async () => {
  const s = await serve({ VIZ_LOGIN_HASH: HASH, VIZ_SESSION_SECRET: "k".repeat(64) }, new LoginLimiter(3, 60_000));
  try {
    const from = (ip: string) => ({ ...FORM, "x-real-ip": ip });
    for (let i = 0; i < 3; i++) await request(s.port, "POST", "/login", { headers: from("1.2.3.4"), body: form({ password: "x" }) });
    const r = await request(s.port, "POST", "/login", { headers: from("1.2.3.4"), body: form({ password: PASSWORD }) });
    assert.equal(r.status, 303);
    assert.equal(r.headers.location, "/login?e=2");
    assert.equal(cookieFrom(r), "");
    assert.match((await request(s.port, "GET", "/login?e=2")).body, /Too many tries/);
    const other = await request(s.port, "POST", "/login", { headers: from("5.6.7.8"), body: form({ password: PASSWORD }) });
    assert.ok(cookieFrom(other), "another address still signs in");
    assert.ok(!/Secure/.test(String(other.headers["set-cookie"])), "no Secure flag on plain http outside production");
  } finally {
    await s.close();
  }
});

test("a missing session secret still works (random, per process) and warns", async () => {
  const s = await serve({ VIZ_LOGIN_HASH: HASH });
  try {
    const ok = await request(s.port, "POST", "/login", { headers: FORM, body: form({ password: PASSWORD }) });
    assert.equal((await request(s.port, "GET", "/api/thing", { headers: { cookie: cookieFrom(ok) } })).status, 200);
    assert.ok(s.logs.some((l) => /VIZ_SESSION_SECRET missing/.test(l)));
  } finally {
    await s.close();
  }
});

test("worker fetch stand-in sends the internal token to this server only", async () => {
  const seen: Array<{ url: string; token: string | null; extra: string | null }> = [];
  const g = globalThis as any;
  const saved = { fetch: g.fetch, window: g.window, self: g.self, localStorage: g.localStorage, sessionStorage: g.sessionStorage };
  g.fetch = async (u: string, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    seen.push({ url: u, token: h.get("x-viz-internal"), extra: h.get("x-extra") });
    return new Response("{}");
  };
  try {
    const { installBrowserStandIns } = await import("../server/alerts/browserStandIns");
    installBrowserStandIns("http://127.0.0.1:5999");
    await g.fetch("/api/baskets");
    await g.fetch("data/macro/x.json", { headers: { "x-extra": "1" } });
    await g.fetch("https://financialmodelingprep.com/stable/x");
    await g.fetch("http://127.0.0.1:5999.evil.com/api");
  } finally {
    Object.assign(g, saved);
  }
  const token = internalHeaders()["x-viz-internal"];
  assert.deepEqual(seen, [
    { url: "http://127.0.0.1:5999/api/baskets", token, extra: null },
    { url: "http://127.0.0.1:5999/data/macro/x.json", token, extra: "1" },
    { url: "https://financialmodelingprep.com/stable/x", token: null, extra: null },
    { url: "http://127.0.0.1:5999.evil.com/api", token: null, extra: null },
  ]);
});

test("worker threads inherit the internal token (alerts, setups log and Vs models fetch through it)", async () => {
  const { Worker } = await import("node:worker_threads");
  const token = internalHeaders()["x-viz-internal"];
  const got = await new Promise<string>((resolve, reject) => {
    const w = new Worker("require('node:worker_threads').parentPort.postMessage(process.env.VIZ_INTERNAL_TOKEN || '')", { eval: true });
    w.once("message", resolve);
    w.once("error", reject);
  });
  assert.equal(got, token);
});

test("phone app: install files open, /app behind the gate, a week-old session renewed", async () => {
  const env = { VIZ_LOGIN_HASH: HASH, VIZ_SESSION_SECRET: "p".repeat(64), NODE_ENV: "production" };
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  installAuth(app, { env, failDelayMs: 0, log: () => {} });
  installPhoneAppRoutes(app);
  app.get("/api/thing", (_req, res) => res.json({ ok: true }));
  app.get("/{*path}", (_req, res) => res.type("text/plain").send("file"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as any).port as number;
  try {
    // iOS fetches these without the cookie.
    for (const f of PHONE_APP_FILES) assert.equal((await request(port, "GET", f)).status, 200, f);
    assert.equal((await request(port, "GET", "/icons/other.png")).status, 401, "only the listed files");
    // /app: the login first, then the app's home.
    const locked = await request(port, "GET", "/app", { headers: { accept: "text/html" } });
    assert.equal(locked.headers.location, "/login?next=%2Fapp");
    const key = sessionKey("p".repeat(64), HASH);
    const fresh = `${SESSION_COOKIE}=${signSession(key)}`;
    const home = await request(port, "GET", "/app", { headers: { cookie: fresh } });
    assert.equal(home.status, 302);
    assert.equal(home.headers.location, PHONE_APP_START);
    assert.equal(cookieFrom(home), "", "a fresh session isn't re-issued");
    // A session older than a week gets a new 30-day cookie on its next request.
    const old = signSession(key, Date.now() - RENEW_AFTER_MS - 60_000);
    const r = await request(port, "GET", "/api/thing", { headers: { cookie: `${SESSION_COOKIE}=${old}` } });
    assert.equal(r.status, 200);
    const renewed = cookieFrom(r);
    assert.ok(renewed, "renewed");
    assert.match(String(r.headers["set-cookie"]), /Max-Age=2592000/);
    const iat = sessionIssuedAt(renewed.split("=")[1]);
    assert.ok(iat !== null && Date.now() - iat < 60_000, "issued now");
    assert.equal(sessionIssuedAt("junk"), null);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
