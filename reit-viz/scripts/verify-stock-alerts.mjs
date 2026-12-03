// Stock Alerts section checker (docs/stock-alerts-merge-plan.md §6).
//
//   node scripts/verify-stock-alerts.mjs [vizBase] [oldSiteBase]
//   vizBase     default http://localhost:5210 (the verify server: client source,
//               /api/sa from source against the local alert stack)
//   oldSiteBase default http://localhost:8501 (the Next UI on the same backend)
//   Prod:  node scripts/verify-stock-alerts.mjs https://45-63-20-126.sslip.io https://stockalertappkovich.com
//
// Read-only: in viz every non-GET /api call is refused except the listed read
// actions of /api/sa, and /api/kv + /api/workspaces are compared before and
// after. For each ported page it checks: no console errors, no failed /api/sa
// calls, the page's data matches the old site's page, and the section chrome
// (top nav entry, sidebar, links to unported pages, query handling, palette).
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
const require = createRequire("C:/Users/NickK/AppData/Roaming/npm/node_modules/");
const puppeteer = require("puppeteer-core");

const BASE = (process.argv[2] || "http://localhost:5210").replace(/\/$/, "");
const OLD = (process.argv[3] || "http://localhost:8501").replace(/\/$/, "");
const OUT = process.env.VERIFY_OUT || path.join(os.tmpdir(), "verify-stock-alerts");
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Actions a page may call on load. Anything else through /api/sa is refused.
const READ_ACTIONS = new Set([
  "dashboard-actions.getDashboardStats",
  "dashboard-actions.getTriggerCountByDay",
  "dashboard-actions.getDashboardAlerts",
  "signal-performance-actions.getSignalPerformance",
  "audit-actions.getAuditLog",
]);

// Ported pages: path in the section, and the container whose text must match the old site's.
const PAGES = [{ path: "/", name: "Dashboard", root: '[class*="@container/main"]', ready: (t) => /Active Alerts/.test(t) && /Recent triggers/.test(t) && /Most triggered/.test(t) }];

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};

async function snapshotStores() {
  const out = {};
  for (const p of ["/api/kv", "/api/workspaces"]) {
    try {
      const r = await fetch(BASE + p);
      const j = await r.json();
      const rows = Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : Object.entries(j ?? {}).map(([key, v]) => ({ key, ...(typeof v === "object" && v ? v : {}) }));
      out[p] = rows.map((x) => `${x.key ?? x.id ?? x.name}@${x.updatedAt ?? x.updated_at ?? ""}`).sort().join("\n");
    } catch (e) {
      out[p] = `unreadable: ${e.message}`;
    }
  }
  return out;
}

