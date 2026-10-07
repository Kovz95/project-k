// Full-app crawl (docs/full-app-debug-plan.md, Phase 0): visits every route in
// App.tsx against PROD (read-only), waits for the page to settle, and records
// per page: page/console errors, failed / slow / HTML-instead-of-JSON requests,
// load time, client stall reports, and a DOM sweep (NaN / undefined / null /
// Infinity / [object Object] / Invalid Date / -0.00 text, empty tables without
// an empty-state message, duplicate column headers, clipped page roots,
// unlabeled buttons). Screenshots every page and writes baseline.json + an
// HTML contact sheet.
//
// Writes: only an allowlist of read-only POSTs (batch scans, quotes, …) goes
// through; every other non-GET request is aborted and listed per page.
//
// usage: node verify-full-crawl.mjs [outDir] [--only=/heatmap,/spread] [--cold]
//   PROD_BASE overrides the target; --cold uses a fresh browser profile per page.
import { createRequire } from "module";
import fs from "fs";
import path from "path";
const require = createRequire("C:/Users/NickK/AppData/Roaming/npm/node_modules/");
const puppeteer = require("puppeteer-core");

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const BASE = process.env.PROD_BASE || "https://45.63.20.126";
const args = process.argv.slice(2);
const OUT = path.resolve(args.find((a) => !a.startsWith("--")) || "full-crawl-out");
const ONLY = (args.find((a) => a.startsWith("--only=")) || "").slice(7).split(",").filter(Boolean);
const COLD = args.includes("--cold");
const LOG_API = args.includes("--log-api"); // record every /api request (method, url, body, status, ms) per page
const SETTLE_MAX_MS = 75_000;
const QUIET_MS = 2_500;
const SLOW_MS = 3_000;

// Read-only POST endpoints (computations / quotes); everything else non-GET is aborted.
const READ_POST = /\/api\/(batch-[a-z-]+|basket\/(ohlc|series)|cohort-backtest|formula|liquidity\/adv$|pairs-screen|quotes\/live|rv-verdict-batch|yahoo-prices\/closes)(\?|$)/;

// Routes straight from App.tsx (param routes skipped; walls covered by /walls).
const appSrc = fs.readFileSync(new URL("./client/src/App.tsx", import.meta.url), "utf8");
let routes = [...new Set([...appSrc.matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]))].filter((r) => !r.includes(":"));
if (ONLY.length) routes = routes.filter((r) => ONLY.includes(r));
fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profileRoot = path.join(OUT, "profile");

async function launch(dir) {
  return puppeteer.launch({
    executablePath: CHROME, headless: "new", userDataDir: dir, acceptInsecureCerts: true,
    args: ["--no-sandbox", "--ignore-certificate-errors"], defaultViewport: { width: 1600, height: 1000 },
    protocolTimeout: 300_000,
  });
}

