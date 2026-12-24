// Every viz page in both clocks (docs/clock-format-plan.md §7): no time written
// the other way. In 24-hour there is no "9:40 PM"; in 12-hour no hour from 13 to
// 23 ("21:40"). Pages open with ?tz= and ?clock=, which save nothing. The Stock
// Alerts section is left to verify-stock-alerts.mjs, which sweeps its pages too.
//
//   node scripts/clock-sweep.mjs [vizBase]        (default http://localhost:5001)
//   VIZ_PASSWORD signs in when the site login is on; CI runs it from
//   .github/workflows/verify-prod.yml (what=clock). CHROME_PATH, PUPPETEER_DIR and
//   VERIFY_OUT as for the checker. CLOCK_ROUTES=/market-hours,/charts limits it.
//
// Read-only: every non-GET /api call is refused except known reads, and
// /api/kv and /api/workspaces are compared before and after.
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
import { names, route } from "./ci-redact.ts";
const require = createRequire(process.env.PUPPETEER_DIR || "C:/Users/NickK/AppData/Roaming/npm/node_modules/");
const puppeteer = require("puppeteer-core");

const BASE = (process.argv[2] || "http://localhost:5001").replace(/\/$/, "");
const OUT = process.env.VERIFY_OUT || path.join(os.tmpdir(), "clock-sweep");
fs.mkdirSync(OUT, { recursive: true });
/** Far from the machine running it, so a time left in the device's zone shows. */
const ZONE = process.env.CLOCK_ZONE || "Asia/Tokyo";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function settle(page, maxMs = 20000) {
  const look = () => page.evaluate(() => `${document.body.innerText.length}|${document.querySelectorAll('.animate-spin, [aria-busy="true"]').length}`).catch(() => "");
  let last = "", same = 0;
  for (const end = Date.now() + maxMs; Date.now() < end; ) {
    await sleep(500);
    const now = await look();
    same = now === last && now.endsWith("|0") ? same + 1 : 0;
    if (same >= 3) return;
    last = now;
  }
}

// ── the pages: every route App.tsx declares, without parameters ──
const app = fs.readFileSync(path.join(import.meta.dirname, "../client/src/App.tsx"), "utf8");
const ROUTES = process.env.CLOCK_ROUTES?.split(",") ?? [
  ...new Set([...app.matchAll(/path="(\/[^"]*)"/g)].map((m) => m[1]).filter((r) => !r.includes(":") && !r.startsWith("/stock-alerts"))),
];

// ── what counts as a time written the other way ──
const OTHER_WAY = {
  "24h": /\b\d{1,2}:\d{2}(?::\d{2})?\s?(?:AM|PM)\b/g,
  "12h": /(?<![:\d])(?:1[3-9]|2[0-3]):[0-5]\d\b/g,
};

// ── sign in, when the login is on ──
const SESSION = await (async () => {
  const st = await fetch(`${BASE}/api/auth/status`).then((r) => (r.ok ? r.json() : null), () => null);
  if (!st?.enabled) return "";
  if (!process.env.VIZ_PASSWORD) {
    console.error(`${BASE} has the login on: set VIZ_PASSWORD.`);
    process.exit(2);
  }
  const r = await fetch(`${BASE}/login`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ password: process.env.VIZ_PASSWORD }) });
  const c = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session="));
  if (!r.ok || !c) {
    console.error(`sign-in to ${BASE} failed: HTTP ${r.status}`);
    process.exit(2);
  }
  return c.slice("viz_session=".length);
})();
const headers = SESSION ? { cookie: `viz_session=${SESSION}` } : {};

