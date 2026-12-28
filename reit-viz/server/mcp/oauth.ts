// The MCP connector's sign-in (docs/mcp-connector.md §3): a small OAuth 2.1 authorization server for the one
// resource this server has, POST /mcp.
//
// - A client registers itself (RFC 7591). Nothing is stored for it: its client_id is a signed note of the redirect
//   addresses it registered, and only Claude's callback addresses and loopback ones are taken (REDIRECTS).
// - /mcp/authorize is behind the site login (server/auth.ts), so the person approving is signed in to viz. They see
//   who is asking and where the answer goes, and press Allow.
// - The code, the access token (an hour) and the refresh token (90 days from its last use) are signed notes too
//   (<payload>.<hmac>, as the session cookie is). The key comes from the login's password hash and session secret:
//   a new password ends every connection.
// - One file, data/mcp-grants.json, holds a line per approval (the grant): which client, when, and the refresh
//   token it currently accepts. A refresh rotates it; a refresh token used after it was replaced ends the grant
//   (OAuth 2.1 §4.3.1), except in the two minutes after the rotation, when a client that asked twice at once gets
//   the current one again. Revoking a grant (POST /api/mcp/connections/:id/revoke, or the client's own /mcp/revoke)
//   ends its tokens at once.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Request, Response } from "express";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import type { AuthorizationParams, OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { OAuthClientInformationFull, OAuthTokenRevocationRequest, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import {
  AccessDeniedError, InvalidClientMetadataError, InvalidGrantError, InvalidTargetError, InvalidTokenError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";

export const SCOPE = "viz:read";
/** Every tool that changes something (alerts, nightly screens, the Book and the saved lists: the `writes` tools):
 *  asked for by the client, and given only when the person ticks it on the consent page, which says what it covers. */
export const WRITE_SCOPE = "viz:write";
export const SCOPES = [SCOPE, WRITE_SCOPE];
export const ACCESS_S = 60 * 60;
export const REFRESH_S = 90 * 24 * 60 * 60;
export const CODE_S = 120;
export const PENDING_S = 10 * 60;
/** After a rotation, how long the replaced refresh token still gets the current one (two requests at once). */
export const ROTATION_GRACE_S = 120;
export const MAX_GRANTS = 50;

// ─── Signed notes: <payload b64url>.<hmac b64url> ────────────────────────────

type Kind = "client" | "pending" | "code" | "access" | "refresh";

export function sign(key: Buffer, kind: Kind, body: Record<string, unknown>): string {
  const payload = Buffer.from(JSON.stringify({ k: kind, ...body })).toString("base64url");
  return `${payload}.${crypto.createHmac("sha256", key).update(payload).digest("base64url")}`;
}