// ── DOM sweep, runs in the page ──
function domSweep() {
  const BAD = [
    ["NaN", /(^|[^A-Za-z])NaN([^A-Za-z]|$)/],
    ["undefined", /(^|[^A-Za-z])undefined([^A-Za-z]|$)/],
    ["null", /(^|[^A-Za-z])null([^A-Za-z]|$)/],
    ["Infinity", /Infinity/],
    ["[object Object]", /\[object Object\]/],
    ["Invalid Date", /Invalid Date/],
    ["-0.00", /(^|[^\d])-0(\.0+)?(%|x|\b)(?!\.\d*[1-9])/],
  ];
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none";
  };
  const out = { badText: [], emptyTables: [], dupHeaders: [], clipped: [], unlabeledButtons: 0, unlabeledSamples: [], tables: 0, rows: 0 };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.nodeValue;
    if (!t || !t.trim()) continue;
    const el = n.parentElement;
    if (!el || ["SCRIPT", "STYLE", "TEXTAREA", "CODE", "PRE"].includes(el.tagName) || !visible(el)) continue;
    for (const [label, re] of BAD) {
      if (re.test(t)) {
        const ctx = (el.closest("tr,li,[role=row],label,div")?.textContent || t).trim().replace(/\s+/g, " ").slice(0, 140);
        const key = label + "|" + ctx;
        if (!seen.has(key) && out.badText.length < 40) { seen.add(key); out.badText.push({ label, text: t.trim().slice(0, 80), ctx }); }
      }
    }
  }
  for (const tb of document.querySelectorAll("table")) {
    if (!visible(tb)) continue;
    out.tables++;
    const body = tb.querySelectorAll("tbody tr");
    out.rows += body.length;
    const heads = [...tb.querySelectorAll("thead th")].map((th) => th.textContent.replace(/[▲▼↑↓⇅]/g, "").trim()).filter(Boolean);
    const dups = heads.filter((h, i) => heads.indexOf(h) !== i);
    if (dups.length) out.dupHeaders.push({ headers: heads.slice(0, 20), dups: [...new Set(dups)] });
    if (heads.length && body.length === 0) {
      const near = (tb.parentElement?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 160);
      out.emptyTables.push({ headers: heads.slice(0, 8), near });
    }
  }
  // Page-root clip detector: a big container with hidden overflow whose content
  // is taller than it (content unreachable — the page-root scroll contract).
  for (const el of document.querySelectorAll("main *, #root > * > *")) {
    if (out.clipped.length >= 8) break;
    const cs = getComputedStyle(el);
    if (cs.overflowY !== "hidden" && cs.overflowY !== "clip") continue;
    if (el.clientHeight < 300 || el.scrollHeight <= el.clientHeight + 24) continue;
    if (!visible(el)) continue;
    // Skip charts/canvases (they manage their own overflow).
    if (el.querySelector("canvas") && el.querySelectorAll("*").length < 60) continue;
    out.clipped.push({ tag: el.tagName, cls: String(el.className).slice(0, 90), client: el.clientHeight, scroll: el.scrollHeight });
  }
  for (const b of document.querySelectorAll("button,[role=button]")) {
    if (!visible(b)) continue;
    const label = (b.textContent || "").trim() || b.getAttribute("aria-label") || b.getAttribute("title") || b.querySelector("[title]")?.getAttribute("title") || b.getAttribute("data-testid");
    if (!label) {
      out.unlabeledButtons++;
      if (out.unlabeledSamples.length < 5) out.unlabeledSamples.push(b.outerHTML.slice(0, 160));
    }
  }
  const spin = [...document.querySelectorAll(".animate-spin")].filter(visible).length;
  const loadingText = /Loading|Computing|Fetching|Scanning/i.test(document.body.innerText.slice(0, 4000));
  return { ...out, spinners: spin, loadingText, title: document.querySelector("h1,h2")?.textContent?.trim().slice(0, 80) || "" };
}

const results = [];
let browser = COLD ? null : await launch(profileRoot);
const stallsBefore = await fetchJson("/api/stalls");

async function fetchJson(p) {
  try {
    const r = await fetch(BASE.replace("45.63.20.126", "45-63-20-126.sslip.io") + p, { headers: { "accept-encoding": "gzip" } });
    return await r.json();
  } catch { return null; }
}