async function guard(page, refused) {
  const cdp = await page.createCDPSession();
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/*", requestStage: "Request" }] });
  cdp.on("Fetch.requestPaused", async (ev) => {
    const { requestId, request } = ev;
    const m = request.url.match(/\/api\/sa\/([^/?]+)\/([^/?]+)/);
    const ok = request.method === "GET" || request.method === "HEAD" || (request.method === "POST" && m && READ_ACTIONS.has(`${m[1]}.${m[2]}`));
    if (ok) return cdp.send("Fetch.continueRequest", { requestId }).catch(() => {});
    refused.push(`${request.method} ${request.url.replace(BASE, "")}`);
    return cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }).catch(() => {});
  });
}

// The text of a page's root, without chart axes and legends (their tick labels
// depend on the chart's width, which differs between the two layouts).
const textOf = (page, sel) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return "";
    const clone = el.cloneNode(true);
    clone.querySelectorAll("svg, .recharts-legend-wrapper, .recharts-tooltip-wrapper").forEach((n) => n.remove());
    clone.style.position = "absolute";
    clone.style.left = "-99999px";
    document.body.appendChild(clone);
    const t = clone.innerText;
    clone.remove();
    return t.replace(/\s+/g, " ").trim();
  }, sel);

async function waitFor(page, fn, ms = 60000, label = "") {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn()) return true;
    await sleep(500);
  }
  console.log(`  (timed out waiting for ${label})`);
  return false;
}

const browser = await puppeteer.launch({
  executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: true,
  acceptInsecureCerts: true,
  args: ["--ignore-certificate-errors", "--window-size=1440,900"],
  defaultViewport: { width: 1440, height: 900 },
  protocolTimeout: 180000,
});

try {
  const before = await snapshotStores();
  const page = await browser.newPage();
  const consoleErrors = [];
  const saFailures = [];
  const refused = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));
  const badResponses = [];
  page.on("response", (r) => {
    if (r.url().includes("/api/sa/") && r.status() !== 200) saFailures.push(`${r.status()} ${r.url().replace(BASE, "")}`);
    if (r.status() >= 400) badResponses.push(`${r.status()} ${r.url().replace(BASE, "")}`);
  });
  await guard(page, refused);

  for (const p of PAGES) {
    const url = `${BASE}/#/stock-alerts${p.path === "/" ? "" : p.path}`;
    await page.goto(url, { waitUntil: "domcontentloaded" });
    const ready = await waitFor(page, async () => p.ready(await textOf(page, p.root)), 90000, `${p.name} data`);
    await sleep(2500); // the slower panels (signal performance)
    check(`${p.name}: renders its data`, ready);
    await page.screenshot({ path: path.join(OUT, `new-${p.name}.png`), fullPage: false });
    const newText = await textOf(page, p.root);

    // Same page on the old site, same backend: the text must match.
    const old = await browser.newPage();
    await old.setViewport({ width: 1440, height: 900 });
    await old.goto(OLD + p.path, { waitUntil: "domcontentloaded" });
    const oldReady = await waitFor(old, async () => p.ready(await textOf(old, p.root)), 90000, `old ${p.name}`);
    await sleep(2500);
    const oldText = await textOf(old, p.root);
    await old.screenshot({ path: path.join(OUT, `old-${p.name}.png`) });
    await old.close();
    if (!oldReady) check(`${p.name}: old site page loaded`, false);
    else {
      const same = newText === oldText;
      let detail = "";
      if (!same) {
        const a = newText.split(" "), b = oldText.split(" ");
        let i = 0;
        while (i < a.length && a[i] === b[i]) i++;
        detail = `first difference at word ${i}: new "${a.slice(i, i + 12).join(" ")}" vs old "${b.slice(i, i + 12).join(" ")}"`;
      }
      check(`${p.name}: same data as the old site`, same, detail);
    }
  }

  // ── section chrome ──
  const nav = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="nav-stock-alerts"]');
    return el ? { text: el.textContent.trim(), cls: el.className } : null;
  });
  check("top nav has Stock Alerts", !!nav && nav.text.includes("Stock Alerts"), nav?.text ?? "missing");
  const side = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="sa-sidebar"] a')].map((a) => ({ text: a.textContent.trim(), href: a.getAttribute("href"), external: a.target === "_blank", current: a.getAttribute("aria-current") })),
  );
  check("sidebar lists 18 pages", side.length === 18, `${side.length}`);
  const dash = side.find((s) => s.text === "Dashboard");
  check("sidebar: Dashboard is in viz and current", !!dash && !dash.external && dash.current === "page" && /#\/stock-alerts$/.test(dash.href), JSON.stringify(dash));
  const ext = side.filter((s) => s.external);
  check("sidebar: unported pages open the old site", ext.length === 17 && ext.every((s) => s.href.startsWith("https://stockalertappkovich.com/")), `${ext.length} external`);

  // An unported path inside the section, then back via the sidebar: the query
  // string must be cleared (wouter's own navigate keeps it).
  await page.goto(`${BASE}/?probe=1#/stock-alerts/alerts`, { waitUntil: "domcontentloaded" });
  const notMoved = await waitFor(page, async () => !!(await page.$('[data-testid="sa-not-moved"]')), 20000, "not-moved page");
  check("unported path shows the old-site link", notMoved);
  await page.click('[data-testid="sa-nav-dashboard"]');
  await sleep(800);
  const after = await page.evaluate(() => ({ search: location.search, hash: location.hash }));
  check("sidebar link navigates and clears the query", after.search === "" && after.hash === "#/stock-alerts", JSON.stringify(after));
  const back = await waitFor(page, async () => /Active Alerts/.test(await textOf(page, '[class*="@container/main"]')), 20000, "dashboard after nav");
  check("dashboard renders after in-app navigation", back);

  // Styling that depends on Tailwind v3 rewrites + the container-queries plugin.
  const style = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('[data-slot="card"]')];
    const grid = cards[0]?.parentElement;
    return {
      cards: cards.length,
      gradient: cards[0] ? getComputedStyle(cards[0]).backgroundImage : "",
      cols: grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 0,
    };
  });
  check("KPI cards use the gradient style", style.gradient.includes("gradient"), style.gradient.slice(0, 60));
  check("KPI grid is 4 columns at 1440px (container queries)", style.cols === 4, `${style.cols} columns`);

  // Command palette lists the section.
  await page.keyboard.down("Control");
  await page.keyboard.press("k");
  await page.keyboard.up("Control");
  await sleep(500);
  await page.keyboard.type("stock alerts");
  await sleep(600);
  const palette = await page.evaluate(() => document.body.innerText.includes("Stock Alerts › Dashboard"));
  check("command palette has Stock Alerts › Dashboard", palette);
  await page.keyboard.press("Escape");

  // Dark theme screenshot.
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await sleep(400);
  await page.screenshot({ path: path.join(OUT, "new-Dashboard-dark.png") });
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  // "Failed to load resource" lines are reported through badResponses instead.
  const relevant = consoleErrors.filter((e) => !/favicon|ERR_BLOCKED_BY_CLIENT|net::ERR_FAILED|Failed to load resource/.test(e));
  check("no console errors", relevant.length === 0, relevant.slice(0, 5).join(" | "));
  const ours = badResponses.filter((r) => /\/api\/sa\/|stock-alerts/.test(r));
  check("no failed requests from the section", ours.length === 0, ours.slice(0, 5).join(" | "));
  if (badResponses.length) console.log(`  other failed requests (viz's own): ${[...new Set(badResponses)].slice(0, 8).join(", ")}`);
  check("no failed /api/sa calls", saFailures.length === 0, saFailures.slice(0, 5).join(" | "));
  const saRefused = refused.filter((r) => r.includes("/api/sa/"));
  check("no unexpected /api/sa calls", saRefused.length === 0, saRefused.join(" | "));
  if (refused.length) console.log(`  refused (viz's own non-GET calls, expected in a guarded run): ${[...new Set(refused)].slice(0, 8).join(", ")}`);

  const afterStores = await snapshotStores();
  for (const k of Object.keys(before)) check(`no writes to ${k}`, before[k] === afterStores[k], before[k] === afterStores[k] ? "" : "CHANGED — check for a leak");
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed; screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
