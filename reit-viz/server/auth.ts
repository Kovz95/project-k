// Single-password login for the whole site (docs/p8-one-stack-plan.md, Step 2).
//
// - VIZ_LOGIN_HASH (in the server's .env) holds a scrypt hash of the password;
//   without it the login is off and every request passes, as before (local dev).
// - POST /login checks the password and sets an HMAC-signed session cookie
//   (HttpOnly, SameSite=Lax, Secure in production, 30 days). The signing key is
//   derived from VIZ_SESSION_SECRET and the hash, so changing the password signs
//   everyone out.
// - Every other request needs the cookie, except /login, /logout, /healthz,
//   /api/auth/status and the phone app's install files (PHONE_APP_FILES). Pages
//   redirect to /login; the API answers 401 with `X-Login-Required: 1`, which
//   the client turns into a redirect.
// - A session older than RENEW_AFTER_MS gets a fresh 30-day cookie on its next
//   request, so a device in use (the phone app) stays signed in.
// - The server's own calls to itself (screen alerts, setups log, Vs models
//   worker threads, scan prewarm) carry a per-process random token in
//   `X-Viz-Internal` instead (internalHeaders()); it never leaves the process.
// - Failed logins are limited per client address.
// - The MCP connector (server/mcp, docs/mcp-connector.md) has its own gate: its endpoints are open paths here
//   (`openPaths`), answer to a bearer token it issued, and it issues one only to a browser that is signed in
//   (`loggedIn`). Its signing key comes from `keyFor`, so changing the password ends every connection too.

import crypto from "node:crypto";
import type { Express, NextFunction, Request, Response } from "express";

export const SESSION_COOKIE = "viz_session";
export const INTERNAL_HEADER = "x-viz-internal";
export const LOGIN_REQUIRED_HEADER = "x-login-required";
export const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
/** A session this old is re-issued for another SESSION_MS on its next request. */
export const RENEW_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The phone app's install files (docs/phone-app-plan.md §6): static, no data,
 * and iOS fetches the manifest and icon without the session cookie.
 */
export const PHONE_APP_FILES = [
  "/manifest.webmanifest",
  "/sw.js",
  "/apple-touch-icon.png",
  "/icons/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];

const OPEN_PATHS = new Set(["/login", "/logout", "/healthz", "/api/auth/status", ...PHONE_APP_FILES]);

// ─── Password hashing: scrypt$N$r$p$<salt b64url>$<hash b64url> ─────────────

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

export function hashPassword(password: string, salt: Buffer = crypto.randomBytes(16)): string {
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64url"), hash.toString("base64url")].join("$");
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = String(stored ?? "").trim().split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (![N, r, p].every((n) => Number.isInteger(n) && n > 0) || N > 1 << 20) return false;
  const salt = Buffer.from(parts[4], "base64url");
  const want = Buffer.from(parts[5], "base64url");
  if (salt.length < 8 || want.length < 16) return false;
  let got: Buffer;
  try {
    got = crypto.scryptSync(password, salt, want.length, { N, r, p, maxmem: 256 * N * r + 1024 * 1024 });
  } catch {
    return false;
  }
  return crypto.timingSafeEqual(got, want);
}

export function isPasswordHash(v: string | undefined): boolean {
  return /^scrypt\$\d+\$\d+\$\d+\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/.test(String(v ?? "").trim());
}

// ─── Session cookie: <payload b64url>.<hmac b64url> ──────────────────────────

export function sessionKey(secret: string, loginHash: string): Buffer {
  return crypto.createHmac("sha256", secret).update(`viz-session:${loginHash}`).digest();
}

export function signSession(key: Buffer, now = Date.now(), ttlMs = SESSION_MS): string {
  const payload = Buffer.from(JSON.stringify({ v: 1, iat: now, exp: now + ttlMs })).toString("base64url");
  const mac = crypto.createHmac("sha256", key).update(payload).digest("base64url");
  return `${payload}.${mac}`;
}

export function verifySession(key: Buffer, token: string | undefined, now = Date.now()): boolean {
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return false;
  const payload = token.slice(0, dot);
  const mac = Buffer.from(token.slice(dot + 1), "base64url");
  const want = crypto.createHmac("sha256", key).update(payload).digest();
  if (mac.length !== want.length || !crypto.timingSafeEqual(mac, want)) return false;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return p?.v === 1 && typeof p.exp === "number" && typeof p.iat === "number" && p.exp > now && p.iat <= now + 60_000;
  } catch {
    return false;
  }
}