for (const route of routes) {
  if (COLD) browser = await launch(path.join(profileRoot, route.replace(/\W+/g, "_") || "root"));
  const page = await browser.newPage();
  const rec = { route, api: [], errors: [], console: [], failed: [], slow: [], htmlApi: [], blocked: [], stallReports: [], requests: 0, bytes: 0 };
  const starts = new Map();
  let inflight = 0, lastActivity = Date.now();
  await page.setRequestInterception(true);
  page.on("request", (req) => {
    const u = req.url();
    if (req.method() !== "GET" && u.includes("/api/") && !READ_POST.test(u)) {
      if (/\/api\/stalls$/.test(u)) { try { rec.stallReports.push(JSON.parse(req.postData() || "null")); } catch {} }
      else rec.blocked.push(`${req.method()} ${u.replace(/^https?:\/\/[^/]+/, "")}`);
      return req.abort();
    }
    // Settle tracks this site's requests only (web fonts etc. from other hosts
    // can stay pending in headless Chrome and would hold every page open).
    if (u.startsWith(BASE)) { starts.set(req, Date.now()); inflight++; lastActivity = Date.now(); }
    req.continue();
  });
  const done = (req) => { if (starts.has(req)) { inflight--; lastActivity = Date.now(); } };
  page.on("requestfinished", (req) => {
    done(req);
    const resp = req.response();
    const ms = Date.now() - (starts.get(req) ?? Date.now());
    const u = req.url().replace(/^https?:\/\/[^/]+/, "");
    rec.requests++;
    const len = Number(resp?.headers()["content-length"] || 0); rec.bytes += len;
    if (resp && resp.status() >= 400) rec.failed.push(`${resp.status()} ${req.method()} ${u}`);
    if (ms > SLOW_MS) rec.slow.push(`${(ms / 1000).toFixed(1)}s ${req.method()} ${u.slice(0, 120)}`);
    if (u.startsWith("/api/") && /text\/html/.test(resp?.headers()["content-type"] || "")) rec.htmlApi.push(u);
    if (LOG_API && u.startsWith("/api/")) rec.api.push({ method: req.method(), url: u, body: req.postData() || null, status: resp?.status() ?? 0, ms });
  });
  page.on("requestfailed", (req) => {
    done(req);
    const u = req.url().replace(/^https?:\/\/[^/]+/, "");
    const why = req.failure()?.errorText || "";
    if (why !== "net::ERR_ABORTED" || !rec.blocked.some((b) => b.endsWith(u))) {
      if (!/\/api\/stalls$/.test(u)) rec.failed.push(`${why} ${req.method()} ${u.slice(0, 120)}`);
    }
  });
  page.on("pageerror", (e) => rec.errors.push(String(e.message || e).slice(0, 300)));
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") {
      const t = m.text();
      if (/Failed to load resource: net::ERR_FAILED|ERR_ABORTED/.test(t)) return;
      if (rec.console.length < 25) rec.console.push(`${m.type()}: ${t.slice(0, 240)}`);
    }
  });
  const t0 = Date.now();
  try {
    await page.goto(`${BASE}/?kiosk=1#${route}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  } catch (e) { rec.errors.push("goto: " + e.message); }
  // Settle: network quiet for QUIET_MS and no visible spinner, capped.
  let settled = false;
  while (Date.now() - t0 < SETTLE_MAX_MS) {
    await sleep(500);
    if (inflight > 0 || Date.now() - lastActivity < QUIET_MS) continue;
    let spin = 0;
    try { spin = await page.evaluate(() => [...document.querySelectorAll(".animate-spin")].filter((e) => e.getBoundingClientRect().width > 0).length); } catch {}
    if (spin === 0) { settled = true; break; }
  }
  rec.settled = settled;
  if (!settled) rec.pendingAtEnd = [...starts.keys()].filter((r) => !r.response() && !r.failure()).map((r) => r.url().replace(/^https?:\/\/[^/]+/, "").slice(0, 120)).slice(0, 10);
  rec.loadMs = Date.now() - t0 - (settled ? QUIET_MS : 0);
  try { rec.dom = await page.evaluate(domSweep); } catch (e) { rec.errors.push("sweep: " + e.message); }
  const shot = `shots/${(route.replace(/\W+/g, "_") || "_root").replace(/^_/, "") || "root"}.png`;
  try { await page.screenshot({ path: path.join(OUT, shot) }); rec.shot = shot; } catch {}
  await page.close();
  if (COLD) await browser.close();
  results.push(rec);
  const d = rec.dom || {};
  console.log(`${route.padEnd(26)} ${(rec.loadMs / 1000).toFixed(1).padStart(5)}s ${settled ? "" : "UNSETTLED "}err=${rec.errors.length} con=${rec.console.length} fail=${rec.failed.length} slow=${rec.slow.length} bad=${d.badText?.length ?? "?"} empty=${d.emptyTables?.length ?? "?"} dup=${d.dupHeaders?.length ?? "?"} clip=${d.clipped?.length ?? "?"} blocked=${rec.blocked.length}`);
  fs.writeFileSync(path.join(OUT, "baseline.json"), JSON.stringify({ base: BASE, at: new Date().toISOString(), results }, null, 1));
}
if (!COLD) await browser.close();
const stallsAfter = await fetchJson("/api/stalls");
fs.writeFileSync(path.join(OUT, "baseline.json"), JSON.stringify({ base: BASE, at: new Date().toISOString(), stallsBefore, stallsAfter, results }, null, 1));

// Contact sheet
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const cards = results.map((r) => {
  const d = r.dom || {};
  const flags = [
    r.errors.length && `${r.errors.length} page error`, r.console.length && `${r.console.length} console`,
    r.failed.length && `${r.failed.length} failed req`, d.badText?.length && `${d.badText.length} bad text`,
    d.emptyTables?.length && `${d.emptyTables.length} empty table`, d.dupHeaders?.length && "dup headers",
    d.clipped?.length && "clipped", !r.settled && "unsettled",
  ].filter(Boolean);
  return `<figure class="${flags.length ? "warn" : ""}"><a href="${r.shot}"><img loading="lazy" src="${r.shot}"></a><figcaption><b>${esc(r.route)}</b> ${(r.loadMs / 1000).toFixed(1)}s<br>${esc(flags.join(" · ") || "clean")}</figcaption></figure>`;
}).join("\n");
fs.writeFileSync(path.join(OUT, "contact-sheet.html"), `<!doctype html><meta charset="utf-8"><title>Full crawl</title><style>body{font:12px system-ui;background:#111;color:#ddd;margin:16px}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:12px}figure{margin:0;background:#1b1b1b;border:1px solid #333;border-radius:6px;overflow:hidden}figure.warn{border-color:#c80}img{width:100%;display:block}figcaption{padding:6px 8px}</style><h1>Full crawl · ${esc(BASE)} · ${new Date().toISOString()}</h1><main>${cards}</main>`);
console.log(`\n${results.length} routes → ${OUT}`);
