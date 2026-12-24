// What a check run in CI may print. The repository is public, so every workflow log is: counts, kinds, dates and fixed
// public symbols (indices, FX rates, crypto, the tickers a script names itself), never a listing's ticker from the data,
// a company, portfolio, alert, basket or tag name, a condition, a saved key or a webhook.
// SHOW_NAMES=1 (never set in CI) prints them, for a run on your own machine.
// Plain TypeScript with erasable types only: the .mjs checks import it under Node's type stripping, the .ts ones
// under tsx.

export const SHOW_NAMES = process.env.SHOW_NAMES === "1";

/** A list: its length, or with SHOW_NAMES its first n items. */
export function names(xs: Iterable<unknown>, n = 12): string {
  const a = [...xs].map(String);
  if (!SHOW_NAMES) return `${a.length}`;
  return a.length > n ? `${a.slice(0, n).join(", ")} … (+${a.length - n})` : a.join(", ");
}

/** A value that may hold a name (a banner, a label, a page's text): itself with SHOW_NAMES, else "…". */
export function hidden(v: unknown): string {
  return SHOW_NAMES ? String(v ?? "") : "…";
}

const ACRONYMS = new Set([
  "HTTP", "HTTPS", "GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "FMP", "API", "URL", "UTC", "JSON", "SQL", "TCP",
  "DNS", "TLS", "SSL", "SSE", "OK", "NAN", "DB", "GRPC", "RPC", "EOF", "OHLC", "OHLCV", "FX", "ADV", "EV", "FY", "LTM",
  "NTM", "SI", "FINRA", "CSV", "ET", "AM", "PM", "UI", "ID", "CDP", "WASM",
]);

/** An error or a message from the app with what may name something taken out: anything in quotes, and every word
 *  in capitals or with a listing's suffix (a ticker's shape) but common acronyms. Cut to `max` characters first. */
export function scrub(s: unknown, max = 160): string {
  const t = String(s ?? "").slice(0, max);
  if (SHOW_NAMES) return t;
  return t
    .replace(/"[^"]*"|'[^']*'|“[^”]*”/g, '"…"')
    .replace(/\^?\b[A-Z][A-Z0-9]{0,6}(?:[.\-=/][A-Z0-9]{1,4})*\b/g, (w) => (ACRONYMS.has(w) ? w : "…"));
}

/** A URL or a request ("POST /api/x/Y?z", "404 /api/x/Y"): its method or status and route words only
 *  ("POST /api/chart-bars/…"), no query.
 *  A route word starts with a small letter (a ticker, a key or an id doesn't). */
export function route(u: unknown): string {
  const s = String(u ?? "");
  if (SHOW_NAMES) return s;
  const m = /^([A-Z]+|\d{3})\s+(.*)$/.exec(s);
  const [method, rest] = m ? [`${m[1]} `, m[2]] : ["", s];
  let p = rest.split("?")[0];
  try { p = new URL(rest, "http://x").pathname; } catch { /* a bare path */ }
  return method + p.split("/").map((seg) => (seg === "" || /^[a-z][a-zA-Z0-9-]*$/.test(seg) ? seg : "…")).join("/");
}

/** The numbers in a page's text, without its words: a coverage line's counts, without the names it lists. */
export function numbersOf(text: unknown, n = 16): string {
  if (SHOW_NAMES) return String(text ?? "");
  return (String(text ?? "").match(/\d[\d,.]*%?/g) ?? []).slice(0, n).join(" ");
}

/** JSON for a log line: every string under a key that can carry a name or a message (error, message, reason, why,
 *  note, text, coverage, missing, banner, label, name, ticker, symbol) scrubbed, and lists under them counted. */
export function safeJson(v: unknown): string {
  if (SHOW_NAMES) return JSON.stringify(v);
  const KEY = /error|message|reason|why|note|text|coverage|missing|banner|label|name|ticker|symbol|detail/i;
  return JSON.stringify(v, (k, x) => {
    if (!k || !KEY.test(k)) return x;
    if (typeof x === "string") return scrub(x);
    if (Array.isArray(x)) return `${x.length} items`;
    return x;
  });
}
