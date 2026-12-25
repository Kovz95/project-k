// Tests for the MCP connector (server/mcp, docs/mcp-connector.md): the signed notes, where a client may be sent
// back to, the whole sign-in over HTTP (register, the consent page behind the site login, code, tokens, rotation,
// revoking), and every tool through a real MCP client against a stand-in for the site's API mounted behind the
// same login (so the tools' calls carry the internal token, as on the server).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json --test scripts/mcp.test.ts
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { hashPassword, installAuth, SESSION_COOKIE } from "../server/auth";
import { engineLine, installMcp, MCP_OPEN_PATHS, publicOrigin } from "../server/mcp";
import { ACCESS_S, CLAUDE_REDIRECTS, GrantStore, ROTATION_GRACE_S, redirectAllowed, sign, unsign } from "../server/mcp/oauth";
import { apiGetRefusal, CHART_SAYS_PARTS, cheaperWhen, defaultMetrics, MAX_CHARS, ownHistory, toPeriod, type Bars } from "../server/mcp/tools";
import { DIR_PARTS } from "../client/src/lib/absDirection";
import { engineFile } from "../server/engine";

// ─── Pure parts ──────────────────────────────────────────────────────────────

test("signed notes: kind, expiry, tampering, another key", () => {
  const key = crypto.randomBytes(32);
  const t = sign(key, "access", { g: "g1", x: 1000 });
  assert.deepEqual(unsign(key, "access", t, 999), { k: "access", g: "g1", x: 1000 });
  assert.equal(unsign(key, "access", t, 1000), null, "expired at x");
  assert.equal(unsign(key, "refresh", t, 999), null, "an access token is no refresh token");
  assert.equal(unsign(crypto.randomBytes(32), "access", t, 999), null, "another key");
  const [p, m] = t.split(".");
  const forged = Buffer.from(JSON.stringify({ k: "access", g: "g2", x: 9e9 })).toString("base64url");
  assert.equal(unsign(key, "access", `${forged}.${m}`, 999), null, "payload swapped");
  assert.equal(unsign(key, "access", `${p}.${m}x`, 999), null);
  assert.equal(unsign(key, "access", undefined, 999), null);
  assert.equal(unsign(key, "access", "x".repeat(9000), 999), null);
});

test("a client is sent back only to Claude's callbacks, a loopback address, or one named in MCP_REDIRECT_URIS", () => {
  for (const u of CLAUDE_REDIRECTS) assert.ok(redirectAllowed(u), u);
  assert.ok(redirectAllowed("http://localhost:6274/oauth/callback"), "the MCP Inspector");
  assert.ok(redirectAllowed("http://127.0.0.1:3118/callback"), "Claude Code");
  for (const u of [
    "https://claude.ai.evil.example/api/mcp/auth_callback", "https://evil.example/cb", "https://localhost/cb",
    "http://localhost.evil.example/cb", "http://user@localhost/cb", "javascript:alert(1)", "not a url",
    "https://claude.ai/api/mcp/auth_callback?x=1",
  ]) assert.ok(!redirectAllowed(u), u);
  assert.ok(redirectAllowed("https://other.example/cb", ["https://other.example/cb"]));
});

test("own history: the share at or below today, ties counting half", () => {
  const h = ownHistory([10, 12, 14, 16, 18], 18)!;
  assert.equal(h.n, 5);
  assert.equal(h.pct, 90, "four below and itself half");
  assert.deepEqual([h.low, h.median, h.high], [10, 14, 18]);
  assert.ok(h.z! > 1.2 && h.z! < 1.3);
  assert.equal(ownHistory([5, 5, 5], 5)!.pct, 50);
  assert.equal(ownHistory([5, 5, 5], 5)!.z, null, "no spread, no z");
  assert.equal(ownHistory([7], 7), null);
});

test("which way is cheap follows the site's valuation rules", () => {
  for (const m of ["P/FFO FY2", "P/E LTM", "P/S FY2", "EV/EBITDA FY2", "P / NAV"]) assert.equal(cheaperWhen(m), "lower", m);
  for (const m of ["Dividend Yield", "FFO Yield FY2", "AFFO Yield LTM", "FCF/EV (LTM)"]) assert.equal(cheaperWhen(m), "higher", m);
  for (const m of ["close", "Enterprise Value", "FFO FY2", "Short Interest%", "1Y Price Chg%"]) assert.equal(cheaperWhen(m), null, m);
});