/** When a valid session token was issued (ms), or null. Call after verifySession. */
export function sessionIssuedAt(token: string | undefined): number | null {
  try {
    const p = JSON.parse(Buffer.from(String(token ?? "").split(".")[0], "base64url").toString("utf8"));
    return typeof p?.iat === "number" ? p.iat : null;
  } catch {
    return null;
  }
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of String(header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

// ─── Redirect target: same-site paths only ───────────────────────────────────

export function safeNext(next: unknown): string {
  const s = typeof next === "string" ? next : "";
  // A path on this site: "/..." but not "//host" or "/\host" (protocol-relative).
  if (!s.startsWith("/") || s.startsWith("//") || s.startsWith("/\\") || /[\r\n]/.test(s)) return "/";
  if (s.startsWith("/login") || s.startsWith("/logout")) return "/";
  return s;
}

// ─── Internal token for the server's calls to itself ────────────────────────

/** The per-process token. Created on first use; worker threads inherit it through process.env. */
export function internalToken(): string {
  if (!process.env.VIZ_INTERNAL_TOKEN) process.env.VIZ_INTERNAL_TOKEN = crypto.randomBytes(32).toString("hex");
  return process.env.VIZ_INTERNAL_TOKEN;
}

/** Headers for a request from this server to itself. Never send them anywhere else. */
export function internalHeaders(): Record<string, string> {
  return { [INTERNAL_HEADER]: internalToken() };
}

function isInternal(req: Request): boolean {
  const got = req.headers[INTERNAL_HEADER];
  const token = process.env.VIZ_INTERNAL_TOKEN;
  if (typeof got !== "string" || !token || got.length !== token.length) return false;
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(token));
}

// ─── Failed-login limiter ────────────────────────────────────────────────────

export class LoginLimiter {
  private fails = new Map<string, number[]>();
  constructor(private max = 20, private windowMs = 15 * 60 * 1000) {}
  private recent(ip: string, now: number): number[] {
    const kept = (this.fails.get(ip) ?? []).filter((t) => now - t < this.windowMs);
    if (kept.length) this.fails.set(ip, kept);
    else this.fails.delete(ip);
    return kept;
  }
  blocked(ip: string, now = Date.now()): boolean {
    return this.recent(ip, now).length >= this.max;
  }
  fail(ip: string, now = Date.now()): void {
    this.fails.set(ip, [...this.recent(ip, now), now]);
    if (this.fails.size > 10_000) this.fails.clear(); // a flood of addresses: start over
  }
  reset(ip: string): void {
    this.fails.delete(ip);
  }
}

/** The client's address as nginx saw it: X-Real-IP, else the last X-Forwarded-For hop, else the socket. */
export function clientAddress(req: Request): string {
  const real = req.headers["x-real-ip"];
  if (typeof real === "string" && real.trim()) return real.trim();
  const xff = req.headers["x-forwarded-for"];
  const hops = (Array.isArray(xff) ? xff.join(",") : String(xff ?? "")).split(",").map((s) => s.trim()).filter(Boolean);
  if (hops.length) return hops[hops.length - 1];
  return req.socket.remoteAddress ?? "unknown";
}

// ─── The login page ──────────────────────────────────────────────────────────

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function loginPage(next: string, error: "" | "wrong" | "limited"): string {
  const msg = error === "wrong" ? "Wrong password. Try again." : error === "limited" ? "Too many tries. Wait 15 minutes and try again." : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Sign in · Project K</title>
<style>
:root{color-scheme:light dark;--bg:#f6f7f9;--card:#fff;--fg:#14171c;--muted:#5d6673;--line:#d6dbe1;--accent:#2563eb;--err:#b42318}
@media (prefers-color-scheme:dark){:root{--bg:#0d1014;--card:#161a20;--fg:#e8ebef;--muted:#9aa4b1;--line:#2a313a;--accent:#5b8def;--err:#f97066}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
form{width:min(340px,92vw);background:var(--card);border:1px solid var(--line);border-radius:10px;padding:28px}
p.brand{font-size:13px;font-weight:600;letter-spacing:.02em;color:var(--accent);margin:0 0 4px}
h1{font-size:18px;margin:0 0 18px}label{display:block;font-size:13px;color:var(--muted);margin-bottom:6px}
input{width:100%;padding:9px 11px;border:1px solid var(--line);border-radius:6px;background:transparent;color:inherit;font:inherit}
input:focus{outline:2px solid var(--accent);outline-offset:1px}
button{margin-top:16px;width:100%;padding:9px;border:0;border-radius:6px;background:var(--accent);color:#fff;font:inherit;font-weight:600;cursor:pointer}
p.err{color:var(--err);font-size:13px;margin:12px 0 0}
</style></head><body>
<form method="post" action="/login">
<p class="brand">Project K</p>
<h1>Sign in</h1>
<label for="password">Password</label>
<input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
<input type="hidden" name="next" value="${escapeHtml(next)}">
<button type="submit">Sign in</button>
${msg ? `<p class="err" role="alert">${escapeHtml(msg)}</p>` : ""}
</form>
<script>
// The browser keeps a page's #/route through the redirect here but never sends it to the
// server: add it to next, so signing in returns to the same view.
(function(){var n=document.querySelector('input[name=next]');if(n&&location.hash&&n.value.indexOf('#')<0)n.value+=location.hash;})();
</script></body></html>`;
}

// ─── Wiring ──────────────────────────────────────────────────────────────────

export interface AuthOptions {
  env?: NodeJS.ProcessEnv;
  log?: (msg: string) => void;
  limiter?: LoginLimiter;
  /** Delay before answering a failed login (slows guessing). */
  failDelayMs?: number;
  /** More paths that pass the gate without the session cookie: a module that checks its own callers (server/mcp). */
  openPaths?: readonly string[];
}

/** What installAuth gives a module with a gate of its own (server/mcp). Without the login only `enabled: false`. */
export interface InstalledAuth {
  enabled: boolean;
  /** Whether the request carries a valid session cookie. */
  loggedIn?: (req: Request) => boolean;
  /** A signing key for `label`, derived like the session's: a new password or session secret changes it. */
  keyFor?: (label: string) => Buffer;
}

/**
 * Registers /healthz, /login, /logout, /api/auth/status and the gate. Call it
 * after the body parsers and before every other route or static handler.
 */
export function installAuth(app: Express, opts: AuthOptions = {}): InstalledAuth {
  const env = opts.env ?? process.env;
  const log = opts.log ?? ((m: string) => console.log(`[auth] ${m}`));
  const limiter = opts.limiter ?? new LoginLimiter();
  const failDelayMs = opts.failDelayMs ?? 400;
  const openPaths = new Set([...OPEN_PATHS, ...(opts.openPaths ?? [])]);
  internalToken();

  app.get("/healthz", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ ok: true });
  });

  const loginHash = String(env.VIZ_LOGIN_HASH ?? "").trim();
  const enabled = isPasswordHash(loginHash);
  if (loginHash && !enabled) log("VIZ_LOGIN_HASH is set but isn't a scrypt hash; login stays OFF");

  if (!enabled) {
    if (env.NODE_ENV === "production") log("no VIZ_LOGIN_HASH: login is OFF, the site is open to anyone who can reach it");
    app.get("/api/auth/status", (_req, res) => res.json({ enabled: false, loggedIn: true }));
    app.get("/login", (_req, res) => res.redirect(302, "/"));
    app.all("/logout", (_req, res) => res.redirect(303, "/"));
    return { enabled: false };
  }

  let secret = String(env.VIZ_SESSION_SECRET ?? "").trim();
  if (secret.length < 32) {
    secret = crypto.randomBytes(32).toString("hex");
    log("VIZ_SESSION_SECRET missing or short: using a random one, so sessions end when the server restarts");
  }
  const key = sessionKey(secret, loginHash);
  const secureCookie = (req: Request) => env.NODE_ENV === "production" || req.secure || req.headers["x-forwarded-proto"] === "https";
  const cookieOpts = (req: Request) => ({ httpOnly: true, sameSite: "lax" as const, secure: secureCookie(req), path: "/" });
  const loggedIn = (req: Request) => verifySession(key, readCookie(req.headers.cookie, SESSION_COOKIE));
  const wantsJson = (req: Request) => req.is("application/json") === "application/json" || /application\/json/.test(String(req.headers.accept ?? ""));

  app.get("/api/auth/status", (req, res) => {
    res.set("Cache-Control", "no-store").json({ enabled: true, loggedIn: loggedIn(req) });
  });

  app.get("/login", (req, res) => {
    const next = safeNext(req.query.next);
    if (loggedIn(req)) return res.redirect(302, next);
    const error = req.query.e === "1" ? "wrong" : req.query.e === "2" ? "limited" : "";
    res.set({ "Cache-Control": "no-store", "X-Frame-Options": "DENY" }).type("html").send(loginPage(next, error));
  });

  app.post("/login", async (req, res) => {
    const ip = clientAddress(req);
    const next = safeNext(req.body?.next);
    const back = (e: "1" | "2") => `/login?e=${e}${next !== "/" ? `&next=${encodeURIComponent(next)}` : ""}`;
    if (limiter.blocked(ip)) {
      log(`login blocked for ${ip}: too many failures`);
      return wantsJson(req) ? res.status(429).json({ ok: false, error: "Too many tries" }) : res.redirect(303, back("2"));
    }
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!password || password.length > 1024 || !verifyPassword(password, loginHash)) {
      limiter.fail(ip);
      log(`failed login from ${ip}`);
      await new Promise((r) => setTimeout(r, failDelayMs));
      return wantsJson(req) ? res.status(401).json({ ok: false, error: "Wrong password" }) : res.redirect(303, back("1"));
    }
    limiter.reset(ip);
    log(`login from ${ip}`);
    res.cookie(SESSION_COOKIE, signSession(key), { ...cookieOpts(req), maxAge: SESSION_MS });
    return wantsJson(req) ? res.json({ ok: true }) : res.redirect(303, next);
  });

  app.all("/logout", (req, res) => {
    res.clearCookie(SESSION_COOKIE, cookieOpts(req));
    res.redirect(303, "/login");
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (openPaths.has(req.path) || isInternal(req)) return next();
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    if (verifySession(key, token)) {
      // In use: keep it signed in (the phone app stays signed in while used).
      const iat = sessionIssuedAt(token);
      if (iat !== null && Date.now() - iat > RENEW_AFTER_MS) {
        res.cookie(SESSION_COOKIE, signSession(key), { ...cookieOpts(req), maxAge: SESSION_MS });
      }
      return next();
    }
    res.setHeader(LOGIN_REQUIRED_HEADER, "1");
    res.setHeader("Cache-Control", "no-store");
    if (req.path.startsWith("/api/")) return res.status(401).json({ error: "Login required" });
    if (req.method === "GET" && /text\/html/.test(String(req.headers.accept ?? ""))) {
      return res.redirect(302, `/login?next=${encodeURIComponent(req.originalUrl)}`);
    }
    return res.status(401).type("text/plain").send("Login required");
  });

  log("login is ON");
  return {
    enabled: true,
    loggedIn,
    keyFor: (label: string) => crypto.createHmac("sha256", secret).update(`${label}:${loginHash}`).digest(),
  };
}
