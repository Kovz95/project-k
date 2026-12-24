// The Global Universe ↔ alert price database sync, checked on a running viz
// (docs/universe-sync-plan.md §6, Step E).
//
//   node scripts/universe-sync-check.mjs [vizBase]
//   vizBase  default https://45-63-20-126.sslip.io (prod). With the site login on,
//            set VIZ_PASSWORD. UNIVERSE_ONLY=server skips the browser. CI runs it
//            from .github/workflows/verify-prod.yml (what=universe); CHROME_PATH and
//            PUPPETEER_DIR point it at a browser and puppeteer-core.
//
//   U1  the join (/api/universe-sync): the alert listings answered, the file rows
//       matched, migration 021 applied (few hidden), Korea added, GOLD listed
//   U2  both data modes list the same companies (/api/global-universe/live)
//   U3  every alert stock listing's price state: never priced, stale (reported)
//   U4  the page: Universe › Global shows the joined list and its coverage line
//
// Read-only. The report endpoint reads the alert database and its price bars; the
// browser refuses every non-GET /api call, and /api/kv, /api/workspaces and
// /api/ticker-labels are compared before and after.
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
import { names, numbersOf, scrub, SHOW_NAMES } from "./ci-redact.ts";

const BASE = (process.argv[2] || "https://45-63-20-126.sslip.io").replace(/\/$/, "");
const OUT = process.env.VERIFY_OUT || path.join(os.tmpdir(), "universe-sync-check");
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (BASE.startsWith("https://45.63.20.126")) process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

// What prod should hold once migration 021 has run (measured 2026-12-05 against
// prod's listings with the migration applied in a copy): 9224 of 9414 file rows
// listed, 180 hidden (delisted), 10 FMP doesn't price, 815 added (812 Korean).
const EXPECT = { matchedMin: 9100, hiddenMax: 250, notOnFmpMax: 15, koreaMin: 780 };