test("the default valuation metrics are the names' own, forward ones first", () => {
  const metas = [{ ticker: "A", metrics: ["close", "P/FFO LTM", "P/FFO FY2", "P/E LTM", "Dividend Yield", "EV/EBITDA FY2", "EV/EBITDA LTM"] }];
  assert.deepEqual(defaultMetrics(metas), ["P/FFO FY2", "P/E LTM", "EV/EBITDA FY2", "Dividend Yield"]);
  assert.deepEqual(defaultMetrics([{ ticker: "B", metrics: ["close", "FFO FY1"] }]), []);
});

test("api_get reads only this site's GET data under /api/", () => {
  for (const p of ["/api/daily-ranks", "/api/events/AAPL?x=1", "/api/data/status"]) assert.equal(apiGetRefusal(p), null, p);
  for (const p of [
    "/login", "/api/../login", "/api/%2e%2e/login", "//evil.example/api/x", "http://evil.example/api/x", "/api//x", "/api/x#y", "/api/a b",
    "/api/sa/health", "/api/sa/inbox/stream", "/api/auth/status", "/api/mcp/connections", "/api/fundamentals/AAPL.xlsx", "/api/x\\y",
  ]) assert.ok(apiGetRefusal(p), p);
});

test("Chart says' parts are named in the order its rows write them", () => {
  assert.deepEqual([...CHART_SAYS_PARTS], [...DIR_PARTS]);
});

test("weekly bars follow the period rule, and the week still forming comes apart", () => {
  const b: Bars = { dates: ["2026-12-14", "2026-12-15", "2026-12-18", "2026-12-21", "2026-12-22"], open: [1, 2, 3, 4, 5], high: [2, 3, 4, 5, 6], low: [0.5, 1, 2, 3, 4], close: [1.5, 2.5, 3.5, 4.5, 5.5], volume: [10, 10, 10, 10, 10] };
  const mid = toPeriod(b, "weekly", "AAPL", "2026-12-23");
  assert.deepEqual(mid.bars.dates, ["2026-12-18", "2026-12-22"]);
  assert.deepEqual([mid.bars.open[0], mid.bars.high[0], mid.bars.low[0], mid.bars.close[0], mid.bars.volume![0]], [1, 4, 0.5, 3.5, 30]);
  assert.equal(mid.forming, true, "Wednesday: the week isn't over");
  assert.equal(toPeriod(b, "weekly", "AAPL", "2026-12-28").forming, false, "the next Monday: it is");
});

test("the address in the metadata is the request's own, or MCP_PUBLIC_URL's", () => {
  const req = (headers: Record<string, string>) => ({ headers }) as unknown as express.Request;
  assert.equal(publicOrigin(req({ host: "Example.com", "x-forwarded-proto": "https" }), {}), "https://example.com");
  assert.equal(publicOrigin(req({ host: "example.com" }), {}), "https://example.com", "https unless a proxy says otherwise");
  assert.equal(publicOrigin(req({ host: "example.com", "x-forwarded-proto": "http" }), {}), "http://example.com");
  assert.equal(publicOrigin(req({ host: "127.0.0.1:5000" }), {}), "http://127.0.0.1:5000");
  assert.equal(publicOrigin(req({ host: "evil.example/x" }), {}), null);
  assert.equal(publicOrigin(req({ host: "a b" }), {}), null);
  assert.equal(publicOrigin(req({ host: "whatever" }), { MCP_PUBLIC_URL: "https://site.example/path" }), "https://site.example");
});

// ─── Over HTTP ───────────────────────────────────────────────────────────────

const PASSWORD = "correct horse battery staple";
const ENV = { VIZ_LOGIN_HASH: hashPassword(PASSWORD), VIZ_SESSION_SECRET: "s".repeat(40), NODE_ENV: "test" } as NodeJS.ProcessEnv;
const CALLBACK = CLAUDE_REDIRECTS[0];
let base = "";
let server: http.Server;
let dataDir = "";
let clock = 1_800_000_000;
const seriesCalls: { expression: string; n: number; last: string }[] = [];