/** The note's body when its signature and kind are right and it hasn't expired (`x`, seconds); else null. */
export function unsign<T extends Record<string, unknown>>(key: Buffer, kind: Kind, token: unknown, nowS: number): T | null {
  if (typeof token !== "string" || token.length > 8192) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;
  const payload = token.slice(0, dot);
  const mac = Buffer.from(token.slice(dot + 1), "base64url");
  const want = crypto.createHmac("sha256", key).update(payload).digest();
  if (mac.length !== want.length || !crypto.timingSafeEqual(mac, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (p?.k !== kind) return null;
    if (p.x !== undefined && !(typeof p.x === "number" && p.x > nowS)) return null;
    return p as T;
  } catch {
    return null;
  }
}

// ─── Where a client may be sent back to ──────────────────────────────────────

/** Claude's callback addresses (claude.com/docs/connectors/building/authentication, "Callback URLs"). */
export const CLAUDE_REDIRECTS = ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"];
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Claude's callbacks, a loopback address (Claude Code, the MCP Inspector: RFC 8252), or one named in MCP_REDIRECT_URIS. */
export function redirectAllowed(uri: string, extra: readonly string[] = []): boolean {
  if (CLAUDE_REDIRECTS.includes(uri) || extra.includes(uri)) return true;
  try {
    const u = new URL(uri);
    return u.protocol === "http:" && LOOPBACK.has(u.hostname) && !u.username && !u.hash;
  } catch {
    return false;
  }
}

// ─── Grants: data/mcp-grants.json ────────────────────────────────────────────

export interface Grant {
  id: string;
  clientId: string;
  clientName: string;
  /** The resource the tokens are for (this server's /mcp address as the client knows it). */
  resource: string;
  createdAt: string;
  lastUsedAt: string;
  /** The refresh token it accepts now, the one it replaced, and when (seconds). */
  rt: string;
  rtExp: number;
  prevRt?: string;
  rotatedAt?: number;
  revokedAt?: string;
  /** What the person allowed; a grant from before WRITE_SCOPE existed has none, and reads only. */
  scopes?: string[];
}
const scopesOf = (g: Grant): string[] => (g.scopes?.length ? g.scopes : [SCOPE]);

export class GrantStore {
  private grants: Map<string, Grant> | null = null;
  constructor(readonly file: string) {}

  private load(): Map<string, Grant> {
    if (this.grants) return this.grants;
    const m = new Map<string, Grant>();
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8"));
      for (const g of Array.isArray(raw?.grants) ? raw.grants : []) {
        if (g && typeof g.id === "string" && typeof g.rt === "string") m.set(g.id, g as Grant);
      }
    } catch { /* no file yet, or unreadable: no grants */ }
    return (this.grants = m);
  }

  private save(): void {
    const m = this.load();
    // Keep the newest MAX_GRANTS, dropping revoked ones first.
    if (m.size > MAX_GRANTS) {
      const byAge = [...m.values()].sort((a, b) => Number(!!b.revokedAt) - Number(!!a.revokedAt) || a.lastUsedAt.localeCompare(b.lastUsedAt));
      for (const g of byAge.slice(0, m.size - MAX_GRANTS)) m.delete(g.id);
    }
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, grants: [...m.values()] }, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  get(id: string): Grant | undefined { return this.load().get(id); }
  live(id: string): Grant | undefined { const g = this.get(id); return g && !g.revokedAt ? g : undefined; }
  list(): Grant[] { return [...this.load().values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)); }
  put(g: Grant): void { this.load().set(g.id, g); this.save(); }
  revoke(id: string, now = new Date()): boolean {
    const g = this.live(id);
    if (!g) return false;
    g.revokedAt = now.toISOString();
    this.save();
    return true;
  }
}

// ─── The provider the SDK's handlers call ────────────────────────────────────

interface ClientNote { u: string[]; n: string; i: number; r?: string }
/** `w`: the client asked for WRITE_SCOPE (pending), and the person ticked it (code). */
interface PendingNote { c: string; r: string; h: string; s?: string; o: string; x: number; w?: 1 }
interface CodeNote { j: string; c: string; r: string; h: string; o: string; x: number; w?: 1 }
interface AccessNote { g: string; c: string; o: string; x: number }
interface RefreshNote { g: string; c: string; j: string; o: string; x: number }

