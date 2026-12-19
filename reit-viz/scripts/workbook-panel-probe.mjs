// One-off prod probe (throwaway branch, never merged): one price source step 6 part 1, Data Management's "Workbook
// names' prices" panel with the switch off. Writes blocked; /api/kv and /api/workspaces compared before and after.
// Prints counts only, never a name.
import { createRequire } from "module";
const require = createRequire(process.env.PUPPETEER_DIR || "C:/Users/NickK/AppData/Roaming/npm/node_modules/");
const puppeteer = require("puppeteer-core");

const BASE = (process.argv[2] || "").replace(/\/$/, "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r = await fetch(`${BASE}/login`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ password: process.env.VIZ_PASSWORD }) });
const cookie = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session="));
if (!r.ok || !cookie) { console.error(`sign-in failed: HTTP ${r.status}`); process.exit(2); }
const SESSION = cookie.slice("viz_session=".length);
const getJson = async (p) => (await fetch(BASE + p, { headers: { cookie: `viz_session=${SESSION}` } })).json();
async function snapshot() {
  const out = {};
  for (const p of ["/api/kv", "/api/workspaces"]) {
    try {
      const j = await getJson(p);
      const rows = Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : Object.entries(j ?? {}).map(([key, v]) => ({ key, ...(typeof v === "object" && v ? v : {}) }));
      out[p] = rows.map((x) => `${x.key ?? x.id ?? x.name}@${x.updatedAt ?? x.updated_at ?? ""}`).sort();
    } catch (e) { out[p] = [`unreadable: ${e.message}`]; }
  }
  return out;
}
const results = [];
const check = (name, ok, detail = "") => { results.push(!!ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`); };
const before = await snapshot();

// The route, as the panel reads it.
const api = await getJson("/api/workbook-prices");
const w = api?.workbook;
const all = Object.values(w?.names ?? {});
const held = all.filter((c) => c.use === "workbook"), pass = all.filter((c) => c.use === "store");
check("the route answers with the switch off and a check", api?.on === false && !!w && w.synced === true, `on ${api?.on}, synced ${w?.synced}, checked ${w?.checkedAt ? Math.round((Date.now() - Date.parse(w.checkedAt)) / 60000) : "?"} min ago`);
check("…every name checked, none rebuilt", all.length > 0 && w.rebuilt === 0 && !all.some((c) => c.rebuilt), `${all.length} names, ${pass.length} pass, ${held.length} held, rebuilt ${w?.rebuilt}`);
const ext = await getJson("/api/price-extension");
check("the price update's last run is ok", ext?.lastRun?.ok === true || ext?.state?.lastRun?.ok === true, `${(ext?.lastRun ?? ext?.state?.lastRun)?.ok}`);

const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ["--no-sandbox", "--no-first-run"] });
const ctx = await browser.createBrowserContext();
const u = new URL(BASE);
await ctx.setCookie({ name: "viz_session", value: SESSION, domain: u.hostname, path: "/", httpOnly: true, secure: u.protocol === "https:", sameSite: "Lax" });
const page = await ctx.newPage();
await page.setViewport({ width: 1600, height: 1400 });
const errors = [], refused = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${String(e.message).slice(0, 160)}`));
page.on("console", (m) => { if (m.type() === "error" && !/ERR_BLOCKED_BY_CLIENT/.test(m.text())) errors.push(`console: ${m.text().slice(0, 160)}`); });
const cdp = await page.createCDPSession();
await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/*", requestStage: "Request" }] });
cdp.on("Fetch.requestPaused", async ({ requestId, request }) => {
  const p = new URL(request.url).pathname;
  const ok = request.method === "GET" || request.method === "HEAD" || (request.method === "POST" && (/^\/api\/batch-[a-z-]+$/.test(p) || /\/api\/sa\/[^/]+\/(list|get|search)[^/?]*$/.test(p)));
  if (ok) return cdp.send("Fetch.continueRequest", { requestId }).catch(() => {});
  refused.push(`${request.method} ${p}`);
  return cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }).catch(() => {});
});
const waitFor = async (fn, ms, what, arg) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await page.evaluate(fn, arg).catch(() => null); if (v) return v; await sleep(400); }
  throw new Error(`timed out: ${what}`);
};
const click = (id) => page.evaluate((id) => { const b = document.querySelector(`[data-testid="${id}"]`); if (!b) return false; b.click(); return true; }, id);
try {
  await page.goto(`${BASE}/#/`, { waitUntil: "domcontentloaded", timeout: 90000 });
  await waitFor(() => !!document.querySelector('[data-testid="data-manager-btn"]'), 60000, "the Data button");
  await click("data-manager-btn");
  await waitFor(() => !!document.querySelector('[data-testid="workbook-prices-toggle"]'), 30000, "the panel");
  // Open it only if it isn't (its state is the workspace's).
  const wasOpen = await page.evaluate(() => !!document.querySelector('[data-testid="workbook-prices-body"]'));
  if (!wasOpen) await click("workbook-prices-toggle");
  const diag = () => page.evaluate(() => {
    const body = document.querySelector('[data-testid="workbook-prices-body"]');
    return { body: !!body, len: body?.innerText.length ?? 0, red: body?.querySelector(".text-red-400")?.innerText ?? "", status: (document.querySelector('[data-testid="workbook-prices-status"]')?.innerText ?? "").slice(0, 40), noCheck: /No check yet/.test(body?.innerText ?? "") };
  });
  let counts;
  try { counts = await waitFor(() => document.querySelector('[data-testid="workbook-prices-counts"]')?.innerText.replace(/\s+/g, " "), 30000, "the counts"); }
  catch (e) { console.log(`  was open ${wasOpen}; ${JSON.stringify(await diag())}`); throw e; }
  const head = await page.evaluate(() => document.querySelector('[data-testid="workbook-prices-toggle"]').innerText.replace(/\s+/g, " "));
  check("the panel's heading counts", /switch off/.test(head) && new RegExp(`${held.length} held`).test(head), head.replace(/^.*?prices: the workbook's or the price database's/, "…"));
  check("the counts line", counts.includes(`${all.length} workbook names`) && counts.includes(`${pass.length} pass`) && counts.includes(`${held.length} held`), counts);
  const status = await page.evaluate(() => document.querySelector('[data-testid="workbook-prices-status"]')?.innerText ?? "");
  check("it says the switch is off", /^Off: every workbook name keeps the workbook's prices/.test(status));
  const heldRows = await page.evaluate(() => document.querySelectorAll('[data-testid^="workbook-held-"]').length);
  const moveButtons = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="workbook-held-"] button')].filter((b) => /Use FMP/.test(b.innerText)).length);
  const keepButtons = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="workbook-held-"] button')].filter((b) => /Keep the workbook/.test(b.innerText)).length);
  const withWhy = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="workbook-held-"]')].filter((tr) => (tr.querySelectorAll("td")[1]?.innerText ?? "").trim().length > 0).length);
  check("one row per held name, each with its reasons", heldRows === held.length && withWhy === held.length, `${heldRows} rows, ${withWhy} with reasons`);
  check("a decision button on each", keepButtons + held.filter((c) => c.decision === "workbook").length === held.length, `use FMP ${moveButtons}, keep ${keepButtons}`);
  await click("workbook-prices-all");
  const passRows = await waitFor(() => document.querySelector('[data-testid="workbook-prices-table"]')?.querySelectorAll("tbody tr").length, 15000, "the passing names");
  check("the names that pass are listed", passRows === pass.length, `${passRows} rows`);
} catch (e) { check("the panel", false, e.message); }
check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
console.log(`  writes refused in the browser: ${refused.length} (${[...new Set(refused.map((x) => x.replace(/\/[^/]+$/, "/…")))].join(", ") || "none"})`);
const after = await snapshot();
check("/api/kv and /api/workspaces unchanged", JSON.stringify(before) === JSON.stringify(after));
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