/** A stand-in for the routes the tools read, with small fixed data. */
function mountSite(app: express.Express) {
  const names = [
    { ticker: "AAA", name: "Alpha Realty", sector: "Real Estate", industry: "Equity REITs", subindustry: "Office REITs", metrics: ["close", "P/FFO FY2", "Dividend Yield", "EV/EBITDA FY2"] },
    { ticker: "BBB", name: "Beta Office Trust", sector: "Real Estate", industry: "Equity REITs", subindustry: "Office REITs", metrics: ["close", "P/FFO FY2", "Dividend Yield"] },
    { ticker: "CCC", name: "Gamma Towers", sector: "Real Estate", industry: "Equity REITs", subindustry: "Office REITs", metrics: ["close", "P/FFO FY2"] },
    { ticker: "HELD", name: "Held On Workbook", sector: "Real Estate", industry: "Equity REITs", subindustry: "Retail REITs", metrics: ["close", "P/FFO FY2"] },
  ];
  const days = (n: number) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2024, 0, 1) + i * 86_400_000).toISOString().slice(0, 10))
    .filter((d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()));
  app.get("/api/tickers", (_req, res) => void res.json(names));
  app.get("/api/yahoo-search", (req, res) => void res.json({ results: [{ symbol: "AAA", name: "Alpha Realty", exchange: "NYSE", source: "store" }, { symbol: `${String(req.query.q).toUpperCase()}X`, name: "Off-workbook Inc", exchange: "NASDAQ", source: "fmp" }] }));
  app.post("/api/batch-trailing", (req, res) => {
    const { metric, trailingDays } = req.body as { metric: string; trailingDays: number };
    if (metric === "Nope") return void res.status(400).json({ error: "metric required" });
    const dates = days(60).slice(-Math.min(40, trailingDays));
    // AAA ends at its low (cheap on a multiple), BBB at its high, CCC flat; HELD's series has stopped (left out).
    const ramp = (from: number, to: number) => dates.map((_, i) => from + ((to - from) * i) / (dates.length - 1));
    const by: Record<string, number[]> = metric === "Dividend Yield"
      ? { AAA: ramp(3, 6), BBB: ramp(6, 3) }
      : metric === "EV/EBITDA FY2" ? { AAA: ramp(-2, -1) } : { AAA: ramp(20, 10), BBB: ramp(10, 20), CCC: ramp(15, 15) };
    res.json({ data: Object.fromEntries(Object.entries(by).map(([t, values]) => [t, { current: values[values.length - 1], values, dates }])) });
  });
  app.get("/api/chart-bars/:ticker", (req, res) => {
    const t = req.params.ticker;
    if (t === "HELD") return void res.status(404).json({ error: "HELD is held on the workbook's prices", detail: "workbook" });
    if (t === "NOPE") return void res.status(404).json({ error: "NOPE: no prices: FMP has none", detail: "no prices: FMP has none" });
    const dates = days(120);
    const closes = dates.map((_, i) => 100 + i);
    res.json({ ticker: t, dates, opens: closes.map((c) => c - 1), highs: closes.map((c) => c + 2), lows: closes.map((c) => c - 2), closes, adjCloses: closes, volumes: closes.map(() => 1000), currency: "USD", source: "store" });
  });
  app.get("/api/ticker/:symbol/ohlc", (_req, res) => void res.json(days(30).map((time, i) => ({ time, open: 50 + i, high: 52 + i, low: 49 + i, close: 51 + i }))));
  app.get("/api/abs-direction", (_req, res) => void res.json({ computedAt: "2026-12-23T22:40:00Z", rows: { AAA: [3, "++0+-", 12, "2026-12-23", 1] } }));
  app.get("/api/abs-direction/symbols", (req, res) => void res.json({ rows: String(req.query.s).includes("OFF") ? { OFF: [-5, "-----", 1, "2026-12-23", 0] } : {} }));
  app.get("/api/daily-ranks", (_req, res) => void res.json({ setups: [{ id: 1, name: "Office", list: ["AAA", "BBB"] }], big: "x".repeat(10) }));
  app.get("/api/huge", (_req, res) => void res.json({ rows: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`K${i}`, "y".repeat(5000)])) }));
  app.post("/api/data/wipe", (_req, res) => void res.status(500).json({ error: "a tool reached a route that changes data" }));
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-test-"));
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  base = `http://127.0.0.1:${port}`;
  const auth = installAuth(app, { env: ENV, log: () => {}, failDelayMs: 0, openPaths: MCP_OPEN_PATHS });
  const mcp = installMcp(app, {
    auth, port, env: ENV, dataDir, log: () => {}, now: () => clock,
    deps: {
      today: () => "2026-12-24",
      // A stand-in for the engine: the close plus the number in the call, and a refusal the engine would give.
      series: async (expression, bars) => {
        seriesCalls.push({ expression, n: bars.dates.length, last: bars.dates[bars.dates.length - 1] });
        if (/^nope\(/.test(expression)) throw new Error("unknown function nope");
        if (/volume/.test(expression) && !bars.volume) throw new Error("these bars have no volume");
        const k = Number(/\((\d+)/.exec(expression)?.[1] ?? 0);
        return bars.close.map((c) => c + k);
      },
    },
  });
  assert.equal(mcp.enabled, true);
  mountSite(app);
});
after(() => {
  server?.close();
  server?.closeAllConnections?.();
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

const form = (o: Record<string, string>) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(o).toString(), redirect: "manual" as const });
const json = (o: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(o) });
async function login(): Promise<string> {
  const r = await fetch(`${base}/login`, form({ password: PASSWORD, next: "/" }));
  const cookie = r.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  assert.ok(cookie, "signed in");
  return cookie!.split(";")[0];
}
const pkce = () => {
  const verifier = crypto.randomBytes(32).toString("base64url");
  return { verifier, challenge: crypto.createHash("sha256").update(verifier).digest("base64url") };
};
async function register(redirect = CALLBACK) {
  return fetch(`${base}/mcp/register`, json({ client_name: "Claude", redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }));
}
/** The whole sign-in as Claude and a signed-in browser do it; answers the tokens. */
async function connect(cookie: string) {
  const client = await (await register()).json() as { client_id: string };
  const { verifier, challenge } = pkce();
  const q = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: "S256", state: "st-1", scope: "viz:read", resource: `${base}/mcp` });
  const page = await fetch(`${base}/mcp/authorize?${q}`, { headers: { cookie, accept: "text/html" }, redirect: "manual" });
  assert.equal(page.status, 200);
  const html = await page.text();
  const request = /name="request" value="([^"]+)"/.exec(html)?.[1];
  assert.ok(request, "the consent page carries the signed request");
  const decided = await fetch(`${base}/mcp/authorize/decision`, { ...form({ request: request!, decision: "allow" }), headers: { "content-type": "application/x-www-form-urlencoded", cookie, origin: base } });
  assert.equal(decided.status, 303);
  const back = new URL(decided.headers.get("location")!);
  assert.equal(back.origin + back.pathname, CALLBACK);
  assert.equal(back.searchParams.get("state"), "st-1");
  const code = back.searchParams.get("code")!;
  const tok = await fetch(`${base}/mcp/token`, form({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: client.client_id, redirect_uri: CALLBACK, resource: `${base}/mcp` }));
  assert.equal(tok.status, 200, await tok.clone().text());
  const tokens = await tok.json() as { access_token: string; refresh_token: string; expires_in: number; token_type: string; scope: string };
  return { client, tokens, code, verifier, html };
}
const rpc = (token?: string, init: RequestInit = {}) => fetch(`${base}/mcp`, {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  ...init,
});
/** tools/list sent with a Host header of the caller's choosing (fetch won't set one): the status. */
const statusAtHost = (host: string, token: string) => new Promise<number>((resolve, reject) => {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  const req = http.request(`${base}/mcp`, {
    method: "POST",
    headers: { host, "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}`, "content-length": Buffer.byteLength(body) },
  }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
  req.on("error", reject);
  req.end(body);
});
const refresh = (client_id: string, refresh_token: string) => fetch(`${base}/mcp/token`, form({ grant_type: "refresh_token", refresh_token, client_id }));

test("without a token /mcp answers 401 and says where to sign in; the metadata names this address", async () => {
  const r = await rpc();
  assert.equal(r.status, 401);
  const www = r.headers.get("www-authenticate")!;
  assert.match(www, new RegExp(`^Bearer .*resource_metadata="${base}/\\.well-known/oauth-protected-resource/mcp"`));
  assert.equal((await rpc("garbage")).status, 401);

  for (const p of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"]) {
    const prm = await (await fetch(`${base}${p}`)).json();
    assert.equal(prm.resource, `${base}/mcp`, "exactly the address typed into Claude");
    assert.deepEqual(prm.authorization_servers, [base]);
  }
  const as = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
  assert.equal(as.issuer, base);
  assert.equal(as.authorization_endpoint, `${base}/mcp/authorize`);
  assert.equal(as.token_endpoint, `${base}/mcp/token`);
  assert.equal(as.registration_endpoint, `${base}/mcp/register`);
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
  assert.deepEqual(as.token_endpoint_auth_methods_supported, ["none"]);
});

test("registration takes Claude's callback and refuses any other site's", async () => {
  const ok = await register();
  assert.equal(ok.status, 201);
  const c = await ok.json();
  assert.equal(c.token_endpoint_auth_method, "none");
  assert.equal(c.client_secret, undefined);
  assert.deepEqual(c.redirect_uris, [CALLBACK]);
  const bad = await register("https://evil.example/callback");
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, "invalid_client_metadata");
});

test("the consent page is behind the site login, and so is the decision", async () => {
  const client = await (await register()).json();
  const { challenge } = pkce();
  const q = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: "S256" });
  const out = await fetch(`${base}/mcp/authorize?${q}`, { headers: { accept: "text/html" }, redirect: "manual" });
  assert.equal(out.status, 302);
  assert.equal(out.headers.get("location"), `/login?next=${encodeURIComponent(`/mcp/authorize?${q}`)}`, "back to the request after signing in");
  const decided = await fetch(`${base}/mcp/authorize/decision`, form({ request: "x", decision: "allow" }));
  assert.equal(decided.status, 401);

  const cookie = await login();
  // An unknown client or another redirect address never reaches the page.
  const q2 = new URLSearchParams(q); q2.set("redirect_uri", "https://evil.example/cb");
  assert.equal((await fetch(`${base}/mcp/authorize?${q2}`, { headers: { cookie, accept: "text/html" }, redirect: "manual" })).status, 400);
  const q3 = new URLSearchParams(q); q3.set("client_id", "made-up");
  assert.equal((await fetch(`${base}/mcp/authorize?${q3}`, { headers: { cookie, accept: "text/html" }, redirect: "manual" })).status, 400);
  // A token for another server is refused back to the client.
  const q4 = new URLSearchParams(q); q4.set("resource", "https://other.example/mcp");
  const other = await fetch(`${base}/mcp/authorize?${q4}`, { headers: { cookie, accept: "text/html" }, redirect: "manual" });
  assert.equal(other.status, 302);
  assert.equal(new URL(other.headers.get("location")!).searchParams.get("error"), "invalid_target");
  // Another site's form, a stale request and Cancel.
  const page = await (await fetch(`${base}/mcp/authorize?${q}&state=s9`, { headers: { cookie, accept: "text/html" } })).text();
  assert.match(page, /Let Claude use this site\?/);
  assert.match(page, /claude\.ai/);
  const request = /name="request" value="([^"]+)"/.exec(page)![1];
  const post = (body: Record<string, string>, origin = base) => fetch(`${base}/mcp/authorize/decision`, { ...form(body), headers: { "content-type": "application/x-www-form-urlencoded", cookie, origin } });
  assert.equal((await post({ request, decision: "allow" }, "https://evil.example")).status, 403);
  assert.equal((await post({ request: "nonsense", decision: "allow" })).status, 400);
  const cancel = await post({ request, decision: "deny" });
  const back = new URL(cancel.headers.get("location")!);
  assert.equal(back.searchParams.get("error"), "access_denied");
  assert.equal(back.searchParams.get("state"), "s9");
  clock += 11 * 60;
  assert.equal((await post({ request, decision: "allow" })).status, 400, "the request expired");
});

