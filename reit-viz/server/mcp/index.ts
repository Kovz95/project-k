// The MCP connector (docs/mcp-connector.md): POST /mcp lets Claude (a "custom connector") read what the pages read,
// as tools (tools.ts), once a signed-in person has allowed it (oauth.ts).
//
// - On only with the site login (server/auth.ts): the person who approves a connection is the one signed in.
// - Stateless Streamable HTTP: every POST is a JSON-RPC request answered as JSON, with a server and transport of its
//   own, so nothing is held between calls and nginx needs no stream settings.
// - The tools call this server's own API over loopback with the internal token, as the server's worker threads do.
// - Addresses in the metadata are the request's own (nginx sends Host and X-Forwarded-Proto), or MCP_PUBLIC_URL's.
import path from "node:path";
import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { authorizationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/authorize.js";
import { clientRegistrationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/register.js";
import { revocationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/revoke.js";
import { tokenHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/token.js";
import { InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { internalHeaders, type InstalledAuth } from "../auth";
import { GrantStore, SCOPES, VizOAuth } from "./oauth";
import { JobStore } from "./jobs";
import { INSTRUCTIONS, registerTools, type Api, type Bars, type ToolDeps } from "./tools";

export const MCP_PATH = "/mcp";
/** Paths that pass the site login: each checks its own caller (a bearer token, a signed code) or is public metadata.
 *  /mcp/authorize and its decision are NOT here: they need the session cookie. */
export const MCP_OPEN_PATHS = [
  MCP_PATH,
  "/mcp/register",
  "/mcp/token",
  "/mcp/revoke",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/mcp",
  "/.well-known/oauth-authorization-server",
] as const;

export interface McpOptions {
  auth: InstalledAuth;
  /** The port this server listens on, for the tools' calls to its own API. */
  port: number;
  log?: (msg: string) => void;
  env?: NodeJS.ProcessEnv;
  /** Where mcp-grants.json lives (default data/, which is /state/data in the container). */
  dataDir?: string;
  /** Stand-ins for tests. */
  deps?: Partial<ToolDeps>;
  now?: () => number;
}

/** The site's public origin as this request reached it: MCP_PUBLIC_URL when set, else the Host and scheme nginx
 *  passed on. */
export function publicOrigin(req: Request, env: NodeJS.ProcessEnv = process.env): string | null {
  const pinned = String(env.MCP_PUBLIC_URL ?? "").trim();
  if (pinned) {
    try { return new URL(pinned).origin; } catch { return null; }
  }
  const host = String(req.headers.host ?? "").toLowerCase();
  if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/.test(host)) return null;
  const forwarded = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim();
  // No proxy said: https, unless the address is this machine's own (a local run).
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  const proto = forwarded === "https" || forwarded === "http" ? forwarded : local ? "http" : "https";
  return `${proto}://${host}`;
}

/** This server's own API, called with the internal token (server/auth.ts): what a signed-in page could ask. */
export function loopbackApi(port: number): Api {
  const call = async (method: "GET" | "POST" | "DELETE", p: string, body?: unknown, timeoutMs = 200_000) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method,
      redirect: "manual",
      headers: { accept: "application/json", ...internalHeaders(), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      // Claude gives a tool call 240 seconds; a job (start_job) asks for longer.
      signal: AbortSignal.timeout(timeoutMs),
    });
    const raw = await r.text();
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { parsed = { error: r.ok ? "the site's answer wasn't JSON" : `the site answered ${r.status}` }; }
    return { status: r.status, ok: r.ok, body: parsed };
  };
  return { get: (p, ms) => call("GET", p, undefined, ms), post: (p, body, ms) => call("POST", p, body, ms), delete: (p, ms) => call("DELETE", p, undefined, ms) };
}

/** An alert-engine expression on bars, on the server's own thread: Go's expr.ComputeLine, the Alert indicator's code. */
export async function engineLine(expression: string, bars: Bars, lack?: "nothing" | "candles" | "volume"): Promise<ArrayLike<number>> {
  const [{ engineOnNode }, { engineAlertLine, engineDays }] = await Promise.all([import("../engine"), import("../../client/src/lib/engine/index")]);
  if (!(await engineOnNode())) throw new Error("the indicator engine didn't start on the server");
  const n = bars.dates.length;
  const r = engineAlertLine(
    expression,
    { open: bars.open, high: bars.high, low: bars.low, close: bars.close, volume: bars.volume ?? new Float64Array(n), day: engineDays(bars.dates) },
    lack ?? (bars.volume ? "nothing" : "volume"),
  );
  if ("error" in r) throw new Error(r.error);
  return r.values;
}

export function installMcp(app: Express, opts: McpOptions): { enabled: boolean } {
  const env = opts.env ?? process.env;
  const log = opts.log ?? ((m: string) => console.log(`[mcp] ${m}`));
  const { auth } = opts;
  if (env.MCP_DISABLED === "1") {
    log("MCP_DISABLED=1: the connector is off");
    return { enabled: false };
  }
  if (!auth.enabled || !auth.keyFor || !auth.loggedIn) {
    log("the site login is off, so the connector is off (it lets in only whom a signed-in person allowed)");
    return { enabled: false };
  }
  const loggedIn = auth.loggedIn;
  const grants = new GrantStore(path.join(opts.dataDir ?? path.join(process.cwd(), "data"), "mcp-grants.json"));
  const origin = (req: Request) => publicOrigin(req, env);
  const oauth = new VizOAuth({
    key: auth.keyFor("mcp-oauth"),
    grants,
    resourceOf: (req) => {
      const o = origin(req);
      if (!o) throw new Error("unknown host");
      return `${o}${MCP_PATH}`;
    },
    extraRedirects: String(env.MCP_REDIRECT_URIS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    now: opts.now,
    log,
  });
  // One store of long runs for the process: a job outlives the request that started it.
  const deps: ToolDeps = { api: loopbackApi(opts.port), series: engineLine, jobs: new JobStore(), ...opts.deps };

  // ── Discovery (RFC 9728, RFC 8414): public, and the same for any caller ──
  const metadata = (build: (o: string) => unknown): RequestHandler => (req, res) => {
    const o = origin(req);
    if (!o) return void res.status(400).json({ error: "unknown host" });
    res.set({ "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" }).json(build(o));
  };
  const resourceMetadata = metadata((o) => ({
    resource: `${o}${MCP_PATH}`,
    authorization_servers: [o],
    scopes_supported: SCOPES,
    bearer_methods_supported: ["header"],
    resource_name: "Project K",
  }));
  app.get("/.well-known/oauth-protected-resource", resourceMetadata);
  app.get("/.well-known/oauth-protected-resource/mcp", resourceMetadata);
  app.get("/.well-known/oauth-authorization-server", metadata((o) => ({
    issuer: o,
    authorization_endpoint: `${o}/mcp/authorize`,
    token_endpoint: `${o}/mcp/token`,
    registration_endpoint: `${o}/mcp/register`,
    revocation_endpoint: `${o}/mcp/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    scopes_supported: SCOPES,
  })));

  // ── The authorization server ──
  // No rate limits of the SDK's: nothing is stored for a registration, a code or token is 256 bits of HMAC, and
  // the one step that takes a password is the site login, which has its own limiter.
  app.use("/mcp/register", clientRegistrationHandler({ clientsStore: oauth.clientsStore, clientIdGeneration: false, rateLimit: false }));
  app.use("/mcp/token", tokenHandler({ provider: oauth, rateLimit: false }));
  app.use("/mcp/revoke", revocationHandler({ provider: oauth, rateLimit: false }));
  // Behind the site login (not an open path): the gate has already sent a signed-out browser to /login and back.
  app.post("/mcp/authorize/decision", (req, res) => {
    res.set("Cache-Control", "no-store");
    // The session cookie is SameSite=Lax, so another site's form can't post here with it; refuse one that says so anyway.
    const from = req.headers.origin;
    if (!loggedIn(req) || (typeof from === "string" && from !== "null" && from !== origin(req))) return void res.status(403).type("text/plain").send("Sign in and try again.");
    const to = oauth.decide(req.body?.request, req.body?.decision, req.body?.write);
    if (!to) return void res.status(400).type("text/plain").send("This request has expired. Start the connection again from Claude.");
    res.redirect(303, to);
  });
  app.use("/mcp/authorize", authorizationHandler({ provider: oauth, rateLimit: false }));

  // ── The signed-in person's connections ──
  app.get("/api/mcp/connections", (_req, res) => {
    res.set("Cache-Control", "no-store").json({
      connections: grants.list().map((g) => ({
        id: g.id, client: g.clientName, resource: g.resource, connectedAt: g.createdAt, lastUsedAt: g.lastUsedAt, revokedAt: g.revokedAt ?? null,
        // One permission (viz:write) covers every tool that changes something; the older name stays for its readers.
        mayCreateAlerts: !!g.scopes?.includes("viz:write"), mayMakeChanges: !!g.scopes?.includes("viz:write"),
      })),
    });
  });
  app.post("/api/mcp/connections/:id/revoke", (req, res) => {
    const ok = grants.revoke(String(req.params.id));
    if (ok) log(`disconnected from the site: grant ${req.params.id}`);
    res.status(ok ? 200 : 404).json({ ok });
  });

  // ── The resource: POST /mcp ──
  const bearer = async (req: Request, res: Response, next: NextFunction) => {
    const o = origin(req);
    if (!o) return void res.status(400).json({ error: "unknown host" });
    const challenge = (error?: InvalidTokenError) =>
      `Bearer ${error ? `error="${error.errorCode}", error_description="${error.message}", ` : ""}scope="${SCOPES.join(" ")}", resource_metadata="${o}/.well-known/oauth-protected-resource/mcp"`;
    const header = String(req.headers.authorization ?? "");
    const [type, token] = header.split(" ");
    res.set("Cache-Control", "no-store");
    if (!header) return void res.status(401).set("WWW-Authenticate", challenge()).json({ error: "unauthorized", error_description: "sign in first" });
    try {
      if (type.toLowerCase() !== "bearer" || !token) throw new InvalidTokenError("expected 'Authorization: Bearer <token>'");
      const info = await oauth.verifyAccessToken(token);
      if (info.resource?.href.replace(/\/$/, "") !== `${o}${MCP_PATH}`) throw new InvalidTokenError("the token is for another address of this site");
      (req as Request & { auth?: unknown; mcpOrigin?: string }).auth = info;
      (req as Request & { mcpOrigin?: string }).mcpOrigin = o;
      next();
    } catch (e) {
      const err = e instanceof InvalidTokenError ? e : new InvalidTokenError("the token could not be read");
      res.status(401).set("WWW-Authenticate", challenge(err)).json(err.toResponseObject());
    }
  };

  app.all(MCP_PATH, bearer, async (req: Request, res: Response) => {
    if (req.method !== "POST") {
      // No server-sent stream and no session to end: only requests and their answers.
      return void res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
    }
    const server = new McpServer({ name: "project-k", title: "Project K", version: "1.0.0" }, { instructions: INSTRUCTIONS });
    const who = req as Request & { auth?: { scopes?: string[] }; mcpOrigin?: string };
    registerTools(server, { ...deps, origin: who.mcpOrigin, scopes: who.auth?.scopes ?? [] });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      log(`request failed: ${(e as Error)?.message ?? e}`);
      if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
    }
  });

  log(`the connector is ON at ${MCP_PATH}`);
  return { enabled: true };
}