export interface OAuthDeps {
  key: Buffer;
  grants: GrantStore;
  /** This server's /mcp address as the request reached it (https://host/mcp): the tokens' audience. */
  resourceOf: (req: Request) => string;
  extraRedirects?: readonly string[];
  now?: () => number;
  log?: (msg: string) => void;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const sameResource = (a: string, b: string) => a.replace(/#.*$/, "").replace(/\/$/, "") === b.replace(/#.*$/, "").replace(/\/$/, "");

export function consentPage(o: { clientName: string; redirectHost: string; loopback: boolean; request: string; asksWrite?: boolean }): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Connect · Project K</title>
<style>
:root{color-scheme:light dark;--bg:#f6f7f9;--card:#fff;--fg:#14171c;--muted:#5d6673;--line:#d6dbe1;--accent:#2563eb;--warn:#b54708}
@media (prefers-color-scheme:dark){:root{--bg:#0d1014;--card:#161a20;--fg:#e8ebef;--muted:#9aa4b1;--line:#2a313a;--accent:#5b8def;--warn:#fdb022}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
form{width:min(400px,92vw);background:var(--card);border:1px solid var(--line);border-radius:10px;padding:28px}
p.brand{font-size:13px;font-weight:600;letter-spacing:.02em;color:var(--accent);margin:0 0 4px}
h1{font-size:18px;margin:0 0 14px}p{margin:0 0 12px}ul{margin:0 0 14px;padding-left:20px}
.muted{color:var(--muted);font-size:13px}.warn{color:var(--warn);font-size:13px}code{font-size:13px;word-break:break-all}
.row{display:flex;gap:10px;margin-top:18px}
label.opt{display:flex;gap:8px;align-items:flex-start;margin:0 0 12px;padding:10px;border:1px solid var(--line);border-radius:6px}
label.opt input{margin-top:4px}
button{flex:1;padding:9px;border-radius:6px;font:inherit;font-weight:600;cursor:pointer;border:1px solid var(--line);background:transparent;color:inherit}
button.go{border:0;background:var(--accent);color:#fff}
</style></head><body>
<form method="post" action="/mcp/authorize/decision">
<p class="brand">Project K</p>
<h1>Let ${escapeHtml(o.clientName)} use this site?</h1>
<p>It will be able to read what you can see here:</p>
<ul><li>prices, charts and indicator readings</li><li>valuation metrics and their history</li><li>the lists, ranks and screens the site has saved</li></ul>
<p class="muted">${o.asksWrite ? "Unless you tick the box below, it" : "It"} can't change or delete what you've saved, send messages, or create alerts. Asking for a stock the site has no prices for yet makes the site start keeping them, as opening its chart does.</p>
${o.asksWrite ? `<label class="opt"><input type="checkbox" name="write" value="1"><span>Also let it <b>make changes</b>: create, edit, pause and delete alerts; save, switch off and delete nightly screens; add or remove names in your Book and saved lists, and make, rename, delete or merge a list; save, change or remove a Daily Ranks list; mark the Inbox or the nightly screens' finds read, or star an alert; make, change, move or delete an Inbox channel, and change which alerts go to it; set which way a signal is read; start the site's own scheduled runs now (ranks, nightly screens, Chart says); and save what you'd save on the pages: a tag or a classification on a name (or a tag column renamed or deleted), a note on a chart (or one changed or removed), a chart saved to My Charts (or one renamed or deleted), a view on Charts' view menu (or one deleted), a saved workspace renamed, filed in a folder or deleted (or a folder renamed or cleared), a chart wall made from a list or a group (or its settings changed, its tiles arranged by hand, the indicators its tiles draw set, or one deleted), names hidden from the lists, a snapshot of the Book (or one restored as the Book, or deleted), your own order on Weekly Ranks (and its pins and ties), a Pair Rank composite of judges or a judge of your own from its judge builder (or one deleted), a Scanner template or preset, a ranking template, a Stock Screener preset, a template on a Research page's Templates bar, a screen on the Universal Hit-Rate screener's Saved screens, a Pullback in trend setup, a list of series on Correlation's Matrix tab or a template on its Pairwise tab (or one deleted), a new Setups log (or one paused, renamed or deleted). Alerts it creates are checked like your own and post to your Inbox and Discord when they fire. It can't change anything else.</span></label>` : ""}
<p class="muted">After you allow it, you go back to <code>${escapeHtml(o.redirectHost)}</code>.</p>
${o.loopback ? `<p class="warn">That address is on this computer. Allow it only if you started this from a program you run here.</p>` : ""}
<input type="hidden" name="request" value="${escapeHtml(o.request)}">
<div class="row"><button type="submit" name="decision" value="deny">Cancel</button><button class="go" type="submit" name="decision" value="allow">Allow</button></div>
</form></body></html>`;
}

export class VizOAuth implements OAuthServerProvider {
  private usedCodes = new Map<string, number>();
  private readonly now: () => number;
  private readonly log: (m: string) => void;
  constructor(private readonly d: OAuthDeps) {
    this.now = d.now ?? (() => Math.floor(Date.now() / 1000));
    this.log = d.log ?? (() => {});
  }

  readonly clientsStore: OAuthRegisteredClientsStore = {
    getClient: (clientId: string) => {
      const n = unsign<ClientNote & Record<string, unknown>>(this.d.key, "client", clientId, this.now());
      if (!n || !Array.isArray(n.u)) return undefined;
      return this.clientInfo(clientId, n);
    },
    registerClient: (client) => {
      const uris = client.redirect_uris.map(String);
      if (!uris.length || uris.length > 5) throw new InvalidClientMetadataError("redirect_uris: one to five addresses");
      const refused = uris.filter((u) => !redirectAllowed(u, this.d.extraRedirects));
      if (refused.length) {
        throw new InvalidClientMetadataError(`redirect_uris not accepted here: ${refused.join(", ")}`);
      }
      // `r`: two registrations of the same addresses in the same second are still two clients.
      const note: ClientNote = { u: uris, n: String(client.client_name ?? "An MCP client").slice(0, 60), i: this.now(), r: crypto.randomBytes(6).toString("base64url") };
      return this.clientInfo(sign(this.d.key, "client", { ...note }), note);
    },
  };

  private clientInfo(clientId: string, n: ClientNote): OAuthClientInformationFull {
    return {
      client_id: clientId,
      client_id_issued_at: n.i,
      client_name: n.n,
      redirect_uris: n.u,
      // Every client is a public one: PKCE proves the code is its own, and no secret is kept.
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      scope: SCOPES.join(" "),
    };
  }

  /** GET /mcp/authorize, already validated by the SDK and behind the site login: the consent page. */
  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    const own = this.d.resourceOf(res.req);
    if (params.resource && !sameResource(params.resource.href, own)) throw new InvalidTargetError(`this server's resource is ${own}`);
    const pending: PendingNote = {
      c: client.client_id, r: params.redirectUri, h: params.codeChallenge, s: params.state, o: own, x: this.now() + PENDING_S,
      ...(params.scopes?.includes(WRITE_SCOPE) ? { w: 1 as const } : {}),
    };
    const to = new URL(params.redirectUri);
    res
      .set({
        "Cache-Control": "no-store",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      })
      .type("html")
      .send(consentPage({
        clientName: client.client_name ?? "An MCP client",
        redirectHost: to.host,
        loopback: LOOPBACK.has(to.hostname),
        request: sign(this.d.key, "pending", { ...pending }),
        asksWrite: pending.w === 1,
      }));
  }

  /** POST /mcp/authorize/decision (behind the site login): where the browser goes next, or null for a stale form. */
  decide(request: unknown, decision: unknown, write?: unknown): string | null {
    const p = unsign<PendingNote & Record<string, unknown>>(this.d.key, "pending", request, this.now());
    if (!p || !this.clientsStore.getClient(p.c)) return null;
    const to = new URL(p.r);
    if (p.s) to.searchParams.set("state", p.s);
    if (decision !== "allow") {
      const e = new AccessDeniedError("the request was cancelled");
      to.searchParams.set("error", e.errorCode);
      to.searchParams.set("error_description", e.message);
      return to.href;
    }
    const code: CodeNote = {
      j: crypto.randomBytes(16).toString("base64url"), c: p.c, r: p.r, h: p.h, o: p.o, x: this.now() + CODE_S,
      // Only what was both asked for and ticked.
      ...(p.w === 1 && write === "1" ? { w: 1 as const } : {}),
    };
    to.searchParams.set("code", sign(this.d.key, "code", { ...code }));
    return to.href;
  }

  private code(client: OAuthClientInformationFull, authorizationCode: string): CodeNote {
    const c = unsign<CodeNote & Record<string, unknown>>(this.d.key, "code", authorizationCode, this.now());
    if (!c || c.c !== client.client_id) throw new InvalidGrantError("the authorization code is invalid or has expired");
    return c;
  }

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, authorizationCode: string): Promise<string> {
    return this.code(client, authorizationCode).h;
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull, authorizationCode: string, _codeVerifier?: string, redirectUri?: string, resource?: URL,
  ): Promise<OAuthTokens> {
    const c = this.code(client, authorizationCode);
    const now = this.now();
    for (const [j, x] of this.usedCodes) if (x <= now) this.usedCodes.delete(j);
    const grantId = `g_${c.j}`;
    if (this.usedCodes.has(c.j)) {
      // A code presented twice: whoever holds the tokens it gave may not be the client (OAuth 2.1 §4.1.3).
      this.d.grants.revoke(grantId);
      this.log(`authorization code used twice: grant ${grantId} ended`);
      throw new InvalidGrantError("the authorization code was already used");
    }
    if (redirectUri !== undefined && redirectUri !== c.r) throw new InvalidGrantError("redirect_uri doesn't match the authorization request");
    if (resource && !sameResource(resource.href, c.o)) throw new InvalidTargetError(`the code is for ${c.o}`);
    this.usedCodes.set(c.j, c.x);
    const at = new Date(now * 1000).toISOString();
    const grant: Grant = {
      id: grantId, clientId: client.client_id, clientName: client.client_name ?? "An MCP client", resource: c.o,
      createdAt: at, lastUsedAt: at, rt: "", rtExp: 0, scopes: c.w === 1 ? [...SCOPES] : [SCOPE],
    };
    this.log(`connected: ${grant.clientName} (grant ${grant.id}${c.w === 1 ? ", may make changes" : ""})`);
    return this.issue(grant, true);
  }

  private issue(g: Grant, rotate: boolean): OAuthTokens {
    const now = this.now();
    if (rotate) {
      g.prevRt = g.rt || undefined;
      g.rotatedAt = now;
      g.rt = crypto.randomBytes(16).toString("base64url");
      g.rtExp = now + REFRESH_S;
    }
    g.lastUsedAt = new Date(now * 1000).toISOString();
    this.d.grants.put(g);
    const access: AccessNote = { g: g.id, c: g.clientId, o: g.resource, x: now + ACCESS_S };
    const refresh: RefreshNote = { g: g.id, c: g.clientId, j: g.rt, o: g.resource, x: g.rtExp };
    return {
      access_token: sign(this.d.key, "access", { ...access }),
      token_type: "Bearer",
      expires_in: ACCESS_S,
      refresh_token: sign(this.d.key, "refresh", { ...refresh }),
      scope: scopesOf(g).join(" "),
    };
  }

  async exchangeRefreshToken(client: OAuthClientInformationFull, refreshToken: string, _scopes?: string[], resource?: URL): Promise<OAuthTokens> {
    const r = unsign<RefreshNote & Record<string, unknown>>(this.d.key, "refresh", refreshToken, this.now());
    const g = r && r.c === client.client_id ? this.d.grants.live(r.g) : undefined;
    if (!r || !g) throw new InvalidGrantError("the refresh token is invalid, expired or revoked");
    if (resource && !sameResource(resource.href, g.resource)) throw new InvalidTargetError(`the token is for ${g.resource}`);
    if (r.j === g.rt) return this.issue(g, true);
    if (r.j === g.prevRt && g.rotatedAt !== undefined && this.now() - g.rotatedAt <= ROTATION_GRACE_S) return this.issue(g, false);
    this.d.grants.revoke(g.id);
    this.log(`a replaced refresh token was used again: grant ${g.id} ended`);
    throw new InvalidGrantError("the refresh token was already replaced");
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const a = unsign<AccessNote & Record<string, unknown>>(this.d.key, "access", token, this.now());
    const g = a ? this.d.grants.live(a.g) : undefined;
    if (!a || !g) throw new InvalidTokenError("the access token is invalid, expired or revoked");
    return { token, clientId: a.c, scopes: scopesOf(g), expiresAt: a.x, resource: new URL(a.o), extra: { grant: a.g } };
  }

  async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest): Promise<void> {
    const now = this.now();
    const note = unsign<{ g: string; c: string }>(this.d.key, "refresh", request.token, now)
      ?? unsign<{ g: string; c: string }>(this.d.key, "access", request.token, now);
    if (note && note.c === client.client_id && this.d.grants.revoke(note.g)) this.log(`disconnected by the client: grant ${note.g}`);
  }
}