test("the sign-in: a code for the verifier only, used once; tokens that work; rotation; revoking", async () => {
  const cookie = await login();
  const { client, tokens, code, verifier } = await connect(cookie);
  assert.equal(tokens.token_type, "Bearer");
  assert.equal(tokens.expires_in, ACCESS_S);
  assert.equal(tokens.scope, "viz:read");
  assert.equal((await rpc(tokens.access_token)).status, 200);
  assert.equal(await statusAtHost("other.example", tokens.access_token), 401, "a token is for the address it was issued at");
  assert.equal(await statusAtHost(new URL(base).host, tokens.access_token), 200);
  const get = await fetch(`${base}/mcp`, { headers: { authorization: `Bearer ${tokens.access_token}` } });
  assert.equal(get.status, 405);
  assert.equal((await fetch(`${base}/mcp`)).status, 401);

  // The same code again ends what it gave (it may have been stolen).
  const again = await fetch(`${base}/mcp/token`, form({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: client.client_id }));
  assert.equal(again.status, 400);
  assert.equal((await again.json()).error, "invalid_grant");
  assert.equal((await rpc(tokens.access_token)).status, 401);

  // A fresh connection; a wrong verifier gets nothing.
  const a = await connect(cookie);
  const c2 = await (await register()).json();
  const p = pkce();
  const q = new URLSearchParams({ response_type: "code", client_id: c2.client_id, redirect_uri: CALLBACK, code_challenge: p.challenge, code_challenge_method: "S256" });
  const html = await (await fetch(`${base}/mcp/authorize?${q}`, { headers: { cookie, accept: "text/html" } })).text();
  const decided = await fetch(`${base}/mcp/authorize/decision`, { ...form({ request: /name="request" value="([^"]+)"/.exec(html)![1], decision: "allow" }), headers: { "content-type": "application/x-www-form-urlencoded", cookie } });
  const code2 = new URL(decided.headers.get("location")!).searchParams.get("code")!;
  const wrong = await fetch(`${base}/mcp/token`, form({ grant_type: "authorization_code", code: code2, code_verifier: pkce().verifier, client_id: c2.client_id }));
  assert.equal((await wrong.json()).error, "invalid_grant");
  const stolen = await fetch(`${base}/mcp/token`, form({ grant_type: "authorization_code", code: code2, code_verifier: p.verifier, client_id: a.client.client_id }));
  assert.equal(stolen.status, 400, "another client's code");

  // Refresh rotates; the replaced one gets the current one for two minutes, then ends the grant.
  clock += ACCESS_S + 1;
  assert.equal((await rpc(a.tokens.access_token)).status, 401, "an access token lasts an hour");
  const r1 = await (await refresh(a.client.client_id, a.tokens.refresh_token)).json();
  assert.notEqual(r1.refresh_token, a.tokens.refresh_token);
  assert.equal((await rpc(r1.access_token)).status, 200);
  clock += 5;
  const twice = await (await refresh(a.client.client_id, a.tokens.refresh_token)).json();
  assert.equal(twice.refresh_token, r1.refresh_token, "two refreshes at once: the same current token");
  clock += ROTATION_GRACE_S + 1;
  const late = await refresh(a.client.client_id, a.tokens.refresh_token);
  assert.equal(late.status, 400);
  assert.equal((await late.json()).error, "invalid_grant");
  assert.equal((await rpc(r1.access_token)).status, 401, "the grant ended");
  assert.equal((await (await refresh(a.client.client_id, r1.refresh_token)).json()).error, "invalid_grant");
  assert.equal((await (await refresh(a.client.client_id, "nonsense")).json()).error, "invalid_grant");

  // The signed-in person sees and ends connections; the client can end its own.
  const b = await connect(cookie);
  assert.equal((await fetch(`${base}/api/mcp/connections`)).status, 401);
  const list = await (await fetch(`${base}/api/mcp/connections`, { headers: { cookie } })).json() as { connections: { id: string; client: string; revokedAt: string | null }[] };
  const live = list.connections.filter((c) => !c.revokedAt);
  assert.equal(live.length, 1);
  assert.equal(live[0].client, "Claude");
  assert.equal((await fetch(`${base}/api/mcp/connections/${live[0].id}/revoke`, { method: "POST", headers: { cookie } })).status, 200);
  assert.equal((await rpc(b.tokens.access_token)).status, 401);
  const c = await connect(cookie);
  assert.equal((await fetch(`${base}/mcp/revoke`, form({ token: c.tokens.refresh_token, client_id: c.client.client_id }))).status, 200);
  assert.equal((await rpc(c.tokens.access_token)).status, 401);

  // The file holds no token, and survives a restart.
  const file = path.join(dataDir, "mcp-grants.json");
  const raw = fs.readFileSync(file, "utf8");
  for (const t of [a.tokens.access_token, r1.refresh_token, c.tokens.refresh_token]) assert.ok(!raw.includes(t));
  assert.equal(new GrantStore(file).list().length, list.connections.length + 1);
});

// ─── The tools, through an MCP client ────────────────────────────────────────

let mcp: Client;
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await mcp.callTool({ name, arguments: args }) as { content: { type: string; text: string }[]; isError?: boolean };
  const text = r.content[0].text;
  return { error: r.isError ? text : null, data: r.isError ? null : JSON.parse(text), text };
};

test("an MCP client lists the tools, every one read-only", async () => {
  const { tokens } = await connect(await login());
  mcp = new Client({ name: "test", version: "1" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
  assert.match(mcp.getInstructions() ?? "", /valuation_snapshot/);
  const { tools } = await mcp.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    "api_get", "chart_says", "indicator_readings", "list_indicators", "list_metrics", "list_names", "metric_history", "price_bars", "search_symbols", "valuation_snapshot",
  ]);
  for (const t of tools) {
    assert.equal(t.annotations?.readOnlyHint, true, t.name);
    assert.ok((t.description ?? "").length > 40 && (t.description ?? "").length < 1200, t.name);
  }
});

test("search_symbols, list_names, list_metrics", async () => {
  const s = (await call("search_symbols", { query: "alpha" })).data;
  assert.deepEqual(s.results[0], { symbol: "AAA", name: "Alpha Realty", valuation: true });
  assert.deepEqual(s.results[1], { symbol: "ALPHAX", name: "Off-workbook Inc", exchange: "NASDAQ", valuation: false });
  const n = (await call("list_names", { filter: "office" })).data;
  assert.equal(n.count, 3);
  assert.deepEqual(n.names.map((x: { ticker: string }) => x.ticker), ["AAA", "BBB", "CCC"]);
  const m = (await call("list_metrics", { ticker: "aaa" })).data;
  assert.deepEqual(m.metrics, [{ metric: "close" }, { metric: "P/FFO FY2", cheaper_when: "lower" }, { metric: "Dividend Yield", cheaper_when: "higher" }, { metric: "EV/EBITDA FY2", cheaper_when: "lower" }]);
  assert.equal((await call("list_metrics", {})).data.metrics.find((x: { metric: string }) => x.metric === "P/FFO FY2").names, 4);
  assert.match((await call("list_metrics", { ticker: "ZZZ" })).error!, /isn't a workbook name/);
});

test("valuation_snapshot: against its own history and its sub-industry, cheap either way", async () => {
  const v = (await call("valuation_snapshot", { tickers: ["aaa", "BBB", "CCC", "HELD", "OFF"] })).data;
  assert.deepEqual(v.metrics, [{ metric: "P/FFO FY2", cheaper_when: "lower" }, { metric: "EV/EBITDA FY2", cheaper_when: "lower" }, { metric: "Dividend Yield", cheaper_when: "higher" }]);
  assert.deepEqual(v.not_in_workbook, ["OFF"]);
  const a = v.names.AAA["P/FFO FY2"];
  assert.equal(a.value, 10);
  assert.equal(a.own_low, 10);
  assert.equal(a.own_high, 20);
  assert.ok(a.own_pct < 2 && a.cheap_pct > 98, "at its low: as cheap as it has been");
  assert.deepEqual(a.peers, { group: "Office REITs", n: 3, median: 15, cheap_rank: 1 });
  assert.match(a.as_of, /^2024-/);
  assert.ok(v.names.BBB["P/FFO FY2"].cheap_pct < 2);
  assert.equal(v.names.BBB["P/FFO FY2"].peers.cheap_rank, 3);
  assert.equal(v.names.CCC["P/FFO FY2"].cheap_pct, 50);
  assert.ok(v.names.AAA["Dividend Yield"].cheap_pct > 98, "a yield at its high is cheap");
  assert.ok(v.names.BBB["Dividend Yield"].cheap_pct < 2);
  assert.equal(v.names.CCC["Dividend Yield"], null, "no series");
  assert.equal(v.names.HELD["P/FFO FY2"], null, "its series stopped");
  const neg = v.names.AAA["EV/EBITDA FY2"];
  assert.equal(neg.value, -1);
  assert.equal(neg.cheap_pct, null, "a negative multiple isn't cheap");
  assert.equal(neg.peers, null);
  assert.match((await call("valuation_snapshot", { tickers: ["AAA"], metrics: ["Nope"] })).error!, /"Nope": metric required/);
  assert.match(JSON.stringify((await call("valuation_snapshot", { tickers: ["OFF"] })).data), /none of these is a workbook name/);
});

test("metric_history keeps the last value of each period", async () => {
  const h = (await call("metric_history", { tickers: ["AAA", "ZZZ"], metric: "P/FFO FY2", every: "month" })).data;
  assert.deepEqual(h.no_current_series, ["ZZZ"]);
  const { dates, values } = h.series.AAA;
  assert.equal(new Set(dates.map((d: string) => d.slice(0, 7))).size, dates.length, "one a month");
  assert.equal(values[values.length - 1], 10);
  assert.equal((await call("metric_history", { tickers: ["AAA"], metric: "P/FFO FY2", every: "day" })).data.series.AAA.dates.length, 40);
});

test("price_bars: Charts' bars, the workbook's for a held name, weekly by the period rule", async () => {
  const d = (await call("price_bars", { ticker: "aaa", bars: 3 })).data;
  assert.equal(d.source, "price store");
  assert.equal(d.rows.length, 3);
  assert.deepEqual(d.rows[2].slice(1), [d.rows[2][4] - 1, d.rows[2][4] + 2, d.rows[2][4] - 2, d.rows[2][4], 1000]);
  const held = (await call("price_bars", { ticker: "HELD", bars: 2 })).data;
  assert.equal(held.source, "workbook");
  assert.equal(held.rows[1][5], null, "the workbook carries no volume");
  const w = (await call("price_bars", { ticker: "AAA", timeframe: "weekly", bars: 400 })).data;
  assert.equal(w.last_bar_forming, false, "its last week ended long ago");
  assert.ok(w.rows.length < 30 && w.rows.length === w.bars_held);
  assert.equal(w.rows[1][5], 5000, "five days' volume");
  assert.match((await call("price_bars", { ticker: "NOPE" })).error!, /no prices: FMP has none/);
});

test("chart_says reads the nightly file, and asks for names off it", async () => {
  const c = (await call("chart_says", { tickers: ["AAA", "off", "ZZZ"] })).data;
  assert.deepEqual(c.readings.AAA, { score: 3, parts: { long: "up", medium: "up", weekly: "flat", momentum: "up", structure: "down" }, bars_held: 12, as_of: "2026-12-23" });
  assert.equal(c.readings.OFF.score, -5);
  assert.deepEqual(c.no_reading, ["ZZZ"]);
});

test("indicator_readings: the engine's lines on each name's bars, refusals said per expression", async () => {
  seriesCalls.length = 0;
  const r = (await call("indicator_readings", { tickers: ["AAA", "HELD", "NOPE"], expressions: ["rsi(14)", "nope(1)", "volume_sma(5)"] })).data;
  assert.equal(r.names.AAA.readings["rsi(14)"], r.names.AAA.close + 14);
  assert.deepEqual(r.names.AAA.readings["nope(1)"], { error: "unknown function nope" });
  assert.equal(typeof r.names.AAA.readings["volume_sma(5)"], "number");
  assert.deepEqual(r.names.HELD.readings["volume_sma(5)"], { error: "these bars have no volume" });
  assert.match(r.names.NOPE.error, /no prices/);
  const w = (await call("indicator_readings", { tickers: ["AAA"], expressions: ["sma(3)"], timeframe: "weekly", last: 4 })).data;
  assert.equal(w.names.AAA.dates.length, 4);
  assert.equal(w.names.AAA.readings["sma(3)"].length, 4);
  assert.equal(w.names.AAA.as_of, w.names.AAA.dates[3]);
  assert.ok(seriesCalls.at(-1)!.n < 30, "weekly bars went to the engine");
  assert.match((await call("indicator_readings", { tickers: Array.from({ length: 41 }, (_, i) => `T${i}`), expressions: ["rsi(14)"] })).text, /40|too_big/i);
});

test("list_indicators answers from the site's one indicator list", async () => {
  const l = (await call("list_indicators", { filter: "rsi" })).data;
  assert.ok(l.count >= 1);
  assert.ok(l.indicators.some((i: { functions: string[] }) => i.functions.includes("rsi")));
});

test("api_get reads a page's data in parts, refuses what isn't GET data, and never answers more than a call carries", async () => {
  assert.deepEqual((await call("api_get", { path: "/api/daily-ranks", select: "setups.0.list" })).data, ["AAA", "BBB"]);
  assert.deepEqual((await call("api_get", { path: "/api/daily-ranks", keys: true })).data, { keys: ["setups", "big"] });
  assert.deepEqual((await call("api_get", { path: "/api/tickers", keys: true })).data.array, 4);
  assert.match((await call("api_get", { path: "/api/daily-ranks", select: "nope" })).error!, /nothing at "nope"/);
  assert.match((await call("api_get", { path: "/api/sa/health" })).error!, /not readable here/);
  assert.match((await call("api_get", { path: "/api/../login" })).error!, /only this site's own paths/);
  assert.match((await call("api_get", { path: "/api/nothing-here" })).error!, /404/);
  const huge = await call("api_get", { path: "/api/huge" });
  assert.match(huge.error!, new RegExp(`over the ${MAX_CHARS}`));
  assert.equal((await call("api_get", { path: "/api/huge", select: "rows.K3" })).data.length, 5000);
});

test("the real engine, where it is built (CI): an expression's line on bars, as the tool computes it", async (t) => {
  let file = "";
  try { file = engineFile(); } catch { /* not built here */ }
  if (!file) return t.skip("no engine.wasm (node scripts/build-engine.mjs needs Go)");
  const series = engineLine;
  const dates = Array.from({ length: 80 }, (_, i) => new Date(Date.UTC(2026, 0, 5) + i * 86_400_000).toISOString().slice(0, 10));
  const close = dates.map((_, i) => 100 + Math.sin(i / 4) * 5 + i * 0.1);
  const bars: Bars = { dates, open: close, high: close.map((c) => c + 1), low: close.map((c) => c - 1), close, volume: close.map(() => 1000) };
  const sma = await series("sma(5)", bars);
  const want = close.slice(-5).reduce((s, x) => s + x, 0) / 5;
  assert.ok(Math.abs(sma[79] - want) < 1e-9, `sma(5) ${sma[79]} vs ${want}`);
  const rsi = await series("rsi(14)", bars);
  assert.ok(rsi[79] > 0 && rsi[79] < 100);
  await assert.rejects(series("nope(1)", bars));
});