const SESSION = await (async () => {
  const st = await fetch(`${BASE}/api/auth/status`).then((r) => (r.ok ? r.json() : null), () => null);
  if (!st?.enabled) return "";
  if (!process.env.VIZ_PASSWORD) { console.error(`${BASE} has the login on: set VIZ_PASSWORD.`); process.exit(2); }
  const r = await fetch(`${BASE}/login`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ password: process.env.VIZ_PASSWORD }) });
  const c = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session="));
  if (!r.ok || !c) { console.error(`sign-in to ${BASE} failed: HTTP ${r.status}`); process.exit(2); }
  console.log(`signed in to ${BASE}`);
  return c.slice("viz_session=".length);
})();
const auth = () => (SESSION ? { cookie: `viz_session=${SESSION}` } : {});
const get = async (p) => {
  const t0 = Date.now();
  const r = await fetch(BASE + p, { headers: auth() });
  if (!r.ok) throw new Error(`GET ${p}: HTTP ${r.status} ${scrub(await r.text(), 200)}`);
  const j = await r.json();
  console.log(`      (GET ${p} ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  return j;
};

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};
const info = (label, v) => console.log(`      ${label}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
// Counts only in CI (ci-redact.ts): the log is public.
const short = names;
const top = (o, n = 12) => Object.entries(o ?? {}).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${v}`).join(", ");

// ── U1: the join ──
console.log("\n── U1 the join ──");
const rep = await get("/api/universe-sync?mode=factset").catch((e) => ({ error: e.message }));
const s = rep.stats;
check("U1 the alert listings answered (live join, not the file alone)", rep.basis === "live" && !!s, rep.error ?? `${s?.alertListings} listings, ${s?.alertEtfs} of them ETFs`);
if (s) {
  check(`U1 file rows listed in the alert database (≥ ${EXPECT.matchedMin})`, s.matched >= EXPECT.matchedMin, `${s.matched} of ${s.fileRows}`);
  check(`U1 migration 021 applied: few file rows hidden (≤ ${EXPECT.hiddenMax})`, s.hidden.length <= EXPECT.hiddenMax, `${s.hidden.length} hidden`);
  info("hidden by nation", top(s.hidden.reduce((m, h) => ((m[h.nation] = (m[h.nation] ?? 0) + 1), m), {})));
  info("hidden (first 40)", short(s.hidden.map((h) => `${h.listing} ${h.name}`), 40));
  check(`U1 rows FMP doesn't price, kept (≤ ${EXPECT.notOnFmpMax})`, s.notOnFmp.length <= EXPECT.notOnFmpMax, short(s.notOnFmp.map((h) => h.listing), 20));
  // The alert database spells it SOUTH KOREA.
  const korea = Object.entries(s.addedByCountry ?? {}).filter(([c]) => /KOREA/i.test(c)).reduce((n, [, k]) => n + k, 0);
  check(`U1 Korea added from the alert database (≥ ${EXPECT.koreaMin})`, korea >= EXPECT.koreaMin, `${s.added} added: ${top(s.addedByCountry)}`);
  info("name drift (file vs alert database)", `${s.drift.name} names, ${s.drift.nation} nations${SHOW_NAMES ? `; e.g. ${short(s.drift.samples.slice(0, 8).map((d) => `${d.alertSymbol}: "${d.file}" → "${d.alert}"`), 8)}` : ""}`);
}

// ── U2: both modes ──
console.log("\n── U2 both data modes ──");
const live = {};
for (const mode of ["factset", "bloomberg"]) {
  live[mode] = await get(`/api/global-universe/live?mode=${mode}`).catch((e) => ({ error: e.message, records: [] }));
}
const listedOf = (u) => new Set((u.records ?? []).filter((r) => r.listed !== false).map((r) => r.ticker));
const fa = listedOf(live.factset), bb = listedOf(live.bloomberg);
const onlyFa = [...fa].filter((t) => !bb.has(t)), onlyBb = [...bb].filter((t) => !fa.has(t));
check("U2 FactSet and Bloomberg modes list the same companies", live.factset.basis === "live" && live.bloomberg.basis === "live" && onlyFa.length === 0 && onlyBb.length === 0,
  `${fa.size} / ${bb.size}${onlyFa.length ? ` · only FactSet: ${short(onlyFa, 6)}` : ""}${onlyBb.length ? ` · only Bloomberg: ${short(onlyBb, 6)}` : ""}`);
const fRecs = live.factset.records ?? [];
const gold = fRecs.find((r) => r.ticker === "GOLD");
check("U2 GOLD (Gold.com, NYSE) listed: migration 021 added it", gold?.alertSymbol === "GOLD" && gold?.listed !== false, gold ? `${gold.name} → ${gold.alertSymbol ?? "no listing"}` : "no GOLD row");
const kr = fRecs.filter((r) => r.source === "alert" && /KOREA/i.test(r.nation ?? ""));
const krClassified = kr.filter((r) => r.sector).length;
const bbKr = (live.bloomberg.records ?? []).filter((r) => r.source === "alert" && /KOREA/i.test(r.nation ?? ""));
check("U2 added Korean names: RBICS in FactSet mode, unclassified in Bloomberg mode", kr.length > 0 && krClassified >= kr.length * 0.9 && bbKr.every((r) => !r.sector),
  `${krClassified}/${kr.length} classified (FactSet) · ${bbKr.filter((r) => r.sector).length}/${bbKr.length} (Bloomberg)`);
const respelled = ["RELIANCE.BO", "BT-A.L", "ISB.IC", "AP-UN.TO", "AGUAS-A.SN"];
const byAlert = new Map(fRecs.filter((r) => r.alertSymbol).map((r) => [r.alertSymbol, r]));
const missing = respelled.filter((x) => !byAlert.has(x));
check("U2 respelled listings matched (BSE, London class, Iceland, Toronto units, Santiago)", missing.length === 0, missing.length ? `not matched: ${missing.join(", ")}` : respelled.map((x) => `${x} ← ${byAlert.get(x).fdsTicker}`).join(" · "));

// ── U3: price state ──
console.log("\n── U3 price state of the alert stock listings ──");
if (rep.neverPriced) {
  const respelledNew = new Set((await import("../shared/alertSymbolRespellings.json", { with: { type: "json" } })).default.respell.map((e) => e[1]));
  const waiting = rep.neverPriced.symbols.filter((x) => respelledNew.has(x.symbol));
  info("never priced", `${rep.neverPriced.count}: ${top(rep.neverPriced.byExchange, 15)}`);
  info("of them respelled by 021 (their first daily run downloads the history)", `${waiting.length}${waiting.length && SHOW_NAMES ? `: ${short(waiting.map((x) => x.symbol), 10)}` : ""}`);
  info("stale (> 7 days behind)", `${rep.stale.count}: ${top(rep.stale.byExchange, 10)}`);
  // 752 before the migration; ~480 FMP doesn't carry stay (Korea, Istanbul, …).
  check("U3 never-priced listings reported (FMP doesn't carry them)", rep.neverPriced.count < 800, `${rep.neverPriced.count}`);
}

// ── U4: the page ──
if (process.env.UNIVERSE_ONLY !== "server") {
  console.log("\n── U4 the page ──");
  const require = createRequire(process.env.PUPPETEER_DIR || "C:/Users/NickK/AppData/Roaming/npm/node_modules/");
  const puppeteer = require("puppeteer-core");
  const snapshot = async () => {
    const out = {};
    for (const p of ["/api/kv", "/api/workspaces", "/api/ticker-labels"]) {
      try {
        const j = await get(p);
        const rows = Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : Object.entries(j ?? {}).map(([key, v]) => ({ key, ...(typeof v === "object" && v ? v : {}) }));
        out[p] = rows.map((x) => `${x.key ?? x.id ?? x.name}@${x.updatedAt ?? x.updated_at ?? JSON.stringify(x).length}`).sort().join("\n");
      } catch (e) { out[p] = `unreadable: ${e.message}`; }
    }
    return out;
  };
  const before = await snapshot();
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    headless: true,
    acceptInsecureCerts: true,
    args: ["--ignore-certificate-errors", "--window-size=1600,1000", ...(process.env.CI ? ["--no-sandbox"] : [])],
    defaultViewport: { width: 1600, height: 1000 },
    protocolTimeout: 180000,
  });
  const refused = [], consoleErrors = [], failed = [];
  try {
    if (SESSION) {
      const u = new URL(BASE);
      await browser.defaultBrowserContext().setCookie({ name: "viz_session", value: SESSION, domain: u.hostname, path: "/", httpOnly: true, secure: u.protocol === "https:", sameSite: "Lax" });
    }
    const page = await browser.newPage();
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 200)); });
    page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message.slice(0, 200)}`));
    page.on("response", (r) => { if (r.status() >= 400 && r.url().includes("/api/")) failed.push(`${r.status()} ${r.url().replace(BASE, "")}`); });
    const cdp = await page.createCDPSession();
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/*", requestStage: "Request" }] });
    cdp.on("Fetch.requestPaused", async ({ requestId, request }) => {
      const p = request.url.replace(BASE, "");
      // The user's autosaved workspace stays unread: the page opens on its defaults.
      if (request.method === "GET" && /^\/api\/workspaces(\?|$)/.test(p)) {
        return cdp.send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: "application/json" }], body: Buffer.from("[]").toString("base64") }).catch(() => {});
      }
      const read = request.method === "GET" || request.method === "HEAD" || /^\/api\/(batch-[a-z-]+|yahoo-prices\/(bars|closes)|liquidity\/adv|sa\/[a-z0-9-]+\/(get|list|search)[A-Za-z0-9]*)\b/.test(p);
      if (read) return cdp.send("Fetch.continueRequest", { requestId }).catch(() => {});
      refused.push(`${request.method} ${p}`);
      return cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }).catch(() => {});
    });

    await page.goto(`${BASE}/#/global-universe`, { waitUntil: "domcontentloaded", timeout: 120000 });
    await page.waitForSelector('[data-testid="gu-sync-line"]', { timeout: 120000 });
    await sleep(1500);
    const seen = await page.evaluate(() => {
      const line = document.querySelector('[data-testid="gu-sync-line"]');
      const header = [...document.querySelectorAll("span")].map((x) => x.textContent ?? "").find((t) => / visible/.test(t)) ?? "";
      return { basis: line?.getAttribute("data-basis") ?? "", text: (line?.textContent ?? "").replace(/\s+/g, " ").trim(), header: header.replace(/\s+/g, " ").trim() };
    });
    info("coverage line (its numbers)", numbersOf(seen.text));
    info("header", seen.header);
    const visible = Number((/of ([\d,]+) visible/.exec(seen.header)?.[1] ?? "0").replace(/,/g, ""));
    const listedN = fa.size;
    check("U4 the page lists the joined universe (coverage line, live basis)", seen.basis === "live" && /added from it/.test(seen.text), seen.basis || "no line");
    // The header counts the list less the names the user hid on this page.
    check("U4 the page's count is the joined list (less the user's own hidden names)", visible > 0 && visible <= listedN && visible >= listedN - 400, `${visible} visible of ${listedN} listed`);
    // Open the delisted list and check a name in it.
    await page.click('[data-testid="gu-sync-delisted"] summary').catch(() => {});
    await sleep(500);
    const delistedText = await page.evaluate(() => document.querySelector('[data-testid="gu-sync-delisted"]')?.textContent ?? "");
    check("U4 the delisted list opens and names them", (s?.hidden.length ?? 0) === 0 || delistedText.length > 100, `${delistedText.length} chars`);
    await page.screenshot({ path: path.join(OUT, "gu-sync.png") });

    check("U4 no page errors", consoleErrors.filter((e) => /pageerror/.test(e)).length === 0, short(consoleErrors, 5));
    check("U4 no failed /api reads", failed.length === 0, short(failed, 8));
  } finally {
    await browser.close();
  }
  const after = await snapshot();
  const changed = Object.keys(before).filter((k) => before[k] !== after[k]);
  check("read-only: stores unchanged (kv, workspaces, ticker labels)", changed.length === 0, changed.join(", ") || "unchanged");
  if (refused.length) info("refused (not sent)", short([...new Set(refused)], 10));
}

const failedChecks = results.filter((r) => !r.ok);
console.log(`\n${results.length - failedChecks.length}/${results.length} passed${failedChecks.length ? ` · failed: ${failedChecks.map((r) => r.name).join(" | ")}` : ""}`);
process.exit(failedChecks.length ? 1 : 0);
