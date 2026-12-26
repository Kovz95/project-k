// Sending one push notification (docs/phone-app-plan.md §5): web-push builds
// the request (aes128gcm payload encryption, VAPID JWT), and fetch sends it.
//
// Keys: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY from viz's .env when both are
// set, else generated once into data/push-vapid.json. A new key pair makes
// every existing subscription stale (the browser signed up with the old public
// key), so the file is never rewritten once it exists.
import fs from "node:fs";
import path from "node:path";
import webpush from "web-push";
import { pushDir, type PushKeys } from "./store";

export type VapidKeys = { publicKey: string; privateKey: string; subject: string };

/** Apple rejects a localhost subject; the site's own address is accepted. */
const DEFAULT_SUBJECT = "https://stockalertappkovich.com";

let cached: VapidKeys | null = null;

export function vapidKeys(env: NodeJS.ProcessEnv = process.env): VapidKeys {
  if (cached) return cached;
  const subject = String(env.VAPID_SUBJECT ?? "").trim() || DEFAULT_SUBJECT;
  const pub = String(env.VAPID_PUBLIC_KEY ?? "").trim();
  const priv = String(env.VAPID_PRIVATE_KEY ?? "").trim();
  if (pub && priv) {
    cached = { publicKey: pub, privateKey: priv, subject };
    return cached;
  }
  const file = path.join(pushDir(), "push-vapid.json");
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    if (typeof saved?.publicKey === "string" && typeof saved?.privateKey === "string") {
      cached = { publicKey: saved.publicKey, privateKey: saved.privateKey, subject };
      return cached;
    }
  } catch {
    // none yet
  }
  const keys = webpush.generateVAPIDKeys();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // wx: never overwrite a key pair another process just wrote.
  try {
    fs.writeFileSync(file, JSON.stringify({ ...keys, createdAt: new Date().toISOString() }, null, 1), { flag: "wx", mode: 0o600 });
    cached = { ...keys, subject };
  } catch {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    cached = { publicKey: saved.publicKey, privateKey: saved.privateKey, subject };
  }
  return cached;
}

/** For tests: forget the loaded keys. */
export function resetVapidKeys(): void {
  cached = null;
}

// ─── Endpoints ───────────────────────────────────────────────────────────────

/** The browsers' push services. A subscription elsewhere is refused, so the
 *  server never posts to an address of someone's choosing. */
const PUSH_HOSTS = [/^web\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];

/** Why an endpoint is refused, or null if it's fine. VIZ_PUSH_ALLOW_LOCAL=1 also allows http://127.0.0.1 (tests). */
export function endpointProblem(endpoint: unknown, env: NodeJS.ProcessEnv = process.env): string | null {
  if (typeof endpoint !== "string" || endpoint.length > 2048) return "The subscription has no endpoint";
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return "The subscription's endpoint isn't a URL";
  }
  if (env.VIZ_PUSH_ALLOW_LOCAL === "1" && url.protocol === "http:" && url.hostname === "127.0.0.1") return null;
  if (url.protocol !== "https:") return "The subscription's endpoint isn't https";
  if (!PUSH_HOSTS.some((re) => re.test(url.hostname))) return `${url.hostname} isn't a known push service`;
  return null;
}

/** Why a subscription's keys can't be encrypted to, or null: web-push builds a request with them. */
export function keysProblem(target: PushTarget): string | null {
  if (typeof target.keys?.p256dh !== "string" || typeof target.keys?.auth !== "string") return "The subscription has no keys";
  try {
    pushRequest(target, { check: true });
    return null;
  } catch (e) {
    return `The subscription's keys don't work: ${e instanceof Error ? e.message : String(e)}`;
  }
}

// ─── Sending ─────────────────────────────────────────────────────────────────

/** Alerts are stale after half a day: a phone off longer doesn't get them. */
export const PUSH_TTL_S = 12 * 60 * 60;

export type PushTarget = { endpoint: string; keys: PushKeys };

export type SendResult =
  | { ok: true; status: number }
  /** gone: the subscription has ended (404/410); delete the device. */
  | { ok: false; status: number; gone: boolean; error: string };

export type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; body?: Uint8Array; signal?: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;

/** The HTTP request for one push: method, headers, encrypted body. */
export function pushRequest(target: PushTarget, payload: unknown, keys: VapidKeys = vapidKeys()) {
  const details = webpush.generateRequestDetails({ endpoint: target.endpoint, keys: target.keys }, JSON.stringify(payload), {
    vapidDetails: { subject: keys.subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
    TTL: PUSH_TTL_S,
    urgency: "high",
    contentEncoding: "aes128gcm",
  });
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(details.headers ?? {})) headers[k] = String(v);
  return { method: details.method, endpoint: details.endpoint, headers, body: details.body as Buffer | null };
}

export async function sendPush(target: PushTarget, payload: unknown, opts: { fetchFn?: FetchFn; keys?: VapidKeys; timeoutMs?: number } = {}): Promise<SendResult> {
  const problem = endpointProblem(target.endpoint);
  if (problem) return { ok: false, status: 0, gone: false, error: problem };
  const fetchFn: FetchFn = opts.fetchFn ?? ((url, init) => fetch(url, init));
  let req: ReturnType<typeof pushRequest>;
  try {
    req = pushRequest(target, payload, opts.keys);
  } catch (e) {
    // Not "gone": it may be our VAPID setup rather than this device's keys,
    // which subscribePush checks (keysProblem) before storing them.
    return { ok: false, status: 0, gone: false, error: e instanceof Error ? e.message : String(e) };
  }
  // Content-Length is fetch's to set.
  delete req.headers["Content-Length"];
  try {
    const res = await fetchFn(req.endpoint, {
      method: req.method,
      headers: req.headers,
      body: req.body ? new Uint8Array(req.body) : undefined,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
    });
    if (res.status >= 200 && res.status < 300) return { ok: true, status: res.status };
    const text = (await res.text().catch(() => "")).slice(0, 300);
    // Apple answers {"reason":"BadJwtToken"}; FCM a sentence.
    let reason = text;
    try {
      reason = JSON.parse(text)?.reason ?? text;
    } catch {
      // plain text
    }
    return { ok: false, status: res.status, gone: res.status === 404 || res.status === 410, error: `${res.status}${reason ? ` ${reason}` : ""}` };
  } catch (e) {
    return { ok: false, status: 0, gone: false, error: e instanceof Error ? e.message : String(e) };
  }
}