/** "key@updatedAt" of every saved setting and workspace, to compare before and after. */
async function stores() {
  const get = (p) => fetch(`${BASE}${p}`, { headers }).then((r) => (r.ok ? r.json() : null), () => null);
  const [kv, ws] = await Promise.all([get("/api/kv"), get("/api/workspaces")]);
  const rows = (x) => (Array.isArray(x) ? x : Array.isArray(x?.items) ? x.items : Array.isArray(x?.prefs) ? x.prefs : []);
  return [...rows(kv).map((r) => `kv ${r.key}@${r.updatedAt ?? r.updated_at ?? ""}`), ...rows(ws).map((r) => `ws ${r.id}@${r.updatedAt ?? r.updated_at ?? ""}`)].sort();
}

// POSTs that only read.
const READ_POST = /\/api\/sa\/[^/]+\/(get|list|search)[A-Za-z0-9]*$|\/api\/(yahoo-prices\/(bars|closes)|basket\/(series|coverage|ohlc|weights)|batch-[^/?]+|liquidity\/adv|quotes\/live)\b/;

const before = await stores();
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: true,
  args: ["--no-sandbox", "--window-size=1600,1000"],
  defaultViewport: { width: 1600, height: 1000 },
});
const refused = [];
const results = [];
try {
  const page = await browser.newPage();
  if (SESSION) {
    const u = new URL(BASE);
    await page.setCookie({ name: "viz_session", value: SESSION, domain: u.hostname, path: "/", httpOnly: true, secure: u.protocol === "https:", sameSite: "Lax" });
  }
  const cdp = await page.createCDPSession();
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/*", requestStage: "Request" }] });
  cdp.on("Fetch.requestPaused", ({ requestId, request }) => {
    const ok = request.method === "GET" || request.method === "HEAD" || (request.method === "POST" && READ_POST.test(request.url.split("?")[0]));
    if (ok) return cdp.send("Fetch.continueRequest", { requestId }).catch(() => {});
    refused.push(`${request.method} ${request.url.replace(BASE, "")}`);
    return cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }).catch(() => {});
  });
  let errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message ?? e).slice(0, 160)));

  for (const clock of ["24h", "12h"]) {
    for (const route of ROUTES) {
      errors = [];
      await page.goto(`${BASE}/?tz=${ZONE}&clock=${clock}#${route}`, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
      // The network is never quiet on prod (live streams, polling), so wait until the
      // page's text has stopped changing for 1.5 s with no spinner showing (at most 20 s).
      await settle(page);
      const seen = await page.evaluate(() => ({
        text: document.body.innerText,
        clock: document.querySelector('[data-testid="time-zone-nav"]')?.getAttribute("data-clock") ?? "",
      }));
      const wrong = [...new Set(seen.text.match(OTHER_WAY[clock]) ?? [])];
      const right = (seen.text.match(OTHER_WAY[clock === "24h" ? "12h" : "24h"]) ?? []).length; // only a rough count of times shown
      results.push({ clock, route, wrong, right, topBar: seen.clock, errors });
      const ok = wrong.length === 0 && seen.clock === clock && errors.length === 0;
      console.log(`${ok ? "ok  " : "FAIL"} ${clock} ${route}${wrong.length ? ` · written the other way: ${wrong.slice(0, 4).join(", ")}` : ""}${seen.clock !== clock ? ` · top bar says "${seen.clock}"` : ""}${errors.length ? ` · page error: ${errors[0]}` : ""}`);
      if (!ok) await page.screenshot({ path: path.join(OUT, `${clock}-${route.replace(/[^\w]+/g, "_") || "home"}.png`) });
    }
  }
} finally {
  await browser.close();
}

const after = await stores();
const changed = [...after.filter((x) => !before.includes(x)), ...before.filter((x) => !after.includes(x))];
const bad = results.filter((r) => r.wrong.length || r.topBar !== r.clock || r.errors.length);
console.log(`\n${results.length} page loads (${ROUTES.length} pages × 2 clocks, zone ${ZONE}): ${bad.length} failed`);
console.log(`refused writes: ${refused.length ? [...new Set(refused.map(route))].join(" | ") : "none"}`);
console.log(`saved settings changed: ${changed.length ? names(changed) : "none"}`);
process.exit(bad.length || changed.length ? 1 : 0);
